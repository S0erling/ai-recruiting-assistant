# `boss jd` 读取失败 — 原因与修复方案（留存，未执行）

> 记录时间：2026-11-23
> 状态：**未修复**，当前决策为「不修，改用 `boss positions`」。
> 本文档只在需要恢复 `boss jd` 能力时使用。

## 一、症状

```
$ boss jd AI编导主管
[boss-cli] list_open_positions error: 等待职位详情表单超时，未找到 .job-edit-container.edit-job
获取岗位列表失败：等待职位详情表单超时，未找到 .job-edit-container.edit-job
```

但同一账号下 `boss positions` **正常**，能读到 20 个职位（共 48 个），含状态、城市、年限、学历、薪资、看过我/沟通过/感兴趣。

## 二、根因

BOSS 直聘把「职位管理」改版了，页面 URL 带 `jobversion=11817`。编辑页不再是同页弹层，改成了独立路由 + 独立 iframe 表单，类名也改了：

| 项 | 旧实现预期 | 现在真实结构 |
|---|---|---|
| 编辑页路由 | 同一页（`/web/chat/job/list`）弹面板 | 跳到 `/web/chat/job/edit?encryptId=...&jobCreateSource=0&enterSource=6` |
| 表单所在位置 | 主框架 | iframe `/web/frame/job/publish-edit?jobversion=11817&encryptId=...` |
| 表单根容器 | `.job-edit-container.edit-job` | `.job-edit-container`（**不再有 `edit-job` 类**） |
| 字段行 | `.form-row` | `.publish-edit-form-row` |
| 表单是否存在 | — | 存在：另有 `.job-edit-left-container` / `.edit-title-container.base-info` / `.job-edit-right-container` / `.job-edit-click-select-content` / `.edit-footer-container` |

`readJobDetailFromFrame()` 用 `querySelector('.job-edit-container.edit-job')` 取根节点，取不到就返回 `null`；`waitForJobDetailReady()` 于是循环 12 秒后抛超时。

**列表层没坏**：`/web/frame/job_v2/list` 这个 frame 仍然存在，`.job-item-container` / `.job-name` / `.status-box` / `.info-labels .divider-label-text` 都还能解析。

## 三、涉及文件

```
~/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@viyzhu/boss-cli-fork/dist/toolset/jd.js
```

即 `@viyzhu/boss-cli-fork` 包的编译产物（当前 v0.8.9）。改源码需改上游，这里只谈改本地 dist。

关键函数：

| 函数 | 行位置 | 作用 |
|---|---|---|
| `readJobDetailFromFrame` | 约 190-250 行 | 扒字段，**根容器选择器就错在这** |
| `waitForJobDetailReady` | 约 252-270 行 | 轮询各 frame 直到拿到 detail |
| `closeJobDetailPanel` | 约 271-283 行 | 点顶部返回按钮 |
| `clickEditForJob` | 约 175-190 行 | 点行内「编辑」 |
| `readJobDetailFromFrame` 内 `rowValueByTitle` 兜底 | 同上 | 用 `.form-row` + `.title` + `.content` 拼字段表 |

## 四、方案 A：最小改动（3 处选择器，推荐）

改 `dist/toolset/jd.js`，只动三处：

**1. 根容器**

```js
// 旧
const root = document.querySelector(".job-edit-container.edit-job");
// 新
const root = document.querySelector(".job-edit-container");
```

**2. 字段行**

```js
// 旧
const rows = Array.from(root.querySelectorAll(".form-row"));
// 新
const rows = Array.from(root.querySelectorAll(".publish-edit-form-row"));
```

**3. 详情页定位（`waitForJobDetailReady` 内）**

优先只读 `publish-edit` 那个 iframe，避免在主框架空转 12 秒：

```js
async function waitForJobDetailReady(page, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const frames = page.frames().filter((f) => f.url().includes('/web/frame/job/publish-edit'));
    const targets = frames.length > 0 ? frames : page.frames();
    for (const frame of targets) {
      try {
        const detail = await readJobDetailFromFrame(frame);
        if (detail) return detail;
      } catch { /* detached / cross-origin */ }
    }
    await sleepRandom(260, 520);
  }
  throw new Error('等待职位详情表单超时，未找到 .job-edit-container');
}
```

**还需实测确认的两处**（不确定是否也变了，改完必须验）：

- `salaryValues`：`.scope-selecter .scope-select .ui-select-selected-value` —— 新版表单里薪资很可能已换控件。
- `education` 那段的取法用了「学历」中文标题匹配，容易错位。
- `closeJobDetailPanel` 的 `.history-back-container .back-btn > i.iboss-right` —— 现在是独立路由，返回按钮大概率不同；兜底可改成 `page.goto('https://www.zhipin.com/web/chat/job/list')`。

## 五、方案 B：绕开点击（更稳，但工作量大）

编辑页路由是 `/web/chat/job/edit?encryptId=<id>&jobCreateSource=0&enterSource=6`。若能拿到每个职位的 `encryptId`，就不必「点编辑 + 等面板」，直接 `page.goto()` 再读 iframe，省掉一次点击和一次返回。

`encryptId` 可能的来源（需实测确认）：

- 列表行 `data-id` 属性（当前代码读的就是它，值形如 `677aa1df664d5c080nxy2N6-GFNS`，**与上面实测抓到的 encryptId 一致**）
- 行内「编辑」按钮的 `href` / `data-url`

如果确认 `data-id` 就等于 `encryptId`，可写成：

```js
const jobs = ready.data.jobs;               // 已含 id
const job = resolveTargetJob(jobs, detailName);
await page.goto(`https://www.zhipin.com/web/chat/job/edit?encryptId=${job.id}&jobCreateSource=0&enterSource=6`, { waitUntil: 'domcontentloaded' });
const detail = await waitForJobDetailReady(page, 15_000);
```

好处：不依赖「编辑」按钮文案、不依赖返回按钮、少一次往返。

## 六、验证方法（改完必跑）

```bash
bash -lc "boss jd AI编导主管"
```

通过标准：

1. 输出含 `## 基本信息` / `## 要求` / `## 职位描述` 三段，且薪资、城市、学历、年限与 `boss positions` 的结果一致（当前应为 广州 / 3-5年 / 本科 / 10-13K）
2. 同时生成缓存文件 `~/.boss-cli/jd/AI编导主管.md`
3. 再次执行时应**直接命中缓存**（不打开浏览器），说明缓存分支也正常

## 七、风险与回滚

| 风险 | 处理 |
|---|---|
| npm 升级/重装会覆盖 dist，补丁丢失 | 把 `.diff` 存在本工作区 `docs/`，升级后重打；或用 `patch-package` 固化 |
| 选择器再次变动 | 本方案依赖 `jobversion=11817` 这版结构；URL 版本号变了要重新探 |
| 改了页面可能触发平台风控 | 全程只读，不点保存/发布；但频繁开编辑页仍属自动化行为，注意频率 |
| 编辑页被误提交 | 补丁只读不写，**绝不可调用任何保存/发布按钮** |

## 八、当前采用的替代做法

`boss positions` 已能覆盖 JD 里最有用的字段（状态、城市、年限、学历、薪资、互动数据）。缺的只有「职位描述正文」和「技能关键词」。

替代取法：职位描述正文可由 HR 从 BOSS 后台手工复制一次，存到 `01-jd/<role>.md` 顶部作为原始素材；技能关键词以内部笔记的「命脉技能」为准，不依赖平台字段。
