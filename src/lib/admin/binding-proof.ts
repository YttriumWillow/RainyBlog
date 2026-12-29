import { arrangeLibrary, type ShelfSource } from '../archive-wall/library';
import { BOOK_DEPTH, fitCover, printArea, type ShelfDisplayConfig } from '../archive-wall/display';
import { coverInk, spineInk, loadSpineFont } from '../archive-wall/lettering';
import { countWords } from '../content/reading';
import { BOARD_THICKNESS, TIER_HEIGHT } from '../archive-wall/path';
import { previewSrc } from '../images';

interface ProofData { postId?: string; source: ShelfSource; config: ShelfDisplayConfig; featured: boolean }

function mount(root: HTMLDetailsElement) {
  const form = root.closest<HTMLFormElement>('[data-post-form]');
  const dataNode = root.querySelector('[data-binding-data]');
  if (!form || !dataNode || root.dataset.mounted) return;
  const data = JSON.parse(dataNode.textContent || '{}') as ProofData;
  root.dataset.mounted = 'true';
  const cover = root.querySelector<HTMLElement>('[data-binding-cover]')!;
  const spine = root.querySelector<HTMLElement>('[data-binding-spine]')!;
  const status = root.querySelector<HTMLElement>('[data-binding-status]')!;
  let timer = 0, revision = 0;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
  const value = (name: string) => field(name)?.value ?? '';
  function render() {
    if (!root.open) return;
    const ticket = ++revision;
    const title = value('title').trim() || '未命名文章';
    const category = value('category').trim() || '其他';
    const body = value('body');
    const words = countWords(body);
    const slug = title.toLowerCase().match(/[a-z0-9]+/g)?.join('-') || 'post-preview';
    const id = data.postId || value('fileName').trim() || (value('date') || 'preview') + '-' + slug;
    const old = data.source.entries.find(e => e.id === data.postId);
    const entry = {
      ...(old ?? {}), id, title, category, words, date: value('date') || old?.date || '',
      series: value('series').trim() || undefined, volume: Number(value('volume')) || undefined,
      featured: data.featured || value('tags').split(/[,，]/).some(tag => tag.trim() === '精选'),
      hero: value('hero').trim(), heroFocus: Number(value('heroFocus') || 50)
    };
    const entries = data.source.entries.filter(e => e.id !== data.postId && e.id !== id);
    const insertion = entries.findIndex(e => e.date < entry.date ||
      (e.date === entry.date && e.id.localeCompare(id) > 0));
    entries.splice(insertion < 0 ? entries.length : insertion, 0, entry);
    const source: ShelfSource = { ...data.source, entries };
    const volume = arrangeLibrary(source, data.config).bays.flatMap(b => b.volumes).find(v => v.entry.id === id);
    if (!volume) { status.textContent = '暂时无法生成样张。'; return; }
    const visual = volume.visual;
    const height = (TIER_HEIGHT - BOARD_THICKNESS) * visual.heightPct / 100;
    cover.style.aspectRatio = BOOK_DEPTH + ' / ' + height;
    cover.style.height = spine.style.height = 'clamp(9rem,' + height / 10 + 'vw,' + height / 16 + 'rem)';
    cover.style.width = 'auto';
    spine.toggleAttribute('data-featured', !!visual.featured);
    cover.dataset.tone = spine.dataset.tone = visual.tone;
    cover.replaceChildren(coverInk(title, id, BOOK_DEPTH, height));
    spine.style.aspectRatio = visual.widthUnits + ' / ' + height;
    spine.replaceChildren(spineInk(title, visual.widthUnits, height, visual.band, false, visual.trim === 'diamond',volume.series));
    const locked = !!data.config.books[id]?.locked;
    status.textContent = (volume.series ? volume.series.name + ' · 第 ' + volume.series.number + ' 卷 · ' : '') + (locked ? '已锁定装帧' : '自动装帧规则') + (visual.cover ? ' · 图片封面' : ' · 线稿封面') + ' · ' + words + ' 字'
      + (data.postId || value('fileName').trim() ? '' : ' · 新文章的最终文件名可能影响样张');
    if (visual.cover) {
      const image = new Image();
      const bookCover = visual.cover;
      const area = printArea(height);
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.style.width = area.width * 100 / BOOK_DEPTH + '%';
      image.style.height = area.height * 100 / height + '%';
      image.style.left = area.left * 100 / BOOK_DEPTH + '%';
      image.style.top = area.top * 100 / height + '%';
      fitCover(image, bookCover);
      image.onload = () => {
        if (ticket !== revision || !root.open) return;
        cover.replaceChildren(coverInk(title, id, BOOK_DEPTH, height, true), image);
      };
      image.onerror = () => { if (ticket === revision) status.textContent += ' · 封面加载失败'; };
      image.src = previewSrc(bookCover.src);
    }
    void loadSpineFont([title]).then(() => {
      if (ticket !== revision || !root.open) return;
      spine.replaceChildren(spineInk(title, visual.widthUnits, height, visual.band, false, visual.trim === 'diamond',volume.series));
    });
  }
  function queue() {
    window.clearTimeout(timer);
    revision++;
    if (root.open) timer = window.setTimeout(render, 220);
  }
  root.addEventListener('toggle', () => { if (root.open) render(); else revision++; });
  form.addEventListener('input', queue);
  form.addEventListener('change', queue);
}
document.querySelectorAll<HTMLDetailsElement>('[data-binding-proof]').forEach(mount);
