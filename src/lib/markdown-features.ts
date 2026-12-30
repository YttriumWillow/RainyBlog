/** Read the renderer's class names, without treating examples or quoted attributes as markup. */
export function markdownFeatures(html: string) {
  const features = { math: false, code: false };
  if (!html.includes('katex') && !html.includes('markdown-code')) return features;

  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>|<(?:span|div)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
  const attributes = /\s+([^\s=<>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const [tag] of html.matchAll(tags)) {
    if (!/^<(?:span|div)\b/i.test(tag)) continue;
    if (!tag.includes('katex') && !tag.includes('markdown-code')) continue;
    for (const [, name, double, single, bare] of tag.matchAll(attributes)) {
      if (name.toLowerCase() !== 'class') continue;
      const classes = (double ?? single ?? bare ?? '').split(/\s+/);
      features.math ||= classes.includes('katex');
      features.code ||= classes.includes('markdown-code');
      break;
    }
    if (features.math && features.code) break;
  }
  return features;
}
