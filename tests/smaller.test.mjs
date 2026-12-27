// Release 0.6: short reports, small fixes, small decisions by the agent, history left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as T from '../scripts/tracking.mjs';
import { git, setup, stop, transcript, later } from './helpers.mjs';

process.env.DOCDD_LINKS = path.join(os.tmpdir(), 'no-linked-projects.json');
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'tracking.mjs');
const fresh = () => { const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'docdd-small-'))); const dir = path.join(root, 'documentation'); T.init(dir); return { root, dir }; };
const read = (f) => fs.readFileSync(f, 'utf8');
const fixFiles = (dir) => fs.readdirSync(path.join(dir, 'fixes')).sort().map((f) => path.join(dir, 'fixes', f));
const tick = () => { const t = Date.now(); while (Date.now() - t < 3); }; // so that names sort as written
const written = (f) => fs.writeFileSync(f, read(f).replace(/^<!-- fill[\s\S]*?-->/gm, 'written'));
const cli = (cwd, ...a) => spawnSync('node', [SCRIPT, ...a], { cwd, encoding: 'utf8' });
const put = (f, sections) => fs.writeFileSync(f, Object.entries(sections).reduce((t, [n, c]) => t.replace(new RegExp(`(^## ${n}\\n)[\\s\\S]*?(?=^## |(?![\\s\\S]))`, 'm'), (_, h) => `${h}${c}\n\n`), read(f)));
const NONE = Object.fromEntries(['Goal', 'Steps', 'Current state', 'Decisions', 'Risks', 'Challenges', 'Bottlenecks', 'Proposals for improvement', 'Evidence'].map((s) => [s, 'none: nothing']));
const CHOICE = { Question: 'Q?', 'Option A': 'a', 'Option B': 'b', Affects: 'none: test' };
const iteration = (dir, title, sections = {}) => { const f = T.create(dir, 'iteration', title); put(f, { ...NONE, ...sections }); return f; };
const decision = (dir, title, sections = {}) => { const f = T.create(dir, 'decision', title); put(f, { ...CHOICE, ...sections }); return f; };

test('a long record gives a short report that says what it leaves out; open items are all there', () => {
  const { dir } = fresh();
  for (let i = 1; i <= 40; i++) {
    const id = String(i).padStart(3, '0');
    iteration(dir, `Iteration number ${i} with an ordinary title`); T.finishIteration(dir, `I${id}`);
    decision(dir, `Decision number ${i} with an ordinary title`); if (i !== 2) T.decide(dir, `D${id}`, 'accepted', 'Owner', 'yes');
    if (i <= 12) T.riskAdd(dir, `risk ${i}`, { owner: 'o' });
    T.fix(dir, `small thing ${i} · ok`);
  }
  const text = read(T.report(dir));
  assert.ok(text.length < 8000, String(text.length));
  assert.match(text, /D002 · Decision number 2 /, 'an old open one');
  for (let i = 1; i <= 12; i++) assert.match(text, new RegExp(`\\| R${String(i).padStart(3, '0')} \\|`));
  assert.match(text, /29 older not listed: `decisions\/`/);
  assert.match(text, /30 older not listed: `iterations\/`/);
  assert.match(text, /30 older not listed: `fixes\/`/);
  assert.match(text, /\| D040 \|/); assert.doesNotMatch(text, /\| D030 \|/);
});

test('status tells a new session where the work stands without a report', () => {
  const { dir } = fresh();
  iteration(dir, 'Login', { 'Current state': 'Login works.\nReset is missing.' }); T.finishIteration(dir, 'I001');
  decision(dir, 'Sessions'); T.decideByAgent(dir, 'D001', 'easy to undo');
  T.riskAdd(dir, 'tokens never expire', { owner: 'o' }); T.fix(dir, 'typo · ok');
  const s = T.status(dir);
  assert.match(s, /last finished: I001 Login \(\d{4}-\d\d-\d\d\)\n {2}current state then: Login works\. Reset is missing\./);
  assert.match(s, /latest decisions: D001 Sessions \(by the agent\)/);
  assert.match(s, /open risks: R001 tokens never expire/);
  assert.match(s, /small fixes: 1, the latest: .*typo · ok/);
});

test('a small fix is one command; it is checked, and two branches both keep theirs', () => {
  const { root, dir } = fresh();
  git(root, 'init', '-q', '-b', 'main');
  assert.equal(cli(root, 'fix', 'wrong label $1\non the page · fixed').status, 0);
  assert.match(read(fixFiles(dir)[0]), /^- \d{4}-\S+ · wrong label \$1 on the page · fixed\n$/);
  assert.equal(cli(root, 'fix', ' ').status, 2);
  assert.deepEqual(T.check(dir).problems, []);
  const commit = () => { git(root, 'add', '-A'); git(root, 'commit', '-qm', 'x'); };
  commit(); git(root, 'checkout', '-qb', 'b'); T.fix(dir, 'on b · ok'); commit();
  git(root, 'checkout', '-q', 'main'); T.fix(dir, 'on main · ok'); commit();
  git(root, 'merge', '-q', '--no-edit', 'b');
  assert.match(fixFiles(dir).map(read).join(''), /on main · ok[\s\S]*on b · ok|on b · ok[\s\S]*on main · ok/);
  assert.deepEqual(T.check(dir).problems, []);
  fs.writeFileSync(path.join(dir, 'fixes', 'x.md'), '- yesterday · by hand, see D009\n');
  const p = T.check(dir).problems.join('\n');
  assert.match(p, /fixes\/x\.md: fix ".*" has no full timestamp \(use: tracking\.mjs fix\)/); assert.match(p, /fixes\/x\.md: refers to D009/);
});

test('a fix counts as recording for the Stop hook', () => {
  const p = setup();
  const f = path.join(p.shop, 'a.js');
  later(f, 1);
  const ask = (...calls) => stop({ cwd: p.shop, transcript_path: transcript(p, { file: f }, ...calls) });
  assert.match(ask(), /for a small fix, tracking\.mjs fix/);
  later(f, -5);
  assert.equal(ask('node /skills/docdd/scripts/tracking.mjs fix "x · ok"'), '');
  process.env.DOCDD_LINKS = path.join(os.tmpdir(), 'no-linked-projects.json');
});

test('the agent decides with a reason; the report shows it once; the human can overrule it', () => {
  const { root, dir } = fresh();
  const f = decision(dir, 'Name of the helper');
  assert.throws(() => T.decideByAgent(dir, 'D001', ' '), /--reason/);
  assert.equal(cli(root, 'decide', 'D001', 'rejected', '--agent', '--reason', 'x').status, 2);
  assert.equal(cli(root, 'decide', 'D001', '--agent', '--reason', 'x', '--quote', 'yes').status, 2);
  assert.throws(() => T.decide(dir, 'D001', 'accepted', 'Agent', 'yes'), /names the human/);
  assert.equal(cli(root, 'decide', 'D001', '--agent', '--reason', 'costs $1, easy to undo').status, 0);
  assert.deepEqual(T.check(dir).problems, []);
  assert.throws(() => T.decideByAgent(dir, 'D001', 'again'), /already accepted/);
  const m = T.metrics(dir);
  assert.deepEqual([m.decisions_by_agent, m.decisions_under_60s, m.median_hours_proposed_to_decided], [1, 0, null]);
  const report = T.report(dir);
  const shown = read(report); fs.rmSync(report); // unfilled
  assert.match(shown, /## Decided by the agent, not shown in an earlier report\n- D001 · Name of the helper · \S+: costs \$1, easy to undo/);
  T.decide(dir, 'D001', 'rejected', 'Owner', 'no, the other one');
  const text = read(f);
  assert.match(text, /status: rejected/); assert.match(text, /decided_by: Owner/);
  assert.match(text, /^> no, the other one$/m); assert.match(text, /Before that, on \S+, decided by the agent: costs \$1, easy to undo/);
  assert.throws(() => T.decide(dir, 'D001', 'accepted', 'Owner', 'yes'), /already rejected/);
  assert.deepEqual(T.check(dir).problems, []);
});

test('the agent cannot replace a decision of the human, nor pass for one without a reason', () => {
  const { dir } = fresh();
  decision(dir, 'Old'); T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  const f = decision(dir, 'New'); T.decideByAgent(dir, 'D002', 'small');
  assert.throws(() => T.supersede(dir, 'D001', 'D002'), /human's decision/);
  T.decide(dir, 'D002', 'accepted', 'Owner', 'fine'); T.supersede(dir, 'D001', 'D002');
  decision(dir, 'Third'); T.decideByAgent(dir, 'D003', 'small');
  const g = f.replace('D002-new', 'D003-third');
  fs.writeFileSync(g, read(g).replace('Decided by the agent: small', 'Decided by the agent:'));
  assert.ok(T.check(dir).problems.some((p) => p.includes('without a reason')));
});

test('paths are checked in open work and current decisions, and once at the finish', () => {
  const { root, dir } = fresh();
  fs.mkdirSync(path.join(root, 'src')); for (const n of ['a.js', 'b.js']) fs.writeFileSync(path.join(root, 'src', n), 'x');
  iteration(dir, 'One', { Evidence: 'see `src/a.js` and `src/typo.js`' });
  assert.match(T.check(dir).problems.join(), /src\/typo\.js/);
  assert.throws(() => T.finishIteration(dir, 'I001'), /src\/typo\.js, which does not exist/);
  put(path.join(dir, 'iterations', fs.readdirSync(path.join(dir, 'iterations'))[0]), { Evidence: 'see `src/a.js`' });
  T.finishIteration(dir, 'I001');
  decision(dir, 'Old', { Affects: '- src/a.js' }); T.decide(dir, 'D001', 'accepted', 'O', 'yes');
  decision(dir, 'New', { Affects: '- src/b.js' }); T.decide(dir, 'D002', 'accepted', 'O', 'yes');
  fs.rmSync(path.join(root, 'src', 'a.js'));
  assert.deepEqual(T.check(dir).problems.length, 1, 'only the current decision D001');
  T.supersede(dir, 'D001', 'D002');
  assert.deepEqual(T.check(dir).problems, []);
});

test('every decision of the agent is shown in one report: also after a merge, and when a report is written again', () => {
  const { dir } = fresh();
  const section = (f) => read(f).match(/## Decided by the agent[^\n]*\n([\s\S]*?)\n\n/)[1];
  decision(dir, 'One'); T.decideByAgent(dir, 'D001', 'small');
  const first = T.report(dir);
  const again = T.report(dir);
  assert.match(section(again), /D001/, 'the unwritten one was replaced, or came first in another minute');
  if (first !== again) fs.rmSync(first);
  fs.writeFileSync(again, read(again).replace(/<!-- fill[\s\S]*?-->/g, 'written'));
  const f = decision(dir, 'From a branch'); T.decideByAgent(dir, 'D002', 'small');
  fs.writeFileSync(f, read(f).replace(/^decided: .*$/m, 'decided: 2020-01-01T10:00:00+01:00'));
  const next = T.report(dir);
  assert.notEqual(next, again); assert.match(read(again), /written/, 'a written report is never replaced');
  assert.match(section(next), /D002/); assert.doesNotMatch(section(next), /D001/);
  assert.ok(path.basename(next) > path.basename(again), 'and the newest sorts last');
});

test('comment marks in fixes and steps hide nothing; renumber looks into the fixes', () => {
  const { dir } = fresh();
  const lines = ['left an open <!-- in the page · fixed', 'second, see D001 · ok', 'removed a stray --> · ok'];
  T.create(dir, 'iteration', 'One');
  for (const l of lines) { tick(); T.fix(dir, l); T.step(dir, 'I001', l); }
  const m = T.metrics(dir);
  assert.deepEqual([m.small_fixes, m.steps_recorded_live], [3, 3]);
  assert.match(T.status(dir), /small fixes: 3, the latest: .*removed a stray --> · ok/);
  const f = decision(dir, 'Mine'); fs.writeFileSync(f.replace('mine', 'theirs'), read(f));
  assert.ok(T.renumber(dir, 'D001-theirs.md').mentions.some((x) => x.startsWith('fixes/')));
});

test('a fix corrected on one branch stays corrected after a merge, and the latest is the latest by time', () => {
  const { root, dir } = fresh();
  const commit = () => { git(root, 'add', '-A'); git(root, 'commit', '-qm', 'x'); };
  git(root, 'init', '-q', '-b', 'main'); T.fix(dir, 'in /Users/ana/x · ok'); commit();
  const [f] = fixFiles(dir);
  assert.doesNotMatch(path.basename(f), /ana/, 'the name repeats nothing of the text');
  git(root, 'checkout', '-qb', 'b'); fs.writeFileSync(f, read(f).replace('/Users/ana/x', '[...]').replace(/^- \S+/, '- 2020-01-01T10:00:00+01:00')); commit();
  git(root, 'checkout', '-q', 'main'); tick(); T.fix(dir, 'newest · ok'); commit();
  git(root, 'merge', '-q', '--no-edit', 'b');
  assert.doesNotMatch(fixFiles(dir).map(read).join(''), /ana/);
  assert.match(T.status(dir), /small fixes: 2, the latest: .*newest/);
});

test('when the human rejects what the agent decided, the decision it had replaced is in force again', () => {
  const { dir } = fresh();
  const f = decision(dir, 'Old'); T.decideByAgent(dir, 'D001', 'small');
  decision(dir, 'New'); T.decideByAgent(dir, 'D002', 'small'); T.supersede(dir, 'D001', 'D002');
  T.decide(dir, 'D002', 'rejected', 'Owner', 'no');
  assert.match(read(f), /^status: accepted$/m); assert.match(read(f), /^superseded_by:\s*$/m);
  decision(dir, 'Third'); T.decide(dir, 'D003', 'accepted', 'Owner', 'yes'); T.supersede(dir, 'D001', 'D003');
  assert.match(read(f), /^superseded_by: D003$/m);
  assert.deepEqual(T.check(dir).problems, []);
});

test("a human's quote is kept, also under the name of the agent", () => {
  const { dir } = fresh();
  const f = decision(dir, 'One'); T.decide(dir, 'D001', 'accepted', 'Owner', 'real words');
  fs.writeFileSync(f, read(f).replace(/^decided_by: .*$/m, 'decided_by: agent'));
  assert.deepEqual(T.check(dir).problems, []);
  assert.throws(() => T.decide(dir, 'D001', 'accepted', 'Owner', 'other'), /already|recorded/);
  assert.match(read(f), /> real words/); assert.equal(T.metrics(dir).decisions_by_agent, 0);
});

test('only a written report counts as shown, and an id given anew hides nothing', () => {
  const { dir } = fresh();
  const has = (f, title) => read(f).split('## Decided by the agent')[1].split('\n## ')[0].includes(title);
  const f = decision(dir, 'Mine'); T.decideByAgent(dir, 'D001', 'small');
  const old = (g, n) => { const to = path.join(dir, `state-report-2020-01-0${n}-1000.md`); fs.renameSync(g, to); return to; };
  const a = old(T.report(dir), 1); // left unwritten
  const b = old(T.report(dir), 2);
  assert.ok(has(b, 'Mine')); fs.rmSync(a); written(b);
  const g = T.report(dir); assert.ok(!has(g, 'Mine')); fs.rmSync(g);
  const theirs = f.replace('mine', 'theirs');
  fs.writeFileSync(theirs, read(f).replaceAll('Mine', 'Theirs')); T.renumber(dir, path.basename(f));
  const h = T.report(dir);
  assert.ok(has(h, 'Theirs')); assert.ok(!has(h, 'Mine'));
});

test('text copied into a report does not pass for an unwritten part', () => {
  const { dir } = fresh();
  T.fix(dir, 'report kept a <!-- fill --> mark · fixed');
  const f = T.report(dir);
  assert.ok(T.check(dir).problems.some((p) => p.includes('unfilled')));
  written(f); assert.deepEqual(T.check(dir).problems, []);
  assert.notEqual(T.report(dir), f);
});

test('a step may name a file that is gone by the end; evidence may when it says so', () => {
  const { root, dir } = fresh();
  fs.mkdirSync(path.join(root, 'src'));
  iteration(dir, 'One', { Evidence: 'tests pass without `src/old.js` (removed)' });
  T.step(dir, 'I001', 'deleted `src/old.js` · ok');
  assert.deepEqual(T.check(dir).problems, []);
  T.finishIteration(dir, 'I001');
});

test('the agent cannot replace a decision of the human through another one either', () => {
  const { dir } = fresh();
  for (const t of ['Old', 'Between', 'New']) decision(dir, t);
  T.decide(dir, 'D001', 'accepted', 'Owner', 'yes'); T.decideByAgent(dir, 'D003', 'small'); T.supersede(dir, 'D002', 'D003');
  assert.throws(() => T.supersede(dir, 'D001', 'D002'), /human's decision[\s\S]*decide D003/);
  T.decide(dir, 'D003', 'accepted', 'Owner', 'fine'); T.supersede(dir, 'D001', 'D002');
  assert.deepEqual(T.check(dir).problems, []);
});

test('a comment block between steps is no step, as before', () => {
  const { dir } = fresh();
  const f = iteration(dir, 'One'); put(f, { Steps: '' });
  T.step(dir, 'I001', 'names <!-- a mark · ok');
  fs.writeFileSync(f, read(f).replace(/(a mark · ok\n)/, '$1<!-- later:\n- not done yet\n-->\n'));
  T.step(dir, 'I001', 'second · ok');
  assert.deepEqual(T.check(dir).problems, []); assert.equal(T.metrics(dir).steps_recorded_live, 2);
});
