#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Minimized differences from the Babel plugin, one directory each, named for the difference.
// tests/repros/<name>/case.json holds code, filename, options, syntax, the app's other files
// and, optionally, `sourceType` (Babel's) and `pipeline`: other Babel plugins that run with StyleX
// (a name starting with `./` is a plugin file in the case's directory)
// (`{ plugins: [[name, options]], presets, stylexAt }`). Prints whether each still differs, with
// tools/fuzz3/compare.cjs's kinds.
//   node tests/repros/run.cjs [name ...] [--verbose]
// Exit code 0 always: an open repro is expected to differ until its fix lands.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createComparer } = require('../../tools/fuzz3/compare.cjs');

const pkg = path.resolve(__dirname, '../..');
const argv = process.argv.slice(2);
const verbose = argv.includes('--verbose');
const only = argv.filter((a) => !a.startsWith('--'));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'stylex-repros-'));
const cmp = createComparer({ pkg, scratch });
const ids = fs
  .readdirSync(__dirname, { withFileTypes: true })
  .filter((e) => e.isDirectory() && fs.existsSync(path.join(__dirname, e.name, 'case.json')))
  .map((e) => e.name)
  .filter((id) => !only.length || only.includes(id))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
const width = Math.max(0, ...ids.map((id) => id.length));
for (const id of ids) {
  const c = JSON.parse(fs.readFileSync(path.join(__dirname, id, 'case.json'), 'utf8'));
  const entry = c.filename.replace(/^\$ROOT\//, '');
  const syntax = c.syntax === 'typescript' ? (/\.tsx$/.test(entry) ? 'tsx' : 'ts') : c.syntax === 'flow' || c.syntax === 'hermes' ? c.syntax : 'js';
  const files = [{ path: entry, code: c.code, compile: true }, ...(c.files || []).map((f) => ({ path: f.path, code: f.code, compile: !f.noCompile && /\.[jt]sx?$/.test(f.path) }))];
  if (c.pipeline) c.pipeline.plugins = c.pipeline.plugins.map(([name, o]) => [name.startsWith('./') ? path.join(__dirname, id, name) : name, o]);
  const r = cmp.compare({ syntax, entry, files, options: c.options || {}, ...(c.pipeline ? { pipeline: c.pipeline } : {}), ...(c.sourceType ? { sourceType: c.sourceType } : {}) }, { full: verbose });
  const status = r.kind === 'agree' || r.kind === 'both-throw' ? 'agrees' : r.kind;
  console.log(`${id.padEnd(width)} ${status.padEnd(16)} ${c.note || ''}`);
  if (verbose && status !== 'agrees') console.log(JSON.stringify(r.detail, null, 1));
}
fs.rmSync(scratch, { recursive: true, force: true });
