// shared/meshclient.js
// The node-side mesh engine shared by officer tabs, the MCP console, and the headless
// repeater. Transport-agnostic: in a browser it opens a WebSocket; in Node the repeater
// passes one in. It holds this node's own copy of the link-state DB and routes every
// packet itself (addressing each frame to a specific next-hop neighbor) — the hub only
// models the radio. This is what makes multi-hop real rather than teleported.

import { Graph, routingFingerprint } from "../server/router.js";
import { Secure } from "./crypto.js";
import {
  makeEnvelope,
  serialize,
  deserialize,
  DEFAULT_TTL,
  BROADCAST,
} from "./protocol.js";

export class MeshClient {
  constructor({ nodeId, role = "officer", group = null, url = null, ws = null, secure = null }) {
    this.nodeId = nodeId;
    this.role = role;
    this.group = group;
    this.url = url;
    this.secure = secure || new Secure(nodeId); // E2E crypto identity (shared by app + engine)
    this.graph = new Graph();
    this.pos = {};
    this.jammed = { links: [], nodes: [] };
    this.roster = {};
    this.seen = new Set(); // dedup by packet id (at-least-once delivery)
    this.seenOrder = [];
    this.pending = new Map(); // ARQ: id -> {env, tries, max, last} for reliable P3/P4 frames
    this._arqTimer = null;
    this.seqCounters = new Map(); // per-neighbor monotonic seq (replay protection, M2)
    this.handlers = {}; // event -> fn
    this.groupMembers = () =>
      Object.entries(this.roster)
        .filter(([, r]) => r.group === this.group && r.online)
        .map(([id]) => id);

    if (ws) {
      this.ws = ws;
      this._wire();
    } else if (url) {
      this._connect(url);
    }
  }

  on(event, fn) {
    this.handlers[event] = fn;
    return this;
  }
  emit(event, ...args) {
    this.handlers[event]?.(...args);
  }

  _connect(url) {
    const WS = typeof WebSocket !== "undefined" ? WebSocket : null;
    if (!WS) throw new Error("No WebSocket implementation available");
    this.ws = new WS(url);
    this._wire();
  }

  _wire() {
    this.ws.addEventListener
      ? this.ws.addEventListener("open", () => this._onOpen())
      : this.ws.on("open", () => this._onOpen());
    const onMsg = (ev) => this._onMessage(ev.data !== undefined ? ev.data : ev);
    this.ws.addEventListener ? this.ws.addEventListener("message", onMsg) : this.ws.on("message", onMsg);
  }

  _send(obj) {
    if (this.ws.readyState === 1) this.ws.send(serialize(obj));
  }

  async _onOpen() {
    this.emit("open");
    // present cryptographic identity + PSK admission proof at registration (zero-trust)
    await this.secure.ready();
    const id = this.secure.registerFields();
    this._send({
      kind: "register",
      nodeId: this.nodeId,
      role: this.role,
      group: this.group,
      signPk: id.signPk,
      kxPk: id.kxPk,
      admissionTag: id.admissionTag,
    });
  }

  _onMessage(raw) {
    const msg = deserialize(typeof raw === "string" ? raw : raw.toString());
    switch (msg.kind) {
      case "registered":
        this.graph.load(msg.topology);
        this.pos = msg.pos || {};
        this.jammed = msg.jammed || { links: [], nodes: [] };
        this.emit("ready", msg);
        break;
      case "topology":
        this.graph.load(msg.topology);
        if (msg.pos) this.pos = msg.pos;
        if (msg.jammed) this.jammed = msg.jammed;
        if (msg.convergeId) {
          // we recomputed our routing table -> ack convergence to the hub (KPI #4)
          this._send({
            kind: "converge-ack",
            convergeId: msg.convergeId,
            fingerprint: routingFingerprint(this.graph, this.nodeId),
          });
        }
        this.emit("topology", msg);
        break;
      case "roster":
        this.roster = msg.roster || {};
        if (msg.pos) this.pos = msg.pos;
        this.emit("roster", this.roster);
        break;
      case "deliver":
        this._onDeliver(msg.packet, msg.sf);
        break;
      case "convergence":
        this.emit("convergence", msg);
        break;
      case "rejected":
        this.emit("rejected", msg);
        break;
      case "log-dump":
        this.emit("log-dump", msg.entries);
        break;
      case "stats":
        this.emit("stats", msg);
        break;
    }
  }

  // ---- dedup helper ----
  _isDup(id) {
    if (this.seen.has(id)) return true;
    this.seen.add(id);
    this.seenOrder.push(id);
    if (this.seenOrder.length > 5000) this.seen.delete(this.seenOrder.shift());
    return false;
  }

  // ---- receive a frame that arrived at this node over a radio link ----
  _onDeliver(packet, sf = false) {
    packet.hopPath = packet.hopPath || [];
    packet.hopPath.push(this.nodeId); // prove transit through this node

    const forMe = this._addressedToMe(packet);
    const isBroadcastish = packet.dst === BROADCAST || this._isGroupDst(packet);

    // ARQ acknowledgements (clear control frame, no payload to read)
    if (packet.meta?.ack) {
      if (packet.dst === this.nodeId) this.pending.delete(packet.meta.ack);
      else this._relay(packet);
      return;
    }

    if (forMe) {
      // at-least-once: ack every receipt of a reliable unicast frame (even duplicates),
      // so the sender stops retransmitting; emit to the app only once (dedup).
      if (this._ackRequired(packet) && packet.dst === this.nodeId) this._sendAck(packet);
      if (!this._isDup(packet.id)) this.emit("packet", packet, { sf });
    }

    // broadcast/group frames keep flooding outward even after local consumption
    if ((!forMe || isBroadcastish) && packet.dst !== this.nodeId) {
      this._relay(packet);
    }
  }

  // P3 text + P4 telemetry are delivered at-least-once via ACK/retransmit (RFP §B.3 / §8).
  _ackRequired(packet) {
    return (packet.priority === 3 || packet.priority === 4) && !packet.meta?.ack;
  }

  _sendAck(packet) {
    const ack = makeEnvelope({ type: "control", priority: 3, src: this.nodeId, dst: packet.src, meta: { ack: packet.id } });
    ack.hopPath = [this.nodeId];
    this._route(ack);
  }

  _trackForAck(env) {
    if (!this._ackRequired(env)) return;
    // only unicast to a known node can be acked (not broadcast/group)
    if (env.dst === BROADCAST || this._isGroupDst(env) || !this.graph.adj.has(env.dst)) return;
    this.pending.set(env.id, { env: JSON.parse(JSON.stringify(env)), tries: 0, max: env.priority === 4 ? 6 : 3, last: Date.now() });
    this._startArq();
  }

  _startArq() {
    if (this._arqTimer) return;
    this._arqTimer = setInterval(() => this._arqTick(), 250);
    if (this._arqTimer.unref) this._arqTimer.unref();
  }

  _arqTick() {
    const now = Date.now();
    for (const [id, p] of this.pending) {
      if (now - p.last < 500) continue; // ACK timeout
      if (p.tries >= p.max) {
        this.pending.delete(id);
        this.emit("ack-timeout", p.env);
        continue;
      }
      p.tries++;
      p.last = now;
      const copy = JSON.parse(JSON.stringify(p.env));
      copy.hopPath = [this.nodeId];
      copy.ttl = DEFAULT_TTL;
      this._route(copy);
    }
    if (!this.pending.size) {
      clearInterval(this._arqTimer);
      this._arqTimer = null;
    }
  }

  _addressedToMe(packet) {
    if (packet.dst === this.nodeId) return true;
    if (packet.dst === BROADCAST) return true;
    if (this._isGroupDst(packet) && this.group === packet.group) return true;
    // geofence handled by the app layer via emit; treat as not-unicast here
    return false;
  }

  _isGroupDst(packet) {
    return packet.group && (packet.dst === packet.group || packet.dst === "GROUP");
  }

  // ---- relay one hop further ----
  _relay(packet) {
    if (packet.ttl <= 0) {
      this.emit("dropped", packet, "ttl");
      return;
    }
    packet.ttl -= 1;
    this._route(packet);
  }

  // ---- compute next hop(s) and transmit to neighbor(s) ----
  _route(packet) {
    const targets = this._nextHops(packet);
    if (!targets.length) {
      this.emit("undeliverable", packet);
      return;
    }
    for (const nextHop of targets) {
      // avoid immediately bouncing back where it came from
      const prev = packet.hopPath[packet.hopPath.length - 2];
      if (nextHop === prev) continue;
      this._send({ kind: "tx", packet, nextHop });
    }
  }

  // For unicast: single next hop toward dst. For broadcast/group: flood to all neighbors
  // except the one we received from (controlled flooding) — relays still only move 1 hop.
  _nextHops(packet) {
    if (packet.dst === BROADCAST || this._isGroupDst(packet)) {
      const prev = packet.hopPath[packet.hopPath.length - 2];
      return this.graph.neighbors(this.nodeId).filter((n) => n !== prev);
    }
    const nh = this.graph.nextHop(this.nodeId, packet.dst);
    return nh ? [nh] : [];
  }

  // ---- originate a new packet from this node ----
  send(env) {
    env.hopPath = [this.nodeId];
    if (env.dst === this.nodeId) {
      // loopback
      if (!this._isDup(env.id)) this.emit("packet", env, { loopback: true });
      return env;
    }
    this._trackForAck(env); // register reliable (P3/P4) frames for ACK/retransmit
    this._route(env);
    return env;
  }

  // convenience builder
  makePacket(opts) {
    return makeEnvelope(opts);
  }

  // operator/admin actions
  topoChange(change) {
    this._send({ kind: "topo-change", change });
  }
  logEvent(entry) {
    this._send({ kind: "log", entry });
  }
}

export { makeEnvelope, BROADCAST, DEFAULT_TTL };
