/**
 * 面试按天自动流转：面试日期早于今天（即「今天面试完的，第二天」）→ 台账状态写「面试结束」。
 *
 * 口径（2026-11-28 用户定）：
 *   只看日期，不看几点几分。面试日 = 今天 → 不动（当天还在面试）；
 *   面试日 < 今天 → 转「面试结束」。因此不存在「下午的面试上午就被转走」的问题。
 *
 * 面试日期来源（按优先级）：
 *   1) 03-interview/<姓名>.md 的「## 面试安排」表格里出现的日期（取最晚一个）
 *   2) 台账备注列里的日期（YYYY-MM-DD / MM-DD HH:MM / YYYY-MM-DD(周x)HH:MM，取最晚一个）
 * 两处都解析不到日期的行一律跳过，不凭猜测改状态。
 *
 * 只处理「已接受邀约 / 面试中」两种在途状态；已是「面试结束」的不会重复处理（幂等）。
 *
 * 本地新增文件，不改动任何上游文件。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const DONE_STATUS = '面试结束';
/** 允许被自动流转的在途状态：邀约已接受、面试进行中 */
const IN_FLIGHT = new Set(['已接受邀约', '面试中']);
/** 台账里的状态只可能在这几种里 */
const COL_STATUS = 5;
const COL_NOTE = 8;
/** 第 10 列「最后动作」：YYYY-MM-DD，供 sync-stale-status.mjs 判断沉淀 */
const COL_LAST_ACTION = 9;
/** 日期合理性窗口（天）：早于 180 天或晚于 60 天的日期视为噪声（简历路径、截止日期等） */
const WINDOW_BEFORE_DAYS = 180;
const WINDOW_AFTER_DAYS = 60;

const failure = (code, message, status = 500) => Object.assign(new Error(message), { code, status });

function loadCsv(root) {
  const file = path.join(root, 'tools', '_csv.cjs');
  if (!fs.existsSync(file)) throw failure('LEDGER_TOOL_MISSING', '未找到台账读写工具 tools/_csv.cjs');
  return createRequire(import.meta.url)(file);
}

const CN_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
});
/** 以中国时区取 YYYY-MM-DD；跨时区跑脚本也不会把「今天晚上」当成「昨天」 */
const todayInCN = date => CN_DATE.format(date);

function stamp(now) {
  const d = new Date(now());
  const pad = v => String(v).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 只取年月日，统一成 YYYY-MM-DD，用于字符串直接比较 */
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * 从自由文本里抽日期候选，返回 [{date:'YYYY-MM-DD', at:毫秒}]。
 * 只保留落在合理窗口内的，避免把简历路径里的日期当成面试日。
 */
function extractDates(text, today) {
  if (!text) return [];
  const todayAt = Date.parse(`${today}T00:00:00+08:00`);
  const min = todayAt - WINDOW_BEFORE_DAYS * 86400000;
  const max = todayAt + WINDOW_AFTER_DAYS * 86400000;
  const year = Number(today.slice(0, 4));
  const found = new Map();
  const add = (y, m, d) => {
    if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return;
    const date = iso(y, m, d);
    const at = Date.parse(`${date}T00:00:00+08:00`);
    if (!Number.isFinite(at) || at < min || at > max) return;
    found.set(date, at);
  };

  // 2026-11-26 / 2026-11-26 15:00 / 2026-11-26(周四)15:00
  for (const m of text.matchAll(/(20\d{2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})/g)) {
    add(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  // 11-26 16:00（无年份，补当前年）。要求后面跟时刻，避免误吃「序号-编号」这类
  for (const m of text.matchAll(/(?<![\d-])(\d{1,2})\s*-\s*(\d{1,2})\s+(?=\d{1,2}\s*:)/g)) {
    add(year, Number(m[1]), Number(m[2]));
  }
  return [...found.entries()].map(([date, at]) => ({ date, at }));
}

/** 取最晚的那个日期（面试安排通常比简历归档、首次沟通都晚） */
function latestDate(text, today) {
  const dates = extractDates(text, today);
  if (!dates.length) return null;
  return dates.reduce((a, b) => (b.at > a.at ? b : a)).date;
}

/** 解析面试档案「## 面试安排」段落；找不到段落就用全文 */
function readArchiveDate(root, name, today) {
  const file = path.join(root, '03-interview', `${name}.md`);
  if (!fs.existsSync(file)) return null;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const start = text.search(/^##\s*面试安排/m);
  if (start === -1) return latestDate(text, today);
  const rest = text.slice(start + 1);
  const next = rest.search(/^##\s/m);
  return latestDate(next === -1 ? rest : rest.slice(0, next), today);
}

/**
 * @param {object} options
 * @param {string} options.workspace 工作区根目录
 * @param {() => string} [options.now]
 * @param {boolean} [options.dryRun] true 时只报告不写盘
 */
export async function syncInterviewStatus({ workspace, now = () => new Date().toISOString(), dryRun = false }) {
  const ledgerPath = path.join(workspace, '02-sourcing', 'dedup-ledger.csv');
  if (!fs.existsSync(ledgerPath)) throw failure('LEDGER_MISSING', '台账文件不存在');

  const today = todayInCN(new Date(now()));
  const { readLedger, writeLedger } = loadCsv(workspace);
  const { header, rows } = readLedger(ledgerPath);
  if (header.length <= COL_NOTE) throw failure('LEDGER_INVALID', '台账列数不足，无法写状态');

  const moved = [], noDate = [];
  for (const row of rows) {
    const status = (row[COL_STATUS] || '').trim();
    if (!IN_FLIGHT.has(status)) continue;
    const name = (row[1] || '').trim();
    if (!name) continue;
    const interviewDate = readArchiveDate(workspace, name, today) || latestDate(row[COL_NOTE] || '', today);
    if (!interviewDate) { noDate.push({ name, status }); continue; }
    if (interviewDate >= today) continue; // 当天或未来：不动

    row[COL_STATUS] = DONE_STATUS;
    while (row.length <= COL_LAST_ACTION) row.push('');
    row[COL_LAST_ACTION] = today;
    const note = `${stamp(now)} 面试日(${interviewDate.slice(5)})已过，按天自动流转为${DONE_STATUS}`;
    const previous = (row[COL_NOTE] || '').trim();
    row[COL_NOTE] = previous ? `${note}｜${previous}` : note;
    moved.push({ name, role: (row[2] || '').trim(), from: status, interviewDate });
  }

  if (!moved.length || dryRun) {
    return { changed: false, today, dryRun, scanned: rows.length, moved, noDate };
  }

  // 老台账（九列）补上「最后动作」列，避免行宽不一致
  if (header.length <= COL_LAST_ACTION) header.push('最后动作');
  for (const row of rows) while (row.length < header.length) row.push('');

  // 改写前留一份带时间戳的备份（与 tools/ledger-set.mjs、candidate-reject.mjs 一致）
  const backupBase = `dedup-ledger.bak-${stamp(now).replace(/[-: ]/g, '').slice(0, 8)}.csv`;
  let target = path.join(path.dirname(ledgerPath), backupBase);
  let suffix = 1;
  while (fs.existsSync(target)) target = path.join(path.dirname(ledgerPath), backupBase.replace(/\.csv$/, `-${suffix++}.csv`));
  fs.copyFileSync(ledgerPath, target);

  // 原子写：原地覆盖会 truncate 出空窗期，看板并发读会读到半截 CSV
  const temp = `${ledgerPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeLedger(temp, header, rows);
    fs.renameSync(temp, ledgerPath);
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch { /* 清理失败不影响主流程 */ }
    throw failure('LEDGER_WRITE_FAILED', `台账写入失败：${error.message}`);
  }

  return { changed: true, today, dryRun, scanned: rows.length, moved, noDate, backup: path.basename(target) };
}

// 手动跑：node sync-interview-status.mjs --workspace <目录> [--apply]
// 不带 --apply 时只打印结果，不写台账。
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  const workspaceAt = argv.indexOf('--workspace');
  const workspace = workspaceAt !== -1 ? argv[workspaceAt + 1] : process.cwd();
  if (!workspace || workspace.startsWith('--')) {
    process.stderr.write('用法：sync-interview-status.mjs [--workspace <目录>] [--apply]\n');
    process.exitCode = 1;
  } else {
    try {
      const result = await syncInterviewStatus({ workspace: path.resolve(workspace), dryRun: !argv.includes('--apply') });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (!result.dryRun && result.changed) process.stdout.write(`已写台账，备份：${result.backup}\n`);
    } catch (error) {
      process.stderr.write(`面试状态同步失败：${error.message}\n`);
      process.exitCode = 1;
    }
  }
}
