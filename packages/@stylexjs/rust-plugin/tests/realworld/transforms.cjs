#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Real source files through real Babel setups, once with the Babel plugin and once with this
// compiler behind the same name, and a byte comparison of every output (code, map, metadata).
// The files are the repo's StyleX sources (examples, docs, shared UI) and, with --npm, the
// sources of packages from npm that use StyleX (open-props, react-strict-dom, ...). The setups
// are the configurations apps run:
//   next-prod, next-dev   next/babel (dev: React Refresh, the JSX development transform)
//   jest                  babel-preset-jest, preset-env for node, preset-react and TypeScript
//   jest-coverage         the same with babel-plugin-istanbul (a coverage run)
//   vite-dev              @vitejs/plugin-react's dev transform: React Refresh and JSX source
//   storybook             preset-env, preset-react and preset-typescript
//   hermes                babel-plugin-syntax-hermes-parser with Flow stripping and react-jsx
//   rn                    @react-native/babel-preset (from --modules DIR, an npm install)
//   plain, plain-dev      StyleX alone with the parser plugins the file's extension needs, as
//                         the unplugin and the bundler plugins run it (prod and dev options)
//
//   node tests/realworld/transforms.cjs [--repo DIR] [--setups a,b] [--npm DIR] [--modules DIR]
//                                       [--json out] [--report]
// --modules: a directory whose node_modules has presets the repo lacks (@react-native/babel-preset).
// --oss DIR: each directory in DIR is an app's source tree (not committed); its StyleX files join
//   the sources, with the app's directory as the root for module resolution.
//
// Each implementation runs in its own process and every setup names the StyleX plugin itself
// (the Babel plugin, or this package's js/babel.js), so nothing on disk changes. Exit code 1 when
// code or metadata differs; source-map-only differences are counted apart.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PKG = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const REPO = path.resolve(opt('--repo', path.resolve(PKG, '../../..')));
const NPM = opt('--npm', null) ? path.resolve(opt('--npm', null)) : null;
const MODULES = opt('--modules', null) ? path.resolve(opt('--modules', null)) : null;
const OSS = opt('--oss', null) ? path.resolve(opt('--oss', null)) : null;

const SOURCE = /\.(m?js|jsx|ts|tsx)$/;
function files(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.next', 'build', '.svelte-kit', 'storybook-static', '.build', 'lib', '.git', 'out', 'coverage'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (SOURCE.test(e.name) && !e.name.endsWith('.d.ts') && /@stylexjs\/stylex|stylex\.|from 'stylex'|from "stylex"/.test(fs.readFileSync(p, 'utf8'))) out.push(p);
  }
  return out;
}

// [name, root of the app (its rootDir for module resolution), files]
function sources() {
  const out = [];
  for (const e of fs.readdirSync(path.join(REPO, 'examples'))) out.push([e, path.join(REPO, 'examples', e), files(path.join(REPO, 'examples', e))]);
  out.push(['docs', path.join(REPO, 'packages/docs'), files(path.join(REPO, 'packages/docs'))]);
  out.push(['shared-ui', path.join(REPO, 'packages/shared-ui'), files(path.join(REPO, 'packages/shared-ui'))]);
  if (OSS) {
    for (const e of fs.readdirSync(OSS, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const root = path.join(OSS, e.name);
      out.push([`oss:${e.name}`, root, files(root)]);
    }
  }
  if (NPM) {
    for (const e of fs.readdirSync(NPM, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const root = path.join(NPM, e.name, 'package');
      const list = [];
      (function walk(d) {
        for (const f of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, f.name);
          if (f.isDirectory() && f.name !== 'node_modules') walk(p);
          else if (/\.(m?js|jsx)$/.test(f.name) && /@stylexjs\/stylex/.test(fs.readFileSync(p, 'utf8'))) list.push(p);
        }
      })(root);
      out.push([`npm:${e.name}`, root, list]);
    }
  }
  return out;
}

const SETUPS = ['next-prod', 'next-dev', 'jest', 'jest-coverage', 'vite-dev', 'storybook', 'hermes', 'plain', 'plain-dev', ...(MODULES ? ['rn'] : [])];

// ---- child: one implementation, writes every output under --out ----
if (args.includes('--child')) {
  const out = opt('--out');
  const setups = opt('--setups').split(',');
  const need = (m) => require(require.resolve(m, { paths: [...(MODULES ? [MODULES] : []), REPO, path.join(REPO, 'packages/@stylexjs/babel-plugin'), path.join(REPO, 'examples/example-nextjs'), path.join(REPO, 'examples/example-vite-react'), ...(NPM ? fs.readdirSync(NPM).map((d) => path.join(NPM, d, 'package')) : [])] }));
  const babel = need('@babel/core');
  const stylex = process.env.STYLEX_REALWORLD_IMPL === 'rust' ? path.join(PKG, 'js/babel.js') : path.join(REPO, 'packages/@stylexjs/babel-plugin');
  const ts = (f) => /\.tsx?$/.test(f);
  for (const setup of setups) {
    for (const [name, root, list] of sources()) {
      // the apps' own `@/*` aliases (docs: src, the CLI example: source)
      const aliasDir = name === 'docs' ? 'src' : name === 'example-cli' ? 'source' : '';
      const options = { dev: setup.endsWith('dev'), unstable_moduleResolution: { type: 'commonJS', rootDir: root }, aliases: { '@/*': [path.join(root, aliasDir, '*')] } };
      for (const file of list) {
        const code = fs.readFileSync(file, 'utf8');
        const config = {
          filename: file,
          cwd: root,
          babelrc: false,
          configFile: false,
          sourceMaps: true,
          sourceType: 'unambiguous',
          plugins: [],
          presets: [],
        };
        if (setup === 'next-prod' || setup === 'next-dev') {
          config.envName = setup === 'next-dev' ? 'development' : 'production';
          config.caller = { name: 'next-babel-turbo-loader', supportsStaticESM: true, supportsDynamicImport: true, isServer: false, isDev: setup === 'next-dev', hasJsxRuntime: true };
          config.presets.push(need('next/babel'));
          config.plugins.push([stylex, { ...options, runtimeInjection: false, enableInlinedConditionalMerge: true, treeshakeCompensation: true }]);
        } else if (setup === 'jest' || setup === 'jest-coverage') {
          config.presets.push(need('babel-preset-jest'), [need('@babel/preset-env'), { targets: { node: 'current' } }], [need('@babel/preset-react'), { runtime: 'automatic' }]);
          if (ts(file)) config.presets.push([need('@babel/preset-typescript'), { isTSX: true, allExtensions: true }]);
          config.plugins.push([stylex, { ...options, runtimeInjection: true }]);
          if (setup === 'jest-coverage') config.plugins.push([need('babel-plugin-istanbul'), { cwd: root, exclude: [] }]);
        } else if (setup === 'vite-dev') {
          config.parserOpts = { plugins: ts(file) ? ['jsx', 'typescript'] : ['jsx'] };
          config.plugins.push([stylex, options], [need('react-refresh/babel'), { skipEnvCheck: true }], need('@babel/plugin-transform-react-jsx-self'), need('@babel/plugin-transform-react-jsx-source'));
        } else if (setup === 'storybook') {
          config.presets.push([need('@babel/preset-env'), { targets: 'defaults' }], [need('@babel/preset-react'), { runtime: 'automatic' }]);
          if (ts(file)) config.presets.push([need('@babel/preset-typescript'), { isTSX: true, allExtensions: true }]);
          config.plugins.push([stylex, options]);
        } else if (setup === 'plain' || setup === 'plain-dev') {
          config.parserOpts = { plugins: /\.tsx$/.test(file) ? ['typescript', 'jsx'] : /\.[mc]?ts$/.test(file) ? ['typescript'] : ['jsx', 'flow'] };
          config.plugins.push([stylex, { ...options, dev: setup === 'plain-dev' }]);
        } else if (setup === 'rn') {
          config.presets.push([need('@react-native/babel-preset'), {}]);
          config.plugins.push([stylex, options]);
        } else if (setup === 'hermes') {
          if (ts(file)) continue;
          config.plugins.push(need('babel-plugin-syntax-hermes-parser'), [stylex, options], need('@babel/plugin-transform-flow-strip-types'), [need('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }]);
        }
        let text;
        try {
          const r = babel.transformSync(code, config);
          text = `${r.code}\n/* map */\n${JSON.stringify(r.map)}\n/* metadata */\n${JSON.stringify(r.metadata.stylex ?? null)}\n`;
        } catch (e) {
          text = `ERROR ${String(e && e.message).split('\n')[0]}\n`;
        }
        const dest = path.join(out, setup, name, path.relative(root, file) + '.out');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, text);
      }
    }
  }
  return;
}

// ---- parent ----
const setups = (opt('--setups', null) || SETUPS.join(',')).split(',');
const keep = path.resolve(opt('--keep', fs.mkdtempSync(path.join(os.tmpdir(), 'oxs-realworld-transforms-'))));
const runs = {};
{
  for (const impl of ['babel', 'rust']) {
    const out = path.join(keep, impl);
    fs.rmSync(out, { recursive: true, force: true });
    const r = spawnSync(process.execPath, [__filename, '--child', '--out', out, '--setups', setups.join(','), '--repo', REPO, ...(NPM ? ['--npm', NPM] : []), ...(MODULES ? ['--modules', MODULES] : []), ...(OSS ? ['--oss', OSS] : [])], {
      encoding: 'utf8',
      env: { ...process.env, STYLEX_REALWORLD_IMPL: impl, NODE_ENV: 'production', BROWSERSLIST_IGNORE_OLD_DATA: '1' },
      maxBuffer: 1 << 28,
    });
    if (r.status !== 0) {
      console.error(`${impl}: child exit ${r.status}\n${(r.stderr || '').slice(-3000)}`);
      process.exit(1);
    }
    runs[impl] = out;
  }
}

// compare
const summary = { setups: {} };
let bad = 0;
for (const setup of setups) {
  const a = path.join(runs.babel, setup);
  const list = [];
  (function walk(d) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else list.push(path.relative(a, p));
    }
  })(a);
  const s = { files: list.length, same: 0, mapOnly: [], differ: [], errors: 0 };
  for (const rel of list) {
    const x = fs.readFileSync(path.join(a, rel), 'utf8');
    const yPath = path.join(runs.rust, setup, rel);
    const y = fs.existsSync(yPath) ? fs.readFileSync(yPath, 'utf8') : '';
    if (x.startsWith('ERROR')) s.errors++;
    if (x === y) {
      s.same++;
      continue;
    }
    const code = (t) => t.split('\n/* map */\n')[0];
    const meta = (t) => t.split('\n/* metadata */\n')[1];
    if (code(x) === code(y) && meta(x) === meta(y)) {
      s.mapOnly.push(rel);
      continue;
    }
    let i = 0;
    while (i < x.length && x[i] === y[i]) i++;
    s.differ.push({ file: rel, babel: x.slice(Math.max(0, i - 80), i + 80), rust: y.slice(Math.max(0, i - 80), i + 80) });
  }
  if (s.differ.length) bad++;
  s.differCount = s.differ.length;
  summary.setups[setup] = s;
  console.log(`${setup}: ${s.same}/${s.files} identical${s.mapOnly.length ? `, ${s.mapOnly.length} differ in the source map only` : ''}${s.differ.length ? `, ${s.differ.length} differ` : ''}${s.errors ? ` (${s.errors} Babel errors)` : ''}`);
  for (const d of s.differ.slice(0, 3)) console.log(`  ${d.file}\n    babel: ${JSON.stringify(d.babel)}\n    rust:  ${JSON.stringify(d.rust)}`);
}
const json = opt('--json', null);
if (json) fs.writeFileSync(json, JSON.stringify(summary, null, 1));
console.log(`outputs in ${keep}`);
// --report: counts only, exit 0 (the gate's report-only step)
process.exit(bad && !args.includes('--report') ? 1 : 0);
