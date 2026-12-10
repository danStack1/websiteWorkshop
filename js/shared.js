export const TYPES = [
  { id: 'base', label: 'Base fleet' },
  { id: 'trips', label: 'Trips' },
  { id: 'disposal', label: 'Disposal' },
];

export const COLS = [
  { id: 'driver', label: 'Driver' },
  { id: 'mobile', label: 'Mobile' },
  { id: 'vehicle', label: 'Vehicle' },
  { id: 'start', label: 'Start', time: true },
  { id: 'end', label: 'End', time: true },
  { id: 'grooming', label: 'Grooming', time: true },
  { id: 'standDown', label: 'Stand down', time: true },
  { id: 'note', label: 'Note' },
];

export const STATUS_LABEL = { green: 'green (done / on time)', yellow: 'yellow (changed)', red: 'red (problem)', '': 'cleared' };

export const typeLabel = id => TYPES.find(t => t.id === id)?.label ?? id;
export const colLabel = id => COLS.find(c => c.id === id)?.label ?? id;

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// "700" → "07:00", "1930" → "19:30", "7.30" → "07:30". Anything else is left as typed.
export function normalizeTime(v) {
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{1,2})[:.]?(\d{2})$/);
  if (!m) return s;
  const h = +m[1], min = +m[2];
  if (h > 23 || min > 59) return s;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Best-effort date parsing for pasted sheet values. Day-first for d/m/y.
export function parseDateLoose(v) {
  let s = String(v ?? '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return `${y}-${pad(m[2])}-${pad(m[1])}`;
  }
  s = s.replace(/^[a-z]+,?\s+(?=\d)/i, ''); // drop a leading weekday, e.g. "Wed, 9 Dec"
  m = s.match(/^(\d{1,2})[\s\/.-]+([a-z]{3,9})\.?[\s\/.,-]*(\d{2,4})?$/i); // 09-Dec-26, 9 Dec 2026
  if (m) {
    const mi = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mi >= 0) {
      const y = !m[3] ? new Date().getFullYear() : m[3].length === 2 ? 2000 + +m[3] : +m[3];
      return `${y}-${pad(mi + 1)}-${pad(m[1])}`;
    }
  }
  let d = new Date(s);
  if (isNaN(d) || !/\d{4}/.test(s)) d = new Date(`${s} ${new Date().getFullYear()}`);
  return isNaN(d) ? null : ymd(d);
}

const PALETTE = ['#e8590c', '#7048e8', '#0ca678', '#d6336c', '#1c7ed6', '#f08c00', '#2f9e44', '#ae3ec9', '#c2255c', '#1098ad'];
export function colorFor(id) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export const newId = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);
// Rows sort by shift (start, then end time), keeping sheet order inside a shift. Blank times go last.
const timeKey = v => { const t = normalizeTime(v); return /^\d\d:\d\d$/.test(t) ? t : '99:99'; };
export const shiftKey = r => `${timeKey(r.start)}-${timeKey(r.end)}`;
export const byShift = (a, b) => shiftKey(a).localeCompare(shiftKey(b)) || byOrder(a, b);
