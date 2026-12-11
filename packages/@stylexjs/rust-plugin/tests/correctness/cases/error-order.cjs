// With two errors in one file, the one Babel's traversal meets first: a bare create() above a
// create() that fails reports the bare one.

const H = "import * as stylex from '@stylexjs/stylex';\n";

function error(compile, code) {
  try {
    compile(H + code);
    return 'compiled';
  } catch (e) {
    return String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '').replace(/ \(\d+:\d+\)$/, '');
  }
}

const programs = {
  'bare-create-before-unknown-value': "stylex.create({u: {color: 'red'}});\nexport const s = stylex.create({a: {color: missing}});",
  'bare-define-vars-before-unknown-value': "stylex.defineVars({u: 'red'});\nexport const s = stylex.create({a: {color: missing}});",
  'unknown-value-before-bare-create': "export const s = stylex.create({a: {color: missing}});\nstylex.create({u: {color: 'red'}});",
  'bare-create-in-function-after': "export const s = stylex.create({a: {color: missing}});\nfunction f() { stylex.create({}); }",
};

const cases = {};
for (const [name, code] of Object.entries(programs)) cases[name] = (compile) => error(compile, code);
module.exports = cases;
