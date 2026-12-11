#!/usr/bin/env node
'use strict';
// js/babel.js gives the same result as @stylexjs/babel-plugin when later plugins share its
// pass, as in Next.js (next/babel). Babel's plugin folds props at Program exit, after the JSX
// transform, and TypeScript's import elision sees the source's references at Program enter.
//   node js/test/babel-pipeline.cjs     (from any directory)
const assert = require('node:assert');
const path = require('node:path');

const pluginRoot = path.resolve(__dirname, '../../../../../packages/@stylexjs/babel-plugin');
const req = (m) => require(require.resolve(m, { paths: [pluginRoot] }));
const babel = req('@babel/core');
const realMod = require(path.join(pluginRoot, 'lib/index.js'));
const real = realMod.default ?? realMod;
const adapter = require('../babel.js');

const jsx = `import * as stylex from "@stylexjs/stylex";
const styles = stylex.create({ a: { color: "red" }, b: { padding: 1 } });
export function C({ x }) {
  return <div {...stylex.props(styles.a)} id="q"><span sx={styles.b}>hi</span><i sx={null} />
    <p {...{ title: "t" }} {...stylex.props(x && styles.a)} /></div>;
}`;
const tokens = `import * as stylex from '@stylexjs/stylex';
import { vars } from './vars.stylex';
export const marker = stylex.defineMarker();
const styles = stylex.create({ a: { color: vars.c } });
export const p = stylex.props(styles.a);`;

function run(plugin, code, filename, plugins) {
  return babel.transformSync(code, {
    babelrc: false,
    configFile: false,
    filename,
    parserOpts: { plugins: filename.endsWith('.ts') ? ['typescript'] : ['jsx'] },
    plugins: [[plugin, { unstable_moduleResolution: { type: 'haste' } }], ...plugins],
  }).code;
}

const cases = [
  ['alone', jsx, '/app/c.js', []],
  ['jsx + object spread', jsx, '/app/c.js', [[req('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }], req('@babel/plugin-transform-object-rest-spread')]],
  ['typescript import elision', tokens, '/app/t.stylex.ts', [req('@babel/plugin-transform-typescript')]],
];
for (const [name, code, filename, plugins] of cases) {
  assert.strictEqual(run(adapter, code, filename, plugins), run(real, code, filename, plugins), name);
}

// Option diagnostics are logged for every file, also when the file then throws (fuzz3: an
// invalid option and a create() Babel rejects printed nothing).
function logged(plugin, code) {
  const lines = [];
  const saved = [console.error, console.warn];
  console.error = console.warn = (...a) => lines.push(a.map(String).join(' '));
  let error = null;
  try {
    babel.transformSync(code, { babelrc: false, configFile: false, filename: '/app/w.js', plugins: [[plugin, { dev: 1, styleResolution: 'x' }]] });
  } catch (e) {
    error = String(e.message).split('\n')[0];
  } finally {
    [console.error, console.warn] = saved;
  }
  return { lines, error };
}
const warnCases = [
  ['file that throws', "import * as stylex from '@stylexjs/stylex';\nstylex.create();\n"],
  ['file that compiles', "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({ a: { color: 'red' } });\n"],
];
for (const [name, code] of warnCases) {
  const a = logged(real, code);
  assert.ok(a.lines.length > 0, `Babel logs option errors (${name})`);
  assert.deepStrictEqual(logged(adapter, code), a, `option errors: ${name}`);
}
console.log(`ok ${cases.length + warnCases.length} cases`);

// With babel-plugin-syntax-hermes-parser (a parserOverride), a Flow file with component syntax
// and explicit call type arguments (`useState<?string>(null)`) compiles: Babel parses it as
// Flow throughout, so reading the compiled text back must too.
{
  const hermes = req('babel-plugin-syntax-hermes-parser');
  const code = "/**\n * @flow strict\n */\nimport stylex from '@stylexjs/stylex';\nconst styles = stylex.create({ a: { color: 'red' } });\ncomponent C() {\n  const [a, b] = useState<?string>(null);\n  return <div {...stylex.props(styles.a)} />;\n}\n";
  const run2 = (plugin) => babel.transformSync(code, { babelrc: false, configFile: false, filename: '/app/h.js', plugins: [hermes, [plugin, {}]] }).code;
  assert.strictEqual(run2(adapter), run2(real), 'hermes component with call type arguments');
  // flow-strip-types in the pass adds its own `flow` parser plugin, without `all`
  const strip = req('@babel/plugin-transform-flow-strip-types');
  const run3 = (plugin) => babel.transformSync(code, { babelrc: false, configFile: false, filename: '/app/h.js', plugins: [hermes, [plugin, {}], strip] }).code;
  assert.strictEqual(run3(adapter), run3(real), 'hermes component with call type arguments, flow-strip-types');
}
console.log('ok hermes call type arguments');

// An annotated catch parameter (hermes-parser reads it, Babel's Flow plugin does not).
{
  const hermes = req('babel-plugin-syntax-hermes-parser');
  const strip = req('@babel/plugin-transform-flow-strip-types');
  const code = "/**\n * @flow\n */\nimport stylex from '@stylexjs/stylex';\nconst styles = stylex.create({ a: { color: 'red' } });\ncomponent C() {\n  try {\n    f();\n  } catch (e: mixed) {\n    g(e);\n  }\n  return <div {...stylex.props(styles.a)} />;\n}\n";
  const run4 = (plugin) => babel.transformSync(code, { babelrc: false, configFile: false, filename: '/app/c.js', plugins: [hermes, [plugin, {}], strip] }).code;
  assert.strictEqual(run4(adapter), run4(real), 'hermes annotated catch parameter');
}
console.log('ok hermes annotated catch parameter');

// The same with flow-strip-types, which drops the @flow comment, and call type arguments.
{
  const hermes = req('babel-plugin-syntax-hermes-parser');
  const strip = req('@babel/plugin-transform-flow-strip-types');
  const code = "/**\n * @flow\n */\nimport stylex from '@stylexjs/stylex';\nconst styles = stylex.create({ a: { color: 'red' } });\ncomponent C() {\n  const [a, b] = useState<?string>(null);\n  try {\n    f();\n  } catch (e: mixed) {\n    g(e);\n  }\n  return <div {...stylex.props(styles.a)} />;\n}\n";
  const run5 = (plugin) => babel.transformSync(code, { babelrc: false, configFile: false, filename: '/app/c.js', plugins: [hermes, [plugin, {}], strip] }).code;
  assert.strictEqual(run5(adapter), run5(real), 'hermes annotated catch parameter and call type arguments, flow-strip-types');
}
console.log('ok hermes annotated catch parameter, call type arguments');

// Call type arguments that also read as comparisons (`f<T>(x)` is `f < T > x` in plain
// JavaScript) stay type arguments when the compiled text is read back.
{
  const hermes = req('babel-plugin-syntax-hermes-parser');
  const strip = req('@babel/plugin-transform-flow-strip-types');
  const code = "/**\n * @flow\n */\nimport stylex from '@stylexjs/stylex';\nconst styles = stylex.create({ a: { color: 'red' } });\ncomponent C() {\n  const [a, b] = useState<string>(x);\n  return <div {...stylex.props(styles.a)} />;\n}\n";
  const jsx = req('@babel/plugin-transform-react-jsx');
  for (const plugins of [[strip, [jsx, { runtime: 'automatic' }]], [strip], []]) {
    const run6 = (plugin) => babel.transformSync(code, { babelrc: false, configFile: false, filename: '/app/c.js', plugins: [hermes, [plugin, {}], ...plugins] }).code;
    assert.strictEqual(run6(adapter), run6(real), `hermes call type arguments read as comparisons (${plugins.length} more)`);
  }
}
console.log('ok hermes call type arguments that read as comparisons');

// A Flow file (the flow parser plugin, an @flow comment first) whose compiled text gains an import
// above that comment (sx): call type arguments stay type arguments when it is read back.
{
  const code = "// @flow\nexport function C() {\n  const [a, b] = useState<string>(x);\n  const m = new Map<string, number>();\n  return <span sx={[]} />;\n}\n";
  const run7 = (plugin) => babel.transformSync(code, { babelrc: false, configFile: false, filename: '/app/f.js', parserOpts: { plugins: ['jsx', 'flow'] }, plugins: [[plugin, {}]] }).code;
  assert.strictEqual(run7(adapter), run7(real), '@flow file with call type arguments and an added import');
}
console.log('ok @flow call type arguments with an added import');
