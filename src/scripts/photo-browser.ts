/** Shared controls for gallery and article image dialogs. */
import '../styles/photo-browser.css';

export function swipeDirection(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) <= 55 || Math.abs(dx) <= Math.abs(dy) * 2) return 0;
  return dx < 0 ? 1 : -1;
}

export function photoLink(page: string, id: string): string {
  const url = new URL(page);
  url.hash = id;
  return url.href;
}

export async function copyPhotoLink(link: string, host: HTMLDialogElement): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(link);
      return true;
    }
  } catch { /* Try the local selection fallback. */ }
  if (!host.open || !host.isConnected) return false;
  host.querySelector('.photo-manual-copy')?.remove();
  const field = document.createElement('input');
  field.className = 'photo-manual-copy';
  field.readOnly = true;
  field.setAttribute('aria-label','手动复制图片链接');
  field.value = link;
  host.append(field);
  field.focus({ preventScroll: true });
  field.select();
  field.onblur = () => field.remove();
  return false;
}

export function bindPhotoBrowser(stage: HTMLElement, img: HTMLImageElement, options: {
  move?: (direction: number) => void;
  zoomButton: HTMLButtonElement;
  signal: AbortSignal;
}) {
  const { move, zoomButton, signal } = options;
  let scale = 1, x = 0, y = 0;
  let pointer: { id: number; x: number; y: number; lastX: number; lastY: number; touch: boolean; moved: boolean } | undefined;
  let lastTap: { x: number; y: number; time: number } | undefined;
  let multi = false;
  let blankClick = false;
  let lastTouchToggle = 0;
  const pointers = new Set<number>();
  function paint() {
    const box = stage.getBoundingClientRect();
    const width = img.offsetWidth || 0, height = img.offsetHeight || 0;
    const maxX = Math.max(0, (width * scale - box.width) / 2);
    const maxY = Math.max(0, (height * scale - box.height) / 2);
    x = Math.max(-maxX, Math.min(maxX, x));
    y = Math.max(-maxY, Math.min(maxY, y));
    img.style.transform = scale === 1 ? '' : `translate(${x}px, ${y}px) scale(${scale})`;
    stage.classList.toggle('photo-zoomed', scale > 1);
    zoomButton.setAttribute('aria-pressed', String(scale > 1));
    zoomButton.textContent = scale > 1 ? '缩小' : '放大';
  }
  function reset() {
    scale = 1; x = 0; y = 0; pointer = undefined; lastTap = undefined;
    paint();
  }
  function toggle(clientX?: number, clientY?: number) {
    if (scale > 1) { reset(); return; }
    scale = 2;
    const box = stage.getBoundingClientRect();
    x = clientX === undefined ? 0 : (box.left + box.width / 2 - clientX);
    y = clientY === undefined ? 0 : (box.top + box.height / 2 - clientY);
    paint();
  }
  zoomButton.addEventListener('click', () => toggle(), { signal });
  stage.addEventListener('dblclick', e => {
    if (Date.now() - lastTouchToggle < 500 || (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents) return;
    e.preventDefault(); toggle(e.clientX, e.clientY);
  }, { signal });
  stage.addEventListener('pointerdown', e => {
    blankClick = false;
    pointers.add(e.pointerId);
    if (pointers.size > 1) { multi = true; pointer = undefined; lastTap = undefined; return; }
    if (e.button !== 0 || multi) return;
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, touch: e.pointerType === 'touch', moved: false };
    try { stage.setPointerCapture(e.pointerId); } catch { /* Capture may be unavailable. */ }
  }, { signal });
  stage.addEventListener('pointermove', e => {
    if (!pointer || pointer.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > 8) pointer.moved = true;
    if (scale > 1 && pointer.moved) {
      x += e.clientX - pointer.lastX; y += e.clientY - pointer.lastY; paint();
    }
    pointer.lastX = e.clientX; pointer.lastY = e.clientY;
  }, { signal });
  function finish(e: PointerEvent, cancelled: boolean) {
    pointers.delete(e.pointerId);
    if (multi) { if (!pointers.size) multi = false; pointer = undefined; return; }
    if (!pointer || pointer.id !== e.pointerId) return;
    const p = pointer; pointer = undefined;
    if (cancelled) { lastTap = undefined; return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    const direction = swipeDirection(dx, dy);
    if (scale === 1 && p.touch && move && direction) {
      lastTap = undefined; move(direction); return;
    }
    const tap = !p.moved && Math.hypot(dx, dy) < 12;
    if (tap && scale === 1 && !img.hidden) {
      const box = img.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) {
        blankClick = true;
        lastTap = undefined;
        return;
      }
    }
    if (p.touch && tap) {
      const now = Date.now();
      if (lastTap && now - lastTap.time < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
        lastTap = undefined; lastTouchToggle = now; toggle(e.clientX, e.clientY);
      } else lastTap = { x: e.clientX, y: e.clientY, time: now };
    } else lastTap = undefined;
  }
  stage.addEventListener('pointerup', e => finish(e, false), { signal });
  stage.addEventListener('pointercancel', e => finish(e, true), { signal });
  stage.addEventListener('click', () => {
    if (blankClick) stage.closest('dialog')?.close();
    blankClick = false;
  }, { signal });
  img.addEventListener('load', paint, { signal });
  window.addEventListener('resize', paint, { signal });
  signal.addEventListener('abort', () => { pointers.clear(); reset(); }, { once: true });
  paint();
  return { reset };
}
