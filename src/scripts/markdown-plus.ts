let tabId = 0;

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
      button.id = 'rainy-tab-' + ++tabId;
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

export function enhanceCodeFormatting(root: HTMLElement) {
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
}
