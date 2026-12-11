// What Babel's plugin adds at Program exit (props() folds, the declarations a bailed props()
// call hoists) comes after the other plugins' visitors in the pass: next/babel's block scoping
// keeps a hoisted `const _temp`, and property literals leave a folded `class:` key alone.
// Only Babel runs these presets, so the transformSync form runs through the package's Babel
// plugin too.

const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const SM = process.env.STYLEX_MAIN || path.resolve(ROOT, '../../..');
const need = (n) => require.resolve(n, { paths: [SM, path.join(SM, 'examples/example-nextjs')] });
const babel = require(need('@babel/core'));
const real = require(path.join(SM, 'packages/@stylexjs/babel-plugin/lib/index.js'));
const oxsBabel = require(path.join(path.dirname(require.resolve(process.env.OXS || path.join(ROOT, 'js/index.js'))), 'babel.js'));

function run(which, code, presets, plugins = []) {
  const plugin = which === 'babel' ? real.default ?? real : oxsBabel;
  try {
    return babel.transformSync(code, { filename: '/app/src/a.tsx', babelrc: false, configFile: false, presets, plugins: [[plugin, {}], ...plugins] }).code;
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.tsx?: /, '') };
  }
}

const H = 'import * as stylex from "@stylexjs/stylex";\nconst styles = stylex.create({ a: { color: "red" } });\n';
module.exports = {
  'next-babel-hoisted-const': (_c, { which }) => run(which, H + 'export function C(props: any) {\n  return <div {...stylex.props(props.s, stylex.defaultMarker())} />;\n}\n', [[need('next/babel'), {}]]),
  'block-scoping-hoisted-const': (_c, { which }) => run(which, H + 'export const f = (s) => stylex.props(s, stylex.defaultMarker());\n', [], [need('@babel/plugin-transform-block-scoping')]),
  'property-literals-folded-class': (_c, { which }) => run(which, H + 'export const a = stylex.attrs(styles.a);\n', [], [need('@babel/plugin-transform-property-literals')]),
};
// The other plugins meet the file's own casts where the compiler copied them: preset-env names
// the temporary of `a[b as K] ?? 1` without looking inside the cast.
module.exports['typescript-cast-temp-name'] = (_c, { which }) => run(which, 'import * as stylex from "@stylexjs/stylex";\nexport const s = stylex.create({ a: { color: "red" } });\nexport function f(hit: any, t: string) {\n  return hit.h[t as keyof typeof hit.h] ?? 1;\n}\n', [[need('@babel/preset-typescript'), { isTSX: true, allExtensions: true }], [need('@babel/preset-env'), { targets: 'ie 11' }]]);
// A hoisted declaration added at exit has no location, so no blank line opens between it and a
// comment above.
module.exports['exit-hoist-after-header-comment'] = (_c, { which }) => run(which, '/**\n * License.\n */\n\nimport * as stylex from "@stylexjs/stylex";\nexport function H(p: any) {\n  return <h1 {...stylex.props(p.s, stylex.defaultMarker())} />;\n}\n', [[need('@babel/preset-env'), { targets: 'defaults' }], [need('@babel/preset-react'), { runtime: 'automatic' }], [need('@babel/preset-typescript'), { isTSX: true, allExtensions: true }]]);
// The added injection import holds no location and none of the comments after it: with the
// CommonJS transform, a file header lands right above the next statement, as in Babel.
module.exports['injection-header-commonjs'] = (_c, { which }) => {
  const plugin = which === 'babel' ? real.default ?? real : oxsBabel;
  const code = '/**\n * header\n */\n\nimport * as stylex from "@stylexjs/stylex";\n\nexport default function C() {\n  return stylex.props(styles.a);\n}\n\nconst styles = stylex.create({ a: { color: "red" } });\n';
  return babel.transformSync(code, { filename: '/app/src/a.js', babelrc: false, configFile: false, plugins: [[plugin, { runtimeInjection: true }], need('@babel/plugin-transform-modules-commonjs')] }).code;
};
// The destructuring transform clones `const {a} = stylex.props(...)`'s call without positions
// before Babel's props() runs, so a styles object read before its declaration evaluates there
// and its null keys go.
module.exports['destructured-props-before-declaration'] = (_c, { which }) => run(which, 'import * as stylex from "@stylexjs/stylex";\nexport function C({ xstyle }) {\n  const { className } = stylex.props(styles.figure, xstyle);\n  return className;\n}\nconst styles = stylex.create({\n  figure: {\n    marginTop: {},\n    overflow: "hidden",\n  },\n});\n', [], [need('@babel/plugin-transform-destructuring')]);
// The arrow functions transform turns dynamic styles into function expressions before Babel's
// props() runs, and its evaluate cannot read those, so a namespace it reads keeps its nulls.
module.exports['arrow-transform-dynamic-namespace-nulls'] = (_c, { which }) => run(which, 'import * as stylex from "@stylexjs/stylex";\nconst styles = stylex.create({\n  a: { overflow: "hidden" },\n  dyn: (w) => ({ width: w }),\n});\nexport const f = (x, w) => stylex.props(styles.a, x, styles.dyn(w));\n', [], [need('@babel/plugin-transform-arrow-functions')]);
// A type-only import the TypeScript plugin removes took the comments after it with it in
// Babel's file, which its removal hands to the next statement: no blank line opens before them.
module.exports['removed-type-import-before-comment'] = (_c, { which }) => run(which, "import * as stylex from '@stylexjs/stylex';\nimport { x } from './x';\nimport type { T } from './t';\n\n// note\nconst N = 2;\nexport const f = (v: T) => [x, N, stylex.props(styles.a)];\nconst styles = stylex.create({a: {color: 'red'}});\n", [[need('@babel/preset-typescript'), { isTSX: true, allExtensions: true }]]);
// The other plugins meet the props() call Babel's plugin leaves until Program exit: preset-env
// names the temporary of `stylex.props(...).className ?? ''` after it.
module.exports['fold-temp-name'] = (_c, { which }) => run(which, 'import * as stylex from "@stylexjs/stylex";\nconst styles = stylex.create({ a: { color: "red" } });\nexport const f = () => stylex.props(styles.a).className ?? "";\n', [[need('@babel/preset-env'), { targets: 'ie 11' }]]);
