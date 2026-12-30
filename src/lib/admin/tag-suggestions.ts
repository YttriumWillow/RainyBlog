const separator = /[,，、]/;
const fold = (value: string) => value.trim().normalize('NFC').toLowerCase();

function tokenAt(value: string, caret: number) {
  const from = caret === 0 ? 0 : Math.max(value.lastIndexOf(',', caret - 1), value.lastIndexOf('，', caret - 1),
    value.lastIndexOf('、', caret - 1)) + 1;
  const next = value.slice(caret).search(separator);
  return { from, to: next < 0 ? value.length : caret + next };
}

export function suggestTags(value: string, caret: number, names: string[]) {
  const { from, to } = tokenAt(value, caret);
  const query = fold(value.slice(from, caret));
  const active = fold(value.slice(from, to));
  const selected = new Set([...value.slice(0, from).split(separator), ...value.slice(to).split(separator)].map(fold));
  const prefix = [];
  const contains = [];
  for (const name of names) {
    const key = fold(name);
    if (key === active || selected.has(key) || !key.includes(query)) continue;
    selected.add(key);
    if (key.startsWith(query)) {
      prefix.push(name);
      if (prefix.length === 8) return prefix;
    } else if (contains.length < 8) contains.push(name);
  }
  return [...prefix, ...contains].slice(0, 8);
}

export function applyTag(value: string, caret: number, name: string) {
  const { from, to } = tokenAt(value, caret);
  const token = value.slice(from, to);
  const leading = token.match(/^\s*/)?.[0] ?? '';
  const start = value.slice(0, from) + leading + name;
  if (to === value.length) return { value: start + ', ', caret: start.length + 2 };
  const trailing = token.slice(leading.length).match(/\s*$/)?.[0] ?? '';
  return { value: start + trailing + value.slice(to), caret: start.length };
}

export function mountTagSuggestions(root: HTMLElement) {
  const input = root.querySelector<HTMLInputElement>('input')!;
  const list = root.querySelector<HTMLUListElement>('[data-tag-options]')!;
  const names = (JSON.parse(root.dataset.tags ?? '[]') as string[]).filter(name => !separator.test(name));
  if (!names.length) return;
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', list.id);
  let choices: string[] = [];
  let active = -1;
  let composing = false;
  let applying = false;
  const caret = () => input.selectionStart ?? input.value.length;

  function select(index: number) {
    active = index;
    for (const [i, item] of Array.from(list.children).entries()) item.setAttribute('aria-selected', String(i === index));
    const option = list.children[index];
    if (option) input.setAttribute('aria-activedescendant', option.id);
    else input.removeAttribute('aria-activedescendant');
  }

  function hide() {
    choices = [];
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    select(-1);
  }

  function choose(index: number) {
    const { value, caret: next } = applyTag(input.value, caret(), choices[index]);
    input.value = value;
    input.focus();
    input.setSelectionRange(next, next);
    hide();
    applying = true;
    try { input.dispatchEvent(new Event('input', { bubbles: true })); }
    finally { applying = false; }
  }

  function refresh() {
    if (applying || composing || document.activeElement !== input) return;
    choices = suggestTags(input.value, caret(), names);
    if (!choices.length) { hide(); return; }
    list.replaceChildren(...choices.map((name, index) => {
      const option = document.createElement('li');
      option.id = list.id + '-' + index;
      option.textContent = name;
      option.setAttribute('role', 'option');
      option.addEventListener('pointerdown', event => event.preventDefault());
      option.addEventListener('mousedown', event => event.preventDefault());
      option.addEventListener('click', () => choose(index));
      return option;
    }));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    select(-1);
  }

  input.addEventListener('focus', refresh);
  input.addEventListener('blur', hide);
  input.addEventListener('click', refresh);
  input.addEventListener('input', refresh);
  input.addEventListener('compositionstart', () => { composing = true; hide(); });
  input.addEventListener('compositionend', () => { composing = false; refresh(); });
  input.addEventListener('keyup', event => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) refresh();
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing || composing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (list.hidden) refresh();
      if (!choices.length) return;
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      select(active < 0 ? (down ? 0 : choices.length - 1) : (active + (down ? 1 : choices.length - 1)) % choices.length);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      hide();
    }
  });
}
