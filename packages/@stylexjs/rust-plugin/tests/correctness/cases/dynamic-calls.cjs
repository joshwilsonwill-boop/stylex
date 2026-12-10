// A props() branch that calls a compiled dynamic style: Babel's evaluator runs the arrow's
// elements in order, so an earlier element can fail before an inline value's unit wrapper.

const H = "import * as stylex from '@stylexjs/stylex';\n";

function outcome(compile, code) {
  try {
    const r = compile(H + code);
    return { rules: r.metadata.stylex.map((x) => x[0]) };
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const use = (call) => `export function C({p}) { return <div {...stylex.props(p ? [${call}] : null)} />; }\n`;
const programs = {
  'unknown-global-before-unit': 'export const styles = stylex.create({root: (v) => ({width: Math})});\n' + use('styles.root()'),
  'unknown-global-no-unit': 'export const styles = stylex.create({root: (v) => ({color: Math})});\n' + use('styles.root()'),
  'unit-wrapper': 'export const styles = stylex.create({root: (v) => ({width: v})});\n' + use('styles.root(1)'),
  'no-unit': "export const styles = stylex.create({root: (v) => ({color: v})});\n" + use("styles.root('red')"),
  'global-then-unit': 'export const styles = stylex.create({root: (v) => ({color: Math, width: v})});\n' + use('styles.root(1)'),
  'static-part-first': "export const styles = stylex.create({root: (v) => ({color: 'red', width: v})});\n" + use('styles.root(1)'),
  // Typed parameters: the arrow still runs.
  'typed-unit-wrapper': 'export const styles = stylex.create({root: (v: number) => ({height: v})});\n' + use('styles.root()'),
  'typed-no-unit': 'export const styles = stylex.create({root: (v: string) => ({color: v})});\n' + use("styles.root('red')"),
  'maybe-typed-no-unit': 'export const styles = stylex.create({root: (v: ?string) => ({color: v})});\n' + use("styles.root('red')"),
  'typed-default': 'export const styles = stylex.create({root: (v: number = 1) => ({color: v})});\n' + use('styles.root()'),
};

const cases = {};
for (const [name, code] of Object.entries(programs)) cases[name] = (compile) => outcome(compile, code);
module.exports = cases;
