import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as T from '../scripts/tracking.mjs';
import { groupOf } from '../scripts/links.mjs';
import { git, setup, later, hook, stop, asks, STEP } from './helpers.mjs';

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
