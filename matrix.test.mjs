import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const cli = (...args) => spawnSync(process.execPath,
  [fileURLToPath(new URL('matrix.mjs', import.meta.url)), ...args], { encoding: 'utf8' });
const sample = fileURLToPath(new URL('examples/ci.json', import.meta.url));
function fixture(t, data) {
  const dir = mkdtempSync(join(tmpdir(), 'matrix-cover-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'input.json');
  writeFileSync(path, JSON.stringify(data));
  return path;
}
const demo = () => JSON.parse(cli('generate', sample).stdout);

test('demo matrix reduces job count and independently passes coverage check', (t) => {
  const run = cli('generate', sample);
  assert.equal(run.status, 0, run.stderr);
  const plan = JSON.parse(run.stdout);
  assert.ok(plan.stats.selected_rows < plan.stats.valid_full_rows);
  assert.equal(plan.stats.feasible_pairs, 28);
  assert.equal(plan.infeasible_pairs.length, 2);
  const check = cli('check', sample, fixture(t, plan));
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.equal(JSON.parse(check.stdout).covered_pairs, 28);
});

test('the same axes declared in another order give identical output', (t) => {
  const data = JSON.parse(readFileSync(sample, 'utf8'));
  data.axes = Object.fromEntries(Object.entries(data.axes).reverse().map(([k, v]) => [k, v.reverse()]));
  assert.equal(cli('generate', fixture(t, data)).stdout, cli('generate', sample).stdout);
});

test('a pair may be infeasible because multiple rules block all of its completions', (t) => {
  const spec = {
    axes: { a: ['x', 'z'], b: ['y'], c: ['1', '2'] },
    exclude: [{ a: 'x', c: '1' }, { a: 'x', b: 'y', c: '2' }]
  };
  const run = cli('generate', fixture(t, spec));
  assert.equal(run.status, 0, run.stderr);
  const detail = JSON.parse(run.stdout).infeasible_pairs.find(({ pair }) => pair.a === 'x' && pair.b === 'y');
  assert.deepEqual(detail.exclude_rule_indices, [0, 1]);
});

test('check reports excluded, duplicate and malformed rows along with coverage gaps', (t) => {
  const only = demo().include[0];
  const run = cli('check', sample, fixture(t, [
    only, only, { ...only, os: 'macos' }, { ...only, browser: 'bogus' }
  ]));
  assert.equal(run.status, 1, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.deepEqual(result.issues.map((x) => x.row), [2, 3, 4]);
  assert.ok(result.missing_pairs.length > 0);
});

test('mandatory rows are tracked independently of covered pairs', (t) => {
  const spec = {
    axes: { a: ['0', '1'], b: ['0', '1'], c: ['0', '1'] },
    mandatory: [{ a: '0', b: '0', c: '0' }]
  };
  // Odd parity rows cover every value pair without including the mandatory 000 row.
  const rows = [['0', '0', '1'], ['0', '1', '0'], ['1', '0', '0'], ['1', '1', '1']]
    .map(([a, b, c]) => ({ a, b, c }));
  const run = cli('check', fixture(t, spec), fixture(t, rows));
  assert.equal(run.status, 1, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.deepEqual(result.missing_pairs, []);
  assert.deepEqual(result.missing_mandatory, spec.mandatory);
});

test('invalid or excluded mandatory rows are input errors', (t) => {
  const spec = { axes: { a: ['x'], b: ['y'] }, exclude: [{ a: 'x' }],
    mandatory: [{ a: 'x', b: 'y' }] };
  const run = cli('generate', fixture(t, spec));
  assert.equal(run.status, 2);
  assert.match(run.stderr, /mandatory row matches an exclude/);
});

test('impossibly broad matrix fails before enumeration', (t) => {
  const axis = Array.from({ length: 30 }, (_, i) => String(i));
  const run = cli('generate', fixture(t, { axes: { a: axis, b: axis, c: axis } }));
  assert.equal(run.status, 2);
  assert.match(run.stderr, /cartesian product exceeds 10000 rows/);
});

test('an entirely excluded matrix is rejected', (t) => {
  const run = cli('generate', fixture(t, {
    axes: { a: ['x'], b: ['y'] }, exclude: [{ a: 'x' }]
  }));
  assert.equal(run.status, 2);
  assert.match(run.stderr, /no valid matrix rows remain/);
});
