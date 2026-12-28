/**
 * 文章编辑页的渐进增强：预览、上传图片、未保存离开提醒、草稿/发布状态联动。
 *
 * 页面本身是一个普通表单，没有 JS 也能保存。
 */
import '../../styles/autosave.css';
import { formatTime } from './timeline';
import { FIELD_NAMES, listRecords, recordKey, removeRecord, saveRecord, type RecoveryFields, type RecoveryRecord } from './autosave';

const form = document.querySelector<HTMLFormElement>('[data-post-form]');

if (form) {
  const body = form.querySelector<HTMLTextAreaElement>('[data-body]')!;
  const status = form.querySelector<HTMLElement>('[data-form-status]')!;
  const previewBox = form.querySelector<HTMLElement>('[data-preview-box]')!;
  const previewBtn = form.querySelector<HTMLButtonElement>('[data-preview]')!;
  const upload = form.querySelector<HTMLInputElement>('[data-upload]')!;
  const dirtyBadge = form.querySelector<HTMLElement>('[data-dirty-badge]');

  let isDirty = false;
  let isSubmitting = false;

  const recoveryKey = form.dataset.recoveryKey;
  const revision = form.dataset.revision ?? '';
  const newToken = () => typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('');
  let token = newToken();
  let tokenInput = form.querySelector<HTMLInputElement>('[name="recoveryToken"]');
  if (!tokenInput) {
    tokenInput = document.createElement('input');
    tokenInput.type = 'hidden';
    tokenInput.name = 'recoveryToken';
    form.append(tokenInput);
  }
  tokenInput.value = token;

  const field = (name: typeof FIELD_NAMES[number]) =>
    form.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`[name="${name}"]`);
  const readFields = (): RecoveryFields => {
    const fields: RecoveryFields = {};
    for (const name of FIELD_NAMES) {
      const input = field(name);
      if (input) fields[name] = input.value;
    }
    return fields;
  };
  const baseline = JSON.stringify(readFields());
  let timer = 0;
  let lastSaved = '';
  let panel: HTMLElement | undefined;
  let notice: HTMLElement | undefined;
  let candidates: HTMLElement | undefined;
  let storage: Storage | undefined;
  try { storage = window.localStorage; } catch { /* 浏览器可能禁用存储 */ }

  function flush() {
    window.clearTimeout(timer);
    if (!recoveryKey || !storage) return false;
    const fields = readFields();
    const snapshot = JSON.stringify(fields);
    if (snapshot === lastSaved) {
      try { if (storage.getItem(recordKey(recoveryKey, token))) return true; } catch { return false; }
    }
    if (snapshot === baseline && !lastSaved) return false;
    const record: RecoveryRecord = { version: 1, key: recoveryKey, token, revision, updatedAt: Date.now(), fields };
    if (saveRecord(storage, record)) {
      lastSaved = snapshot;
      if (notice) notice.textContent = '已备份到当前浏览器。请使用下方按钮保存到服务器。';
      return true;
    }
    if (notice) notice.textContent = '浏览器备份失败，请及时保存到服务器。';
    return false;
  }

  function queueBackup() {
    window.clearTimeout(timer);
    timer = window.setTimeout(flush, 500);
  }

  function beginRecord() {
    token = newToken();
    tokenInput!.value = token;
    lastSaved = '';
    isSubmitting = false;
  }

  function resumeEditing() {
    // 修改之后重新打开才重新计算，避免用户拿上一次的预览判断本次输入。
    for (const item of form!.querySelectorAll<HTMLDetailsElement>('.review[open]')) item.open = false;
    if (isSubmitting) beginRecord();
  }

  function review(label: string, direction: string, versions: () => [RecoveryFields, RecoveryFields]) {
    const details = document.createElement('details');
    details.className = 'review';
    const summary = document.createElement('summary');
    summary.textContent = label;
    const content = document.createElement('div');
    content.className = 'review-content';
    details.append(summary,content);
    details.addEventListener('toggle', async () => {
      if (!details.open) return;
      content.textContent = '正在比较…';
      try {
        const { renderReview } = await import('./review');
        if (!details.isConnected || !details.open) return;
        const [before, after] = versions();
        renderReview(content,before,after,direction);
      } catch {
        content.textContent = '暂时无法载入对比工具，当前输入已保留。';
      }
    });
    return details;
  }

  if (form.dataset.conflictSource) {
    const server = JSON.parse(form.dataset.conflictSource) as RecoveryFields;
    form.prepend(review('查看本次输入与服务器的差异', '服务器版本 → 当前表单', () => [server,readFields()]));
  }

  function renderCandidates() {
    if (!recoveryKey || !storage || !candidates || !panel) return;
    const records = listRecords(storage).filter(r => r.key === recoveryKey && r.token !== token);
    candidates.replaceChildren();
    panel.hidden = records.length === 0;
    for (const record of records) {
      const item = document.createElement('li');
      const label = document.createElement('span');
      const date = formatTime(record.updatedAt);
      label.textContent = `${date} · ${record.fields.title || '未命名文章'}${record.revision !== revision ? ' · 服务器版本已变化' : ''}`;
      const restore = document.createElement('button');
      restore.type = 'button';
      restore.textContent = '恢复此备份';
      restore.addEventListener('click', () => {
        if (!storage) return;
        const current = listRecords(storage).find(r => r.key === record.key && r.token === record.token);
        if (!current || JSON.stringify(current) !== JSON.stringify(record)) {
          renderCandidates();
          if (notice) notice.textContent = '备份已变化，请重新选择。';
          return;
        }
        const keep = JSON.stringify(readFields()) !== baseline;
        if (!window.confirm(keep ? '当前输入将另存为一份浏览器备份。确认将所选备份恢复到表单？' : '确认将这份备份恢复到表单？服务器上的版本会保持原样。')) return;
        if (keep) {
          if (!flush()) {
            if (notice) notice.textContent = '无法单独保存当前输入，已暂停恢复。请先复制或保存当前内容。';
            return;
          }
          beginRecord();
        }
        for (const name of FIELD_NAMES) {
          const input = field(name);
          if (input && record.fields[name] !== undefined) input.value = record.fields[name]!;
        }
        // 先恢复所有字段，再通知头图预览和其他监听器。
        for (const name of FIELD_NAMES) {
          const input = field(name);
          if (input && record.fields[name] !== undefined) {
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
        setDirty(true);
        flush();
        // 来源可能仍在其他标签页使用，仅由用户明确丢弃。
        if (notice) notice.textContent = keep ? '已恢复到表单。恢复前的输入和来源备份均已保留。' : '已恢复到当前表单。来源备份仍保留，可手动丢弃。';
        renderCandidates();
      });
      const discard = document.createElement('button');
      discard.type = 'button';
      discard.textContent = '丢弃';
      discard.addEventListener('click', () => {
        if (storage && window.confirm('确定永久丢弃这份浏览器备份？')) {
          if (!removeRecord(storage, record) && notice) notice.textContent = '备份已变化，请重新选择。';
          renderCandidates();
        }
      });
      const preview = review('查看差异', '当前表单 → 浏览器备份', () => [readFields(),record.fields]);
      item.append(label, restore, discard, preview);
      candidates.append(item);
    }
  }

  if (recoveryKey) {
    const statusbar = document.createElement('div');
    notice = document.createElement('p');
    notice.className = 'recovery-status';
    notice.setAttribute('role', 'status');
    notice.textContent = storage ? '修改后会在当前浏览器自动备份，7 天后失效并在下次访问时清理。' : '浏览器存储不可用，自动备份已停用。';
    statusbar.append(notice);
    panel = document.createElement('section');
    panel.className = 'recovery-panel';
    panel.hidden = true;
    const heading = document.createElement('p');
    heading.textContent = '发现浏览器备份。可先查看差异再恢复，时间按北京时间显示。';
    candidates = document.createElement('ul');
    panel.append(heading, candidates);
    form.prepend(statusbar, panel);
    renderCandidates();
    window.addEventListener('storage', event => {
      if (event.storageArea === storage) renderCandidates();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
      else renderCandidates();
    });
    window.addEventListener('pagehide', flush);
  }

  const setDirty = (dirty: boolean) => {
    isDirty = dirty;
    if (dirtyBadge) dirtyBadge.hidden = !dirty;
  };

  form.addEventListener('input', (event) => {
    if (event.target === upload || (event.target instanceof Element && event.target.closest('[data-hero-library], [data-hero-file]'))) return;
    resumeEditing();
    setDirty(true);
    queueBackup();
  });

  form.addEventListener('change', (event) => {
    if (event.target === upload || (event.target instanceof Element && event.target.closest('[data-hero-library], [data-hero-file]'))) return;
    resumeEditing();
    setDirty(true);
    queueBackup();
  });

  form.addEventListener('submit', (event) => {
    flush();
    isSubmitting = true;
    // 后续监听器仍可能取消提交，失败时保留本地备份和离开提醒。
    window.setTimeout(() => {
      if (event.defaultPrevented) isSubmitting = false;
    }, 0);
  });

  window.addEventListener('pageshow', () => { isSubmitting = false; });

  window.addEventListener('beforeunload', (event) => {
    if (!isDirty || isSubmitting) return;
    event.preventDefault();
  });

  /** 在光标处插入文字（没有选中内容时就是插在光标位置；有选中内容则替换它） */
  const insertAtCursor = (text: string) => {
    resumeEditing();
    const start = body.selectionStart ?? body.value.length;
    const end = body.selectionEnd ?? body.value.length;
    body.setRangeText(text, start, end, 'end');
    body.focus();
    setDirty(true);
    queueBackup();
  };

  previewBtn.addEventListener('click', async () => {
    status.textContent = '正在渲染…';
    try {
      // 地址结尾的斜杠不能省：站点配置了 trailingSlash: 'always'，
      // 少了它会先被 301 到带斜杠的地址，而 301 会把 POST 变成 GET
      const res = await fetch('/api/admin/preview/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ markdown: body.value }),
      });
      const json = (await res.json().catch(() => null)) as { html?: string; error?: string } | null;
      if (!res.ok || !json?.html) {
        status.textContent = json?.error ?? '预览失败';
        return;
      }
      previewBox.innerHTML = json.html;
      previewBox.hidden = false;
      status.textContent = '';
    } catch {
      status.textContent = '预览失败：连不上服务器';
    }
  });

  upload.addEventListener('change', async () => {
    const file = upload.files?.[0];
    if (!file) return;
    const data = new FormData();
    data.append('file', file);
    status.textContent = '正在上传…';
    try {
      const res = await fetch('/api/admin/upload/', { method: 'POST', body: data });
      const json = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!res.ok || !json?.url) {
        status.textContent = json?.error ?? '上传失败';
        return;
      }
      insertAtCursor(`![${file.name}](${json.url})`);
      status.textContent = '已插入';
    } catch {
      status.textContent = '上传失败：连不上服务器';
    } finally {
      // 清空选择，否则再选同一个文件不会触发 change
      upload.value = '';
    }
  });
}
