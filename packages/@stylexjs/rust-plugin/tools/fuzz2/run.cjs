#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// The second differential fuzzer: tools/fuzz2/gen.cjs programs through the Babel plugin and
// oxs's Babel drop-in (tools/fuzz2/differ.cjs). Independent of tools/fuzz.
//   node tools/fuzz2/run.cjs --seed S --count N [--jobs J] [--out DIR] [--oxs-pkg DIR]
//        [--case i]  rerun one program and print everything
//        [--options JSON]  merge these plugin options into every program's
//        [--only-tag T]    compare only programs with a tag starting with T (others: skipped)
// Writes DIR/summary.json and DIR/report.md, and DIR/cases/<sig>.json with a minimized example
// of every failure signature. Exit 1 when any program counts against oxs.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { fork } = require('node:child_process');

const pkg = path.resolve(__dirname, '../..');

if (process.argv[2] === '--worker') return worker();

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const seed = arg('--seed', `fuzz2-${Date.now()}`);
const count = Number(arg('--count', 1000));
const jobs = Number(arg('--jobs', Math.max(2, Math.min(16, Math.floor(os.cpus().length / 8)))));
const out = path.resolve(arg('--out', path.join(pkg, '.build/fuzz2', seed)));
const oxsPkg = arg('--oxs-pkg', null);
const oneCase = arg('--case', null);
// --options '{"runtimeInjection":true}': merged into every program's options
const forced = arg('--options', null);
if (forced) JSON.parse(forced);
// --only-tag opt:runtimeInjection: generate as usual, compare only programs with such a tag
const onlyTag = arg('--only-tag', null);
const { NOT_COMPARED, PASS } = require('./differ.cjs');
const HARMLESS = new Set(['warning-repeat', 'icu-collation']);

function signature(r) {
  const d = r.detail || {};
  const first = d.error ? JSON.stringify(d.error) : d.metadata ? JSON.stringify(d.metadata) : d.css ? JSON.stringify(d.css) : d.code ? JSON.stringify(d.code) : d.cssproc ? JSON.stringify(d.cssproc) : d.warnings ? JSON.stringify(d.warnings) : '';
  let masked = first;
  // code and metadata diffs: keep the shape, drop names, strings and numbers
  if (!d.error) masked = masked.replace(/\\"(?:[^"\\]|\\[^"])*\\"/g, 'S').replace(/[A-Za-z_$][\w$-]*/g, (w) => (/^(babel|oxs|config|line)$/.test(w) ? w : 'w'));
  masked = masked
    .replace(/\bx[a-z0-9]{4,9}\b/g, 'X')
    .replace(/--[a-z0-9]{6,9}\b/g, '--V')
    .replace(/\d+(\.\d+)?/g, 'N')
    .replace(/"line":N,/g, '')
    .slice(0, 160);
  return `${r.primary}|${masked}`;
}

async function main() {
  fs.mkdirSync(path.join(out, 'cases'), { recursive: true });
  const t0 = Date.now();
  const idx = oneCase != null ? [Number(oneCase)] : Array.from({ length: count }, (_, i) => i);
  const results = new Map();
  let next = 0;
  await new Promise((resolve) => {
    let live = 0;
    const n = Math.max(1, Math.min(jobs, Math.ceil(idx.length / 20)));
    for (let w = 0; w < n; w++) {
      const child = fork(__filename, ['--worker'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, FUZZ2_OXS_PKG: oxsPkg ? path.resolve(oxsPkg) : '', ...(forced ? { FUZZ2_OPTIONS: forced } : {}), ...(onlyTag ? { FUZZ2_ONLY_TAG: onlyTag } : {}) } });
      live++;
      const feed = () => (next < idx.length ? child.send({ seed, i: idx[next++], full: oneCase != null }) : child.send({ done: true }));
      child.on('message', (m) => {
        results.set(m.i, m.r);
        if (results.size % 5000 === 0) console.error(`  ${results.size}/${idx.length}`);
        feed();
      });
      child.on('exit', (code) => {
        if (code && next <= idx.length) console.error(`worker exited ${code}`);
        if (--live === 0) resolve();
      });
      feed();
    }
  });
  if (oneCase != null) {
    console.log(JSON.stringify(results.get(Number(oneCase)), null, 2));
    return;
  }
  const tally = {};
  const tagCounts = {};
  const sigs = new Map();
  let against = 0;
  let compared = 0;
  for (const i of idx) {
    const r = results.get(i) || { primary: 'oxs-crash', kinds: ['oxs-crash'], tags: [] };
    // A program with a prototype-named key (toString, hasOwnProperty) meets a Babel bug.
    if (!PASS.has(r.primary) && !NOT_COMPARED.has(r.primary) && (r.tags || []).includes('eval:protoKey')) r.primary = 'babel-bug';
    tally[r.primary] = (tally[r.primary] || 0) + 1;
    for (const t of r.tags || []) tagCounts[t] = (tagCounts[t] || 0) + 1;
    if (NOT_COMPARED.has(r.primary) || HARMLESS.has(r.primary) || r.primary === 'babel-bug' || r.primary === 'skipped') continue;
    compared++;
    if (PASS.has(r.primary)) continue;
    against++;
    const s = signature(r);
    if (!sigs.has(s)) sigs.set(s, { sig: s, cases: [], primary: r.primary, detail: r.detail, tags: r.tags, program: r.case });
    sigs.get(s).cases.push(i);
  }
  const fails = [...sigs.values()].sort((a, b) => b.cases.length - a.cases.length);
  for (const f of fails) {
    f.id = crypto.createHash('sha256').update(f.sig).digest('hex').slice(0, 8);
    fs.writeFileSync(path.join(out, 'cases', `${f.id}.json`), JSON.stringify({ seed, ...f, example: f.cases[0] }, null, 1));
  }
  const agreement = compared ? (100 * (compared - against)) / compared : 100;
  const summary = { seed, count, compared, against, agreement: Number(agreement.toFixed(3)), tally, signatures: fails.length, seconds: (Date.now() - t0) / 1000 };
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ ...summary, failures: fails.map((f) => ({ id: f.id, primary: f.primary, n: f.cases.length, example: f.cases[0], detail: f.detail })), tags: tagCounts }, null, 1));
  const md = [
    `# fuzz2 vs Babel`,
    ``,
    `seed ${seed}, ${count} programs, ${summary.seconds.toFixed(0)} s. Compared ${compared} (not compared: invalid input, Babel crashes and bugs, hermes-only leniency, and the harmless differences warning-repeat and icu-collation in DIFFERENCES.md).`,
    ``,
    `Agreement **${summary.agreement}%**, ${against} against oxs, ${fails.length} signatures.`,
    ``,
    `| bucket | programs |`,
    `|---|---|`,
    ...Object.entries(tally)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `| ${k} | ${v} |`),
    ``,
    `| id | n | example | detail |`,
    `|---|---|---|---|`,
    ...fails.slice(0, 40).map((f) => `| ${f.id} | ${f.cases.length} | --case ${f.cases[0]} | ${f.primary} ${JSON.stringify(f.detail).slice(0, 200).replace(/\|/g, '\\|')} |`),
    ``,
  ].join('\n');
  fs.writeFileSync(path.join(out, 'report.md'), md);
  console.log(md);
  console.log(`out: ${out}`);
  process.exitCode = against ? 1 : 0;
}

// Differences DIFFERENCES.md lists as harmless. They are counted apart, not against oxs.
//   warning-repeat  the same option warnings, printed a different number of times
//   icu-collation   localeCompare on non-ASCII text, which needs ICU (the program agrees once its
//                   non-ASCII characters are made ASCII, and it has no normalize call)
function harmless(differ, c, r) {
  const { PASS, NOT_COMPARED } = require('./differ.cjs');
  const d = r.detail || {};
  // Babel bug: an integer-like style property (a computed key like '1000255256') becomes a
  // broken rule such as `.x{2000510512: }` (DIFFERENCES.md)
  if (d.metadata && /\{\d+:[^;}]*\}/.test(String(d.metadata.babel))) return 'babel-bug';
  if (r.kinds.every((k) => k === 'warning-diff' || k === 'format-diff') && d.warnings) {
    const set = (w) => [...new Set(w)].sort().join('\n');
    // detail keeps the first three of each side; rerun for the full lists
    const full = differ.evaluate(c, { full: true });
    if (full.babel && full.oxs && set(full.babel.warnings) === set(full.oxs.warnings)) return 'warning-repeat';
  }
  if (/localeCompare/.test(c.code) && !/normalize/.test(c.code) && /[^\x00-\x7f]/.test(c.code)) {
    const ascii = differ.evaluate({ ...c, code: c.code.replace(/[^\x00-\x7f]/g, 'a') });
    if (PASS.has(ascii.primary) || NOT_COMPARED.has(ascii.primary)) return 'icu-collation';
  }
  return null;
}

function worker() {
  const { createDiffer, PASS, NOT_COMPARED } = require('./differ.cjs');
  const { gen } = require('./gen.cjs');
  const differ = createDiffer({ pkg, oxsPkg: process.env.FUZZ2_OXS_PKG || pkg });
  process.on('message', (m) => {
    if (m.done) return process.exit(0);
    let r;
    let c;
    try {
      c = gen(m.seed, m.i);
      // --options: the same plugin options on every program
      if (process.env.FUZZ2_OPTIONS) c = { ...c, options: { ...c.options, ...JSON.parse(process.env.FUZZ2_OPTIONS) } };
      // --only-tag: compare only the programs with a tag that starts with this text
      const onlyTag = process.env.FUZZ2_ONLY_TAG;
      r = onlyTag && !c.tags.some((t) => t.startsWith(onlyTag)) ? { primary: 'skipped', kinds: ['skipped'] } : differ.evaluate(c, { full: m.full });
    } catch (e) {
      r = { primary: 'oxs-crash', kinds: ['harness-error'], detail: { error: String(e && e.stack).slice(0, 400) } };
    }
    if (c && !PASS.has(r.primary) && !NOT_COMPARED.has(r.primary)) r.primary = harmless(differ, c, r) || r.primary;
    r.tags = c ? c.tags : [];
    // Failing programs carry their full text: a later generator makes other programs for a seed.
    if (m.full || (c && !PASS.has(r.primary) && !NOT_COMPARED.has(r.primary))) r.case = c;
    process.send({ i: m.i, r });
  });
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
