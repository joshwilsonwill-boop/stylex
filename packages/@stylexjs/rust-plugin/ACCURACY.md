# Accuracy against the Babel plugin

How closely this compiler matches `@stylexjs/babel-plugin` at the same checkout, by tool. Updated
after each fuzz cycle. Known differences are in `DIFFERENCES.md`. Minimized repros are in
`tests/repros/`.

## Latest cycle

Main 853d6cea, 2026-12-10.

| tool | programs | agreement | against | notes |
|---|---|---|---|---|
| `tools/fuzz` (2 fresh seeds) | 40,000 | 100% | 0 | 9 Babel crashes not compared |
| `tools/fuzz2` (2 fresh seeds) | 100,000 | 99.98% | 18 | 17 are `normalize()` of non-ASCII text, 1 is AF2. Harmless buckets apart |
| `tools/fuzz3` (2 fresh seeds) | not yet | | | |
| corpus2008 | 6,352 cases | 5,754 pass | 0 new | 46 filed differences in `tests/corpus2008/known.json` |
| example apps (`tools/apps`) | 7 apps, 34 calls, 68 runs | 68/68 | 0 | production and dev options |
| private corpus | 7,998 files per option set | prod 7,995, dev 7,995 | 3 per set | 2 code-only, 1 compiler-only error. Counts only |

## Open differences by kind

| id | kind | tools that find it |
|---|---|---|
| A9 | comment and line placement around replaced calls | corpus2008 |
| A24 | `normalize()` of non-ASCII text throws | fuzz2 |
| AF2 | a function declaration in the skipped side of `\|\|` or `&&`, then used as a value: Babel says `Currently evaluating` | fuzz2 |
