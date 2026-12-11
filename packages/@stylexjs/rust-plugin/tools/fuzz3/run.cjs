#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// The third differential fuzzer: tools/fuzz3/gen.cjs programs (file trees) through the Babel
// plugin and this package (tools/fuzz3/compare.cjs). Independent of tools/fuzz and tools/fuzz2.
//
//   node tools/fuzz3/run.cjs --seed S --count N [--jobs J] [--out DIR] [--pkg DIR]
//        [--minimize N]   minimize up to N signatures (default 30)
//        [--case i]       rerun one program and print it with both outputs
//        [--program F]    rerun a saved program.json
//
// Writes DIR/summary.json, DIR/report.md and DIR/cases/<id>/ (program.json, the minimized
// program, and case.json in the tests/repros format) for every signature.
// Kinds that do not count: agree, both-throw, invalid-input (a generator slip), babel-crash and
// warning-repeat (DIFFERENCES.md). comments and layout count under comment-placement. A
// difference that goes
// away under an open item's rewrite in tools/fuzz3/known.json counts under that item. Exit code
// 1 when anything else counts.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { fork } = require('node:child_process');

const { SKIP, KNOWN_KIND } = require('./compare.cjs');
const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const pkg = path.resolve(opt('--pkg', path.join(__dirname, '../..')));

// tools/fuzz3/known.json: [{ id, rewrite?: [pattern, flags, replacement], dropPlugin?: name,
// options?: {...}, sourceType?, pluginOptions?: {name: {...}}, pipelineOnly?, withPlugin?: [names],
// syntax?: [names], onlyKind?: [kinds], whenOptions?: {...}, unless?: pattern, stylexAfter?: name,
// assume? }]. A difference
// belongs to an open item when the program agrees after the item's change removes its trigger: a
// rewrite of the files' code, StyleX or pipeline plugin options merged in, another sourceType, or
// dropping a plugin from the pipeline. `syntax` and `whenOptions` limit the item to
// such programs. `withPlugin`: only when the pipeline has one of these. `unless`: not for
// programs whose entry matches. `stylexAfter`: every difference of a program that lists StyleX
// after that plugin belongs to the item (a low-priority class, not checked by a change).
const KNOWN = JSON.parse(fs.readFileSync(path.join(__dirname, 'known.json'), 'utf8'));
function knownBy(cmp, program, r) {
  const change = (p, k) => {
    let out = p;
    if (k.rewrite) out = { ...out, files: out.files.map((f) => ({ ...f, code: f.code.replace(new RegExp(k.rewrite[0], k.rewrite[1]), k.rewrite[2]) })) };
    if (k.options) out = { ...out, options: { ...out.options, ...k.options } };
    if (k.sourceType) out = { ...out, sourceType: k.sourceType };
    if (k.pluginOptions && out.pipeline) {
      const patch = ([n, o]) => (k.pluginOptions[n] ? [n, { ...o, ...k.pluginOptions[n] }] : [n, o]);
      out = { ...out, pipeline: { ...out.pipeline, plugins: out.pipeline.plugins.map(patch), presets: out.pipeline.presets.map(patch) } };
    }
    if (k.dropPlugin) {
      const keep = ([n]) => n !== k.dropPlugin;
      out = { ...out, pipeline: { ...out.pipeline, plugins: out.pipeline.plugins.filter(keep), presets: out.pipeline.presets.filter(keep) } };
    }
    return out;
  };
  const agrees = (p) => {
    const x = cmp.compare(p);
    return SKIP.has(x.kind) || Boolean(KNOWN_KIND[x.kind]) || KNOWN.some((k) => k.kind === x.kind && (!k.pipelineOnly || p.pipeline));
  };
  const hits = KNOWN.filter(
    (k) =>
      (!k.pipelineOnly || program.pipeline) &&
      (!k.syntax || k.syntax.includes(program.syntax)) &&
      (!k.onlyKind || Boolean(r && k.onlyKind.includes(r.kind))) &&
      (!k.sourceType || (program.sourceType && program.sourceType !== k.sourceType)) &&
      (!k.pluginOptions || Boolean(program.pipeline && [...program.pipeline.plugins, ...program.pipeline.presets].some(([n]) => k.pluginOptions[n]))) &&
      (!k.whenOptions || Object.entries(k.whenOptions).every(([o, v]) => program.options[o] === v)) &&
      (!k.withPlugin || Boolean(program.pipeline && [...program.pipeline.plugins, ...program.pipeline.presets].some(([n]) => k.withPlugin.includes(n)))) &&
      (!k.unless || !new RegExp(k.unless).test(program.files[0].code)) &&
      (k.rewrite ? program.files.some((f) => new RegExp(k.rewrite[0], k.rewrite[1].replace('g', '')).test(f.code)) : true) &&
      (k.dropPlugin ? Boolean(program.pipeline && [...program.pipeline.plugins, ...program.pipeline.presets].some(([n]) => n === k.dropPlugin)) : true) &&
      (k.stylexAfter ? Boolean(program.pipeline) : true) &&
      (k.assume && k.dropPlugin ? Boolean(program.pipeline && [...program.pipeline.plugins, ...program.pipeline.presets].some(([n]) => n === k.dropPlugin)) : true),
  );
  // a whole class of pipeline: StyleX listed after this plugin (low priority, not verified)
  for (const k of hits) {
    if (k.stylexAfter && program.pipeline.plugins.findIndex(([n]) => n === k.stylexAfter) >= 0 && program.pipeline.plugins.findIndex(([n]) => n === k.stylexAfter) < program.pipeline.stylexAt) return k.id;
  }
  // `assume`: the filters fit (and the item's plugin, if any, is in the pipeline), no change
  // checked: Babel errors that stop the compile before other items could show, or a kind of
  // difference one syntax's path makes
  for (const k of hits) if (k.assume) return k.id;
  // a whole kind of difference (`kind`): its own item
  for (const k of hits) if (k.kind && r && r.kind === k.kind) return k.id;
  for (const k of hits) if (!k.stylexAfter && !k.kind && agrees(change(program, k))) return k.id;
  // several open items in one program: all their changes together
  if (hits.length > 1 && agrees(hits.reduce(change, program))) return [...new Set(hits.map((k) => k.id))].join('+');
  return null;
}

function worker() {
  const { generate } = require('./gen.cjs');
  const { createComparer } = require('./compare.cjs');
  const { createMinimizer } = require('./minimize.cjs');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'stylex-fuzz3-'));
  const cmp = createComparer({ pkg, scratch });
  const { minimize } = createMinimizer({ pkg });
  process.on('message', (m) => {
    if (m.type === 'stop') {
      fs.rmSync(scratch, { recursive: true, force: true });
      process.exit(0);
    }
    let reply;
    try {
      if (m.type === 'run') {
        const program = m.program || generate(m.seed, m.i);
        const r = cmp.compare(program, { full: m.full });
        r.tags = program.tags;
        if (!SKIP.has(r.kind) && !KNOWN_KIND[r.kind]) r.known = knownBy(cmp, program, r);
        if (m.full) r.program = program;
        reply = r;
      } else if (m.type === 'minimize') {
        // A new difference shrinks while it stays new (no open item explains it), so the result
        // shows the unexplained part. A known one shrinks while it keeps its signature.
        const target = signature(cmp.compare(m.program));
        const stillNew = (p) => {
          const r = cmp.compare(p);
          return !SKIP.has(r.kind) && !KNOWN_KIND[r.kind] && knownBy(cmp, p, r) == null;
        };
        const keeps = m.isNew ? stillNew : (p) => signature(cmp.compare(p)) === target;
        const res = minimize(m.program, keeps, { budget: m.budget });
        const full = cmp.compare(res.program, { full: true });
        reply = { program: res.program, tries: res.tries, result: full };
      }
    } catch (e) {
      reply = { kind: 'harness-error', kinds: ['harness-error'], detail: { error: String((e && e.stack) || e).slice(0, 600) } };
    }
    process.send({ id: m.id, reply });
  });
  process.send({ ready: true });
}

// Features of a code difference line, so one cause gives one signature.
const FEATURES = [
  ['cast', /: any\)|\bas any\b|\bas const\b|satisfies/],
  ['props-call', /\.props\(|\bprops_?\(|\.attrs\(/],
  ['className', /className=|className:/],
  ['spread-object', /\{\.\.\.\{/],
  ['temp', /_temp/],
  ['dynamic', /!== undefined|--x-/],
  ['comment', /\/\*|\/\//],
  ['css-key', /\$\$css/],
  ['import', /^\s*import\b|require\(/],
  ['export', /^\s*export\b/],
];
function features(line) {
  return FEATURES.filter(([, re]) => re.test(line || '')).map(([n]) => n).join('+') || 'other';
}

// kind + the first detail of that kind, with names, hashes and numbers masked
function signature(r) {
  const d = r.detail && r.detail[r.kind];
  if (/^(code|index-code|dep-code)$/.test(r.kind) && d) return `${r.kind}|babel:${features(d.babel)}|oxs:${features(d.oxs)}`;
  let text = d === undefined ? '' : JSON.stringify(d);
  if (!/error/.test(r.kind)) {
    text = text
      .replace(/\\"(?:[^"\\]|\\.)*?\\"|'(?:[^'\\]|\\.)*'/g, 'S')
      .replace(/\b(?!babel\b|oxs\b|line\b|file\b)[A-Za-z_$][\w$-]*/g, 'w');
  }
  text = text
    .replace(/\$ROOT[^\s"']*/g, 'P')
    .replace(/\bx[a-z0-9]{4,9}\b/g, 'X')
    .replace(/\d+(\.\d+)?/g, 'N')
    .replace(/\s+/g, ' ')
    .slice(0, 180);
  return `${r.kind}|${text}`;
}

class Pool {
  constructor(n, timeout) {
    this.timeout = timeout;
    this.workers = [];
    this.waiting = [];
    this.next = 1;
    for (let i = 0; i < n; i++) this.workers.push(this.spawn());
  }
  spawn() {
    const w = { busy: null, ready: false };
    w.proc = fork(__filename, ['--worker', '--pkg', pkg], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    w.stderr = '';
    w.proc.stderr.on('data', (d) => (w.stderr = (w.stderr + d).slice(-2000)));
    w.proc.on('message', (m) => {
      if (m.ready) {
        w.ready = true;
        return this.pump();
      }
      const job = w.busy;
      w.busy = null;
      clearTimeout(job.timer);
      job.resolve(m.reply);
      this.pump();
    });
    w.proc.on('exit', (code, signal) => {
      if (this.closing) return;
      const job = w.busy;
      const i = this.workers.indexOf(w);
      if (i >= 0) this.workers[i] = this.spawn();
      if (job) {
        clearTimeout(job.timer);
        job.resolve({ kind: 'oxs-crash', kinds: ['oxs-crash'], detail: { 'oxs-crash': `exit ${code} ${signal || ''} ${w.stderr.split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 300)}` } });
      }
    });
    return w;
  }
  pump() {
    for (const w of this.workers) {
      if (!w.ready || w.busy || !this.waiting.length) continue;
      const job = this.waiting.shift();
      w.busy = job;
      job.timer = setTimeout(() => w.proc.kill('SIGKILL'), job.msg.type === 'minimize' ? this.timeout * 30 : this.timeout);
      w.proc.send(job.msg);
    }
  }
  run(msg) {
    return new Promise((resolve) => {
      this.waiting.push({ msg: { ...msg, id: this.next++ }, resolve });
      this.pump();
    });
  }
  close() {
    this.closing = true;
    for (const w of this.workers) w.proc.send({ type: 'stop' });
  }
}

// The tests/repros case format (tools/fuzz2/differ.cjs reads it).
function reproCase(program, note) {
  const [entry, ...rest] = program.files;
  return {
    note,
    filename: `$ROOT/${entry.path}`,
    syntax: program.syntax === 'flow' || program.syntax === 'hermes' ? program.syntax : program.syntax === 'js' ? undefined : 'typescript',
    options: program.options,
    files: rest.map((f) => ({ path: f.path, code: f.code, ...(f.compile ? {} : { noCompile: true }) })),
    code: entry.code,
    ...(program.pipeline ? { pipeline: program.pipeline } : {}),
  };
}

async function main() {
  const seed = opt('--seed', `fuzz3-${Date.now()}`);
  const count = Number(opt('--count', 1000));
  const jobs = Number(opt('--jobs', Math.max(2, Math.min(16, Math.floor(os.cpus().length / 8)))));
  const out = path.resolve(opt('--out', path.join(pkg, '.build/fuzz3', seed)));
  const maxMin = Number(opt('--minimize', 30));
  const oneCase = opt('--case', null);
  const programFile = opt('--program', null);
  const knownOf = (r) => KNOWN_KIND[r.kind] || r.known || null;

  const pool = new Pool(oneCase != null || programFile ? 1 : jobs, 30000);
  if (oneCase != null || programFile) {
    const program = programFile ? JSON.parse(fs.readFileSync(programFile, 'utf8')) : undefined;
    const r = await pool.run({ type: 'run', seed, i: Number(oneCase), program, full: true });
    pool.close();
    console.log(JSON.stringify(r, null, 1));
    return;
  }

  const t0 = Date.now();
  const results = new Array(count);
  let done = 0;
  await Promise.all(
    Array.from({ length: count }, (_, i) =>
      pool.run({ type: 'run', seed, i }).then((r) => {
        results[i] = r;
        if (++done % 5000 === 0) console.error(`  ${done}/${count}`);
      }),
    ),
  );
  const tally = {};
  const sigs = new Map();
  let compared = 0;
  let against = 0;
  let knownCount = 0;
  const byKnown = {};
  for (let i = 0; i < count; i++) {
    const r = results[i];
    tally[r.kind] = (tally[r.kind] || 0) + 1;
    if (r.kind === 'invalid-input' || r.kind === 'babel-crash') continue;
    compared++;
    if (SKIP.has(r.kind)) continue;
    const k = knownOf(r);
    if (k) {
      knownCount++;
      byKnown[k] = (byKnown[k] || 0) + 1;
    } else against++;
    const s = `${k || 'new'}|${signature(r)}`;
    if (!sigs.has(s)) sigs.set(s, { sig: s, kind: r.kind, known: k, cases: [], detail: r.detail, tags: r.tags });
    sigs.get(s).cases.push(i);
  }
  // minimize the new signatures first, then the known ones
  const list = [...sigs.values()].sort((a, b) => (a.known ? 1 : 0) - (b.known ? 1 : 0) || b.cases.length - a.cases.length);
  fs.rmSync(path.join(out, 'cases'), { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'cases'), { recursive: true });
  const { generate } = require('./gen.cjs');
  await Promise.all(
    list.map(async (s, n) => {
      s.id = crypto.createHash('sha256').update(s.sig).digest('hex').slice(0, 8);
      const dir = path.join(out, 'cases', s.id);
      fs.mkdirSync(dir, { recursive: true });
      const program = generate(seed, s.cases[0]);
      fs.writeFileSync(path.join(dir, 'program.json'), JSON.stringify(program, null, 1));
      if (n >= maxMin) return;
      const m = await pool.run({ type: 'minimize', program, budget: 600, isNew: !s.known });
      if (!m.program) return;
      s.minimized = true;
      fs.writeFileSync(path.join(dir, 'min.program.json'), JSON.stringify(m.program, null, 1));
      fs.writeFileSync(path.join(dir, 'case.json'), JSON.stringify(reproCase(m.program, `fuzz3 ${seed} case ${s.cases[0]}: ${s.kind}`), null, 1));
      const outFiles = (side) => (m.result.outputs ? m.result.outputs[side].map((f) => `--- ${f.path}\n${f.ok ? f.code : `ERROR ${f.error.text} (${f.error.line}:${f.error.column})`}`).join('\n') : '');
      fs.writeFileSync(path.join(dir, 'outputs.txt'), `${m.program.files.map((f) => `=== ${f.path}\n${f.code}`).join('\n')}\n\n### Babel\n${outFiles('babel')}\n\n### oxs\n${outFiles('oxs')}\n\n### detail\n${JSON.stringify(m.result.detail, null, 1)}\n`);
    }),
  );
  pool.close();

  const agreement = compared ? (100 * (compared - against - knownCount)) / compared : 100;
  const summary = { seed, count, compared, against, known: knownCount, byKnown, agreement: Number(agreement.toFixed(3)), tally, signatures: list.length, seconds: (Date.now() - t0) / 1000 };
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ ...summary, failures: list.map((s) => ({ id: s.id, kind: s.kind, known: s.known, n: s.cases.length, example: s.cases[0], detail: s.detail })) }, null, 1));
  const md = [
    '# fuzz3 vs Babel',
    '',
    `seed ${seed}, ${count} programs, ${summary.seconds.toFixed(0)} s. Compared ${compared}.`,
    '',
    `Agreement **${summary.agreement}%**: ${against} new against the compiler, ${knownCount} under known items (${Object.entries(byKnown).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}), ${list.length} signatures.`,
    '',
    '| kind | programs |',
    '|---|---|',
    ...Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    '| id | n | kind | known | example | detail |',
    '|---|---|---|---|---|---|',
    ...list.slice(0, 60).map((s) => `| ${s.id} | ${s.cases.length} | ${s.kind} | ${s.known || ''} | --case ${s.cases[0]} | ${JSON.stringify(s.detail && s.detail[s.kind]).slice(0, 160).replace(/\|/g, '\\|')} |`),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(out, 'report.md'), md);
  console.log(md);
  console.log(`out: ${out}`);
  process.exitCode = against ? 1 : 0;
}

if (argv[0] === '--worker') {
  worker();
} else {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 2;
  });
}
