// Shared by FieldSight and SiteSheets. No remote AI or automatic edits to source data.
(function (root) {
  'use strict';
  const clean = (x) => String(x ?? '').trim();
  const key = (x) => clean(x).toUpperCase();
  function assert(ok, message) {
    if (!ok) throw Error(message);
  }
  function position(lon, lat) {
    assert(
      Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90,
      'Invalid WGS84 coordinates. Nothing imported.',
    );
  }
  function validate(p, kind) {
    assert(
      p && typeof p.transfer === 'string' && p.transfer.length > 0 && p.transfer.length <= 80,
      'Missing transfer ID.',
    );
    assert(
      typeof p.job === 'string' &&
        clean(p.job) &&
        p.job.length <= 160 &&
        typeof p.datum === 'string' &&
        clean(p.datum) &&
        p.datum.length <= 80,
      'Confirm the job name and vertical datum.',
    );
    const design = kind === 'design',
      rows = design ? p.features : p.shots;
    assert(
      p.format === (design ? 'sitesheets-design-v1' : 'fieldsight-shots-v1') &&
        Array.isArray(rows) &&
        rows.length &&
        rows.length <= 10000,
      'Expected 1–10,000 points.',
    );
    assert(
      typeof p.grid === 'string' && /^(latlon|[1-9]\d{2,6})$/.test(p.grid) && p.units === 'ft',
      'Confirm horizontal grid and elevation units first.',
    );
    const ids = new Set();
    for (const r of rows) {
      const code = design ? r?.properties?.name : r?.code;
      assert(typeof code === 'string' && key(code) && code.length <= 120, 'Missing or invalid point code.');
      if (design) {
        assert(!ids.has(key(code)), 'Duplicate design ID: ' + code);
        ids.add(key(code));
        assert(
          r.geometry?.type === 'Point' &&
            Array.isArray(r.geometry.coordinates) &&
            r.geometry.coordinates.length === 2,
          'Design must contain 2D WGS84 points.',
        );
        position(...r.geometry.coordinates);
        assert(
          r.properties.design_ft == null || Number.isFinite(r.properties.design_ft),
          'Invalid design elevation.',
        );
      } else {
        position(r.lon, r.lat);
        assert(r.orthoH == null || Number.isFinite(r.orthoH), 'Invalid observation height.');
        assert(
          (!/^phone/i.test(r.fix) && r.src !== 'phone') || r.orthoH == null,
          'Phone elevations are not eligible.',
        );
      }
    }
    assert(
      new Blob([JSON.stringify(p)]).size < 3500000,
      'Split this transfer into smaller sets. No data sent.',
    );
    return p;
  }
  function canonical(v) {
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    if (v && typeof v === 'object')
      return (
        '{' +
        Object.keys(v)
          .sort()
          .filter((k) => v[k] !== undefined)
          .map((k) => JSON.stringify(k) + ':' + canonical(v[k]))
          .join(',') +
        '}'
      );
    return JSON.stringify(v);
  }
  function matches(expected, actual) {
    return (
      expected &&
      actual &&
      expected.id === actual.id &&
      expected.site_id === actual.site_id &&
      expected.author === actual.author &&
      expected.kind === actual.kind &&
      canonical(expected.payload) === canonical(actual.payload)
    );
  }
  async function deliver(item, transport) {
    const result = await transport.insert(item);
    if (result.error && result.error.code !== '23505') throw Error(result.error.message);
    const receipt = result.error ? await transport.read(item.id) : result.data;
    assert(matches(item, receipt), 'No matching receipt. Original remains queued.');
    return receipt;
  }
  // Only explicit quantity + unit strings count. Never infer lengths from page scale.
  function quantities(lines, page) {
    const found = [];
    for (const raw of lines) {
      const line = clean(raw).replace(/\s+/g, ' ');
      const re =
        /(?<![\w.,+\-\/])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(L\.?F|LIN(?:EAR)?\s+F(?:EE)?T|S\.?F|SQ\.?\s*FT|S\.?Y|C\.?Y|CU\.?\s*YD|EA(?:CH)?|TONS?|M[²³])(?=$|[^\p{L}\d])/giu;
      for (const m of line.matchAll(re)) {
        const unit = m[3].toUpperCase().replace(/[.\s]/g, '');
        const q = Number(m[1].replaceAll(',', '') + '.' + (m[2] || '0'));
        if (!Number.isFinite(q) || q <= 0 || q > 1e9) continue;
        found.push({
          page,
          line: line.slice(0, 320),
          q,
          unit:
            {
              LINEARFEET: 'LF',
              LINEARFT: 'LF',
              LINFT: 'LF',
              LINFEET: 'LF',
              SQFT: 'SF',
              CUYD: 'CY',
              EACH: 'EA',
              TONS: 'TON',
            }[unit] || unit,
        });
      }
    }
    return found;
  }
  function totals(items) {
    const out = new Map();
    for (const x of items) out.set(x.unit, (out.get(x.unit) || 0) + x.q);
    return [...out]
      .map(([u, n]) => Number(n.toFixed(4)).toLocaleString('en-US', { maximumFractionDigits: 4 }) + ' ' + u)
      .join(' · ');
  }
  function pdfLines(items) {
    const rows = [];
    for (const i of items) {
      if (!i.str || !i.transform) continue;
      const [x, y] = i.transform.slice(4),
        last = rows.at(-1);
      if (!last || Math.abs(y - last.y) > 2 || x - last.end > 50 || x < last.end - 6)
        rows.push({ y, end: x + (i.width || 0), s: i.str });
      else {
        last.s += ' ' + i.str;
        last.end = x + (i.width || 0);
      }
    }
    return rows.map((r) => r.s);
  }
  function answer(question, data, approved) {
    const q = clean(question).toLowerCase();
    const point = q.match(/\b(?:point|pt|stake)\s+#?([\w.-]+)/i);
    if (point) {
      const found = (data.designPoints || []).filter((p) => key(p.id) === key(point[1]));
      if (found.length !== 1)
        return 'No unique design point for ' + point[1] + '. Check the job and point ID.';
      return (
        'Design point ' +
        found[0].id +
        ' · ' +
        (Number.isFinite(found[0].z) ? found[0].z.toFixed(3) + ' ft' : 'elevation unavailable') +
        '\n' +
        data.grid +
        '\nDesign only. Verify control before layout.'
      );
    }
    if (/quantity|quantities|takeoff|how much|how many|linear feet|\bcy\b|\blf\b|\btons?\b/.test(q)) {
      const unit = q
        .match(/\b(lf|cy|sf|sy|ea|tons?)\b/)?.[1]
        ?.replace('tons', 'ton')
        .toUpperCase();
      const terms = q
        .split(/\W+/)
        .filter(
          (w) =>
            w.length >= 3 &&
            !/^(how|many|much|total|quantity|quantities|takeoff|the|from|plan|are|there|feet|linear|what|for|approved|reviewed|show|have|our|tons?)$/.test(
              w,
            ),
        );
      const rows = approved.filter(
        (r) => (!unit || r.unit === unit) && terms.every((w) => r.line.toLowerCase().includes(w)),
      );
      return rows.length
        ? 'Reviewed plan text: ' +
            totals(rows) +
            '\n' +
            rows
              .slice(0, 12)
              .map((r) => 'p. ' + r.page + ' · ' + r.line)
              .join('\n')
        : 'No matching reviewed quantities. Review plan text first.';
    }
    if (/elev|high|low|grade|range/.test(q)) return data.range;
    if (/miss|review|outside|tolerance|check|rtk|fix|phone|risk|issue/.test(q)) return data.checks;
    if (/grid|datum|epsg|coordinate|unit/.test(q)) return data.grid;
    if (/summary|status|point|job|project|sheet/.test(q))
      return [data.name, data.summary, data.grid, data.checks].join('\n');
    return 'I cannot verify that from this job. Ask about project status, elevations, coordinates, checks or reviewed quantities.';
  }
  const api = { validate, position, canonical, deliver, quantities, pdfLines, totals, answer };
  if (typeof module !== 'undefined') module.exports = api;
  else root.ProjectCore = api;
})(globalThis);
