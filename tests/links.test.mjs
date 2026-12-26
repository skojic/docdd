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
const at = (s) => new Date(Date.now() + s * 1000).toISOString();
const later = (file, s = 5) => { const t = Date.now() / 1000 + s; fs.writeFileSync(file, 'x'); fs.utimesSync(file, t, t); };
// Each call is a command, or { command, from, to, cwd } with seconds from now.
const transcript = (p, ...calls) => {
  const f = path.join(p.top, 't.jsonl');
  fs.writeFileSync(f, calls.map((c, i) => {
    const { command, from, to, cwd } = typeof c === 'string' ? { command: c } : c;
    const use = { cwd: cwd || p.shop, ...(from !== undefined && { timestamp: at(from) }), message: { content: [{ type: 'tool_use', name: 'Bash', id: `t${i}`, input: { command } }] } };
    const result = { ...(to !== undefined && { timestamp: at(to) }), message: { content: [{ type: 'tool_result', tool_use_id: `t${i}` }] } };
    return JSON.stringify(use) + (to !== undefined ? '\n' + JSON.stringify(result) : '');
  }).join('\n'));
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

test('stop: committing does not hide unrecorded work; other commits and recorded work are fine', () => {
  const p = setup();
  later(path.join(p.shop, 'app.js'), 900);
  git(p.shop, 'add', 'app.js');
  env = { GIT_AUTHOR_DATE: at(900) };
  git(p.shop, 'commit', '-q', '-m', 'unrecorded');
  const mine = transcript(p, { command: 'git add app.js && git commit -q -m x', from: 890, to: 910 });
  assert.match(JSON.parse(stop({ cwd: p.shop, transcript_path: mine })).reason, /app\.js/);
  const pulled = transcript(p, { command: 'git pull', from: 890, to: 910 });
  assert.equal(stop({ cwd: p.shop, transcript_path: pulled }), '', "a pulled commit is its author's work");

  const q = setup();
  later(path.join(q.shop, 'app.js'), 20); // touched again by a branch switch
  git(q.shop, 'add', 'app.js');
  git(q.shop, 'commit', '-q', '-m', 'recorded a moment ago');
  assert.equal(stop({ cwd: q.shop, transcript_path: transcript(q, { command: 'git commit -m x', from: -5, to: 5 }) }), '');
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
  assert.equal(news('UserPromptSubmit', { transcript_path: transcript(p, { command: `git -C ${p.bots} commit -q -m mine`, from: -3, to: 3 }) }), '', 'also when git printed nothing');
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
  assert.equal(stop({ cwd: p.shop, transcript_path: transcript(p, { command: `edit ${wt}/bot.py`, from: 4, to: 6 }, { command: `edit ${rec}/documentation/note.md`, from: 58, to: 61 }) }), '');
});

test('stop: reading next door is not working there, nor is work done there at another time', () => {
  const p = setup();
  later(path.join(p.shop, 'app.js'), 100);
  const from = (...calls) => stop({ cwd: p.bots, transcript_path: transcript(p, ...calls.map((c) => ({ cwd: p.bots, ...c }))) });
  assert.equal(from({ command: `cat ${p.shop}/documentation/risks.md | head -5 2>/dev/null` }), '');
  assert.equal(from({ command: 'curl https://shop.com/shop/x > page.html' }), '');
  assert.equal(from({ command: `touch ${p.shop}/other.js`, from: 10, to: 20 }), '', 'written by someone else, later');
  assert.match(from({ command: `touch ${p.shop}/app.js`, from: 95, to: 105 }), /app\.js/);
  assert.match(from({ command: 'cd .. && sed -i s/a/b/ shop/app.js', from: 95, to: 105 }), /app\.js/, 'through the parent folder');
  assert.match(from({ command: 'for d in ../sho*; do touch $d/app.js; done', from: 95, to: 105 }), /app\.js/, 'through a glob');
  assert.equal(from({ command: 'cd .. && make', from: 10, to: 20 }), '');
});

test('stop: each project is checked against the record that owns it', () => {
  const p = setup();
  const api = path.join(p.top, 'shop-api');
  fs.mkdirSync(api); git(api, 'init', '-q', '-b', 'main'); T.init(path.join(api, 'documentation'));
  later(path.join(p.bots, 'bot.py'));
  const t = transcript(p, { command: `touch ${p.bots}/bot.py`, cwd: api });
  const { reason } = JSON.parse(stop({ cwd: api, transcript_path: t }));
  assert.ok(reason.includes(path.join(p.shop, 'documentation')) && !reason.includes(path.join(api, 'documentation')), reason);
  later(path.join(p.shop, 'documentation', 'note.md'), 60);
  assert.match(stop({ cwd: api, transcript_path: t }), /bot\.py/, "another session's note does not cover this work");
  const noted = transcript(p, { command: `touch ${p.bots}/bot.py`, cwd: api, from: 4, to: 6 }, { command: 'node tracking.mjs step I001 "bot"', cwd: p.shop, from: 50, to: 61 });
  assert.equal(stop({ cwd: api, transcript_path: noted }), '', 'recorded in the shared record');
});

test('stop: a broken shared record is not the concern of a session that did nothing', () => {
  const p = setup();
  fs.rmSync(path.join(p.shop, 'documentation', 'risks.md'));
  assert.equal(stop({ cwd: p.bots, transcript_path: transcript(p, { command: 'npm test', cwd: p.bots }) }), '');
  assert.match(stop({ cwd: p.shop, transcript_path: transcript(p, 'ls') }), /risks\.md: missing/);
});

test("stop: a documentation/ folder that is no record is the project's own content", () => {
  const p = setup();
  fs.mkdirSync(path.join(p.bots, 'documentation'));
  later(path.join(p.bots, 'documentation', 'guide.md'));
  assert.match(stop({ cwd: p.bots, transcript_path: transcript(p, 'ls') }), /shop-bots:documentation\/guide\.md/);
});

test('stop: a new worktree does not make the record look fresh', () => {
  const p = setup();
  git(p.shop, 'add', '.');
  env = { GIT_AUTHOR_DATE: at(-3600), GIT_COMMITTER_DATE: at(-3600) };
  git(p.shop, 'commit', '-q', '-m', 'record');
  const t = Date.now() / 1000 - 1800;
  fs.writeFileSync(path.join(p.shop, 'app.js'), 'x'); fs.utimesSync(path.join(p.shop, 'app.js'), t, t);
  const wt = path.join(p.top, 'work', 'fix');
  git(p.shop, 'worktree', 'add', '-q', '-b', 'fix', wt);
  assert.match(stop({ cwd: p.shop, transcript_path: transcript(p, `git worktree add ${wt}`) }), /app\.js/);
});

test('bare clones, submodules and folders inside one repository', () => {
  const p = setup();
  T.init(path.join(p.other, 'documentation'));
  git(p.other, 'add', '.'); git(p.other, 'commit', '-q', '-m', 'start');
  const bare = path.join(p.top, 'b.git'), wt = path.join(p.top, 'wt');
  git(p.top, 'clone', '-q', '--bare', p.other, bare); git(bare, 'worktree', 'add', '-q', wt);
  later(path.join(wt, 'a.js'));
  assert.match(stop({ cwd: wt }), /1 file\(s\).*\(a\.js\)/);
  const parent = path.join(p.top, 'parent'); fs.mkdirSync(parent); git(parent, 'init', '-q');
  git(parent, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', p.other, 'sm');
  later(path.join(parent, 'sm', 'a.js'));
  assert.match(stop({ cwd: path.join(parent, 'sm') }), /\(a\.js\)/);

  const mono = path.join(p.top, 'mono');
  for (const d of ['pk1', 'pk2/src']) fs.mkdirSync(path.join(mono, d), { recursive: true });
  git(mono, 'init', '-q'); T.init(path.join(mono, 'pk1', 'documentation'));
  fs.writeFileSync(process.env.DOCDD_LINKS, JSON.stringify({ groups: [{ name: 'mono', record: `${mono}/pk1`, projects: [`${mono}/pk*`] }] }));
  assert.equal(groupOf(path.join(mono, 'pk2', 'src')).here, path.join(mono, 'pk2'));
  later(path.join(mono, 'pk2', 'src', 'b.js'));
  assert.match(stop({ cwd: path.join(mono, 'pk2') }), /pk2:src\/b\.js/);
});

test("stop: subagents' work is the session's work", () => {
  const p = setup();
  later(path.join(p.bots, 'bot.py'));
  const main = transcript(p, 'ls');
  assert.equal(stop({ cwd: p.shop, transcript_path: main }), '');
  fs.mkdirSync(path.join(p.top, 't', 'subagents'), { recursive: true });
  fs.renameSync(main, path.join(p.top, 'keep'));
  fs.renameSync(transcript(p, `touch ${p.bots}/bot.py`), path.join(p.top, 't', 'subagents', 'agent-1.jsonl'));
  fs.renameSync(path.join(p.top, 'keep'), main);
  assert.match(stop({ cwd: p.shop, transcript_path: main }), /bot\.py/);
});

test('stop: amending the commit that holds the record does not make it stale', () => {
  const p = setup();
  git(p.shop, 'add', '.');
  env = { GIT_AUTHOR_DATE: at(-3600), GIT_COMMITTER_DATE: at(-3600) };
  git(p.shop, 'commit', '-q', '-m', 'record');
  env = {};
  later(path.join(p.shop, 'app.js'), -600);
  later(path.join(p.shop, 'documentation', 'note.md'), -60);
  git(p.shop, 'add', 'documentation'); git(p.shop, 'commit', '-q', '--amend', '--no-edit');
  assert.equal(stop({ cwd: p.shop, transcript_path: transcript(p, 'ls') }), '');
});

test('stop: work merged from a worktree that is gone still needs its step', () => {
  const p = setup();
  git(p.bots, 'commit', '-q', '--allow-empty', '-m', 'start');
  const wt = path.join(p.top, 'work', 'fix');
  git(p.bots, 'worktree', 'add', '-q', '-b', 'fix', wt);
  fs.writeFileSync(path.join(wt, 'bot.py'), 'x');
  git(wt, 'add', '.');
  env = { GIT_AUTHOR_DATE: at(-600) };
  git(wt, 'commit', '-q', '-m', 'fix');
  env = {};
  git(p.bots, 'merge', '-q', 'fix'); git(p.bots, 'worktree', 'remove', wt);
  assert.match(stop({ cwd: p.shop, transcript_path: transcript(p, { command: `cd ${wt} && git commit -q -m fix`, from: -605, to: -595 }) }), /shop-bots:bot\.py/);
});

test('a worktree inside the project folder is its own place', () => {
  const p = setup();
  git(p.bots, 'commit', '-q', '--allow-empty', '-m', 'start');
  const wt = path.join(p.bots, '.claude', 'worktrees', 'x');
  git(p.bots, 'worktree', 'add', '-q', '-b', 'x', wt);
  later(path.join(p.bots, 'theirs.py'));
  assert.equal(groupOf(wt).place, wt);
  assert.equal(stop({ cwd: wt, transcript_path: transcript(p, { command: 'npm test', cwd: wt }) }), '');
  later(path.join(wt, 'mine.py'));
  assert.match(stop({ cwd: wt, transcript_path: transcript(p, { command: 'npm test', cwd: wt }) }), /1 file\(s\).*shop-bots:mine\.py/);
});

test('folders of one repository: worktrees map to each other, and news stays in its folder', () => {
  const p = setup();
  const mono = path.join(p.top, 'mono');
  for (const d of ['pk1', 'pk2']) { fs.mkdirSync(path.join(mono, d), { recursive: true }); fs.writeFileSync(path.join(mono, d, 'f'), 'x'); }
  git(mono, 'init', '-q', '-b', 'main'); T.init(path.join(mono, 'pk1', 'documentation'));
  git(mono, 'add', '.'); git(mono, 'commit', '-q', '-m', 'start');
  fs.writeFileSync(process.env.DOCDD_LINKS, JSON.stringify({ groups: [{ name: 'mono', record: `${mono}/pk1`, projects: [`${mono}/pk*`] }] }));
  const wt = path.join(p.top, 'wt');
  git(mono, 'worktree', 'add', '-q', '-b', 'w', wt);
  later(path.join(wt, 'pk2', 'a.js'));
  const edit = { command: 'touch a.js', cwd: path.join(wt, 'pk2'), from: 4, to: 6 };
  assert.match(stop({ cwd: path.join(wt, 'pk2'), transcript_path: transcript(p, edit) }), /pk2:a\.js/);
  later(path.join(wt, 'pk1', 'documentation', 'note.md'), 60);
  const note = { command: 'echo x >> ../pk1/documentation/note.md', cwd: path.join(wt, 'pk2'), from: 58, to: 61 };
  assert.equal(stop({ cwd: path.join(wt, 'pk2'), transcript_path: transcript(p, edit, note) }), '');

  const news = (event) => hook('linked-projects-hook.mjs', { hook_event_name: event, session_id: 'm', cwd: path.join(mono, 'pk1') });
  news('SessionStart');
  fs.writeFileSync(path.join(mono, 'pk1', 'g'), 'x'); git(mono, 'add', '.'); git(mono, 'commit', '-q', '-m', 'only pk1');
  assert.equal(news('UserPromptSubmit'), '');
  fs.writeFileSync(path.join(mono, 'pk2', 'g'), 'x'); git(mono, 'add', '.'); git(mono, 'commit', '-q', '-m', 'in pk2');
  assert.match(news('UserPromptSubmit'), /pk2[\s\S]*in pk2/);
});
