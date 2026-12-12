/**
 * 工具注册表
 * 加一个新工具只需两步：
 *   1. 在 src/pages/tools/<slug>.astro 下新建页面
 *   2. 在下面 TOOLS 数组里加一条，把 ready 改成 true
 * 列表页、筛选、导航都会自动更新。
 *
 * ready: false 的工具会显示为「筹备中」，不可点击。
 */
export const TOOLS = [
  {
    slug: 'geometry',
    title: '几何助手',
    en: 'GEOMETRY LAB',
    desc: '把几何题写成约束，让浏览器实时求解：拖点看联动、扫参数找最值。还能拍照识别题目。',
    category: 'calc',
    icon: 'ruler',
    tags: ['动态几何', '最值', '识别'],
    featured: true,
    ready: true,
  },
  {
    slug: 'audio',
    title: '视频转音频',
    en: 'VIDEO TO AUDIO',
    desc: '把视频里的音轨抽出来，转成 Opus / M4A / WAV。全程在浏览器里解码编码，文件不上传。',
    category: 'image',
    icon: 'play',
    tags: ['音轨提取', '转码', '本地'],
    featured: true,
    ready: true,
  },
  {
    slug: 'json',
    title: 'JSON 格式化',
    en: 'JSON FORMATTER',
    desc: '格式化、压缩、校验 JSON，出错时告诉你错在第几行第几列。',
    category: 'code',
    icon: 'hash',
    tags: ['格式化', '校验', '压缩'],
    featured: true,
    ready: true,
  },
  {
    slug: 'cpp',
    title: 'C++ 编译器',
    en: 'C++ COMPILER',
    desc: '写 C++ 直接编译运行，标准从 C++11 到 C++23 可选。代码会发到 wandbox.org 编译，不在本地执行。',
    category: 'code',
    icon: 'play',
    tags: ['C++', '编译运行'],
    ready: true,
  },
  {
    slug: 'base64',
    title: 'Base64',
    en: 'BASE64 CODEC',
    desc: '文本与 Base64 互转，支持中文和完整 UTF-8。',
    category: 'code',
    icon: 'key',
    tags: ['编码', 'UTF-8'],
    ready: true,
  },
  {
    slug: 'url',
    title: 'URL 编解码',
    en: 'URL ENCODER',
    desc: 'encodeURIComponent / decodeURIComponent，顺手把查询参数拆成表。',
    category: 'code',
    icon: 'link',
    tags: ['编码', '参数'],
    ready: true,
  },
  {
    slug: 'timestamp',
    title: '时间戳转换',
    en: 'TIMESTAMP',
    desc: '秒 / 毫秒时间戳与日期互转，本地时区和 UTC 一起显示。',
    category: 'time',
    icon: 'clock',
    tags: ['Unix', '时区'],
    featured: true,
    ready: true,
  },
  {
    slug: 'hash',
    title: '哈希计算',
    en: 'HASH',
    desc: 'SHA-1 / SHA-256 / SHA-384 / SHA-512，本地计算，文本不出浏览器。',
    category: 'code',
    icon: 'key',
    tags: ['SHA', '校验和'],
    ready: true,
  },
  {
    slug: 'color',
    title: '颜色转换',
    en: 'COLOR',
    desc: 'HEX、RGB、HSL 互转，附 WCAG 对比度检查。',
    category: 'image',
    icon: 'palette',
    tags: ['HEX', 'RGB', 'HSL'],
    featured: true,
    ready: true,
  },
  {
    slug: 'password',
    title: '密码生成',
    en: 'PASSWORD',
    desc: '用浏览器的加密随机数生成强密码，可调长度和字符集。',
    category: 'fun',
    icon: 'key',
    tags: ['随机', '安全'],
    ready: true,
  },
  {
    slug: 'uuid',
    title: 'UUID 生成',
    en: 'UUID',
    desc: '批量生成 v4 UUID，支持大写、去横线和一键复制。',
    category: 'fun',
    icon: 'dice',
    tags: ['v4', '批量'],
    ready: true,
  },
  {
    slug: 'text',
    title: '文本统计',
    en: 'TEXT COUNT',
    desc: '字数、字符数、行数、段落数和阅读时间，中英文分别统计。',
    category: 'text',
    icon: 'text',
    tags: ['字数', '阅读时间'],
    featured: true,
    ready: true,
  },
  {
    slug: 'regex',
    title: '正则测试',
    en: 'REGEX TEST',
    desc: '实时高亮匹配结果，列出每组的捕获内容，支持四种标志位。',
    category: 'code',
    icon: 'code',
    tags: ['正则', '匹配'],
    ready: false,
  },
  {
    slug: 'image',
    title: '图片转换',
    en: 'IMAGE CONVERT',
    desc: 'PNG / JPEG / WebP / AVIF 互换，能调质量看体积变化。全程在浏览器里解码编码，图片不上传。',
    category: 'image',
    icon: 'image',
    tags: ['PNG', 'WebP', '压缩'],
    ready: true,
  },
  {
    slug: 'diff',
    title: '文本对比',
    en: 'TEXT DIFF',
    desc: '逐行对比两段文本，标出新增、删除和修改的位置。',
    category: 'text',
    icon: 'layers',
    tags: ['diff', '对比'],
    ready: false,
  },
];

/** 按分类分组 */
export function groupByCategory(tools = TOOLS) {
  const map = new Map();
  for (const t of tools) {
    if (!map.has(t.category)) map.set(t.category, []);
    map.get(t.category).push(t);
  }
  return map;
}

export const READY = TOOLS.filter((t) => t.ready);
export const FEATURED = TOOLS.filter((t) => t.featured && t.ready);
export const COUNT = READY.length;
export const TOTAL = TOOLS.length;

/** 取单个工具定义，找不到返回 undefined */
export function getTool(slug) {
  return TOOLS.find((t) => t.slug === slug);
}
