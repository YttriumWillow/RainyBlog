import { readState, type ReadingMark } from '../reading-log';
import { position } from './path';

type Book = HTMLAnchorElement;
// 只在当前标签页的站内切页期间保留筛选。关闭页面不会把查询词写进浏览器存储。
let lastSelection: { query: string; category: string; state: string; bay: number; shelf: number; list: number } | undefined;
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
      bay: current(), shelf: paper.scrollTop, list: list.scrollTop,
    };
  }

  function jump(index: number, book?: Book) {
    remember();
    dialog.close();
    go(index, book);
  }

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
    // 首次展开才生成缩略陈列。只留书脊、书立和摆件，不加载第二份封面或头图。
    const shelf = bay.querySelector<HTMLElement>('.flat-shelf')!.cloneNode(true) as HTMLElement;
    const books = Array.from(bay.querySelectorAll<Book>('[data-book]'));
    const items = Array.from(shelf.querySelectorAll<Book>('[data-book]'), (mini, i) => {
      const book = books[i];
      const id = book.dataset.book!;
      const text = [book.title, book.dataset.keywords].join(' ').toLowerCase();
      mini.querySelector('template')?.remove();
      mini.removeAttribute('aria-expanded');
      mini.removeAttribute('data-book');
      mini.removeAttribute('data-keywords');
      mini.classList.remove('shelf-book');
      mini.tabIndex = 0;
      mini.dataset.wallBook = id;
      mini.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        event.stopPropagation();
        jump(index, book);
      };
      return { id, index, mini, book, text };
    });
    cell.onclick = e => {
      if (!(e.target as Element).closest('[data-wall-book]')) jump(index);
    };
    cell.append(caption, shelf);
    tier.append(cell);
    return { index, cell, caption, category, count, items };
  }

  type Cell = ReturnType<typeof createCell>;
  const cells: Cell[] = [];
  let hits: Cell['items'] = [];
  function reveal(index: number) {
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
    reset.hidden = !active;
    grid.toggleAttribute('data-filtered', active);
    hits = [];
    for (const { index, cell, caption, items, count, category: name } of cells) {
      let n = 0;
      if (index === current()) caption.setAttribute('aria-current', 'location');
      else caption.removeAttribute('aria-current');
      for (const item of items) {
        const { id, mini, book, text } = item;
        const mark = marks.get(id);
        const value = readState(mark);
        mini.classList.remove('pointed');
        if (mini.dataset.readState !== value || mini.ariaLabel !== book.ariaLabel) {
          mini.dataset.readState = value;
          mini.href = book.href;
          mini.ariaLabel = book.ariaLabel ?? book.title;
        }
        const saved = book.hasAttribute('data-saved');
        mini.toggleAttribute('data-saved', saved);
        mini.toggleAttribute('data-revised', book.hasAttribute('data-revised'));
        const match = (!category.value || category.value === name) &&
          (state === 'all' || (state === 'saved' ? saved : state === 'recent' ? !!mark : state === value)) &&
          terms.every(term => text.includes(term));
        mini.toggleAttribute('data-hit', match && active);
        if (match !== (mini.tabIndex === 0)) mini.tabIndex = match ? 0 : -1;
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
    for (const { book, mini, id, index } of hits) {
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
        mini.classList.add('pointed');
        if (document.activeElement === btn) reveal(index);
      };
      btn.onblur = btn.onmouseleave = () => mini.classList.remove('pointed');
      list.append(btn);
    }
    if (locate) {
      list.scrollTop = 0;
      reveal(active && hits.length ? hits[0].index : current());
    }
  }
  function resetFilters() {
    state = 'all';
    query.value = category.value = '';
  }

  root.querySelector<HTMLButtonElement>('[data-wall-open]')!.onclick = () => {
    if (!cells.length) {
      grid.style.setProperty('--tiers', String(Math.min(3, Math.ceil(bays.length / 2))));
      cells.push(...bays.map(createCell));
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
