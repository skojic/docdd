// The script must not damage the record: words kept as said, nothing overwritten or lost, no id given twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as T from '../scripts/tracking.mjs';
import { git } from './helpers.mjs';

process.env.DOCDD_LINKS = path.join(os.tmpdir(), 'no-linked-projects.json');
const SCRIPT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'scripts', 'tracking.mjs');
const SECTIONS = ['Goal', 'Steps', 'Current state', 'Decisions', 'Risks', 'Challenges', 'Bottlenecks', 'Proposals for improvement', 'Evidence'];
const fresh = () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'docdd-safe-')));
  const dir = path.join(root, 'app', 'documentation');
  T.init(dir);
  return { root: path.dirname(dir), dir };
};
const repo = () => { const p = fresh(); git(p.root, 'init', '-q', '-b', 'main'); git(p.root, 'add', '-A'); git(p.root, 'commit', '-qm', 'base'); return p; };
const commit = (cwd) => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', 'work'); };
const read = (f) => fs.readFileSync(f, 'utf8');
const cli = (cwd, ...a) => spawnSync('node', [SCRIPT, ...a], { cwd, encoding: 'utf8' });
const names = (dir, kind) => fs.readdirSync(path.join(dir, kind)).sort();
const fill = (f) => fs.writeFileSync(f, SECTIONS.reduce((t, s) => t.replace(new RegExp(`(## ${s}\\n)<!--[\\s\\S]*?-->`), '$1none: nothing'), read(f)));

test('quotes, steps and titles keep $1, $& and $100 as written', () => {
  const { dir } = fresh();
  const words = "Pay $100, or $1 each, $& more, $' and $$";
  const d = T.create(dir, 'decision', words);
  T.decide(dir, 'D001', 'accepted', 'Owner', words);
  assert.ok(read(d).includes(`\n> ${words}\n`));
  assert.ok(read(d).includes(`# D001 · ${words}\n`));
  assert.equal(read(d).match(/^## Human decision$/gm).length, 1);
  const i = T.create(dir, 'iteration', 'One');
  T.step(dir, 'I001', `${words} · ok`);
  T.step(dir, 'I001', 'two\n## Goal\nlines · ok');
  assert.ok(read(i).includes(`· ${words} · ok\n`));
  assert.ok(read(i).includes('· two ## Goal lines · ok\n'));
  assert.equal(read(i).match(/^## (Steps|Goal)$/gm).length, 2);
});

test('a decided decision keeps its words; only an accepted one replaces it, once', () => {
  const { dir } = fresh();
  const f = T.create(dir, 'decision', 'Old');
  T.create(dir, 'decision', 'New');
  T.decide(dir, 'D001', 'accepted', 'Owner', 'A.');
  const before = read(f);
  assert.throws(() => T.decide(dir, 'D001', 'rejected', 'Other', 'B.'), /already accepted/);
  assert.throws(() => T.supersede(dir, 'D001', 'D002'), /D002 is proposed/);
  assert.throws(() => T.supersede(dir, 'D001', 'D001'), /cannot supersede itself/);
  assert.equal(read(f), before);
  T.decide(dir, 'D002', 'accepted', 'Owner', 'B.');
  T.supersede(dir, 'D001', 'D002');
  assert.match(read(f), /status: superseded/);
  assert.throws(() => T.supersede(dir, 'D001', 'D002'), /already superseded by D002/);
});

test('finish keeps the first finish time', () => {
  const { dir } = fresh();
  const f = T.create(dir, 'iteration', 'One');
  fill(f);
  T.finishIteration(dir, 'I001');
  const before = read(f);
  assert.throws(() => T.finishIteration(dir, 'I001'), /already done/);
  assert.equal(read(f), before);
});

test('commands at the same time lose nothing, in two worktrees too', async () => {
  const { root, dir } = repo();
  const second = path.join(path.dirname(root), 'app-b');
  git(root, 'worktree', 'add', '-q', '-b', 'b', second);
  const run = (cwd, i) => new Promise((done) => {
    let out = '';
    const p = spawn('node', [SCRIPT, 'risk', 'add', `risk ${i}`, '--owner', 'o'], { cwd });
    p.stdout.on('data', (x) => { out += x; }); p.on('close', () => done(out.trim()));
  });
  const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => run(i % 2 ? root : second, i)));
  assert.equal(new Set(ids).size, 10, ids.join(' '));
  const rows = (d) => T.parseRisks(read(path.join(d, 'risks.md'))).length;
  assert.deepEqual([rows(dir), rows(path.join(second, 'documentation'))], [5, 5]);
  assert.deepEqual(fs.readdirSync(path.join(root, '.git')).filter((n) => n.startsWith('docdd')), []);
});

test('lock: one of a process that is gone is removed, one in use is waited for', () => {
  const { root, dir } = repo();
  const lock = path.join(root, '.git', 'docdd.lock');
  fs.writeFileSync(lock, String(spawnSync('node', ['-e', '']).pid));
  assert.equal(T.locked(dir, () => 'done', { wait: 2000 }), 'done');
  assert.ok(!fs.existsSync(lock));
  fs.writeFileSync(lock, String(process.ppid));
  assert.throws(() => T.locked(dir, () => 'done', { wait: 60 }), /being written by process/);
  assert.equal(read(lock), String(process.ppid), 'left alone');
});

test('lock: works without git and leaves nothing behind; a failing command frees it', () => {
  const { root, dir } = fresh();
  assert.equal(cli(root, 'risk', 'add', 'r', '--owner', 'o').stdout.trim(), 'R001');
  assert.equal(cli(root, 'step', 'I009', 'x').status, 2);
  assert.throws(() => T.locked(dir, () => { throw new Error('no'); }), /no/);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => /lock/.test(n)), []);
});

test('a new id skips those of other worktrees and of unmerged branches', () => {
  const { root, dir } = repo();
  const other = path.join(path.dirname(root), 'app-b');
  git(root, 'worktree', 'add', '-q', '-b', 'b', other);
  const there = path.join(other, 'documentation');
  T.create(there, 'iteration', 'There'); T.create(there, 'decision', 'There'); T.riskAdd(there, 'r', { owner: 'o' }); T.proposalAdd(there, 'p');
  const next = () => [path.basename(T.create(dir, 'decision', 'Here')).slice(0, 4), T.riskAdd(dir, 'r', { owner: 'o' }), T.proposalAdd(dir, 'p')];
  assert.deepEqual(next(), ['D002', 'R002', 'P002'], 'not committed yet');
  commit(other);
  git(root, 'worktree', 'remove', other);
  assert.match(path.basename(T.create(dir, 'iteration', 'Here')), /^I002-/, 'only on the branch');
  assert.deepEqual(next(), ['D003', 'R003', 'P003']);
});

test('after 999 comes 1000, then 1001; the newest stays the newest', () => {
  const { dir } = fresh();
  const f = T.create(dir, 'iteration', 'Last');
  fill(f);
  fs.writeFileSync(f.replace('I001', 'I999'), read(f).replaceAll('I001', 'I999')); fs.unlinkSync(f);
  T.finishIteration(dir, 'I999');
  const g = T.create(dir, 'iteration', 'Next');
  assert.match(path.basename(g), /^I1000-/);
  T.step(dir, 'I1000', 'worked · ok');
  assert.match(read(g), /worked/);
  assert.match(path.basename(T.create(dir, 'iteration', 'And next', { parallel: true })), /^I1001-/);
  assert.throws(() => T.step(dir, 'I100', 'x'), /I100 not found/);
  assert.match(read(T.report(dir)), /latest_iteration: I1001/);
  const risks = path.join(dir, 'risks.md');
  T.riskAdd(dir, 'r', { owner: 'o' });
  fs.writeFileSync(risks, read(risks).replace('R001', 'R999'));
  assert.deepEqual([T.riskAdd(dir, 'r', { owner: 'o' }), T.riskAdd(dir, 'r', { owner: 'o' })], ['R1000', 'R1001']);
  T.step(dir, 'I1000', 'see I1007 · ok');
  assert.ok(T.check(dir).problems.some((p) => p.includes('refers to I1007')));
});

test('a word such as R2025 is no id in a record that has none that long', () => {
  const { dir } = fresh();
  T.create(dir, 'iteration', 'One');
  T.step(dir, 'I001', 'measured on a P4000 and an R2025 · ok');
  assert.deepEqual(T.check(dir).problems, []);
});

test('renumber gives a merged twin a free id and lists the mentions', () => {
  const { root, dir } = fresh();
  T.create(dir, 'decision', 'Mine');
  const twin = path.join(dir, 'decisions', 'D001-theirs.md');
  fs.writeFileSync(twin, read(path.join(dir, 'decisions', 'D001-mine.md')).replaceAll('Mine', 'Theirs'));
  T.create(dir, 'iteration', 'One'); T.step(dir, 'I001', 'did D001, not other:D001 · ok');
  fs.writeFileSync(path.join(root, 'a.js'), `// ${'decision'}: D001\n`);
  assert.throws(() => T.step(dir, 'I002', 'x'), /not found/);
  assert.throws(() => T.decide(dir, 'D001', 'accepted', 'O', 'x'), /used by D001-mine\.md and D001-theirs\.md/);
  assert.throws(() => T.renumber(dir, 'D001'), /name one of the files/);
  const r = T.renumber(dir, 'documentation/decisions/D001-theirs.md');
  assert.equal(r.id, 'D002');
  assert.deepEqual(names(dir, 'decisions'), ['D001-mine.md', 'D002-theirs.md']);
  assert.match(read(path.join(dir, 'decisions', 'D002-theirs.md')), /^---\nid: D002\n[\s\S]*\n# D002 · Theirs\n/);
  assert.equal(r.mentions.length, 2, r.mentions.join());
  assert.match(r.mentions.join(), /iterations\/I001.*a\.js:1 \(code marker\)/);
  assert.throws(() => T.renumber(dir, 'D001-mine.md'), /not used twice/);
});

test('renumber moves the lower of two rows, and waits for merge marks to go', () => {
  const { root, dir } = fresh();
  const f = path.join(dir, 'risks.md');
  T.riskAdd(dir, 'mine', { owner: 'o' }); T.riskAdd(dir, 'theirs', { owner: 'o' });
  fs.writeFileSync(f, read(f).replace('R002', 'R001'));
  const good = read(f);
  fs.writeFileSync(f, `${good}<<<<<<< HEAD\n`);
  assert.throws(() => T.renumber(dir, 'R001'), /merge conflict marks/);
  fs.writeFileSync(f, good);
  assert.equal(cli(root, 'renumber', 'R001').stdout.trim(), 'R001 → R002');
  assert.deepEqual(T.parseRisks(read(f)).map((r) => `${r.ID} ${r.Risk}`), ['R001 mine', 'R002 theirs']);
  assert.deepEqual(T.check(dir).problems, []);
});

test('rows below a blank line are taken into the table, never doubled', () => {
  const { dir } = fresh();
  const f = path.join(dir, 'risks.md');
  T.riskAdd(dir, 'mine', { owner: 'o' }); T.riskAdd(dir, 'theirs', { owner: 'o' });
  fs.writeFileSync(f, read(f).replace('| R002', '\n| R001') + '\nA note.\n');
  T.renumber(dir, 'R001');
  T.riskSet(dir, 'R002', 'closed');
  assert.deepEqual(T.parseRisks(read(f)).map((r) => `${r.ID} ${r.Risk} ${r.Status}`), ['R001 mine open', 'R002 theirs closed']);
  assert.match(read(f), /\nA note\.\n/);
  assert.deepEqual(T.check(dir).problems, []);
});

test('renumber lists headings that cite the old id, but not the headings of the item itself', () => {
  const { dir } = fresh();
  T.create(dir, 'challenge', 'Mine');
  const mine = path.join(dir, 'challenges', names(dir, 'challenges')[0]);
  fs.appendFileSync(mine, '\n### C001-1 · a claim\n');
  fs.writeFileSync(mine.replace('mine', 'theirs'), read(mine));
  const f = T.create(dir, 'iteration', 'Answer C001');
  const heading = read(f).split('\n').findIndex((l) => l.startsWith('# ')) + 1;
  const r = T.renumber(dir, path.basename(mine).replace('mine', 'theirs'));
  assert.ok(r.mentions.some((m) => m.endsWith(`${path.basename(f)}:${heading}`)), r.mentions.join());
  assert.ok(!r.mentions.some((m) => m.startsWith('challenges')), r.mentions.join());
});

test('another table below the risks stays as it is; a second copy of the risk header goes', () => {
  const { dir } = fresh();
  const f = path.join(dir, 'risks.md');
  T.riskAdd(dir, 'mine', { owner: 'o' }); T.riskAdd(dir, 'theirs', { owner: 'o' });
  const legend = '| ID | Meaning |\n|---|---|\n| low | rarely |\n';
  const [header, line] = read(f).split('\n').filter((l) => l.startsWith('|'));
  fs.writeFileSync(f, read(f).replace('| R002', `\n${header}\n${line}\n| R002`) + `\n${legend}`);
  T.riskSet(dir, 'R002', 'closed');
  assert.ok(read(f).includes(`\n\n${legend}`));
  assert.equal(read(f).split(header).length, 2);
  assert.equal(read(f).split('\n').filter((l) => l === line).length, 1);
  assert.deepEqual(T.parseRisks(read(f)).map((r) => r.ID), ['R001', 'R002']);
});

test('proposal rows in risks.md and risk rows in proposals.md are left alone', () => {
  const { dir } = fresh();
  T.riskAdd(dir, 'r', { owner: 'o' }); T.proposalAdd(dir, 'p');
  const [risks, proposals] = ['risks.md', 'proposals.md'].map((f) => path.join(dir, f));
  const other = (id) => `\n| Id | Why |\n|---|---|\n| ${id} | related |\n`;
  fs.appendFileSync(risks, other('P003')); fs.appendFileSync(proposals, other('R003'));
  T.riskSet(dir, 'R001', 'closed'); T.riskAdd(dir, 'r2', { owner: 'o' });
  T.proposalSet(dir, 'P001', 'done'); T.proposalAdd(dir, 'p2');
  assert.ok(read(risks).endsWith(other('P003')));
  assert.ok(read(proposals).endsWith(other('R003')));
});
