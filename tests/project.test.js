const test = require('node:test'),
  assert = require('node:assert/strict'),
  core = require('../project-core');
const point = {
  geometry: { type: 'Point', coordinates: [-84, 43.5] },
  properties: { name: 'A-1', design_ft: 610 },
};
const design = {
  format: 'sitesheets-design-v1',
  job: 'Test',
  transfer: 'rev1',
  grid: '2253',
  datum: 'NAVD88',
  units: 'ft',
  features: [point],
};
const item = { id: 'event', author: 'office', site_id: 'site', kind: 'design', payload: design };
test('require explicit grid, vertical datum and feet', () => {
  assert.equal(core.validate(design, 'design'), design);
  for (const change of [
    { grid: 'local' },
    { units: 'm' },
    { datum: '' },
    { features: [] },
    { features: [point, point] },
  ])
    assert.throws(() => core.validate({ ...design, ...change }, 'design'));
});
test('reject nonfinite, swapped out-of-bounds and impossible coordinates', () => {
  for (const p of [
    [1, 91],
    [182, 2],
    [null, 2],
    [NaN, 0],
    [-84, Infinity],
  ])
    assert.throws(() => core.position(...p));
});
test('phone observations never return usable heights', () => {
  const p = {
    ...design,
    format: 'fieldsight-shots-v1',
    shots: [{ code: 'A', lat: 43, lon: -84, src: 'phone', fix: 'PHONE-AVG', orthoH: 1 }],
  };
  assert.throws(() => core.validate(p, 'shots'));
  p.shots[0].orthoH = null;
  core.validate(p, 'shots');
});
test('use explicit units only and keep page provenance', () => {
  const lines = [
    '12" storm sewer 1,285.50 LF',
    'Rim 590.34',
    '235 SY asphalt',
    'Topsoil 62 CY',
    '4 EA structures',
    '1.5 tons stone',
    '1:20',
    '-40 LF',
    '12/20 LF',
  ];
  const rows = core.quantities(lines, 7);
  assert.deepEqual(
    rows.map((x) => [x.q, x.unit]),
    [
      [1285.5, 'LF'],
      [235, 'SY'],
      [62, 'CY'],
      [4, 'EA'],
      [1.5, 'TON'],
    ],
  );
  assert.equal(rows[0].page, 7);
  assert.match(core.answer('How much storm?', {}, rows), /1,285.5 LF/);
});
test('quantity candidates are not automatically merged across units', () => {
  const rows = core.quantities(['3 CY', '5 CY', '8 LF'], 2);
  assert.equal(core.totals(rows), '8 CY · 8 LF');
  assert.match(core.answer('reviewed quantities', {}, []), /No matching/);
});
test('unknown requests do not invent field answers', () =>
  assert.match(core.answer('is excavation safe?', {}, []), /cannot verify/));
test('point lookup does not select an ambiguous elevation', () => {
  const d = { grid: '2253', designPoints: [{ id: 'MH-1', z: 600.34 }] };
  assert.match(core.answer('Elevation at point MH-1?', d, []), /600.340 ft/);
  d.designPoints.push({ id: 'mh-1', z: 590 });
  assert.match(core.answer('point MH-1', d, []), /No unique/);
});
test('unit filters do not include adjacent quantities', () => {
  const r = core.quantities(['400 LF and 6 EA'], 1);
  assert.match(core.answer('How many LF?', {}, r), /^Reviewed plan text: 400 LF\n/);
});
test('server JSON property order does not break a receipt', async () => {
  await core.deliver(item, {
    insert: async () => ({
      data: { ...item, payload: Object.fromEntries(Object.entries(design).reverse()) },
    }),
  });
});
test('a retry after lost acknowledgement accepts an identical existing record', async () => {
  await core.deliver(item, { insert: async () => ({ error: { code: '23505' } }), read: async () => item });
});
test('conflicts, different projects, server errors and missing receipts retain the queue', async () => {
  for (const actual of [
    null,
    { ...item, site_id: 'other' },
    { ...item, author: 'other' },
    { ...item, payload: { ...design, grid: '2252' } },
  ])
    await assert.rejects(core.deliver(item, { insert: async () => ({ data: actual }) }));
  await assert.rejects(
    core.deliver(item, { insert: async () => ({ error: { code: '42501', message: 'Rejected' } }) }),
  );
});
