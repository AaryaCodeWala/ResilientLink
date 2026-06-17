// shared/admission.js
// Zero-trust network admission (RFP §C.1). The NETWORK PSK is the agency "group key"
// provisioned at depot enrollment. A joining node proves possession by attaching an
// HMAC (crypto_auth) over its identity. The hub (medium) verifies this and drops nodes
// that can't prove it — but the PSK is used ONLY for admission, never for payloads, so a
// hub holding it still cannot read end-to-end traffic (payloads use per-pair session keys
// and per-group keys the hub never receives). This is the clean separation that lets us
// prove "the relay forwards ciphertext it cannot read".
//
// In production this PSK -> X.509 device certs signed by an agency root CA + OCSP-style
// revocation; the depot-enrollment screen here simulates QR/NFC provisioning.

import { getSodium } from "./sodium.js";

// 32-byte network pre-shared key (hex). Depot-provisioned; identical on every legit node.
export const NETWORK_PSK_HEX =
  "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";

let _pskBytes = null;
async function pskBytes() {
  if (_pskBytes) return _pskBytes;
  const sodium = await getSodium();
  _pskBytes = sodium.from_hex(NETWORK_PSK_HEX);
  return _pskBytes;
}

// Build the admission proof a node sends at registration: HMAC(nodeId|kxPk, PSK).
export async function makeAdmissionTag(nodeId, kxPkB64) {
  const sodium = await getSodium();
  const tag = sodium.crypto_auth(`${nodeId}|${kxPkB64}`, await pskBytes());
  return sodium.to_base64(tag, sodium.base64_variants.ORIGINAL);
}

// Hub-side verification. Returns true if the node proves PSK possession.
export async function verifyAdmissionTag(tagB64, nodeId, kxPkB64) {
  if (!tagB64 || !nodeId || !kxPkB64) return false;
  const sodium = await getSodium();
  try {
    const tag = sodium.from_base64(tagB64, sodium.base64_variants.ORIGINAL);
    return sodium.crypto_auth_verify(tag, `${nodeId}|${kxPkB64}`, await pskBytes());
  } catch {
    return false;
  }
}
