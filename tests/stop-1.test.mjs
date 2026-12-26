import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as T from '../scripts/tracking.mjs';
import { git, setup, later, stop, asks, STEP } from './helpers.mjs';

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
