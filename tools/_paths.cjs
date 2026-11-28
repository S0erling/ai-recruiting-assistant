// 统一解析常用路径，换机器不用改任何代码。
//
// ROOT          = 工作区根（按本文件位置推导）
// resumeDesk()  = 桌面「面试简历」目录
//   > 优先级：环境变量 RESUME_DESK > OneDrive 重定向的 Desktop > ~/Desktop
//   > 不调用 reg.exe，避免命令行安全策略与性能问题
//   > 任何脚本都不要再写 C:/Users/<某人>/Desktop

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function desktopDir() {
  if (process.env.RESUME_DESK_OVERRIDE) return process.env.RESUME_DESK_OVERRIDE;

  const home = process.env.USERPROFILE || os.homedir();

  // Windows 上桌面常被 OneDrive 接管，优先用真实存在的那一个
  const candidates = [];
  for (const key of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    if (process.env[key]) candidates.push(path.join(process.env[key], 'Desktop'));
  }
  candidates.push(path.join(home, 'Desktop'));

  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return path.join(home, 'Desktop');
}

/** 桌面「面试简历」目录；可用环境变量 RESUME_DESK 直接覆盖整个路径 */
function resumeDesk() {
  if (process.env.RESUME_DESK) return path.resolve(process.env.RESUME_DESK);
  return path.join(desktopDir(), '面试简历');
}

module.exports = { ROOT, desktopDir, resumeDesk };
