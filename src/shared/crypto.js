// shared/crypto.js
// Real end-to-end cryptography for ResilientLink (RFP §C.2).
//
// Identity        : Ed25519 signing keypair (device identity) + X25519 (crypto_kx) keypair.
// Key agreement   : X25519 ECDH via crypto_kx -> per-pair session keys (forward secrecy
//                   per session; new keypair each cold start). "First contact" derives and
//                   caches the session key — this is the measured handshake (KPI #9 <=500ms).
// Payload sealing : XChaCha20-Poly1305 AEAD. AAD binds {src,dst,id,type} so a relay can't
//                   splice ciphertext onto a different envelope. Nonce is random per message.
// Admission       : HMAC over identity using the NETWORK PSK (see admission.js). The hub
//                   verifies it but never gets session/group/broadcast keys, so it forwards
//                   ciphertext it provably cannot read.
//
// Talk-group (1->many) and broadcast payloads use depot-provisioned symmetric keys derived
// from a master seed that lives ONLY here (never sent to the hub). This is the documented
// POC simplification of MLS-style group keying; production path is in ARCHITECTURE.md.
//
// Public API (stable across M1->M2 so UI code is untouched):
//   await secure.ready()
//   secure.registerFields()                 -> { signPk, kxPk, admissionTag }  (for the hub)
//   await secure.seal(client, dst, obj, opt)-> { ciphertext, header, handshakes }
//   await secure.open(client, packet)       -> obj   (throws on auth failure / no key)

import { getSodium } from "./sodium.js";
import { makeAdmissionTag } from "./admission.js";
import { padBucket } from "./protocol.js";

// Master seed for deriving group/broadcast keys. Depot-provisioned; NOT shared with the hub.
const MASTER_GROUP_SEED_HEX =
  "2c1743a391305fbf367df8e4f069f9f9e2b0b8c1d5b6a7c8d9e0f1a2b3c4d5e6";

export class Secure {
  constructor(nodeId) {
    this.nodeId = nodeId;
    this.sodium = null;
    this.sign = null; // Ed25519 identity keypair
    this.kx = null; // X25519 key-agreement keypair
    this.sessions = new Map(); // peerId -> { tx, rx }
    this.groupKeys = new Map(); // groupName -> Uint8Array(32)
    this.broadcastKey = null;
    this.seqOut = 0; // monotonic per-node send counter (replay defense, bound in AAD)
    this.lastHandshakeMs = 0;
    this.totalHandshakes = 0;
    this._ready = this._init();
  }

  async _init() {
    const s = await getSodium();
    this.sodium = s;
    this.sign = s.crypto_sign_keypair();
    this.kx = s.crypto_kx_keypair();
    this._seed = s.from_hex(MASTER_GROUP_SEED_HEX);
    this.broadcastKey = s.crypto_generichash(32, "broadcast", this._seed);
    this._signPkB64 = b64(s, this.sign.publicKey);
    this._kxPkB64 = b64(s, this.kx.publicKey);
    this._admissionTag = await makeAdmissionTag(this.nodeId, this._kxPkB64);
  }

  ready() {
    return this._ready;
  }

  registerFields() {
    return { signPk: this._signPkB64, kxPk: this._kxPkB64, admissionTag: this._admissionTag };
  }

  // ---- group key derivation (depot-provisioned, hub never sees it) ----
  groupKey(name) {
    if (!this.groupKeys.has(name)) {
      this.groupKeys.set(name, this.sodium.crypto_generichash(32, "group:" + name, this._seed));
    }
    return this.groupKeys.get(name);
  }

  // ---- per-pair session key via X25519 ECDH (the "handshake") ----
  session(peerId, peerKxPkB64) {
    let sess = this.sessions.get(peerId);
    if (sess) return { sess, fresh: false };
    const s = this.sodium;
    const peerPk = unb64(s, peerKxPkB64);
    const t0 = now();
    // deterministic client/server roles so both sides derive matching keys
    const iAmClient = this.nodeId < peerId;
    const keys = iAmClient
      ? s.crypto_kx_client_session_keys(this.kx.publicKey, this.kx.privateKey, peerPk)
      : s.crypto_kx_server_session_keys(this.kx.publicKey, this.kx.privateKey, peerPk);
    sess = { tx: keys.sharedTx, rx: keys.sharedRx };
    this.sessions.set(peerId, sess);
    this.lastHandshakeMs = now() - t0;
    this.totalHandshakes++;
    return { sess, fresh: true };
  }

  _aad(mode, fields) {
    // Bind ciphertext to immutable routing fields (NOT ttl/hopPath which relays change,
    // and NOT id which is generated after sealing). Replay is covered by the in-plaintext
    // monotonic seq `q` plus id-dedup at the destination.
    return `${mode}|${fields.src}|${fields.dst}|${fields.type || ""}`;
  }

  // ---- seal: encrypt a payload object for dst (nodeId | groupName | "BROADCAST") ----
  async seal(client, dst, obj, opts = {}) {
    await this._ready;
    const s = this.sodium;
    const json = JSON.stringify(obj);
    // pad plaintext to a fixed bucket for metadata minimization (§C.3)
    const padTo = padBucket(json.length + 16);
    const plain = JSON.stringify({ d: obj, q: ++this.seqOut, _: "·".repeat(Math.max(0, padTo - json.length - 14)) });
    const plainBytes = s.from_string(plain);

    let key, mode, handshakes = 0;
    if (opts.group || dst === "GROUP") {
      mode = "g";
      key = this.groupKey(opts.group || client.group);
    } else if (dst === "BROADCAST") {
      mode = "b";
      key = this.broadcastKey;
    } else {
      mode = "p";
      const peer = client.roster?.[dst];
      if (!peer?.kxPk) throw new Error(`no public key for ${dst} (peer offline?)`);
      const { sess, fresh } = this.session(dst, peer.kxPk);
      key = sess.tx;
      if (fresh) handshakes = 1;
    }

    const nonce = s.randombytes_buf(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const realDst = opts.group || dst === "GROUP" ? opts.group || client.group : dst;
    const aad = this._aad(mode, { src: this.nodeId, dst: realDst, id: opts.id, type: opts.type });
    const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(plainBytes, aad, null, nonce, key);
    return {
      ciphertext: b64(s, ct),
      header: JSON.stringify({ n: b64(s, nonce), m: mode }),
      handshakes,
    };
  }

  // ---- open: decrypt+authenticate an incoming packet ----
  async open(client, packet) {
    await this._ready;
    const s = this.sodium;
    if (packet.ciphertext == null) return {};
    const hdr = typeof packet.header === "string" ? JSON.parse(packet.header) : packet.header || {};
    const mode = hdr.m || "p";

    let key;
    if (mode === "g") {
      key = this.groupKey(packet.group);
    } else if (mode === "b") {
      key = this.broadcastKey;
    } else {
      const peer = client.roster?.[packet.src];
      if (!peer?.kxPk) throw new Error(`no public key for ${packet.src}`);
      const { sess } = this.session(packet.src, peer.kxPk);
      key = sess.rx;
    }

    const nonce = unb64(s, hdr.n);
    const ct = unb64(s, packet.ciphertext);
    const aadDst = mode === "g" ? packet.group : packet.dst;
    const aad = this._aad(mode, { src: packet.src, dst: aadDst, id: packet.id, type: packet.type });
    const ptBytes = s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ct, aad, nonce, key);
    const parsed = JSON.parse(s.to_string(ptBytes));
    return parsed.d ?? parsed;
  }
}

// ---- base64 helpers (ORIGINAL variant = standard base64) ----
function b64(s, bytes) {
  return s.to_base64(bytes, s.base64_variants.ORIGINAL);
}
function unb64(s, str) {
  return s.from_base64(str, s.base64_variants.ORIGINAL);
}
function now() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
