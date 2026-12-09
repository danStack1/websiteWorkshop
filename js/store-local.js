// Demo store: saves in localStorage and syncs between tabs of the same browser.
// Same interface as store-firebase.js.
import { byOrder } from './shared.js';

const KEY = 'al-demo-db';

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) o = (o[k] ??= {});
  o[keys.at(-1)] = value;
}

export function createLocalStore() {
  const ch = new BroadcastChannel('al-demo');
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { days: {} }; } catch { return { days: {} }; } };
  let db = read();
  const listeners = new Set();
  const emit = () => listeners.forEach(l => l());
  const commit = () => { localStorage.setItem(KEY, JSON.stringify(db)); ch.postMessage({ t: 'db' }); emit(); };
  const get = d => db.days[d];
  const ensure = d => (db.days[d] ??= { required: {}, rows: {}, log: [] });
  const watch = fn => { listeners.add(fn); queueMicrotask(fn); return () => listeners.delete(fn); };

  // Presence between tabs
  const uid = 'u' + Math.random().toString(36).slice(2, 10);
  const peers = {};
  const plisteners = new Set();
  const pemit = () => plisteners.forEach(l => l());
  let mine = null;
  ch.onmessage = ({ data }) => {
    if (data.t === 'db') { db = read(); emit(); }
    else if (data.t === 'pres') { peers[data.p.uid] = { ...data.p, seen: Date.now() }; pemit(); }
    else if (data.t === 'bye') { delete peers[data.uid]; pemit(); }
    else if (data.t === 'hello' && mine) ch.postMessage({ t: 'pres', p: mine });
  };
  setInterval(() => {
    if (mine) ch.postMessage({ t: 'pres', p: mine });
    let changed = false;
    for (const k in peers) if (Date.now() - peers[k].seen > 12000) { delete peers[k]; changed = true; }
    if (changed) pemit();
  }, 4000);
  addEventListener('pagehide', () => mine && ch.postMessage({ t: 'bye', uid }));
  ch.postMessage({ t: 'hello' });

  return {
    mode: 'local',
    currentUser: async () => ({ uid }),
    signIn: async () => ({ uid }),
    signOut: async () => {},

    watchDay: (d, cb) => watch(() => cb({ required: { ...(get(d)?.required || {}) } })),
    watchRows: (d, cb) => watch(() => cb(Object.entries(get(d)?.rows || {}).map(([id, r]) => ({ ...structuredClone(r), id })).sort(byOrder))),
    watchLog: (d, cb) => watch(() => cb([...(get(d)?.log || [])].reverse().slice(0, 200))),

    async setRequired(d, type, n) { ensure(d).required[type] = n; commit(); },
    async addRows(d, rows) { const day = ensure(d); for (const { id, ...r } of rows) day.rows[id] = r; commit(); },
    async updateRow(d, id, patch) {
      const r = get(d)?.rows?.[id];
      if (!r) return;
      for (const [k, v] of Object.entries(patch)) setPath(r, k, v);
      commit();
    },
    async deleteRow(d, id) { delete get(d)?.rows?.[id]; commit(); },
    async addLog(d, entry) { ensure(d).log.push({ ...entry, at: Date.now() }); commit(); },

    async setPresence(d, me, cell) {
      mine = { uid, name: me.name, color: me.color, date: d, cell: cell || null };
      ch.postMessage({ t: 'pres', p: mine });
      pemit();
    },
    watchPresence(d, cb) {
      const l = () => {
        const out = {};
        for (const [k, p] of Object.entries(peers)) if (p.date === d) out[k] = p;
        if (mine?.date === d) out[uid] = mine;
        cb(out);
      };
      plisteners.add(l);
      queueMicrotask(l);
      return () => plisteners.delete(l);
    },

    async cleanup(cutoff) {
      let changed = false;
      for (const d of Object.keys(db.days)) if (d < cutoff) { delete db.days[d]; changed = true; }
      if (changed) commit();
    },
  };
}
