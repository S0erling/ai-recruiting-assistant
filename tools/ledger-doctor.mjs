// CSV 体检：按 RFC4180 解析（尊重引号），检查列数/引号配对/状态枚举/序号
import fs from 'node:fs';
import path from 'node:path';

const P = process.argv[2] || path.resolve(import.meta.dirname, '../02-sourcing/dedup-ledger.csv');
const raw = fs.readFileSync(P, 'utf8');
const bom = raw.startsWith('\uFEFF');
const body = raw.replace(/^\uFEFF/, '');
const lines = body.split('\r\n');

// 单行解析：返回 {fields, quoteErrors}
function parseLine(line) {
  const fields = [];
  let cur = '';
  let inQ = false;
  let errs = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = false;
      } else cur += ch;
    } else if (ch === '"') {
      if (cur.length > 0) errs++; // 引号出现在字段中间
      inQ = true;
    } else if (ch === ',') {
      fields.push(cur); cur = '';
    } else cur += ch;
  }
  if (inQ) errs++; // 引号未闭合
  fields.push(cur);
  return { fields, errs };
}

const report = { bom, lines: lines.length, bad: [], states: {}, dup: [] };
const seen = new Map();

for (let i = 1; i < lines.length; i++) {
  const line = lines[i];
  if (!line.trim()) continue;
  const { fields, errs } = parseLine(line);
  // 九列为下限；第十列「最后动作」为可选扩展，不算异常
  if (errs || fields.length < 9) {
    report.bad.push({ line: i + 1, cols: fields.length, quoteErr: errs, name: fields[1] || '?', head: line.slice(0, 90) });
  }
  const st = (fields[5] || '').trim();
  report.states[st] = (report.states[st] || 0) + 1;
  const name = (fields[1] || '').trim();
  if (name) {
    const key = name + '|' + (fields[2] || '').trim();
    if (seen.has(key)) report.dup.push({ name, first: seen.get(key), now: i + 1 });
    else seen.set(key, i + 1);
  }
}

console.log('BOM            :', bom);
console.log('总行(含表头)    :', report.lines);
console.log('引号/列数异常   :', report.bad.length);
for (const b of report.bad) console.log(`   行${b.line} 列${b.cols} 引号错${b.quoteErr} ${b.name} :: ${b.head}`);
console.log('重名(同岗)      :', report.dup.length, report.dup.slice(0, 5));
console.log('状态分布        :', JSON.stringify(report.states));
