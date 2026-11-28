// 连接 BOSS 常驻 Chromium 的公共模块。
//
// 为什么要单独抽出来：原来三个脚本第一行都写死了
//   C:/Users/Administrator/.workbuddy/binaries/node/versions/22.22.2-6/...
// 换机器、换 Node 版本就必然找不到模块。这里改成按顺序探测，路径里不出现用户名和版本号。
//
// 前置条件：BOSS 用的是带 `--remote-debugging-port=53470` 的 Chromium，
// 且当前已打开 BOSS 聊天页、已登录。

const path = require('node:path');
const fs = require('node:fs');
const { execSync } = require('node:child_process');

const CDP = process.env.BOSS_CDP || 'http://127.0.0.1:53470';

function candidates() {
  const list = ['puppeteer-core'];

  // 全局 npm 安装目录（boss-cli 通常装在这里）
  try {
    const root = execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (root) {
      list.push(path.join(root, '@viyzhu', 'boss-cli-fork', 'node_modules', 'puppeteer-core'));
      list.push(path.join(root, 'puppeteer-core'));
    }
  } catch {
    // npm 不在 PATH 时忽略，继续走下面的探测
  }

  // WorkBuddy 内置 Node 的 node_modules（不写死版本号，取最新一个）
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const versions = path.join(home, '.workbuddy', 'binaries', 'node', 'versions');
  if (fs.existsSync(versions)) {
    const dirs = fs.readdirSync(versions).sort().reverse();
    for (const dir of dirs) {
      const base = path.join(versions, dir, 'node_modules');
      list.push(path.join(base, '@viyzhu', 'boss-cli-fork', 'node_modules', 'puppeteer-core'));
      list.push(path.join(base, 'puppeteer-core'));
    }
  }

  return list;
}

function loadPuppeteer() {
  const tried = [];
  for (const target of candidates()) {
    try {
      return require(target);
    } catch {
      tried.push(target);
    }
  }
  throw new Error(
    '找不到 puppeteer-core。已尝试：\n  ' + tried.join('\n  ') +
    '\n请先安装：npm i -g @viyzhu/boss-cli-fork'
  );
}

async function connectBoss({ match = p => p.url().includes('zhipin.com') } = {}) {
  const puppeteer = loadPuppeteer();
  let browser;
  try {
    browser = await puppeteer.connect({ browserURL: CDP, defaultViewport: null });
  } catch (error) {
    throw new Error(
      `连不上 BOSS 浏览器（${CDP}）。请确认 Chromium 是以 --remote-debugging-port=53470 启动的，且已登录 BOSS。\n原始错误：${error.message}`
    );
  }
  const page = (await browser.pages()).find(match);
  if (!page) {
    await browser.disconnect();
    throw new Error('浏览器里没有 BOSS 页面，请先打开 https://www.zhipin.com/web/chat/index 并登录。');
  }
  await page.bringToFront();
  return { browser, page, puppeteer };
}

module.exports = { loadPuppeteer, connectBoss, CDP };
