import type { APIRoute } from 'astro';
import { cms } from '../../data/cms';
import { shelfConfig } from '../../data/shelf';

const categories = shelfConfig.rows
  .flatMap((r) => r.cells)
  .map((c) => c.category)
  .filter((c): c is string => !!c);

export const GET: APIRoute = ({ site }) => {
  const siteUrl = (site ?? new URL('https://blog.example.com')).origin;

  const yaml = `backend:
  name: github
  repo: ${cms.repo}
  branch: ${cms.branch}
  # GitHub 登录走同域名下的 OAuth 中转服务（见 deploy/auth/）
  base_url: ${siteUrl}
  auth_endpoint: auth

site_url: ${siteUrl}
media_folder: public/images/uploads
public_folder: /images/uploads
# 单人博客：保存即提交到 ${cms.branch}，随后自动部署
publish_mode: simple

collections:
  - name: posts
    label: 文章
    label_singular: 文章
    folder: src/content/posts
    create: true
    extension: md
    format: frontmatter
    slug: "{{year}}-{{month}}-{{day}}-{{slug}}"
    summary: "{{title}} · {{category}} · {{date}}"
    sortable_fields: [date, title, category]
    fields:
      - label: 标题
        name: title
        widget: string
      - label: 发布日期
        name: date
        widget: datetime
        format: YYYY-MM-DD
        time_format: false
      - label: 分类
        name: category
        widget: select
        options: [${categories.join(', ')}]
        default: ${categories.at(-1) ?? '其他'}
      - label: 标签
        name: tags
        widget: list
        default: []
        required: false
      - label: 摘要
        name: description
        widget: text
        required: false
      - label: 草稿
        name: draft
        widget: boolean
        default: false
      - label: 书架上的样子（可选）
        name: book
        widget: object
        required: false
        collapsed: true
        fields:
          - label: 高度（占格子净高的比例 0.3 ~ 1）
            name: height
            widget: number
            value_type: float
            min: 0.3
            max: 1
            required: false
          - label: 厚度（0.4 ~ 4）
            name: thickness
            widget: number
            value_type: float
            min: 0.4
            max: 4
            required: false
          - label: 平放
            name: flat
            widget: boolean
            required: false
          - label: 斜靠
            name: lean
            widget: boolean
            required: false
      - label: 正文
        name: body
        widget: markdown
`;

  return new Response(yaml, {
    headers: { 'content-type': 'text/yaml; charset=utf-8' },
  });
};
