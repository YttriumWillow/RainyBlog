/**
 * 写作后台（Sveltia CMS）的配置。
 * 仓库名和分支填好之后，后台就能直接读写这个仓库里的 Markdown 文件。
 */
export const cms = {
  /** 内容仓库：GitHub 的 owner/repo */
  repo: 'YttriumWillow/RainyBlog',
  branch: 'main',
} as const;
