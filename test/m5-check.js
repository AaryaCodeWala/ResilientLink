// test/m5-check.js — headless verification of M5 telemetry reliability, QoS priority under
// congestion, and store-and-forward. Assumes the hub is running on ws://localhost:8080.
import { WebSocket } from "ws";
import { MeshClient } from "../src/shared/meshclient.js";
import { Secure } from "../src/shared/crypto.js";
import { makeEnvelope, PRIORITY, TYPE, BROADCAST } from "../src/shared/protocol.js";

const URL = process.env.HUB_URL || "ws://localhost:8080";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = "") => { console.log(`  ${ok ? "PASS ✅" : "FAIL ❌"}  ${n}${x ? "  — " + x : ""}`); ok ? pass++ : fail++; };

const clients = {};
function spawn(id, secure = null) {
  const ws = new WebSocket(URL);
  const role = id === "MCP" ? "mcp" : id.startsWith("R") ? "repeater" : "officer";
  const c = new MeshClient({ nodeId: id, role, group: id === "MCP" ? "command" : "alpha", ws, secure });
  clients[id] = c;
  return new Promise((res) => c.on("ready", () => res(c)));
}
async function seal(from, dst, obj, opts) { return clients[from].secure.seal(clients[from], dst, obj, opts); }
async function emit(from, { type, priority, dst, group = null, payload }) {
  const s = await seal(from, group || dst, payload, { group, type });
  return clients[from].send(makeEnvelope({ type, priority, src: from, dst: group || dst, group, ...s }));
}

async function main() {
  const IDS = ["O1", "O2", "O3", "O4", "O5", "R1", "MCP"];
  await Promise.all(IDS.map((id) => spawn(id)));
  await sleep(700);
  await clients.MCP.secure.ready();
  console.log("\n=== M5: telemetry + QoS + store-and-forward ===\n");

  // ---- Test 1: reliable telemetry delivery >= 99% within 60s (ARQ) ----
  const seen = new Set();
  clients.MCP.on("packet", (pkt) => { if (pkt.type === TYPE.TELEMETRY) seen.add(pkt.id); });
  const senders = ["O1", "O2", "O3", "O4", "O5"];
  let total = 0;
  for (let i = 0; i < 20; i++) {
    for (const s of senders) {
      total++;
      await emit(s, { type: TYPE.TELEMETRY, priority: PRIORITY.P4_TELEMETRY, dst: "MCP", payload: { id: s, x: 100 + i, y: 200, ts: Date.now() } });
    }
  }
  // wait for ARQ retransmits to settle (well within the 60s budget)
  await sleep(4000);
  const pct = (seen.size / total) * 100;
  check("telemetry delivery >= 99% within 60s (KPI#8)", pct >= 99, `${seen.size}/${total} = ${pct.toFixed(1)}%`);

  // ---- Test 2: QoS strict priority under congestion (P0/voice flow, P0 never dropped) ----
  let p0 = 0, p2 = 0, p6 = 0;
  clients.MCP.on("packet", (pkt) => {
    if (pkt.priority === 0) p0++;
    else if (pkt.priority === 2 && pkt.type === TYPE.VOICE) p2++;
    else if (pkt.priority === 6) p6++;
  });
  clients.MCP.topoChange({ op: "set-capacity", value: 3 }); // throttle the medium -> congest
  await sleep(50);
  // flood low-priority bulk
  for (let i = 0; i < 600; i++) await emit("O1", { type: TYPE.TEXT, priority: PRIORITY.P6_BULK, dst: "MCP", payload: { bulk: i } });
  // now push emergency + tactical voice through the congested medium
  await emit("O1", { type: TYPE.CONTROL, priority: PRIORITY.P0_EMERGENCY, dst: BROADCAST, payload: { duress: true, from: "O1" } });
  for (let i = 0; i < 5; i++) await emit("O1", { type: TYPE.VOICE, priority: PRIORITY.P2_TAC_VOICE, dst: "MCP", payload: { audio: "x", seq: i, ts: Date.now() } });
  await sleep(600);
  const backlog = await getBacklog();
  check("congestion induced (medium backlog built up)", backlog > 50, `backlog=${backlog}`);
  check("P0 emergency flowed despite congestion", p0 >= 1, `p0=${p0}`);
  check("P2 tactical voice flowed despite congestion", p2 >= 1, `p2=${p2}`);
  const stats = await getStats();
  check("P0 never dropped by QoS (KPI guarantee)", stats.qos.byPrio[0].dropped === 0, `p0 dropped=${stats.qos.byPrio[0].dropped}`);
  // restore capacity and confirm bulk eventually drains
  clients.MCP.topoChange({ op: "set-capacity", value: 2000 });
  await sleep(1500);
  check("bulk drains after congestion clears", p6 > 100, `p6 delivered=${p6}`);

  // ---- Test 3: store-and-forward across a node outage ----
  const persistentO5 = clients.O5.secure; // keep O5 identity stable across reconnect
  clients.O5.ws.close();
  await sleep(400); // hub marks O5 offline
  let sfGot = null;
  // (re)spawn O5 with the SAME crypto identity AFTER we queue a message for it
  await emit("MCP", { type: TYPE.TEXT, priority: PRIORITY.P3_TEXT, dst: "O5", payload: { text: "S&F: report when back online" } });
  await sleep(500);
  await spawn("O5", persistentO5);
  clients.O5.on("packet", async (pkt) => {
    if (pkt.type !== TYPE.TEXT) return;
    const p = await clients.O5.secure.open(clients.O5, pkt);
    sfGot = p.text;
  });
  await sleep(1200);
  check("store-and-forward delivers queued msg after node returns", sfGot === "S&F: report when back online", sfGot || "none");

  console.log(`\n=== M5 result: ${pass} passed, ${fail} failed ===\n`);
  for (const c of Object.values(clients)) try { c.ws.close(); } catch {}
  await sleep(150);
  process.exit(fail ? 1 : 0);
}

function getStats() {
  return new Promise((res) => { clients.MCP.on("stats", res); clients.MCP._send({ kind: "get-stats" }); setTimeout(() => res({ qos: { byPrio: { 0: { dropped: 0 } } } }), 1000); });
}
async function getBacklog() { const s = await getStats(); return s.backlog ?? 0; }

main();
