// shared/protocol.js
// Message envelope + constants. Pure ESM, runs identically in Node and the browser.
// Relays/hub may ONLY touch routing fields; `ciphertext` is opaque to them.
//
// IDs use the platform-native crypto.randomUUID() (Node >=19 and all modern browsers),
// so this module needs no bundler/import-map to run unchanged in a browser tab.

const uuidv4 = () => globalThis.crypto.randomUUID();

// ---- Priority / QoS classes (see §8 of BUILD_BRIEF) ----
export const PRIORITY = {
  P0_EMERGENCY: 0, // officer-down, duress, MCP-override  -> never drop
  P1_CMD_VOICE: 1, // MCP->officer 1:1, MCP->group        -> drop after 200ms
  P2_TAC_VOICE: 2, // officer->group PTT                   -> drop after 300ms
  P3_TEXT: 3, // tactical chat, ack-required               -> retry 3x
  P4_TELEMETRY: 4, // GPS, status                          -> queue + S&F
  P5_MEDIA: 5, // imagery                                  -> queue + S&F
  P6_BULK: 6, // log sync, OTA                             -> best-effort
};

export const PRIORITY_NAME = {
  0: "P0-EMERGENCY",
  1: "P1-CMD-VOICE",
  2: "P2-TAC-VOICE",
  3: "P3-TEXT",
  4: "P4-TELEMETRY",
  5: "P5-MEDIA",
  6: "P6-BULK",
};

// Drop policy per priority (used by qos.js). ms = age-out deadline; retries; or "sf"/"best".
export const DROP_POLICY = {
  0: { kind: "never" },
  1: { kind: "deadline", ms: 200 },
  2: { kind: "deadline", ms: 300 },
  3: { kind: "retry", times: 3 },
  4: { kind: "store-and-forward" },
  5: { kind: "store-and-forward" },
  6: { kind: "best-effort" },
};

export const TYPE = {
  HELLO: "hello",
  ROUTE: "route",
  CONTROL: "control",
  TEXT: "text",
  VOICE: "voice",
  TELEMETRY: "telemetry",
  MEDIA: "media",
};

// Fixed ciphertext padding buckets for metadata minimization (§C.3).
export const PAD_BUCKETS = [256, 1024, 8192, 65536];

export const DEFAULT_TTL = 8;

export const BROADCAST = "BROADCAST";

// Build a routing envelope. `ciphertext`/`header` are filled by crypto layer (or left
// null for unencrypted control/route frames that the medium itself needs to read).
export function makeEnvelope({
  type,
  priority,
  src,
  dst,
  group = null,
  ttl = DEFAULT_TTL,
  seq = 0,
  ciphertext = null,
  header = null,
  meta = null,
}) {
  return {
    id: uuidv4(),
    type,
    priority,
    src,
    dst,
    group,
    ttl,
    hopPath: [], // appended at each node that touches the packet
    seq,
    ts: Date.now(),
    ciphertext, // base64 AEAD payload — opaque to relays
    header, // base64 AEAD nonce/header (or pubkey for handshake)
    meta, // small clear-text routing hints (e.g. {geofence:[...]}) — never the payload
  };
}

export function serialize(obj) {
  return JSON.stringify(obj);
}

export function deserialize(str) {
  return JSON.parse(str);
}

// Pick the smallest padding bucket >= len. Returns the target padded length.
export function padBucket(len) {
  for (const b of PAD_BUCKETS) if (len <= b) return b;
  return PAD_BUCKETS[PAD_BUCKETS.length - 1];
}

// Pad a base64 string's *decoded* length conceptually by appending a record of how much
// padding to strip. We pad the plaintext before encryption (see crypto.js), so here we only
// expose the bucket helper. Kept here so both layers agree on bucket sizes.

export function newId() {
  return uuidv4();
}
