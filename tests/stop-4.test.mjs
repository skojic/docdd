import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { git, setup, answer } from './helpers.mjs';

test('files a pull put back are not the session\'s work; its own changes in the same command are', () => {
  // The pull brings docs/a.md and docs/b.md, written elsewhere an hour ago; `run` is what the command really does.
  const ask = (command, run, when = '2020-01-01T00:00:00Z') => {
    const p = setup();
    const origin = path.join(p.top, 'origin.git'), away = path.join(p.top, 'away');
    git(p.shop, 'config', 'user.name', 'T'); git(p.shop, 'config', 'user.email', 't@example.com');
    git(p.shop, 'add', '.'); git(p.shop, 'commit', '-q', '-m', 'start');
    git(p.top, 'clone', '-q', '--bare', p.shop, origin); git(p.top, 'clone', '-q', origin, away);
    git(p.shop, 'remote', 'add', 'origin', origin); git(p.shop, 'fetch', '-q'); git(p.shop, 'branch', '-q', '-u', 'origin/main');
    fs.mkdirSync(path.join(away, 'docs'));
    for (const f of ['a.md', 'b.md']) fs.writeFileSync(path.join(away, 'docs', f), 'same\n');
    git(away, 'add', '.');
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'docs'], { cwd: away, env: { ...process.env, GIT_COMMITTER_DATE: when } });
    git(away, 'push', '-q');
    fs.mkdirSync(path.join(p.shop, 'docs')); fs.writeFileSync(path.join(p.shop, 'docs', 'a.md'), 'same\n');
    const text = command.replaceAll('OUT', path.join(p.top, 'out'));
    execFileSync('sh', ['-c', run?.replaceAll('OUT', path.join(p.top, 'out')) || text], { cwd: p.shop });
    return answer(p, p.shop, { command: text, at: -0.5 });
  };
  for (const pull of ['git pull -q --ff-only', 'git fetch -q && git merge -q origin/main']) {
    assert.equal(ask(`mv docs OUT && ${pull}`), '', pull);
    assert.equal(ask(`mv docs/a.md OUT && ${pull}`), '', pull);
  }
  assert.match(ask('mv docs OUT && git pull -q --ff-only && echo more >> docs/b.md'), /docs/);
  assert.match(ask('mv docs OUT && git pull -q --ff-only && echo new > docs/c.md'), /docs/);
  // Committed during the command and pulled back: the session's own.
  assert.match(ask('mv docs OUT && git pull -q --ff-only', undefined, new Date(Date.now() + 1000).toISOString()), /docs/);
});
