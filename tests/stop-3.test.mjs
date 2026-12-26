import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as T from '../scripts/tracking.mjs';
import { groupOf } from '../scripts/links.mjs';
import { git, setup, later, transcript, hook, stop, asks, answer, STEP } from './helpers.mjs';

test('stop: only a real write to the record counts as recording', () => {
  const p = setup();
  const edit = { file: `${p.bots}/bot.py`, at: -90 };
  for (const c of [`cd ${p.shop} && node "/s/tracking.mjs" check`, `cat ${p.shop}/documentation/risks.md && npm test`, { command: `cd ${p.shop} && ${STEP}`, error: true, at: -60 }, `cd ${p.shop} && git add documentation && git commit -qm x`]) assert.match(asks(p, p.shop, edit, c), /bot\.py/, JSON.stringify(c));
});

test('stop: each project is asked for in the record that owns it', () => {
  const p = setup();
  const api = path.join(p.top, 'shop-api');
  fs.mkdirSync(api); git(api, 'init', '-q', '-b', 'main'); T.init(path.join(api, 'documentation'));
  const reason = asks(p, api, { file: `${p.bots}/bot.py` });
  assert.ok(reason.includes(path.join(p.shop, 'documentation')) && !reason.includes(path.join(api, 'documentation')), reason);
  assert.match(asks(p, api, { file: `${p.bots}/bot.py` }, `cd ${api} && ${STEP}`), /bot\.py/, 'recorded in the wrong record');
  assert.ok(asks(p, p.shop, { file: `${api}/x.js` }).includes(path.join(api, 'documentation')));
});

test('bare clones, submodules, folders of one repository, unreadable folders', () => {
  const p = setup();
  T.init(path.join(p.other, 'documentation'));
  git(p.other, 'add', '.'); git(p.other, 'commit', '-q', '-m', 'start');
  const bare = path.join(p.top, 'b.git'), wt = path.join(p.top, 'wt');
  git(p.top, 'clone', '-q', '--bare', p.other, bare); git(bare, 'worktree', 'add', '-q', wt);
  later(path.join(wt, 'a.js'));
  assert.match(asks(p, wt, 'ls'), /1 file\(s\).*\(a\.js\)/);
  const parent = path.join(p.top, 'parent'); fs.mkdirSync(parent); git(parent, 'init', '-q');
  git(parent, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', p.other, 'sm');
  later(path.join(parent, 'sm', 'a.js'));
  assert.match(asks(p, path.join(parent, 'sm'), 'ls'), /\(a\.js\)/);

  const locked = path.join(p.top, 'shop-files', 'locked');
  fs.mkdirSync(locked, { recursive: true }); fs.chmodSync(locked, 0);
  assert.match(asks(p, p.shop, { file: `${p.bots}/bot.py` }), /bot\.py/);
  fs.chmodSync(locked, 0o700);

  const mono = path.join(p.top, 'mono');
  for (const d of ['pk1', 'pk2/src']) { fs.mkdirSync(path.join(mono, d), { recursive: true }); fs.writeFileSync(path.join(mono, d, 'f'), 'x'); }
  git(mono, 'init', '-q', '-b', 'main'); T.init(path.join(mono, 'pk1', 'documentation'));
  git(mono, 'add', '.'); git(mono, 'commit', '-q', '-m', 'start');
  fs.writeFileSync(process.env.DOCDD_LINKS, JSON.stringify({ groups: [{ name: 'mono', record: `${mono}/pk1`, projects: [`${mono}/pk*`] }] }));
  assert.equal(groupOf(path.join(mono, 'pk2', 'src')).here, path.join(mono, 'pk2'));
  const mwt = path.join(p.top, 'mono-wt');
  git(mono, 'worktree', 'add', '-q', '-b', 'w', mwt);
  assert.match(asks(p, path.join(mwt, 'pk2'), 'touch a.js'), /pk2:a\.js/);
  assert.equal(asks(p, path.join(mwt, 'pk2'), 'touch a.js', 'echo x >> ../pk1/documentation/note.md'), '');

  const news = (event) => hook('linked-projects-hook.mjs', { hook_event_name: event, session_id: 'm', cwd: path.join(mono, 'pk1') });
  news('SessionStart');
  fs.writeFileSync(path.join(mono, 'pk1', 'g'), 'x'); git(mono, 'add', '.'); git(mono, 'commit', '-q', '-m', 'only pk1');
  assert.equal(news('UserPromptSubmit'), '');
});

test('news: a cut list says so, and a session that starts again hears what it missed', () => {
  const p = setup();
  const news = (event) => hook('linked-projects-hook.mjs', { hook_event_name: event, session_id: 'c', cwd: p.shop });
  const add = () => { for (let i = 0; i < 8; i++) git(p.bots, 'commit', '-q', '--allow-empty', '-m', `other${i}`); };
  add(); news('SessionStart');
  fs.writeFileSync(path.join(p.bots, 'a'), 'x'); git(p.bots, 'add', '.');
  for (let i = 0; i < 8; i++) { fs.writeFileSync(path.join(p.bots, 'a'), `${i}`); git(p.bots, 'commit', '-q', '-a', '-m', `next${i}`); }
  assert.match(news('SessionStart'), /New commits[\s\S]*next7[\s\S]*and 3 more/);
  assert.equal(news('UserPromptSubmit'), '');
});

test('news: only real commits of this session are left out; other projects are remembered; hundreds of branches', () => {
  const p = setup();
  const news = (cwd, event = 'UserPromptSubmit', ...calls) => hook('linked-projects-hook.mjs', { hook_event_name: event, session_id: 'k', cwd, transcript_path: transcript(p, ...calls) });
  const commit = (name) => { fs.writeFileSync(path.join(p.bots, name), 'x'); git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-m', name); };
  commit('start'); news(p.shop, 'SessionStart');
  commit('others');
  assert.match(news(p.shop, undefined, { command: 'grep -r commit docs', at: 0 }), /others/);
  commit('mine');
  assert.equal(news(p.shop, undefined, { command: `cd ${p.bots} && git commit -qam mine`, at: 0 }), '');
  news(p.bots);
  commit('while-away');
  assert.match(news(p.shop), /while-away/);

  const tree = git(p.bots, 'rev-parse', 'HEAD^{tree}').trim();
  const now = Math.floor(Date.now() / 1000);
  let feed = '';
  for (let i = 0; i < 520; i++) feed += `commit refs/heads/b${i}\ncommitter T <t@example.com> ${now} +0000\ndata 4\n${1000 + i}\nM 040000 ${tree} \n\n`;
  execFileSync('git', ['fast-import', '--quiet'], { cwd: p.bots, input: feed });
  assert.match(news(p.shop), /and 515 more/);
  assert.equal(news(p.shop), '');
});

test('a mistake in the group list: named at the start, and nothing else breaks', () => {
  const p = setup();
  for (const [text, says] of [['null', /must be a list/], ['{"groups":{"shop":{}}}', /must be a list/], ['{', /cannot be read/], [JSON.stringify({ groups: [null, { projects: [3] }, { name: 'shop', record: p.shop, projects: [p.bots] }] }), /group 1, 2 left out[\s\S]*shop-bots/]]) {
    fs.writeFileSync(process.env.DOCDD_LINKS, text);
    assert.equal(T.check(path.join(p.shop, 'documentation')).code, 0);
    assert.equal(answer(p, p.shop, 'ls'), '');
    assert.match(hook('linked-projects-hook.mjs', { hook_event_name: 'SessionStart', session_id: 'w', cwd: p.shop }), says);
  }
});

test('news: the commit of another session during an own commit or pull is shown; the own one is not', () => {
  const p = setup();
  const news = (result, command) => {
    const f = transcript(p, { command, at: 0 });
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"is_error":false', `"is_error":false,"content":${JSON.stringify(result)}`));
    return hook('linked-projects-hook.mjs', { hook_event_name: 'UserPromptSubmit', session_id: 'o', cwd: p.shop, transcript_path: f });
  };
  const commit = (name) => { git(p.bots, 'commit', '-q', '--allow-empty', '-m', name); fs.writeFileSync(path.join(p.bots, name), 'x'); git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-m', name); return git(p.bots, 'rev-parse', '--short', 'HEAD').trim(); };
  commit('start'); news('', 'ls');
  commit('theirs');
  assert.match(news('', `git -C ${p.bots} pull`), /theirs/);
  commit('theirs2'); const own = commit('own');
  const out = news(`[main ${own}] own\n 1 file changed`, `cd ${p.bots} && npm test && git commit -F msg`);
  assert.ok(out.includes('theirs2') && !/ own$/m.test(out), out);
});

test('hooks survive a locked folder in the list, signed commits and a state folder that cannot be written', () => {
  const p = setup();
  const start = () => hook('linked-projects-hook.mjs', { hook_event_name: 'SessionStart', session_id: 's', cwd: p.shop });
  const locked = path.join(p.top, 'locked');
  fs.mkdirSync(locked); fs.chmodSync(locked, 0);
  fs.writeFileSync(process.env.DOCDD_LINKS, JSON.stringify({ groups: [{ name: 'x', record: p.other, projects: [`${locked}/*`] }, { name: 'shop', record: p.shop, projects: [`${p.top}/shop*`] }] }));
  try {
    assert.match(start(), /cannot list .*locked[\s\S]*shop-bots/);
    assert.equal(T.check(path.join(p.shop, 'documentation')).code, 0);
    assert.match(asks(p, p.shop, `touch ${p.bots}/bot.py`), /bot\.py/);
  } finally { fs.chmodSync(locked, 0o700); }

  const key = path.join(p.top, 'key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
  git(p.bots, 'config', 'log.showSignature', 'true'); git(p.bots, 'config', 'gpg.format', 'ssh'); git(p.bots, 'config', 'user.signingkey', key);
  git(p.bots, 'add', '.'); git(p.bots, 'commit', '-q', '-S', '-m', 'signed');
  assert.match(start(), / signed$/m);

  fs.writeFileSync(path.join(p.top, 'file'), 'x');
  process.env.DOCDD_STATE = path.join(p.top, 'file', 'state');
  assert.match(start(), /shop-bots[\s\S]*cannot be written/);
});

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
