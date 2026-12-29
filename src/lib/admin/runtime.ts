/** 诊断只在进程内短暂保留时间、模块和状态码。请求参数、正文和堆栈不进入后台界面。 */
type Incident = { at: string; area: string; status: number };
const recent: Incident[] = [];
export function recordFailure(path: string, status: number) {
  if (status < 500) return;
  const area = path.startsWith('/api/admin/') ? '后台接口' : path.startsWith('/admin/') ? '管理页面'
    : path.startsWith('/posts/') ? '文章' : path.startsWith('/uploads/') ? '媒体' : '公开站点';
  recent.unshift({ at: new Date().toISOString(), area, status });
  if (recent.length > 12) recent.length = 12;
}
export const recentFailures = () => recent.slice();
