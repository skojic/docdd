import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as T from '../scripts/tracking.mjs';
import { git, setup, stop } from './helpers.mjs';

// A session that records through a script of its own, which the text of its commands does not show. Times are
// seconds after its start, two minutes ago.
function session(project = 'shop') {
  const p = setup();
  const root = p[project], start = Math.floor(Date.now() / 1000) - 120, calls = [];
  if (project !== 'shop') T.init(path.join(root, 'documentation'));
  T.fix(path.join(root, 'documentation'), 'an old fix · ok');
  const s = {
    p, root, wt: path.join(p.top, '.worktrees', `${path.basename(root)}-a`),
    iso: (t) => `${new Date((start + t) * 1000).toISOString().slice(0, 19)}Z`,
    put: (dir, file, text = 'x\n') => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); },
    step: (dir, t, name = 'new') => s.put(dir, `documentation/fixes/${name}.md`, `- ${s.iso(t)} · a wrong label · fixed\n`),
    commit: (dir, t, subject = 'work') => {
      git(dir, 'add', '-A');
      execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', subject], { cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: s.iso(t) } });
    },
    merge: () => { git(root, 'merge', '-q', '--no-edit', '--no-ff', 'a'); git(root, 'worktree', 'remove', '--force', s.wt); },
    call: (t, input, error = false, cwd = s.wt) => calls.push({ t, input: typeof input === 'string' ? { command: input } : input, error, cwd }),
    reason: () => {
      const file = path.join(p.top, 't.jsonl');
      fs.writeFileSync(file, calls.flatMap(({ t, input, error, cwd }, i) => [
        { cwd, timestamp: new Date((start + t) * 1000 + 300).toISOString(), message: { content: [{ type: 'tool_use', id: `t${i}`, name: input.command ? 'Bash' : 'Edit', input }] } },
        { cwd, timestamp: new Date((start + t + 3) * 1000).toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, is_error: error }] } },
      ]).map((x) => JSON.stringify(x)).join('\n'));
      const out = stop({ cwd: p.shop, transcript_path: file });
      return out ? JSON.parse(out).reason : '';
    },
  };
  fs.writeFileSync(path.join(p.top, 'record.sh'), '#!/bin/sh\nnode /s/docdd/scripts/tracking.mjs "$@"\n');
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'start');
  git(root, 'worktree', 'add', '-q', '-b', 'a', s.wt);
  s.call(0, `git worktree add -b a ${s.wt}`, false, root);
  return s;
}
// Writes a.js at 20, records at 40 and commits both at 60.
function work(s, { edit = { file_path: path.join(s.wt, 'a.js') }, run = '../../record.sh step I001 "done"', error } = {}) {
  s.put(s.wt, 'a.js', 'one\n2\n3\n4\n5\n6\n7\n'); s.call(20, edit);
  s.step(s.wt, 41); s.call(40, run, error);
  s.commit(s.wt, 61); s.call(60, 'git add -A && git commit -q -m "work"');
}

test('a step a script wrote counts once a commit of this session holds it', () => {
  let s = session(); work(s);
  assert.equal(s.reason(), '', 'not merged yet');
  s.merge();
  assert.equal(s.reason(), '', 'merged, worktree gone');
  s = session(); work(s, { error: true });
  assert.equal(s.reason(), '', 'the script failed after recording');
  s = session(); work(s, { edit: 'npx prettier --write .' });
  assert.equal(s.reason(), '', 'a command on the whole folder');
  for (const run of ['B=../..; $B/record.sh fix "x"', 'bash ../../record.sh fix "x"', 'cd ../.. && ./record.sh fix "x"', 'bash -c "../../record.sh fix x"']) {
    s = session(); work(s, { run });
    assert.equal(s.reason(), '', run);
  }
});

test('a step a script wrote: what others do with the same file changes nothing', () => {
  const s = session();
  s.put(s.root, 'a.js', '1\n2\n3\n4\n5\n6\n7\n'); s.commit(s.root, -600, 'before');
  git(s.wt, 'merge', '-q', 'main');
  s.put(s.root, 'a.js', '1\n2\n3\n4\n5\n6\nseven\n'); s.commit(s.root, -300, 'meanwhile');
  work(s); s.merge();
  s.put(s.root, 'a.js', 'later\n'); s.commit(s.root, 80, 'by someone else');
  const other = path.join(s.p.top, '.worktrees', 'shop-b');
  git(s.root, 'worktree', 'add', '-q', '-b', 'b', other); s.put(other, 'a.js', 'not committed\n'); fs.utimesSync(path.join(other, 'a.js'), 1, 1);
  assert.equal(s.reason(), '');
});

test('without such a step the hook still asks', () => {
  let s = session();
  s.put(s.wt, 'a.js'); s.call(20, { file_path: path.join(s.wt, 'a.js') });
  s.commit(s.wt, 61); s.call(60, 'git add -A && git commit -q -m "work"');
  assert.match(s.reason(), /a\.js/, 'no step');
  s.step(s.wt, 41); s.commit(s.wt, 71, 'by someone else');
  assert.match(s.reason(), /a\.js/, 'the step is in a commit of another session');

  s = session();
  s.step(s.wt, 11); s.call(10, '../../record.sh step I001 "done"');
  s.put(s.wt, 'a.js'); s.call(20, { file_path: path.join(s.wt, 'a.js') });
  s.commit(s.wt, 61); s.call(60, 'git add -A && git commit -q -m "work"');
  assert.match(s.reason(), /a\.js/, 'the step came before the work');

  s = session(); work(s);
  s.put(s.wt, 'b.js'); s.call(80, { file_path: path.join(s.wt, 'b.js') });
  const reason = s.reason();
  assert.match(reason, /b\.js/, 'more work after the step'); assert.doesNotMatch(reason, /a\.js/);

  s = session();
  s.put(s.wt, 'a.js'); s.call(20, { file_path: path.join(s.wt, 'a.js') });
  s.put(s.wt, 'documentation/note.md', `- ${s.iso(41)} · not a step\n`); s.call(40, '../../record.sh step I001 "done"');
  s.commit(s.wt, 61); s.call(60, 'git add -A && git commit -q -m "work"');
  assert.match(s.reason(), /a\.js/, 'a dated line outside iterations and fixes');
});

test('a step counts only for the command that ran the script', () => {
  for (const run of ['npm test', 'cat ../../record.sh', 'node ../../gone.mjs']) {
    const s = session(); work(s, { run });
    assert.match(s.reason(), /a\.js/, `another session's step, taken into the commit: ${run}`);
  }
  const s = session();
  s.call(40, '../../record.sh step I001 "done"'); s.step(s.wt, 41);
  s.put(s.wt, 'a.js'); s.call(40.2, { file_path: path.join(s.wt, 'a.js') });
  s.commit(s.wt, 61); s.call(60, 'git add -A && git commit -q -m "work"');
  assert.match(s.reason(), /a\.js/, 'an edit that overlaps the script');
});

test('a step a script wrote: the record it went into is still checked', () => {
  for (const [project, merged] of [['shop', false], ['bots', true]]) {
    const s = session(project);
    fs.appendFileSync(path.join(s.wt, 'documentation', 'risks.md'), '<<<<<<< HEAD\n');
    work(s);
    if (merged) s.merge();
    const reason = s.reason();
    assert.match(reason, /fails its check[\s\S]*risks\.md/, project);
    assert.doesNotMatch(reason, /a\.js/, project);
  }
});
