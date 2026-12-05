/**
 * 书架的客户端逻辑：信息卡、选中、3D / 2D 切换、平移浏览。
 *
 * - 有 WebGL 时，3D 和 2D 是同一个场景的两种视角，切换时相机平滑过渡；
 * - 没有 WebGL 时，页面就是一张静态的 2D 线稿（书是真实的链接）。
 */
import { escapeHtml, readingMinutes } from './format';
import type { Anchor, PanDir, Shelf3D } from './scene';
import type { BookModel, ShelfModel } from './types';

type View = '2d' | '3d';
type Engine = 'none' | 'webgl' | 'svg';

const VIEW_KEY = 'shelf-view';

const HINTS: Record<View | 'svg', string> = {
  '3d': '拖动平移 · 松手自动对准格子 · 方向键逐格 · 点一本书把它抽出来',
  '2d': '拖动平移 · 松手自动对准格子 · 方向键逐格 · 点一本书查看',
  svg: '点一本书，查看内容',
};

const root = document.querySelector<HTMLElement>('[data-shelf]');
if (root) initShelf(root);

function initShelf(root: HTMLElement) {
  const stage = root.querySelector<HTMLElement>('.shelf__stage')!;
  const flat = root.querySelector<HTMLElement>('.shelf__flat')!;
  const svgWrap = root.querySelector<HTMLElement>('.shelf__svg')!;
  const labels = root.querySelector<HTMLElement>('.shelf__labels')!;
  const canvas = root.querySelector<HTMLCanvasElement>('.shelf__canvas')!;
  const card = root.querySelector<HTMLElement>('.shelf__card')!;
  const hint = root.querySelector<HTMLElement>('.shelf__hint')!;
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('[data-view-btn]')];
  const pads = [...root.querySelectorAll<HTMLButtonElement>('[data-pan]')];
  const padsEl = root.querySelector<HTMLElement>('.shelf__pads')!;
  const model = JSON.parse(root.querySelector('[data-shelf-model]')!.textContent!) as ShelfModel;
  const books = new Map<string, BookModel>(
    model.compartments.flatMap((c) => c.books).map((b) => [b.id, b]),
  );

  let view: View = '2d';
  let engine: Engine = 'none';
  let pinned: string | null = null;
  let hovered: string | null = null;
  let anchor: Anchor | null = null;
  let scene: Shelf3D | null = null;
  let sceneFailed = false;
  let mountedBefore = false;
  let skipPerfCheck = false;

  // ---------- 信息卡 ----------

  function renderCard(id: string, isPinned: boolean) {
    const book = books.get(id);
    if (!book) return;
    const minutes = readingMinutes(book.words);
    const parts = [
      `<p class="shelf__card-title">${escapeHtml(book.title)}</p>`,
      `<p class="shelf__card-meta">${book.date.slice(0, 10)} · ${escapeHtml(book.category)} · ${book.words} 字 · 约 ${minutes} 分钟</p>`,
    ];
    if (isPinned) {
      if (book.description) {
        parts.push(`<p class="shelf__card-desc">${escapeHtml(book.description)}</p>`);
      }
      if (book.tags.length > 0) {
        parts.push(
          `<div class="shelf__card-tags">${book.tags.map((t) => `<span>${escapeHtml(t)}</span>`).join('')}</div>`,
        );
      }
      parts.push(
        `<a class="shelf__card-link" href="${escapeHtml(book.url)}">阅读全文` +
          `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>`,
      );
    }
    card.innerHTML = parts.join('');
    card.setAttribute('data-open', '');
    card.toggleAttribute('data-pinned', isPinned);
  }

  function placeCard(a: Anchor) {
    const stageRect = stage.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const gap = 14;
    let x = a.x + gap;
    if (x + cardRect.width > stageRect.width) x = a.x - gap - cardRect.width;
    x = Math.max(0, Math.min(x, stageRect.width - cardRect.width));
    let y = a.y - cardRect.height / 2;
    y = Math.max(0, Math.min(y, stageRect.height - cardRect.height));
    card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  function hideCard() {
    card.removeAttribute('data-open');
    card.removeAttribute('data-pinned');
  }

  function show(id: string, isPinned: boolean, a: Anchor) {
    renderCard(id, isPinned);
    placeCard(a);
  }

  function anchorOf2D(el: Element): Anchor {
    const stageRect = stage.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    return {
      x: rect.right - stageRect.left,
      y: rect.top + rect.height / 2 - stageRect.top,
    };
  }

  const bookEl = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<SVGAElement>('.shelf-book') : null;

  // ---------- 选中 ----------

  function setPinned(id: string | null, a?: Anchor) {
    pinned = id;
    scene?.select(id);
    for (const el of svgWrap.querySelectorAll<HTMLElement>('.shelf-book')) {
      el.toggleAttribute('data-active', el.dataset.book === id);
    }
    if (id) {
      if (a) anchor = a;
      show(id, true, anchor ?? { x: 0, y: 0 });
    } else if (hovered && anchor) {
      show(hovered, false, anchor);
    } else {
      hideCard();
    }
  }

  // ---------- 静态 2D 线稿的交互（没有 WebGL 时用） ----------

  svgWrap.addEventListener('pointerover', (event) => {
    const el = bookEl(event.target);
    if (!el || el.dataset.book === pinned) return;
    hovered = el.dataset.book ?? null;
    anchor = anchorOf2D(el);
    if (hovered) show(hovered, false, anchor);
  });

  svgWrap.addEventListener('pointerout', (event) => {
    const el = bookEl(event.target);
    if (!el) return;
    hovered = null;
    if (pinned) {
      const pinnedEl = svgWrap.querySelector(`[data-book="${pinned}"]`);
      if (pinnedEl) {
        anchor = anchorOf2D(pinnedEl);
        show(pinned, true, anchor);
      }
    } else {
      hideCard();
    }
  });

  svgWrap.addEventListener('click', (event) => {
    const el = bookEl(event.target);
    if (!el || event.detail === 0) return; // 键盘触发的点击交给链接自己处理
    event.preventDefault();
    const id = el.dataset.book!;
    if (pinned === id) {
      window.location.href = el.getAttribute('href')!;
      return;
    }
    setPinned(id, anchorOf2D(el));
  });

  svgWrap.addEventListener('focusin', (event) => {
    const el = bookEl(event.target);
    if (!el) return;
    if (!el.matches(':focus-visible')) return;
    const id = el.dataset.book!;
    if (pinned !== id) {
      anchor = anchorOf2D(el);
      show(id, false, anchor);
    }
  });

  svgWrap.addEventListener('focusout', () => {
    if (!pinned) hideCard();
  });

  // ---------- WebGL 场景的回调 ----------

  function onHover3D(id: string | null) {
    hovered = id;
    if (pinned) return;
    if (id) show(id, false, anchor ?? { x: 0, y: 0 });
    else hideCard();
  }

  function onAnchor3D(a: Anchor | null) {
    if (!a) return;
    anchor = a;
    if (card.hasAttribute('data-open')) placeCard(a);
  }

  function onSelect3D(id: string | null) {
    if (!id) {
      setPinned(null);
      return;
    }
    // 第二次点击直接进入文章
    if (pinned === id) {
      const book = books.get(id);
      if (book) window.location.href = book.url;
      return;
    }
    setPinned(id);
  }

  // ---------- 视图 ----------

  function paint() {
    root.dataset.engine = engine;
    stage.dataset.view = view;
    hint.textContent = HINTS[engine === 'webgl' ? view : 'svg'];
    for (const btn of buttons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.viewBtn === view));
      if (btn.dataset.viewBtn === '3d') {
        btn.disabled = sceneFailed;
        btn.title = sceneFailed ? '当前设备无法使用 3D 视图' : '';
      }
    }
  }

  function remember() {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {}
  }

  /** 挂上 WebGL 场景；成功后 3D 和 2D 都由它渲染 */
  async function mountWebGL() {
    if (scene || sceneFailed) return;
    try {
      stage.setAttribute('data-loading', '');
      canvas.hidden = false;
      const { mountShelf3D } = await import('./scene');
      scene = await mountShelf3D({
        stage,
        canvas,
        model,
        intro: !mountedBefore,
        perfCheck: !skipPerfCheck,
        onHover: onHover3D,
        onSelect: onSelect3D,
        onAnchor: onAnchor3D,
        onContextLost: () => {
          sceneFailed = true;
          dropWebGL();
        },
        onSlow: () => {
          skipPerfCheck = true;
          dropWebGL();
        },
      });
      mountedBefore = true;
      // 标签交给场景定位（按像素），所以要挪到舞台下面
      stage.insertBefore(labels, canvas);
      engine = 'webgl';
      scene.select(pinned);
      scene.setView(view);
    } catch (error) {
      console.warn('[shelf] WebGL 不可用，使用静态 2D 线稿：', error);
      sceneFailed = true;
      dropWebGL();
    } finally {
      stage.removeAttribute('data-loading');
    }
    paint();
  }

  /** 退回静态 2D 线稿 */
  function dropWebGL() {
    scene?.destroy();
    scene = null;
    canvas.hidden = true;
    flat.appendChild(labels);
    engine = 'svg';
    view = '2d';
    paint();
  }

  function setView(next: View, persist = true) {
    view = next;
    if (engine === 'webgl') {
      scene?.setView(next); // 相机从倾斜转正（或反过来）
    } else if (next === '3d') {
      void mountWebGL();
    }
    paint();
    if (persist) remember();
  }

  for (const btn of buttons) {
    btn.addEventListener('click', () => setView(btn.dataset.viewBtn as View));
  }

  for (const pad of pads) {
    pad.addEventListener('click', () => {
      const dir = pad.dataset.pan;
      if (dir === 'home') scene?.center();
      else scene?.step(dir as PanDir);
    });
  }

  // 方向按钮只是辅助：鼠标靠近右下角才出现，浏览以拖动为主
  const PAD_REACH = 120; // 鼠标离按钮组多近时显示（像素）
  function updatePads(e: PointerEvent) {
    if (e.pointerType !== 'mouse') {
      stage.dataset.pads = ''; // 触屏没有悬停：常驻
      return;
    }
    const r = padsEl.getBoundingClientRect();
    const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
    const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
    if (Math.hypot(dx, dy) < PAD_REACH) stage.dataset.pads = '';
    else delete stage.dataset.pads;
  }
  stage.addEventListener('pointermove', updatePads);
  stage.addEventListener('pointerdown', updatePads);
  stage.addEventListener('pointerleave', () => delete stage.dataset.pads);
  // 触屏没有悬停：方向按钮一开始就显示
  if (window.matchMedia('(hover: none)').matches) stage.dataset.pads = '';

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (pinned) setPinned(null);
      return;
    }
    if (!scene || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    ) {
      return;
    }
    const dirs: Record<string, PanDir> = {
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ArrowUp: 'up',
      ArrowDown: 'down',
    };
    if (dirs[event.key]) {
      event.preventDefault();
      scene.step(dirs[event.key]);
    } else if (event.key === 'Home') {
      event.preventDefault();
      scene.center();
    }
  });

  window.addEventListener('themechange', () => scene?.setTheme());

  document.addEventListener('pointerdown', (event) => {
    if (!pinned) return;
    const target = event.target;
    if (target instanceof Node && (card.contains(target) || svgWrap.contains(target))) return;
    if (target === canvas) return; // 场景自己处理点击
    setPinned(null);
  });

  // ---------- 启动 ----------

  const params = new URLSearchParams(window.location.search);
  const forced = params.get('view');
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(VIEW_KEY);
  } catch {}
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  view =
    forced === '2d' || forced === '3d'
      ? forced
      : saved === '2d' || saved === '3d'
        ? saved
        : reduced
          ? '2d'
          : '3d';

  paint();
  void mountWebGL();
}
