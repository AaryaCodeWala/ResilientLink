# ResilientLink — Offline Hybrid Mesh Network (OHMN) POC

A **fully offline, software-only** proof-of-concept of a tactical police comms mesh, runnable
on **one laptop with no internet** (airplane mode). It demonstrates, end to end:

- **5 simulated officer devices + 1 static repeater + 1 Mobile Command Post (MCP)**
- **Encrypted Push-to-Talk voice across ≥3 hops**
- Real multi-hop routing, real end-to-end cryptography, zero-trust admission, QoS
  prioritization, store-and-forward telemetry, and an operator console with a live officer
  map + selective addressing.

This satisfies RFP **Deliverable #1** (3-hop voice, 1 MCP, 5 officers, 1 repeater). Officer
devices are *simulated*, which the RFP explicitly permits. The physical hardware tier is
specified and projected from datasheets but **not built** — see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
§Deviations.

> License: **MIT** (see [LICENSE](LICENSE)). Stack: Node.js + vanilla HTML/JS, no build step,
> no database, no cloud, all dependencies vendored locally.

---

## Quick start

```bash
npm install          # one-time; installs ws, libsodium-wrappers, uuid (then go offline)
npm run demo         # starts the mesh-hub + the headless repeater R1
```

Then open these tabs (you may turn **Wi-Fi OFF** first — everything is localhost):

| Role | URL |
|------|-----|
| MCP console | http://localhost:8080/web/mcp.html |
| Officer O1 | http://localhost:8080/web/officer.html?id=O1 |
| Officer O2 | http://localhost:8080/web/officer.html?id=O2 |
| Officer O3 | http://localhost:8080/web/officer.html?id=O3 |
| Officer O4 | http://localhost:8080/web/officer.html?id=O4 |
| Officer O5 | http://localhost:8080/web/officer.html?id=O5 |

Open **all 5 officers + the MCP** so the mesh is fully populated. The forced topology gives a
real 3-hop path **O1 → O2 → R1 → MCP**.

> Mic permission is requested the first time you Hold-To-Talk. Chrome/Edge work best for
> `MediaRecorder('audio/webm;codecs=opus')`.

## Run the tests / KPIs

```bash
npm test             # runs every milestone check against a fresh hub + the KPI harness
npm run kpi          # just the scalability/KPI harness (50 officers + 5 repeaters + 1 MCP)
```

The KPI harness prints a table mapping each measured metric to its RFP §5 target with
pass/fail. Latest local run: **all measured KPIs PASS** (latency p95 ≤250 ms over ≥3 hops,
convergence ≤5 s, telemetry ≥99 %, handshake ≤500 ms, cascade loss ≤2 %).

---

## What to look for in the demo (proof it's real)

1. **Offline** — disable Wi-Fi/Ethernet before opening tabs; everything keeps working.
2. **Real multi-hop** — every received frame shows its `hopPath`, e.g. `O1→O2→R1→MCP`.
   Kill the repeater (Ctrl-C) or edit topology and watch routes reconverge.
3. **Real E2E crypto** — the relay/hub only ever see base64 ciphertext (printed by the M2
   test); only the addressed node can decrypt. A node without the network PSK is rejected.
4. **PTT voice ≥3 hops** — hold-to-talk on O1 to the talk-group; hear it on O2…O5/MCP.
5. **MCP console** — live map from telemetry; reassign talk-groups, open 1-to-1 channels,
   draw a **geofence** and broadcast only to officers inside it, fire a **P0 duress/override**.
6. **QoS + store-and-forward** — under congestion, P0/voice keep flowing while bulk backs up;
   take a node offline, message it, bring it back — the queued message is delivered.

### Stretch features (§13 — all three built)
7. **Spectrum-jam → live reroute** — on the MCP, pick **R1** in the *Spectrum / jamming* panel
   and hit **Jam**. The link turns red, the node is ringed "JAMMED", and the green live
   `O1→MCP` route visibly reroutes around it (converges in ms). **Restore** brings it back.
8. **Duress wake-phrase / panic gesture** — on an officer, tick *Arm covert wake-phrase*, then
   type **`officer needs help`** or press **`` ` ``** (backtick) 3× fast. It fires a P0
   officer-down beacon and triggers a simulated **local device wipe** overlay. Fully offline —
   no cloud speech (production uses an on-device wake-word model).
9. **Federated second MCP** — open `mcp.html?id=MCP2`. The two command posts **sync incident
   state** (officer positions, duress, group assignments) over the mesh on the encrypted
   `command` talk-group; each shows a `federated ✓ synced` badge.

See [docs/DEMO.md](docs/DEMO.md) for the tight ≤5-minute "cellular blackout" script.

---

## Repo layout

```
src/
  server/   hub.js (medium+router+QoS) · router.js · qos.js · repeater.js
            incidentlog.js · start-all.js
  shared/   protocol.js (envelope) · crypto.js (X25519 + XChaCha20-Poly1305)
            admission.js (network PSK) · meshclient.js (node engine + ARQ) · sodium.js
  web/      officer.html/.js · mcp.html/.js · voice.js · vendor/ (libsodium, served locally)
test/       kpi-harness.js · run-all.js · m1..m5-check.js · stretch-check.js
tools/      make-ppt.js (generates the slide deck)
docs/       ARCHITECTURE.md · DEMO.md
dist/       ResilientLink.pptx (and any release .zip archives)
.claude/    BUILD_BRIEF.md (the canonical spec)
```

Architecture, protocol choices, threat model, and deviations: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.
