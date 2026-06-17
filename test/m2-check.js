// test/m2-check.js — headless verification of M2 end-to-end crypto + admission.
// Assumes the hub is running on ws://localhost:8080.
import { WebSocket } from "ws";
import { MeshClient } from "../src/shared/meshclient.js";
import { makeEnvelope } from "../src/shared/protocol.js";

const URL = process.env.HUB_URL || "ws://localhost:8080";
const IDS = ["O1", "O2", "O3", "O4", "O5", "R1", "MCP"];
const clients = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => {
  console.log(`  ${ok ? "PASS ✅" : "FAIL ❌"}  ${name}${extra ? "  — " + extra : ""}`);
  ok ? pass++ : fail++;
};

function spawn(id) {
  const ws = new WebSocket(URL);
  const role = id === "MCP" ? "mcp" : id.startsWith("R") ? "repeater" : "officer";
  const c = new MeshClient({ nodeId: id, role, group: id === "MCP" ? "command" : "alpha", ws });
  clients[id] = c;
  return new Promise((res) => c.on("ready", () => res(c)));
}

async function main() {
  await Promise.all(IDS.map(spawn));
  await sleep(400);
  console.log("\n=== M2: End-to-end crypto ===\n");

  // ---- Test 1: encrypted text O1->MCP over 3 hops; relay R1 sees only ciphertext ----
  let relaySaw = null;
  clients.R1.on("packet", () => {}); // R1 normally relays (not addressed to it)
  // intercept what R1 relays by wrapping its route: capture the packet on deliver
  const origDeliver = clients.R1._onDeliver.bind(clients.R1);
  clients.R1._onDeliver = (pkt, sf) => { if (pkt.type === "text") relaySaw = JSON.parse(JSON.stringify(pkt)); return origDeliver(pkt, sf); };

  const got = new Promise((res) => clients.MCP.on("packet", async (pkt) => {
    if (pkt.type !== "text") return;
    try { res({ pkt, payload: await clients.MCP.secure.open(clients.MCP, pkt) }); }
    catch (e) { res({ pkt, err: e.message }); }
  }));

  const sealed = await clients.O1.secure.seal(clients.O1, "MCP", { text: "SECRET: rendezvous at grid 7" }, { type: "text" });
  clients.O1.send(makeEnvelope({ type: "text", priority: 3, src: "O1", dst: "MCP", ...sealed }));

  const r = await Promise.race([got, sleep(2500).then(() => null)]);
  check("encrypted text decrypts at MCP", r && r.payload?.text === "SECRET: rendezvous at grid 7", r?.payload?.text || r?.err);
  check("packet traversed 3 hops", r && JSON.stringify(r.pkt.hopPath) === '["O1","O2","R1","MCP"]', JSON.stringify(r?.pkt?.hopPath));

  // relay opacity: R1 saw the frame but its ciphertext is opaque base64, and R1 cannot decrypt
  await sleep(50);
  let relayCanDecrypt = false;
  if (relaySaw) {
    try { await clients.R1.secure.open(clients.R1, relaySaw); relayCanDecrypt = true; } catch { relayCanDecrypt = false; }
  }
  check("relay R1 forwarded the frame", !!relaySaw);
  check("relay R1 CANNOT decrypt payload (E2E)", relaySaw && !relayCanDecrypt);
  console.log(`     ↳ ciphertext as seen by relay/hub: ${relaySaw ? relaySaw.ciphertext.slice(0, 56) + "…" : "n/a"}`);
  console.log(`     ↳ plaintext recovered only by MCP : "${r?.payload?.text}"`);

  // ---- Test 2: handshake time (KPI #9 <= 500ms) ----
  const hsMs = clients.O1.secure.lastHandshakeMs;
  check(`crypto handshake <= 500ms (KPI#9)`, hsMs <= 500, `${hsMs.toFixed(2)} ms`);

  // ---- Test 3: a node WITHOUT the network PSK is rejected ----
  const rejected = await new Promise((res) => {
    const ws = new WebSocket(URL);
    ws.on("open", () => ws.send(JSON.stringify({
      kind: "register", nodeId: "ROGUE", role: "officer", group: "alpha",
      signPk: "AAAA", kxPk: "BBBB", admissionTag: "Zm9yZ2VkLXRhZw==", // forged
    })));
    ws.on("message", (raw) => { const m = JSON.parse(raw.toString()); if (m.kind === "rejected") res(true); });
    setTimeout(() => res(false), 1500);
  });
  check("node without valid PSK is rejected (zero-trust)", rejected);

  // ---- Test 4: replay / at-least-once dedup (same id delivered twice -> consumed once) ----
  let consumed = 0;
  clients.O5.on("packet", (pkt) => { if (pkt.type === "text") consumed++; });
  await sleep(50);
  const s2 = await clients.MCP.secure.seal(clients.MCP, "O5", { text: "ping" }, { type: "text" });
  const env = makeEnvelope({ type: "text", priority: 3, src: "MCP", dst: "O5", ...s2 });
  clients.MCP.send(env);
  await sleep(200);
  // resend the exact same envelope (replay)
  clients.MCP.send(JSON.parse(JSON.stringify({ ...env, hopPath: [] })));
  await sleep(400);
  check("replayed packet (same id) consumed exactly once", consumed === 1, `consumed=${consumed}`);

  console.log(`\n=== M2 result: ${pass} passed, ${fail} failed ===\n`);
  process.exit(fail ? 1 : 0);
}
main();
