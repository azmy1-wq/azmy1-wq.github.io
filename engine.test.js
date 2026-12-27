// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, expandMatrix, simulate, criticalPath, review, MAX_RUNS } = require('./engine.js');

const flow = jobs => parse('on: push\njobs:\n' + jobs);
const job = (id, needs = '') => `  ${id}:\n    runs-on: ubuntu-latest\n${needs && `    needs: ${needs}\n`}    steps:\n      - run: echo\n`;
const rules = text => review(parse(text)).map(f => f.rule);

test('matrix: no matrix is one run', () => assert.deepEqual(expandMatrix(undefined).runs, [{}]));
test('matrix: every combination of the axes', () => {
  const { runs } = expandMatrix({ os: ['a', 'b'], node: [18, 20, 22] });
  assert.equal(runs.length, 6);
  assert.deepEqual(runs[0], { os: 'a', node: 18 });
});
test('matrix: exclude removes partial matches', () =>
  assert.equal(expandMatrix({ os: ['a', 'b'], node: [18, 20], exclude: [{ os: 'b' }] }).runs.length, 2));
test('matrix: include follows the example in the GitHub documentation', () => {
  const { runs } = expandMatrix({
    fruit: ['apple', 'pear'], animal: ['cat', 'dog'],
    include: [{ color: 'green' }, { color: 'pink', animal: 'cat' }, { fruit: 'apple', shape: 'circle' }, { fruit: 'banana' }, { fruit: 'banana', animal: 'cat' }],
  });
  assert.deepEqual(runs, [
    { fruit: 'apple', animal: 'cat', color: 'pink', shape: 'circle' },
    { fruit: 'apple', animal: 'dog', color: 'green', shape: 'circle' },
    { fruit: 'pear', animal: 'cat', color: 'pink' },
    { fruit: 'pear', animal: 'dog', color: 'green' },
    { fruit: 'banana' },
    { fruit: 'banana', animal: 'cat' },
  ]);
});
test('matrix: include alone gives one run per entry', () => assert.equal(expandMatrix({ include: [{ a: 1 }, { a: 2 }] }).runs.length, 2));
test('matrix: an expression is reported as dynamic', () => {
  const m = expandMatrix({ v: '${{ fromJSON(needs.x.outputs.v) }}' });
  assert.equal(m.dynamic, true); assert.equal(m.runs.length, 1);
});
test('matrix: a huge matrix is refused without building it', () => {
  const axis = Array.from({ length: 1000 }, (_, i) => i);
  const m = expandMatrix({ a: axis, b: axis, c: axis });
  assert.equal(m.tooMany, true); assert.equal(m.runs.length, MAX_RUNS);
});

test('parse: finds the line of each job', () => assert.deepEqual(flow(job('a') + job('b')).jobs.map(j => j.line), [3, 7]));
test('parse: broken YAML gives a line number', () => assert.throws(() => parse('jobs:\n  a: [1'), e => e.line > 0 && /valid YAML/.test(e.message)));
test('parse: a file with no jobs', () => assert.throws(() => parse('name: x'), /no "jobs"/));
test('parse: an unknown need', () => assert.throws(() => flow(job('a', 'ghost')), /no job has that name/));
test('parse: a loop names its jobs', () => assert.throws(() => flow(job('a', 'c') + job('b', 'a') + job('c', 'b')), /a → c → b → a/));
test('parse: levels follow the longest chain', () =>
  assert.deepEqual(flow(job('a') + job('b', 'a') + job('c', '[a, b]')).jobs.map(j => j.level), [0, 1, 2]));

test('simulate: independent jobs share the runners', () => {
  const { jobs } = flow(job('a') + job('b') + job('c'));
  const d = { a: 4, b: 2, c: 3 };
  assert.equal(simulate(jobs, d, Infinity).total, 4);
  assert.equal(simulate(jobs, d, 2).total, 5);
  assert.equal(simulate(jobs, d, 1).total, 9);
});
test('simulate: max-parallel is respected', () => {
  const { jobs } = parse('on: push\njobs:\n  t:\n    runs-on: x\n    strategy:\n      max-parallel: 2\n      matrix:\n        n: [1, 2, 3, 4]\n    steps: []\n');
  const r = simulate(jobs, { t: 5 }, Infinity);
  assert.equal(r.total, 10); assert.equal(r.peak, 2);
});
test('simulate: a matrix emptied by exclude does not block the jobs after it', () => {
  const { jobs } = parse('on: push\njobs:\n  a:\n    runs-on: x\n    strategy:\n      matrix:\n        n: [1]\n        exclude: [{ n: 1 }]\n    steps: []\n  b:\n    runs-on: x\n    needs: a\n    steps: []\n');
  assert.equal(simulate(jobs, { a: 5, b: 3 }, 1).total, 3);
});
test('critical path: the slowest chain, not the longest one', () => {
  const { jobs } = flow(job('a') + job('b', 'a') + job('c', 'b') + job('slow') + job('end', '[c, slow]'));
  const r = criticalPath(jobs, { a: 1, b: 1, c: 1, slow: 9, end: 2 });
  assert.deepEqual(r.path, ['slow', 'end']); assert.equal(r.total, 11);
});
test('simulate: 500 random workflows never break the rules', () => {
  let seed = 7;
  const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let round = 0; round < 500; round++) {
    const count = 1 + rnd(9), d = {};
    const jobs = Array.from({ length: count }, (_, i) => {
      d['j' + i] = 1 + rnd(9);
      return { id: 'j' + i, estimate: 1, maxParallel: rnd(3) ? Infinity : 1 + rnd(2), runs: Array(1 + rnd(4)).fill({}),
        needs: Array.from({ length: i }, (_, k) => 'j' + k).filter(() => rnd(4) === 0) };
    });
    const runners = 1 + rnd(5), r = simulate(jobs, d, runners);
    assert.equal(r.bars.length, jobs.reduce((n, j) => n + j.runs.length, 0));
    assert.ok(r.total >= criticalPath(jobs, d).total && r.total <= r.work);
    for (const b of r.bars) {
      const at = r.bars.filter(x => x.start <= b.start && x.end > b.start), self = jobs.find(j => j.id === b.id);
      assert.ok(at.length <= runners);
      assert.equal(new Set(at.map(x => x.lane)).size, at.length);
      assert.ok(at.filter(x => x.id === b.id).length <= self.maxParallel);
      for (const n of self.needs) assert.ok(r.finish[n] <= b.start);
    }
  }
});

const SAFE = 'on: push\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: x\n    timeout-minutes: 5\n    steps:\n';
test('review: a careful workflow has no finding', () => assert.deepEqual(rules(SAFE + '      - uses: actions/checkout@v4\n      - run: make\n'), []));
test('review: a token in the file is found and never shown whole', () => {
  const token = 'gh' + 'p_' + 'a1B2'.repeat(9);
  const [f] = review(parse(SAFE + `      - run: login ${token}\n`));
  assert.equal(f.rule, 'secret'); assert.equal(f.line, 9);
  assert.ok(!JSON.stringify(f).includes(token));
});
test('review: a stored secret is fine', () => assert.deepEqual(rules(SAFE + '      - run: login ${{ secrets.TOKEN }}\n'), []));
test('review: pinned actions pass, tags and branches do not', () => {
  assert.deepEqual(rules(SAFE + `      - uses: some/action@${'0a'.repeat(20)}\n`), []);
  assert.equal(review(parse(SAFE + '      - uses: some/action@v2\n'))[0].level, 'medium');
  assert.equal(review(parse(SAFE + '      - uses: some/action@main\n'))[0].level, 'high');
});
test('review: injection in a script, but not through env', () => {
  const bad = '${{ github.event.pull_request.title }}';
  const [f] = review(parse(SAFE + `      - run: |\n          echo start\n          echo "${bad}"\n`));
  assert.equal(f.rule, 'injection'); assert.equal(f.line, 11);
  assert.deepEqual(rules(SAFE + `      - run: echo "$T"\n        env:\n          T: ${bad}\n`), []);
});
test('review: pull_request_target with the code of the pull request', () => {
  const text = SAFE.replace('on: push', 'on: pull_request_target') + '      - uses: actions/checkout@v4\n        with:\n          ref: ${{ github.event.pull_request.head.sha }}\n';
  assert.deepEqual(rules(text), ['target']);
});
test('review: missing permissions and time limits', () => assert.deepEqual(rules('on: push\njobs:\n' + job('a')).sort(), ['permissions', 'timeout']));
test('review: a need that another need already covers', () =>
  assert.ok(rules('on: push\njobs:\n' + job('a') + job('b', 'a') + job('c', '[a, b]')).includes('redundant')));
