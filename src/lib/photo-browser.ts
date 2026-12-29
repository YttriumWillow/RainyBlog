import { allUploads, galleryPhotos } from './image-client';

type Choice = { src: string; label: string; category?: string };

/** 后台图片统一取小图，内置作品和旧上传图也无需下载原件。 */
export const adminThumbnail = (src:string, trashed=false) =>
  '/api/admin/media/?thumb='+encodeURIComponent(src)+(trashed?'&trashed=1':'');

export function thumbnailTile(src:string, label:string, action:(tile:HTMLButtonElement)=>void) {
  const tile=document.createElement('button');
  tile.className='photo-tile'; tile.type='button'; tile.title=label;
  tile.setAttribute('aria-label',label);
  const image=document.createElement('img');
  image.alt=''; image.loading='lazy'; image.decoding='async'; image.src=adminThumbnail(src);
  image.onerror=()=>{ tile.disabled=true; image.alt='无法加载'; };
  tile.append(image); tile.onclick=()=>action(tile);
  return tile;
}

/** 封面和文章头图共用选图库。关闭窗口或切换来源后丢弃过时的请求。 */
export function photoBrowser(dialog: HTMLDialogElement, current: () => string | undefined, pick: (src: string) => void) {
  const tiles = dialog.querySelector<HTMLElement>('[data-photo-tiles]')!;
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('[data-source]')];
  const filter = dialog.querySelector<HTMLSelectElement>('[data-photo-category]')!;
  let version = 0;

  function highlight() {
    const selected = current();
    for (const tile of tiles.querySelectorAll<HTMLElement>('[data-url]')) {
      tile.setAttribute('aria-pressed', String(tile.dataset.url === selected));
    }
  }

  async function show(tab: 'gallery' | 'uploads' = 'gallery') {
    const ticket = ++version;
    for (const t of tabs) t.setAttribute('aria-pressed', String(t.dataset.source === tab));
    filter.hidden = true;
    filter.onchange = null;
    tiles.textContent = '正在读取…';
    try {
      const photos: Choice[] = tab === 'gallery'
        ? (await galleryPhotos()).items.map(({ src, title, featured, category }, i) => ({
          src, label: (title || '作品 ' + (i+1)) + (featured ? '' : '（未精选）'), category: category || '未分类',
        }))
        : (await allUploads()).map((src, i) => ({ src, label: '图片 ' + (i+1) }));
      if (ticket !== version) return;
      const names = new Set(photos.flatMap(item => item.category ? [item.category] : []));
      filter.replaceChildren(new Option('全部分类', ''), ...[...names].map(name => new Option(name, name)));
      filter.hidden = names.size < 2;
      const render = () => {
        const matches = photos.filter(photo => !filter.value || photo.category === filter.value);
        tiles.replaceChildren(...matches.map(({ src, label }) => {
          const tile = thumbnailTile(src, label, () => pick(src));
          tile.dataset.url = src;
          return tile;
        }));
        if (!matches.length) tiles.textContent = tab === 'gallery'
          ? '画廊暂时为空。可以直接上传，也可以到「管理画廊」添加图片。' : '还没有上传图片。';
        tiles.scrollTop = 0;
        highlight();
      };
      filter.onchange = render;
      render();
    } catch (error) {
      if (ticket === version) tiles.textContent = (error as Error).message;
    }
  }
  for (const tab of tabs) tab.onclick = () => void show(tab.dataset.source === 'uploads' ? 'uploads' : 'gallery');
  dialog.addEventListener('close', () => {
    version++;
    filter.onchange = null;
    tiles.replaceChildren();
  });
  return { show, highlight, tiles };
}
