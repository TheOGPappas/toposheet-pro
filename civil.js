(() => {
  'use strict';
  const M = CivilMath,
    d = document.createElement('dialog'),
    mobile = document.createElement('button');
  d.id = 'civil';
  mobile.className = 'btn civilMobile';
  mobile.textContent = 'Job tools';
  mobile.type = 'button';
  $('mStatus').insertBefore(mobile, $('mBtnPng'));
  document.body.append(d);
  const keys = [
    'Estimate',
    'Earthwork',
    'Utilities',
    'FieldSight',
    'Plan review',
    'Takeoff',
    'Surface QA',
    'Deliverables',
  ];
  d.innerHTML = `<header><div><small>JOB TOOLS</small><h2></h2></div><button id="cx">Close</button></header><nav>${keys.map((k) => `<button>${k}</button>`).join('')}</nav><section></section><output role="alert"></output>`;
  const body = d.querySelector('section'),
    error = d.querySelector('output'),
    on = (id, fn, event = 'onclick') => {
      $(id)[event] = async (e) => {
        error.textContent = '';
        try {
          await fn(e);
        } catch (ex) {
          error.textContent = ex.message;
        }
      };
    },
    n = (x) => (Number.isFinite(x) ? x.toFixed(2) : '—'),
    num = (id) => {
      const v = $(id).valueAsNumber;
      if (!Number.isFinite(v)) throw Error('Complete all numeric fields.');
      return v;
    },
    input = (id, label, v) =>
      `<label>${label}<input type="number" step="any" id="${id}" value="${esc(v)}"></label>`,
    btn = (id, label) => `<button id="${id}">${label}</button>`,
    pick = (id, label, items, i = 0) =>
      `<label>${label}<select id="${id}">${items.map((s, j) => `<option value="${j}" ${i === j ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>`,
    table = (heads, rows) =>
      `<div class="scroll"><table><thead><tr>${heads.map((k) => `<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`,
    csv = (file, rows) =>
      downloadTextFile(
        file + '.csv',
        rows
          .map((r) =>
            r
              .map(
                (x) =>
                  `"${(typeof x === 'string' ? x.replace(/^\s*[=+@-]/, "'$&") : String(x ?? '')).replaceAll('"', '""')}"`,
              )
              .join(','),
          )
          .join('\r\n'),
      ),
    job = () => val('jobName').trim() || 'Untitled job',
    grid = () => (S.coordMode === 'stateplane' ? String(crsEpsg()) : S.coordMode);
  const sections = [...document.querySelectorAll('.sidebar section.block')];
  sections.forEach((s, i) => $('civilJump').add(new Option(s.querySelector('h2').textContent.trim(), i)));
  on(
    'civilJump',
    (e) => {
      if (!e.target.value) return;
      const section = sections[Number(e.target.value)];
      section.style.scrollMarginTop = '130px';
      section.scrollIntoView({ block: 'start' });
      e.target.value = '';
    },
    'onchange',
  );
  let C,
    models = [],
    result = null,
    eg = 0,
    fg = 1,
    tab = 0,
    remote,
    pending,
    received;
  function init() {
    S.civil ??= { rates: {}, runs: [], records: {} };
    if (S.civil !== C) {
      C = S.civil;
      models = [];
      result = remote = pending = received = null;
      eg = 0;
      fg = 1;
    }
  }
  function open(i) {
    init();
    syncFromControls();
    tab = i;
    error.textContent = '';
    d.querySelector('h2').textContent = job();
    d.querySelectorAll('nav button').forEach((b, j) => b.setAttribute('aria-pressed', i === j));
    if (!d.open) d.showModal();
    body.innerHTML = '';
    try {
      const w = OfficeTools.workspace({
        C,
        body,
        on,
        n,
        num,
        input,
        btn,
        pick,
        table,
        csv,
        job,
        grid,
        models,
        open,
        d,
        resolve,
      });
      [estimate, earth, utilities, field, w.plans, w.takeoff, w.qa, w.deliver][i]();
    } catch (e) {
      error.textContent = e.message;
    }
    d.scrollTop = 0;
  }
  d.querySelectorAll('nav button').forEach((b, i) => (b.onclick = () => open(i)));
  $('civilOpen').onclick = mobile.onclick = () => open(tab);
  $('cx').onclick = () => d.close();
  function estimate() {
    const quantities = new Map(),
      skipped = [];
    function add(name, unit, q) {
      if (!Number.isFinite(q) || q <= 0) return;
      const id = JSON.stringify([name, unit]);
      if (!quantities.has(id)) quantities.set(id, { name, unit, q: 0, ...C.rates[id], id });
      quantities.get(id).q += q;
    }
    for (const sh of S.sheets) {
      for (const m of sh.markups || []) {
        const tag = `${sh.no} · ${m.group || m.label || m.kind}`;
        if (m.kind === 'count') add(tag, 'EA', 1);
        if (!['dist', 'area'].includes(m.kind)) continue;
        if (sh.type === 'print' && !sh.underlay?.cal?.verified) {
          skipped.push(sh.no);
          continue;
        }
        if (m.kind === 'dist') add(tag, 'LF', mkDistFt(m.pts));
        else {
          const sf = mkAreaSF(m.pts);
          add(tag, 'SF', sf);
          if (m.depthIn > 0) add(tag + ' · ' + m.depthIn + ' in', 'CY', (sf * m.depthIn) / 324);
        }
      }
    }
    for (const ent of S.imported) {
      if (S.importHidden[ent.layer] || !ent.fpts?.length) continue;
      const tag = 'CAD · ' + ent.layer;
      if (ent.kind === 'point') add(tag, 'EA', 1);
      if (ent.kind === 'poly') {
        const p = ent.fpts;
        if (ent.closed) add(tag, 'SF', mkAreaSF(p));
        else add(tag, 'LF', mkDistFt(p));
      }
    }
    for (const st of S.structures) add(STRUCT_TYPES[st.type]?.name || st.type, 'EA', 1);
    for (const r of C.runs) {
      try {
        add(r.type + ' · ' + r.dia + ' in', 'LF', resolve(r).length);
      } catch {
        skipped.push('disconnected pipe');
      }
    }
    if (result) {
      add('TIN · cut', 'CY', result.cut);
      add('TIN · fill', 'CY', result.fill);
    } else if (S.quantities) {
      add('Point grid · cut', 'CY', S.quantities.cutFt3 / 27);
      add('Point grid · fill', 'CY', S.quantities.fillFt3 / 27);
    }
    const items = [...quantities.values()];
    body.innerHTML = `<div class="summary" id="ctotal"></div><p>Visible CAD layers, structures, connected pipes and sheet measurements. Check for overlapping scope. Price only the rows you want to include; blank rates are excluded.</p>
 ${skipped.length ? `<p class="warn">Excluded — check scale or connections: ${esc([...new Set(skipped)].join(', '))}</p>` : ''}
 ${items.map(({ name, unit, q, rate, waste }, i) => `<div class="cost"><div>${esc(name)}<strong>${n(q)} ${unit}</strong></div>${input('cr' + i, '$/' + unit, rate ?? '')}${input('cw' + i, 'Waste %', waste ?? 0)}<b id="cs${i}"></b></div>`).join('') || '<p>Import linework or measure a distance, area or count on a sheet to start.</p>'}
 ${items.length ? btn('ccsv', 'Export estimate CSV') : ''}`;
    function update() {
      let total = 0,
        count = 0;
      const rows = [['Item', 'Quantity', 'Unit', 'Rate USD', 'Waste %', 'Amount USD']];
      $('ctotal').textContent = 'Check inputs';
      items.forEach(({ name, q, unit, id }, i) => {
        const rate = $('cr' + i).value === '' ? null : num('cr' + i),
          waste = num('cw' + i),
          cost = M.price(q, rate ?? 0, waste);
        if (rate !== null) count++;
        C.rates[id] = { rate, waste };
        total += cost;
        $('cs' + i).textContent = rate === null ? '—' : '$' + n(cost);
        rows.push([name, q, unit, rate, waste, rate === null ? '' : cost]);
      });
      $('ctotal').textContent = `$${n(total)}  ·  ${count} of ${items.length} items priced`;
      return [...rows, ['Total', '', '', '', '', n(total)]];
    }
    body.insertAdjacentHTML('beforeend', '<div id="impact"></div>');
    body.querySelectorAll('input').forEach((el) =>
      on(
        el.id,
        () => {
          if ($('impactRows')) $('impactRows').replaceChildren();
          update();
        },
        'oninput',
      ),
    );
    if (items.length) on('ccsv', () => csv('estimate', update()));
    update();
    OfficeTools.revisions({
      C,
      on,
      n,
      btn,
      table,
      csv,
      job,
      grid,
      skipped,
      current: () => {
        update();
        return items.map(({ id, name, q, unit }) => {
          const { rate, waste } = C.rates[id];
          return { id, name, q, unit, rate, waste, cost: rate == null ? null : M.price(q, rate, waste) };
        });
      },
    });
  }
  window.importCivilTIN = (doc) => {
    init();
    const incoming = M.parseTIN(doc);
    models.push(...incoming);
    result = null;
    open(1);
  };
  function earth() {
    const names = models.map((m) => `${m.name} · ${m.count} faces · ${m.unit} · ${m.epsg || 'CRS unknown'}`);
    body.innerHTML = `<h3>LandXML surfaces</h3><p>Load one or more TIN files. Confirm both use the same horizontal grid and vertical datum. Models and grid results stay in this session only. Export before closing the job.</p>
 <input hidden type="file" id="cxml" accept=".xml,.landxml" multiple>${btn('cload', 'Add LandXML')}
 ${models.length ? btn('cclear', 'Clear models') + `<p>${names.map(esc).join('<br>')}</p>` : ''}
 ${models.length > 1 ? `<div class="fields">${pick('ceg', 'Existing', names, eg)}${pick('cfg', 'Design', names, fg)}${input('cstep', 'Grid spacing · ft', C.step ?? 5)}</div>${btn('calc', 'Compare surfaces')}` : ''}<div id="cmap"></div>`;
    on('cload', () => {
      if (!isPro()) {
        d.close();
        requirePro('cad_convert');
        return;
      }
      $('cxml').click();
    });
    on(
      'cxml',
      async (e) => {
        const current = C,
          added = [];
        for (const f of e.target.files) {
          if (f.size > 30000000) throw Error('Use files under 30 MB.');
          added.push(...M.parseTIN(new DOMParser().parseFromString(await f.text(), 'text/xml')));
        }
        if (current !== S.civil) return;
        models.push(...added);
        result = null;
        earth();
      },
      'onchange',
    );
    if (models.length)
      on('cclear', () => {
        models = [];
        result = null;
        eg = 0;
        fg = 1;
        earth();
      });
    if (models.length) {
      $('cmap').before(
        Object.assign(document.createElement('button'), {
          textContent: 'Check machine-control surface',
          onclick: () => open(6),
        }),
      );
    }
    if (models.length < 2) return;
    for (const id of ['ceg', 'cfg', 'cstep'])
      on(
        id,
        () => {
          result = null;
          $('cmap').innerHTML = '';
          eg = +$('ceg').value;
          fg = +$('cfg').value;
        },
        'oninput',
      );
    on('calc', () => {
      eg = +$('ceg').value;
      fg = +$('cfg').value;
      const step = num('cstep');
      result = M.delta(models[eg], models[fg], step);
      C.step = step;
      scheduleAutosave();
      draw();
    });
    if (result) draw();
  }
  function draw() {
    const { cells, cols, rows, peak, area, cut, fill } = result;
    $('cmap').innerHTML =
      `<div class="summary">Cut ${n(cut)} CY · Fill ${n(fill)} CY<br>Net ${n(Math.abs(cut - fill))} CY ${cut >= fill ? 'surplus' : 'shortfall'}</div>
 <p>${n(area)} SF sampled · ${cells.length} common cell centers · north up. Red = cut, blue = fill, white = zero, gray = no data. Peak ${n(peak)} ft. Approximate, no shrink or swell.</p><canvas id="cheat"></canvas>${btn('cgrid', 'Export grid CSV')}${btn('cprice', 'Price quantities')}`;
    const canvas = $('cheat');
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#999';
    ctx.fillRect(0, 0, cols, rows);
    for (const [i, j, , , , , z] of cells) {
      const q = Math.round((215 * Math.abs(z)) / (peak || 1));
      ctx.fillStyle = z > 0 ? `rgb(255,${255 - q},${255 - q})` : `rgb(${255 - q},${255 - q / 2},255)`;
      ctx.fillRect(i, rows - 1 - j, 1, 1);
    }
    on('cgrid', () =>
      csv('surface-comparison', [
        ['E ft', 'N ft', 'EG ft', 'FG ft', 'Cut positive ft'],
        ...cells.map((a) => a.slice(2)),
      ]),
    );
    on('cprice', () => open(0));
  }
  function resolve(r) {
    const st = (k) => S.structures.find((s) => s.civilId === k);
    const a = st(r.from),
      b = st(r.to);
    if (!a || !b || !S.origin || grid() !== r.grid) throw Error('Check endpoints and grid.');
    return M.pipe(
      `${r.type} ${a.label} → ${b.label}`,
      { ...a, ...origToFeet(a.ox, a.oy) },
      { ...b, ...origToFeet(b.ox, b.oy) },
      r.start,
      r.end,
      r.dia,
      r.wall,
    );
  }
  function utilities() {
    const st = S.structures,
      labels = st.map((a) => a.label);
    st.forEach((a) => (a.civilId ??= nextUid()));
    body.innerHTML = `<h3>Pipe network</h3><p>Connect structures in flow order. Use inside diameter and inside bottom inverts. Cover uses endpoint rims only. Crossing checks use straight centerlines, not parallel offsets or bends. Verify utility locations in the field.</p>
 <div class="fields">${input('cgap', 'Required gap · ft', C.gap ?? 1.5)}${input('ccover', 'Minimum cover · ft', C.cover ?? 3)}</div>${btn('creview', 'Update checks')}
 <div id="cruns"></div>
 ${st.length < 2 ? '<p>Add two or more structures to your plan first.</p>' : `<h3>Add a run</h3><div class="fields">${pick('ctype', 'System', ['Storm', 'Sanitary', 'Water', 'Gas', 'Conduit', 'Other'])}${pick('ca', 'From', labels)}${pick('cb', 'To', labels, 1)}${input('cza', 'Start invert · ft', st[0].invert ?? '')}${input('czb', 'End invert · ft', st[1].invert ?? '')}${input('cdia', 'Inside Ø · in', 12)}${input('cwall', 'Wall · in', '')}</div>${btn('cadd', 'Connect structures')}`}`;
    function checks() {
      const gap = num('cgap'),
        cover = num('ccover');
      if (gap < 0 || cover < 0) throw Error('Use nonnegative thresholds.');
      C.gap = gap;
      C.cover = cover;
      scheduleAutosave();
      const pipes = [],
        rows = [],
        hits = [];
      C.runs.forEach((r, i) => {
        try {
          const p = resolve(r),
            depth = [p.a, p.b].map((a, j) => (Number.isFinite(a.rim) ? a.rim - p.at(j)[1] : null));
          rows.push([
            i + 1,
            p.label,
            n(p.length),
            n(p.slope),
            n(depth[0]),
            n(depth[1]),
            [
              depth.some((z) => z !== null && z < cover) ? 'LOW COVER' : '',
              depth.includes(null) ? 'RIM UNKNOWN' : '',
              p.slope <= 0 && ['Sanitary', 'Storm'].includes(r.type) ? 'CHECK FALL' : '',
            ]
              .filter(Boolean)
              .join(' · ') || '—',
          ]);
          for (const [k, q] of pipes) {
            const cross = M.crossing(q, p, gap);
            if (cross)
              hits.push([k + 1, i + 1, n(cross.stationA), n(cross.stationB), n(cross.gap), cross.status]);
          }
          pipes.push([i, p]);
        } catch {
          rows.push([i + 1, r.type, '—', '—', '—', '—', 'RECONNECT']);
        }
      });
      $('cruns').innerHTML = rows.length
        ? table(['#', 'Run', 'LF', 'Fall %', 'Cover A', 'Cover B', 'Review'], rows) +
          btn('cprofiles', 'Generate profiles & schedule') +
          rows.map((_, i) => btn('cdel' + i, 'Remove #' + (i + 1))).join('') +
          '<h3>Crossings</h3>' +
          (hits.length
            ? table(['A', 'B', 'Sta A ft', 'Sta B ft', 'Gap ft', 'Check'], hits)
            : '<p>No intersections detected among connected centerlines.</p>')
        : '';
      if (rows.length)
        on('cprofiles', () => {
          if (num('ccover') !== cover || num('cgap') !== gap) throw Error('Update the checks first.');
          const runs = C.runs.map((r) => {
            const p = resolve(r);
            return {
              ...r,
              label: p.label,
              a: p.a.label,
              b: p.b.label,
              rimA: p.a.rim,
              rimB: p.b.rim,
              length: p.length,
              slope: p.slope,
            };
          });
          OfficeTools.addDrawing(C, d, grid(), 'PIPE PROFILES', { runs, cover });
        });
      rows.forEach((_, i) =>
        on('cdel' + i, () => {
          C.runs.splice(i, 1);
          checks();
        }),
      );
    }
    on('creview', checks);
    checks();
    if (st.length < 2) return;
    for (const k of ['a', 'b'])
      on(
        'c' + k,
        () => {
          $('cz' + k).value = st[+$('c' + k).value].invert ?? '';
        },
        'onchange',
      );
    on('cadd', () => {
      checks();
      const r = {
        type: $('ctype').selectedOptions[0].text,
        from: st[+$('ca').value].civilId,
        to: st[+$('cb').value].civilId,
        start: num('cza'),
        end: num('czb'),
        dia: num('cdia'),
        wall: num('cwall'),
        grid: grid(),
      };
      resolve(r);
      C.runs.push(r);
      checks();
    });
  }
  const fieldOrigin = 'https://fieldsight-xi.vercel.app';
  const design = () => (S.propPoints.length ? S.propPoints : S.points);
  function pack() {
    if (S.coordMode === 'local' || !design().length || !S.origin || !val('jobName').trim())
      throw Error('Name the job and load georeferenced design points first.');
    const features = design().map((p) => {
      const ll = S.coordMode === 'latlon' ? { lon: p.ox, lat: p.oy } : spToLatLon(p.ox, p.oy);
      if (
        !ll ||
        !Number.isFinite(ll.lat) ||
        !Number.isFinite(ll.lon) ||
        Math.abs(ll.lat) > 90 ||
        Math.abs(ll.lon) > 180
      )
        throw Error('Check the job CRS.');
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [ll.lon, ll.lat] },
        properties: { name: String(p.id), design_ft: p.z, layer: 'SiteSheets design' },
      };
    });
    return {
      type: 'FeatureCollection',
      format: 'sitesheets-design-v1',
      job: job(),
      grid: grid(),
      features,
    };
  }
  function send() {
    const data = pack();
    C.transfer = { id: crypto.randomUUID(), data };
    scheduleAutosave();
    received = pending = null;
    $('cdata').innerHTML = '';
    return { ...data, transfer: C.transfer.id };
  }
  function accept(packet) {
    const cloud = C.cloudTransfer?.id === packet?.transfer && !!C.cloudTransfer;
    const t = cloud ? C.cloudTransfer : C.transfer;
    if (
      packet?.format !== 'fieldsight-shots-v1' ||
      !Array.isArray(packet.shots) ||
      !packet.shots.length ||
      packet.shots.length > 10000
    )
      throw Error('Choose a FieldSight v1 shot file (1–10,000 points).');
    if (!t || packet.transfer !== t.id || JSON.stringify(t.data) !== JSON.stringify(pack()))
      throw Error('Job or design has changed. Send the current design and return its matching shots.');
    if (
      cloud &&
      (packet.grid !== t.data.grid ||
        packet.datum !== t.datum ||
        packet.units !== 'ft' ||
        packet.job !== t.data.job)
    )
      throw Error('Grid, datum, job or units changed. Review the original package.');
    return packet.shots.map((p) => {
      if (
        !p ||
        typeof p.code !== 'string' ||
        !Number.isFinite(p.lon) ||
        !Number.isFinite(p.lat) ||
        Math.abs(p.lon) > 180 ||
        Math.abs(p.lat) > 90
      )
        throw Error('Invalid point in field package.');
      const xy = latLonToFeet(p.lat, p.lon);
      if (!xy || ![xy.fx, xy.fy].every(Number.isFinite)) throw Error('Cannot transform field coordinates.');
      const phone = p.src === 'phone' || /^phone/i.test(p.fix);
      return {
        ...xy,
        ...feetToOrig(xy.fx, xy.fy),
        code: p.code,
        z: !phone && Number.isFinite(p.orthoH) ? p.orthoH / 0.3048 : null,
        fixed:
          !phone &&
          p.fix === 'RTK Fix' &&
          !!p.src &&
          !p.flagged &&
          p.reviewedFix !== false &&
          (!cloud || (p.reviewedFix === true && Number.isFinite(p.poleM) && p.poleM >= 0)),
        fix: String(p.fix || 'Unknown'),
        receiverReviewed:
          ['usb', 'bluetooth'].includes(p.src) &&
          p.reviewedFix === true &&
          Number.isFinite(p.poleM) &&
          p.poleM >= 0,
        time: String(p.time || ''),
      };
    });
  }
  window.addEventListener('message', (e) => {
    if (!remote || remote !== e.source || e.origin !== fieldOrigin || C !== S.civil) return;
    if (e.data?.format === 'fieldsight-ready-v1' && pending) {
      remote.postMessage(pending, fieldOrigin);
      pending = null;
    }
    if (e.data?.format === 'fieldsight-shots-v1') {
      try {
        accept(e.data);
        received = e.data;
        open(3);
      } catch (ex) {
        open(3);
        error.textContent = ex.message;
      }
    }
  });
  function field() {
    body.innerHTML = `<h3>Send design points</h3><p>${design().length} ${S.propPoints.length ? 'proposed' : 'primary'} points · WGS84 positions, elevations in feet. Use the design ID as the FieldSight point code. Each send replaces the previous return ID. Save this job after sending if you plan to reopen it.</p>
 ${btn('claunch', 'Open in FieldSight')}${btn('cfile', 'Save design GeoJSON')}
 <h3>Return field shots</h3><p>Use Field Operations → SiteSheets. Check pole height and vertical datum. Phone observations have no usable elevation. Positive ΔZ means above design. Comparisons are preliminary, not acceptance.</p>
 <input id="cshots" type="file" accept=".json"><div class="fields">${input('ch', 'Horizontal limit · ft', C.h ?? 0.1)}${input('cv', 'Vertical limit · ft', C.v ?? 0.05)}</div><div id="cdata"></div>`;
    on('claunch', () => {
      pending = send();
      remote = window.open(fieldOrigin + '/#sitesheets', '_blank');
      if (!remote) throw Error('Popup blocked. Use the file option.');
    });
    on('cfile', () => downloadTextFile('sitesheets.geojson', JSON.stringify(send())));
    on(
      'cshots',
      async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        received = null;
        $('cdata').innerHTML = '';
        const packet = JSON.parse(await file.text());
        accept(packet);
        received = packet;
        review();
      },
      'onchange',
    );
    function review() {
      $('cdata').innerHTML = '';
      const h = num('ch'),
        v = num('cv'),
        rows = M.compare(design(), accept(received), h, v);
      C.h = h;
      C.v = v;
      const heads = ['ID', 'Fix', 'ΔE ft', 'ΔN ft', 'XY ft', 'ΔZ ft', 'Result'],
        lines = rows.map((r) => [r.code, r.fix, n(r.east), n(r.north), n(r.xy), n(r.dz), r.result]);
      $('cdata').innerHTML =
        table(heads, lines) + btn('cab', 'Create as-built table') + btn('caudit', 'Export checks CSV');
      OfficeTools.approvals({ rows, on, n, btn, C, d, grid, h, v, packet: received, accept });
      on('caudit', () =>
        csv('as-built', [
          heads.concat('X', 'Y', 'Z ft', 'UTC'),
          ...lines.map((r, i) => r.concat(rows[i].ox, rows[i].oy, rows[i].z, rows[i].time)),
        ]),
      );
      on('cab', () => {
        accept(received);
        const digits = S.coordMode === 'latlon' ? 6 : 2;
        const record = rows.filter((r) => r.result !== 'NOT SHOT');
        if (record.some((r) => r.code.length > 12))
          throw Error('Use point codes up to 12 characters for sheet output or export the full CSV.');
        const sh = addSheet('pttable', false);
        sh.title = 'AS-BUILT · FIELD CHECKS';
        sh.notes = `Draft · XY ${h} / Z ${v} ft · verify datum and fix`;
        C.records[sh.uid] = {
          grid: grid(),
          rows: record.map((r) => [
            r.code,
            r.ox.toFixed(digits),
            r.oy.toFixed(digits),
            n(r.z),
            `${r.result} · ${r.fix}${r.dz == null ? '' : ' · dZ ' + n(r.dz)}`,
          ]),
        };
        d.close();
        activateSheet(sh.uid);
        renderAll();
      });
    }
    for (const id of ['ch', 'cv'])
      on(
        id,
        () => {
          if (received) review();
        },
        'oninput',
      );
    if (received) review();
  }
  let previousLink;
  function saveLink(link) {
    const prior = C.cloudTransfer;
    C.cloudTransfer = link;
    try {
      if (!LS_OK || !lsSet(LS_AUTO, JSON.stringify(collectJobData())))
        throw Error('Cannot save the return ID locally. Save a job backup and free storage first.');
    } catch (e) {
      C.cloudTransfer = prior;
      throw e;
    }
    previousLink = prior;
  }
  const projectSync = window.installProjectTools?.({
    app: 'SiteSheets',
    mount: (btn) => $('cx').before(btn),
    account: () => ({ user: AUTH.user?.id, client: sbClient }),
    allowRead: () => isPro(),
    receiveKind: 'shots',
    publish(site, name) {
      init();
      const data = pack();
      const datum = prompt(
        'Vertical datum for ' +
          data.job +
          ' (elevations in international feet). Confirm with field control before publishing.',
        '',
      )?.trim();
      if (!datum) return;
      const id = crypto.randomUUID();
      const packet = ProjectCore.validate({ ...data, transfer: id, datum, units: 'ft' }, 'design');
      if (
        !confirm(
          'Publish ' +
            data.features.length +
            ' design points to ' +
            name +
            '? Job: ' +
            data.job +
            ' · Grid ' +
            data.grid +
            ' · ' +
            datum +
            ' · ft. Only the latest published design can receive shots.',
        )
      )
        return;
      saveLink({ id, data, datum, site });
      return packet;
    },
    undoPublish(packet) {
      if (C.cloudTransfer?.id === packet.transfer) saveLink(previousLink);
    },
    linkDesign(packet, site) {
      init();
      const { transfer, datum, units, parent, ...original } = packet,
        data = pack();
      if (ProjectCore.canonical(data) !== ProjectCore.canonical(original))
        throw Error('This design does not match the open job. Load the matching job and grid first.');
      saveLink({ id: transfer, data, datum, site });
    },
    receive(packet, site) {
      init();
      if (site !== C.cloudTransfer?.site || packet.transfer !== C.cloudTransfer.id)
        throw Error('Open the original saved job and revision before reviewing these observations.');
      accept(packet);
      received = packet;
      open(3);
    },
    context() {
      init();
      const points = design(),
        z = points.map((p) => p.z).filter(Number.isFinite);
      let checks = 'No returned observations in this review.';
      const details = S.sheets.map((s) => s.no + ' · ' + s.title);
      if (result)
        details.push('Grid estimate: cut ' + n(result.cut) + ' CY · fill ' + n(result.fill) + ' CY.');
      if (received) {
        try {
          const rows = M.compare(points, accept(received), C.h ?? 0.1, C.v ?? 0.05);
          const counts = new Map();
          for (const row of rows) {
            counts.set(row.result, (counts.get(row.result) || 0) + 1);
            details.push(
              row.code + ' · ' + row.result + ' · XY ' + n(row.xy) + ' ft · ΔZ ' + n(row.dz) + ' ft',
            );
          }
          checks =
            [...counts].map(([k, v]) => k + ': ' + v).join(' · ') +
            ' / XY ' +
            (C.h ?? 0.1) +
            ' ft · Z ' +
            (C.v ?? 0.05) +
            ' ft';
        } catch (e) {
          checks = 'Review blocked: ' + e.message;
        }
      }
      return {
        key: C,
        designPoints: points,
        name: job(),
        summary:
          points.length +
          ' design points · ' +
          S.sheets.length +
          ' sheets · ' +
          S.structures.length +
          ' structures · ' +
          C.runs.length +
          ' pipe runs',
        grid:
          'Job grid: ' +
          grid() +
          ' · design elevations in ft · ' +
          (C.cloudTransfer?.datum ? 'Last published datum: ' + C.cloudTransfer.datum : 'datum unconfirmed'),
        range: z.length
          ? 'Design elevations: ' +
            n(z.reduce((a, b) => Math.min(a, b))) +
            ' – ' +
            n(z.reduce((a, b) => Math.max(a, b))) +
            ' ft'
          : 'No finite design elevations.',
        checks,
        details,
      };
    },
    models() {
      init();
      const available = models
        .filter((m) => m.faces?.length)
        .map((m) => ({
          name: m.name,
          count: m.faces.length,
          unit: 'ft',
          grid: m.epsg ? 'EPSG ' + m.epsg : 'Grid unconfirmed',
          at: (i) => m.faces[i],
        }));
      const xyz = design().filter((p) => [p.fx, p.fy, p.z].every(Number.isFinite));
      if (xyz.length)
        available.push({
          name: job() + ' · design points',
          count: xyz.length,
          unit: 'ft',
          grid: grid(),
          at: (i) => [[xyz[i].fx, xyz[i].fy, xyz[i].z]],
        });
      return available;
    },
  });
})();
