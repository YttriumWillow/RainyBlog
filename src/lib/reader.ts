import { onPage } from './page';
import { affectsMark, blockToken, localReading, locateBlock, readLabel, type ReadingMark } from './reading-log';
import { clamp } from './shelf/random';

onPage('[data-reader-id]', (article, signal) => {
  const id = article.dataset.readerId!;
  const storage = localReading();
  const prose = article.querySelector<HTMLElement>('.prose')!;
  const blocks = Array.from(prose.children).filter(e => e.getClientRects().length);
  const tokens = blocks.map(blockToken);
  const footer = article.querySelector<HTMLElement>('[data-reader-controls]')!;
  const status = footer.querySelector<HTMLElement>('[data-reader-status]')!;
  const finish = footer.querySelector<HTMLButtonElement>('[data-finish]')!;
  const clear = footer.querySelector<HTMLButtonElement>('[data-forget]')!;
  const resume = article.querySelector<HTMLButtonElement>('[data-resume]')!;
  let mark = storage.get(id);
  let restoring = false, changed = false, suppressScroll = false, cleared = false;
  let saveTimer = 0, shortTimer = 0, settleTimer = 0, frame = 0;
  let observer: ResizeObserver | undefined;
  const line = () => Math.min(180, innerHeight * .25);
  footer.hidden = false;

  function update() {
    const done = mark?.percent === 100;
    finish.hidden = done;
    clear.hidden = !mark;
    status.textContent = done ? '已读 · 仅存于本机' : mark ? `读到 ${mark.percent}% · 仅存于本机` : '阅读进度仅存于本机';
    if (mark && !done) resume.textContent = readLabel(mark);
    resume.hidden = !mark || done;
  }
  update();

  function save(next?: ReadingMark) {
    if (!storage.set(id, next)) {
      status.textContent = '浏览器无法保存阅读记录';
      return;
    }
    mark = next;
    update();
  }

  function snapshot(complete = false) {
    const rect = prose.getBoundingClientRect();
    const y = line();
    if (!complete && rect.bottom > innerHeight + 1 && (rect.top >= y || scrollY < 1)) return;
    const percent = complete || rect.bottom <= innerHeight + 1 ? 100 :
      clamp(Math.round(100 * (y - rect.top) / Math.max(1, rect.height)), 1, 99);
    let lo = 0, hi = blocks.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (blocks[mid].getBoundingClientRect().top <= y) lo = mid + 1;
      else hi = mid;
    }
    const block = Math.max(0, lo - 1);
    const b = blocks[block]?.getBoundingClientRect() ?? rect;
    const offset = clamp((y - b.top) / Math.max(1, b.height), 0, 1);
    save({ percent, block, token: tokens[block] ?? 0, offset, at: Date.now() });
  }

  function flush() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (changed && !restoring && mark?.percent !== 100 && article.isConnected) snapshot();
    changed = false;
  }
  function cancelRestore() {
    restoring = false;
    observer?.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(settleTimer);
  }
  function restore() {
    if (!mark || mark.percent === 100) return;
    const target = mark;
    const block = blocks[locateBlock(target, tokens)];
    const align = () => {
      if (!restoring || signal.aborted) return;
      const rect = (block ?? prose).getBoundingClientRect();
      const offset = block ? target.offset : target.percent / 100;
      const delta = rect.top + offset * rect.height - line();
      if (Math.abs(delta) >= 1) window.scrollBy({ top: delta, behavior: 'instant' });
    };
    cancelRestore();
    restoring = true;
    changed = false;
    clearTimeout(shortTimer);
    frame = requestAnimationFrame(align);
    // 字体、公式、图片加载引起的重排只短暂跟随。读者一操作，就将滚动权还给读者。
    observer = new ResizeObserver(align);
    observer.observe(article);
    observer.observe(prose);
    settleTimer = window.setTimeout(cancelRestore, 1800);
  }

  function refresh() {
    changed = false;
    cancelRestore();
    clearTimeout(shortTimer);
    mark = storage.get(id);
    update();
  }
  function checkShort() {
    clearTimeout(shortTimer);
    if (document.hidden || mark || cleared || !prose.childElementCount || restoring) return;
    shortTimer = window.setTimeout(() => {
      const rect = prose.getBoundingClientRect();
      if (!mark && !document.hidden && rect.top >= 0 && rect.bottom <= innerHeight && rect.height > 0) snapshot(true);
    }, 8000);
  }
  resume.addEventListener('click', restore, { signal });
  finish.addEventListener('click', () => {
    cancelRestore();
    changed = false;
    snapshot(true);
  }, { signal });
  clear.addEventListener('click', () => {
    cancelRestore();
    changed = false;
    clearTimeout(shortTimer);
    suppressScroll = true;
    cleared = true;
    save();
    window.setTimeout(() => { suppressScroll = false; }, 200);
  }, { signal });
  for (const event of ['wheel','touchstart','pointerdown','keydown']) {
    window.addEventListener(event, cancelRestore, { signal, passive: true });
  }
  window.addEventListener('scroll', () => {
    if (restoring || suppressScroll || mark?.percent === 100 || document.hidden) return;
    changed = true;
    // 滚动停稳后才记段落。快速回到页首不会依次把书签改到沿途段落。
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(flush, 210);
  }, { signal, passive: true });
  window.addEventListener('storage', event => {
    if (!affectsMark(event.key, id)) return;
    cleared = !event.newValue;
    refresh();
  }, { signal });
  window.addEventListener('pagehide', flush, { signal });
  window.addEventListener('pageshow', event => { if (event.persisted) refresh(); }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
    checkShort();
  }, { signal });
  signal.addEventListener('abort', () => {
    flush();
    cancelRestore();
    clearTimeout(shortTimer);
  });
  const url = new URL(location.href);
  if (url.searchParams.get('resume') === '1') {
    url.searchParams.delete('resume');
    history.replaceState(history.state, '', url);
    if (!url.hash) restore();
  }
  checkShort();
});
