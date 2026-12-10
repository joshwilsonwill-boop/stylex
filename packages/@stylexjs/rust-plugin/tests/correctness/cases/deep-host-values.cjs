// `env` values nested deeper than the JSON the compiler reads back in one piece. The deep part
// crosses as a reference and is read live, so it folds as Babel folds it.

const H = "import * as stylex from '@stylexjs/stylex';\n";

function deep(n, leaf = 'red') {
  let v = leaf;
  for (let i = 0; i < n; i++) v = [{ k: v }];
  return v;
}

function rules(compile, code, env) {
  try {
    const r = compile(H + code, { env });
    return r.metadata.stylex.map((x) => [x[0], x[1].ltr]);
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const cases = {};
for (const n of [60, 70, 500, 5000]) {
  // A function result, used for its truthiness.
  cases[`returned-${n}-truthy`] = (compile) =>
    rules(compile, "export const s = stylex.create({a: {color: stylex.env.deep() ? 'red' : 'blue'}});\n", { deep: () => deep(n) });
  // A member chain past about a thousand levels overflows Babel's own stack (see nesting.rs).
  if (n > 500) continue;
  // An option value, read down to its leaf.
  cases[`option-${n}-leaf`] = (compile) =>
    rules(compile, `export const s = stylex.create({a: {color: stylex.env.d${'[0].k'.repeat(n)}}});\n`, { d: deep(n, 'green') });
  // A function result, read down to its leaf.
  cases[`returned-${n}-leaf`] = (compile) =>
    rules(compile, `export const s = stylex.create({a: {color: stylex.env.deep()${'[0].k'.repeat(n)}}});\n`, { deep: () => deep(n, 'blue') });
}

module.exports = cases;
