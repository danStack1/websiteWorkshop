import { TYPES, COLS, STATUS_LABEL, typeLabel, colLabel, esc, normalizeTime, ymd, addDays, colorFor, newId, shiftKey, byShift } from './shared.js';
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
  $('#me').innerHTML = `${avatar(state.me.name, state.me.color)}<span>${esc(state.me.name)}</span>`;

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
  renderDayHead();
  render();
}

const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const initials = n => String(n || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';
const avatar = (name, color) => `<span class="av" style="background:${esc(color)}" title="${esc(name)}">${esc(initials(name))}</span>`;

function renderDayHead() {
  const today = ymd(new Date());
  const dt = toDate(state.date);
  const diff = Math.round((dt - toDate(today)) / 864e5);
  const rel = diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff === -1 ? 'yesterday' : diff > 0 ? `in ${diff} days` : `${-diff} days ago`;
  $('#big-day').textContent = dt.getDate();
  $('#big-weekday').textContent = dt.toLocaleDateString(undefined, { weekday: 'long' });
  $('#big-month').innerHTML = `${esc(dt.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}, <b>${rel}</b>`;
  const first = addDays(today, -RETAIN_DAYS);
  $('#strip').innerHTML = Array.from({ length: RETAIN_DAYS + 14 }, (_, i) => {
    const d = addDays(first, i), x = toDate(d);
    const cls = [d < today && 'past', d === today && 'is-today', d === state.date && 'on'].filter(Boolean).join(' ');
    return `<button class="${cls}" data-date="${d}" title="${esc(x.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }))}"><span class="wd">${esc(x.toLocaleDateString(undefined, { weekday: 'short' }))}</span><span class="dn">${x.getDate()}</span></button>`;
  }).join('');
  $('#strip .on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

const getRow = id => state.rows.find(r => r.id === id);
const rowsOf = type => state.rows.filter(r => r.type === type).sort(byShift);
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
  const short = Math.max(0, req - filled);
  const slots = Array.from({ length: Math.min(Math.max(req, filled), 60) },
    (_, i) => `<i class="slot${i >= filled ? ' miss' : req && i >= req ? ' extra' : ''}"></i>`).join('');
  const fill = req
    ? `<b>${filled}</b> of ${req}${short ? `, <em>${short} short</em>` : filled > req ? `, ${filled - req} extra` : ', full'}`
    : `<b>${filled}</b> driver${filled === 1 ? '' : 's'}, no target set`;
  const body = rows.length
    ? rows.map((r, i) => {
        const key = shiftKey(r);
        if (i && key === shiftKey(rows[i - 1])) return rowHtml(r, i);
        const n = rows.filter(x => shiftKey(x) === key).length;
        const label = r.start ? `${esc(r.start)}${r.end ? ` – ${esc(r.end)}` : ''}` : 'No start time';
        return `<tr class="shift"><td colspan="${COLS.length + 1}">${label}<span>${n} driver${n === 1 ? '' : 's'}</span></td></tr>` + rowHtml(r, i);
      }).join('')
    : `<tr class="empty"><td colspan="${COLS.length + 1}">No ${t.label.toLowerCase()} drivers yet. Import from the poll sheet, or add one below.</td></tr>`;
  return `<section class="sec" data-type="${t.id}">
    <header>
      <h2>${t.label}</h2>
      <div class="slots" aria-hidden="true">${slots}</div>
      <span class="fill${short ? ' short' : ''}">${fill}</span>
      <span class="req">Required
        <span class="stepper">
          <button class="req-step" data-type="${t.id}" data-d="-1" aria-label="One fewer ${t.label} driver">−</button>
          <input class="req-input" id="req-${t.id}" data-type="${t.id}" type="number" min="0" max="999" value="${req}" aria-label="${t.label} drivers required">
          <button class="req-step" data-type="${t.id}" data-d="1" aria-label="One more ${t.label} driver">+</button>
        </span>
      </span>
    </header>
    <div class="tablewrap"><table class="grid">
      <thead><tr><th class="num">#</th>${COLS.map(c => `<th class="c-${c.id}">${c.label}</th>`).join('')}</tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <button class="add-row" data-type="${t.id}">+ Add ${t.label.toLowerCase()} driver</button>
  </section>`;
}

function rowHtml(r, i) {
  return `<tr data-row="${esc(r.id)}"><td class="num" data-row="${esc(r.id)}">${i + 1}</td>${COLS.map(c => {
    let inner = esc(r[c.id] || '');
    if (c.id === 'driver' && r.prevDrivers?.length) inner = r.prevDrivers.map(p => `<s class="prev">${esc(p)}</s>`).join(' ') + ' ' + inner;
    return `<td class="cell c-${c.id} ${r.status?.[c.id] || ''}" data-row="${esc(r.id)}" data-col="${c.id}"${r[c.id] ? ` title="${esc(r[c.id])}"` : ''}><div class="v">${inner}</div></td>`;
  }).join('')}</tr>`;
}

function applySelection(scroll = true) {
  document.querySelectorAll('td.sel').forEach(td => td.classList.remove('sel'));
  const row = state.sel && getRow(state.sel.rowId);
  $('#selinfo').innerHTML = row ? `Selected: <b>${esc(describe(row))}</b>, ${esc(colLabel(state.sel.col))}` : 'Click a cell to select it, then mark it';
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
  $('#online').innerHTML = people.map(p => avatar(p.name, p.color)).join('') + (people.length ? `<span class="count">${people.length} on this day</span>` : '');
}

function renderSummary() {
  const filled = state.rows.filter(isFilled);
  const F = filled.length;
  const targeted = TYPES.filter(t => Number(state.day.required?.[t.id] ?? 0) > 0);
  const req = targeted.reduce((sum, t) => sum + Number(state.day.required[t.id]), 0);
  const filledTargeted = filled.filter(r => targeted.some(t => t.id === r.type)).length;
  const someUnset = targeted.length && targeted.length < TYPES.length;
  const n = (...ks) => filled.filter(r => ks.some(k => r.status?.[k] === 'green')).length;
  const issues = state.rows.filter(r => Object.values(r.status || {}).includes('red')).length;
  const stat = (fig, of, label, cls = '') => `<div class="stat ${cls}">
      <div class="fig">${fig}${of != null ? `<small>/${of}</small>` : ''}</div>
      <div class="lbl">${label}</div>
      <div class="bar${of == null ? ' blank' : ''}"><i style="width:${of ? Math.min(100, fig / of * 100) : 0}%"></i></div>
    </div>`;
  const done = k => (F && k === F ? 'good' : '');
  $('#stats').innerHTML = [
    req
      ? stat(filledTargeted, req, someUnset ? `Filled in ${targeted.map(t => t.label).join(' + ')}` : 'Drivers filled', filledTargeted >= req ? 'good' : 'bad')
      : stat(F, null, 'Drivers, no target set'),
    stat(n('grooming', 'driver'), F, 'Groomed', done(n('grooming', 'driver'))),
    stat(n('start'), F, 'Started on time', done(n('start'))),
    stat(n('end', 'standDown'), F, 'Stood down', done(n('end', 'standDown'))),
    stat(issues, null, issues === 1 ? 'Issue' : 'Issues', issues ? 'bad' : ''),
  ].join('');
}

function renderLog() {
  const fmt = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('#log').innerHTML = state.log.length
    ? state.log.map(e => `<li>${avatar(e.by, e.color || '#777')}<div><div class="who"><b>${esc(e.by)}</b><time>${fmt(e.at)}</time></div><div class="what">${esc(e.text)}</div></div></li>`).join('')
    : '<li class="empty">No changes on this day yet.</li>';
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
  $('#strip').onclick = e => { const b = e.target.closest('button[data-date]'); if (b) openDay(b.dataset.date); };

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
  const reqLogTimers = {};
  sections.addEventListener('click', e => {
    const step = e.target.closest('.req-step');
    if (step) {
      const type = step.dataset.type;
      const n = Math.max(0, Number(state.day.required?.[type] ?? 0) + Number(step.dataset.d));
      write(store.setRequired(state.date, type, n));
      clearTimeout(reqLogTimers[type]);
      reqLogTimers[type] = setTimeout(() => log(`set ${typeLabel(type)} required to ${n}`), 1500);
      return;
    }
    const add = e.target.closest('.add-row');
    if (!add) return;
    const id = newId();
    write(store.addRows(state.date, [{ id, type: add.dataset.type, order: Date.now(), driver: '', mobile: '', vehicle: '', start: '', end: '', grooming: '', standDown: '', note: '', status: {} }]));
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
      const docs = rows.map((r, i) => ({ id: newId() + i, order: base + i, mobile: '', vehicle: '', grooming: '', standDown: '', status: {}, ...r }));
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
