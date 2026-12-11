'use strict';
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The third StyleX program generator. Written from the StyleX docs and the Babel plugin's
// options, sharing no code with tools/fuzz or tools/fuzz2. It aims at what those make least:
//   - comments and line breaks in every position around StyleX calls, imports and exports
//   - Flow and TypeScript syntax mixed with StyleX (casts, annotations, generics, `as const`)
//   - JSX attribute positions: sx, spreads, conditional props, components and fragments
//   - module resolution and themes across files, on a real file tree
//   - option combinations, invalid ones included
//
// generate(seed, index) -> {
//   syntax: 'flow' | 'hermes' | 'js' | 'ts' | 'tsx',
//   entry: 'src/App.js',              path of the file under test, relative to the app root
//   files: [{ path, code, compile }], every file of the app (entry included). compile: true
//                                      files go through both compilers too (their rules join
//                                      the CSS)
//   options: {...},                   plugin options; the string $ROOT stands for the app root
//   pipeline?: { plugins, presets, stylexAt }  other Babel plugins in the build, both sides
//   tags: [...],
// }

const { makeRandom } = require('./random.cjs');

// ---------------------------------------------------------------------------------- literals

const SAFE_CHARS = /["\\\u0000-\u001f\u2028\u2029]/g;
const CHAR_ESC = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\u2028': '\\u2028', '\u2029': '\\u2029' };
// A double-quoted JS string literal for generated code.
function str(s) {
  return `"${String(s).replace(SAFE_CHARS, (c) => CHAR_ESC[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`;
}
function sq(s) {
  return `'${String(s).replace(/['\\\n\r\u2028\u2029]/g, (c) => (c === "'" ? "\\'" : CHAR_ESC[c]))}'`;
}
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
function ident(name) {
  if (!IDENT_RE.test(name)) throw new Error(`not an identifier: ${name}`);
  return name;
}
function propKey(R, k) {
  if (IDENT_RE.test(k) && !R.p(0.15)) return k;
  return R.p(0.5) ? str(k) : sq(k);
}

// ---------------------------------------------------------------------------------- comments

// Spacing and comments between two tokens. `level` is the comment density of the program.
function makeGaps(R, ctx) {
  const level = ctx.commentLevel;
  const blocks = ['/* c */', '/** doc */', '/* @__PURE__ */', '/*#__PURE__*/', '/* eslint-disable-line */', '/*\n * multi\n * line\n */', '/**/', '/* a *//* b */'];
  const lines = ['// note', '// eslint-disable-next-line no-unused-vars', '//', '// TODO(x): y'];
  if (ctx.syntax === 'flow') lines.push('// $FlowFixMe[incompatible-call]', '// $FlowExpectedError');
  if (ctx.syntax === 'ts' || ctx.syntax === 'tsx') lines.push('// @ts-ignore', '// @ts-expect-error');
  // inside an expression: spaces, newlines, block comments, line comments that end the line
  function inner() {
    if (!R.p(level)) return R.choose([[8, ''], [3, ' '], [1, '\n'], [1, '\n  ']]);
    return R.choose([
      [5, ` ${R.pick(blocks)} `],
      [2, `${R.pick(blocks)}`],
      [3, ` ${R.pick(lines)}\n`],
      [1, `\n${R.pick(blocks)}\n`],
      [1, `\n\n`],
    ]);
  }
  // where a line break is not allowed (before `=>`): spaces and one-line block comments
  function sameLine() {
    if (!R.p(level)) return R.p(0.3) ? ' ' : '';
    return ` ${R.pick(blocks.filter((b) => !b.includes('\n')))} `;
  }
  // between statements: blank lines, line comments, doc blocks
  function between() {
    if (!R.p(level)) return R.choose([[6, '\n'], [3, '\n\n'], [1, '\n\n\n']]);
    const parts = [];
    for (let n = R.between(1, 3); n > 0; n--) {
      parts.push(R.choose([[4, R.pick(lines)], [3, R.pick(blocks)], [2, ''], [1, `${R.pick(blocks)} ${R.pick(lines)}`]]));
    }
    return `\n${R.p(0.4) ? '\n' : ''}${parts.join('\n')}\n`;
  }
  // after a statement on the same line
  function trailing() {
    if (!R.p(level * 0.6)) return '';
    return R.choose([[3, ` ${R.pick(lines)}`], [2, ` ${R.pick(blocks)}`]]);
  }
  // inside a JSX tag, between attributes: comments are allowed in braces only as children,
  // but block and line comments are allowed between attributes by Babel's JSX tokenizer
  function jsxAttr() {
    if (!R.p(level * 0.5)) return R.choose([[6, ' '], [2, '\n  '], [1, '\n\n  ']]);
    return R.choose([[3, ` ${R.pick(blocks)} `], [2, ` ${R.pick(lines)}\n  `]]);
  }
  return { inner, sameLine, between, trailing, jsxAttr };
}

// ---------------------------------------------------------------------------------- options

const BOOL_OPTIONS = [
  'dev', 'debug', 'test', 'enableInlinedConditionalMerge', 'enableMinifiedKeys', 'enableDevClassNames',
  'enableDebugDataProp', 'enableFontSizePxToRem', 'enableLegacyValueFlipping', 'enableLogicalStylesPolyfill',
  'enableLTRRTLComments', 'enableMediaQueryOrder', 'treeshakeCompensation', 'rewriteAliases',
];

const INVALID = {
  dev: ['yes', 1, null],
  debug: ['no', 0],
  test: [1, 'true'],
  classNamePrefix: [3, false, ''],
  styleResolution: ['bogus', 1, 'application_order'],
  importSources: ['@stylexjs/stylex', [3], [{ from: 'x' }]],
  runtimeInjection: [5, { from: 'x' }],
  sxPropName: [true, 5, ''],
  propertyValidationMode: ['loud', 1],
  unstable_moduleResolution: [{ type: 'bogus' }, 'commonJS', { type: 'commonJS', rootDir: 5 }],
  aliases: [3, 'x', { '@a/*': 5 }],
  env: ['x', 3, [1, 2]],
  enableMinifiedKeys: ['true', 1],
  treeshakeCompensation: ['no'],
  enableMediaQueryOrder: [2],
  fooBar: [1],
};

function makeOptions(R, ctx) {
  const o = {};
  const tags = ctx.tags;
  ctx.resolution = R.choose([[5, 'commonJS'], [2, 'commonJS-noroot'], [2, 'haste'], [1, 'crossFile'], [1, 'none'], [1, 'custom']]);
  ctx.themeExt = R.p(0.1) ? '.theme' : '.stylex';
  const ext = ctx.themeExt === '.stylex' ? {} : { themeFileExtension: ctx.themeExt };
  if (ctx.resolution === 'commonJS') o.unstable_moduleResolution = { type: 'commonJS', rootDir: '$ROOT', ...ext };
  if (ctx.resolution === 'commonJS-noroot') o.unstable_moduleResolution = { type: 'commonJS', ...ext };
  if (ctx.resolution === 'haste') o.unstable_moduleResolution = { type: 'haste', ...ext };
  if (ctx.resolution === 'crossFile') o.unstable_moduleResolution = { type: 'experimental_crossFileParsing', rootDir: '$ROOT', ...ext };
  if (ctx.resolution === 'custom') o.unstable_moduleResolution = { type: 'custom', ...ext, $custom: true };
  tags.push(`res:${ctx.resolution}`);
  if (ctx.themeExt !== '.stylex') tags.push('res:themeExt');

  for (const k of BOOL_OPTIONS) if (R.p(0.12)) o[k] = R.p(0.6);
  if (R.p(0.2)) o.classNamePrefix = R.pick(['x', 'app-', 'S', '_']);
  if (R.p(0.2)) o.styleResolution = R.pick(['application-order', 'property-specificity', 'legacy-expand-shorthands']);
  if (R.p(0.15)) o.runtimeInjection = R.pick([true, false, '@stylexjs/stylex/lib/stylex-inject', { from: './inject', as: 'inject' }]);
  if (R.p(0.12)) o.propertyValidationMode = R.pick(['throw', 'warn', 'silent']);
  if (R.p(0.1)) {
    o.env = { brand: 'tomato', size: 4, nested: { tone: 'dark' } };
    ctx.hasEnv = true;
  }
  if (R.p(0.25)) {
    ctx.sx = R.choose([[3, 'sx'], [2, 'css'], [1, false]]);
    o.sxPropName = ctx.sx;
  } else ctx.sx = 'sx';
  tags.push(`opt:sx=${ctx.sx}`);
  // import sources: the default, a custom package name, or a named source
  ctx.source = R.choose([[7, { kind: 'default', from: '@stylexjs/stylex' }], [1, { kind: 'name', from: '@acme/styles' }], [1, { kind: 'named', from: 'react-strict-dom', as: 'css' }], [1, { kind: 'bare', from: 'stylex' }]]);
  if (ctx.source.kind === 'name') o.importSources = ['@acme/styles'];
  if (ctx.source.kind === 'named') o.importSources = [{ from: 'react-strict-dom', as: 'css' }];
  if (ctx.source.kind === 'bare') o.importSources = R.p(0.5) ? ['stylex'] : ['stylex', '@stylexjs/stylex'];
  if (ctx.source.kind !== 'default') tags.push(`import:${ctx.source.kind}`);
  ctx.useAlias = (ctx.resolution === 'commonJS' || ctx.resolution === 'crossFile' || ctx.resolution === 'commonJS-noroot') && R.p(0.2);
  if (ctx.useAlias) {
    o.aliases = R.p(0.5) ? { '@tokens/*': ['$ROOT/src/theme/*'] } : { '@tokens/*': '$ROOT/src/theme/*' };
    tags.push('res:alias');
  }
  // invalid values
  if (R.p(0.12)) {
    for (const k of R.some(Object.keys(INVALID), 2)) {
      o[k] = R.pick(INVALID[k]);
      tags.push(`opt:invalid:${k}`);
    }
  }
  return o;
}

// ---------------------------------------------------------------------------------- values

const COLORS = ['red', 'blue', '#0af', 'rgb(1 2 3)', 'oklch(0.7 0.1 200)', 'transparent', 'currentColor', 'var(--x)'];
const LENGTHS = [0, 4, 8, 12.5, -2, '1rem', '50%', 'calc(100% - 8px)', 'auto', '0px', '1.5em'];
const PROPS = [
  ['color', 'color'], ['backgroundColor', 'color'], ['borderColor', 'color'], ['padding', 'len'], ['margin', 'len'],
  ['marginInlineStart', 'len'], ['paddingBlock', 'len'], ['width', 'len'], ['height', 'len'], ['gap', 'len'],
  ['fontSize', 'font'], ['lineHeight', 'num'], ['opacity', 'num'], ['zIndex', 'int'], ['display', 'display'],
  ['flexDirection', 'flexdir'], ['borderRadius', 'len'], ['transform', 'transform'], ['textAlign', 'align'],
  ['insetInlineEnd', 'len'], ['float', 'float'], ['borderWidth', 'len'], ['boxShadow', 'shadow'],
];
const KIND_VALUES = {
  color: COLORS,
  len: LENGTHS,
  font: [12, 16, '14px', '1.25rem', 'larger'],
  num: [0, 0.5, 1, 1.25],
  int: [0, 1, 10, -1],
  display: ['flex', 'grid', 'none', 'block', 'inline-flex'],
  flexdir: ['row', 'column'],
  transform: ['none', 'rotate(45deg)', 'translateX(10px) scale(1.1)'],
  align: ['start', 'end', 'left', 'right', 'center'],
  float: ['left', 'right', 'inline-start'],
  shadow: ['none', '0 1px 2px rgb(0 0 0 / 0.2)'],
};
const PSEUDOS = [':hover', ':focus-visible', ':active', '::placeholder', ':first-child'];
const MEDIA = ['@media (min-width: 800px)', '@media (prefers-color-scheme: dark)', '@supports (display: grid)', '@container (min-width: 400px)', '@media (max-width: 600px) and (orientation: portrait)'];

function lit(R, v) {
  return typeof v === 'number' ? String(v) : R.p(0.7) ? sq(v) : str(v);
}

// A value expression for a CSS property, decorated with the program's syntax.
function value(R, ctx, prop, kind, depth) {
  const G = ctx.gaps;
  const base = () => {
    const opts = [[10, () => lit(R, R.pick(KIND_VALUES[kind]))]];
    if (ctx.localConsts.length && kind !== 'display') opts.push([2, () => R.pick(ctx.localConsts).name]);
    if (ctx.tokensUsed && (kind === 'color' || kind === 'len')) opts.push([3, () => `${ctx.tokensName}.${kind === 'color' ? 'primary' : 'gap'}`]);
    if (ctx.constsImported && kind === 'len') opts.push([2, () => `${ctx.constsName}.space`]);
    if (kind === 'len') opts.push([2, () => `\`\${${R.pick([4, 8, '"1"'])}}px\``]);
    // values from the env option (stylex.env), present or missing
    if (ctx.hasEnv || R.p(0.02)) {
      opts.push([2, () => (kind === 'color' ? `${ctx.api('env')}.brand` : kind === 'len' ? `${ctx.api('env')}.size` : `${ctx.api('env')}.${R.pick(['brand', 'missing', 'nested.tone'])}`)]);
      ctx.tags.push('api:env');
    }
    if (depth === 0) opts.push([1, () => 'null']);
    if (depth === 0 && R.p(0.5)) opts.push([1, () => `${ctx.api('firstThatWorks')}(${lit(R, R.pick(KIND_VALUES[kind]))}, ${lit(R, R.pick(KIND_VALUES[kind]))})`]);
    return R.choose(opts)();
  };
  let v = base();
  // casts and annotations
  if (ctx.hermes && R.p(0.08)) {
    v = `(${v} as ${R.pick(['any', 'string', 'number', 'const'])})`;
    ctx.tags.push('hermes:as');
  } else if (ctx.syntax === 'flow' && R.p(0.12)) {
    v = `(${v}${G.inner()}: ${R.pick(['any', 'string', 'number', 'mixed', '$FlowFixMe'])})`;
    ctx.tags.push('flow:cast');
  } else if ((ctx.syntax === 'ts' || ctx.syntax === 'tsx') && R.p(0.12)) {
    v = R.choose([
      [3, `${v} as const`],
      [2, `(${v} as any)`],
      [2, `(${v}) satisfies unknown`],
      [1, `(${v} as unknown as string)`],
    ]);
    ctx.tags.push('ts:cast');
  }
  // conditional object
  if (depth < 2 && R.p(depth === 0 ? 0.25 : 0.1)) {
    const entries = [`default:${G.inner()}${v}`];
    for (const c of R.some([...PSEUDOS, ...MEDIA], 2)) entries.push(`${str(c)}:${G.inner()}${value(R, ctx, prop, kind, depth + 1)}`);
    // `when` with the default marker (no marker argument), which needs no import of a marker
    if (!ctx.markerImported && R.p(0.06)) {
      entries.push(`[${ctx.api('when')}.${R.pick(['ancestor', 'descendant', 'siblingAfter'])}(${sq(R.pick([':hover', ':focus-visible', ':has(> img)']))})]: ${lit(R, R.pick(KIND_VALUES[kind]))}`);
      ctx.tags.push('api:whenDefault');
    }
    if (ctx.markerImported && R.p(0.25)) {
      entries.push(`[${ctx.api('when')}.${R.pick(['ancestor', 'descendant', 'siblingBefore', 'anySibling'])}(${sq(':hover')}${R.p(0.5) ? `, ${ctx.markerName}` : ''})]: ${lit(R, R.pick(KIND_VALUES[kind]))}`);
      ctx.tags.push('api:when');
    }
    if (ctx.constsImported && R.p(0.3)) entries.push(`[${ctx.constsName}.wide]: ${lit(R, R.pick(KIND_VALUES[kind]))}`);
    v = `{${G.inner()}${entries.join(`,${G.inner()}`)}${R.p(0.3) ? ',' : ''}${G.inner()}}`;
  }
  return v;
}

function namespace(R, ctx) {
  const G = ctx.gaps;
  const parts = [];
  for (const [prop, kind] of R.some(PROPS, 4)) {
    parts.push(`${G.inner()}${propKey(R, prop)}${G.inner()}:${G.inner()}${value(R, ctx, prop, kind, 0)}`);
  }
  if (R.p(0.12)) parts.push(`${G.inner()}${str(PSEUDOS[0])}: { ${propKey(R, 'color')}: ${lit(R, R.pick(COLORS))} }`);
  if (ctx.keyframesName && R.p(0.4)) parts.push(`animationName: ${ctx.keyframesName}`);
  return `{${parts.join(',')}${R.p(0.3) ? ',' : ''}${G.inner()}}`;
}

function dynamicNamespace(R, ctx) {
  const G = ctx.gaps;
  const flowTs = ctx.syntax !== 'js';
  const p = R.pick(['w', 'size', 'c']);
  const ann = flowTs && R.p(0.6) ? `: ${R.pick(['number', 'string', 'number | string'])}` : '';
  const generic = flowTs && R.p(0.08) ? (ctx.syntax === 'tsx' ? '<T,>' : '<T>') : '';
  const ret = flowTs && R.p(0.1) ? `: ${ctx.syntax === 'flow' ? '{...}' : 'object'}` : '';
  if (generic) ctx.tags.push('dyn:generic');
  const params = R.p(0.2) ? `(${p}${ann}, ${p}2${ann})` : `(${p}${ann})`;
  const body = `({${G.inner()}width:${G.inner()}${p}${R.p(0.3) ? `, color: ${lit(R, R.pick(COLORS))}` : ''}${G.inner()}})`;
  ctx.tags.push('dyn');
  return `${generic}${params}${ret}${G.sameLine()}=>${G.inner()}${body}`;
}

// ---------------------------------------------------------------------------------- api naming

function makeApi(R, ctx) {
  const used = new Set();
  const form = ctx.source.kind === 'named' ? 'named-as' : R.choose([[5, 'ns'], [2, 'default'], [3, 'named'], [1, 'require'], [1, 'ns-renamed']]);
  ctx.importForm = form;
  ctx.tags.push(`form:${form}`);
  const nsName = form === 'ns-renamed' ? R.pick(['sx', 'S', '$x']) : 'stylex';
  const renamed = {};
  ctx.api = (name) => {
    used.add(name);
    const G = ctx.gaps;
    if (form === 'named-as') return `${ctx.source.as}${R.p(0.1) ? G.inner() : ''}.${name}`;
    if (form === 'named') {
      if (!renamed[name]) renamed[name] = R.p(0.2) ? `${name}_` : name;
      return renamed[name];
    }
    return `${nsName}${R.p(0.15) ? G.inner() : ''}.${R.p(0.1) ? G.inner() : ''}${name}`;
  };
  ctx.importLine = () => {
    const from = ctx.source.from;
    const q = R.p(0.7) ? sq(from) : str(from);
    if (form === 'named-as') return `import { ${ctx.source.as} } from ${q};`;
    if (form === 'named') {
      const names = [...used].sort().map((n) => (renamed[n] && renamed[n] !== n ? `${n} as ${renamed[n]}` : n));
      if (!names.length) names.push('create');
      const typeSpec = ctx.syntax === 'flow' && R.p(0.3) ? ', type StyleXStyles' : ctx.syntax !== 'js' && ctx.syntax !== 'flow' && R.p(0.3) ? ', type StyleXStyles' : '';
      return `import {${ctx.gaps.inner()}${names.join(`,${ctx.gaps.inner()}`)}${typeSpec}${ctx.gaps.inner()}} from ${q};`;
    }
    if (form === 'default') return `import ${nsName} from ${q};`;
    if (form === 'require') return `const ${nsName} = require(${q});`;
    return `import * as ${nsName} from ${q};`;
  };
}

// ---------------------------------------------------------------------------------- files

function fileExt(ctx, jsx) {
  if (ctx.syntax === 'ts') return '.ts';
  if (ctx.syntax === 'tsx') return jsx ? '.tsx' : '.ts';
  return jsx && ctx.syntax === 'js' && ctx.R.p(0.5) ? '.jsx' : '.js';
}

// The theme files: tokens (defineVars, a marker), consts (defineConsts), a theme (createTheme).
function themeFiles(R, ctx) {
  const files = [];
  const G = ctx.gaps;
  // a theme package in node_modules, imported by its package name
  ctx.themePackage = !ctx.useAlias && (ctx.resolution === 'commonJS' || ctx.resolution === 'crossFile') && R.p(0.15);
  const dir = ctx.themePackage ? 'node_modules/@acme/theme' : ctx.useAlias ? 'src/theme' : R.p(0.7) ? 'src' : 'src/theme';
  if (ctx.themePackage) {
    files.push({ path: `${dir}/package.json`, code: `{"name": "@acme/theme", "version": "1.0.0"${R.p(0.5) ? ', "main": "index.js"' : ''}}\n`, compile: false });
    ctx.tags.push('res:package');
  }
  const tokExt = ctx.syntax === 'ts' || ctx.syntax === 'tsx' ? '.ts' : '.js';
  const header = (s) => {
    const parts = [];
    if (s === 'flow' && R.p(0.6)) parts.push(R.pick(['// @flow', '/** @flow strict */', '/* @flow */']));
    return parts.length ? `${parts.join('\n')}\n` : '';
  };
  const apiFile = (names) => {
    // theme files import StyleX on their own, by namespace
    const from = ctx.source.from;
    if (ctx.source.kind === 'named') return { line: `import { ${ctx.source.as} } from ${sq(from)};`, api: (n) => `${ctx.source.as}.${n}` };
    if (R.p(0.3)) return { line: `import { ${names.join(', ')} } from ${sq(from)};`, api: (n) => n };
    return { line: `import * as stylex from ${sq(from)};`, api: (n) => `stylex.${n}` };
  };
  // where the entry imports a theme file from
  const importPathFor = (fileBase) => {
    const entryDir = ctx.entryDir;
    if (ctx.resolution === 'haste') return fileBase;
    if (ctx.useAlias) return `@tokens/${fileBase}`;
    if (ctx.themePackage) return `@acme/theme/${fileBase}${tokExt}`;
    let rel = relative(entryDir, dir);
    rel = rel ? `${rel}/${fileBase}` : `./${fileBase}`;
    if (!rel.startsWith('.')) rel = `./${rel}`;
    return R.p(0.2) ? `${rel}${tokExt}` : rel;
  };

  if (ctx.wantTokens) {
    const a = apiFile(['defineVars', 'defineMarker', 'types']);
    const base = `tokens${ctx.themeExt}`;
    // typed vars (stylex.types.*) give @property rules
    const typed = R.p(0.2);
    if (typed) ctx.tags.push('theme:typed');
    const color = R.p(0.3) ? `{ default: 'red', '@media (prefers-color-scheme: dark)': 'pink' }` : sq(R.pick(COLORS));
    const entries = [
      `primary:${G.inner()}${typed ? `${a.api('types')}.color(${G.inner()}${color})` : color}`,
      `gap: ${typed ? `${a.api('types')}.length(${sq(R.pick(['8px', '1rem', '4px']))})` : sq(R.pick(['8px', '1rem', '4px']))}`,
      `${R.p(0.2) ? str('--raw-name') : 'surface'}: ${sq('white')}`,
    ];
    let code = `${header(ctx.syntax)}${a.line}${G.between()}export const tokens${ctx.syntax === 'flow' && R.p(0.2) ? ': $FlowFixMe' : ''} = ${a.api('defineVars')}(${G.inner()}{${G.inner()}${entries.join(`,${G.inner()}`)}${G.inner()}}${G.inner()});${G.trailing()}\n`;
    if (ctx.wantMarker) code += `${G.between()}export const cardMarker = ${a.api('defineMarker')}();\n`;
    if (R.p(0.2)) code += `${G.between()}export const tokens2 = ${a.api('defineVars')}({ accent: ${sq('gold')} });\n`;
    files.push({ path: `${dir}/${base}${tokExt}`, code, compile: true });
    // a namespace import reads the vars as `T.tokens`
    if (!ctx.wantMarker && R.p(0.05)) {
      ctx.imports.push(`import * as T from ${sq(importPathFor(base))};`);
      ctx.tokensName = 'T.tokens';
      ctx.tags.push('theme:namespaceImport');
    } else {
      ctx.imports.push(`import { tokens${ctx.wantMarker ? ', cardMarker' : ''} } from ${sq(importPathFor(base))};`);
      ctx.tokensName = 'tokens';
    }
    ctx.tokensUsed = true;
    if (ctx.wantMarker) {
      ctx.markerImported = true;
      ctx.markerName = 'cardMarker';
    }
  }
  if (ctx.wantConsts) {
    const a = apiFile(['defineConsts']);
    const base = R.p(0.3) ? `consts${ctx.themeExt}.const` : `consts${ctx.themeExt}`;
    const code = `${header(ctx.syntax)}${a.line}${G.between()}export const consts = ${a.api('defineConsts')}({${G.inner()}space: ${sq('12px')},${G.inner()}wide: ${sq('@media (min-width: 1200px)')},${G.inner()}z: 3${G.inner()}});\n`;
    files.push({ path: `${dir}/${base}${tokExt}`, code, compile: true });
    ctx.imports.push(`import { consts } from ${sq(importPathFor(base))};`);
    ctx.constsImported = true;
    ctx.constsName = 'consts';
  }
  if (ctx.wantTheme && ctx.wantTokens) {
    const a = apiFile(['createTheme']);
    // the theme lives next to the tokens, or in the entry itself
    if (R.p(0.6)) {
      const tokRel = ctx.resolution === 'haste' ? `tokens${ctx.themeExt}` : ctx.useAlias ? `@tokens/tokens${ctx.themeExt}` : `./tokens${ctx.themeExt}`;
      const code = `${header(ctx.syntax)}${a.line}\nimport { tokens } from ${sq(tokRel)};${G.between()}export const dark = ${a.api('createTheme')}(${G.inner()}tokens,${G.inner()}{ primary: ${sq('black')}${R.p(0.5) ? `, gap: ${sq('2px')}` : ''} });\n`;
      files.push({ path: `${dir}/themes${tokExt}`, code, compile: true });
      const p = importPathFor('themes').replace(/\.stylex|\.theme/, '');
      ctx.imports.push(`import { dark } from ${sq(ctx.resolution === 'haste' ? 'themes' : p)};`);
      ctx.themeName = 'dark';
      ctx.tags.push('theme:file');
    } else {
      ctx.localThemes.push(`const dark = ${ctx.api('createTheme')}(${G.inner()}${ctx.tokensName}, { primary: ${sq('black')} });`);
      ctx.themeName = 'dark';
      ctx.tags.push('theme:local');
    }
  }
  // a package with its own package.json (commonJS canonical paths use the package name)
  if (ctx.wantTokens && R.p(0.15)) files.push({ path: `${dir}/package.json`, code: `{"name": ${str(R.pick(['@app/theme', 'theme', 'ü-theme']))}}\n`, compile: false });
  return files;
}

function relative(from, to) {
  const a = from.split('/').filter(Boolean);
  const b = to.split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const up = a.slice(i).map(() => '..');
  return [...up, ...b.slice(i)].join('/');
}

// ---------------------------------------------------------------------------------- uses

function styleArg(R, ctx, depth = 0) {
  const G = ctx.gaps;
  const ref = () => {
    const c = R.pick(ctx.creates);
    const ns = R.pick(c.namespaces);
    if (ns.dynamic) return `${IDENT_RE.test(ns.name) ? `${c.name}.${ns.name}` : `${c.name}[${sq(ns.name)}]`}(${R.pick(['10', 'size', "'4px'", 'props.w'])})`;
    return IDENT_RE.test(ns.name) && R.p(0.85) ? `${c.name}.${ns.name}` : `${c.name}[${sq(ns.name)}]`;
  };
  const opts = [
    [10, ref],
    [3, () => `active && ${ref()}`],
    [2, () => `active ? ${ref()} : ${ref()}`],
    [1, () => `!active || ${ref()}`],
    [1, () => R.pick(['null', 'false', 'undefined'])],
    [1, () => 'props.style'],
    [1, () => `${ref()}${G.inner()}`],
  ];
  if (depth < 1) opts.push([2, () => `[${styleArg(R, ctx, depth + 1)}, ${styleArg(R, ctx, depth + 1)}]`]);
  if (depth === 0) opts.push([1, () => `${ctx.api('defaultMarker')}()`]);
  if (ctx.markerImported && depth === 0) opts.push([1, () => ctx.markerName]);
  if (ctx.themeName && depth === 0) opts.push([2, () => (R.p(0.5) ? ctx.themeName : `isDark && ${ctx.themeName}`)]);
  if (ctx.hermes && R.p(0.05)) return R.p(0.5) ? `(${ref()} as any)` : `${ref()} as any`;
  if (ctx.syntax === 'flow' && R.p(0.05)) return `(${ref()}: any)`;
  if ((ctx.syntax === 'ts' || ctx.syntax === 'tsx') && R.p(0.05)) return `${ref()} as any`;
  return R.choose(opts)();
}

function styleArgs(R, ctx) {
  const G = ctx.gaps;
  const n = R.choose([[1, 0], [6, 1], [3, 2], [1, 3]]);
  const list = Array.from({ length: n }, () => `${G.inner()}${styleArg(R, ctx)}`);
  return `${list.join(',')}${n && R.p(0.15) ? ',' : ''}${G.inner()}`;
}

function jsxElement(R, ctx, depth = 0) {
  const G = ctx.gaps;
  const tag = R.choose([[6, 'div'], [2, 'span'], [2, 'Button'], [1, 'motion.div'], [1, 'svg:rect'], [1, 'Foo.Bar']]);
  const attrs = [];
  const n = R.between(1, 4);
  for (let k = 0; k < n; k++) {
    attrs.push(
      R.choose([
        [6, () => `{${R.p(ctx.commentLevel) ? `${R.pick(['/* c */ ', '/** doc */', '/*#__PURE__*/ '])}` : ''}...${ctx.api('props')}(${styleArgs(R, ctx)})${R.p(ctx.commentLevel * 0.5) ? ' /* after */' : ''}}`],
        [1, () => `{...${ctx.api('attrs')}(${styleArgs(R, ctx)})}`],
        [ctx.sx === false ? 1 : 5, () => `${ctx.sx || 'sx'}={${R.p(0.3) ? `[${styleArgs(R, ctx)}]` : styleArg(R, ctx)}}`],
        [2, () => R.pick(['className="card"', 'id="main"', 'key="k"', 'data-x="1"', 'aria-label="label"', 'disabled', 'tabIndex={0}'])],
        [1, () => 'style={{ color: "red" }}'],
        [1, () => '{...rest}'],
        [1, () => `{...(${ctx.api('props')}(${styleArg(R, ctx)}))}`],
        [1, () => 'onClick={() => {}}'],
        [1, () => `{...(active ? ${ctx.api('props')}(${styleArg(R, ctx)}) : {})}`],
        [1, () => `{...(active && ${ctx.api('props')}(${styleArg(R, ctx)}))}`],
        [1, () => `className={${ctx.api('props')}(${styleArg(R, ctx)}).className}`],
        [ctx.sx === false ? 0 : 1, () => `${ctx.sx || 'sx'}={${R.pick(['null', 'undefined', '"str"', '[]', '{}'])}}`],
      ])(),
    );
  }
  const open = `<${tag}${attrs.map((a) => `${G.jsxAttr()}${a}`).join('')}`;
  if (depth < 2 && R.p(0.35)) {
    const kids = [];
    for (let k = R.between(1, 2); k > 0; k--) {
      kids.push(R.choose([[3, () => jsxElement(R, ctx, depth + 1)], [1, () => 'text'], [1, () => '{label}'], [1, () => '{/* child comment */}'], [1, () => `{active && ${jsxElement(R, ctx, depth + 1)}}`], [1, () => `{[1, 2].map((k) => ${jsxElement(R, ctx, depth + 1).replace(/^<([\w.:]+)/, '<$1 key={k}')})}`]])());
    }
    return `${open}>\n${kids.map((x) => `  ${x}`).join('\n')}\n</${tag}>`;
  }
  return `${open}${R.p(0.3) ? ' ' : ''}/>`;
}

// ---------------------------------------------------------------------------------- program

function generate(seed, index) {
  const R = makeRandom(seed, index);
  // hermes: Flow parsed by hermes-parser (babel-plugin-syntax-hermes-parser), with component and
  // hook syntax and `as` casts. Generated like Flow otherwise.
  const picked = R.choose([[3, 'flow'], [2, 'hermes'], [2, 'js'], [2, 'tsx'], [1, 'ts']]);
  const syntax = picked === 'hermes' ? 'flow' : picked;
  const ctx = {
    R,
    syntax,
    hermes: picked === 'hermes',
    tags: [`syntax:${picked}`],
    commentLevel: R.choose([[2, 0], [3, 0.15], [3, 0.4], [1, 0.8]]),
    localConsts: [],
    localThemes: [],
    imports: [],
    creates: [],
  };
  ctx.gaps = makeGaps(R, ctx);
  const G = ctx.gaps;
  ctx.tags.push(`comments:${ctx.commentLevel}`);
  const options = makeOptions(R, ctx);
  makeApi(R, ctx);
  const jsx = syntax !== 'ts';
  ctx.entryDir = R.p(0.6) ? 'src' : 'src/components';
  const entry = `${ctx.entryDir}/${R.pick(['App', 'Card', 'page', 'Comp'])}${fileExt(ctx, jsx)}`;

  // which cross-file pieces
  ctx.wantTokens = R.p(0.45);
  ctx.wantMarker = ctx.wantTokens && R.p(0.3);
  ctx.wantConsts = R.p(0.2);
  ctx.wantTheme = ctx.wantTokens && R.p(0.4);
  const files = themeFiles(R, ctx);

  const body = [];
  // local constants with types
  for (let k = R.between(0, 2); k > 0; k--) {
    const name = `C${ctx.localConsts.length}`;
    const v = R.p(0.5) ? sq(R.pick(COLORS)) : String(R.pick([4, 8, 16]));
    let decl = `const ${name} = ${v};`;
    if (syntax === 'flow' && R.p(0.5)) decl = R.p(0.5) ? `const ${name}: ${v.startsWith("'") ? 'string' : 'number'} = ${v};` : `const ${name} = (${v}: ${v.startsWith("'") ? 'string' : 'number'});`;
    if ((syntax === 'ts' || syntax === 'tsx') && R.p(0.5)) decl = R.p(0.5) ? `const ${name} = ${v} as const;` : `const ${name}: ${v.startsWith("'") ? 'string' : 'number'} = ${v};`;
    ctx.localConsts.push({ name });
    body.push(decl);
  }
  if ((syntax === 'ts' || syntax === 'tsx') && R.p(0.3)) {
    body.push(`const PALETTE = { main: ${sq('teal')}, alt: ${sq('navy')} } as const;`);
    ctx.localConsts.push({ name: 'PALETTE.main' });
    ctx.tags.push('ts:asConstObject');
  }
  // type declarations that sit between StyleX statements
  if (syntax === 'flow' && R.p(0.4)) body.push(R.pick(['type Props = { active?: boolean, size?: number };', 'export type Size = "sm" | "lg";', 'opaque type Token = string;', 'declare var __DEV__: boolean;', '/*:: type Hidden = number; */', 'declare export function f(): void;', 'export opaque type Id: string = string;']));
  if ((syntax === 'ts' || syntax === 'tsx') && R.p(0.4)) body.push(R.pick(['type Props = { active?: boolean; size?: number };', 'interface Theme { primary: string }', 'export type Size = "sm" | "lg";', 'declare const __DEV__: boolean;', 'enum Mode { A = "a" }', 'namespace NS { export const x = 1; }', 'abstract class Base { abstract f(): void }']));
  if (syntax === 'flow' && R.p(0.15)) ctx.imports.push(R.pick(["import typeof TheType from './types';", "import type { StyleXStyles } from '@stylexjs/stylex';", "import { type Foo, typeof Bar } from './types';"]));
  if ((syntax === 'ts' || syntax === 'tsx') && R.p(0.15)) ctx.imports.push(R.pick(["import type { StyleXStyles } from '@stylexjs/stylex';", "import { type Foo } from './types';", "import type * as T from './types';"]));
  // keyframes
  if (R.p(0.2)) {
    ctx.keyframesName = 'fade';
    body.push(`const fade = ${ctx.api('keyframes')}({${G.inner()}from: { opacity: 0 },${G.inner()}to: { opacity: 1 }${G.inner()}});`);
  }
  body.push(...ctx.localThemes);

  // creates
  const createsStart = body.length;
  const nCreates = R.choose([[5, 1], [3, 2], [1, 3]]);
  let exportedDefault = false;
  for (let k = 0; k < nCreates; k++) {
    const name = k ? `styles${k}` : 'styles';
    const namespaces = [];
    const nsNames = R.some(['root', 'active', 'title', 'dyn', 'a', 'b', 'my-ns', '0'], 3);
    const parts = nsNames.map((nsName) => {
      const dynamic = nsName === 'dyn' || R.p(0.08);
      namespaces.push({ name: nsName, dynamic });
      return `${G.inner()}${propKey(R, nsName)}${G.inner()}:${G.inner()}${dynamic ? dynamicNamespace(R, ctx) : namespace(R, ctx)}`;
    });
    const typeArgs = (syntax === 'ts' || syntax === 'tsx') && R.p(0.05) ? '<any>' : '';
    if (typeArgs) ctx.tags.push('ts:typeArgs');
    let call = `${ctx.api('create')}${typeArgs}${G.inner()}(${G.inner()}{${parts.join(',')}${R.p(0.4) ? ',' : ''}${G.inner()}}${G.inner()})`;
    // wrappers
    if (syntax === 'flow' && R.p(0.08)) (call = `(${call}: any)`), ctx.tags.push('flow:castCreate');
    else if ((syntax === 'ts' || syntax === 'tsx') && R.p(0.08)) (call = R.pick([`${call} as const`, `(${call}) satisfies object`])), ctx.tags.push('ts:castCreate');
    else if (R.p(0.05)) (call = `(${call})`), ctx.tags.push('create:paren');
    const ann = syntax === 'flow' && R.p(0.1) ? ': $FlowFixMe' : (syntax === 'ts' || syntax === 'tsx') && R.p(0.1) ? ': any' : '';
    const form = R.choose([[6, 'const'], [3, 'export const'], [1, 'let'], [exportedDefault || k > 0 ? 0 : 1, 'export default']]);
    if (form === 'export default') {
      exportedDefault = true;
      body.push(`const ${name}${ann} = ${call};${G.trailing()}`, `export default ${name};`);
    } else body.push(`${form} ${name}${ann}${G.inner()}=${G.inner()}${call};${G.trailing()}`);
    ctx.tags.push(`create:${form}`);
    ctx.creates.push({ name, namespaces });
    // a reference from a type only (gone once a type-stripping plugin has run)
    if (syntax !== 'js' && R.p(0.08)) {
      const plain = namespaces.filter((n) => /^[A-Za-z_$][\w$]*$/.test(n.name) && !['default', 'class', 'new'].includes(n.name));
      const target = R.p(0.5) && plain.length ? `${name}.${R.pick(plain).name}` : name;
      body.push(`${R.p(0.3) ? 'export ' : ''}type ${name}Ref${k} = { s: typeof ${target} };`);
      ctx.tags.push('create:type-ref');
    }
  }
  // an unused create, alone on its line
  if (R.p(0.03)) {
    body.push(`${ctx.api('create')}({ unused: { color: 'red' } });`);
    ctx.tags.push('create:unused');
  }

  // Flow and TS statements a component body may hold that read differently without types:
  // call type arguments (`f<T>(x)` is also `f < T > x`), and in hermes files annotated catch
  // parameters and a parenthesized JSX element as a member object.
  const bodyExtras = () => {
    const out = [];
    // a hook call, which Fast Refresh signs from its source
    if (R.p(0.15)) out.push('  const [n0, setN0] = useState(0);');
    if (syntax === 'js') {
      if (out.length) ctx.tags.push('body:hook');
      return out.length ? out.join('\n') + '\n' : '';
    }
    if (R.p(0.15)) out.push(syntax === 'flow' ? '  const [v0, setV0] = useState<?string>(null);' : '  const [v0, setV0] = useState<string | null>(null);');
    if (R.p(0.08)) out.push('  const m0 = new Map<string, number>();');
    if (ctx.hermes && R.p(0.08)) out.push('  try {\n    f0();\n  } catch (e: mixed) {\n    g0(e);\n  }');
    if (ctx.hermes && R.p(0.02)) out.push('  const t0 = (<b>x</b>).type;');
    if (out.length) ctx.tags.push('body:typed-extras');
    return out.length ? out.join('\n') + '\n' : '';
  };
  const createsEnd = body.length;

  // uses
  const fnParams = syntax === 'flow' ? '{ active, isDark, size, label, ...rest }: Props' : syntax === 'ts' || syntax === 'tsx' ? '{ active, isDark, size, label, ...rest }: any' : '{ active, isDark, size, label, ...rest }';
  if (syntax === 'flow' && !body.some((b) => b.startsWith('type Props'))) body.unshift('type Props = any;');
  if (jsx) {
    const comps = R.between(1, 2);
    if (R.p(0.4)) body.push(`function Button(props${syntax === 'js' ? '' : ': any'}) { return <button {...props} />; }`);
    for (let k = 0; k < comps; k++) {
      const els = Array.from({ length: R.between(1, 3) }, () => jsxElement(R, ctx));
      const props = `props${syntax === 'js' ? '' : ': any'}`;
      const ret = els.length > 1 ? `<>\n    ${els.join('\n    ')}\n  </>` : els[0];
      if (ctx.hermes && R.p(0.6)) {
        // component syntax: the props are parameters
        const params = R.pick(['active?: boolean, isDark?: boolean, size?: number, label?: string, ...rest: Props', 'active: boolean = false, isDark?: boolean, size: number = 4, label?: string', '...props: Props']);
        const pre = (params.startsWith('...') ? '  const { active, isDark, size, label, ...rest } = props;\n' : params.includes('...rest') ? '' : '  const rest = {};\n') + bodyExtras();
        body.push(`${R.p(0.7) ? 'export ' : ''}component Comp${k}(${params}) ${R.p(0.2) ? 'renders Foo ' : ''}{\n${pre}  return (\n    ${ret}\n  );\n}`);
        ctx.tags.push('hermes:component');
        continue;
      }
      if (R.p(0.1)) {
        // a class component, with a class field
        const field = syntax === 'js' ? '  state = { on: false };' : syntax === 'flow' ? '  state: { on: boolean } = { on: false };' : '  state: { on: boolean } = { on: false };';
        body.push(`export class CompC${k} extends React.Component${syntax === 'js' ? '' : '<any>'} {\n${field}\n  static displayName = 'CompC${k}';\n  render()${syntax !== 'js' && R.p(0.3) ? ': React.Node' : ''} {\n    const props = this.props;\n    const { active, isDark, size, label, ...rest } = props;\n    return (\n      ${ret}\n    );\n  }\n}`);
        ctx.tags.push('class-component');
        continue;
      }
      const head = R.choose([[4, `export function Comp${k}(${props})`], [2, `export const Comp${k} = (${props})${syntax !== 'js' && R.p(0.2) ? ': React.Node' : ''} =>`], [1, `function Comp${k}(${props})`]]);
      const pre = `  const { active, isDark, size, label, ...rest } = props;\n` + bodyExtras();
      if (head.endsWith('=>')) body.push(`${head} {\n${pre}  return (\n    ${ret}\n  );\n};`);
      else body.push(`${head} {\n${pre}  return (\n    ${ret}\n  );\n}`);
    }
  } else {
    body.push(`export function useStyles(${fnParams}) {\n  const props = { style: null, w: size };\n  return ${ctx.api('props')}(${styleArgs(R, ctx)});\n}`);
  }
  if (ctx.hermes && R.p(0.3)) {
    body.push(`${R.p(0.5) ? 'export ' : ''}hook useStyles(active: boolean, isDark?: boolean, size?: number) {\n  const props = { style: null, w: size };\n  return ${ctx.api('props')}(${styleArgs(R, ctx)});\n}`);
    ctx.tags.push('hermes:hook');
  }
  const top = R.p(0.2);
  if (top) body.push(`export const top = ${ctx.api(R.p(0.8) ? 'props' : 'attrs')}(${styleArg(R, ctx).replace(/active|isDark|props\.\w+|size/g, 'true')});`);
  if (R.p(0.15)) body.push(`export { ${ctx.creates[0].name} as ${R.pick(['named', 'S'])} };`);
  // the creates after the components that use them (debug source lines after lowered components)
  if (jsx && !top && R.p(0.15)) {
    body.push(...body.splice(createsStart, createsEnd - createsStart));
    ctx.tags.push('create:after-uses');
  }

  // header, imports, body
  const head = [];
  if (syntax === 'flow' && R.p(0.7)) head.push(R.pick(['// @flow', '/**\n * @flow strict\n * @format\n */', '/* @flow */']));
  if (R.p(0.15)) head.push(R.pick(["'use strict';", "'use client';", '"use server";']));
  if (jsx && R.p(0.3)) head.push(R.pick(["import * as React from 'react';", "import React from 'react';", "import type { Node } from 'react';"].filter((l) => syntax === 'flow' || !l.includes('type'))));
  const imports = [ctx.importLine(), ...ctx.imports];
  if (R.p(0.2)) imports.reverse();
  let code = head.map((h) => `${h}${G.between()}`).join('');
  code += imports.map((l) => `${l}${G.trailing()}`).join(R.p(0.5) ? '\n' : G.between());
  code += G.between();
  code += body.join(G.between());
  code += R.p(0.8) ? '\n' : '';

  files.unshift({ path: entry, code, compile: true });
  // Babel plugins and presets that run with StyleX in an app's build (Next.js, babel-loader)
  let pipeline;
  // FUZZ3_PIPELINE_SHARE (0 to 1) changes how often, for runs aimed at plugin interplay
  const share = process.env.FUZZ3_PIPELINE_SHARE ? Number(process.env.FUZZ3_PIPELINE_SHARE) : 0.3;
  if (R.p(share)) {
    const plugins = [];
    if (jsx && R.p(0.6)) plugins.push(['@babel/plugin-transform-react-jsx', { runtime: R.pick(['automatic', 'classic']) }]);
    if ((syntax === 'ts' || syntax === 'tsx') && R.p(0.7)) plugins.push(['@babel/plugin-transform-typescript', { isTSX: syntax === 'tsx', onlyRemoveTypeImports: R.p(0.3) }]);
    if (syntax === 'flow' && R.p(0.6)) plugins.push(['@babel/plugin-transform-flow-strip-types', {}]);
    if (R.p(0.3)) plugins.push(['@babel/plugin-transform-object-rest-spread', {}]);
    if (R.p(0.2)) plugins.push(['@babel/plugin-transform-modules-commonjs', {}]);
    if (jsx && R.p(0.05)) plugins.push(['babel-plugin-react-compiler', {}]);
    if (jsx && R.p(0.04)) plugins.push(['@babel/plugin-transform-react-jsx-development', {}]);
    if (R.p(0.06)) plugins.push(['@babel/plugin-transform-class-properties', {}]);
    // plugins that read node positions: Fast Refresh signatures, coverage, JSX source
    if (jsx && R.p(0.05)) plugins.push(['react-refresh/babel', { skipEnvCheck: true }]);
    if (R.p(0.03)) plugins.push(['babel-plugin-istanbul', { cwd: '/', exclude: [], useInlineSourceMaps: false }]);
    if (jsx && R.p(0.03)) plugins.push(['@babel/plugin-transform-react-jsx-source', {}]);
    const presets = R.p(0.05) ? [['@babel/preset-env', { targets: 'defaults' }]] : [];
    // the preset forms apps configure instead of the plugins
    if ((syntax === 'ts' || syntax === 'tsx') && R.p(0.15)) presets.push(['@babel/preset-typescript', { isTSX: syntax === 'tsx', allExtensions: true }]);
    if (syntax === 'flow' && R.p(0.1)) presets.push(['@babel/preset-flow', {}]);
    if (jsx && R.p(0.1)) presets.push(['@babel/preset-react', { runtime: R.pick(['automatic', 'classic']), development: R.p(0.3) }]);
    // Next.js's preset (preset-env, preset-react, preset-typescript and its own plugins)
    if (syntax !== 'flow' && R.p(0.06)) presets.push(['next/babel', {}]);
    if (plugins.length || presets.length) {
      pipeline = { plugins, presets, stylexAt: R.p(0.8) ? 0 : plugins.length };
      ctx.tags.push('pipeline', ...plugins.map((x) => `pipeline:${x[0].replace(/^.*\//, '')}`));
    }
  }
  // Babel's sourceType: 'unambiguous' (a file without import/export is a script) now and then
  const sourceType = R.p(0.1) ? 'unambiguous' : undefined;
  if (sourceType) ctx.tags.push('sourceType:unambiguous');
  return { syntax: picked, entry, files, options, tags: ctx.tags, ...(pipeline ? { pipeline } : {}), ...(sourceType ? { sourceType } : {}) };
}

module.exports = { generate, relative };
