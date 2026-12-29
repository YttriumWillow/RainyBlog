import { catalogQuery, catalogParams, catalogUrl, rowDate, pageOf, type CatalogQuery, type Row, type Status } from './catalog';

const root = document.querySelector<HTMLElement>('[data-catalog]');
if (root) mount(root);

function mount(root:HTMLElement) {
  const form = root.querySelector<HTMLFormElement>('form.catalog-search')!;
  const get = (name:string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
  const results = root.querySelector<HTMLElement>('[data-catalog-results]')!;
  const local = root.hasAttribute('data-local');
  const rows = local ? [...root.querySelectorAll<HTMLElement>('[data-post-row]')].map(el => {
    const row: Row = JSON.parse(el.dataset.postRow!);
    return { ...row, el };
  }) : [];
  const search = () => catalogQuery(new URLSearchParams({
    q:get('q').value, category:get('category').value, state:get('state').value, sort:get('sort').value,
  }));
  let timer = 0;
  let request: AbortController | undefined;
  let rendered = catalogUrl(catalogQuery(new URLSearchParams(location.search)));
  root.addEventListener('submit', e => {
    if (e.target instanceof HTMLFormElement && e.target.method === 'post') e.target.action = rendered;
  });
  form.classList.add('enhanced');

  function showLocal(query:CatalogQuery) {
    const {counts,total,items} = pageOf(rows,query);
    const list = results.querySelector('.admin-list')!;
    const params = catalogParams(query).toString();
    for (const row of rows) row.el.hidden = true;
    for (const row of items) {
      const time = row.el.querySelector('time')!;
      time.dateTime = time.textContent = rowDate(row,query.sort);
      for (const link of row.el.querySelectorAll<HTMLAnchorElement>('[data-catalog-edit]')) link.search = params;
      row.el.hidden = false;
      list.append(row.el);
    }
    for (const link of results.querySelectorAll<HTMLAnchorElement>('a[data-state]')) {
      const state = link.dataset.state as Status;
      link.href = catalogUrl({...query,state,page:1});
      link.querySelector('small')!.textContent = String(counts[state]);
      if (state===query.state) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    results.querySelector<HTMLElement>('[data-catalog-empty]')!.hidden = total>0;
    results.querySelector<HTMLElement>('[data-result-count]')!.textContent = '筛选到 ' + total + ' 篇文章';
  }

  async function render(query:CatalogQuery, mode:'push'|'replace'|'pop') {
    clearTimeout(timer);
    request?.abort();
    results.removeAttribute('aria-busy');
    const url = catalogUrl(query);
    const old = results.querySelector<HTMLDetailsElement>('details[open]');
    if (old) old.open = false;
    if (mode === 'pop' || query.q !== get('q').value.trim()) get('q').value = query.q;
    get('category').value = query.category;
    get('sort').value = query.sort;
    get('state').value = query.state;
    if (url === rendered && mode !== 'pop') return;
    if (local) showLocal(query);
    else {
      const controller = new AbortController();
      request = controller;
      results.setAttribute('aria-busy','true');
      try {
        const response = await fetch(url,{ signal:controller.signal, cache:'no-store' });
        if (response.redirected || !response.ok) throw new Error('reload');
        const page = new DOMParser().parseFromString(await response.text(),'text/html');
        const next = page.querySelector('[data-catalog-results]');
        if (controller.signal.aborted) return;
        if (!next) throw new Error('missing');
        results.replaceChildren(...next.childNodes);
      } catch {
        if (!controller.signal.aborted) location.assign(url);
        return;
      } finally {
        if (!controller.signal.aborted) results.removeAttribute('aria-busy');
      }
    }
    rendered = url;
    if (mode === 'push') history.pushState(null,'',url);
    if (mode === 'replace') history.replaceState(null,'',url);
  }
  form.onsubmit = e => { e.preventDefault(); void render(search(),'push'); };
  form.onchange = e => { if (e.target instanceof HTMLSelectElement) void render(search(),'push'); };
  get('q').addEventListener('input', event => {
    clearTimeout(timer);
    request?.abort();
    results.removeAttribute('aria-busy');
    if ((event as InputEvent).isComposing) return;
    if (local) void render(search(),'replace');
    else timer = window.setTimeout(()=>void render(search(),'replace'),260);
  });
  root.addEventListener('click', e => {
    if (e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.button !== 0) return;
    const link = (e.target as Element).closest<HTMLAnchorElement>('a[data-state],a[data-clear-filter],.catalog-pager a');
    if (!link) return;
    e.preventDefault();
    const target = catalogQuery(new URL(link.href).searchParams);
    const query = link.hasAttribute('data-state') ? {...search(),state:target.state} : target;
    void render(query,'push').then(()=>{
      if (link.closest('.catalog-pager') || query.page > 1 || !link.isConnected) {
        root.scrollIntoView({block:'start',behavior:'instant'});
      }
      if (link.hasAttribute('data-state')) results.querySelector<HTMLAnchorElement>('[aria-current=page]')?.focus({preventScroll:true});
    });
  });
  window.addEventListener('popstate',()=>void render(catalogQuery(new URLSearchParams(location.search)),'pop'));
  document.addEventListener('click', e=>{
    const open = root.querySelector<HTMLDetailsElement>('details[open]');
    if (open && !open.contains(e.target as Node)) open.open = false;
  });
  root.addEventListener('keydown', e=>{
    if (e.key !== 'Escape') return;
    const open = root.querySelector<HTMLDetailsElement>('details[open]');
    if (open) { open.open=false; open.querySelector('summary')!.focus(); }
  });
  root.addEventListener('toggle', e=>{
    const menu = e.target;
    if (!(menu instanceof HTMLDetailsElement) || !menu.open) return;
    const rect = menu.getBoundingClientRect();
    const height = menu.querySelector('div')!.offsetHeight;
    menu.classList.toggle('above',innerHeight-rect.bottom < height + 14 && rect.top>height+75);
  },true);
}
