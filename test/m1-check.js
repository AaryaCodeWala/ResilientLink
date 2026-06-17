// test/m1-check.js — headless verification of M1 multi-hop routing + convergence.
// Assumes the hub is running on ws://localhost:8080.
import { WebSocket } from "ws";
import { MeshClient } from "../src/shared/meshclient.js";
import { makeEnvelope } from "../src/shared/protocol.js";

const URL = process.env.HUB_URL || "ws://localhost:8080";
const IDS = ["O1", "O2", "O3", "O4", "O5", "R1", "MCP"];
const clients = {};

function spawn(id) {
  const ws = new WebSocket(URL);
  const role = id === "MCP" ? "mcp" : id.startsWith("R") ? "repeater" : "officer";
  const c = new MeshClient({ nodeId: id, role, group: id === "MCP" ? "command" : "alpha", ws });
  clients[id] = c;
  return new Promise((res) => c.on("ready", () => res(c)));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await Promise.all(IDS.map(spawn));
  await sleep(300);
  console.log("all nodes online\n");

  // ---- Test 1: O1 -> MCP should traverse O1->O2->R1->MCP (3 hops) ----
  const got = new Promise((res) => {
    clients.MCP.on("packet", async (pkt) => {
      const payload = await clients.MCP.secure.open(clients.MCP, pkt);
      res({ hopPath: pkt.hopPath, text: payload.text });
    });
  });
  const sealed = await clients.O1.secure.seal(clients.O1, "MCP", { text: "hello from O1" }, { type: "text" });
  clients.O1.send(makeEnvelope({ type: "text", priority: 3, src: "O1", dst: "MCP", ...sealed }));

  const r = await Promise.race([got, sleep(2000).then(() => null)]);
  if (!r) return fail("Test 1 FAILED: no packet reached MCP");
  const expect = ["O1", "O2", "R1", "MCP"];
  const ok1 = JSON.stringify(r.hopPath) === JSON.stringify(expect);
  console.log(`Test 1 multi-hop: hopPath=${JSON.stringify(r.hopPath)} text="${r.text}"`);
  console.log(`  expected ${JSON.stringify(expect)} -> ${ok1 ? "PASS ✅" : "FAIL ❌"}\n`);

  // ---- Test 2: convergence after removing R1's link, O1->MCP must reroute or fail cleanly ----
  let convMs = null;
  clients.O1.on("convergence", (m) => (convMs = m.ms));
  // remove the R1<->MCP link; now MCP only reachable via O5 (O5-MCP) which O1 can't reach
  // -> so add O3<->O5 to give an alternate path O1->O2->O3->O5->MCP
  clients.MCP.topoChange({ op: "set-link", a: "O3", b: "O5", loss: 0.02 });
  await sleep(300);
  clients.MCP.topoChange({ op: "remove-link", a: "R1", b: "MCP" });
  await sleep(800);

  const path2 = clients.O1.graph.path("O1", "MCP");
  console.log(`Test 2 reroute after R1-MCP down: O1->MCP path = ${path2 ? path2.join("→") : "none"}`);
  console.log(`  convergence reported: ${convMs ?? "?"} ms (KPI#4 <=5000) -> ${convMs != null && convMs <= 5000 ? "PASS ✅" : "FAIL ❌"}\n`);

  // ---- Test 3: re-send and confirm new path is actually used end to end ----
  const got2 = new Promise((res) => {
    clients.MCP.handlers.packet = async (pkt) => {
      const p = await clients.MCP.secure.open(clients.MCP, pkt);
      res({ hopPath: pkt.hopPath, text: p.text });
    };
  });
  const s2 = await clients.O1.secure.seal(clients.O1, "MCP", { text: "after reroute" }, { type: "text" });
  clients.O1.send(makeEnvelope({ type: "text", priority: 3, src: "O1", dst: "MCP", ...s2 }));
  const r2 = await Promise.race([got2, sleep(2000).then(() => null)]);
  if (r2) console.log(`Test 3 delivery on new route: hopPath=${JSON.stringify(r2.hopPath)} -> ${r2.text === "after reroute" ? "PASS ✅" : "FAIL ❌"}`);
  else console.log("Test 3 FAILED: no packet after reroute ❌");

  process.exit(0);
}
function fail(m) {
  console.error(m);
  process.exit(1);
}
main();
