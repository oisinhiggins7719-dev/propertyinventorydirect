// In-page replacements for the browser's alert / confirm / prompt boxes, styled like the rest of the site.
// notify(msg)            → OK only
// ask(msg, opts)         → true / false
// askText(msg, opts)     → the text typed, or null if cancelled

type Opts = { ok?: string; cancel?: string; danger?: boolean; title?: string; placeholder?: string; value?: string; multiline?: boolean };

const CSS = `
.pid-dlg { width: min(460px, 92vw); padding: 0; border: 0; border-radius: 18px; box-shadow: 0 24px 64px rgba(8,36,80,.35); color: #1f2d3d; font: inherit; }
.pid-dlg::backdrop { background: rgba(8,36,80,.45); }
.pid-dlg form { padding: 22px 24px 20px; display: grid; gap: 14px; margin: 0; }
.pid-dlg h3 { margin: 0; font-size: 19px; color: #13294b; }
.pid-dlg p { margin: 0; font-size: 15px; line-height: 1.5; white-space: pre-line; }
.pid-dlg input, .pid-dlg textarea { font: inherit; font-size: 15px; padding: 10px 14px; border: 1px solid #c8d3df; border-radius: 12px; width: 100%; box-sizing: border-box; }
.pid-dlg .pid-row { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.pid-dlg .pid-danger { background: #b3261e !important; border-color: #b3261e !important; color: #fff !important; }
`;

function shell() {
  if (!document.getElementById('pid-dlg-css')) {
    const st = document.createElement('style'); st.id = 'pid-dlg-css'; st.textContent = CSS; document.head.append(st);
  }
  const d = document.createElement('dialog');
  d.className = 'pid-dlg';
  document.body.append(d);
  return d;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function open(message: string, o: Opts, mode: 'notify' | 'ask' | 'text'): Promise<string | boolean | null> {
  return new Promise((resolve) => {
    const d = shell();
    const field = mode === 'text'
      ? (o.multiline ? `<textarea rows="3" placeholder="${esc(o.placeholder ?? '')}">${esc(o.value ?? '')}</textarea>` : `<input placeholder="${esc(o.placeholder ?? '')}" value="${esc(o.value ?? '')}" />`)
      : '';
    d.innerHTML = `<form method="dialog">${o.title ? `<h3>${esc(o.title)}</h3>` : ''}<p>${esc(message)}</p>${field}
      <div class="pid-row">${mode === 'notify' ? '' : `<button type="button" class="btn small ghost-dark" data-no>${esc(o.cancel ?? 'Cancel')}</button>`}
      <button type="submit" class="btn small${o.danger ? ' pid-danger' : ''}" data-yes>${esc(o.ok ?? 'OK')}</button></div></form>`;
    let done = false;
    const finish = (v: string | boolean | null) => { if (done) return; done = true; d.close(); d.remove(); resolve(v); };
    const input = d.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    d.querySelector('form')!.addEventListener('submit', (e) => { e.preventDefault(); finish(mode === 'text' ? input!.value : true); });
    d.querySelector('[data-no]')?.addEventListener('click', () => finish(mode === 'text' ? null : false));
    d.addEventListener('cancel', (e) => { e.preventDefault(); finish(mode === 'notify' ? true : mode === 'text' ? null : false); });
    d.showModal();
    (input ?? d.querySelector<HTMLButtonElement>('[data-yes]'))!.focus();
  });
}

export const notify = (message: string, o: Opts = {}) => open(message, o, 'notify') as Promise<boolean>;
export const ask = (message: string, o: Opts = {}) =>
  open(message, { ...o, danger: o.danger ?? /^(delete|remove|cancel|void|close|decline|undo|suspend|end|take down|make a new set)/i.test(message) }, 'ask') as Promise<boolean>;
export const askText = (message: string, o: Opts = {}) => open(message, o, 'text') as Promise<string | null>;
