export type CaseFiles = { name: string; input: File; answer: File };
export type PairRow = { name: string; input?: File; answer?: File; error?: string };
export type Pairing = { cases: CaseFiles[]; rows: PairRow[]; errors: string[]; ignored: number; bytes: number };

// Keep folder paths in the key: subtask1/1.in and subtask2/1.in are different cases.
export function pairSamples(files: File[]): Pairing {
  const groups = new Map<string, { inputs: File[]; answers: File[] }>();
  let ignored = 0;
  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    const match = /^(.*)\.(in|out|ans)$/i.exec(path);
    if (!match || !match[1]) { ignored++; continue; }
    const name = match[1];
    const group = groups.get(name) || { inputs: [], answers: [] };
    (match[2].toLowerCase() === 'in' ? group.inputs : group.answers).push(file);
    groups.set(name, group);
  }
  const rows: PairRow[] = [], cases: CaseFiles[] = [], errors: string[] = [];
  let bytes = 0;
  for (const name of [...groups.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0))) {
    const group = groups.get(name)!;
    const problems: string[] = [];
    if (Array.from(name).length > 200) problems.push('样例名称（含相对路径）不能超过 200 个字符');
    if (group.inputs.length !== 1) problems.push(group.inputs.length ? '输入文件重复' : '缺少 .in 输入');
    if (group.answers.length !== 1) problems.push(group.answers.length ? '答案重复（.out / .ans 只能保留一个）' : '缺少 .out / .ans 答案');
    for (const file of [...group.inputs, ...group.answers]) {
      bytes += file.size;
      if (file.size > 512 * 1048576) problems.push(`${file.name} 超过 512 MB`);
    }
    const row: PairRow = { name, input: group.inputs[0], answer: group.answers[0] };
    if (problems.length) { row.error = problems.join('；'); errors.push(`${name}：${row.error}`); }
    else cases.push({ name, input: row.input!, answer: row.answer! });
    rows.push(row);
  }
  if (!rows.length) errors.push('请选择同名的 .in 与 .out / .ans 文件');
  if (rows.length > 100) errors.push('一次最多测试 100 组');
  if (bytes > 2 * 1024 ** 3) errors.push('本批输入和答案合计不能超过 2 GB，请拆成多批');
  return { cases, rows, errors, ignored, bytes };
}
