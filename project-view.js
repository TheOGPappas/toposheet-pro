// Orthographic field preview. Keep source faces; never invent triangulation or grade.
window.terrainPreview = function (host, models) {
  const sel = host.querySelector('select'),
    canvas = host.querySelector('canvas'),
    ctx = canvas.getContext('2d'),
    caption = host.querySelector('output');
  let yaw = -0.48,
    pitch = 0.73,
    zoom = 1,
    ex = 1,
    start,
    faces = [],
    points = [],
    radius,
    origin,
    queued = false;
  function reset() {
    yaw = -0.48;
    pitch = 0.73;
    zoom = 1;
    ex = 1;
    host.querySelector('input').value = 1;
    draw();
  }
  function load() {
    const model = models[sel.selectedIndex],
      n = model.count,
      step = Math.max(1, Math.ceil(n / 6000));
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    faces = [];
    points = [];
    for (let i = 0; i < n; i += step) {
      const row = model.at(i);
      if (
        !Array.isArray(row) ||
        !row.length ||
        row.some((p) => p.length !== 3 || !p.every(Number.isFinite))
      )
        continue;
      for (const p of row)
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a], p[a]);
          hi[a] = Math.max(hi[a], p[a]);
        }
      if (row.length === 3) faces.push(row);
      else points.push(row[0]);
    }
    if (!faces.length && !points.length) {
      caption.textContent = 'No finite XYZ values.';
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    origin = lo.map((v, i) => (v + hi[i]) / 2);
    radius = Math.max(0.01, ...lo.map((v, i) => hi[i] - v));
    caption.textContent =
      (step > 1 ? 'Sampled · ' : '') +
      (faces.length || points.length) +
      ' of ' +
      n +
      (faces.length ? ' faces' : ' points') +
      '   /   Z ' +
      lo[2].toFixed(2) +
      ' – ' +
      hi[2].toFixed(2) +
      ' ' +
      model.unit +
      '   /   ' +
      model.grid +
      ' · Preview only';
    reset();
  }
  function draw() {
    if (queued || !origin) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const w = (canvas.width = Math.max(canvas.clientWidth * 2, 400)),
        h = (canvas.height = canvas.clientHeight * 2);
      const k = (0.74 * Math.min(w, h) * zoom) / radius,
        ca = Math.cos(yaw),
        sa = Math.sin(yaw),
        cb = Math.cos(pitch),
        sb = Math.sin(pitch);
      function project([x, y, z]) {
        x -= origin[0];
        y -= origin[1];
        z = (z - origin[2]) * ex;
        const a = x * ca - y * sa,
          b = x * sa + y * ca;
        return [w / 2 + k * a, h / 2 - k * (b * sb + z * cb), -b * cb + z * sb, z / ex / radius];
      }
      ctx.fillStyle = '#0a2033';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#204057';
      ctx.lineWidth = 1;
      for (let i = 0; i < Math.max(w, h); i += 56) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, h);
        ctx.moveTo(0, i);
        ctx.lineTo(w, i);
        ctx.stroke();
      }
      const screen = faces.map((f) => f.map(project)),
        sum = (f, i) => f[0][i] + f[1][i] + f[2][i];
      screen.sort((a, b) => sum(a, 2) - sum(b, 2));
      for (const f of screen) {
        ctx.beginPath();
        ctx.moveTo(...f[0].slice(0, 2));
        ctx.lineTo(...f[1].slice(0, 2));
        ctx.lineTo(...f[2].slice(0, 2));
        ctx.closePath();
        ctx.fillStyle = 'hsl(' + (172 - sum(f, 3) * 85) + ' 51% 51%)';
        ctx.fill();
        ctx.strokeStyle = '#0b324d88';
        ctx.stroke();
      }
      for (const p of points) {
        const [x, y] = project(p);
        ctx.fillStyle = '#ffce72';
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'white';
      ctx.font = 'bold 24px system-ui';
      ctx.fillText('Z ×' + ex + '    /    ' + Math.round(zoom * 100) + '%', 22, 40);
    });
  }
  if (!models.length) {
    host.textContent = 'Load a LandXML surface or points with verified elevations to see a 3D preview.';
    return;
  }
  models.forEach((m, i) => sel.add(new Option(m.name, i)));
  sel.onchange = load;
  canvas.onpointerdown = (e) => {
    start = [e.clientX, e.clientY, yaw, pitch];
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!start) return;
    yaw = start[2] + (e.clientX - start[0]) * 0.012;
    pitch = Math.max(0.03, Math.min(1.56, start[3] + (e.clientY - start[1]) * 0.01));
    draw();
  };
  canvas.onlostpointercapture = () => {
    start = null;
  };
  canvas.onkeydown = (e) => {
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      yaw += { ArrowLeft: -0.2, ArrowRight: 0.2 }[e.key] || 0;
      pitch = Math.max(0.03, Math.min(1.56, pitch + ({ ArrowUp: 0.12, ArrowDown: -0.12 }[e.key] || 0)));
      draw();
    }
  };
  host.querySelector('input').oninput = (e) => {
    ex = Number(e.target.value);
    draw();
  };
  host.querySelector('[data-reset]').onclick = reset;
  host.querySelectorAll('[data-zoom]').forEach(
    (btn) =>
      (btn.onclick = () => {
        zoom = Math.min(10, Math.max(0.2, zoom * Number(btn.dataset.zoom)));
        draw();
      }),
  );
  load();
};
