let mermaidModule: ReturnType<typeof importMermaid> | undefined;
function importMermaid() { return import('mermaid'); }
let diagramVersion = 0;
let diagramId = 0;
const diagrams = new Set<{ root: HTMLElement; source: string; output: HTMLElement }>();
const darkMode = () => document.documentElement.dataset.theme === 'dark' ||
  document.documentElement.classList.contains('dark') ||
  (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);

async function renderDiagrams() {
  const version = ++diagramVersion;
  const active = [...diagrams].filter(item => item.root.isConnected);
  for (const item of diagrams) if (!item.root.isConnected) diagrams.delete(item);
  if (!active.length) return;
  try {
    mermaidModule ||= importMermaid();
    const { default: mermaid } = await mermaidModule;
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: darkMode() ? 'dark' : 'neutral',
      secure: ['securityLevel', 'startOnLoad', 'secure', 'theme', 'themeCSS', 'themeVariables'] });
    for (const item of active) {
      // 禁止图表配置、链接和富文本，避免图表引用网络资源。
      if (/%%\{|^\s*---|[<>]|(?:https?|data|javascript|file):|\b(?:click|href|image|img)\b/i.test(item.source.replace(/-->/g, '--'))) continue;
      try {
        const { svg } = await mermaid.render('rainy-diagram-' + ++diagramId, item.source);
        if (version !== diagramVersion || !item.root.isConnected) return;
        const image = document.createElement('div');
        image.className = 'markdown-diagram__image';
        image.innerHTML = svg;
        item.output.replaceChildren(image);
        item.root.classList.add('markdown-diagram--ready');
      } catch {
        item.root.classList.remove('markdown-diagram--ready');
      }
    }
  } catch { /* 保留源码供阅读。 */ }
}

function enhanceTabs(root: Document | Element) {
  for (const group of root.querySelectorAll<HTMLElement>('[data-code-tabs]:not([data-ready])')) {
    group.dataset.ready = '';
    const blocks = [...group.children] as HTMLElement[];
    const tabs = document.createElement('div');
    tabs.className = 'markdown-code-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '代码示例');
    const buttons = blocks.map(block => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = block.dataset.codeTitle || '代码';
      button.setAttribute('role', 'tab');
      button.id = 'rainy-tab-' + ++diagramId;
      block.id = button.id + '-panel';
      block.setAttribute('role', 'tabpanel');
      block.setAttribute('aria-labelledby', button.id);
      button.setAttribute('aria-controls', block.id);
      tabs.append(button);
      return button;
    });
    function select(index: number, focus = false) {
      buttons.forEach((button, i) => {
        button.setAttribute('aria-selected', String(i === index));
        button.tabIndex = i === index ? 0 : -1;
        blocks[i].hidden = i !== index;
      });
      if (focus) buttons[index].focus();
    }
    buttons.forEach((button, i) => {
      button.addEventListener('click', () => select(i));
      button.addEventListener('keydown', event => {
        const target = event.key === 'ArrowRight' ? (i + 1) % buttons.length :
          event.key === 'ArrowLeft' ? (i + buttons.length - 1) % buttons.length :
          event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1;
        if (target >= 0) { event.preventDefault(); select(target, true); }
      });
    });
    group.prepend(tabs);
    select(0);
  }
}

import { bindPhotoBrowser, copyPhotoLink } from './photo-browser';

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
function enhance(root: Document | Element = document) {
  for (const block of root.querySelectorAll('.markdown-code:not([data-lines-ready])')) {
    const lines = block.querySelectorAll('pre code .line');
    if (!lines.length) continue;
    block.setAttribute('data-lines-ready', '');
    const highlighted = new Set((block.getAttribute('data-highlight-lines') || '').split(',').map(Number));
    lines.forEach((line, index) => {
      line.setAttribute('data-line', String(index + 1));
      if (highlighted.has(index + 1)) line.classList.add('highlighted');
      const raw = line.textContent || '';
      if (block.hasAttribute('data-code-diff') && /^[+-]/.test(raw) && !/^(\+\+\+|---)/.test(raw)) {
        line.classList.add(raw[0] === '+' ? 'diff-add' : 'diff-remove');
      }
      const marker = /\s*\/\/?\s*\[!code (\+\+|--)\]\s*$/.exec(raw);
      if (!marker) return;
      line.classList.add(marker[1] === '++' ? 'diff-add' : 'diff-remove');
      let remaining = raw.length - marker.index;
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (const node of nodes.reverse()) {
        const content = node.textContent || '';
        const size = Math.min(remaining, content.length);
        node.textContent = content.slice(0, content.length - size);
        remaining -= size;
        if (!remaining) break;
      }
    });
  }
  enhanceTabs(root);
  let added = false;
  for (const block of root.querySelectorAll<HTMLElement>('[data-mermaid]:not([data-ready])')) {
    const code = block.querySelector('pre code');
    if (!code) continue;
    block.dataset.ready = '';
    block.classList.add('markdown-diagram');
    const output = document.createElement('div');
    output.className = 'markdown-diagram__output';
    block.prepend(output);
    diagrams.add({ root: block, source: code.textContent || '', output });
    added = true;
  }
  if (added) renderDiagrams();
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
document.addEventListener('rainy:preview', event => {
  if (event instanceof CustomEvent && event.detail instanceof Element) enhance(event.detail);
});
document.addEventListener('astro:before-swap', () => {
  if (lightbox?.open) lightbox.close();
  lightboxController?.abort();
  lightbox?.remove();
  lightbox = undefined;
  lightboxController = undefined;
  previousFocus = undefined;
});
document.addEventListener('astro:after-swap', enhancePage);
function enhancePage() { enhance(); }
new MutationObserver(() => { if (diagrams.size) renderDiagrams(); }).observe(document.documentElement, {
  attributes: true, attributeFilter: ['class', 'data-theme']
});
enhance();
