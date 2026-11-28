/**
 * 看板「不发放邀约」：把候选人台账状态直接改成「已排除」（映射到「已结束」阶段）。
 *
 * 为什么单独一个模块：上游看板只能写 decisions（事项），不能写台账；
 * 而「人工审核不通过」必须落到台账状态上，否则看板的阶段统计和下一轮流程
 * 仍会把这个候选人当成待决策的人。
 *
 * 本地新增文件，不改动任何上游文件，升级时可原样保留。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

/** 台账第 6 列写入的状态字；ended 阶段已有 117 条在用，无需扩展映射 */
export const REJECT_STATUS = '已排除';
/** 只有处在「待决策」阶段的行允许被驳回 */
const REJECTABLE = new Set(['待确认', '观望', '待发邀约']);
const COL_STATUS = 5;
const COL_NOTE = 8;
/** 第 10 列「最后动作」：YYYY-MM-DD，供 sync-stale-status.mjs 判断沉淀 */
const COL_LAST_ACTION = 9;

const failure = (code, message, status = 400) => Object.assign(new Error(message), { code, status });

function loadCsv(root) {
  const file = path.join(root, 'tools', '_csv.cjs');
  if (!fs.existsSync(file)) throw failure('LEDGER_TOOL_MISSING', '未找到台账读写工具 tools/_csv.cjs', 500);
  return createRequire(import.meta.url)(file);
}

function parseCandidateId(candidateId) {
  if (typeof candidateId !== 'string' || !candidateId.trim() || candidateId.length > 400) {
    throw failure('REJECT_INPUT_INVALID', '候选人标识无效');
  }
  let parsed;
  try { parsed = JSON.parse(candidateId); } catch { throw failure('REJECT_INPUT_INVALID', '候选人标识无效'); }
  if (!Array.isArray(parsed) || parsed.length !== 2) throw failure('REJECT_INPUT_INVALID', '候选人标识无效');
  const [name, role] = parsed.map(value => typeof value === 'string' ? value.trim() : '');
  if (!name || !role) throw failure('REJECT_INPUT_INVALID', '候选人标识无效');
  return { name, role };
}

function stamp(now) {
  const date = now();
  const d = new Date(date);
  const pad = value => String(value).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 本地日期 YYYY-MM-DD，写进「最后动作」列 */
function todayOf(now) {
  const d = new Date(now());
  const pad = value => String(value).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * @param {object} options
 * @param {string} options.workspace 工作区根目录
 * @param {string} options.candidateId JSON 数组字符串 [姓名, 岗位]
 * @param {string} [options.reason] 人工补充原因
 * @param {() => string} [options.now]
 */
export async function rejectCandidate({ workspace, candidateId, reason, now = () => new Date().toISOString() }) {
  const { name, role } = parseCandidateId(candidateId);
  const { readLedger, writeLedger } = loadCsv(workspace);
  const ledgerPath = path.join(workspace, '02-sourcing', 'dedup-ledger.csv');
  if (!fs.existsSync(ledgerPath)) throw failure('LEDGER_MISSING', '台账文件不存在', 500);

  const { bom, header, rows } = readLedger(ledgerPath);
  if (header.length <= COL_NOTE) throw failure('LEDGER_INVALID', '台账列数不足，无法写状态', 500);

  // 同一人同岗位可能存在重复行（历史遗留），全部一并处理，否则看板去重后仍显示待决策
  const targets = rows.filter(row => (row[1] || '').trim() === name && (row[2] || '').trim() === role);
  if (!targets.length) throw failure('CANDIDATE_NOT_FOUND', `台账中找不到 ${name}（${role}），请先刷新页面`, 404);

  const rejected = targets.filter(row => REJECTABLE.has((row[COL_STATUS] || '').trim()));
  if (!rejected.length) {
    const current = (targets[0][COL_STATUS] || '').trim() || '空状态';
    throw failure('CANDIDATE_NOT_PENDING', `${name} 当前状态是「${current}」，不在待决策范围内，请刷新页面`, 409);
  }

  const previousStatuses = rejected.map(row => (row[COL_STATUS] || '').trim());
  const note = `${stamp(now)} 人工审核不通过，不发放面试邀约${reason ? `（${reason}）` : ''}`;
  const lastAction = todayOf(now);
  for (const row of rejected) {
    while (row.length <= COL_LAST_ACTION) row.push('');
    row[COL_STATUS] = REJECT_STATUS;
    row[COL_LAST_ACTION] = lastAction;
    const previous = (row[COL_NOTE] || '').trim();
    row[COL_NOTE] = previous ? `${note}｜${previous}` : note;
  }
  // 表头若非十列（老台账），补上「最后动作」列
  if (header.length <= COL_LAST_ACTION) header.push('最后动作');
  for (const row of rows) while (row.length < header.length) row.push('');

  // 与 tools/ledger-set.mjs 一致：改写前留一份带时间戳的备份
  const backupName = `dedup-ledger.bak-${stamp(now).replace(/[-: ]/g, '').slice(0, 8)}.csv`;
  const backup = path.join(path.dirname(ledgerPath), backupName);
  let suffix = 1;
  let target = backup;
  while (fs.existsSync(target)) target = backup.replace(/\.csv$/, `-${suffix++}.csv`);
  fs.copyFileSync(ledgerPath, target);

  // 原子写：先落到同目录临时文件再 rename。原地覆盖会 truncate 出空窗期，
  // 与看板的异步读取并发时会读到半截 CSV，整张台账被判为不可读。
  const temp = `${ledgerPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeLedger(temp, header, rows);
    fs.renameSync(temp, ledgerPath);
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch { /* 清理失败不影响主流程 */ }
    throw failure('LEDGER_WRITE_FAILED', `台账写入失败：${error.message}`, 500);
  }

  return {
    changed: true,
    name,
    role,
    previousStatuses,
    status: REJECT_STATUS,
    rows: rejected.length,
    backup: path.basename(target),
    bom
  };
}
