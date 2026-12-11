// A file parsed by hermes-parser's syntax plugin (component syntax), or edited by an earlier
// plugin, is reprinted for the compiler. JSX text keeps its own indentation in the output, and
// children an earlier plugin left without whitespace between them stay that way. Only Babel
// runs plugins, so the transformSync form runs through the package's Babel plugin here too.

const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const SM = process.env.STYLEX_MAIN || path.resolve(ROOT, '../../..');
const babel = require(require.resolve('@babel/core', { paths: [SM] }));
const real = require(path.join(SM, 'packages/@stylexjs/babel-plugin/lib/index.js'));
const oxsBabel = require(path.join(path.dirname(require.resolve(process.env.OXS || path.join(ROOT, 'js/index.js'))), 'babel.js'));
const hermes = require.resolve('babel-plugin-syntax-hermes-parser', { paths: [SM] });

// Drops whitespace-only JSX text when the traversal starts, as React Compiler's output has none.
const dropJsxSpace = () => ({
  visitor: {
    Program(path) {
      path.traverse({
        JSXText(p) {
          if (/^\s*$/.test(p.node.value)) p.remove();
        },
      });
    },
  },
});

function run(which, code, before = [hermes], options = {}) {
  const plugin = which === 'babel' ? real.default ?? real : oxsBabel;
  try {
    return babel.transformSync(code, {
      filename: '/app/src/a.js',
      babelrc: false,
      configFile: false,
      ...(before.includes(hermes) ? {} : { parserOpts: { plugins: ['jsx', 'flow'] } }),
      plugins: [...before, [plugin, options]],
    }).code;
  } catch (e) {
    return { threw: String(e && e.message).split('\n')[0].replace(/^(?:[A-Za-z]:)?[^:]*\.js: /, '') };
  }
}

const H = "// @flow\nimport * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {color: 'red'}});\n";
const programs = {
  'closing-tag-at-line-start': H + 'component C1() {\n  return <div {...stylex.props(styles.a)} />;\n}\nfunction C2() {\n  return (\n    <>\n    <div {...stylex.props(styles.a)}>\n</div>\n  </>\n  );\n}\n',
  'text-then-closing-tag-at-line-start': H + 'export component C() {\n  return <p {...stylex.props(styles.a)}>\n  text\n</p>;\n}\n',
  'component-text': H + 'export component C() {\n  return (\n    <div {...stylex.props(styles.a)}>\n      Hello\n      there\n    </div>\n  );\n}\n',
  'function-text-beside-component': H + 'component C() {\n  return <i />;\n}\nexport function F() {\n  return <div>\n  </div>;\n}\n',
  'nested-text': H + 'export component C() {\n  return (\n    <div>\n      <span {...stylex.props(styles.a)}>\n        a\n      </span>\n      b\n    </div>\n  );\n}\n',
};

const cases = {};
for (const [name, code] of Object.entries(programs)) cases[name] = (_compile, { which }) => run(which, code);
// Comment edits an earlier plugin made (flow-strip-types drops the @flow pragma) and comments
// hermes-parser leaves unattached (the docblock) carry over to the compiled program.
const flowStrip = require.resolve('@babel/plugin-transform-flow-strip-types', { paths: [SM] });
const T = "import * as stylex from '@stylexjs/stylex';\nconst s = stylex.create({b: {color: 'red'}});\nexport const x = stylex.props(s.b);\n";
cases['flow-strip-before-block-pragma'] = (_c, { which }) => run(which, '/** @flow strict */\n' + T, [flowStrip]);
cases['flow-strip-before-line-pragma'] = (_c, { which }) => run(which, '// @flow\n' + T, [flowStrip]);
cases['flow-strip-before-pragma-with-text'] = (_c, { which }) => run(which, '/**\n * Header\n * @flow\n */\n' + T, [flowStrip]);
cases['hermes-docblock-line'] = (_c, { which }) => run(which, '// @flow\n' + T);
cases['hermes-docblock-block'] = (_c, { which }) => run(which, '/* @flow */\n' + T);
// Debug data names the file's lines, not the reprint's (lowered components move lines).
const debugOpts = { dev: true, debug: true, unstable_moduleResolution: { type: 'haste' } };
const lowered = "import stylex from '@stylexjs/stylex';\ncomponent A(label: string, kind: string) {\n  return (\n    <div title=\"t\">\n      <span {...stylex.props(styles.a)}>\n        {label}\n      </span>\n    </div>\n  );\n}\ncomponent B(\n) {\n  return (\n    <section id=\"s\">\n      <p {...stylex.props(styles.b)}>\n      </p>\n    </section>\n  );\n}\nconst styles = stylex.create({\n  a: {\n    color: 'red',\n  },\n  b: {\n  },\n});\n";
cases['debug-lines-after-components'] = (_c, { which }) => run(which, lowered, [hermes], debugOpts);
cases['debug-lines-one-line-create'] = (_c, { which }) => run(which, lowered.replace(/stylex\.create\(\{[\s\S]*\}\);/, "stylex.create({a: {color: 'red'}, b: {}});"), [hermes], debugOpts);
// Reprints Babel's generator gets wrong or the compiler reads differently: retainLines moving a
// class body after `implements` (it wraps it in parentheses), a JSX element as a member object,
// and Flow types without a pragma (hermes-parser parses them in every file).
const C = "component K() {\n  return <i {...stylex.props(s.b)} />;\n}\n";
const S = "import * as stylex from '@stylexjs/stylex';\nconst s = stylex.create({b: {color: 'red'}});\n";
cases['class-implements-body-moved'] = (_c, { which }) => run(which, `// @flow\n${S}export class M\n  extends T\n  implements X<Y>\n{\n  static getType(): string {\n    return 'm';\n  }\n}\n${C}`);
cases['jsx-member-object'] = (_c, { which }) => run(which, `// @flow\n${S}const t = (<b>\n  Close\n</b>).toString();\n${C}`);
cases['flow-types-without-pragma'] = (_c, { which }) => run(which, `import type {X} from './x';\n${S}${C}`);
const spaced = H + 'export function F() {\n  return (\n    <div {...stylex.props(styles.a)}>\n      <i />\n      {1}\n      <b>\n        x\n      </b>\n    </div>\n  );\n}\n';
cases['children-without-space-from-earlier-plugin'] = (_compile, { which }) => run(which, spaced, [dropJsxSpace]);
// flow-strip-types after StyleX removes a type-only StyleX import before Babel names the sx
// import, also when js/babel.js compiles a reprint (component syntax).
cases['type-import-stripped-sx-binding'] = (_compile, { which }) => {
  const plugin = which === 'babel' ? real.default ?? real : oxsBabel;
  const code = 'import type { StyleXStyles } from "@stylexjs/stylex";\nexport component C(...props: Props) {\n  return <div sx={props.s} />;\n}\n';
  return babel.transformSync(code, { filename: '/app/src/a.js', babelrc: false, configFile: false, plugins: [hermes, [plugin, { sxPropName: 'sx' }], flowStrip] }).code;
};
// A plugin before StyleX adds an import at Program enter (react-strict-dom's runtime), so the
// adapter compiles a reprint: the file header stays on its own lines, not the import's.
const addImport = ({ types: t }) => ({
  visitor: {
    Program: {
      enter(path) {
        path.unshiftContainer('body', t.importDeclaration([t.importSpecifier(path.scope.generateUidIdentifier('merge'), t.identifier('merge'))], t.stringLiteral('react-strict-dom/runtime')));
      },
    },
  },
});
cases['header-after-import-added-first'] = (_compile, { which }) => run(which, '/**\n * Copyright\n *\n * header\n */\n\nimport * as stylex from "@stylexjs/stylex";\nconst s = stylex.create({ a: { color: "red" } });\nexport const p = stylex.props(s.a);\n', [addImport]);
module.exports = cases;
