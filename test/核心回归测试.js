const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const testDir = __dirname;
const logDir = path.join(testDir, 'logs');
const suites = [
  { name: '核心财务与全功能回归', file: path.join(testDir, 'finance.test.js') },
  { name: '附件与退房归档端到端', file: path.join(testDir, 'attachments.test.js') },
  { name: '附件与快照单元测试', file: path.join(testDir, '附件与归档.test.js') },
  { name: '真实账本独立影子审计', file: path.join(testDir, '财务影子审计.js') },
  { name: '审计修复与安全专项回归', file: path.join(testDir, '审计回归专项.test.js') },
];

// 命令行参数控制：传入 true/1 输出详细日志，否则默认单行简洁进度；环境变量 NO_LOG_FILE=1 时不落盘日志（供前端终端调用）
const arg = String(process.argv[2] || '').trim().toLowerCase();
const isDetail = arg === 'true' || arg === '1';
const noLogFile = process.env.NO_LOG_FILE === '1';
const showProgress = !isDetail && Boolean(process.stdout.isTTY);

function formatTime(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatFileStamp(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function pruneOldLogs(dir, maxKeep = 3) {
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir)
    .filter(f => /^核心回归_.*\.log$/.test(f))
    .map(f => {
      const full = path.join(dir, f);
      return { name: f, full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);

  for (const item of files.slice(maxKeep)) {
    fs.unlinkSync(item.full);
  }
}

const startedAt = new Date();
const startMs = Date.now();
let stdoutAll = '';
let stderrAll = '';
let currentPass = 0;
let currentLabel = '初始化测试环境...';
let progressTimer = null;

function renderProgress() {
  if (!showProgress) return;
  const sec = ((Date.now() - startMs) / 1000).toFixed(1);
  const msg = `[测试中] 已通过 ${currentPass} 项 · ${currentLabel} (${sec}s)`;
  process.stdout.write(`\r\x1b[K${msg}`);
}

let currentChild = null;
function 转发终止信号(sig, code) {
  if (currentChild && !currentChild.killed) {
    try { currentChild.kill(sig); } catch {}
  }
  process.exit(code);
}
process.once('SIGTERM', () => 转发终止信号('SIGTERM', 143));
process.once('SIGINT', () => 转发终止信号('SIGINT', 130));

function runSuite(suite) {
  return new Promise(resolve => {
    const header = `\n=== [${suite.name}] ===\n`;
    stdoutAll += header;
    if (isDetail) process.stdout.write(header);
    currentLabel = suite.name;
    renderProgress();

    const child = spawn(process.execPath, [suite.file], {
      cwd: path.resolve(testDir, '..'),
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    currentChild = child;
    let lineBuf = '';
    child.stdout.on('data', chunk => {
      const text = chunk.toString('utf8');
      stdoutAll += text;
      if (isDetail) {
        process.stdout.write(text);
        return;
      }
      lineBuf += text;
      const parts = lineBuf.split(/\r?\n/);
      lineBuf = parts.pop() || '';
      for (const line of parts) {
        if (line.includes('[PASS]')) {
          currentPass += 1;
          const m = line.match(/\[PASS\]\s*(.+)$/);
          if (m) {
            const title = m[1].trim();
            currentLabel = title.length > 20 ? title.slice(0, 20) + '…' : title;
          }
          renderProgress();
        }
      }
    });
    child.stderr.on('data', chunk => {
      const text = chunk.toString('utf8');
      stderrAll += text;
      if (isDetail) process.stderr.write(text);
    });
    child.on('close', code => {
      if (lineBuf && lineBuf.includes('[PASS]')) currentPass += 1;
      resolve(code ?? 1);
    });
  });
}

(async () => {
  if (showProgress) {
    renderProgress();
    progressTimer = setInterval(renderProgress, 250);
  }
  let exitCode = 0;
  for (const s of suites) {
    if (!fs.existsSync(s.file)) continue;
    const code = await runSuite(s);
    if (code !== 0) {
      exitCode = code;
      break;
    }
  }
  if (progressTimer) clearInterval(progressTimer);
  if (showProgress) process.stdout.write('\r\x1b[K');

  const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);
  const finishedAt = new Date();
  const combined = [stdoutAll.trimEnd(), stderrAll.trimEnd()].filter(Boolean).join('\n');
  const lines = combined.split(/\r?\n/);

  const passCount = lines.filter(l => l.includes('[PASS]') || l.includes('全部通过')).length;
  const failLines = lines.filter(l => /\[FAIL\]|Error:|AssertionError|ERR_/i.test(l));

  const summaryText = (exitCode === 0 && failLines.length === 0)
    ? `[OK] ${passCount} checks passed (${elapsedSec}s) @ ${formatTime(finishedAt)}\n`
    : [
        `[FAIL] exit=${exitCode} pass=${passCount} (${elapsedSec}s) @ ${formatTime(finishedAt)}`,
        ...failLines.slice(0, 25),
        ...(stderrAll.trim() ? ['[STDERR]', ...stderrAll.trim().split(/\r?\n/).slice(-12)] : []),
      ].join('\n') + '\n';

  if (!noLogFile) {
    const detailText = [
      `=== 全量核心回归测试（详细） ===`,
      `开始时间: ${formatTime(startedAt)}`,
      `结束时间: ${formatTime(finishedAt)}`,
      `耗时: ${elapsedSec}s | 退出码: ${exitCode}`,
      `----------------------------------------`,
      combined || '(无输出)',
      `----------------------------------------`,
      summaryText.trimEnd(),
      '',
    ].join('\n');

    fs.mkdirSync(logDir, { recursive: true });
    const logFile = path.join(logDir, `核心回归_${formatFileStamp(finishedAt)}.log`);
    fs.writeFileSync(logFile, detailText, 'utf8');
    pruneOldLogs(logDir, 3);
  }

  if (isDetail) {
    process.stdout.write('\n' + summaryText);
  } else {
    process.stdout.write(summaryText);
  }
  process.exit(exitCode);
})();
