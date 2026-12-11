// Comments in Babel-printed output. Only Babel prints comments, so the transformSync form runs
// through the package's Babel plugin here too.

const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const SM = process.env.STYLEX_MAIN || path.resolve(ROOT, '../../..');
const babel = require(require.resolve('@babel/core', { paths: [SM] }));
const oxsBabel = require(path.join(path.dirname(require.resolve(process.env.OXS || path.join(ROOT, 'js/index.js'))), 'babel.js'));

const H = "import * as stylex from '@stylexjs/stylex';\n";

function printed(compile, which, code, opts = {}) {
  try {
    if (which !== 'oxs') return compile(H + code, opts).code;
    return babel.transformSync(H + code, {
      filename: '/app/src/a.js',
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: ['jsx', 'flow'] },
      plugins: [[oxsBabel, opts]],
    }).code;
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const programs = {
  // Comments around a dynamic style value. Babel's guard is a clone with its own comments, the
  // other uses share the original's, which print once.
  'dynamic-leading-block': 'export const s = stylex.create({a: (x) => ({color: /*c*/ x})});',
  'dynamic-leading-two': 'export const s = stylex.create({a: (x) => ({color: /*a*/ /*b*/ x})});',
  'dynamic-leading-line': 'export const s = stylex.create({a: (x) => ({color: // line\n  x})});',
  'dynamic-leading-multiline': 'export const s = stylex.create({a: (x) => ({width: /* multi\n  line */ x})});',
  'dynamic-leading-shorthand': 'export const s = stylex.create({a: (x) => ({padding: /*c*/ x})});',
  'dynamic-leading-condition': "export const s = stylex.create({a: (x) => ({color: {default: /*c*/ x, ':hover': 'red'}})});",
  'dynamic-leading-nullish': "export const s = stylex.create({a: (x) => ({color: /*c*/ x ?? 'red'})});",
  'dynamic-inner': 'export const s = stylex.create({a: (x) => ({padding: g(/*c*/ x)})});',
  'dynamic-inner-unit': 'export const s = stylex.create({a: (x) => ({margin: f(x /*c*/), color: "red"})});',
  'dynamic-key-comment': 'export const s = stylex.create({a: (x) => ({color /*k*/: x})});',
  // A statement that replaces a removed create, and the comments after it.
  'removed-create-comment-after': "const styles = stylex.create({root: {color: 'red'}});\n// a comment\nexport const x = stylex.props(styles.root);",
  'removed-create-blank-then-comment': "const styles = stylex.create({root: {color: 'red'}});\n\n// a comment\nexport const x = stylex.props(styles.root);",
  'removed-create-comment-above': "// above\nconst styles = stylex.create({root: {color: 'red'}});\n// a comment\nexport const x = stylex.props(styles.root);",
  // A bare yield or return before a replaced call on the next line.
  'bare-yield-then-call': "const styles = stylex.create({a: {color: 'red'}});\nexport function* f() { yield // c\n/* b */ stylex.props(styles.a); }",
  'bare-return-then-call': "const styles = stylex.create({a: {color: 'red'}});\nexport function f() { return // c\n/* b */ stylex.props(styles.a); }",
  // A commented operand of throw, yield and await.
  'throw-commented': "const styles = stylex.create({a: {color: 'red'}});\nexport function f() { throw /* b */ stylex.props(styles.a); }",
  'await-commented-multiline': "const styles = stylex.create({a: {color: 'red'}});\nexport async function f() { await (/* b\n c */ stylex.props(styles.a)); }",
  // A statement Babel inserts before another (`_inject2(...)`, a hoisted `_temp`) takes none of
  // the comments above it, so the blank lines around them stay the file's.
  'inject-after-comment-and-blank': "const C0 = 1;\n\n/* note */\n\nexport const styles = stylex.create({a: {color: 'red'}});",
  'inject-after-line-comment': "const C0 = 1;\n// note\n\nexport const styles = stylex.create({a: {color: 'red'}});",
  'temp-after-comment-and-blank': 'const C0 = 1;\n\n/* note */\n\nexport const C = (x) => stylex.props(x, stylex.defaultMarker());',
  'temp-after-comment-no-blank': 'const C0 = 1;\n/* note */\nexport const C = (x) => stylex.props(x, stylex.defaultMarker());',
  // Comments after the brace of a folded JSX spread keep the file's line breaks.
  'spread-comment-conditional': "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport const C = ({x}) => <div {/* c */ ...stylex.props(x ? styles.a : styles.b) /* after */} />;",
  'spread-comment-plain': "const styles = stylex.create({a: {color: 'red'}});\nexport const C = ({x}) => <div {/** doc */ ...stylex.props(styles.a, x)} />;",
  'spread-comment-pure': "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport const C = ({x}) => <div {/*#__PURE__*/ ...stylex.props(x && styles.a, styles.b)} />;",
  'spread-comment-own-line': "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport const C = ({x}) => <div {/* c */\n  ...stylex.props(x ? styles.a : styles.b)} />;",
  'spread-two-comments': "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport const C = ({x}) => <div {/* a */ /* b */ ...stylex.props(x ? styles.a : styles.b)} />;",
  'spread-comment-then-line-comment': "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport const C = ({x}) => <div {/** doc */ ...stylex.props(x ? styles.a : styles.b)} // note\n  onClick={x} />;",
  'spread-comment-then-block-comment': "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport const C = ({x}) => <div {/* a */ ...stylex.props(x ? styles.a : styles.b) /* b */} /* c */ id=\"i\" />;",
  // A comment after an sx prop belongs to the spread that replaces it, which has no location.
  'sx-then-multiline-comment': "const styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport const C = ({x}) => <span sx={[styles.a, x && styles.b]} /*\n * multi\n * line\n */ onClick={x} />;",
  'sx-then-line-comment': "const styles = stylex.create({a: {color: 'red'}});\nexport const C = ({x}) => <span sx={styles.a} // note\n  onClick={x} />;",
  // Comments inside the braces of an sx value that bails are the value's: they stay in the call.
  'sx-bail-trailing-block': "const styles = stylex.create({dyn: (w) => ({width: w})});\nexport const C = ({x}) => <div sx={styles.dyn(x) /* keep */ } />;",
  'sx-bail-trailing-line': "const styles = stylex.create({dyn: (w) => ({width: w})});\nexport const C = ({x}) => <div sx={styles.dyn(x) // keep\n} />;",
  'sx-bail-leading-block': "const styles = stylex.create({dyn: (w) => ({width: w})});\nexport const C = ({x}) => <div sx={/* keep */ styles.dyn(x)} />;",
  'sx-string-then-multiline-comment': 'export const C = () => <div sx={"str"} /*\n */ />;',
  // A line comment between `=` and a create() inside a wrapper stays the wrapper's.
  'line-comment-before-wrapped-create': "export const styles = // note\n  stylex.create({a: {color: 'red'}}) || null;",
  // Comments between the parentheses of a props() call with no arguments stay in the object.
  'empty-props-two-blocks': 'export const C = () => <span {...stylex.props(/* a */ /* b */)} />;',
  'empty-props-block': 'export const x = stylex.props(/* a */);',
  'empty-props-line': 'export const C = () => <span {...stylex.props(// note\n)} />;',
  'empty-attrs-block': 'export const x = stylex.attrs(/* a */);',
  'empty-props-in-array': 'export const x = [stylex.props(/* a */\n  /* b */)];',
  'props-argument-comments': "const styles = stylex.create({a: {color: 'red'}});\nexport const C = () => <span {...stylex.props(/* a */ styles.a /* b */)} />;",
  // A comment before a hoisted create call.
  'hoisted-create-comment': "export function f() { return g(/* arg */ stylex.create({a: {color: 'red'}})); }",
};

const cases = {};
for (const [name, code] of Object.entries(programs)) {
  cases[name] = (compile, { which }) => printed(compile, which, code, { runtimeInjection: true });
}
module.exports = cases;
