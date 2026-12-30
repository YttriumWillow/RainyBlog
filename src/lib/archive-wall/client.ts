import { position, spring, TIER_HEIGHT } from './path';
import { adjacentBay, bayUnderCamera, betweenCameras, cameraOnPath, dragStep, flatWindow, travelDuration, type ShelfCamera } from './navigation';
import { onPage } from '../page';
import { isReadingKey, isSavedKey, localReading, readLabel, readState } from '../reading-log';
import { recentBook, shelfPreferences } from './shelf-preferences';
import { mountOverview } from './overview';
import { volumeCard } from './volume';
import { navigate } from 'astro:transitions/client';
import { loadScene, prefersDepth, sceneCache } from './startup';
import type { SceneModel } from './library';
import type { mountScene } from './scene3d';

type ShelfScene = ReturnType<typeof mountScene>;
const cache = sceneCache<ShelfScene>();
onPage('[data-archive-wall]', mountShelf);
window.addEventListener('pagehide', cache.clear);

function mountShelf(root: HTMLElement, signal: AbortSignal) {
  const key = root.querySelector('[data-shelf-model]')?.textContent;
  if (!key) { cache.clear(); return; }
  const model: SceneModel = JSON.parse(key);
  let wants3D = prefersDepth();
  if (!wants3D) cache.clear();
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const all = <T extends HTMLElement = HTMLElement>(selector: string) => [...root.querySelectorAll<T>(selector)];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const stage = get('.shelf-stage');
  const viewport = get('.shelf-viewport');
  const flat = get('.shelf-list');
  const placeholder = get<HTMLCanvasElement>('.shelf-scene');
  const cached = cache.take(key);
  const canvas = cached?.canvas ?? placeholder;
  if (cached) placeholder.replaceWith(canvas);
  const jacket = get<HTMLImageElement>('.shelf-jacket');
  const leader = root.querySelector<SVGSVGElement>('.shelf-leader')!;
  const bays = all('.shelf-bay');
  const books = all<HTMLAnchorElement>('[data-book]');
  const byId = new Map(books.map(book => [book.dataset.book!, book]));
  const indices = new Map(bays.map((bay, index) => [bay, index]));
  const ticks = all<HTMLButtonElement>('.shelf-ticks button');
  const categories = all<HTMLButtonElement>('[data-category-index]');
  const prev = get<HTMLButtonElement>('[data-prev]');
  const next = get<HTMLButtonElement>('[data-next]');
  const toggle = get<HTMLButtonElement>('[data-view-toggle]');
  const hud = get('.volume-hud');
  const info = get('.volume-info');
  const showVolume = volumeCard(root);
  const counter = get('.volume-index b');
  const copy = get('[data-copy]');
  const editLink = root.querySelector<HTMLAnchorElement>('[data-edit-book]');
  const bindLink = root.querySelector<HTMLAnchorElement>('[data-bind-book]');
  const tip = get('.shelf-hover');
  const finder = get<HTMLFormElement>('.shelf-search');
  const input = get<HTMLInputElement>('.shelf-search input');
  const results = get('.shelf-results');
  const last = bays.length - 1;
  const clamp = (x: number) => Math.max(0, Math.min(last, x));
  const bayOf = (book: HTMLElement) => indices.get(book.closest<HTMLElement>('.shelf-bay')!)!;
  const pad = (n: number) => String(n).padStart(2, '0');
  let current = -1;
  let selected: HTMLAnchorElement | null = null;
  let view: ShelfScene | null = null;
  let viewRequest = 0, sceneTimeout = 0;
  let stride = 0, progress = 0, goal = 0, velocity = 0, lastScroll = 0;
  let priorTime = 0, frame = 0, settleTimer = 0, copyTimer = 0;
  const cameraAt = (value: number) => cameraOnPath(model.bays, value);
  let center = cameraAt(0);
  let flight: { from: ShelfCamera; to: ShelfCamera; start: number; duration: number; index: number; book?: HTMLAnchorElement } | null = null;
  let rejoin: { from: ShelfCamera; start: number } | null = null;

  const log = localReading();
  const prefs = shelfPreferences(root, signal, lowPower => view?.resize(lowPower));
  const resume = get<HTMLAnchorElement>('[data-continue-book]');
  const saved = new Set<string>(), revised = new Set<string>();
  let reading: ReturnType<typeof log.list> = new Map();
  const lastPlace = () => {
    const book = byId.get(log.last());
    return book ? bayOf(book) : undefined;
  };
  let previous = lastPlace();
  const overview = mountOverview({
    root, signal, bays, current: () => current, records: () => reading, previous: () => previous, hasRecords: log.hasRecords, go,
    clear: () => {
      const ok = log.clear();
      previous = lastPlace();
      refreshMarks();
      return ok;
    },
  });

  function updateReading() {
    if (!selected) return;
    const id = selected.dataset.book!;
    const mark = reading.get(id);
    const link = get<HTMLAnchorElement>('.volume-read');
    link.href = selected.href;
    if (mark?.percent === 100) link.search = '?reread=1';
    link.querySelector('span')!.textContent = readLabel(mark);
    const save = get<HTMLButtonElement>('[data-save-book]');
    const later = saved.has(id);
    save.setAttribute('aria-pressed', String(later));
    save.title = later ? '从稍后读移除' : '加入稍后读';
    save.textContent = later ? '已收藏' : '稍后读';
    save.onclick = () => {
      if (log.saveForLater(id, !later)) refreshMarks();
      else save.textContent = '无法保存';
    };
    const clear = get<HTMLButtonElement>('[data-forget-book]');
    clear.hidden = !mark;
    clear.onclick = () => {
      if (log.set(id)) {
        refreshMarks();
        link.focus({ preventScroll: true });
      } else clear.textContent = '无法清除';
    };
  }

  function refreshMarks() {
    reading = log.list(byId.keys());
    saved.clear();
    revised.clear();
    for (const [id, book] of byId) {
      const mark = reading.get(id);
      if (log.saved(id)) saved.add(id);
      if (mark && Number(book.dataset.edition) > mark.at) revised.add(id);
      book.toggleAttribute('data-saved', saved.has(id));
      book.toggleAttribute('data-revised', revised.has(id));
      book.dataset.readState = readState(mark);
      book.ariaLabel = book.title + (!mark ? '' : mark.percent === 100 ? '，已读' : `，已读 ${mark.percent}%`)
        + (saved.has(id) ? '，稍后读' : '') + (revised.has(id) ? '，有修订' : '');
      if (mark && mark.percent < 100) book.search = '?resume=1';
      else if (book.search) book.search = '';
    }
    const nextId = recentBook(reading, true);
    resume.hidden = !nextId;
    if (nextId) {
      const nextBook = byId.get(nextId)!;
      resume.href = nextBook.href;
      resume.querySelector('span')!.textContent = `继续阅读 · ${nextBook.title}`;
      resume.title = `${nextBook.title} · ${reading.get(nextId)!.percent}%`;
    }
    view?.reading(reading, saved, revised);
    updateReading();
    overview();
  }
  window.addEventListener('storage', e => {
    if (!isReadingKey(e.key) && !isSavedKey(e.key)) return;
    const last = lastPlace();
    if (last !== current) previous = last;
    refreshMarks();
  }, { signal });
  window.addEventListener('pageshow', e => { if (e.persisted) refreshMarks(); }, { signal });

  function onHover(id: string | null, x: number, y: number) {
    const book = id ? byId.get(id) : null;
    tip.hidden = !book || !!selected;
    if (tip.hidden) return;
    const title = book!.ariaLabel!;
    if (tip.textContent !== title) tip.textContent = title;
    tip.style.left = Math.max(12, Math.min(x + 18, stage.clientWidth - tip.offsetWidth - 12)) + 'px';
    tip.style.top = Math.max(12, y - tip.offsetHeight - 18) + 'px';
  }

  function flatCover() {
    const image = info.querySelector<HTMLImageElement>('.volume-cover');
    if (!image || image.src || wants3D) return;
    image.onload = () => { image.hidden = false; };
    image.src = image.dataset.src!;
  }

  // 正视与立体共用同一套层板、隔板和书籍坐标。平面投影不依赖 WebGL。
  let flatW = 0, flatH = 0, flatUnit = 0;
  let flatRows: Map<number, HTMLElement[]> | undefined;
  let windowStart: number | undefined, windowEnd: number | undefined;
  function frameFlat(unit: number) {
    if (bays.length <= 16) return;
    const { first, last } = flatWindow(center.cy, flatH, unit);
    if (first === windowStart && last === windowEnd) return;
    if (!flatRows) {
      flatRows = new Map();
      for (const cell of flat.querySelectorAll<HTMLElement>('.flat-cell')) {
        const row = Number(cell.style.getPropertyValue('--y')) / TIER_HEIGHT;
        if (!flatRows.has(row)) flatRows.set(row, []);
        flatRows.get(row)!.push(cell);
      }
    }
    for (const [row, cells] of flatRows) {
      const outside = row < first || row > last;
      if (windowStart !== undefined && windowEnd !== undefined && outside === (row < windowStart || row > windowEnd)) continue;
      for (const cell of cells) cell.toggleAttribute('data-flat-idle', outside);
    }
    windowStart = first;
    windowEnd = last;
  }
  function positionFlat() {
    if (root.dataset.mode !== '2d' || !flatW || !flatH) return;
    const unit = Math.min(flatW / (center.span * (flatW < 750 ? 1.04 : 1.32)), flatH / (TIER_HEIGHT * 1.97));
    frameFlat(unit);
    if (flatUnit !== unit) {
      flat.style.setProperty('--unit', unit + 'px');
      flatUnit = unit;
    }
    // 停稳后对齐设备像素，避免移动端的整层位图落在两个像素之间而模糊。
    const offset = (value: number) => Math.round(-value * unit * devicePixelRatio) / devicePixelRatio;
    flat.style.transform = `translate3d(${offset(center.cx)}px, ${offset(center.cy)}px, 0)`;
  }

  function showPreference(three: boolean) {
    toggle.setAttribute('aria-checked', String(three));
    toggle.title = three ? '切换为正视' : '切换为立体';
    get('[data-view-name]').textContent = three ? '立体' : '正视';
  }

  function setView(three: boolean) {
    clearTimeout(sceneTimeout);
    viewport.removeAttribute('aria-busy');
    root.dataset.mode = three ? '3d' : '2d';
    showPreference(three);
    for (const [i, bay] of bays.entries()) bay.inert = three && i !== current;
    if (!three) {
      view?.dispose();
      view = null;
      tip.hidden = true;
      leader.style.visibility = 'hidden';
      flatCover();
      positionFlat();
    }
  }

  async function chooseView(three: boolean, save = true, reuse?: ShelfScene) {
    const request = ++viewRequest;
    wants3D = three;
    if (save) {
      try { localStorage.setItem('shelf-view', three ? '3d' : '2d'); } catch {}
    }
    if (!three) { setView(false); return; }
    if (view) return;
    showPreference(true);
    viewport.setAttribute('aria-busy', 'true');
    // 慢网超时后让读者继续用正视图。迟来的模块不能覆盖之后的主动选择。
    sceneTimeout = window.setTimeout(() => {
      if (request !== viewRequest || signal.aborted) return;
      void chooseView(false, false);
      toggle.title = '立体资源加载较慢，点击重试';
    }, 8000);
    try {
      const reader = { hud, leader, jacket, onHover };
      if (reuse) {
        view = reuse;
        view.resume(reader);
      } else {
        const { mountScene } = await loadScene();
        if (signal.aborted || request !== viewRequest || !wants3D) return;
        view = mountScene(canvas, model, reader);
      }
      view.resize(prefs.lowPower);
      view.reading(reading, saved, revised);
      view.move(center, current);
      if (selected) view.select(selected.dataset.book!);
      view.paint();
      setView(true);
    } catch (error) {
      if (signal.aborted || request !== viewRequest) return;
      console.warn('立体书架不可用，已切换到正视图。', error);
      fallback();
    }
  }

  function fallback() {
    viewRequest++;
    wants3D = false;
    setView(false);
    toggle.disabled = true;
    toggle.title = '当前浏览器无法使用 WebGL，已显示正视书架';
  }

  function updateLocation(id?: string) {
    const url = new URL(location.href);
    if (id) {
      url.searchParams.set('book', id);
      url.hash = '';
    } else url.searchParams.delete('book');
    if (url.href !== location.href) history.replaceState(history.state, '', url);
  }

  function closeBook() {
    if (flight) flight.book = undefined;
    if (!selected) return;
    prefs.rustle(true);
    if (hud.contains(document.activeElement)) selected.focus({ preventScroll: true });
    selected.removeAttribute('aria-expanded');
    selected = null;
    view?.select(null);
    stage.classList.remove('has-book');
    hud.hidden = true;
    clearTimeout(copyTimer);
    updateLocation();
  }

  function selectBook(book: HTMLAnchorElement, audible = true) {
    if (book === selected) return;
    if (audible) prefs.rustle();
    selected?.removeAttribute('aria-expanded');
    selected = book;
    selected.setAttribute('aria-expanded', 'true');
    showVolume(book);
    if (editLink && bindLink) {
      const id = encodeURIComponent(book.dataset.book!);
      editLink.href = `/admin/posts/${id}/`;
      bindLink.href = `/shelf-admin/?book=${id}`;
    }
    log.visit(book.dataset.book!);
    updateReading();
    flatCover();
    hud.hidden = false;
    stage.classList.add('has-book');
    counter.textContent = pad(books.indexOf(book) + 1);
    clearTimeout(copyTimer);
    copy.textContent = '复制定位链接';
    view?.select(book.dataset.book!);
    updateLocation(book.dataset.book);
  }

  function follow(button: HTMLElement) {
    const rail = button.parentElement!;
    const diff = button.getBoundingClientRect().left - rail.getBoundingClientRect().left;
    rail.scrollLeft += diff - (rail.clientWidth - button.offsetWidth) / 2;
  }

  function focusBay(index: number) {
    if (current === index) return;
    if (selected && bayOf(selected) !== index) closeBook();
    if (current >= 0) {
      previous = current;
      log.visit(model.bays[index].labels[0].id);
      const old = bays[current];
      if (old.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      delete old.dataset.current;
      old.inert = !!view;
      for (const book of old.querySelectorAll<HTMLElement>('[data-book]')) book.tabIndex = -1;
      ticks[current].removeAttribute('aria-current');
    }
    current = index;
    const bay = bays[index];
    bay.dataset.current = 'true';
    bay.inert = false;
    for (const book of bay.querySelectorAll<HTMLElement>('[data-book]')) book.tabIndex = 0;
    prev.disabled = !index;
    next.disabled = index === last;
    const { category, part, parts, count } = bay.dataset;
    get('[data-bay-index]').textContent = pad(index + 1);
    get('.shelf-category').textContent = category!;
    get('.shelf-category').title = category!;
    get('.shelf-count').textContent = count + ' 篇';
    get('.shelf-status').textContent = `第 ${position(index).row + 1} 层，${category}，第 ${part} 格，共 ${parts} 格`;
    ticks[index].setAttribute('aria-current', 'step');
    follow(ticks[index]);
    for (const button of categories) {
      if (bays[Number(button.dataset.categoryIndex)].dataset.category === category) {
        button.setAttribute('aria-current', 'true');
        follow(button);
      } else button.removeAttribute('aria-current');
    }
    if (!results.hidden && !input.value && document.activeElement === input) search();
  }

  function render(pose: ShelfCamera, index: number, resetBooks = false) {
    center = pose;
    focusBay(index);
    view?.move(center, current, resetBooks, flight?.to.row);
    positionFlat();
  }

  function cancelMotion() {
    clearTimeout(settleTimer);
    cancelAnimationFrame(frame);
    flight = null;
    rejoin = null;
    frame = velocity = 0;
  }

  function arrive(index: number, book?: HTMLAnchorElement) {
    flight = null;
    frame = 0;
    render(cameraAt(index), index);
    if (book) {
      selectBook(book, !!view || root.dataset.mode === '2d');
      book.focus({ preventScroll: true });
    }
  }

  function animate(time: number) {
    if (flight) {
      const { from, to, index, start, duration, book } = flight;
      const t = Math.max(0, (time - start) / duration);
      if (t >= 1 || reduced.matches) { arrive(index, book); return; }
      render(betweenCameras(from, to, t * t * (3 - 2 * t)), t < .5 ? current : index);
      frame = requestAnimationFrame(animate);
      return;
    }
    const dt = Math.min(64, Math.max(0, time - priorTime));
    priorTime = time;
    const state = spring(progress, velocity, goal, dt / 1000);
    progress = clamp(state.x);
    velocity = state.v;
    if (Math.abs(goal - progress) < 0.001 && Math.abs(velocity) < 0.02) {
      progress = goal;
      velocity = 0;
    }
    let pose = cameraAt(progress);
    if (rejoin) {
      const t = Math.min(1, Math.max(0, (time - rejoin.start) / 180));
      pose = betweenCameras(rejoin.from, pose, t * t * (3 - 2 * t));
      if (t === 1) rejoin = null;
    }
    render(pose, Math.round(progress));
    frame = progress === goal && velocity === 0 && !rejoin ? 0 : requestAnimationFrame(animate);
  }

  function aim(value: number) {
    // 途中改用滚轮时，先从当前画面接回滚动目标，避免跳到上一个目的地。
    if (flight) {
      cancelMotion();
      rejoin = { from: center, start: performance.now() };
    }
    goal = clamp(value);
    if (reduced.matches) {
      cancelMotion();
      progress = goal;
      render(cameraAt(progress), Math.round(progress), true);
    } else if (!frame && (rejoin || goal !== progress)) {
      priorTime = performance.now();
      frame = requestAnimationFrame(animate);
    }
  }

  let wheelTime = -Infinity;
  function onScroll() {
    const raw = clamp(window.scrollY / stride);
    if (scrollY <= (last + .28) * stride && document.activeElement?.id === 'below-shelf') {
      document.getElementById('main')?.focus({ preventScroll: true });
    }
    if (scrollY > (last + .36) * stride) closeBook();
    if (Math.abs(raw - lastScroll) < .002) return;
    clearTimeout(settleTimer);
    lastScroll = raw;
    if (performance.now() - wheelTime > 240) {
      // 浏览器恢复位置、拖滚动条或 PageDown 时也不必重放整条阅读路线。
      if (Math.round(raw) !== goal) go(Math.round(raw), undefined, false, false);
      return;
    }
    aim(raw);
    if (raw % 1) settleTimer = window.setTimeout(() => aim(Math.round(raw)), 155);
  }

  function go(index: number, book?: HTMLAnchorElement, instant = false, syncScroll = true) {
    cancelMotion();
    const target = clamp(index);
    if (selected && selected !== book) closeBook();
    goal = progress = target;
    if (syncScroll) {
      lastScroll = target;
      window.scrollTo({ top: target * stride, behavior: 'instant' });
    }
    const to = cameraAt(target);
    const duration = instant || reduced.matches ? 0 : travelDuration(center, to) / (Number(root.dataset.cameraSpeed) || 1);
    if (current !== target) view?.move(center, current, true);
    if (!duration) { arrive(target, book); return; }
    flight = { from: center, to, index: target, start: performance.now(), duration, book };
    frame = requestAnimationFrame(animate);
  }

  function measure() {
    view?.resize();
    flatW = viewport.clientWidth;
    flatH = viewport.clientHeight;
    positionFlat();
    const nextStride = Math.round(Math.max(285, stage.clientHeight * .53));
    if (stride !== nextStride) {
      const offset = stride ? window.scrollY / stride : 0;
      stride = nextStride;
      root.style.setProperty('--travel', (last + (last ? .28 : 0)) * stride + 'px');
      if (offset > 0 && offset <= last + .28) {
        window.scrollTo({ top: offset * stride, behavior: 'instant' });
      }
    }
    if (current >= 0) {
      follow(ticks[current]);
      follow(get('.shelf-categories [aria-current]'));
    }
  }

  refreshMarks();
  for (const book of books) book.tabIndex = -1;
  root.classList.add('ready');
  root.classList.remove('entering');
  measure();
  const url = new URL(location.href);
  const deepBook = byId.get(url.searchParams.get('book') ?? '');
  // 明确定位、后退还原位置、跳过书架的片段都优先于个人偏好。
  const restoring = root.dataset.restoring === undefined
    ? (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'back_forward'
    : root.dataset.restoring === 'true';
  const fresh = !url.search && !url.hash && !restoring;
  const recent = fresh && prefs.start === 'book' ? byId.get(recentBook(reading) ?? '') : undefined;
  const target = deepBook ?? recent;
  if (target) go(bayOf(target), target, true);
  else if (fresh && prefs.start === 'bay' && previous !== undefined) go(previous, undefined, true);
  else {
    lastScroll = clamp(window.scrollY / stride);
    goal = progress = Math.round(lastScroll);
    render(cameraAt(progress), progress);
  }
  void chooseView(wants3D, false, cached);
  window.addEventListener('wheel', () => { wheelTime = performance.now(); }, { passive: true, signal });
  window.addEventListener('scroll', onScroll, { passive: true, signal });
  const resize = new ResizeObserver(measure);
  resize.observe(stage);
  canvas.addEventListener('webglcontextlost', fallback, { signal });
  reduced.addEventListener('change', () => {
    if (reduced.matches) void chooseView(false, false);
  }, { signal });
  signal.addEventListener('abort', () => {
    resize.disconnect();
    clearTimeout(sceneTimeout);
    if (view) {
      cache.put(key, view);
      view = null;
    }
    cancelMotion();
    clearTimeout(copyTimer);
  });
  toggle.onclick = () => {
    toggle.toggleAttribute('data-switched', true);
    void chooseView(!wants3D);
  };
  ticks.forEach((tick, i) => (tick.onclick = () => go(i)));
  categories.forEach(button => (button.onclick = () => go(Number(button.dataset.categoryIndex))));
  prev.onclick = () => go(Math.round(goal) - 1);
  next.onclick = () => go(Math.round(goal) + 1);
  get('[data-close]').onclick = closeBook;
  get('.shelf-skip').onclick = async (event) => {
    const below = document.getElementById('below-shelf');
    if (!below || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // 从带 ?book 的文章返回时，路由也许需要重新准备首页。等原位置入栈后再滚动。
    closeBook();
    if (location.hash !== '#below-shelf') await navigate('#below-shelf');
    if (signal.aborted || location.hash !== '#below-shelf') return;
    go(last, undefined, true, false);
    lastScroll = last;
    below.focus({ preventScroll: true });
    below.scrollIntoView({ block: 'start', behavior: 'instant' });
  };
  copy.onclick = async () => {
    if (!selected) return;
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('book', selected.dataset.book!);
    try {
      await navigator.clipboard.writeText(url.href);
      copy.textContent = '已复制';
    } catch {
      const field = document.createElement('input');
      field.readOnly = true;
      field.value = url.href;
      field.setAttribute('aria-label', '复制定位链接');
      copy.after(field);
      field.select();
      field.onblur = () => field.remove();
    }
    clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => (copy.textContent = '复制定位链接'), 2200);
  };

  let drag: {
    x: number; y: number; id: number; time: number; index: number; from: ShelfCamera;
    horizontal?: boolean;
  } | null = null;
  let dragged = false;
  viewport.onpointerdown = (e) => {
    if (!e.isPrimary || e.button) return;
    dragged = false;
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, time: e.timeStamp, index: current, from: center };
  };
  function step(e: PointerEvent, state: NonNullable<typeof drag>) {
    const dx = state.horizontal ? state.x - e.clientX : 0;
    const dy = state.horizontal ? 0 : state.y - e.clientY;
    const span = state.horizontal ? Math.min(flatW * .75, flatH) : Math.min(flatH * .47, flatW * .62);
    return dragStep(dx, dy, Math.max(160, span), e.timeStamp - state.time);
  }
  viewport.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    const dx = drag.x - e.clientX, dy = drag.y - e.clientY;
    if (!dragged && Math.hypot(dx, dy) < 7) return;
    if (!dragged) {
      cancelMotion();
      closeBook();
      drag.index = bayUnderCamera(model.bays, center);
      drag.from = center;
      drag.horizontal = Math.abs(dx) > Math.abs(dy);
      dragged = true;
      viewport.setPointerCapture(e.pointerId);
    }
    const { direction, fraction } = step(e, drag);
    const neighbor = adjacentBay(model.bays, drag.index, direction);
    render(betweenCameras(drag.from, cameraAt(neighbor), fraction), drag.index, true);
  };
  function release(e: PointerEvent) {
    if (drag?.id !== e.pointerId) return;
    const state = drag;
    drag = null;
    if (!dragged) return;
    const { direction, commit } = step(e, state);
    const change = e.type === 'pointerup' && commit;
    const neighbor = change ? adjacentBay(model.bays, state.index, direction) : state.index;
    if (change && neighbor === state.index && direction === 'ArrowDown' && e.pointerType === 'touch') {
      get('.shelf-skip').click();
    } else go(neighbor);
  }
  window.addEventListener('pointerup', release, { signal });
  window.addEventListener('pointercancel', release, { signal });
  // 触屏起点的书脊会隐式捕获指针，移交给视口时那次冒泡的 lost 还在拖动中。
  viewport.onlostpointercapture = event => {
    if (event.target === viewport) release(event);
  };
  viewport.ondragstart = () => false;

  for (const book of books) {
    book.onclick = (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (dragged && e.detail) { e.preventDefault(); return; }
      if (selected === book) return;
      e.preventDefault();
      if (frame || bayOf(book) !== current) go(bayOf(book), book);
      else selectBook(book);
    };
    book.onfocus = () => {
      if (book.matches(':focus-visible') && !drag && bayOf(book) === current) selectBook(book);
    };
  }
  viewport.onclick = (e) => {
    if (dragged || (e.target as HTMLElement).closest('[data-book]')) return;
    if (!view) {
      const bay = (e.target as HTMLElement).closest<HTMLElement>('.shelf-bay');
      if (bay && indices.get(bay) !== current && !selected) go(indices.get(bay)!);
      else closeBook();
      return;
    }
    const hit = view.hit(e);
    if (!hit || selected && (!hit.book || hit.book === selected.dataset.book)) { closeBook(); return; }
    const book = hit.book ? byId.get(hit.book) : undefined;
    if (book && (e.ctrlKey || e.metaKey || e.shiftKey)) {
      window.open(book.href, '_blank', 'noopener');
    } else if (frame || hit.index !== current) go(hit.index, book);
    else if (book) selectBook(book);
  };

  function hideResults() { results.hidden = true; }
  function search() {
    if (flight) flight.book = undefined;
    const query = input.value.trim().toLowerCase();
    results.replaceChildren();
    results.hidden = false;
    const category = bays[current].dataset.category!;
    if (!query) {
      const header = document.createElement('div');
      header.className = 'shelf-results__title';
      header.textContent = `${category} · ${bays[current].dataset.count} 篇`;
      results.append(header);
    }
    const terms = query.split(/\s+/);
    const matches = books.filter(book => {
      if (!query) return bays[bayOf(book)].dataset.category === category;
      const text = [book.ariaLabel, book.dataset.keywords].join(' ').toLowerCase();
      return terms.every(term => text.includes(term));
    });
    for (const book of matches) {
      const button = document.createElement('button');
      button.type = 'button';
      const label = document.createElement('span');
      label.textContent = book.ariaLabel;
      const meta = document.createElement('small');
      const bay = bayOf(book);
      meta.textContent = query ? bays[bay].dataset.category! : `第 ${bay+1} 格`;
      button.toggleAttribute('data-in-bay', bay === current);
      button.append(label, meta);
      button.onclick = () => {
        input.value = '';
        hideResults();
        input.blur();
        go(bayOf(book), book);
      };
      results.append(button);
    }
    if (!matches.length) results.textContent = '书架上没有匹配的文章';
    const more = document.createElement('a');
    more.dataset.astroReload = '';
    more.href = query ? '/search/?q=' + encodeURIComponent(query) : `/categories/${encodeURIComponent(category)}/`;
    more.textContent = query ? '搜索全文 →' : '查看分类归档 →';
    results.append(more);
    results.scrollTop = 0;
    if (!query) {
      const first = results.querySelector<HTMLElement>('[data-in-bay]');
      if (first && first.offsetTop > results.clientHeight * .75) results.scrollTop = first.offsetTop - 12;
    }
  }
  finder.onsubmit = (e) => {
    const match = results.querySelector<HTMLButtonElement>(input.value.trim() ? 'button' : '[data-in-bay]');
    if (match && !results.hidden) { e.preventDefault(); match.click(); }
  };
  input.oninput = input.onfocus = search;
  finder.addEventListener('focusout', (e) => {
    if (!finder.contains(e.relatedTarget as Node)) hideResults();
  });
  results.onmousedown = (e) => e.preventDefault();

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing || document.querySelector('dialog[open]')) return;
    const target = e.target as HTMLElement;
    if (e.key === 'Escape') {
      if (finder.contains(target) || !results.hidden) {
        input.value = '';
        hideResults();
        target.blur();
      } else closeBook();
      return;
    }
    if (finder.contains(target)) {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !results.hidden) {
        e.preventDefault();
        const options = [input, ...all('.shelf-results :is(button, a)')];
        const i = options.indexOf(target) + (e.key === 'ArrowDown' ? 1 : -1);
        options[(i + options.length) % options.length].focus();
      }
      return;
    }
    if (target.matches('input,textarea,select,[contenteditable]')) return;
    if (e.key === '/') {
      e.preventDefault();
      if (scrollY > (last + .28) * stride) go(last);
      input.focus({ preventScroll: true });
      input.select();
      return;
    }
    if (scrollY > (last + .28) * stride || (!root.contains(target) && target !== document.body && target.id !== 'main')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const source = Math.round(goal);
      const index = adjacentBay(model.bays, source, e.key);
      if (index !== source) go(index);
    } else if (e.key === 'Enter' && !target.closest('button,a')) {
      e.preventDefault();
      const bay = bays[flight?.index ?? current];
      (selected ?? bay.querySelector<HTMLAnchorElement>('[data-book]'))?.click();
    }
  }, { signal });
}
