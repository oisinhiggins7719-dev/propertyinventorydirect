// Shows long lists 20 at a time with Previous / Next underneath.
// paged(el): the element's children are the items; re-applies whenever its content is redrawn.
// autoPaged(root): pages every [data-paged] list that appears anywhere inside root.

export function paged(el: HTMLElement, per = 20) {
  if (el.dataset.pg) return;
  el.dataset.pg = '0';
  const nav = document.createElement('nav');
  nav.className = 'pager';
  nav.setAttribute('aria-label', 'More items');
  el.after(nav);
  const draw = () => {
    const items = [...el.children] as HTMLElement[];
    const pages = Math.max(1, Math.ceil(items.length / per));
    let page = Math.min(Number(el.dataset.pg) || 0, pages - 1);
    el.dataset.pg = String(page);
    items.forEach((it, i) => { it.hidden = i < page * per || i >= page * per + per; });
    if (items.length <= per) { nav.hidden = true; nav.innerHTML = ''; return; }
    nav.hidden = false;
    nav.innerHTML = `<button type="button" class="btn small ghost-dark" data-go="-1" ${page === 0 ? 'disabled' : ''}>← Previous</button><span>${page * per + 1}–${Math.min(items.length, page * per + per)} of ${items.length}</span><button type="button" class="btn small ghost-dark" data-go="1" ${page >= pages - 1 ? 'disabled' : ''}>Next →</button>`;
  };
  nav.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-go]');
    if (!b) return;
    el.dataset.pg = String((Number(el.dataset.pg) || 0) + Number(b.dataset.go));
    draw();
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  new MutationObserver(draw).observe(el, { childList: true });
  draw();
}

export function autoPaged(root: HTMLElement, per = 20) {
  const scan = () => root.querySelectorAll<HTMLElement>('[data-paged]:not([data-pg])').forEach((el) => paged(el, per));
  new MutationObserver(scan).observe(root, { childList: true, subtree: true });
  scan();
}
