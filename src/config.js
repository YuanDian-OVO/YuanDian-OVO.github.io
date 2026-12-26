/**
 * 站点配置 —— 改这里就够了
 * 部署到自定义域名后，记得同时改 astro.config.mjs 里的 site。
 */
export const SITE = {
  name: '原点',
  nameEn: 'YUANDIAN',
  tagline: '写题、做小工具，偶尔记两笔',
  domain: 'yuandian-ovo.ccwu.cc',
  url: 'https://yuandian-ovo.ccwu.cc',
  author: '原点',
  email: 'hello@yuandian-ovo.ccwu.cc',
  github: 'YuanDian-OVO',
  since: 2025,
  description:
    '原点的个人网站。自己写的工具、数学和逻辑游戏，还有一些编程笔记。',
};

/** 主导航 */
export const NAV = [
  { href: '/', label: '首页' },
  { href: '/tools/', label: '工具' },
  { href: '/games/', label: '游戏' },
  { href: '/oi/', label: 'OI' },
  { href: '/notes/', label: '笔记' },
  { href: '/about/', label: '关于' },
];

/**
 * 工具分类 —— 新增分类在这里加一项，筛选条会自动出现
 * key 必须和工具 frontmatter 里的 category 对应
 */
export const CATEGORIES = [
  { key: 'text', label: '文本' },
  { key: 'code', label: '编码' },
  { key: 'oi', label: 'OI' },
  { key: 'image', label: '图像' },
  { key: 'calc', label: '计算' },
  { key: 'web', label: '网页' },
  { key: 'time', label: '时间' },
  { key: 'fun', label: '随机' },
];
