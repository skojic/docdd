import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { groupOf } from '../scripts/links.mjs';
import { git, setup, transcript, stop, asks, STEP } from './helpers.mjs';

test('stop: reaching a linked project any way counts; reading, testing and committing do not', () => {
  const p = setup();
  for (const c of [`sed -i s/a/b/ ${p.bots}/bot.py`, 'cd ../shop-bots && touch bot.py', 'cd .. && sed -i s/a/b/ shop-bots/bot.py', 'for d in ../shop-b*; do touch $d/bot.py; done', 'touch ../shop-b*/bot.py']) assert.match(asks(p, p.shop, c), /shop-bots/, c);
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
  git(p.bots, 'worktree', 'remove', wt);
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
