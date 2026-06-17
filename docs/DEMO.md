# ResilientLink — ≤5-minute live demo script ("cellular blackout")

**Scenario:** the cellular network is down. A tactical team must keep encrypted comms with no
internet, no cloud, no carrier. Everything below runs on this one laptop.

## Setup (before you present)
```bash
npm install        # once
npm run demo       # starts hub + repeater R1
```
Open 6 tabs: `mcp.html`, and `officer.html?id=O1..O5`. Arrange MCP + O1 visibly.
**Now turn Wi-Fi/Ethernet OFF and leave it off for the whole demo.**

---

## 0:00 — "No network" (KPI #1)
- Point at the OS network indicator: **Wi-Fi is OFF.**
- Everything is already connected and live. *"No cloud, no carrier — this is a self-forming
  mesh. The RFP says cloud at runtime is disqualifying; there is none."*

## 0:30 — Real multi-hop routing (KPI #4)
- On **O1**, send tactical text to **MCP**. On MCP, show the received line's
  `hopPath: O1→O2→R1→MCP` — *"three real hops; the packet physically transited O2 and the
  repeater."*
- In the hub terminal press **Ctrl-C on… no —** instead, on the MCP map note the topology
  links. (Optional: stop the repeater process to show a reroute / clean failure, then restart.)
- *"When a node drops, routes reconverge in well under our 5-second target — ~0.2 s measured."*

## 1:15 — End-to-end encryption (the punchline)
- In a spare terminal: `npm run kpi` is overkill here — instead run the crypto proof:
  ```bash
  node test/m2-check.js      # (hub already running)
  ```
- Show the two printed lines: **the relay/hub sees only base64 ciphertext**; **only the MCP
  recovers the plaintext.** Show **"node without valid PSK is rejected."**
- *"The medium forwards bytes it cannot read. X25519 + XChaCha20-Poly1305, zero-trust
  admission. Handshake under a millisecond."*

## 2:00 — Push-To-Talk voice over 3 hops (KPI #2/#3)
- On **O1**, set PTT destination to the **talk-group**, hold the button, speak.
- Hear it on **O2–O5**; the traffic log shows `🔊 voice O1 … hop O1→O2→R1→… · ~70ms`.
- *"Real Opus, encrypted, multi-hop, with an adaptive jitter buffer and loss concealment —
  latency p95 under 250 ms."*

## 2:45 — MCP operator console (selective addressing, §B.2)
On the **MCP** tab, do all four quickly:
1. **Reassign talk-group** — move O3 from `alpha` to `bravo`; O3's tab shows the reassignment.
2. **1-to-1 channel** — send a direct order to O1 (P1).
3. **Geofenced broadcast** — click 3–4 points on the map to draw a zone around some officers,
   type a message, **Send to geofence** — only officers inside receive it.
4. **Duress / override** — hit the red **P0 broadcast**; every officer lights up; the dot
   turns red on the map.
- Switch to the **Incident audit log** tab — every command is recorded with a timestamp.

## 3:45 — QoS + store-and-forward under stress (KPI #8)
- In a terminal: `node test/m5-check.js` (hub running).
- Narrate the output: *"Under induced congestion, P0 and voice keep flowing while bulk backs
  up — P0 is never dropped. Take a node offline, message it, bring it back — the queued message
  is delivered. Telemetry delivery 100%."*

## 4:15 — Scale + KPI scorecard (KPI #5/#7/#9)
- `npm run kpi`
- Show the table: **50 officers + 5 repeaters + 1 MCP**, all KPIs **PASS** — latency,
  convergence, telemetry, handshake, cascade loss.

## 4:30 — Stretch (optional, pick the punchiest)
- **Spectrum jam** (most visual): on MCP, *Spectrum / jamming* → select **R1** → **Jam**. The
  link goes red, R1 is ringed "JAMMED", and the green `O1→MCP` route reroutes live around it.
  Send a text from O1 — its `hopPath` now avoids R1. **Restore** to recover.
- **Duress wake-phrase**: on O1, tick *Arm covert wake-phrase*, type `officer needs help` —
  O1's screen wipes to "DEVICE WIPED", MCP lights up officer-down P0 with `device WIPED`.
- **Federated MCP**: open `mcp.html?id=MCP2` — both posts show `federated ✓ synced` and the
  same map/positions, kept in sync over the encrypted `command` talk-group.

## 4:45 — Close
- *"Every logical layer of the RFP is real and measured, offline, on commodity hardware. The
  hardware tier and RF-range/battery KPIs are projected from datasheets — documented in
  ARCHITECTURE.md. Production swaps in Wi-Fi Aware + batman-adv, Double Ratchet + MLS, and an
  agency X.509 CA. Same protocol, same console."*

---

### One-liners to have ready
- *Why a hub?* "It's the radio medium, not a server — Wi-Fi Aware/batman-adv in the field. It
  forwards one hop at a time and can't read payloads."
- *Is the crypto real?* "Yes — libsodium X25519 + XChaCha20-Poly1305; the test prints the
  relay's ciphertext view."
- *Why JSON log, not Postgres?* "Zero-setup for an offline POC; trivially swappable."
