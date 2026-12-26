import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, later, stop, asks, STEP } from './helpers.mjs';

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
  assert.match(asks(p, p.bots, "python3 -c 'open(\"bot.py\",\"w\").write(1)'"), /shop-bots:bot\.py/);
});
