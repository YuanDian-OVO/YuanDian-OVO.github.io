import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

/**
 * 笔记集合 —— 在 src/content/notes/ 下新建 .md 文件即可，文件名就是网址
 * 例：src/content/notes/hello.md  →  /notes/hello/
 */
const notes = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/notes' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    tag: z.string().optional(),
    summary: z.string().optional(),
    draft: z.boolean().optional().default(false),
  }),
});

export const collections = { notes };
