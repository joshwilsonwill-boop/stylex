'use strict';
// Babel plugin adapter: a drop-in for @stylexjs/babel-plugin.
//
//   plugins: [['@stylexjs/babel-plugin', opts]]  ->  plugins: [['@stylexjs/rust-plugin/babel', opts]]
//
// At Program enter it compiles the file with oxs, reparses the output with @babel/parser and
// swaps the program, so later plugins and Babel's printer see a normal AST.
//
// oxs compiles text. Usually that is the file's own text. When an earlier plugin may have edited
// the AST before StyleX's Program enter (a `pre` hook, an earlier pass, or an earlier plugin's
// Program/enter visitor in the same pass), the program is compared with a fresh parse of the
// text, and only when it differs is the current AST printed and compiled instead. The common
// case, StyleX first or alone, costs no extra parse or print.
const { createRequire } = require('node:module');
const nodePath = require('node:path');
const { processStylexRules, transformInBabel, HostThrow, PREFIX, optionErrors } = require('./index.js');

let deps;
// Where the running @babel/core lives. Babel calls this plugin, so its core is already loaded:
// find it in the module cache first, then resolve from the usual places.
function babelCorePaths() {
  const out = [];
  const marker = `${nodePath.sep}@babel${nodePath.sep}core${nodePath.sep}`;
  for (const file of Object.keys(require.cache || {})) {
    const i = file.lastIndexOf(marker);
    if (i >= 0) out.push(file);
  }
  const from = [__dirname, process.cwd()];
  if (require.main && require.main.filename) from.push(nodePath.dirname(require.main.filename));
  for (const dir of from) {
    try {
      out.push(require.resolve('@babel/core', { paths: [dir] }));
    } catch {}
  }
  return out;
}

// @babel/parser and @babel/generator from the host's own @babel/core.
function babelDeps() {
  if (deps) return deps;
  for (const core of babelCorePaths()) {
    try {
      const req = createRequire(core);
      deps = { parser: req('@babel/parser'), generate: req('@babel/generator').default, types: req('@babel/types') };
      return deps;
    } catch {}
  }
  throw new Error('oxs/babel needs @babel/core, @babel/parser and @babel/generator');
}

// ---------------------------------------------------------------- did an earlier plugin edit?

function passesOf(opts) {
  return [opts.plugins || [], ...(opts.presets || []).map((p) => p.plugins || [])];
}

function hasProgramEnter(plugin) {
  const v = plugin.visitor || {};
  return v.enter != null || (v.Program != null && v.Program.enter != null && [].concat(v.Program.enter).length > 0);
}

// False only when nothing can have run on the AST before this plugin's Program enter.
function mayBeEdited(state) {
  const opts = state.file.opts;
  if (opts.wrapPluginVisitorMethod != null) return true;
  const passes = passesOf(opts);
  const index = passes.findIndex((plugins) => plugins.some((p) => p.key === state.key));
  if (index !== 0) return true;
  let before = true;
  for (const plugin of passes[0]) {
    if (plugin.key === state.key) {
      before = false;
      continue;
    }
    if (plugin.pre != null) return true;
    if (before && hasProgramEnter(plugin)) return true;
  }
  return false;
}

const IGNORED = new Set([
  'loc',
  'start',
  'end',
  'range',
  'extra',
  'leadingComments',
  'trailingComments',
  'innerComments',
  'comments',
  'tokens',
  'errors',
]);

function absent(v) {
  return v == null || v === false || (Array.isArray(v) && v.length === 0);
}

// Structural equality, ignoring positions, comments and parser extras.
function sameTree(a, b) {
  if (a === b) return true;
  if (absent(a) && absent(b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a == null || b == null) {
    return a === b || (Number.isNaN(a) && Number.isNaN(b));
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameTree(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b) || a.type !== b.type) return false;
  if (a instanceof RegExp || typeof a.type !== 'string') return JSON.stringify(a) === JSON.stringify(b);
  for (const k of Object.keys(a)) {
    if (IGNORED.has(k) || k[0] === '_') continue;
    if (!sameTree(a[k], b[k])) return false;
  }
  for (const k of Object.keys(b)) {
    if (IGNORED.has(k) || k[0] === '_' || k in a) continue;
    if (!absent(b[k])) return false;
  }
  return true;
}

function parseOptions(file, parserOpts, extra = []) {
  return {
    ...parserOpts,
    plugins: [...(parserOpts.plugins || []), ...extra],
    sourceType: parserOpts.sourceType ?? file.opts.sourceType ?? 'module',
    sourceFilename: file.opts.filename ?? undefined,
    tokens: false,
  };
}

function pluginName(p) {
  return Array.isArray(p) ? p[0] : p;
}

// Parses with the file's own parser options. A parserOverride (hermes-parser, for example)
// leaves parserOpts.plugins empty, so retry with the common syntax plugins. hermes-parser reads
// every file as Flow, so then Flow is on for the whole file too: without `all`, Babel's Flow
// plugin needs an `@flow` comment first to read `f<?T>(x)` and `new C<T>()` as type arguments.
// Whether a comment before the file's first token has @flow (Babel's flow plugin takes the first
// comment there with @flow or @noflow; strings and semicolons, as in 'use strict';, do not end
// the search): how that plugin decides to read ambiguous type arguments.
function flowPragma(code) {
  const text = String(code).replace(/^#![^\n]*/, '');
  const comment = /\s*(?:\/\*([\s\S]*?)\*\/|\/\/([^\n]*)|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|;)/y;
  let at = 0;
  for (;;) {
    comment.lastIndex = at;
    const m = comment.exec(text);
    if (m == null) return false;
    if (m[1] == null && m[2] == null) {
      at = comment.lastIndex;
      continue;
    }
    const pragma = /\*?\s*@((?:no)?flow)\b/.exec(m[1] ?? m[2]);
    if (pragma != null) return pragma[1] === 'flow';
    at = comment.lastIndex;
  }
}

// hermes-parser as babel-plugin-syntax-hermes-parser finds it from the project, or null.
let hermesParserCache;
function hermesParser(file) {
  if (hermesParserCache !== undefined) return hermesParserCache;
  hermesParserCache = null;
  try {
    const paths = [file.opts.cwd || process.cwd(), __dirname];
    const pluginDir = nodePath.dirname(require.resolve('babel-plugin-syntax-hermes-parser/package.json', { paths }));
    hermesParserCache = require(require.resolve('hermes-parser', { paths: [pluginDir, ...paths] }));
  } catch {}
  return hermesParserCache;
}

function parse(code, file, readBack = false) {
  const { parser } = babelDeps();
  const parserOpts = file.opts.parserOpts || {};
  const names = (parserOpts.plugins || []).map(pluginName);
  const overrides = (file.opts.plugins || []).filter((p) => p != null && typeof p.parserOverride === 'function');
  // Under a parserOverride (hermes-parser) the file is Flow throughout: read it as Flow first, or
  // `f<T>(x)` would parse as the comparisons `f < T > x`.
  if (overrides.length && !names.includes('typescript') && !/\.tsx?$/.test(file.opts.filename || '')) {
    return parseFlow(code, file, parserOpts, overrides, readBack);
  }
  // Babel's flow plugin reads `f<T>(x)` as type arguments only when an @flow comment comes first
  // (or with `all`). The file had one; compiled text may not (an added import goes above it).
  if (readBack && names.includes('flow') && flowPragma(file.code)) {
    const plugins = (parserOpts.plugins || []).map((p) => (pluginName(p) === 'flow' ? ['flow', { ...(Array.isArray(p) ? p[1] : {}), all: true }] : p));
    return parser.parse(code, { ...parseOptions(file, parserOpts), plugins });
  }
  try {
    return parser.parse(code, parseOptions(file, parserOpts));
  } catch (error) {
    if (names.includes('typescript')) {
      // A .tsx file always has JSX. The parser options can lose `jsx` after Babel parsed the
      // file: a caller that shares one parserOpts between transforms (the StyleX PostCSS plugin)
      // has preset-typescript remove `jsx` from that array for every .ts file.
      if (!names.includes('jsx') && /\.tsx$/.test(file.opts.filename || '')) return parser.parse(code, parseOptions(file, parserOpts, ['jsx']));
      throw error;
    }
    const extra = ['jsx', 'flow'].filter((p) => !names.includes(p));
    if (!extra.length) throw error;
    return parser.parse(code, parseOptions(file, parserOpts, extra));
  }
}

function parseFlow(code, file, parserOpts, overrides, readBack) {
  const { parser } = babelDeps();
  // A Flow syntax plugin in the pass (flow-strip-types) may have added `flow` without `all`.
  const plugins = (parserOpts.plugins || []).filter((p) => pluginName(p) !== 'flow');
  if (!plugins.some((p) => pluginName(p) === 'jsx')) plugins.push('jsx');
  plugins.push(['flow', { all: true }]);
  try {
    return parser.parse(code, { ...parseOptions(file, parserOpts), plugins });
  } catch (flowError) {
    // Compiled text with Flow that only the file's own parser reads (an annotated catch
    // parameter): read it back with that parser.
    if (!readBack) throw flowError;
    // hermes-parser itself, with Flow on throughout: the plugin's own call detects Flow by an
    // @flow comment, which flow-strip-types may have dropped from the program.
    const hermes = hermesParser(file);
    if (hermes != null) {
      try {
        return hermes.parse(code, { babel: true, flow: 'all', sourceType: parseOptions(file, parserOpts).sourceType, sourceFilename: file.opts.filename ?? undefined });
      } catch {}
    }
    for (const p of overrides) {
      try {
        const ast = p.parserOverride(code, parseOptions(file, parserOpts), parser.parse);
        if (ast != null) return ast;
      } catch {}
    }
    throw flowError;
  }
}

// ---------------------------------------------------------------- type stripping in the pass

// A type-stripping plugin in the same pass (preset-typescript, flow-strip-types) removes the
// type wrappers around expressions as the traversal enters them, before Babel's StyleX folds
// props() at Program exit and before it reaches most StyleX calls. So StyleX sees
// `props(styles.a)` for `props(styles.a as any)`. Which wrappers each plugin removes:
// The arguments of the StyleX calls Babel compiles as the traversal enters them keep their
// wrappers: the call is compiled before its arguments are visited.
const TS_WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'TSInstantiationExpression']);
const FLOW_WRAPPERS = new Set(['TypeCastExpression']);
const COMPILED_ON_ENTER = new Set([
  'create',
  'defineVars',
  'defineConsts',
  'createTheme',
  'keyframes',
  'positionTry',
  'viewTransitionClass',
  'defineMarker',
  'unstable_defineVarsNested',
  'unstable_defineConstsNested',
  'unstable_createThemeNested',
]);

function compiledOnEnter(node) {
  if (node.type !== 'CallExpression') return false;
  const c = node.callee;
  const name = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier' ? c.property.name : null;
  return name != null && COMPILED_ON_ENTER.has(name);
}

function strippedWrappers(state) {
  const passes = passesOf(state.file.opts);
  const pass = passes.find((plugins) => plugins.some((p) => p.key === state.key)) || [];
  const out = new Set();
  for (const plugin of pass) {
    const key = String(plugin.key || '');
    if (/(^|[/-])transform-typescript$/.test(key)) TS_WRAPPERS.forEach((t) => out.add(t));
    if (/(^|[/-])(transform-)?flow-strip-types$/.test(key)) FLOW_WRAPPERS.forEach((t) => out.add(t));
  }
  return out;
}

// A copy of `program` without the wrappers in `types`, or null when it has none.
function withoutWrappers(program, types) {
  if (types.size === 0) return null;
  const { types: t } = babelDeps();
  let found = false;
  const unwrap = (node) => {
    while (node != null && types.has(node.type)) {
      found = true;
      node = node.expression;
    }
    return node;
  };
  const visit = (node) => {
    for (const k of Object.keys(node)) {
      if (IGNORED.has(k) || k[0] === '_') continue;
      if (k === 'arguments' && compiledOnEnter(node)) continue;
      const v = node[k];
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) {
          if (v[i] != null && typeof v[i].type === 'string') {
            v[i] = unwrap(v[i]);
            visit(v[i]);
          }
        }
      } else if (v != null && typeof v === 'object' && typeof v.type === 'string') {
        node[k] = unwrap(v);
        visit(node[k]);
      }
    }
  };
  // Look first: most programs have no wrappers, and then nothing is copied.
  t.traverseFast(program, (n) => {
    if (types.has(n.type)) found = true;
  });
  if (!found) return null;
  const copy = t.cloneNode(program, true);
  visit(copy);
  return copy;
}

// Babel's parser reads `<a>x</a>.toString()`, and its generator prints a JSX element that is the
// object of a member expression that way, but the compiler's parser wants it in parentheses. A
// copy of `program` gets them, or `program` itself when it has no such element.
function parenthesizedJsxObjects(program) {
  const { types: t } = babelDeps();
  const isJsx = (n) => n != null && (n.type === 'JSXElement' || n.type === 'JSXFragment');
  const holds = (n) => (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && isJsx(n.object);
  let found = false;
  t.traverseFast(program, (n) => {
    if (holds(n)) found = true;
  });
  if (!found) return program;
  const copy = t.cloneNode(program, true);
  t.traverseFast(copy, (n) => {
    if (holds(n)) n.object = t.parenthesizedExpression(n.object);
  });
  return copy;
}

function stylexSources(state) {
  const opts = state.opts ?? {};
  const list = Array.isArray(opts.importSources) ? opts.importSources : ['@stylexjs/stylex', 'stylex'];
  return list.map((s) => (typeof s === 'string' ? s : s && s.from));
}

// The text to compile, and the program it was printed from when it is not the file's own
// text: the file's text when the program still matches it.
function sourceText(path, state) {
  const file = state.file;
  const strip = strippedWrappers(state);
  let program = path.node;
  let prefix = null;
  const elided = elidedImports(path, state);
  if (mayBeEdited(state)) {
    let original = null;
    try {
      original = parse(file.code, file).program;
    } catch {}
    if (original == null || !sameTree(original, path.node)) {
      program = withoutWrappers(program, strip) || program;
      // The StyleX imports a type-stripping plugin removes are gone by the time Babel names its
      // own.
      const sources = stylexSources(state);
      const gone = elided.filter((st) => sources.includes(st.source.value));
      if (gone.length > 0) program = { ...program, body: program.body.filter((st) => !gone.includes(st)) };
      // Imports an earlier plugin added at the top (react-strict-dom's runtime) have no lines:
      // printed with retainLines they would share the header comment's line. They stay out of
      // the reprint and go back above the compiled program.
      let added = 0;
      while (added < program.body.length && program.body[added].type === 'ImportDeclaration' && program.body[added].loc == null && !sources.includes(program.body[added].source.value)) added++;
      if (added > 0) {
        prefix = program.body.slice(0, added);
        program = { ...program, body: program.body.slice(added) };
      }
      program = parenthesizedJsxObjects(program);
      // Keep input lines, which debug data (`file:line`) reads. The mappings lead an error
      // position in the reprint back to the file.
      const printed = babelDeps().generate(program, { comments: true, retainLines: true, sourceMaps: true, sourceFileName: 'source' }, file.code);
      return { code: printed.code, program, printMap: printed.rawMappings, prefix };
    }
  }
  // The file's own text, with the stripped wrappers' type syntax blanked out: positions stay,
  // so source maps and lines hold, and nothing is reprinted.
  const { code, wrappers } = blankWrappers(file.code, program, strip, elided.map((st) => [st.start, st.end]));
  return { code, program, samePositions: true, elided, wrappers };
}

// Imports a stripping plugin in the same pass removes before Babel's StyleX adds its own
// imports, so StyleX names its namespace `stylex`, not `_stylex`, and keeps its import:
// - `import type` and `import typeof` (flow-strip-types and TypeScript);
// - an import of type specifiers only (flow-strip-types; TypeScript unless onlyRemoveTypeImports,
//   which keeps `import 'm'`);
// - a StyleX import nothing references (TypeScript elides it at its Program enter, unless
//   onlyRemoveTypeImports), which only an sx prop would have used.
// The compiled text leaves them out.
function elidedImports(path, state) {
  const pass = passesOf(state.file.opts).find((plugins) => plugins.some((p) => p.key === state.key)) || [];
  const key = (p) => String(p.key || '');
  const ts = pass.find((p) => /(^|[/-])transform-typescript$/.test(key(p)));
  const flow = pass.some((p) => /(^|[/-])(transform-)?flow-strip-types$/.test(key(p)));
  if (ts == null && !flow) return [];
  const tsElides = ts != null && !(ts.options != null && ts.options.onlyRemoveTypeImports === true);
  const sources = stylexSources(state);
  const isType = (k) => k === 'type' || k === 'typeof';
  const out = [];
  for (const st of path.node.body) {
    if (st.type !== 'ImportDeclaration') continue;
    if (isType(st.importKind)) {
      out.push(st);
      continue;
    }
    if (st.specifiers.length === 0) continue;
    if ((flow || tsElides) && st.specifiers.every((sp) => isType(sp.importKind))) {
      out.push(st);
      continue;
    }
    if (tsElides && sources.includes(st.source.value)) {
      const unused = st.specifiers.every((sp) => {
        const b = path.scope.getBinding(sp.local.name);
        return b != null && !b.referenced;
      });
      if (unused) out.push(st);
    }
  }
  return out;
}

// `code` with the type syntax of the wrappers in `types` replaced by spaces (line breaks kept),
// and the wrappers' ranges.
function blankWrappers(code, program, types, extra = []) {
  if (types.size === 0 && extra.length === 0) return { code, wrappers: [] };
  const ranges = [...extra];
  const keywordAt = (from, words) => {
    // After the expression: white space and closing parentheses, then the keyword.
    let i = from;
    while (i < code.length && /[\s)]/.test(code[i])) i++;
    return words.some((w) => code.startsWith(w, i)) ? i : -1;
  };
  const visit = (node) => {
    if (types.has(node.type)) {
      const e = node.expression;
      switch (node.type) {
        case 'TSAsExpression':
        case 'TSSatisfiesExpression': {
          const k = keywordAt(e.end, node.type === 'TSAsExpression' ? ['as'] : ['satisfies']);
          if (k >= 0) ranges.push([k, node.end, node.start]);
          break;
        }
        case 'TSNonNullExpression':
          ranges.push([node.end - 1, node.end, node.start]);
          break;
        case 'TSTypeAssertion':
          ranges.push([node.start, e.extra && e.extra.parenthesized ? e.extra.parenStart : e.start, node.end]);
          break;
        case 'TSInstantiationExpression': {
          const tp = node.typeParameters || node.typeArguments;
          if (tp) ranges.push([tp.start, tp.end, node.start]);
          break;
        }
        case 'TypeCastExpression':
          if (node.typeAnnotation) ranges.push([node.typeAnnotation.start, node.typeAnnotation.end, node.start]);
          break;
      }
    }
    for (const k of Object.keys(node)) {
      if (IGNORED.has(k) || k[0] === '_') continue;
      if (k === 'arguments' && compiledOnEnter(node)) continue;
      const v = node[k];
      if (Array.isArray(v)) {
        for (const c of v) if (c != null && typeof c.type === 'string') visit(c);
      } else if (v != null && typeof v === 'object' && typeof v.type === 'string') {
        visit(v);
      }
    }
  };
  const { types: t } = babelDeps();
  let any = false;
  t.traverseFast(program, (n) => {
    if (types.has(n.type)) any = true;
  });
  if (any) visit(program);
  const wrappers = ranges.slice(extra.length);
  if (ranges.length === 0) return { code, wrappers };
  const chars = code.split('');
  for (const [s, e] of ranges) {
    for (let i = s; i < e; i++) if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
  }
  return { code: chars.join(''), wrappers };
}

// The compiler read the file with the wrappers' types blanked. Where it copied such a wrapper
// into its output whole (the type and its expression), the type goes back: the other plugins in the pass meet the cast, as
// in Babel's file (preset-env names a temporary after `a[b as K]` without looking inside the
// cast). Same length, so positions and the map hold. `copied` is in UTF-8 bytes.
function restoreWrappers(out, copied, file, wrappers) {
  if (wrappers.length === 0 || copied == null) return out;
  const bytes = Buffer.from(out);
  const src = Buffer.from(file);
  const byteAt = (i) => Buffer.byteLength(file.slice(0, i));
  for (const [s, e, other] of wrappers) {
    const bs = byteAt(s);
    const be = bs + Buffer.byteLength(file.slice(s, e));
    // The wrapper's whole span: the type's range and the node's other end.
    const ws = byteAt(Math.min(s, other));
    const we = byteAt(Math.max(e, other));
    for (let k = 0; k < copied.length; k += 3) {
      const [o, from, n] = [copied[k], copied[k + 1], copied[k + 2]];
      if (from <= ws && we <= from + n) {
        src.copy(bytes, o + (bs - from), bs, be);
        break;
      }
    }
  }
  return bytes.toString();
}

// ---------------------------------------------------------------- folded JSX props

// Babel's plugin folds stylex.props() at Program exit, after any JSX transform in the same pass
// has run. The JSX transform then sees `{...stylex.props(a)}` (a call) and keeps the spread,
// which object spread lowering turns into `_objectSpread({}, ...)`. oxs folds at Program enter,
// so its plain object or attributes would be inlined instead. So the adapter asks oxs to print
// folded JSX props as `{...__oxs_folded_props__(expr)}` (option __oxsJsxFoldMarker) and finishes
// them at Program exit, the way Babel does there (visitors/stylex-props.js).
const FOLD = '__oxs_folded_props__';

// The compiler prints a fold as `__oxs_folded_props__.stylex.props(value)`: the call keeps the
// callee Babel's plugin would leave there (other plugins name temporaries after it) and the node
// is tagged `_oxsFold`.
//
// React Compiler rebuilds the nodes it memoizes, so with it in the pass the callee keeps the
// marker and the fold is told by it.
function tagFolds(program, keepMarker) {
  const { types: t } = babelDeps();
  const strip = (e) => {
    if (e.type !== 'MemberExpression' || e.computed) return null;
    if (e.object.type === 'Identifier' && e.object.name === FOLD) return t.identifier(e.property.name);
    const inner = strip(e.object);
    return inner == null ? null : t.memberExpression(inner, e.property);
  };
  t.traverseFast(program, (n) => {
    if (n.type !== 'CallExpression' || n.arguments.length !== 1) return;
    if (n.callee.type === 'Identifier' && n.callee.name === FOLD) {
      n._oxsFold = true;
      return;
    }
    if (keepMarker) return;
    const callee = strip(n.callee);
    if (callee == null) return;
    n.callee = callee;
    n._oxsFold = true;
  });
}

const markedCallee = (e) => (e.type === 'Identifier' ? e.name === FOLD : e.type === 'MemberExpression' && !e.computed && markedCallee(e.object));
const isFold = (n) => n != null && n.type === 'CallExpression' && n.arguments.length === 1 && (n._oxsFold === true || markedCallee(n.callee));

const SOURCE_LINE = '__oxs_source_line__';

// Folded values that are plain data wait outside the program during the traversal,
// `__oxs_folded_props__(0)` in their place, so the other plugins' visitors do not meet them, as
// with Babel's. A value that reads a variable stays: React Compiler tracks it as a dependency.
function holdFolds(program) {
  const { types: t } = babelDeps();
  const held = [];
  const plain = (value) => {
    const keys = new Set();
    t.traverseFast(value, (n) => {
      if (n.type === 'ObjectProperty' && !n.computed) keys.add(n.key);
    });
    let reads = false;
    t.traverseFast(value, (n) => {
      if ((n.type === 'Identifier' && !keys.has(n)) || n.type === 'ThisExpression') reads = true;
    });
    return !reads;
  };
  t.traverseFast(program, (n) => {
    if (isFold(n) && plain(n.arguments[0])) {
      // Generated, so it prints without a location (unlocateGenerated).
      t.traverseFast(n.arguments[0], (m) => {
        if (!laysOut(m)) m.loc = null;
      });
      held.push(n.arguments[0]);
      n.arguments[0] = t.numericLiteral(held.length - 1);
    }
  });
  return held;
}

function releaseFolds(program, held) {
  if (held.length === 0) return;
  const { types: t } = babelDeps();
  t.traverseFast(program, (n) => {
    if (isFold(n) && n.arguments[0].type === 'NumericLiteral') {
      n.arguments[0] = held[n.arguments[0].value];
    }
  });
}

// `relocated`: the nodes carry the file's positions now (relocateNodes); the spacing below then
// waits for `after`, which runs once the compiled text's positions are back.
function finishFoldedProps(path, t, sourceLine, relocated = false, after = null) {
  path.traverse({
    CallExpression(p) {
      const n = p.node;
      if (!isFold(n)) return;
      const value = n.arguments[0];
      // `{/* c */ ...props(x)} // d`: Babel spaces the spread's inner comments by the file's
      // lines between them, the spread's start and its end. In the compiled text the end comes
      // after the printed object, lines later, while what follows (`// d`) is placed from that
      // end. So the start and the inner comments move down to keep the file's distances to the
      // end.
      let up = p.parentPath;
      while (up != null && up.isMemberExpression()) up = up.parentPath;
      const spread = up != null ? up.node : null;
      if (sourceLine != null && spread != null && spread.type === 'JSXSpreadAttribute' && spread.loc != null && spread.innerComments != null && spread.innerComments.length > 0) {
        // Comments keep the compiled text's positions either way.
        const end = relocated ? spread.loc.end.line : spread.end != null ? sourceLine(spread.end) : null;
        const start = relocated ? spread.loc.start.line : spread.start != null ? sourceLine(spread.start + 1) : null;
        const lines = spread.innerComments.map((c) => (c.loc == null ? null : [sourceLine(c.start + 1), sourceLine(c.end)]));
        if (end != null && start != null && lines.every((l) => l != null && l[0] != null && l[1] != null)) {
          const space = () => {
            const out = spread.loc.end.line;
            spread.loc = { ...spread.loc, start: { ...spread.loc.start, line: out - (end - start) } };
            spread.innerComments.forEach((c, i) => {
              c.loc = { ...c.loc, start: { ...c.loc.start, line: out - (end - lines[i][0]) }, end: { ...c.loc.end, line: out - (end - lines[i][1]) } };
            });
          };
          if (relocated && after != null) after.push(space);
          else space();
        }
      }
      // Still a JSX spread (no JSX transform ran): Babel turns a simple object into attributes.
      if (
        p.parentPath.isJSXSpreadAttribute() &&
        t.isObjectExpression(value) &&
        value.properties.length > 0 &&
        value.properties.every((q) => t.isObjectProperty(q) && (t.isIdentifier(q.key) || t.isStringLiteral(q.key)) && !q.computed)
      ) {
        const attrs = value.properties.map((q) => {
          const name = t.isIdentifier(q.key) ? q.key.name : q.key.value;
          const v = t.isStringLiteral(q.value) ? q.value : t.stringLiteral(String(q.value));
          return t.jsxAttribute(t.jsxIdentifier(name), v);
        });
        p.parentPath.replaceWithMultiple(attrs);
        return;
      }
      p.replaceWith(value);
    },
  });
}

// ---------------------------------------------------------------- import elision

// Babel's plugin compiles later than oxs. A later plugin's Program enter in the same pass
// (TypeScript's import elision) still sees every reference the source had. After the swap, an
// import that only fed stylex.create (the stylex import, a .stylex tokens import) has no
// references, so TypeScript would drop it. So imports referenced in the source but not in the
// swapped program get a stand-in statement that references them, `(a, b);`, at the end of the
// body. It is removed when the first statement is visited, which is after every Program enter.
// It must be real syntax: other plugins re-crawl the scope at Program enter.
const HELD = '__oxs_held_imports__';

function referencedImports(path) {
  const names = [];
  for (const stmt of path.node.body) {
    if (stmt.type !== 'ImportDeclaration') continue;
    for (const spec of stmt.specifiers) {
      const binding = path.scope.getBinding(spec.local.name);
      // References in types do not count: TypeScript elides an import used only there.
      if (binding != null && binding.referencePaths.some((ref) => !isInType(ref))) names.push(spec.local.name);
    }
  }
  return names;
}

// @babel/plugin-transform-typescript's test for a reference its import elision ignores.
function isInType(ref) {
  switch (ref.parent.type) {
    case 'TSTypeReference':
    case 'TSExpressionWithTypeArguments':
    case 'TSInterfaceHeritage':
    case 'TSClassImplements':
    case 'TSTypeQuery':
      return true;
    case 'TSQualifiedName':
      return ref.parentPath.findParent((p) => p.type !== 'TSQualifiedName').type !== 'TSImportEqualsDeclaration';
    case 'ExportSpecifier':
      return ref.parent.exportKind === 'type' || ref.parentPath.parent.exportKind === 'type';
    default:
      return false;
  }
}

function holdImports(path, names, t) {
  // Imports of the swapped program that the source referenced. Holding one that is still
  // referenced is harmless, so this needs no scope.
  const wanted = new Set(names);
  const held = [];
  for (const stmt of path.node.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.importKind === 'type') continue;
    for (const spec of stmt.specifiers) {
      if (spec.importKind !== 'type' && wanted.has(spec.local.name)) held.push(spec.local.name);
    }
  }
  if (held.length === 0) return null;
  const ids = held.map((name) => t.identifier(name));
  const stmt = t.expressionStatement(ids.length === 1 ? ids[0] : t.sequenceExpression(ids));
  path.node.body.push(stmt);
  return stmt;
}

function releaseImports(programPath, stmt) {
  const body = programPath.get('body');
  for (let i = body.length - 1; i >= 0; i--) {
    if (body[i].node === stmt) {
      body[i].remove();
      return;
    }
  }
}

// ---------------------------------------------------------------- added imports

// Babel's StyleX unshifts the imports it adds while the traversal runs: the runtime injection
// import when it compiles the first style, the sx import at the first sx prop. Helpers other
// plugins in the pass unshift (rest spread's `_objectWithoutProperties`, `_extends`) land above
// or below them by that timing. With other plugins in the pass, the adapter takes the added
// imports out of the compiled program and unshifts them at the same moments.
const PENDING = '__oxs_pending_imports__';

function passHas(state, re) {
  const pass = passesOf(state.file.opts).find((plugins) => plugins.some((p) => p.key === state.key)) || [];
  return pass.some((p) => re.test(String(p.key || '')));
}

// `const _temp = __oxs_exit_hoist__({...});`: held out of the program until Program exit.
const EXIT_HOIST = '__oxs_exit_hoist__';

function holdExitHoists(body) {
  const isHoist = (st) => {
    const init = st.type === 'VariableDeclaration' && st.declarations.length === 1 ? st.declarations[0].init : null;
    return init != null && init.type === 'CallExpression' && init.callee.type === 'Identifier' && init.callee.name === EXIT_HOIST;
  };
  const rest = body.filter((st) => !isHoist(st));
  const held = [];
  let at = 0;
  for (const st of body) {
    if (!isHoist(st)) {
      at++;
      continue;
    }
    st.declarations[0].init = st.declarations[0].init.arguments[0];
    // Generated, so it prints without a location, as Babel's added declaration has none.
    babelDeps().types.traverseFast(st, (m) => {
      if (m === st || !laysOut(m)) m.loc = null;
    });
    // Comments above it are the next statement's, as in Babel's file before the hoist.
    if (st.leadingComments != null && st.leadingComments.length > 0 && rest[at] != null) {
      rest[at].leadingComments = [...st.leadingComments, ...(rest[at].leadingComments || [])];
      st.leadingComments = null;
    }
    // The statements it went before; the first still in the program at exit takes it.
    held.push({ node: st, after: rest.slice(at) });
  }
  body.splice(0, body.length, ...rest);
  return held;
}

// Babel inserts them from a traversal of its own at Program exit, so the other plugins' visitors
// never meet them: splice them in without queueing them in this traversal.
function addExitHoists(path, held) {
  const body = path.node.body;
  for (const { node, after } of held) {
    const present = new Set(body);
    const before = after.find((st) => present.has(st));
    const at = before == null ? body.length : body.indexOf(before);
    body.splice(at, 0, node);
    path.scope.registerDeclaration(path.get(`body.${at}`));
  }
}

function otherPluginsInPass(state) {
  const pass = passesOf(state.file.opts).find((plugins) => plugins.some((p) => p.key === state.key)) || [];
  return pass.length > 1;
}

function localNames(body) {
  const names = new Set();
  for (const st of body) {
    if (st.type === 'ImportDeclaration') for (const sp of st.specifiers) names.add(sp.local.name);
    if (st.type === 'VariableDeclaration') for (const d of st.declarations) if (d.id.type === 'Identifier') names.add(d.id.name);
  }
  return names;
}

// The statements at the top of `body` that the compiler added: the injection import (with its
// `var _inject2 = _inject;`) and the sx namespace import.
function takeAddedImports(body, before) {
  const inject = [];
  const sx = [];
  let i = 0;
  const added = new Set();
  for (; i < body.length; i++) {
    const st = body[i];
    if (st.type === 'ImportDeclaration' && st.specifiers.length === 1 && !before.has(st.specifiers[0].local.name)) {
      const sp = st.specifiers[0];
      added.add(sp.local.name);
      if (sp.type === 'ImportNamespaceSpecifier') sx.push(st);
      else inject.push(st);
      continue;
    }
    if (
      st.type === 'VariableDeclaration' &&
      st.declarations.length === 1 &&
      st.declarations[0].id.type === 'Identifier' &&
      !before.has(st.declarations[0].id.name) &&
      st.declarations[0].init != null &&
      st.declarations[0].init.type === 'Identifier' &&
      added.has(st.declarations[0].init.name)
    ) {
      inject.push(st);
      continue;
    }
    break;
  }
  if (inject.length === 0 && sx.length === 0) return null;
  body.splice(0, i);
  const callee = (group) => {
    const v = group.find((st) => st.type === 'VariableDeclaration');
    if (v) return v.declarations[0].id.name;
    const imp = group.find((st) => st.type === 'ImportDeclaration');
    return imp ? imp.specifiers[0].local.name : null;
  };
  return {
    inject: inject.length ? { nodes: inject, name: callee(inject) } : null,
    sx: sx.length ? { nodes: sx, name: sx[0].specifiers[0].local.name } : null,
  };
}

function unshiftAdded(programPath, group) {
  // The injection import comes from @babel/helper-module-imports, which marks it for Babel's
  // block hoisting (`_blockHoist` 3): the final sort puts it above unmarked statements.
  for (const node of group.nodes) {
    if (node.type === 'ImportDeclaration' && node.specifiers[0].type !== 'ImportNamespaceSpecifier') node._blockHoist = 3;
  }
  for (const p of programPath.unshiftContainer('body', group.nodes)) {
    if (p.isImportDeclaration() || p.isVariableDeclaration()) programPath.scope.registerDeclaration(p);
  }
}

// ---------------------------------------------------------------- generated nodes

// UTF-8 byte offsets (sorted) to string indexes (UTF-16 units).
function toIndexes(code, offsets) {
  if (Buffer.byteLength(code) === code.length) return offsets;
  const out = new Array(offsets.length);
  let k = 0;
  let byte = 0;
  for (let i = 0; i <= code.length && k < offsets.length; i++) {
    while (k < offsets.length && offsets[k] <= byte) out[k++] = i;
    const c = code.charCodeAt(i);
    if (c < 0x80) byte += 1;
    else if (c < 0x800) byte += 2;
    else if (c >= 0xd800 && c < 0xdc00) {
      byte += 4;
      i++;
    } else byte += 3;
  }
  while (k < offsets.length) out[k++] = code.length;
  return out;
}

// Babel replaces a StyleX call with nodes that have no location, and its printer puts a
// comment it inherited on lines of its own around such a node. The reparsed output gives
// every node a location, so a node that starts spliced-in text and carries a comment from
// before it loses its location here. Then Babel prints that comment the way it does for
// its own output. Other nodes keep theirs (formatting and maps read them).
function unlocateCommentedRoots(ast, code, ranges, copied) {
  const idx = toIndexes(code, ranges);
  // Output index ranges of text copied from the file, when the compiler reported them.
  let copiedIdx = null;
  if (copied != null) {
    const offs = [];
    for (let i = 0; i < copied.length; i += 3) offs.push(copied[i], copied[i] + copied[i + 2]);
    copiedIdx = toIndexes(code, offs);
  }
  const isCopied = (pos) => {
    if (copiedIdx == null) return true;
    let lo = 0;
    let hi = copiedIdx.length / 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (copiedIdx[2 * mid + 1] <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo < copiedIdx.length / 2 && copiedIdx[2 * lo] <= pos;
  };
  const inRange = (pos) => {
    let lo = 0;
    let hi = idx.length / 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (idx[2 * mid + 1] <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo < idx.length / 2 && idx[2 * lo] <= pos ? idx[2 * lo] : -1;
  };
  // The end of the range holding `pos`, or -1.
  const rangeEnd = (pos) => {
    let lo = 0;
    let hi = idx.length / 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (idx[2 * mid + 1] <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo < idx.length / 2 && idx[2 * lo] <= pos ? idx[2 * lo + 1] : -1;
  };
  const { types } = babelDeps();
  const moved = new Map();
  types.traverseFast(ast.program, (node) => {
    // Babel's replacement nodes carry no `extra`, so no parentheses of their own either. The
    // printer adds those it needs. Kept, they would wrap a commented node (`throw /* c */ ({})`).
    if (node.extra != null && node.extra.parenthesized && node.start != null && inRange(node.start) >= 0) {
      node.extra = { ...node.extra, parenthesized: undefined, parenStart: undefined };
    }
    // A statement Babel inserts in place of a removed one has no comments of its own: a
    // comment between it and the next statement belongs to the next one only.
    const list = Array.isArray(node.body) ? node.body : node.type === 'SwitchCase' ? node.consequent : null;
    // A statement Babel inserts before another (a hoisted `_temp`, `_inject2(...)`) has no
    // comments either: those before it are the next statement's, and the previous one's.
    // Statements added above the file's first one (the imports) keep the comments above them,
    // which stay at the top of the file in Babel too.
    if (list != null && copiedIdx != null) {
      let seenOriginal = false;
      for (let i = 0; i < list.length; i++) {
        const st = list[i];
        if (st.start != null && isCopied(st.start)) seenOriginal = true;
        if (!seenOriginal || st.leadingComments == null || st.start == null || isCopied(st.start)) continue;
        let j = i + 1;
        while (j < list.length && (list[j].start == null || !isCopied(list[j].start))) j++;
        if (j === list.length) continue;
        const target = list[j];
        const own = target.leadingComments || [];
        target.leadingComments = [...st.leadingComments.filter((c) => !own.includes(c)), ...own];
        st.leadingComments = null;
        st.loc = null;
      }
    }
    if (list != null) {
      for (let i = 0; i + 1 < list.length; i++) {
        const st = list[i];
        const next = list[i + 1].leadingComments;
        if (st.trailingComments != null && next != null && st.start != null && inRange(st.start) >= 0) {
          const rest = st.trailingComments.filter((c) => !next.includes(c));
          st.trailingComments = rest.length > 0 ? rest : null;
        }
      }
    }
    // `props(/* a */)` folds to `{/* a */}`: Babel's new object has no location either, which
    // decides how its printer lays out inner comments.
    if (node.innerComments != null && node.innerComments.length > 0 && node.start != null && inRange(node.start) >= 0) {
      node.loc = null;
    }
    // A replacement Babel makes (`replaceWith`) has no location and inherits the replaced
    // node's comments: a comment after the replaced text prints as the new node's.
    const trail = node.trailingComments;
    if (trail != null && trail.length > 0 && node.start != null && node.loc != null) {
      // The replacement may be split around text it kept (`sx={x}` -> `{...stylex.props(x)}`).
      const end = node.end != null && inRange(node.start) >= 0 ? rangeEnd(node.end - 1) : -1;
      if (end >= 0 && node.end === end && trail.every((c) => c.start >= end)) node.loc = null;
    }
    const lead = node.leadingComments;
    if (lead == null || lead.length === 0 || node.start == null) return;
    const start = inRange(node.start);
    // Only a node the replacement holds whole: `create() as const` keeps its own location.
    if (start >= 0 && lead.every((c) => c.end <= start) && (node.end == null || node.end <= rangeEnd(node.start))) {
      node.loc = null;
      if (node.type === 'Identifier' && node.name.startsWith('_')) moved.set(node.name, node);
    }
  });
  if (moved.size === 0) return;
  // Babel replaces a hoisted call with the very identifier it declares (`const _styles = ...`,
  // a generated `_` name), so the comment it inherited prints once, in the declaration, which
  // comes first.
  for (const stmt of ast.program.body) {
    if (stmt.type !== 'VariableDeclaration' || stmt.kind !== 'const') continue;
    for (const d of stmt.declarations) {
      const ref = d.id.type === 'Identifier' ? moved.get(d.id.name) : undefined;
      if (ref != null && ref !== d.id) d.id = ref;
    }
  }
}

// ---------------------------------------------------------------- edited comments

// Comments an earlier plugin edited in place before the compiler ran: flow-strip-types cuts
// `@flow` out of a comment and marks it `ignore` when nothing is left. The comments parsed from
// the compiled text are new objects, so they take those edits from the comment at the same
// place in the file. `toSource` maps a compiled-text index to the file's.
//
// A comment no node of the file's AST holds (hermes-parser leaves the docblock unattached)
// does not print in Babel, so the parsed-back nodes let go of it too.
function keepCommentEdits(before, beforeProgram, parsed, toSource) {
  const byStart = new Map();
  for (const c of before) if (c.start != null) byStart.set(c.start, c);
  if (byStart.size === 0) return;
  const { types: t } = babelDeps();
  const attached = new Set();
  const KEYS = ['leadingComments', 'trailingComments', 'innerComments'];
  t.traverseFast(beforeProgram, (n) => {
    for (const k of KEYS) if (n[k] != null) for (const c of n[k]) attached.add(c);
  });
  // The compiler writes no comments of its own, so a comment in text it generated (a dynamic
  // value used twice in the compiled arrow) is a file comment it copied: loose when every file
  // comment with its text is.
  const sameText = new Map();
  for (const c of before) {
    const k = `${c.type}:${c.value}`;
    sameText.set(k, sameText.get(k) !== false && !attached.has(c));
  }
  const loose = new Set();
  for (const c of parsed.comments || []) {
    if (c.start == null) continue;
    const s = toSource(c.start + 1);
    if (s == null && sameText.get(`${c.type}:${c.value}`) === true) {
      loose.add(c);
      continue;
    }
    const old = s == null ? undefined : byStart.get(s - 1);
    if (old == null || old.type !== c.type) continue;
    if (old.value !== c.value) c.value = old.value;
    if (old.ignore) c.ignore = true;
    if (!attached.has(old)) loose.add(c);
  }
  if (loose.size === 0) return;
  t.traverseFast(parsed.program, (n) => {
    for (const k of KEYS) {
      if (n[k] == null) continue;
      const kept = n[k].filter((c) => !loose.has(c));
      if (kept.length !== n[k].length) n[k] = kept.length > 0 ? kept : null;
    }
  });
}

// ---------------------------------------------------------------- reprinted JSX text

// A reprint changes JSX text: it indents a closing tag that follows text ending in a line
// break, and with `retainLines` it puts children on their own lines, which adds whitespace
// text where the AST had none (React Compiler output). The text the compiler reads, and the
// nodes parsed back from its output, carry those changes, and the final print adds its own on
// top. The compiler leaves JSX children alone, so the elements pair up in order: their
// children drop the added whitespace and take the printed AST's text back.
function restoreJsxText(before, after) {
  const { types: t } = babelDeps();
  const elements = (program) => {
    const out = [];
    t.traverseFast(program, (n) => {
      if (n.type === 'JSXElement' || n.type === 'JSXFragment') out.push(n);
    });
    return out;
  };
  const a = elements(before);
  const b = elements(after);
  if (a.length !== b.length) return;
  const addedSpace = (n) => n.type === 'JSXText' && /^\s*$/.test(n.value) && /[\n\r]/.test(n.value);
  for (let i = 0; i < a.length; i++) {
    const was = a[i].children;
    const now = b[i].children;
    const kept = [];
    let k = 0;
    for (const child of now) {
      if (child.type === 'JSXText' && !(k < was.length && was[k].type === 'JSXText')) {
        if (addedSpace(child)) continue;
        return;
      }
      kept.push(child);
      k++;
    }
    if (kept.length !== was.length) return;
    for (let c = 0; c < kept.length; c++) {
      if (kept[c].type !== was[c].type) return;
      if (kept[c].type === 'JSXText') {
        kept[c].value = was[c].value;
        kept[c].extra = was[c].extra == null ? was[c].extra : { ...was[c].extra };
      }
    }
    b[i].children = kept;
  }
}

// ---------------------------------------------------------------- file positions

// Nodes parsed from the compiled text carry positions in that text. Text the compiler copied
// maps back to the file. `copied`: [output start, source start, length, ...] in UTF-8 bytes.
// `source` is the text the compiler read: the file's own, or a reprint of an AST an earlier
// plugin edited, whose `printMap` (the generator's raw mappings) leads back to the file.
function sourceMapper(file, code, copied, source, printMap) {
  const n = copied.length / 3;
  const outOffsets = [];
  const srcOffsets = [];
  for (let i = 0; i < n; i++) {
    outOffsets.push(copied[3 * i], copied[3 * i] + copied[3 * i + 2]);
    srcOffsets.push(copied[3 * i + 1], copied[3 * i + 1] + copied[3 * i + 2]);
  }
  const outIdx = toIndexes(code, outOffsets);
  const srcIdx = toIndexes(source, srcOffsets);
  // Babel's line starts: LF, CRLF, CR, U+2028 and U+2029 end a line.
  const lineStartsOf = (text) => {
    const starts = [0];
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 13 && text.charCodeAt(i + 1) === 10) {
        starts.push(i + 2);
        i++;
      } else if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) {
        starts.push(i + 1);
      }
    }
    return starts;
  };
  const lineOf = (starts, index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const fileStarts = lineStartsOf(file.code);
  const sourceStarts = source === file.code ? fileStarts : lineStartsOf(source);
  // The reprint's mappings by printed line, in column order.
  let byLine = null;
  if (printMap != null) {
    byLine = [];
    for (const m of printMap) {
      if (m.original == null) continue;
      (byLine[m.generated.line] ??= []).push(m);
    }
  }
  // A position in `source` as an index into the file.
  const toFile = (index) => {
    if (byLine == null) return index;
    const line = lineOf(sourceStarts, index) + 1;
    const column = index - sourceStarts[line - 1];
    const list = byLine[line];
    if (list == null) return null;
    let lo = 0;
    let hi = list.length - 1;
    let best = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].generated.column <= column) {
        best = list[mid];
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (best == null || best.original.line > fileStarts.length) return null;
    return fileStarts[best.original.line - 1] + best.original.column;
  };
  const position = (index) => {
    const line = lineOf(fileStarts, index);
    return { line: line + 1, column: index - fileStarts[line], index };
  };
  // The source index of output index `pos` when a copied run holds it (an end may sit at the
  // end of a run).
  const map = (pos, end) => {
    let lo = 0;
    let hi = n - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const a = outIdx[2 * mid];
      const b = outIdx[2 * mid + 1];
      if (end ? pos <= a : pos < a) hi = mid - 1;
      else if (end ? pos > b : pos >= b) lo = mid + 1;
      else return srcIdx[2 * mid] + (pos - a);
    }
    return null;
  };
  // An end right after generated text (a node that ends with a replacement) is the end of the
  // replaced span: the start of the next copied run.
  const mapEnd = (pos) => {
    const m = map(pos, true);
    if (m != null) return m;
    let lo = 0;
    let hi = n - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const a = outIdx[2 * mid];
      if (pos < a) hi = mid - 1;
      else if (pos > a) lo = mid + 1;
      else return srcIdx[2 * mid];
    }
    return null;
  };
  // The file's index and line of a compiled-text position, or null in generated text.
  const index = (i) => {
    const m = map(i, true);
    return m == null ? null : toFile(m);
  };
  return {
    index,
    // The same for a start position (the first character of a copied run counts).
    startIndex: (i) => {
      const m = map(i, false);
      return m == null ? null : toFile(m);
    },
    line: (i) => {
      const f = index(i);
      return f == null ? null : position(f).line;
    },
    // A file position (line, column) as one in the compiled text, or null outside the copied
    // runs or for a reprint.
    toCompiled: (() => {
      let outStarts = null;
      return (line, column) => {
        if (byLine != null || !(line >= 1 && line <= fileStarts.length)) return null;
        const f = fileStarts[line - 1] + column;
        let lo = 0;
        let hi = n - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const a = srcIdx[2 * mid];
          const b = srcIdx[2 * mid + 1];
          if (f < a) hi = mid - 1;
          else if (f > b) lo = mid + 1;
          else {
            const o = outIdx[2 * mid] + (f - a);
            outStarts ??= lineStartsOf(code);
            const l = lineOf(outStarts, o);
            return { line: l + 1, column: o - outStarts[l], index: o };
          }
        }
        return null;
      };
    })(),
    // The file text a generated position replaced: between the copied runs around it (file
    // indices), or null for a reprint.
    replaced: (pos) => {
      if (byLine != null) return null;
      let lo = 0;
      let hi = n - 1;
      let prev = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (outIdx[2 * mid + 1] <= pos) {
          prev = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      const from = prev >= 0 ? srcIdx[2 * prev + 1] : 0;
      const to = prev + 1 < n ? srcIdx[2 * (prev + 1)] : file.code.length;
      return [from, to];
    },
    // A node's start and end in the file, or null when generated text holds either.
    span: (start, end) => {
      const ms = map(start, false);
      const me = mapEnd(end);
      if (ms == null || me == null) return null;
      const fs = toFile(ms);
      const fe = toFile(me);
      if (fs == null) return null;
      // A reprint's mappings mark token starts, so an end can land on an earlier mark (lines
      // retainLines merged): the node then ends where it starts.
      return [fs, fe == null || fe < fs ? fs : fe];
    },
    position,
  };
}

// Generated nodes print without a location, as Babel's replacement nodes have none: the printer
// then marks nothing for them in the source map. Nodes the layout reads a location from keep
// theirs: statements (blank lines around comments) and nodes with comments.
function laysOut(node) {
  const { types: t } = babelDeps();
  const has = (k) => node[k] != null && node[k].length > 0;
  return has('leadingComments') || has('trailingComments') || has('innerComments');
}

//
// An expression the compiler copied into its replacement from the text it replaced keeps its
// location too, with everything inside it: Babel builds its replacement around the source's own
// node there (the test of a conditional fold), and the compiler's map anchors the copy to that
// text.
const COPIED_TYPES = new Set(['Identifier', 'MemberExpression', 'OptionalMemberExpression', 'BinaryExpression', 'LogicalExpression', 'CallExpression', 'OptionalCallExpression', 'StringLiteral', 'TemplateLiteral', 'ConditionalExpression']);

// Whether `text` contains `name` as a whole JS identifier (no identifier character next to it).
function hasWord(text, name) {
  const isIdent = (c) => c !== undefined && /[\w$]/.test(c);
  for (let i = text.indexOf(name); i !== -1; i = text.indexOf(name, i + 1)) {
    if (!isIdent(text[i - 1]) && !isIdent(text[i + name.length])) return true;
  }
  return false;
}

// `only`: the nodes to consider (after the traversal, other plugins' nodes may carry the file's
// offsets they copied).
function unlocateGenerated(program, mapper, fileCode, compiled, only = null) {
  const { types: t } = babelDeps();
  // Keys and member names are the compiler's own (`kMwMTN`, `className`).
  const keys = new Set();
  t.traverseFast(program, (n) => {
    if ((n.type === 'ObjectProperty' || n.type === 'ObjectMethod') && !n.computed) keys.add(n.key);
    if (n.type === 'MemberExpression' && !n.computed) keys.add(n.property);
  });
  const copied = (n) => {
    if (!COPIED_TYPES.has(n.type) || keys.has(n)) return false;
    const r = mapper.replaced(n.start);
    if (r == null) return false;
    const replaced = fileCode.slice(r[0], r[1]);
    if (n.type === 'Identifier') return hasWord(replaced, n.name);
    const text = compiled.slice(n.start, n.end);
    return text.length >= 3 && replaced.includes(text);
  };
  const visit = (n, kept) => {
    if (n !== program && n.start != null && n.loc != null && !kept && (only == null || only.has(n)) && !laysOut(n) && mapper.span(n.start, n.end) == null) {
      if (copied(n)) kept = true;
      else n.loc = null;
    }
    for (const k of t.VISITOR_KEYS[n.type] || []) {
      const v = n[k];
      if (Array.isArray(v)) {
        for (const c of v) if (c != null) visit(c, kept);
      } else if (v != null && typeof v.type === 'string') visit(v, kept);
    }
  };
  visit(program, false);
}

// A statement the compiler removed (a create() every use folded) took the comments after it
// as its trailing ones in Babel's file, and Babel's removal hands those to the next statement
// only (the statement's leading ones here). Read back without it, the previous statement would take them as trailing comments too
// (and print the file's blank lines before them).
// `elided`: the file's imports a type-stripping plugin removes (blanked in the compiled text).
function dropCommentsPastRemoved(body, mapper, fileCode, elided = []) {
  for (let i = 0; i + 1 < body.length; i++) {
    const st = body[i];
    const trailing = st.trailingComments;
    const next = body[i + 1].leadingComments || [];
    if (trailing == null || trailing.length === 0 || st.end == null) continue;
    const from = mapper.index(st.end);
    if (from == null) continue;
    // Only the plain case: the removed statement right after this one (no comments between).
    const first = trailing[0];
    if (!next.includes(first) || first.start == null) continue;
    const to = mapper.startIndex(first.start);
    if (to == null) continue;
    if (to - from === first.start - st.end && !elided.some((e) => from <= e.start && e.end <= to)) continue;
    // A statement's worth of code, with no comment before it (those were its leading ones,
    // which Babel hands to this statement). Comments inside it went with it.
    const removed = fileCode.slice(from, to).replace(/^[\s;]*/, '');
    if (removed.startsWith('/*') || removed.startsWith('//') || !/[\w$]/.test(removed)) continue;
    st.trailingComments = trailing.filter((c) => !next.includes(c));
  }
}

// The side-effect import treeshakeCompensation adds (`import './tokens.stylex';`) holds the
// file's own import's source node in Babel, which its map then marks.
function shareImportSources(body, mapper) {
  const copied = new Map();
  for (const st of body) {
    if (st.type === 'ImportDeclaration' && st.start != null && mapper.span(st.start, st.end) != null && !copied.has(st.source.value)) copied.set(st.source.value, st.source);
  }
  for (const st of body) {
    if (st.type !== 'ImportDeclaration' || st.specifiers.length > 0 || st.start == null || mapper.span(st.start, st.end) != null) continue;
    const source = copied.get(st.source.value);
    if (source != null) st.source = source;
  }
}

// ---------------------------------------------------------------- file positions in the pass

// Other plugins in the pass read node positions: the JSX development transform's `__source`,
// react-refresh's hook signatures (source slices), istanbul's coverage maps. During the
// traversal the adapter's nodes carry the file's positions (`start`, `end`, `loc`), as Babel's
// own do; text the compiler generated has none, as Babel's replacement nodes have none. The
// printer and source maps read the compiled text's positions, so the plugin's `post` puts them
// back. Position objects are shared between nodes (and with nodes other plugins copy them
// to), so they change in place, once each.
const RESTORE = '__oxs_restore_positions__';

// `others`: nodes kept out of the program for now (the imports added later), which keep the
// compiled text's positions.
function relocateNodes(program, mapper, others = []) {
  const { types: t } = babelDeps();
  const nodes = [];
  const positions = new Map();
  const asIs = new Set();
  for (const root of others) t.traverseFast(root, (n) => asIs.add(n));
  const move = (pos, index) => {
    if (pos == null || positions.has(pos)) return;
    positions.set(pos, { line: pos.line, column: pos.column, index: pos.index });
    const p = mapper.position(index);
    pos.line = p.line;
    pos.column = p.column;
    if ('index' in pos) pos.index = index;
  };
  const seen = new Set();
  t.traverseFast(program, (node) => {
    // A node can sit in two places (an added import shares the file's import source).
    if (node === program || node.start == null || node.end == null || seen.has(node)) return;
    seen.add(node);
    const loc = node.loc;
    const span = mapper.span(node.start, node.end);
    nodes.push([node, node.start, node.end, loc, span]);
    if (span == null) {
      node.loc = null;
      node.start = undefined;
      node.end = undefined;
      return;
    }
    node.start = span[0];
    node.end = span[1];
    if (loc != null) {
      move(loc.start, span[0]);
      move(loc.end, span[1]);
    }
  });
  return (root) => {
    for (const [pos, old] of positions) {
      pos.line = old.line;
      pos.column = old.column;
      if ('index' in pos) pos.index = old.index;
    }
    // Nodes other plugins made during the traversal with a copy of a location they read (not
    // the shared objects above) hold the file's positions: they move to the compiled text's,
    // where the maps expect them.
    const known = new Set(nodes.map((e) => e[0]));
    const ours = new Set(known);
    known.add(root);
    for (const n of asIs) known.add(n);
    const moved = new Set();
    const back = (pos) => {
      if (pos == null || positions.has(pos) || moved.has(pos)) return;
      moved.add(pos);
      const p = mapper.toCompiled(pos.line, pos.column);
      if (p == null) return;
      pos.line = p.line;
      pos.column = p.column;
      if ('index' in pos) pos.index = p.index;
    };
    t.traverseFast(root, (node) => {
      if (known.has(node) || node.loc == null) return;
      back(node.loc.start);
      back(node.loc.end);
    });
    for (const [node, start, end, loc, span] of nodes) {
      // Only what nobody changed since.
      if (span == null) {
        // Generated: back to the compiled text's position (unlocateGenerated then decides).
        if (node.loc === null && node.start === undefined) {
          node.start = start;
          node.end = end;
          node.loc = loc;
        }
      } else if (node.start === span[0] && node.end === span[1]) {
        node.start = start;
        node.end = end;
      }
    }
    return ours;
  };
}

// Debug data (`file:line` on namespaces and data-style-src) of a reprint: the compiler maps the
// printed lines back through the generator's mappings, as Babel's nodes keep the file's lines.
function lineMapOf(printMap, options) {
  if (printMap == null || !(options.debug || options.dev)) return undefined;
  const out = [];
  for (const m of printMap) {
    if (m.original == null) continue;
    out.push(m.generated.line, m.generated.column, m.original.line);
  }
  return out.length > 0 ? out : undefined;
}

// ---------------------------------------------------------------- the plugin

function toBabelError(error, file) {
  if (error == null || typeof error !== 'object') return error;
  // An imported file's syntax error already has that file's frame and position.
  if (error.code === 'BABEL_PARSE_ERROR') return error;
  const message = String(error.message ?? error);
  const loc = error.loc;
  let wrapped;
  if (loc && typeof loc.line === 'number') {
    const start = { line: loc.line, column: loc.column ?? 0 };
    wrapped = file.buildCodeFrameError({ loc: { start, end: error.endLoc ?? start } }, message, SyntaxError);
  } else {
    wrapped = new SyntaxError(message);
  }
  if (error.code != null) wrapped.code = error.code;
  return wrapped;
}

// An error in a re-print (an earlier plugin edited the AST) has positions in the printed text.
// Babel's plugin builds its frame from the AST node, so find the node the error spans: parse
// the printed text, which has the program's shape, locate the span there, and follow the same
// path in the current program. buildCodeFrameError on that node then gives Babel's frame at the
// node's original loc, or its "internal node" note when an earlier plugin created the node.
const SKIP_KEYS = new Set([...IGNORED, 'type']);

function offsetOf(text, loc) {
  let line = 1;
  let i = 0;
  while (line < loc.line) {
    const nl = text.indexOf('\n', i);
    if (nl < 0) return text.length;
    i = nl + 1;
    line++;
  }
  return i + (loc.column ?? 0);
}

// Keys from `root` to the outermost node spanning exactly [start, end], else to the smallest
// node containing it.
function pathToSpan(root, start, end) {
  let best = null;
  let bestSize = Infinity;
  const walk = (node, keys) => {
    if (node.start === start && node.end === end) return keys;
    if (node.start <= start && node.end >= end && node.end - node.start < bestSize) {
      best = keys;
      bestSize = node.end - node.start;
    }
    for (const k of Object.keys(node)) {
      if (SKIP_KEYS.has(k) || k[0] === '_') continue;
      const v = node[k];
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) {
          const c = v[i];
          if (c != null && typeof c.type === 'string' && c.start <= start && c.end >= end) {
            const found = walk(c, [...keys, k, i]);
            if (found) return found;
          }
        }
      } else if (v != null && typeof v === 'object' && typeof v.type === 'string' && v.start <= start && v.end >= end) {
        const found = walk(v, [...keys, k]);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(root, []) ?? best;
}

function errorOnReprint(error, file, program, printed) {
  if (error == null || typeof error !== 'object' || !error.loc || typeof error.loc.line !== 'number') {
    return toBabelError(error, file);
  }
  let node = null;
  try {
    const start = offsetOf(printed, error.loc);
    const end = error.endLoc ? offsetOf(printed, error.endLoc) : start;
    const keys = pathToSpan(parse(printed, file, true).program, start, end) ?? [];
    node = program;
    for (const k of keys) {
      const next = node[k];
      if (next == null || typeof next !== 'object') break;
      node = next;
    }
  } catch {
    return toBabelError(error, file);
  }
  const wrapped = file.buildCodeFrameError(node, String(error.message ?? error), SyntaxError);
  if (error.code != null) wrapped.code = error.code;
  return wrapped;
}

function logError(line) {
  // Babel logs `console.error('[@stylexjs/babel-plugin]', message)`.
  if (line.startsWith(`${PREFIX} `)) console.error(PREFIX, line.slice(PREFIX.length + 1));
  else console.error(line);
}

function hermesParsesAllFlow(opts) {
  for (const plugins of passesOf(opts)) {
    for (const p of plugins) {
      if (p.key === 'syntax-hermes-parser') return !(p.options != null && p.options.parseLangTypes === 'flow');
    }
  }
  return false;
}

function stylexOxsPlugin(api, rawOptions) {
  const types = api.types;
  return {
    name: 'stylex',
    // After every visitor of the pass: the printer and the maps read the compiled text's
    // positions (relocateNodes).
    post() {
      const restore = this.get(RESTORE);
      if (restore == null) return;
      this.set(RESTORE, null);
      const ours = restore.undo(this.file.ast.program);
      unlocateGenerated(this.file.ast.program, restore.mapper, this.file.code, restore.compiled, ours);
      for (const f of restore.after) f();
    },
    visitor: {
      Program: {
        enter(path, state) {
          const file = state.file;
          // `code` and `printMap` change when a reprint has to be redone (below).
          // eslint-disable-next-line prefer-const
          let { code, program: printedFrom, samePositions, printMap, elided, wrappers, prefix } = sourceText(path, state);
          // With source maps on, oxs maps its output to the file (through Babel's input map,
          // if any) and becomes the file's input map. The nodes parsed below carry positions
          // in oxs's output. The generator traces every mark through its inputSourceMap, so
          // the printed map points back at the source. Babel core sets generatorOpts from
          // file.inputMap. Callers that run the generator themselves (Next.js's loader) read
          // file.opts.generatorOpts, so set it there too.
          const wantMap = Boolean(file.opts.sourceMaps) && (code === file.code || samePositions === true);
          // Babel reads the plugin options for every file, so changes made in place count.
          // The compiler cache finds the compiler for options with these contents.
          const options = { ...(state.opts ?? rawOptions ?? {}), __oxsJsxFoldMarker: true };
          // flow-strip-types or the TypeScript plugin in the same pass removes the types before
          // StyleX prunes unused styles, so names used in types keep nothing alive.
          if (strippedWrappers(state).size > 0) options.__oxsTypesStripped = true;
          // With other plugins in the pass, Babel's props() folds and the declarations a bailed
          // call hoists appear at Program exit, after the other plugins' visitors (React
          // Compiler memoizes the calls, block scoping keeps the declarations const, property
          // literals leave `class:` alone): the adapter holds both back until then.
          if (otherPluginsInPass(state)) {
            options.__oxsFoldMarkerAll = true;
            options.__oxsExitHoists = true;
          }
          // It clones a destructured initializer (`const {a} = stylex.props(...)`) without
          // positions before Babel's props() runs.
          if (passHas(state, /(^|[/-])transform-destructuring$/)) options.__oxsDestructuringClones = true;
          // It turns dynamic styles into function expressions before Babel's props() runs.
          if (passHas(state, /(^|[/-])transform-arrow-functions$/)) options.__oxsArrowsTransformed = true;
          // A file Babel parsed as a script (sourceType 'script', or 'unambiguous' without
          // import/export) allows legacy octal literals and `with`: parse it as a script too.
          if (path.node.sourceType === 'script') options.__oxsScript = true;
          let compilerOptions = wantMap ? { ...options, sourceMaps: true } : options;
          let result;
          try {
            const input = wantMap && file.inputMap != null ? file.inputMap.toObject() : undefined;
            const compile = () => transformInBabel(compilerOptions, code, file.opts.filename, (file.opts.parserOpts || {}).plugins, input, lineMapOf(printMap, compilerOptions));
            try {
              result = compile();
            } catch (first) {
              // A reprint that fails to compile gets two more tries, as Babel's own parse of the
              // file succeeded. hermes-parser parses Flow types in every file (unless its
              // parseLangTypes is 'flow'), so the reprint may have them without a pragma. And
              // retainLines can print invalid code (`implements X<Y> ({ ... })` for a class body
              // it moves down), so the reprint prints again without it; debug lines and error
              // positions go through the mappings either way.
              if (printMap == null || first instanceof HostThrow) throw first;
              const saved = [code, printMap, compilerOptions];
              const flowAll = options.flow == null && hermesParsesAllFlow(file.opts);
              const plain = () => {
                const again = babelDeps().generate(printedFrom, { comments: true, sourceMaps: true, sourceFileName: 'source' }, file.code);
                [code, printMap] = [again.code, again.rawMappings];
              };
              const tries = [
                ...(flowAll ? [() => (compilerOptions = { ...compilerOptions, flow: 'all' })] : []),
                plain,
              ];
              for (const change of tries) {
                change();
                try {
                  result = compile();
                  break;
                } catch {}
              }
              if (result == null) {
                [code, printMap, compilerOptions] = saved;
                throw first;
              }
            }
          } catch (error) {
            // Babel logs its option diagnostics before it visits the file, so they show even
            // when the file then throws.
            let lines = [];
            try {
              lines = optionErrors(compilerOptions);
            } catch {}
            for (const line of lines) logError(line);
            // A callback's throw goes out as thrown. Babel adds the file name.
            if (error instanceof HostThrow) throw error.value;
            throw code === file.code || samePositions ? toBabelError(error, file) : errorOnReprint(error, file, printedFrom, code);
          }
          for (const line of result.errors) logError(line);
          for (const w of result.warnings) console.warn(w);
          file.metadata.stylex = result.metadata.stylex;
          if (result.code === code) return;
          if (wantMap && result.map != null) {
            const map = result.map;
            file.inputMap = { toObject: () => map };
            if (file.opts.generatorOpts != null) file.opts.generatorOpts.inputSourceMap = map;
          }
          const wasReferenced = referencedImports(path);
          // An earlier plugin's Program enter may have edited comments (flow-strip-types drops
          // the @flow pragma); the parsed-back comments take those edits.
          const beforeComments = mayBeEdited(state) && Array.isArray(file.ast.comments) ? file.ast.comments : null;
          const beforeProgram = beforeComments != null ? { type: 'Program', body: path.node.body, directives: path.node.directives, leadingComments: path.node.leadingComments, innerComments: path.node.innerComments, trailingComments: path.node.trailingComments } : null;
          const namesBefore = otherPluginsInPass(state) ? localNames(path.node.body.filter((st) => !(elided || []).includes(st))) : null;
          if (wrappers != null && result.copied != null) result.code = restoreWrappers(result.code, result.copied, file.code, wrappers);
          const parsed = parse(result.code, file, true);
          if (result.generated != null || result.copied != null) {
            unlocateCommentedRoots(parsed, result.code, result.generated || [], result.copied);
          }
          // Other plugins in the pass read positions: the nodes carry the file's during the
          // traversal (relocateNodes), so frames need no mapping then.
          const relocating = result.copied != null && otherPluginsInPass(state);
          let toSource = null;
          if (result.copied != null) {
            toSource = sourceMapper(file, result.code, result.copied, code, printMap);
            state.set(SOURCE_LINE, toSource.line);
            if (beforeComments != null) keepCommentEdits(beforeComments, beforeProgram, parsed, toSource.index);
          }
          if (code !== file.code && samePositions !== true) restoreJsxText(printedFrom, parsed.program);
          // The helper a script's default injection import needs prints compact, as Babel's
          // helpers do.
          for (const st of parsed.program.body) {
            if (st.type === 'FunctionDeclaration' && st.id != null && /^_interopRequireDefault\d*$/.test(st.id.name) && (toSource == null || toSource.span(st.start, st.end) == null)) st._compact = true;
          }
          const program = parsed.program;
          path.node.body = prefix != null ? [...prefix, ...program.body] : program.body;
          path.node.directives = program.directives;
          path.node.interpreter = program.interpreter ?? path.node.interpreter;
          path.node.innerComments = program.innerComments;
          path.node.leadingComments = program.leadingComments;
          path.node.trailingComments = program.trailingComments;
          file.ast.comments = parsed.comments;
          if (result.code.includes(FOLD)) {
            tagFolds(path.node, passHas(state, /(^|[/-])(react-compiler|react-forget)$/));
            state.set(FOLD, otherPluginsInPass(state) ? holdFolds(path.node) : []);
          }
          if (result.code.includes(EXIT_HOIST)) state.set(EXIT_HOIST, holdExitHoists(path.node.body));
          if (namesBefore != null) {
            const pending = takeAddedImports(path.node.body, namesBefore);
            if (pending != null) state.set(PENDING, pending);
          }
          const held = wasReferenced.length > 0 ? holdImports(path, wasReferenced, types) : null;
          if (held != null) state.set(HELD, held);
          path.scope.crawl();
          if (toSource != null) {
            shareImportSources(path.node.body, toSource);
            dropCommentsPastRemoved(path.node.body, toSource, file.code, elided || []);
          }
          if (toSource != null && !relocating) unlocateGenerated(path.node, toSource, file.code, result.code);
          if (relocating) {
            const pendingNodes = state.get(PENDING) ? [...(state.get(PENDING).inject?.nodes ?? []), ...(state.get(PENDING).sx?.nodes ?? [])] : [];
            // Added imports are generated: no location, as Babel's. The comments after them
            // belong to the file's next statement (its leading ones), as before Babel added them.
            const nextLeading = new Set(path.node.body.length > 0 ? path.node.body[0].leadingComments || [] : []);
            for (const root of pendingNodes) {
              if (root.trailingComments != null) root.trailingComments = root.trailingComments.filter((c) => !nextLeading.has(c));
              types.traverseFast(root, (m) => {
                if (!laysOut(m)) m.loc = null;
              });
            }
            // Held out of the program: they keep the compiled text's positions.
            for (const v of state.get(FOLD) || []) pendingNodes.push(v);
            for (const h of state.get(EXIT_HOIST) || []) pendingNodes.push(h.node);
            state.set(RESTORE, { undo: relocateNodes(path.node, toSource, pendingNodes), after: [], mapper: toSource, compiled: result.code });
          }
        },
        exit(path, state) {
          if (state.get(EXIT_HOIST)) {
            addExitHoists(path, state.get(EXIT_HOIST));
            state.set(EXIT_HOIST, null);
          }
          const pending = state.get(PENDING);
          if (pending != null) {
            // Not met during the traversal: Babel added them by now.
            state.set(PENDING, null);
            if (pending.inject) unshiftAdded(path, pending.inject);
            if (pending.sx) unshiftAdded(path, pending.sx);
          }
          if (state.get(HELD)) {
            releaseImports(path, state.get(HELD));
            state.set(HELD, null);
          }
          const restore = state.get(RESTORE);
          if (state.get(FOLD)) {
            releaseFolds(path.node, state.get(FOLD));
            finishFoldedProps(path, types, state.get(SOURCE_LINE), restore != null, restore && restore.after);
          }
        },
      },
      ExpressionStatement(path, state) {
        // The first `_inject2({...})`: Babel added its import as it compiled that style.
        const pending = state.get(PENDING);
        const e = path.node.expression;
        if (pending && pending.inject && e.type === 'CallExpression' && e.callee.type === 'Identifier' && e.callee.name === pending.inject.name) {
          unshiftAdded(path.findParent((p) => p.isProgram()), pending.inject);
          pending.inject = null;
        }
      },
      JSXOpeningElement(path, state) {
        // The first sx prop, now a props() spread on the added namespace.
        const pending = state.get(PENDING);
        if (pending == null || pending.sx == null) return;
        const ns = pending.sx.name;
        // Babel's sx prop works on intrinsic elements only (a lowercase plain name).
        const name = path.node.name;
        if (name.type !== 'JSXIdentifier' || name.name[0] !== name.name[0].toLowerCase()) return;
        const hit = path.node.attributes.some((a) => {
          if (a.type !== 'JSXSpreadAttribute') return false;
          // A folded conditional is `__oxs_folded_props__({...})[!!x << 0]`.
          let arg = a.argument;
          while (arg.type === 'MemberExpression') arg = arg.object;
          if (arg.type !== 'CallExpression') return false;
          const c = arg.callee;
          return isFold(arg) || (c.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === ns);
        });
        if (hit) {
          unshiftAdded(path.findParent((p) => p.isProgram()), pending.sx);
          pending.sx = null;
        }
      },
      'Statement|Directive'(path, state) {
        const held = state.get(HELD);
        if (held) {
          state.set(HELD, null);
          releaseImports(path.findParent((p) => p.isProgram()), held);
        }
      },
    },
  };
}

stylexOxsPlugin.processStylexRules = processStylexRules;
stylexOxsPlugin.withOptions = (options) => [stylexOxsPlugin, options];
stylexOxsPlugin.default = stylexOxsPlugin;
module.exports = stylexOxsPlugin;
