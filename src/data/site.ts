export const site = {
  title: 'NewBlog',
  tagline: '一座线稿书架',
  description: '个人博客。技术、读书、随笔与生活，都放在同一座书架上。',
  author: '你的名字',
  // 社交链接，留空则不显示
  links: {
    github: '',
  },
  nav: [
    { label: '书架', href: '/' },
    { label: '归档', href: '/archive/' },
    { label: '标签', href: '/tags/' },
    { label: '关于', href: '/about/' },
  ],
} as const;
