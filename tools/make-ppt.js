// tools/make-ppt.js — generates ResilientLink.pptx (a presentation explaining the project).
//   node tools/make-ppt.js
import pptxgen from "pptxgenjs";

const C = {
  bg: "0B0E14", panel: "131826", panel2: "1B2233", line: "28324A",
  txt: "E6ECF7", muted: "8FA0C0", accent: "4EA1FF", good: "45D39A",
  warn: "FFCE4E", bad: "FF5F6D", violet: "9B8CFF", white: "FFFFFF",
};
const FONT = "Segoe UI";
const MONO = "Consolas";

const p = new pptxgen();
p.defineLayout({ name: "W", width: 13.333, height: 7.5 });
p.layout = "W";
p.author = "Project ResilientLink";
p.company = "ResilientLink";
p.title = "ResilientLink — Offline Hybrid Mesh Network POC";

// ---- master / background ----
function bg(slide, dark = C.bg) {
  slide.background = { color: dark };
}
function accentBar(slide) {
  slide.addShape("rect", { x: 0, y: 0, w: 0.18, h: 7.5, fill: { color: C.accent } });
}
function header(slide, kicker, title) {
  accentBar(slide);
  slide.addText(kicker.toUpperCase(), { x: 0.6, y: 0.35, w: 12, h: 0.3, fontFace: MONO, fontSize: 11, color: C.accent, charSpacing: 2 });
  slide.addText(title, { x: 0.55, y: 0.62, w: 12.2, h: 0.8, fontFace: FONT, fontSize: 26, bold: true, color: C.txt });
}
function footer(slide, n) {
  slide.addText("ResilientLink · Offline Hybrid Mesh Network (OHMN) — software-only POC", { x: 0.6, y: 7.08, w: 10, h: 0.3, fontFace: FONT, fontSize: 9, color: C.muted });
  slide.addText(String(n), { x: 12.4, y: 7.08, w: 0.6, h: 0.3, fontFace: FONT, fontSize: 9, color: C.muted, align: "right" });
}
let N = 0;
function slide(kicker, title) {
  const s = p.addSlide();
  bg(s);
  if (kicker !== null) { header(s, kicker, title); footer(s, ++N); }
  return s;
}
// a rounded "card" with title + bullet lines
function card(s, x, y, w, h, title, lines, opts = {}) {
  s.addShape("roundRect", { x, y, w, h, rectRadius: 0.08, fill: { color: opts.fill || C.panel }, line: { color: opts.line || C.line, width: 1 } });
  if (title) s.addText(title, { x: x + 0.18, y: y + 0.12, w: w - 0.36, h: 0.35, fontFace: FONT, fontSize: opts.titleSize || 13, bold: true, color: opts.titleColor || C.accent });
  if (lines && lines.length) {
    s.addText(lines.map((t) => ({ text: typeof t === "string" ? t : t.text, options: { bullet: opts.bullet === false ? false : { code: "2022", indent: 12 }, color: (t.color) || C.txt, fontSize: opts.fontSize || 11.5, fontFace: FONT, breakLine: true, paraSpaceAfter: 4 } })),
      { x: x + 0.2, y: y + (title ? 0.5 : 0.16), w: w - 0.4, h: h - (title ? 0.6 : 0.3), valign: "top" });
  }
}
function pill(s, x, y, w, text, color) {
  s.addShape("roundRect", { x, y, w, h: 0.34, rectRadius: 0.17, fill: { color: C.panel2 }, line: { color, width: 1 } });
  s.addText(text, { x, y, w, h: 0.34, align: "center", valign: "middle", fontFace: MONO, fontSize: 10.5, color });
}
function node(s, x, y, label, color, r = 0.28) {
  s.addShape("ellipse", { x: x - r, y: y - r, w: r * 2, h: r * 2, fill: { color }, line: { color: C.bg, width: 1.5 } });
  s.addText(label, { x: x - 0.5, y: y + r + 0.02, w: 1.0, h: 0.25, align: "center", fontFace: MONO, fontSize: 10, color: C.txt });
}
function link(s, x1, y1, x2, y2, color = "2B3A5E", w = 2, dash) {
  s.addShape("line", { x: x1, y: y1, w: x2 - x1, h: y2 - y1, line: { color, width: w, dashType: dash || "solid" } });
}

// =====================================================================================
// 1 — TITLE
// =====================================================================================
{
  const s = p.addSlide();
  bg(s);
  s.addShape("rect", { x: 0, y: 0, w: 13.333, h: 0.12, fill: { color: C.accent } });
  s.addShape("rect", { x: 0, y: 7.38, w: 13.333, h: 0.12, fill: { color: C.accent } });
  s.addText("PROJECT", { x: 0.9, y: 2.0, w: 11, h: 0.4, fontFace: MONO, fontSize: 16, color: C.accent, charSpacing: 6 });
  s.addText("ResilientLink", { x: 0.85, y: 2.4, w: 11.6, h: 1.2, fontFace: FONT, fontSize: 60, bold: true, color: C.white });
  s.addText("An Offline Hybrid Mesh Network (OHMN) for tactical police comms", { x: 0.9, y: 3.7, w: 11.5, h: 0.6, fontFace: FONT, fontSize: 22, color: C.txt });
  s.addText("Fully offline · real multi-hop routing · end-to-end encrypted · runs on one laptop", { x: 0.9, y: 4.35, w: 11.5, h: 0.5, fontFace: FONT, fontSize: 15, color: C.muted });
  pill(s, 0.9, 5.2, 2.6, "5 officers + repeater + MCP", C.good);
  pill(s, 3.65, 5.2, 2.4, "≥3-hop encrypted voice", C.good);
  pill(s, 6.2, 5.2, 2.1, "zero cloud · zero RF", C.warn);
  pill(s, 8.45, 5.2, 2.3, "software-only POC", C.accent);
  s.addText("Satisfies RFP Deliverable #1 — simulated officer devices (explicitly permitted)", { x: 0.9, y: 6.4, w: 11, h: 0.4, fontFace: FONT, fontSize: 12, italic: true, color: C.muted });
}

// =====================================================================================
// 2 — THE PROBLEM
// =====================================================================================
{
  const s = slide("The problem", "When the network dies, the mission can't");
  card(s, 0.6, 1.7, 6.0, 2.3, "The scenario", [
    "Disasters, riots, dead zones, deliberate jamming → cellular & cloud go down.",
    "Tactical teams still need encrypted voice, location and command coordination.",
    "Anything that depends on a tower, a SIM, or the internet is a single point of failure.",
  ]);
  card(s, 6.8, 1.7, 5.95, 2.3, "The requirement (RFP)", [
    "A self-forming mesh that works with NO internet and NO cloud at runtime.",
    "Multi-hop relays, end-to-end crypto, zero-trust admission, QoS, telemetry.",
    "A command console with a live map and selective addressing.",
  ]);
  card(s, 0.6, 4.2, 12.15, 2.5, "What ResilientLink proves", [
    { text: "Every LOGICAL layer of that system, built and measured end-to-end — offline, on one laptop.", color: C.good },
    "5 simulated officer devices + 1 static repeater + 1 Mobile Command Post (MCP).",
    "Push-To-Talk voice carried across a real 3-hop path, encrypted so relays cannot read it.",
    { text: "Hardware tier (LoRa/OpenWrt radios, batteries) is specified & datasheet-projected — not built. Documented honestly.", color: C.warn },
  ], { fontSize: 12.5 });
}

// =====================================================================================
// 3 — WHAT WE BUILT (at a glance)
// =====================================================================================
{
  const s = slide("At a glance", "What the project does");
  const items = [
    ["Real multi-hop routing", "Link-state + Dijkstra; packets physically transit each node. hopPath proves it.", C.accent],
    ["End-to-end encryption", "X25519 + XChaCha20-Poly1305. The relay forwards ciphertext it cannot read.", C.good],
    ["Zero-trust admission", "Network PSK + device identity checked at join; rogue nodes dropped.", C.violet],
    ["PTT voice ≥3 hops", "Real Opus, encrypted, jitter-buffered, talk-group + 1-to-1.", C.accent],
    ["MCP command console", "Live officer map, talk-group reassign, 1-to-1, geofence, P0 override.", C.good],
    ["QoS + store-&-forward", "Strict priority (P0 never dropped); queue & deliver to nodes that return.", C.violet],
  ];
  let x = 0.6, y = 1.7;
  items.forEach((it, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    card(s, 0.6 + col * 4.12, 1.7 + row * 2.35, 3.9, 2.1, it[0], [it[1]], { titleColor: it[2], fontSize: 12.5, bullet: false });
  });
  s.addText("…plus three stretch features: spectrum-jam reroute, duress wake-phrase, and a federated 2nd MCP.", { x: 0.6, y: 6.5, w: 12, h: 0.35, fontFace: FONT, fontSize: 12, italic: true, color: C.muted });
}

// =====================================================================================
// 4 — ARCHITECTURE
// =====================================================================================
{
  const s = slide("Architecture", "One laptop models the whole mesh");
  // three layers
  card(s, 0.6, 1.65, 12.15, 1.5, "Browser tabs = devices", [], { });
  s.addText([
    { text: "Officer ×5", options: { fontFace: MONO, fontSize: 12, color: C.accent } },
    { text: "   ·   ", options: { color: C.muted } },
    { text: "MCP console", options: { fontFace: MONO, fontSize: 12, color: C.good } },
    { text: "   ·   ", options: { color: C.muted } },
    { text: "MCP2 (federated)", options: { fontFace: MONO, fontSize: 12, color: C.good } },
  ], { x: 0.9, y: 2.05, w: 11, h: 0.4 });
  s.addText("Vanilla HTML + ES modules · WebSocket · libsodium WASM (vendored, served locally — no CDN)", { x: 0.9, y: 2.5, w: 11.5, h: 0.4, fontFace: FONT, fontSize: 11.5, color: C.muted });

  card(s, 0.6, 3.35, 12.15, 1.55, "mesh-hub  (Node.js) — models the wireless MEDIUM, not a server", [], {});
  s.addText([
    { text: "• Adjacency matrix (who can hear whom)   • injects per-hop latency + loss\n", options: { fontSize: 11.5, color: C.txt } },
    { text: "• Forwards each frame to ONE next-hop only   • runs the QoS scheduler\n", options: { fontSize: 11.5, color: C.txt } },
    { text: "• Floods link-state so each node routes itself   • NEVER reads ciphertext", options: { fontSize: 11.5, color: C.txt } },
  ], { x: 0.9, y: 3.75, w: 11.5, h: 1.05, valign: "top" });

  card(s, 0.6, 5.1, 12.15, 1.5, "Headless repeater R1 (Node) — a real relay node", [], {});
  s.addText("Runs the same mesh engine as the browser nodes; receives, appends to hopPath, decrements TTL, forwards. Like the hub, it relays ciphertext it cannot decrypt.", { x: 0.9, y: 5.5, w: 11.5, h: 0.9, fontFace: FONT, fontSize: 11.5, color: C.txt, valign: "top" });

  s.addText("Field mapping: the hub's role → Wi-Fi Aware (NAN) + batman-adv/802.11s on phones & OpenWrt repeaters.", { x: 0.6, y: 6.62, w: 12, h: 0.3, fontFace: FONT, fontSize: 11, italic: true, color: C.warn });
}

// =====================================================================================
// 5 — TOPOLOGY / MULTI-HOP
// =====================================================================================
{
  const s = slide("Real multi-hop", "A genuine 3-hop path — no teleporting packets");
  // draw topology
  const ox = 1.2, oy = 2.6, sx = 2.0, sy = 1.5;
  const P = {
    O1: [ox, oy + sy], O2: [ox + sx, oy + sy * 0.6], O3: [ox + sx * 0.8, oy + sy * 1.8],
    R1: [ox + sx * 2.4, oy + sy * 0.5], O4: [ox + sx * 2.2, oy + sy * 1.9],
    MCP: [ox + sx * 3.7, oy], O5: [ox + sx * 3.6, oy + sy * 1.6],
  };
  // links
  const L = [["O1", "O2"], ["O2", "R1"], ["R1", "MCP"], ["O3", "O2"], ["O4", "R1"], ["O5", "MCP"], ["O3", "O5"]];
  for (const [a, b] of L) link(s, P[a][0], P[a][1], P[b][0], P[b][1]);
  // primary route highlight
  for (const [a, b] of [["O1", "O2"], ["O2", "R1"], ["R1", "MCP"]]) link(s, P[a][0], P[a][1], P[b][0], P[b][1], C.good, 3.5);
  const col = (id) => id === "MCP" ? C.warn : id === "R1" ? C.violet : C.accent;
  for (const id of Object.keys(P)) node(s, P[id][0], P[id][1], id, col(id));
  card(s, 8.9, 1.7, 3.85, 2.0, "O1 → MCP = 3 hops", [
    { text: "hopPath: O1→O2→R1→MCP", color: C.good },
    "Each relay appends itself + decrements TTL.",
    "The hub moves a packet ONE hop at a time.",
  ], { fontSize: 11.5 });
  card(s, 8.9, 3.85, 3.85, 2.0, "Self-healing", [
    "Kill a node/link → routes reconverge.",
    { text: "Measured convergence: ~0.2 s (target ≤5 s).", color: C.warn },
    "ETX-like metric prefers reliable links.",
  ], { fontSize: 11.5 });
  s.addText("Green = live primary route · thin grey = redundant backbone (used when R1 is jammed)", { x: 0.6, y: 6.5, w: 12, h: 0.3, fontFace: FONT, fontSize: 11, italic: true, color: C.muted });
}

// =====================================================================================
// 6 — CRYPTO (the punchline)
// =====================================================================================
{
  const s = slide("Security", "End-to-end crypto — the relay can't read the traffic");
  card(s, 0.6, 1.7, 6.0, 2.4, "How it works", [
    "Each device: Ed25519 identity + X25519 (crypto_kx) keypair.",
    "First contact derives a per-pair session key (the 'handshake', <1 ms).",
    "Payloads sealed with XChaCha20-Poly1305 AEAD; AAD binds routing fields.",
    "Talk-group / broadcast use depot keys the hub never receives.",
  ], { fontSize: 12 });
  card(s, 6.8, 1.7, 5.95, 2.4, "Zero-trust admission (§C.1)", [
    "Join = prove possession of the network PSK (HMAC over identity).",
    "Hub verifies & drops nodes that can't — rogue node rejected.",
    { text: "PSK is used ONLY for admission, never for payloads.", color: C.good },
    "→ a hub holding the PSK still cannot read end-to-end traffic.",
  ], { fontSize: 12 });
  // proof strip
  s.addShape("roundRect", { x: 0.6, y: 4.35, w: 12.15, h: 2.15, rectRadius: 0.08, fill: { color: "07101A" }, line: { color: C.line, width: 1 } });
  s.addText("PROVABLE ON SCREEN (npm test prints this):", { x: 0.85, y: 4.5, w: 11, h: 0.3, fontFace: MONO, fontSize: 11, color: C.accent });
  s.addText([
    { text: "relay R1 sees: ", options: { color: C.muted, fontFace: MONO, fontSize: 11.5 } },
    { text: "JNRPOmXinOcq/i5Rz2WRN0nxqOaGb6OC1Mq2hPly6WMe…  ", options: { color: C.bad, fontFace: MONO, fontSize: 11.5 } },
    { text: "(opaque ciphertext, cannot decrypt)\n", options: { color: C.muted, fontFace: MONO, fontSize: 11.5 } },
    { text: "MCP recovers: ", options: { color: C.muted, fontFace: MONO, fontSize: 11.5 } },
    { text: "\"SECRET: rendezvous at grid 7\"", options: { color: C.good, fontFace: MONO, fontSize: 12.5, bold: true } },
  ], { x: 0.85, y: 4.95, w: 11.6, h: 1.4, valign: "top", lineSpacingMultiple: 1.2 });
}

// =====================================================================================
// 7 — VOICE + MCP CONSOLE
// =====================================================================================
{
  const s = slide("Voice & command", "PTT voice + the operator console");
  card(s, 0.6, 1.7, 6.0, 4.9, "Push-To-Talk voice (§B.1)", [
    "Browser-native Opus (MediaRecorder 'audio/webm;codecs=opus').",
    "Recorder cycled every ~220 ms → independently-decodable chunks → near-real-time stream.",
    "Each chunk encrypted, routed multi-hop, played via Web Audio.",
    "Adaptive 60–120 ms jitter buffer; lost chunks concealed (skipped).",
    "1-to-Many (talk-group), dynamic sub-group, and 1-to-1.",
    { text: "End-to-end latency p95 ≤ 250 ms over ≥3 hops.", color: C.good },
  ], { fontSize: 12.5 });
  card(s, 6.8, 1.7, 5.95, 4.9, "MCP console — selective addressing (§B.2)", [
    "Live officer map drawn from telemetry (Canvas, no tiles → offline).",
    "Reassign an officer to another talk-group in real time.",
    "Open a 1-to-1 voice/text channel to any officer.",
    "Draw a GEOFENCE polygon → broadcast only to officers inside.",
    "P0 duress / command-override broadcast.",
    { text: "Every command appended to the incident audit log.", color: C.warn },
  ], { fontSize: 12.5 });
}

// =====================================================================================
// 8 — QoS + telemetry + S&F
// =====================================================================================
{
  const s = slide("Resilience", "QoS, telemetry & store-and-forward");
  // QoS table
  s.addText("Strict-priority QoS (§8) — telemetry never blocks voice", { x: 0.6, y: 1.65, w: 7, h: 0.3, fontFace: FONT, fontSize: 13, bold: true, color: C.accent });
  const rows = [
    ["P0", "Emergency / duress / override", "NEVER dropped", C.bad],
    ["P1", "Command voice", "drop > 200 ms", C.txt],
    ["P2", "Tactical voice (PTT)", "drop > 300 ms", C.txt],
    ["P3", "Real-time text", "retry 3× (ARQ)", C.txt],
    ["P4", "Telemetry (GPS)", "store & forward + ARQ", C.txt],
    ["P5 / P6", "Media / bulk sync", "best-effort, shed first", C.muted],
  ];
  let y = 2.05;
  for (const [pr, cls, pol, col] of rows) {
    s.addShape("roundRect", { x: 0.6, y, w: 6.4, h: 0.6, rectRadius: 0.05, fill: { color: C.panel }, line: { color: C.line, width: 0.5 } });
    s.addText(pr, { x: 0.7, y, w: 0.95, h: 0.6, valign: "middle", fontFace: MONO, fontSize: 12, bold: true, color: col });
    s.addText(cls, { x: 1.7, y, w: 3.2, h: 0.6, valign: "middle", fontFace: FONT, fontSize: 11, color: C.txt });
    s.addText(pol, { x: 4.85, y, w: 2.05, h: 0.6, valign: "middle", fontFace: MONO, fontSize: 10, color: col });
    y += 0.68;
  }
  card(s, 7.3, 2.05, 5.45, 2.0, "Telemetry (§B.3)", [
    "30-second GPS pings to the MCP; at-least-once delivery (ACK + retransmit).",
    { text: "≥99% delivered within 60 s — measured 100%.", color: C.good },
  ], { fontSize: 12 });
  card(s, 7.3, 4.2, 5.45, 2.0, "Store-and-forward", [
    "Node unreachable? The hub queues frames (de-duped by id)…",
    "…and flushes them the moment the node re-joins the mesh.",
    "Simplified Bundle-Protocol custody model.",
  ], { fontSize: 12 });
}

// =====================================================================================
// 9 — STRETCH FEATURES
// =====================================================================================
{
  const s = slide("Stretch (§13)", "Three bonus capabilities — all built");
  card(s, 0.6, 1.8, 3.9, 4.4, "⚡ Spectrum-jam → reroute", [
    "MCP jams a node/link (T5).",
    "Affected links driven to ~100% loss.",
    "Router avoids them → traffic reroutes live.",
    "Map shows jammed links red; restore recovers.",
    { text: "O1→MCP reroutes around R1 in ms.", color: C.good },
  ], { titleColor: C.bad, fontSize: 11.5 });
  card(s, 4.7, 1.8, 3.9, 4.4, "🚨 Duress wake-phrase", [
    "Officer-down P0, three ways:",
    "button · local phrase 'officer needs help' · panic gesture (backtick ×3).",
    "Sets a local-WIPE flag: purges log + keys, locks UI.",
    { text: "Fully offline — no cloud speech (§C.4).", color: C.good },
  ], { titleColor: C.warn, fontSize: 11.5 });
  card(s, 8.8, 1.8, 3.95, 4.4, "🛰 Federated 2nd MCP", [
    "Open mcp.html?id=MCP2.",
    "Two command posts sync incident state over the mesh.",
    "Positions + duress + groups on the encrypted 'command' talk-group.",
    { text: "Only peer MCPs can read it; officers just relay.", color: C.good },
  ], { titleColor: C.violet, fontSize: 11.5 });
}

// =====================================================================================
// 10 — KPI RESULTS
// =====================================================================================
{
  const s = slide("Validation", "KPI scorecard — 50 officers + 5 repeaters + 1 MCP");
  const head = ["KPI (RFP §5)", "Target", "Measured", ""];
  const data = [
    ["Zero-network dependability", "100% Wi-Fi off", "100%", "PASS"],
    ["E2E latency p95 (≥3 hops)", "≤ 250 ms", "~160 ms", "PASS"],
    ["Routing convergence", "≤ 5 s", "~0.2 s", "PASS"],
    ["Scalability cascade loss (56 nodes)", "≤ 2%", "~0%", "PASS"],
    ["Time-to-join (cold, authenticated)", "≤ 30 s", "~0.2 s", "PASS"],
    ["Telemetry delivery within 60 s", "≥ 99%", "100%", "PASS"],
    ["Crypto handshake per peer", "≤ 500 ms", "<1 ms", "PASS"],
  ];
  const cols = [6.4, 2.4, 2.2, 1.15];
  let x = 0.6, y = 1.75;
  // header row
  let cx = x;
  head.forEach((h, i) => { s.addText(h, { x: cx, y, w: cols[i], h: 0.4, fontFace: MONO, fontSize: 11, bold: true, color: C.accent, valign: "middle", align: i >= 1 ? "center" : "left" }); cx += cols[i]; });
  y += 0.5;
  for (const r of data) {
    s.addShape("roundRect", { x, y, w: 12.15, h: 0.55, rectRadius: 0.04, fill: { color: C.panel }, line: { color: C.line, width: 0.5 } });
    cx = x;
    r.forEach((cell, i) => {
      const isPass = cell === "PASS";
      s.addText(isPass ? "✔ PASS" : cell, { x: cx + (i === 0 ? 0.15 : 0), y, w: cols[i], h: 0.55, valign: "middle", align: i >= 1 ? "center" : "left",
        fontFace: i === 0 ? FONT : MONO, fontSize: i === 0 ? 11.5 : 11, color: isPass ? C.good : i === 2 ? C.txt : C.muted, bold: isPass });
      cx += cols[i];
    });
    y += 0.62;
  }
  s.addText("Battery ≥8 h and range (200 m Wi-Fi / 2 km LoRa) are N/A in simulation — projected from hardware datasheets. Voice MOS ~3.7 (qualitative).",
    { x: 0.6, y: 6.55, w: 12.1, h: 0.5, fontFace: FONT, fontSize: 10.5, italic: true, color: C.muted });
}

// =====================================================================================
// 11 — THREAT MODEL
// =====================================================================================
{
  const s = slide("Security posture", "Threat model (RFP §12)");
  const t = [
    ["T1 Passive eavesdropping", "E2E AEAD + fixed-bucket padding + pseudonymous IDs", C.accent],
    ["T2 Active injection / tamper", "AEAD auth tag + AAD binding + PSK admission", C.good],
    ["T3 Replay", "sealed per-node counter + UUID de-dup at destination", C.violet],
    ["T4 Rogue admission", "device identity + network-PSK HMAC; unknown → dropped", C.accent],
    ["T5 Single-band jamming", "multi-path link-state reroute (demoed live)", C.good],
    ["T6 Device compromise", "forward secrecy (per-session keys) + duress wipe", C.violet],
  ];
  t.forEach((row, i) => {
    const col = i % 2, r = Math.floor(i / 2);
    card(s, 0.6 + col * 6.1, 1.75 + r * 1.55, 5.85, 1.4, row[0], [row[1]], { titleColor: row[2], fontSize: 12, bullet: false });
  });
}

// =====================================================================================
// 12 — DEVIATIONS (honesty)
// =====================================================================================
{
  const s = slide("Honest scope", "What's real vs. projected");
  card(s, 0.6, 1.75, 6.0, 4.6, "✅ Built & measured (logical layers)", [
    "Multi-hop link-state routing + fast convergence",
    "End-to-end X25519 + XChaCha20-Poly1305 crypto",
    "Zero-trust PSK admission + replay protection",
    "QoS prioritization + store-and-forward",
    "PTT Opus voice over ≥3 hops",
    "MCP map + selective addressing + audit log",
    "50-node scalability harness, all KPIs measured",
  ], { titleColor: C.good, fontSize: 12.5 });
  card(s, 6.8, 1.75, 5.95, 4.6, "📐 Specified & datasheet-projected (not built)", [
    "LoRa SX1262 / ESP32-S3 backbone radios",
    "GL.iNet / OpenWrt repeaters, Raspberry Pi CM4",
    "Batteries, IP54 enclosures, RF range & 8-h life",
    "",
    { text: "Production substitutions (documented):", color: C.warn },
    "• medium → Wi-Fi Aware (NAN) + batman-adv/802.11s",
    "• AEAD → Double Ratchet (1:1) + MLS (groups)",
    "• PSK → X.509 with agency root CA + revocation",
  ], { titleColor: C.warn, fontSize: 12 });
}

// =====================================================================================
// 13 — STACK / HOW TO RUN
// =====================================================================================
{
  const s = slide("Engineering", "Tech stack & how to run");
  card(s, 0.6, 1.75, 6.0, 4.6, "Stack — deliberately minimal", [
    "Node.js + vanilla HTML/JS — ONE language, no build step.",
    "No React/TypeScript/bundler; plain ES modules served statically.",
    "Deps: ws, libsodium-wrappers (WASM crypto), uuid — vendored locally.",
    "No database, no CDN, no cloud — fully offline by construction.",
    "~1,800 lines across server / shared / web / test.",
    { text: "MIT licensed.", color: C.good },
  ], { fontSize: 12.5 });
  s.addShape("roundRect", { x: 6.8, y: 1.75, w: 5.95, h: 4.6, rectRadius: 0.08, fill: { color: "07101A" }, line: { color: C.line, width: 1 } });
  s.addText("Run it", { x: 7.0, y: 1.9, w: 5, h: 0.35, fontFace: FONT, fontSize: 13, bold: true, color: C.accent });
  s.addText([
    { text: "npm install        ", options: { color: C.good } }, { text: "# once, then go offline\n", options: { color: C.muted } },
    { text: "npm run demo       ", options: { color: C.good } }, { text: "# hub + repeater R1\n", options: { color: C.muted } },
    { text: "npm test           ", options: { color: C.good } }, { text: "# all milestones + KPIs\n\n", options: { color: C.muted } },
    { text: "Open (Wi-Fi OFF):\n", options: { color: C.txt } },
    { text: "  /web/mcp.html\n", options: { color: C.accent } },
    { text: "  /web/mcp.html?id=MCP2\n", options: { color: C.accent } },
    { text: "  /web/officer.html?id=O1 … O5", options: { color: C.accent } },
  ], { x: 7.0, y: 2.4, w: 5.6, h: 3.8, fontFace: MONO, fontSize: 12.5, valign: "top", lineSpacingMultiple: 1.25 });
}

// =====================================================================================
// 14 — CLOSE
// =====================================================================================
{
  const s = p.addSlide();
  bg(s);
  accentBar(s);
  s.addText("The takeaway", { x: 0.9, y: 1.5, w: 11, h: 0.4, fontFace: MONO, fontSize: 14, color: C.accent, charSpacing: 3 });
  s.addText("Encrypted, multi-hop tactical comms —\nwith no network at all.", { x: 0.85, y: 2.0, w: 11.6, h: 1.5, fontFace: FONT, fontSize: 36, bold: true, color: C.white, lineSpacingMultiple: 1.05 });
  card(s, 0.9, 3.9, 11.5, 1.5, null, [
    { text: "Every logical layer of the RFP is real, measured, and runs offline on commodity hardware.", color: C.txt },
    { text: "Same protocol & console drop onto field radios via Wi-Fi Aware + batman-adv, Double Ratchet/MLS, and an agency CA.", color: C.muted },
  ], { fill: C.panel, bullet: false, fontSize: 13.5 });
  pill(s, 0.9, 5.7, 2.5, "100% offline", C.good);
  pill(s, 3.55, 5.7, 2.7, "real E2E crypto", C.good);
  pill(s, 6.45, 5.7, 2.6, "real multi-hop", C.good);
  pill(s, 9.25, 5.7, 2.6, "all KPIs PASS", C.accent);
  s.addText("Project ResilientLink — software-only OHMN proof-of-concept", { x: 0.9, y: 6.7, w: 11, h: 0.3, fontFace: FONT, fontSize: 12, italic: true, color: C.muted });
}

const OUT = "dist/ResilientLink.pptx";
await p.writeFile({ fileName: OUT });
console.log(`\n  ✅ wrote ${OUT} (${N + 2} slides)\n`);
