import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as T from '../scripts/tracking.mjs';
import { groupOf, projectName } from '../scripts/links.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
let env = {};
// shop (holds the record), shop-bots and "Shop market": three repositories, one group.
function setup() {
  env = {};
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'docdd-links-')));
  const p = { top, shop: path.join(top, 'shop'), bots: path.join(top, 'shop-bots'), market: path.join(top, 'Shop market'), other: path.join(top, 'other') };
  for (const d of [p.shop, p.bots, p.market, p.other]) { fs.mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); }
  T.init(path.join(p.shop, 'documentation'));
  process.env.DOCDD_LINKS = path.join(top, 'links.json');
  process.env.DOCDD_STATE = path.join(top, 'state');
  fs.writeFileSync(process.env.DOCDD_LINKS, JSON.stringify({ groups: [{ name: 'shop', record: p.shop, projects: [path.join(top, 'shop*')] }] }));
  return p;
}
const later = (file, s = 5) => { const t = Date.now() / 1000 + s; fs.writeFileSync(file, 'x'); fs.utimesSync(file, t, t); };
const transcript = (p, ...commands) => {
  const f = path.join(p.top, 't.jsonl');
  fs.writeFileSync(f, commands.map((command) => JSON.stringify({ message: { content: [{ type: 'tool_use', input: { command } }] } })).join('\n'));
  return f;
};
const hook = (name, input) => {
  const r = spawnSync('node', [path.join(ROOT, 'adapters', 'claude-code', name)], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stderr, '');
  return r.stdout;
};
const stop = (input) => hook('stop-hook.mjs', input);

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

test('stop: a change in a project without a record must reach the group record', () => {
  const p = setup();
  assert.equal(stop({ cwd: p.bots }), '');
  later(path.join(p.bots, 'bot.py'));
  const { reason } = JSON.parse(stop({ cwd: p.bots }));
  assert.match(reason, /shop-bots:bot\.py/);
  assert.match(reason, /which of the others this change affects/);
  assert.ok(reason.includes(path.join(p.shop, 'documentation')));
  assert.equal(stop({ cwd: p.other }), '', 'unlinked projects are left alone');
});

test('stop: a sibling counts only when this session worked in it', () => {
  const p = setup();
  later(path.join(p.bots, 'bot.py'));
  later(path.join(p.bots, '.DS_Store'));
  assert.equal(stop({ cwd: p.shop, transcript_path: transcript(p, 'npm test', `ls ${p.shop}`) }), '', "another session's work");
  assert.match(JSON.parse(stop({ cwd: p.shop, transcript_path: transcript(p, `sed -i s/a/b/ ${p.bots}/bot.py`) })).reason, /1 file\(s\).*shop-bots:bot\.py/);
  assert.match(JSON.parse(stop({ cwd: p.shop, transcript_path: transcript(p, 'cd ../shop-bots && make') })).reason, /shop-bots:bot\.py/);
});

test('stop: committing does not hide unrecorded work; committing recorded work is fine', () => {
  const p = setup();
  later(path.join(p.shop, 'app.js'), 900);
  git(p.shop, 'add', 'app.js');
  env = { GIT_AUTHOR_DATE: new Date(Date.now() + 9e5).toISOString() };
  git(p.shop, 'commit', '-q', '-m', 'unrecorded');
  assert.match(JSON.parse(stop({ cwd: p.shop })).reason, /app\.js/);

  const q = setup();
  later(path.join(q.shop, 'app.js'), 20); // touched again by a branch switch
  git(q.shop, 'add', 'app.js');
  git(q.shop, 'commit', '-q', '-m', 'recorded a moment ago');
  assert.equal(stop({ cwd: q.shop }), '');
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
});

test('news: overview at the start, later only commits by others', () => {
  const p = setup();
  const news = (event, more = {}) => hook('linked-projects-hook.mjs', { hook_event_name: event, session_id: 's1', cwd: p.shop, ...more });
  const commit = (m) => { git(p.bots, 'commit', '-q', '--allow-empty', '-m', m); return git(p.bots, 'rev-parse', '--short=7', 'HEAD').trim(); };
  commit('first');
  assert.match(news('SessionStart'), /shop-bots[\s\S]*first/);
  assert.equal(news('UserPromptSubmit'), '');
  commit('from another session');
  assert.match(news('UserPromptSubmit'), /from another session/);
  assert.equal(news('UserPromptSubmit'), '', 'told once');
  const own = commit('mine');
  assert.equal(news('UserPromptSubmit', { transcript_path: transcript(p, `[main ${own}] mine`) }), '');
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

test('stop: worktrees count for the project they were made from', () => {
  const p = setup();
  git(p.bots, 'commit', '-q', '--allow-empty', '-m', 'start');
  const wt = path.join(p.top, 'work', 'bots-fix');
  git(p.bots, 'worktree', 'add', '-q', '-b', 'fix', wt);
  assert.equal(groupOf(wt).here, p.bots);
  later(path.join(wt, 'bot.py'));
  assert.match(JSON.parse(stop({ cwd: wt })).reason, /shop-bots:bot\.py/, 'session started in the worktree');
  assert.match(JSON.parse(stop({ cwd: p.shop, transcript_path: transcript(p, `edit ${wt}/bot.py`) })).reason, /shop-bots:bot\.py/, 'session started next door');
  assert.equal(stop({ cwd: p.shop, transcript_path: transcript(p, 'npm test') }), '', "another session's worktree");

  // The record is updated in a worktree of its own project.
  git(p.shop, 'add', '.'); git(p.shop, 'commit', '-q', '-m', 'record');
  const rec = path.join(p.top, 'work', 'shop-record');
  git(p.shop, 'worktree', 'add', '-q', '-b', 'record', rec);
  later(path.join(rec, 'documentation', 'note.md'), 60);
  assert.equal(stop({ cwd: p.shop, transcript_path: transcript(p, `edit ${wt}/bot.py`, `edit ${rec}/documentation/note.md`) }), '');
});
