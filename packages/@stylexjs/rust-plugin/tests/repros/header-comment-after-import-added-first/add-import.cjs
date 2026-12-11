'use strict';
// Adds an import at Program enter, before StyleX runs, as react-strict-dom's Babel preset does for
// its runtime (`import { merge } from "react-strict-dom/runtime"`).
module.exports = function addImport({ types: t }) {
  return {
    visitor: {
      Program: {
        enter(path) {
          const id = path.scope.generateUidIdentifier('merge');
          path.unshiftContainer('body', t.importDeclaration([t.importSpecifier(id, t.identifier('merge'))], t.stringLiteral('react-strict-dom/runtime')));
        },
      },
    },
  };
};
