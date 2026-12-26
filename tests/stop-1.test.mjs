import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { groupOf } from '../scripts/links.mjs';
import * as T from '../scripts/tracking.mjs';
import { git, setup, later, stop, asks, STEP, answer } from './helpers.mjs';

test('stop: work in a project without a record is asked for in the shared record, until recorded there', () => {
  const p = setup();
  const reason = asks(p, p.bots, { file: `${p.bots}/bot.py` });
  assert.match(reason, /shop-bots:bot\.py/);
  assert.match(reason, /which of the others this change affects/);
  assert.ok(reason.includes(path.join(p.shop, 'documentation')));
  assert.equal(asks(p, p.bots, { file: `${p.bots}/bot.py` }, `cd ${p.shop} && ${STEP}`), '');
  assert.equal(asks(p, p.bots, { file: `${p.bots}/bot.py` }, { file: `${p.shop}/documentation/iterations/I001.md` }), '');
  assert.equal(asks(p, p.bots, `touch bot.py`, `cd ${p.shop}/documentation && echo x >> note.md`), '');
  assert.match(asks(p, p.bots, `cd ${p.shop} && ${STEP}`, 'touch bot.py'), /bot\.py/, 'recorded before, not after');
  assert.equal(asks(p, p.other, { file: `${p.bots}/bot.py` }), '', 'unlinked projects are left alone');
});

test('stop: changes of others are not this session\'s, whatever they do to files and branches', () => {
  const p = setup();
  later(path.join(p.bots, 'theirs.py'));
  assert.equal(asks(p, p.shop, { command: 'cd ../shop-bots && npm run dev', at: -100 }), '');
  assert.equal(asks(p, p.bots, 'npm test'), '');
  fs.rmSync(path.join(p.shop, 'documentation', 'risks.md'));
  assert.equal(asks(p, p.bots, 'npm test'), '', 'a broken shared record is its own session\'s concern');
  assert.match(asks(p, p.shop, 'ls'), /risks\.md: missing/);
});

test("stop: a documentation/ folder that is no record is the project's own content; build output is not work", () => {
  const p = setup();
  assert.match(asks(p, p.bots, { file: `${p.bots}/documentation/guide.md` }), /shop-bots:documentation\/guide\.md/);
  assert.equal(asks(p, p.bots, 'mkdir -p dist && touch dist/x.zip && npm ci && cp .dev.vars.example .dev.vars'), '');
  fs.writeFileSync(path.join(p.bots, 'bot.py'), 'x');
  assert.match(asks(p, p.bots, "python3 -c 'open(\"bot.py\",\"w\").write(1)'"), /shop-bots:bot\.py/);
});

test('stop: recording in one record leaves the others open; refused edits, scratch and ignored files are no work', () => {
  const p = setup();
  const api = path.join(p.top, 'shop-api');
  fs.mkdirSync(api); git(api, 'init', '-q', '-b', 'main'); T.init(path.join(api, 'documentation'));
  assert.match(asks(p, api, 'touch x.js', `cd ../shop && ${STEP}`), /x\.js/);
  assert.equal(asks(p, p.shop, { file: `${p.bots}/bot.py`, error: true }), '');
  assert.equal(asks(p, p.shop, 'git diff > /tmp/shop-diff.txt', 'rm /tmp/shop-diff.txt 2>/dev/null'), '');
  fs.writeFileSync(path.join(p.bots, '.gitignore'), '*.log\n.wrangler/\n');
  assert.equal(asks(p, p.bots, 'npm run dev > dev.log', 'touch .wrangler/x'), '');
  const wt = path.join(p.shop, '.claude', 'worktrees', 'x');
  assert.equal(asks(p, p.shop, { file: `${wt}/app.js` }, { file: `${wt}/documentation/iterations/I001.md` }), '', 'recorded in a worktree a tool made and removed');
  assert.match(asks(p, p.shop, { file: `${wt}/app.js` }), /app\.js/);
});

test('stop: tidying a worktree after recording is no work; recording behind an unknown cd counts', () => {
  const p = setup();
  fs.writeFileSync(path.join(p.bots, 'bot.py'), 'x'); git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-m', 'start');
  const wt = path.join(p.top, 'work', 'fix');
  const calls = [`git -C ${p.bots} worktree add -b fix ${wt}`, { file: `${wt}/bot.py` }, `cd ${p.shop} && ${STEP}`];
  assert.equal(answer(p, p.shop, ...calls, `rm -rf ${wt}`, `mkdir -p ${wt}/tmp`), '');
  assert.match(answer(p, p.shop, ...calls, `rm ${wt}/bot.py`), /shop-bots:bot\.py/);
  fs.appendFileSync(path.join(p.shop, 'documentation', 'README.md'), '\n'); // what the step writes
  assert.equal(answer(p, p.shop, { file: `${p.bots}/bot.py` }, `cd "$(git rev-parse --show-toplevel)" && ${STEP}`), '');
});

test('stop: other upper and lower case, submodules beside ignored files, projects without git', () => {
  const p = setup();
  if (fs.existsSync(p.bots.toUpperCase())) {
    assert.equal(groupOf(path.join(p.top, 'SHOP'))?.here, p.shop);
    assert.match(answer(p, p.shop, { file: path.join(p.top, 'SHOP-BOTS', 'q.py') }), /shop-bots:q\.py/);
  }
  git(p.other, 'commit', '-q', '--allow-empty', '-m', 'start');
  git(p.bots, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', p.other, 'sm');
  fs.writeFileSync(path.join(p.bots, '.gitignore'), '*.log\n');
  const reason = answer(p, p.shop, { file: `${p.bots}/x.log` }, { file: `${p.bots}/sm/a` });
  assert.ok(reason.includes('sm/a') && !reason.includes('x.log'), reason);

  const files = path.join(p.top, 'shop-files');
  fs.mkdirSync(files);
  assert.equal(answer(p, p.shop, `rm -f ${files}/nothing`, `patch -d ${files} -p1 < x`), '');
  fs.writeFileSync(path.join(files, 'a.txt'), 'x');
  assert.match(answer(p, p.shop, `cd ${files} && patch -p1 < x`), /shop-files:/);
});

test('stop: sessions and steps in a worktree that was removed since', () => {
  const p = setup();
  const wt = path.join(p.top, '.worktrees', 'shop-fix');
  assert.equal(answer(p, p.shop, { file: `${wt}/app.js` }, `cd ${wt} && ${STEP}`), '');
  assert.match(answer(p, wt, { file: `${wt}/app.js` }), /app\.js/);
  assert.match(answer(p, path.join(p.top, '.worktrees', 'shop-bots-x'), { file: `${p.top}/.worktrees/shop-bots-x/bot.py` }), /shop-bots:bot\.py/);
  assert.equal(answer(p, path.join(p.top, 'gone', 'x'), 'ls'), '');
});

test('stop: tracked files count, whatever their name; local ones do not', () => {
  const p = setup();
  for (const f of ['build/gen.py', '.env.example', 'src/target/a.py']) { fs.mkdirSync(path.dirname(path.join(p.bots, f)), { recursive: true }); fs.writeFileSync(path.join(p.bots, f), 'x'); }
  git(p.bots, 'add', '-f', '.'); git(p.bots, 'commit', '-q', '-m', 'start');
  for (const f of ['build/gen.py', '.env.example', 'src/target/a.py']) assert.ok(answer(p, p.shop, { file: path.join(p.bots, f) }).includes(`shop-bots:${f}`), f);
  for (const f of ['build/out.js', '.env', '.env.local', '.dev.vars', '.DS_Store']) assert.equal(answer(p, p.shop, { file: path.join(p.bots, f) }), '', f);
});

test("stop: after its worktree is gone, a session is not asked about others' uncommitted files", () => {
  const p = setup();
  const wt = path.join(p.top, '.worktrees', 'shop-fix');
  later(path.join(p.shop, 'theirs.js'), 60);
  assert.equal(answer(p, wt, { file: `${wt}/app.js` }, `cd ${wt} && ${STEP}`), '');
  assert.match(answer(p, p.shop, 'ls'), /theirs\.js/);
});
