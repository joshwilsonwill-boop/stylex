// Plugins that read node positions or source text after StyleX in the same pass: the JSX
// development transforms (`jsxDEV(..., {fileName, lineNumber, columnNumber})`, `__source`),
// react-refresh (hook signatures hash source slices) and istanbul (coverage maps). They see the
// file's positions, as in Babel, though the adapter's nodes come from the compiled text (added
// imports, injected rules, hoisted objects move them). Only Babel runs plugins, so the transformSync form runs through the
// package's Babel plugin here too.

const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const SM = process.env.STYLEX_MAIN || path.resolve(ROOT, '../../..');
const babel = require(require.resolve('@babel/core', { paths: [SM] }));
const real = require(path.join(SM, 'packages/@stylexjs/babel-plugin/lib/index.js'));
const oxsBabel = require(path.join(path.dirname(require.resolve(process.env.OXS || path.join(ROOT, 'js/index.js'))), 'babel.js'));
const need = (n) => require.resolve(n, { paths: [SM] });

function run(which, code, options, plugins, presets = []) {
  const plugin = which === 'babel' ? real.default ?? real : oxsBabel;
  try {
    return babel.transformSync(code, {
      filename: '/app/src/a.js',
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: ['jsx', 'flow'] },
      plugins: [[plugin, options], ...plugins],
      presets,
    }).code;
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const S = "import * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\n";
const dev = [need('@babel/plugin-transform-react-jsx-development')];
const programs = {
  'sx-import-added': ['export function C(p) {\n  return (\n    <span sx={p.style} />\n  );\n}\n', { sxPropName: 'sx' }, dev],
  'runtime-injection': [S + 'export function C({x}) {\n  return <div {...stylex.props(x && styles.a)}>\n    <b {...stylex.props(styles.b)} />\n  </div>;\n}\n', { runtimeInjection: true }, dev],
  'hoisted-object': [S + 'export function C({x}) {\n  return <i {...stylex.props(x, stylex.defaultMarker())}>t</i>;\n}\n', {}, dev],
  'jsx-source-plugin': ['export function C(p) {\n  return <span sx={p.style}><b /></span>;\n}\n', { sxPropName: 'sx' }, [need('@babel/plugin-transform-react-jsx-source')]],
  'own-object-like-source': ['export const o = {fileName: "f", lineNumber: 1, columnNumber: 2};\nexport function C(p) {\n  return <span sx={p.style} />;\n}\n', { sxPropName: 'sx' }, dev],
};

const cases = {};
for (const [name, [code, options, plugins]] of Object.entries(programs)) {
  cases[name] = (_compile, { which }) => run(which, code, options, plugins);
}
const refresh = [[need('react-refresh/babel'), { skipEnvCheck: true }]];
const hooks = "import {useState} from 'react';\nexport function C() {\n  const [a, b] = useState(() => 1);\n  return <div sx={b}>{a}</div>;\n}\n";
cases['react-refresh-signature'] = (_compile, { which }) => run(which, hooks, { sxPropName: 'sx' }, refresh);
cases['react-refresh-signature-injection'] = (_compile, { which }) => run(which, S + hooks.replace('sx={b}', '{...stylex.props(b && styles.a)}'), { runtimeInjection: true }, refresh);
const istanbul = [[need('babel-plugin-istanbul'), { cwd: '/app', exclude: [], useInlineSourceMaps: false }]];
const branches = 'export function C(x) {\n  if (x) {\n    return <div sx={x} />;\n  }\n  return null;\n}\n';
const hashless = (r) => (typeof r === 'string' ? r.replace(/var hash = "[0-9a-f]+"/, 'var hash') : r);
cases['istanbul-coverage-map'] = (_compile, { which }) => hashless(run(which, branches, { sxPropName: 'sx' }, istanbul));
// istanbul instruments at its Program enter. With a create() in the file it then meets
// Babel's uncompiled call, but the adapter's compiled object (DIFFERENCES.md).
cases['istanbul-coverage-map-dynamic'] = (_compile, { which }) => hashless(run(which, branches.replace('sx={x}', 'sx={[x, x && {}]}'), { sxPropName: 'sx' }, istanbul));
cases['preset-react-development'] = (_compile, { which }) =>
  run(which, 'export function C(p) {\n  return <span sx={p.style} />;\n}\n', { sxPropName: 'sx' }, [], [[need('@babel/preset-react'), { development: true, runtime: 'automatic' }]]);
module.exports = cases;
// React Compiler in the pass memoizes props() calls, which Babel folds at Program exit: the
// adapter folds them then too, so the compiler sees the same calls.
const compiler = [[need('babel-plugin-react-compiler'), {}]];
const memo = S + 'export function C({active, label}) {\n  const p = stylex.props(active ? styles.a : styles.b);\n  return <div {...p}><span {...stylex.props(styles.a)}>{label}</span></div>;\n}\n';
module.exports['react-compiler-memo-cache'] = (_compile, { which }) => run(which, memo, {}, compiler);
