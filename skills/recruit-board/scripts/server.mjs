import http from 'node:http';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { assertRunId } from '../model.mjs';
import { MAX_FILE_BYTES, readSnapshot, resolveWorkspace, workspaceKeyForRoot } from './reader.mjs';
import { readCandidateDetail, readCandidateDocument } from './records.mjs';
import { readRoleInfo, setRoleStatus, setRoleAlias } from './roles.mjs';
import { listCandidateMaterials, setCandidateMaterials } from './materials.mjs';
import { readRunActivity, readRunHighlights, readRunResults } from './results.mjs';
import { readWorkspaceOverview } from './overview.mjs';
import { actionError } from './actions.mjs';
import { applyDecisionCommand, readDecision } from './decisions.mjs';
import { rejectCandidate } from './candidate-reject.mjs';
import { syncInterviewStatus } from './sync-interview-status.mjs';
import { syncStaleStatus } from './sync-stale-status.mjs';

const WEB_DECISION_OPS = new Set(['decide', 'snooze', 'revise', 'reopen', 'cancel', 'resolve-history']);
const DECISION_MESSAGES = {
  decide: '决定已记录，待下一轮执行',
  snooze: '事项已暂缓',
  revise: '决定已修订，待下一轮执行',
  reopen: '事项已重新打开',
  cancel: '事项已取消',
  'resolve-history': '历史事项已核对'
};

const publicRoot = fileURLToPath(new URL('../public/', import.meta.url));
const vendorRoot = path.resolve(publicRoot, 'vendor', 'ui-sdk-core');

function resolveVendorAsset(pathname) {
  let relPath;
  try { relPath = decodeURIComponent(pathname.slice('/vendor/ui-sdk-core/'.length)); }
  catch { return null; }
  if (!relPath || relPath.includes('\0') || relPath.includes('\\')) return null;
  const segments = relPath.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) return null;
  const resolved = path.resolve(vendorRoot, ...segments);
  return resolved.startsWith(vendorRoot + path.sep) && resolved.endsWith('.js') ? resolved : null;
}
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/live.mjs', ['live.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/model.mjs', ['../model.mjs', 'text/javascript; charset=utf-8']]
]);
const securityHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  // frame-src 'self'：面试审核里用 iframe 内嵌同源的候选人 PDF 简历。
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
};
// 简历文件要给同源 iframe 读，单独放行 frame-ancestors，其余限制照旧。
const embeddableHeaders = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'"
};

async function readJsonRequest(request, fields = ['role', 'status', 'revision'], invalidCode = 'ROLE_INPUT_INVALID') {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? '')) throw Object.assign(new Error('保存请求必须使用 JSON'), { code: 'JSON_REQUIRED', status: 415 });
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 32768) throw Object.assign(new Error('保存请求超过大小上限'), { code: 'REQUEST_TOO_LARGE', status: 413 });
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('请求正文不是有效 JSON'), { code: 'JSON_INVALID', status: 400 }); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== fields.length || Object.keys(value).some(key => !fields.includes(key))) throw Object.assign(new Error(`保存请求仅接受 ${fields.join('、')}`), { code: invalidCode, status: 400 });
  return value;
}

export async function createBoardServer({ workspace, now, read = readSnapshot }) {
  const root = await resolveWorkspace(workspace);
  const workspaceKey = workspaceKeyForRoot(root);
  const csrfToken = randomBytes(32).toString('hex');
  let previous = null, readQueue = Promise.resolve(), previousOverview = null, overviewQueue = Promise.resolve();
  const nextOverview = () => {
    const pending = overviewQueue.then(async () => {
      const overview = await readWorkspaceOverview(root, previousOverview, now);
      previousOverview = overview;
      return overview;
    });
    overviewQueue = pending.then(() => undefined, () => undefined);
    return pending;
  };
  const nextSnapshot = () => {
    const pending = readQueue.then(async () => {
      const snapshot = await read(root, previous, now);
      previous = snapshot;
      return snapshot;
    });
    // 每个失败仍返回给该 HTTP 请求；队列只释放顺序，下一次读取可恢复。
    readQueue = pending.then(() => undefined, () => undefined);
    return pending;
  };
  // 台账两条自动流转，启动时跑一次、前端每次打开页面也会 POST 一次；串行执行，避免两次写台账互相覆盖。
  //   ① 沉淀结束：待初筛/待沟通/沟通中/待决策 超过 3 天无动作 → 状态「未继续推进」
  //   ② 面试按天流转：面试日已过 → 状态「面试结束」
  let syncQueue = Promise.resolve();
  const runPipelineSync = () => {
    const pending = syncQueue.then(async () => {
      // 沉淀结束失败不能连累面试流转：各自 catch，把错误带回给调用方展示
      const stale = await syncStaleStatus({ workspace: root, now })
        .catch(error => ({ changed: false, moved: [], error: error.message }));
      const interview = await syncInterviewStatus({ workspace: root, now });
      return { stale, interview };
    });
    syncQueue = pending.then(() => undefined, () => undefined);
    return pending;
  };
  const invalidateViews = () => {
    previous = null; previousOverview = null;
    overviewQueue = overviewQueue.then(() => { previousOverview = null; });
  };
  runPipelineSync().then(({ stale, interview }) => {
    if (interview.moved.length) {
      invalidateViews();
      process.stderr.write(`招聘看板：${interview.moved.length} 位面试日已过，已转「面试结束」\n`);
    }
    if (stale.moved.length) {
      invalidateViews();
      process.stderr.write(`招聘看板：${stale.moved.length} 位超过 3 天未推进，已转「未继续推进」\n`);
    }
  }).catch(error => process.stderr.write(`招聘看板：台账自动流转失败（可稍后在看板重试）：${error.message}\n`));
  const server = http.createServer(async (request, response) => {
    const send = (status, type, body, extra = {}) => {
      response.writeHead(status, { ...securityHeaders, 'Content-Type': type, ...extra });
      response.end(request.method === 'HEAD' ? undefined : body);
    };
    const address = server.address();
    const hosts = new Set([`127.0.0.1:${address.port}`, `localhost:${address.port}`, ...(address.port === 80 ? ['127.0.0.1', 'localhost'] : [])]);
    if (!hosts.has(request.headers.host)) { send(403, 'text/plain; charset=utf-8', '仅允许从本机看板访问'); return; }
    const origin = new URL(`http://${request.headers.host}`).origin;
    const sameOrigin = request.headers.origin === origin || (address.port === 80 && request.headers.origin === `${origin}:80`);
    let url;
    try { url = new URL(request.url, origin); }
    catch { send(400, 'text/plain; charset=utf-8', '请求地址无效'); return; }
    if (url.origin !== origin) { send(400, 'text/plain; charset=utf-8', '请求地址必须同源'); return; }
    const homepageNavigation = request.method === 'GET' && url.pathname === '/' && request.headers['sec-fetch-mode'] === 'navigate' && request.headers['sec-fetch-dest'] === 'document';
    if ((request.headers.origin && !sameOrigin) || (request.headers['sec-fetch-site'] === 'cross-site' && !homepageNavigation)) {
      send(403, 'text/plain; charset=utf-8', '仅允许从本机看板访问'); return;
    }
    if (url.pathname === '/' || url.pathname.startsWith('/api/')) {
      const keys = url.searchParams.getAll('workspace');
      const headerKey = request.headers['x-workspace-key'];
      if (keys.length > 1 || keys.some(key => !/^[a-f0-9]{64}$/.test(key)) || (headerKey !== undefined && (typeof headerKey !== 'string' || !/^[a-f0-9]{64}$/.test(headerKey)))) {
        send(400, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'WORKSPACE_INPUT_INVALID', message: '工作区标识参数无效' } })); return;
      }
      if (keys.some(key => key !== workspaceKey) || (headerKey !== undefined && headerKey !== workspaceKey)) {
        send(409, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'WORKSPACE_MISMATCH', message: '此地址的服务属于另一工作区，请重新连接当前工作区看板' } })); return;
      }
    }
    const params = new URLSearchParams(url.searchParams);
    params.delete('workspace');
    const resource = `${url.pathname}${params.size ? `?${params}` : ''}`;
    if (request.method === 'POST' && ['/api/roles/status', '/api/roles/alias', '/api/candidates/materials', '/api/candidates/reject', '/api/interviews/sync', '/api/decisions'].includes(resource)) {
      const token = request.headers['x-csrf-token'];
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !timingSafeEqual(Buffer.from(token), Buffer.from(csrfToken)) || (!sameOrigin && request.headers['sec-fetch-site'] !== 'same-origin')) {
        send(403, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'CSRF_REJECTED', message: '请从本机看板重新打开页面后再保存' } })); return;
      }
      try {
        if (resource === '/api/decisions') {
          const payload = await readJsonRequest(request, ['operation', 'input'], 'DECISION_INPUT_INVALID');
          if (typeof payload.operation !== 'string' || !WEB_DECISION_OPS.has(payload.operation)) {
            throw Object.assign(new Error('看板仅允许提交人类决策、暂缓或历史核对操作'), { code: 'DECISION_OP_FORBIDDEN', status: 400 });
          }
          const outcome = await applyDecisionCommand(root, payload.operation, payload.input, now);
          previousOverview = null;
          overviewQueue = overviewQueue.then(() => { previousOverview = null; });
          const message = outcome.replayed ? '已返回先前提交的相同请求结果' : DECISION_MESSAGES[payload.operation];
          send(200, 'application/json; charset=utf-8', JSON.stringify({ ...outcome, message }));
          return;
        }
        if (resource === '/api/interviews/sync') {
          await readJsonRequest(request, [], 'SYNC_INPUT_INVALID');
          const { stale, interview } = await runPipelineSync();
          if (interview.moved.length || stale.moved.length) invalidateViews();
          const parts = [];
          if (stale.moved.length) parts.push(`${stale.moved.length} 位超过 3 天未推进，转「未继续推进」`);
          if (interview.moved.length) parts.push(`${interview.moved.map(item => item.name).join('、')} 面试日已过，转「面试结束」`);
          // 保持与原接口兼容：moved 仍是面试流转结果，前端据此判断是否刷新；stale 为新增字段
          send(200, 'application/json; charset=utf-8', JSON.stringify({
            ...interview,
            stale,
            message: parts.length ? parts.join('；') : '暂无需自动流转的人'
          }));
          return;
        }
        if (resource === '/api/candidates/reject') {
          const input = await readJsonRequest(request, ['candidateId', 'decisionId'], 'REJECT_INPUT_INVALID');
          if (typeof input.candidateId !== 'string' || typeof input.decisionId !== 'string') {
            throw Object.assign(new Error('候选人标识或事项标识无效'), { code: 'REJECT_INPUT_INVALID', status: 400 });
          }
          // 1) 台账先落「已排除」（= 已结束阶段）：这是人工审核不通过的最终结果
          const ledger = await rejectCandidate({ workspace: root, candidateId: input.candidateId, now });
          // 2) 再把事项收进已处理区：decide -> close。失败不回滚台账，如实回报
          const reason = '人工审核不通过，不发放面试邀约，转已结束';
          let item = null, decisionError = null;
          try {
            item = await readDecision(root, input.decisionId);
            if (['open', 'snoozed'].includes(item.state)) {
              item = (await applyDecisionCommand(root, 'decide', {
                id: item.id,
                requestId: `${item.id}-reject-${randomUUID()}`,
                expectedRevision: item.revision,
                decision: { text: reason, scope: item.identity.scope, authority: '看板人工审核' },
                actions: []
              }, now)).item;
            }
            if (item.state === 'decided') {
              item = (await applyDecisionCommand(root, 'close', {
                id: item.id,
                requestId: `${item.id}-close-${randomUUID()}`,
                expectedRevision: item.revision,
                reason
              }, now)).item;
            }
          } catch (error) { decisionError = error.message; }
          previousOverview = null;
          overviewQueue = overviewQueue.then(() => { previousOverview = null; });
          send(200, 'application/json; charset=utf-8', JSON.stringify({
            ...ledger,
            decisionState: item?.state ?? null,
            ...(decisionError ? { decisionError } : {}),
            message: decisionError
              ? `${ledger.name} 已记为已结束，但事项关闭失败：${decisionError}`
              : `${ledger.name} 已记为「已结束」，移出待审核`
          }));
          return;
        }
        const materials = resource === '/api/candidates/materials', alias = resource === '/api/roles/alias';
        const input = await readJsonRequest(request, materials ? ['candidateId', 'revision', 'files'] : alias ? ['role', 'target', 'revision'] : ['role', 'status', 'revision']);
        const result = await (materials ? setCandidateMaterials : alias ? setRoleAlias : setRoleStatus)({ workspace: root, ...input });
        const { backup, ...data } = result;
        send(200, 'application/json; charset=utf-8', JSON.stringify({ ...data, message: result.changed ? materials ? '资料关联已保存，原配置已备份' : alias ? '岗位归并已保存，原配置已备份' : '岗位状态已保存，原配置已备份' : '保存内容未变化' }));
      } catch (error) { send(error.status ?? 500, 'application/json; charset=utf-8', JSON.stringify(actionError(error))); }
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      send(405, 'text/plain; charset=utf-8', '此资源只提供读取请求', { Allow: 'GET, HEAD' }); return;
    }
    if (url.pathname === '/api/health') {
      if (params.size) { send(400, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'HEALTH_INPUT_INVALID', message: '健康检查不接受其他参数' } })); return; }
      send(200, 'application/json; charset=utf-8', JSON.stringify({ service: 'recruiting-board', schemaVersion: 1, capabilities: ['snapshot', 'run-results', 'run-activity', 'workspace-overview', 'run-highlights', 'web-decisions'], workspaceKey })); return;
    }
    if (resource === '/api/session') {
      send(200, 'application/json; charset=utf-8', JSON.stringify({ csrfToken })); return;
    }
    if (resource === '/api/roles') {
      try { send(200, 'application/json; charset=utf-8', JSON.stringify(await readRoleInfo(root))); }
      catch (error) { send(error.status ?? 500, 'application/json; charset=utf-8', JSON.stringify(actionError(error))); }
      return;
    }
    if (url.pathname === '/api/workspace/overview') {
      if (params.size) { send(400, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'OVERVIEW_INPUT_INVALID', message: '工作区总览不接受其他参数' } })); return; }
      try { send(200, 'application/json; charset=utf-8', JSON.stringify(await nextOverview())); }
      catch { send(500, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'OVERVIEW_ERROR', message: '事项总览读取失败；请保留最后可信记录' } })); }
      return;
    }
    if (['/api/runs/results', '/api/runs/activity', '/api/runs/highlights'].includes(url.pathname)) {
      if ([...params.keys()].length !== 1 || params.getAll('run').length !== 1) {
        send(400, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'RUN_INPUT_INVALID', message: '轮次请求仅接受一个 run 参数' } })); return;
      }
      const readRun = url.pathname.endsWith('/activity') ? readRunActivity : url.pathname.endsWith('/highlights') ? readRunHighlights : readRunResults;
      try { send(200, 'application/json; charset=utf-8', JSON.stringify(await readRun(root, params.get('run')))); }
      catch (error) { send(error.status ?? 500, 'application/json; charset=utf-8', JSON.stringify(actionError(error))); }
      return;
    }
    if (url.pathname === '/api/candidates/materials') {
      if ([...params.keys()].length !== 1 || params.getAll('candidate').length !== 1) { send(400, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'CANDIDATE_INVALID', message: '资料关联请求仅接受一个 candidate 参数' } })); return; }
      try { send(200, 'application/json; charset=utf-8', JSON.stringify(await listCandidateMaterials(root, params.get('candidate')))); }
      catch (error) { send(error.status ?? 500, 'application/json; charset=utf-8', JSON.stringify(actionError(error))); }
      return;
    }
    if (['/api/candidates/detail', '/api/candidates/document'].includes(url.pathname)) {
      const allowed = url.pathname.endsWith('/detail') ? ['candidate'] : ['candidate', 'document', 'download'];
      if ([...params.keys()].some(key => !allowed.includes(key) || params.getAll(key).length !== 1) || !params.has('candidate') || (url.pathname.endsWith('/document') && (!params.has('document') || (params.has('download') && params.get('download') !== '1')))) {
        send(400, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'DOCUMENT_INPUT_INVALID', message: '资料请求参数无效' } })); return;
      }
      try {
        if (url.pathname.endsWith('/detail')) send(200, 'application/json; charset=utf-8', JSON.stringify(await readCandidateDetail(root, url.searchParams.get('candidate'))));
        else {
          const content = await readCandidateDocument(root, url.searchParams.get('candidate'), url.searchParams.get('document'));
          const type = content.document.mimeType ?? { markdown: 'text/plain; charset=utf-8', text: 'text/plain; charset=utf-8', pdf: 'application/pdf' }[content.document.kind];
          const disposition = url.searchParams.has('download') || content.document.downloadOnly ? 'attachment' : 'inline';
          const filename = path.basename(content.absolutePath);
          send(200, type, content.bytes, { 'Content-Disposition': `${disposition}; filename="document${path.extname(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`, ...embeddableHeaders });
        }
      } catch (error) { send(error.status ?? 500, 'application/json; charset=utf-8', JSON.stringify(actionError(error))); }
      return;
    }
    if (resource === '/api/snapshot') {
      try {
        const snapshot = await nextSnapshot();
        send(200, 'application/json; charset=utf-8', JSON.stringify({ ...snapshot, workspaceKey }));
      } catch {
        send(500, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'SNAPSHOT_ERROR', message: '看板读取失败；请保留最后记录并检查工作区' } }));
      }
      return;
    }
    if (url.pathname === '/') {
      try {
        if ([...params.keys()].some(key => !['run', 'preview'].includes(key)) || params.getAll('run').length > 1 || params.getAll('preview').length > 1) throw new Error('invalid query');
        if (params.has('run')) assertRunId(params.get('run'));
        if (params.has('preview') && !['wide', 'narrow'].includes(params.get('preview'))) throw new Error('invalid preview');
      } catch { send(400, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'RUN_INPUT_INVALID', message: '看板地址仅接受单个安全 run、工作区标识及 wide / narrow 开发预览参数' } })); return; }
    }
    if (url.pathname.startsWith('/vendor/ui-sdk-core/')) {
      const resolved = params.size === 0 ? resolveVendorAsset(url.pathname) : null;
      if (!resolved) { send(404, 'text/plain; charset=utf-8', '未找到资源'); return; }
      try {
        const info = await lstat(resolved);
        if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_FILE_BYTES) {
          send(404, 'text/plain; charset=utf-8', '未找到资源'); return;
        }
        const bytes = await readFile(resolved);
        if (bytes.length > MAX_FILE_BYTES) {
          send(404, 'text/plain; charset=utf-8', '未找到资源'); return;
        }
        send(200, 'text/javascript; charset=utf-8', bytes);
      } catch {
        send(404, 'text/plain; charset=utf-8', '未找到资源');
      }
      return;
    }
    const asset = assets.get(url.pathname === '/' ? '/' : request.url);
    if (!asset) { send(404, 'text/plain; charset=utf-8', '未找到资源'); return; }
    try { send(200, asset[1], await readFile(path.join(publicRoot, asset[0]))); }
    catch { send(500, 'text/plain; charset=utf-8', '看板资源无法读取'); }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  return server;
}

export function parseServerArgs(args) {
  const options = { workspace: null, port: 4318 };
  const seen = new Set();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (!['--workspace', '--port'].includes(flag) || seen.has(flag) || !value || value.startsWith('--')) throw new Error('用法：server.mjs --workspace <已存在目录> [--port <0–65535>]');
    seen.add(flag);
    if (flag === '--workspace') options.workspace = value;
    else {
      if (!/^\d+$/.test(value) || Number(value) < 0 || Number(value) > 65535) throw new Error('端口必须为 0–65535 的整数，0 表示自动分配');
      options.port = Number(value);
    }
  }
  if (!options.workspace) throw new Error('必须显式指定 --workspace');
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseServerArgs(process.argv.slice(2));
    const root = await resolveWorkspace(options.workspace);
    const server = await createBoardServer({ ...options, workspace: root });
    server.once('error', error => { process.stderr.write(`招聘看板：${error.message}\n`); process.exitCode = 1; });
    const close = () => { server.close(); server.closeIdleConnections(); };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
    server.listen(options.port, '127.0.0.1', () => process.stdout.write(`${JSON.stringify({ event: 'ready', service: 'recruiting-board', url: `http://127.0.0.1:${server.address().port}/`, workspaceKey: workspaceKeyForRoot(root) })}\n`));
  } catch (error) { process.stderr.write(`招聘看板：${error.message}\n`); process.exitCode = 1; }
}
