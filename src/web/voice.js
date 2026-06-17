// web/voice.js — Push-To-Talk voice for ResilientLink (RFP §B.1).
//
// Real Opus encode via the browser's MediaRecorder('audio/webm;codecs=opus'); real Opus
// decode via Web Audio decodeAudioData. To get near-real-time streaming over the mesh
// (rather than one big blob at key-up), we CYCLE the MediaRecorder every CHUNK_MS: each
// stop() flushes a self-contained, independently-decodable WebM/Opus chunk. Each chunk is
// encrypted end-to-end (same Secure layer as text), routed multi-hop, and played out the
// far side through an adaptive jitter buffer with simple loss concealment (skip late/lost
// chunks). 1-to-Many (talk-group) and 1-to-1 are just different destinations.

import { PRIORITY, TYPE } from "../shared/protocol.js";

const CHUNK_MS = 220; // chunk cadence; trades latency vs. per-chunk container overhead
const JITTER_MS = 80; // adaptive jitter buffer depth (target 60-120ms per spec)

export function initVoice(api) {
  // api = { pttButton, dstSelect, originate, log, statusEl, role }
  const ctxClass = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new ctxClass();

  // ---- playback (jitter buffer per source) ----
  const streams = new Map(); // src -> { playHead }
  let lastLatency = null;

  async function onChunk(pkt, payload) {
    if (!payload?.audio) return;
    const src = pkt.src;
    lastLatency = Date.now() - (payload.ts || Date.now());
    let st = streams.get(src);
    if (!st) {
      st = { playHead: 0 };
      streams.set(src, st);
    }
    let buf;
    try {
      const bytes = b64ToBytes(payload.audio);
      buf = await audioCtx.decodeAudioData(bytes.buffer);
    } catch (e) {
      // undecodable/lost chunk -> conceal by skipping (don't break the stream)
      return;
    }
    const now = audioCtx.currentTime;
    const startAt = Math.max(now + JITTER_MS / 1000, st.playHead);
    // if we've fallen badly behind (late chunk), resync the playhead (loss concealment)
    if (st.playHead < now - 0.5) st.playHead = now + JITTER_MS / 1000;
    const node = audioCtx.createBufferSource();
    node.buffer = buf;
    node.connect(audioCtx.destination);
    node.start(startAt);
    st.playHead = Math.max(st.playHead, startAt) + buf.duration;
    if (api.statusEl)
      api.statusEl.textContent = `▼ ${src} speaking · chunk ${buf.duration.toFixed(2)}s · net latency ~${lastLatency}ms`;
  }

  // ---- capture / transmit ----
  let stream = null;
  let holding = false;
  let seq = 0;
  let voiceDst = null;

  async function startPTT() {
    if (holding) return;
    holding = true;
    api.pttButton.classList.add("live");
    api.pttButton.textContent = "● TRANSMITTING…";
    voiceDst = api.dstSelect.value;
    if (audioCtx.state === "suspended") await audioCtx.resume();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      api.log(`✖ mic access denied: ${e.message}`, "meta");
      stopPTT();
      return;
    }
    cycle();
  }

  function cycle() {
    if (!holding || !stream) return;
    const rec = new MediaRecorder(stream, pickMime());
    const parts = [];
    rec.ondataavailable = (e) => e.data && e.data.size && parts.push(e.data);
    rec.onstop = async () => {
      if (!parts.length) return;
      const blob = new Blob(parts, { type: rec.mimeType });
      if (blob.size < 64) return; // skip empty/near-silent
      const ab = await blob.arrayBuffer();
      const payload = { audio: bytesToB64(new Uint8Array(ab)), seq: seq++, ts: Date.now() };
      const priority = api.role === "mcp" ? PRIORITY.P1_CMD_VOICE : PRIORITY.P2_TAC_VOICE;
      api.originate({ type: TYPE.VOICE, priority, dst: voiceDst, payload });
    };
    rec.start();
    setTimeout(() => {
      try { rec.stop(); } catch {}
      if (holding) cycle();
    }, CHUNK_MS);
  }

  function stopPTT() {
    if (!holding) return;
    holding = false;
    api.pttButton.classList.remove("live");
    api.pttButton.textContent = "HOLD TO TALK";
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  // mouse + touch + spacebar PTT
  const btn = api.pttButton;
  btn.addEventListener("mousedown", startPTT);
  btn.addEventListener("mouseup", stopPTT);
  btn.addEventListener("mouseleave", stopPTT);
  btn.addEventListener("touchstart", (e) => { e.preventDefault(); startPTT(); });
  btn.addEventListener("touchend", (e) => { e.preventDefault(); stopPTT(); });
  window.addEventListener("keydown", (e) => { if (e.code === "Space" && !e.repeat && e.target === document.body) { e.preventDefault(); startPTT(); } });
  window.addEventListener("keyup", (e) => { if (e.code === "Space") { e.preventDefault(); stopPTT(); } });

  return { onChunk, getLastLatency: () => lastLatency };
}

function pickMime() {
  const prefs = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  for (const m of prefs) if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return { mimeType: m };
  return {};
}
function bytesToB64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin);
}
function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
