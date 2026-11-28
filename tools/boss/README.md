# tools/boss · 平台操作脚本

这四个脚本负责「跟 BOSS 页面打交道」，是把之前 `runtime/tmp/` 里一次性调试脚本收编后的成品。
全部按自身位置定位工作区，**不含用户名、不含 Node 版本号**，换机器可直接用。

## 前置条件

1. Chromium 以调试端口启动：`--remote-debugging-port=53470`
2. 该浏览器已登录 BOSS，并开着聊天页 `https://www.zhipin.com/web/chat/index`
3. 已安装 `@viyzhu/boss-cli-fork`（里面带 puppeteer-core；`setup.ps1` 会装）

端口不同时用环境变量覆盖：`BOSS_CDP=http://127.0.0.1:xxxx`

## 脚本说明

| 脚本 | 干什么 | 会不会发出去 |
|---|---|---|
| `pending-invites.mjs list` | 列出面试审核区里待发邀约的人（谁、什么状态、有没有定时间） | 不发，只读 |
| `pending-invites.mjs done <姓名> <证据>` | 发完后回标事项 followUp=done | 不发 |
| `invite-flow.cjs` | 打开「约面试」弹窗并填日期/时间，**填完停手** | **不发** |
| `invite-flow.cjs --send` | 填完直接点「发送」 | **会发**，人工点头后才用 |
| `invite-send-now.cjs` | 只点当前已填好弹窗里的「发送」 | **会发** |
| `probe-invite-dialog.cjs` | dump 弹窗 DOM 结构，平台改版时用来重新定位选择器 | 不发 |

## 铁律（写在脚本之外，但比脚本重要）

- **不许先发后报**：`--send` 与 `invite-send-now.cjs` 只能在用户明确点头后使用。
- **只发正式邀约卡片，不在聊天里写地址和手机号**：平台会把手机号打码成 `*******`，候选人反而看不到。
- 时间点只能是 `10:00 / 10:30 / 14:00 / 14:30 / 15:00 / 15:30`，同一天同一档只放一人。
- 发完立刻：台账状态改 `发出邀约`（对方接受后改 `已接受邀约`）、备注写 `YYYY-MM-DD(周x)HH:MM`、`pending-invites.mjs done <姓名>`、`node tools/reflow-resumes.cjs --apply`。

## 已知坑

- 填表脚本开头如果按 `Escape`，会把已经打开的弹窗关掉，后续就找不到弹窗了。要探测和填表分两次跑。
- 成功弹窗没有关闭按钮在 content 里，关闭要点外层 `.boss-popup__close`，不关会挡住后续点击。
- 会话左列表停在「新招呼」页时只渲染约 41 条且不懒加载，找人前先切到「全部」。
