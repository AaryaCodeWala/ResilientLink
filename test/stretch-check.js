// test/stretch-check.js — verification of §13 stretch features.
// Assumes the hub is running on ws://localhost:8080.
import { WebSocket } from "ws";
import { MeshClient } from "../src/shared/meshclient.js";
import { makeEnvelope, PRIORITY, TYPE, BROADCAST } from "../src/shared/protocol.js";

const URL = process.env.HUB_URL || "ws://localhost:8080";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = "") => { console.log(`  ${ok ? "PASS ✅" : "FAIL ❌"}  ${n}${x ? "  — " + x : ""}`); ok ? pass++ : fail++; };

const clients = {};
function spawn(id, secure = null) {
  const ws = new WebSocket(URL);
  const role = id === "MCP" || id === "MCP2" ? "mcp" : id.startsWith("R") ? "repeater" : "officer";
  const c = new MeshClient({ nodeId: id, role, group: role === "mcp" ? "command" : "alpha", ws, secure });
  clients[id] = c;
  return new Promise((res) => c.on("ready", () => res(c)));
}

async function main() {
  await Promise.all(["O1", "O2", "O3", "O4", "O5", "R1", "MCP", "MCP2"].map((id) => spawn(id)));
  await sleep(700);
  await clients.MCP.secure.ready();
  await clients.MCP2.secure.ready();
  console.log("\n=== Stretch S1: spectrum-jam -> live reroute ===\n");

  const before = clients.O1.graph.path("O1", "MCP");
  check("primary route is the 3-hop path via R1", JSON.stringify(before) === '["O1","O2","R1","MCP"]', before?.join("→"));

  // jam the repeater from the MCP
  const conv = new Promise((res) => clients.O1.on("convergence", (m) => res(m.ms)));
  clients.MCP.topoChange({ op: "jam-node", node: "R1" });
  const convMs = await Promise.race([conv, sleep(6000).then(() => 9999)]);
  await sleep(300);
  const after = clients.O1.graph.path("O1", "MCP");
  check("route reroutes around the jammed R1", after && !after.includes("R1") && after[after.length - 1] === "MCP", after?.join("→"));
  check("reroute converged <= 5s", convMs <= 5000, `${convMs} ms`);
  check("O1 sees R1 marked jammed", (clients.O1.jammed?.nodes || []).includes("R1"));

  // traffic still gets through on the new path
  const got = new Promise((res) => clients.MCP.on("packet", async (pkt) => { if (pkt.type === TYPE.TEXT) res(pkt.hopPath); }));
  const s = await clients.O1.secure.seal(clients.O1, "MCP", { text: "post-jam" }, { type: "text" });
  clients.O1.send(makeEnvelope({ type: TYPE.TEXT, priority: PRIORITY.P3_TEXT, src: "O1", dst: "MCP", ...s }));
  const hop = await Promise.race([got, sleep(2500).then(() => null)]);
  check("traffic delivered over rerouted path (no R1)", hop && !hop.includes("R1"), hop ? hop.join("→") : "none");

  // restore
  clients.MCP.topoChange({ op: "unjam-node", node: "R1" });
  await sleep(600);
  const restored = clients.O1.graph.path("O1", "MCP");
  check("route restored to via R1 after un-jam", JSON.stringify(restored) === '["O1","O2","R1","MCP"]', restored?.join("→"));

  // ---- S2: duress wake/panic -> auto P0 + local-wipe flag ----
  console.log("\n=== Stretch S2: duress -> P0 broadcast + wipe ===\n");
  const dur = new Promise((res) => clients.MCP.on("packet", async (pkt) => {
    if (pkt.priority !== 0) return;
    res(await clients.MCP.secure.open(clients.MCP, pkt));
  }));
  const ds = await clients.O3.secure.seal(clients.O3, "BROADCAST", { duress: true, wipe: true, from: "O3", via: "wake-phrase" }, { type: TYPE.CONTROL });
  clients.O3.send(makeEnvelope({ type: TYPE.CONTROL, priority: PRIORITY.P0_EMERGENCY, src: "O3", dst: BROADCAST, ...ds }));
  const durMsg = await Promise.race([dur, sleep(2000).then(() => null)]);
  check("duress wake-phrase fires P0 broadcast with wipe flag", durMsg && durMsg.duress && durMsg.wipe && durMsg.via === "wake-phrase", JSON.stringify(durMsg));

  // ---- S3: federated MCP syncs incident state over the mesh (command talk-group) ----
  console.log("\n=== Stretch S3: federated second MCP state sync ===\n");
  const syncGot = new Promise((res) => clients.MCP2.on("packet", async (pkt) => {
    if (pkt.type !== TYPE.CONTROL) return;
    try { const p = await clients.MCP2.secure.open(clients.MCP2, pkt); if (p.sync) res(p); } catch {}
  }));
  const positions = { O1: { x: 11, y: 22, group: "alpha" }, O4: { x: 33, y: 44, group: "bravo" } };
  const ss = await clients.MCP.secure.seal(clients.MCP, "command", { sync: true, from: "MCP", positions, duress: ["O3"] }, { group: "command", type: TYPE.CONTROL });
  clients.MCP.send(makeEnvelope({ type: TYPE.CONTROL, priority: PRIORITY.P4_TELEMETRY, src: "MCP", dst: "command", group: "command", ...ss }));
  const syncMsg = await Promise.race([syncGot, sleep(2500).then(() => null)]);
  check("secondary MCP2 receives + decrypts federated state sync", syncMsg && syncMsg.positions?.O1?.x === 11, JSON.stringify(syncMsg?.positions));
  check("federated sync carries officer positions + duress set", syncMsg && syncMsg.duress?.includes("O3") && syncMsg.positions?.O4?.group === "bravo");

  console.log(`\n=== Stretch result: ${pass} passed, ${fail} failed ===\n`);
  for (const c of Object.values(clients)) try { c.ws.close(); } catch {}
  await sleep(150);
  process.exit(fail ? 1 : 0);
}
main();
