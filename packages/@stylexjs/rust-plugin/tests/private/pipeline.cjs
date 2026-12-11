#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// The private corpus (tests/private/run.cjs) through a Babel pipeline like an app's:
//   [babel-plugin-syntax-hermes-parser, StyleX, flow-strip-types, react-jsx (automatic)]
// with StyleX as the Babel plugin on one side and as js/babel.js on the other, with the prod and
// dev plugin options, and a dev build's pipeline (react-jsx-development instead of react-jsx)
// with the prod options as set `jsxdev`. Prints counts only; per-file kinds go to
// <dir>/pipeline-details.json.
//
//   node tests/private/pipeline.cjs [--dir D] [--jobs N] [--json out.json]
//
// Per file and option set (prod, and dev on top): `same` (code and metadata identical),
// `layout` (the code differs in comments or formatting only), `semantic` (metadata, or the code
// with comments dropped and reprinted, differs), `oxsErrorOnly`, `babelErrorOnly`,
// `bothErrorSame`, `bothErrorDiff`. Babel's results are cached under D/.babel-cache-pipeline.
// Exit code 2 when the sample is missing, 0 otherwise: the gate compares the counts with main's.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { fork } = require('node:child_process');

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const dir = path.resolve(opt('--dir', process.env.OXS_PRIVATE_CORPUS || '/nonexistent'));
const ROOT = path.resolve(__dirname, '../..');
const SM = path.resolve(ROOT, '../../..');

const SETS = (() => {
  let prod = {};
  try {
    prod = JSON.parse(fs.readFileSync(path.join(dir, 'options.json'), 'utf8')).prod ?? {};
  } catch {}
  return { prod, dev: { ...prod, dev: true, debug: true } };
})();

const head = (e) =>
  String(e && e.message !== undefined ? e.message : e)
    .split('\n')[0]
    .replace(/^\/[^:]*: /, '')
    .replace(/\(\d+:\d+\)$/, '')
    .slice(0, 200);

if (args.includes('--worker')) {
  const pluginRoot = path.join(SM, 'packages/@stylexjs/babel-plugin');
  const need = (m) => require(require.resolve(m, { paths: [pluginRoot, SM] }));
  const babel = need('@babel/core');
  const parser = need('@babel/parser');
  const generate = need('@babel/generator').default;
  const realMod = require(path.join(pluginRoot, 'lib/index.js'));
  const real = realMod.default ?? realMod;
  const adapter = require(path.join(path.dirname(require.resolve(process.env.OXS || path.join(ROOT, 'js/index.js'))), 'babel.js'));
  const hermes = need('babel-plugin-syntax-hermes-parser');
  const strip = need('@babel/plugin-transform-flow-strip-types');
  const jsx = need('@babel/plugin-transform-react-jsx');
  const jsxDev = need('@babel/plugin-transform-react-jsx-development');
  const libKey = crypto.createHash('sha256').update(fs.readFileSync(path.join(pluginRoot, 'lib/index.js'))).digest('hex').slice(0, 16);
  const cacheDir = path.join(dir, '.babel-cache-pipeline');

  const run = (plugin, code, filename, set) => {
    const { warn, error, log } = console;
    console.warn = console.error = console.log = () => {};
    try {
      const r = babel.transformSync(code, {
        filename,
        babelrc: false,
        configFile: false,
        compact: false,
        sourceType: 'unambiguous',
        plugins: set === 'jsxdev' ? [hermes, [plugin, SETS.prod], strip, jsxDev] : [hermes, [plugin, SETS[set]], strip, [jsx, { runtime: 'automatic' }]],
      });
      return { code: r.code, meta: JSON.stringify(r.metadata.stylex ?? []) };
    } catch (e) {
      return { error: head(e) };
    } finally {
      Object.assign(console, { warn, error, log });
    }
  };
  const runBabel = (code, filename, set) => {
    const key = crypto.createHash('sha256').update(libKey).update(set).update(filename).update(code).digest('hex');
    const file = path.join(cacheDir, key.slice(0, 2), `${key}.json`);
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {}
    const r = run(real, code, filename, set);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(r));
    return r;
  };
  const canon = (code) => {
    try {
      return generate(parser.parse(code, { sourceType: 'unambiguous', plugins: ['jsx', ['flow', { all: true }]] }), { comments: false }).code;
    } catch {
      return null;
    }
  };

  process.on('message', ({ items, set }) => {
    const out = items.map((m) => {
      const code = fs.readFileSync(path.join(dir, m.local), 'utf8');
      // An absolute name: plugins that embed it (the JSX development transform's _jsxFileName)
      // would resolve a relative one against the cwd, which the Babel cache does not key on.
      const filename = path.join('/', m.path);
      const a = runBabel(code, filename, set);
      const b = run(adapter, code, filename, set);
      if (a.error && b.error) return { i: m.i, k: a.error === b.error ? 'bothErrorSame' : 'bothErrorDiff' };
      if (a.error) return { i: m.i, k: 'babelErrorOnly', e: a.error };
      if (b.error) return { i: m.i, k: 'oxsErrorOnly', e: b.error };
      if (a.meta !== b.meta) return { i: m.i, k: 'semantic', what: 'metadata' };
      if (a.code === b.code) return { i: m.i, k: 'same' };
      const ca = canon(a.code);
      return { i: m.i, k: ca != null && ca === canon(b.code) ? 'layout' : 'semantic', what: 'code' };
    });
    process.send(out);
    process.exit(0);
  });
  return;
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
} catch {
  console.error(`no private corpus at ${dir}`);
  process.exit(2);
}
let compiles = null;
try {
  compiles = new Set(JSON.parse(fs.readFileSync(path.join(dir, 'babel-compiles.json'), 'utf8')));
} catch {}
const items = manifest.filter((m) => !compiles || compiles.has(m.i));
const jobs = Math.max(1, Number(opt('--jobs', Math.max(1, Math.floor(os.cpus().length / 2)))));
const KINDS = ['same', 'layout', 'semantic', 'oxsErrorOnly', 'babelErrorOnly', 'bothErrorSame', 'bothErrorDiff'];

(async () => {
  const sets = {};
  const details = {};
  for (const set of ['prod', 'dev', 'jsxdev']) {
    const chunks = Array.from({ length: Math.min(jobs, items.length) }, (_, j) => items.filter((_, i) => i % jobs === j));
    const results = (
      await Promise.all(
        chunks.map(
          (c) =>
            new Promise((resolve, reject) => {
              const w = fork(__filename, [...args, '--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
              w.on('message', resolve);
              w.on('exit', (code) => code !== 0 && reject(new Error(`worker exited ${code}`)));
              w.send({ items: c, set });
            }),
        ),
      )
    ).flat();
    const tally = Object.fromEntries(KINDS.map((k) => [k, 0]));
    for (const r of results) tally[r.k]++;
    sets[set] = tally;
    details[set] = results.filter((r) => r.k !== 'same');
    console.log(`${set}: ${items.length} files, ${KINDS.map((k) => `${k} ${tally[k]}`).join(', ')}`);
  }
  fs.writeFileSync(path.join(dir, 'pipeline-details.json'), JSON.stringify(details));
  const json = opt('--json', null);
  if (json) fs.writeFileSync(json, JSON.stringify({ files: items.length, sets }));
})().catch((e) => {
  console.error(String(e && e.stack));
  process.exit(1);
});
