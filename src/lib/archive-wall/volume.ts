import type { BookCover } from './display';

export interface VolumeNote {
  date: string;
  minutes: number;
  category: string;
  categoryUrl: string;
  summary: string;
  tags?: [string, string][];
  series?: string;
  hero?: string;
  focus?: number;
  cover?: BookCover & { ratio: string };
}

/** 所有书共用一份抽书卡片。只在真正选中一册时才创建图片和链接。 */
export function volumeCard(root: HTMLElement) {
  const data = root.querySelector('[data-volume-notes]')!;
  const template = root.querySelector<HTMLTemplateElement>('[data-volume-template]')!;
  const copy = root.querySelector<HTMLElement>('.volume-copy')!;
  let notes: Record<string, VolumeNote> | undefined;
  return (book: HTMLAnchorElement) => {
    notes ??= JSON.parse(data.textContent!) as Record<string, VolumeNote>;
    const note = notes[book.dataset.book!];
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    const find = <T extends HTMLElement>(selector: string) => fragment.querySelector<T>(selector)!;
    const category = find<HTMLAnchorElement>('.volume-meta a');
    category.textContent = note.category;
    category.href = note.categoryUrl;
    const time = find<HTMLTimeElement>('time');
    time.dateTime = time.textContent = note.date;
    find('.volume-meta span').textContent = `约 ${note.minutes} 分钟`;
    find('h2').textContent = book.title;
    find('p').textContent = note.summary;
    if (note.series) find('.volume-set').textContent = note.series;
    else find('.volume-set').remove();
    if (note.tags?.length) {
      const tags = find('.volume-tags');
      for (const [name, url] of note.tags) {
        const a = document.createElement('a');
        a.href = url;
        a.textContent = '#' + name;
        tags.append(a);
      }
    } else find('.volume-tags').remove();
    if (note.cover) {
      const image = new Image();
      image.className = 'volume-cover';
      image.hidden = true;
      image.alt = book.title + '的封面';
      image.referrerPolicy = 'no-referrer';
      image.dataset.src = note.cover.src;
      if (note.cover.style) image.dataset.coverStyle = note.cover.style;
      const focus = note.cover.fit === 'contain' ? 50 : note.cover.focus ?? 50;
      image.style.aspectRatio = note.cover.ratio;
      image.style.objectFit = note.cover.fit ?? 'cover';
      image.style.objectPosition = `${focus}% ${focus}%`;
      fragment.prepend(image);
    }
    if (note.hero) {
      const image = new Image();
      image.className = 'volume-hero';
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.style.objectPosition = `50% ${note.focus ?? 50}%`;
      image.onerror = () => image.remove();
      image.src = note.hero;
      fragment.prepend(image);
    }
    copy.replaceChildren(fragment);
    copy.scrollTop = 0;
  };
}
