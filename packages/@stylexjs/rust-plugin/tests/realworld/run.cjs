#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Real builds of the repo's example apps, once with the Babel plugin and once with this
// compiler behind the same name, and a byte comparison of every file each build emits (JS, CSS,
// HTML, maps). The builds run as the apps configure them (webpack and rspack with babel-loader
// or the unplugin, Vite, Next.js, esbuild, Rollup), in production and development modes.
//
//   node tests/realworld/run.cjs [--repo DIR] [--apps webpack,vite] [--modes prod,dev]
//                                [--twice] [--json out.json] [--keep DIR]
//
// --repo    the checkout whose examples build (default: this package's). Its Babel plugin must
//           be built (packages/@stylexjs/babel-plugin/lib) and so must the unplugin.
// --twice   build each side twice, to find files that differ between two identical builds
//           (timestamps, ids, render timing); those are reported apart as unstable.
// --apps-config FILE  more apps, as JSON {name: {dir, prod: {cmd, out}, dev: ...}} with dir
//           absolute (app trees outside the repo, with their own node_modules).
// --pin     the Babel builds load this checkout's Babel plugin too (an app's own installed
//           @stylexjs/babel-plugin is a different version), so both sides differ only in the
//           compiler. On by default with --apps-config.
// --build-deps  build the StyleX packages the examples load (the unplugin) when their lib/ is
//           missing, as in a fresh checkout.
// --keep    where the outputs are copied (default: a temp directory), as
//           <app>-<mode>-<babel|rust|babel2|rust2>/.
// The rust builds preload tests/realworld/hook.cjs and hook.mjs, which resolve every load of
// @stylexjs/babel-plugin's entry to a shim with this package's js/babel.js (and its
// processStylexRules). Nothing on disk changes, so other work can use the checkout meanwhile.
// Exit code 1 when a build fails or a file differs.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const PKG = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const REPO = path.resolve(opt('--repo', path.resolve(PKG, '../../..')));
const keep = path.resolve(opt('--keep', fs.mkdtempSync(path.join(os.tmpdir(), 'oxs-realworld-'))));
fs.mkdirSync(keep, { recursive: true });

// app: example directory, and per mode the command and the directories it writes.
const APPS = {
  webpack: { prod: { cmd: ['yarn', '-s', 'example:build'], out: ['dist'] }, dev: { cmd: ['npx', 'webpack', '--mode', 'development'], out: ['dist'] } },
  rspack: { prod: { cmd: ['yarn', '-s', 'example:build'], out: ['dist'] }, dev: { cmd: ['npx', 'rspack', 'build', '--config', './rspack.config.js', '--mode', 'development'], out: ['dist'] } },
  vite: { prod: { cmd: ['yarn', '-s', 'example:build'], out: ['dist'] }, dev: { cmd: ['npx', 'vite', 'build', '--mode', 'development', '--minify', 'false'], out: ['dist'] } },
  'vite-react': { prod: { cmd: ['npx', 'vite', 'build'], out: ['dist'] }, dev: { cmd: ['npx', 'vite', 'build', '--mode', 'development', '--minify', 'false'], out: ['dist'] } },
  'vite-rsc': { prod: { cmd: ['yarn', '-s', 'example:build'], out: ['dist'] } },
  esbuild: { prod: { cmd: ['yarn', '-s', 'example:build'], out: ['public/dist'] } },
  rollup: { prod: { cmd: ['yarn', '-s', 'example:build'], out: ['.build'] } },
  nextjs: { prod: { cmd: ['yarn', '-s', 'example:build'], out: ['.next/static', '.next/server'] } },
  // the CLI's bin is not linked in a workspace checkout: run its entry
  cli: { prod: { cmd: ['node', '$REPO/packages/@stylexjs/cli/lib/index.js', '--config', '.stylex.json5'], out: ['src'] } },
  sveltekit: { prod: { cmd: ['npx', 'vite', 'build'], out: ['.svelte-kit/output'] } },
  waku: { prod: { cmd: ['yarn', '-s', 'example:build'], out: ['dist'] } },
  storybook: { prod: { cmd: ['npx', 'storybook', 'build', '--quiet', '-o', 'storybook-static'], out: ['storybook-static'] } },
  redwoodsdk: { prod: { cmd: ['yarn', '-s', 'example:build'], out: ['dist'] } },
  // the StyleX docs site (packages/docs)
  docs: { dir: 'packages/docs', prod: { cmd: ['yarn', '-s', 'build'], out: ['dist'] } },
};
const CACHES = ['node_modules/.cache', 'node_modules/.vite', '.next', '.vite'];
if (opt('--apps-config', null)) Object.assign(APPS, JSON.parse(fs.readFileSync(path.resolve(opt('--apps-config', null)), 'utf8')));
const pin = args.includes('--pin') || Boolean(opt('--apps-config', null));

const realPlugin = path.join(REPO, 'packages/@stylexjs/babel-plugin/lib/index.js');
const shimFile = path.join(keep, 'stylex-rust-shim.cjs');
fs.writeFileSync(
  shimFile,
  `'use strict';
// tests/realworld/run.cjs: the Babel plugin's entry for the rust builds.
require('node:fs').appendFileSync(${JSON.stringify(path.join(keep, 'shim-loads.txt'))}, process.pid + '\\n');
const real = require(${JSON.stringify(realPlugin)});
const adapter = require(${JSON.stringify(path.join(PKG, 'js/babel.js'))});
const native = require(${JSON.stringify(path.join(PKG, 'js/index.js'))});
const plugin = function stylexRust(api, options, dirname) { return adapter(api, options, dirname); };
Object.assign(plugin, real);
plugin.processStylexRules = native.processStylexRules;
plugin.withOptions = (options) => [plugin, options];
plugin.default = plugin;
module.exports = plugin;
`,
);
const babelShim = path.join(keep, 'stylex-babel-shim.cjs');
fs.writeFileSync(babelShim, `'use strict';\n// tests/realworld/run.cjs --pin: this checkout's Babel plugin for the Babel builds.\nmodule.exports = require(${JSON.stringify(realPlugin)});\n`);
const preload = `--require ${path.join(__dirname, 'hook.cjs')} --import ${path.join(__dirname, 'hook.mjs')}`;

function walk(dir, base = dir, out = new Map()) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else if (e.isFile()) out.set(path.relative(base, p), p);
  }
  return out;
}

function build(app, mode, impl, tag = impl) {
  const dir = path.resolve(REPO, APPS[app].dir || path.join('examples', `example-${app}`));
  const spec = APPS[app][mode];
  for (const o of [...spec.out, ...CACHES]) fs.rmSync(path.join(dir, o), { recursive: true, force: true });
  // Builds that rewrite tracked files (next build edits tsconfig.json) get them back.
  const tracked = ['tsconfig.json', 'next-env.d.ts'].map((f) => path.join(dir, f)).filter((f) => fs.existsSync(f)).map((f) => [f, fs.readFileSync(f)]);
  const t0 = Date.now();
  const loads = path.join(keep, 'shim-loads.txt');
  fs.rmSync(loads, { force: true });
  const cmd = spec.cmd.map((a) => a.replace('$REPO', REPO));
  const r = spawnSync(cmd[0], cmd.slice(1), {
    cwd: dir,
    encoding: 'utf8',
    timeout: 900000,
    env: { ...process.env, ...(impl === 'rust' || pin ? { STYLEX_REALWORLD_SHIM: impl === 'rust' ? shimFile : babelShim, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} ${preload}`.trim() } : {}), NEXT_TELEMETRY_DISABLED: '1', CI: '1', NODE_ENV: mode === 'dev' ? 'development' : 'production', BROWSERSLIST_IGNORE_OLD_DATA: '1' },
  });
  // a rust build that never loaded the shim compiled with the Babel plugin: a failure
  if (impl === 'rust' && r.status === 0 && !fs.existsSync(loads)) r.status = 'shim not loaded';
  const dest = path.join(keep, `${app}-${mode}-${tag}`);
  // Next.js names a build by a random id: kept to write it out of the comparison.
  const idFile = path.join(dir, '.next/BUILD_ID');
  const buildId = fs.existsSync(idFile) ? fs.readFileSync(idFile, 'utf8').trim() : null;
  fs.rmSync(dest, { recursive: true, force: true });
  for (const o of spec.out) if (fs.existsSync(path.join(dir, o))) fs.cpSync(path.join(dir, o), path.join(dest, o), { recursive: true });
  for (const o of [...spec.out, ...CACHES]) fs.rmSync(path.join(dir, o), { recursive: true, force: true });
  for (const [f, text] of tracked) fs.writeFileSync(f, text);
  return { status: r.status, seconds: (Date.now() - t0) / 1000, dest, buildId, log: `${(r.stdout || '').slice(-2000)}\n${(r.stderr || '').slice(-2000)}` };
}

// Files keyed by path with a build id written as BUILD_ID, and content hashes in file names
// (`app.CmdOvKLQ.js`, `C632TrzF.js`, `index-BWTwsxCb.css`) as HASH: a name changes with any
// content, so files are matched by their place and compared by bytes. Files that share a key are
// paired identical-content first. Contents get the build id written likewise.
const HASHED = /(^|[.-])([A-Za-z0-9_-]{8})(\.[a-z]+(\.map)?)$/;
function keyOf(rel, buildId) {
  const key = buildId ? rel.split(buildId).join('BUILD_ID') : rel;
  const m = HASHED.exec(path.basename(key));
  return m && /[A-Z0-9_-]/.test(m[2]) && /[a-z]/.test(m[2]) ? path.join(path.dirname(key), path.basename(key).replace(HASHED, '$1HASH$3')) : key;
}
function groups(dir, buildId) {
  const out = new Map();
  for (const [rel, p] of walk(dir)) {
    const key = keyOf(rel, buildId);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(p);
  }
  return out;
}
const sha = (b) => crypto.createHash('sha1').update(b).digest('hex');

// The same tags or lines in another order (a parallel build's preload links).
function sameUpToOrder(x, y) {
  if (x.length !== y.length) return false;
  const parts = (b) => b.toString('utf8').split(/(?=<)|\n/).sort().join('\n');
  return parts(x) === parts(y);
}
function read(p, buildId) {
  const b = fs.readFileSync(p);
  return buildId && b.includes(buildId) ? Buffer.from(b.toString('latin1').split(buildId).join('BUILD_ID'), 'latin1') : b;
}

function compare(a, b, idA = null, idB = null) {
  const ga = groups(a, idA);
  const gb = groups(b, idB);
  const res = { files: 0, same: 0, reordered: [], differ: [], onlyA: [], onlyB: [] };
  for (const [key, pas] of ga) {
    const pbs = gb.get(key) || [];
    const xa = pas.map((p) => ({ p, b: read(p, idA) }));
    const xb = pbs.map((p) => ({ p, b: read(p, idB) }));
    // identical contents first
    for (const x of [...xa]) {
      const i = xb.findIndex((y) => y.b.equals(x.b));
      if (i >= 0) {
        res.files++;
        res.same++;
        xa.splice(xa.indexOf(x), 1);
        xb.splice(i, 1);
      }
    }
    xa.sort((u, v) => u.p.localeCompare(v.p));
    xb.sort((u, v) => u.p.localeCompare(v.p));
    for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
      const x = xa[i];
      const y = xb[i];
      if (!y) {
        res.onlyA.push(key);
        continue;
      }
      if (!x) {
        res.onlyB.push(key);
        continue;
      }
      res.files++;
      if (sameUpToOrder(x.b, y.b)) {
        res.reordered.push(key);
        continue;
      }
      let j = 0;
      while (j < x.b.length && j < y.b.length && x.b[j] === y.b[j]) j++;
      const ctx = (buf) => buf.subarray(Math.max(0, j - 60), j + 60).toString('utf8').replace(/\s+/g, ' ');
      res.differ.push({ file: key, at: j, babel: ctx(x.b), rust: ctx(y.b) });
    }
  }
  for (const [key, pbs] of gb) if (!ga.has(key)) for (const _ of pbs) res.onlyB.push(key);
  return res;
}

if (args.includes('--build-deps')) {
  for (const dep of ['unplugin']) {
    const dir = path.join(REPO, 'packages/@stylexjs', dep);
    if (fs.existsSync(path.join(dir, 'lib'))) continue;
    const r = spawnSync('yarn', ['-s', 'build'], { cwd: dir, encoding: 'utf8', timeout: 600000 });
    if (r.status !== 0) {
      console.error(`building @stylexjs/${dep} failed:\n${(r.stderr || r.stdout || '').slice(-2000)}`);
      process.exit(2);
    }
  }
}

const apps = (opt('--apps', null) || Object.keys(APPS).join(',')).split(',');
const modes = (opt('--modes', 'prod,dev')).split(',');
const twice = args.includes('--twice');
const summary = { repo: path.basename(REPO), keep, apps: {} };
// One build at a time per app directory: app trees outside the repo are shared between
// checkouts. A lock older than 20 minutes is stale.
function lock(dir) {
  const l = path.join(dir, '.realworld-lock');
  for (;;) {
    try {
      fs.mkdirSync(l);
      return () => fs.rmSync(l, { recursive: true, force: true });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        if (Date.now() - fs.statSync(l).mtimeMs > 20 * 60000) fs.rmSync(l, { recursive: true, force: true });
      } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

let bad = 0;
{
  for (const app of apps) {
    if (!APPS[app]) continue;
    const unlock = lock(path.resolve(REPO, APPS[app].dir || path.join('examples', `example-${app}`)));
    try {
      for (const mode of modes) {
        if (!APPS[app] || !APPS[app][mode]) continue;
        const runs = { babel: build(app, mode, 'babel'), rust: build(app, mode, 'rust') };
        if (twice) {
          runs.babel2 = build(app, mode, 'babel', 'babel2');
          runs.rust2 = build(app, mode, 'rust', 'rust2');
        }
        const entry = { babel: { status: runs.babel.status, seconds: runs.babel.seconds }, rust: { status: runs.rust.status, seconds: runs.rust.seconds } };
        if (runs.babel.status !== 0 || runs.rust.status !== 0) {
          entry.failed = runs.babel.status !== 0 ? 'babel' : 'rust';
          entry.log = runs[entry.failed].log;
          bad++;
        } else {
          const c = compare(runs.babel.dest, runs.rust.dest, runs.babel.buildId, runs.rust.buildId);
          if (twice) {
            const noisy = new Set();
            for (const [x, y] of [['babel', 'babel2'], ['rust', 'rust2']]) {
              const noise = compare(runs[x].dest, runs[y].dest, runs[x].buildId, runs[y].buildId);
              for (const f of [...noise.differ.map((d) => d.file), ...noise.reordered, ...noise.onlyA, ...noise.onlyB]) noisy.add(f);
            }
            entry.unstable = [...noisy];
            c.differ = c.differ.filter((d) => !noisy.has(d.file));
            c.onlyA = c.onlyA.filter((f) => !noisy.has(f));
            c.onlyB = c.onlyB.filter((f) => !noisy.has(f));
          }
          Object.assign(entry, c);
          if (c.differ.length || c.onlyA.length || c.onlyB.length) bad++;
        }
        summary.apps[`${app} ${mode}`] = entry;
        const line = entry.failed
          ? `FAILED (${entry.failed} build exit ${runs[entry.failed].status})`
          : `${entry.same}/${entry.files} files identical${entry.differ.length ? `, ${entry.differ.length} differ` : ''}${entry.onlyA.length + entry.onlyB.length ? `, ${entry.onlyA.length + entry.onlyB.length} only in one` : ''}${entry.reordered && entry.reordered.length ? `, ${entry.reordered.length} reordered` : ''}${entry.unstable && entry.unstable.length ? `, ${entry.unstable.length} unstable` : ''}`;
        console.log(`${app} ${mode}: ${line} (babel ${entry.babel.seconds.toFixed(1)} s, rust ${entry.rust.seconds.toFixed(1)} s)`);
        for (const d of (entry.differ || []).slice(0, 3)) console.log(`  ${d.file} @${d.at}\n    babel: ${d.babel}\n    rust:  ${d.rust}`);
      }
    } finally {
      unlock();
    }
  }
}
const json = opt('--json', null);
if (json) fs.writeFileSync(json, JSON.stringify(summary, null, 1));
console.log(`outputs in ${keep}`);
// --report: counts only, exit 0 (the gate's report-only step)
process.exit(bad && !args.includes('--report') ? 1 : 0);
