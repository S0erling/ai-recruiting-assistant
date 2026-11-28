#!/usr/bin/env node
/**
 * 沉淀自动结束：台账超过 3 天没有任何动作的候选人 → 状态写「未继续推进」（归「已结束」）。
 *
 * 口径（2026-11-28 用户定）：
 *   - 只管四个阶段：待初筛 / 待沟通 / 沟通中 / 待决策。面试及之后的阶段不处理。
 *   - 「有没有推进」只看台账第 10 列「最后动作」：状态变了、备注加了，都算动作。
 *     对方不回 → 我们没有动作 → 这一列不动 → 到点自动结束。「没有新消息回复」不需要单独判断。
 *   - 超过 3 天 = 今天 - 最后动作 > 3 天（即留满 3 个整天缓冲，第 4 天才结束）。
 *
 * 最后动作列（第 10 列，表头 `最后动作`）：
 *   台账原本只有九列，没有地方记录时间。首次运行时本脚本自动补上这一列，
 *   并把所有行统一回填为今天（2026-11-28 用户选的 A 方案：从今天起算，不追历史），
 *   因此首次运行不会结束任何人。之后由各写台账的脚本在改状态/加备注时刷新为当天。
 *
 * 幂等：已经是「未继续推进」的行不会重复处理；重复运行结果一致。
 * 原子写：临时文件 + rename，避免看板读到半截 CSV。
 *
 * 用法：
 *   node skills/recruit-board/scripts/sync-stale-status.mjs --workspace .           # 预览
 *   node skills/recruit-board/scripts/sync-stale-status.mjs --workspace . --apply   # 写入
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const STALE_STATUS = '未继续推进';
/** 只处理这四个阶段（statusStages 里的 id） */
const WATCHED_STAGES = new Set(['screen', 'contact', 'talking', 'decision']);
/** 超过这个天数才结束（留满 3 个整天，第 4 天动） */
const STALE_DAYS = 3;
const COL_STATUS = 5;
const COL_NOTE = 8;
const COL_LAST_ACTION = 9;
export const LAST_ACTION_HEADER = '最后动作';

const CN_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
});
const todayInCN = date => CN_DATE.format(date);

function pad(v) { return String(v).padStart(2, '0'); }
function stamp(date) {
  const d = new Date(date);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 读取 .statusStages（config 里的扩展映射）；缺失时退化为内置四阶段状态集 */
function loadStatusStages(workspace) {
  const file = path.join(workspace, '_shared', 'recruit-board.config.json');
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    return cfg.statusStages && typeof cfg.statusStages === 'object' ? cfg.statusStages : {};
  } catch { return {}; }
}

/** 没有 config 时的兜底：直接按状态字判断阶段 */
const FALLBACK_STAGE = new Map(Object.entries({
  未处理: 'screen', 未初筛: 'screen', 待初筛: 'screen',
  待沟通: 'contact', 信息不全: 'contact',
  初筛通过: 'talking', 第一轮沟通: 'talking', 第二轮沟通: 'talking', 第三轮沟通: 'talking',
  待确认: 'decision', 观望: 'decision', 待发邀约: 'decision'
}));

function stageOfStatus(status, statusStages) {
  if (Object.hasOwn(statusStages, status)) return statusStages[status];
  return FALLBACK_STAGE.get(status) ?? null;
}

/**
 * @param {object} options
 * @param {string} options.workspace 工作区根目录
 * @param {() => string} [options.now]
 * @param {boolean} [options.dryRun] true 时只报告不写盘
 */
export async function syncStaleStatus({ workspace, now = () => new Date().toISOString(), dryRun = false } = {}) {
  const ledgerPath = path.join(workspace, '02-sourcing', 'dedup-ledger.csv');
  if (!fs.existsSync(ledgerPath)) throw Object.assign(new Error('台账文件不存在'), { code: 'LEDGER_MISSING' });

  const csvFile = path.join(workspace, 'tools', '_csv.cjs');
  if (!fs.existsSync(csvFile)) throw Object.assign(new Error('未找到 tools/_csv.cjs'), { code: 'LEDGER_TOOL_MISSING' });
  const { readLedger, writeLedger } = createRequire(import.meta.url)(csvFile);

  const nowDate = new Date(now());
  const today = todayInCN(nowDate);
  const todayAt = Date.parse(`${today}T00:00:00+08:00`);
  const statusStages = loadStatusStages(workspace);

  const { bom, header, rows } = readLedger(ledgerPath);
  if (header.length < 9) throw Object.assign(new Error('台账列数不足，无法处理'), { code: 'LEDGER_INVALID' });

  // 首次运行：补第 10 列并把所有行回填今天（A 方案：从今天起算）
  const needsColumn = header.length < 10;
  if (needsColumn) header.push(LAST_ACTION_HEADER);

  const moved = [], skippedNoDate = [], seeded = [];
  for (const row of rows) {
    if (needsColumn || row.length <= COL_LAST_ACTION || !(row[COL_LAST_ACTION] || '').trim()) {
      row[COL_LAST_ACTION] = today;
      if (needsColumn) seeded.push((row[1] || '').trim());
    }
  }

  if (!needsColumn) {
    for (const row of rows) {
      const status = (row[COL_STATUS] || '').trim();
      if (!status || status === STALE_STATUS) continue;
      const stage = stageOfStatus(status, statusStages);
      if (!stage || !WATCHED_STAGES.has(stage)) continue;

      const lastAction = (row[COL_LAST_ACTION] || '').trim();
      const at = Date.parse(`${lastAction}T00:00:00+08:00`);
      if (!Number.isFinite(at)) { skippedNoDate.push({ name: (row[1] || '').trim(), status }); continue; }
      const days = Math.round((todayAt - at) / 86400000);
      if (days <= STALE_DAYS) continue;

      row[COL_STATUS] = STALE_STATUS;
      row[COL_LAST_ACTION] = today;
      const note = `${stamp(nowDate)} 超过${STALE_DAYS}天未推进（最后动作 ${lastAction}，共 ${days} 天），自动结束为${STALE_STATUS}`;
      const previous = (row[COL_NOTE] || '').trim();
      row[COL_NOTE] = previous ? `${note}｜${previous}` : note;
      moved.push({ name: (row[1] || '').trim(), role: (row[2] || '').trim(), from: status, days, lastAction });
    }
  }

  const changed = needsColumn || moved.length > 0;
  if (!changed || dryRun) {
    return { changed: false, dryRun, today, seededColumn: needsColumn, seeded: seeded.length, moved, skippedNoDate };
  }

  const backupBase = `dedup-ledger.bak-${stamp(nowDate).replace(/[-: ]/g, '').slice(0, 8)}.csv`;
  let target = path.join(path.dirname(ledgerPath), backupBase);
  let suffix = 1;
  while (fs.existsSync(target)) target = path.join(path.dirname(ledgerPath), backupBase.replace(/\.csv$/, `-${suffix++}.csv`));
  fs.copyFileSync(ledgerPath, target);

  const temp = `${ledgerPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeLedger(temp, header, rows);
    fs.renameSync(temp, ledgerPath);
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch { /* 清理失败不影响主流程 */ }
    throw Object.assign(new Error(`台账写入失败：${error.message}`), { code: 'LEDGER_WRITE_FAILED' });
  }

  return {
    changed: true, dryRun, today, seededColumn: needsColumn, seeded: seeded.length,
    moved, skippedNoDate, backup: path.basename(target), bom
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--workspace');
  const workspace = at !== -1 ? argv[at + 1] : process.cwd();
  if (!workspace || workspace.startsWith('--')) {
    process.stderr.write('用法：sync-stale-status.mjs [--workspace <目录>] [--apply]\n');
    process.exitCode = 1;
  } else {
    try {
      const r = await syncStaleStatus({ workspace: path.resolve(workspace), dryRun: !argv.includes('--apply') });
      if (r.seededColumn) {
        process.stdout.write(`首次运行：已补「最后动作」列，${r.seeded} 行回填为 ${r.today}（本次不结束任何人）\n`);
      }
      process.stdout.write(`扫描 ${r.today}，将结束 ${r.moved.length} 人\n`);
      for (const m of r.moved) process.stdout.write(`  ${m.name.padEnd(5)} ${m.from.padEnd(6)} 最后动作 ${m.lastAction}（${m.days} 天）\n`);
      if (r.skippedNoDate.length) process.stdout.write(`  日期无法解析（跳过）：${r.skippedNoDate.map(x => x.name).join('、')}\n`);
      if (!r.dryRun && r.changed) process.stdout.write(`已写台账，备份：${r.backup}\n`);
    } catch (error) {
      process.stderr.write(`沉淀结束失败：${error.message}\n`);
      process.exitCode = 1;
    }
  }
}
