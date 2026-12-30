import { markdownStyles } from '../lib/markdown-assets';
import { markdownFeatures } from '../lib/markdown-features';

type Style = keyof typeof markdownStyles;
const stylesLoading = new WeakMap<HTMLLinkElement, Promise<void>>();
const mountedPages = new WeakSet<HTMLElement>();

function loadStyle(name: Style): Promise<void> {
  const existing = document.querySelector<HTMLLinkElement>(`link[data-markdown-style="${name}"]`);
  if (existing) return stylesLoading.get(existing) ?? Promise.resolve();
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = markdownStyles[name];
  link.dataset.markdownStyle = name;
  const ready = new Promise<void>(resolve => {
    function finish(success: boolean) {
      clearTimeout(timeout);
      if (!success) link.remove();
      resolve();
    }
    const timeout = window.setTimeout(() => finish(false), 6000);
    link.addEventListener('load', () => finish(true), { once: true });
    link.addEventListener('error', () => finish(false), { once: true });
  });
  stylesLoading.set(link, ready);
  document.head.append(link);
  return ready;
}

/** Live preview can start fetching style files before replacing the visible content. */
export async function loadMarkdownStyles(html: string) {
  const { math, code } = markdownFeatures(html);
  await Promise.all([math && loadStyle('math'), code && loadStyle('code')]);
}

function enhanceMarkdown(root: HTMLElement) {
  if (root.querySelector('.katex')) void loadStyle('math');
  if (root.querySelector('.markdown-code')) {
    const diagrams = root.querySelector('[data-mermaid]') ? import('./markdown-diagrams').catch(() => undefined) : undefined;
    void Promise.all([loadStyle('code'), import('./markdown-code.js')]).then(async ([, { enhanceCode }]) => {
      if (!root.isConnected) return;
      enhanceCode(root);
      const diagramModule = await diagrams;
      if (root.isConnected) diagramModule?.enhanceDiagrams(root);
    }).catch(() => {});
  }
  if (root.querySelector('img:not(a img)')) {
    void Promise.all([loadStyle('images'), import('./markdown-images')]).then(([, { enhanceImages }]) => {
      if (root.isConnected) enhanceImages(root);
    }).catch(() => {});
  }
}

function enhancePage() {
  for (const root of document.querySelectorAll<HTMLElement>('[data-markdown-content]')) {
    if (mountedPages.has(root)) continue;
    mountedPages.add(root);
    enhanceMarkdown(root);
  }
}

document.addEventListener('rainy:preview', event => {
  if (event instanceof CustomEvent && event.detail instanceof HTMLElement) enhanceMarkdown(event.detail);
});
document.addEventListener('astro:after-swap', enhancePage);
document.addEventListener('astro:page-load', enhancePage);
window.addEventListener('pageshow', event => { if (event.persisted) enhancePage(); });
enhancePage();
