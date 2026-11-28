# AI 招聘工作台

把招聘从「一堆聊天记录 + 一个 Excel」变成**一套可复用的规则、流程和本地看板**。

规则写在 Markdown 里，流程封装成 skill，数据全部留在本机。仓库只带规则和代码，**不含任何候选人姓名、简历或平台凭据**——克隆下来就能按你自己公司的岗位重新开张。

> 面向 Windows + [WorkBuddy](https://www.workbuddy.cn)（Claude Code / Codex 也能跑，见文末）。
> 主渠道 BOSS 直聘，猎聘为可选二级渠道。

---

## 它能干什么

| 环节 | 谁在做 | 产出 |
|---|---|---|
| **每日流水线** | `recruit-daily` | 查未读 → 主动寻源 → 硬规则初筛 → 打招呼 → 补台账 → 出日报 |
| **岗位梳理** | `recruit-grill` | 把「招个 AI 实习生」逼成「命脉技能 / 排除信号 / 关键词迭代表」 |
| **简历评估** | `resume-review` | 按批次评级，写进台账 `评级` 列，附证据 |
| **面试排期** | `interview-schedule` | 只放 6 个固定档位、一人一时段、排期前人工核对 |
| **简历归档** | `tools/fetch-resumes.cjs` | PDF 双写：桌面 `面试简历/<日期>/` + 工作区 `runtime/resumes/` |
| **本地看板** | `recruit-board` | 网页看人数、状态分布、面试审核区、逐人材料 |
| **人才地图** | `market-talent-mapping` | 某岗供给/薪资对标/目标公司在招谁 |
| **日报与复盘** | `recruit-daily` | 当日处理量、转化率、卡点 |

设计上有一条硬线：**AI 不做不可逆的对外动作**。点「不合适」、发消息、发邀约、发 offer 都必须先有人工确认，规则写在 `AGENTS.md` 的红线区。

---

## 快速开始

### 前置

1. Windows 10 / 11
2. Node.js 22+（没有也行，`setup.ps1` 会自动找 WorkBuddy 内置的 Node）
3. WorkBuddy 已安装并登录

### 三步装完

```powershell
# 1. 克隆到短路径，别放 OneDrive 同步盘、别放很深的下载目录
git clone https://github.com/S0erling/recruiting-workspace.git C:\recruiting
cd C:\recruiting

# 2. 一条命令装完（先加 -CheckOnly 只体检、不改任何文件）
powershell -ExecutionPolicy Bypass -File .\setup.ps1

# 3. 扫码登录招聘平台（登录态不随仓库走，必须本机重扫一次）
boss login
boss list          # 能列出会话就说明通了
```

`setup.ps1` 会依次做六件事：找 Node → 建目录树（含桌面 `面试简历\待定`）→ 用模板建一份空台账 → 装 BOSS CLI → 注册开机自启（需管理员，否则跳过）→ 起看板并打开正确链接。

常用参数：`-CheckOnly`（只体检）、`-Port 7432`（端口冲突时换）、`-SkipBossCli`（这台机器不连平台）、`-NoTask`（不注册自启）。

### 装完自检

- [ ] `http://127.0.0.1:7431/` 能打开，页面不报错、人数为 0
- [ ] `02-sourcing\dedup-ledger.csv` 存在，只有 1 行表头
- [ ] `桌面\面试简历\待定\` 已建好
- [ ] `boss --version` 有输出
- [ ] `skills\` 下 8 个目录都在

**空是正常的**——仓库不带数据，人要从你自己的账号里重新攒。

### 让 AI 开工

在 WorkBuddy 里把这个文件夹**作为工作区打开**，第一句话照抄：

> 先读 `AGENTS.md`、`CONTEXT.md`、`_memory/MEMORY.md` 三份，读完告诉我这台机器上还缺什么，**先别动台账、别碰平台**。

它报完缺口，再让它按 `docs/招聘SOP.md` 跑日常。

---

## 数据边界：什么进仓库，什么不进

| 层 | 内容 | 在哪 | 进仓库 |
|---|---|---|---|
| **规则层** | `CONTEXT.md`（口径事实源）、`AGENTS.md`（分工与红线）、`_memory/`、`沟通三轮问询规范.md`、`_knowledge/`、`docs/` | 工作区 | ✅ |
| **代码层** | `skills/`（8 个流程）、`tools/`（16 个脚本）、`setup.ps1`、看板前端 | 工作区 | ✅ |
| **配置层** | `_shared/recruit-board.config.json`（状态映射）、`_shared/templates/`（空模板）、`02-sourcing/_ledger-template.csv` | 工作区 | ✅ |
| **候选人数据** | `02-sourcing/dedup-ledger.csv`、`02-sourcing/candidate-pool.md`、`03-interview/*.md`、`_shared/recruit-board.files.json`、`runtime/**` | 工作区（本机） | ❌ 被 `.gitignore` 挡住 |
| **简历原件** | 桌面 `面试简历/<日期>/`（主）+ `runtime/resumes/`（副本） | 本机磁盘 | ❌ |
| **平台凭据** | `~/.boss-cli/`（cookie 等） | 用户目录，连工作区都不在 | ❌ |

仓库里所有「拿某人举例」的句子都用 `候选人A`、`候选人B`…… 这样的固定代号，同一代号全文指同一人。**代号 ↔ 真实姓名只在本机台账里**，仓库不保存这层映射。

### 换电脑、换账号，分别会发生什么

这两件事经常被混在一起，其实是两套数据：

- **平台侧（BOSS / 猎聘）跟账号走。** 新电脑 `boss login` 扫谁的号，新招呼、未读、聊天就是这个账号自己的。
- **台账和看板跟文件夹走，不跟账号走。** 看板读的是本地 `02-sourcing/dedup-ledger.csv`，新机器上它是一张空表。

所以：**换账号 → 平台数据自动来，但看板还是空的**，得跑一轮 `recruit-daily`（抓新招呼 → `tools/enroll-new.mjs` 入库）才有人。
两个人用同一套规则、各自的账号和台账，互不干扰——这正是这套东西的设计意图。

---

## 目录结构

```text
recruiting/
├── CONTEXT.md                    # 唯一事实源：术语、初筛硬规则、在招岗位与优先级
├── AGENTS.md                     # AI 分工、路由、红线
├── 沟通三轮问询规范.md            # 沟通话术的唯一执行口径
├── setup.ps1                     # 一键安装 / 换机还原
├── start-board.bat / stop-board.bat
├── _memory/MEMORY.md             # 操作纪律母版（面试档位、发邀约流程、禁编造）
├── _knowledge/                   # 公司信息、岗位画像、话术库、故障与规避
├── _shared/                      # 状态映射配置 + 空模板
├── 01-jd/                        # 岗位 JD（对外版 + _internal 内部版）
├── 02-sourcing/                  # 台账、候选人池（数据，不进仓库）
├── 03-interview/                 # 面试档案（数据，不进仓库）
├── 04-offer/  05-onboarding/
├── docs/                         # 招聘 SOP、看板说明、飞书同步、简历下载方案
├── skills/                       # 8 个流程
│   ├── recruit-init/             # 初始化工作区
│   ├── recruit-grill/            # 岗位梳理
│   ├── recruit-daily/            # 每日流水线
│   ├── resume-review/            # 简历评估
│   ├── interview-schedule/       # 面试排期
│   ├── market-talent-mapping/    # 人才地图
│   ├── recruit-board/            # 本地看板（0 依赖，纯 Node）
│   └── ask-viy/                  # 「这套工具怎么用」的问答入口
├── tools/                        # 台账读写、简历抓取、导出、脱敏、看板链接
└── runtime/                      # 运行时产物与简历副本（不进仓库）
```

---

## 每天怎么开工

1. **一天一个会话。** 别在同一个会话里连跑多天；简历原文会迅速塞满上下文，判断力会下降。
2. 开工先读四份：`CONTEXT.md` → `AGENTS.md` → `_memory/MEMORY.md` → `沟通三轮问询规范.md`。**不靠上一个会话的记忆干活。**
3. 台账 / 日报 / 跨轮事项是唯一的跨会话记忆——**没写进文件的判断等于丢了**。

台账 10 列固定：`序号,姓名,应聘岗位,现职/背景,评级,状态,来源轮次,简历路径,备注,最后动作`。
状态枚举与看板阶段的对应关系在 `_shared/recruit-board.config.json`，改口径只改这一个文件。

---

## 改成你自己的

| 想改什么 | 改哪 |
|---|---|
| 招什么岗、初筛硬规则（年龄/学历/地点/薪资） | `CONTEXT.md`「初筛硬规则」「在招岗位」 |
| 沟通话术、几轮问询、每轮说什么 | `沟通三轮问询规范.md` + `_knowledge/05-沟通话术库.md` |
| 面试可选时间档位、一天几场 | `_memory/MEMORY.md` 的排期铁律 |
| 状态名与看板阶段的映射 | `_shared/recruit-board.config.json` |
| 公司信息（地址、作息、薪资范围） | `_knowledge/01-公司信息.md` |
| 岗位画像与关键词迭代表 | `01-jd/_internal/<role>.md` |

改完规则**同时**更新 `_memory/MEMORY.md` 和 `.workbuddy/memory/MEMORY.md` 两份（母版 + 供 WorkBuddy 自动加载的副本），只改一份会出现「两处说法不一样」。

---

## 红线

- 不自动在平台点「不合适」——先在台账标记并写原因，等人确认。
- 不擅自发打招呼、不擅自约面试、不发 offer。
- **禁编造**：候选人问的面试流程、薪资、福利、着装等，没有人工口径就答「我确认后回复您」，绝不自己补一个听起来合理的答案。
- 简历和候选人身份信息不出本机（不进仓库、不进群、不外传）。
- 邮箱收取只读：不标已读、不删、不转发。

---

## 常见问题

**看板打不开 / 一直转圈**
先 `stop-board.bat` 再 `start-board.bat`。改过 `skills/recruit-board/scripts/*.mjs` 必须重启服务才生效。

**链接里的 `?workspace=` 和别人不一样**
正常。那是工作区路径的哈希，路径变它就变。永远用 `start-board.bat` 打开，别存旧链接。

**简历在桌面能看到，看板里却 403**
看板只允许读工作区内文件。PDF 必须双写：桌面一份、`runtime/resumes/` 一份。`tools/fetch-resumes.cjs` 会自动写两份。

**`boss login` 过几天就掉**
登录态和本机浏览器绑定，属正常。掉线重扫，不影响台账和看板。

**想确认仓库里没有漏出去的真名**

```powershell
node tools/sanitize-repo.mjs        # 只报告，不改文件
```

它从本地台账取姓名清单去比对已跟踪文件；命中 0 才安全。脚本本身不含姓名，可以提交。

---

## 用别的 AI 工具

`.claude/`、`.agents/`、`.qoder/` 是软链接壳，Windows 上 git 存不了，仓库里没有。
用 Claude Code / Codex / Qoder 时重建一次：

```bash
bash skills/recruit-init/scripts/register-workspace-skills.sh
```

只用 WorkBuddy 不用管——它直接读 `AGENTS.md` 和 `skills/`。

---

## 许可与免责

供自用与内部团队复用。使用前请自行确认符合所在平台（BOSS 直聘等）的用户协议与当地招聘相关法规；**候选人数据合规责任由使用者承担**。
