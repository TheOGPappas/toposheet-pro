// Existing app adapters own job state, entitlements and receiving workflows.
window.installProjectTools = function (config) {
  'use strict';
  const core = ProjectCore,
    sync = ProjectSync.create(config.account);
  const dialog = document.createElement('dialog');
  dialog.id = 'projectTools';
  dialog.setAttribute('aria-labelledby', 'pt-title');
  dialog.innerHTML =
    '<div class="pt-head"><div><small></small><h2 id="pt-title">Project tools</h2></div><button type="button">Close</button></div><div class="pt-tabs"></div><div class="pt-content"></div><div class="pt-error" role="alert"></div>';
  document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s),
    host = $('.pt-content'),
    notice = $('.pt-error');
  $('.pt-head small').textContent = config.app.toUpperCase() + '   /   2.1.0';
  const notes = document.createElement('a');
  notes.href = './release-notes.html';
  notes.target = '_blank';
  notes.rel = 'noopener';
  notes.textContent = 'Release notes';
  notes.setAttribute('aria-label', config.app + ' 2.1.0 release notes (opens in a new tab)');
  $('.pt-head button').before(notes);
  $('.pt-head button').onclick = () => dialog.close();
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'suiteOpen btn';
  start.textContent = 'Project tools';
  config.mount(start);
  let page = 0,
    session = 0,
    planName = '',
    takeoff = [],
    draft = '',
    scope = '',
    who = '',
    cachedJob,
    approved = () => takeoff.filter((r) => r.checked);
  function clearPlan() {
    takeoff = [];
    planName = '';
  }
  function resetScope() {
    const context = config.context();
    if (scope !== context.name || who !== config.account()?.user || cachedJob !== context.key) {
      scope = context.name;
      who = config.account()?.user;
      cachedJob = context.key;
      draft = '';
      clearPlan();
    }
  }
  function action(button, run) {
    const turn = session;
    button.onclick = async () => {
      if (button.disabled) return;
      notice.textContent = '';
      button.disabled = true;
      try {
        await run();
      } catch (e) {
        if (turn === session) notice.textContent = e.message || String(e);
      } finally {
        button.disabled = false;
      }
    };
  }
  function button(parent, label, run, primary = false) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    if (primary) el.className = 'primary';
    parent.append(el);
    action(el, run);
    return el;
  }
  function download(filename, s, mime = 'text/plain') {
    const el = document.createElement('a');
    el.href = URL.createObjectURL(new Blob([s], { type: mime + ';charset=utf-8' }));
    el.download = filename;
    el.click();
    setTimeout(() => URL.revokeObjectURL(el.href), 30000);
  }
  function item(parent, text, tag = 'div') {
    const row = document.createElement(tag),
      label = document.createElement('span');
    row.className = 'pt-item';
    label.textContent = text;
    row.append(label);
    parent.append(row);
    return row;
  }
  function plan() {
    host.innerHTML =
      '<h3>Read quantities from a plan</h3><p>Runs on this device. Select a text PDF, TXT or CSV. Check each callout against the plan. Scans need OCR first. This does not measure geometry or change the estimate.</p><label>Plan file<input type="file" accept=".pdf,.txt,.csv"></label><output aria-live="polite"></output><div class="pt-row"></div><div id="pt-results"></div>';
    const info = $('output'),
      rows = $('#pt-results'),
      actions = $('.pt-row'),
      file = $('input');
    function summary() {
      const chosen = approved();
      info.textContent = planName
        ? planName +
          ' · ' +
          takeoff.length +
          ' candidates · ' +
          chosen.length +
          ' reviewed\n' +
          (core.totals(chosen) || 'No quantities included. Select individual callouts to total them.')
        : '';
    }
    function paint() {
      rows.replaceChildren();
      actions.replaceChildren();
      summary();
      if (!takeoff.length) return;
      button(
        actions,
        'Export reviewed CSV',
        () => {
          if (!approved().length) throw Error('Check the rows to include first.');
          const cell = (x) =>
            '"' +
            String(x)
              .replace(/^\s*[=+@-]/, (s) => "'" + s)
              .replaceAll('"', '""') +
            '"';
          download(
            'reviewed-quantities.csv',
            [
              ['File', 'Page', 'Quantity', 'Unit', 'Plan text'],
              ...approved().map((r) => [planName, r.page, r.q, r.unit, r.line]),
            ]
              .map((r) => r.map(cell).join(','))
              .join('\r\n'),
            'text/csv',
          );
        },
        true,
      );
      button(actions, 'Clear plan', () => {
        clearPlan();
        file.value = '';
        paint();
      });
      const count = new Map();
      for (const r of takeoff) count.set(r.line, (count.get(r.line) || 0) + 1);
      for (const r of takeoff) {
        const row = item(
          rows,
          'p. ' +
            r.page +
            '   /   ' +
            r.q +
            ' ' +
            r.unit +
            (count.get(r.line) > 1 ? '   /   possible repeat' : '') +
            '\n' +
            r.line,
          'label',
        );
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = !!r.checked;
        box.onchange = () => {
          r.checked = box.checked;
          summary();
        };
        row.prepend(box);
      }
    }
    paint();
    file.onchange = async () => {
      const f = file.files[0],
        turn = session;
      if (!f) return;
      notice.textContent = '';
      file.disabled = true;
      try {
        if (config.allowRead && !config.allowRead())
          throw Error('Plan reading requires SiteSheets Pro. See Account.');
        if (f.size > 40 * 1024 * 1024) throw Error('Choose a plan under 40 MB.');
        const result = [];
        function collect(lines, n) {
          for (const row of core.quantities(lines, n)) {
            result.push(row);
            if (result.length > 1500)
              throw Error(
                'More than 1,500 callouts. Split the file by discipline. No partial totals saved.',
              );
          }
        }
        if (/\.pdf$/i.test(f.name)) {
          const lib = await import('./plan-reader/pdf.min.mjs');
          lib.GlobalWorkerOptions.workerSrc = new URL(
            './plan-reader/pdf.worker.min.mjs',
            location.href,
          ).href;
          const doc = await lib.getDocument({
            data: await f.arrayBuffer(),
            isEvalSupported: false,
            stopAtErrors: true,
          }).promise;
          try {
            if (doc.numPages > 100) throw Error('Split the PDF into sets of 100 pages or fewer.');
            for (let i = 1; i <= doc.numPages; i++) {
              if (turn !== session) return;
              info.textContent = 'Reading page ' + i + ' of ' + doc.numPages;
              const pg = await doc.getPage(i);
              collect(core.pdfLines((await pg.getTextContent()).items), i);
              pg.cleanup();
            }
          } finally {
            await doc.destroy();
          }
        } else if (/\.(csv|txt)$/i.test(f.name)) collect((await f.text()).split(/\r?\n/), 1);
        else throw Error('Choose a PDF, TXT or CSV.');
        if (turn !== session) return;
        if (!result.length)
          throw Error('No explicit unit callouts found. Check for scanned pages or unlabelled quantities.');
        takeoff = result;
        planName = f.name;
        paint();
      } catch (e) {
        if (turn === session) {
          summary();
          notice.textContent = e.message + ' Previous review unchanged.';
        }
      } finally {
        file.disabled = false;
        file.value = '';
      }
    };
  }
  function terrain() {
    host.innerHTML =
      '<h3>3D preview</h3><div id="pt-map"><label>Surface or point set<select></select></label><canvas tabindex="0" aria-label="Drag or use arrow keys to rotate the preview"></canvas><div class="pt-row"><button data-zoom="1.25">Zoom in</button><button data-zoom=".8">Zoom out</button><button data-reset>Reset</button></div><label>Vertical exaggeration<input type="range" min="1" max="10" value="1"></label><output></output><p>Drag to orbit. This display is not for staking or grade acceptance.</p></div>';
    terrainPreview($('#pt-map'), config.models());
  }
  function report() {
    const data = config.context(),
      stamp = new Date().toISOString();
    host.innerHTML =
      '<h3>Construction record</h3><p>Draft from the current workspace. Verify job, datum and quantities before distribution.</p><label>Daily notes<textarea rows="3" placeholder="Crew, weather, delays and next steps"></textarea></label><div class="pt-row"></div><pre></pre>';
    const preview = $('pre'),
      note = $('textarea');
    function update() {
      preview.textContent = [
        'DRAFT   /   ' + config.app + '   /   ' + stamp,
        data.name,
        data.summary,
        data.grid,
        data.range,
        data.checks,
        ...data.details,
        approved().length
          ? 'Reviewed plan quantities · ' + planName + ' · ' + core.totals(approved())
          : 'No reviewed plan quantities.',
        ...approved().map((r) => 'p. ' + r.page + ' · ' + r.q + ' ' + r.unit + ' · ' + r.line),
        note.value.trim() ? 'Daily notes\n' + note.value.trim() : '',
        'Not a survey certification or authorization to build.',
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    note.value = draft;
    update();
    note.oninput = () => {
      draft = note.value;
      update();
    };
    button(
      $('.pt-row'),
      'Save report',
      () => download(config.app + '-' + stamp.slice(0, 10) + '.txt', preview.textContent),
      true,
    );
    button($('.pt-row'), 'Print / PDF', () => {
      const w = window.open('', '_blank');
      if (!w) throw Error('Allow the print window or use Save report.');
      w.document.title = config.app + ' construction record';
      const article = w.document.createElement('article');
      article.style.cssText =
        'margin:30px;white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 system-ui;color:#102d45';
      article.textContent = preview.textContent;
      w.document.body.append(article);
      w.print();
    });
  }
  function ask() {
    host.innerHTML =
      '<h3>Ask about this job</h3><p>Local, rule-based answers from current project data and reviewed plan text. No external AI service. Verify all field decisions.</p><div class="pt-row"></div><label>Question<input placeholder="What needs review?"></label><button class="primary">Ask</button><output aria-live="polite"></output>';
    const q = $('input'),
      reply = () => {
        $('output').textContent = core.answer(q.value, config.context(), approved());
      };
    const first = config.context().designPoints?.[0]?.id;
    if (first != null) q.placeholder = 'Elevation at point ' + first + '?';
    for (const question of [
      'Job summary',
      'What needs review?',
      'Elevation range',
      'Reviewed quantities',
      'Coordinate grid',
    ])
      button($('.pt-row'), question, () => {
        q.value = question;
        reply();
      });
    $('.primary').onclick = reply;
    q.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        reply();
      }
    };
  }
  function cloud() {
    const st = sync.state(),
      g = session;
    host.innerHTML =
      '<h3>Company projects</h3><p>Use your existing FieldSight company login in each app. Select a job once. Published packages sync while the app is open. Incoming data stays separate until reviewed.</p><div id="pt-jobs"></div><div class="pt-row"></div><output aria-live="polite"></output><div id="pt-list"></div>';
    const controls = $('.pt-row'),
      box = $('#pt-jobs'),
      rows = $('#pt-list'),
      info = $('output');
    info.textContent =
      st.message ||
      (!st.user
        ? 'Sign in through the existing account menu to connect. Other tools work locally.'
        : 'Loading company jobs…');
    button(controls, st.site ? 'Sync now' : 'Refresh account', () =>
      st.site ? sync.sync() : sync.connect(),
    );
    if (!st.user) return;
    const pick = document.createElement('select');
    pick.setAttribute('aria-label', 'Company job');
    pick.add(new Option('Choose company job', ''));
    for (const j of st.sites) pick.add(new Option(j.name, j.id));
    pick.value = st.site;
    pick.onchange = () => {
      if (pick.value) sync.select(pick.value).catch((e) => (notice.textContent = e.message));
      else pick.value = st.site;
    };
    box.append(pick);
    if (!st.site) return;
    info.textContent = st.out.length + ' pending   /   ' + st.message;
    if (config.publish && st.publisher)
      button(
        controls,
        'Publish design',
        async () => {
          if (st.out.some((x) => x.kind === 'design'))
            throw Error('An earlier design is pending. Confirm delivery before issuing another.');
          const packet = config.publish(st.site, st.job);
          if (!packet) return;
          packet.parent = st.feed.find((x) => x.kind === 'design')?.transfer || 'initial';
          try {
            await sync.queue('design', packet, st.site);
          } catch (e) {
            config.undoPublish?.(packet);
            throw e;
          }
        },
        true,
      );
    for (const x of st.out) {
      const row = item(rows, 'Pending · ' + x.payload.job + ' · ' + x.kind);
      button(row, 'Save backup', () =>
        download('backup-' + x.id + '.json', JSON.stringify(x.payload), 'application/json'),
      );
      if (x.kind === 'design')
        button(row, 'Stop retrying', async () => {
          if (
            !confirm(
              'Download a copy and archive this pending design on this device? It will no longer retry. Already delivered revisions are not withdrawn.',
            )
          )
            return;
          download('archive-' + x.id + '.json', JSON.stringify(x.payload), 'application/json');
          await sync.archive(x.id);
        });
    }
    for (const r of st.feed) {
      const row = item(
        rows,
        (r.kind === 'design' ? 'Design' : 'Field shots') +
          '   /   ' +
          r.job +
          '\n' +
          new Date(r.created_at).toLocaleString() +
          ' · ' +
          r.datum +
          ' · ' +
          String(r.transfer).slice(0, 8),
      );
      if (r.kind === 'design' && config.linkDesign) {
        if (r.id === st.feed.find((x) => x.kind === 'design')?.id)
          button(row, 'Link job', async () => {
            const packet = await sync.fetchPacket(r.id);
            if (g !== session || st.site !== sync.state().site) return;
            config.linkDesign(packet, st.site);
            notice.textContent = 'Current design matches. Return ID linked to this job.';
          });
        continue;
      }
      if (r.kind !== config.receiveKind) continue;
      button(row, 'Review', async () => {
        const packet = await sync.fetchPacket(r.id);
        if (g !== session || st.site !== sync.state().site) return;
        if (config.receive(packet, st.site) === false) return;
        dialog.close();
      });
    }
    if (!st.feed.length && !st.out.length)
      rows.textContent = 'No packages loaded. Check sync status before field use.';
  }
  const pages = [cloud, plan, terrain, report, ask];
  function show(i) {
    session++;
    page = i;
    resetScope();
    dialog.scrollTop = 0;
    notice.textContent = '';
    host.replaceChildren();
    [...$('.pt-tabs').children].forEach((el, j) => el.setAttribute('aria-pressed', i === j));
    try {
      pages[i]();
    } catch (e) {
      notice.textContent = e.message;
    }
  }
  for (const [i, name] of ['Projects', 'Plans', '3D', 'Report', 'Ask'].entries()) {
    const el = document.createElement('button');
    el.textContent = name;
    el.onclick = () => show(i);
    $('.pt-tabs').append(el);
  }
  start.onclick = () => {
    dialog.showModal();
    show(page);
    if (page === 0 && !sync.state().sites.length) void sync.connect();
  };
  dialog.onclose = () => {
    session++;
  };
  let lastUser = sync.state().user;
  sync.listen(() => {
    if (lastUser !== sync.state().user) {
      lastUser = sync.state().user;
      config.accountChanged?.();
      clearPlan();
      draft = '';
    }
    if (dialog.open && who !== config.account()?.user) {
      dialog.close();
      clearPlan();
      return;
    }
    if (dialog.open && page === 0) cloud();
  });
  void sync.connect();
  return sync;
};
