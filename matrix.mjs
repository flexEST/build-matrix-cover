#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAX_ROWS = 10000;
const own = (object, key) => Object.hasOwn(object, key);
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const fail = (reason) => { throw new Error(reason); };
const matches = (row, rule) => Object.entries(rule).every(([k, v]) => row[k] === v);
const pairKey = (axisA, valueA, axisB, valueB) => JSON.stringify([axisA, valueA, axisB, valueB]);
const signature = (row, names) => JSON.stringify(names.map((n) => row[n]));

function normalize(spec) {
  if (!record(spec) || !record(spec.axes)) fail('spec must contain an axes object');
  const names = Object.keys(spec.axes).sort();
  if (names.length < 2 || names.length > 12) fail('provide 2 through 12 axes');
  let product = 1;
  const values = Object.create(null);
  for (const name of names) {
    const arr = spec.axes[name];
    if (!name.trim() || !Array.isArray(arr) || !arr.length ||
          arr.some((v) => typeof v !== 'string' || !v.trim()) ||
          arr.length !== new Set(arr).size) {
      fail('each axis name must be nonblank and map to unique nonblank strings');
    }
    product *= arr.length;
    if (product > MAX_ROWS) fail(`cartesian product exceeds ${MAX_ROWS} rows`);
    values[name] = [...arr].sort();
  }
  function validateRow(row, complete) {
    if (!record(row) || !Object.keys(row).length ||
          (complete && Object.keys(row).length !== names.length) ||
          Object.entries(row).some(([n, v]) => !own(values, n) || !values[n].includes(v))) {
      fail(complete ? 'invalid complete matrix row' : 'invalid or empty exclude rule');
    }
  }
  const excluded = spec.exclude ?? [];
  const mandatory = spec.mandatory ?? [];
  if (!Array.isArray(excluded) || !Array.isArray(mandatory)) fail('exclude and mandatory must be arrays');
  excluded.forEach((row) => validateRow(row, false));
  mandatory.forEach((row) => {
    validateRow(row, true);
    if (excluded.some((rule) => matches(row, rule))) fail('mandatory row matches an exclude rule');
  });
  const sortRow = (row) => Object.fromEntries(names.map((n) => [n, row[n]]));
  const rowPairs = (row) => {
    const keys = [];
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        keys.push(pairKey(names[i], row[names[i]], names[j], row[names[j]]));
      }
    }
    return keys;
  };
  const allPairs = new Set();
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      for (const a of values[names[i]]) for (const b of values[names[j]]) {
        allPairs.add(pairKey(names[i], a, names[j], b));
      }
    }
  }

  const feasible = new Set();
  const ruledOut = new Map();
  const candidates = [];
  function enumerate(depth, current) {
    if (depth !== names.length) {
      const key = names[depth];
      for (const value of values[key]) {
        current[key] = value;
        enumerate(depth + 1, current);
      }
      return;
    }
    const blocker = excluded.findIndex((rule) => matches(current, rule));
    const pairs = rowPairs(current);
    if (blocker < 0) {
      pairs.forEach((k) => feasible.add(k));
      candidates.push({ row: sortRow(current), pairs });
    } else {
      for (const k of pairs) {
        if (feasible.has(k)) continue;
        if (!ruledOut.has(k)) ruledOut.set(k, new Set());
        ruledOut.get(k).add(blocker);
      }
    }
  }
  enumerate(0, Object.create(null));
  if (!candidates.length) fail('no valid matrix rows remain after excludes');
  const explain = (key) => {
    const [a, av, b, bv] = JSON.parse(key);
    return { [a]: av, [b]: bv };
  };
  const infeasible = [...allPairs].filter((k) => !feasible.has(k)).map((key) => ({
    pair: explain(key),
    exclude_rule_indices: [...ruledOut.get(key)].sort((a, b) => a - b),
    reason: 'every complete row containing this pair matches an exclude rule',
  }));
  const pinned = new Map(mandatory.map((r) => [signature(r, names), sortRow(r)]));
  const pinnedRows = [...pinned.keys()].sort().map((key) => pinned.get(key));
  return { names, validateRow, excluded, rowPairs, feasible, infeasible, explain, candidates, pinnedRows, pinned };
}

export function generate(spec) {
  const c = normalize(spec);
  const uncovered = new Set(c.feasible);
  const rows = [...c.pinnedRows];
  for (const row of rows) c.rowPairs(row).forEach((k) => uncovered.delete(k));
  // Greedy set cover: deterministic tie-break by original (sorted axes) enumeration.
  while (uncovered.size) {
    let winner, best = 0;
    for (const candidate of c.candidates) {
      let score = 0;
      for (const pair of candidate.pairs) if (uncovered.has(pair)) score++;
      if (score > best) { best = score; winner = candidate; }
    }
    if (!winner) fail('internal error: feasible pairs not covered by candidates');
    rows.push(winner.row);
    for (const pair of winner.pairs) uncovered.delete(pair);
  }
  return { include: rows, stats: { valid_full_rows: c.candidates.length, feasible_pairs: c.feasible.size,
            selected_rows: rows.length, mandatory_rows: c.pinned.size }, infeasible_pairs: c.infeasible };
}

export function check(spec, input) {
  const c = normalize(spec);
  const rows = Array.isArray(input) ? input : input?.include;
  if (!Array.isArray(rows)) fail('provide an array of rows or an object containing include');
  const uncovered = new Set(c.feasible);
  const missingMandatory = new Map(c.pinned);
  const issues = [];
  const seen = new Set();
  rows.forEach((row, index) => {
    const at = index + 1;
    try {
      c.validateRow(row, true);
    } catch (err) {
      issues.push({ row: at, reason: err.message });
      return;
    }
    if (c.excluded.some((rule) => matches(row, rule))) {
      issues.push({ row: at, reason: 'row matches an exclude rule' });
      return;
    }
    const id = signature(row, c.names);
    if (seen.has(id)) {
      issues.push({ row: at, reason: 'duplicate row' });
      return;
    }
    seen.add(id);
    missingMandatory.delete(id);
    c.rowPairs(row).forEach((key) => uncovered.delete(key));
  });
  return {
    ok: !issues.length && !uncovered.size && !missingMandatory.size,
    issues, missing_mandatory: [...missingMandatory.values()],
    missing_pairs: [...uncovered].sort().map(c.explain),
    infeasible_pairs: c.infeasible,
    feasible_pairs: c.feasible.size,
    covered_pairs: c.feasible.size - uncovered.size,
  };
}

function main(args) {
  const help = 'Usage: node matrix.mjs generate SPEC.json | node matrix.mjs check SPEC.json ROWS.json';
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(help);
    return 0;
  }
  const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
  try {
    let result;
    if (args[0] === 'generate' && args.length === 2) result = generate(json(args[1]));
    else if (args[0] === 'check' && args.length === 3) result = check(json(args[1]), json(args[2]));
    else fail(help);
    console.log(JSON.stringify(result, null, 2));
    return result.ok === false ? 1 : 0;
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
