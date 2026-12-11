// Source maps through the Babel adapter match Babel's own: replacement nodes print without a
// location (no marks), and marks at token ends, comments and each line of a comment trace to
// the same place in the file. An identifier the compiler copies into its replacement (`!!x` of
// a conditional) maps like the source node Babel reuses there. Only Babel builds these
// maps, so the transformSync form runs through the package's Babel plugin too.

const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const SM = process.env.STYLEX_MAIN || path.resolve(ROOT, '../../..');
const babel = require(require.resolve('@babel/core', { paths: [SM] }));
const real = require(path.join(SM, 'packages/@stylexjs/babel-plugin/lib/index.js'));
const oxsBabel = require(path.join(path.dirname(require.resolve(process.env.OXS || path.join(ROOT, 'js/index.js'))), 'babel.js'));

function mappings(which, code, options = {}, presets = []) {
  const plugin = which === 'babel' ? real.default ?? real : oxsBabel;
  const r = babel.transformSync(code, { filename: '/app/src/a.js', babelrc: false, configFile: false, sourceMaps: true, parserOpts: { plugins: ['jsx', /^\s*type /m.test(code) ? 'typescript' : 'flow'] }, presets, plugins: [[plugin, options]] });
  return { code: r.code, mappings: r.map.mappings };
}

const H = "import * as stylex from '@stylexjs/stylex';\n";
const programs = {
  'number-test-and-optional-key': H + "const styles = stylex.create({a: {color: 'red'}});\ntype P = {\n  big?: boolean;\n};\nexport const f = (volume: number) => stylex.props(volume === 11 && styles.a);\n",
  'jsx-lines': H + "const styles = stylex.create({a: {color: 'red'}, b: {padding: 4}});\nexport function C() {\n  return (\n    <div {...stylex.props(styles.a)}>\n      <span {...stylex.props(styles.b)} />\n    </div>\n  );\n}\n",
  'conditional-test-expression': H + "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport const f = (color) => stylex.props(color === 'pink' && styles.a, color === 'blue' && styles.b);\n",
  'license-header': "/**\n * Copyright\n *\n * License text.\n */\n" + H + "const styles = stylex.create({a: {color: 'red'}});\nexport const p = stylex.props(styles.a);\n",
  'conditional-props': H + "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport const f = (x) => stylex.props(x ? styles.a : styles.b);\n",
  'line-comments': H + "// first\nconst styles = stylex.create({a: {color: 'red'}}); // after\n/* block */ export const p = stylex.props(styles.a);\n",
  'props-after-export': H + "export const a = 1;\nconst styles = stylex.create({ x: { color: 'red' } });\nexport const p = stylex.props(styles.x);\n",
  'props-in-function': H + "const styles = stylex.create({a: {color: 'red'}, b: {padding: 4}});\nexport function f() {\n  return stylex.props(styles.a, styles.b);\n}\n",
  'keyframes': H + "const fade = stylex.keyframes({from: {opacity: 0}, to: {opacity: 1}});\nexport const styles = stylex.create({a: {animationName: fade}});\n",
};

const cases = {};
for (const [name, code] of Object.entries(programs)) cases[name] = (_c, { which }) => mappings(which, code, { sxPropName: 'sx' });
// With other plugins in the pass: the JSX transform builds properties from the attributes'
// locations.
const need = (n) => require.resolve(n, { paths: [SM] });
cases['jsx-transform-pipeline'] = (_c, { which }) => mappings(which, H + "const styles = stylex.create({a: {color: 'red'}});\nexport function C({svgRef, go}) {\n  return (\n    <svg\n      ref={svgRef}\n      {...stylex.props(styles.a)}\n      onMouseDown={go}\n    />\n  );\n}\n", {}, [[need('@babel/preset-react'), { runtime: 'automatic' }]]);
module.exports = cases;
