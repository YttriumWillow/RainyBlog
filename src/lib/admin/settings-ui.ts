import { previewFonts } from './preview-fonts';
import { mountSiteFields } from './site-fields';
import { mountBinding } from './settings-binding';
import { dirtyPanes, paneFromHash, settingsPaneFor, type Pane } from './settings-model';
import type { Settings } from '../site-schema';

const root = document.querySelector<HTMLElement>('[data-settings]');
if (root) mount(root);

function mount(root: HTMLElement) {
  const initial = JSON.parse(root.querySelector('[data-settings-initial]')!.textContent!) as {
    config:Settings; revision:string; standardReading:Settings['reading'];
  };
  let { revision } = initial;
  const form = root.querySelector<HTMLFormElement>('[data-settings-form]')!;
  const save = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const discard = form.querySelector<HTMLButtonElement>('[data-discard]')!;
  const message = form.querySelector<HTMLOutputElement>('[data-settings-message]')!;
  const site = mountSiteFields(form.querySelector<HTMLElement>('[data-site-fields]')!, initial.config);
  const binding = mountBinding(form, initial.config.binding);
  const proof = form.querySelector<HTMLElement>('[data-reading-proof]')!;
  const sections = [...root.querySelectorAll<HTMLElement>('[data-pane]')];
  const links = [...root.querySelectorAll<HTMLAnchorElement>('[data-section-link]')];
  const control = (name: string) => form.elements.namedItem(name) as HTMLSelectElement | HTMLInputElement;
  const reading = ():Settings['reading'] => ({
    font:control('font').value as 'sans'|'serif',
    size:Number(control('size').value), leading:Number(control('leading').value), measure:Number(control('measure').value),
  });
  const read = ():Settings => ({...site(), reading: reading(), binding: binding()});
  let baseline = read(), saving = false, dirty:Pane[] = [], active:Pane = 'identity';
  let released = false;

  function select(id:Pane, push = false) {
    if (push && location.hash !== '#' + id) history.pushState(null,'','#' + id);
    active = id;
    for (const pane of sections) pane.hidden = pane.id !== id;
    for (const link of links) {
      if (link.hash === '#' + id) link.setAttribute('aria-current','location');
      else link.removeAttribute('aria-current');
    }
    if (id === 'history') root.querySelector<HTMLDetailsElement>('[data-config-history]')!.open = true;
    if (id === 'reading') {
      // 预览真实的前台字体，其他设置分区不下载整套字体。
      void previewFonts();
    }
    form.querySelector<HTMLElement>('.settings-commit')!.hidden = !dirty.length && (id === 'history' || id === 'health');
    if (push) window.scrollTo({ top:0, behavior:'instant' });
  }
  for (const link of links) link.onclick = e => {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const id = paneFromHash(link.hash);
    select(id,true);
    if (link.closest('[data-pane]')) root.querySelector<HTMLAnchorElement>('.settings-index [aria-current]')?.focus({preventScroll:true});
  };
  window.addEventListener('hashchange', () => select(paneFromHash(location.hash)));
  function refresh() {
    const current = read();
    const {font, size, leading, measure} = current.reading;
    proof.style.fontFamily = font === 'sans' ? "'Rainy Han Sans',var(--font-sans)" : "'Rainy Han Serif',var(--font-serif)";
    proof.style.fontSize = size ? size / 16 + 'rem' : '1.1rem';
    proof.style.lineHeight = String(leading);
    proof.style.maxWidth = measure + 'rem';
    dirty = dirtyPanes(baseline,current);
    for (const link of links) {
      const changed = dirty.includes(paneFromHash(link.hash));
      link.toggleAttribute('data-changed',changed);
      if (changed) link.setAttribute('aria-label',link.textContent!.trim() + '，未保存');
      else link.removeAttribute('aria-label');
    }
    discard.hidden = !dirty.length;
    discard.disabled = saving;
    save.disabled = saving || !dirty.length || !revision;
    save.textContent = saving ? '保存中…' : dirty.length > 1 ? '保存全部更改' : '保存设置';
    message.removeAttribute('data-error');
    message.textContent = !revision ? '设置读取异常，暂停保存。' : saving ? '正在保存…' :
      dirty.length ? dirty.length + ' 个分区有未保存的更改' : '已与站点同步。保存前自动备份。';
    form.querySelector<HTMLElement>('.settings-commit')!.hidden = !dirty.length && (active === 'history' || active === 'health');
  }
  form.querySelector<HTMLButtonElement>('[data-reset-reading]')!.onclick = () => {
    for (const [name,value] of Object.entries(initial.standardReading)) control(name).value = String(value);
    refresh();
  };
  discard.onclick = () => {
    if (saving || !dirty.length || !confirm('撤销所有分区尚未保存的更改，重新读取站点设置？')) return;
    released = true;
    location.reload();
  };
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  document.addEventListener('config-restored', () => { released = true; });
  window.addEventListener('beforeunload', event => {
    if (!released && (saving || dirty.length)) event.preventDefault();
  });
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's' || e.isComposing || root.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (!save.disabled) form.requestSubmit(save);
  });
  function reveal(input:HTMLElement) {
    const pane = input.closest<HTMLElement>('[data-pane]');
    if (pane) select(pane.id as Pane,true);
    const details = input.closest('details');
    if (details) details.open = true;
    input.focus();
  }
  function revealIssue(path:string) {
    const [name,index,part] = path.split('.');
    const pane = settingsPaneFor(path);
    select(pane,true);
    if (name === 'nav' || name === 'pages') {
      const row = form.querySelectorAll(name === 'nav' ? '.site-nav-row' : '.site-page-row')[Number(index)];
      const el = [...(row?.querySelectorAll<HTMLElement>('[data-part]') ?? [])].find(n=>n.dataset.part===part);
      if (el) reveal(el);
    } else {
      const input = [...form.querySelectorAll<HTMLElement>('[data-field]')].find(n=>n.dataset.field===(name==='links'?'github':name));
      if (input) reveal(input);
    }
  }
  form.noValidate = true;
  form.onsubmit = async e => {
    e.preventDefault();
    if (saving || !revision) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && focused.dataset.part === 'slug') {
      focused.dispatchEvent(new Event('change', {bubbles:true}));
    }
    const invalid = form.querySelector<HTMLInputElement>('input:invalid,select:invalid,textarea:invalid');
    if (invalid) { reveal(invalid); invalid.reportValidity(); return; }
    const submitted = read();
    if (!dirtyPanes(baseline,submitted).length) return;
    saving = true;
    refresh();
    try {
      const response = await fetch('/api/admin/settings/', {
        method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({revision, config:submitted}),
      });
      const result = await response.json();
      if (!response.ok || !result.revision) {
        if (result.field) revealIssue(result.field);
        throw new Error(response.status === 401 ? '登录已过期，请在新标签页登录后重试。' : result.error || '保存失败。');
      }
      revision = result.revision;
      baseline = submitted;
      document.dispatchEvent(new CustomEvent('config-revision', { detail:{kind:'settings',revision} }));
      document.querySelector('.desk-brand span')!.textContent = result.config?.title || submitted.title;
      saving = false;
      refresh();
      message.textContent = dirty.length ? '已保存提交的版本。本页还有新改动。' : '已保存。重新打开前台即可看到新设置。';
    } catch (error) {
      saving = false;
      refresh();
      message.setAttribute('data-error','');
      message.textContent = error instanceof TypeError ? '连接失败。改动仍在本页，请重试。' : (error as Error).message;
    }
  };
  refresh();
  select(paneFromHash(location.hash));
  form.inert = false;
}
