import type { PublishIssue } from './publish-check';

const fields = { description: '摘要', hero: '头图', cover: '书籍封面', body: '正文', volume: '系列卷号' } as const;
interface CheckResponse { issues?: PublishIssue[]; omitted?: number; error?: string }

export function mountPublishCheck(form: HTMLFormElement) {
  const check = form.querySelector<HTMLButtonElement>('[data-publish-check]')!;
  const publish = form.querySelector<HTMLButtonElement>('[data-save-publish]')!;
  const dialog = form.querySelector<HTMLDialogElement>('[data-publish-review]')!;
  if (typeof dialog.showModal !== 'function') return;
  const close = dialog.querySelector<HTMLButtonElement>('[data-publish-close]')!;
  const proceed = dialog.querySelector<HTMLButtonElement>('[data-publish-proceed]')!;
  const status = dialog.querySelector<HTMLElement>('[data-publish-status]')!;
  const issues = dialog.querySelector<HTMLElement>('[data-publish-issues]')!;
  let request: AbortController | undefined;
  let allowed = false;
  let reviewed = '';

  function input() {
    const data = new FormData(form);
    data.set(publish.name, publish.value);
    if (form.dataset.postId) data.set('postId', form.dataset.postId);
    const signature = JSON.stringify([...data.entries()]);
    return { data, signature };
  }

  function locate(issue: PublishIssue) {
    dialog.close();
    if (issue.field === 'body') {
      const body = form.querySelector<HTMLTextAreaElement>('[data-body]')!;
      if (!body.dispatchEvent(new CustomEvent('rainy:line', { cancelable: true, detail: issue.line }))) return;
      const before = body.value.split('\n').slice(0, Math.max(0, (issue.line ?? 1) - 1));
      const start = before.length ? before.join('\n').length + 1 : 0;
      body.focus();
      body.setSelectionRange(start, start);
      return;
    }
    const target = form.querySelector<HTMLElement>(issue.field === 'cover'
      ? '[data-binding-proof] > summary' : '[name="' + issue.field + '"]');
    const section = target?.closest('details');
    if (section) section.open = true;
    target?.focus();
  }

  function render(result: CheckResponse) {
    for (const issue of result.issues ?? []) {
      const item = document.createElement('li');
      const text = document.createElement('div');
      text.textContent = issue.message;
      if (issue.reference) {
        const reference = document.createElement('code');
        reference.textContent = issue.reference;
        text.append(reference);
      }
      const location = document.createElement('button');
      location.type = 'button';
      location.textContent = issue.line ? '正文第 ' + issue.line + ' 行' : fields[issue.field];
      location.addEventListener('click', () => locate(issue));
      item.append(location, text);
      issues.append(item);
    }
  }

  function submit() {
    dialog.close();
    allowed = true;
    try { form.requestSubmit(publish); }
    finally { allowed = false; }
  }

  async function review(autoSubmit: boolean) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const { data, signature } = input();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    let result: CheckResponse;
    proceed.hidden = true;
    issues.replaceChildren();
    status.textContent = '正在检查当前表单中的待发布内容…';
    if (!dialog.open) dialog.showModal();
    try {
      const response = await fetch('/api/admin/publish-check/', { method: 'POST', body: data, signal: controller.signal, redirect: 'error' });
      result = await response.json() as CheckResponse;
      if (!response.ok && !result.error) result.error = '暂时无法检查此版本。';
      if (!Array.isArray(result.issues) && !result.error) throw new Error();
    } catch {
      result = { error: '暂时无法检查此版本。可以继续，保存时仍会校验表单。' };
    } finally {
      window.clearTimeout(timeout);
    }
    if (request !== controller || !dialog.open) return;
    request = undefined;
    if (signature !== input().signature) {
      void review(autoSubmit);
      return;
    }
    reviewed = signature;
    if (autoSubmit && !result.error && !result.issues?.length) {
      submit();
      return;
    }
    const count = (result.issues?.length ?? 0) + (result.omitted ?? 0);
    status.textContent = result.error || (count
      ? '发现 ' + count + ' 项提示。可以返回修改，也可以继续。'
        + (result.omitted ? '当前显示前 ' + result.issues!.length + ' 项。' : '')
      : '当前版本已检查，没有发现问题。');
    render(result);
    proceed.textContent = (result.error || count ? '忽略提示并' : '') + (publish.textContent?.trim() || '继续发布');
    proceed.hidden = false;
  }

  // 只拦截按原表单规则会发布的提交，草稿按钮和键盘的默认提交照常生效。
  form.addEventListener('submit', event => {
    if (event.submitter !== publish || allowed || event.defaultPrevented) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!dialog.open) void review(true);
  }, true);
  check.addEventListener('click', () => {
    if (form.reportValidity()) void review(false);
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    request?.abort();
    request = undefined;
  });
  proceed.addEventListener('click', () => {
    if (reviewed !== input().signature) void review(false);
    else submit();
  });
  check.hidden = false;
}
