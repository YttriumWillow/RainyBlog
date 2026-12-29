import { movedLink } from './settings-model';
import { isImageSource, isUpload } from '../images';
import { uploadPhoto } from '../image-client';
import { photoBrowser, adminThumbnail } from '../photo-browser';

export interface SiteFieldsValue {
  title: string;
  tagline: string;
  description: string;
  author: string;
  logo: string;
  avatar: string;
  contact: string;
  links: Record<string,string>;
  nav: Array<{label:string;href:string}>;
  pages: Array<{slug:string;title:string;body:string}>;
}

export function mountSiteFields(root: HTMLElement, value: SiteFieldsValue) {
  const field = (key: string) => root.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-field="' + key + '"]')!;
  const navList = root.querySelector<HTMLElement>('[data-nav-list]')!;
  const pageList = root.querySelector<HTMLElement>('[data-page-list]')!;
  const dialog = root.querySelector<HTMLDialogElement>('[data-photo-dialog]')!;
  const status = root.querySelector<HTMLOutputElement>('[data-image-status]')!;
  const pageStatus = root.querySelector<HTMLOutputElement>('[data-page-status]')!;
  const write = (selector: string, text: string) => {
    const node = root.querySelector<HTMLElement>(selector)!;
    if (node.textContent !== text) node.textContent = text;
  };
  const links = { ...value.links };
  const notify = () => root.dispatchEvent(new Event('input', { bubbles: true }));
  for (const key of ['title','tagline','description','author','logo','avatar','contact'] as const) field(key).value = value[key] ?? '';
  field('github').value = links.github ?? '';

  function button(text: string, action: () => void) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text; b.onclick = action;
    return b;
  }
  function labeled(label: string, initial: string, key: string, multiline = false) {
    const wrapper = document.createElement('label');
    wrapper.append(document.createTextNode(label));
    const input = document.createElement(multiline ? 'textarea' : 'input');
    input.dataset.part = key; input.value = initial;
    if (input instanceof HTMLTextAreaElement) { input.rows = 10; input.maxLength = 160000; }
    else {
      input.required = true;
      if (key === 'slug') { input.maxLength = 80; input.pattern = '[a-z0-9]+(?:-[a-z0-9]+)*'; input.placeholder = '例如 projects'; input.title = '使用小写英文、数字和中间短横线'; }
      if (key === 'title') input.maxLength = 160;
      if (key === 'label') input.maxLength = 40;
      if (key === 'href') input.placeholder = '/archive/ 或 https://…';
    }
    wrapper.append(input);
    return wrapper;
  }
  function part(row: Element, key: string) {
    return row.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-part="' + key + '"]')!.value;
  }
  const navAdd = root.querySelector<HTMLButtonElement>('[data-nav-add]')!;
  const pageAdd = root.querySelector<HTMLButtonElement>('[data-page-add]')!;
  const navProof = root.querySelector<HTMLElement>('[data-nav-proof]')!;
  function updateNavigation() {
    navAdd.disabled = navList.childElementCount >= 24;
    const preview = [...navList.children].map((row, index) => {
      const label = part(row, 'label').trim() || '未命名';
      const buttons = row.querySelectorAll('button');
      buttons[0].disabled = index === 0;
      buttons[1].disabled = index === navList.childElementCount - 1;
      buttons[2].disabled = navList.childElementCount === 1;
      const item = document.createElement('span');
      item.textContent = label;
      return item;
    });
    navProof.replaceChildren(...preview);
  }
  function navRow(label = '', href = '', focus = true) {
    const row = document.createElement('div'); row.className = 'site-nav-row';
    const fields = document.createElement('div'); fields.className = 'site-nav-fields';
    fields.append(labeled('导航名称',label,'label'), labeled('链接地址',href,'href'));
    const actions = document.createElement('div'); actions.className = 'site-fields-actions';
    const up = button('上移', () => { if (row.previousElementSibling) { navList.insertBefore(row,row.previousElementSibling); notify(); } });
    const down = button('下移', () => { if (row.nextElementSibling) { navList.insertBefore(row.nextElementSibling,row); notify(); } });
    actions.append(up,down,button('移除', () => { if (navList.childElementCount > 1) { row.remove(); notify(); } }));
    row.append(fields,actions); navList.append(row);
    if (focus) { notify(); row.querySelector('input')!.focus(); }
  }
  const linksTo = (slug: string) => [...navList.children].filter(r=>movedLink(part(r,'href').trim(),slug,slug) !== undefined);
  function pageRow(slug = '', title = '', body = '', announce = true) {
    const row = document.createElement('details'); row.className = 'site-page-row';
    const summary = document.createElement('summary');
    const content = document.createElement('div');
    const idLabel = labeled('页面标识',slug,'slug');
    const id = idLabel.querySelector('input')!;
    const titleLabel = labeled('页面标题',title,'title');
    const name = titleLabel.querySelector('input')!;
    const address = document.createElement('small');
    const mark = document.createElement('output'); mark.setAttribute('role','status');
    const update = () => {
      const path = id.value.trim();
      summary.textContent = (name.value.trim() || '未命名页面') + (path ? '　/p/' + path + '/' : '');
      address.textContent = path ? '页面地址　/p/' + path + '/' : '标识使用小写英文、数字或中间短横线。';
    };
    let previous = slug;
    id.onchange = () => {
      const next = id.value.trim();
      if (next === previous || !id.validity.valid) return;
      if ([...pageList.children].some(item=>item !== row && part(item,'slug').trim() === next)) {
        mark.textContent = '页面标识已使用，请更换。'; return;
      }
      const matches = linksTo(previous);
      for (const nav of matches) {
        nav.querySelector<HTMLInputElement>('[data-part=href]')!.value = movedLink(part(nav,'href').trim(),previous,next)!;
      }
      previous = next;
      mark.textContent = matches.length ? '导航中的页面地址已同步更新。' : '';
      notify();
    };
    id.oninput = name.oninput = update;
    update();
    const actions = document.createElement('div'); actions.className = 'site-fields-actions';
    actions.append(button('加入导航', () => {
      const path = id.value.trim(), title = name.value.trim();
      if (!id.reportValidity() || !title) { mark.textContent = '请先填写有效的页面标识和标题。'; return; }
      if (linksTo(path).length) { mark.textContent = '该页面已在导航中。'; return; }
      if (navAdd.disabled) { mark.textContent = '导航最多 24 项，请先移除一项。'; return; }
      navRow(title,'/p/' + path + '/',false); notify(); mark.textContent = '已加入导航，保存后生效。';
    }),button('删除页面', () => {
      const matches = linksTo(previous);
      if (matches.length && matches.length === navList.childElementCount) {
        mark.textContent = '这是唯一的导航入口，请先添加其他导航。'; return;
      }
      if (!confirm('移除「' + (name.value || '未命名页面') + '」' + (matches.length ? '及对应的导航链接' : '') + '？保存设置后生效。')) return;
      for (const nav of matches) nav.remove();
      row.remove(); notify(); pageStatus.textContent = '已移除页面，保存前可撤销。';
    }));
    content.append(titleLabel,idLabel,address,labeled('正文 Markdown',body,'body',true),actions,mark);
    row.append(summary, content); pageList.append(row);
    row.open = announce || (value.pages.length === 1 && pageList.childElementCount === 1);
    if (announce) { pageStatus.textContent = ''; notify(); name.focus(); }
  }
  navList.replaceChildren(); pageList.replaceChildren();
  value.nav.forEach(n => navRow(n.label,n.href,false));
  value.pages.forEach(p => pageRow(p.slug,p.title,p.body,false));
  navAdd.onclick = () => navRow();
  pageAdd.onclick = () => pageRow();

  function refresh(event?: Event) {
    if (!event || event.target === root || navList.contains(event.target as Node)) {
      updateNavigation();
      pageAdd.disabled = pageList.childElementCount >= 64;
      root.querySelector<HTMLElement>('[data-page-empty]')!.hidden = !!pageList.childElementCount;
    }
    if (event?.target instanceof Element && event.target.closest('.site-page-row, .site-nav-row')) return;
    write('[data-proof-title]',field('title').value.trim() || '站点名称');
    write('[data-proof-tagline]',field('tagline').value);
    write('[data-proof-description]',field('description').value);
    write('[data-proof-author]',field('author').value);
  }
  root.addEventListener('input', refresh);
  refresh();

  type ImageKey = 'logo' | 'avatar';
  let selected: ImageKey = 'logo';
  function imagePreview(key: ImageKey) {
    const image = root.querySelector<HTMLImageElement>('[data-image="' + key + '"]')!;
    const src = field(key).value.trim();
    image.hidden = !src || !isImageSource(src);
    const images = key === 'logo' ? [image,root.querySelector<HTMLImageElement>('[data-proof-logo]')!] : [image];
    for (const target of images) {
      target.hidden = image.hidden;
      if (image.hidden) target.removeAttribute('src');
      else {
        const local = isUpload(src) || /^\/gallery\/cma-\d+\.jpg$/.test(src);
        const url = local ? adminThumbnail(src) : src;
        if (target.getAttribute('src') !== url) target.src = url;
      }
    }
  }
  function setImage(key: ImageKey, src: string) { field(key).value = src; imagePreview(key); notify(); }
  const browser = photoBrowser(dialog, () => field(selected).value, src => { setImage(selected,src); dialog.close(); });
  root.querySelector<HTMLButtonElement>('[data-photo-close]')!.onclick = () => dialog.close();
  for (const key of ['logo','avatar'] as const) {
    const file = root.querySelector<HTMLInputElement>('[data-file="' + key + '"]')!;
    imagePreview(key);
    field(key).addEventListener('input', () => imagePreview(key));
    root.querySelector<HTMLButtonElement>('[data-browse="' + key + '"]')!.onclick = () => {
      selected = key; dialog.showModal(); void browser.show();
    };
    root.querySelector<HTMLButtonElement>('[data-clear="' + key + '"]')!.onclick = () => setImage(key,'');
    const upload = root.querySelector<HTMLButtonElement>('[data-upload="' + key + '"]')!;
    upload.onclick = () => file.click();
    file.onchange = async () => {
      const chosen = file.files?.[0]; if (!chosen) return;
      upload.disabled = true; status.textContent = '正在上传…';
      try { const result = await uploadPhoto(chosen); setImage(key,result.src); status.textContent = '图片已上传。'; }
      catch (error) { status.textContent = (error as Error).message; }
      finally { upload.disabled = false; file.value = ''; }
    };
  }
  return () => ({
    title: field('title').value, tagline: field('tagline').value, description: field('description').value,
    author: field('author').value, logo: field('logo').value, avatar: field('avatar').value,
    contact: field('contact').value, links: { ...links, github: field('github').value },
    nav: [...navList.children].map(row => ({ label: part(row,'label'), href: part(row,'href') })),
    pages: [...pageList.children].map(row => ({ slug: part(row,'slug'), title: part(row,'title'), body: part(row,'body') })),
  });
}
