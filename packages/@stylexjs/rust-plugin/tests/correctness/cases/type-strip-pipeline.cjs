// A type-stripping plugin in the same Babel pass (preset-typescript, flow-strip-types, as in
// Next.js and babel-loader builds) removes `as`, `satisfies`, `!` and Flow casts as the
// traversal enters them. Babel's StyleX folds props() at Program exit, after they are gone, and
// compiles create() calls as it enters them (their arguments keep the wrappers). Only Babel
// runs plugins, so the transformSync form runs through the package's Babel plugin here too.

const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const SM = process.env.STYLEX_MAIN || path.resolve(ROOT, '../../..');
const babel = require(require.resolve('@babel/core', { paths: [SM] }));
const real = require(path.join(SM, 'packages/@stylexjs/babel-plugin/lib/index.js'));
const oxsBabel = require(path.join(path.dirname(require.resolve(process.env.OXS || path.join(ROOT, 'js/index.js'))), 'babel.js'));
const ts = require.resolve('@babel/plugin-transform-typescript', { paths: [SM] });
const flow = require.resolve('@babel/plugin-transform-flow-strip-types', { paths: [SM] });

const H = "import * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\n";

function run(which, code, kind, stylexFirst = true) {
  const plugin = which === 'babel' ? real.default ?? real : oxsBabel;
  const strip = kind === 'ts' ? [ts, { isTSX: false }] : kind === 'tsonly' ? [ts, { isTSX: true, onlyRemoveTypeImports: true }] : [flow];
  if (kind === 'tsonly') kind = 'ts';
  const plugins = stylexFirst ? [[plugin, {}], strip] : [strip, [plugin, {}]];
  try {
    const r = babel.transformSync(code.startsWith('import ') ? code : H + code, {
      filename: kind === 'ts' ? '/app/src/a.ts' : '/app/src/a.js',
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: kind === 'ts' ? ['typescript', 'jsx'] : ['flow', 'jsx'] },
      plugins: plugins.map((pl) => (pl[0] === ts ? [ts, { ...pl[1], isTSX: true }] : pl)),
    });
    return r.code;
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.[jt]s: /, '') };
  }
}

const programs = {
  'ts-as-any': ['ts', 'export const x = stylex.props(styles.a as any);'],
  'ts-satisfies': ['ts', 'export const x = stylex.props(styles.a satisfies unknown);'],
  'ts-non-null': ['ts', 'export const x = stylex.props(styles.a!, styles.b);'],
  'ts-array-element': ['ts', 'export const x = stylex.props([styles.a as any, styles.b]);'],
  'ts-conditional': ['ts', 'export function f(c: boolean) { return stylex.props(c ? (styles.a as any) : styles.b); }'],
  'ts-create-as-const': ['ts', "export const t = stylex.create({c: {color: 'green'}}) as const;"],
  'ts-value-inside-create': ['ts', "export const t = stylex.create({c: {color: 'green' as const}});"],
  'ts-stylex-after': ['ts', 'export const x = stylex.props(styles.a as any);', false],
  'flow-cast': ['flow', 'export const x = stylex.props((styles.a: any));'],
  // A type-only StyleX import is gone when Babel adds the sx import, so it is named `stylex`.
  'flow-type-import-with-sx': ['flow', "import type { StyleXStyles } from '@stylexjs/stylex';\nexport const C = (p: {s: StyleXStyles}) => <div sx={p.s} />;"],
  'flow-type-specifiers-with-sx': ['flow', "import { type StyleXStyles } from '@stylexjs/stylex';\nexport const C = (p: {s: StyleXStyles}) => <div sx={p.s} />;"],
  'ts-type-import-with-sx': ['ts', "import type { StyleXStyles } from '@stylexjs/stylex';\nexport const C = (p: {s: StyleXStyles}) => <div sx={p.s} />;"],
  // `import { type A } from 'm'` stays as `import 'm'` with onlyRemoveTypeImports.
  'ts-type-specifier-only-remove-type-imports': ['tsonly', "import { type Foo } from './types';\nexport const x = stylex.props(styles.a as any);"],
  // Names in types keep a style object whole, unless a stripping plugin removes the types first.
  'ts-typeof-in-types': ['ts', 'function g(x: boolean): typeof styles.a { return styles.a; }\ntype T = typeof styles;\nexport const p = stylex.props(styles.b);\nexport const q = stylex.props(g(true));'],
  'flow-typeof-in-types': ['flow', '// @flow\nfunction g(x: boolean): typeof styles.a { return styles.a; }\nexport const p = stylex.props(styles.b);\nexport const q = stylex.props(g(true));'],
  'ts-typeof-stylex-after': ['ts', 'function g(x: boolean): typeof styles.a { return styles.a; }\nexport const p = stylex.props(styles.b);\nexport const q = stylex.props(g(true));', false],
  // TypeScript drops an import nothing references before StyleX adds its own for sx.
  'ts-unused-stylex-import-with-sx': ['ts', "import * as stylex from 'stylex';\nexport function C() { return <span sx={undefined}></span>; }"],
  'ts-unused-stylex-import-with-bailed-sx': ['ts', "import * as stylex from 'stylex';\nexport function C(p: any) { return <span sx={p.s}></span>; }"],
  'ts-used-stylex-import-with-sx': ['ts', "import * as stylex from 'stylex';\nconst s = stylex.create({a: {color: 'red'}});\nexport function C() { return <span sx={s.a}></span>; }"],
  'flow-type-import-stylex-after': ['flow', "import type { StyleXStyles } from '@stylexjs/stylex';\nexport const C = (p: {s: StyleXStyles}) => <div sx={p.s} />;", false],
  'flow-cast-array': ['flow', 'export const x = stylex.props([(styles.a: any), styles.b]);'],
};

const cases = {};
for (const [name, [kind, code, first]] of Object.entries(programs)) {
  cases[name] = (_compile, { which }) => run(which, code, kind, first !== false);
}
module.exports = cases;
