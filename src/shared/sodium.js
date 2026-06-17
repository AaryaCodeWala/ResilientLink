// shared/sodium.js
// Single libsodium loader used by both Node (hub, repeater, tests) and the browser.
// The vendored ESM build is imported by RELATIVE path so it resolves identically in both:
//   browser: /shared/sodium.js -> /web/vendor/libsodium-wrappers.mjs (served by the hub)
//   node   : shared/sodium.js  -> web/vendor/libsodium-wrappers.mjs (on disk)
// No bundler, no import map, no CDN — fully offline.

import _sodium from "../web/vendor/libsodium-wrappers.mjs";

let _resolved = null;

export async function getSodium() {
  if (_resolved) return _resolved;
  await _sodium.ready;
  _resolved = _sodium;
  return _resolved;
}

export default _sodium;
