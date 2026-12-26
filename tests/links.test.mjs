import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as T from '../scripts/tracking.mjs';
import { groupOf, projectName, git as gitOf } from '../scripts/links.mjs';
import { shellWrites } from '../adapters/claude-code/session.mjs';
import { git, setup, transcript, hook, asks } from './helpers.mjs';

test('a group is found from any member or subfolder; new siblings join; strangers and worktrees do not', () => {
  const p = setup();
  fs.mkdirSync(path.join(p.bots, 'kit'));
  assert.equal(groupOf(path.join(p.bots, 'kit')).here, p.bots);
  assert.equal(groupOf(p.bots).record, p.shop);
  assert.equal(groupOf(p.other), null);
  fs.mkdirSync(path.join(p.top, 'shop-new'));
  fs.mkdirSync(path.join(p.top, 'shop-worktree')); fs.writeFileSync(path.join(p.top, 'shop-worktree', '.git'), 'gitdir: x');
  assert.deepEqual(groupOf(p.shop).projects.map(projectName).sort(), ['shop', 'shop-bots', 'shop-market', 'shop-new']);
});

test('Affects: project:path is checked in the linked project', () => {
  const p = setup();
  fs.writeFileSync(path.join(p.bots, 'bot.py'), 'x');
  const dir = path.join(p.shop, 'documentation');
  const f = T.create(dir, 'decision', 'X');
  const write = (affects) => {
    let t = fs.readFileSync(f, 'utf8');
    for (const [s, c] of Object.entries({ Question: 'Q?', 'Option A': 'a', 'Option B': 'b', Affects: affects })) t = t.replace(new RegExp(`(^## ${s}\\n)[\\s\\S]*?(?=^## )`, 'm'), `$1${c}\n\n`);
    fs.writeFileSync(f, t);
  };
  write('- shop-bots:bot.py'); T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  assert.deepEqual(T.check(dir).problems, []);
  write('- shop-bots:gone.py'); assert.match(T.check(dir).problems[0], /does not exist in .*shop-bots/);
  write('- nowhere:bot.py'); assert.match(T.check(dir).problems[0], /not linked/);
  write('- shop-api:bot.py'); assert.deepEqual(T.check(dir).problems, [], 'a member that is not on this machine');
  git(p.bots, 'commit', '-q', '--allow-empty', '-m', 'start');
  const wt = path.join(p.top, 'work', 'w');
  git(p.bots, 'worktree', 'add', '-q', '-b', 'w', wt);
  fs.writeFileSync(path.join(wt, 'new.py'), 'x');
  write('- shop-bots:new.py'); assert.deepEqual(T.check(dir).problems, [], 'still on a branch in a worktree');
  git(wt, 'add', '.'); git(wt, 'commit', '-q', '-m', 'new'); git(p.bots, 'worktree', 'remove', wt);
  assert.deepEqual(T.check(dir).problems, [], 'on a branch that is not checked out');
  git(p.bots, 'branch', '-q', '-D', 'w'); assert.match(T.check(dir).problems[0], /does not exist/);
});

test('news: overview at the start, later only commits by others', () => {
  const p = setup();
  const news = (event, more = {}) => hook('linked-projects-hook.mjs', { hook_event_name: event, session_id: 's1', cwd: p.shop, ...more });
  const commit = (m) => { fs.writeFileSync(path.join(p.bots, m), m); git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-m', m); };
  commit('first');
  assert.match(news('SessionStart'), /shop-bots[\s\S]*first/);
  assert.equal(news('UserPromptSubmit'), '');
  commit('from another session');
  assert.match(news('UserPromptSubmit'), /from another session/);
  assert.equal(news('UserPromptSubmit'), '', 'told once');
  commit('mine');
  assert.equal(news('UserPromptSubmit', { transcript_path: transcript(p, { command: `git -C ${p.bots} commit -q -m mine`, at: 0 }) }), '', 'also when git printed nothing');
  for (let i = 0; i < 22; i++) commit(`old${i}`);
  git(p.bots, 'switch', '-q', '-c', 'side'); commit('side 1'); git(p.bots, 'switch', '-q', 'main');
  news('UserPromptSubmit');
  git(p.bots, 'branch', '-q', '-D', 'side');
  assert.equal(news('UserPromptSubmit'), '', 'deleting a branch is no news');
  assert.equal(hook('linked-projects-hook.mjs', { hook_event_name: 'SessionStart', cwd: p.other }), '');
});

test('records made under the old name stay records; new ones carry the new name', () => {
  const p = setup();
  const readme = path.join(p.shop, 'documentation', 'README.md');
  const text = fs.readFileSync(readme, 'utf8');
  assert.match(text, /^<!-- docdd schema: 2/);
  fs.writeFileSync(readme, text.replace('<!-- docdd schema', '<!-- noni-documentation-tracking schema'));
  assert.equal(T.recordInfo(path.dirname(readme)).schema, 2);
  assert.equal(T.check(path.dirname(readme)).code, 0);
});


test('Affects without a group: a colon does not excuse a missing path', () => {
  const p = setup();
  const dir = path.join(p.shop, 'documentation');
  const f = T.create(dir, 'decision', 'X');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/## Question\n[\s\S]*$/, '## Question\nQ?\n\n## Option A\na\n\n## Option B\nb\n\n## Affects\n- app.js:handler\n- main.tf:x\n- shop.com:a.js\n- https://x.y/z\n- shop-bots:bot.py\n'));
  T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  fs.writeFileSync(path.join(p.bots, 'bot.py'), 'x');
  fs.writeFileSync(process.env.DOCDD_LINKS, '{}');
  const problems = T.check(dir).problems.join();
  assert.match(problems, /app\.js:handler, which does not exist/);
  assert.doesNotMatch(problems, /shop\.com/);
  assert.match(problems, /main\.tf:x/); assert.match(problems, /https:/);
  assert.match(T.check(dir).notes.join(), /not checked.*shop-bots:bot\.py/);
  assert.doesNotMatch(problems, /shop-bots/, 'a linked project cannot be checked without the group list');
});

test('groups: the record belongs to its group, a project may be in two, names may repeat, a pattern may be a whole folder', () => {
  const p = setup();
  const links = (...groups) => fs.writeFileSync(process.env.DOCDD_LINKS, JSON.stringify({ groups }));
  links({ name: 'g', record: p.shop, projects: [p.bots, p.other] });
  assert.deepEqual(groupOf(p.bots).projects, [p.other, p.shop, p.bots].sort());
  assert.match(asks(p, p.bots, 'touch bot.py'), /bot\.py/);

  T.init(path.join(p.market, 'documentation'));
  links({ name: 'one', record: p.shop, projects: [p.shop, p.bots] }, { name: 'two', record: p.market, projects: [p.shop, p.other] });
  const both = groupOf(p.shop);
  assert.deepEqual(both.projects, [p.market, p.shop, p.bots, p.other].sort());
  assert.deepEqual([both.recordOf(p.bots), both.recordOf(p.other)], [p.shop, p.market]);

  links({ name: 'all', record: p.shop, projects: [`${p.top}/*`] });
  assert.ok(groupOf(p.shop).expects('zeta'));

  for (const d of ['a/web', 'b/web']) fs.mkdirSync(path.join(p.top, d), { recursive: true });
  fs.writeFileSync(path.join(p.top, 'b/web/i.js'), 'x');
  links({ name: 'webs', record: p.shop, projects: [`${p.top}/a/web`, `${p.top}/b/web`] });
  const dir = path.join(p.shop, 'documentation');
  const f = T.create(dir, 'decision', 'X');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/## Question\n[\s\S]*$/, '## Question\nQ?\n\n## Option A\na\n\n## Option B\nb\n\n## Affects\n- web:i.js\n'));
  T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  assert.deepEqual(T.check(dir).problems, []);
});

test('news: own commits are not news; many branches do not slow a prompt', () => {
  const p = setup();
  const news = (event, more = {}) => hook('linked-projects-hook.mjs', { hook_event_name: event, session_id: 'n', cwd: p.shop, ...more });
  fs.writeFileSync(path.join(p.bots, 'a'), 'x'); git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-m', 'a');
  const head = git(p.bots, 'rev-parse', 'HEAD').trim();
  for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(p.bots, '.git', 'refs', 'heads', `b${i}`), head + '\n');
  news('SessionStart');
  const start = Date.now();
  assert.equal(news('UserPromptSubmit'), '');
  assert.ok(Date.now() - start < 3000);
  fs.writeFileSync(path.join(p.bots, 'c'), 'x'); git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-m', 'c', '--date=2026-01-01T10:00:00');
  assert.equal(news('UserPromptSubmit', { transcript_path: transcript(p, { command: `git -C ${p.bots} commit -q -m c --date=2026-01-01T10:00:00`, at: 0 }) }), '');
});

test('Affects: a deleted file is not excused by a merged branch; a git hook asks the right repository', () => {
  const p = setup();
  fs.writeFileSync(path.join(p.bots, 'new.py'), 'x'); fs.writeFileSync(path.join(p.bots, 'keep'), 'x');
  git(p.bots, 'add', 'keep'); git(p.bots, 'commit', '-q', '-m', 'start');
  git(p.bots, 'checkout', '-q', '-b', 'side'); git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-m', 'new'); git(p.bots, 'checkout', '-q', 'main');
  const dir = path.join(p.shop, 'documentation');
  const f = T.create(dir, 'decision', 'X');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/## Question\n[\s\S]*$/, '## Question\nQ?\n\n## Option A\na\n\n## Option B\nb\n\n## Affects\n- shop-bots:new.py\n'));
  T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  process.env.GIT_DIR = path.join(p.shop, '.git'); process.env.GIT_INDEX_FILE = path.join(p.shop, '.git', 'index');
  try { assert.deepEqual(T.check(dir).problems, []); } finally { delete process.env.GIT_DIR; delete process.env.GIT_INDEX_FILE; }
  git(p.bots, 'merge', '-q', '--no-ff', '-m', 'merge', 'side'); git(p.bots, 'rm', '-q', 'new.py'); git(p.bots, 'commit', '-q', '-m', 'gone');
  assert.match(T.check(dir).problems.join(), /new\.py, which does not exist/);
});

test('Affects: every branch is asked when there is no main one; git settings from the environment stay', () => {
  const p = setup();
  git(p.bots, 'checkout', '-q', '-b', 'develop');
  fs.writeFileSync(path.join(p.bots, 'bot.py'), 'x'); git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-m', 'start');
  git(p.bots, 'checkout', '-q', '--orphan', 'pages'); git(p.bots, 'rm', '-q', '-r', '-f', '.');
  const dir = path.join(p.shop, 'documentation');
  const f = T.create(dir, 'decision', 'X');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/## Question\n[\s\S]*$/, '## Question\nQ?\n\n## Option A\na\n\n## Option B\nb\n\n## Affects\n- shop-bots:bot.py\n'));
  T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  assert.deepEqual(T.check(dir).problems, []);

  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'docdd.test', GIT_CONFIG_VALUE_0: 'kept' });
  try { assert.equal(gitOf(p.shop, 'config', 'docdd.test')?.trim(), 'kept'); } finally { for (const k of ['COUNT', 'KEY_0', 'VALUE_0']) delete process.env[`GIT_CONFIG_${k}`]; }
});
