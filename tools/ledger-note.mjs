#!/usr/bin/env node
/**
 * 改台账状态与备注（引号感知，绝不破坏含逗号的备注）。
 *
 * 用法:
 *   node tools/ledger-note.mjs --names "张三,李四" --status 第二轮沟通 [--note "17:10 xxx"] [--prepend] [--dry]
 *   node tools/ledger-note.mjs --names "张三" --note "17:10 补充一句" --prepend    只加备注，不改状态
 *
 *   --prepend  把 --note 加到备注最前面（默认追加到末尾，用「｜」分隔）
 *   备注首部若已有 HH:MM，会被新备注的时间前缀覆盖（保持「备注以时间开头」的规范）
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readLedger, writeLedger, LEDGER_PATH } = require('./_csv.cjs');

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const DRY = argv.includes('--dry');

const names = (arg('--names', '') || '').split(',').map(s => s.trim()).filter(Boolean);
const status = arg('--status', '');
const note = arg('--note', '');
const prepend = argv.includes('--prepend');
const resume = arg('--resume', '');   // 写第 8 列「简历路径」，只能配单人

if (!names.length) { console.error('缺少 --names'); process.exit(2); }
if (!status && !note && !resume) { console.error('至少给 --status / --note / --resume'); process.exit(2); }
if (resume && names.length !== 1) { console.error('--resume 只能配单人，防止同一路径写进多行'); process.exit(2); }

const { bom, header, rows, lineCount } = readLedger(LEDGER_PATH);
const want = new Set(names);
const hits = [];
const FORCE = argv.includes('--force');
const skipped = [];

// 第 10 列「最后动作」：记录最后一次状态/备注变更的日期（YYYY-MM-DD），
// 供 skills/recruit-board/scripts/sync-stale-status.mjs 判断「超过 3 天未推进」。
const TODAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date());
if (header.length < 10) header.push('最后动作');
for (const r of rows) while (r.length < 10) r.push('');

for (const r of rows) {
  const name = (r[1] || '').trim();
  if (!want.has(name)) continue;
  // 保护：去重占位行（备注含「重复建档」）默认不参与任何修改，防止被按姓名批量改活
  if (!FORCE && /重复建档/.test(r[8] || '')) { skipped.push((r[0] || '').trim() + ':' + name); continue; }
  const before = { status: r[5], resume: r[7], note: r[8] };
  if (status) r[5] = status;
  if (resume) r[7] = resume;
  if (note) {
    const old = (r[8] || '').trim();
    if (prepend) r[8] = old ? `${note}｜${old}` : note;
    else r[8] = old ? `${old}｜${note}` : note;
  }
  r[9] = TODAY;
  hits.push({ name, before, after: { status: r[5], resume: r[7], note: r[8] } });
}

console.log(`匹配 ${hits.length} / ${lineCount - 1} 行${DRY ? '（只读预览，未写入）' : ''}`);
for (const h of hits) {
  const s1 = h.before.status === h.after.status ? h.after.status : `${h.before.status} → ${h.after.status}`;
  console.log(`  ${h.name.padEnd(6)} | ${s1}`);
  if (resume) console.log(`     简历: ${h.after.resume}`);
  if (note) console.log(`     备注: ${(h.after.note || '').slice(0, 90)}`);
}
const miss = names.filter(n => !hits.some(h => h.name === n));
if (miss.length) console.log('未找到:', miss.join(','));
if (skipped.length) console.log('已跳过去重占位行（如需强制修改加 --force）:', skipped.join(', '));

if (!DRY && hits.length) {
  const bak = LEDGER_PATH.replace(/\.csv$/, `.bak-${new Date().toTimeString().slice(0, 5).replace(':', '')}.csv`);
  fs.copyFileSync(LEDGER_PATH, bak);
  // 写临时文件再 rename：原地覆盖会 truncate 出空窗，看板异步读会撞进半截 CSV（LEDGER_UNREADABLE）
  const tmp = `${LEDGER_PATH}.tmp-${process.pid}`;
  writeLedger(tmp, header.join(','), rows);
  fs.renameSync(tmp, LEDGER_PATH);
  console.log('已写入，备份:', path.basename(bak));
}
