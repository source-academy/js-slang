// Replaces source-map's lib/read-wasm.js, which reads mappings.wasm with Node's fs. A worker
// has no fs, so the bytes are in the bundle; rollup.config.evaluator.mjs fills in the placeholder.
"use strict";

const bytes = Uint8Array.from(atob("__MAPPINGS_WASM_BASE64__"), c => c.charCodeAt(0));

module.exports = function readWasm() {
  return Promise.resolve(bytes.buffer);
};

module.exports.initialize = () => {};
