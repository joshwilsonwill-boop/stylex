'use strict';
// Node entry for @stylexjs/rust-plugin. The API is in main.js:
//
//   transformSync(code, options) -> { code, map, metadata: { stylex }, warnings, errors }
//   createCompiler(options)      -> { transform(code, filename), errors }   (batch-friendly)
//   processStylexRules(rules, config) -> css
//   babelPlugin                  -> the Babel plugin (babel.js)
//
// Compiling main.js and options.js is most of the first call in a fresh process, so this file
// compiles them with V8's code cache. The cache lives in a per-user directory under the temp
// directory, keyed by the Node build, its flags and the sources. A process without a usable
// cache writes one when it exits. NODE_DISABLE_COMPILE_CACHE=1 (Node's switch for its own
// cache) turns it off, and anything unexpected falls back to plain `require`.
const path = require('node:path');

const ADDON = process.env.OXS_ADDON || path.join(__dirname, 'stylex_oxc.node');
// Loaded first: the addon starts its compiler thread, which warms up while the JS compiles.
const native = require(ADDON);

const FILES = ['options.js', 'main.js'];
const WRAP = '(function (exports, require, module, __filename, __dirname) {\n';

// Node's flags, which V8's cached data must match, without the code of `-e` or `-p` (every eval
// script would get its own cache file).
function nodeFlags() {
  const out = [];
  const argv = process.execArgv;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-e' || a === '-p' || a === '--eval' || a === '--print') i++;
    else if (!a.startsWith('--eval=') && !a.startsWith('--print=')) out.push(a);
  }
  return out.join(' ');
}

function loadCached() {
  if (process.env.NODE_DISABLE_COMPILE_CACHE || typeof native.codeCacheRead !== 'function') return null;
  // Under Jest (or any vm context) the code must run in that context, with its require: a
  // require made outside this context says so before any work.
  if (!(require instanceof Function)) return null;
  const fs = require('node:fs');
  const os = require('node:os');
  const vm = require('node:vm');
  const files = FILES.map((f) => path.join(__dirname, f));
  const sources = files.map((f) => fs.readFileSync(f, 'utf8'));
  const key = ['2', process.version, process.arch, process.platform, nodeFlags(), process.env.NODE_OPTIONS || '', ...sources].join('\0');
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const dir = path.join(os.tmpdir(), uid === undefined ? 'stylex-rust-plugin' : `stylex-rust-plugin-${uid}`);
  let blobs;
  try {
    blobs = native.codeCacheRead(dir, uid, key);
  } catch {}
  const scripts = [];
  const exportsOf = {};
  const req = (id) => (id === './options.js' ? exportsOf['options.js'] : require(id));
  req.resolve = require.resolve;
  // The first blob is one byte: 1 when the process that wrote the cache had compiled a file,
  // so the cache holds the functions a transform needs, 0 when it only loaded the package.
  if (blobs != null && blobs.length !== files.length + 1) blobs = null;
  const complete = blobs != null && blobs[0][0] === 1;
  for (let i = 0; i < files.length; i++) {
    const cachedData = blobs != null ? blobs[i + 1] : undefined;
    const script = new vm.Script(WRAP + sources[i] + '\n})', { filename: files[i], lineOffset: -1, cachedData });
    const fn = script.runInThisContext();
    if (!(fn instanceof Function)) return null;
    const m = { exports: {} };
    fn.call(m.exports, m.exports, req, m, files[i], __dirname);
    exportsOf[FILES[i]] = m.exports;
    scripts.push(script);
  }
  const api = exportsOf['main.js'];
  const usable = blobs != null && !scripts.some((s) => s.cachedDataRejected);
  if (!usable || !complete) {
    // At exit the scripts' cached data also holds the functions compiled since load. A cache
    // written by a process that compiled nothing is replaced by the next one that does.
    process.once('exit', () => {
      const compiled = api.transformCount() > 0;
      if (usable && !compiled) return;
      try {
        native.codeCacheWrite(dir, uid, key, [Buffer.from([compiled ? 1 : 0]), ...scripts.map((s) => s.createCachedData())]);
      } catch {}
    });
  }
  return api;
}

let api = null;
try {
  api = loadCached();
} catch {}
module.exports = api ?? require('./main.js');
