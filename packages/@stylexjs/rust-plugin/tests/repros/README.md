# Repros

Minimized programs where this compiler and the Babel plugin disagree, or did. Each
`<name>/case.json` holds `code`, `filename`, `options` and `files` (other modules of the app,
written under a scratch root that `$ROOT` names). `node tests/repros/run.cjs` prints which still
differ. When a fix lands, its red-first test lives with the code and the repro stays as a record.
