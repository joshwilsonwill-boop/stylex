// Babel's evaluator caches each node it evaluates in one evaluation. A declaration it could not
// evaluate stays marked unfinished there, so the next read of it fails with `Currently
// evaluating`, even when the first read sat on the skipped side of `||` or `&&`.

const H = "import * as stylex from '@stylexjs/stylex';\n";

function outcome(compile, code) {
  try {
    const r = compile(H + code);
    return { rules: r.metadata.stylex.map((x) => x[0]) };
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const programs = {
  'function-after-or': 'function f() {}\nexport const s = stylex.create({a: {width: 1 || f, color: f}});',
  'function-in-next-namespace': 'function f() {}\nexport const s = stylex.create({a: {width: 1 || f}, b: {color: f}});',
  'function-after-and': 'function f() {}\nexport const s = stylex.create({a: {width: 0 && f, color: [f, f]}});',
  'function-alone': 'function f() {}\nexport const s = stylex.create({a: {color: f}});',
  'function-twice-skipped': "function f() {}\nexport const s = stylex.create({a: {width: (1 || f) + (1 || f), color: 'red'}});",
  'class-after-or': 'class K {}\nexport const s = stylex.create({a: {width: 1 || K, color: K}});',
  'function-third-read': 'function f() {}\nexport const s = stylex.create({a: {width: 1 || f, color: 1 || f, height: f}});',
};

const cases = {};
for (const [name, code] of Object.entries(programs)) cases[name] = (compile) => outcome(compile, code);
module.exports = cases;
