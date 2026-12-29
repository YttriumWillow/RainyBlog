import { formatTime } from './admin/timeline';

document.querySelectorAll<HTMLDetailsElement>('[data-config-history]').forEach(root => {
  const endpoint = '/api/admin/' + root.dataset.configHistory + '/';
  const select = root.querySelector<HTMLSelectElement>('[data-version]')!;
  const preview = root.querySelector<HTMLElement>('[data-version-preview]')!;
  const summary = root.querySelector<HTMLElement>('[data-version-summary]')!;
  const json = root.querySelector<HTMLElement>('[data-version-json]')!;
  const restore = root.querySelector<HTMLButtonElement>('[data-version-restore]')!;
  const status = root.querySelector<HTMLElement>('[data-version-status]')!;
  let loaded = false;
  let selected = 0;
  let busy = false;
  let revision = root.dataset.revision!;
  document.addEventListener('config-revision', event => {
    const detail = (event as CustomEvent<{ kind: string; revision: string }>).detail;
    if (detail.kind === root.dataset.configHistory) {
      revision = detail.revision;
      loaded = false;
      if (root.open) void load();
    }
  });
  async function load() {
    const request = ++selected;
    status.textContent = '正在读取历史版本…';
    try {
      const response = await fetch(endpoint + '?history=1');
      const data = await response.json() as { snapshots?: Array<{ id: string; createdAt: string; reason: string }>; error?: string };
      if (request !== selected) return;
      if (!response.ok || !data.snapshots) throw new Error(data.error || '无法读取历史版本。');
      select.replaceChildren(new Option('请选择', ''), ...data.snapshots.map(s =>
        new Option(formatTime(s.createdAt) + (s.reason === 'restore' ? ' · 恢复前备份' : ' · 保存前备份'), s.id)));
      preview.hidden = true;
      restore.disabled = true;
      loaded = true;
      status.textContent = data.snapshots.length ? '' : '暂无历史版本。';
    } catch (error) {
      status.textContent = (error as Error).message;
    }
  }
  root.addEventListener('toggle', () => { if (root.open && !loaded) void load(); });
  select.onchange = async () => {
    const request = ++selected;
    preview.hidden = true;
    restore.disabled = true;
    if (!select.value) return;
    status.textContent = '正在读取预览…';
    try {
      const response = await fetch(endpoint + '?snapshot=' + encodeURIComponent(select.value));
      const data = await response.json() as { snapshot?: { value: unknown }; error?: string };
      if (!response.ok || !data.snapshot) throw new Error(data.error || '无法读取版本。');
      if (request !== selected) return;
      const value = data.snapshot.value as {
        items?: Array<{ title?: string; src: string; featured?: boolean }>;
        books?: Record<string, unknown>;
        decors?: unknown[];
        categories?: string[];
        nav?: unknown[];
        pages?: unknown[];
        title?: string;
      };
      if (root.dataset.configHistory === 'gallery' && Array.isArray(value?.items)) {
        summary.textContent = `共 ${value.items.length} 张，${value.items.filter(i => i.featured).length} 张精选。\n` +
          value.items.map(i => i.title || i.src).join('、');
      } else if (root.dataset.configHistory === 'shelf-display' && value && typeof value === 'object') {
        summary.textContent = `自定义书目 ${Object.keys(value.books ?? {}).length} 本，摆件 ${value.decors?.length ?? 0} 件。` +
          (value.categories?.length ? ' 分类顺序：' + value.categories.join('、') : '');
      } else if (root.dataset.configHistory === 'settings' && value) {
        summary.textContent = (value.title || '默认设置') + ' · ' + (value.nav?.length ?? 0) + ' 个导航入口 · ' + (value.pages?.length ?? 0) + ' 个自定义页面';
      } else summary.textContent = '';
      json.textContent = JSON.stringify(value, null, 2);
      preview.hidden = false;
      restore.disabled = false;
      status.textContent = '';
    } catch (error) {
      if (request === selected) status.textContent = (error as Error).message;
    }
  };
  restore.onclick = async () => {
    if (busy || !select.value || !confirm('恢复此版本会替换当前已保存的配置。页面中尚未保存的改动将丢失。继续吗？')) return;
    busy = true;
    restore.disabled = select.disabled = true;
    status.textContent = '正在恢复…';
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', snapshotId: select.value, revision }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || '无法恢复版本。');
      document.dispatchEvent(new Event('config-restored'));
      location.reload();
    } catch (error) {
      status.textContent = (error as Error).message;
      busy = false;
      select.disabled = restore.disabled = false;
    }
  };
});
