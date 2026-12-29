// Keep complete outgoing packets in IndexedDB until the server echoes the same values.
// The current app's authenticated user and assigned job form the queue boundary.
(() => {
  'use strict';
  const core = ProjectCore;
  let database;
  async function transaction(action) {
    if (!database)
      database = new Promise((resolve, reject) => {
        const conn = indexedDB.open('glsl-projects-v2', 1);
        conn.onupgradeneeded = () => conn.result.createObjectStore('jobs');
        conn.onerror = () => reject(conn.error);
        conn.onsuccess = () => resolve(conn.result);
      });
    const db = await database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('jobs', 'readwrite'),
        store = tx.objectStore('jobs');
      let value;
      tx.onabort = () => reject(tx.error || Error('Local storage unavailable.'));
      tx.oncomplete = () => resolve(value);
      action(store, (v) => {
        value = v;
      });
    });
  }
  const read = (k) =>
    transaction((s, done) => {
      const q = s.get(k);
      q.onsuccess = () => done(q.result);
    });
  const put = (k, v) => transaction((s) => s.put(v, k));
  const remove = (k) => transaction((s) => s.delete(k));
  const list = (prefix) =>
    transaction((s, done) => {
      const q = s.getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      q.onsuccess = () => done(q.result);
    });
  function data(r) {
    if (r.error) throw Error(r.error.message);
    return r.data;
  }
  function create(getAccount) {
    let user = '',
      publisher = false,
      site = '',
      busy = false,
      sites = [],
      feed = [],
      out = [],
      message = '',
      last = '',
      render = () => {},
      generation = 0;
    const current = () => getAccount()?.user || '';
    const key = () => user + ':' + site + ':';
    const alive = (g) => g === generation && user && user === current();
    const api = () => getAccount().client.schema('public');
    const table = () => api().from('suite_packets');
    function reset() {
      generation++;
      user = current();
      publisher = false;
      site = '';
      sites = [];
      feed = [];
      out = [];
      last = '';
      message = '';
      render();
    }
    async function connect() {
      reset();
      if (!user) return;
      const g = generation;
      try {
        const old = await read(user + ':jobs');
        if (!alive(g)) return;
        sites = old || [];
        const mayPublish = await read(user + ':canPublish');
        if (!alive(g)) return;
        publisher = mayPublish === true;
        if (navigator.onLine) {
          const profile = data(
            await api().from('profiles').select('organization_id,active,role').eq('user_id', user).single(),
          );
          if (!alive(g)) return;
          if (!profile?.active || !profile.organization_id) {
            sites = [];
            await put(user + ':jobs', []);
            throw Error('An active company account is required.');
          }
          const fresh = data(
            await api()
              .from('job_sites')
              .select('id,name')
              .eq('organization_id', profile.organization_id)
              .eq('active', true)
              .order('name'),
          );
          if (!alive(g)) return;
          sites = fresh;
          publisher = ['company_admin', 'super_admin'].includes(profile.role);
          await put(user + ':canPublish', publisher);
          if (!alive(g)) return;
          await put(user + ':jobs', sites);
        }
        if (!alive(g)) return;
        const previous = await read(user + ':active');
        if (!alive(g)) return;
        if (previous && sites.some((x) => x.id === previous)) await select(previous);
        else {
          message = sites.length
            ? 'Choose the company job to connect.'
            : 'No active company projects available.';
          render();
        }
      } catch (e) {
        if (alive(g)) {
          message = 'Company lookup unavailable: ' + e.message;
          render();
        }
      }
    }
    async function select(id) {
      if (!user || current() !== user || !sites.some((x) => x.id === id))
        throw Error('Select a current company job.');
      const g = ++generation;
      site = id;
      feed = [];
      out = [];
      message = 'Checking project…';
      last = '';
      render();
      const prefix = key();
      await put(user + ':active', id);
      const [cached, queue] = await Promise.all([read(prefix + 'feed'), list(prefix + 'out:')]);
      if (!alive(g)) return;
      feed = cached || [];
      out = queue;
      render();
      await sync();
    }
    async function sync() {
      if (user !== current()) {
        await connect();
        return;
      }
      if (!site || busy || !user) return;
      const g = generation,
        prefix = key();
      busy = true;
      try {
        const queue = await list(prefix + 'out:');
        if (!alive(g)) return;
        out = queue;
        if (!navigator.onLine) {
          message = 'Offline · local queue retained';
          return;
        }
        let failed = '';
        for (const item of queue) {
          if (!alive(g)) return;
          try {
            await core.deliver(item, {
              insert: (x) => table().insert(x).select().single(),
              read: async (id) => {
                const result = data(await table().select().eq('id', id).eq('site_id', site).maybeSingle());
                if (!result)
                  throw Error('Competing revision. Keep a backup and review the current design.');
                return result;
              },
            });
            await remove(prefix + 'out:' + item.id);
          } catch (e) {
            failed = e.message;
          }
        }
        if (!alive(g)) return;
        const saved = await list(prefix + 'out:');
        if (!alive(g)) return;
        out = saved;
        const incoming = data(
          await table()
            .select(
              'id,site_id,kind,created_at,job:payload->>job,transfer:payload->>transfer,datum:payload->>datum',
            )
            .eq('site_id', site)
            .order('created_at', { ascending: false })
            .limit(50),
        );
        if (!alive(g)) return;
        if (incoming.length === 50 && !incoming.some((r) => r.kind === 'design')) {
          const currentDesign = data(
            await table()
              .select(
                'id,site_id,kind,created_at,job:payload->>job,transfer:payload->>transfer,datum:payload->>datum',
              )
              .eq('site_id', site)
              .eq('kind', 'design')
              .order('created_at', { ascending: false })
              .limit(1),
          );
          if (!alive(g)) return;
          incoming.push(...currentDesign);
        }
        feed = incoming;
        await put(prefix + 'feed', feed);
        if (!alive(g)) return;
        last = new Date().toLocaleTimeString();
        message = failed ? 'Pending delivery: ' + failed : 'Last checked ' + last;
      } catch (e) {
        if (alive(g)) message = 'Sync unavailable · ' + e.message;
      } finally {
        busy = false;
        render();
        if (!alive(g) && site && user === current()) void sync();
      }
    }
    async function queue(kind, payload, expectedSite) {
      if (!site || site !== expectedSite || current() !== user || !user)
        throw Error('Company job changed. Select it again.');
      const g = generation,
        prefix = key();
      const item = {
        id: crypto.randomUUID(),
        author: user,
        site_id: site,
        kind,
        payload: core.validate(payload, kind),
      };
      await put(prefix + 'out:' + item.id, item);
      if (!alive(g)) return false;
      out.push(item);
      message = 'Saved locally · pending receipt';
      render();
      await sync();
      return alive(g) && !(await read(prefix + 'out:' + item.id));
    }
    async function fetchPacket(id) {
      const g = generation,
        prefix = key(),
        meta = feed.find((x) => x.id === id);
      if (!alive(g) || !meta || meta.site_id !== site) throw Error('Refresh this project.');
      let packet;
      if (navigator.onLine) {
        packet = data(await table().select().eq('site_id', site).eq('id', id).single());
        if (!alive(g) || packet.site_id !== site || packet.kind !== meta.kind)
          throw Error('Wrong project or account.');
        core.validate(packet.payload, packet.kind);
        await put(prefix + 'in:' + id, packet);
      } else packet = await read(prefix + 'in:' + id);
      if (!packet || !alive(g) || packet.site_id !== site)
        throw Error('Open this packet online once before using it offline.');
      return core.validate(packet.payload, meta.kind);
    }
    async function archive(id) {
      if (busy || !site || !user || user !== current() || !out.some((p) => p.id === id))
        throw Error('Wait for sync to finish first.');
      const prefix = key(),
        g = generation;
      await transaction((s) => {
        const q = s.get(prefix + 'out:' + id);
        q.onsuccess = () => {
          if (q.result) {
            s.put(q.result, prefix + 'archive:' + id);
            s.delete(prefix + 'out:' + id);
          }
        };
      });
      if (alive(g)) {
        out = out.filter((x) => x.id !== id);
        render();
        await sync();
      }
    }
    const tick = () => {
      if (current() !== user) void connect();
      else if (!document.hidden) void sync();
    };
    addEventListener('online', () => void connect());
    addEventListener('offline', tick);
    document.addEventListener('visibilitychange', tick);
    setInterval(tick, 30000);
    setInterval(() => {
      if (user !== current()) void connect();
    }, 1500);
    return {
      connect,
      select,
      sync,
      queue,
      fetchPacket,
      archive,
      listen: (fn) => {
        render = fn;
      },
      state: () => ({
        publisher,
        user,
        sites,
        site,
        feed,
        out,
        message,
        last,
        busy,
        job: sites.find((s) => s.id === site)?.name,
      }),
    };
  }
  window.ProjectSync = { create };
})();
