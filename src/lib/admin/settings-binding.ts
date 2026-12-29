import { ruleSamples, type PaperRule, type Binding } from '../archive-wall/binding';

/** 所有分类共用一组控件，切换范围时保留各自的未保存值。 */
export function mountBinding(form: HTMLFormElement, binding: Binding) {
  const row = form.querySelector<HTMLElement>('[data-bind-rule]')!;
  const scope = row.querySelector<HTMLSelectElement>('[data-rule-scope]')!;
  const preset = row.querySelector<HTMLSelectElement>('[data-preset]')!;
  const fields = [...row.querySelectorAll<HTMLSelectElement>('[data-rule-key]')];
  const summary = form.querySelector<HTMLElement>('[data-rule-summary]')!;
  const list = form.querySelector<HTMLElement>('[data-rule-list]')!;
  const rules = new Map(Object.entries(binding.categories));
  const seed = form.querySelector<HTMLInputElement>('[name=seed]')!;
  const field = (s:HTMLSelectElement) => s.dataset.ruleKey as keyof PaperRule;
  let defaults = binding.defaults;
  function render() {
    const name = scope.value;
    row.dataset.bindRule = name;
    const rule = name ? rules.get(name) : defaults;
    for (const select of fields) {
      const prop = field(select);
      select.value = rule?.[prop] ?? '';
      const applied = [...select.options].find(o => o.value === defaults[prop]);
      select.options[0].text = name ? '默认 · ' + (applied?.text ?? '自动') : '自动';
    }
    summary.textContent = name
      ? (rule ? '当前分类单独设置，空白项沿用全架默认。' : '当前分类全部沿用全架默认。')
      : '未单独设置的分类都使用这组规则。自动厚度按字数决定。';
  }
  function refreshList() {
    list.replaceChildren();
    if (!rules.size) return;
    list.append('单独设置的分类');
    for (const key of rules.keys()) {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = key;
      button.onclick = () => { scope.value = key; render(); scope.focus(); };
      list.append(button);
    }
  }
  function update(rule: PaperRule) {
    if (!scope.value) defaults = rule;
    else if (Object.keys(rule).length) rules.set(scope.value,rule);
    else rules.delete(scope.value);
    render(); refreshList();
  }
  scope.onchange = render;
  for (const s of fields) {
    s.onchange = () => update(Object.fromEntries(fields.filter(f=>f.value).map(f=>[field(f),f.value])));
  }
  preset.onchange = () => {
    if (!preset.value) return;
    update(ruleSamples[preset.value] ?? {});
    preset.value = '';
  };
  form.querySelector<HTMLButtonElement>('[data-shuffle]')!.onclick = () => {
    seed.value = String(1 + Math.floor(Math.random() * 999999));
    seed.dispatchEvent(new Event('input', {bubbles:true}));
  };
  render(); refreshList();
  const input = (name:string) => (form.elements.namedItem(name) as HTMLSelectElement).value;
  return ():Binding => ({
    defaults, categories:Object.fromEntries(rules),
    density:Number(input('density')), speed:Number(input('speed')),
    seed:Number(seed.value), decor:input('decor') as Binding['decor'],
  });
}
