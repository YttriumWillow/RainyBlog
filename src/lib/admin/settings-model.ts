import type { Settings } from '../site-schema';
import type { PaperRule } from '../archive-wall/binding';

export const panes = ['identity','navigation','pages','binding','reading','health','history'] as const;
export type Pane = typeof panes[number];
export function paneFromHash(hash: string): Pane {
  return panes.find(name => '#' + name === hash) ?? 'identity';
}

export function settingsPaneFor(path: string): Pane {
  switch (path.split('.')[0]) {
    case 'pages': return 'pages';
    case 'nav': return 'navigation';
    case 'binding': return 'binding';
    case 'reading': return 'reading';
    default: return 'identity';
  }
}

/** Only local custom-page links participate in a rename. Keep query strings and fragments intact. */
export function movedLink(href: string, from: string, to: string) {
  const path = href.split(/[?#]/, 1)[0];
  if (!from || (path !== '/p/' + from + '/' && path !== '/p/' + from)) return;
  return '/p/' + to + '/' + href.slice(path.length);
}

function normalizedRules(rules: Record<string, PaperRule>) {
  return Object.entries(rules).filter(([,v]) => Object.keys(v).length).sort(([a],[b])=>a.localeCompare(b));
}

/** Keep large Markdown bodies out of the serialization done on each edit. */
export function dirtyPanes(baseline: Settings, current: Settings): Pane[] {
  const dirty: Pane[] = [];
  const { nav, pages, reading, binding, ...identity } = current;
  const { nav: oldNav, pages: oldPages, reading: oldReading, binding: oldBinding, ...oldIdentity } = baseline;
  if (JSON.stringify(identity) !== JSON.stringify(oldIdentity)) dirty.push('identity');
  if (JSON.stringify(nav) !== JSON.stringify(oldNav)) dirty.push('navigation');
  if (pages.length !== oldPages.length || pages.some((p,i) => {
    const old = oldPages[i];
    return old.slug !== p.slug || old.title !== p.title || old.body !== p.body;
  })) dirty.push('pages');
  const rules = (value: Settings['binding']) => JSON.stringify({ ...value, categories: normalizedRules(value.categories) });
  if (binding !== oldBinding && rules(binding) !== rules(oldBinding)) dirty.push('binding');
  if (JSON.stringify(reading) !== JSON.stringify(oldReading)) dirty.push('reading');
  return dirty;
}
