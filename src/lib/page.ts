/**
 * Astro 保留已经运行过的模块，每次切页会换一批 DOM。
 * 同一棵 DOM 只挂载一次，换页前撤销全局监听、观察器和未结束的异步工作。
 */
export function onPage<T extends HTMLElement = HTMLElement>(
  selector: string,
  mount: (root: T, signal: AbortSignal) => void,
) {
  let active: T | null = null;
  let controller: AbortController | undefined;
  function detach() {
    controller?.abort();
    controller = undefined;
    active = null;
  }
  function attach() {
    const node = document.querySelector<T>(selector);
    if (!node || node === active) return;
    detach();
    active = node;
    controller = new AbortController();
    mount(node, controller.signal);
  }
  document.addEventListener('astro:before-swap', detach);
  document.addEventListener('astro:after-swap', attach);
  document.addEventListener('astro:page-load', attach);
  window.addEventListener('pagehide', event => { if (!event.persisted) detach(); });
  attach();
}
