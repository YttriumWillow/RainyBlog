// 编辑器替换预览内容后仍可复制，折叠时也从 DOM 读取完整的源代码。
const enableCodeTools = () => { document.documentElement.dataset.codeTools = ''; };
enableCodeTools();
document.addEventListener('astro:after-swap', enableCodeTools);
const resets = new WeakMap();
document.addEventListener('click', async (event) => {
  const button = event.target instanceof Element && event.target.closest('[data-copy-code], [data-wrap-code]');
  if (!button) return;
  const code = button.closest('.markdown-code')?.querySelector('pre code');
  if (!code) return;
  if (button.hasAttribute('data-wrap-code')) {
    const wrapped = button.closest('.markdown-code').toggleAttribute('data-wrap');
    button.setAttribute('aria-pressed', String(wrapped));
    return;
  }
  let message = '已复制';
  try {
    await navigator.clipboard.writeText(code.textContent);
  } catch {
    // 未授权剪贴板时，展开并选中即可手动复制。
    code.closest('details').open = true;
    const range = document.createRange();
    range.selectNodeContents(code);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    message = '请复制';
  }
  clearTimeout(resets.get(button));
  button.textContent = message;
  button.setAttribute('aria-label', message);
  resets.set(button, setTimeout(() => {
    button.textContent = '复制';
    button.setAttribute('aria-label', '复制代码');
  }, 1800));
});

import './markdown-plus.ts';
