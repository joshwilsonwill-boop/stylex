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
