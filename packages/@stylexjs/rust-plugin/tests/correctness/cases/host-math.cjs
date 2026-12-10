// Math functions fold as the running Node computes them, whatever its build: Babel's
// evaluation calls Node's Math. A child process gives Math.asin and Math.cos a value of its own
// at one input outside any probe list, and reports the folded rule. The addon's probe check is
// made to pass, as on a Node whose build only differs on other inputs.

const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../../..');
const SM = process.env.STYLEX_MAIN || path.resolve(ROOT, '../../..');
const OXS = process.env.OXS || path.join(ROOT, 'js/index.js');

const child = (which, expr) => `
const orig = { asin: Math.asin, cos: Math.cos };
Math.asin = (x) => (x === 0.123456789 ? 42 : orig.asin(x));
Math.cos = (x) => (x === 0.987654321 ? -42 : orig.cos(x));
const which = ${JSON.stringify(which)};
const code = "import * as stylex from '@stylexjs/stylex';\\nexport const s = stylex.create({a: {content: String(${expr})}});\\n";
let rules;
if (which === 'babel') {
  const babel = require(require.resolve('@babel/core', { paths: [${JSON.stringify(SM)}] }));
  const plugin = require(${JSON.stringify(path.join(SM, 'packages/@stylexjs/babel-plugin/lib/index.js'))});
  rules = babel.transformSync(code, { filename: '/app/a.js', babelrc: false, configFile: false, plugins: [[plugin.default ?? plugin, {}]] }).metadata.stylex;
} else {
  const addon = require(require('node:path').join(require('node:path').dirname(${JSON.stringify(OXS)}), 'stylex_oxc.node'));
  addon.mathResultsMatch = () => true;
  rules = require(${JSON.stringify(OXS)}).transformSync(code, { filename: '/app/a.js' }).metadata.stylex;
}
process.stdout.write(JSON.stringify(rules.map((r) => r[1].ltr)));
`;

function run(which, expr) {
  const form = which === 'babel' ? 'babel' : 'oxs';
  return JSON.parse(execFileSync(process.execPath, ['-e', child(form, expr)], { encoding: 'utf8', env: { ...process.env, OXS_FOLD_WITH_NODE: '' } }));
}

module.exports = {
  'asin-at-unprobed-input': (_c, { which }) => run(which, 'Math.asin(0.123456789)'),
  'cos-at-unprobed-input': (_c, { which }) => run(which, 'Math.cos(0.987654321)'),
  'asin-elsewhere': (_c, { which }) => run(which, 'Math.asin(0.5)'),
};
