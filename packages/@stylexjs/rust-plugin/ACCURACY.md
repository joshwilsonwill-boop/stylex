# Accuracy against the Babel plugin

How closely this compiler matches `@stylexjs/babel-plugin` at the same checkout. Known
differences are in `DIFFERENCES.md`. Minimized repros are in `tests/repros/`
(`node tests/repros/run.cjs` prints which still differ).

## Current numbers

| tool | programs | agreement | differences that count | notes |
|---|---|---|---|---|
| `tools/fuzz` (fresh seeds) | 40,000 | 100% | 0 | Babel crashes are not compared |
| `tools/fuzz` corpus mode (mutated Babel suite and corpus2008 inputs) | 40,000 | 100% | 0 | |
| `tools/fuzz2` (fresh seeds) | 100,000 | 99.98% | 17 | `normalize()` of non-ASCII text (14), a typed dynamic style called in a conditional array, ICU `localeCompare` on an emoji. Harmless buckets (`warning-repeat`, `icu-collation`) and Babel bugs apart |
| `tools/fuzz3` (fresh seeds) | 40,000 | 81% | 0 outside open items | about 19% differ, nearly all in comment and line placement (14%) or JSX text indentation in hermes files with component syntax (4.5%) |
| corpus2008 | 6,352 cases | 5,795 pass | 0 new | 5 filed differences in `tests/corpus2008/known.json` |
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
| Comment and line placement around replaced or removed calls | corpus2008, fuzz3 | |
| `normalize()` of non-ASCII text throws, where Babel folds | fuzz2 | |
| Comments inside the arguments of a folded `props()` call: Babel keeps them inside the new object | fuzz3 | `comments-in-folded-props-args` |
| A Flow file parsed with hermes-parser that has component syntax: multi-line JSX text gets other indentation | fuzz3 | `hermes-component-jsx-text-indent` |
| A dynamic style with a typed parameter, called with no arguments in a conditional array in `props()`: Babel throws, the compiler compiles | fuzz2 | `typed-dynamic-style-call-in-conditional-array` |
| A `props()` call that bails after a `defaultMarker()` argument keeps the namespace's null keys | fuzz3 | `default-marker-bail-null-keys` |
| Other plugins in the same pass: an error another plugin raises points at a line of the compiled output | fuzz3 | `later-plugin-error-position` |
| A type-stripping plugin in the same pass (preset-typescript, flow-strip-types): Babel folds `props(styles.a as any)` once the cast is gone, the compiler keeps the call | fuzz3 | `typescript-preset-same-pass` |
| Imports the compiler adds go below helpers that other plugins insert in the same pass | fuzz3 | `import-after-plugin-helpers` |
| `babel-plugin-react-compiler` in the same pass: Babel leaves `sx` on compiled components | fuzz3 | `react-compiler-same-pass` |
| The CommonJS modules transform listed before StyleX: Babel leaves `attrs()` calls it no longer recognizes | fuzz3 | `commonjs-before-stylex` |
| A theme file with Flow annotations read by cross-file parsing: Babel throws the raw parse error (documented in `DIFFERENCES.md`) | fuzz3 | `cross-file-flow-annotated-theme` |
