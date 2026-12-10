// "Import from sheet": paste rows copied from Google Sheets, map the columns, preview, import.
import { TYPES, esc, normalizeTime, parseDateLoose } from './shared.js';

const FIELDS = [
  ['', 'Ignore'], ['driver', 'Driver name'], ['mobile', 'Mobile number'], ['vehicle', 'Vehicle number'],
  ['type', 'Type (base / trips / disposal)'], ['date', 'Date'], ['shift', 'Shift (e.g. 0700-1900)'],
  ['start', 'Start time'], ['end', 'End time'], ['status', 'Status (e.g. Active)'], ['note', 'Note'],
];
const MAP_KEY = 'al-import-map';
const TIME = /^\d{1,2}[:.]?\d{2}$/;
const RANGE = /(\d{1,2}[:.]?\d{2})\s*(?:-|–|—|to)\s*(\d{1,2}[:.]?\d{2})/i;

export function parseTable(text) {
  const delim = text.includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(Boolean));
}

export function detectType(v) {
  const s = String(v || '').toLowerCase();
  if (/base/.test(s)) return 'base';
  if (/trip/.test(s)) return 'trips';
  if (/dispos/.test(s)) return 'disposal';
  return null;
}

function guessFromHeader(h) {
  const s = h.toLowerCase().trim();
  if (/mobile|phone|contact|\bhp\b/.test(s)) return 'mobile';
  if (/vehicle\s*(no|num|number|plate)|plate/.test(s)) return 'vehicle';
  if (/vehicle|\biu\b|source/.test(s)) return ''; // vehicle type / source and IU number are not imported
  if (/type|category|role|fleet/.test(s)) return 'type';
  if (/status/.test(s)) return 'status';
  if (/name|driver/.test(s)) return 'driver';
  if (/date|day/.test(s)) return 'date';
  if (/shift|timing/.test(s)) return 'shift';
  if (/start|from|time in|report/.test(s)) return 'start';
  if (/end|to$|time out|stand/.test(s)) return 'end';
  if (/remark|note|comment/.test(s)) return 'note';
  return '';
}

function guessFromValues(vals, taken) {
  const some = re => vals.filter(Boolean).length && vals.filter(Boolean).every(v => re.test(v));
  if (!taken.has('shift') && some(RANGE)) return 'shift';
  if (some(TIME)) return !taken.has('start') ? 'start' : !taken.has('end') ? 'end' : '';
  if (!taken.has('type') && vals.some(detectType)) return 'type';
  if (!taken.has('date') && vals.filter(Boolean).every(v => /\d/.test(v) && parseDateLoose(v))) return 'date';
  if (!taken.has('driver') && vals.some(v => /[a-z]{2}/i.test(v))) return 'driver';
  return '';
}

export function openImport({ date, existing, onImport }) {
  const dlg = document.getElementById('import-dialog');
  dlg.innerHTML = `
    <form class="imp" method="dialog">
      <h2>Import from poll sheet</h2>
      <p class="muted">In Google Sheets, select the rows (the header row too, if you like), copy, and paste them below.</p>
      <textarea id="imp-text" rows="5" placeholder="Paste here (Ctrl+V / Cmd+V)"></textarea>
      <div id="imp-body"></div>
      <footer>
        <button type="button" data-close>Cancel</button>
        <button type="submit" id="imp-go" class="primary" disabled>Import</button>
      </footer>
    </form>`;
  const text = dlg.querySelector('#imp-text');
  const body = dlg.querySelector('#imp-body');
  const go = dlg.querySelector('#imp-go');
  dlg.querySelector('[data-close]').onclick = () => dlg.close();

  let table = [], hasHeader = false, map = [], dateFilter = '*', statusFilter = null, defaultType = 'base', skipDupes = true, result = [];
  const saved = JSON.parse(localStorage.getItem(MAP_KEY) || '{}');

  function analyse() {
    table = parseTable(text.value);
    if (!table.length) { body.innerHTML = ''; go.disabled = true; return; }
    const first = table[0];
    hasHeader = first.some(c => guessFromHeader(c)) && !first.some(c => TIME.test(c) || RANGE.test(c));
    const cols = Math.max(...table.map(r => r.length));
    const data = hasHeader ? table.slice(1) : table;
    const taken = new Set();
    map = Array.from({ length: cols }, (_, i) => {
      const h = hasHeader ? first[i] || '' : '';
      let f = (h && saved[h] !== undefined) ? saved[h] : (h ? guessFromHeader(h) : '');
      if (!h) f = guessFromValues(data.slice(0, 30).map(r => r[i] || ''), taken);
      if (f && taken.has(f)) f = '';
      if (f) taken.add(f);
      return f;
    });
    dateFilter = '*';
    statusFilter = null;
    draw();
  }

  function compute() {
    const data = hasHeader ? table.slice(1) : table;
    const col = f => map.indexOf(f);
    const have = new Set(existing.map(r => (r.driver || '').trim().toLowerCase()).filter(Boolean));
    const out = [];
    for (const r of data) {
      const get = f => (col(f) >= 0 ? r[col(f)] || '' : '');
      if (col('date') >= 0 && dateFilter !== '*' && get('date') !== dateFilter) continue;
      if (col('status') >= 0 && statusFilter && statusFilter !== '*' && get('status').toLowerCase() !== statusFilter.toLowerCase()) continue;
      const driver = get('driver').trim();
      if (!driver) continue;
      if (skipDupes && have.has(driver.toLowerCase())) continue;
      let start = normalizeTime(get('start')), end = normalizeTime(get('end'));
      const m = get('shift').match(RANGE);
      if (m) { start ||= normalizeTime(m[1]); end ||= normalizeTime(m[2]); }
      out.push({ type: detectType(get('type')) || defaultType, driver, mobile: get('mobile').trim(), vehicle: get('vehicle').trim().toUpperCase(), start, end, note: get('note').trim() });
      have.add(driver.toLowerCase());
    }
    return out;
  }

  function draw() {
    const cols = map.length;
    const header = hasHeader ? table[0] : [];
    const data = hasHeader ? table.slice(1) : table;
    const dateCol = map.indexOf('date');
    let dateOpts = '';
    if (dateCol >= 0) {
      const values = [...new Set(data.map(r => r[dateCol] || '').filter(Boolean))];
      if (dateFilter === '*') dateFilter = values.find(v => parseDateLoose(v) === date) ?? '*';
      dateOpts = `<label>Only rows with date
        <select id="imp-date"><option value="*">All rows</option>${values.map(v => `<option ${v === dateFilter ? 'selected' : ''} value="${esc(v)}">${esc(v)}${parseDateLoose(v) === date ? ' (this day)' : ''}</option>`).join('')}</select></label>`;
    }
    const statusCol = map.indexOf('status');
    let statusOpts = '';
    if (statusCol >= 0) {
      const values = [...new Set(data.map(r => r[statusCol] || '').filter(Boolean))];
      if (statusFilter == null) statusFilter = values.find(v => /^active$/i.test(v)) ?? '*';
      statusOpts = `<label>Only rows with status
        <select id="imp-status"><option value="*">Any status</option>${values.map(v => `<option ${v === statusFilter ? 'selected' : ''} value="${esc(v)}">${esc(v)}</option>`).join('')}</select></label>`;
    }
    result = compute();
    const counts = TYPES.map(t => `${t.label}: <b>${result.filter(r => r.type === t.id).length}</b>`).join(' · ');

    body.innerHTML = `
      <label class="inline"><input type="checkbox" id="imp-header" ${hasHeader ? 'checked' : ''}> First row is a header</label>
      <h3>What is in each column?</h3>
      <div class="imp-scroll"><table class="imp-map">
        <tr>${Array.from({ length: cols }, (_, i) => `<th><select data-i="${i}">${FIELDS.map(([v, l]) => `<option value="${v}" ${map[i] === v ? 'selected' : ''}>${l}</option>`).join('')}</select></th>`).join('')}</tr>
        ${hasHeader ? `<tr class="hdr">${Array.from({ length: cols }, (_, i) => `<td>${esc(header[i] || '')}</td>`).join('')}</tr>` : ''}
        ${data.slice(0, 4).map(r => `<tr>${Array.from({ length: cols }, (_, i) => `<td>${esc(r[i] || '')}</td>`).join('')}</tr>`).join('')}
      </table></div>
      <div class="imp-opts">
        ${dateOpts}
        ${statusOpts}
        <label>${map.includes('type') ? 'Type for rows without a recognised type' : 'Import all rows as'}
          <select id="imp-type">${TYPES.map(t => `<option value="${t.id}" ${t.id === defaultType ? 'selected' : ''}>${t.label}</option>`).join('')}</select></label>
        <label class="inline"><input type="checkbox" id="imp-dupes" ${skipDupes ? 'checked' : ''}> Skip drivers already on this day</label>
      </div>
      ${map.includes('driver') ? '' : '<p class="error">Pick which column has the driver names.</p>'}
      <p>Will import <b>${result.length}</b> driver${result.length === 1 ? '' : 's'}: ${counts}</p>`;
    go.disabled = !result.length;
    go.textContent = result.length ? `Import ${result.length}` : 'Import';

    body.querySelector('#imp-header').onchange = e => { hasHeader = e.target.checked; draw(); };
    body.querySelectorAll('.imp-map select').forEach(s => s.onchange = () => {
      const i = +s.dataset.i;
      if (s.value) map = map.map(f => (f === s.value ? '' : f));
      map[i] = s.value;
      draw();
    });
    body.querySelector('#imp-date')?.addEventListener('change', e => { dateFilter = e.target.value; draw(); });
    body.querySelector('#imp-status')?.addEventListener('change', e => { statusFilter = e.target.value; draw(); });
    body.querySelector('#imp-type').onchange = e => { defaultType = e.target.value; draw(); };
    body.querySelector('#imp-dupes').onchange = e => { skipDupes = e.target.checked; draw(); };
  }

  text.addEventListener('input', analyse);
  dlg.querySelector('form').onsubmit = e => {
    e.preventDefault();
    if (!result.length) return;
    if (hasHeader) {
      const header = table[0];
      map.forEach((f, i) => { if (header[i]) saved[header[i]] = f; });
      localStorage.setItem(MAP_KEY, JSON.stringify(saved));
    }
    onImport(result);
    dlg.close();
  };
  dlg.showModal();
  text.focus();
}
