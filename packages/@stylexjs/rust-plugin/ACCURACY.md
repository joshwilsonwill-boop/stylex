# Accuracy against the Babel plugin

How closely this compiler matches `@stylexjs/babel-plugin` at the same checkout. Known
differences are in `DIFFERENCES.md`. Minimized repros are in `tests/repros/`
(`node tests/repros/run.cjs` prints which still differ).

## Current numbers

| tool | programs | agreement | differences that count | notes |
|---|---|---|---|---|
| `tools/fuzz` (fresh seeds) | 40,000 | 100% | 0 | Babel crashes are not compared |
| `tools/fuzz` corpus mode (mutated Babel suite and corpus2008 inputs) | 40,000 | 100% | 0 | |
| `tools/fuzz2` (fresh seeds) | 100,000 | 99.998% | 2 | one difference (a dynamic namespace read through a computed key in a bailed props(), since fixed); harmless buckets (`warning-repeat`, `icu-collation`) and Babel bugs apart |
| `tools/fuzz3` (fresh seeds) | 40,000 | 96% | 0 outside open items | about 4% differ: comment and line placement (2.3%), React compiler and CommonJS-first pipelines (1.1%), the order of two errors and helper placement in pipelines |
| corpus2008 | 6,352 cases | 5,800 pass | 0 new | 1 filed difference in `tests/corpus2008/known.json` |
| real builds (`tests/realworld/run.cjs`) | 13 apps and the docs site, prod (and dev for webpack, rspack, Vite, Vite React) | every emitted file byte-identical except 1 Next.js SSR source map (6 of 684 segments) | 1 (source map) | Babel plugin vs this compiler behind the same package name; build noise (timestamps, ids, render timing) measured by building each side twice |
| public StyleX apps, built (`tests/realworld/run.cjs --apps-config`, sources not in the repo) | vincentriemer/io-808 (webpack), vjeux/video-editor (Vite+, React Compiler), azu/irodr, martpie/museeks, mirrorz-org/mirrorz-help (Next.js 15, stylex-webpack), nmn/nextjs-app-dir-stylex (Next.js), react-strict-dom's Vite app, HorusGoul/vite-plugin-stylex's Vite, Remix, React Strict DOM and SvelteKit demos | every emitted file byte-identical (318 files; build noise apart) | 0 | both sides load this checkout's Babel plugin, not the app's installed version |
| public StyleX app sources (`tests/realworld/transforms.cjs --oss`) | 12 public apps, 506 StyleX files, plus the repo's 127 | StyleX alone: all but 4 identical in code | 4 | blank lines; next/babel and Jest setups also show the open items below |
| dev servers (`tests/realworld/devserver.cjs`) | Vite, Vite React, webpack, rspack and Next.js dev servers, a fresh page load each | every response byte-identical | 0 | noise (request ids, tokens, start-time hashes) measured with a second Babel server |
| real Babel setups (`tests/realworld/transforms.cjs`) | 127 repo StyleX files plus npm packages (open-props, react-strict-dom) | Vite React Refresh dev 127/127, hermes 16/16, next/babel prod 123/127, Storybook 125/127, React Native preset 122/127, Jest + istanbul (coverage maps differ) | open items below | source maps counted apart |
| example apps (`tools/apps`) | 7 apps, 34 calls, 68 runs | 68/68 | 0 | recorded from each app's production build, replayed with prod and dev options |
| repo sources (`tools/fuzz/files.cjs`) | 124 files, 248 runs | 248/248 | 0 | |
| private corpus | 7,998 files per option set | prod 7,998, dev 7,998 | 0 | counts only |
| private corpus through a Babel pipeline (`tests/private/pipeline.cjs`) | 7,998 files per option set | prod 7,577, dev 7,577 identical | 0 | hermes syntax, StyleX, flow-strip-types and react-jsx, with js/babel.js against the Babel plugin; the other 421 fail the same way in both. StyleX last, or with the CommonJS transform after it: also 7,577 |

fuzz3 programs are small apps on disk with comments in every position, and three in ten run
with other Babel plugins in the same pass, so most of its differences are formatting through
`js/babel.js` or plugin interplay. Code, metadata, CSS and errors agree on every program outside
the open items below.

## Open differences

| difference | found by | repro |
|---|---|---|
| Comment and line placement around replaced or removed calls, most often comments inside JSX spreads, line and block comments next to replaced calls, and the place of hoisted `_temp` objects and runtime injection | corpus2008, fuzz3 | |
| `babel-plugin-react-compiler` in the same pass: Babel leaves `sx` on compiled components | fuzz3 | `react-compiler-same-pass` |
| The CommonJS modules transform listed before StyleX: Babel leaves `attrs()` calls it no longer recognizes | fuzz3 | `commonjs-before-stylex` |
| Where the import StyleX adds goes among other plugins' helpers, in two plugin orders | fuzz3 | `import-order-stylex-after-jsx`, `import-order-jsx-rest-spread` |
| Two errors in one file: Babel reports the first its traversal meets (another plugin's, or an unbound create() above), js/babel.js the compiler's | fuzz3 | `error-order-other-plugin-first`, `error-order-unbound-create-first` |
| transform-typescript in the same pass elides the import the compiler adds for sx when the file's own import of that name is elided too | fuzz3 | `typescript-elides-added-import` |
| next/babel and the React Native preset transform js/babel.js's early output (block scoping makes a hoisted `const _temp` `var`, property literals quote `class`), and name temps after early-blanked TypeScript casts | real Babel setups, fuzz3 | `early-output-transformed`, `next-babel-ts-wrapper-temp-names` |
| babel-plugin-istanbul builds coverage maps from js/babel.js's parsed-back positions | real Babel setups (jest), fuzz3 | `istanbul-coverage-positions` |
| Source maps through js/babel.js: a few marks around string concatenation and folded JSX spreads | real builds (Next.js) | |
| A theme file with Flow annotations read by cross-file parsing: Babel throws the raw parse error (documented in `DIFFERENCES.md`) | fuzz3 | `cross-file-flow-annotated-theme` |
