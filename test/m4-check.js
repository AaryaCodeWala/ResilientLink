// test/m4-check.js — headless verification of M4 operator-action TRANSPORT + audit log.
// (Canvas map, geofence drawing & voice are browser UI; their transport is exercised here.)
import { WebSocket } from "ws";
import { MeshClient } from "../src/shared/meshclient.js";
import { makeEnvelope, PRIORITY, TYPE, BROADCAST } from "../src/shared/protocol.js";

const URL = process.env.HUB_URL || "ws://localhost:8080";
const IDS = ["O1", "O2", "O3", "O4", "O5", "R1", "MCP"];
const clients = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = "") => { console.log(`  ${ok ? "PASS ✅" : "FAIL ❌"}  ${n}${x ? "  — " + x : ""}`); ok ? pass++ : fail++; };

function spawn(id) {
  const ws = new WebSocket(URL);
  const role = id === "MCP" ? "mcp" : id.startsWith("R") ? "repeater" : "officer";
  const c = new MeshClient({ nodeId: id, role, group: id === "MCP" ? "command" : "alpha", ws });
  clients[id] = c;
  return new Promise((res) => c.on("ready", () => res(c)));
}
async function mcpSend({ type, priority, dst, group = null, payload, meta = null }) {
  const s = await clients.MCP.secure.seal(clients.MCP, group || dst, payload, { group, type });
  clients.MCP.send(makeEnvelope({ type, priority, src: "MCP", dst: group || dst, group, meta, ...s }));
}

async function main() {
  await Promise.all(IDS.map(spawn));
  await sleep(600);
  await clients.MCP.secure.ready();
  console.log("\n=== M4: MCP operator actions ===\n");

  // 1) talk-group reassignment: MCP -> O1 control
  const ra = new Promise((res) => clients.O1.on("packet", async (pkt) => {
    if (pkt.type !== TYPE.CONTROL) return;
    res(await clients.O1.secure.open(clients.O1, pkt));
  }));
  await mcpSend({ type: TYPE.CONTROL, priority: PRIORITY.P1_CMD_VOICE, dst: "O1", payload: { reassign: true, target: "O1", group: "bravo" } });
  const raMsg = await Promise.race([ra, sleep(2000).then(() => null)]);
  check("talk-group reassign control reaches officer & decrypts", raMsg && raMsg.reassign && raMsg.group === "bravo", JSON.stringify(raMsg));

  // 2) telemetry officer -> MCP populates the map model
  const tel = new Promise((res) => clients.MCP.on("packet", async (pkt) => {
    if (pkt.type !== TYPE.TELEMETRY) return;
    res(await clients.MCP.secure.open(clients.MCP, pkt));
  }));
  const tp = await clients.O3.secure.seal(clients.O3, "MCP", { id: "O3", x: 123, y: 234, group: "alpha", ts: Date.now() }, { type: TYPE.TELEMETRY });
  clients.O3.send(makeEnvelope({ type: TYPE.TELEMETRY, priority: PRIORITY.P4_TELEMETRY, src: "O3", dst: "MCP", ...tp }));
  const telMsg = await Promise.race([tel, sleep(2000).then(() => null)]);
  check("telemetry reaches MCP with position", telMsg && telMsg.x === 123 && telMsg.y === 234, JSON.stringify(telMsg));

  // 3) P0 duress/override broadcast reaches all officers
  const reached = new Set();
  for (const id of ["O1", "O2", "O3", "O4", "O5"]) {
    clients[id].on("packet", async (pkt) => {
      if (pkt.priority !== 0) return;
      const p = await clients[id].secure.open(clients[id], pkt);
      if (p.override) reached.add(id);
    });
  }
  await mcpSend({ type: TYPE.CONTROL, priority: PRIORITY.P0_EMERGENCY, dst: BROADCAST, payload: { override: true, duress: true, from: "MCP", text: "ALL UNITS" } });
  await sleep(900);
  check("P0 override broadcast reaches all 5 officers", reached.size === 5, `${reached.size}/5`);

  // 4) incident audit log records operator commands
  const audit = new Promise((res) => clients.MCP.on("log-dump", (entries) => res(entries)));
  clients.MCP.logEvent({ kind: "reassign", target: "O1", group: "bravo" });
  await sleep(200);
  clients.MCP._send({ kind: "get-log", n: 80 });
  const entries = await Promise.race([audit, sleep(2000).then(() => null)]);
  const hasReassign = entries && entries.some((e) => e.event === "app-log" && e.kind === "reassign");
  const hasJoins = entries && entries.some((e) => e.event === "node-join");
  check("incident audit log captures joins + operator command", hasReassign && hasJoins);

  console.log(`\n=== M4 result: ${pass} passed, ${fail} failed ===\n`);
  for (const c of Object.values(clients)) try { c.ws.close(); } catch {}
  await sleep(150);
  process.exit(fail ? 1 : 0);
}
main();
