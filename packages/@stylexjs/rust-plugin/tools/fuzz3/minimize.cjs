'use strict';
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Shrinks a tools/fuzz3 program while it keeps its difference. Text-range edits only, so the
// comments and line breaks that make a difference stay as written:
//   1. drop plugin options one at a time
//   2. drop other files of the app
//   3. in each file, drop statements, then list items (properties, elements, arguments, JSX
//      attributes and children, import specifiers), then comments, then single lines
// `keeps(program)` says whether a candidate still shows the difference.

const path = require('node:path');

function createMinimizer({ pkg }) {
  const babelPkg = path.join(path.resolve(pkg, '../../..'), 'packages/@stylexjs/babel-plugin');
  const parser = require(require.resolve('@babel/parser', { paths: [babelPkg] }));

  const pluginsFor = (syntax, file) => {
    if (syntax === 'flow') return ['jsx', 'flow'];
    if (syntax === 'js') return ['jsx'];
    return /\.tsx$/.test(file) ? ['typescript', 'jsx'] : ['typescript'];
  };

  // Ranges worth deleting, biggest kinds first.
  function ranges(code, syntax, file) {
    let ast;
    try {
      ast = parser.parse(code, { sourceType: 'module', plugins: pluginsFor(syntax, file) });
    } catch {
      return [];
    }
    const stmts = [];
    const items = [];
    const LISTS = { body: stmts, properties: items, elements: items, arguments: items, attributes: items, children: items, specifiers: items, params: items };
    const stack = [ast.program];
    while (stack.length) {
      const n = stack.pop();
      if (!n || typeof n !== 'object') continue;
      for (const [k, v] of Object.entries(n)) {
        if (k === 'loc' || k.endsWith('Comments') || k === 'extra') continue;
        if (Array.isArray(v)) {
          const bucket = LISTS[k];
          for (const x of v) {
            if (x && typeof x.start === 'number' && bucket) bucket.push([x.start, x.end]);
            stack.push(x);
          }
        } else if (v && typeof v === 'object') stack.push(v);
      }
    }
    const comments = (ast.comments || []).map((c) => [c.start, c.end]);
    const bySize = (a, b) => b[1] - b[0] - (a[1] - a[0]);
    return [...stmts.sort(bySize), ...items.sort(bySize), ...comments];
  }

  // Delete [s, e) and the comma that separated it from its neighbour.
  function cut(code, [s, e]) {
    let j = e;
    while (j < code.length && /\s/.test(code[j])) j++;
    if (code[j] === ',') return code.slice(0, s) + code.slice(j + 1);
    let i = s - 1;
    while (i >= 0 && /\s/.test(code[i])) i--;
    if (code[i] === ',') return code.slice(0, i) + code.slice(e);
    return code.slice(0, s) + code.slice(e);
  }

  function minimize(program, keeps, { budget = 600 } = {}) {
    let best = program;
    let tries = 0;
    const attempt = (cand) => {
      if (tries >= budget) return false;
      tries++;
      try {
        if (keeps(cand)) {
          best = cand;
          return true;
        }
      } catch {}
      return false;
    };
    for (const k of Object.keys(best.options)) {
      const options = { ...best.options };
      delete options[k];
      attempt({ ...best, options });
    }
    for (let i = best.files.length - 1; i >= 1; i--) attempt({ ...best, files: best.files.filter((_, j) => j !== i) });
    for (let changed = true; changed && tries < budget; ) {
      changed = false;
      for (let fi = 0; fi < best.files.length; fi++) {
        for (let pass = 0; pass < 50 && tries < budget; pass++) {
          const f = best.files[fi];
          if (!f.compile) break;
          let progress = false;
          for (const r of ranges(f.code, best.syntax, f.path)) {
            const code = cut(f.code, r);
            if (code === f.code) continue;
            if (attempt({ ...best, files: best.files.map((x, j) => (j === fi ? { ...x, code } : x)) })) {
              progress = changed = true;
              break;
            }
          }
          if (!progress) break;
        }
        // single lines
        const lines = best.files[fi].code.split('\n');
        for (let li = lines.length - 1; li >= 0 && tries < budget; li--) {
          const cur = best.files[fi].code.split('\n');
          if (li >= cur.length) continue;
          const code = [...cur.slice(0, li), ...cur.slice(li + 1)].join('\n');
          if (attempt({ ...best, files: best.files.map((x, j) => (j === fi ? { ...x, code } : x)) })) changed = true;
        }
      }
    }
    return { program: best, tries };
  }

  return { minimize };
}

module.exports = { createMinimizer };
