#!/usr/bin/env node
// 输出看板的完整打开链接（含 ?workspace=<key>）。
//
// 为什么需要它：看板服务会把「工作区绝对路径」做 SHA256 当作 workspaceKey，
// 页面请求若不带正确的 ?workspace= 就会被拒（403）。换机器后路径变了，
// key 必然变，手抄旧链接一定打不开。这个脚本按当前所在目录实时算出来。
//
// 用法：
//   node tools/board-url.mjs              # 打印链接
//   node tools/board-url.mjs --port 7431  # 指定端口
//   node tools/board-url.mjs --key-only   # 只打印 key（调试用）

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveWorkspace, workspaceKeyForRoot } from '../skills/recruit-board/scripts/reader.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const port = opt('--port', process.env.RECRUIT_BOARD_PORT || '7431');

try {
  const resolved = await resolveWorkspace(root);
  const key = workspaceKeyForRoot(resolved);
  if (argv.includes('--key-only')) {
    process.stdout.write(key);
  } else {
    process.stdout.write(`http://127.0.0.1:${port}/?workspace=${key}`);
  }
} catch (error) {
  process.stderr.write(`board-url: ${error.message}\n`);
  process.exit(1);
}
