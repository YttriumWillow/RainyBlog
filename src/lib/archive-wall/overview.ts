import { readState, type ReadingMark } from '../reading-log';
import { position } from './path';

type Book = HTMLAnchorElement;
// 只在当前标签页的站内切页期间保留筛选。关闭页面不会把查询词写进浏览器存储。
let lastSelection: { query: string; category: string; state: string; bay: number; shelf: number; list: number; shown: number } | undefined;
interface OverviewOptions {
  root: HTMLElement;
  signal: AbortSignal;
  bays: HTMLElement[];
  current: () => number;
  records: () => ReadonlyMap<string, ReadingMark>;
  previous: () => number | undefined;
  hasRecords: () => boolean;
  clear: () => boolean;
  go: (bay: number, book?: Book) => void;
}

export function mountOverview({ root, signal, bays, current, records, previous, hasRecords, clear, go }: OverviewOptions) {
  const dialog = root.querySelector<HTMLDialogElement>('[data-wall-overview]')!;
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const grid = get('[data-wall-grid]');
  const query = get<HTMLInputElement>('[data-wall-query]');
  const category = get<HTMLSelectElement>('[data-wall-category]');
  const random = get<HTMLButtonElement>('[data-wall-random]');
  const forget = get<HTMLButtonElement>('[data-wall-clear]');
  const reset = get<HTMLButtonElement>('[data-wall-reset]');
  const back = get<HTMLButtonElement>('[data-wall-last]');
  const tabs = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-wall-state]'));
  const list = get('[data-wall-list]');
  const label = get('[data-wall-label]');
  const status = get('[data-wall-status]');
  const paper = get('.overview-scroll');
  const pad = (index: number) => String(index + 1).padStart(2, '0');
  let state = 'all';
  function remember() {
    lastSelection = {
      query: query.value, category: category.value, state,
      bay: current(), shelf: paper.scrollTop, list: list.scrollTop, shown,
    };
  }

  function jump(index: number, book?: Book) {
    remember();
    dialog.close();
    go(index, book);
  }

  type Item = {
    id: string; index: number; book: Book; text: string; match: boolean; mini?: Book;
  };
  const lazy = bays.length > 16 && 'IntersectionObserver' in window;
  const batch = 64;
  let shown = 0;
  let filtered = false;

  function createCell(bay: HTMLElement, index: number) {
    const cell = document.createElement('section');
    const { col, row } = position(index);
    const tier = grid.children[row] ?? grid.appendChild(document.createElement('div'));
    cell.style.order = String(col);
    cell.style.flexGrow = bay.style.getPropertyValue('--w');
    if (col === 1) cell.classList.add('at-right');
    const caption = document.createElement('button');
    caption.type = 'button';
    caption.dataset.wallBay = String(index);
    const number = document.createElement('small');
    number.textContent = pad(index);
    const name = document.createElement('span');
    const { category, part, parts } = bay.dataset;
    name.textContent = category + (Number(parts) > 1 ? ` · ${part}/${parts}` : '');
    const count = document.createElement('small');
    caption.append(number, name, count);
    // 保留原来的宽高比。即使格内的书脊还未生成，也能直接定位到任意一格。
    const source = bay.querySelector<HTMLElement>('.flat-shelf')!;
    const shelf = source.cloneNode(false) as HTMLElement;
    const items: Item[] = Array.from(source.querySelectorAll<Book>('[data-book]'), book => ({
      book, index, id: book.dataset.book!, match: true,
      text: [book.title, book.dataset.keywords].join(' ').toLowerCase(),
    }));
    cell.addEventListener('focusin', () => fill(index));
    cell.onclick = e => {
      if (!(e.target as Element).closest('[data-wall-book]')) jump(index);
    };
    cell.append(caption, shelf);
    tier.append(cell);
    return { index, cell, caption, category, count, items, source, shelf };
  }

  type Cell = ReturnType<typeof createCell>;
  const cells: Cell[] = [];
  let hits: Item[] = [];
  function syncMini({ mini, book, match }: Item) {
    if (!mini) return;
    mini.classList.remove('pointed');
    if (mini.dataset.readState !== book.dataset.readState || mini.ariaLabel !== book.ariaLabel) {
      mini.dataset.readState = book.dataset.readState;
      mini.href = book.href;
      mini.ariaLabel = book.ariaLabel ?? book.title;
    }
    mini.toggleAttribute('data-saved', book.hasAttribute('data-saved'));
    mini.toggleAttribute('data-revised', book.hasAttribute('data-revised'));
    mini.toggleAttribute('data-hit', match && filtered);
    if (match !== (mini.tabIndex === 0)) mini.tabIndex = match ? 0 : -1;
  }
  function fill(index: number) {
    const { shelf, source, items } = cells[index];
    if (shelf.childElementCount) return;
    const body = document.createDocumentFragment();
    for (const child of source.children) body.append(child.cloneNode(true));
    body.querySelectorAll<Book>('[data-book]').forEach((mini, i) => {
      const item = items[i];
      item.mini = mini;
      mini.removeAttribute('aria-expanded');
      mini.removeAttribute('data-book');
      mini.removeAttribute('data-keywords');
      mini.classList.remove('shelf-book');
      mini.dataset.wallBook = item.id;
      mini.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        event.stopPropagation();
        jump(index, item.book);
      };
      syncMini(item);
    });
    shelf.append(body);
  }
  const observer = lazy ? new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const i = Number(target.firstElementChild!.getAttribute('data-wall-bay'));
      if (isIntersecting && dialog.open) fill(i);
      else {
        const { shelf, items } = cells[i];
        if (!shelf.childElementCount || shelf.contains(document.activeElement)) continue;
        shelf.replaceChildren();
        for (const item of items) item.mini = undefined;
      }
    }
  }, { root: paper, rootMargin: '260px 0px' }) : undefined;
  signal.addEventListener('abort', () => observer?.disconnect());

  function reveal(index: number) {
    fill(index);
    const cell = cells[index].cell;
    const { top, bottom } = cell.getBoundingClientRect();
    const bounds = paper.getBoundingClientRect();
    if (top < bounds.top || bottom > bounds.bottom) {
      paper.scrollTop += top - bounds.top - Math.max(0, (bounds.height - cell.offsetHeight) / 2);
    }
  }
  function draw(locate = false) {
    const marks = records();
    const terms = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const active = !!(terms.length || state !== 'all' || category.value);
    filtered = active;
    reset.hidden = !active;
    grid.toggleAttribute('data-filtered', active);
    hits = [];
    for (const { index, cell, caption, items, count, category: name } of cells) {
      let n = 0;
      if (index === current()) caption.setAttribute('aria-current', 'location');
      else caption.removeAttribute('aria-current');
      for (const item of items) {
        const { id, book, text } = item;
        const mark = marks.get(id);
        const value = readState(mark);
        const match = (!category.value || category.value === name) &&
          (state === 'all' || (state === 'saved' ? book.hasAttribute('data-saved') : state === 'recent' ? !!mark : state === value)) &&
          terms.every(term => text.includes(term));
        item.match = match;
        syncMini(item);
        if (match) { hits.push(item); n++; }
      }
      const captionText = active && n !== items.length ? `${n}/${items.length} 册` : `${n} 册`;
      if (count.textContent !== captionText) count.textContent = captionText;
      cell.toggleAttribute('data-dim', !n);
    }
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.wallState === state));
    const byTime = state === 'recent' || state === 'reading';
    if (byTime) hits.sort((a,b) => (marks.get(b.id)?.at ?? 0) - (marks.get(a.id)?.at ?? 0));
    label.textContent = state === 'recent' ? '最近阅读' : state === 'saved' ? '稍后读' : active ? '匹配书目' : '书目';
    status.textContent = hits.length ? (active ? `${hits.length} 册` : '') : '没有匹配的书';
    random.disabled = !hits.length;
    const last = previous();
    back.hidden = last === undefined || last === current();
    if (!back.hidden && last !== undefined) {
      back.querySelector('span')!.textContent = `返回上次 · ${pad(last)} ${bays[last].dataset.category}`;
      back.onclick = () => jump(last);
    }
    forget.hidden = !marks.size && !hasRecords();
    list.replaceChildren();
    if (!hits.length) {
      const all = document.createElement('button');
      all.type = 'button';
      all.textContent = state === 'saved' ? '抽出书后点「稍后读」加入这里。查看全部书目' : '查看全部书目';
      all.onclick = () => reset.click();
      list.append(all);
    }
    const restore = !dialog.open && lastSelection && (active || lastSelection.bay === current());
    const count = locate ? batch : Math.max(batch, restore ? lastSelection!.shown : dialog.open ? shown : 0);
    shown = 0;
    appendList(count);
    if (locate) {
      list.scrollTop = 0;
      reveal(active && hits.length ? hits[0].index : current());
    }
  }

  function appendList(limit: number) {
    if (shown >= hits.length) return;
    const marks = records();
    const fragment = document.createDocumentFragment();
    list.querySelector('[data-wall-more]')?.remove();
    const end = Math.min(hits.length, shown + limit);
    for (; shown < end; shown++) {
      const item = hits[shown];
      const { book, id, index } = item;
      const btn = document.createElement('button');
      btn.type = 'button';
      const num = document.createElement('small');
      num.textContent = pad(index);
      const name = document.createElement('span');
      name.textContent = book.title;
      btn.append(num, name);
      const mark = marks.get(id);
      if (mark) {
        const note = document.createElement('small');
        note.textContent = mark.percent === 100 ? '已读' : mark.percent + '%';
        btn.append(note);
      }
      btn.onclick = () => jump(index, book);
      btn.onfocus = btn.onmouseenter = () => {
        if (document.activeElement === btn) reveal(index);
        item.mini?.classList.add('pointed');
      };
      btn.onblur = btn.onmouseleave = () => item.mini?.classList.remove('pointed');
      fragment.append(btn);
    }
    if (shown < hits.length) {
      const more = document.createElement('button');
      more.type = 'button';
      more.dataset.wallMore = '';
      more.textContent = '继续显示 · 还剩 ' + (hits.length - shown) + ' 本';
      more.onclick = () => {
        const next = shown;
        appendList(batch);
        (list.children[next] as HTMLElement)?.focus();
      };
      fragment.append(more);
    }
    list.append(fragment);
  }
  list.addEventListener('scroll', () => {
    if (!dialog.open || document.activeElement?.hasAttribute('data-wall-more')) return;
    if (list.clientHeight && list.scrollTop + list.clientHeight >= list.scrollHeight - 100) appendList(batch);
  }, { passive: true, signal });
  function resetFilters() {
    state = 'all';
    query.value = category.value = '';
  }

  root.querySelector<HTMLButtonElement>('[data-wall-open]')!.onclick = () => {
    if (!cells.length) {
      grid.style.setProperty('--tiers', String(Math.min(3, Math.ceil(bays.length / 2))));
      cells.push(...bays.map(createCell));
      for (const { index, cell } of cells) {
        if (observer) observer.observe(cell);
        else fill(index);
      }
    }
    if (lastSelection) {
      state = lastSelection.state;
      query.value = lastSelection.query;
      category.value = lastSelection.category;
      if (category.selectedIndex < 0) category.value = '';
    }
    // 在原生对话框接管焦点前一次性写入，避免为整面书墙重复计算布局。
    draw();
    dialog.showModal();
    if (lastSelection && (!reset.hidden || lastSelection.bay === current())) {
      list.scrollTop = lastSelection.list;
      paper.scrollTop = lastSelection.shelf;
    } else {
      list.scrollTop = 0;
      reveal(current());
    }
  };
  reset.onclick = () => { resetFilters(); draw(true); query.focus({ preventScroll: true }); };
  get('[data-wall-close]').onclick = () => { remember(); dialog.close(); };
  dialog.oncancel = remember;
  dialog.onclick = e => {
    if (e.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) {
      remember();
      dialog.close();
    }
  };
  category.onchange = query.oninput = () => draw(true);
  for (const tab of tabs) tab.onclick = () => { state = tab.dataset.wallState!; draw(true); };
  query.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing || !hits.length) return;
    event.preventDefault();
    jump(hits[0].index, hits[0].book);
  };
  random.onclick = () => {
    const item = hits[Math.floor(Math.random() * hits.length)];
    if (item) jump(item.index, item.book);
  };
  forget.onclick = () => {
    if (!confirm('清除本机的全部阅读进度和上次书架位置？「稍后读」会保留。')) return;
    resetFilters();
    if (!clear()) status.textContent = '无法清除，请检查浏览器设置';
    else { draw(true); status.textContent = '已清除本机记录'; }
  };
  signal.addEventListener('abort', () => { if (dialog.open) { remember(); dialog.close(); } });
  return () => { if (dialog.open) draw(); };
}
