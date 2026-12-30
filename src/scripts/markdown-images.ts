import { bindPhotoBrowser, copyPhotoLink } from './photo-browser-controls';

let lightbox: HTMLDialogElement | undefined;
let lightboxController: AbortController | undefined;
let previousFocus: HTMLElement | undefined;
function openImage(img: HTMLImageElement) {
  if (lightbox?.open) lightbox.close();
  lightboxController?.abort();
  lightbox?.remove();
  const controller = new AbortController();
  lightboxController = controller;
  const dialog = document.createElement('dialog');
  lightbox = dialog;
  dialog.className = 'markdown-lightbox photo-browser-dialog';
  dialog.setAttribute('aria-label', '图片浏览');
  const images = [...(img.closest(".prose") || img.parentElement || document).querySelectorAll<HTMLImageElement>("img[data-lightbox]")];
  if (!images.includes(img)) images.push(img);
  let index = images.indexOf(img);
  dialog.innerHTML = `<div class="photo-browser-tools">
    <button type="button" data-zoom aria-pressed="false">放大</button>
    <button type="button" data-copy>复制原图链接</button>
    ${images.length > 1 ? `<button type="button" data-prev aria-label="上一张">←</button><span data-index></span><button type="button" data-next aria-label="下一张">→</button>` : ""}
    <span class="photo-copy-status" role="status"></span>
    <button type="button" data-close aria-label="关闭图片" autofocus>关闭 ×</button>
  </div>
  <div class="photo-browser-stage"><img alt="" draggable="false"></div>
  <p class="photo-browser-caption"></p>`;
  document.body.append(dialog);
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  const picture = dialog.querySelector('img')!;
  let source = '';
  const caption = dialog.querySelector('.photo-browser-caption')!;
  const status = dialog.querySelector('.photo-copy-status')!;
  picture.addEventListener('error', () => {
    picture.hidden = true;
    caption.textContent = '图片暂时无法加载';
  }, { signal: controller.signal });
  const browser = bindPhotoBrowser(dialog.querySelector<HTMLElement>('.photo-browser-stage')!, picture, {
    move: images.length > 1 ? direction => show(index + direction) : undefined,
    zoomButton: dialog.querySelector<HTMLButtonElement>('[data-zoom]')!, signal: controller.signal,
  });
  function show(next: number) {
    index = (next + images.length) % images.length;
    const current = images[index];
    source = current.src || current.currentSrc;
    browser.reset();
    picture.hidden = false;
    picture.alt = current.alt;
    caption.textContent = current.alt || current.title || '';
    status.textContent = '';
    const position = dialog.querySelector('[data-index]');
    if (position) position.textContent = `${index + 1} / ${images.length}`;
    picture.src = current.currentSrc || source;
  }
  dialog.querySelector('[data-prev]')?.addEventListener('click', () => show(index - 1), { signal: controller.signal });
  dialog.querySelector('[data-next]')?.addEventListener('click', () => show(index + 1), { signal: controller.signal });
  dialog.addEventListener('keydown', event => {
    if (images.length < 2 || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    show(index + (event.key === 'ArrowRight' ? 1 : -1));
  }, { signal: controller.signal });
  show(index);
  dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close(), { signal: controller.signal });
  dialog.querySelector('[data-copy]')!.addEventListener('click', async () => {
    const copied = await copyPhotoLink(source, dialog);
    if (!controller.signal.aborted) dialog.querySelector('.photo-copy-status')!.textContent = copied ? '已复制' : '请手动复制';
  }, { signal: controller.signal });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); }, { signal: controller.signal });
  dialog.addEventListener('close', () => {
    controller.abort();
    dialog.remove();
    if (lightbox === dialog) {
      lightbox = undefined;
      lightboxController = undefined;
      previousFocus?.focus({ preventScroll: true });
      previousFocus = undefined;
    }
  }, { once: true });
  dialog.showModal();
}
export function enhanceImages(root: HTMLElement) {
  for (const img of root.querySelectorAll<HTMLImageElement>('.prose img:not(a img):not([data-lightbox])')) {
    img.dataset.lightbox = '';
    img.tabIndex = 0;
    img.setAttribute('role', 'button');
    img.setAttribute('aria-label', '放大图片' + (img.alt ? '：' + img.alt : ''));
  }
}

document.addEventListener('click', event => {
  const img = event.target instanceof Element && event.target.closest('img[data-lightbox]');
  if (img instanceof HTMLImageElement) openImage(img);
});
document.addEventListener('keydown', event => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof HTMLImageElement && event.target.hasAttribute('data-lightbox')) {
    event.preventDefault();
    openImage(event.target);
  }
});
document.addEventListener('astro:before-swap', () => {
  if (lightbox?.open) lightbox.close();
  lightboxController?.abort();
  lightbox?.remove();
  lightbox = undefined;
  lightboxController = undefined;
  previousFocus = undefined;
});
