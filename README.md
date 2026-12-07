# Build Matrix Cover

Run fewer CI jobs while still testing every **feasible pair** of settings. For example, test every supported OS × browser pair, every runtime × database pair, and so on, without running every four-way combination. Pin your release configuration, describe unsupported combinations once, and use the same spec to check a reviewed matrix.

Requires Node.js 20+ and no dependencies.

```sh
node matrix.mjs generate examples/ci.json > plan.json
node matrix.mjs check examples/ci.json plan.json
node --test
```

The example uses four axes (OS, JavaScript runtime, browser, database). The mandatory Ubuntu / Node 22 / Chromium / PostgreSQL release row always appears. The report explains which pairs cannot be run (e.g. Windows / WebKit), and the checker confirms that the selected rows cover all 28 feasible pairs.

## Spec format

- `axes`: object mapping axis names to lists of distinct nonblank string values. Provide 2–12 axes.
- `exclude`: optional list of partial rows. A rule excludes a full row when every key/value in the rule matches it. Rules are ORed with one another. An infeasible pair lists zero-based indices of first-matching rules that together block every completion of the pair.
- `mandatory`: optional list of full rows (one allowed value per axis). These are included even if their pairs are covered elsewhere. They cannot match an exclude rule.

`generate` prints an object containing `include` (the exact job rows), summary stats, and infeasible pairs. To use in GitHub Actions, emit `jq -c '{include}' plan.json` as a job output and pass it through `fromJSON` into the next job’s `strategy.matrix`. You can also generate once, review the plan, and keep the approved rows in your repository.

`check` accepts either the generated object or a bare JSON array of full rows. It recomputes feasible pairs from the spec and reports missing combinations, missing mandatory rows, and invalid, duplicate, or excluded rows. Exit codes: `0` success, `1` check failed, `2` invalid input or usage.

## Guarantees and limits

The planner enumerates valid full rows, includes mandatory rows first, then greedily chooses the row that covers the most remaining pairs. Sort order breaks ties deterministically; the result is not guaranteed to have the minimum job count. Pairwise coverage does not exercise all three-way or larger interactions. Pin rows that cover known multi-axis risks. Enumeration is capped at 10,000 rows before exclusions.

MIT.
