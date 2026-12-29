const test = require('node:test'),
  assert = require('node:assert/strict');
const { register, impact, audit } = require('../office-math');
const limits = { low: 90, high: 110, steep: 35, spike: 3 };
test('alignment moves the revision into the original, not the reverse', () => {
  const w = 300,
    h = 200,
    a = new Uint8Array(w * h),
    b = a.slice();
  for (let j = 37; j < 132; j++)
    for (let i = 45; i < 201; i++)
      if (j === 37 || i === 45 || j === 131 || i === 200 || i + j === 174) {
        a[j * w + i] = 1;
        b[(j - 5) * w + i + 8] = 1;
      }
  const hit = register(a, b, w, h);
  assert.deepEqual([hit.x, hit.y], [-8, 5]);
  assert.equal(hit.score, 1);
  assert.throws(() => register(a, new Uint8Array(a.length), w, h));
});
test('added, removed, repriced, and unpriced quantities are distinct', () => {
  const row = (id, q, cost) => ({ id, q, cost });
  const diff = impact(
    [row('A', 15, 60), row('B', 3, 30), row('C', 6, null)],
    [row('A', 12, 72), row('C', 8, 16), row('D', 7, 28)],
  );
  assert.deepEqual(
    diff.map((r) => [r.dq, r.delta]),
    [
      [-3, 12],
      [-3, -30],
      [2, null],
      [7, 28],
    ],
  );
});
test('surface check finds local spike, elevation excursion, steep face, duplicate and degenerate', () => {
  const a = [0, 0, 100],
    b = [10, 0, 100],
    c = [0, 10, 100],
    p = [2, 2, 115];
  const rows = audit(
    [
      [a, b, p],
      [b, c, p],
      [c, a, p],
      [a, b, p],
      [a, a, c],
    ],
    limits,
  );
  for (const kind of ['spike', 'outside range', 'Steep', 'Duplicate', 'Degenerate'])
    assert.ok(rows.some((r) => r[0].includes(kind)));
  assert.throws(() => audit([], { ...limits, low: 130 }));
});
test('separate perimeters are not holes, nested boundary is flagged', () => {
  const a = [
      [0, 0, 100],
      [10, 0, 100],
      [10, 10, 100],
      [0, 10, 100],
    ],
    b = [
      [3, 3, 100],
      [7, 3, 100],
      [7, 7, 100],
      [3, 7, 100],
    ];
  const tris = a.flatMap((v, i) => [
    [v, a[(i + 1) % 4], b[i]],
    [a[(i + 1) % 4], b[(i + 1) % 4], b[i]],
  ]);
  const flags = audit(tris, limits);
  assert.equal(flags.length, 1);
  assert.match(flags[0][0], /hole/);
  assert.equal(
    audit(
      [
        [a[0], a[1], a[2]],
        [
          [30, 30, 100],
          [40, 30, 100],
          [40, 40, 100],
        ],
      ],
      limits,
    ).length,
    0,
  );
});
