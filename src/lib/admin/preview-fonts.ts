import sheet from '../../styles/typefaces.css?url';

let loading: Promise<void> | undefined;

// Astro 会将直接导入的样式加入路由 CSS。只在预览时请求完整字体索引。
export function previewFonts() {
  if (!loading) loading = new Promise<void>(done => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = sheet;
    link.onload = () => done();
    link.onerror = () => { link.remove(); loading = undefined; done(); };
    document.head.append(link);
  });
  return loading;
}
