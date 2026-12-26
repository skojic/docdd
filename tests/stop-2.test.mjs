import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../scripts/tracking.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { groupOf } from '../scripts/links.mjs';
import { git, setup, later, transcript, stop, asks, answer, STEP } from './helpers.mjs';

test('stop: reaching a linked project any way counts; reading, testing and committing do not', () => {
  const p = setup();
  for (const c of [`sed -i s/a/b/ ${p.bots}/bot.py`, 'cd ../shop-bots && touch bot.py', 'cd .. && sed -i s/a/b/ shop-bots/bot.py', 'for d in ../shop-b*; do touch $d/bot.py; done', 'touch ../shop-b*/bot.py']) {
    later(path.join(p.bots, 'bot.py'), -3600);
    assert.match(asks(p, p.shop, c), /shop-bots/, c);
  }
  for (const c of ['cat ../shop-bots/bot.py', 'cd ../shop-bots && npm test', 'cd ../shop-bots && git commit -qam x && git push', 'cd ../shop-bots && gh pr merge 3 --squash && git pull', 'grep -r x ../shop-bots > /tmp/x', 'curl https://shop.com/shop-bots/x']) assert.equal(asks(p, p.shop, c), '', c);
});

test('stop: worktrees count for their project, also after they are removed', () => {
  const p = setup();
  git(p.bots, 'commit', '-q', '--allow-empty', '-m', 'start');
  const wt = path.join(p.top, 'work', 'fix');
  const add = `git -C ${p.bots} worktree add -b fix ${wt}`;
  git(p.bots, 'worktree', 'add', '-q', '-b', 'fix', wt);
  assert.deepEqual([groupOf(wt).here, groupOf(wt).place], [p.bots, wt]);
  assert.match(asks(p, wt, 'touch bot.py'), /shop-bots:bot\.py/);
  git(p.bots, 'worktree', 'remove', '--force', wt);
  assert.match(asks(p, p.shop, add, { file: `${wt}/bot.py` }), /shop-bots:bot\.py/, 'known from the command');
  assert.match(asks(p, p.shop, { file: path.join(p.top, '.worktrees', 'shop-bots-fix', 'bot.py') }), /shop-bots:bot\.py/, 'known from the name');

  git(p.shop, 'add', '.'); git(p.shop, 'commit', '-q', '-m', 'record');
  const rec = path.join(p.top, 'work', 'record');
  git(p.shop, 'worktree', 'add', '-q', '-b', 'record', rec);
  assert.equal(asks(p, p.shop, { file: `${p.bots}/bot.py` }, `cd ${rec} && ${STEP}`), '', 'recorded in a worktree of the record');

  const nested = path.join(p.bots, '.claude', 'worktrees', 'x');
  git(p.bots, 'worktree', 'add', '-q', '-b', 'x', nested);
  assert.deepEqual([groupOf(nested).here, groupOf(nested).place], [p.bots, nested]);
});

test('stop: committed work in the own project, and work of subagents', () => {
  const p = setup();
  assert.match(asks(p, p.shop, 'touch app.js', 'git add . && git commit -qm x'), /app\.js/);
  assert.equal(asks(p, p.shop, 'touch app.js', STEP, 'git add . && git commit -qm x'), '');
  fs.mkdirSync(path.join(p.top, 't', 'subagents'), { recursive: true });
  fs.renameSync(transcript(p, { file: `${p.bots}/bot.py` }), path.join(p.top, 't', 'subagents', 'agent-1.jsonl'));
  assert.match(asks(p, p.shop, 'ls'), /shop-bots:bot\.py/);
});

test('stop: what a command says it wrote is checked against the files', () => {
  const p = setup();
  fs.mkdirSync(path.join(p.bots, 'src'));
  for (const f of ['bot.py', 'src/a.py']) fs.writeFileSync(path.join(p.bots, f), 'x');
  fs.writeFileSync(path.join(p.bots, '.gitignore'), '.next/\n');
  git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-m', 'start');
  const soon = { at: 60 }; // the call starts after the files last changed: it did not change them
  for (const command of ['rm -rf src', 'touch bot.py', "sed -i '' s/a/b/ src/*.py", 'patch -p1 < x', 'rm -rf .next', 'touch gone.tmp']) assert.equal(answer(p, p.bots, { command, ...soon, error: true }), '', command);
  for (const command of ['touch bot.py', "sed -i '' s/a/b/ src/*.py", 'patch -p1 < x']) {
    for (const f of ['bot.py', 'src/a.py']) fs.writeFileSync(path.join(p.bots, f), 'y');
    assert.match(answer(p, p.bots, command), /shop-bots:/, command);
  }
  fs.rmSync(path.join(p.bots, 'src'), { recursive: true });
  assert.match(answer(p, p.bots, 'rm -rf src'), /shop-bots:src/);
});

test('stop: a step counts when a later part of its command failed, not when it never ran', () => {
  const p = setup();
  const step = `cd ${p.shop} && ${STEP}; npm test`;
  assert.equal(asks(p, p.bots, 'touch bot.py', { command: step, error: true }), '');
  assert.match(asks(p, p.bots, { command: 'touch bot.py', at: -90 }, { command: step, at: -60, error: true }), /bot\.py/);
});

test('stop: a folder with its own record inside a linked project; a member that is not the first checkout', () => {
  const p = setup();
  const sub = path.join(p.shop, 'sub');
  T.init(path.join(sub, 'documentation'));
  assert.match(asks(p, sub, 'touch ../app.js'), /\(app\.js|shop:app\.js/);
  assert.match(asks(p, sub, `touch ${p.bots}/bot.py`), /shop-bots:bot\.py/);
  assert.equal(asks(p, sub, 'touch x.js', STEP), '');

  git(p.other, 'commit', '-q', '--allow-empty', '-m', 'start');
  const bare = path.join(p.top, 'b.git'), m = path.join(p.top, 'm');
  git(p.top, 'clone', '-q', '--bare', p.other, bare);
  git(bare, 'worktree', 'add', '-q', '-b', 'a', path.join(p.top, 'first')); git(bare, 'worktree', 'add', '-q', '-b', 'm', m);
  T.init(path.join(p.market, 'documentation'));
  fs.writeFileSync(process.env.DOCDD_LINKS, JSON.stringify({ groups: [{ name: 'g', record: p.shop, projects: [p.shop, p.market, m] }] }));
  assert.ok(asks(p, p.market, { file: `${m}/x.py` }).includes(path.join(p.shop, 'documentation')));
});
