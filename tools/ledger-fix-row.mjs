// 修复台账中被破坏的引号字段：对指定行，前 8 列按逗号切分，其余全部作为备注并重新包裹
// 用法: node ledger-fix-row.mjs --dry            只报告
//       node ledger-fix-row.mjs --apply          修复所有「引号/列数异常」行
import fs from 'node:fs';
import path from 'node:path';

const P = path.resolve(import.meta.dirname, '../02-sourcing/dedup-ledger.csv');
const APPLY = process.argv.includes('--apply');

const raw = fs.readFileSync(P, 'utf8');
const body = raw.replace(/^\uFEFF/, '');
const lines = body.split('\r\n');

function parseLine(line) {
  const fields = []; let cur = ''; let inQ = false; let errs = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += ch;
    } else if (ch === '"') { if (cur.length > 0) errs++; inQ = true; }
    else if (ch === ',') { fields.push(cur); cur = ''; }
    else cur += ch;
  }
  if (inQ) errs++;
  fields.push(cur);
  return { fields, errs };
}

const quoteIfNeeded = s => (/[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);

const fixed = [];
for (let i = 1; i < lines.length; i++) {
  const line = lines[i];
  if (!line.trim()) continue;
  const { fields, errs } = parseLine(line);
  // 九列以上即视为完整（第十列「最后动作」为可选扩展）
  if (!errs && fields.length >= 9) continue;

  // 前 8 列不含英文逗号，直接用前 8 个逗号切分
  const parts = line.split(',');
  if (parts.length < 9) { console.log(`跳过 行${i + 1}：逗号不足（${parts.length}）`); continue; }
  const head = parts.slice(0, 8);
  let memo = parts.slice(8).join(',').trim();
  // 清掉被剥坏后残留的首尾孤立引号（成对的引号才保留给包裹用）
  memo = memo.replace(/^"+/, '').replace(/"+$/, '').trim();

  const rebuilt = head.map((v, idx) => (idx === 7 ? v : quoteIfNeeded(v))).concat(quoteIfNeeded(memo)).join(',');

  const re = parseLine(rebuilt);
  fixed.push({ line: i + 1, name: head[1], before: fields.length, after: re.fields.length, errsAfter: re.errs });
  if (APPLY && !re.errs && re.fields.length >= 9) lines[i] = rebuilt;
}

console.log(`待修复 ${fixed.length} 行${APPLY ? '（已写入）' : '（只读预览）'}`);
for (const f of fixed) console.log(`   行${f.line} ${f.name}: 列 ${f.before} -> ${f.after}, 引号错误 ${f.errsAfter}`);

if (APPLY) {
  const bak = P.replace(/\.csv$/, `.bak-fix-${new Date().toTimeString().slice(0, 5).replace(':', '')}.csv`);
  fs.writeFileSync(bak, raw, 'utf8');
  fs.writeFileSync(P, (raw.startsWith('\uFEFF') ? '\uFEFF' : '') + lines.join('\r\n'), 'utf8');
  console.log('备份:', path.basename(bak));
}
