const CivilMath = (() => {
  function identity(s) {
    return String(s ?? '')
      .trim()
      .toUpperCase();
  }
  function unique(rows, id) {
    const map = new Map();
    for (const row of rows) {
      const key = identity(id(row));
      if (key) map.set(key, map.has(key) ? null : row);
    }
    return map;
  }
  function compare(design, shots, h, v) {
    if (![h, v].every((n) => Number.isFinite(n) && n > 0))
      throw Error('Enter positive horizontal and vertical tolerances.');
    const byID = unique(design, (p) => p.id),
      observed = unique(shots, (p) => p.code);
    const rows = shots.map((s) => {
      const k = identity(s.code),
        p = byID.get(k);
      if (!k || !byID.has(k)) return { ...s, result: 'UNMATCHED' };
      if (!p || !observed.get(k)) return { ...s, result: 'DUPLICATE' };
      if (![p.fx, p.fy, s.fx, s.fy].every(Number.isFinite)) return { ...s, result: 'NO GRID' };
      const east = s.fx - p.fx,
        north = s.fy - p.fy,
        xy = Math.hypot(east, north),
        dz = Number.isFinite(s.z) && Number.isFinite(p.z) ? s.z - p.z : null;
      const result =
        !s.fixed || dz === null ? 'REVIEW' : xy <= h && Math.abs(dz) <= v ? 'WITHIN' : 'OUTSIDE';
      return { ...s, east, north, xy, dz, result };
    });
    for (const p of design)
      if (!observed.has(identity(p.id))) rows.push({ code: p.id, result: 'NOT SHOT' });
    return rows;
  }
  function pipe(label, a, b, za, zb, diameter, wall) {
    if (
      ![a.fx, a.fy, b.fx, b.fy, za, zb, diameter, wall].every(Number.isFinite) ||
      diameter <= 0 ||
      wall < 0
    )
      throw Error('Check coordinates, inverts and pipe dimensions.');
    const dx = b.fx - a.fx,
      dy = b.fy - a.fy,
      length = Math.hypot(dx, dy);
    if (!length) throw Error('A run needs distinct endpoints.');
    return {
      label,
      a,
      b,
      dx,
      dy,
      length,
      slope: (100 * (za - zb)) / length,
      at(t) {
        const z = za + (zb - za) * t;
        return [z - wall / 12, z + (diameter + wall) / 12];
      },
    };
  }
  function crossing(a, b, min) {
    if (!(Number.isFinite(min) && min >= 0)) throw Error('Check clearance.');
    const x = b.a.fx - a.a.fx,
      y = b.a.fy - a.a.fy,
      d = a.dx * b.dy - a.dy * b.dx;
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(x * a.dy - y * a.dx) > 1e-7) return null;
      const t = (x * a.dx + y * a.dy) / a.length ** 2,
        u = t + (b.dx * a.dx + b.dy * a.dy) / a.length ** 2;
      return Math.max(t, u) < 0 || Math.min(t, u) > 1 ? null : { status: 'COLLINEAR · REVIEW' };
    }
    const t = (x * b.dy - y * b.dx) / d,
      u = (x * a.dy - y * a.dx) / d;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    const [lo, hi] = a.at(t),
      [low, high] = b.at(u),
      gap = Math.max(lo - high, low - hi);
    const joint = [t, u].every((n) => n === 0 || n === 1);
    return {
      gap,
      stationA: t * a.length,
      stationB: u * b.length,
      status: joint ? 'JOINT · REVIEW' : gap < min ? 'CONFLICT' : 'CLEAR',
    };
  }
  // Bucket triangle bounding boxes in project feet; preserve actual face topology.
  function mesh(tris) {
    const box = [Infinity, Infinity, -Infinity, -Infinity],
      bins = new Map(),
      wide = [];
    let count = 0;
    for (const [p, q, r] of tris) {
      if (![p, q, r].every((c) => Array.isArray(c) && c.length === 3 && c.every(Number.isFinite)))
        throw Error('Invalid TIN vertex.');
      const dx = q[0] - p[0],
        dy = q[1] - p[1],
        ux = r[0] - p[0],
        uy = r[1] - p[1],
        det = dx * uy - dy * ux;
      if (Math.abs(det) < 1e-9) continue;
      const l = Math.min(p[0], q[0], r[0]),
        b = Math.min(p[1], q[1], r[1]),
        h = Math.max(p[0], q[0], r[0]),
        t = Math.max(p[1], q[1], r[1]);
      box[0] = Math.min(l, box[0]);
      box[1] = Math.min(b, box[1]);
      box[2] = Math.max(h, box[2]);
      box[3] = Math.max(t, box[3]);
      const test = (x, y) => {
        const i = ((x - p[0]) * uy - (y - p[1]) * ux) / det,
          j = ((y - p[1]) * dx - (x - p[0]) * dy) / det;
        return i >= -1e-9 && j >= -1e-9 && i + j <= 1 + 1e-9
          ? p[2] + i * (q[2] - p[2]) + j * (r[2] - p[2])
          : null;
      };
      count++;
      if (h - l > 2000 || t - b > 2000) {
        wide.push(test);
        continue;
      }
      for (let i = Math.floor(l / 100); i <= Math.floor(h / 100); i++)
        for (let j = Math.floor(b / 100); j <= Math.floor(t / 100); j++) {
          const k = i + ':' + j;
          if (!bins.has(k)) bins.set(k, []);
          bins.get(k).push(test);
        }
    }
    if (!count) throw Error('No usable faces.');
    return {
      count,
      box,
      z(x, y) {
        for (const group of [bins.get(Math.floor(x / 100) + ':' + Math.floor(y / 100)) || [], wide])
          for (const fn of group) {
            const hit = fn(x, y);
            if (hit !== null) return hit;
          }
        return null;
      },
    };
  }
  function parseTIN(doc) {
    if (doc.querySelector('parsererror')) throw Error('Invalid XML.');
    const unit = doc.querySelector('Units > *')?.getAttribute('linearUnit')?.toLowerCase();
    const mult = new Map([
      ['meter', 1 / 0.3048],
      ['metre', 1 / 0.3048],
      ['foot', 1],
      ['internationalfoot', 1],
      ['ussurveyfoot', 1200 / 3937 / 0.3048],
    ]).get(unit);
    if (!mult) throw Error('Specify meter, foot or USSurveyFoot in the LandXML units.');
    const models = [];
    for (const surf of doc.querySelectorAll('Surfaces > Surface')) {
      const points = new Map(),
        faces = [];
      for (const p of surf.querySelectorAll('Definition > Pnts > P')) {
        const id = p.getAttribute('id'),
          [n, e, z] = p.textContent.trim().split(/\s+/).map(Number);
        if (
          !id ||
          points.has(id) ||
          ![e, n, z].every(Number.isFinite) ||
          Math.max(Math.abs(e), Math.abs(n)) > 1e9
        )
          throw Error('Invalid or duplicate TIN point.');
        points.set(id, [e * mult, n * mult, z * mult]);
      }
      for (const face of surf.querySelectorAll('Definition > Faces > F')) {
        if (/^(true|1)$/i.test(face.getAttribute('i'))) continue;
        const ids = face.textContent.trim().split(/\s+/);
        if (ids.length !== 3) throw Error('Expected triangular faces.');
        faces.push(ids.map((id) => points.get(id)));
      }
      if (faces.length)
        models.push({
          ...mesh(faces),
          faces,
          name: surf.getAttribute('name') || 'Surface',
          unit,
          epsg: doc.querySelector('CoordinateSystem')?.getAttribute('epsgCode') || '',
        });
    }
    if (!models.length) throw Error('No visible TIN faces found.');
    return models;
  }
  function delta(a, b, step) {
    if (a === b || !a || !b || !Number.isFinite(step) || step <= 0)
      throw Error('Select two different surfaces and a positive cell size.');
    if (a.epsg && b.epsg && a.epsg !== b.epsg)
      throw Error('EPSG codes differ. Reproject both surfaces to one grid first.');
    const x = Math.max(a.box[0], b.box[0]),
      y = Math.max(a.box[1], b.box[1]),
      w = Math.min(a.box[2], b.box[2]) - x,
      h = Math.min(a.box[3], b.box[3]) - y;
    if (w <= 0 || h <= 0) throw Error('No common bounds.');
    const cols = Math.ceil(w / step),
      rows = Math.ceil(h / step);
    if (cols * rows > 150000 || Math.max(rows, cols) > 4000)
      throw Error('Increase cell size to reduce the grid.');
    let cut = 0,
      fill = 0,
      area = 0,
      peak = 0;
    const cells = [];
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        const dx = Math.min(step, w - i * step),
          dy = Math.min(step, h - j * step),
          e = x + i * step + dx / 2,
          n = y + j * step + dy / 2;
        const eg = a.z(e, n),
          fg = b.z(e, n);
        if (eg === null || fg === null) continue;
        const z = eg - fg,
          c = dx * dy;
        cut += (Math.max(0, z) * c) / 27;
        fill += (Math.max(0, -z) * c) / 27;
        area += c;
        peak = Math.max(peak, Math.abs(z));
        cells.push([i, j, e, n, eg, fg, z]);
      }
    if (!cells.length) throw Error('No shared cells. Check surfaces or reduce cell size.');
    return { cells, cols, rows, peak, area, cut, fill };
  }
  function price(q, rate, waste) {
    if (![q, rate, waste].every((x) => Number.isFinite(x) && x >= 0))
      throw Error('Enter nonnegative quantities, prices and waste.');
    return Math.round(q * rate * (1 + waste / 100) * 100) / 100;
  }
  return { compare, pipe, crossing, mesh, parseTIN, delta, price };
})();
if (typeof module !== 'undefined') module.exports = CivilMath;
