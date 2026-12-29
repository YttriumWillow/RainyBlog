import { isImageSource, previewSrc } from '../images';
import { uploadPhoto } from '../image-client';
import { photoBrowser } from '../photo-browser';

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

export function mountSiteFields(root: HTMLElement, value: SiteFieldsValue): () => SiteFieldsValue {
  const field = (key: string) => root.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-field="' + key + '"]')!;
  const navList = root.querySelector<HTMLElement>('[data-nav-list]')!;
  const pageList = root.querySelector<HTMLElement>('[data-page-list]')!;
  const dialog = root.querySelector<HTMLDialogElement>('[data-photo-dialog]')!;
  const status = root.querySelector<HTMLOutputElement>('[data-image-status]')!;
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
    if (input instanceof HTMLTextAreaElement) input.rows = 9;
    wrapper.append(input);
    return wrapper;
  }
  function part(row: Element, key: string) {
    return row.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-part="' + key + '"]')!.value;
  }
  function navRow(label = '', href = '', announce = true) {
    const row = document.createElement('div'); row.className = 'site-nav-row';
    const fields = document.createElement('div'); fields.className = 'site-nav-fields';
    fields.append(labeled('导航名称',label,'label'), labeled('链接地址',href,'href'));
    const actions = document.createElement('div'); actions.className = 'site-fields-actions';
    const up = button('上移', () => { if (row.previousElementSibling) { navList.insertBefore(row,row.previousElementSibling); notify(); } });
    const down = button('下移', () => { if (row.nextElementSibling) { navList.insertBefore(row.nextElementSibling,row); notify(); } });
    actions.append(up,down,button('删除', () => { row.remove(); notify(); }));
    row.append(fields,actions); navList.append(row);
    if (announce) notify();
  }
  function pageRow(slug = '', title = '', body = '', announce = true) {
    const row = document.createElement('div'); row.className = 'site-page-row';
    row.append(labeled('页面标识',slug,'slug'),labeled('页面标题',title,'title'),labeled('正文 Markdown',body,'body',true));
    const actions = document.createElement('div'); actions.className = 'site-fields-actions';
    actions.append(button('加入导航', () => {
      const slug = part(row,'slug').trim(), title = part(row,'title').trim();
      if (!slug || !title) { status.textContent = '请先填写页面标识和标题。'; return; }
      const href = '/p/' + slug + '/';
      if ([...navList.children].some(r => part(r,'href') === href)) { status.textContent = '该页面已在导航中。'; return; }
      navRow(title,href); status.textContent = '已加入导航。';
    }),button('删除页面', () => { row.remove(); notify(); }));
    row.append(actions); pageList.append(row);
    if (announce) notify();
  }
  navList.replaceChildren(); pageList.replaceChildren();
  value.nav.forEach(n => navRow(n.label,n.href,false));
  value.pages.forEach(p => pageRow(p.slug,p.title,p.body,false));
  root.querySelector<HTMLButtonElement>('[data-nav-add]')!.onclick = () => navRow();
  root.querySelector<HTMLButtonElement>('[data-page-add]')!.onclick = () => pageRow();

  type ImageKey = 'logo' | 'avatar';
  let selected: ImageKey = 'logo';
  function imagePreview(key: ImageKey) {
    const image = root.querySelector<HTMLImageElement>('[data-image="' + key + '"]')!;
    const src = field(key).value.trim();
    image.hidden = !src || !isImageSource(src);
    if (image.hidden) image.removeAttribute('src');
    else image.src = previewSrc(src);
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
