import alias from '@rollup/plugin-alias';
import commonjs from '@rollup/plugin-commonjs';
import json from '@rollup/plugin-json';
import nodeResolve from '@rollup/plugin-node-resolve';
import replace from '@rollup/plugin-replace';
import terser from '@rollup/plugin-terser';
import { fileURLToPath } from 'node:url';
import esbuild from 'rollup-plugin-esbuild';
import nodePolyfills from 'rollup-plugin-polyfill-node';

// Set by scripts/build-evaluators.mjs, one child process per target.
const EVALUATOR = process.env.EVALUATOR;
if (!EVALUATOR) {
  throw new Error('EVALUATOR env var must be set. Use scripts/build-evaluators.mjs.');
}

const shim = name => fileURLToPath(new URL(`./scripts/evaluator-shims/${name}`, import.meta.url));

// The frontend loads each evaluator into a Worker built from a blob: URL. A Worker has no
// `document`, and js-slang's dependency tree still expects a CommonJS-ish `global`/`process` to
// exist at module scope, so both are defined before any bundled code runs.
const BROWSER_GLOBALS_BANNER = [
  'var global = typeof globalThis !== "undefined" ? globalThis : self;',
  'var process = (typeof globalThis !== "undefined" && globalThis.process) || ' +
    '{ env: { NODE_ENV: "production" }, argv: [], platform: "browser", version: "", ' +
    'versions: {}, nextTick: function (f) { Promise.resolve().then(f); }, ' +
    'cwd: function () { return "/"; }, browser: true };',
].join('\n');

export default {
  treeshake: { moduleSideEffects: false },
  input: 'src/conductor/initialise.ts',
  output: {
    file: `dist/${EVALUATOR}.js`,
    format: 'iife',
    name: 'JsSlangEvaluator',
    sourcemap: true,
    banner: BROWSER_GLOBALS_BANNER,
  },
  plugins: [
    replace({
      preventAssignment: true,
      values: { __EVALUATOR__: EVALUATOR },
    }),
    alias({
      entries: [
        { find: 'path', replacement: shim('path.mjs') },
        // Pulled in transitively by source-map's Node build; unreachable in the browser.
        { find: 'inspector', replacement: shim('empty.mjs') },
      ],
    }),
    esbuild({ target: 'es2020', sourceMap: true }),
    commonjs({ transformMixedEsModules: true }),
    json(),
    nodeResolve({ preferBuiltins: false, browser: true }),
    nodePolyfills(),
    terser({ compress: { dead_code: true, passes: 2 } }),
  ],
};
