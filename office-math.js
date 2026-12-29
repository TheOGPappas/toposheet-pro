const OfficeMath = (() => {
  // Compare the ink masks at progressively finer resolutions. Offsets move B onto A.
  function register(a, b, w, h) {
    const mask = (src, k) => {
      const width = Math.ceil(w / k),
        height = Math.ceil(h / k),
        data = new Uint8Array(width * height),
        points = [];
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if (src[y * w + x]) {
            const i = Math.floor(y / k) * width + Math.floor(x / k);
            if (!data[i]) points.push(i);
            data[i] = 1;
          }
      return { width, height, data, points };
    };
    let x = 0,
      y = 0,
      score = 0;
    for (const k of [8, 4, 2, 1]) {
      const A = mask(a, k),
        B = mask(b, k),
        step = Math.max(1, Math.ceil(B.points.length / 30000));
      if (!A.points.length || !B.points.length) throw Error('No plan linework found on a sheet.');
      let best = -1,
        nx = 0,
        ny = 0;
      const r = k === 8 ? 12 : 3;
      for (let j = y * 2 - r; j <= y * 2 + r; j++)
        for (let i = x * 2 - r; i <= x * 2 + r; i++) {
          let hit = 0;
          for (let t = 0; t < B.points.length; t += step) {
            const p = B.points[t],
              xx = (p % A.width) + i,
              yy = Math.floor(p / A.width) + j;
            if (xx >= 0 && yy >= 0 && xx < A.width && yy < A.height) hit += A.data[yy * A.width + xx];
          }
          if (hit > best || (hit === best && Math.hypot(i, j) < Math.hypot(nx, ny))) {
            nx = i;
            ny = j;
            best = hit;
          }
        }
      x = nx;
      y = ny;
      score = Math.min(1, (2 * best * step) / (A.points.length + B.points.length));
    }
    return { x, y, score };
  }
  function impact(before, after) {
    const old = new Map(before.map((a) => [a.id, a])),
      cur = new Map(after.map((a) => [a.id, a]));
    return Array.from(new Set([...old.keys(), ...cur.keys()]), (id) => {
      const a = old.get(id),
        b = cur.get(id),
        priced = (!a || a.cost != null) && (!b || b.cost != null);
      return {
        name: (a || b).name,
        unit: (a || b).unit,
        old: a?.q ?? 0,
        current: b?.q ?? 0,
        dq: (b?.q ?? 0) - (a?.q ?? 0),
        from: a?.rate,
        to: b?.rate,
        priorWaste: a?.waste,
        newWaste: b?.waste,
        delta: priced ? (b?.cost ?? 0) - (a?.cost ?? 0) : null,
      };
    });
  }
  // Topology is based on exact XYZ vertices, not a guessed snapping tolerance.
  function audit(faces, { low, high, steep, spike }) {
    if (![low, high, steep, spike].every(Number.isFinite) || low >= high || steep <= 0 || spike <= 0)
      throw Error('Check elevation range, slope and spike limits.');
    const points = new Map(),
      edges = new Map(),
      rows = [],
      boundary = new Map(),
      tris = new Set();
    const issue = (msg, p, v) => rows.push([msg, ...p, v]);
    const node = (p) => {
      const key = p.join(',');
      if (!points.has(key)) points.set(key, { p, id: points.size, neighbors: new Set() });
      return points.get(key);
    };
    for (const face of faces) {
      const [a, b, c] = face,
        dx = b[0] - a[0],
        dy = b[1] - a[1],
        ux = c[0] - a[0],
        uy = c[1] - a[1],
        det = dx * uy - dy * ux;
      if (Math.abs(det) < 1e-9) {
        issue('Degenerate face', a, '');
        continue;
      }
      const dz = b[2] - a[2],
        uz = c[2] - a[2],
        slope = (100 * Math.hypot(dz * uy - uz * dy, uz * dx - dz * ux)) / Math.abs(det);
      if (slope > steep) issue('Steep face %', a, slope);
      const nodes = face.map(node),
        key = nodes
          .map((p) => p.id)
          .sort()
          .join(':');
      if (tris.has(key)) {
        issue('Duplicate face', a, '');
        continue;
      }
      tris.add(key);
      nodes.forEach((p, i) => {
        const q = nodes[(i + 1) % 3],
          id = p.id < q.id ? p.id + ':' + q.id : q.id + ':' + p.id;
        p.neighbors.add(q);
        q.neighbors.add(p);
        if (!edges.has(id)) edges.set(id, { p, q, n: 0 });
        edges.get(id).n++;
      });
    }
    for (const { p, neighbors } of points.values()) {
      if (p[2] < low || p[2] > high) issue('Elevation outside range', p, p[2]);
      let lo = Infinity,
        hi = -Infinity;
      for (const a of neighbors) {
        lo = Math.min(lo, a.p[2]);
        hi = Math.max(hi, a.p[2]);
      }
      if (neighbors.size >= 3 && (p[2] > hi + spike || p[2] < lo - spike))
        issue('Possible spike / pit', p, p[2] - (p[2] > hi ? hi : lo));
    }
    for (const { p, q, n } of edges.values()) {
      if (n > 2) issue('Non-manifold edge', p.p, n);
      if (n === 1)
        for (const [a, b] of [
          [p, q],
          [q, p],
        ]) {
          if (!boundary.has(a)) boundary.set(a, []);
          boundary.get(a).push(b);
        }
    }
    const seen = new Set(),
      loops = [];
    for (const first of boundary.keys()) {
      if (seen.has(first)) continue;
      const todo = [first],
        ring = [];
      let valid = true;
      while (todo.length) {
        const p = todo.pop();
        if (seen.has(p)) continue;
        seen.add(p);
        ring.push(p.p);
        const next = boundary.get(p);
        if (next.length !== 2) valid = false;
        for (const q of next) if (!seen.has(q)) todo.push(q);
      }
      if (!valid) issue('Open / branching boundary', first.p, ring.length);
      else loops.push(ring);
    }
    const inside = ([x, y], ring) => {
      let hit = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i],
          b = ring[j];
        if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
      }
      return hit;
    };
    for (const ring of loops)
      if (loops.some((other) => other !== ring && inside(ring[0], other)))
        issue('Possible hole · boundary vertices', ring[0], ring.length);
    return rows;
  }
  return { register, impact, audit };
})();
if (typeof module !== 'undefined') module.exports = OfficeMath;
