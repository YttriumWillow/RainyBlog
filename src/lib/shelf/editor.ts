/**
 * 书架管理界面：把书拖到别的格子、调整大小和摆法，然后提交到 GitHub。
 *
 * 页面在浏览器里重新跑一遍布局算法（和主页用的是同一份代码），
 * 所以每次改动都能立刻看到效果；保存时把编排写进 src/data/shelf-layout.json。
 */
import { escapeHtml } from './format';
import { buildShelf, TOP_GAP } from './layout';
import { renderShelfSvg } from './svg';
import type {
  BookPlacement,
  CellDef,
  DecorKind,
  PostInput,
  ShelfConfig,
  ShelfLayout,
  ShelfModel,
  ShelfStructure,
} from './types';

interface Payload {
  posts: PostInput[];
  config: ShelfConfig;
  repo: string;
  branch: string;
}

const LAYOUT_PATH = 'src/data/shelf-layout.json';
const TOKEN_KEY = 'shelf-admin-token';
const KINDS: DecorKind[] = ['plant', 'lamp', 'frame', 'stack', 'smallplant', 'clock', 'cup', 'globe', 'bookend'];
const KIND_LABEL: Record<DecorKind, string> = {
  plant: '高盆栽',
  lamp: '台灯',
  frame: '画框',
  stack: '一摞书',
  smallplant: '小盆栽',
  clock: '座钟',
  cup: '马克杯',
  globe: '地球仪',
  bookend: '书立',
};
const POSES: { value: 'upright' | 'lean' | 'flat'; label: string }[] = [
  { value: 'upright', label: '直立' },
  { value: 'lean', label: '斜靠' },
  { value: 'flat', label: '平放' },
];

const f = (n: number) => String(Math.round(n * 100) / 100);
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const pct = (n: number | undefined) => `${Math.round((n ?? 0) * 100)}%`;

const root = document.querySelector<HTMLElement>('[data-editor]');
if (root) initEditor(root);

function initEditor(root: HTMLElement) {
  const payload = JSON.parse(root.querySelector('[data-editor-payload]')!.textContent!) as Payload;
  const stage = root.querySelector<HTMLElement>('[data-stage]')!;
  const panel = root.querySelector<HTMLElement>('[data-panel]')!;
  const panelStructure = root.querySelector<HTMLElement>('[data-panel-structure]')!;
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  const statusEl = root.querySelector<HTMLElement>('[data-status]')!;
  const saveBtn = root.querySelector<HTMLButtonElement>('[data-act="save"]')!;
  const resetBtn = root.querySelector<HTMLButtonElement>('[data-act="reset"]')!;
  const tokenInput = root.querySelector<HTMLInputElement>('[data-token]')!;

  const categoryUrl = (name: string) => `/categories/${encodeURIComponent(name)}/`;

  const original = payload.config.layout ?? {};
  const originalStructure: ShelfStructure = {
    rows: structuredClone(payload.config.rows),
    niche: structuredClone(payload.config.niche),
    slants: structuredClone(payload.config.slants ?? []),
    emptyBay: structuredClone(payload.config.emptyBay),
    decor: structuredClone(payload.config.decor),
  };
  let structure: ShelfStructure = structuredClone(originalStructure);
  let layout: ShelfLayout = structuredClone(original);
  let selected: string | null = null;
  let dirty = false;
  let lastGood: ShelfModel | null = null;
  let invalid = false; // 当前结构是否不合法（不合法时不让保存，免得把构建搞挂）

  /** 用当前的结构和编排重算一遍书架；结构不合法时保留上一版并提示 */
  function build(): ShelfModel {
    try {
      lastGood = buildShelf(payload.posts, { ...payload.config, ...structure, layout }, { categoryUrl });
      invalid = false;
      return lastGood;
    } catch (error) {
      invalid = true;
      setStatus(`书架结构不合法：${(error as Error).message}`, 'warn');
      return lastGood ?? buildShelf(payload.posts, payload.config, { categoryUrl });
    }
  }

  let model = build();

  const findBook = (id: string) =>
    model.compartments.flatMap((c) => c.books).find((b) => b.id === id) ?? null;
  const findCell = (id: string) =>
    model.compartments.find((c) => c.books.some((b) => b.id === id)) ?? null;

  /**
   * 把"算出来的"摆法落成明确的编排：每一格有哪些书、什么顺序，
   * 每本书多高、多厚、怎么摆。这样界面上看到的和保存下去的是同一份。
   */
  function capture(m: ShelfModel): ShelfLayout {
    const cells: Record<string, string[]> = {};
    const books: Record<string, BookPlacement> = {};
    for (const c of m.compartments) {
      if (!c.category) continue;
      cells[c.id] = c.books.map((b) => b.id);
      const maxH = c.h - TOP_GAP;
      for (const b of c.books) {
        const flat = b.kind === 'flat';
        books[b.id] = {
          height: round3((flat ? b.w : b.h) / maxH),
          thickness: round3(flat ? b.h : b.w),
          pose: b.kind,
          band: b.band,
        };
      }
    }
    return { cells, books };
  }

  function setStatus(text?: string, kind?: 'ok' | 'warn') {
    if (text) {
      statusEl.textContent = text;
      statusEl.dataset.kind = kind ?? '';
      return;
    }
    statusEl.textContent = dirty ? '有未保存的改动' : '和线上一致';
    statusEl.dataset.kind = dirty ? 'warn' : '';
  }

  function touch() {
    dirty = true;
    setStatus();
  }

  /** 结构改了之后：编排里指向已删除格子的部分清掉，失效的斜隔板也去掉 */
  function prune() {
    const cells = (layout.cells ??= {});
    const ids = new Set(structure.rows.flatMap((r) => r.cells).map((c) => c.id));
    for (const key of Object.keys(cells)) if (!ids.has(key)) delete cells[key];
    structure.slants = structure.slants.filter((s) =>
      structure.rows[s.row]?.cells.some((c) => c.id === s.after),
    );
  }

  function renderStage() {
    model = build();
    const targets = model.compartments
      .filter((c) => c.category)
      .map(
        (c) =>
          `<rect class="editor__cell" data-cell="${c.id}" x="${f(c.x)}" y="${f(-(c.y + c.h))}"` +
          ` width="${f(c.w)}" height="${f(c.h)}"/>`,
      )
      .join('');
    stage.innerHTML = renderShelfSvg(model).replace(
      '<g class="shelf__boards">',
      `${targets}<g class="shelf__boards">`,
    );
    for (const el of stage.querySelectorAll<SVGAElement>('.shelf-book')) {
      el.toggleAttribute('data-active', el.dataset.book === selected);
    }
  }

  function renderPanel() {
    const book = selected ? findBook(selected) : null;
    if (!book || !selected) {
      panel.innerHTML =
        '<p class="editor__empty">点一本书来调整它。<br />把它拖到另一本书上可以交换位置，' +
        '拖到格子的空处可以搬过去。</p>';
      return;
    }
    const cell = findCell(selected)!;
    const look = layout.books?.[selected] ?? {};
    const cellOptions = model.compartments
      .filter((c) => c.category)
      .map(
        (c) =>
          `<option value="${c.id}"${c.id === cell.id ? ' selected' : ''}>${escapeHtml(c.label)}</option>`,
      )
      .join('');
    const poseOptions = POSES.map(
      (p) => `<option value="${p.value}"${p.value === look.pose ? ' selected' : ''}>${p.label}</option>`,
    ).join('');
    panel.innerHTML = `
      <h2 class="editor__title">${escapeHtml(book.title)}</h2>
      <p class="editor__meta">${escapeHtml(book.category)} · ${book.words} 字</p>
      <label class="editor__field">
        <span>所在格子</span>
        <select data-field="cell">${cellOptions}</select>
      </label>
      <label class="editor__field">
        <span>高度 <output data-out="height">${pct(look.height)}</output></span>
        <input type="range" data-field="height" min="0.3" max="1" step="0.01" value="${look.height ?? 0.8}" />
      </label>
      <label class="editor__field">
        <span>厚度 <output data-out="thickness">${(look.thickness ?? 2).toFixed(1)}</output></span>
        <input type="range" data-field="thickness" min="0.6" max="5" step="0.1" value="${look.thickness ?? 2}" />
      </label>
      <label class="editor__field">
        <span>摆法</span>
        <select data-field="pose">${poseOptions}</select>
      </label>
      <label class="editor__check">
        <input type="checkbox" data-field="band"${look.band ? ' checked' : ''} />
        <span>书脊上画两道装饰线</span>
      </label>
      <a class="editor__link" href="${escapeHtml(book.url)}">打开这篇文章 →</a>
    `;
  }

  /** 把一本书搬到某一格的最后 */
  function moveTo(id: string, cell: string) {
    const cells = (layout.cells ??= {});
    for (const key of Object.keys(cells)) cells[key] = cells[key].filter((b) => b !== id);
    (cells[cell] ??= []).push(id);
  }

  /** 两本书交换位置（同一格内换顺序，或跨格对调） */
  function swap(a: string, b: string) {
    const cells = (layout.cells ??= {});
    const find = (id: string) => {
      for (const [cell, ids] of Object.entries(cells)) {
        const i = ids.indexOf(id);
        if (i >= 0) return { cell, i };
      }
      return null;
    };
    const pa = find(a);
    const pb = find(b);
    if (!pa || !pb) return;
    cells[pa.cell][pa.i] = b;
    cells[pb.cell][pb.i] = a;
  }

  function hitTest(x: number, y: number): { book?: string; cell?: string } | null {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const book = el.closest<SVGAElement>('.shelf-book')?.dataset.book;
    const cell = el.closest('[data-cell]')?.getAttribute('data-cell') ?? undefined;
    return book || cell ? { book, cell } : null;
  }

  function markTarget(t: { book?: string; cell?: string } | null) {
    for (const el of stage.querySelectorAll('[data-over]')) el.removeAttribute('data-over');
    if (!t) return;
    if (t.book) stage.querySelector(`[data-book="${t.book}"]`)?.setAttribute('data-over', '');
    else if (t.cell) stage.querySelector(`[data-cell="${t.cell}"]`)?.setAttribute('data-over', '');
  }

  // ---------- 拖书 ----------

  let drag: { id: string; x: number; y: number; moved: boolean; ghost: HTMLElement | null } | null = null;

  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const el = (e.target as Element).closest<SVGAElement>('.shelf-book');
    if (!el) {
      // 按在空处：取消选中。
      // （不能靠 click 事件：指针捕获之后 click 的目标会变成舞台本身，书就白点了）
      if (selected) {
        selected = null;
        renderStage();
        renderPanel();
      }
      return;
    }
    e.preventDefault();
    const id = el.dataset.book!;
    drag = { id, x: e.clientX, y: e.clientY, moved: false, ghost: null };
    stage.setPointerCapture(e.pointerId);
    // 一按下就选中：右侧面板立刻出现，不用等松手（手抖一点也不会被当成拖拽）
    selected = id;
    renderStage();
    renderPanel();
  });

  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8) {
      drag.moved = true;
      const ghost = document.createElement('div');
      ghost.className = 'editor__ghost';
      ghost.textContent = findBook(drag.id)?.title ?? '';
      document.body.appendChild(ghost);
      drag.ghost = ghost;
      stage.querySelector(`[data-book="${drag.id}"]`)?.setAttribute('data-dragging', '');
    }
    if (drag.moved && drag.ghost) {
      drag.ghost.style.left = `${e.clientX}px`;
      drag.ghost.style.top = `${e.clientY}px`;
      markTarget(hitTest(e.clientX, e.clientY));
    }
  });

  const endDrag = (e: PointerEvent, cancelled: boolean) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.ghost?.remove();
    stage.querySelector('[data-dragging]')?.removeAttribute('data-dragging');
    markTarget(null);
    if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    if (cancelled) return;
    if (!d.moved) return; // 只是点了一下：按下时已经选中了
    const target = hitTest(e.clientX, e.clientY);
    const here = findCell(d.id)?.id;
    let changed = false;
    if (target?.book && target.book !== d.id) {
      swap(d.id, target.book);
      changed = true;
    } else if (target?.cell && target.cell !== here) {
      moveTo(d.id, target.cell);
      changed = true;
    }
    if (!changed) return; // 拖回原处：当作没动
    touch();
    renderStage();
    renderPanel();
  };

  stage.addEventListener('pointerup', (e) => endDrag(e, false));
  stage.addEventListener('pointercancel', (e) => endDrag(e, true));

  // 书是链接，但在管理界面里只用来选中
  stage.addEventListener('click', (e) => e.preventDefault());

  // ---------- 右侧面板 ----------

  panel.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const field = el.dataset.field;
    if (!field || !selected) return;
    const look = ((layout.books ??= {})[selected] ??= {});
    if (field === 'cell') {
      moveTo(selected, el.value);
      touch();
      renderStage();
      renderPanel();
      return;
    }
    if (field === 'height') {
      look.height = Number(el.value);
      panel.querySelector('[data-out="height"]')!.textContent = pct(look.height);
    } else if (field === 'thickness') {
      look.thickness = Number(el.value);
      panel.querySelector('[data-out="thickness"]')!.textContent = look.thickness.toFixed(1);
    } else if (field === 'pose') {
      look.pose = el.value as BookPlacement['pose'];
    } else if (field === 'band') {
      look.band = (el as HTMLInputElement).checked;
    }
    touch();
    renderStage(); // 面板不动，否则滑块会被重建、拖不动
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && selected) {
      selected = null;
      renderStage();
      renderPanel();
    }
  });

  // ---------- 书架结构：行、格子、摆件 ----------

  type Bag = Record<string, unknown>;
  const getPath = (path: string) =>
    path.split('.').reduce<Bag>((o, k) => o[k] as Bag, structure as unknown as Bag);
  const setPath = (path: string, value: unknown) => {
    const keys = path.split('.');
    const last = keys.pop()!;
    const target = keys.reduce<Bag>((o, k) => o[k] as Bag, structure as unknown as Bag);
    target[last] = value;
  };

  function uniqueId() {
    const ids = new Set(structure.rows.flatMap((r) => r.cells).map((c) => c.id));
    let n = ids.size + 1;
    while (ids.has(`cell-${n}`)) n++;
    return `cell-${n}`;
  }

  const kindOptions = (current: string | undefined) =>
    KINDS.map((k) => `<option value="${k}"${k === current ? ' selected' : ''}>${KIND_LABEL[k]}</option>`).join('');

  function renderStructure() {
    const cats = [
      ...new Set(structure.rows.flatMap((r) => r.cells).map((c) => c.category).filter(Boolean)),
    ] as string[];
    const catList = `<datalist id="editor-cats">${cats
      .map((c) => `<option value="${escapeHtml(c)}"></option>`)
      .join('')}</datalist>`;

    const rowsHtml = structure.rows
      .map((row, ri) => {
        const cellsHtml = row.cells
          .map((cell, ci) => {
            const base = `rows.${ri}.cells.${ci}`;
            const isDecor = !!cell.decor;
            return `
              <div class="editor__card">
                <div class="editor__cardhead">
                  <select data-path="${base}.kind" data-rerender>
                    <option value="category"${isDecor ? '' : ' selected'}>放一个分类的文章</option>
                    <option value="decor"${isDecor ? ' selected' : ''}>固定摆件</option>
                  </select>
                  <button type="button" data-act="del-cell" data-row="${ri}" data-cell="${ci}">删除</button>
                </div>
                ${
                  isDecor
                    ? `<label class="editor__field"><span>摆件</span><select data-path="${base}.decor">${kindOptions(cell.decor)}</select></label>`
                    : `<label class="editor__field"><span>分类</span><input type="text" list="editor-cats" data-path="${base}.category" value="${escapeHtml(cell.category ?? '')}" /></label>
                       <label class="editor__check"><input type="checkbox" data-path="${base}.fallback" data-rerender${cell.fallback ? ' checked' : ''} /><span>没有对应格子的分类都归到这一格</span></label>`
                }
                <div class="editor__field editor__field--row">
                  <span>宽度</span>
                  <input type="number" data-path="${base}.min" value="${cell.min}" min="4" max="80" step="1" />
                  <span>到</span>
                  <input type="number" data-path="${base}.max" value="${cell.max}" min="4" max="120" step="1" />
                </div>
              </div>`;
          })
          .join('');
        return `
          <section class="editor__rowcard">
            <header>
              <h3>第 ${ri + 1} 行</h3>
              <label>高 <input type="number" data-path="rows.${ri}.h" value="${row.h}" min="8" max="40" step="0.5" /></label>
              <button type="button" data-act="del-row" data-row="${ri}">删除这一行</button>
            </header>
            ${cellsHtml}
            <button type="button" data-act="add-cell" data-row="${ri}">加一格</button>
          </section>`;
      })
      .join('');

    const slantsHtml = structure.slants
      .map((s, si) => {
        const rowCells = structure.rows[s.row]?.cells ?? [];
        return `
          <div class="editor__card editor__card--inline">
            <select data-path="slants.${si}.row" data-rerender>${structure.rows
              .map((_, i) => `<option value="${i}"${i === s.row ? ' selected' : ''}>第 ${i + 1} 行</option>`)
              .join('')}</select>
            <select data-path="slants.${si}.after" data-rerender>${rowCells
              .map(
                (c) =>
                  `<option value="${c.id}"${c.id === s.after ? ' selected' : ''}>${escapeHtml(c.category ?? KIND_LABEL[c.decor!] ?? c.id)}</option>`,
              )
              .join('')}</select>
            <label>宽 <input type="number" data-path="slants.${si}.w" value="${s.w}" min="2" max="20" step="0.5" /></label>
            <button type="button" data-act="del-slant" data-index="${si}">删除</button>
          </div>`;
      })
      .join('');

    const fillersHtml = structure.decor.fillers
      .map(
        (f, fi) => `
          <div class="editor__card editor__card--inline">
            <select data-path="decor.fillers.${fi}.kind">${kindOptions(f.kind)}</select>
            <label>宽 <input type="number" data-path="decor.fillers.${fi}.width" value="${f.width}" min="2" max="16" step="0.5" /></label>
            <label>最多 <input type="number" data-path="decor.fillers.${fi}.max" value="${f.max}" min="0" max="12" step="1" /></label>
            <button type="button" data-act="del-filler" data-index="${fi}">删除</button>
          </div>`,
      )
      .join('');

    const idleHtml = KINDS.map(
      (k) => `
        <label class="editor__check editor__check--inline">
          <input type="checkbox" data-act="idle-kind" data-kind="${k}"${structure.decor.idle.kinds.includes(k) ? ' checked' : ''} />
          <span>${KIND_LABEL[k]}</span>
        </label>`,
    ).join('');

    panelStructure.innerHTML = `
      ${catList}
      <h2 class="editor__title">行与格子</h2>
      <p class="editor__meta">从上往下写。格子的宽度由文章数量决定，在最小值和最大值之间。</p>
      ${rowsHtml}
      <button type="button" data-act="add-row">加一行</button>

      <h2 class="editor__title">右侧通高的一格</h2>
      <div class="editor__card editor__card--inline">
        <label>宽 <input type="number" data-path="niche.w" value="${structure.niche.w}" min="8" max="40" step="1" /></label>
        <select data-path="niche.decor">${kindOptions(structure.niche.decor)}</select>
      </div>

      <h2 class="editor__title">斜隔板</h2>
      ${slantsHtml || '<p class="editor__meta">现在没有斜隔板。</p>'}
      <button type="button" data-act="add-slant">加一条斜隔板</button>

      <h2 class="editor__title">小物件</h2>
      <p class="editor__meta">内容格子里书摆完之后，留白处会摆的小物件：</p>
      ${fillersHtml}
      <button type="button" data-act="add-filler">加一个小物件</button>
      <p class="editor__meta">两侧空架子上随机摆的小物件，以及每个空格子摆一件的概率：</p>
      <div class="editor__checks">${idleHtml}</div>
      <label class="editor__field">
        <span>概率 <output data-out="chance">${Math.round(structure.decor.idle.chance * 100)}%</output></span>
        <input type="range" data-path="decor.idle.chance" min="0" max="1" step="0.05" value="${structure.decor.idle.chance}" />
      </label>

      <h2 class="editor__title">两侧的空架子</h2>
      <div class="editor__card editor__card--inline">
        <label>每格宽 <input type="number" data-path="emptyBay.width" value="${structure.emptyBay.width}" min="12" max="60" step="1" /></label>
        <label>每侧几格 <input type="number" data-path="emptyBay.count" value="${structure.emptyBay.count}" min="1" max="12" step="1" /></label>
      </div>
    `;
  }

  panelStructure.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const path = el.dataset.path;
    if (el.dataset.act === 'idle-kind') {
      const k = el.dataset.kind as DecorKind;
      const kinds = structure.decor.idle.kinds;
      const i = kinds.indexOf(k);
      if ((el as HTMLInputElement).checked && i < 0) kinds.push(k);
      if (!(el as HTMLInputElement).checked && i >= 0) kinds.splice(i, 1);
    } else if (path) {
      const value =
        el.type === 'checkbox'
          ? (el as HTMLInputElement).checked
          : el.type === 'number' || el.type === 'range'
            ? Number(el.value)
            : el.value;
      if (path.endsWith('.kind')) {
        // 格子要么放分类的文章，要么固定摆一件东西
        const cell = getPath(path.slice(0, -'.kind'.length)) as unknown as CellDef;
        if (value === 'decor') {
          delete cell.category;
          delete cell.fallback;
          cell.decor = 'cup';
        } else {
          delete cell.decor;
          cell.category = '新分类';
        }
      } else if (path.endsWith('.fallback')) {
        // 兜底格只能有一个
        if (value) for (const r of structure.rows) for (const c of r.cells) delete c.fallback;
        setPath(path, value);
      } else {
        setPath(path, value);
      }
      const out = el.parentElement?.querySelector('output');
      if (out) out.textContent = `${Math.round(Number(el.value) * 100)}%`;
    } else {
      return;
    }
    prune();
    touch();
    renderStage();
    if (el.dataset.rerender !== undefined) renderStructure();
  });

  panelStructure.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const ri = Number(btn.dataset.row);
    const ci = Number(btn.dataset.cell);
    const index = Number(btn.dataset.index);
    if (act === 'add-row') {
      structure.rows.push({ h: 18, cells: [{ id: uniqueId(), category: '新分类', min: 16, max: 32 }] });
    } else if (act === 'del-row') {
      structure.rows.splice(ri, 1);
    } else if (act === 'add-cell') {
      structure.rows[ri]?.cells.push({ id: uniqueId(), category: '新分类', min: 16, max: 32 });
    } else if (act === 'del-cell') {
      structure.rows[ri]?.cells.splice(ci, 1);
    } else if (act === 'add-slant') {
      structure.slants.push({ row: 0, after: structure.rows[0]?.cells[0]?.id ?? '', w: 6.8 });
    } else if (act === 'del-slant') {
      structure.slants.splice(index, 1);
    } else if (act === 'add-filler') {
      structure.decor.fillers.push({ kind: 'cup', width: 4.6, max: 1 });
    } else if (act === 'del-filler') {
      structure.decor.fillers.splice(index, 1);
    } else {
      return;
    }
    prune();
    touch();
    renderStructure();
    renderStage();
  });

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const which = tab.dataset.tab;
      for (const t of tabs) t.setAttribute('aria-selected', String(t === tab));
      panel.hidden = which !== 'books';
      panelStructure.hidden = which !== 'structure';
      if (which === 'structure') renderStructure();
    });
  }

  // ---------- 保存 / 还原 ----------

  resetBtn.addEventListener('click', () => {
    structure = structuredClone(originalStructure);
    layout = structuredClone(original);
    model = build();
    layout = capture(model);
    selected = null;
    dirty = false;
    setStatus();
    renderStage();
    renderPanel();
    renderStructure();
  });

  saveBtn.addEventListener('click', async () => {
    if (invalid) {
      setStatus('书架结构还不合法，先修好再保存（现在保存会把线上构建搞挂）', 'warn');
      return;
    }
    const token = tokenInput.value.trim() || localStorage.getItem(TOKEN_KEY) || '';
    if (!token) {
      setStatus('先在下面填入 GitHub 令牌', 'warn');
      tokenInput.focus();
      return;
    }
    localStorage.setItem(TOKEN_KEY, token);
    saveBtn.disabled = true;
    setStatus('正在提交到 GitHub…');
    try {
      const api = `https://api.github.com/repos/${payload.repo}/contents/${LAYOUT_PATH}`;
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
      };
      const cur = await fetch(`${api}?ref=${encodeURIComponent(payload.branch)}`, { headers });
      const sha = cur.ok ? ((await cur.json()) as { sha: string }).sha : undefined;
      const text = `${JSON.stringify({ structure, cells: layout.cells, books: layout.books }, null, 2)}\n`;
      const bytes = new TextEncoder().encode(text);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      const res = await fetch(api, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: '书架编排：调整书的摆放',
          content: btoa(bin),
          branch: payload.branch,
          ...(sha ? { sha } : {}),
        }),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(`${res.status} ${detail?.message ?? res.statusText}`);
      }
      dirty = false;
      setStatus('已提交到 GitHub，约一分钟后线上更新', 'ok');
    } catch (error) {
      setStatus(`提交失败：${(error as Error).message}`, 'warn');
    } finally {
      saveBtn.disabled = false;
    }
  });

  // ---------- 启动 ----------

  tokenInput.value = localStorage.getItem(TOKEN_KEY) ?? '';
  layout = capture(model);
  setStatus();
  renderStage();
  renderPanel();
  renderStructure();
}
