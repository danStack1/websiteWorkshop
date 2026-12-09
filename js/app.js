import { TYPES, COLS, STATUS_LABEL, typeLabel, colLabel, esc, normalizeTime, ymd, addDays, colorFor, newId } from './shared.js';
import { firebaseConfig, RETAIN_DAYS } from './config.js';
import { openImport } from './import.js';

const $ = s => document.querySelector(s);
const state = {
  date: null, day: { required: {} }, rows: [], log: [], presence: {},
  sel: null,          // { rowId, col }
  edit: null,         // { rowId, col, input }
  pendingRender: false,
  unsubs: [], me: null,
};
let store;

boot().catch(err => { console.error(err); toast('Could not start: ' + err.message, 8000); });

async function boot() {
  if (firebaseConfig?.apiKey) {
    const { createFirebaseStore } = await import('./store-firebase.js');
    store = await createFirebaseStore(firebaseConfig);
  } else {
    const { createLocalStore } = await import('./store-local.js');
    store = createLocalStore();
    $('#mode-badge').hidden = false;
  }
  window.addEventListener('store-error', e => toast('Sync error: ' + (e.detail?.message || e.detail), 6000));

  const user = await login();
  state.me = { uid: user.uid, name: user.name, color: colorFor(user.uid + user.name) };
  $('#me').innerHTML = `<span class="dot" style="background:${state.me.color}"></span>${esc(state.me.name)}`;

  wireUi();
  const fromUrl = new URLSearchParams(location.search).get('d');
  openDay(/^\d{4}-\d{2}-\d{2}$/.test(fromUrl || '') ? fromUrl : ymd(new Date()));
  store.cleanup(addDays(ymd(new Date()), -RETAIN_DAYS)).catch(e => console.warn('cleanup failed', e));
}

// ---------- Login ----------
async function login() {
  const form = $('#login-form');
  const nameStore = store.mode === 'local' ? sessionStorage : localStorage;
  const saved = nameStore.getItem('al-name') || '';
  let user = await store.currentUser();
  if (user && saved) return { ...user, name: saved };

  const needPw = store.mode === 'firebase' && !user;
  $('#email-field').hidden = $('#password-field').hidden = !needPw;
  form.elements.email.required = form.elements.password.required = needPw;
  form.elements.displayName.value = saved || (user?.email?.split('@')[0] ?? '');
  $('#login-hint').textContent = store.mode === 'local'
    ? 'Demo mode: data is saved in this browser only. Open this page in a second tab, with a different name, to see live collaboration.'
    : 'Sign in with the account your team admin created for you.';
  $('#login').hidden = false;
  (needPw ? form.elements.email : form.elements.displayName).focus();

  return new Promise(resolve => {
    form.onsubmit = async e => {
      e.preventDefault();
      $('#login-error').textContent = '';
      try {
        if (needPw) user = await store.signIn(form.elements.email.value.trim(), form.elements.password.value);
        const name = form.elements.displayName.value.trim();
        nameStore.setItem('al-name', name);
        $('#login').hidden = true;
        resolve({ ...user, name });
      } catch (err) {
        $('#login-error').textContent = /invalid|wrong|not-found|credential/i.test(err.code || err.message)
          ? 'Wrong email or password.' : (err.message || String(err));
      }
    };
  });
}

// ---------- Day ----------
function openDay(date) {
  if (state.edit) commitEdit();
  state.unsubs.forEach(u => u());
  Object.assign(state, { date, day: { required: {} }, rows: [], log: [], presence: {}, sel: null, unsubs: [] });
  $('#date').value = date;
  history.replaceState(null, '', `?d=${date}`);
  state.unsubs.push(
    store.watchDay(date, d => { state.day = d; render(); }),
    store.watchRows(date, rows => { state.rows = rows; if (state.sel && !getRow(state.sel.rowId)) state.sel = null; render(); }),
    store.watchLog(date, log => { state.log = log; renderLog(); }),
    store.watchPresence(date, p => { state.presence = p; renderPresence(); renderOnline(); }),
  );
  store.setPresence(date, state.me, null).catch(console.warn);
  render();
}

const getRow = id => state.rows.find(r => r.id === id);
const rowsOf = type => state.rows.filter(r => r.type === type);
const flatRows = () => TYPES.flatMap(t => rowsOf(t.id));
const isFilled = r => (r.driver || '').trim() && r.status?.driver !== 'red';
const cellEl = (rowId, col) => document.querySelector(`td.cell[data-row="${rowId}"][data-col="${col}"]`);

function describe(row) {
  const idx = rowsOf(row.type).findIndex(r => r.id === row.id) + 1;
  return `${typeLabel(row.type)} #${idx}${row.driver ? ` (${row.driver})` : ''}`;
}
function log(text) {
  store.addLog(state.date, { by: state.me.name, color: state.me.color, text }).catch(console.warn);
}
const write = p => p.catch(e => toast('Could not save: ' + e.message, 6000));

// ---------- Rendering ----------
function render() {
  const active = document.activeElement;
  if (state.edit || active?.classList.contains('req-input')) { state.pendingRender = true; return; }
  state.pendingRender = false;
  $('#sections').innerHTML = TYPES.map(sectionHtml).join('');
  applySelection(false);
  renderPresence();
  renderSummary();
}
function flushRender() { if (state.pendingRender) render(); }

function sectionHtml(t) {
  const rows = rowsOf(t.id);
  const req = Number(state.day.required?.[t.id] ?? 0);
  const filled = rows.filter(isFilled).length;
  const cls = !req ? 'unset' : filled < req ? 'short' : filled > req ? 'over' : 'ok';
  const body = rows.length
    ? rows.map(rowHtml).join('')
    : `<tr class="empty"><td colspan="${COLS.length + 1}">No drivers yet. Import from the poll sheet or add a row.</td></tr>`;
  return `<section class="sec" data-type="${t.id}">
    <header>
      <h2>${t.label}</h2>
      <span class="count ${cls}" title="Drivers filled / required">${filled} / <input class="req-input" data-type="${t.id}" type="number" min="0" max="999" value="${req}"> required</span>
      <button class="add-row" data-type="${t.id}">+ Add row</button>
    </header>
    <table class="grid">
      <thead><tr><th class="num">#</th>${COLS.map(c => `<th class="c-${c.id}">${c.label}</th>`).join('')}</tr></thead>
      <tbody>${body}</tbody>
    </table>
  </section>`;
}

function rowHtml(r, i) {
  return `<tr data-row="${esc(r.id)}"><td class="num" data-row="${esc(r.id)}">${i + 1}</td>${COLS.map(c => {
    let inner = esc(r[c.id] || '');
    if (c.id === 'driver' && r.prevDrivers?.length) inner = r.prevDrivers.map(p => `<s class="prev">${esc(p)}</s>`).join(' ') + ' ' + inner;
    return `<td class="cell c-${c.id} ${r.status?.[c.id] || ''}" data-row="${esc(r.id)}" data-col="${c.id}"><div class="v">${inner}</div></td>`;
  }).join('')}</tr>`;
}

function applySelection(scroll = true) {
  document.querySelectorAll('td.sel').forEach(td => td.classList.remove('sel'));
  if (!state.sel) return;
  const td = cellEl(state.sel.rowId, state.sel.col);
  if (!td) return;
  td.classList.add('sel');
  if (scroll) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function renderPresence() {
  document.querySelectorAll('td.peer').forEach(td => { td.classList.remove('peer'); td.style.removeProperty('--peer'); td.querySelector('.peer-tags')?.remove(); });
  const byCell = {};
  for (const [uid, p] of Object.entries(state.presence)) {
    if (uid === state.me?.uid || p.name === undefined || !p.cell) continue;
    (byCell[p.cell] ??= []).push(p);
  }
  for (const [cell, peers] of Object.entries(byCell)) {
    const [rowId, col] = cell.split(':');
    const td = cellEl(rowId, col);
    if (!td) continue;
    td.classList.add('peer');
    td.style.setProperty('--peer', peers[0].color);
    const tags = document.createElement('div');
    tags.className = 'peer-tags';
    tags.innerHTML = peers.map(p => `<span style="background:${esc(p.color)}">${esc(p.name)}</span>`).join('');
    td.appendChild(tags);
  }
}

function renderOnline() {
  const people = Object.values(state.presence).filter(p => p.name);
  $('#online').innerHTML = people.map(p => `<span class="chip" title="${esc(p.name)} is viewing this day"><span class="dot" style="background:${esc(p.color)}"></span>${esc(p.name)}</span>`).join('');
}

function renderSummary() {
  const filled = state.rows.filter(isFilled);
  const n = (...ks) => filled.filter(r => ks.some(k => r.status?.[k] === 'green')).length;
  const red = state.rows.filter(r => Object.values(r.status || {}).includes('red')).length;
  $('#summary').innerHTML = filled.length
    ? `Groomed <b>${n('grooming')}/${filled.length}</b> · Started <b>${n('start')}/${filled.length}</b> · Stood down <b>${n('end', 'standDown')}/${filled.length}</b>${red ? ` · <span class="red-text">${red} issue${red > 1 ? 's' : ''}</span>` : ''}`
    : '';
}

function renderLog() {
  const fmt = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('#log').innerHTML = state.log.length
    ? state.log.map(e => `<li><time>${fmt(e.at)}</time> <b style="color:${esc(e.color || '#333')}">${esc(e.by)}</b> ${esc(e.text)}</li>`).join('')
    : '<li class="muted">No changes yet today.</li>';
}

// ---------- Selection & editing ----------
let presTimer = null;
function select(rowId, col) {
  state.sel = { rowId, col };
  applySelection();
  clearTimeout(presTimer);
  presTimer = setTimeout(() => store.setPresence(state.date, state.me, `${rowId}:${col}`).catch(console.warn), 250);
}

function move(dr, dc) {
  const flat = flatRows();
  if (!flat.length) return;
  if (!state.sel) return select(flat[0].id, 'driver');
  let ri = flat.findIndex(r => r.id === state.sel.rowId);
  let ci = COLS.findIndex(c => c.id === state.sel.col);
  ri = Math.max(0, Math.min(flat.length - 1, ri + dr));
  ci = Math.max(0, Math.min(COLS.length - 1, ci + dc));
  select(flat[ri].id, COLS[ci].id);
}

function startEdit(initial) {
  if (!state.sel) return;
  const { rowId, col } = state.sel;
  const td = cellEl(rowId, col), row = getRow(rowId);
  if (!td || !row) return;
  const input = document.createElement('input');
  input.className = 'cell-input';
  input.value = initial ?? (row[col] || '');
  td.classList.add('editing');
  td.querySelector('.v').replaceWith(input);
  input.focus();
  if (initial == null) input.select();
  state.edit = { rowId, col, input };
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); commitEdit(); move(1, 0); }
    else if (e.key === 'Tab') { e.preventDefault(); commitEdit(); move(0, e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
  });
  input.addEventListener('blur', () => { if (state.edit?.input === input) commitEdit(); });
}

function commitEdit() {
  const ed = state.edit;
  if (!ed) return;
  state.edit = null;
  const row = getRow(ed.rowId);
  const col = COLS.find(c => c.id === ed.col);
  let v = ed.input.value.trim();
  if (col.time) v = normalizeTime(v);
  if (row && v !== (row[ed.col] || '')) {
    const where = describe(row);
    write(store.updateRow(state.date, row.id, { [ed.col]: v }));
    log(`${where}: ${col.label} → ${v ? `"${v}"` : '(blank)'}`);
  }
  state.pendingRender = true;
  flushRender();
}

function cancelEdit() {
  if (!state.edit) return;
  state.edit = null;
  state.pendingRender = true;
  flushRender();
}

function setStatus(st) {
  if (!state.sel) return toast('Select a cell first');
  const row = getRow(state.sel.rowId);
  if (!row) return;
  const col = state.sel.col;
  if ((row.status?.[col] || '') === st) return;
  const where = describe(row);
  write(store.updateRow(state.date, row.id, { [`status.${col}`]: st }));
  log(`${where}: ${colLabel(col)} marked ${STATUS_LABEL[st]}`);
}

// ---------- UI wiring ----------
function wireUi() {
  $('#prev-day').onclick = () => openDay(addDays(state.date, -1));
  $('#next-day').onclick = () => openDay(addDays(state.date, 1));
  $('#today').onclick = () => openDay(ymd(new Date()));
  $('#date').onchange = e => e.target.value && openDay(e.target.value);

  $('#me').onclick = async () => {
    const msg = store.mode === 'firebase' ? 'Sign out?' : 'Change your name?';
    if (!confirm(msg)) return;
    (store.mode === 'local' ? sessionStorage : localStorage).removeItem('al-name');
    await store.signOut();
    location.reload();
  };

  document.querySelectorAll('.st').forEach(b => b.onclick = () => setStatus(b.dataset.status));

  const sections = $('#sections');
  sections.addEventListener('mousedown', e => {
    const td = e.target.closest('td.cell, td.num');
    if (!td || td.classList.contains('editing')) return;
    if (state.edit) commitEdit();
    e.preventDefault();
    document.activeElement?.blur?.();
    select(td.dataset.row, td.dataset.col || 'driver');
  });
  sections.addEventListener('dblclick', e => { if (e.target.closest('td.cell')) startEdit(); });
  sections.addEventListener('click', e => {
    const add = e.target.closest('.add-row');
    if (!add) return;
    const id = newId();
    write(store.addRows(state.date, [{ id, type: add.dataset.type, order: Date.now(), driver: '', start: '', end: '', grooming: '', standDown: '', note: '', status: {} }]));
    log(`added a row to ${typeLabel(add.dataset.type)}`);
    state.sel = { rowId: id, col: 'driver' };
  });
  sections.addEventListener('change', e => {
    const inp = e.target.closest('.req-input');
    if (!inp) return;
    const n = Math.max(0, parseInt(inp.value, 10) || 0);
    write(store.setRequired(state.date, inp.dataset.type, n));
    log(`set ${typeLabel(inp.dataset.type)} required to ${n}`);
  });
  sections.addEventListener('focusout', e => { if (e.target.closest('.req-input')) setTimeout(flushRender); });
  sections.addEventListener('keydown', e => { if (e.target.closest('.req-input') && e.key === 'Enter') e.target.blur(); });

  $('#replace').onclick = openReplace;
  $('#delete-row').onclick = () => {
    const row = state.sel && getRow(state.sel.rowId);
    if (!row) return toast('Select a row first');
    if (!confirm(`Delete ${describe(row)}?`)) return;
    const where = describe(row);
    state.sel = null;
    write(store.deleteRow(state.date, row.id));
    log(`deleted ${where}`);
  };

  $('#import').onclick = () => openImport({
    date: state.date,
    existing: state.rows,
    onImport(rows) {
      const base = Date.now();
      const docs = rows.map((r, i) => ({ id: newId() + i, order: base + i, grooming: '', standDown: '', status: {}, ...r }));
      write(store.addRows(state.date, docs));
      const counts = TYPES.map(t => [t.label, docs.filter(d => d.type === t.id).length]).filter(([, n]) => n);
      log(`imported ${docs.length} driver${docs.length === 1 ? '' : 's'} (${counts.map(([l, n]) => `${l} ${n}`).join(', ')})`);
      toast(`Imported ${docs.length} drivers`);
    },
  });

  document.addEventListener('keydown', onKey);
  document.querySelectorAll('dialog [data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
}

function onKey(e) {
  if (!$('#login').hidden || document.querySelector('dialog[open]')) return;
  if (state.edit) return;
  if (e.target.matches('input, textarea, select')) return;
  if (e.altKey && /^Digit[0-3]$/.test(e.code)) {
    e.preventDefault();
    return setStatus({ Digit1: 'green', Digit2: 'yellow', Digit3: 'red', Digit0: '' }[e.code]);
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const nav = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
  if (nav) { e.preventDefault(); return move(...nav); }
  if (!state.sel) return;
  if (e.key === 'Tab') { e.preventDefault(); return move(0, e.shiftKey ? -1 : 1); }
  if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); return startEdit(); }
  if (e.key === 'Backspace' || e.key === 'Delete') {
    e.preventDefault();
    const row = getRow(state.sel.rowId);
    if (row?.[state.sel.col]) {
      const where = describe(row);
      write(store.updateRow(state.date, row.id, { [state.sel.col]: '' }));
      log(`${where}: ${colLabel(state.sel.col)} cleared`);
    }
    return;
  }
  if (e.key.length === 1) { e.preventDefault(); startEdit(e.key); }
}

function openReplace() {
  const row = state.sel && getRow(state.sel.rowId);
  if (!row) return toast('Select the driver you want to replace');
  const dlg = $('#replace-dialog'), form = $('#replace-form');
  $('#replace-old').textContent = row.driver || '(empty slot)';
  form.reset();
  form.onsubmit = e => {
    e.preventDefault();
    const name = form.elements.newDriver.value.trim();
    const reason = form.elements.reason.value.trim();
    if (!name) return;
    const patch = {
      driver: name,
      prevDrivers: [...(row.prevDrivers || []), row.driver].filter(Boolean),
      'status.driver': 'yellow',
    };
    if (reason) patch.note = row.note ? `${row.note}; ${reason}` : reason;
    const where = describe(row);
    write(store.updateRow(state.date, row.id, patch));
    log(`${where}: replaced ${row.driver || 'empty slot'} with ${name}${reason ? ` (${reason})` : ''}`);
    dlg.close();
  };
  dlg.showModal();
  form.elements.newDriver.focus();
}

let toastTimer;
function toast(msg, ms = 2500) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidden = true, ms);
}
