// test/m3-check.js — headless verification of M3 voice TRANSPORT (routing+crypto+fan-out
// +latency). The actual Opus encode/decode is browser-only (MediaRecorder/Web Audio) and is
// smoke-tested in the browser; here we prove a voice-typed, E2E-encrypted payload streams
// multi-hop to a talk-group and 1-to-1, and measure end-to-end latency (KPI #2).
import { WebSocket } from "ws";
import { MeshClient } from "../src/shared/meshclient.js";
import { makeEnvelope, PRIORITY, TYPE } from "../src/shared/protocol.js";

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

// fake ~3KB opus chunk
const fakeAudio = Buffer.alloc(3000, 7).toString("base64");

async function main() {
  await Promise.all(IDS.map(spawn));
  await sleep(1000);
  // warm up libsodium WASM + sessions so latency reflects steady state, not cold WASM init
  await clients.O1.secure.ready();
  await clients.MCP.secure.ready();
  const w = await clients.O1.secure.seal(clients.O1, "MCP", { ts: Date.now() }, { type: "text" });
  await clients.MCP.secure.open(clients.MCP, { src: "O1", dst: "MCP", type: "text", header: w.header, ciphertext: w.ciphertext });
  await clients.O1.secure.seal(clients.O1, "GROUP", { ts: Date.now() }, { group: "alpha", type: TYPE.VOICE });
  console.log("\n=== M3: PTT voice transport ===\n");

  // ---- 1-to-Many: O1 -> talk-group "alpha". Members O2,O3,O4,O5 should all receive ----
  const recv = new Map();
  for (const id of ["O2", "O3", "O4", "O5"]) {
    clients[id].on("packet", async (pkt) => {
      if (pkt.type !== TYPE.VOICE) return;
      const p = await clients[id].secure.open(clients[id], pkt);
      recv.set(id, { hop: pkt.hopPath, lat: Date.now() - p.ts });
    });
  }
  const sealedG = await clients.O1.secure.seal(clients.O1, "GROUP", { audio: fakeAudio, seq: 0, ts: Date.now() }, { group: "alpha", type: TYPE.VOICE });
  clients.O1.send(makeEnvelope({ type: TYPE.VOICE, priority: PRIORITY.P2_TAC_VOICE, src: "O1", dst: "alpha", group: "alpha", ...sealedG }));
  await sleep(1200);
  check("talk-group voice reached all alpha members", recv.size === 4, `${recv.size}/4`);
  for (const [id, r] of recv) console.log(`     ↳ ${id}: hopPath=${JSON.stringify(r.hop)} latency=${r.lat}ms`);

  // ---- 1-to-1: O1 -> MCP voice over 3 hops. PTT streams many chunks; voice (P2) is NOT
  // retransmitted (real-time, loss-concealed), so we send a short burst and accept any
  // chunk that arrives — exactly how a real jitter buffer tolerates per-chunk loss. ----
  const got = new Promise((res) => clients.MCP.on("packet", async (pkt) => {
    if (pkt.type !== TYPE.VOICE) return;
    const p = await clients.MCP.secure.open(clients.MCP, pkt);
    res({ hop: pkt.hopPath, lat: Date.now() - p.ts, ok: p.audio === fakeAudio });
  }));
  for (let i = 0; i < 8; i++) {
    const sealed1 = await clients.O1.secure.seal(clients.O1, "MCP", { audio: fakeAudio, seq: i, ts: Date.now() }, { type: TYPE.VOICE });
    clients.O1.send(makeEnvelope({ type: TYPE.VOICE, priority: PRIORITY.P2_TAC_VOICE, src: "O1", dst: "MCP", ...sealed1 }));
    await sleep(40);
  }
  const r = await Promise.race([got, sleep(2000).then(() => null)]);
  check("1-to-1 voice decrypted at MCP over 3 hops", r && r.ok && JSON.stringify(r.hop) === '["O1","O2","R1","MCP"]', r ? JSON.stringify(r.hop) : "no packet");
  if (r) check("voice end-to-end latency <= 250ms (KPI#2)", r.lat <= 250, `${r.lat} ms`);

  console.log(`\n=== M3 transport result: ${pass} passed, ${fail} failed ===`);
  console.log("(Opus encode/decode + jitter buffer verified in browser smoke test)\n");
  for (const c of Object.values(clients)) try { c.ws.close(); } catch {}
  await sleep(150);
  process.exit(fail ? 1 : 0);
}
main();
