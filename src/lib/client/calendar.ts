// Month-by-month calendar of a clerk's bookings. Used on the dashboard (drag a booking to another day to
// suggest a new date) and, read-only, on the booking response page.
export interface CalEvent { id: string; date: string; time?: string; title: string; sub?: string; status: string; highlight?: boolean }
interface Opts { draggable?: boolean; onMove?: (id: string, date: string) => void; onPick?: (id: string) => void; start?: string }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function calendar(el: HTMLElement, events: CalEvent[], opts: Opts = {}) {
  const first = opts.start ? new Date(`${opts.start}T12:00:00`) : new Date();
  let y = first.getFullYear(), m = first.getMonth();
  const byDay = () => {
    const map = new Map<string, CalEvent[]>();
    for (const e of events) if (e.date) (map.get(e.date) ?? map.set(e.date, []).get(e.date)!).push(e);
    for (const list of map.values()) list.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
    return map;
  };
  const render = () => {
    const days = byDay();
    const start = new Date(y, m, 1);
    const lead = (start.getDay() + 6) % 7; // Monday first
    const total = new Date(y, m + 1, 0).getDate();
    const today = iso(new Date());
    const cells: string[] = [];
    for (let i = 0; i < lead; i++) cells.push('<div class="cal-day cal-pad"></div>');
    for (let d = 1; d <= total; d++) {
      const key = iso(new Date(y, m, d));
      const evs = days.get(key) ?? [];
      cells.push(`<div class="cal-day${key === today ? ' cal-today' : ''}${key < today ? ' cal-past' : ''}" data-day="${key}"><span class="cal-n">${d}</span>${evs.map((e) =>
        `<button type="button" class="cal-ev cal-${esc(e.status)}${e.highlight ? ' cal-hl' : ''}" data-ev="${esc(e.id)}" ${opts.draggable && e.status !== 'declined' && e.status !== 'cancelled' ? 'draggable="true"' : ''} title="${esc(e.title)}${e.sub ? ' · ' + esc(e.sub) : ''}">${e.time ? `<b>${esc(e.time)}</b> ` : ''}${esc(e.title)}</button>`).join('')}</div>`);
    }
    el.innerHTML = `<div class="cal-head"><button type="button" class="btn small ghost-dark" data-cal="-1" aria-label="Previous month">‹</button><h3>${start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h3><button type="button" class="btn small ghost-dark" data-cal="1" aria-label="Next month">›</button></div>
      <div class="cal-grid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="cal-dow">${d}</div>`).join('')}${cells.join('')}</div>
      <p class="cal-key"><span class="cal-ev cal-confirmed">Confirmed</span><span class="cal-ev cal-requested">Request</span><span class="cal-ev cal-proposed">New date suggested</span>${opts.draggable ? '<span class="muted">Drag a booking to another day to suggest a new date.</span>' : ''}</p>`;
  };
  el.addEventListener('click', (e) => {
    const nav = (e.target as HTMLElement).closest<HTMLElement>('[data-cal]');
    if (nav) { m += Number(nav.dataset.cal); if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; } render(); return; }
    const ev = (e.target as HTMLElement).closest<HTMLElement>('[data-ev]');
    if (ev) opts.onPick?.(ev.dataset.ev!);
  });
  if (opts.draggable) {
    el.addEventListener('dragstart', (e) => { const ev = (e.target as HTMLElement).closest<HTMLElement>('[data-ev]'); if (ev) e.dataTransfer!.setData('text/plain', ev.dataset.ev!); });
    el.addEventListener('dragover', (e) => { const d = (e.target as HTMLElement).closest<HTMLElement>('[data-day]'); if (d) { e.preventDefault(); d.classList.add('cal-over'); } });
    el.addEventListener('dragleave', (e) => (e.target as HTMLElement).closest<HTMLElement>('[data-day]')?.classList.remove('cal-over'));
    el.addEventListener('drop', (e) => {
      const d = (e.target as HTMLElement).closest<HTMLElement>('[data-day]');
      if (!d) return;
      e.preventDefault(); d.classList.remove('cal-over');
      const id = e.dataTransfer!.getData('text/plain');
      const ev = events.find((x) => x.id === id);
      if (ev && ev.date !== d.dataset.day) opts.onMove?.(id, d.dataset.day!);
    });
  }
  render();
  return { render, setEvents: (next: CalEvent[]) => { events = next; render(); } };
}

export const CAL_CSS = `
.cal-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 10px; }
.cal-head h3 { margin: 0; }
.cal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.cal-dow { font-size: 12px; font-weight: 700; color: #5b6b7f; text-align: center; padding: 4px 0; }
.cal-day { min-height: 88px; background: #fff; border: 1px solid #dbe4ee; border-radius: 10px; padding: 4px; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.cal-pad { background: transparent; border: 0; }
.cal-past { background: #f5f8fb; }
.cal-today { border-color: #2d7dd2; box-shadow: inset 0 0 0 1px #2d7dd2; }
.cal-over { background: #e8f2fc; border-color: #2d7dd2; }
.cal-n { font-size: 12px; font-weight: 700; color: #5b6b7f; }
.cal-ev { display: block; width: 100%; text-align: left; border: 0; border-radius: 6px; padding: 3px 5px; font: inherit; font-size: 11.5px; line-height: 1.25; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cal-ev[draggable=true] { cursor: grab; }
.cal-confirmed { background: #dff3e8; color: #17603d; }
.cal-requested { background: #fff3da; color: #7a5200; outline: 1px dashed #e0a52a; }
.cal-proposed { background: #e3eefb; color: #1d4f8a; }
.cal-declined, .cal-cancelled { background: #f0f0f0; color: #888; text-decoration: line-through; }
.cal-hl { box-shadow: 0 0 0 2px #e2553b; }
.cal-key { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; margin: 10px 0 0; font-size: 13px; }
.cal-key .cal-ev { width: auto; display: inline-block; cursor: default; }
@media (max-width: 640px) { .cal-day { min-height: 60px; } .cal-ev { font-size: 10px; padding: 2px 3px; } .cal-ev b { display: none; } }
`;
