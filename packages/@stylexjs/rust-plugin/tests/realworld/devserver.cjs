#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Dev servers of the example apps, once with the Babel plugin and once with this compiler
// behind the same name (the hooks of run.cjs), and a byte comparison of what they serve: each
// page's HTML and every same-origin script, module and stylesheet it leads to (followed through
// imports), as a browser on a fresh load would fetch them.
//
//   node tests/realworld/devserver.cjs [--repo DIR] [--apps vite,nextjs] [--json out.json]
//
// A second Babel server marks responses that change between two identical servers (request
// ids, tokens, hashes of the start time) as unstable. Exit code 1 when a server fails to start
// or a response differs.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PKG = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const REPO = path.resolve(opt('--repo', path.resolve(PKG, '../../..')));
const keep = path.resolve(opt('--keep', fs.mkdtempSync(path.join(os.tmpdir(), 'oxs-realworld-dev-'))));
fs.mkdirSync(keep, { recursive: true });

// app: the dev command (PORT is replaced), the pages to load, and the caches to clear.
const APPS = {
  vite: { cmd: ['npx', 'vite', '--port', 'PORT', '--strictPort'], pages: ['/'] },
  'vite-react': { cmd: ['npx', 'vite', '--port', 'PORT', '--strictPort'], pages: ['/'] },
  webpack: { cmd: ['npx', 'webpack', 'serve', '--config', './webpack.config.js', '--mode', 'development', '--port', 'PORT'], pages: ['/'] },
  rspack: { cmd: ['npx', 'rspack', 'serve', '--config', './rspack.config.js', '--port', 'PORT'], pages: ['/'] },
  nextjs: { cmd: ['npx', 'next', 'dev', '-p', 'PORT'], pages: ['/', '/ds-demo', '/nested-demo', '/theming-demos'], out: ['.next'] },
};
const CACHES = ['node_modules/.cache', 'node_modules/.vite', '.next', '.vite', 'dist'];
// --apps-config FILE: more apps, JSON {name: {dir, cmd, pages}} with dir absolute (app trees outside
// the repo). Their Babel servers load this checkout's Babel plugin too, as run.cjs --pin does.
const appsConfig = args.includes('--apps-config') ? args[args.indexOf('--apps-config') + 1] : null;
if (appsConfig) Object.assign(APPS, JSON.parse(fs.readFileSync(path.resolve(appsConfig), 'utf8')));
const pin = Boolean(appsConfig);

const shimFile = path.join(keep, 'stylex-rust-shim.cjs');
fs.writeFileSync(
  shimFile,
  `'use strict';
const real = require(${JSON.stringify(path.join(REPO, 'packages/@stylexjs/babel-plugin/lib/index.js'))});
const adapter = require(${JSON.stringify(path.join(PKG, 'js/babel.js'))});
const native = require(${JSON.stringify(path.join(PKG, 'js/index.js'))});
require('node:fs').appendFileSync(${JSON.stringify(path.join(keep, 'shim-loads.txt'))}, process.pid + '\\n');
const plugin = function stylexRust(api, options, dirname) { return adapter(api, options, dirname); };
Object.assign(plugin, real);
plugin.processStylexRules = native.processStylexRules;
plugin.withOptions = (options) => [plugin, options];
plugin.default = plugin;
module.exports = plugin;
`,
);
const babelShim = path.join(keep, 'stylex-babel-shim.cjs');
fs.writeFileSync(babelShim, `'use strict';\nmodule.exports = require(${JSON.stringify(path.join(REPO, 'packages/@stylexjs/babel-plugin/lib/index.js'))});\n`);
const preload = `--require ${path.join(__dirname, 'hook.cjs')} --import ${path.join(__dirname, 'hook.mjs')}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 120000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { accept: '*/*' } });
    return { status: r.status, type: r.headers.get('content-type') || '', body: Buffer.from(await r.arrayBuffer()) };
  } finally {
    clearTimeout(t);
  }
}

// Per-start noise a dev server writes into what it serves: Vite's dependency browser hash
// (`?v=1a2b3c4d`, it hashes in the start time) and the timestamps in hot-reload comments.
function denoise(body) {
  const text = body.toString('latin1');
  const out = text.replace(/([?&]v=)[0-9a-f]{8}\b/g, '$1HASH').replace(/\/\/ \d{13}\b/g, '// TIMESTAMP').replace(/([?&]t=)\d{13}\b/g, '$1TIME');
  return out === text ? body : Buffer.from(out, 'latin1');
}

// Same-origin URLs a response leads to: script and link tags, ES imports, Next.js chunk paths.
function links(text, base) {
  const out = new Set();
  const add = (u) => {
    if (!u || u.startsWith('data:') || u.startsWith('http') || u.startsWith('//') || u.includes('${')) return;
    try {
      const url = new URL(u, base);
      if (url.origin === new URL(base).origin) out.add(url.pathname + url.search);
    } catch {}
  };
  for (const m of text.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"/g)) add(m[1].replace(/&amp;/g, '&'));
  for (const m of text.matchAll(/\b(?:import|export)\s*(?:[\w*{}\s,$]+\s*from\s*)?["']([^"']+)["']/g)) add(m[1]);
  for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) add(m[1]);
  for (const m of text.matchAll(/["'](\/_next\/static\/[^"'\s]+\.(?:js|css))["']/g)) add(m[1]);
  return out;
}

async function crawl(origin, pages) {
  const seen = new Map();
  let vHash = null;
  const queue = [...pages];
  while (queue.length && seen.size < 400) {
    const p = queue.shift();
    const m = /[?&]v=([0-9a-f]{8})\b/.exec(p);
    if (m) vHash = m[1];
    if (seen.has(p.replace(/([?&]v=)[0-9a-f]{8}\b/g, '$1HASH').replace(/([?&]t=)\d{13}\b/g, '$1TIME'))) continue;
    let r;
    try {
      r = await get(origin + p);
    } catch (e) {
      r = { status: 'error', type: '', body: Buffer.from(String(e && e.message)) };
    }
    const raw = r.body;
    r.body = denoise(r.body);
    seen.set(p.replace(/([?&]v=)[0-9a-f]{8}\b/g, '$1HASH').replace(/([?&]t=)\d{13}\b/g, '$1TIME'), r);
    if (/html|javascript|css|typescript/.test(r.type) || /\.(m?[jt]sx?|css)(\?|$)/.test(p)) for (const u of links(raw.toString('utf8'), origin + p)) queue.push(u);
  }
  // Stylesheets a dev server assembles from the modules it has compiled (the unplugin's
  // virtual stylex.css) depend on what was compiled by then: fetch them again at the end.
  await sleep(1000);
  for (const [p, r] of seen) {
    if (/css/.test(r.type) || /stylex\.css/.test(p)) {
      try {
        const again = await get(origin + p.replace('v=HASH', 'v=' + (vHash || '')));
        again.body = denoise(again.body);
        seen.set(p, again);
      } catch {}
    }
  }
  return seen;
}

async function serve(app, impl, port) {
  const spec = APPS[app];
  const dir = path.resolve(REPO, spec.dir || path.join('examples', `example-${app}`));
  for (const c of CACHES) fs.rmSync(path.join(dir, c), { recursive: true, force: true });
  const tracked = ['tsconfig.json', 'next-env.d.ts'].map((f) => path.join(dir, f)).filter((f) => fs.existsSync(f)).map((f) => [f, fs.readFileSync(f)]);
  fs.rmSync(path.join(keep, 'shim-loads.txt'), { force: true });
  const cmd = spec.cmd.map((a) => (a === 'PORT' ? String(port) : a));
  const child = spawn(cmd[0], cmd.slice(1), {
    cwd: dir,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...(impl === 'rust' || pin ? { STYLEX_REALWORLD_SHIM: impl === 'rust' ? shimFile : babelShim, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} ${preload}`.trim() } : {}), NEXT_TELEMETRY_DISABLED: '1', BROWSER: 'none', NODE_ENV: 'development' },
  });
  let log = '';
  let head = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  child.stdout.on('data', (d) => head.length < 4000 && (head += d));
  child.stderr.on('data', (d) => head.length < 4000 && (head += d));
  const origin = `http://localhost:${port}`;
  let up = false;
  for (let i = 0; i < 240 && !up; i++) {
    await sleep(500);
    try {
      const r = await fetch(origin + spec.pages[0]);
      up = r.status < 500;
    } catch {}
  }
  let result = null;
  try {
    // A first crawl lets Vite finish optimizing dependencies it discovers on the way (it
    // answers 504 for the old ones meanwhile); the second is compared.
    if (up) await crawl(origin, spec.pages);
    if (up) result = await crawl(origin, spec.pages);
  } finally {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {}
    await sleep(1500);
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {}
    for (const c of CACHES) fs.rmSync(path.join(dir, c), { recursive: true, force: true });
    for (const [f, text] of tracked) fs.writeFileSync(f, text);
  }
  const loaded = fs.existsSync(path.join(keep, 'shim-loads.txt'));
  return { up, result, log: `${head.slice(0, 3000)}\n...\n${log.slice(-3000)}`, shim: loaded };
}

(async () => {
  const apps = (opt('--apps', null) || Object.keys(APPS).join(',')).split(',');
  const summary = {};
  let bad = 0;
  let port = 4310;
  for (const app of apps) {
    // one port for both servers: dev clients embed it
    const a = await serve(app, 'babel', port);
    const b = await serve(app, 'rust', port);
    // a second Babel server: responses that differ between two identical servers are noise
    const a2 = await serve(app, 'babel', port);
    port++;
    const entry = { babelUp: a.up, rustUp: b.up, rustShim: b.shim };
    if (!a.up || !b.up || !b.shim || !a2.up) {
      entry.failed = !a.up ? 'babel server' : !b.up ? 'rust server' : 'shim not loaded';
      entry.log = (!a.up ? a : b).log;
      bad++;
      console.log(`${app} dev: FAILED (${entry.failed})`);
    } else {
      const differ = [];
      const reordered = [];
      const unstable = [];
      let same = 0;
      const urls = [...new Set([...a.result.keys(), ...b.result.keys()])];
      for (const u of urls) {
        const x = a.result.get(u);
        const y = b.result.get(u);
        if (!x || !y) {
          differ.push({ url: u, only: x ? 'babel' : 'rust' });
          continue;
        }
        if (x.status === y.status && x.body.equals(y.body)) {
          same++;
          continue;
        }
        const x2 = a2.result.get(u);
        if (!x2 || !x2.body.equals(x.body)) {
          unstable.push(u);
          continue;
        }
        // the same lines in another order (rules collected in compile order)
        if (x.status === y.status && x.body.length === y.body.length && x.body.toString('utf8').split('\n').sort().join('\n') === y.body.toString('utf8').split('\n').sort().join('\n')) {
          reordered.push(u);
          continue;
        }
        let i = 0;
        while (i < x.body.length && x.body[i] === y.body[i]) i++;
        const ctx = (buf) => buf.subarray(Math.max(0, i - 80), i + 80).toString('utf8').replace(/\s+/g, ' ');
        differ.push({ url: u, status: [x.status, y.status], at: i, babel: ctx(x.body), rust: ctx(y.body) });
        const dir = path.join(keep, app);
        fs.mkdirSync(dir, { recursive: true });
        const name = u.replace(/[^\w.-]+/g, '_').slice(0, 150);
        fs.writeFileSync(path.join(dir, `${name}.babel`), x.body);
        fs.writeFileSync(path.join(dir, `${name}.rust`), y.body);
      }
      Object.assign(entry, { urls: urls.length, same, reordered, unstable, differ });
      if (differ.length) bad++;
      console.log(`${app} dev: ${same}/${urls.length} responses identical${reordered.length ? `, ${reordered.length} reordered` : ''}${unstable.length ? `, ${unstable.length} unstable` : ''}${differ.length ? `, ${differ.length} differ` : ''}`);
      for (const d of differ.slice(0, 4)) console.log(`  ${d.url}${d.only ? ` only from ${d.only}` : ` @${d.at}\n    babel: ${d.babel}\n    rust:  ${d.rust}`}`);
    }
    summary[app] = entry;
  }
  const json = opt('--json', null);
  if (json) fs.writeFileSync(json, JSON.stringify(summary, null, 1));
  console.log(`outputs in ${keep}`);
  process.exit(bad ? 1 : 0);
})();
