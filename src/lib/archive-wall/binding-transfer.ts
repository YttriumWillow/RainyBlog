import { TONE_LABELS, type ResolvedBookVisual, type ShelfBookConfig } from './display';
import type { ShelfEntry } from './library';

const heights = { short: '矮', medium: '中等高度', tall: '高' };
const widths = { slim: '薄', normal: '中等厚度', thick: '厚' };
const trims = { plain: '留白', lines: '双线', diamond: '菱纹' };

export function bindingTransfer(dialog: HTMLDialogElement, entries: ShelfEntry[]) {
  const el = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>(`[data-transfer-${key}]`)!;
  const query = el<HTMLInputElement>('query');
  const category = el<HTMLSelectElement>('category');
  const size = el<HTMLInputElement>('size');
  const list = el('list');
  const apply = el<HTMLButtonElement>('apply');
  const all = el<HTMLButtonElement>('all');
  const clear = el<HTMLButtonElement>('clear');
  el('close').onclick = () => dialog.close();

  return (source: ShelfEntry, look: ResolvedBookVisual, books: Record<string, ShelfBookConfig>,
    accept: (ids: Set<string>, size: boolean) => void) => {
    const choices = entries.filter(entry => entry.id !== source.id);
    const selected = new Set<string>();
    el('title').textContent = source.title;
    el('look').textContent = [TONE_LABELS[look.tone], trims[look.trim], heights[look.heightKind], widths[look.widthKind]].join(' · ');
    query.value = '';
    category.value = choices.some(entry => entry.category === source.category && !books[entry.id]?.locked)
      ? source.category : '';
    size.checked = true;

    let visible: ShelfEntry[] = [];
    let enabled: ShelfEntry[] = [];
    function refresh() {
      const count = selected.size;
      const inView = enabled.reduce((n, entry) => n + Number(selected.has(entry.id)), 0);
      el('total').textContent = `已选 ${count} 本` + (count > inView ? ` · 其中 ${count - inView} 本在筛选外` : '');
      apply.disabled = clear.disabled = count === 0;
      all.disabled = !enabled.length;
      all.textContent = enabled.length && enabled.length === inView ? '取消全选匹配项' : `全选匹配项 (${enabled.length})`;
    }

    function append(start = 0) {
      const frag = document.createDocumentFragment();
      const end = Math.min(visible.length, start + 48);
      for (const entry of visible.slice(start, end)) {
        const label = document.createElement('label');
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.value = entry.id;
        check.checked = selected.has(entry.id);
        check.disabled = !!books[entry.id]?.locked;
        check.onchange = () => {
          if (check.checked) selected.add(entry.id);
          else selected.delete(entry.id);
          refresh();
        };
        const name = document.createElement('span');
        name.textContent = entry.title;
        const note = document.createElement('small');
        note.textContent = entry.category + (check.disabled ? ' · 锁定' : '');
        label.append(check, name, note);
        frag.append(label);
      }
      if (end < visible.length) {
        const more = document.createElement('button');
        more.type = 'button';
        more.textContent = `继续显示 · 还剩 ${visible.length - end} 本`;
        more.onclick = () => {
          more.remove();
          append(end);
          list.querySelectorAll<HTMLInputElement>('input')[end]?.focus();
        };
        frag.append(more);
      }
      list.append(frag);
    }

    function search() {
      const term = query.value.trim().toLowerCase();
      visible = choices.filter(e => (!category.value || e.category === category.value)
        && (!term || e.title.toLowerCase().includes(term)));
      enabled = visible.filter(e => !books[e.id]?.locked);
      list.textContent = visible.length ? '' : '没有找到其他书，换个分类或书名试试。';
      list.scrollTop = 0;
      append();
      refresh();
    }
    query.oninput = category.onchange = search;
    function sync() {
      for (const input of list.querySelectorAll<HTMLInputElement>('input')) input.checked = selected.has(input.value);
      refresh();
    }
    all.onclick = () => {
      const remove = enabled.every(entry => selected.has(entry.id));
      for (const { id } of enabled) {
        if (remove) selected.delete(id);
        else selected.add(id);
      }
      sync();
    };
    clear.onclick = () => { selected.clear(); sync(); };
    apply.onclick = () => {
      dialog.close();
      accept(selected, size.checked);
    };
    search();
    dialog.showModal();
  };
}
