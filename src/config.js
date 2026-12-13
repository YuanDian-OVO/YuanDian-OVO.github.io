/**
 * 站点配置 —— 改这里就够了
 * 部署到自定义域名后，记得同时改 astro.config.mjs 里的 site。
 */
export const SITE = {
  name: '原点',
  nameEn: 'YUANDIAN',
  tagline: 'TOOLS & NOTES',
  domain: 'yuandian-ovo.ccwu.cc',
  url: 'https://yuandian-ovo.ccwu.cc',
  author: '原点',
  email: 'hello@yuandian-ovo.ccwu.cc',
  github: 'YuanDian-OVO',
  since: 2025,
  description:
    '一堆自己用得上、顺手也给你用的小工具。基本都在浏览器里跑，不登录、不埋点；只有 C++ 编译器和几何识别要联网。',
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
