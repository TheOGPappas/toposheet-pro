const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../civil-math.js');
const square = (z) =>
  M.mesh([
    [
      [0, 0, z],
      [30, 0, z],
      [30, 30, z],
    ],
    [
      [0, 0, z],
      [30, 30, z],
      [0, 30, z],
    ],
  ]);
test('cost includes waste and rounds to cents', () => {
  assert.equal(M.price(50, 2.123, 10), 116.77);
  assert.throws(() => M.price(50, 20, -1));
});
test('interpolation respects face boundary', () => {
  const t = M.mesh([
    [
      [0, 0, 0],
      [10, 0, 10],
      [0, 10, 20],
    ],
  ]);
  assert.equal(t.z(2, 3), 8);
  assert.equal(t.z(8, 8), null);
  assert.throws(() => M.mesh([[[0, 0, 0], undefined, [0, 10, 1]]]));
});
test('earthwork integrates partial cells and preserves cut/fill sign', () => {
  const a = square(103),
    b = square(100);
  const c = M.delta(a, b, 7);
  assert.equal(c.area, 900);
  assert.ok(Math.abs(c.cut - 100) < 1e-8);
  assert.equal(c.fill, 0);
  assert.ok(Math.abs(M.delta(b, a, 7).fill - 100) < 1e-8);
  assert.throws(() => M.delta(a, b, 0.001));
  assert.throws(() => M.delta({ ...a, epsg: '2253' }, { ...b, epsg: '4326' }, 1));
});
test('pipe wall, fall and crossing stations are included', () => {
  const a = M.pipe('A', { fx: 0, fy: 0 }, { fx: 100, fy: 0 }, 100, 98, 12, 1);
  const b = M.pipe('B', { fx: 50, fy: -10 }, { fx: 50, fy: 10 }, 101, 101, 12, 1);
  assert.equal(a.slope, 2);
  const hit = M.crossing(a, b, 1);
  assert.equal(hit.status, 'CONFLICT');
  assert.equal(hit.stationA, 50);
  assert.equal(hit.stationB, 10);
  assert.ok(Math.abs(hit.gap - 10 / 12) < 1e-8);
  assert.equal(M.crossing(a, b, 0.5).status, 'CLEAR');
  assert.equal(M.crossing(a, a, 1).status, 'COLLINEAR · REVIEW');
});
test('field shots cannot silently satisfy missing or ambiguous design IDs', () => {
  const p = { id: 'A', fx: 1, fy: 2, z: 30 },
    s = { ...p, code: ' a ', fixed: true };
  const check = (points, shots) => M.compare(points, shots, 0.1, 0.05).map((r) => r.result);
  assert.deepEqual(check([p], [s]), ['WITHIN']);
  assert.deepEqual(check([p], [{ ...s, z: 30.1 }]), ['OUTSIDE']);
  assert.deepEqual(check([p], [{ ...s, fixed: false, z: null }]), ['REVIEW']);
  assert.deepEqual(check([p, p], [s]), ['DUPLICATE']);
  assert.deepEqual(check([p], [s, s]), ['DUPLICATE', 'DUPLICATE']);
  assert.deepEqual(check([p], [{ ...s, code: 'X' }]), ['UNMATCHED', 'NOT SHOT']);
});
