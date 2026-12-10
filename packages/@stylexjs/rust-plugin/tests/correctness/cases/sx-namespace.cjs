// The namespace import an `sx` prop adds to a file without one joins the StyleX imports, so
// Babel also compiles the file's other `stylex.props()` and `stylex.attrs()` calls.

const path = require('node:path');

const SM = process.env.STYLEX_MAIN || path.resolve(__dirname, '../../../../../..');
const parser = require(require.resolve('@babel/parser', { paths: [SM] }));
const generate = require(require.resolve('@babel/generator', { paths: [SM] })).default;

// The output printed without comments or layout.
function canonical(compile, code, opts = {}) {
  try {
    const r = compile(code, { sxPropName: 'sx', ...opts });
    const ast = parser.parse(r.code, { sourceType: 'module', plugins: ['jsx', 'flow'] });
    return generate(ast, { comments: false, compact: true }).code;
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const programs = {
  'props-after-sx': 'export const C = () => <><div sx={styles.root} /><b {...stylex.props()} /></>;',
  'props-before-sx': 'export const C = () => <><b {...stylex.props()} /><div sx={styles.root} /></>;',
  'attrs-after-sx': 'export const C = () => <><div sx={styles.root} /><b {...stylex.attrs()} /></>;',
  'props-member-read': 'export const C = () => <><div sx={styles.root} /><b className={stylex.props().className} /></>;',
  'props-null-in-function': 'function f() { return stylex.props(null); }\nexport const C = () => <div sx={styles.root} />;',
  'props-with-unknown-style': 'export const C = () => <><div sx={styles.root} /><b {...stylex.props(styles.a)} /></>;',
  'uppercase-element': 'export const C = () => <><Div sx={styles.root} /><b {...stylex.props()} /></>;',
  'local-stylex-name': 'const stylex = 1;\nexport const C = () => <><div sx={styles.root} /><b {...stylex.props()} /></>;',
  'parameter-stylex-name': 'export const C = (stylex) => <><div sx={styles.root} /><b {...stylex.props()} /></>;',
};

const cases = {};
for (const [name, code] of Object.entries(programs)) {
  cases[name] = (compile) => canonical(compile, code);
}
module.exports = cases;
