// Firebase store: Firestore for the list and activity log, Realtime Database for
// who is online and which cell they have selected. Same interface as store-local.js.
import { byOrder } from './shared.js';

const V = '10.12.2';
const CDN = `https://www.gstatic.com/firebasejs/${V}`;

export async function createFirebaseStore(config) {
  const [{ initializeApp }, fs, rt, au] = await Promise.all([
    import(`${CDN}/firebase-app.js`),
    import(`${CDN}/firebase-firestore.js`),
    import(`${CDN}/firebase-database.js`),
    import(`${CDN}/firebase-auth.js`),
  ]);
  const app = initializeApp(config);
  const db = fs.getFirestore(app);
  const rtdb = rt.getDatabase(app);
  const auth = au.getAuth(app);

  const dayRef = d => fs.doc(db, 'days', d);
  const rowsCol = d => fs.collection(db, 'days', d, 'rows');
  const logCol = d => fs.collection(db, 'days', d, 'log');
  const onErr = e => { console.error(e); window.dispatchEvent(new CustomEvent('store-error', { detail: e })); };
  let presRef = null;

  return {
    mode: 'firebase',
    currentUser: () => new Promise(res => {
      const off = au.onAuthStateChanged(auth, u => { off(); res(u ? { uid: u.uid, email: u.email } : null); });
    }),
    async signIn(email, password) {
      const c = await au.signInWithEmailAndPassword(auth, email, password);
      return { uid: c.user.uid, email: c.user.email };
    },
    async signOut() { if (presRef) await rt.remove(presRef); await au.signOut(auth); },

    watchDay: (d, cb) => fs.onSnapshot(dayRef(d), s => cb(s.exists() ? s.data() : { required: {} }), onErr),
    watchRows: (d, cb) => fs.onSnapshot(rowsCol(d), s => cb(s.docs.map(x => ({ ...x.data(), id: x.id })).sort(byOrder)), onErr),
    watchLog: (d, cb) => fs.onSnapshot(fs.query(logCol(d), fs.orderBy('at', 'desc'), fs.limit(200)),
      s => cb(s.docs.map(x => { const v = x.data(); return { ...v, at: v.at?.toMillis?.() ?? Date.now() }; })), onErr),

    setRequired: (d, type, n) => fs.setDoc(dayRef(d), { required: { [type]: n }, touched: fs.serverTimestamp() }, { merge: true }),
    async addRows(d, rows) {
      const b = fs.writeBatch(db);
      b.set(dayRef(d), { touched: fs.serverTimestamp() }, { merge: true });
      for (const { id, ...r } of rows) b.set(fs.doc(rowsCol(d), id), r);
      await b.commit();
    },
    updateRow: (d, id, patch) => fs.updateDoc(fs.doc(rowsCol(d), id), patch),
    deleteRow: (d, id) => fs.deleteDoc(fs.doc(rowsCol(d), id)),
    addLog: (d, entry) => fs.addDoc(logCol(d), { ...entry, at: fs.serverTimestamp() }),

    async setPresence(d, me, cell) {
      const r = rt.ref(rtdb, `presence/${d}/${auth.currentUser.uid}`);
      if (presRef && presRef.toString() !== r.toString()) await rt.remove(presRef);
      if (!presRef || presRef.toString() !== r.toString()) rt.onDisconnect(r).remove();
      presRef = r;
      await rt.set(r, { name: me.name, color: me.color, cell: cell || null, at: rt.serverTimestamp() });
    },
    watchPresence: (d, cb) => rt.onValue(rt.ref(rtdb, `presence/${d}`), s => cb(s.val() || {}), onErr),

    // Deletes days older than `cutoff` (YYYY-MM-DD), including their rows and activity log.
    async cleanup(cutoff) {
      const old = await fs.getDocs(fs.query(fs.collection(db, 'days'), fs.where(fs.documentId(), '<', cutoff)));
      for (const day of old.docs) {
        for (const sub of ['rows', 'log']) {
          const docs = await fs.getDocs(fs.collection(db, 'days', day.id, sub));
          for (let i = 0; i < docs.docs.length; i += 400) {
            const b = fs.writeBatch(db);
            docs.docs.slice(i, i + 400).forEach(x => b.delete(x.ref));
            await b.commit();
          }
        }
        await fs.deleteDoc(day.ref);
      }
    },
  };
}
