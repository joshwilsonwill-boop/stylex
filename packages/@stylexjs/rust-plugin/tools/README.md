# tools

- `fuzz/run.cjs` is a differential fuzzer. It compiles random StyleX programs with the Babel
  plugin (`packages/@stylexjs/babel-plugin/lib`) and with a candidate, and buckets the
  differences. Run `node tools/fuzz/run.cjs --candidate js/index.js --count 5000 --seed S`.
  `--case i` reruns one program and prints both outputs. The generator is `fuzz/gen.cjs`, the
  comparison is `fuzz/compare.cjs` and the minimizer is `fuzz/minimize.cjs`.
- `fuzz/files.cjs` runs the repo's own StyleX sources (docs, shared-ui, typescript-tests,
  atoms, examples) through both compilers. `fuzz/reduce-file.cjs` shrinks a file that differs.
- `perf/run.cjs` times each file of the benchmark fixtures with this package and with the Babel
  plugin. It pins each compiler with taskset and waits for a quiet machine.
- `perf/pgo-train.cjs` is the training run for `scripts/build-pgo.cjs`.
- `fuzz2/run.cjs` is a second, independent differential fuzzer. It compiles its own programs
  with the Babel plugin and with `js/babel.js`, and compares code, metadata, CSS, warnings and
  errors (`fuzz2/differ.cjs`). `fuzz2/builtins.cjs` fuzzes folded builtins.
- `bench/run.cjs` is the benchmark behind [PERF.md](../PERF.md). `bench/same.cjs` checks that a
  performance change keeps every output the same.
- `gate/gate.sh` builds the addon, runs cargo test and every package test in parallel, and
  writes one stable id per passing test.
- `apps/run.cjs` replays the example apps' real calls (recorded from their production builds
  with `--record`) through the Babel plugin and `js/babel.js`, with each app's options and once
  more in dev mode, and compares code, metadata, CSS, warnings and errors.
- `fuzz2/run.cjs` buckets the harmless differences in `DIFFERENCES.md` (`warning-repeat`,
  `icu-collation`) apart from the ones that count.
- `fuzz3/run.cjs` is the third fuzzer, independent of the other two. Each program is a small app
  on disk (theme files, cross-file imports, package.json files, theme packages) with comments and line breaks
  around every StyleX call, Flow (also through hermes-parser, with component and hook syntax) and
  TypeScript syntax, JSX attribute positions and option
  combinations, invalid ones included, and sometimes other Babel plugins in the same pass (JSX,
  TypeScript and Flow stripping, rest spread, CommonJS, preset-env, the React compiler). It compares code (exact and reprinted), metadata, CSS,
  warnings and errors through `js/babel.js` and `js/index.js`, minimizes each signature by
  text-range edits, and writes `case.json` files in the `tests/repros` format. Differences that
  go away under an open item's rewrite (`fuzz3/known.json`) count under that item.
