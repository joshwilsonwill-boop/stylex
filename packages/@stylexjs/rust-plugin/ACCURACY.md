# Accuracy against the Babel plugin

How closely this compiler matches `@stylexjs/babel-plugin` at the same checkout. Known
differences are in `DIFFERENCES.md`. Minimized repros are in `tests/repros/`
(`node tests/repros/run.cjs` prints which still differ).

## Current numbers

| tool | programs | agreement | differences that count | notes |
|---|---|---|---|---|
| `tools/fuzz` (fresh seeds) | 40,000 | 100% | 0 | Babel crashes are not compared |
| `tools/fuzz` corpus mode (mutated Babel suite and corpus2008 inputs) | 40,000 | 100% | 0 | |
| `tools/fuzz2` (fresh seeds) | 100,000 | 99.999% | 1 | an error message: props() folding a dynamic style call evaluates the compiled arrow without the file's bindings; harmless buckets (`warning-repeat`, `icu-collation`) and Babel bugs apart |
| `tools/fuzz3` (fresh seeds) | 40,000 | 96% | 0 outside open items | about 4% differ: comment and line placement, React Compiler and CommonJS-first pipelines, istanbul, and the order of two errors |
| corpus2008 | 6,352 cases | 5,800 pass | 0 new | 1 filed difference in `tests/corpus2008/known.json` |
| real builds of the repo's apps (`tests/realworld/run.cjs`) | webpack, rspack, Vite, Vite React, Vite RSC, esbuild, Rollup, CLI, Waku, RedwoodSDK, Next.js, prod | every emitted file byte-identical, source maps included | 0 | Babel plugin vs this compiler behind the same package name; build noise (timestamps, ids) measured by building each side twice |
| public StyleX apps, built (`tests/realworld/run.cjs --apps-config`, sources not in the repo) | vincentriemer/io-808 (webpack), vjeux/video-editor (Vite+, React Compiler), azu/irodr, martpie/museeks, mirrorz-org/mirrorz-help (Next.js 15, stylex-webpack), nmn/nextjs-app-dir-stylex (Next.js), react-strict-dom's Vite app, HorusGoul/vite-plugin-stylex's Vite, Remix, React Strict DOM and SvelteKit demos | 294 files byte-identical, 1 reordered, the rest build noise | 0 | both sides load this checkout's Babel plugin, not the app's installed version |
| dev servers (`tests/realworld/devserver.cjs`) | the repo's Vite, Vite React, webpack, rspack and Next.js dev servers, and the public apps' (Vite+, Next.js, Vite) | every response byte-identical, except the inline source map of one Next.js client chunk (mirrorz-help) | 1 (source map) | a fresh page load each, crawled twice; noise (request ids, tokens, Vite's dependency optimizer) measured with a second Babel server |
| real Babel setups (`tests/realworld/transforms.cjs --oss`) | 633 StyleX files: the repo's 127 and 12 public apps' | StyleX alone 633/633 and Vite React Refresh 633/633 same code; Storybook 632, Jest 629, React Native preset 630, next/babel 625; hermes 62/62 | open items below | source maps counted apart; Jest with istanbul differs in coverage maps |
| example apps (`tools/apps`) | 7 apps, 34 calls, 68 runs | 68/68 | 0 | recorded from each app's production build, replayed with prod and dev options |
| repo sources (`tools/fuzz/files.cjs`) | 124 files, 248 runs | 248/248 | 0 | |
| private corpus | 7,998 files per option set | prod 7,998, dev 7,998 | 0 | counts only |
| private corpus through a Babel pipeline (`tests/private/pipeline.cjs`) | 7,998 files per option set | prod 7,577, dev 7,577, JSX dev 7,577 identical | 0 | hermes syntax, StyleX, flow-strip-types and react-jsx (or react-jsx-development), with js/babel.js against the Babel plugin; the other 421 fail the same way in both |

fuzz3 programs are small apps on disk with comments in every position, and three in ten run
with other Babel plugins in the same pass, so most of its differences are formatting through
`js/babel.js` or plugin interplay. Code, metadata, CSS and errors agree on every program outside
the open items below.

## Open differences

| difference | found by | repro |
|---|---|---|
| Comment and line placement around replaced or removed calls, most often comments inside JSX spreads, line comments next to replaced calls or the runtime injection, and the place of hoisted `_temp` objects | corpus2008, fuzz3, real Babel setups | |
| `babel-plugin-react-compiler` in the same pass: Babel leaves `sx` on compiled components | fuzz3 | `react-compiler-same-pass` |
| The CommonJS modules transform listed before StyleX: Babel leaves `attrs()` calls it no longer recognizes | fuzz3 | `commonjs-before-stylex` |
| Where the import StyleX adds goes among other plugins' helpers | fuzz3, real Babel setups | |
| Two errors in one file: Babel reports the first its traversal meets (another plugin's), js/babel.js the compiler's | fuzz3 | `error-order-other-plugin-first` |
| props() folding a dynamic style call with constant arguments evaluates the compiled arrow without the file's bindings, so a binding it cannot evaluate gets `Referenced constant is not defined.` where Babel names the binding's node | fuzz2 | `compiled-arrow-outer-binding-error` |
| babel-plugin-istanbul builds coverage maps from js/babel.js's parsed-back positions | real Babel setups (Jest), fuzz3 | |
| A theme file with Flow annotations read by cross-file parsing: Babel throws the raw parse error (documented in `DIFFERENCES.md`) | fuzz3 | `cross-file-flow-annotated-theme` |
