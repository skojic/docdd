import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as T from '../scripts/tracking.mjs';
import { groupOf, projectName } from '../scripts/links.mjs';
import { shellWrites } from '../adapters/claude-code/session.mjs';
import { git, setup, later, transcript, hook } from './helpers.mjs';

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

test('what a shell command writes to', () => {
  const w = (c) => shellWrites(c, '/w/shop').writes.map((x) => x.path + (x.prefix ? '*' : ''));
  assert.deepEqual(w('cat ../bots/a.py | grep x; ls ../bots 2>/dev/null; git -C ../bots log > /dev/null 2>&1'), []);
  assert.deepEqual(w('grep x ../bots/a.py > /tmp/out.txt'), ['/tmp/out.txt']);
  assert.deepEqual(w('cp ../bots/a.py b.py && touch "c d.py"'), ['/w/shop/b.py', '/w/shop/c d.py']);
  assert.ok(w("cd .. && sed -i '' 's/a/b/' bots/a.py").includes('/w/bots/a.py'));
  assert.ok(w("cd ../bots && cat > new.py <<'EOF'\nx > y\nEOF").includes('/w/bots/new.py'));
  assert.ok(w("python3 - <<'EOF'\nopen('../bots/a.py','w').write('x')\nEOF").includes('/w/bots/a.py'));
  assert.deepEqual(w("python3 -c 'import json; print(json.load(open(\"../bots/a.json\")))'"), []);
  assert.deepEqual(w('echo "a > b"; test 1 -gt 0 && npm test; git commit -m "rm x"; gh pr merge 3 --squash'), []);
  assert.deepEqual(shellWrites('git -C ../bots worktree add -q -b fix ../wt/bots-fix origin/main', '/w/shop').worktrees, [{ path: '/w/wt/bots-fix', from: '/w/bots' }]);
});

test('Affects without a group: a colon does not excuse a missing path', () => {
  const p = setup();
  fs.writeFileSync(process.env.DOCDD_LINKS, '{}');
  const dir = path.join(p.shop, 'documentation');
  const f = T.create(dir, 'decision', 'X');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/## Question\n[\s\S]*$/, '## Question\nQ?\n\n## Option A\na\n\n## Option B\nb\n\n## Affects\n- app.js:handler\n'));
  T.decide(dir, 'D001', 'accepted', 'Owner', 'yes');
  assert.match(T.check(dir).problems.join(), /app\.js:handler, which does not exist/);
});
