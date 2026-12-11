# Accuracy against the Babel plugin

How closely this compiler matches `@stylexjs/babel-plugin` at the same checkout. Known
differences are in `DIFFERENCES.md`. Minimized repros are in `tests/repros/`
(`node tests/repros/run.cjs` prints which still differ).

## Current numbers

| tool | programs | agreement | differences that count | notes |
|---|---|---|---|---|
| `tools/fuzz` (fresh seeds) | 40,000 | 100% | 0 | Babel crashes are not compared |
| `tools/fuzz` corpus mode (mutated Babel suite and corpus2008 inputs) | 40,000 | 100% | 0 | |
| `tools/fuzz2` (fresh seeds) | 100,000 | 100% | 0 | harmless buckets (`warning-repeat`, `icu-collation`) and Babel bugs apart |
| `tools/fuzz3` (fresh seeds) | 40,000 | 88% | 0 outside open items | about 12% differ, nearly all in comment and line placement (10%) |
| corpus2008 | 6,352 cases | 5,799 pass | 0 new | 1 filed difference in `tests/corpus2008/known.json` |
| example apps (`tools/apps`) | 7 apps, 34 calls, 68 runs | 68/68 | 0 | recorded from each app's production build, replayed with prod and dev options |
| repo sources (`tools/fuzz/files.cjs`) | 124 files, 248 runs | 248/248 | 0 | |
| private corpus | 7,998 files per option set | prod 7,998, dev 7,998 | 0 | counts only |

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
| A type-only StyleX import removed by a type-stripping plugin in the same pass: Babel names the sx import `stylex` | fuzz3 | `type-import-stripped-sx-binding` |
| A theme file with Flow annotations read by cross-file parsing: Babel throws the raw parse error (documented in `DIFFERENCES.md`) | fuzz3 | `cross-file-flow-annotated-theme` |
