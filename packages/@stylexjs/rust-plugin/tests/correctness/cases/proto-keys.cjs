// `__proto__` keys in evaluated object literals. Babel's evaluator builds each literal with
// `obj[key] = value`, so the key sets the prototype while `Object.prototype`'s setter is on the
// chain, and makes an own key after the chain loses it. Lookups follow the prototype.

const H = "import * as stylex from '@stylexjs/stylex';\n";

function color(compile, expr) {
  try {
    const r = compile(`${H}export const s = stylex.create({a: {color: ${expr}}});\n`);
    return r.metadata.stylex.map((x) => x[1].ltr);
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const exprs = {
  'computed-null-then-literal': "Object.keys({['__proto__']: null, __proto__: 0}).length ? 'red' : 'blue'",
  'literal-null-then-computed': "Object.keys({__proto__: null, ['__proto__']: 0}).length ? 'red' : 'blue'",
  'null-proto-object-as-proto': "Object.keys({['__proto__']: {__proto__: null}, ['__proto__']: null, x: 1}).length === 1 ? 'red' : 'blue'",
  'lookup-through-proto': "({['__proto__']: {x: 1}}).x === 1 ? 'red' : 'blue'",
  'lookup-through-two-protos': "({__proto__: {__proto__: {c: 'red'}}}).c",
  'primitive-proto-ignored': "Object.keys({__proto__: 1, x: 1}).length === 1 ? 'red' : 'blue'",
  'array-proto': "({__proto__: []}).length === 0 ? 'red' : 'blue'",
  'own-key-shadows': "({__proto__: {c: 'blue'}, c: 'red'}).c",
  'spread-keeps-own-keys': "Object.keys({...{__proto__: {c: 1}, d: 2}}).length === 1 ? 'red' : 'blue'",
};

const cases = {};
for (const [name, expr] of Object.entries(exprs)) cases[name] = (compile) => color(compile, expr);
module.exports = cases;
