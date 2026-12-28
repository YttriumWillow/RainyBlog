import { uploadPhoto } from '../image-client';
import { photoBrowser } from '../photo-browser';
import { isImageSource, previewSrc } from '../images';
import { BOOK_DEPTH, fitCover, printArea, type BookCover, type BookTone } from './display';
import { coverInk } from './lettering';

interface Selection {
  id: string;
  title: string;
  height: number;
  tone: BookTone;
  cover?: BookCover;
}

/** 编辑器和实际取书使用同样的画心比例、纸张和装订线。 */
function drawFace(face: HTMLElement, book: Selection, cover?: BookCover, finish?: (ok: boolean) => void) {
  const { id, height, title, tone } = book;
  const area = printArea(height);
  face.style.aspectRatio = BOOK_DEPTH + ' / ' + height;
  face.dataset.tone = tone;
  face.replaceChildren(coverInk(title, id, BOOK_DEPTH, height));
  if (!cover) return;
  const photo = new Image();
  photo.alt = '';
  photo.referrerPolicy = 'no-referrer';
  photo.style.width = area.width * 100 / BOOK_DEPTH + '%';
  photo.style.height = area.height * 100 / height + '%';
  photo.style.left = area.left * 100 / BOOK_DEPTH + '%';
  photo.style.top = area.top * 100 / height + '%';
  fitCover(photo, cover);
  photo.hidden = true;
  face.append(photo);
  photo.onload = () => {
    if (photo.parentElement !== face) return;
    face.replaceChildren(coverInk(title, id, BOOK_DEPTH, height, true), photo);
    photo.hidden = false;
    finish?.(true);
  };
  photo.onerror = () => { if (photo.parentElement === face) finish?.(false); };
  photo.src = previewSrc(cover.src);
}

export function coverPicker(root: HTMLElement, update: (cover?: BookCover) => void) {
  const get = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-cover-${name}]`)!;
  const dialog = get<HTMLDialogElement>('picker'), face = get('face');
  const src = get<HTMLInputElement>('src'), file = get<HTMLInputElement>('file'), focus = get<HTMLInputElement>('focus');
  const apply = get<HTMLButtonElement>('apply'), upload = get<HTMLButtonElement>('upload');
  const modes = [...dialog.querySelectorAll<HTMLButtonElement>('[data-fit]')];
  const styles = [...dialog.querySelectorAll<HTMLButtonElement>('[data-print]')];
  const sample = get('sample'), theme = get('theme');
  let book: Selection;
  let draft: BookCover | undefined;
  let timer = 0, session = 0;
  const replacePhoto = (src: string) => choose({ src, style: draft?.style, fit: draft?.fit });
  const { show: showImages, highlight, tiles } = photoBrowser(dialog, () => draft?.src, replacePhoto);
  function previewTheme(dark: boolean) {
    sample.dataset.theme = dark ? 'dark' : 'light';
    theme.textContent = dark ? '预览浅色' : '预览深色';
  }
  theme.onclick = () => previewTheme(sample.dataset.theme !== 'dark');
  let uploading = false;
  let drag: { pointer: number; axis: 'clientX' | 'clientY'; origin: number; span: number; start: number } | undefined;

  // 地址还在输入或上传途中时，上一张图的加载完成事件不能解锁「用作封面」。
  function canApply() {
    return !uploading && draft?.src === src.value.trim() && !!face.querySelector('img:not([hidden])');
  }

  function status(message: string, error = false) {
    const output = get('status');
    output.textContent = message;
    output.classList.toggle('error', error);
  }

  function refreshFit() {
    focus.value = String(draft?.focus ?? 50);
    const photo = face.querySelector<HTMLImageElement>('img:not([hidden])');
    focus.disabled = !draft || !photo || draft.fit === 'contain';
    face.classList.toggle('can-pan', !focus.disabled);
    face.title = focus.disabled ? '' : '拖动图片调整取景';
    if (draft && photo) fitCover(photo, draft);
    for (const style of styles) {
      style.disabled = !draft;
      style.setAttribute('aria-pressed', String(style.dataset.print === (draft?.style ?? 'original')));
    }
    for (const mode of modes) {
      mode.disabled = !draft;
      mode.setAttribute('aria-pressed', String(mode.dataset.fit === (draft?.fit ?? 'cover')));
    }
  }
  function refresh() {
    refreshFit();
    highlight();
  }
  function choose(cover?: BookCover) {
    clearTimeout(timer);
    draft = cover && { ...cover };
    src.value = cover?.src ?? '';
    apply.disabled = true;
    status(draft ? '正在加载预览…' : '选择一张图片，或直接上传封面。');
    drawFace(face, book, draft, ok => {
      refreshFit();
      apply.disabled = !canApply();
      if (uploading || draft?.src !== src.value.trim()) return;
      status(ok ? '可拖动预览取景，保存陈列后生效。' : '图片无法加载，请检查地址或改用上传。', !ok);
    });
    refresh();
  }
  for (const style of styles) style.onclick = () => {
    if (!draft) return;
    const next = style.dataset.print;
    if (next === 'ink' || next === 'wash') draft.style = next;
    else delete draft.style;
    refreshFit();
  };
  for (const mode of modes) mode.onclick = () => {
    if (!draft) return;
    draft.fit = mode.dataset.fit === 'contain' ? 'contain' : 'cover';
    refreshFit();
  };
  focus.oninput = () => {
    if (draft) draft.focus = Number(focus.value);
    refreshFit();
  };
  // object-fit: cover 只裁切一个方向，用实际超出画框的距离把拖动换算成百分比。
  face.onpointerdown = e => {
    if (focus.disabled || !e.isPrimary || e.button !== 0) return;
    const img = face.querySelector('img')!;
    const { width, height } = img.getBoundingClientRect();
    const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
    const dx = img.naturalWidth * scale - width, dy = img.naturalHeight * scale - height;
    const axis = dx > dy ? 'clientX' : 'clientY';
    if (Math.max(dx, dy) < 1) return;
    face.setPointerCapture(e.pointerId);
    drag = { pointer: e.pointerId, axis, origin: e[axis], span: Math.max(dx, dy), start: Number(focus.value) };
  };
  face.onpointermove = e => {
    if (!drag || drag.pointer !== e.pointerId || !draft) return;
    const delta = (e[drag.axis] - drag.origin) / drag.span;
    draft.focus = Math.max(0, Math.min(100, Math.round(drag.start - 100 * delta)));
    refreshFit();
  };
  face.onlostpointercapture = () => { drag = undefined; };
  function manual() {
    clearTimeout(timer);
    const value = src.value.trim();
    if (isImageSource(value)) {
      if (draft?.src === value) choose(draft);
      else replacePhoto(value);
    }
    else {
      choose();
      src.value = value;
      if (value) status('请使用以 / 开头的站内路径或 HTTPS 图片地址。', true);
    }
  }
  src.oninput = () => {
    apply.disabled = true;
    face.querySelector('img[hidden]')?.remove();
    status(src.value.trim() ? '正在加载预览…' : '');
    clearTimeout(timer);
    timer = window.setTimeout(manual, 500);
  };
  src.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); manual(); }
  };
  upload.onclick = () => file.click();
  file.onchange = async () => {
    const image = file.files?.[0];
    if (!image) return;
    const ticket = session;
    file.value = '';
    clearTimeout(timer);
    status('正在上传封面…');
    uploading = upload.disabled = apply.disabled = true;
    src.disabled = tiles.inert = true;
    try {
      const result = await uploadPhoto(image);
      if (session !== ticket) return;
      replacePhoto(result.src);
      void showImages('uploads');
    } catch (error) {
      if (session === ticket) status((error as Error).message, true);
    } finally {
      if (session === ticket) {
        uploading = upload.disabled = src.disabled = tiles.inert = false;
        apply.disabled = !canApply();
      }
    }
  };
  get('close').onclick = () => dialog.close();
  dialog.onclose = () => {
    clearTimeout(timer);
    session++;
    face.replaceChildren();
  };
  apply.onclick = () => {
    if (!draft || !canApply()) return;
    const cover: BookCover = { src: draft.src };
    if (draft.style) cover.style = draft.style;
    if (draft.fit === 'contain') cover.fit = 'contain';
    else if (draft.focus !== undefined && draft.focus !== 50) cover.focus = draft.focus;
    dialog.close();
    update(cover);
  };
  get('reset').onclick = () => update();
  get('open').onclick = () => {
    uploading = upload.disabled = src.disabled = tiles.inert = false;
    get('title').textContent = book.title;
    previewTheme(document.documentElement.dataset.theme === 'dark');
    choose(book.cover);
    dialog.showModal();
    void showImages('gallery');
  };
  return {
    dialog,
    render(id: string, title: string, height: number, tone: BookTone, cover: BookCover | undefined, overridden: boolean) {
      const current = { id, title, height, tone, cover };
      if (JSON.stringify(book) !== JSON.stringify(current)) drawFace(get('mini'), current, cover);
      book = current;
      get('label').textContent = cover ? '更换封面' : '选择封面';
      get('reset').hidden = !overridden;
    },
  };
}
