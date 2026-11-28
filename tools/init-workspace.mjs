#!/usr/bin/env node
/**
 * init-workspace.mjs —— 新机器克隆模板后，一条命令补齐运行所需文件（幂等）
 *
 * 为什么需要它：台账（02-sourcing/dedup-ledger.csv）与 runtime/ 下的运行产物都被
 * .gitignore 排除，clone 下来是缺的；看板按固定路径读台账，缺文件会直接报错。
 * 本脚本只补「空骨架」，已有数据一律不动，可重复执行。
 *
 * 用法：
 *   node tools/init-workspace.mjs          # 补齐目录与空台账
 *   node tools/init-workspace.mjs --dry    # 只报告将要做什么
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry');

// 十列与 skills/recruit-board/model.mjs 的 LEDGER_COLUMNS 对齐，改动须同步
const LEDGER = '02-sourcing/dedup-ledger.csv';
const HEADER = '序号,姓名,应聘岗位,现职/背景,评级,状态,来源轮次,简历路径,备注,最后动作';
const DIRS = [
  '02-sourcing', '03-interview', '04-offer', '05-onboarding',
  'runtime/resumes', 'runtime/logs', 'runtime/reports', 'runtime/tmp', 'runtime/outbox',
  'runtime/recruit-board/decisions', 'runtime/recruit-board/roles', 'runtime/recruit-board/runs',
  'runtime/recruit-board/events', 'runtime/recruit-board/materials'
];

const created = [], kept = [], warns = [];

for (const dir of DIRS) {
  const target = path.join(ROOT, dir);
  if (fs.existsSync(target)) continue;
  if (!DRY) fs.mkdirSync(target, { recursive: true });
  created.push(dir);
}

const ledgerFile = path.join(ROOT, LEDGER);
if (!fs.existsSync(ledgerFile)) {
  // 与现有台账保持一致的编码：UTF-8 BOM + CRLF
  const body = '\uFEFF' + HEADER + '\r\n';
  if (!DRY) fs.writeFileSync(ledgerFile, body, 'utf8');
  created.push(`${LEDGER}（空表头）`);
} else {
  const text = fs.readFileSync(ledgerFile, 'utf8').replace(/^\uFEFF/, '');
  const rows = text.split(/\r?\n/).filter(line => line.trim().length > 0);
  const columns = (rows[0] ?? '').split(',').length;
  kept.push(`${LEDGER}（${Math.max(rows.length - 1, 0)} 行，${columns} 列）`);
  if (columns !== 10) warns.push(`台账表头是 ${columns} 列，看板要求 10 列（末尾缺「最后动作」会读写错位）`);
}

if (!fs.existsSync(path.join(ROOT, '_shared/recruit-board.config.json'))) {
  warns.push('缺少 _shared/recruit-board.config.json：扩展状态映射不可用，看板会退回内置状态集');
}

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) warns.push(`当前 Node ${process.versions.node}，本系统要求 22 或更高`);

console.log(DRY ? '【预演，未写盘】' : '【已执行】');
console.log(created.length ? `已补齐：${created.join('、')}` : '已补齐：无（结构完整）');
if (kept.length) console.log(`保留原样：${kept.join('、')}`);
if (warns.length) console.log('注意：\n  - ' + warns.join('\n  - '));
console.log('\n下一步：');
console.log('  1) 核对 CONTEXT.md 的岗位表（新账号在招岗位可能不同）');
console.log('  2) 双击 start-board.bat 起看板，端口被占就改文件里的 PORT');
console.log('  3) node tools/board-url.mjs --port <端口> 取带 workspace 参数的新链接');
