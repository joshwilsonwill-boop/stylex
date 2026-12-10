# Accuracy against the Babel plugin

How closely this compiler matches `@stylexjs/babel-plugin` at the same checkout, by tool. Updated
after each fuzz cycle. Known differences are in `DIFFERENCES.md`. Minimized repros are in
`tests/repros/` (`node tests/repros/run.cjs` prints which still differ).

## Latest cycle

Cycle 3, main 01119944, 2026-12-10.

| tool | programs | agreement | against | notes |
|---|---|---|---|---|
| `tools/fuzz` (2 fresh seeds) | 40,000 | 99.99% | 1 | AF14 (null or boolean shorthands in keyframes), fixed in 92e2d64d |
| `tools/fuzz2` (2 fresh seeds) | 100,000 | 99.98% | 17 | 14 are `normalize()` of non-ASCII text (A24), 1 AF15, 1 ICU `localeCompare` on an emoji, 1 Babel bug (now counted as `babel-bug`) |
| `tools/fuzz3` (2 fresh seeds) | 40,000 | 81% | 0 new | 7,513 differ, all under open items: A9-class comment and line placement (5,615), AF13 hermes JSX text indentation (1,805), AF6 (93, documented) |
| corpus2008 | 6,352 cases | 5,795 pass | 0 new | 5 filed differences in `tests/corpus2008/known.json` |
| example apps (`tools/apps`) | 7 apps, 34 calls, 68 runs | 68/68 | 0 | recorded from each app's production build every cycle, replayed with prod and dev options |
| repo sources (`tools/fuzz/files.cjs`) | 124 files, 248 runs | 248/248 | 0 | |
| private corpus | 7,998 files per option set | prod 7,998, dev 7,998 | 0 | counts only |

fuzz3 programs are small apps on disk with comments in every position, so most of its
differences are formatting through `js/babel.js`. Code, metadata, CSS and errors agree on every
program outside the open items.

## Open differences by kind

| id | kind | tools that find it |
|---|---|---|
| A9 | comment and line placement around replaced calls | corpus2008, fuzz3 (`comments`, `layout`) |
| A24 | `normalize()` of non-ASCII text throws | fuzz2 |
| AF12 | comments inside a folded props() call's arguments: Babel keeps them in the new object (A9 family) | fuzz3 |
| AF13 | hermes-parsed Flow with component syntax: multi-line JSX text indentation differs | fuzz3 (`jsx-text`) |
| AF15 | a dynamic style with a typed parameter called with no arguments in a conditional array: Babel throws | fuzz2 |
