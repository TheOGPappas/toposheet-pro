const OfficeTools = (() => {
  function revisions({ C, on, n, btn, table, csv, job, grid, skipped, current }) {
    const draw = () => {
      const base = C.baseline;
      $('impact').innerHTML =
        '<h3>Revision cost impact</h3><p>Match by item name and unit. Includes changes in rates and waste. Renamed items appear as removals and additions. Check hidden layers and the TIN selection before comparing.</p>' +
        (base
          ? '<p>Baseline: ' +
            esc(base.name) +
            ' · ' +
            esc(base.job) +
            ' · ' +
            esc(base.utc) +
            '</p>' +
            btn('diffCost', 'Compare to current')
          : '') +
        '<label>Revision label<input id="baselineName" placeholder="e.g. Issued set 03"></label>' +
        btn('baselineSave', base ? 'Replace baseline' : 'Save current baseline') +
        '<div id="impactRows"></div>';
      on('baselineSave', () => {
        const rows = current(),
          name = val('baselineName').trim();
        if (!rows.length || !name || skipped.length)
          throw Error('Name the revision and resolve excluded items before saving a nonempty estimate.');
        if (base && !confirm('Replace the previous cost baseline?')) return;
        C.baseline = { name, job: job(), grid: grid(), utc: new Date().toISOString(), rows };
        scheduleAutosave();
        draw();
      });
      if (base)
        on('diffCost', () => {
          if (base.grid !== grid() || base.job !== job())
            throw Error('Restore the original job name and coordinate system.');
          if (skipped.length) throw Error('Resolve skipped quantities before comparing revisions.');
          const diff = OfficeMath.impact(base.rows, current());
          const cols = [
            'Item',
            'Unit',
            'Prior',
            'Current',
            'Δ qty',
            'Prior $/unit',
            'New $/unit',
            'Old waste %',
            'New waste %',
            'Δ USD',
          ];
          const rows = diff.map((r) => [
            r.name,
            r.unit,
            n(r.old),
            n(r.current),
            n(r.dq),
            n(r.from),
            n(r.to),
            n(r.priorWaste),
            n(r.newWaste),
            r.delta == null ? 'UNPRICED' : n(r.delta),
          ]);
          const missing = diff.filter((r) => r.delta == null).length,
            total = n(diff.reduce((s, r) => s + (r.delta ?? 0), 0));
          $('impactRows').innerHTML =
            '<div class="summary">Priced change: $' +
            total +
            ' · ' +
            missing +
            ' unpriced</div>' +
            table(cols, rows) +
            btn('diffDownload', 'Download comparison');
          on('diffDownload', () =>
            csv('revision-impact', [
              ['Baseline', base.name, base.utc],
              cols,
              ...rows,
              ['Priced change USD', total, 'Unpriced', missing],
            ]),
          );
        });
    };
    draw();
  }
  function approvals({ rows, on, n, btn, C, d, grid, h, v, packet, accept }) {
    const eligible = rows.filter(
      (r) => r.result === 'WITHIN' && r.receiverReviewed && Number.isFinite(r.z) && r.code,
    );
    if (!eligible.length) return;
    $('cdata').insertAdjacentHTML(
      'beforeend',
      '<h3>As-built drawing</h3><p>Approve individual fixed observations within both limits. Not a survey certification.</p>' +
        eligible
          .map(
            (r, i) =>
              '<label class="review"><input type="checkbox" id="approve' +
              i +
              '">' +
              esc(r.code) +
              ' · ' +
              n(r.z) +
              ' ft · ΔZ ' +
              n(r.dz) +
              '</label>',
          )
          .join('') +
        btn('capprove', 'Draw approved observations'),
    );
    on('capprove', () => {
      accept(packet);
      const approved = eligible.filter((r, i) => $('approve' + i).checked);
      if (!approved.length) throw Error('Select observations to approve.');
      addDrawing(C, d, grid(), 'AS-BUILT OBSERVATIONS', {
        approved,
        h,
        v,
        transfer: packet.transfer,
        datum: packet.datum || 'Confirm vertical datum',
        date: new Date().toISOString(),
      });
    });
  }
  function addDrawing(C, d, grid, title, data) {
    const sh = addSheet('blank', false);
    sh.title = title;
    sh.notes = 'Snapshot · regenerate after revisions';
    C.drawings ??= {};
    C.drawings[sh.uid] = { ...data, grid, job: val('jobName'), created: new Date().toISOString() };
    d.close();
    activateSheet(sh.uid);
    renderAll();
    scheduleAutosave();
  }
  function drawing(sh, record) {
    const grid = S.coordMode === 'stateplane' ? String(crsEpsg()) : S.coordMode;
    if (record.grid !== grid) throw Error('Restore the original drawing grid.');
    const { approved, runs } = record,
      groups = [];
    if (runs) for (const r of runs) groups.push([r]);
    else for (let i = 0; i < approved.length; i += 12) groups.push(approved.slice(i, i + 12));
    const fmt = (v) => (Number.isFinite(v) ? v.toFixed(2) : '—');
    return groups.map((group, idx) =>
      sheetFrame(sh, 'NTS', (W, H, m, tb, ink) => {
        const width = W - 2 * m - 0.4,
          height = H - 2 * m - tb - 0.5,
          k = Math.min(width / 1000, height / 610);
        let svg =
          '<g transform="translate(' +
          (m + 0.2) +
          ' ' +
          (m + 0.25) +
          ') scale(' +
          k +
          ')" fill="' +
          ink +
          '" font-size="14">';
        function text(x, y, t, size = 14, weight = 500) {
          svg +=
            '<text x="' +
            x +
            '" y="' +
            y +
            '" font-size="' +
            size +
            '" font-weight="' +
            weight +
            '">' +
            esc(t) +
            '</text>';
        }
        const line = (x, y, u, v, w = 1, color = ink) =>
          (svg +=
            '<line x1="' +
            x +
            '" y1="' +
            y +
            '" x2="' +
            u +
            '" y2="' +
            v +
            '" stroke="' +
            color +
            '" stroke-width="' +
            w +
            '"/>');
        text(10, 24, sh.title + '   /   ' + (idx + 1) + ' of ' + groups.length, 22, 700);
        text(
          10,
          50,
          'SNAPSHOT   ' +
            record.created.slice(0, 10) +
            ' UTC' +
            '   /   ' +
            record.job +
            '   /   Grid ' +
            grid +
            '   /   Elevations in ft',
        );
        line(10, 64, 985, 64);
        if (runs) {
          const r = group[0],
            z = [r.start, r.end],
            rims = [r.rimA, r.rimB],
            top = z.map((t) => t + (r.dia + r.wall) / 12);
          const levels = [...z, ...rims, ...top].filter(Number.isFinite),
            low = Math.min(...levels) - 1,
            high = Math.max(...levels) + 1,
            Y = (v) => 395 - (250 * (v - low)) / (high - low);
          text(
            10,
            96,
            r.label +
              '   /   ' +
              r.dia +
              ' in   /   ' +
              fmt(r.length) +
              ' LF   /   Fall ' +
              fmt(r.slope) +
              '%',
            18,
            700,
          );
          for (let i = 0; i <= 4; i++) {
            const a = low + (i * (high - low)) / 4;
            line(90, Y(a), 930, Y(a), 0.4);
            text(15, Y(a), fmt(a));
          }
          line(110, Y(z[0]), 910, Y(z[1]), 4, '#139998');
          line(110, Y(top[0]), 910, Y(top[1]), 2);
          text(110, 130, r.a);
          text(835, 130, r.b);
          const columns = [10, 176, 346, 500, 666, 825];
          ['Structure', 'Station (ft)', 'Rim (ft)', 'Invert (ft)', 'Cover (ft)', 'Check'].forEach((t, j) =>
            text(columns[j], 434, t, 15, 700),
          );
          line(10, 444, 985, 444, 0.8);
          for (let i = 0; i < 2; i++) {
            const x = 110 + 800 * i,
              y = 468 + 33 * i,
              cover = Number.isFinite(rims[i]) ? rims[i] - top[i] : null;
            line(x, 140, x, 400, 1.6);
            if (cover !== null) line(x - 15, Y(rims[i]), x + 15, Y(rims[i]), 3);
            [
              i ? r.b : r.a,
              fmt(i ? r.length : 0),
              fmt(rims[i]),
              fmt(z[i]),
              fmt(cover),
              cover === null ? 'NO RIM' : cover < record.cover ? 'LOW COVER' : '—',
            ].forEach((t, j) => text(columns[j], y, t));
          }
          text(
            10,
            552,
            'Teal: inside invert. Thin line: outside crown. Cover measured at rims only. No intermediate ground inferred.',
          );
          text(
            10,
            579,
            'Minimum endpoint cover ' +
              fmt(record.cover) +
              ' ft · Wall ' +
              fmt(r.wall) +
              ' in · ' +
              (r.slope <= 0 ? 'Check flow direction.' : 'Check crossings before issue.'),
          );
        } else {
          const xs = group.map((a) => a.fx),
            ys = group.map((a) => a.fy),
            cx = (Math.min(...xs) + Math.max(...xs)) / 2,
            cy = (Math.min(...ys) + Math.max(...ys)) / 2;
          const s = 370 / Math.max(1, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
          text(10, 96, 'N ↑    Observed positions · page extent only', 16, 700);
          ['No.', 'ID', 'Elev ft', 'ΔZ ft', 'ΔXY ft'].forEach((t, j) =>
            text([470, 522, 704, 810, 910][j], 96, t, 16, 700),
          );
          line(470, 106, 985, 106, 0.8);
          group.forEach((a, i) => {
            const x = 220 + (a.fx - cx) * s,
              y = 315 - (a.fy - cy) * s;
            svg += '<circle cx="' + x + '" cy="' + y + '" r="6" fill="#109d99"/>';
            text(x + 9, y - 6, i + 1, 14, 700);
            [i + 1, a.code, fmt(a.z), fmt(a.dz), fmt(a.xy)].forEach((t, j) =>
              text([470, 522, 704, 810, 910][j], 136 + 31 * i, t),
            );
          });
          text(
            10,
            540,
            'Approved observations · Limits XY ' + record.h + ' ft / Z ' + record.v + ' ft · ' + record.datum,
          );
          text(
            10,
            568,
            'Transfer ' +
              record.transfer +
              ' · Not a certified survey. Check clustered points against the coordinate table.',
          );
        }
        return svg + '</g>';
      }),
    );
  }
  let ocrLoader;
  async function scan(image, status) {
    const root = new URL('./ocr/', location.href).href;
    if (!ocrLoader)
      ocrLoader = new Promise((ok, bad) => {
        const script = document.createElement('script');
        script.onload = ok;
        script.onerror = () => {
          ocrLoader = null;
          bad(Error('Cannot load local text reader.'));
        };
        script.src = root + 'tesseract.min.js';
        document.head.append(script);
      });
    await ocrLoader;
    let worker;
    try {
      worker = await Tesseract.createWorker('eng', 1, {
        workerPath: root + 'worker.min.js',
        langPath: root,
        corePath: root + 'tesseract-core-lstm.wasm.js',
        workerBlobURL: false,
        logger: (m) => (status.textContent = m.status + ' ' + Math.round((m.progress || 0) * 100) + '%'),
      });
      await worker.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' });
      return (await worker.recognize(image)).data.text;
    } finally {
      await worker?.terminate();
    }
  }
  async function loadImage(src) {
    if (!/^data:image\/(png|jpeg|webp);base64,/i.test(src)) throw Error('Use a raster print sheet.');
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  }
  function workspace({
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
  }) {
    function plans() {
      const sheets = S.sheets.filter((sh) => sh.underlay?.img),
        labels = sheets.map((s) => s.no + ' · ' + s.underlay.name);
      body.innerHTML =
        '<h3>Print overlay & scanned text</h3><p>Use imported PDF or image sheets. Align same-scale, same-orientation plans. Review registration at known corners before relying on any change.</p>';
      if (!sheets.length) {
        body.insertAdjacentHTML(
          'beforeend',
          '<p>Import a print sheet to read it. Add a second print to compare revisions.</p>',
        );
        return;
      }
      body.insertAdjacentHTML(
        'beforeend',
        '<div class="fields">' +
          pick('ovA', 'Original', labels) +
          pick('ovB', 'Revised / OCR source', labels, Math.min(1, sheets.length - 1)) +
          '</div>' +
          (sheets.length > 1 ? btn('align', 'Auto-align & compare') : '') +
          btn('scan', 'Read scanned text') +
          '<div id="comparison"></div><output id="scanState"></output><div id="scanText"></div>',
      );
      const selected = (id) => sheets[+$(id).value];
      let cycle = 0;
      for (const k of ['ovA', 'ovB'])
        on(
          k,
          () => {
            cycle++;
            for (const id of ['comparison', 'scanText', 'scanState']) $(id).replaceChildren();
          },
          'onchange',
        );
      if (sheets.length > 1)
        on('align', async () => {
          const dest = $('comparison'),
            gen = ++cycle,
            a = selected('ovA'),
            b = selected('ovB');
          dest.replaceChildren();
          if (a === b) throw Error('Choose two different print sheets.');
          const [A, B] = await Promise.all([a, b].map((sh) => loadImage(sh.underlay.img)));
          if (!dest.isConnected || cycle !== gen) return;
          if (Math.abs(A.width / A.height / (B.width / B.height) - 1) > 0.01)
            throw Error('Page shapes differ. Match the crop and rotation before overlay.');
          const scale = Math.min(1, 1600 / Math.max(A.width, A.height)),
            w = Math.round(A.width * scale),
            h = Math.round(A.height * scale);
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          canvas.id = 'ov-canvas';
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          const ink = (img) => {
            ctx.fillStyle = 'white';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const px = ctx.getImageData(0, 0, w, h).data,
              mask = new Uint8Array(w * h);
            for (let i = 0; i < w * h; i++) mask[i] = px[4 * i] + px[4 * i + 1] + px[4 * i + 2] < 660 ? 1 : 0;
            return mask;
          };
          const old = ink(A),
            next = ink(B),
            fit = OfficeMath.register(old, next, w, h);
          dest.innerHTML =
            '<p>Teal: added · Red: removed · Gray: common. Pixel differences include scan noise. ' +
            (fit.score < 0.45 ? 'Weak match — verify alignment manually.' : 'Verify alignment visually.') +
            ' No rotation correction.</p><div class="fields">' +
            input('ovX', 'Right · preview px', fit.x) +
            input('ovY', 'Down · preview px', fit.y) +
            '</div>' +
            btn('saveOverlay', 'Save comparison PNG');
          dest.prepend(canvas);
          function paint() {
            ctx.clearRect(0, 0, w, h);
            const x = num('ovX'),
              y = num('ovY');
            if (![x, y].every(Number.isInteger) || Math.abs(x) >= w || Math.abs(y) >= h)
              throw Error('Use integer offsets within the preview.');
            const result = ctx.createImageData(w, h),
              px = result.data;
            for (let j = 0; j < h; j++)
              for (let i = 0; i < w; i++) {
                const p = j * w + i,
                  u = old[p],
                  v = i >= x && i - x < w && j >= y && j - y < h && next[(j - y) * w + i - x];
                const k = p * 4;
                px[k] = u ? (v ? 125 : 215) : v ? 0 : 255;
                px[k + 1] = u ? (v ? 125 : 40) : v ? 137 : 255;
                px[k + 2] = u ? (v ? 125 : 57) : v ? 132 : 255;
                px[k + 3] = 255;
              }
            ctx.putImageData(result, 0, 0);
          }
          on('ovX', paint, 'oninput');
          on('ovY', paint, 'oninput');
          paint();
          on('saveOverlay', () => {
            paint();
            const a = document.createElement('a');
            a.download = 'revision-overlay.png';
            a.href = canvas.toDataURL();
            a.click();
          });
        });
      on('scan', async () => {
        if (!isPro()) {
          d.close();
          requirePro('cad_convert');
          return;
        }
        const b = selected('ovB'),
          target = $('scanText'),
          status = $('scanState'),
          button = $('scan');
        button.disabled = true;
        try {
          const img = await loadImage(b.underlay.img);
          if (img.width * img.height > 32000000)
            throw Error('Use a smaller sheet or cropped detail for OCR.');
          const text = await scan(img, status);
          if (!target.isConnected || b !== selected('ovB')) return;
          status.textContent =
            'English OCR on this device · Verify callouts, units and table columns against the drawing. No quantities accepted automatically.';
          target.innerHTML =
            '<label>Review extracted text<textarea id="ocrReview"></textarea></label>' +
            btn('ocrSave', 'Save reviewed text');
          $('ocrReview').value = text;
          on('ocrSave', () =>
            downloadTextFile(
              'reviewed-scan.txt',
              b.no + ' · ' + b.underlay.name + '\n' + $('ocrReview').value,
            ),
          );
        } finally {
          button.disabled = false;
        }
      });
    }
    function takeoff() {
      const candidates = new Map();
      let skipped = 0;
      function add(name, unit, q) {
        if (!(Number.isFinite(q) && q > 0)) {
          skipped++;
          return;
        }
        const key = JSON.stringify([name, unit]);
        if (!candidates.has(key)) candidates.set(key, { name, unit, q: 0, count: 0 });
        const c = candidates.get(key);
        c.q += q;
        c.count++;
      }
      for (const e of S.imported) {
        if (S.importHidden[e.layer] || !e.fpts?.length) continue;
        const name = 'CAD · ' + e.layer;
        if (e.kind === 'point') add(name, 'EA', 1);
        if (e.kind === 'poly')
          add(name, e.closed ? 'SF' : 'LF', e.closed ? mkAreaSF(e.fpts) : mkDistFt(e.fpts));
      }
      for (const sh of S.sheets)
        for (const m of sh.markups || []) {
          const tag = sh.no + ' · ' + (m.group || m.label || m.kind);
          if (m.kind === 'count') add(tag, 'EA', 1);
          if (!['area', 'dist'].includes(m.kind)) continue;
          if (sh.type === 'print' && !sh.underlay?.cal?.verified) {
            skipped++;
            continue;
          }
          add(tag, m.kind === 'area' ? 'SF' : 'LF', m.kind === 'area' ? mkAreaSF(m.pts) : mkDistFt(m.pts));
        }
      for (const st of S.structures) add(STRUCT_TYPES[st.type]?.name || st.type, 'EA', 1);
      for (const r of C.runs) {
        try {
          add(r.type + ' · ' + r.dia + ' in', 'LF', resolve(r).length);
        } catch {
          skipped++;
        }
      }
      const rows = [...candidates.values()];
      body.innerHTML =
        '<h3>Review detected quantities</h3><p>Visible CAD geometry, measured markups, structures and pipes. Closed shapes use area; open ones use length. Check drawing units and overlaps. Only checked items go into this export; Estimate is unchanged.</p>' +
        (skipped
          ? '<p class="warn">' + skipped + ' skipped. Verify scale, dimensions or connections.</p>'
          : '') +
        (rows.length
          ? rows
              .map(
                (r, i) =>
                  '<label class="review"><input type="checkbox" id="qty' +
                  i +
                  '">' +
                  esc(r.name) +
                  ' (' +
                  r.count +
                  ')<span>' +
                  n(r.q) +
                  ' ' +
                  r.unit +
                  '</span></label>',
              )
              .join('') +
            '<div class="summary" id="quantTotal"></div>' +
            btn('qtyOut', 'Export reviewed CSV')
          : '<p>Import CAD geometry or measure a calibrated sheet first.</p>');
      if (!rows.length) return;
      function checked() {
        const result = rows.filter((r, i) => $('qty' + i).checked),
          totals = {};
        for (const r of result) totals[r.unit] = (totals[r.unit] || 0) + r.q;
        $('quantTotal').textContent =
          Object.entries(totals)
            .map(([u, q]) => n(q) + ' ' + u)
            .join(' · ') || 'No items selected';
        return result;
      }
      rows.forEach((r, i) => on('qty' + i, checked, 'onchange'));
      checked();
      on('qtyOut', () => {
        const selected = checked();
        if (!selected.length) throw Error('Review and select items first.');
        csv('reviewed-takeoff', [
          ['Job', 'Item', 'Features', 'Unit', 'Quantity'],
          ...selected.map((r) => [job(), r.name, r.count, r.unit, r.q]),
        ]);
      });
    }
    function qa() {
      body.innerHTML =
        '<h3>Machine-control surface checks</h3><p>Check imported LandXML triangles in international feet. Enter the project elevation range, allowable slope and local spike threshold. Interior boundaries may be intentional exclusions. This does not verify a datum or certify a model.</p>';
      if (!models.length) {
        body.insertAdjacentHTML('beforeend', btn('qaLoad', 'Load LandXML in Earthwork'));
        on('qaLoad', () => open(1));
        return;
      }
      body.insertAdjacentHTML(
        'beforeend',
        pick(
          'qaModel',
          'Surface',
          models.map((m) => m.name + ' · ' + m.count + ' faces · ' + (m.epsg || 'Unknown grid')),
        ) +
          '<div class="fields">' +
          input('qaLow', 'Minimum ft', '') +
          input('qaHigh', 'Maximum ft', '') +
          input('qaSlope', 'Max slope %', 100) +
          input('qaSpike', 'Spike / pit ft', 2) +
          '</div>' +
          btn('qaGo', 'Run surface checks') +
          '<div id="qaResults"></div>',
      );
      for (const item of body.querySelectorAll('input,select'))
        item.oninput = () => $('qaResults').replaceChildren();
      on('qaGo', () => {
        const model = models[+$('qaModel').value],
          limits = { low: num('qaLow'), high: num('qaHigh'), steep: num('qaSlope'), spike: num('qaSpike') };
        const rows = OfficeMath.audit(model.faces, limits),
          head = ['Finding', 'E ft', 'N ft', 'Z ft', 'Value'];
        $('qaResults').innerHTML =
          '<div class="summary">' +
          rows.length +
          ' flags · ' +
          model.faces.length +
          ' faces</div><p>Review first 100 flags here. Export includes all findings. Check boundaries and control independently before export.</p>' +
          table(
            head,
            rows.slice(0, 100).map(([k, ...v]) => [k, ...v.map(n)]),
          ) +
          btn('qaSave', 'Save QA CSV');
        on('qaSave', () =>
          csv('surface-check', [
            ['Surface', model.name, 'EPSG', model.epsg || 'Unknown'],
            ['Limits', JSON.stringify(limits)],
            head,
            ...rows,
          ]),
        );
      });
    }
    function deliver() {
      const company = companyLines();
      body.innerHTML =
        '<h3>Branded project package</h3><p>' +
        esc(company.name || 'Set a company name in the title block first.') +
        ' · ' +
        esc(job()) +
        '</p><p>Choose sheets for a ZIP with a branded issue report and individual SVG drawings. Includes visible title blocks, notes and markups. Review output before sending. No job source file or rate table included.</p>' +
        S.sheets
          .map(
            (s, i) =>
              '<label class="review"><input type="checkbox" id="issue' +
              i +
              '">' +
              esc(s.no + ' · ' + s.title) +
              '</label>',
          )
          .join('') +
        '<label>Issue description<input id="issueNote" placeholder="Purpose and revision"></label>' +
        btn('issueZip', 'Build package');
      on('issueZip', () => {
        if (!isPro()) {
          d.close();
          requirePro('print_set');
          return;
        }
        const selected = S.sheets.filter((s, i) => $('issue' + i).checked),
          note = val('issueNote').trim();
        if (!company.name || !val('jobName').trim() || !note || !selected.length)
          throw Error('Enter company and job names, select sheets and describe the issue.');
        const bundle = {},
          list = [],
          active = activeSheet(),
          prev = S._buildingSheet;
        S._sheetSwap = true;
        try {
          selected.forEach((s, i) => {
            const pages = buildPagesForSheet(s);
            pages.forEach((page, j) => {
              const doc = new DOMParser().parseFromString(page, 'image/svg+xml');
              if (
                doc.querySelector('parsererror,script,foreignObject') ||
                [...doc.querySelectorAll('*')].some((e) =>
                  [...e.attributes].some(
                    (a) =>
                      /^on/i.test(a.name) ||
                      (a.localName === 'href' && !/^(#|data:image\/(jpeg|png|webp);base64,)/i.test(a.value)),
                  ),
                )
              )
                throw Error(
                  'Sheet ' +
                    s.no +
                    ' has unsupported or external content. Use a local image or print from the app.',
                );
              const file = 'sheet-' + (i + 1) + '-' + (j + 1) + '.svg';
              bundle[file] = fflate.strToU8(page);
              list.push(file + '   /   ' + s.no + '   ' + s.title);
            });
          });
        } finally {
          if (active) loadSheetIntoControls(active);
          S._sheetSwap = false;
          S._buildingSheet = prev;
        }
        const stamp = new Date().toISOString(),
          logo = /^data:image\/(jpeg|png|webp);base64,/i.test(S.logo)
            ? '<image href="' + esc(S.logo) + '" x="625" y="25" width="140" height="70"/>'
            : '';
        const lines = [
          company.addr + '   ' + company.phone,
          job(),
          stamp + '   ·   ' + grid(),
          note,
          ...list,
        ].flatMap((t) => String(t).match(/.{1,80}/g) || ['']);
        bundle['issue-report.svg'] = fflate.strToU8(
          '<svg xmlns="http://www.w3.org/2000/svg" width="820" height="' +
            (175 + lines.length * 28) +
            '"><rect width="100%" height="100%" fill="white"/><path fill="#133854" d="M0 0h820v115H0z"/>' +
            logo +
            '<g font-family="Arial,sans-serif"><text x="36" y="44" fill="#ffcd70" font-size="15">PROJECT ISSUE REPORT</text><text x="36" y="84" fill="white" font-size="24">' +
            esc(company.name) +
            '</text>' +
            lines
              .map(
                (r, i) =>
                  '<text x="36" y="' +
                  (152 + i * 28) +
                  '" font-size="16" fill="#133854">' +
                  esc(r) +
                  '</text>',
              )
              .join('') +
            '</g></svg>',
        );
        const a = document.createElement('a');
        a.href = URL.createObjectURL(
          new Blob([fflate.zipSync(bundle, { level: 1 })], { type: 'application/zip' }),
        );
        a.download = 'SiteSheets-issue.zip';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      });
    }
    return { plans, takeoff, qa, deliver };
  }
  return { workspace, revisions, drawing, approvals, addDrawing };
})();
