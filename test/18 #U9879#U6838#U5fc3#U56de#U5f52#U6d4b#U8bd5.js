const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const testDir = __dirname;
const logDir = path.join(testDir, 'logs');
const targetScript = path.join(testDir, 'finance.test.js');

// 命令行参数控制：传入 true 输出详细，否则默认输出简洁
const arg = String(process.argv[2] || '').trim().toLowerCase();
const isDetail = arg === 'true' || arg === '1';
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
const child = spawn(process.execPath, [targetScript], {
  cwd: path.resolve(testDir, '..'),
  env: process.env,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stdout = '';
let stderr = '';
let lineBuf = '';
let currentPass = 0;
let currentLabel = '初始化测试环境...';
let progressTimer = null;

function renderProgress() {
  if (!showProgress) return;
  const sec = ((Date.now() - startMs) / 1000).toFixed(1);
  const msg = `[测试中] ${currentPass}/18 · ${currentLabel} (${sec}s)`;
  process.stdout.write(`\r\x1b[K${msg}`);
}

if (showProgress) {
  renderProgress();
  progressTimer = setInterval(renderProgress, 250);
}

child.stdout.on('data', chunk => {
  const text = chunk.toString('utf8');
  stdout += text;
  if (isDetail) {
    process.stdout.write(text);
    return;
  }
  if (showProgress) {
    lineBuf += text;
    const parts = lineBuf.split(/\r?\n/);
    lineBuf = parts.pop() || '';
    for (const line of parts) {
      const m = line.match(/\[PASS\]\s*(\d+)\.\s*([^：\r\n]+)/);
      if (m) {
        currentPass = Number(m[1]) || (currentPass + 1);
        const title = m[2].trim();
        currentLabel = title.length > 18 ? title.slice(0, 18) + '…' : title;
        renderProgress();
      }
    }
  }
});

child.stderr.on('data', chunk => {
  const text = chunk.toString('utf8');
  stderr += text;
  if (isDetail) process.stderr.write(text);
});

child.on('close', code => {
  if (progressTimer) clearInterval(progressTimer);
  if (showProgress) process.stdout.write('\r\x1b[K');

  const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);
  const finishedAt = new Date();
  const combined = [stdout.trimEnd(), stderr.trimEnd()].filter(Boolean).join('\n');
  const lines = combined.split(/\r?\n/);

  const passCount = lines.filter(l => l.includes('[PASS]')).length;
  const failLines = lines.filter(l => /\[FAIL\]|Error:|AssertionError|ERR_/i.test(l));

  const summaryText = (code === 0 && failLines.length === 0)
    ? `[OK] ${passCount || 18}/18 passed (${elapsedSec}s) @ ${formatTime(finishedAt)}\n`
    : [
        `[FAIL] exit=${code} pass=${passCount}/18 (${elapsedSec}s) @ ${formatTime(finishedAt)}`,
        ...failLines.slice(0, 20),
        ...(stderr.trim() ? ['[STDERR]', ...stderr.trim().split(/\r?\n/).slice(-10)] : []),
      ].join('\n') + '\n';

  const detailText = [
    `=== 18 项核心回归测试（详细） ===`,
    `开始时间: ${formatTime(startedAt)}`,
    `结束时间: ${formatTime(finishedAt)}`,
    `耗时: ${elapsedSec}s | 退出码: ${code}`,
    `----------------------------------------`,
    combined || '(无输出)',
    ''
  ].join('\n');

  fs.mkdirSync(logDir, { recursive: true });
  const modeTag = isDetail ? '详细' : '简洁';
  const logName = `核心回归_${formatFileStamp(finishedAt)}_${modeTag}.log`;
  const logPath = path.join(logDir, logName);
  fs.writeFileSync(logPath, isDetail ? detailText : summaryText, 'utf8');
  pruneOldLogs(logDir, 3);

  if (!isDetail) {
    process.stdout.write(summaryText);
  } else {
    process.stdout.write(`\n[日志已保存] test/logs/${logName}\n`);
  }

  process.exit(code ?? 1);
});
