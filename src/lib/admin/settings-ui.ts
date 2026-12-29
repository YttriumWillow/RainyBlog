import { mountSiteFields } from './site-fields';
import { ruleSamples, type PaperRule } from '../archive-wall/binding';
import type { Settings } from '../site-schema';

const root = document.querySelector<HTMLElement>('[data-settings]');
if (root) mount(root);

function mount(root: HTMLElement) {
  const initial = JSON.parse(root.querySelector('[data-settings-initial]')!.textContent!) as { config:Settings; revision:string };
  let { revision } = initial;
  const form = root.querySelector<HTMLFormElement>('[data-settings-form]')!;
  const save = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const message = form.querySelector<HTMLOutputElement>('[data-settings-message]')!;
  const site = mountSiteFields(form.querySelector<HTMLElement>('[data-site-fields]')!, initial.config);
  const rows = [...form.querySelectorAll<HTMLElement>('[data-bind-rule]')];
  const proof = form.querySelector<HTMLElement>('[data-reading-proof]')!;
  const control = (name:string) => form.elements.namedItem(name) as HTMLSelectElement | HTMLInputElement;
  const number = (name:string) => Number(control(name).value);
  const selects = (row:HTMLElement) => [...row.querySelectorAll<HTMLSelectElement>('[data-rule-key]')];
  const rule = (row:HTMLElement):PaperRule => Object.fromEntries(selects(row).filter(s=>s.value).map(s=>[s.dataset.ruleKey!,s.value]));
  const reading = () => ({font:control('font').value,size:number('size'),leading:number('leading'),measure:number('measure')});
  function snapshot() {
    const categories = rows.slice(1).map(row => [row.dataset.bindRule!,rule(row)] as const).filter(([,value])=>Object.keys(value).length);
    return JSON.stringify({
      ...site(), reading: reading(),
      binding: {
        defaults:rule(rows[0]), categories:Object.fromEntries(categories), density:number('density'),
        speed:number('speed'), seed:number('seed'), decor:control('decor').value,
      },
    });
  }
  let baseline = snapshot(), saving = false;
  function refresh() {
    const {font, size, leading, measure} = reading();
    proof.style.fontFamily = 'var(--font-' + font + ')';
    proof.style.fontSize = size ? size / 16 + 'rem' : 'inherit';
    proof.style.lineHeight = String(leading);
    proof.style.maxWidth = measure + 'rem';
    const dirty = baseline !== snapshot();
    save.disabled = saving || !dirty || !revision;
    message.textContent = !revision ? '设置读取异常，暂停保存。' : saving ? '正在保存…' :
      dirty ? '改动尚未保存。' : '保存前会自动备份设置。';
  }
  for (const row of rows) {
    const preset = row.querySelector<HTMLSelectElement>('[data-preset]')!;
    preset.onchange = () => {
      if (!preset.value) return;
      const sample = ruleSamples[preset.value] ?? {};
      for (const s of selects(row)) s.value = sample[s.dataset.ruleKey as keyof PaperRule] ?? '';
      preset.value = '';
      refresh();
    };
  }
  form.querySelector<HTMLButtonElement>('[data-shuffle]')!.onclick = () => {
    control('seed').value = String(1 + Math.floor(Math.random() * 999999));
    refresh();
  };
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  document.addEventListener('config-restored', () => { baseline = snapshot(); });
  window.addEventListener('beforeunload', event => {
    if (baseline !== snapshot()) event.preventDefault();
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (saving || !revision || baseline === snapshot()) return;
    const submitted = snapshot();
    saving = true;
    refresh();
    const status = await (async () => {
      try {
        const response = await fetch('/api/admin/settings/', {
          method:'POST', headers:{'content-type':'application/json'},
          body:JSON.stringify({revision,config:JSON.parse(submitted)}),
        });
        const result = await response.json();
        if (!response.ok || !result.revision) throw new Error(result.error || '保存失败。');
        revision = result.revision;
        baseline = submitted;
        document.dispatchEvent(new CustomEvent('config-revision', { detail:{kind:'settings',revision} }));
        return snapshot() === baseline ? '已保存。重新打开前台即可看到新设置。' : '已保存提交的版本。本页还有新改动。';
      } catch (error) { return (error as Error).message; }
    })();
    saving = false;
    refresh();
    message.textContent = status;
  };
  refresh();
}
