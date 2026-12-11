'use strict';
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Runs one tools/fuzz3 program through the Babel plugin and through this package, on a real
// file tree, and says how they differ. Shares no code with tools/fuzz or tools/fuzz2.
//
// Each program's files are written under a fresh directory. Every file marked `compile` goes
// through
//   - the Babel plugin (packages/@stylexjs/babel-plugin/lib),
//   - js/babel.js, this package's Babel drop-in (Babel prints both outputs),
// and the entry also through js/index.js directly (spliced text, compared after a reprint).
// Compared: code, metadata.stylex, CSS from processStylexRules (two configs, and this
// package's processor on Babel's rules), warnings, and errors with their line and column.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The order a program's kinds are ranked in to pick its primary kind.
const RANK = [
  'oxs-crash', 'oxs-only-error', 'babel-only-error', 'error-text', 'error-position', 'metadata', 'css', 'cssproc',
  'code', 'index-code', 'index-metadata', 'index-error', 'comment-count', 'import-order', 'comments', 'layout', 'jsx-text', 'dep-code', 'dep-error', 'metadata-order', 'warnings',
  'warning-repeat',
];
// Kinds that do not count against the compiler. Harmless ones are in DIFFERENCES.md.
const SKIP = new Set(['agree', 'both-throw', 'invalid-input', 'babel-crash', 'warning-repeat']);
// Kinds that are a known open item: they count, but under the item's id.
const KNOWN_KIND = { comments: 'comment-placement', layout: 'comment-placement' };

function createComparer({ pkg, scratch }) {
  const repo = path.resolve(pkg, '../../..');
  const babelPkg = path.join(repo, 'packages/@stylexjs/babel-plugin');
  const need = (m) => require(require.resolve(m, { paths: [babelPkg] }));
  const core = need('@babel/core');
  const parser = need('@babel/parser');
  const printer = need('@babel/generator').default;
  const realExports = require(path.join(babelPkg, 'lib/index.js'));
  const real = realExports.default || realExports;
  const dropIn = require(path.join(pkg, 'js/babel.js'));
  const native = require(path.join(pkg, 'js/index.js'));
  fs.mkdirSync(scratch, { recursive: true });
  let serial = 0;
  // hermes: Babel parses with hermes-parser through its syntax plugin, as Flow projects do
  let hermesPlugin = null;
  let hermesParser = null;
  try {
    const at = require.resolve('babel-plugin-syntax-hermes-parser', { paths: [babelPkg, repo] });
    hermesPlugin = require(at);
    hermesParser = require(require.resolve('hermes-parser', { paths: [path.dirname(at), babelPkg, repo] }));
  } catch {}
  const parse = (code, syntax, file) =>
    syntax === 'hermes' ? hermesParser.parse(code, { babel: true, sourceType: 'module' }) : parser.parse(code, { sourceType: 'module', plugins: parserPlugins(syntax, file) });

  const parserPlugins = (syntax, file) => {
    if (syntax === 'hermes') return [];
    if (syntax === 'flow') return ['jsx', 'flow'];
    if (syntax === 'js') return ['jsx'];
    return /\.tsx$/.test(file) ? ['typescript', 'jsx'] : ['typescript'];
  };

  function materialize(program) {
    const root = path.join(scratch, `p${process.pid}-${serial++}`);
    for (const f of program.files) {
      const abs = path.join(root, f.path);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.code);
    }
    return root;
  }

  function withRoot(v, root) {
    if (typeof v === 'string') return v.split('$ROOT').join(root);
    if (Array.isArray(v)) return v.map((x) => withRoot(x, root));
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, x] of Object.entries(v)) if (k !== '$custom') o[k] = withRoot(x, root);
      if (v.$custom) {
        // a custom resolver: relative imports to files on disk, canonical paths from the root
        o.filePathResolver = (importPath, sourceFile) => {
          if (!importPath.startsWith('.')) return undefined;
          const base = path.resolve(path.dirname(sourceFile), importPath);
          for (const c of [base, `${base}.js`, `${base}.ts`, `${base}.tsx`]) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
          return undefined;
        };
        o.getCanonicalFilePath = (file) => path.relative(root, file).split(path.sep).join('/');
      }
      return o;
    }
    return v;
  }

  const unroot = (s, root) => String(s).split(root).join('$ROOT');

  // StyleX among the program's other Babel plugins, at the same place on both sides
  function pluginList(program, stylex) {
    const list = program.pipeline ? program.pipeline.plugins.map(([name, o]) => [need(name), o]) : [];
    list.splice(program.pipeline ? program.pipeline.stylexAt : 0, 0, stylex);
    if (program.syntax === 'hermes') list.unshift(hermesPlugin);
    return list;
  }

  function errorOf(e, root) {
    const raw = unroot(String((e && e.message) || e), root);
    const first = raw.split('\n')[0].replace(/^(\$ROOT\/[^:]*|unknown file|unknown): /, '');
    const pos = /\((\d+):(\d+)\)\s*$/.exec(first);
    const frame = /^> +(\d+) \|/m.exec(raw);
    return {
      text: first.replace(/ \(\d+:\d+\)\s*$/, ''),
      line: pos ? Number(pos[1]) : frame ? Number(frame[1]) : null,
      column: pos ? Number(pos[2]) : null,
      type: e && e.constructor ? e.constructor.name : 'unknown',
      code: e && e.code,
    };
  }

  function withConsole(fn, root) {
    const warnings = [];
    const saved = [console.warn, console.error, console.log];
    console.warn = console.error = console.log = (...a) => {
      const line = unroot(a.map(String).join(' '), root);
      // printed once per process by preset-env's browser data, whichever side runs first
      if (!line.startsWith('Browserslist:')) warnings.push(line);
    };
    try {
      return { value: fn(), warnings };
    } catch (e) {
      return { thrown: e, warnings };
    } finally {
      [console.warn, console.error, console.log] = saved;
    }
  }

  function babelSide(plugin, program, root, options) {
    const out = [];
    for (const f of program.files) {
      if (!f.compile) continue;
      const filename = path.join(root, f.path);
      const r = withConsole(
        () =>
          core.transformSync(f.code, {
            filename,
            babelrc: false,
            configFile: false,
            highlightCode: false,
            sourceType: program.sourceType || 'module',
            parserOpts: { plugins: parserPlugins(program.syntax, f.path) },
            plugins: pluginList(program, [plugin, options]),
            presets: (program.pipeline ? program.pipeline.presets : []).map(([name, o]) => [need(name), o]),
          }),
        root,
      );
      if (r.thrown) out.push({ path: f.path, ok: false, error: errorOf(r.thrown, root), warnings: r.warnings });
      else {
        const rules = JSON.parse(unroot(JSON.stringify((r.value.metadata && r.value.metadata.stylex) || []), root));
        out.push({ path: f.path, ok: true, code: unroot(r.value.code, root), rules, warnings: r.warnings });
      }
    }
    return out;
  }

  // CSS of the whole app: theme files first, then the entry, as a bundler meets them.
  function cssOf(proc, results) {
    const rules = [];
    for (const r of [...results.slice(1), results[0]]) if (r && r.ok) rules.push(...r.rules);
    return [{ useLayers: false }, { useLayers: true, enableLTRRTLComments: true }].map((cfg) => {
      try {
        return proc(JSON.parse(JSON.stringify(rules)), cfg);
      } catch (e) {
        return `ERROR ${String(e && e.message).split('\n')[0]}`;
      }
    });
  }

  function reprint(code, syntax, file, comments, jsxText = true, hoistImports = false) {
    try {
      // Outputs read as Flow throughout: an import added above the @flow comment must not turn
      // `f<T>(x)` into comparisons on one side only.
      const ast =
        syntax === 'flow'
          ? parser.parse(code, { sourceType: 'module', plugins: ['jsx', ['flow', { all: true }]] })
          : syntax === 'hermes'
            ? hermesParser.parse(code, { babel: true, sourceType: 'module', flow: 'all' })
            : parse(code, syntax, file);
      // drop positions so the printer cannot copy the input's line breaks
      const stack = [ast];
      while (stack.length) {
        const n = stack.pop();
        if (!n || typeof n !== 'object') continue;
        if (Array.isArray(n)) {
          stack.push(...n);
          continue;
        }
        delete n.loc;
        delete n.start;
        delete n.end;
        if (n.extra && 'raw' in n.extra) delete n.extra.raw;
        // JSX text as React renders it: lines trimmed, blank lines dropped, joined by spaces
        if (jsxText && n.type === 'JSXText' && n.value.includes('\n')) {
          n.value = n.value.split('\n').map((l) => l.trim()).filter(Boolean).join(' ') || '\n';
        }
        if (!comments) {
          // comments also decide some parentheses (`(x) =>`), so take them off the tree
          delete n.leadingComments;
          delete n.trailingComments;
          delete n.innerComments;
          if (n.type === 'File') delete n.comments;
        }
        for (const k of Object.keys(n)) if (n[k] && typeof n[k] === 'object') stack.push(n[k]);
      }
      if (hoistImports) {
        // imports first, in their order: the place other plugins' helpers take does not count
        const body = ast.program.body;
        ast.program.body = [...body.filter((n) => n.type === 'ImportDeclaration'), ...body.filter((n) => n.type !== 'ImportDeclaration')];
      }
      return printer(ast, { comments, retainLines: false, compact: false }).code;
    } catch {
      return null;
    }
  }

  function firstLineDiff(a, b) {
    const x = String(a).split('\n');
    const y = String(b).split('\n');
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if (x[i] !== y[i]) return { line: i + 1, babel: (x[i] ?? '<end>').slice(0, 200), oxs: (y[i] ?? '<end>').slice(0, 200) };
    }
    return null;
  }

  // The comments of a text, each once per occurrence, whitespace and block-comment alignment
  // normalized. A comment dropped or copied is not a placement difference.
  function commentBag(t) {
    return (String(t).match(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g) || []).map((c) => c.replace(/\n\s*\*/g, '\n*').replace(/\s+/g, ' ').trim()).sort().join('\n');
  }

  function codeKind(a, b, syntax, file) {
    if (a === b) return null;
    const kind = placementKind(a, b, syntax, file);
    if ((kind === 'layout' || kind === 'comments') && commentBag(a) !== commentBag(b)) return 'comment-count';
    return kind;
  }

  function placementKind(a, b, syntax, file) {
    const ra = reprint(a, syntax, file, true);
    const rb = reprint(b, syntax, file, true);
    if (ra != null && ra === rb) {
      // equal only once JSX text is read as React renders it: its indentation differs
      if (reprint(a, syntax, file, true, false) !== reprint(b, syntax, file, true, false)) return 'jsx-text';
      return 'layout';
    }
    const na = reprint(a, syntax, file, false);
    const nb = reprint(b, syntax, file, false);
    if (na != null && na === nb) return 'comments';
    // equal once imports come first: an import's place among other plugins' helpers differs
    const ha = reprint(a, syntax, file, false, true, true);
    if (ha != null && ha === reprint(b, syntax, file, false, true, true)) return 'import-order';
    return 'code';
  }

  function compare(program, { full = false } = {}) {
    const root = materialize(program);
    try {
      const options = withRoot(program.options, root);
      const A = babelSide(real, program, root, options);
      const ea = A[0];
      // a generator slip: a file that does not parse with its own syntax
      for (const f of program.files) {
        if (!f.compile) continue;
        try {
          if (program.syntax === 'hermes' && !hermesParser) throw new Error('hermes-parser is not installed');
          parse(f.code, program.syntax, f.path);
        } catch (e) {
          return { kind: 'invalid-input', kinds: ['invalid-input'], detail: { file: f.path, babel: String(e.message) } };
        }
      }
      if (!ea.ok && (/^(TypeError|RangeError|ReferenceError)$/.test(ea.error.type) || /Cannot read (?:property|properties)|is not a function|is not iterable|Maximum call stack/.test(ea.error.text))) {
        return { kind: 'babel-crash', kinds: ['babel-crash'], detail: { babel: ea.error.text } };
      }
      const B = babelSide(dropIn, program, root, withRoot(program.options, root));
      const eb = B[0];
      const kinds = [];
      const detail = {};
      const add = (k, d) => {
        if (!kinds.includes(k)) kinds.push(k);
        if (d !== undefined && detail[k] === undefined) detail[k] = d;
      };
      if (ea.ok && eb.ok) {
        const k = codeKind(ea.code, eb.code, program.syntax, program.entry);
        if (k) add(k, firstLineDiff(ea.code, eb.code));
        if (JSON.stringify(ea.rules) !== JSON.stringify(eb.rules)) {
          const s = (r) => r.map((x) => JSON.stringify(x)).sort().join('\n');
          add(s(ea.rules) === s(eb.rules) ? 'metadata-order' : 'metadata', firstLineDiff(ea.rules.map((x) => JSON.stringify(x)).join('\n'), eb.rules.map((x) => JSON.stringify(x)).join('\n')));
        }
      } else if (ea.ok !== eb.ok) {
        add(ea.ok ? 'oxs-only-error' : 'babel-only-error', ea.ok ? eb.error : ea.error);
      } else if (ea.error.text !== eb.error.text) {
        add('error-text', { babel: ea.error.text, oxs: eb.error.text });
      } else if (ea.error.line !== eb.error.line || (ea.error.column != null && eb.error.column != null && ea.error.column !== eb.error.column)) {
        add('error-position', { babel: [ea.error.line, ea.error.column], oxs: [eb.error.line, eb.error.column] });
      }
      // other files of the app
      for (let i = 1; i < A.length; i++) {
        const x = A[i];
        const y = B[i];
        if (x.ok && y.ok) {
          const k = codeKind(x.code, y.code, program.syntax, x.path);
          if (k === 'code') add('dep-code', { file: x.path, ...firstLineDiff(x.code, y.code) });
          else if (k) add(k, { file: x.path, ...firstLineDiff(x.code, y.code) });
          if (JSON.stringify(x.rules) !== JSON.stringify(y.rules)) add('metadata', { file: x.path });
        } else if (x.ok !== y.ok || x.error.text !== y.error.text) {
          add('dep-error', { file: x.path, babel: x.ok ? null : x.error.text, oxs: y.ok ? null : y.error.text });
        }
      }
      // CSS
      if (ea.ok && eb.ok) {
        const ca = cssOf(real.processStylexRules, A);
        const cb = cssOf(native.processStylexRules, B);
        const k = ca.findIndex((c, i) => c !== cb[i]);
        if (k >= 0) add('css', { config: k, ...firstLineDiff(ca[k], cb[k]) });
        const cp = cssOf(native.processStylexRules, A);
        const kp = ca.findIndex((c, i) => c !== cp[i]);
        if (kp >= 0) add('cssproc', { config: kp, ...firstLineDiff(ca[kp], cp[kp]) });
      }
      // warnings, all files together
      const wa = A.flatMap((r) => r.warnings);
      const wb = B.flatMap((r) => r.warnings);
      if (wa.join('\n') !== wb.join('\n')) {
        const set = (w) => [...new Set(w)].sort().join('\n');
        add(set(wa) === set(wb) ? 'warning-repeat' : 'warnings', { babel: wa.slice(0, 3), oxs: wb.slice(0, 3) });
      }
      // js/index.js on the entry: the same program, spliced. Not for hermes (Babel's output has the
      // syntax plugin's lowering of components), with other Babel plugins in the pipeline, or for a
      // sourceType other than module (the direct API has no sourceType; it compiles a module).
      if (program.syntax === 'hermes' || program.pipeline || (program.sourceType && program.sourceType !== 'module')) return finish(ea, null);
      const direct = withConsole(
        () => native.transformSync(program.files[0].code, { ...withRoot(program.options, root), filename: path.join(root, program.entry), __parserPlugins: parserPlugins(program.syntax, program.entry) }),
        root,
      );
      if (ea.ok && !direct.thrown) {
        const na = reprint(ea.code, program.syntax, program.entry, false);
        const nIndex = reprint(unroot(direct.value.code, root), program.syntax, program.entry, false);
        if (na !== nIndex) add('index-code', firstLineDiff(na, nIndex));
        const rules = unroot(JSON.stringify((direct.value.metadata && direct.value.metadata.stylex) || []), root);
        if (rules !== JSON.stringify(ea.rules)) add('index-metadata', firstLineDiff(JSON.stringify(ea.rules), rules));
      } else if (ea.ok !== !direct.thrown) {
        add('index-error', { babel: ea.ok ? null : ea.error.text, index: direct.thrown ? errorOf(direct.thrown, root).text : null });
      } else if (!ea.ok && errorOf(direct.thrown, root).text !== ea.error.text) {
        add('index-error', { babel: ea.error.text, index: errorOf(direct.thrown, root).text });
      }
      return finish(ea, direct);
      function finish(first, direct) {
        kinds.sort((x, y) => RANK.indexOf(x) - RANK.indexOf(y));
        const kind = kinds.find((k) => !SKIP.has(k)) || kinds[0] || (first.ok ? 'agree' : 'both-throw');
        const r = { kind, kinds, detail: Object.keys(detail).length ? detail : undefined };
        if (full) r.outputs = { babel: A, oxs: B, index: direct == null ? null : direct.thrown ? { error: errorOf(direct.thrown, root) } : { code: unroot(direct.value.code, root) } };
        return r;
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  return { compare };
}

module.exports = { createComparer, SKIP, KNOWN_KIND };
