// Release 0.6: short reports, small fixes, small decisions by the agent, history left alone, private things named.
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
  assert.match(text, /30 older not listed: `fixes\.md`/);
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
  assert.match(read(path.join(dir, 'fixes.md')), /\n- \d{4}-\S+ · wrong label \$1 on the page · fixed\n$/);
  assert.equal(cli(root, 'fix', ' ').status, 2);
  assert.deepEqual(T.check(dir).problems, []);
  const commit = () => { git(root, 'add', '-A'); git(root, 'commit', '-qm', 'x'); };
  commit(); git(root, 'checkout', '-qb', 'b'); T.fix(dir, 'on b · ok'); commit();
  git(root, 'checkout', '-q', 'main'); T.fix(dir, 'on main · ok'); commit();
  git(root, 'merge', '-q', '--no-edit', 'b');
  assert.match(read(path.join(dir, 'fixes.md')), /on main · ok[\s\S]*on b · ok|on b · ok[\s\S]*on main · ok/);
  assert.deepEqual(T.check(dir).problems, []);
  fs.appendFileSync(path.join(dir, 'fixes.md'), '- yesterday · by hand, see D009\n');
  const p = T.check(dir).problems.join('\n');
  assert.match(p, /fixes\.md: fix ".*" has no full timestamp \(use: tracking\.mjs fix\)/); assert.match(p, /fixes\.md: refers to D009/);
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
  assert.match(shown, /## Decided by the agent, not shown in an earlier report\n- D001 · Name of the helper: costs \$1, easy to undo/);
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

test('privacy: new lines of a public record are named, old ones and private repositories are not', () => {
  const p = setup();
  const dir = path.join(p.shop, 'documentation');
  const origin = path.join(p.top, 'origin.git');
  try {
    T.fix(dir, 'old: /Users/ana/x and shop-bots · ok');
    git(p.shop, 'add', '-A'); git(p.shop, 'commit', '-qm', 'old'); git(p.top, 'init', '-q', '--bare', origin);
    git(p.shop, 'remote', 'add', 'origin', origin); git(p.shop, 'push', '-q', 'origin', 'main'); 
    process.env.DOCDD_VISIBILITY = 'public';
    assert.deepEqual(T.privacy(dir), []);
    T.fix(dir, 'in /Users/ana/y for ana@shop.no at 10.0.0.7 · ok'); T.fix(dir, 'like shop-bots · ok'); T.fix(dir, 'the shop itself, run by user@example.com · ok');
    let found = T.privacy(dir);
    assert.equal(found.length, 2, found.join('\n'));
    assert.match(found[0], /^documentation\/fixes\.md:\d+ holds a home folder and an e-mail address and an address in a private network; this repository is public/);
    assert.match(found[1], /the name of another project, shop-bots/);
    git(p.shop, 'add', '-A'); git(p.shop, 'commit', '-qm', 'new');
    assert.equal(T.privacy(dir).length, 2, 'committed, not pushed');
    const r = cli(p.shop, 'check');
    assert.equal(r.status, 0, 'a warning, not a failure'); assert.match(r.stdout, /PASS\n\(documentation\/fixes\.md/);
    process.env.DOCDD_VISIBILITY = 'private';
    assert.deepEqual(T.privacy(dir), []);
    T.create(dir, 'decision', `key ${'ghp'}_${'a1B2'.repeat(9)}`);
    found = T.privacy(dir);
    assert.ok(found.length && found.every((x) => /decisions\/D001.*password or key/.test(x)), 'keys in every repository, in files not added yet too');
  } finally { delete process.env.DOCDD_VISIBILITY; process.env.DOCDD_LINKS = path.join(os.tmpdir(), 'no-linked-projects.json'); }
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
  for (const l of lines) { T.fix(dir, l); T.step(dir, 'I001', l); }
  const m = T.metrics(dir);
  assert.deepEqual([m.small_fixes, m.steps_recorded_live], [3, 3]);
  assert.match(T.status(dir), /small fixes: 3, the latest: .*removed a stray --> · ok/);
  const f = decision(dir, 'Mine'); fs.writeFileSync(f.replace('mine', 'theirs'), read(f));
  assert.ok(T.renumber(dir, 'D001-theirs.md').mentions.some((x) => x.startsWith('fixes.md:')));
});

test('privacy: what a commit still holds is named after it was edited out; an unknown visibility is said', () => {
  const p = setup();
  const dir = path.join(p.shop, 'documentation');
  const commit = (m) => { git(p.shop, 'add', '-A'); git(p.shop, 'commit', '-qm', m); };
  try {
    commit('base'); git(p.top, 'init', '-q', '--bare', 'o.git'); git(p.shop, 'remote', 'add', 'origin', path.join(p.top, 'o.git')); git(p.shop, 'push', '-q', 'origin', 'main');
    const key = `${'ghp'}_${'a1B2'.repeat(9)}`;
    T.fix(dir, `key ${key} and /Users/ana/x · ok`); commit('oops');
    const f = path.join(dir, 'fixes.md'); fs.writeFileSync(f, read(f).replace(key, '[...]').replace('/Users/ana/x', '~')); commit('out');
    process.env.DOCDD_VISIBILITY = 'public';
    let found = T.privacy(dir).join('\n');
    assert.match(found, /fixes\.md:\d+ in commit \w+, changed since, holds what looks like a password or key; rewrite that commit/);
    assert.match(found, /in commit \w+, changed since, holds a home folder; this repository is public; rewrite/);
    process.env.DOCDD_VISIBILITY = 'unknown';
    T.fix(dir, '++ as in Shop market · ok');
    found = T.privacy(dir).join('\n');
    assert.match(found, /the name of another project, shop-market; whether this repository is public could not be found out/);
    git(p.shop, 'push', '-q', 'origin', 'main'); fs.rmSync(f);
    assert.deepEqual(T.privacy(dir), [], 'pushed: nothing new');
  } finally { delete process.env.DOCDD_VISIBILITY; process.env.DOCDD_LINKS = path.join(os.tmpdir(), 'no-linked-projects.json'); }
});

test('privacy: the repository pushed to is the one asked about, by any address; no answer is not "private"', () => {
  const { root, dir } = fresh();
  const bin = path.join(root, '..', `bin-${path.basename(root)}`); fs.mkdirSync(bin);
  const tool = (name, code) => { fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${code}\n`); fs.chmodSync(path.join(bin, name), 0o755); };
  tool('gh', 'echo "$3" >> "$ASKED"; case "$3" in github.com/me/pub) echo PUBLIC;; github.com/me/priv) echo PRIVATE;; *) exit 1;; esac');
  tool('ssh', 'case "$2" in work) echo "hostname github.com";; *) echo "hostname $2";; esac');
  const asked = path.join(bin, 'asked');
  git(root, 'init', '-q', '-b', 'main'); git(root, 'remote', 'add', 'upstream', 'https://github.com/other/pub.git'); git(root, 'remote', 'add', 'origin', 'x');
  T.fix(dir, 'in /Users/ana/x · ok');
  const old = process.env.PATH;
  const says = (url) => {
    git(root, 'remote', 'set-url', 'origin', url);
    const r = spawnSync('node', [SCRIPT, 'check'], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${old}`, ASKED: asked } });
    assert.equal(r.status, 0, r.stderr);
    return /repository is public\)/.test(r.stdout) ? 'public' : /could not be found out/.test(r.stdout) ? 'unknown' : 'silent';
  };
  for (const url of ['https://github.com/me/pub.git', 'https://token@github.com/me/pub', 'git@github.com:me/pub.git', 'work:me/pub.git', 'ssh://git@github.com:22/me/pub.git']) assert.equal(says(url), 'public', url);
  assert.equal(read(asked).trim().split('\n').length, 1, 'remembered');
  assert.equal(says('https://github.com/me/priv.git'), 'silent');
  assert.equal(says('https://github.com/me/nobody.git'), 'unknown');
  assert.equal(says('https://gitlab.com/me/pub.git'), 'unknown');
  assert.equal(says('/some/folder.git'), 'silent');
  assert.doesNotMatch(read(asked), /other/);
});
