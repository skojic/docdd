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
  assert.throws(() => T.renumber(dir, 'R001'), /merge conflict mark/);
  fs.writeFileSync(f, good);
  assert.equal(cli(root, 'renumber', 'R001').stdout.trim(), 'R001 → R002');
  assert.deepEqual(T.parseRisks(read(f)).map((r) => `${r.ID} ${r.Risk}`), ['R001 mine', 'R002 theirs']);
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

// Everything around the register, other tables included, must come out byte for byte.
const AROUND = ['', '\n## Reviews\n| ID | Reviewed by |\n|---|---|\n| R001 | Ana |\n| P001 | Bo |\n', '\n| Id | Why |\n|---|---|\n| P003 | x |\n| R003 | y |\n', '\n\ntext | ID | more\n\n\n', '\n| ID | Meaning |\n|---|---|\n| low | rarely |'];
test('risk and proposal commands change the register and nothing else in the file', () => {
  for (const [file, add, set, status] of [['risks.md', (d, t) => T.riskAdd(d, t, { owner: 'o' }), T.riskSet, 'closed'], ['proposals.md', T.proposalAdd, T.proposalSet, 'done']]) {
    for (const above of AROUND) for (const below of AROUND) {
      const { dir } = fresh();
      const f = path.join(dir, file);
      const first = add(dir, 'one');
      const [head, ...rows] = read(f).split(/(?=^\|)/m);
      fs.writeFileSync(f, `${head}${above}\n\n${rows.join('')}${below}`);
      set(dir, first, status, 'a | b \\| c');
      const second = add(dir, 'two');
      assert.notEqual(second, first);
      const text = read(f);
      assert.ok(text.startsWith(`${head}${above}\n\n| ID | `) && text.endsWith(`|\n${below}`), JSON.stringify([above, below, text]));
      const parsed = (file === 'risks.md' ? T.parseRisks : T.parseProposals)(text);
      assert.deepEqual(parsed.map((r) => [r.ID, r.Status, r.Note ?? r['Mitigation / note']]), [[first, status, 'a | b \\| c'], [second, 'open', '']]);
    }
  }
});

test('check names a row outside the register; renumber waits until it is moved', () => {
  const { dir } = fresh();
  const f = path.join(dir, 'risks.md');
  T.riskAdd(dir, 'mine', { owner: 'o' }); T.riskAdd(dir, 'theirs', { owner: 'o' });
  const good = read(f).replace('| R002', '| R001');
  fs.writeFileSync(f, good.replace(/\n(?=.*theirs)/, '\n\n'));
  assert.match(T.check(dir).problems.join('\n'), /risks\.md: line \d+: R001 lies outside the table/);
  assert.throws(() => T.renumber(dir, 'R001'), /outside the table/);
  fs.writeFileSync(f, good);
  assert.throws(() => T.riskSet(dir, 'R001', 'closed'), /used twice/);
  assert.equal(T.renumber(dir, 'R001').id, 'R002');
  assert.deepEqual(T.check(dir).problems, []);
});

test('a register that cannot be rewritten without loss is left alone, and check says why', () => {
  const cases = { 'no id': '| TBD | not numbered yet |', 'does not end': '| R002 | a | b', 'cells for 9 columns': `| R002 |${' x |'.repeat(9)}`, 'merge conflict mark': '<<<<<<< HEAD' };
  for (const [why, line] of Object.entries(cases)) {
    const { dir } = fresh();
    const f = path.join(dir, 'risks.md');
    T.riskAdd(dir, 'r', { owner: 'o' });
    fs.writeFileSync(f, `${read(f)}${line}\n`);
    const before = read(f);
    for (const change of [() => T.riskAdd(dir, 'x', { owner: 'o' }), () => T.riskSet(dir, 'R001', 'closed'), () => T.renumber(dir, 'R001')]) assert.throws(change, new RegExp(why));
    assert.equal(read(f), before);
    assert.ok(T.check(dir).problems.some((p) => p.includes(why)), why);
  }
  const { dir } = fresh();
  const f = path.join(dir, 'risks.md');
  T.riskAdd(dir, 'r', { owner: 'o' });
  fs.writeFileSync(f, read(f).replace('| Impact |', '| Effect |'));
  assert.throws(() => T.riskAdd(dir, 'x'), /no table with the columns/);
});

test('line breaks in titles, names and cells do not break the file; comments in steps stay', () => {
  const { dir } = fresh();
  const d = T.create(dir, 'decision', 'Two\nstatus: accepted');
  assert.match(read(d), /^title: Two status: accepted\nstatus: proposed$/m);
  T.decide(dir, 'D001', 'accepted', 'Own\ner', 'line one\r\n## Affects\nline three');
  assert.match(read(d), /^decided_by: Own er$/m);
  assert.match(read(d), /^> line one\n> ## Affects\n> line three$/m);
  assert.equal(T.riskAdd(dir, 'a\r\n| R009 | b', { owner: 'o' }), 'R001');
  assert.equal(T.parseRisks(read(path.join(dir, 'risks.md')))[0].Risk, 'a | R009 | b');
  const i = T.create(dir, 'iteration', 'One');
  T.step(dir, 'I001', 'removed the <!-- fill --> marks · ok'); T.step(dir, 'I001', 'next · ok');
  assert.match(read(i), /removed the <!-- fill --> marks · ok\n.*next · ok/);
});

test('what check sends to decide, finish or supersede can be repaired there; recorded words stay', () => {
  const { dir } = fresh();
  const d = T.create(dir, 'decision', 'By hand');
  const byHand = (f, ...pairs) => fs.writeFileSync(f, pairs.reduce((t, [a, b]) => t.replace(a, b), read(f)));
  byHand(d, ['status: proposed', 'status: accepted']);
  T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  assert.match(read(d), /^> yes$/m);
  byHand(d, [/^decided: .*$/m, 'decided:']);
  assert.throws(() => T.decide(dir, 'D001', 'accepted', 'Owner', 'other words'), /already quotes "yes"/);
  T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  assert.throws(() => T.decide(dir, 'D001', 'accepted', 'Owner', 'yes'), /already accepted/);
  const i = T.create(dir, 'iteration', 'One');
  fill(i); byHand(i, ['status: in-progress', 'status: done']);
  T.finishIteration(dir, 'I001');
  assert.match(read(i), /^finished: \d{4}-/m);
  T.create(dir, 'decision', 'New'); T.decide(dir, 'D002', 'accepted', 'Owner', 'yes');
  byHand(d, ['status: accepted', 'status: superseded']);
  T.supersede(dir, 'D001', 'D002');
  assert.match(read(d), /^superseded_by: D002$/m);
});

test('blank words, names and texts are refused, and check sees a blank quote', () => {
  const { dir } = fresh();
  const d = T.create(dir, 'decision', 'One');
  for (const [by, words] of [[' ', 'yes'], ['Owner', ' \n '], ['Owner', undefined], [true, 'yes']]) assert.throws(() => T.decide(dir, 'D001', 'accepted', by, words), /required/);
  assert.throws(() => T.answer(dir, 'C001-1', 'keep', 'Owner', ' '), /required/);
  assert.throws(() => T.riskAdd(dir, ' '), /describe/); assert.throws(() => T.proposalAdd(dir, ' '), /describe/);
  T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  fs.writeFileSync(d, read(d).replace('> yes', '> '));
  assert.ok(T.check(dir).problems.some((p) => p.includes("without the human's words")));
});

test('renumber lists a table row or heading elsewhere that cites the id', () => {
  const { dir } = fresh();
  const d = T.create(dir, 'decision', 'Mine');
  fs.writeFileSync(d.replace('mine', 'theirs'), read(d));
  const i = T.create(dir, 'iteration', 'One');
  fs.appendFileSync(i, '\n| D001 | chose one |\n### D001-1 heading\n# D001 again\n');
  assert.equal(T.renumber(dir, 'D001-theirs.md').mentions.length, 3);
  T.riskAdd(dir, 'mine', { owner: 'o' }); T.riskAdd(dir, 'like R001', { owner: 'o' });
  const f = path.join(dir, 'risks.md');
  fs.writeFileSync(f, read(f).replace('| R002', '| R001'));
  fs.appendFileSync(i, '| R001 | seen |\n');
  const { mentions } = T.renumber(dir, 'R001');
  assert.equal(mentions.length, 2, mentions.join());
  assert.match(mentions.join(), /iterations\/.*risks\.md/);
});

test('status, report and metrics say which risks and proposals they could not read', () => {
  const { dir } = fresh();
  T.riskAdd(dir, 'a', { owner: 'o' }); T.riskAdd(dir, 'b', { owner: 'o' }); T.proposalAdd(dir, 'p');
  assert.doesNotMatch(T.status(dir) + read(T.report(dir)), /not read/i);
  const f = path.join(dir, 'risks.md');
  fs.writeFileSync(f, read(f).replace('| R002', '\n| R002'));
  fs.appendFileSync(path.join(dir, 'proposals.md'), '| P002 | not closed\n');
  for (const text of [T.status(dir), read(T.report(dir))]) { assert.match(text, /not read.*R002 lies outside/i); assert.match(text, /not read.*proposals\.md.*does not end/i); }
  assert.equal(T.metrics(dir).register_lines_not_read, 2);
});

const age = (f, seconds) => fs.utimesSync(f, Date.now() / 1000 - seconds, Date.now() / 1000 - seconds);
const said = (work) => { const real = console.error, out = []; console.error = (x) => out.push(x); try { return [work(), out.join()]; } finally { console.error = real; } };

test('lock: an old one is removed; one in use is waited for, then the command warns and goes on', () => {
  const { root, dir } = repo();
  const lock = path.join(root, '.git', 'docdd.lock');
  for (const content of ['someone', '', String(process.pid)]) { // an empty one too, left in the middle of writing
    fs.writeFileSync(lock, content); age(lock, 40);
    assert.deepEqual(said(() => T.locked(dir, () => 'done', { wait: 2000 })), ['done', '']);
    assert.ok(!fs.existsSync(lock));
    fs.writeFileSync(lock, content);
    const [result, warning] = said(() => T.locked(dir, () => 'done', { wait: 50 }));
    assert.equal(result, 'done'); assert.match(warning, /without a lock .*docdd\.lock is in use/);
    assert.equal(read(lock), content, 'left alone');
  }
  fs.rmSync(lock); fs.mkdirSync(lock); // a lock that cannot even be read
  assert.equal(said(() => T.locked(dir, () => 'done', { wait: 50 }))[0], 'done');
});

test('lock: many processes at an abandoned lock never get in together', async () => {
  const { root, dir } = repo();
  const lock = path.join(root, '.git', 'docdd.lock');
  const log = path.join(root, 'log');
  const work = `const T = await import(${JSON.stringify(SCRIPT)}); const fs = await import('node:fs'); while (Date.now() < +process.argv[1]); T.locked(${JSON.stringify(dir)}, () => { fs.appendFileSync(${JSON.stringify(log)}, 'in '); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3); fs.appendFileSync(${JSON.stringify(log)}, 'out '); }, { wait: 20000 });`;
  for (let round = 0; round < 4; round++) {
    fs.writeFileSync(lock, 'gone'); age(lock, 40);
    const start = Date.now() + 600; // together
    const codes = await Promise.all(Array.from({ length: 10 }, () => new Promise((done) => spawn('node', ['--input-type=module', '-e', work, String(start)]).on('close', done))));
    assert.deepEqual([...new Set(codes)], [0]);
  }
  assert.equal(read(log), 'in out '.repeat(40));
  assert.deepEqual(fs.readdirSync(path.join(root, '.git')).filter((n) => n.startsWith('docdd')), []);
});

test('R2025 in another table and D2025 in a code comment are no ids before 999', () => {
  const { root, dir } = fresh();
  const f = path.join(dir, 'risks.md');
  fs.appendFileSync(f, '\n| Id | Why |\n|---|---|\n| R2025 | annual |\n');
  fs.writeFileSync(path.join(root, 'a.js'), `// ${'decision'}: D2025 of the court\n`);
  assert.deepEqual(T.check(dir).problems, []);
  assert.equal(T.riskAdd(dir, 'r', { owner: 'o' }), 'R001');
  git(root, 'init', '-q', '-b', 'main'); commit(root); git(root, 'checkout', '-qb', 'b'); fs.appendFileSync(f, 'x\n'); commit(root); git(root, 'checkout', '-q', 'main');
  assert.equal(T.riskAdd(dir, 'r', { owner: 'o' }), 'R002', 'nor on another branch');
  fs.writeFileSync(f, read(f).replace('| R002', '| R999'));
  assert.ok(T.check(dir).problems.some((p) => p.includes('R2025 lies outside')));
});

test('completing a decision changes neither its result nor its person', () => {
  const { dir } = fresh();
  const d = T.create(dir, 'decision', 'One');
  T.decide(dir, 'D001', 'accepted', 'Ana', 'yes');
  fs.writeFileSync(d, read(d).replace(/^decided: .*$/m, 'decided: 2026-12-01'));
  assert.throws(() => T.decide(dir, 'D001', 'rejected', 'Ana', 'yes'), /same words, name and status/);
  assert.throws(() => T.decide(dir, 'D001', 'accepted', 'Bob', 'yes'), /same words, name and status/);
  T.decide(dir, 'D001', 'accepted', 'Ana', 'yes');
  assert.match(read(d), /^decided: \d{4}-\d\d-\d\dT/m);
});

test('supersede follows the chain and refuses a circle', () => {
  const { dir } = fresh();
  for (const n of [1, 2, 3, 4]) { T.create(dir, 'decision', `N${n}`); T.decide(dir, `D00${n}`, 'accepted', 'O', 'yes'); }
  T.supersede(dir, 'D001', 'D002');
  assert.throws(() => T.supersede(dir, 'D002', 'D001'), /D002 replaces D001 already/);
  T.supersede(dir, 'D002', 'D003');
  assert.throws(() => T.supersede(dir, 'D003', 'D001'), /D003 replaces D002 already/);
  T.supersede(dir, 'D004', 'D001'); // recorded late: D001 was replaced meanwhile, and D003 is in force
});

test('lock: a command killed a moment ago delays the next one, but does not make it write without a lock', () => {
  assert.ok(T.LOCK.wait > T.LOCK.stale + 1000);
  const { root, dir } = repo();
  fs.writeFileSync(path.join(root, '.git', 'docdd.lock'), 'killed');
  assert.deepEqual(said(() => T.locked(dir, () => 'done', { stale: 200, wait: 5000 })), ['done', '']);
});

test('a decision whose status was mistyped by hand is repaired by decide', () => {
  for (const status of ['Accepted', 'approved', '']) {
    const { dir } = fresh();
    const d = T.create(dir, 'decision', 'One');
    T.decide(dir, 'D001', 'accepted', 'Ana', 'yes');
    fs.writeFileSync(d, read(d).replace('status: accepted', `status: ${status}`).replace(/^decided: .*$/m, 'decided:'));
    T.decide(dir, 'D001', 'accepted', 'Ana', 'yes');
    assert.match(read(d), /^status: accepted$/m);
  }
});

test('a register past 999 that is split by a blank line gives no id twice, and check names the rows', () => {
  const { dir } = fresh();
  const f = path.join(dir, 'risks.md');
  T.riskAdd(dir, 'r', { owner: 'o' });
  const row = read(f).split('\n').find((l) => l.startsWith('| R001'));
  fs.writeFileSync(f, `${read(f)}\n${[998, 999, 1000, 1005].map((n) => row.replace('R001', `R${n}`)).join('\n')}\n`);
  assert.ok(T.check(dir).problems.some((p) => p.includes('R1005 lies outside')));
  assert.equal(T.riskAdd(dir, 'next', { owner: 'o' }), 'R1006');
});
