// server/repeater.js
// The "static repeater" R1 — a headless Node mesh node that only relays. It runs the same
// MeshClient engine as the officer/MCP tabs, so its forwarding behaviour is identical and
// honest: it receives each frame over a (modeled) radio link, appends itself to hopPath,
// decrements TTL, and transmits to the next hop. It never originates traffic and, like the
// hub, it forwards ciphertext it cannot read.

import { WebSocket } from "ws";
import { MeshClient } from "../shared/meshclient.js";

const NODE_ID = process.env.REPEATER_ID || process.argv[2] || "R1";
const URL = process.env.HUB_URL || "ws://localhost:8080";

const ws = new WebSocket(URL);
const client = new MeshClient({ nodeId: NODE_ID, role: "repeater", ws });

client.on("ready", () => {
  console.log(`[${NODE_ID}] repeater online; relaying for the mesh.`);
});
client.on("packet", (pkt) => {
  // a packet addressed to the repeater itself (rare) — just acknowledge in the log
  console.log(`[${NODE_ID}] consumed ${pkt.type} ${pkt.id.slice(0, 8)} hopPath=${pkt.hopPath}`);
});
client.on("dropped", (pkt, why) => {
  console.log(`[${NODE_ID}] dropped ${pkt.type} (${why})`);
});

ws.on("close", () => {
  console.log(`[${NODE_ID}] disconnected.`);
  process.exit(0);
});
ws.on("error", (e) => console.error(`[${NODE_ID}] error:`, e.message));
