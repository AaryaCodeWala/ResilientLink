// server/hub.js
// mesh-hub: models the wireless medium for the ResilientLink POC.
//
// Responsibilities:
//   * Serve the static web/ UIs and shared ES modules (fully offline, no CDN).
//   * Accept WebSocket node connections (officer tabs, MCP tab, headless repeater).
//   * Hold the adjacency matrix = physical truth of "who can hear whom" + per-link loss.
//   * Flood the link-state DB to every node so each node routes itself (real link-state).
//   * Forward each transmission to ONLY its next-hop neighbor, injecting per-hop latency
//     and packet loss to model RF. The hub NEVER reads ciphertext.
//   * Measure routing convergence after topology changes (KPI #4).
//
// The hub does NOT compute end-to-end routes for delivery: nodes address each frame to a
// specific L2 next-hop neighbor (the hub only validates adjacency + applies physics). This
// keeps multi-hop honest — a packet physically transits every intermediate node.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";
import { Graph, routingFingerprint } from "./router.js";
import { IncidentLog } from "./incidentlog.js";
import { QoSScheduler } from "./qos.js";
import { verifyAdmissionTag } from "../shared/admission.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = process.env.PORT || 8080;

// ---- Link emulation parameters (model RF) ----
const HOP_LATENCY_MS = 12; // base per-hop propagation/processing delay
const HOP_JITTER_MS = 8; // +/- random jitter
let GLOBAL_LOSS = 0.0; // extra injected loss on top of per-link loss (demo knob)

// ---- Default forced topology (gives a real 3-hop O1->MCP path) ----
//   Primary:  O1 -- O2 -- R1 -- MCP ;  O3 -- O2 ;  O4 -- R1 ;  O5 -- MCP
//   Backup (longer, used when R1 is jammed): O1 -- O2 -- O3 -- O5 -- MCP
const DEFAULT_TOPOLOGY = {
  nodes: ["O1", "O2", "O3", "O4", "O5", "R1", "MCP", "MCP2"],
  links: [
    ["O1", "O2", 0.02],
    ["O2", "R1", 0.03],
    ["R1", "MCP", 0.02],
    ["O3", "O2", 0.02],
    ["O4", "R1", 0.05],
    ["O5", "MCP", 0.02],
    ["O3", "O5", 0.04], // redundant backbone: enables reroute when R1 is jammed
    ["MCP", "MCP2", 0.02], // federated secondary MCP (leaf: never an intermediate hop)
  ],
};

// Map coordinates (synthetic grid, no tiles -> stays offline). lat/lon-ish playfield.
const DEFAULT_POS = {
  O1: { x: 80, y: 120 },
  O2: { x: 240, y: 180 },
  O3: { x: 200, y: 320 },
  O4: { x: 420, y: 360 },
  R1: { x: 460, y: 180 },
  MCP: { x: 680, y: 120 },
  O5: { x: 700, y: 320 },
  MCP2: { x: 760, y: 60 },
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

export class Hub {
  constructor(opts = {}) {
    this.opts = opts;
    this.quiet = !!opts.quiet;
    this.port = opts.port || PORT;
    this.graph = new Graph();
    this.graph.load(opts.topology || DEFAULT_TOPOLOGY);
    this.pos = opts.pos ? { ...opts.pos } : { ...DEFAULT_POS };
    // nodeId -> { ws, role, group, online }
    this.nodes = new Map();
    // store-and-forward: nodeId -> [packets] queued while offline (used in M5)
    this.sfQueue = new Map();
    this.log = new IncidentLog(path.join(ROOT, "incident-log.json"));
    this.stats = { delivered: 0, dropped: 0, relayed: 0 };
    // spectrum-jam state (stretch): jammed links/nodes have their loss driven ~1.0 so the
    // link-state router avoids them and traffic reroutes; saved loss restored on un-jam.
    this.jammed = { links: new Set(), nodes: new Set() };
    this.savedLoss = new Map();
    // QoS scheduler drains the forwarding queue in strict priority order (§8). High default
    // capacity => effectively a no-op on latency until the demo throttles it to congest.
    this.qos = new QoSScheduler({ capacityPerTick: 2000, tickMs: 2 });
    this.qos.start((item) => this._deliverNow(item));
  }

  // ---------- static file serving ----------
  serveStatic(req, res) {
    let urlPath = decodeURIComponent(req.url.split("?")[0]);
    if (urlPath === "/") urlPath = "/web/officer.html";
    // prevent path traversal
    const filePath = path.join(ROOT, path.normalize(urlPath));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403);
      return res.end("forbidden");
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        return res.end("not found: " + urlPath);
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        // hard-offline: never let a browser try to revalidate against a network
        "Cache-Control": "no-store",
      });
      res.end(data);
    });
  }

  topologyMsg() {
    return { kind: "topology", topology: this.graph.dump(), pos: this.pos, jammed: this.jammedMsg() };
  }

  jammedMsg() {
    return { links: [...this.jammed.links], nodes: [...this.jammed.nodes] };
  }

  _linkKey(a, b) {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }
  _getLoss(a, b) {
    const cost = this.graph.adj.get(a)?.get(b);
    if (cost === undefined) return null;
    return +(1 - 1 / Math.sqrt(cost)).toFixed(4);
  }
  jamLink(a, b) {
    const key = this._linkKey(a, b);
    if (this.jammed.links.has(key)) return;
    const loss = this._getLoss(a, b);
    if (loss === null) return;
    this.savedLoss.set(key, loss);
    this.graph.setLink(a, b, 0.99); // ETX skyrockets -> router avoids this link
    this.jammed.links.add(key);
  }
  unjamLink(a, b) {
    const key = this._linkKey(a, b);
    if (!this.jammed.links.has(key)) return;
    const loss = this.savedLoss.get(key) ?? 0.02;
    this.graph.setLink(a, b, loss);
    this.savedLoss.delete(key);
    this.jammed.links.delete(key);
  }
  jamNode(n) {
    for (const nb of this.graph.neighbors(n)) this.jamLink(n, nb);
    this.jammed.nodes.add(n);
  }
  unjamNode(n) {
    for (const nb of this.graph.neighbors(n)) this.unjamLink(n, nb);
    this.jammed.nodes.delete(n);
  }

  rosterMsg() {
    const roster = {};
    for (const [id, n] of this.nodes)
      // include public keys so peers can derive E2E session keys; NEVER any secret/session key
      roster[id] = { role: n.role, group: n.group, online: n.online, kxPk: n.kxPk, signPk: n.signPk };
    return { kind: "roster", roster, pos: this.pos };
  }

  broadcast(msg) {
    const s = JSON.stringify(msg);
    for (const n of this.nodes.values())
      if (n.online && n.ws.readyState === 1) n.ws.send(s);
  }

  sendTo(nodeId, msg) {
    const n = this.nodes.get(nodeId);
    if (n && n.online && n.ws.readyState === 1) {
      n.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  // ---------- node lifecycle ----------
  async register(ws, msg) {
    const { nodeId, role, group, signPk, kxPk, admissionTag } = msg;
    // ZERO-TRUST ADMISSION: drop any node that can't prove possession of the network PSK.
    const ok = await verifyAdmissionTag(admissionTag, nodeId, kxPk);
    if (!ok) {
      console.log(`[hub] ✖ REJECTED ${nodeId}: invalid/absent network PSK admission proof`);
      this.log.append({ event: "admission-rejected", nodeId });
      try {
        ws.send(JSON.stringify({ kind: "rejected", reason: "admission failed: invalid network key" }));
        ws.close();
      } catch {}
      return;
    }
    if (!this.graph.adj.has(nodeId)) this.graph.ensure(nodeId);
    this.nodes.set(nodeId, { ws, role, group, online: true, kxPk, signPk });
    if (!this.pos[nodeId]) this.pos[nodeId] = { x: 100 + Math.random() * 600, y: 100 + Math.random() * 300 };
    ws._nodeId = nodeId;
    if (!this.quiet) console.log(`[hub] + ${nodeId} (${role}) online`);
    // M0 round-trip: confirm registration with topology + roster
    this.sendTo(nodeId, { kind: "registered", nodeId, topology: this.graph.dump(), pos: this.pos, jammed: this.jammedMsg() });
    this.broadcast(this.rosterMsg());
    this.log.append({ event: "node-join", nodeId, role, group });
    // flush any store-and-forward backlog for this node (M5)
    this.flushSF(nodeId);
  }

  deregister(ws) {
    const id = ws._nodeId;
    if (!id) return;
    const n = this.nodes.get(id);
    if (n) n.online = false;
    if (!this.quiet) console.log(`[hub] - ${id} offline`);
    this.broadcast(this.rosterMsg());
    this.log.append({ event: "node-leave", nodeId: id });
  }

  // ---------- the medium: forward one hop ----------
  // A node asked to transmit `packet` to neighbor `nextHop`. We hand it to the QoS scheduler
  // (strict priority); when drained, _deliverNow validates the link, applies latency + loss,
  // and delivers. We never read payload.
  transmit(fromId, packet, nextHop) {
    const linkCost = this.graph.adj.get(fromId)?.get(nextHop);
    if (linkCost === undefined) {
      // no such radio link — drop (models out-of-range / topology changed mid-flight)
      this.stats.dropped++;
      return;
    }
    this.qos.enqueue({ from: fromId, packet, nextHop });
  }

  _deliverNow({ from, packet, nextHop }) {
    const linkCost = this.graph.adj.get(from)?.get(nextHop);
    if (linkCost === undefined) {
      this.stats.dropped++;
      return;
    }
    // recover link loss from ETX cost, add global demo loss
    const d = 1 / Math.sqrt(linkCost);
    const linkLoss = 1 - d;
    const lossP = Math.min(0.99, linkLoss + GLOBAL_LOSS);
    // P0 emergency traffic is never dropped by the medium (best-effort survivability)
    const drop = packet.priority !== 0 && Math.random() < lossP;
    const latency = HOP_LATENCY_MS + (Math.random() * 2 - 1) * HOP_JITTER_MS;
    if (drop) {
      this.stats.dropped++;
      return;
    }
    this.stats.relayed++;
    setTimeout(() => {
      const ok = this.sendTo(nextHop, { kind: "deliver", packet });
      if (!ok) this.enqueueSF(nextHop, packet); // next hop offline -> store & forward (S&F)
    }, Math.max(0, latency));
  }

  enqueueSF(nodeId, packet) {
    if (!this.sfQueue.has(nodeId)) this.sfQueue.set(nodeId, []);
    const q = this.sfQueue.get(nodeId);
    // dedup by id
    if (!q.find((p) => p.id === packet.id)) q.push(packet);
  }

  flushSF(nodeId) {
    const q = this.sfQueue.get(nodeId);
    if (!q || !q.length) return;
    if (!this.quiet) console.log(`[hub] flushing ${q.length} store-and-forward packet(s) to ${nodeId}`);
    for (const packet of q) this.sendTo(nodeId, { kind: "deliver", packet, sf: true });
    this.sfQueue.set(nodeId, []);
  }

  // ---------- topology changes + convergence measurement (KPI #4) ----------
  applyTopoChange(change) {
    const t0 = Date.now();
    if (change.op === "set-link") this.graph.setLink(change.a, change.b, change.loss ?? 0);
    else if (change.op === "remove-link") this.graph.removeLink(change.a, change.b);
    else if (change.op === "remove-node") this.graph.removeNode(change.node);
    else if (change.op === "set-loss") GLOBAL_LOSS = change.value ?? 0;
    else if (change.op === "set-capacity") this.qos.setCapacity(change.value ?? 2000);
    else if (change.op === "jam-node") this.jamNode(change.node);
    else if (change.op === "unjam-node") this.unjamNode(change.node);
    else if (change.op === "jam-link") this.jamLink(change.a, change.b);
    else if (change.op === "unjam-link") this.unjamLink(change.a, change.b);
    else if (change.op === "load") this.graph.load(change.topology);

    this.log.append({ event: "topo-change", change });
    // flood the new link-state DB to all nodes; they recompute + ack converged
    const convergeId = "conv-" + t0;
    this._converge = { id: convergeId, t0, expected: new Set(), acks: new Map() };
    for (const [id, n] of this.nodes)
      if (n.online) this._converge.expected.add(id);
    this.broadcast({ kind: "topology", topology: this.graph.dump(), pos: this.pos, convergeId, jammed: this.jammedMsg() });
    // safety timeout: report whatever converged within 5s
    setTimeout(() => this.reportConvergence(convergeId), 5000);
  }

  onConvergeAck(nodeId, convergeId, fingerprint) {
    const c = this._converge;
    if (!c || c.id !== convergeId) return;
    c.acks.set(nodeId, { t: Date.now(), fingerprint });
    if (c.acks.size >= c.expected.size) this.reportConvergence(convergeId);
  }

  reportConvergence(convergeId) {
    const c = this._converge;
    if (!c || c.id !== convergeId || c._done) return;
    c._done = true;
    let maxT = c.t0;
    for (const { t } of c.acks.values()) maxT = Math.max(maxT, t);
    const ms = maxT - c.t0;
    const acked = c.acks.size;
    const expected = c.expected.size;
    if (!this.quiet)
      console.log(
        `[hub] CONVERGENCE: ${acked}/${expected} nodes reconverged in ${ms} ms ` +
          `(KPI#4 target <=5000 ms) ${ms <= 5000 ? "PASS" : "FAIL"}`
      );
    this.log.append({ event: "convergence", ms, acked, expected });
    this.broadcast({ kind: "convergence", ms, acked, expected });
  }

  // ---------- message dispatch ----------
  onMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    switch (msg.kind) {
      case "register":
        return this.register(ws, msg);
      case "tx":
        // node transmits a packet to a specific neighbor (the next hop it computed)
        this.stats; // noop marker
        return this.transmit(ws._nodeId, msg.packet, msg.nextHop);
      case "topo-change":
        return this.applyTopoChange(msg.change);
      case "converge-ack":
        return this.onConvergeAck(ws._nodeId, msg.convergeId, msg.fingerprint);
      case "log":
        return this.log.append({ event: "app-log", nodeId: ws._nodeId, ...msg.entry });
      case "get-roster":
        return this.sendTo(ws._nodeId, this.rosterMsg());
      case "get-log":
        return this.sendTo(ws._nodeId, { kind: "log-dump", entries: this.log.recent(msg.n || 60) });
      case "get-stats":
        return this.sendTo(ws._nodeId, { kind: "stats", medium: this.stats, qos: this.qos.stats, backlog: this.qos.backlog() });
      default:
        console.log("[hub] unknown msg kind:", msg.kind);
    }
  }

  start() {
    return new Promise((resolve) => {
      this.server = http.createServer((req, res) => this.serveStatic(req, res));
      const wss = new WebSocketServer({ server: this.server });
      wss.on("connection", (ws) => {
        ws.on("message", (raw) => this.onMessage(ws, raw));
        ws.on("close", () => this.deregister(ws));
        ws.on("error", () => {});
      });
      this.server.listen(this.port, () => {
        if (!this.quiet) {
          console.log(`\n  ResilientLink mesh-hub listening on http://localhost:${this.port}`);
          console.log(`  Officer UI : http://localhost:${this.port}/web/officer.html?id=O1`);
          console.log(`  MCP UI     : http://localhost:${this.port}/web/mcp.html`);
          console.log(`  Topology   : ${JSON.stringify(this.graph.dump().links)}\n`);
        }
        resolve(this);
      });
    });
  }

  stop() {
    this.qos.stop();
    try { this.server?.close(); } catch {}
  }
}

// Auto-start only when run directly (node server/hub.js), not when imported by the harness.
const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) new Hub().start();
