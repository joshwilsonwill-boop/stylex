// Where the imports StyleX adds land next to helpers other plugins in the same Babel pass add
// (rest spread's `_objectWithoutProperties`, the classic JSX transform's `_extends`). Babel's
// StyleX unshifts the sx import at the first sx prop and the injection import (marked for
// block hoisting) when it compiles the first style. Only Babel runs plugins, so the
// transformSync form runs through the package's Babel plugin here too.

const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const SM = process.env.STYLEX_MAIN || path.resolve(ROOT, '../../..');
const babel = require(require.resolve('@babel/core', { paths: [SM] }));
const real = require(path.join(SM, 'packages/@stylexjs/babel-plugin/lib/index.js'));
const oxsBabel = require(path.join(path.dirname(require.resolve(process.env.OXS || path.join(ROOT, 'js/index.js'))), 'babel.js'));
const rest = require.resolve('@babel/plugin-transform-object-rest-spread', { paths: [SM] });
const jsx = require.resolve('@babel/plugin-transform-react-jsx', { paths: [SM] });

function run(which, code, options, others, stylexAt = 0) {
  const plugin = which === 'babel' ? real.default ?? real : oxsBabel;
  try {
    return babel.transformSync(code, {
      filename: '/app/src/a.js',
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: ['jsx', 'flow'] },
      plugins: [...others.slice(0, stylexAt), [plugin, options], ...others.slice(stylexAt)],
    }).code;
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const S = "import * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {color: 'red'}});\n";
const programs = {
  'sx-after-rest': ['export const C = (p) => { const {...r} = p; return <div sx={styles.a} />; };', { sxPropName: 'sx' }, [rest]],
  'sx-before-rest': ['export const C = (p) => <div sx={styles.a}>{((q) => { const {...r} = q; return r; })(p)}</div>;', { sxPropName: 'sx' }, [rest]],
  'sx-with-classic-jsx': ['export const C = (p) => <div {...p} sx={styles.a} />;', { sxPropName: 'sx' }, [[jsx, { runtime: 'classic' }]]],
  'inject-after-rest': [S + 'export const C = (p) => { const {...r} = p; return stylex.props(styles.a); };', { runtimeInjection: true }, [rest]],
  'inject-before-rest': [S + 'export function f(p) { const {...r} = p; return r; }', { runtimeInjection: true }, [rest]],
  'inject-and-sx': [S + 'export const C = (p) => { const {...r} = p; return <div sx={styles.a} />; };', { runtimeInjection: true, sxPropName: 'sx' }, [rest]],
};

// A conditional sx value folds to an indexed object; StyleX after the classic JSX transform,
// with a component's own props() spread before the sx element.
programs['sx-conditional-automatic-jsx-rest'] = [
  "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport function C({x}) { return <><div sx={x ? styles.a : styles.b} /></>; }".replace(/^/, "import {create} from '@stylexjs/stylex';\n").replace('stylex.create', 'create'),
  { sxPropName: 'sx' },
  [[jsx, { runtime: 'automatic' }], rest],
];
programs['sx-after-classic-jsx-with-component-spread'] = [
  "import { props } from '@stylexjs/stylex';\nexport function C() { return <><Foo.Bar {...props()} key=\"k\" /><div sx={[]} /></>; }",
  { sxPropName: 'sx' },
  [[jsx, { runtime: 'classic' }]],
  1,
];
const cases = {};
for (const [name, [code, options, others, at]] of Object.entries(programs)) {
  cases[name] = (_compile, { which }) => run(which, code, options, others, at);
}
module.exports = cases;
