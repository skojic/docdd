import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as T from '../scripts/tracking.mjs';
import { git, setup, answer } from './helpers.mjs';

// The session writes a.js in a worktree and records through a script of its own, which the hook cannot read.
// Times are seconds from now; `work` is what happens in the worktree, commits included.
const ask = (work, { write = -60, keep = false, then } = {}) => {
  const p = setup();
  const doc = path.join(p.shop, 'documentation');
  T.fix(doc, 'an old fix · ok');
  git(p.shop, 'add', '.'); git(p.shop, 'commit', '-q', '-m', 'start');
  const wt = path.join(p.top, '.worktrees', 'shop-a');
  git(p.shop, 'worktree', 'add', '-q', '-b', 'a', wt);
  const put = (file, text = 'x\n') => { fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true }); fs.writeFileSync(path.join(wt, file), text); };
  const stamp = (s) => `${new Date(Date.now() + s * 1000).toISOString().slice(0, 19)}Z`;
  work({
    put,
    fix: (s, name = 'new') => put(`documentation/fixes/${name}.md`, `- ${stamp(s)} · a wrong label · fixed\n`),
    commit: () => { git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'work'); },
  });
  if (!keep) { git(p.shop, 'merge', '-q', '--no-edit', '--no-ff', 'a'); git(p.shop, 'worktree', 'remove', '--force', wt); }
  then?.(p);
  return answer(p, p.shop, { command: `git worktree add -b a ${wt}`, at: -90 }, { file: path.join(wt, 'a.js'), at: write }, { command: './record.sh', at: -30 });
};

test('work committed together with a later step counts as recorded, however the step was written', () => {
  const good = ({ put, fix, commit }) => { put('a.js'); fix(-30); commit(); };
  assert.equal(ask(good), '', 'merged, worktree gone');
  assert.equal(ask(good, { keep: true }), '', 'not merged yet');
});

test('work without a later step in its commits is still asked for', () => {
  assert.match(ask(({ put, commit }) => { put('a.js'); commit(); }), /a\.js/, 'no step at all');
  assert.match(ask(({ put, fix, commit }) => { put('a.js'); fix(-80); commit(); }), /a\.js/, 'the step is older than the work');
  assert.match(ask(({ put, fix, commit }) => { put('a.js'); commit(); fix(-30); commit(); }), /a\.js/, 'the step is in another commit');
  assert.match(ask(({ put, fix, commit }) => { put('a.js'); fix(-30); commit(); put('a.js', 'y\n'); commit(); }), /a\.js/, 'a second commit without a step');
  assert.match(ask(({ put, commit }) => { put('a.js'); put('documentation/note.md', '- 2999-01-01T00:00:00Z · not a step\n'); commit(); }), /a\.js/, 'a date outside iterations and fixes');
  const good = ({ put, fix, commit }) => { put('a.js'); fix(-30); commit(); };
  assert.match(ask(good, { then: (p) => fs.writeFileSync(path.join(p.shop, 'a.js'), 'more\n') }), /a\.js/, 'changed again and not committed');
});
