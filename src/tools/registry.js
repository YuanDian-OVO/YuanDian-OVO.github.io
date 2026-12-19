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
    desc: '动态求解几何题，拖点观察、探索最值，支持拍照识题。',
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
    desc: '提取视频音轨，转为 Opus、M4A 或 WAV，文件不上传。',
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
    desc: '格式化、压缩与校验 JSON，精确定位错误。',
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
    desc: '在线编译运行 C++11–23，代码将提交至 wandbox.org。',
    category: 'code',
    icon: 'play',
    tags: ['C++', '编译运行'],
    ready: true,
  },
  {
    slug: 'judge',
    title: '大样例测试器',
    en: 'OI SAMPLE TESTER',
    desc: '放入 C++ 程序与多组样例，编译一次，批量运行并比对答案。',
    category: 'oi',
    icon: 'code',
    tags: ['OI', '大样例', '程序测试', '本地运行'],
    ready: true,
  },
  {
    slug: 'stress',
    title: '自动对拍器',
    en: 'OI STRESS TESTER',
    desc: '用生成器、标程和待测程序自动对拍，遇错停止并保存可复现的反例。',
    category: 'oi',
    icon: 'code',
    tags: ['OI', '对拍', '随机数据', '反例'],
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
    desc: 'URL 编码、解码，解析查询参数。',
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
    desc: '本地计算 SHA-1、SHA-256、SHA-384 与 SHA-512。',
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
    desc: '统计中英文字数、行数、段落与阅读时间。',
    category: 'text',
    icon: 'text',
    tags: ['字数', '阅读时间'],
    featured: true,
    ready: true,
  },
  {
    slug: 'image',
    title: '图片转换',
    en: 'IMAGE CONVERT',
    desc: '转换 PNG、JPEG、WebP、AVIF，调整画质与体积，图片不上传。',
    category: 'image',
    icon: 'image',
    tags: ['PNG', 'WebP', '压缩'],
    ready: true,
  },
  {
    slug: 'collage',
    title: '拼图与长图',
    en: 'IMAGE COLLAGE',
    desc: '把多张图片拼成长图或网格，调整顺序、间距与背景，本地导出。',
    category: 'image',
    icon: 'grid',
    tags: ['拼图', '长图', 'PNG', 'JPEG'],
    ready: true,
  },
  {
    slug: 'pdf',
    title: 'PDF 拆分与合并',
    en: 'PDF ORGANIZER',
    desc: '合并多个 PDF、提取指定页或重新排序，文件不上传。',
    category: 'text',
    icon: 'file',
    tags: ['PDF', '拆分', '合并', '页码'],
    ready: true,
  },
  {
    slug: 'pdf-docx',
    title: 'PDF 与 DOCX 互转',
    en: 'PDF ⇄ DOCX',
    desc: 'PDF 转可编辑 Word 或保版式文档，DOCX 转 PDF 直接下载或打印，全程本地处理。',
    category: 'text',
    icon: 'swap',
    tags: ['PDF', 'DOCX', 'Word', '互转', '本地'],
    featured: true,
    ready: true,
  },
  {
    slug: 'image-privacy',
    title: '图片隐私清理',
    en: 'IMAGE PRIVACY',
    desc: '查看照片的拍摄信息与定位，重新编码并移除附带元数据。',
    category: 'image',
    icon: 'image',
    tags: ['EXIF', '隐私', '定位', '照片'],
    ready: true,
  },
  {
    slug: 'markdown',
    title: 'Markdown 预览',
    en: 'MARKDOWN PREVIEW',
    desc: '左边写 Markdown，右边实时预览；支持标题、列表、代码块与表格，纯本地渲染。',
    category: 'text',
    icon: 'file',
    tags: ['Markdown', '预览', '实时'],
    featured: true,
    ready: true,
  },
  {
    slug: 'chart-maker',
    title: '图表生成器',
    en: 'CHART MAKER',
    desc: '粘贴表格数据，生成柱状图、折线图、饼图或堆叠柱状图，导出 PNG 与 SVG。',
    category: 'calc',
    icon: 'chart',
    tags: ['柱状图', '折线图', '饼图', '堆叠', 'SVG', 'Excel'],
    ready: true,
  },
  {
    slug: 'gpa-calculator',
    title: 'GPA 计算器',
    en: 'GPA CALCULATOR',
    desc: '按百分制成绩计算加权平均分与 4.0/5.0 GPA，支持目标分反推和自定义绩点规则。',
    category: 'calc',
    icon: 'target',
    tags: ['GPA', '绩点', '加权平均', '目标分', '绩点换算'],
    ready: true,
  },
  {
    slug: 'video-clip',
    title: '视频转 GIF 与截取片段',
    en: 'VIDEO TO GIF & CLIP',
    desc: '把视频转为 GIF，或按起止时间截取 MP4 片段；可调帧率与宽度，全程本地处理。',
    category: 'image',
    icon: 'film',
    tags: ['GIF', '视频截取', '帧率', '分辨率', 'MP4', '本地'],
    ready: true,
  },
  {
    slug: 'latex-screenshot',
    title: 'LaTeX 公式截图',
    en: 'LATEX SCREENSHOT',
    desc: '输入 LaTeX 实时预览，导出透明背景的高清 PNG 或可用于 Word 的 SVG 矢量图。',
    category: 'text',
    icon: 'sigma',
    tags: ['LaTeX', '公式', '截图', 'PNG', 'SVG', '透明背景', 'Word'],
    ready: true,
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
