// 守护.js —— 拉起 server.js：
// - 退出码 88：视为在线更新「请求重启」，立即拉起新进程
// - 退出码 0 / 主动信号退出：正常结束，不再拉起
// - 其它异常退出码：若 60 秒内崩溃不超过 5 次，延迟 3 秒自动重启；连续崩溃超限则熔断退出
// 注：仅在没有 pm2 的场景下需要（如 Windows 本机运行）；VPS 上建议继续使用 pm2。
const { spawn } = require('child_process');
const path = require('path');

let 子进程 = null;
let 主动退出 = false;
let 重启定时器 = null;
const 崩溃时间戳 = [];
const 熔断窗口ms = 60 * 1000;
const 熔断阈值 = 5;
const 崩溃重启延迟ms = 3000;

function 启动服务() {
  子进程 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    stdio: 'inherit',
    windowsHide: false
  });
  子进程.on('exit', (码, 信号) => {
    子进程 = null;
    if (主动退出) {
      process.exit(码 ?? 0);
      return;
    }
    if (码 === 88) {
      console.log('\n检测到更新，正在重启服务...\n');
      启动服务();
      return;
    }
    if (码 === 0) {
      console.log('服务正常退出（退出码 0）');
      process.exit(0);
      return;
    }
    const now = Date.now();
    崩溃时间戳.push(now);
    while (崩溃时间戳.length && now - 崩溃时间戳[0] > 熔断窗口ms) 崩溃时间戳.shift();
    if (崩溃时间戳.length > 熔断阈值) {
      console.error(`服务在 60 秒内连续异常退出 ${崩溃时间戳.length} 次（最近退出码 ${码 ?? 信号}），已触发熔断停止自动重启，请检查端口占用或错误日志。`);
      process.exit(码 ?? 1);
      return;
    }
    console.error(`服务异常退出（退出码 ${码 ?? 信号}），${崩溃重启延迟ms / 1000} 秒后自动重启（60 秒内第 ${崩溃时间戳.length}/${熔断阈值} 次）...`);
    重启定时器 = setTimeout(() => {
      重启定时器 = null;
      if (!主动退出) 启动服务();
    }, 崩溃重启延迟ms);
  });
}

function 优雅停止(sig) {
  主动退出 = true;
  if (重启定时器) {
    clearTimeout(重启定时器);
    重启定时器 = null;
  }
  if (子进程) 子进程.kill(sig);
  process.exit(0);
}

// Ctrl+C 时把子进程一起 kill，避免留下孤儿 node 进程占着端口
process.on('SIGINT', () => 优雅停止('SIGINT'));
process.on('SIGTERM', () => 优雅停止('SIGTERM'));

启动服务();
