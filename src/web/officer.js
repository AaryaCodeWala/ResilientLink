// web/officer.js — officer device UI controller (M0/M1 core; crypto/voice/telemetry hooks).
import { MeshClient, makeEnvelope, BROADCAST } from "../shared/meshclient.js";
import { PRIORITY, TYPE, PRIORITY_NAME } from "../shared/protocol.js";
import { Secure } from "../shared/crypto.js";
import { initVoice } from "./voice.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const NODE_ID = (params.get("id") || "O1").toUpperCase();
const GROUP = params.get("group") || (NODE_ID === "MCP" ? "command" : "alpha");
const ROLE = NODE_ID === "MCP" ? "mcp" : NODE_ID.startsWith("R") ? "repeater" : "officer";
const WS_URL = `ws://${location.host}`;

$("nodeId").textContent = NODE_ID;
$("sId").textContent = NODE_ID;
$("grp").textContent = "group: " + GROUP;
document.title = `ResilientLink — ${NODE_ID}`;

const secure = new Secure(NODE_ID); // E2E crypto identity (shared with the mesh engine)
const client = new MeshClient({ nodeId: NODE_ID, role: ROLE, group: GROUP, url: WS_URL, secure });
let counters = { sent: 0, recv: 0, relayed: 0, hs: 0 };

// ---------- connection lifecycle ----------
client.on("open", () => setConn("connecting…", ""));
client.on("ready", async () => {
  await secure.ready();
  setConn("ONLINE", "on");
  refreshTopo();
  startTelemetry();
  // M3: wire Push-To-Talk voice (real Opus, E2E, multi-hop, jitter-buffered playback)
  window.__voice = initVoice({
    pttButton: $("ptt"),
    dstSelect: $("voiceDst"),
    statusEl: $("voiceStat"),
    role: ROLE,
    originate,
    log: logLine,
  });
});
client.on("topology", () => refreshTopo());
client.on("roster", () => refreshRoster());
client.on("convergence", (m) => {
  const p = $("convPill");
  p.style.display = "inline-block";
  p.textContent = `reconverged ${m.ms}ms (${m.acked}/${m.expected})`;
  p.className = "pill " + (m.ms <= 5000 ? "on" : "off");
});

client.on("packet", (pkt, info) => onPacket(pkt, info));
client.on("undeliverable", (pkt) => logLine(`✖ no route to ${pkt.dst} for ${pkt.type}`, "meta"));
client.on("dropped", (pkt, why) => logLine(`✖ dropped ${pkt.type} (${why})`, "meta"));

function setConn(text, cls) {
  const el = $("conn");
  el.textContent = text;
  el.className = "pill " + cls;
}

// ---------- topology / roster UI ----------
function allNodes() {
  const set = new Set([...client.graph.nodes(), ...Object.keys(client.roster)]);
  set.delete(NODE_ID);
  return [...set].sort();
}
function refreshTopo() {
  $("sNbr").textContent = client.graph.neighbors(NODE_ID).join(", ") || "—";
  const path = client.graph.path(NODE_ID, "MCP");
  $("sRoute").textContent = path ? path.join(" → ") : "unreachable";
  fillDst();
}
function refreshRoster() {
  fillDst();
}
function fillDst() {
  const opts = allNodes();
  for (const selId of ["voiceDst", "textDst"]) {
    const sel = $(selId);
    const prev = sel.value;
    sel.innerHTML = "";
    // group + broadcast targets first
    addOpt(sel, "GROUP", `▶ talk-group (${GROUP})`);
    addOpt(sel, BROADCAST, "▶ broadcast (all)");
    for (const n of opts) addOpt(sel, n, n);
    if (prev) sel.value = prev;
  }
}
function addOpt(sel, val, label) {
  const o = document.createElement("option");
  o.value = val;
  o.textContent = label;
  sel.appendChild(o);
}

// ---------- sending ----------
async function originate({ type, priority, dst, payload }) {
  const isGroup = dst === "GROUP";
  const sealed = await secure.seal(client, isGroup ? GROUP : dst, payload, { group: isGroup ? GROUP : null, type });
  if (sealed.handshakes) counters.hs += sealed.handshakes;
  const env = makeEnvelope({
    type,
    priority,
    src: NODE_ID,
    dst: isGroup ? GROUP : dst,
    group: isGroup ? GROUP : null,
    ciphertext: sealed.ciphertext,
    header: sealed.header,
  });
  client.send(env);
  counters.sent++;
  updateCounters();
  return env;
}

$("sendText").onclick = async () => {
  const text = $("textMsg").value.trim();
  if (!text) return;
  const dst = $("textDst").value;
  const env = await originate({ type: TYPE.TEXT, priority: PRIORITY.P3_TEXT, dst, payload: { text } });
  logLine(`→ ${dst}: ${text}`, "sent", env);
  $("textMsg").value = "";
};

// C.4 duress -> P0 broadcast (officer-down) + local-wipe flag. Triggerable three ways, all
// fully offline: the red button, a covert wake-phrase (local string match), or a panic gesture.
let duressFired = false;
async function triggerDuress(via) {
  if (duressFired) return;
  duressFired = true;
  const env = await originate({
    type: TYPE.CONTROL,
    priority: PRIORITY.P0_EMERGENCY,
    dst: BROADCAST,
    payload: { duress: true, wipe: true, from: NODE_ID, via, msg: "OFFICER DOWN / DURESS" },
  });
  logLine(`🚨 DURESS broadcast (P0) via ${via}`, "sent", env);
  client.logEvent({ kind: "duress", nodeId: NODE_ID, via });
  localWipe();
}

function localWipe() {
  // simulate on-device wipe: purge the visible tactical log + lock the device UI
  $("log").innerHTML = "";
  $("wipe").classList.add("on");
  // best-effort: forget cached session keys in memory
  try { secure.sessions?.clear?.(); } catch {}
}

$("duressBtn").onclick = () => triggerDuress("button");

// covert wake-phrase (offline: exact local string match — no cloud STT)
const WAKE_PHRASE = "officer needs help";
$("wakeInput").addEventListener("input", (e) => {
  if (!$("wakeArm").checked) return;
  if (e.target.value.trim().toLowerCase() === WAKE_PHRASE) triggerDuress("wake-phrase");
});

// panic gesture: backtick pressed 3x within 1.5s
let panicTaps = [];
window.addEventListener("keydown", (e) => {
  if (e.key !== "`" || !$("wakeArm").checked) return;
  const now = Date.now();
  panicTaps = panicTaps.filter((t) => now - t < 1500);
  panicTaps.push(now);
  if (panicTaps.length >= 3) { panicTaps = []; triggerDuress("panic-gesture"); }
});

// ---------- receiving ----------
async function onPacket(pkt, info) {
  counters.recv++;
  updateCounters();
  let payload = null;
  try {
    payload = await secure.open(client, pkt);
  } catch (e) {
    logLine(`✖ decrypt failed from ${pkt.src} (${e.message})`, "meta");
    return;
  }
  const hop = `<span class="hop">${(pkt.hopPath || []).join("→")}</span>`;
  const ptag = `<span class="tag ${pkt.priority === 0 ? "p0" : ""}">${PRIORITY_NAME[pkt.priority]}</span>`;
  const sfTag = info?.sf ? `<span class="tag">S&F</span>` : "";
  if (payload?.duress) {
    logLine(`🚨 DURESS from ${payload.from} ${ptag} ${sfTag}<div class="meta">${hop}</div>`, "p0");
  } else if (pkt.type === TYPE.TEXT) {
    logLine(`← ${pkt.src}: ${escapeHtml(payload.text)} ${ptag} ${sfTag}<div class="meta">${hop}</div>`, "recv");
  } else if (pkt.type === TYPE.VOICE) {
    const lat = Date.now() - (payload.ts || Date.now());
    if ((payload.seq ?? 0) % 4 === 0)
      logLine(`🔊 voice ${pkt.src} ${ptag} <span class="meta">${hop} · ${lat}ms</span>`, "recv");
    handleVoice(pkt, payload); // M3 jitter-buffered playback
  } else if (pkt.type === TYPE.CONTROL) {
    handleControl(pkt, payload); // M4
  } else {
    logLine(`← ${pkt.type} from ${pkt.src} ${ptag} <div class="meta">${hop}</div>`, "recv");
  }
}

// ---------- telemetry (M5 placeholder: periodic GPS ping) ----------
let telTimer = null;
let myPos = null;
function startTelemetry() {
  myPos = client.pos[NODE_ID] || { x: 100, y: 100 };
  if (telTimer) clearInterval(telTimer);
  // 30s per spec; demo uses 30s. Send one immediately so the MCP map populates.
  sendTelemetry();
  telTimer = setInterval(sendTelemetry, 30000);
}
async function sendTelemetry() {
  // small drift so dots move on the MCP map
  myPos = {
    x: clamp((myPos?.x ?? 100) + (Math.random() * 16 - 8), 20, 760),
    y: clamp((myPos?.y ?? 100) + (Math.random() * 16 - 8), 20, 420),
  };
  await originate({
    type: TYPE.TELEMETRY,
    priority: PRIORITY.P4_TELEMETRY,
    dst: "MCP",
    payload: { x: Math.round(myPos.x), y: Math.round(myPos.y), group: GROUP, ts: Date.now(), id: NODE_ID },
  });
}

// ---------- voice / control handlers (filled in M3/M4) ----------
function handleVoice(pkt, payload) {
  if (window.__voice) window.__voice.onChunk(pkt, payload);
}
function handleControl(pkt, payload) {
  if (payload?.duress) {
    logLine(`🚨 DURESS from ${payload.from}`, "p0");
    return;
  }
  if (payload?.reassign && payload.target === NODE_ID) {
    client.group = payload.group;
    $("grp").textContent = "group: " + client.group;
    logLine(`⟳ reassigned to talk-group ${payload.group} by MCP`, "meta");
  }
  if (payload?.text) logLine(`📋 MCP: ${escapeHtml(payload.text)}`, "recv");
}

// ---------- log helpers ----------
function logLine(html, cls = "", env = null) {
  const log = $("log");
  const div = document.createElement("div");
  div.className = "msg " + cls;
  const t = new Date().toLocaleTimeString();
  div.innerHTML = `<span class="meta">${t}</span> ${html}`;
  log.prepend(div);
  while (log.childNodes.length > 200) log.removeChild(log.lastChild);
}
function updateCounters() {
  $("counters").textContent = `sent ${counters.sent} · recv ${counters.recv}`;
  $("sHs").textContent = String(counters.hs);
}
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
}
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// expose for voice module (M3)
window.__officer = { client, secure, originate, NODE_ID, GROUP, logLine };
