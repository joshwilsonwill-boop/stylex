// An error another plugin in the same Babel pass raises points at the file's line, as with
// Babel's own AST, though the adapter's nodes come from the compiled text (whose lines move
// with injected rules and removed declarations). Only Babel runs plugins, so the
// transformSync form runs through the package's Babel plugin here too.

const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const SM = process.env.STYLEX_MAIN || path.resolve(ROOT, '../../..');
const babel = require(require.resolve('@babel/core', { paths: [SM] }));
const real = require(path.join(SM, 'packages/@stylexjs/babel-plugin/lib/index.js'));
const oxsBabel = require(path.join(path.dirname(require.resolve(process.env.OXS || path.join(ROOT, 'js/index.js'))), 'babel.js'));
const jsx = require.resolve('@babel/plugin-transform-react-jsx', { paths: [SM] });

function run(which, code, stylexFirst) {
  const plugin = [which === 'babel' ? real.default ?? real : oxsBabel, { runtimeInjection: true }];
  const other = [jsx, { runtime: 'automatic' }];
  try {
    babel.transformSync(code, {
      filename: '/app/src/a.js',
      babelrc: false,
      configFile: false,
      highlightCode: false,
      parserOpts: { plugins: ['jsx', 'flow'] },
      plugins: stylexFirst ? [plugin, other] : [other, plugin],
    });
    return 'compiled';
  } catch (e) {
    const m = String(e.message).replace(/\u001b\[[0-9;]*m/g, '');
    return { message: m.split('\n')[0].replace(/^.*?a\.js: /, ''), line: Number((/^> +(\d+) \|/m.exec(m) || [])[1]) || null };
  }
}

const H = "import * as stylex from '@stylexjs/stylex';\n";
const programs = {
  'namespace-tag-after-create': H + "const styles = stylex.create({a: {color: 'red', padding: 4}, b: {margin: 0}});\nexport const C = () => <svg:rect {...stylex.props(styles.a)} />;\n",
  'namespace-tag-after-removed-create': H + "const styles = stylex.create({\n  a: {color: 'red'},\n});\n// note\nexport const C = () => <div {...stylex.props(styles.a)}><svg:rect /></div>;\n",
  'namespace-tag-before-create': H + "export const C = () => <svg:rect />;\nconst styles = stylex.create({a: {color: 'red'}});\nexport const s = styles;\n",
};

const cases = {};
for (const [name, code] of Object.entries(programs)) {
  cases[`${name}-stylex-first`] = (_compile, { which }) => run(which, code, true);
  cases[`${name}-stylex-second`] = (_compile, { which }) => run(which, code, false);
}
module.exports = cases;
