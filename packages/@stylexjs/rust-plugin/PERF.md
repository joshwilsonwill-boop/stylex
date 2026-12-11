# Performance

How fast the compiler is against the Babel plugin, the previous version of this package
(meta/stylex `86aa3b917c`, built on SWC) and oj_stylex (another oxc-based StyleX compiler), how
to measure it, and what the numbers say. The bench names them `babel`, `oxs`, `b` and `oj`.

## Run it

```sh
yarn workspace @stylexjs/rust-plugin build
node tools/bench/record-apps.cjs          # once: records the example apps' calls to .bench/apps
tools/bench/build-b.sh                    # once: builds the previous version in .bench/b
STYLEX_BENCH_OJ=<oj-compat.cjs> yarn workspace @stylexjs/rust-plugin bench
```

`bench` takes `--sets fixtures,apps,lots,private`, `--modes warm,cold,first,pool`,
`--engines babel,oxs,b,oj`, `--reps`, `--rounds` and `--write` (puts the summary below). A full
run takes about 35 minutes, most of it Babel on the 7.3 MB file and the private corpus. Engines or
sets that are not there are skipped with a note. See the header of `tools/bench/run.cjs` for
the environment variables.

- **Sets.** The benchmark fixtures (perf and size, without lotsOfStyles), the example-app
  sources with the options each app passes, the 7.3 MB `lotsOfStyles.js`, and a private
  corpus of 8,000 Flow files from a large product codebase (`OXS_PRIVATE_CORPUS`, the files Babel
  compiles with that codebase's options). It reports counts and aggregates only.
- **Modes.** `warm` passes the same option values on every call, in a new object each time.
  `cold` passes a new `classNamePrefix` on every call, so any cache keyed by the whole options
  misses. `first` is loading the package plus the first call (`create-complex.js`), each sample
  a fresh process. `pool` is 8 worker threads compiling fixtures + apps, wall time after load.
- **Noise.** The bench machine is shared and unpinned. Per file, Babel runs in its own block (its
  garbage collections otherwise land in the native engines' samples) and the native engines
  run in a fresh random order every rep. Each pass runs twice (`rounds`). `oxs~` is oxs timed
  as a second engine: its ratio to oxs is the A/A spread of a run.
- **Stages.** With `stageTimes` (`crates/stylex_oxc/src/stages.rs`) on, the warm and cold
  passes also split oxs's time into napi input, parse, scope, pass 1, pass 2, emit, rules
  output and the JS side (options lookup, the call into the addon, decoding the result).

`tools/bench/same.cjs` is the output check for performance changes. It hashes code, map,
metadata, CSS and errors for the Babel suite inputs, the fixtures, the app calls, lotsOfStyles,
the private corpus and 6,000 fuzz programs, in warm, cold and alternating-prefix modes, once per
build, and compares.

## Results

<!-- bench:start -->
Before and after are this package without and with the speed work below. Both ran
with the harness above, at the same time, on 2026-12-10 01:56Z (load 20 to 30, unpinned). Per-file
medians in µs. "oxs ahead" is the geomean of engine time / oxs time on files both compile. oj
parses everything as TSX, so on the private corpus it compiles 255 of the 8,000 files (no
Flow-only syntax) and its columns there cover only those. The previous version fails 2 private
corpus files and 1 app file. A/A spread (oxs timed twice as two engines) stayed within 1.04x on
every set in the after run.

| set | oxs before µs | oxs after µs | b µs | oj µs | oxs vs Babel before → after | b vs Babel | oj vs Babel | oxs ahead of b / oj (after) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| fixtures warm | 151 | 113 | 192 | 170 | 43.81x → 47.95x | 19.34x | 36.17x | 2.48x / 1.51x |
| fixtures cold | 381 | 117 | 275 | 207 | 14.74x → 45.06x | 18.53x | 30.53x | 2.43x / 1.67x |
| apps warm | 142 | 117 | 507 | 202 | 57.87x → 70.04x | 17.27x | 36.63x | 4.14x / 1.91x |
| apps cold | 397 | 234 | 663 | 429 | 22.75x → 46.65x | 12.36x | 23.34x | 3.80x / 2.00x |
| lots warm | 450774 | 510648 | 977967 | 908533 | 29.00x → 29.31x | 15.31x | 16.48x | 1.92x / 1.78x |
| lots cold | 471315 | 484655 | 918957 | 934327 | 37.52x → 34.38x | 18.13x | 17.83x | 1.90x / 1.93x |
| private warm | 464 | 420 | 677 | 163 | 14.11x → 15.24x | 9.30x | 26.31x | 1.64x / 1.18x |
| private cold | 888 | 476 | 780 | 175 | 6.82x → 13.21x | 7.82x | 24.74x | 1.69x / 1.02x |

| first call (load + first, ms) | oxs before | oxs after | b | oj | Babel |
|---|---:|---:|---:|---:|---:|
| create-complex.js, fresh process | 6.30 | 6.37 | 13.2 | 2.97 | 257 |

| 8-worker pool (files/s) | oxs before | oxs after | b | oj | Babel |
|---|---:|---:|---:|---:|---:|
| fixtures + apps | see below | see below | 5933 | 22715 | 305 |

The pool numbers from the full runs (29,416 before, 26,154 after) were taken under different
load (the before run's private corpus pass was still going during the after run's pool). Rerun alone,
back to back: before 423 ms, after 413 ms wall for the same work (about 29,500 and 30,200
files/s).

Notes on the table:

- **Cold calls** now cost about what warm ones do on fixtures (117 against 113 µs). Apps are
  slower cold (234 against 117 µs in this run, 128 against 92 µs alone): their styles use vars
  whose names hash the prefix, so those rules are new work, and the JS side adds about 5 µs per
  call with app options. Natively (no JS), apps cold are within 7% of warm. The rest varies from
  run to run and is not explained yet.
- **Per file**, oxs is faster than both the previous version and oj on every fixture and every
  app file, warm and cold, including the create-heavy files (create-complex,
  createTheme-complex, props-runtime, lotsOfStylesDynamic).
- **The private corpus** went from 6.8x to 13.2x Babel cold, and oxs is 1.6 to 1.7x ahead of
  the previous version per file.
  Against oj on the 255 files oj compiles, oxs is 1.18x ahead warm and even cold (1.02x).
- **lotsOfStyles** is about 10% slower than before these changes. The safety
  checks added with them (the pre-parse depth scan on files over 157 KB, the post-parse nesting
  walk) explain most of it (see below). oxs is still 1.8 to 1.9x ahead of the previous version
  and oj.
- **First call** is 6.4 ms against oj's 3.0 and the previous version's 13.2. The compiler
  thread and more option handling added about 0.5 to 0.7 ms, and the startup changes below
  took that back.

## Recent speed work

Against oj, before (the package just before 8ef6180f) and after (f5f955e7, at the end of this
work), `yarn bench` on a loaded host. Medians in µs (ms for first call); "oj/oxs" is the geomean
of oj's time over oxs's on the files both compile. The last run had load 116: its pool row (A/A
4.4x) and private warm row (A/A 1.7x) are not usable, so those two come from the run at 84f8f595
(load 30 to 50, A/A 1.09 and 1.08).

| row | oxs before | oxs after | oj (after run) | oj/oxs before | oj/oxs after |
|---|---:|---:|---:|---:|---:|
| fixtures warm | 252 | 145 | 168 | 1.21x | 1.37x |
| fixtures cold | 249 | 149 | 206 | 1.36x | 1.58x |
| apps warm | 192 | 133 | 213 | 1.67x | 1.67x |
| apps cold | 267 | 138 | 297 | 1.61x | 2.03x |
| lotsOfStyles warm | 547,247 | 482,329 | 1,020,271 | 1.89x | 2.12x |
| lotsOfStyles cold | 553,642 | 474,899 | 1,096,122 | 1.99x | 2.31x |
| private warm (240 files oj compiles) | 526 | 469 | 200 | 1.14x | 1.35x |
| private cold | 585 | 507 | 230 | 1.10x | 1.37x |
| first call (load + first) | 8.45 | 7.08 | 3.11 | 0.38x | 0.44x |
| 8-worker pool, files/s | 20,442 | 20,741 | 16,869 | 1.11x | 1.23x |

Code removed along the way (6b9ccefe, 51b68dbd, c25d38ac, 28d2dd08, 041dd33b, 3c204785): 217
lines deleted and 76 added, outside tests and this file.
First call in interleaved fresh processes on a quieter host: 7.44 to 5.6 to 5.8 ms, oj 2.9 to 3.1.

- **Dynamic styles.** Each dynamic style function checked the whole file for its comment mark
  character with `str::contains`; it now uses memchr. lotsOfStylesDynamic.js natively 2,021 to
  1,853 µs, create-complex.js 284 to 278 µs (medians of 8, alternating builds).
- **One var name hash.** `var_name_hash` in api/vars.rs repeated the core crate's
  `create_authored_or_hashed_key`, with three `format!` calls where the core builds one string.
  Reading a vars proxy (`vars.color`) now uses the core function and joins its strings without
  `format!`. 8 lines removed. App files natively: 212.0 to 203.5 µs (median of 8, alternating
  builds); createTheme-complex.js unchanged.
- **Reading the input.** The UTF-8 read asked V8 for the UTF-8 length first, a pass over the
  whole string. The buffer is now 3 bytes a UTF-16 unit, which always fits, so V8 writes in
  one pass. Over the app files (84 records, 6 KB on average, 30 with non-ASCII text): 9.6 to
  6.1 µs a file in the "napi in" stage, and apps warm about 2% faster in two interleaved runs
  (load over 80).
- **Smaller values.** `Val::VarsProxy` held two `String`s inline, which made every value 56
  bytes. It now holds them behind an `Rc`, and a value is 32 bytes. Natively, alternating
  builds: create-complex.js 304 to 290 µs, lotsOfStyles.js 419.7 to 409.8 ms, apps unchanged
  (medians).
- **Flow files on the TypeScript fast path.** The fast path's text checks searched byte pairs
  and every line; they now use memchr and look only at lines holding a keyword, and the Flow
  line index is built only when Flow's parser runs. `fast_prepare` on the 232 private corpus
  files that take it: 58.7 to 39.7 µs a file. `flow_blank fastcheck` still finds the fast path
  equal to Flow's parser on all of them, and `fuzz-types` on 665 generated ones. On the 240
  private files oj can compile (214 of them on this path), per-file interleaved runs had oj
  about 1.27x faster than oxs before this change: oxs parses such a file up to three times
  (a failing plain parse, the TSX parse, the blanked text) where oj parses it once. The fast
  path now also takes `unknown`, `never` and `undefined` types, which Flow's parser reads as
  primitives with the same spans (245 private files take it, all equal to Flow's parser; 1,080
  of 5,000 `fuzz-types` programs). With both, oj is about 1.1 to 1.2x faster on those 240 files
  (oj/oxs geomean 0.78 before, 0.82 and 0.90 in two runs after). Files that go through
  Flow's parser build the line index by jumping between line terminator bytes with memchr:
  8.7 to 4.3 µs a file over the private corpus (same line starts on all 8,000 files).
- **Less time around each call.** Three small changes, each checked with the output check.
  The JS thread now spins up to 1 ms for its transform's result instead of 50 µs while it is
  the only JS thread compiling (parking and waking cost 10 µs or more per call, more under
  load): apps warm 2.9% and fixtures warm 3.6% faster in interleaved fresh processes. Worker
  pools keep the short spin: an 8-worker pool measured the same either way within its noise
  (±15% here), and spinning threads can slow compilers that share their cores. Copying a cached
  rule's declarations before wrapping them is gone too (create-complex about 2% faster). The input string is read with V8's UTF-8 writer, falling back to the UTF-16 path
  when the text holds U+FFFD or an encoded surrogate: reading lotsOfStyles.js went from about
  15 to 5.6 ms, apps from 9.3 to 7 µs a call (apps warm 2.2% faster). The sx prop pre-check
  searches with memchr's memmem instead of `match_indices` (about 1.5% of an app call).
- **Apps cold.** A new `classNamePrefix` on an options set seen before now finds that set's
  entry while checking the recent option sets, so it builds no options key and takes no new
  slot. JS overhead of a cold call over a warm one, with the Next.js example's options on a
  small file: 7.0 to 2.2 µs. `yarn bench --sets apps --modes warm,cold`, geomean cold / warm:
  1.175 before, 1.00 and 1.04 after (3 rounds each). What is left is native: rules whose values
  hold prefix-hashed var names are new per prefix (about 4% of a cold app call).
  Later, simpler: options that differ only in a string prefix share one entry, and the prefix
  goes with every transform. That dropped the per-prefix entries, the identity cache (the
  recent list does the same check) and a second options comparison. js/main.js: 118 lines
  removed, 47 added. Apps cold / warm in interleaved runs: 0.982 and 0.999 of before.
- **lotsOfStyles: a faster pre-parse depth scan.** The scan (`limits.rs`) skips ASCII word
  characters and runs of blanks and line breaks in tight loops, and reads `else`, `case` and
  `default` from the keyword table it already consults. Same results: checked against the old
  scanner on 7,300 inputs (corpus2008, the Babel suite, the benchmark fixtures, stress shapes)
  at four limits, and on every prefix of the short ones. The scan of lotsOfStyles.js went from
  26.1 to 21.3 ms (best of 15). The whole file, interleaved fresh processes: 2 to 8% faster in
  three runs (A/A 1.000 and 1.009). The post-parse nesting walk is 7.4 ms of the file and stays:
  the pre-scan cannot prove its budgets (it does not count member, call or `*` chains).
  The search for the first `sx` prop walked the whole tree whenever the text held `sx`, as in
  `MozOsxFontSmoothing`; it now walks only when an occurrence stands alone (no name character
  on either side). lotsOfStyles.js natively: 453.6 to 446.0 ms (median of 6, alternating).
  Packing 163,547 rules for JS now checks for separators with memchr and prints whole
  priorities as integers (the same text, checked on 2 million values), natively 439.5 to
  421.3 ms (best of 6). Both together in Node, interleaved fresh processes: 1.3% faster.
  In JS, the packed rules are read field by field with `indexOf` instead of one `split`,
  whose array of 650,000 fields was garbage that the collector then promoted: reading the
  rules of lotsOfStyles.js takes about 30 ms instead of 48 (median of 10), and the whole file
  was 16% and 35% faster in two interleaved runs on a loaded host (load 60 to 75). App files
  read their rules about 30% faster too (5 µs to 3.6 to 6.9 µs). But before the JIT warms up
  the field-by-field loop is slower: the first call went from 1.43 to 2.10 ms. Rule texts up
  to 1 MB now take one split again (first call 1.91 to 1.45 ms, interleaved fresh processes),
  and larger ones the loop (lotsOfStyles unchanged).
- **First call: V8 code cache.** `js/index.js` is now a small loader. It compiles `main.js`
  (the API, the old `index.js`) and `options.js` with `vm.Script` and keeps V8's cached data
  in a per-user directory under the temp directory (`stylex-rust-plugin-<uid>`, mode 700),
  keyed by the Node build, its flags and the sources. A process without a usable cache writes
  one when it exits, so the cache also holds the functions the first call compiled. Load plus
  first call of create-complex.js went from 7.44 to 5.68 ms (80 fresh processes per build,
  interleaved, A/A within 1.6%; oj 2.86). The first call after the load went from 3.47 to
  1.53 ms. The first process after an install or upgrade pays about 1.4 ms more, once.
  A cache written by a process that only loaded the package (a build tool's config step)
  lacks the functions a transform compiles, and the first call then took 3.5 ms again: such a
  cache is marked, and the next process that compiles a file replaces it once. One compiling
  process was not enough either: a cache first written after a small file with other options
  lacked functions a larger file needs (first call 1.79 ms against 1.41). The first four
  processes that compile now each write it, and each write holds what the process loaded plus
  what it compiled, so the cache becomes their union and then stays.
  `NODE_DISABLE_COMPILE_CACHE=1` and vm contexts (Jest) use plain `require`, which costs
  about 0.6 ms more than before (one more module). Node's own compile cache
  (`module.enableCompileCache()`) was slower here (8.15 against 7.21 ms) and turns on for the
  whole process.
- **Cold calls.** A new `classNamePrefix` per call used to cost about as much as a first
  call. Three causes: option validation built several `Error`s per options object (stack
  traces, about 130 µs, 200 µs before the fix), the compiled-rule cache was cleared on
  any change to the options it read, the prefix included, and every new options value built and
  parsed its own native options. Now failed checks are plain objects whose shape descriptions
  are built only when read, the rule cache holds the prefix-free part of each rule (hash,
  declarations, priority) for up to four option sets and adds the prefix when used, and options
  that differ only in a string prefix share one native compiler (the prefix rides with each
  transform). Validating an options object: 130 µs to 4 µs. Cold JS overhead per call: 200 µs
  to 2.3 µs over warm.
- **Many separate `create()` calls.** Pass 2 scanned every style variable once per create
  declarator. 20,000 separate creates: 393 ms to 121 ms, and 40,000 take 261 ms (linear).
- **Startup.** The option checks moved into `js/options.js` (one module fewer, about 0.4 ms
  in a fresh process here), failure messages are lazy (first validation 1.24 to 0.79 ms), and
  the compiler thread compiles two small files while JS loads.
- **build:pgo** works again. `scripts/cargo.cjs` dropped the caller's `RUSTFLAGS`, so the
  instrumented build was a plain one and training wrote no profiles.
- **Bench fairness.** The previous version keeps its last Flow parse per thread. Every timed call now gets a
  unique trailing comment, as a build that compiles each file once would see.

## Where the time goes

- **The private corpus** is 73 to 77% parsing: Flow's parser, type blanking, then oxc on the
  blanked text. Most of its files have Flow-only syntax and go through Flow's parser; the TS fast path takes the
  rest. Scope, both passes, emit and the JS side are 20 to 25% together. Dropping Flow's AST is
  about 7% of its time; arena reuse across files would remove it.
- **Create-heavy files** spend about 60% in pass 1: evaluating the arguments (member and
  identifier lookups into imported vars), flattening, and compiling rules. Per call, the JS
  side and the hop to the compiler thread cost about 3.3 µs for an empty file, plus 2 to 14 µs
  when the compiler thread has gone to sleep since the last call.
- **lotsOfStyles** got about 10% slower between the before and after runs, from the
  safety checks: the pre-parse depth scan runs on files over 157 KB (about 7% of this file) and
  the post-parse nesting walk (about 2%). Ordinary files are under the scan's threshold.
- **First call** is about 6.3 ms here against oj's 3.0 ms: 1.0 ms to load the addon, 2.2 ms
  to compile and run the package's 43 KB of JS, 0.8 ms for the first options validation (V8
  compiles each function on first call), and the first transform. The code cache (above) takes
  out most of the JS compile time. What is left, measured in one process: about 1.3 ms to load
  the addon, 0.75 ms the first use of `node:vm`, 0.6 ms reading the sources and the cache, 1 ms
  deserializing and running the JS, and the first transform (about 1 ms of native work, 0.3 ms
  of JS). One young-generation GC (about 0.7 ms) usually lands in that window, for oj too.

## Build profile

Warm geomean µs per file, oxs only, 8 to 10 interleaved runs per build (fixtures, apps, 300
private corpus files), unpinned. Build time is a fresh `cargo build` of the addon with 16 jobs.

| build | fixtures | apps | private | build time | addon |
|---|---:|---:|---:|---:|---:|
| plain (default: opt-level 3, 16 codegen units, no LTO) | 127.0 | 89.6 | 311.8 | 37 s | 11.8 MB |
| codegen-units = 1 | 126.1 | 87.8 | 324.3 | 76 s | 9.3 MB |
| thin LTO | 122.6 | 89.2 | noisy | 36 s | 11.7 MB |
| fat LTO, 16 units | 122.9 | 86.8 | 301.0 | 84 s | 9.3 MB |
| fat LTO, 1 unit | 119.6 | 84.7 | 284.7 | 108 s | 8.8 MB |
| PGO (`build:pgo`) | 114.5 | 79.9 | 250.9 | 96 s (two builds and a training run) | 11.8 MB |

The default stays plain. Fat LTO with one codegen unit wins 5 to 9% but triples the build,
and every CI run builds the addon and the release test binaries. PGO wins 10 to 20% and stays
opt-in: it needs `llvm-tools`, a built Babel plugin and two builds.

The release profile's `lto` setting does nothing for `cargo build` here: the crate is both a
`cdylib` and an `rlib`, and cargo does not run LTO for a crate with an `rlib` output. LTO numbers
above come from `cargo rustc --lib --crate-type cdylib`, as the previous version's build script does.

## Full after run

`yarn bench` output for the after column.

Run 2026-12-10 01:56Z on 252 CPUs, Node v22.23.2, load 19.5/24.4/29.9, unpinned. 11 reps per file, 2 rounds. Per-file medians. "vs Babel" is the geomean of Babel time / engine time. "oxs ahead" is the geomean of engine time / oxs time on files both compile (above 1: oxs is faster). A/A: the widest round-to-round ratio of an engine's geomean, and `oxs~` (oxs timed as a second candidate) against oxs.

**fixtures warm** (9 files, 0.06 MB, errors oj 1)

| engine | median µs | vs Babel | oxs ahead | MB/s | files/s | A/A rounds |
|---|---:|---:|---:|---:|---:|---:|
| babel | 2470 | - | 47.95x | 0.35 | 51.9 | 1.07x |
| oxs | 113 | 47.95x | - | 19.3 | 2869 | 1.00x |
| b | 192 | 19.34x | 2.48x | 7.59 | 1128 | 1.06x |
| oj | 170 | 36.17x | 1.51x | 12.9 | 1797 | 1.01x |
| oxs~ | 112 | 47.71x | 1.01x | 19.8 | 2948 | 1.04x |

A/A twin (oxs~ time / oxs time) by round: 0.969, 1.005.

oxs stages per pass (3.33 ms): napi in 2%, parse 19%, scope 3%, pass 1 (create, vars, themes) 61%, pass 2 (props, atoms) 1%, emit 3%, rules out 2%, js + napi 9%.

**fixtures cold** (9 files, 0.06 MB, errors oj 1)

| engine | median µs | vs Babel | oxs ahead | MB/s | files/s | A/A rounds |
|---|---:|---:|---:|---:|---:|---:|
| babel | 2675 | - | 45.06x | 0.34 | 51.0 | 1.05x |
| oxs | 117 | 45.06x | - | 18.2 | 2699 | 1.00x |
| b | 275 | 18.53x | 2.43x | 7.41 | 1101 | 1.01x |
| oj | 207 | 30.53x | 1.67x | 11.5 | 1602 | 1.09x |
| oxs~ | 143 | 45.37x | 0.99x | 18.8 | 2801 | 1.02x |

A/A twin (oxs~ time / oxs time) by round: 1.014, 0.993.

oxs stages per pass (3.35 ms): napi in 2%, parse 19%, scope 3%, pass 1 (create, vars, themes) 62%, pass 2 (props, atoms) 1%, emit 3%, rules out 2%, js + napi 8%.

**apps warm** (30 files, 0.13 MB, errors b 1)

| engine | median µs | vs Babel | oxs ahead | MB/s | files/s | A/A rounds |
|---|---:|---:|---:|---:|---:|---:|
| babel | 4534 | - | 70.04x | 0.16 | 39.2 | 1.04x |
| oxs | 117 | 70.04x | - | 23.4 | 5612 | 1.06x |
| b | 507 | 17.27x | 4.14x | 4.90 | 1272 | 1.03x |
| oj | 202 | 36.63x | 1.91x | 14.3 | 3418 | 1.04x |
| oxs~ | 122 | 68.16x | 1.03x | 23.0 | 5509 | 1.01x |

A/A twin (oxs~ time / oxs time) by round: 0.979, 1.028.

oxs stages per pass (5.67 ms): napi in 3%, parse 17%, scope 7%, pass 1 (create, vars, themes) 45%, pass 2 (props, atoms) 8%, emit 6%, rules out 2%, js + napi 12%.

**apps cold** (30 files, 0.13 MB, errors b 1)

| engine | median µs | vs Babel | oxs ahead | MB/s | files/s | A/A rounds |
|---|---:|---:|---:|---:|---:|---:|
| babel | 5476 | - | 46.65x | 0.15 | 35.0 | 1.06x |
| oxs | 234 | 46.65x | - | 13.4 | 3199 | 1.03x |
| b | 663 | 12.36x | 3.80x | 3.32 | 862 | 1.11x |
| oj | 429 | 23.34x | 2.00x | 7.38 | 1766 | 1.17x |
| oxs~ | 255 | 45.17x | 1.03x | 12.8 | 3064 | 1.06x |

A/A twin (oxs~ time / oxs time) by round: 1.006, 1.033.

oxs stages per pass (7.01 ms): napi in 3%, parse 15%, scope 7%, pass 1 (create, vars, themes) 46%, pass 2 (props, atoms) 7%, emit 6%, rules out 2%, js + napi 15%.

**lots warm** (1 files, 7.33 MB)

| engine | median µs | vs Babel | oxs ahead | MB/s | files/s | A/A rounds |
|---|---:|---:|---:|---:|---:|---:|
| babel | 14968634 | - | 29.31x | 0.49 | 0.07 | 1.10x |
| oxs | 510648 | 29.31x | - | 14.4 | 1.96 | 1.03x |
| b | 977967 | 15.31x | 1.92x | 7.50 | 1.02 | 1.01x |
| oj | 908533 | 16.48x | 1.78x | 8.07 | 1.10 | 1.02x |
| oxs~ | 516868 | 28.96x | 1.01x | 14.2 | 1.93 | 1.05x |

A/A twin (oxs~ time / oxs time) by round: 0.999, 1.012.

oxs stages per pass (477 ms): napi in 2%, parse 14%, scope 2%, pass 1 (create, vars, themes) 56%, pass 2 (props, atoms) 1%, emit 1%, rules out 4%, js + napi 19%.

**lots cold** (1 files, 7.33 MB)

| engine | median µs | vs Babel | oxs ahead | MB/s | files/s | A/A rounds |
|---|---:|---:|---:|---:|---:|---:|
| babel | 16662687 | - | 34.38x | 0.44 | 0.06 | 1.06x |
| oxs | 484655 | 34.38x | - | 15.1 | 2.06 | 1.02x |
| b | 918957 | 18.13x | 1.90x | 7.98 | 1.09 | 1.02x |
| oj | 934327 | 17.83x | 1.93x | 7.85 | 1.07 | 1.02x |
| oxs~ | 503867 | 33.07x | 1.04x | 14.5 | 1.98 | 1.04x |

A/A twin (oxs~ time / oxs time) by round: 1.023, 1.040.

oxs stages per pass (481 ms): napi in 2%, parse 14%, scope 2%, pass 1 (create, vars, themes) 56%, pass 2 (props, atoms) 1%, emit 1%, rules out 4%, js + napi 20%.

**private warm** (8000 files, 70.98 MB, errors oj 7745, b 2)

| engine | median µs | vs Babel | oxs ahead | MB/s | files/s | A/A rounds |
|---|---:|---:|---:|---:|---:|---:|
| babel | 5711 | - | 15.24x | 0.86 | 96.5 | 1.04x |
| oxs | 420 | 15.24x | - | 13.2 | 1489 | 1.01x |
| b | 677 | 9.30x | 1.64x | 9.10 | 1026 | 1.00x |
| oj | 163 | 26.31x | 1.18x | 21.8 | 3702 | 1.06x |
| oxs~ | 418 | 15.24x | 1.00x | 13.2 | 1490 | 1.01x |

A/A twin (oxs~ time / oxs time) by round: 1.000, 1.000.

oxs stages per pass (5191 ms): napi in 2%, parse 79%, scope 4%, pass 1 (create, vars, themes) 6%, pass 2 (props, atoms) 3%, emit 3%, rules out 0%, js + napi 4%.

**private cold** (8000 files, 70.98 MB, errors oj 7745, b 2)

| engine | median µs | vs Babel | oxs ahead | MB/s | files/s | A/A rounds |
|---|---:|---:|---:|---:|---:|---:|
| babel | 5619 | - | 13.21x | 0.87 | 98.3 | 1.02x |
| oxs | 476 | 13.21x | - | 12.0 | 1352 | 1.08x |
| b | 780 | 7.82x | 1.69x | 7.94 | 895 | 1.08x |
| oj | 175 | 24.74x | 1.02x | 21.8 | 3691 | 1.06x |
| oxs~ | 474 | 13.22x | 1.00x | 12.0 | 1352 | 1.08x |

A/A twin (oxs~ time / oxs time) by round: 1.001, 0.999.

oxs stages per pass (5800 ms): napi in 2%, parse 76%, scope 4%, pass 1 (create, vars, themes) 6%, pass 2 (props, atoms) 3%, emit 2%, rules out 0%, js + napi 7%.

**first call in a fresh process** (create-complex.js, median of 20 processes)

| engine | load ms | first call ms | load + first ms | second call ms |
|---|---:|---:|---:|---:|
| babel | 148 | 109 | 257 | 43.4 |
| oxs | 3.42 | 2.94 | 6.37 | 0.50 |
| b | 7.93 | 5.19 | 13.2 | 1.28 |
| oj | 1.48 | 1.49 | 2.97 | 0.55 |

**8-worker pool** (fixtures + apps, 39 files, 40 passes per worker, Babel 4, warm, wall time after load; files an engine throws on are left out)

| engine | files | wall ms | files/s | vs Babel (files/s) | spread |
|---|---:|---:|---:|---:|---:|
| babel | 39 | 4092 | 305 | - | 1.01x |
| oxs | 39 | 477 | 26154 | 85.76x | 1.06x |
| b | 38 | 2050 | 5933 | 19.45x | 1.43x |
| oj | 38 | 535 | 22715 | 74.48x | 1.07x |
<!-- bench:end -->
