#!/usr/bin/env node
'use strict';
// Options that differ only in `classNamePrefix` share a compiler (js/main.js). Whatever order
// option sets come in, each transform gives what a fresh module gives for the same options:
// new prefixes, prefixes with surrogates, other options changing with the prefix, and an
// options object changed in place.
//   node js/test/prefix-cache.cjs
const assert = require('node:assert');
const path = require('node:path');

const JS = path.join(__dirname, '..');
const fresh = () => {
  for (const f of ['index.js', 'main.js', 'options.js']) delete require.cache[path.join(JS, f)];
  return require(path.join(JS, 'index.js'));
};

const code = `import * as stylex from '@stylexjs/stylex';
export const vars = stylex.defineVars({ c: 'red', s: { default: '4px', '@media (min-width: 600px)': '8px' } });
export const s = stylex.create({ r: { color: vars.c, padding: vars.s, margin: 4 } });
`;
const filename = '/app/src/tokens.stylex.js';
const base = { unstable_moduleResolution: { type: 'haste' }, dev: false };

const steps = [
  { ...base, classNamePrefix: 'a' },
  { ...base, classNamePrefix: 'b' },
  { ...base, classNamePrefix: 'a' },
  { ...base, classNamePrefix: 'c', dev: true },
  { ...base, classNamePrefix: 'd' },
  { ...base, classNamePrefix: 'e\uD800' },
  { ...base, classNamePrefix: 'f' },
  { ...base },
  { ...base, classNamePrefix: 'g' },
  { ...base, classNamePrefix: 5 },
  { ...base, classNamePrefix: 'h' },
  { classNamePrefix: 'i', ...base },
  { ...base, classNamePrefix: 'j', enableDebugClassNames: true },
  { ...base, classNamePrefix: 'k' },
];

const shared = fresh();
const run = (mod, o) => {
  try {
    const r = mod.transformSync(code, { ...o, filename });
    return JSON.stringify([r.code, r.metadata, r.errors]);
  } catch (e) {
    return `throws ${e.message}`;
  }
};
const expected = steps.map((o) => run(fresh(), o));
for (let pass = 0; pass < 3; pass++) {
  steps.forEach((o, i) => assert.strictEqual(run(shared, o), expected[i], `pass ${pass} step ${i}`));
  steps.reverse();
  expected.reverse();
}

// One options object changed in place between files.
const opts = { ...base, classNamePrefix: 'm' };
const compiler = shared.createCompiler(opts);
for (const p of ['m', 'n', 'o', 'n']) {
  opts.classNamePrefix = p;
  const r = compiler.transform(code, filename);
  assert.strictEqual(JSON.stringify([r.code, r.metadata, r.errors]), run(fresh(), { ...base, classNamePrefix: p }), `in place ${p}`);
}
console.log('prefix cache: ok');
