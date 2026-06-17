# ResilientLink — Claude Code Build Brief (canonical spec)

> This is the complete, authoritative spec for the 12-hour, single-laptop, software-only
> proof-of-concept of "Project ResilientLink". Everything runs on ONE laptop, fully offline.

## 0. Mission
Build a fully offline, software-only simulation of an Offline Hybrid Mesh Network (OHMN)
for tactical police comms. One laptop, no internet (airplane mode). Demonstrate end to end:
- 5 simulated officer devices, 1 static repeater, 1 Mobile Command Post (MCP) console
- Encrypted Push-to-Talk voice across >=3 hops
- Real multi-hop routing, real end-to-end crypto, QoS prioritization, store-and-forward
  telemetry, and an operator console with a live officer map + selective addressing

Satisfies RFP Deliverable #1 (3-hop voice, 1 MCP, 5 officers, 1 repeater). Simulated
officer devices are explicitly allowed. We do NOT build physical hardware (documented
deviation, see ARCHITECTURE.md §Deviations).

## 1. Hard constraints (do not violate)
1. One language: JavaScript. Node.js for mesh/relay/repeater/MCP-backend; vanilla HTML+JS for UIs.
2. No build tooling. No React/Vite/Webpack/TypeScript. Plain ES modules served statically.
3. Must run fully offline. No runtime calls to any external host/CDN/cloud. Vendor deps locally.
4. Crypto must be real and end-to-end — the relay server provably cannot read payloads.
5. Multi-hop must be real. Packets traverse intermediate nodes hop-by-hop; server forwards
   only to the next hop. No teleporting packets straight to the destination.
6. Keep it demoable at every milestone.

## 2. Architecture
Local Node.js server (`mesh-hub`) models the wireless medium: holds an adjacency matrix
(which node IDs can hear which), runs a link-state/BFS router to compute next hops, forwards
each packet to ONLY its next-hop node, injecting per-hop latency and loss to model RF.
Officer devices and MCP are browser tabs over WebSocket. The static repeater is a headless
Node client that only relays. Each node holds its own keys; all payloads are encrypted
end-to-end so mesh-hub and relays forward ciphertext they cannot read.

### Forced topology (real 3-hop path)
```
O1 -- O2 -- R1(repeater) -- MCP
O3 -- O2
O4 -- R1
O5 -- MCP
```
O1 -> MCP = 3 hops (O1->O2->R1->MCP). Adjacency editable at runtime to demo convergence.

## 3. Tech stack (exact)
- Runtime: Node.js 20+, npm.
- Deps: `ws`, `libsodium-wrappers` (Ed25519, X25519 via crypto_kx, XChaCha20-Poly1305), `uuid`.
- Voice: browser MediaRecorder('audio/webm;codecs=opus') + decodeAudioData/Web Audio. No native codec.
- Map: HTML5 Canvas or inline SVG coordinate grid (no tile downloads). Default canvas.
- Static serving: tiny static file handler in the same Node process (express allowed if faster).
- Persistence: in-memory + JSON file for incident log (documented deviation from PostgreSQL).

## 4. Repo structure
```
resilientlink/
  package.json
  server/   hub.js router.js qos.js repeater.js incidentlog.js
  shared/   protocol.js crypto.js
  web/      officer.html officer.js mcp.html mcp.js vendor/
  test/     kpi-harness.js
  README.md ARCHITECTURE.md
```

## 5. Protocol envelope (shared/protocol.js)
```js
{
  id, type:"voice"|"text"|"telemetry"|"media"|"control"|"hello"|"route",
  priority:0..6, src:nodeId, dst:nodeId|groupId|"BROADCAST"|{geofence:[[lat,lon]]},
  group, ttl:8, hopPath:[], seq:int, ts:epochMs, ciphertext:base64, nonce/header
}
```
Relays only touch routing fields; ciphertext is opaque. Pad ciphertext to fixed buckets
(256/1024/8192 B) for metadata minimization.

## 6. Build order — milestones
- M0 (~45m) Offline skeleton: npm init, deps, hub.js serves web/ + WS, officer tab hello round-trip. Accept: works Wi-Fi OFF.
- M1 (~90m) Real multi-hop routing: adjacency matrix + router.js (BFS next-hop). Forward next-hop-only, append hopPath, decrement ttl. Accept: O1->MCP hopPath:[O1,O2,R1,MCP]; kill R1 reroutes/fails cleanly; log convergence time (KPI#4).
- M2 (~120m) E2E crypto: Ed25519 identity; crypto_kx handshake -> session key; XChaCha20-Poly1305. Admission = valid PSK + recognized identity. seq + dedup by id. Accept: MCP reads O1 text; hub/R1 see only ciphertext (print it); no-PSK node rejected; handshake <=500ms (KPI#9).
- M3 (~120m) PTT voice >=3 hops: hold-to-talk -> Opus chunks -> encrypt -> route -> decrypt -> Web Audio. Adaptive jitter buffer 60-120ms; conceal lost chunks. Talk-group + 1-to-1. Accept: audible PTT O1->group 3 hops; measure latency (KPI#2 <=250ms) + 10% loss behavior (KPI#3).
- M4 (~120m) MCP console: canvas map w/ moving officer dots; reassign talk-group; 1-to-1 voice/text; geofenced broadcast (polygon); duress/override broadcast. Append every command to incident audit log. Accept: all four actions work end to end.
- M5 (~75m) Telemetry + QoS + S&F: 30s GPS pings (<=64B); qos.js strict priority queue (§8); P0 never dropped; queue + forward when node returns; dedup by id. Accept: under congestion P0/voice flow while bulk delayed; telemetry after rejoin; delivery >=99% within 60s (KPI#8).
- M6 (~60m) KPI harness: 50 virtual headless nodes + 5 repeaters in-process; print latency p50/p95, convergence, telemetry %, handshake, cascade loss. Accept: clean KPI table pass/fail vs targets.
- M7 (~60m) Demo + docs: README (run + MIT), ARCHITECTURE (protocol, threat model, deviations), demo script, cellular-blackout scenario.

### Cut order if behind
Voice multi-hop -> text multi-hop + voice 1-hop. Full handshake -> PSK sealed-box AEAD.
50-node harness -> 10-node. Geofenced broadcast -> talk-group only.
NEVER cut: offline operation, real multi-hop, real E2E encryption, the MCP map.

## 7. Feature->RFP mapping (see ARCHITECTURE.md for deviations)
A.1 routing -> link-state + BFS next-hop w/ ETX-like metric; converge <=5s.
A.3 topology -> adjacency matrix; phone-as-transient-relay; bidirectional routes.
B.1 PTT -> Opus; jitter buffer 50-200ms; loss concealment; 1-to-Many/Cluster/1-to-1.
B.2 selective routing -> all four operator actions in M4.
B.3 telemetry/media -> Bundle-Protocol-style S&F; UUID dedup; at-least-once; priority queue.
C.1 zero-trust -> Ed25519 identity + rotated PSK + identity check; drop on missing PSK/unknown id; gossiped revocation list; replay protection via seq.
C.2 E2E -> X25519 ECDH + XChaCha20-Poly1305.
C.3 metadata min -> rotating node IDs, padded sizes, optional cover traffic on PTT idle.
C.4 duress -> duress-PIN -> P0 broadcast + local wipe flag.

## 8. QoS matrix (qos.js — implement exactly)
| P | Class | Traffic | Drop policy |
|---|---|---|---|
| P0 | Emergency | officer-down, duress, MCP-override | Never drop |
| P1 | Command voice | MCP->officer 1-to-1, MCP->group | drop after 200ms |
| P2 | Tactical voice | officer->group PTT | drop after 300ms |
| P3 | Real-time text | tactical chat, ack-required | retry 3x |
| P4 | Telemetry | GPS, status | queue + S&F |
| P5 | Media | WebP/AVIF imagery | queue + S&F |
| P6 | Bulk/sync | log sync, cert/OTA | best-effort |
Strict priority dequeue; ECN-style congestion flag over blind tail-drop. Telemetry never
blocks voice; media never blocks telemetry.

## 9. KPI targets (print in harness)
1. Zero-network dependability -> 100% core functions Wi-Fi off (demoed)
2. E2E voice latency -> <=250ms p95, >=3 hops
3. Voice MOS -> >=3.5 at 10% loss, 3 hops (qualitative)
4. Routing convergence -> <=5s after join/loss
5. Scalability -> 50 nodes + 5 repeaters, cascade loss <=2%
6. Battery >=8h (N/A sim — projected from datasheets)
7. Time-to-join -> <=30s cold start (authenticated)
8. Telemetry delivery -> >=99% within 60s
9. Crypto handshake -> <=500ms per peer
10. Range >=200m Wi-Fi / >=2km LoRa (N/A sim — projected)

## 10. Deviations (verbatim into ARCHITECTURE.md)
The hardware tier (GL.iNet/OpenWrt repeaters, ESP32-S3+LoRa SX1262, Raspberry Pi CM4,
batteries, IP54 enclosures) and physical-RF KPIs (range, 8h battery) are specified and
projected from datasheets but not built, owing to a single-laptop, 12-hour budget. All
logical layers — multi-hop routing, E2E crypto, zero-trust admission, QoS, PTT voice,
store-and-forward telemetry — are fully implemented and validated in offline emulation.
Production substitutions: localhost medium -> Wi-Fi Aware (NAN) + batman-adv/802.11s;
per-session AEAD -> Double Ratchet (1-to-1) + MLS RFC 9420 (talk-groups); local signing
key -> X.509 w/ agency root CA + OCSP-style revocation. PQ migration (Kyber/Dilithium)
discussed but out of scope.

## 11. Threat model (ARCHITECTURE.md)
T1 passive eavesdrop -> E2E AEAD + padding + rotating IDs.
T2 active injection -> identity check + AEAD auth tag + PSK.
T3 replay -> per-link seq/counters + UUID dedup.
T4 rogue admission -> identity verification + revocation list.
T5 single-band jamming -> multi-path reroute.
T6 device compromise -> forward secrecy via per-session keys + group rekey on membership change.

## 12. Guardrails / non-goals
- No frontend build step, TypeScript, or DB server.
- No external/CDN/cloud at runtime — vendor everything.
- Do not fake multi-hop or encryption; both real and provable on screen.
- Don't rabbit-hole on full Noise/Double-Ratchet/MLS/Codec2 — ship simplified-but-real, note production path.
- Optimize for a flawless 3-minute live demo over feature count.

## 13. Stretch (only after M0-M7)
Pick one: duress wake-phrase -> auto P0 / federated second MCP / spectrum-jam reroute sim.
