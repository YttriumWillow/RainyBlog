import { isImageSource, previewSrc } from '../images';
import { photoBrowser } from '../photo-browser';
import { uploadPhoto } from '../image-client';

const picker = document.querySelector<HTMLElement>('[data-hero-picker]');
if (picker) mountHero(picker);

function mountHero(root: HTMLElement) {
  const form = root.closest('form')!;
  const get = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-hero-${name}]`)!;
  const title = form.querySelector<HTMLInputElement>('[name="title"]')!;
  const address = root.querySelector<HTMLInputElement>('[name="hero"]')!;
  const focus = root.querySelector<HTMLInputElement>('[name="heroFocus"]')!;
  const dialog = get<HTMLDialogElement>('library');
  const preview = get('preview'), position = get('position'), status = get('status');
  const file = get<HTMLInputElement>('file');
  const open = get<HTMLButtonElement>('open'), upload = get<HTMLButtonElement>('upload'), clear = get<HTMLButtonElement>('clear');
  const browser = photoBrowser(dialog, () => address.value.trim(), src => {
    choose(src);
    dialog.close();
  });
  const section = root.closest('details');
  section?.addEventListener('toggle', () => { if (section.open) render(); });
  let timer = 0;

  function updateTitle() { get('title').textContent = title.value.trim() || '文章标题'; }
  function updateFocus() { preview.querySelector('img')!.style.objectPosition = '50% ' + focus.value + '%'; }

  function render() {
    clearTimeout(timer);
    const src = address.value.trim();
    preview.hidden = position.hidden = true;
    clear.hidden = !src;
    status.textContent = '';
    if (!src || (section && !section.open)) return;
    if (!isImageSource(src)) {
      status.textContent = '请填写站内路径或 HTTPS 图片地址。';
      return;
    }
    const image = new Image();
    image.alt = '';
    image.referrerPolicy = 'no-referrer';
    const current = () => image.parentElement === preview && address.value.trim() === src;
    image.onload = () => {
      if (current()) preview.hidden = position.hidden = false;
    };
    image.onerror = () => {
      if (current()) status.textContent = '头图暂时无法加载，请检查图片地址。';
    };
    preview.querySelector('img')!.replaceWith(image);
    updateTitle();
    updateFocus();
    image.src = previewSrc(src);
  }
  function choose(src: string) {
    if (address.value !== src) focus.value = '50';
    address.value = src;
    address.dispatchEvent(new Event('input', { bubbles: true }));
    render();
  }

  get('tools').hidden = false;
  title.addEventListener('input', updateTitle);
  focus.oninput = updateFocus;
  address.oninput = () => {
    clearTimeout(timer);
    timer = window.setTimeout(render, 400);
  };
  address.onchange = render;
  open.onclick = () => { dialog.showModal(); void browser.show(); };
  get('close').onclick = () => dialog.close();
  clear.onclick = () => { choose(''); address.focus(); };
  upload.onclick = () => file.click();
  file.onchange = async () => {
    const selected = file.files?.[0];
    if (!selected) return;
    file.value = '';
    clearTimeout(timer);
    status.textContent = '正在上传头图…';
    address.readOnly = open.disabled = upload.disabled = clear.disabled = true;
    try {
      choose((await uploadPhoto(selected)).src);
    } catch (error) {
      status.textContent = (error as Error).message;
    } finally {
      address.readOnly = open.disabled = upload.disabled = clear.disabled = false;
    }
  };
  form.addEventListener('submit', event => {
    if (!upload.disabled) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (section) section.open = true;
    status.textContent = '头图还在上传，请完成后再保存。';
    status.scrollIntoView({ block: 'nearest' });
  }, true);
  render();
}
