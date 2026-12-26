// Shared by the linked-projects tests, which are split in files so that they run side by side.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as T from '../scripts/tracking.mjs';
import { shellWrites } from '../adapters/claude-code/session.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, encoding: 'utf8' });
// shop (holds the record), shop-bots and "Shop market": three repositories, one group.
export function setup() {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'docdd-links-')));
  const p = { top, shop: path.join(top, 'shop'), bots: path.join(top, 'shop-bots'), market: path.join(top, 'Shop market'), other: path.join(top, 'other') };
  for (const d of [p.shop, p.bots, p.market, p.other]) { fs.mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); }
  T.init(path.join(p.shop, 'documentation'));
  process.env.DOCDD_LINKS = path.join(top, 'links.json');
  process.env.DOCDD_STATE = path.join(top, 'state');
  fs.writeFileSync(process.env.DOCDD_LINKS, JSON.stringify({ groups: [{ name: 'shop', record: p.shop, projects: [path.join(top, 'shop*')] }] }));
  return p;
}
export const at = (s) => new Date(Date.now() + s * 1000).toISOString();
export const later = (file, s = 5) => { const t = Date.now() / 1000 + s; fs.writeFileSync(file, 'x'); fs.utimesSync(file, t, t); };
// Calls in order, a second apart unless { at } says otherwise: a shell command, or { command | file, at, cwd, error }.
export const transcript = (p, ...calls) => {
  const f = path.join(p.top, 't.jsonl');
  fs.writeFileSync(f, calls.flatMap((c, i) => {
    const { command, file, at: s = i - calls.length, cwd = p.shop, error = false } = typeof c === 'string' ? { command: c } : c;
    const use = file ? { name: 'Edit', input: { file_path: file } } : { name: 'Bash', input: { command } };
    return [
      { cwd, timestamp: at(s), message: { content: [{ type: 'tool_use', id: `t${i}`, ...use }] } },
      { cwd, timestamp: at(s + 0.5), message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, is_error: error }] } },
    ].map((x) => JSON.stringify(x));
  }).join('\n'));
  return f;
};
export const hook = (name, input) => {
  const r = spawnSync('node', [path.join(ROOT, 'adapters', 'claude-code', name)], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stderr, '');
  return r.stdout;
};
export const stop = (input) => hook('stop-hook.mjs', input);

export const STEP = 'node /skills/docdd/scripts/tracking.mjs step I001 "done"';
// What the hook asks for after these calls. The files the commands write are made first, dated before the
// record, so that only the check of the session's calls sees them.
export const asks = (p, cwd, ...calls) => {
  for (const c of calls) {
    const command = typeof c === 'string' ? c : c.command;
    if (command && !/\b(?:rm|mkdir)\b/.test(command)) for (const w of shellWrites(command, cwd).writes) {
      if (!w.prefix && w.path.startsWith(p.top) && !fs.existsSync(w.path) && fs.existsSync(path.dirname(w.path))) later(w.path, -3600);
    }
  }
  return answer(p, cwd, ...calls);
};
export const answer = (p, cwd, ...calls) => { const out = stop({ cwd, transcript_path: transcript(p, ...calls.map((c) => (typeof c === 'string' ? { command: c, cwd } : { cwd, ...c }))) }); return out ? JSON.parse(out).reason : ''; };
