// A Flow cast of a style, `(styles.a: any)`, is a TypeCastExpression to Babel. props() cannot
// resolve one, as an argument or as an element of an array argument, so it keeps the call.

const H = "// @flow\nimport * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\n";

// Whether a props() or attrs() call is left, and the class names in the output.
function shape(compile, code, opts = {}) {
  try {
    const r = compile(H + code, opts);
    return {
      call: /stylex\.(props|attrs)\(/.test(r.code),
      classes: (r.code.match(/\bx[a-z0-9]{6,8}\b/g) || []).sort(),
    };
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const programs = {
  'argument': 'export const x = stylex.props((styles.a: any));',
  'array-element': 'export const x = stylex.props([(styles.a: any)]);',
  'array-second-element': 'export const x = stylex.props([styles.b, (styles.a: any)], styles.b);',
  'nested-array-element': 'export const x = stylex.props([styles.b, [(styles.a: any)]]);',
  'attrs-array-element': 'export const x = stylex.attrs([(styles.a: any)]);',
  'jsx-array-element': 'export const A = () => <div {...stylex.props([(styles.a: any)])} />;',
  'sx-cast': 'export const A = () => <div sx={(styles.a: any)} />;',
  'sx-array-element': 'export const A = () => <div sx={[styles.b, (styles.a: any)]} />;',
  'parenthesized-element': 'export const x = stylex.props([((styles.a))]);',
};

const cases = {};
for (const [name, code] of Object.entries(programs)) {
  cases[name] = (compile) => shape(compile, code, { sxPropName: 'sx' });
}
module.exports = cases;
