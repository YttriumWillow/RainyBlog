/** Neighbours in the viewer's current filtered order, with wrapping. */
export function galleryNeighbours(urls: readonly string[], index: number): string[] {
  if (index < 0 || index >= urls.length || urls.length < 2) return [];
  const current = urls[index];
  return [...new Set([urls[(index + 1) % urls.length], urls[(index - 1 + urls.length) % urls.length]])]
    .filter(url => url !== current);
}

export function allowGalleryPrefetch(connection?: {
  saveData?: boolean; effectiveType?: string; downlink?: number; rtt?: number;
}, reducedData = false): boolean {
  if (reducedData || connection?.saveData) return false;
  if (connection?.effectiveType && ['slow-2g', '2g', '3g'].includes(connection.effectiveType)) return false;
  if (connection?.downlink !== undefined && connection.downlink > 0 && connection.downlink < 2) return false;
  if (connection?.rtt !== undefined && connection.rtt > 500) return false;
  return true;
}

type NetworkNavigator = Navigator & { connection?: Parameters<typeof allowGalleryPrefetch>[0] };

/** Prefetch only after the displayed image loads and navigation has settled. */
export function createGalleryPrefetch(urls: readonly string[]) {
  const cache = new Map<string, string>();
  let pending: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current = -1;
  function cancel() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending?.abort();
    pending = undefined;
  }
  function allowed() {
    return !document.hidden && navigator.onLine !== false &&
      allowGalleryPrefetch((navigator as NetworkNavigator).connection,
        window.matchMedia?.('(prefers-reduced-data: reduce)').matches ?? false);
  }
  function select(index: number) {
    cancel();
    current = index;
    return cache.get(urls[index]) ?? urls[index];
  }
  function loaded(index: number) {
    if (index !== current) return;
    const keep = new Set([urls[index], ...galleryNeighbours(urls, index)]);
    for (const [url, objectUrl] of cache) {
      if (!keep.has(url)) { URL.revokeObjectURL(objectUrl); cache.delete(url); }
    }
    cancel();
    if (!allowed()) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (current !== index || !allowed()) return;
      const controller = new AbortController();
      pending = controller;
      for (const url of galleryNeighbours(urls, index)) {
        if (cache.has(url)) continue;
        void fetch(url, { signal: controller.signal, priority: 'low' }).then(async response => {
          if (!response.ok || Number(response.headers.get('content-length')) > 12 * 1024 * 1024) return;
          const blob = await response.blob();
          if (controller.signal.aborted || current !== index || blob.size > 12 * 1024 * 1024) return;
          cache.set(url, URL.createObjectURL(blob));
        }).catch(() => { /* Prefetch is optional; the viewer can still load the original. */ });
      }
    }, 220);
  }
  function clear() {
    cancel();
    current = -1;
    for (const objectUrl of cache.values()) URL.revokeObjectURL(objectUrl);
    cache.clear();
  }
  function invalidate(url: string) {
    const objectUrl = cache.get(url);
    if (objectUrl) { URL.revokeObjectURL(objectUrl); cache.delete(url); }
  }
  return { select, loaded, clear, invalidate };
}
