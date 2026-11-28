import { listDecisions, applyDecisionCommand } from '../../skills/recruit-board/scripts/decisions.mjs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 按脚本位置定位工作区根，不依赖你在哪个目录执行
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [command, ...rest] = process.argv.slice(2);
const data = await listDecisions(ROOT);
const items = data.items.filter(item => item.identity.questionKey === 'interview-invite');

const timeOf = item => {
  const match = /^\[(未询问时间|已定时间)(?:\s+([^\]]+))?\]\s*([\s\S]*)$/.exec(item.title);
  return match ? { kind: match[1], time: match[2] ?? '', brief: match[3] } : { kind: '未标记', time: '', brief: item.title };
};

if (command === 'list' || !command) {
  const rows = items.map(item => {
    const who = JSON.parse(item.identity.subjectKey);
    const part = timeOf(item);
    const action = item.actions.find(a => a.id === 'send-interview-invite');
    return {
      姓名: who[0], 岗位: who[1], 状态: item.state, 时间: part.kind === '已定时间' ? part.time : '未询问',
      动作: action ? action.status : '无', 事项: item.id, 备注: part.brief.slice(0, 60)
    };
  });
  const pending = rows.filter(row => row.状态 === 'decided' && row.动作 === 'pending');
  console.log(JSON.stringify({ 待发送: pending, 全部: rows }, null, 1));
} else if (command === 'done') {
  const [name, evidence] = rest;
  const item = items.find(entry => JSON.parse(entry.identity.subjectKey)[0] === name);
  if (!item) throw new Error(`未找到 ${name} 的面试审核事项`);
  const action = item.actions.find(a => a.id === 'send-interview-invite');
  if (!action) throw new Error(`${name} 没有待发送的邀约动作`);
  const outcome = await applyDecisionCommand(ROOT, 'action', {
    id: item.id, requestId: randomUUID(), expectedRevision: item.revision,
    actionId: 'send-interview-invite', status: 'done', evidence: evidence ?? '已在 BOSS 发送面试邀约'
  });
  console.log(JSON.stringify({ 姓名: name, 结果: outcome.item.followUp.status, revision: outcome.item.revision }, null, 1));
} else {
  throw new Error('用法：pending-invites.mjs list | done <姓名> <证据>');
}
