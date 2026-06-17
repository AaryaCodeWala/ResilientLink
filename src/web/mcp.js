// web/mcp.js — Mobile Command Post console (RFP §B.2). Live officer map from telemetry +
// the four operator actions: talk-group reassignment, 1-to-1 channel, geofenced broadcast,
// duress/override. Every command is appended to the incident audit log on the hub.
import { MeshClient, makeEnvelope, BROADCAST } from "../shared/meshclient.js";
import { PRIORITY, TYPE, PRIORITY_NAME } from "../shared/protocol.js";
import { Secure } from "../shared/crypto.js";
import { initVoice } from "./voice.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const NODE_ID = (params.get("id") || "MCP").toUpperCase(); // "MCP" or "MCP2" (federated)
const GROUP = "command";
const WS_URL = `ws://${location.host}`;
document.title = `ResilientLink — ${NODE_ID}`;

const secure = new Secure(NODE_ID);
const client = new MeshClient({ nodeId: NODE_ID, role: "mcp", group: GROUP, url: WS_URL, secure });

const livePos = {}; // nodeId -> {x,y} (telemetry overrides topology defaults)
const lastSeen = {}; // nodeId -> ts
const duressSet = new Set();
let geofence = []; // world-coords polygon vertices
let drawing = true;
let voiceApi = null;
const OFF = 40; // canvas margin offset

// ---------- lifecycle ----------
client.on("ready", async () => {
  await secure.ready();
  setConn("ONLINE", "on");
  Object.assign(livePos, client.pos);
  voiceApi = initVoice({ pttButton: $("dmPtt"), dstSelect: $("dmOfficer"), statusEl: null, role: "mcp", originate, log: logLine });
  document.querySelector("header h1").textContent = `RESILIENTLINK · ${NODE_ID === "MCP2" ? "COMMAND POST (FEDERATED #2)" : "MOBILE COMMAND POST"}`;
  draw();
  refreshSelects();
  pollLog();
  startFederationSync(); // stretch: sync incident state with peer MCP(s) over the mesh
});
client.on("topology", () => { Object.assign(livePos, client.pos); draw(); });
client.on("roster", () => { refreshSelects(); draw(); updateCount(); });
client.on("convergence", (m) => {
  const p = $("convPill");
  p.style.display = "inline-block";
  p.textContent = `mesh reconverged ${m.ms}ms`;
  p.className = "pill " + (m.ms <= 5000 ? "on" : "bad");
});
client.on("packet", onPacket);
client.on("log-dump", renderAudit);
client.on("undeliverable", (pkt) => logLine(`✖ no route to ${pkt.dst}`, "meta"));

function setConn(t, c) { const e = $("conn"); e.textContent = t; e.className = "pill " + c; }
function updateCount() {
  const n = Object.values(client.roster).filter((r) => r.role === "officer" && r.online).length;
  $("cnt").textContent = `officers: ${n}`;
}

// ---------- sending ----------
async function originate({ type, priority, dst, payload, meta = null }) {
  const isGroup = dst !== BROADCAST && client.roster[dst] === undefined && dst !== "GROUP" && /^[a-z]+$/.test(dst);
  const groupName = isGroup ? dst : dst === "GROUP" ? GROUP : null;
  const sealed = await secure.seal(client, groupName || dst, payload, { group: groupName, type });
  const env = makeEnvelope({ type, priority, src: NODE_ID, dst: groupName || dst, group: groupName, meta, ...sealed });
  client.send(env);
  return env;
}

// ---------- incoming ----------
async function onPacket(pkt) {
  let payload;
  try { payload = await secure.open(client, pkt); } catch (e) { return logLine(`✖ decrypt fail from ${pkt.src}`, "meta"); }
  const hop = `<span class="hop">${(pkt.hopPath || []).join("→")}</span>`;
  const ptag = `<span class="tag ${pkt.priority === 0 ? "p0" : ""}">${PRIORITY_NAME[pkt.priority]}</span>`;

  if (pkt.type === TYPE.TELEMETRY) {
    livePos[payload.id] = { x: payload.x, y: payload.y };
    lastSeen[payload.id] = Date.now();
    if (client.roster[payload.id]) client.roster[payload.id].group = payload.group;
    draw();
    return;
  }
  if (payload?.sync && payload.from !== NODE_ID) {
    mergeFederatedState(payload);
    return;
  }
  if (payload?.duress || pkt.priority === 0) {
    duressSet.add(pkt.src);
    const extra = payload?.via ? ` via ${payload.via}` : "";
    const wiped = payload?.wipe ? " · device WIPED" : "";
    logLine(`🚨 DURESS / OFFICER DOWN — ${pkt.src}${extra}${wiped} ${ptag}<div class="meta">${hop}</div>`, "p0");
    draw();
    return;
  }
  if (pkt.type === TYPE.VOICE) {
    if ((payload.seq ?? 0) % 4 === 0) logLine(`🔊 voice ${pkt.src} ${ptag}<div class="meta">${hop} · ${Date.now() - payload.ts}ms</div>`, "");
    voiceApi?.onChunk(pkt, payload);
    return;
  }
  if (pkt.type === TYPE.TEXT) {
    logLine(`← ${pkt.src}: ${esc(payload.text)} ${ptag}<div class="meta">${hop}</div>`, "");
    return;
  }
  logLine(`← ${pkt.type} ${pkt.src} ${ptag}`, "meta");
}

// ---------- operator actions ----------
$("raBtn").onclick = async () => {
  const target = $("raOfficer").value;
  const group = $("raGroup").value;
  if (!target) return;
  await originate({ type: TYPE.CONTROL, priority: PRIORITY.P1_CMD_VOICE, dst: target, payload: { reassign: true, target, group } });
  client.logEvent({ kind: "reassign", target, group });
  logLine(`⟳ reassigned ${target} → talk-group ${group}`, "meta");
};

$("dmSend").onclick = async () => {
  const dst = $("dmOfficer").value;
  const text = $("dmText").value.trim();
  if (!dst || !text) return;
  await originate({ type: TYPE.TEXT, priority: PRIORITY.P1_CMD_VOICE, dst, payload: { text, fromMCP: true } });
  client.logEvent({ kind: "direct-msg", target: dst });
  logLine(`→ ${dst} (1:1): ${esc(text)}`, "meta");
  $("dmText").value = "";
};

$("bcSend").onclick = async () => {
  const target = $("bcTarget").value;
  const text = $("bcText").value.trim();
  if (!text) return;
  await originate({ type: TYPE.TEXT, priority: PRIORITY.P1_CMD_VOICE, dst: target, payload: { text, fromMCP: true } });
  client.logEvent({ kind: "directive", target });
  logLine(`📢 directive → ${target}: ${esc(text)}`, "meta");
  $("bcText").value = "";
};

$("ovBtn").onclick = async () => {
  const text = $("ovText").value.trim() || "COMMAND OVERRIDE";
  await originate({ type: TYPE.CONTROL, priority: PRIORITY.P0_EMERGENCY, dst: BROADCAST, payload: { override: true, duress: true, from: "MCP", text } });
  client.logEvent({ kind: "override-broadcast" });
  logLine(`⚠ P0 OVERRIDE broadcast: ${esc(text)}`, "p0");
};

// geofence
$("gfSend").onclick = async () => {
  const text = $("gfText").value.trim();
  if (!text) return;
  if (geofence.length < 3) return logLine("✖ define a geofence polygon (3+ points) first", "meta");
  const inside = officersInside();
  if (!inside.length) return logLine("✖ no officers inside the geofence", "meta");
  for (const id of inside) {
    await originate({ type: TYPE.TEXT, priority: PRIORITY.P1_CMD_VOICE, dst: id, payload: { text, geofence: true }, meta: { geofence } });
  }
  client.logEvent({ kind: "geofence-broadcast", recipients: inside, vertices: geofence.length });
  logLine(`🛰 geofence broadcast → [${inside.join(", ")}]: ${esc(text)}`, "meta");
  $("gfText").value = "";
};
$("gfClear").onclick = () => { geofence = []; $("gfNote").textContent = "Click points on the map to draw a polygon."; draw(); };

// spectrum jamming (T5 stretch): jam a node -> router avoids its links -> live reroute
$("jamBtn").onclick = () => {
  const n = $("jamNode").value;
  if (!n) return;
  client.topoChange({ op: "jam-node", node: n });
  client.logEvent({ kind: "jam", node: n });
  logLine(`⚡ JAMMING ${n} — mesh will reroute around it`, "p0");
};
$("unjamBtn").onclick = () => {
  const n = $("jamNode").value;
  if (!n) return;
  client.topoChange({ op: "unjam-node", node: n });
  client.logEvent({ kind: "unjam", node: n });
  logLine(`✅ restored ${n}`, "meta");
};

// ---------- federation: sync incident state with peer MCP(s) over the mesh ----------
const peers = {}; // peerMcpId -> lastSeen ts
function startFederationSync() {
  setInterval(async () => {
    const positions = {};
    for (const [id, p] of Object.entries(livePos))
      if (client.roster[id]?.role === "officer") positions[id] = { x: p.x, y: p.y, group: client.roster[id]?.group };
    // sealed to the "command" talk-group -> only peer MCPs can read it (officers just relay)
    await originate({
      type: TYPE.CONTROL,
      priority: PRIORITY.P4_TELEMETRY,
      dst: "command",
      payload: { sync: true, from: NODE_ID, positions, duress: [...duressSet], ts: Date.now() },
    });
    // expire peers not heard from in 10s
    for (const [id, t] of Object.entries(peers)) if (Date.now() - t > 10000) delete peers[id];
    updatePeerPill();
  }, 3000);
}
function mergeFederatedState(payload) {
  peers[payload.from] = Date.now();
  for (const [id, p] of Object.entries(payload.positions || {})) {
    livePos[id] = { x: p.x, y: p.y };
    lastSeen[id] = Date.now();
    if (client.roster[id]) client.roster[id].group = p.group;
    else client.roster[id] = { role: "officer", group: p.group, online: true };
  }
  for (const d of payload.duress || []) duressSet.add(d);
  updatePeerPill();
  refreshSelects();
  draw();
}
function updatePeerPill() {
  const ids = Object.keys(peers);
  const pill = $("peerPill");
  if (!ids.length) { pill.style.display = "none"; return; }
  pill.style.display = "inline-block";
  pill.className = "pill on";
  pill.textContent = `federated ✓ ${ids.join(",")} synced`;
}

// ---------- map ----------
const cv = $("map");
const ctx = cv.getContext("2d");
cv.addEventListener("click", (e) => {
  const r = cv.getBoundingClientRect();
  const sx = cv.width / r.width, sy = cv.height / r.height;
  const x = (e.clientX - r.left) * sx - OFF;
  const y = (e.clientY - r.top) * sy - OFF;
  geofence.push([x, y]);
  $("gfNote").textContent = `geofence: ${geofence.length} point(s)` + (geofence.length >= 3 ? " — ready" : "");
  draw();
});

function W2C(p) { return { x: p.x + OFF, y: p.y + OFF }; }

function groupColor(g, role) {
  if (role === "mcp" || g === "command") return "#ffce4e";
  if (role === "repeater") return "#9b8cff";
  if (g === "bravo") return "#45d39a";
  return "#4ea1ff";
}

function draw() {
  ctx.clearRect(0, 0, cv.width, cv.height);
  // grid
  ctx.strokeStyle = "#101728"; ctx.lineWidth = 1;
  for (let x = 0; x < cv.width; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, cv.height); ctx.stroke(); }
  for (let y = 0; y < cv.height; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cv.width, y); ctx.stroke(); }

  // topology links (jammed links drawn red + dashed)
  const dump = client.graph.dump();
  const jl = new Set((client.jammed?.links) || []);
  for (const [a, b] of dump.links) {
    const pa = livePos[a], pb = livePos[b];
    if (!pa || !pb) continue;
    const ca = W2C(pa), cb = W2C(pb);
    const jammedLink = jl.has(a < b ? `${a}|${b}` : `${b}|${a}`);
    ctx.strokeStyle = jammedLink ? "#ff5f6d" : "#2b3a5e";
    ctx.lineWidth = jammedLink ? 2 : 1.5;
    ctx.setLineDash(jammedLink ? [6, 5] : []);
    ctx.beginPath(); ctx.moveTo(ca.x, ca.y); ctx.lineTo(cb.x, cb.y); ctx.stroke();
  }
  ctx.setLineDash([]);
  // highlight the live O1->MCP route so the reroute is obvious during a jam
  const route = client.graph.path("O1", "MCP");
  if (route && route.length > 1) {
    ctx.strokeStyle = "#45d39a"; ctx.lineWidth = 3; ctx.globalAlpha = 0.55;
    ctx.beginPath();
    route.forEach((id, i) => { const c = W2C(livePos[id] || { x: 0, y: 0 }); i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y); });
    ctx.stroke(); ctx.globalAlpha = 1;
  }

  // geofence polygon
  if (geofence.length) {
    ctx.beginPath();
    geofence.forEach((p, i) => { const c = W2C({ x: p[0], y: p[1] }); i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y); });
    if (geofence.length >= 3) ctx.closePath();
    ctx.fillStyle = "rgba(255,206,78,0.10)"; ctx.strokeStyle = "#ffce4e"; ctx.lineWidth = 1.5;
    ctx.fill(); ctx.stroke();
  }

  // nodes
  for (const id of new Set([...client.graph.nodes(), ...Object.keys(livePos)])) {
    const p = livePos[id]; if (!p) continue;
    const c = W2C(p);
    const r = client.roster[id] || {};
    const online = id === NODE_ID || r.online;
    const isDuress = duressSet.has(id);
    const color = isDuress ? "#ff5f6d" : groupColor(r.group, r.role);
    ctx.beginPath(); ctx.arc(c.x, c.y, id === "MCP" ? 11 : id.startsWith("R") ? 9 : 8, 0, Math.PI * 2);
    ctx.globalAlpha = online ? 1 : 0.35;
    ctx.fillStyle = online ? color : "#3a4456";
    ctx.fill(); ctx.globalAlpha = 1;
    if (isDuress) { ctx.strokeStyle = "#ff5f6d"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(c.x, c.y, 16, 0, Math.PI * 2); ctx.stroke(); }
    if ((client.jammed?.nodes || []).includes(id)) {
      ctx.strokeStyle = "#ff5f6d"; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.arc(c.x, c.y, 18, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "#ff5f6d"; ctx.font = "9px ui-monospace"; ctx.fillText("JAMMED", c.x - 14, c.y - 22);
    }
    ctx.fillStyle = "#cdd8ee"; ctx.font = "11px ui-monospace"; ctx.fillText(id, c.x + 12, c.y + 4);
  }
}

function officersInside() {
  const out = [];
  for (const [id, r] of Object.entries(client.roster)) {
    if (r.role !== "officer" || !r.online) continue;
    const p = livePos[id]; if (!p) continue;
    if (pointInPoly([p.x, p.y], geofence)) out.push(id);
  }
  return out;
}
function pointInPoly([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ---------- selects ----------
function officers() {
  return Object.entries(client.roster).filter(([id, r]) => r.role === "officer").map(([id]) => id).sort();
}
function refreshSelects() {
  for (const selId of ["raOfficer", "dmOfficer"]) {
    const sel = $(selId); const prev = sel.value; sel.innerHTML = "";
    for (const id of officers()) { const o = document.createElement("option"); o.value = id; o.textContent = id; sel.appendChild(o); }
    if (prev) sel.value = prev;
  }
  // jam target list: every routing node except the MCP itself (repeaters are the best demo)
  const js = $("jamNode"); const jprev = js.value; js.innerHTML = "";
  for (const id of client.graph.nodes().filter((n) => n !== NODE_ID).sort()) {
    const o = document.createElement("option"); o.value = id; o.textContent = id + (id.startsWith("R") ? " (repeater)" : ""); js.appendChild(o);
  }
  if (jprev) js.value = jprev; else js.value = client.graph.nodes().includes("R1") ? "R1" : js.value;
  updateCount();
}

// ---------- audit log ----------
function pollLog() { client._send({ kind: "get-log", n: 80 }); setTimeout(pollLog, 3000); }
function renderAudit(entries) {
  const el = $("audit");
  el.innerHTML = "";
  for (const e of entries.slice().reverse()) {
    const d = document.createElement("div"); d.className = "msg";
    const t = new Date(e.ts).toLocaleTimeString();
    d.innerHTML = `<span class="meta">${t}</span> <b>${e.event}</b> <span class="meta">${esc(JSON.stringify(rest(e)))}</span>`;
    el.appendChild(d);
  }
}
function rest(e) { const { ts, iso, event, ...r } = e; return r; }

$("tabLog").onclick = () => { tab("log"); };
$("tabAudit").onclick = () => { tab("audit"); };
function tab(which) {
  $("log").style.display = which === "log" ? "block" : "none";
  $("audit").style.display = which === "audit" ? "block" : "none";
  $("tabLog").classList.toggle("active", which === "log");
  $("tabAudit").classList.toggle("active", which === "audit");
}

// ---------- helpers ----------
function logLine(html, cls = "") {
  const log = $("log"); const div = document.createElement("div"); div.className = "msg " + cls;
  div.innerHTML = `<span class="meta">${new Date().toLocaleTimeString()}</span> ${html}`;
  log.prepend(div);
  while (log.childNodes.length > 250) log.removeChild(log.lastChild);
}
function esc(s) { return String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }

// fade stale officers (no telemetry in 90s) by redrawing periodically
setInterval(draw, 5000);
