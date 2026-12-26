import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shellWrites } from '../adapters/claude-code/session.mjs';

process.env.TMPDIR = '/tmp';
const run = (c) => shellWrites(c, '/w/shop');
// command → exactly what it writes to; a glob ends in *
const CASES = [
  ['cat ../bots/a.py | grep x; ls ../bots 2>/dev/null; git -C ../bots log > /dev/null 2>&1', []],
  ['rm -f /tmp/zz 2>/dev/null', ['/tmp/zz']],
  ['cp a.py ../bots/b.py 2>/dev/null', ['/w/bots/b.py']],
  ['make 2>&1 | tee build.log', ['/w/shop/build.log']],
  ['npm test > out.txt 2>&1; run &> all.txt', ['/w/shop/out.txt', '/w/shop/all.txt']],
  ['cp ../bots/a.py b.py && touch "c d.py" e2', ['/w/shop/b.py', '/w/shop/c d.py', '/w/shop/e2']],
  ["cd .. && sed -i '' 's/a/b/' bots/a.py", ['/w/bots/a.py']],
  ["sed -i s/a/b/ a.py; sed -i.bak -e 's/a/b/' -e 's/c/d/' b.py; perl -i -pe 's/x/y/' c.py; sed -n 1p d.py", ['/w/shop/a.py', '/w/shop/b.py', '/w/shop/c.py']],
  ["# don't\ntouch a.py # it's\n", ['/w/shop/a.py']],
  ['mkdir -p /tmp/x \\\n  && ls', ['/tmp/x']],
  ['echo "a > b"; test 1 -gt 0 && npm test; git commit -m "rm x"; gh pr merge 3 --squash', []],
  ["cd ../bots && cat > new.py <<'EOF'\nx > y\nrm z\nEOF\ntouch b.py", ['/w/bots/new.py', '/w/bots/b.py']],
  ["python3 - <<'EOF'\nopen('../bots/a.py','w').write('x')\nEOF", ['/w/bots/a.py']],
  ["python3 -c 'import json; print(json.load(open(\"../bots/a.json\")))'", []],
  ['echo x > "$TMPDIR/foo"; rm -rf "$unknown" "$other/x"; d=$(mktemp -d); touch $d/a', ['/tmp/foo']],
  ['P=/w; B=$P/bots; touch $B/a.py ${P}/c', ['/w/bots/a.py', '/w/c']],
  ['for f in ../bots/a ../bots/b; do touch $f.py; done; touch x-$n.py', ['/w/bots/a.py', '/w/bots/b.py', '/w/shop']],
  ['P=/w; rm $P/$r/$f', ['/w']],
  ['touch ../bo*/a.py', ['/w/bo*']],
  ['chmod +x a.sh; chmod 644 b.txt', ['/w/shop/a.sh', '/w/shop/b.txt']],
  ["cat > n.md <<'A'\nsee 'x/y.md'\nA\npython3 - <<'B'\np='c.md'; d=join(h, 'no.md'); g=glob('../b*')\nopen(p,'w').write('')\nB", ['/w/shop/n.md', '/w/shop/c.md']],
  ['npm ci; npm install; npm run build', []],
  ['npm install --save-exact x; npm install -g y', ['/w/shop/package.json']],
  ['for f in a b; do out="$out $f"; done; echo "$out"; PATH=$PATH:/x; echo $PATH; touch z', ['/w/shop/z']],
  ['cd "$(mktemp -d)" && touch x.js; cd /w/bots; touch y.js; cd $nope; rm z', ['/w/bots/y.js']],
  ['(cd ../bots && npm test); touch y.js; $(cd /tmp); touch z', ['/w/shop/y.js', '/w/shop/z']],
  ["perl -0pi -e 's/a/b/' a.py; sed --in-place s/a/b/ b.py; perl -MList::Util -e 1 c.py; patch -p1 < x.patch", ['/w/shop/a.py', '/w/shop/b.py', '/w/shop']],
  ['export P=/w; touch $P/a; if touch q; then echo; fi; timeout 5 touch t; env A=1 nice -n 5 touch n; while rm r; do x; done', ['/w/a', '/w/shop/q', '/w/shop/t', '/w/shop/n', '/w/shop/r']],
  ['bash -c "echo hi > ../bots/q.py"; P=/w; sh -c "cd $P/bots && touch a"; touch b; eval "touch c"', ['/w/bots/q.py', '/w/bots/a', '/w/shop/b', '/w/shop/c']],
  ["bash <<'E'\ncd ../bots\ntouch a\nE\nbash run.sh; bash -c", ['/w/bots/a']],
  ['cp -t ../bots a.py; mv --target-directory=../bots b.py', ['/w/bots', '/w/bots', '/w/shop/b.py']],
  ['echo x >| ../bots/a.txt; echo x >&out.txt; echo x >&2; echo y 2>&1; echo z 2>&-', ['/w/bots/a.txt', '/w/shop/out.txt']],
  ['rsync -a dist/ user@host:/var/www; cp a b:c', []],
  ["python3 -c 'import json; print(len(json.load(open(\"src/a.json\"))) > 3)'", []],
  ['cat > a.md <<"END-X"\nrm important.js\nEND-X\ntouch b; cat <<< "x"; cat <<E\nE\ntouch c', ['/w/shop/a.md', '/w/shop/b', '/w/shop/c']],
  ['git mv a b; git rm --cached c; git -C ../bots apply x.patch; git add d', ['/w/shop/a', '/w/shop/b', '/w/shop/c', '/w/bots']],
];
for (const [command, expected] of CASES) {
  test(`writes of: ${command.split('\n')[0].slice(0, 70)}`, () => assert.deepEqual(run(command).writes.map((x) => x.path + (x.prefix ? '*' : '')), expected));
}

test('long loops stay cheap', () => {
  const names = Array.from({ length: 60 }, (_, i) => `n${i}`).join(' ');
  const start = Date.now();
  run(`for f in ${names}; do for g in ${names}; do echo "$f $g $f $g $f $g"; done; done; ${'a="$a$a$a x"; '.repeat(60)}`);
  assert.ok(Date.now() - start < 1000);
});

test('worktrees a command adds', () => {
  assert.deepEqual(run('b=$(date +%s); git worktree add -b x ../work-$b').worktrees, []);
  assert.deepEqual(run('git -C ../bots worktree add -q -b fix ../wt/bots-fix origin/main').worktrees, [{ path: '/w/wt/bots-fix', from: '/w/bots' }]);
});

test('where a command writes a docdd record', () => {
  const r = (c) => run(c).records;
  assert.deepEqual(r('node /s/tracking.mjs step I001 "x"'), ['/w/shop']);
  assert.deepEqual(r('touch a; cd ../bots && node "/s/tracking.mjs" new iteration "x"'), ['/w/bots']);
  assert.deepEqual(r('T=/s/tracking.mjs; node $T check; node $T finish I001'), ['/w/shop']);
  assert.deepEqual(r('T() { node /s/tracking.mjs "$@"; }\ncd ../bots; T step I001 x'), ['/w/bots']);
  assert.deepEqual(r('T=/s/tracking.mjs; function trk { node $T "$@"; }\ntrk finish I001; trk check'), ['/w/shop']);
  assert.deepEqual(r('export R=/w/bots; cd $R && node /s/tracking.mjs step I001 x'), ['/w/bots']);
  assert.deepEqual(r("bash -c 'cd ../bots && node /s/tracking.mjs step I001 x'"), ['/w/bots']);
  assert.deepEqual(r('cd "$(git rev-parse --show-toplevel)" && node /s/tracking.mjs step I001 x'), ['/unknown-folder']);
  assert.deepEqual(r('node /s/tracking.mjs --dir ../bots/documentation step I001 x'), ['/w/bots']);
  assert.deepEqual(r('node /s/tracking.mjs check | grep -v report; cat /s/tracking.mjs; grep step /s/tracking.mjs; node /s/tracking.mjs status'), []);
});

test('where a command commits', () => {
  const c = (x) => run(x).commits.map((y) => y.folder);
  const subject = (x) => run(x).commits.map((y) => y.subject);
  assert.deepEqual(subject('git commit -qam "one two" -m body; M=three; git commit --message=x; git commit -m "$M"; git commit -F f; git rebase main'), ['one two', 'x', 'three', '', '']);
  assert.deepEqual(subject("git commit -q -m \"$(cat <<'E'\nfour\n\nbody\nE\n)\""), ['four']);
  assert.deepEqual(c('git -C ../bots commit -qm x; git -c a=b merge y; cd ../bots && gh pr merge 3 --squash'), ['/w/bots', '/w/shop', '/w/bots']);
  assert.deepEqual(c('grep -r commit docs; echo "git merge"; git log --merges; git status'), []);
});
