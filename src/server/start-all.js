// server/start-all.js — one-command demo backend.
// Starts the mesh-hub AND the headless static repeater R1 in a single process, so the
// presenter only needs to open browser tabs for the officers (O1..O5) and the MCP.
//
//   npm run demo
//
// Then open (Wi-Fi can be OFF the whole time):
//   http://localhost:8080/web/mcp.html
//   http://localhost:8080/web/officer.html?id=O1   (…O2 …O3 …O4 …O5)

import { Hub } from "./hub.js";
import { WebSocket } from "ws";
import { MeshClient } from "../shared/meshclient.js";

const PORT = process.env.PORT || 8080;

const hub = new Hub({ port: PORT });
await hub.start();

// bring up the static repeater R1 as a real headless relay node
const ws = new WebSocket(`ws://localhost:${PORT}`);
const r1 = new MeshClient({ nodeId: "R1", role: "repeater", ws });
r1.on("ready", () => console.log("  [R1] static repeater online - relaying for the mesh\n"));

console.log("  Open these tabs (laptop Wi-Fi may stay OFF):");
console.log(`    MCP     : http://localhost:${PORT}/web/mcp.html`);
console.log(`    MCP2    : http://localhost:${PORT}/web/mcp.html?id=MCP2   (federated, optional)`);
for (const id of ["O1", "O2", "O3", "O4", "O5"])
  console.log(`    ${id}      : http://localhost:${PORT}/web/officer.html?id=${id}`);
console.log("");
