// Which namespaces and null values of a `create` object stay in the output. Babel keeps a
// namespace that is read outside a compiled `props()` call, and keeps the null values of one
// that a bailed-out `props()` call cannot evaluate.

const path = require('node:path');

const SM = process.env.STYLEX_MAIN || path.resolve(__dirname, '../../../../../..');
const parser = require(require.resolve('@babel/parser', { paths: [SM] }));

const H = "import * as stylex from '@stylexjs/stylex';\n";

// The `styles` object as [namespace, [key, value]...], or how the compile failed.
function kept(compile, code, opts = {}) {
  let r;
  try {
    r = compile(H + code, { styleResolution: 'legacy-expand-shorthands', ...opts });
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
  const ast = parser.parse(r.code, { sourceType: 'module', plugins: ['jsx', 'flow'] });
  for (const st of ast.program.body) {
    if (st.type !== 'VariableDeclaration') continue;
    for (const d of st.declarations) {
      if (d.id.name !== 'styles') continue;
      if (!d.init || d.init.type !== 'ObjectExpression') return { init: d.init && d.init.type };
      return d.init.properties.map((p) => [
        p.key.name ?? p.key.value,
        p.value.type === 'ObjectExpression'
          ? p.value.properties.map((q) => [q.key.name ?? q.key.value, q.value.type === 'NullLiteral' ? null : q.value.value])
          : p.value.type,
      ]);
    }
  }
  return 'removed';
}

const S = "let styles = stylex.create({a: {paddingInline: 4, color: 'red'}, b: {color: 'blue'}, c: {margin: 0}});\n";
const USE = 'export function C(c) { return stylex.props(styles.a, c && styles.b); }\n';
const BAIL = 'export function D(x) { return stylex.props(styles.a, x[f()]); }\n';

const cases = {
  // A mutating array method on the styles object makes it non-constant for Babel's evaluator,
  // so a bailed-out props() call keeps the null values.
  'mutated-push-bail'(compile) {
    return kept(compile, S + BAIL + 'styles.push(1);\n');
  },
  'mutated-fill-in-function-bail'(compile) {
    return kept(compile, S + BAIL + 'function g() { styles.fill(); }\n');
  },
  'mutated-member-assign-bail'(compile) {
    return kept(compile, S + BAIL + 'styles.c = 1;\n');
  },
  'mutated-delete-bail'(compile) {
    return kept(compile, S + BAIL + 'delete styles.c;\n');
  },
  'mutated-object-assign-bail'(compile) {
    return kept(compile, S + BAIL + 'Object.assign(styles, {});\n');
  },
  'reassigned-bail'(compile) {
    return kept(compile, S + BAIL + 'styles = 1;\n');
  },
  // A dynamic style named like a mutating array method counts as a mutation too.
  'dynamic-style-named-fill'(compile) {
    return kept(
      compile,
      "const styles = stylex.create({a: {paddingInline: 4}, fill: (c) => ({color: c})});\n" +
        'export function C(c, x) { return stylex.props(styles.a, styles.fill(c), x[f()]); }\n',
    );
  },
  // `defaultMarker()` is an object by the time props() bails, so it does not stop the null
  // bookkeeping for later arguments.
  'default-marker-then-flow-cast'(compile) {
    return kept(
      compile,
      "// @flow\nconst styles = stylex.create({b: {zIndex: null, color: 'red'}});\n" +
        'export const C = () => <div {...stylex.props(stylex.defaultMarker(), (styles.b: any))} />;\n',
    );
  },
  'default-marker-in-array-then-bail'(compile) {
    return kept(
      compile,
      "const styles = stylex.create({b: {zIndex: null, color: 'red'}});\n" +
        'export const C = (x) => <div {...stylex.props([stylex.defaultMarker(), x], styles.b)} />;\n',
    );
  },
  'not-mutated-bail'(compile) {
    return kept(compile, S + BAIL + 'styles.map(1);\n');
  },
};

// A name that is only assigned to is not a reference for Babel, so it does not keep the object.
// `styles++` and a `for...in` target still are.
const writes = {
  assign: 'styles = 1;',
  'assign-add': 'styles += 1;',
  'array-pattern': '[styles] = x;',
  'object-pattern-shorthand': '({styles} = x);',
  'object-pattern-value': '({q: styles} = x);',
  'array-rest': '[...styles] = x;',
  'array-default': '[styles = 1] = x;',
  'object-shorthand-default': '({styles = 1} = x);',
  'parenthesized-assign': '(styles) = 1;',
  'for-of-pattern': 'for ([styles] of x);',
  update: 'styles++;',
  'for-in': 'for (styles in x);',
  'for-of': 'for (styles of x);',
  'member-assign': 'styles.c = 1;',
  'computed-member-assign': "styles['c'] = 1;",
  'member-in-pattern': '[styles.c] = x;',
  'member-in-object-pattern': '({q: styles.c} = x);',
  'default-value-reads': '[a = styles] = x;',
  'deep-member-assign': 'styles.a.x = 1;',
};
for (const [name, stmt] of Object.entries(writes)) {
  cases[`write-${name}`] = (compile) => kept(compile, S + USE + stmt + '\n');
}

module.exports = cases;
