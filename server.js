// 租房管家 —— 后端服务
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const net = require('net');
const { execFile, execFileSync } = require('child_process');
const { AsyncLocalStorage } = require('async_hooks');
const 请求上下文 = new AsyncLocalStorage();

const app = express();
app.disable('x-powered-by');

const 数据目录 = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const 数据文件 = path.join(数据目录, '数据.json');
const 每日备份目录 = path.join(数据目录, '备份', 'daily');
const 附件库 = require('./lib/附件与归档');
const AI客户端 = require('./lib/ai-client');
const totp库 = require('./lib/totp');
const 异地备份 = require('./lib/backup-offsite');
const { 运行影子审计 } = require('./test/财务影子审计');
const { 规范化外观配置 } = require('./public/js/appearance-schema');
const 服务端口 = Number(process.env.PORT || 3000);
const 附件根目录 = path.join(数据目录, '附件');
const 附件待上传目录 = path.join(附件根目录, '待上传');
const 附件在租目录 = path.join(附件根目录, '在租');
const 归档根目录 = path.join(数据目录, '归档');
const 密钥校验文件 = path.join(附件根目录, '密钥校验.json');

// ============ 在线更新：版本读取 ============
let 版本缓存 = null;
function 读版本() {
  if (版本缓存) return 版本缓存;
  let 版本 = '未知', 日期 = '';
  try {
    const v = JSON.parse(fs.readFileSync(path.join(__dirname, '版本.json'), 'utf8'));
    版本 = v.版本; 日期 = v.日期;
  } catch (e) { /* 版本.json 不存在或损坏，用「未知」兜底，不影响服务启动 */ }
  let 提交 = '';
  try {
    // 带 timeout：git 万一卡住不能把整个事件循环阻塞死
    提交 = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: __dirname, encoding: 'utf8', timeout: 5000, windowsHide: true }).trim();
  } catch (e) { /* 非 git 目录 / 没装 git，提交号留空 */ }
  let 仓库 = '';
  try {
    // 拉取地址 = 当前目录 git 仓库的 origin，脱敏剥离可能存在的内嵌凭据段
    仓库 = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: __dirname, encoding: 'utf8', timeout: 5000, windowsHide: true })
      .trim()
      .replace(/^(https?:\/\/)[^/@\s]+@/i, '$1');
  } catch (e) { /* 没配 origin 就留空 */ }
  return (版本缓存 = { 版本, 提交, 日期, 仓库 });
}

function 静态资源指纹() {
  try {
    const h = crypto.createHash('sha1');
    h.update(String(读版本().提交 || 'dev'));
    const 扫 = dir => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) 扫(p);
        else if (/\.(js|css|html|svg|json)$/i.test(ent.name)) {
          const st = fs.statSync(p);
          h.update(`${ent.name}:${st.size}:${Math.trunc(st.mtimeMs)};`);
        }
      }
    };
    扫(path.join(__dirname, 'public'));
    return h.digest('hex').slice(0, 12);
  } catch (e) {
    return 读版本().提交 || '0000000';
  }
}

// 统一走 execFile（不用 exec，免 shell 注入 + Windows 中文路径转义问题）
function 跑命令(命令, 参数, 超时 = 20000) {
  return new Promise((resolve, reject) => {
    execFile(命令, 参数, {
      cwd: __dirname, timeout: 超时, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } // 凭据失效时直接报错，不弹交互提示卡死进程
    }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message || '').trim() || '命令执行失败'));
      resolve(String(stdout).trim());
    });
  });
}

function 是Git网络传输错(err) {
  const msg = String((err && err.message) || err || '');
  return /gnutls_handshake|TLS connection|SSL_|Recv failure|Connection reset|ECONNRESET|Connection closed|unable to access|Failed to connect|Could not resolve|timed out|RPC failed|early EOF/i.test(msg);
}

// 在线更新远程 git 容错：默认配置失败且属于 TLS/连接瞬断时，依次尝试 HTTP/1.1 与单次无代理直连兜底（不改 .gitconfig）
async function 跑远程Git(gitArgs, 超时 = 45000) {
  const 策略列表 = [
    gitArgs,
    ['-c', 'http.version=HTTP/1.1', ...gitArgs],
    ['-c', 'http.proxy=', '-c', 'https.proxy=', '-c', 'http.version=HTTP/1.1', ...gitArgs],
  ];
  let 最后错误 = null;
  for (let i = 0; i < 策略列表.length; i++) {
    try {
      return await 跑命令('git', 策略列表[i], 超时);
    } catch (e) {
      最后错误 = e;
      if (!是Git网络传输错(e) || i === 策略列表.length - 1) throw e;
      await new Promise(r => setTimeout(r, 800));
    }
  }
  throw 最后错误;
}

let 更新中 = false; // 并发锁：apply / rollback 共用

// 解析「更新日志.md」文本，按 "## 版本 — 日期" 切段
function 解析更新日志文本(文本) {
  const 段落 = String(文本 || '').split(/^##\s+/m).slice(1);
  return 段落.map(块 => {
    const 行 = 块.split('\n');
    const 标题行 = (行[0] || '').trim();
    // 标题形如「1.0.0 — 2026-08-26」，全角/半角破折号都认；
    // 不能直接 split('-')，否则日期里的 - 会被误切成三段
    const 匹配 = 标题行.match(/^(\S+)\s*[—–-]\s*(.*)$/);
    const 版本部分 = 匹配 ? 匹配[1] : 标题行;
    const 日期部分 = 匹配 ? 匹配[2].trim() : '';
    const 条目 = 行.slice(1).map(l => l.trim()).filter(l => l.startsWith('-')).map(l => l.replace(/^-\s*/, ''));
    return { 版本: 版本部分 || 标题行, 日期: 日期部分 || '', 条目 };
  });
}
function 读更新日志() {
  try { return 解析更新日志文本(fs.readFileSync(path.join(__dirname, '更新日志.md'), 'utf8')); }
  catch (e) { return []; }
}

// 更新/回滚成功后触发重启：直接退出，由外部守护拉起新进程
//   Windows → guard.js 识别退出码 88 后重新 spawn
//   Linux   → pm2 / systemd 的 autorestart、Restart=always 同样会拉起，不用特殊处理
// 不调 `pm2 restart <名字>`：进程名写死不可靠，且万一命令执行成功而本进程没退出，
// 更新锁 `更新中` 会永远停在 true，之后所有更新/回滚都返回 409，只能手动重启才能恢复
function 触发重启() {
  setTimeout(() => process.exit(88), 800);
}

// 备份目录只保留最近 N 份自动备份，避免每次更新堆一个几十 KB 的文件把磁盘塞满。
// 只清理本程序生成的「更新前_ / 回滚前_」文件，手动放进来的备份一律不动
function 清理旧备份(目录, 保留 = 20) {
  try {
    const 文件 = fs.readdirSync(目录)
      .filter(f => /^(更新前|回滚前|强制同步前)_.*\.json$/.test(f))
      .map(f => ({ 名: f, 时间: fs.statSync(path.join(目录, f)).mtimeMs }))
      .sort((a, b) => a.时间 - b.时间);
    for (const x of 文件.slice(0, Math.max(0, 文件.length - 保留))) fs.unlinkSync(path.join(目录, x.名));
  } catch (e) { /* 清理失败不影响更新主流程 */ }
}

// ----------密码---------
// 登录凭据单独存 data/登录凭据.json（加盐 scrypt 哈希，不存明文），理由：
//   1. 不混进 数据.json（与账目数据分离）；完整备份导出/导入时会一并带上
//   2. .gitignore 的 data/*.json 已覆盖，不会误提交到仓库
// 首次运行：凭据文件不存在时随机生成密码并打印（代码里不写死明文密码，开源安全）
const 默认用户名 = 'admin';
const 凭据文件 = path.join(数据目录, '登录凭据.json');
let 凭据缓存 = null;
let 内存备份密钥 = '';
function 读自动备份密钥() { return String(内存备份密钥 || process.env.BACKUP_KEY || '').trim(); }
function 加密备份(obj, 口令) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(String(口令), salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(obj), 'utf8');
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    类型: '租房管家加密备份',
    算法: 'scrypt-aes-256-gcm',
    版本: '1',
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    data: enc.toString('base64')
  };
}
function 解密备份(包, 口令) {
  const salt = Buffer.from(String(包.salt || ''), 'hex');
  const iv = Buffer.from(String(包.iv || ''), 'hex');
  const tag = Buffer.from(String(包.tag || ''), 'hex');
  const key = crypto.scryptSync(String(口令), salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(Buffer.from(String(包.data || ''), 'base64')), decipher.final()]);
  return JSON.parse(dec.toString('utf8'));
}
function 随机密码() { return crypto.randomBytes(6).toString('hex'); } // 12 位随机十六进制
function 算哈希(密码, 盐) { return crypto.scryptSync(String(密码), 盐, 64).toString('hex'); }
function 造凭据(用户名, 密码) { const 盐 = crypto.randomBytes(16).toString('hex'); return { 用户名: String(用户名), 盐, 哈希: 算哈希(密码, 盐) }; }
function 写凭据(凭据) {
  fs.mkdirSync(数据目录, { recursive: true });
  const 临时 = 凭据文件 + '.tmp';
  fs.writeFileSync(临时, JSON.stringify(凭据, null, 2), { encoding: 'utf8', mode: 0o600 }); fs.renameSync(临时, 凭据文件);
  凭据缓存 = 凭据;
}
function 读凭据() {
  if (凭据缓存) return 凭据缓存;
  try {
    if (fs.existsSync(凭据文件)) {
      凭据缓存 = JSON.parse(fs.readFileSync(凭据文件, 'utf8'));
      return 凭据缓存;
    }
  }
  catch (e) { console.error('读取登录凭据失败，回退默认账号：', e.message); }
  // 凭据文件不存在（首次启动或被删）→ 随机生成并打印，登录后可在「设置 → 登录密码」里改
  const 初始密码 = 随机密码();
  console.log('\n========================================');
  console.log('  首次启动，已生成随机登录密码：');
  console.log('  用户名：' + 默认用户名);
  console.log('  密　码：' + 初始密码);
  console.log('  请登录后在「设置 → 登录密码」里修改');
  console.log('========================================\n');
  const 凭据 = 造凭据(默认用户名, 初始密码); 写凭据(凭据); return 凭据;
}
// ============ 客人档案（data\客人档案.json，独立文件） ============
// 登记过身份证或电话的客人存一份，下次录同一个人时按姓名带出来，省得重复敲。
// 单独放一个文件：跟 数据.json 解耦，坏了也只影响「自动填充」这一个便利功能，不影响账目。
const 客人档案文件 = path.join(数据目录, '客人档案.json');
function 读客人档案() {
  try { const a = JSON.parse(fs.readFileSync(客人档案文件, 'utf8')); return Array.isArray(a) ? a : []; }
  catch (e) { return []; }   // 不存在/损坏都按空档案处理，绝不能因此挡住入住登记
}
function 写客人档案(列表) {
  try {
    fs.mkdirSync(数据目录, { recursive: true });
    const 临时 = 客人档案文件 + '.tmp';
    fs.writeFileSync(临时, JSON.stringify(列表, null, 2), { encoding: 'utf8', mode: 0o600 }); fs.renameSync(临时, 客人档案文件);
  } catch (e) { console.error('客人档案写入失败（不影响主流程）：' + e.message); }
}
// 过滤仅属于当次预订的临时备注（如「携程预订 ¥126」「预订已收定金 ¥126」），避免写进客人档案或下次自动引用
function 过滤预订类备注(备注) {
  const 原始 = String(备注 || '').trim();
  if (!原始) return '';
  return 原始.split(/[；;]+/).map(s => s.trim()).filter(s =>
    s && !/^(?:(?:微信|美团|携程|电话|到店|平台)?预订(?:已收定金)?|预订已收定金)(?:\s*[¥￥]?\s*\d+(?:\.\d+)?)?$/.test(s)
  ).join('；');
}

// 记一位客人：要有姓名，且身份证/电话/备注至少填了一个。认人优先看身份证（同名不同人太常见）
// 档案id：前端从档案带出来时回传的来源 id。带了它就**覆盖那一条**（用户改了什么就存什么），不新增。
function 记客人(姓名, 身份证, 电话, 备注, 档案id) {
  const 名 = String(姓名 || '').trim(), 证 = String(身份证 || '').trim();
  const 话 = String(电话 || '').trim(), 备 = String(备注 || '').trim();
  if (!名 || (!证 && !话 && !备)) return null;
  const 档案 = 读客人档案();
  const 来源 = (档案id != null && 档案id !== '') ? 档案.find(x => x.id === Number(档案id)) : null;
  let 条 = 来源 || (证 ? 档案.find(x => String(x.身份证 || '') === 证)
                       : 档案.find(x => x.姓名 === 名 && String(x.电话 || '') === 话));
  if (!条) { 条 = { id: 新id(档案), 姓名: 名, 身份证: 证, 电话: 话, 备注: 备 }; 档案.push(条); }
  else if (来源) {
    // 就是这条被带出去改过的：姓名/证/话 直接覆盖（改空也算改），
    // 备注只在传了内容时更新——月租那边不传备注、日租非首行也不传，不能因此把已存的备注抹掉
    条.姓名 = 名; 条.身份证 = 证; 条.电话 = 话;
    if (备) 条.备注 = 备;
  } else {
    条.姓名 = 名; if (证) 条.身份证 = 证; if (话) 条.电话 = 话; if (备) 条.备注 = 备;   // 老条目只补不清空
  }
  条.更新时间 = new Date().toISOString();
  写客人档案(档案);
  return 条;
}

// 定长比较，避免用耗时差反推密码
function 定长相等(甲, 乙) {
  const a = Buffer.from(String(甲)), b = Buffer.from(String(乙));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function 摘要相等(甲, 乙) {
  const a = crypto.createHash('sha256').update(String(甲)).digest();
  const b = crypto.createHash('sha256').update(String(乙)).digest();
  return crypto.timingSafeEqual(a, b);
}
function 校验凭据(用户名, 密码) {
  const 凭据 = 读凭据();
  // 先算 scrypt 再做定长摘要比对，消除用户名不匹配时的短路时延差（防用户名枚举）
  const 密码匹配 = 定长相等(算哈希(String(密码 || ''), 凭据.盐), 凭据.哈希);
  const 用户匹配 = 摘要相等(String(用户名 || ''), 凭据.用户名);
  return Boolean(用户匹配 & 密码匹配);
}

// ============ 会话鉴权（HttpOnly 签名 Cookie，替代原生 Basic Auth 弹窗） ============
const 会话Cookie名 = 'th_session';
const 会话有效期秒 = 7 * 24 * 3600; // 7 天
const 会话密钥文件 = path.join(数据目录, '.session_secret');
let 缓存会话主密钥 = null;
function 读会话主密钥() {
  const envSec = String(process.env.SESSION_SECRET || '').trim();
  if (envSec) return envSec;
  if (缓存会话主密钥) return 缓存会话主密钥;
  try {
    if (fs.existsSync(会话密钥文件)) {
      const s = fs.readFileSync(会话密钥文件, 'utf8').trim();
      if (s.length >= 32) { 缓存会话主密钥 = s; return s; }
    }
  } catch (e) {}
  const 新密 = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(数据目录, { recursive: true });
    fs.writeFileSync(会话密钥文件, 新密, { encoding: 'utf8', mode: 0o600 });
  } catch (e) {}
  缓存会话主密钥 = 新密;
  return 新密;
}
const 已吊销会话 = new Map(); // jti -> expMs
const 已吊销会话文件 = path.join(数据目录, '.revoked_sessions.json');
function 加载已吊销会话() {
  try {
    if (!fs.existsSync(已吊销会话文件)) return;
    const raw = JSON.parse(fs.readFileSync(已吊销会话文件, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    const now = Date.now();
    for (const [k, exp] of Object.entries(raw)) {
      const expMs = Number(exp);
      if (k && Number.isFinite(expMs) && expMs > now) 已吊销会话.set(k, expMs);
    }
  } catch (e) {}
}
function 保存已吊销会话() {
  try {
    fs.mkdirSync(数据目录, { recursive: true });
    const obj = {};
    for (const [k, exp] of 已吊销会话) obj[k] = exp;
    const tmp = `${已吊销会话文件}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, 已吊销会话文件);
  } catch (e) {}
}
加载已吊销会话();
function 清理已吊销会话(落盘 = false) {
  const now = Date.now();
  let 变动 = false;
  for (const [k, exp] of 已吊销会话) {
    if (exp <= now) { 已吊销会话.delete(k); 变动 = true; }
  }
  if (已吊销会话.size > 5000) {
    const 删数 = 已吊销会话.size - 4000;
    let n = 0;
    for (const k of 已吊销会话.keys()) { 已吊销会话.delete(k); 变动 = true; if (++n >= 删数) break; }
  }
  if (落盘 || 变动) 保存已吊销会话();
}

// 在线登录设备（活跃会话列表：供安全设置页查看与踢下线）
const 活跃会话表 = new Map(); // jti -> { sid, jti, 用户名, ip, 设备, 登录时间, 登录时间戳, 最后活跃, 最后活跃时间戳, exp }
const 活跃会话文件 = path.join(数据目录, '.active_sessions.json');
let 上次活跃会话落盘 = 0;

function 生成会话Sid(jti) {
  return crypto.createHash('sha256').update(String(jti || '')).digest('hex').slice(0, 12);
}
function 简写UA(ua) {
  const s = String(ua || '');
  if (!s) return '未知设备';
  const os = /iPhone/i.test(s) ? 'iPhone'
    : (/iPad/i.test(s) ? 'iPad'
      : (/Android/i.test(s) ? 'Android'
        : (/Mac OS X|Macintosh/i.test(s) ? 'macOS'
          : (/Windows/i.test(s) ? 'Windows'
            : (/Linux/i.test(s) ? 'Linux' : '浏览器')))));
  const br = /MicroMessenger/i.test(s) ? '微信'
    : (/Edg\//i.test(s) ? 'Edge'
      : (/Chrome\//i.test(s) && !/Edg\//i.test(s) ? 'Chrome'
        : (/Firefox\//i.test(s) ? 'Firefox'
          : (/Safari\//i.test(s) && !/Chrome\//i.test(s) ? 'Safari' : ''))));
  return [os, br].filter(Boolean).join(' · ') || '未知设备';
}
function 格式化北京时间(ms = Date.now()) {
  const b = 北京(ms);
  return `${b.getUTCFullYear()}-${补零(b.getUTCMonth() + 1)}-${补零(b.getUTCDate())} ${补零(b.getUTCHours())}:${补零(b.getUTCMinutes())}:${补零(b.getUTCSeconds())}`;
}
function 加载活跃会话() {
  try {
    if (!fs.existsSync(活跃会话文件)) return;
    const raw = JSON.parse(fs.readFileSync(活跃会话文件, 'utf8'));
    if (!Array.isArray(raw)) return;
    const now = Date.now();
    for (const r of raw) {
      if (!r || !r.jti || !(Number(r.exp) > now) || 已吊销会话.has(r.jti)) continue;
      活跃会话表.set(r.jti, r);
    }
  } catch (e) {}
}
function 保存活跃会话(强制 = false) {
  const now = Date.now();
  if (!强制 && now - 上次活跃会话落盘 < 5 * 60 * 1000) return;
  上次活跃会话落盘 = now;
  try {
    fs.mkdirSync(数据目录, { recursive: true });
    for (const [k, v] of 活跃会话表) {
      if (!(Number(v.exp) > now) || 已吊销会话.has(k)) 活跃会话表.delete(k);
    }
    const tmp = `${活跃会话文件}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...活跃会话表.values()].slice(-200)), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, 活跃会话文件);
  } catch (e) {}
}
加载活跃会话();
function 登记活跃会话(info, req) {
  if (!info || !info.jti) return;
  const now = Date.now();
  const strNow = 格式化北京时间(now);
  活跃会话表.set(info.jti, {
    sid: 生成会话Sid(info.jti),
    jti: info.jti,
    用户名: info.u || '',
    ip: 取客户端IP(req) || '—',
    设备: 简写UA(req.headers && req.headers['user-agent']),
    登录时间: strNow,
    登录时间戳: now,
    最后活跃: strNow,
    最后活跃时间戳: now,
    exp: Number(info.exp) || (now + 会话有效期秒 * 1000),
  });
  保存活跃会话(true);
}
function 刷新活跃会话(info, req) {
  if (!info || !info.jti) return;
  const now = Date.now();
  const 已有 = 活跃会话表.get(info.jti);
  if (!已有) {
    登记活跃会话(info, req);
    return;
  }
  if (now - (已有.最后活跃时间戳 || 0) >= 60 * 1000) {
    已有.最后活跃 = 格式化北京时间(now);
    已有.最后活跃时间戳 = now;
    const ip = 取客户端IP(req);
    if (ip) 已有.ip = ip;
    保存活跃会话(false);
  }
}

// 两步验证（TOTP）辅助：信任设备 Cookie + 挑战票据
const 信任Cookie名 = 'th_totp_trust';
const 信任有效期秒 = 30 * 24 * 3600; // 30 天
const 待绑定TOTP表 = new Map(); // jti -> { secret, expMs }

function 信任派生密钥(凭据) {
  return crypto.createHmac('sha256', 会话密钥(凭据)).update(`totp-trust:${凭据.totpSecret || ''}`).digest();
}
function 签发TOTP信任Token(凭据) {
  const 载荷 = Buffer.from(JSON.stringify({ u: 凭据.用户名, exp: Date.now() + 信任有效期秒 * 1000 })).toString('base64url');
  const 签名 = crypto.createHmac('sha256', 信任派生密钥(凭据)).update(载荷).digest('hex');
  return `${载荷}.${签名}`;
}
function 写TOTP信任Cookie(res, req, token) {
  const 属性 = [`${信任Cookie名}=${encodeURIComponent(token)}`, 'HttpOnly', 'Path=/', 'SameSite=Lax', `Max-Age=${信任有效期秒}`];
  if (是HTTPS请求(req)) 属性.push('Secure');
  res.append ? res.append('Set-Cookie', 属性.join('; ')) : res.setHeader('Set-Cookie', 属性.join('; '));
}
function 清TOTP信任Cookie(res, req) {
  const 属性 = [`${信任Cookie名}=`, 'HttpOnly', 'Path=/', 'SameSite=Lax', 'Max-Age=0'];
  if (是HTTPS请求(req)) 属性.push('Secure');
  res.append ? res.append('Set-Cookie', 属性.join('; ')) : res.setHeader('Set-Cookie', 属性.join('; '));
}
function 校验TOTP信任Cookie(req, 凭据) {
  if (!凭据 || !凭据.totpEnabled || !凭据.totpSecret) return false;
  const raw = 解析Cookie(req, 信任Cookie名);
  if (!raw) return false;
  const 点 = raw.indexOf('.');
  if (点 <= 0) return false;
  const 载荷 = raw.slice(0, 点);
  const 签名 = raw.slice(点 + 1);
  const 期望 = crypto.createHmac('sha256', 信任派生密钥(凭据)).update(载荷).digest('hex');
  if (!定长相等(签名, 期望)) return false;
  try {
    const 数据 = JSON.parse(Buffer.from(载荷, 'base64url').toString('utf8'));
    return Boolean(数据 && 数据.u === 凭据.用户名 && Number(数据.exp) > Date.now());
  } catch (e) { return false; }
}
function 签发TOTP票据(凭据, req) {
  const 来源指纹 = crypto.createHash('sha256')
    .update(`${取客户端IP(req)}|${String((req.headers && req.headers['user-agent']) || '')}`)
    .digest('hex').slice(0, 16);
  const 载荷 = Buffer.from(JSON.stringify({ u: 凭据.用户名, fp: 来源指纹, exp: Date.now() + 180 * 1000 })).toString('base64url');
  const 签名 = crypto.createHmac('sha256', 会话密钥(凭据)).update(`totp-ticket:${载荷}`).digest('hex');
  return `${载荷}.${签名}`;
}
function 校验TOTP票据(ticket, 凭据, req) {
  if (!ticket || typeof ticket !== 'string') return false;
  const 点 = ticket.indexOf('.');
  if (点 <= 0) return false;
  const 载荷 = ticket.slice(0, 点);
  const 签名 = ticket.slice(点 + 1);
  const 期望 = crypto.createHmac('sha256', 会话密钥(凭据)).update(`totp-ticket:${载荷}`).digest('hex');
  if (!定长相等(签名, 期望)) return false;
  try {
    const 数据 = JSON.parse(Buffer.from(载荷, 'base64url').toString('utf8'));
    const 来源指纹 = crypto.createHash('sha256')
      .update(`${取客户端IP(req)}|${String((req.headers && req.headers['user-agent']) || '')}`)
      .digest('hex').slice(0, 16);
    return Boolean(数据 && 数据.u === 凭据.用户名 && 数据.fp === 来源指纹 && Number(数据.exp) > Date.now());
  } catch (e) { return false; }
}
function 校验二步动态码或恢复码(凭据, 输入码) {
  const raw = String(输入码 || '').trim();
  if (!raw || !凭据 || !凭据.totpEnabled || !凭据.totpSecret) return { ok: false, 类型: '' };
  if (/^\d{6}$/.test(raw.replace(/[\s-]+/g, ''))) {
    const 验 = totp库.校验TOTP码(凭据.totpSecret, raw, 1);
    if (!验.ok) return { ok: false, 类型: 'totp' };
    if (Number(凭据.totpLastStep || 0) >= 验.step) {
      return { ok: false, 错误: '该动态验证码已使用过，请等待下一组 6 位验证码' };
    }
    凭据.totpLastStep = 验.step;
    写凭据(凭据);
    return { ok: true, 类型: 'totp' };
  }
  const hashes = Array.isArray(凭据.totpRecoveryHashes) ? 凭据.totpRecoveryHashes : [];
  const targetHash = totp库.哈希恢复码(raw);
  const idx = hashes.findIndex(h => 定长相等(h, targetHash));
  if (idx >= 0) {
    凭据.totpRecoveryHashes = hashes.filter((_, i) => i !== idx);
    写凭据(凭据);
    return { ok: true, 类型: 'recovery' };
  }
  return { ok: false, 类型: 'unknown' };
}

// 可选高危操作二次验证登录密码（默认关闭，开启后解锁月份/导入覆盖/改删 AI 密钥/关闭防护时拦截校验）
function 取二次验密口令(req) {
  const bPwd = req && req.body && typeof req.body === 'object' ? req.body.验证密码 : '';
  if (bPwd !== undefined && bPwd !== null && String(bPwd) !== '') return String(bPwd);
  const h = req && req.headers ? req.headers['x-confirm-password'] : '';
  if (!h) return '';
  try { return decodeURIComponent(String(h)); } catch (e) { return String(h); }
}
function 需要二次验密拦截(req, res, data) {
  const 开启 = Boolean(data && data.settings && data.settings.敏感操作二次验密);
  if (!开启) return false;
  const 键 = `pwd:${登录来源键(req, 取客户端IP(req))}`;
  const 全锁键 = 'pwd:global';
  const 锁剩余 = Math.max(查登录锁(键), 查登录锁(全锁键));
  if (锁剩余 > 0) {
    res.status(429).json({ 错误: `确认密码输错次数过多，请 ${Math.ceil(锁剩余 / 60000)} 分钟后再试` });
    return true;
  }
  const 口令 = 取二次验密口令(req);
  if (!口令) {
    res.status(403).json({ 错误: '已开启高危操作保护，请输入当前登录密码确认', 需验证密码: true });
    return true;
  }
  const 凭据 = 读凭据();
  if (!校验凭据(凭据.用户名, 口令)) {
    记登录失败(键);
    记账号失败(全锁键);
    res.status(403).json({ 错误: '当前登录密码不正确', 需验证密码: true });
    return true;
  }
  登录失败表.delete(键);
  登录失败表.delete(全锁键);
  return false;
}

// 密钥由独立服务端主密钥（绝不打入备份）+ 当前凭据派生：服务重启不掉登录，改密码/登出立即作废
function 会话密钥(凭据) {
  return crypto.createHmac('sha256', 读会话主密钥()).update(`tianhui-session-v2:${凭据.盐}:${凭据.哈希}`).digest();
}
function 签发会话Token(凭据) {
  const jti = crypto.randomBytes(12).toString('hex');
  const 载荷 = Buffer.from(JSON.stringify({ u: 凭据.用户名, jti, exp: Date.now() + 会话有效期秒 * 1000 })).toString('base64url');
  const 签名 = crypto.createHmac('sha256', 会话密钥(凭据)).update(载荷).digest('hex');
  return `${载荷}.${签名}`;
}
function 校验会话Token(token) {
  if (!token || typeof token !== 'string') return null;
  const 点 = token.indexOf('.');
  if (点 <= 0) return null;
  const 载荷 = token.slice(0, 点);
  const 签名 = token.slice(点 + 1);
  const 凭据 = 读凭据();
  const 期望 = crypto.createHmac('sha256', 会话密钥(凭据)).update(载荷).digest('hex');
  if (!定长相等(签名, 期望)) return null;
  try {
    const 数据 = JSON.parse(Buffer.from(载荷, 'base64url').toString('utf8'));
    if (!数据 || 数据.u !== 凭据.用户名 || Number(数据.exp) <= Date.now()) return null;
    if (数据.jti && 已吊销会话.has(数据.jti)) return null;
    return 数据;
  } catch (e) { return null; }
}
function 解析Cookie(req, 名) {
  const raw = req.headers.cookie || '';
  for (const 段 of raw.split(';')) {
    const i = 段.indexOf('=');
    if (i <= 0) continue;
    if (段.slice(0, i).trim() === 名) {
      const 值 = 段.slice(i + 1).trim();
      try { return decodeURIComponent(值); } catch (e) { return 值; }
    }
  }
  return '';
}
function 是HTTPS请求(req) {
  const 直连 = String((req && req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
  return Boolean(
    (req && req.secure) ||
    process.env.FORCE_SECURE_COOKIE === '1' ||
    (是可信反代(直连) && String((req && req.headers && req.headers['x-forwarded-proto']) || '').toLowerCase() === 'https')
  );
}
function 可信反代集合() {
  const set = new Set(['127.0.0.1', '::1']);
  const raw = String(process.env.TRUSTED_PROXY_IPS || '').trim();
  if (raw) {
    for (const s of raw.split(',')) {
      const ip = String(s || '').trim().replace(/^::ffff:/, '');
      if (ip) set.add(ip);
    }
  }
  return set;
}
function 是可信反代(ip) {
  const norm = String(ip || '').trim().replace(/^::ffff:/, '');
  if (!norm) return false;
  return 可信反代集合().has(norm);
}
function 是合法IP(s) {
  return Boolean(s) && net.isIP(s) !== 0;
}
function 取客户端IP(req) {
  const 直连 = String((req.socket && req.socket.remoteAddress) || '').trim().replace(/^::ffff:/, '');
  if (!是可信反代(直连)) return 直连;
  // 默认不采信外部可伪造的 CF-Connecting-IP，仅当明确部署在 Cloudflare 后并开启 TRUST_CF_HEADER=1 时才读取
  if (process.env.TRUST_CF_HEADER === '1' && req.headers['cf-connecting-ip']) {
    const cf = String(req.headers['cf-connecting-ip']).trim().replace(/^::ffff:/, '');
    if (是合法IP(cf)) return cf;
  }
  // 最末跳可信反代覆盖写入的 X-Real-IP（非回环/非反代自身 IP）优先于可追加的 XFF
  const realIp = String(req.headers['x-real-ip'] || '').trim().replace(/^::ffff:/, '');
  if (是合法IP(realIp) && !是可信反代(realIp)) return realIp;
  const xff = String(req.headers['x-forwarded-for'] || '');
  if (xff) {
    const parts = xff.split(',').map(s => s.trim().replace(/^::ffff:/, '')).filter(是合法IP);
    for (let i = parts.length - 1; i >= 0; i--) {
      if (!是可信反代(parts[i])) return parts[i];
    }
    if (parts.length) return parts[0];
  }
  return 是合法IP(realIp) ? realIp : 直连;
}
function 写登录Cookie(res, req, token) {
  const 属性 = [`${会话Cookie名}=${encodeURIComponent(token)}`, 'HttpOnly', 'Path=/', 'SameSite=Lax', `Max-Age=${会话有效期秒}`];
  if (是HTTPS请求(req)) 属性.push('Secure');
  res.append ? res.append('Set-Cookie', 属性.join('; ')) : res.setHeader('Set-Cookie', 属性.join('; '));
}
function 清登录Cookie(res, req) {
  const 属性 = [`${会话Cookie名}=`, 'HttpOnly', 'Path=/', 'SameSite=Lax', 'Max-Age=0'];
  if (是HTTPS请求(req)) 属性.push('Secure');
  res.append ? res.append('Set-Cookie', 属性.join('; ')) : res.setHeader('Set-Cookie', 属性.join('; '));
}

// 响应 Gzip 压缩 + 静态资源分级缓存（带真实 git 短哈希 ?v= 的 JS/CSS 走 7 天强缓存，其余全部禁缓存）
const 静态Gzip缓存 = new Map();
const 可压缩MIME = {
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};
const 静态MIME = {
  ...可压缩MIME,
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};
const 公共根目录 = path.resolve(__dirname, 'public');

function 支持Gzip(req) {
  return /\bgzip\b/i.test(String((req && req.headers && req.headers['accept-encoding']) || ''));
}

function 是版本化强缓存请求(req, ext) {
  if (!/\.(js|css|svg|json)$/i.test(ext)) return false;
  const v = String((req && req.query && req.query.v) || '').trim();
  return /^[0-9a-f]{6,40}$/i.test(v);
}

function 发送静态资源(req, res, filePath) {
  const 规范 = path.resolve(filePath);
  if (规范 !== 公共根目录 && !规范.startsWith(公共根目录 + path.sep)) {
    return res.status(403).end();
  }
  let st;
  try {
    st = fs.statSync(规范);
    if (!st.isFile()) return res.status(404).end();
  } catch (e) {
    return res.status(404).end();
  }
  const ext = path.extname(规范).toLowerCase();
  const mime = 静态MIME[ext];
  if (mime) res.setHeader('Content-Type', mime);

  const 版本强缓存 = 是版本化强缓存请求(req, ext);
  res.setHeader(
    'Cache-Control',
    版本强缓存 ? 'public, max-age=604800, immutable' : 'no-cache, no-store, must-revalidate'
  );

  const etag = `W/"${st.size}-${Math.trunc(st.mtimeMs)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Vary', 'Accept-Encoding');

  if (版本强缓存 && req.headers['if-none-match'] === etag) {
    return res.status(304).end();
  }

  if (可压缩MIME[ext] && st.size >= 512 && 支持Gzip(req)) {
    const cacheKey = `${规范}|${st.size}|${st.mtimeMs}`;
    let gz = 静态Gzip缓存.get(cacheKey);
    if (!gz) {
      const raw = fs.readFileSync(规范);
      gz = zlib.gzipSync(raw, { level: zlib.constants.Z_BEST_SPEED });
      if (静态Gzip缓存.size >= 64) {
        const firstKey = 静态Gzip缓存.keys().next().value;
        if (firstKey !== undefined) 静态Gzip缓存.delete(firstKey);
      }
      静态Gzip缓存.set(cacheKey, gz);
    }
    res.setHeader('Content-Encoding', 'gzip');
    return res.status(200).send(gz);
  }

  return res.sendFile(规范);
}

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://challenges.cloudflare.com; frame-src 'self' https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'"
  );
  if (是HTTPS请求(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
  }
  const 原json = res.json.bind(res);
  res.json = (body) => {
    if (
      res.statusCode !== 204 &&
      res.statusCode !== 304 &&
      !res.getHeader('Content-Encoding') &&
      支持Gzip(req)
    ) {
      const str = JSON.stringify(body);
      if (typeof str === 'string' && Buffer.byteLength(str, 'utf8') >= 1024) {
        const gz = zlib.gzipSync(Buffer.from(str, 'utf8'), { level: zlib.constants.Z_BEST_SPEED });
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.send(gz);
      }
    }
    return 原json(body);
  };
  请求上下文.run({ ip: 取客户端IP(req) }, () => next());
});

// CSRF 防线：浏览器发起的跨站写请求（POST/PUT/PATCH/DELETE）直接 403。
// Sec-Fetch-Site 是浏览器带的请求来源标记：same-origin=同源、none=非浏览器/直接导航，其余（cross-site/same-site）都拦。
// 没带这个头（旧浏览器、curl、脚本、本地工具）不拦、放开——只挡浏览器跨站，不挡正常调用。
app.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const 来源 = req.headers['sec-fetch-site'];
    if (来源 && 来源 !== 'same-origin' && 来源 !== 'none') return res.status(403).json({ 错误: '跨站请求被拒绝' });
    const origin = req.headers['origin'];
    if (!来源 && origin) {
      try {
        if (new URL(origin).host !== String(req.headers['host'] || '')) {
          return res.status(403).json({ 错误: '跨站 Origin 被拒绝' });
        }
      } catch (e) { return res.status(403).json({ 错误: '跨站 Origin 无效' }); }
    }
  }
  next();
});

const 登录小包Json解析 = express.json({ limit: '64kb' });
const 默认Json解析 = express.json({ limit: '20mb' });
// 公开登录/诊断接口收紧至 64kb 防大包放大 DoS；/api/import 单独挂 100mb 限制；其余接口保持 20mb
app.use((req, res, next) => {
  if (req.path === '/api/import') return next();
  if (req.path === '/api/login' || req.path === '/api/login/turnstile-diag') return 登录小包Json解析(req, res, next);
  return 默认Json解析(req, res, next);
});

// 独立登录页（无需登录即可访问；已登录则直接回首页）
app.get('/login', (req, res) => {
  if (校验会话Token(解析Cookie(req, 会话Cookie名))) return res.redirect('/');
  try {
    const html = fs.readFileSync(path.join(__dirname, 'public', 'login.html'), 'utf8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.type('html').send(html.replaceAll('__版本__', 静态资源指纹()));
  } catch (e) {
    记系统错误('login-page', e, 'GET /login');
    res.status(500).send('登录页加载失败，请稍后重试');
  }
});

// 登录接口：按「来源」限流防爆破——同一来源连续输错 5 次锁 5 分钟，输对即清零。
// 输错固定延迟 2 秒，但延迟不占并发名额（别人无法靠「占坑」把你挡在门外）。
// 来源 = 真实客户端 IP；反代没透传真实 IP（看到的全是 127.0.0.1）时，退化为「IP + 浏览器标识」。
let 登录校验并发 = 0;
const 登录失败表 = new Map();
const 登录失败上限 = 5, 登录失败窗口 = 10 * 60 * 1000, 登录冷却 = 5 * 60 * 1000;
function 是回环IP(ip) { return !ip || ip === '127.0.0.1' || ip === '::1'; }
function 登录来源键(req, ip) {
  return 是回环IP(ip) ? `lo|${String(req.headers['user-agent'] || '').slice(0, 160)}` : ip;
}
function 清理限流表(表) {
  if (表.size <= 3000) return;
  const now = Date.now();
  const 保护键 = k => k.startsWith('acct:') || k.startsWith('unlock:') || k.startsWith('pwd:');
  for (const [k, v] of 表) {
    const 锁着 = (v.锁到 || 0) > now;
    if (!锁着 && now - (v.起 || v.首次 || 0) > 3600 * 1000) 表.delete(k);
  }
  // 严禁表.clear()，仅按插入顺序淘汰最早的非保护普通 IP 键，永久保护账号锁与密钥锁
  if (表.size > 3000) {
    let 需删 = 表.size - 2500;
    for (const k of 表.keys()) {
      if (需删 <= 0) break;
      if (保护键(k)) continue;
      表.delete(k);
      需删--;
    }
  }
}
function 命中限频(表, 键, 上限, 窗口ms) {
  const now = Date.now();
  const r = 表.get(键);
  if (!r || now - r.起 > 窗口ms) { 表.set(键, { 起: now, 数: 1 }); 清理限流表(表); return false; }
  r.数 += 1;
  return r.数 > 上限;
}
function 查登录锁(键) {
  const r = 登录失败表.get(键);
  if (!r) return 0;
  const now = Date.now();
  if (r.锁到 > now) return r.锁到 - now;
  if (now - r.首次 > 登录失败窗口) 登录失败表.delete(键);
  return 0;
}
function 记登录失败(键) {
  const now = Date.now();
  let r = 登录失败表.get(键);
  if (!r || now - r.首次 > 登录失败窗口) { r = { 首次: now, 次数: 0, 锁到: 0 }; 登录失败表.set(键, r); 清理限流表(登录失败表); }
  r.次数 += 1;
  if (r.次数 >= 登录失败上限) { r.锁到 = now + 登录冷却; r.次数 = 0; r.首次 = now; }
}
const 账号失败上限 = 10;
function 记账号失败(键) {
  const now = Date.now();
  let r = 登录失败表.get(键);
  if (!r || now - r.首次 > 登录失败窗口) { r = { 首次: now, 次数: 0, 锁到: 0 }; 登录失败表.set(键, r); 清理限流表(登录失败表); }
  r.次数 += 1;
  if (r.次数 >= 账号失败上限) { r.锁到 = now + 登录冷却; r.次数 = 0; r.首次 = now; }
}
app.post('/api/login', async (req, res) => {
  const ip = 取客户端IP(req);
  const 来源键 = 登录来源键(req, ip);
  const { 用户名, 密码, turnstileToken, totpTicket, totpCode, 信任设备 } = req.body || {};
  const 尝试用户 = String(用户名 || '').trim();
  const 账号键 = `acct:${ip || 'unknown'}:${尝试用户 || '*'}`;
  const 锁剩余 = Math.max(查登录锁(来源键), 查登录锁(账号键));
  if (锁剩余 > 0) {
    记系统错误('login', `登录被限流：连续输错过多 (IP:${ip}, 尝试用户:${尝试用户 || '—'})`, 'POST /api/login');
    return res.status(429).json({ 错误: `输错次数过多，请 ${Math.ceil(锁剩余 / 60000)} 分钟后再试` });
  }

  // 两步验证第二步：用已验证过密码与 Turnstile 的 totpTicket 校验 6 位动态口令/恢复码
  if (totpTicket) {
    const 凭据 = 读凭据();
    if (!校验TOTP票据(totpTicket, 凭据, req)) {
      return res.status(401).json({ 错误: '两步验证已超时，请重新输入用户名和密码' });
    }
    const 验二步 = 校验二步动态码或恢复码(凭据, totpCode);
    if (!验二步.ok) {
      记登录失败(来源键);
      记系统错误('login', `两步验证码错误 (IP:${ip})`, 'POST /api/login');
      await new Promise(r => setTimeout(r, 1500));
      return res.status(401).json({ 错误: 验二步.错误 || '动态验证码或恢复码无效，请核对设备时间后重试' });
    }
    登录失败表.delete(来源键);
    登录失败表.delete(账号键);
    const tok = 签发会话Token(凭据);
    写登录Cookie(res, req, tok);
    登记活跃会话(校验会话Token(tok), req);
    if (信任设备 === true) 写TOTP信任Cookie(res, req, 签发TOTP信任Token(凭据));
    追加独立审计(凭据.用户名, '登录成功', `IP:${ip || '—'}`, 验二步.类型 === 'recovery' ? '两步验证(恢复码)' : '两步验证(TOTP)');
    return res.json({ ok: true, 用户名: 凭据.用户名 });
  }

  // 若已配置 Cloudflare Turnstile（SiteKey 与 SecretKey 均非空），先验人机令牌再验密码
  const tsCfg = 读Turnstile配置(安全读数据());
  if (tsCfg.siteKey && tsCfg.secretKey) {
    const token = String(turnstileToken || '').trim();
    if (!token) {
      记系统错误('turnstile', `缺少 turnstileToken (IP:${ip}, 尝试用户:${尝试用户 || '—'})`, 'POST /api/login');
      return res.status(400).json({ 错误: '请先完成人机验证' });
    }
    if (登录校验并发 >= 10) return res.status(429).json({ 错误: '登录请求过于频繁，请稍后再试' });
    let vr = null, 验证异常 = null;
    登录校验并发++;
    try {
      const form = { secret: tsCfg.secretKey, response: token };
      if (ip) form.remoteip = ip;
      vr = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form),
        signal: AbortSignal.timeout(8000),
      }).then(r => r.json());
    } catch (e) { 验证异常 = e; } finally { 登录校验并发--; }
    if (验证异常) {
      记系统错误('turnstile', 验证异常, 'POST /api/login');
      return res.status(503).json({ 错误: '人机验证服务连接超时，请稍后再试' });
    }
    if (!vr || vr.success !== true) {
      const codes = Array.isArray(vr && vr['error-codes']) ? vr['error-codes'].join(',') : 'unknown';
      记系统错误('turnstile', `siteverify 未通过 error-codes:${codes} (IP:${ip}, host:${vr && vr.hostname || '—'})`, 'POST /api/login');
      return res.status(403).json({ 错误: '人机验证未通过，请重试' });
    }
  }
  const 凭据 = 读凭据();
  if (校验凭据(String(用户名 || '').trim(), String(密码 || ''))) {
    登录失败表.delete(来源键);
    登录失败表.delete(账号键);
    if (凭据.totpEnabled && !校验TOTP信任Cookie(req, 凭据)) {
      if (totpCode) {
        const 验 = 校验二步动态码或恢复码(凭据, totpCode);
        if (!验.ok) {
          记登录失败(来源键);
          await new Promise(r => setTimeout(r, 1500));
          return res.status(401).json({ 错误: 验.错误 || '动态验证码或恢复码无效' });
        }
        const tok = 签发会话Token(凭据);
        写登录Cookie(res, req, tok);
        登记活跃会话(校验会话Token(tok), req);
        if (信任设备 === true) 写TOTP信任Cookie(res, req, 签发TOTP信任Token(凭据));
        追加独立审计(凭据.用户名, '登录成功', `IP:${ip || '—'}`, '两步验证');
        return res.json({ ok: true, 用户名: 凭据.用户名 });
      }
      return res.json({ ok: false, 需要两步验证: true, totpTicket: 签发TOTP票据(凭据, req) });
    }
    const tok = 签发会话Token(凭据);
    写登录Cookie(res, req, tok);
    登记活跃会话(校验会话Token(tok), req);
    追加独立审计(凭据.用户名, '登录成功', `IP:${ip || '—'}`, 凭据.totpEnabled ? '信任设备免二步' : '');
    return res.json({ ok: true, 用户名: 凭据.用户名 });
  }
  记登录失败(来源键);
  记账号失败(账号键);
  记系统错误('login', `用户名或密码错误 (IP:${ip}, 尝试用户:${尝试用户 || '—'})`, 'POST /api/login');
  await new Promise(r => setTimeout(r, 2000));
  return res.status(401).json({ 错误: '用户名或密码错误' });
});

// 退出登录：服务端立即吊销当前会话 jti，确保已泄露 Cookie 无法复用
app.post('/api/logout', (req, res) => {
  const tok = 解析Cookie(req, 会话Cookie名);
  const info = 校验会话Token(tok);
  if (info && info.jti) {
    已吊销会话.set(info.jti, Number(info.exp) || (Date.now() + 会话有效期秒 * 1000));
    清理已吊销会话(true);
    活跃会话表.delete(info.jti);
    保存活跃会话(true);
    追加独立审计(info.u || '管理员', '退出登录', `IP:${取客户端IP(req) || '—'}`, '');
  }
  清登录Cookie(res, req);
  res.json({ ok: true });
});

// ============ 自定义登录页背景（图片 / GIF / 短视频，公开只读，上传/删除需登录） ============
const 登录背景目录 = path.join(数据目录, 'login-bg');
const 允许背景类型 = {
  'image/jpeg': { ext: '.jpg', kind: 'image' },
  'image/png': { ext: '.png', kind: 'image' },
  'image/webp': { ext: '.webp', kind: 'image' },
  'image/gif': { ext: '.gif', kind: 'image' },
  'video/mp4': { ext: '.mp4', kind: 'video' },
  'video/webm': { ext: '.webm', kind: 'video' },
};
function 背景前缀(target) {
  if (target === 'mobile') return 'bg-mobile';
  if (target === 'logo') return 'bg-logo';
  if (target === 'app') return 'bg-app';
  return 'bg';
}
function 解析背景目标(req) {
  const t = req && req.query && req.query.target;
  if (t === 'mobile') return 'mobile';
  if (t === 'logo') return 'logo';
  if (t === 'app') return 'app';
  return 'desktop';
}
function 查当前背景(target = 'desktop') {
  try {
    if (!fs.existsSync(登录背景目录)) return null;
    const 前缀 = 背景前缀(target);
    for (const [mime, info] of Object.entries(允许背景类型)) {
      const p = path.join(登录背景目录, 前缀 + info.ext);
      if (fs.existsSync(p)) return { path: p, mime, kind: info.kind, ext: info.ext };
    }
  } catch (e) {}
  return null;
}
function 校验文件魔数(buf, mime) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (mime === 'image/jpeg') return buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  if (mime === 'image/png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
  if (mime === 'image/gif') return buf.subarray(0, 4).toString('ascii') === 'GIF8';
  if (mime === 'image/webp') return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  if (mime === 'video/mp4') return buf.subarray(4, 8).toString('ascii') === 'ftyp';
  if (mime === 'video/webm') return buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3;
  return false;
}
app.get('/api/login-bg/meta', (req, res) => {
  const bg = 查当前背景('desktop');
  const mbg = 查当前背景('mobile');
  const lbg = 查当前背景('logo');
  const abg = 查当前背景('app');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.json({
    hasBg: Boolean(bg),
    kind: bg ? bg.kind : '',
    mime: bg ? bg.mime : '',
    mobileHasBg: Boolean(mbg),
    mobileKind: mbg ? mbg.kind : '',
    mobileMime: mbg ? mbg.mime : '',
    logoHasBg: Boolean(lbg),
    logoMime: lbg ? lbg.mime : '',
    appHasBg: Boolean(abg),
    appKind: abg ? abg.kind : '',
    appMime: abg ? abg.mime : ''
  });
});
app.get('/api/login-bg', (req, res) => {
  const target = 解析背景目标(req);
  if (target === 'app' && !校验会话Token(解析Cookie(req, 会话Cookie名))) {
    return res.status(401).json({ 错误: '未登录或登录已过期' });
  }
  const bg = target === 'mobile'
    ? (查当前背景('mobile') || 查当前背景('desktop'))
    : 查当前背景(target);
  if (!bg) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.type(bg.mime);
  res.sendFile(bg.path);
});
// 样式表与 PWA 清单/图标公开只读（登录页及主屏幕添加复用）
app.get('/style.css', (req, res) => 发送静态资源(req, res, path.join(公共根目录, 'style.css')));
app.get('/manifest.json', (req, res) => 发送静态资源(req, res, path.join(公共根目录, 'manifest.json')));
app.get('/icon.svg', (req, res) => 发送静态资源(req, res, path.join(公共根目录, 'icon.svg')));
// 站点底部备案信息与公开人机验证站点密钥（公开只读，绝不返回 SecretKey 或任何账目数据）
app.get('/api/site-info', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  try {
    const data = 读数据() || {};
    const s = data.settings || {};
    const tsCfg = 读Turnstile配置(data);
    res.json({
      ICP备案: String(s.ICP备案 || '').trim(),
      公安备案: String(s.公安备案 || '').trim(),
      turnstileSiteKey: (tsCfg.siteKey && tsCfg.secretKey) ? tsCfg.siteKey : '',
      外观: (s.外观 && typeof s.外观 === 'object') ? s.外观 : null
    });
  } catch (e) {
    res.json({ ICP备案: '', 公安备案: '', turnstileSiteKey: '' });
  }
});
// 登录页 Turnstile 前端诊断上报（公开路由，只记加载失败/超时/error-callback，限长防刷）
const 诊断频次表 = new Map();
app.post('/api/login/turnstile-diag', (req, res) => {
  // 只在启用了人机验证时记录，且同一来源 5 分钟最多 6 条 + 全局每分钟最多 30 条，防止被人刷满报错日志
  const tsCfg = 读Turnstile配置(安全读数据());
  if (!(tsCfg.siteKey && tsCfg.secretKey)) return res.json({ ok: true });
  if (命中限频(诊断频次表, 'global:diag', 30, 60 * 1000)) return res.json({ ok: true });
  if (命中限频(诊断频次表, 登录来源键(req, 取客户端IP(req)), 6, 5 * 60 * 1000)) return res.json({ ok: true });
  const b = req.body || {};
  const ip = 取客户端IP(req);
  const 原因 = String(b.原因 || 'unknown').slice(0, 80);
  const 详情 = String(b.详情 || '').slice(0, 260);
  const ua = String(req.headers['user-agent'] || '').slice(0, 120);
  记系统错误('turnstile-fe', `${原因}${详情 ? ' | ' + 详情 : ''} (IP:${ip}, UA:${ua})`, 'GET /login');
  res.json({ ok: true });
});

// 外部自动化只读待办摘要（供 n8n / Webhook 定时拉取，默认关闭，Bearer Token 鉴权，绝不暴露姓名/电话/身份证）
const 摘要配置文件 = path.join(数据目录, 'digest-config.json');
const 摘要限频表 = new Map();
function 读摘要配置() {
  try {
    if (!fs.existsSync(摘要配置文件)) return { enabled: false, tokenHash: '', tokenMask: '', updatedAt: '' };
    const raw = JSON.parse(fs.readFileSync(摘要配置文件, 'utf8'));
    if (!raw || typeof raw !== 'object') return { enabled: false, tokenHash: '', tokenMask: '', updatedAt: '' };
    return {
      enabled: Boolean(raw.enabled),
      tokenHash: String(raw.tokenHash || ''),
      tokenMask: String(raw.tokenMask || ''),
      updatedAt: String(raw.updatedAt || ''),
    };
  } catch (e) {
    return { enabled: false, tokenHash: '', tokenMask: '', updatedAt: '' };
  }
}
function 写摘要配置(cfg) {
  fs.mkdirSync(数据目录, { recursive: true });
  const tmp = `${摘要配置文件}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({
    enabled: Boolean(cfg && cfg.enabled),
    tokenHash: String((cfg && cfg.tokenHash) || ''),
    tokenMask: String((cfg && cfg.tokenMask) || ''),
    updatedAt: String((cfg && cfg.updatedAt) || ''),
  }, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, 摘要配置文件);
}
function 构建待办摘要(data) {
  const 月份 = String((data.settings && data.settings.当前月份) || 当前月份()).slice(0, 7);
  const 日 = 北京日期();
  const 营业 = 营业日();
  const 账单列表 = 月份已锁定(data, 月份)
    ? ((data.月度快照.find(k => k.月份 === 月份) || {}).账单 || [])
    : 生成月度账单列表(data, 月份);
  const 待收月租 = 账单列表
    .filter(b => b.状态 === '欠款' || b.状态 === '未交')
    .map(b => ({ 房号: b.房号, 状态: b.状态, 欠款: 舍入(Number(b.欠款) || 0) }));
  const 待抄表 = (data.rooms || []).filter(租客存在).filter(房 => {
    const 入住月 = 房.入住日 ? String(房.入住日).slice(0, 7) : '';
    if (入住月 && 入住月 === 月份) return false;
    return !(data.meters || []).some(m => m.房号 === 房.房号 && String(m.日期 || '').startsWith(月份));
  }).map(r => r.房号);
  const 日租在住 = (data.日租房态 || []).filter(x => x && x.状态 === '在住').map(x => x.房号);
  const 日租脏房 = (data.日租房态 || []).filter(x => x && x.状态 === '脏房').map(x => x.房号);
  const 近期到期 = [];
  for (const r of (data.rooms || [])) {
    if (!r.到期日 || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.到期日))) continue;
    const diff = Math.round((new Date(`${r.到期日}T00:00:00Z`).getTime() - new Date(`${日}T00:00:00Z`).getTime()) / 86400000);
    if (diff >= 0 && diff <= 15) 近期到期.push({ 房号: r.房号, 到期日: r.到期日, 剩余天数: diff });
  }
  const 退房待补缴 = (data.退房记录 || [])
    .filter(r => Number(r.退入金额) < 0 && !r.倒补已结清)
    .map(r => ({ 房号: r.房号, 应补缴: 舍入(Math.abs(Number(r.退入金额) || 0)) }));
  const 行们 = [
    `【租房管家待办摘要】${日}（${月份}）`,
    `• 待收/欠款月租：${待收月租.length} 间${待收月租.length ? `（${待收月租.slice(0, 12).map(x => x.房号).join('、')}${待收月租.length > 12 ? '…' : ''}）` : ''}`,
    `• 本月未抄表：${待抄表.length} 间${待抄表.length ? `（${待抄表.slice(0, 12).join('、')}）` : ''}`,
    `• 日租在住房：${日租在住.length} 间${日租在住.length ? `（${日租在住.join('、')}）` : ''}；待保洁脏房：${日租脏房.length} 间`,
    `• 15 天内到期合同：${近期到期.length} 间${近期到期.length ? `（${近期到期.map(x => `${x.房号}:${x.剩余天数}天`).join('、')}）` : ''}`,
    `• 退房待补缴：${退房待补缴.length} 笔${退房待补缴.length ? `（${退房待补缴.map(x => `${x.房号}:¥${x.应补缴}`).join('、')}）` : ''}`,
  ];
  return {
    ok: true,
    日期: 日,
    营业日: 营业,
    当前月份: 月份,
    统计: {
      待收月租数: 待收月租.length,
      待抄表数: 待抄表.length,
      日租在住数: 日租在住.length,
      日租脏房数: 日租脏房.length,
      近期到期合约数: 近期到期.length,
      退房待补缴数: 退房待补缴.length,
    },
    房号明细: { 待收月租, 待抄表, 日租在住, 日租脏房, 近期到期, 退房待补缴 },
    文本摘要: 行们.join('\n'),
  };
}
app.get('/api/digest', (req, res) => {
  const ip = 取客户端IP(req) || 'unknown';
  if (命中限频(摘要限频表, `digest:${ip}`, 30, 60 * 1000)) {
    return res.status(429).json({ 错误: '请求过于频繁，请稍后再试' });
  }
  const cfg = 读摘要配置();
  if (!cfg.enabled || !cfg.tokenHash) {
    return res.status(401).json({ 错误: '外部摘要接口未启用' });
  }
  const auth = String(req.headers.authorization || '').trim();
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  const rawToken = m ? m[1].trim() : '';
  if (!rawToken) return res.status(401).json({ 错误: '缺少 Bearer Token' });
  const hash = crypto.createHash('sha256').update(rawToken).digest('hex');
  if (!定长相等(hash, cfg.tokenHash)) {
    return res.status(401).json({ 错误: '摘要访问令牌无效' });
  }
  try {
    return res.json(构建待办摘要(读数据()));
  } catch (e) {
    return res.status(500).json({ 错误: '生成摘要失败' });
  }
});

// 全局鉴权拦截：除上述登录/登出/登录背景只读路由外，所有页面与 /api/* 必须先登录
app.use((req, res, next) => {
  const info = 校验会话Token(解析Cookie(req, 会话Cookie名));
  if (info) {
    req.当前会话 = info;
    刷新活跃会话(info, req);
    return next();
  }
  if (req.path.startsWith('/api/')) return res.status(401).json({ 错误: '未登录或登录已过期' });
  return res.redirect('/login');
});

// 上传/删除自定义登录背景（仅已登录用户可用，限 20MB 且校验真实文件头，支持 ?target=mobile|logo）
app.post('/api/login-bg', express.raw({ type: ['image/*', 'video/*'], limit: '20mb' }), (req, res) => {
  const target端 = 解析背景目标(req);
  const 前缀 = 背景前缀(target端);
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const info = 允许背景类型[mime];
  if (!info) return res.status(400).json({ 错误: '仅支持 JPG、PNG、WebP、GIF 图片或 MP4、WebM 短视频' });
  if ((target端 === 'logo' || target端 === 'app') && info.kind !== 'image') return res.status(400).json({ 错误: '该背景仅支持 JPG、PNG、WebP、GIF 图片' });
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ 错误: '文件为空' });
  if (!校验文件魔数(req.body, mime)) return res.status(400).json({ 错误: '文件内容与格式不匹配，上传被拒绝' });
  fs.mkdirSync(登录背景目录, { recursive: true });
  for (const x of Object.values(允许背景类型)) {
    const old = path.join(登录背景目录, 前缀 + x.ext);
    if (fs.existsSync(old)) fs.unlinkSync(old);
  }
  const target = path.join(登录背景目录, 前缀 + info.ext);
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, req.body);
  fs.renameSync(tmp, target);
  res.json({ ok: true, target: target端, kind: info.kind, mime });
});
app.delete('/api/login-bg', (req, res) => {
  const target端 = 解析背景目标(req);
  const 前缀 = 背景前缀(target端);
  try {
    if (fs.existsSync(登录背景目录)) {
      for (const x of Object.values(允许背景类型)) {
        const old = path.join(登录背景目录, 前缀 + x.ext);
        if (fs.existsSync(old)) fs.unlinkSync(old);
      }
    }
  } catch (e) {}
  res.json({ ok: true, target: target端 });
});
// -----------密码---------

// 首页动态注入版本号：把 index.html 里的 __版本__ 占位符替换成当前 commit 短哈希
// 必须放在 express.static 之前，才能拦下 GET / 这个精确路径（已知坑 12 的永久解决方案）
app.get('/', (req, res) => {
  try {
    const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
    // 首页被这条路由接管后就不再经过下面 express.static 的 setHeaders，
    // 必须自己补禁缓存头，否则浏览器（尤其手机）会拿缓存的旧首页 →
    // 里面的 ?v= 还是旧 commit → 加载旧 app.js → 「更新完没生效」（已知坑 12 复发）
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.type('html').send(html.replaceAll('__版本__', 静态资源指纹()));
  } catch (e) {
    记系统错误('index-page', e, 'GET /');
    res.status(500).send('页面加载失败，请稍后重试');
  }
});

// 静态资源分级缓存 + Gzip 压缩：?v=<git哈希> 走强缓存，裸路径或无哈希仍严格禁缓存
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path === '/' || req.path === '/index.html') return next();
  let 相对 = '';
  try {
    相对 = decodeURIComponent(req.path || '').replace(/^\/+/, '');
  } catch (e) {
    return res.status(400).end();
  }
  if (!相对 || 相对.includes('\0')) return next();
  const 目标 = path.resolve(公共根目录, 相对);
  if (目标 !== 公共根目录 && !目标.startsWith(公共根目录 + path.sep)) return next();
  try {
    if (fs.existsSync(目标) && fs.statSync(目标).isFile()) {
      return 发送静态资源(req, res, 目标);
    }
  } catch (e) {}
  return next();
});
app.use(express.static(path.join(__dirname, 'public'), {
  index: false, // 关掉默认首页，避免直接访问 /index.html 绕过上面的版本号替换
  setHeaders: (res, filePath) => {
    if (/\.(html|js|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  }
}));

function 当前月份() { return 北京日期().slice(0, 7); }
// 工资分段默认值：2024-03 起每月 4000（与历史口径一致，改动只影响之后新增的分段）
function 默认工资分段() { return [{ 起始月份: '2024-03', 金额: 4000 }]; }
// 大房东固定房租成本分段默认值：2023-03~2026-08 每半年 150000（月摊 25000）；2026-09 起每半年 110000（前5月各 18333、第6月 18335）
function 默认房租成本分段() {
  return [
    { 起始月份: '2023-03', 周期月数: 6, 总额: 150000 },
    { 起始月份: '2026-09', 周期月数: 6, 总额: 110000 },
  ];
}
function 空数据() { return { settings: { 水价: 5, 电价: 1.3, 当前月份: 当前月份(), 隐藏房号: [], 工资分段: 默认工资分段(), 房租成本分段: 默认房租成本分段(), 钟点房默认价: 60, 空置脏房: [] }, 房源: [], rooms: [], meters: [], bills: [], daily: [], transactions: [], 退房记录: [], 历史总账单: [], 预缴记录: [], 月度快照: [], 备忘录: [], 日租房态: [], 日租清洁记录: [], 日租预订: [], 操作日志: [], 回收站: [] }; }

// Turnstile 配置读取：服务端环境变量优先（TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY），其次读数据文件
function 读Turnstile配置(data) {
  const s = (data && data.settings) || {};
  const envSite = String(process.env.TURNSTILE_SITE_KEY || '').trim();
  const envSecret = String(process.env.TURNSTILE_SECRET_KEY || '').trim();
  const setSite = String(s.TurnstileSiteKey || '').trim();
  const setSecret = String(s.TurnstileSecretKey || '').trim();
  return {
    siteKey: envSite || setSite,
    secretKey: envSecret || setSecret,
    siteSource: envSite ? 'env' : (setSite ? 'settings' : ''),
    secretSource: envSecret ? 'env' : (setSecret ? 'settings' : ''),
  };
}
function 脱敏设置(settings, data) {
  const out = Object.assign({}, settings || {});
  delete out.TurnstileSecretKey;
  const cfg = 读Turnstile配置(data || { settings });
  out.TurnstileSiteKey = cfg.siteKey;
  out.TurnstileSecret已配置 = Boolean(cfg.secretKey);
  out.TurnstileSite来源 = cfg.siteSource;
  out.TurnstileSecret来源 = cfg.secretSource;
  out.自动备份已启用 = Boolean(读自动备份密钥());
  out.AI可用渠道数 = AI客户端.统计可用AI渠道数(数据目录);
  out.异地备份 = 异地备份.脱敏异地配置(异地备份.读异地配置原始(数据目录));
  out.最近备份演练 = 读备份演练记录();
  out.敏感操作二次验密 = Boolean(out.敏感操作二次验密);
  return out;
}
const 错误日志文件 = path.join(数据目录, 'error-logs.json');
function 读错误日志() {
  try {
    if (!fs.existsSync(错误日志文件)) return [];
    const arr = JSON.parse(fs.readFileSync(错误日志文件, 'utf8'));
    return Array.isArray(arr) ? arr.slice(0, 100) : [];
  } catch (e) { return []; }
}
function 写错误日志(arr) {
  try {
    if (!fs.existsSync(数据目录)) fs.mkdirSync(数据目录, { recursive: true });
    const tmp = 错误日志文件 + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(arr, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, 错误日志文件);
  } catch (e) {}
}
function 清理日志文本(s) { return String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]+/g, ' ').trim(); }
const 独立审计文件 = path.join(数据目录, 'audit.log.jsonl');
function 追加独立审计(操作人, 动作, 对象, 详情) {
  try {
    const b = 北京();
    const 时间 = `${北京日期()} ${补零(b.getUTCHours())}:${补零(b.getUTCMinutes())}:${补零(b.getUTCSeconds())}`;
    const ctx = 请求上下文.getStore();
    const 请求ip = ctx && ctx.ip ? 清理日志文本(ctx.ip) : '';
    const 条 = {
      时间,
      操作人: 清理日志文本(操作人 || '管理员'),
      动作: 清理日志文本(动作),
      对象: 清理日志文本(对象),
      详情: 清理日志文本(详情),
      ...(请求ip ? { ip: 请求ip } : {}),
    };
    fs.mkdirSync(数据目录, { recursive: true });
    fs.appendFileSync(独立审计文件, JSON.stringify(条) + '\n', { encoding: 'utf8', mode: 0o600 });
  } catch (e) {}
}
const 系统错误日志 = 读错误日志();
function 记系统错误(来源, err, 路由) {
  const b = 北京();
  const 时间 = `${北京日期()} ${补零(b.getUTCHours())}:${补零(b.getUTCMinutes())}:${补零(b.getUTCSeconds())}`;
  const 信息 = 清理日志文本(err && err.message ? err.message : (err || '未知错误'));
  const 堆栈 = err && err.stack ? String(err.stack).split('\n').slice(0, 4).join('\n') : '';
  const 同类 = x => `${x.来源 || ''}|${x.路由 || ''}|${String(x.信息 || '').split(' (IP:')[0]}`;
  const 新 = { id: Date.now() + Math.floor(Math.random() * 1000), 时间, 首次时间: 时间, 次数: 1, 来源: 清理日志文本(来源 || 'server'), 路由: 清理日志文本(路由 || ''), 信息, 堆栈 };
  // 同一问题反复出现时合并成一条（次数 +1、时间刷新），避免 100 条缓冲被同一个报错占满
  const 旧下标 = 系统错误日志.findIndex(x => 同类(x) === 同类(新));
  if (旧下标 >= 0) {
    const 旧 = 系统错误日志.splice(旧下标, 1)[0];
    新.首次时间 = 旧.首次时间 || 旧.时间 || 时间;
    新.次数 = (Number(旧.次数) || 1) + 1;
    if (!新.堆栈) 新.堆栈 = 旧.堆栈 || '';
  }
  系统错误日志.unshift(新);
  if (系统错误日志.length > 100) 系统错误日志.length = 100;
  写错误日志(系统错误日志);
}
// 财务流水：每笔财务操作（核收/追缴/转下月…）都在对应账单记录上留一条带日期的记录，不在前端展示
function 记财务(记录, 动作, 金额, 日期) {
  if (!记录) return;
  if (!Array.isArray(记录.财务记录)) 记录.财务记录 = [];
  记录.财务记录.push({ 日期: (/^\d{4}-\d{2}-\d{2}/.test(String(日期 || '')) ? String(日期).slice(0, 10) : 北京日期()), 动作, 金额: Number(金额) || 0 });
}
function 记操作日志(data, 操作人, 动作, 对象, 详情) {
  if (!Array.isArray(data.操作日志)) data.操作日志 = [];
  const b = 北京();
  const 时间 = `${北京日期()} ${补零(b.getUTCHours())}:${补零(b.getUTCMinutes())}:${补零(b.getUTCSeconds())}`;
  const 净人 = 清理日志文本(操作人 || '管理员');
  const 净动 = 清理日志文本(动作);
  const 净对 = 清理日志文本(对象 || '');
  const 净详 = 清理日志文本(详情 || '');
  data.操作日志.unshift({
    id: Date.now() + Math.floor(Math.random() * 1000),
    时间,
    操作人: 净人,
    动作: 净动,
    对象: 净对,
    详情: 净详
  });
  if (data.操作日志.length > 300) data.操作日志.length = 300;
  追加独立审计(净人, 净动, 净对, 净详);
}
function 当前操作人() {
  try { return (读凭据() || {}).用户名 || '管理员'; } catch (e) { return '管理员'; }
}
// 某月工资 = 起始月份 ≤ 该月 的分段里，起始月份最大的那条；都不满足则 0；未来月份（没到当月）不发工资
function 月工资(settings, 月份) {
  if (String(月份) > 当前月份()) return 0;
  const 分段 = (settings.工资分段 || []).filter(x => x && x.起始月份 && String(x.起始月份) <= String(月份));
  if (!分段.length) return 0;
  分段.sort((a, b) => String(a.起始月份).localeCompare(String(b.起始月份)));
  return Number(分段[分段.length - 1].金额) || 0;
}
function 舍入(n) {
  const x = Number(n) || 0;
  if (!Number.isFinite(x)) return 0;
  const r = Math.sign(x) * Math.round((Math.abs(x) + 1e-9) * 100) / 100;
  return r === 0 ? 0 : r;
}
function 取整元(n) {
  const x = Number(n) || 0;
  if (!Number.isFinite(x)) return 0;
  const r = Math.sign(x) * Math.round(Math.abs(x) + 1e-9);
  return r === 0 ? 0 : r;
}
function 校验年月(m) {
  const s = String(m || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) return { ok: false, 错误: '月份格式无效（应为 YYYY-MM）' };
  return { ok: true, 值: s };
}
function 规范查询年月(m) {
  const raw = String(m || '').trim();
  const mat = /^(\d{4})-(\d{1,2})$/.exec(raw);
  if (!mat) return { ok: false, 错误: '月份格式无效（应为 YYYY-MM）' };
  const mo = Number(mat[2]);
  if (!(mo >= 1 && mo <= 12)) return { ok: false, 错误: '月份格式无效（应为 YYYY-MM）' };
  return { ok: true, 值: `${mat[1]}-${String(mo).padStart(2, '0')}` };
}
function 校验日期(d) {
  const s = String(d || '').trim();
  const mat = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(s);
  if (!mat) return { ok: false, 错误: '日期格式无效（应为 YYYY-MM-DD）' };
  const y = Number(mat[1]), mo = Number(mat[2]), day = Number(mat[3]);
  const dt = new Date(Date.UTC(y, mo - 1, day));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== day) {
    return { ok: false, 错误: '日期不是有效的日历日期' };
  }
  return { ok: true, 值: s };
}
function 当月天数(月份) {
  const mat = /^(\d{4})-(\d{2})/.exec(String(月份 || ''));
  if (!mat) return 30;
  return new Date(Number(mat[1]), Number(mat[2]), 0).getDate();
}
function 当月有效日(月份, 日) {
  const n = Math.trunc(Number(日) || 0);
  if (n <= 0) return null;
  return Math.min(Math.max(1, n), 当月天数(月份));
}
function 解析有限金额(v, { 允许负 = false, 允许零 = true, 最大值 = 1e8, 字段 = '金额' } = {}) {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n)) return { ok: false, 错误: `${字段}必须是有效数字` };
  if (Math.abs(n) > 最大值) return { ok: false, 错误: `${字段}超出允许范围` };
  if (!允许负 && n < 0) return { ok: false, 错误: `${字段}不能为负数` };
  if (!允许零 && n === 0) return { ok: false, 错误: `${字段}必须大于 0` };
  return { ok: true, 值: 舍入(n) };
}
function 新id(list) {
  let max = 0;
  for (let i = 0; i < list.length; i++) {
    const id = Number(list[i] && list[i].id) || 0;
    if (id > max) max = id;
  }
  return max + 1;
}
function 加月(月份, 偏移) {
  const [y, m] = String(月份).trim().split('-').map(Number);
  const 总 = y * 12 + (m - 1) + Number(偏移 || 0);
  const ny = Math.floor(总 / 12);
  const nm = ((总 % 12) + 12) % 12 + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

// 数据迁移
function 迁移(data) {
  for (const 房 of data.rooms) {
    if ('房型' in 房) delete 房.房型;
    if ('交租日' in 房) delete 房.交租日;
    if (!('房卡押金' in 房)) 房.房卡押金 = '';
    if (!('水费单价' in 房)) 房.水费单价 = '';
    if (!('电费单价' in 房)) 房.电费单价 = '';
    if (!('身份证' in 房)) 房.身份证 = '';
    if (!('预缴金' in 房)) 房.预缴金 = '';
    if (!('管理费预缴金' in 房)) 房.管理费预缴金 = '';
  }
  for (const b of data.bills) {
    if ('其他加项' in b) { b.房间损耗 = b.其他加项; delete b.其他加项; }
    if (!('房间损耗' in b)) b.房间损耗 = 0;
    if ('核收' in b) { if (b.核收 === '已交') b.强制 = true; delete b.核收; }
    if (!('实收' in b)) b.实收 = 0;
    if (!('强制' in b)) b.强制 = false;
    if (!('平账' in b)) b.平账 = false;
    if (!('补缴' in b)) b.补缴 = 0;
    if (!('结转' in b)) b.结转 = 0;
    if (!('转下月' in b)) b.转下月 = 0;
  }
  for (const d of data.daily) {
    if ('入住日期' in d && !('日期' in d)) { d.日期 = d.入住日期; delete d.入住日期; }
    if ('退房日期' in d) { d.入住天数 = Math.max(0, Math.round((new Date(d.退房日期) - new Date(d.日期)) / 86400000)) || 1; delete d.退房日期; }
    if (!('入住天数' in d)) d.入住天数 = 1;
    if (!('房号' in d)) d.房号 = '';
  }
  if (!Array.isArray(data.备忘录)) data.备忘录 = []; // 备忘录：全局常驻，与月份无关
  if (!Array.isArray(data.月度快照)) data.月度快照 = []; // 切月锁死：每月切月时固化的账单明细快照，见「切月锁死」相关注释
  // 日租房态：一间日租房一条，记「当前」住着谁 / 是不是脏房。daily 仍是账单唯一来源，这里只管房间状态
  if (!Array.isArray(data.日租房态)) data.日租房态 = [];
  if (!Array.isArray(data.日租清洁记录)) data.日租清洁记录 = [];
  if (!Array.isArray(data.日租预订)) data.日租预订 = [];
  if (!Array.isArray(data.操作日志)) data.操作日志 = [];
  if (!Array.isArray(data.回收站)) data.回收站 = [];
  // 工资分段：老数据没有这个字段时补默认，保证历史 41 个月的工资/净利润与改造前完全一致
  if (!Array.isArray(data.settings.工资分段) || !data.settings.工资分段.length) data.settings.工资分段 = 默认工资分段();
  if (!Array.isArray(data.settings.房租成本分段) || !data.settings.房租成本分段.length) data.settings.房租成本分段 = 默认房租成本分段();
  if (!data.退房记录) data.退房记录 = [];
  if (!Array.isArray(data.换房记录)) data.换房记录 = [];
  for (const r of data.退房记录) {
    if (!('押金' in r)) r.押金 = 0;
    if (!('房卡押金' in r)) r.房卡押金 = 0;
    if (!('上月水底' in r)) r.上月水底 = '';
    if (!('上月电底' in r)) r.上月电底 = '';
    if (!('水费单价' in r)) r.水费单价 = 0;
    if (!('电费单价' in r)) r.电费单价 = 0;
    if (!('用水量' in r)) r.用水量 = 0;
    if (!('用电量' in r)) r.用电量 = 0;
    if (!('水费' in r)) r.水费 = 0;
    if (!('电费' in r)) r.电费 = 0;
    if (!('水电总额' in r)) r.水电总额 = 0;
  }
  if (!Array.isArray(data.settings.隐藏房号)) data.settings.隐藏房号 = [];
  // 预缴改造：预缴金从「房间上的一个字段」改成「按次记录」，支持多次续交、可查明细。
  // 老数据里房间上的 预缴金/管理费预缴金 一次性转成一条记录（月份=入住月），转完清空原字段，
  // 保证只转一次。转换前后账单算出来的值完全一致，历史月的「月租总收」不会变。
  if (!Array.isArray(data.预缴记录)) data.预缴记录 = [];
  for (const 房 of data.rooms) {
    const 入住月 = 房.入住日 ? String(房.入住日).slice(0, 7) : (data.settings.当前月份 || 当前月份());
    for (const [字段, 类型] of [['预缴金', '房租'], ['管理费预缴金', '管理费']]) {
      const 额 = Number(房[字段]) || 0;
      if (额 <= 0) continue;
      data.预缴记录.push({ id: 新id(data.预缴记录), 房号: 房.房号, 月份: 入住月, 类型, 金额: 舍入(额), 备注: '入住时预缴（自动迁移）', 录入时间: new Date().toISOString() });
      房[字段] = '';
    }
  }
  // 房源表迁移：房源 = 楼里全部房号清单，空置房号由「房源 − 在租」派生，rooms 只保留在租房间
  if (!Array.isArray(data.房源)) {
    data.房源 = [...new Set(data.rooms.map(r => r.房号).filter(Boolean))].map((房号, i) => ({ id: i + 1, 房号 }));
  }
  // 房型迁移：默认月租（日租为新增房型）
  for (const h of data.房源) if (!('房型' in h)) h.房型 = '月租';
  按房号排序(data.房源);
  // rooms 只保留在租的（月租金非空），空置记录移除，房号交给房源表
  data.rooms = data.rooms.filter(租客存在);
  // 兜底：在租房号若不在房源表，补进去
  const 房源房号 = new Set(data.房源.map(h => h.房号));
  for (const 房 of data.rooms) {
    if (!房源房号.has(房.房号)) { data.房源.push({ id: 新id(data.房源), 房号: 房.房号 }); 房源房号.add(房.房号); }
  }
  return data;
}
// 数据文件保护：解析失败（损坏/写了一半）时不再"当成空库继续跑"——那样下一次保存会用空库覆盖掉原文件。
// 现在的做法：把坏文件原样改名保留，暂停所有读写并给出恢复指引，直到用「导入备份」恢复为止。
let 数据损坏提示 = '';
let 数据缓存 = { mtime: 0, size: -1, 文本: '', 时间: 0 };   // 文件没变化时直接复用，省掉重复读盘与迁移
function 安全读数据() { try { return 读数据(); } catch (e) { return { settings: {} }; } }
function 隔离损坏数据文件(原因) {
  const b = 北京();
  const 戳 = `${b.getUTCFullYear()}${补零(b.getUTCMonth() + 1)}${补零(b.getUTCDate())}_${补零(b.getUTCHours())}${补零(b.getUTCMinutes())}${补零(b.getUTCSeconds())}`;
  const 目标 = `${数据文件}.损坏-${戳}`;
  try { fs.renameSync(数据文件, 目标); } catch (e) {}
  数据缓存 = { mtime: 0, size: -1, 文本: '', 时间: 0 };
  数据损坏提示 = `数据文件读取失败（${原因}），已原样保留为「${path.basename(目标)}」，为避免用空数据覆盖，已暂停所有读写。请在「设置 → 关于 → 导入数据备份」导入最近一份备份（data/备份/daily 里最新的 json），或联系维护人修复该文件。`;
  记系统错误('data-corrupt', 数据损坏提示, '数据文件');
}
function 读数据() {
  if (数据损坏提示) throw new Error(数据损坏提示);
  let st = null;
  try {
    if (!fs.existsSync(数据文件)) {
      if (fs.existsSync(数据目录)) {
        const 损坏件 = fs.readdirSync(数据目录).filter(f => /^数据\.json\.损坏-/.test(f)).sort();
        if (损坏件.length) {
          const 最新 = 损坏件[损坏件.length - 1];
          数据损坏提示 = `检测到已隔离的损坏数据文件「${最新}」，为避免重启后用空数据覆盖，已暂停所有读写。请在「设置 → 关于 → 导入数据备份」导入最近一份备份。`;
          throw new Error(数据损坏提示);
        }
      }
      const 初始 = 空数据(); fs.mkdirSync(数据目录, { recursive: true }); fs.writeFileSync(数据文件, JSON.stringify(初始, null, 2), 'utf8'); return 初始;
    }
    st = fs.statSync(数据文件);
    if (数据缓存.文本 && 数据缓存.mtime === st.mtimeMs && 数据缓存.size === st.size && Date.now() - 数据缓存.时间 < 60000) {
      return JSON.parse(数据缓存.文本);
    }
    let 原始;
    try { 原始 = JSON.parse(fs.readFileSync(数据文件, 'utf8')); }
    catch (e) { 隔离损坏数据文件(e.message); throw new Error(数据损坏提示); }
    // 防护：数据文件若被误写成「完整备份」外壳（顶层是 类型/数据 字段），自动拆出「数据」部分，避免读成空
    const 是外壳 = 原始 && 原始.类型 === '租房管家完整备份' && 原始.数据 && typeof 原始.数据 === 'object';
    const 有效 = 是外壳 ? 原始.数据 : 原始;
    // 迁移会就地修改对象，须在迁移前判断是否需要写回
    const 需写回 = !Array.isArray(有效.房源)
      // 预缴迁移：房间上还挂着老的 预缴金/管理费预缴金 → 这次读取会把它转成预缴记录，必须立刻落盘，
      // 否则记录 id 只活在内存里，前端拿到 id 去删除时对不上（下次读取又会重新生成一套 id）
      || (Array.isArray(有效.rooms) && 有效.rooms.some(房 => (Number(房.预缴金) || 0) > 0 || (Number(房.管理费预缴金) || 0) > 0))
      || !Array.isArray(有效.预缴记录)
      || !Array.isArray(有效.月度快照);
    const data = 迁移(有效);
    // 补历史月快照：把「已切月进历史总账单、但还没生成快照」的月补一份（老数据 2026-08 这类），幂等
    const 补了快照 = 补快照(data);
    // 首次迁移（磁盘还没有房源表）或拆出了外壳时，立即写回纯数据、持久化
    if (需写回 || 是外壳 || 补了快照) 写数据(data);
    else if (st) 数据缓存 = { mtime: st.mtimeMs, size: st.size, 文本: JSON.stringify(data), 时间: Date.now() };
    return data;
  } catch (e) {
    if (数据损坏提示) throw e;
    console.error('读取数据失败：', e.message);
    记系统错误('data-read', e, '读数据');
    throw new Error('读取数据失败：' + e.message);
  }
}
// 每日自动滚动备份（data/备份/daily/YYYY-MM-DD_HHmm.json，保留最近 7 天）
// 与 /api/export 同构（「租房管家完整备份」格式），需要恢复时可直接走前端「导入备份」一键还原。
// 任何异常均只记日志不抛错，绝不影响正常记账写入。
let 上次每日备份日期 = '';
function 每日自动备份(当前数据, 保留天数 = 7) {
  try {
    const 密钥 = 读自动备份密钥();
    if (!密钥) return false; // 未配置 BACKUP_KEY 环境变量时暂停自动备份，不落地明文
    const b = 北京();
    const 今日 = `${b.getUTCFullYear()}-${补零(b.getUTCMonth() + 1)}-${补零(b.getUTCDate())}`;
    if (上次每日备份日期 === 今日) return false;
    fs.mkdirSync(每日备份目录, { recursive: true });
    // 将残留的旧明文自动备份就地转为加密密文
    for (const f of fs.readdirSync(每日备份目录)) {
      if (!/^\d{4}-\d{2}-\d{2}(_\d{4})?\.json$/.test(f)) continue;
      const fp = path.join(每日备份目录, f);
      try {
        const obj = JSON.parse(fs.readFileSync(fp, 'utf8'));
        if (obj && obj.类型 === '租房管家完整备份') {
          const tmp = fp + '.tmp';
          fs.writeFileSync(tmp, JSON.stringify(加密备份(obj, 密钥), null, 2), 'utf8');
          fs.renameSync(tmp, fp);
        }
      } catch (e) { 记系统错误('backup-migrate', e, f); }
    }
    // 若今日已有备份文件（YYYY-MM-DD_*.json 或 YYYY-MM-DD.json），不再重复写入
    const 已有今日 = fs.readdirSync(每日备份目录).some(f => f.startsWith(今日) && /\.json$/.test(f));
    if (已有今日) { 上次每日备份日期 = 今日; return false; }
    let 数据 = 当前数据;
    if (!数据) {
      if (!fs.existsSync(数据文件)) return false;
      数据 = JSON.parse(fs.readFileSync(数据文件, 'utf8'));
    }
    let 登录凭据 = null;
    if (fs.existsSync(凭据文件)) 登录凭据 = JSON.parse(fs.readFileSync(凭据文件, 'utf8'));
    const 客人档案 = 读客人档案();
    const 时分 = `${补零(b.getUTCHours())}${补零(b.getUTCMinutes())}`;
    const 目标 = path.join(每日备份目录, `${今日}_${时分}.json`);
    const 备份 = {
      类型: '租房管家完整备份',
      版本: '1',
      导出时间: `${今日} ${补零(b.getUTCHours())}:${补零(b.getUTCMinutes())}:${补零(b.getUTCSeconds())}`,
      数据, 登录凭据, 客人档案,
    };
    const 临时 = 目标 + '.tmp';
    const 密文包 = 加密备份(备份, 密钥);
    fs.writeFileSync(临时, JSON.stringify(密文包, null, 2), 'utf8');
    fs.renameSync(临时, 目标);
    上次每日备份日期 = 今日;
    // 只清理本机制生成的 YYYY-MM-DD(_HHmm).json，按名称正序删最老的，保留最近 N 份
    const 列表 = fs.readdirSync(每日备份目录).filter(f => /^\d{4}-\d{2}-\d{2}(_\d{4})?\.json$/.test(f)).sort();
    for (const f of 列表.slice(0, Math.max(0, 列表.length - 保留天数))) {
      try { fs.unlinkSync(path.join(每日备份目录, f)); } catch (e) {}
    }
    // 定期恢复演练（距上次演练 >= 7 天或从未演练时自动解密并跑影子审计验证备份真可用）
    try {
      const 上次演练 = 读备份演练记录();
      const 间隔ms = 上次演练 && 上次演练.时间戳 ? (Date.now() - Number(上次演练.时间戳)) : Infinity;
      if (间隔ms >= 7 * 24 * 3600 * 1000) 执行备份恢复演练(密钥, 目标);
    } catch (e) {}
    // 异步推送加密备份至异地 WebDAV（绝不阻塞主流程）
    try {
      const offCfg = 异地备份.读异地配置原始(数据目录);
      if (offCfg.enabled && offCfg.url) {
        异地备份.推送加密备份到WebDAV(数据目录, 密文包, path.basename(目标), 服务端口, { 时间文本: 格式化北京时间() })
          .catch(err => 记系统错误('backup-offsite', err, '每日异地备份'));
      }
    } catch (e) {}
    return true;
  } catch (e) {
    记系统错误('backup', e, '每日自动备份');
    console.error('每日自动备份失败（不影响主流程）：', e.message);
    return false;
  }
}

const 备份演练记录文件 = path.join(数据目录, '备份演练记录.json');
function 读备份演练记录() {
  try {
    if (!fs.existsSync(备份演练记录文件)) return null;
    const raw = JSON.parse(fs.readFileSync(备份演练记录文件, 'utf8'));
    return (raw && typeof raw === 'object') ? raw : null;
  } catch (e) { return null; }
}
function 写备份演练记录(obj) {
  try {
    fs.mkdirSync(数据目录, { recursive: true });
    const tmp = `${备份演练记录文件}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, 备份演练记录文件);
  } catch (e) {}
}
function 执行备份恢复演练(指定密钥 = '', 指定文件 = '') {
  const 密钥 = String(指定密钥 || 读自动备份密钥() || '').trim();
  if (!密钥) throw new Error('尚未解锁自动备份密钥，无法解密演练');
  let 目标文件 = 指定文件;
  if (!目标文件) {
    if (!fs.existsSync(每日备份目录)) 每日自动备份(安全读数据());
    const 文件列表 = fs.existsSync(每日备份目录)
      ? fs.readdirSync(每日备份目录).filter(f => /\.json$/.test(f)).sort()
      : [];
    if (!文件列表.length) throw new Error('暂无每日备份文件可供恢复演练');
    目标文件 = path.join(每日备份目录, 文件列表[文件列表.length - 1]);
  }
  const 名 = path.basename(目标文件);
  const 时间 = 格式化北京时间();
  const 时间戳 = Date.now();
  try {
    const 密包 = JSON.parse(fs.readFileSync(目标文件, 'utf8'));
    const 解出 = 解密备份(密包, 密钥);
    const 解出数据 = 解出 && 解出.数据 ? 解出.数据 : 解出;
    迁移(解出数据);
    断言账务不变量(解出数据);
    const 审计 = 运行影子审计(解出数据);
    const 审计总数 = (审计 && Array.isArray(审计.检查明细) ? 审计.检查明细.length : ((审计 && 审计.通过数) || 0));
    const 报告 = {
      时间,
      时间戳,
      文件名: 名,
      通过: Boolean(审计 && 审计.ok),
      房间数: Array.isArray(解出数据.rooms) ? 解出数据.rooms.length : 0,
      审计通过数: (审计 && 审计.通过数) || 0,
      审计总数,
      异常: (审计 && 审计.异常) || [],
      错误: (审计 && !审计.ok) ? (审计.异常 || []).slice(0, 3).join('；') : '',
    };
    写备份演练记录(报告);
    return 报告;
  } catch (e) {
    const 失败报告 = {
      时间,
      时间戳,
      文件名: 名,
      通过: false,
      房间数: 0,
      审计通过数: 0,
      审计总数: 0,
      异常: [e && e.message ? e.message : '演练失败'],
      错误: e && e.message ? e.message : '演练失败',
    };
    写备份演练记录(失败报告);
    throw e;
  }
}

// 隔离式回收站（保留 30 天 / 最多 100 条，物理删出业务表避免任何核算统计被软删除标记污染）
const 回收站保留天数 = 30;
const 回收站上限 = 100;
function 清理过期回收站(data) {
  if (!data || !Array.isArray(data.回收站)) return;
  const 截止 = Date.now() - 回收站保留天数 * 86400 * 1000;
  data.回收站 = data.回收站.filter(x => x && Number(x.删除时间戳 || 0) >= 截止).slice(0, 回收站上限);
}
function 移入回收站(data, { 类型, 标题, 摘要 = '', 月份 = '', 原数据 }) {
  if (!data || !原数据) return null;
  if (!Array.isArray(data.回收站)) data.回收站 = [];
  清理过期回收站(data);
  const 现有 = data.回收站.map(x => ({ id: x.回收id }));
  const 回收id = 新id(现有);
  const 条 = {
    回收id,
    类型: String(类型 || '记录'),
    标题: String(标题 || '已删除记录'),
    摘要: String(摘要 || ''),
    月份: String(月份 || '').slice(0, 7),
    删除时间: 格式化北京时间(),
    删除时间戳: Date.now(),
    操作人: 当前操作人(),
    原数据: JSON.parse(JSON.stringify(原数据)),
  };
  data.回收站.unshift(条);
  if (data.回收站.length > 回收站上限) data.回收站.length = 回收站上限;
  return 条;
}

function 断言账务不变量(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('账务不变量破坏：数据根节点无效');
  }
  if (Array.isArray(data.bills)) {
    const 键集 = new Set();
    for (const b of data.bills) {
      if (!b || typeof b !== 'object') continue;
      if (b.房号 && b.月份) {
        const k = `${String(b.房号)}|${String(b.月份)}`;
        if (键集.has(k)) throw new Error(`账务不变量破坏：存在重复月账单 (${k})`);
        键集.add(k);
      }
      for (const f of ['实收', '补缴', '补收押金', '结转', '转下月', '房间损耗']) {
        if (b[f] !== undefined && b[f] !== null && b[f] !== '' && !Number.isFinite(Number(b[f]))) {
          throw new Error(`账务不变量破坏：月账单 ${b.房号 || ''}(${b.月份 || ''}) ${f} 非有限数值`);
        }
      }
      if ((Number(b.实收) || 0) < 0 || (Number(b.补收押金) || 0) < 0 || (Number(b.补缴) || 0) < 0) {
        throw new Error(`账务不变量破坏：月账单 ${b.房号 || ''}(${b.月份 || ''}) 实收/补缴/补收押金为负`);
      }
      if ((Number(b.结转) || 0) < 0 || (Number(b.转下月) || 0) < 0) {
        throw new Error(`账务不变量破坏：月账单 ${b.房号 || ''}(${b.月份 || ''}) 结转/转下月为负`);
      }
    }
  }
  for (const [表名, 字段列表] of [
    ['daily', ['金额']],
    ['transactions', ['金额']],
    ['预缴记录', ['金额']],
    ['meters', ['水表', '电表', '上月水表', '上月电表']],
  ]) {
    if (!Array.isArray(data[表名])) continue;
    for (const r of data[表名]) {
      if (!r || typeof r !== 'object') continue;
      for (const f of 字段列表) {
        if (r[f] !== undefined && r[f] !== null && r[f] !== '') {
          const n = Number(r[f]);
          if (!Number.isFinite(n)) throw new Error(`账务不变量破坏：${表名} id=${r.id || ''} ${f} 非有限数值`);
          if (n < 0) throw new Error(`账务不变量破坏：${表名} id=${r.id || ''} ${f} 为负数`);
        }
      }
    }
  }
  if (Array.isArray(data.退房记录)) {
    for (const r of data.退房记录) {
      if (!r || typeof r !== 'object') continue;
      if (r.退入金额 !== undefined && r.退入金额 !== null && r.退入金额 !== '' && !Number.isFinite(Number(r.退入金额))) {
        throw new Error(`账务不变量破坏：退房记录 id=${r.id || ''} 退入金额非有限数值`);
      }
      if (r.倒补实收 !== undefined && r.倒补实收 !== null && r.倒补实收 !== '') {
        const n = Number(r.倒补实收);
        if (!Number.isFinite(n)) throw new Error(`账务不变量破坏：退房记录 id=${r.id || ''} 倒补实收非有限数值`);
        if (n < 0) throw new Error(`账务不变量破坏：退房记录 id=${r.id || ''} 倒补实收为负数`);
      }
      if (r.倒补处理方式 === '平账' && (Number(r.倒补实收) || 0) !== 0) {
        throw new Error(`账务不变量破坏：退房记录 id=${r.id || ''} 平账状态下倒补实收必须为 0`);
      }
    }
  }
  if (data.settings && typeof data.settings === 'object') {
    for (const 键 of ['水价', '电价', '钟点房默认价']) {
      const v = data.settings[键];
      if (v !== undefined && v !== null && v !== '') {
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) throw new Error(`账务不变量破坏：settings.${键} 必须为大于 0 的有限数值`);
      }
    }
  }
  if (Array.isArray(data.日租预订)) {
    for (const bk of data.日租预订) {
      if (!bk || typeof bk !== 'object') continue;
      if (!Number.isFinite(Number(bk.金额)) || Number(bk.金额) <= 0) {
        throw new Error(`账务不变量破坏：日租预订 id=${bk.id || ''} 金额非法`);
      }
      if (bk.定金 !== undefined && bk.定金 !== null && bk.定金 !== '') {
        const dj = Number(bk.定金);
        if (!Number.isFinite(dj) || dj < 0) {
          throw new Error(`账务不变量破坏：日租预订 id=${bk.id || ''} 定金非法`);
        }
      }
    }
  }
  for (const [表名, 列表] of [
    ['房源', data.房源], ['rooms', data.rooms], ['bills', data.bills],
    ['meters', data.meters], ['daily', data.daily], ['退房记录', data.退房记录], ['日租预订', data.日租预订],
  ]) {
    if (!Array.isArray(列表)) continue;
    for (const item of 列表) {
      if (item && item.房号 != null && /['"<>\r\n\0]/.test(String(item.房号))) {
        throw new Error(`账务不变量破坏：${表名} 房号包含非法字符`);
      }
    }
  }
}

const 合法房号正则 = /^[\u4e00-\u9fa5A-Za-z0-9_-]{1,20}$/;
function 校验合法且存在房号(data, rawRoom) {
  const 房号 = String(rawRoom == null ? '' : rawRoom).trim();
  if (!房号 || !合法房号正则.test(房号)) return { ok: false, 错误: '房号格式无效' };
  const 存在 = (data.房源 || []).some(h => h && h.房号 === 房号)
    || (data.rooms || []).some(r => r && r.房号 === 房号)
    || (data.退房记录 || []).some(c => c && c.房号 === 房号)
    || (data.bills || []).some(b => b && b.房号 === 房号);
  if (!存在) return { ok: false, 错误: `房号「${房号}」不存在，请先在房源管理中添加` };
  return { ok: true, 值: 房号 };
}

function 写数据(data, 选项 = {}) {
  if (数据损坏提示 && !选项.允许损坏恢复) throw new Error(数据损坏提示);
  断言账务不变量(data);
  const 临时 = `${数据文件}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const 文本 = JSON.stringify(data, null, 2);
  const fd = fs.openSync(临时, 'w', 0o600);
  try {
    fs.writeFileSync(fd, 文本, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(临时, 数据文件);
  数据损坏提示 = '';   // 成功写入（含「导入备份」恢复）= 解除损坏保护
  try {
    const st = fs.statSync(数据文件);
    数据缓存 = { mtime: st.mtimeMs, size: st.size, 文本, 时间: Date.now() };
  } catch (e) { 数据缓存 = { mtime: 0, size: -1, 文本: '', 时间: 0 }; }
  每日自动备份(data);
}

// ============ 业务 ============
function 交租日(房) { return 房.入住日 ? Number(String(房.入住日).slice(8, 10)) : null; }
function 月数差(起月, 止月) { const [ay, am] = String(起月).split('-').map(Number); const [by, bm] = String(止月).split('-').map(Number); return (by - ay) * 12 + (bm - am); }
// ============ 全局默认水价/电价历史（按生效月份取价） ============
// 房间没有单独设单价时，用全局默认价。全局价改了，往期月份要用改价之前的值。
// 改价：旧值记到 0000-00，新值以「改价当月」为生效月份；同月多次改价覆盖当月那条。
function 全局价格(data, 月份) {
  const 历史 = (data.全局价格历史 || [])
    .filter(h => !月份 || String(h.生效月份) <= String(月份))
    .sort((a, b) => String(a.生效月份).localeCompare(String(b.生效月份)));
  const 最近 = 历史.length ? 历史[历史.length - 1] : null;
  const 水 = (最近 && 最近.水价 !== undefined) ? 最近.水价 : data.settings.水价;
  const 电 = (最近 && 最近.电价 !== undefined) ? 最近.电价 : data.settings.电价;
  return { 水价: Number(水) || 0, 电价: Number(电) || 0 };
}
function 记录全局价格变更(data, 补丁, 当前月) {
  const 旧 = { 水价: Number(data.settings.水价) || 0, 电价: Number(data.settings.电价) || 0 };
  const 新 = { 水价: 补丁.水价 !== undefined ? Number(补丁.水价) : 旧.水价, 电价: 补丁.电价 !== undefined ? Number(补丁.电价) : 旧.电价 };
  if (新.水价 === 旧.水价 && 新.电价 === 旧.电价) return;
  if (!当前月) return;
  data.全局价格历史 = Array.isArray(data.全局价格历史) ? data.全局价格历史 : [];
  if (!data.全局价格历史.length) data.全局价格历史.push({ 生效月份: '0000-00', ...旧 });
  const 当月 = data.全局价格历史.find(h => String(h.生效月份) === String(当前月));
  if (当月) Object.assign(当月, 新);
  else data.全局价格历史.push({ 生效月份: 当前月, ...新 });
}

function 取分月单价(房, 月份, 字段) {
  if (!月份 || !Array.isArray(房?.分月单价) || !房.分月单价.length) return null;
  const 月 = Number(String(月份).split('-')[1]);
  if (!Number.isInteger(月) || 月 < 1 || 月 > 12) return null;
  for (const 规 of 房.分月单价) {
    const 起 = Number(规.起始月), 止 = Number(规.结束月);
    if (!Number.isInteger(起) || !Number.isInteger(止)) continue;
    const 命中 = 起 <= 止 ? (月 >= 起 && 月 <= 止) : (月 >= 起 || 月 <= 止);
    if (!命中) continue;
    const 值 = 规[字段];
    if (值 !== undefined && 值 !== '' && 值 !== null && Number.isFinite(Number(值))) return Number(值);
  }
  return null;
}
function 房水价(data, 房, 月份) {
  const 月价 = 取分月单价(房, 月份, '水费单价');
  if (月价 !== null) return 月价;
  const v = 房价格(房, 月份).水费单价;
  return v !== '' && v != null ? Number(v) : 全局价格(data, 月份).水价;
}
function 房电价(data, 房, 月份) {
  const 月价 = 取分月单价(房, 月份, '电费单价');
  if (月价 !== null) return 月价;
  const v = 房价格(房, 月份).电费单价;
  return v !== '' && v != null ? Number(v) : 全局价格(data, 月份).电价;
}
function 租客存在(房) { return (房.月租金 !== '' && 房.月租金 != null) || (房.租客姓名 && 房.租客姓名 !== ''); }
function 按房号排序(list) { return list.sort((a, b) => (parseInt(a.房号) || 0) - (parseInt(b.房号) || 0) || String(a.房号).localeCompare(String(b.房号))); }

function 推断本房起住月(data, 房) {
  if (!房) return '';
  const 入住月 = 房.入住日 ? String(房.入住日).slice(0, 7) : '';
  if (房._退房记录id || 房._历史快照) return 入住月;
  if (房.换入日) return String(房.换入日).slice(0, 7);
  // 兼容历史已执行过换房但未写 换入日 的存量房间（如 408→708）：
  // 若同房号存在晚于该租客首租入住月才入住并退房的前任记录，说明当前租客必在前任退房后才换入本房
  if (入住月) {
    const 晚退们 = (data.退房记录 || []).filter(记 =>
      记.房号 === 房.房号 && 记.日期 && 记.房间快照 && 记.房间快照.入住日 &&
      String(记.房间快照.入住日).slice(0, 7) > 入住月
    ).sort((a, b) => String(b.日期).localeCompare(String(a.日期)));
    if (晚退们.length) {
      const 最晚退日 = String(晚退们[0].日期);
      const 最晚退月 = 最晚退日.slice(0, 7);
      const 后续表月 = (data.meters || [])
        .filter(m => m.房号 === 房.房号 && String(m.日期 || '') > 最晚退日)
        .map(m => String(m.日期).slice(0, 7))
        .sort()[0] || '';
      const 后续账月 = (data.bills || [])
        .filter(b => b.房号 === 房.房号 && String(b.月份 || '') > 最晚退月)
        .map(b => String(b.月份).slice(0, 7))
        .sort()[0] || '';
      const 候选 = [后续表月, 后续账月].filter(Boolean).sort()[0];
      return 候选 || 加月(最晚退月, 1);
    }
  }
  return 入住月;
}

function 算水电(data, 房号, 月份, 指定房 = null) {
  const 房 = 指定房 || data.rooms.find(r => r.房号 === 房号);
  if (!房) return { 上月水底: 0, 本月水底: null, 用水量: 0, 水费: 0, 上月电底: 0, 本月电底: null, 用电量: 0, 电费: 0 };
  const 全部 = data.meters.filter(m => m.房号 === 房号).sort((a, b) => (a.日期 || '').localeCompare(b.日期 || ''));
  // 入住月的抄表不作为下一期的底度基准：入住月水电不结算，下一期从入住时的底度（房间档案底度）算起
  const 入住月 = 房.入住日 ? String(房.入住日).slice(0, 7) : '';
  const 当月新租 = 入住月 !== '' && 入住月 === String(月份);
  const 起住月 = 推断本房起住月(data, 房);
  const 之前 = 全部.filter(m => {
    const d = m.日期 || '';
    if (d >= (月份 + '-01')) return false;
    if (起住月 && d < (起住月 + '-01')) return false;
    if (入住月 && (!起住月 || 起住月 === 入住月) && String(d).startsWith(入住月)) return false;
    return true;
  });
  const 本月 = 全部.filter(m => (m.日期 || '').startsWith(月份));
  const 本月最后 = 本月[本月.length - 1];
  // 上月底度：优先用本月抄表记录里手工填的覆盖值（水电抄表页允许改上月底度），否则回退到上一期读数 / 房间底度
  const 覆盖水 = 本月最后 && 本月最后.上月水表 !== undefined && 本月最后.上月水表 !== null && String(本月最后.上月水表) !== '';
  const 覆盖电 = 本月最后 && 本月最后.上月电表 !== undefined && 本月最后.上月电表 !== null && String(本月最后.上月电表) !== '';
  const 上月水底 = 覆盖水 ? Number(本月最后.上月水表) : (之前.length ? Number(之前[之前.length - 1].水表) : Number(房.水表底度) || 0);
  const 上月电底 = 覆盖电 ? Number(本月最后.上月电表) : (之前.length ? Number(之前[之前.length - 1].电表) : Number(房.电表底度) || 0);
  const 本月水底 = 本月最后 ? Number(本月最后.水表) : null;
  const 本月电底 = 本月最后 ? Number(本月最后.电表) : null;
  // 当月新租：入住当月水电不结算（用量记 0），由下一期从入住底度一起结算；水电用量夹紧 >= 0
  const 用水量 = !当月新租 && 本月水底 !== null ? 舍入(Math.max(0, 本月水底 - 上月水底)) : 0;
  const 用电量 = !当月新租 && 本月电底 !== null ? 舍入(Math.max(0, 本月电底 - 上月电底)) : 0;
  const 单月记 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
  const 水价 = (单月记 && 单月记.水费单价 !== undefined && 单月记.水费单价 !== '' && 单月记.水费单价 !== null) ? Number(单月记.水费单价) : 房水价(data, 房, 月份);
  const 电价 = (单月记 && 单月记.电费单价 !== undefined && 单月记.电费单价 !== '' && 单月记.电费单价 !== null) ? Number(单月记.电费单价) : 房电价(data, 房, 月份);
  return { 上月水底, 本月水底, 用水量, 水费: 舍入(用水量 * 水价), 水费单价: 水价, 上月电底, 本月电底, 用电量, 电费: 舍入(用电量 * 电价), 电费单价: 电价 };
}

// ============ 预缴（按次记录，支持多次续交） ============
// 口径：预缴金 = 客人实际交的总额；月租金 = 单价。能抵几个月由系统算，不用人填月数。
//   月租 1000 + 预缴 6000 → 从「起抵月」开始逐月扣 1000，正好抵 6 个月，第 7 个月恢复收租。
//   管理费 20 + 预缴 120 同理。房租和管理费各一个余额，互不影响。
// 「起抵月」= 录入时选的月份，也就是这笔钱要管的第一个月：
//   新租客一般填入住月；住了很久今天才预缴的，填这笔钱要抵的第一个月（本月房租已收就填下月）。
// 算法用「余额池」逐月推：先把当月新交的预缴充进余额，再扣掉当月房租。
//   这样多次续交、中途涨租金、不满整月的零头都能自然算对，不用去算「覆盖了几个月」。
function 预缴起始月(data, 房) {
  if (房.入住日) return String(房.入住日).slice(0, 7);
  // 没填入住日：从最早的一笔预缴开始推
  const 月们 = (data.预缴记录 || []).filter(p => p.房号 === 房.房号).map(p => String(p.月份)).sort();
  return 月们[0] || (data.settings.当前月份 || 当前月份());
}
// 属于「当前这位租客」的预缴记录：起始月之前的是上一任租客留下的，已退房作废的也不能跨任串入新租客
function 本租客预缴(data, 房, 截止月) {
  const 起始 = 预缴起始月(data, 房);
  const 退房id = 房 && 房._退房记录id ? 房._退房记录id : null;
  return (data.预缴记录 || []).filter(p => {
    if (p.房号 !== 房.房号) return false;
    if (p.已退房作废 && (!退房id || p.已退房作废 !== 退房id)) return false;
    if (String(p.月份) < 起始) return false;
    if (截止月 && String(p.月份) > String(截止月)) return false;
    return true;
  });
}
// 算到 月份 为止的预缴状态。余额 = 算完该月后还剩多少（退房结算「留存金额」就取它）
function 算预缴(data, 房, 月份) {
  const 当月价 = 房价格(房, 月份);
  const 房租 = Number(当月价.月租金) || 0, 管理费 = Number(当月价.管理费) || 0;
  const 无预缴 = { 房租应收: 房租, 管理费应收: 管理费, 房租余额: 0, 管理费余额: 0, 当月预缴房租: 0, 当月预缴管理费: 0, 房租已预缴: false, 管理费已预缴: false };
  const 记录 = 本租客预缴(data, 房, 月份);
  if (!月份 || !记录.length) return 无预缴;
  // 从最早那笔预缴的月份开始推（在它之前余额恒为 0，逐月算跟不算一样，没必要从入住月空转）
  const 起始 = 记录.map(p => String(p.月份)).sort()[0];
  if (String(月份) < 起始) return 无预缴;
  let 房租余额 = 0, 管理费余额 = 0, 房租应收 = 房租, 管理费应收 = 管理费;
  let 当月预缴房租 = 0, 当月预缴管理费 = 0;
  for (let m = 起始; ; m = 加月(m, 1)) {
    // 按该月的价格取单价（与往期账单一样，不跟房间档案的当前价走）
    const 价m = 房价格(房, m);
    const 房租 = Number(价m.月租金) || 0, 管理费 = Number(价m.管理费) || 0;
    // 先充值：当月新交的预缴立刻可用，所以「起抵月」当月就能被它抵掉
    当月预缴房租 = 0; 当月预缴管理费 = 0;
    for (const p of 记录) {
      if (String(p.月份) !== m) continue;
      const 额 = Number(p.金额) || 0;
      if (p.类型 === '管理费') { 管理费余额 = 舍入(管理费余额 + 额); 当月预缴管理费 = 舍入(当月预缴管理费 + 额); }
      else { 房租余额 = 舍入(房租余额 + 额); 当月预缴房租 = 舍入(当月预缴房租 + 额); }
    }
    // 再按当月的单价扣一个月（单价取房间档案里的月租金/管理费，涨价后自动按新价扣）
    房租应收 = 舍入(Math.max(0, 房租 - 房租余额));
    房租余额 = 舍入(Math.max(0, 房租余额 - 房租));
    管理费应收 = 舍入(Math.max(0, 管理费 - 管理费余额));
    管理费余额 = 舍入(Math.max(0, 管理费余额 - 管理费));
    if (m === String(月份) || 月数差(起始, m) > 600) break; // 600 个月兜底，防脏数据死循环
  }
  return {
    房租应收, 管理费应收, 房租余额, 管理费余额, 当月预缴房租, 当月预缴管理费,
    房租已预缴: 房租 > 0 && 房租应收 === 0 && 当月预缴房租 === 0,
    管理费已预缴: 管理费 > 0 && 管理费应收 === 0 && 当月预缴管理费 === 0
  };
}
// 某房预缴明细 + 余额（给「预缴」按钮和退房结算用）
function 预缴概况(data, 房) {
  const 起始 = 预缴起始月(data, 房);
  const 明细 = 本租客预缴(data, 房)
    .sort((a, b) => String(a.月份).localeCompare(String(b.月份)) || (a.id - b.id));
  const 态 = 算预缴(data, 房, data.settings.当前月份);
  const 房租 = Number(房.月租金) || 0, 管理费 = Number(房.管理费) || 0;
  return {
    房号: 房.房号, 租客: 房.租客姓名 || '', 起始月: 起始, 月租金: 房租, 管理费,
    明细, 笔数: 明细.length,
    余额房租: 态.房租余额, 余额管理费: 态.管理费余额, 余额: 舍入(态.房租余额 + 态.管理费余额),
    剩余月数房租: 房租 > 0 ? Math.floor(态.房租余额 / 房租) : 0,
    剩余月数管理费: 管理费 > 0 ? Math.floor(态.管理费余额 / 管理费) : 0
  };
}

// 生成账单（未抄表则无法计算）
// ============ 房间价格历史（按生效月份取价） ============
// 改房间档案的月租金 / 管理费 / 水费单价 / 电费单价时：旧价记到 0000-00，新价以「改价当月」为生效月份。
// 取某月的价：取 生效月份 <= 该月 中最晚的一条；没有历史则用房间档案当前值（兼容老数据）。
const 价格字段 = ['月租金', '管理费', '水费单价', '电费单价'];
function 取价格快照(房) { const o = {}; for (const k of 价格字段) o[k] = 房[k]; return o; }
function 房价格(房, 月份) {
  const 历史 = (房.价格历史 || [])
    .filter(h => !月份 || String(h.生效月份) <= String(月份))
    .sort((a, b) => String(a.生效月份).localeCompare(String(b.生效月份)));
  const 最近 = 历史.length ? 历史[历史.length - 1] : null;
  const 价 = {};
  for (const k of 价格字段) 价[k] = (最近 && 最近[k] !== undefined) ? 最近[k] : 房[k];
  return 价;
}
function 记录价格变更(房, 旧, 当前月) {
  const 变 = 价格字段.some(k => String(旧[k] ?? '') !== String(房[k] ?? ''));
  if (!变 || !当前月) return;
  房.价格历史 = Array.isArray(房.价格历史) ? 房.价格历史 : [];
  if (!房.价格历史.length) 房.价格历史.push({ 生效月份: '0000-00', ...取价格快照(旧) });
  const 新值 = 取价格快照(房);
  const 当月 = 房.价格历史.find(h => String(h.生效月份) === String(当前月));
  if (当月) Object.assign(当月, 新值);
  else 房.价格历史.push({ 生效月份: 当前月, ...新值 });
}

function 本月倒补实收(记, 月份) {
  if (!记 || !(Number(记.退入金额) < 0)) return 0;
  if (!记.倒补已结清 || 记.倒补处理方式 !== '核收') return 0;
  if (String(记.倒补核收月份 || '').slice(0, 7) !== String(月份 || '').slice(0, 7)) return 0;
  return 舍入(Math.max(0, Number(记.倒补实收) || 0));
}
function 取退房倒补摘要(data, 记, 查询月) {
  if (!记 || !(Number(记.退入金额) < 0)) return null;
  const 月 = String(查询月 || '').slice(0, 7);
  const 退月 = 记.日期 ? String(记.日期).slice(0, 7) : '';
  if (!月 || (退月 && 退月 > 月)) return null;
  const 应补 = Math.abs(取整元(Number(记.退入金额) || 0));
  const 当前月 = String((data && data.settings && data.settings.当前月份) || '').slice(0, 7);
  if (!记.倒补已结清) {
    return {
      应补, 当月实收: 0, 状态: '待补缴',
      命中: 退月 === 月 || (!!当前月 && 月 === 当前月),
    };
  }
  if (记.倒补处理方式 === '核收' && (Number(记.倒补实收) || 0) > 0) {
    const 归属月 = String(记.倒补核收月份 || 退月).slice(0, 7);
    return {
      应补, 当月实收: 归属月 === 月 ? 舍入(Number(记.倒补实收) || 0) : 0, 状态: '已核收',
      命中: 退月 === 月 || 归属月 === 月,
    };
  }
  const 平月 = 记.倒补平账月份 ? String(记.倒补平账月份).slice(0, 7) : '';
  return {
    应补, 当月实收: 0, 状态: '已平账',
    命中: 退月 === 月 || (记.倒补处理方式 === '平账' && 平月 === 月),
  };
}
function 构造前任退房项(data, 记, 月份) {
  const 月 = String(月份 || '').slice(0, 7);
  const 退月 = 记.日期 ? String(记.日期).slice(0, 7) : '';
  const 跨月 = 退月 !== 月;
  const 基础 = (!跨月 && 记.退房当月账单)
    ? 记.退房当月账单
    : {
      租客: 记.租客 || (记.房间快照 && 记.房间快照.租客姓名) || '',
      当月状态: '已退房',
      房租: 0, 管理费: 0, 水费: 0, 电费: 0,
      新收押金: 跨月 ? 0 : 退房快照净押金(data, 记, 月), 补收押金: 0, 预缴: 0,
      实收: 0, 补缴: 0, 结转: 0, 应付租金: 0,
    };
  const 倒补 = 取退房倒补摘要(data, 记, 月);
  const 加实收 = (倒补 && 倒补.命中) ? 倒补.当月实收 : 0;
  return {
    ...基础,
    实收: 舍入((Number(基础.实收) || 0) + 加实收),
    账务备注: String(记.账务备注 || 记.倒补备注 || 记.备注 || ''),
    退房id: 记.id,
    退房日期: 记.日期 || '',
    退入金额: Number(记.退入金额) || 0,
    跨月倒补: 跨月,
    倒补应补: 倒补 ? 倒补.应补 : 0,
    倒补实收: 加实收,
    倒补状态: 倒补 ? 倒补.状态 : '',
    倒补处理方式: 记.倒补处理方式 || '',
    倒补核收月份: 记.倒补核收月份 || '',
    倒补平账月份: 记.倒补平账月份 || '',
  };
}
// 追缴拆分：以「发送账单」为界。未发送时所有追缴都算早补；发送那一刻已累计的追缴算早补，发送后新增的算晚补。
// 兜底：没有发送标记的老数据，按首次抄表日划分（保持历史口径）。
function 补缴拆分(data, 房, 月份, 记录, 已发送) {
  const 补 = Number(记录.补缴) || 0;
  if (!已发送) return { 早补: 补, 晚补: 0 };
  const 标记 = 记录.发送时补缴;
  if (标记 !== undefined && 标记 !== null && Number.isFinite(Number(标记))) {
    const 早 = Math.min(Math.max(0, 舍入(Number(标记))), 补);
    return { 早补: 早, 晚补: 舍入(补 - 早) };
  }
  const 首抄 = (data.meters || []).filter(m => m.房号 === 房.房号 && String(m.日期 || '').startsWith(月份)).map(m => String(m.日期)).sort()[0] || null;
  if (!首抄) return { 早补: 补, 晚补: 0 };
  const 明细 = Array.isArray(记录.补缴明细) ? 记录.补缴明细 : [];
  const 早 = Math.max(0, 舍入(明细.filter(x => String(x.日期 || '') < 首抄).reduce((s, x) => s + (Number(x.金额) || 0), 0)));
  return { 早补: Math.min(早, 补), 晚补: 舍入(补 - Math.min(早, 补)) };
}
function 生成账单(data, 房, 月份) {
  const 水电 = 算水电(data, 房.房号, 月份, 房);
  const 记录 = data.bills.find(b => b.房号 === 房.房号 && b.月份 === 月份) || {};
  const 当月价 = 房价格(房, 月份); // 按月份取价：往期不跟着房间档案的当前价变
  const 房租 = Number(当月价.月租金) || 0;
  const 管理费 = Number(当月价.管理费) || 0;
  // 新收押金：当月入住的房间收押金，跨月不再收
  const 入住月份 = 房.入住日 ? String(房.入住日).slice(0, 7) : '';
  const 当月新租 = 入住月份 === 月份;
  // 押金（押金 + 房卡押金）计入入住月的应付；若存在后续月份通过「划入押金」补收的金额，入住月扣除该部分防重复；
  // 若仅勾选了「暂未交押金」（仍有待补）且入住月已实收房卡押金（如 901 房卡 ¥100），入住月仍保留已实收的房卡押金。
  const 补收押金 = Math.max(0, 舍入(Number(记录.补收押金) || 0));
  const 待补押金 = Math.max(0, 舍入(Number(房.待补押金) || 0));
  const 待补房卡押金 = Math.max(0, 舍入(Number(房.待补房卡押金) || 0));
  // 押金未付：支持单月记录 当月押金未付（用于历史月回溯展示），否则从入住月起逐月展示当前待补押金
  const 押金未付 = 记录.当月押金未付 != null
    ? Math.max(0, 舍入(Number(记录.当月押金未付) || 0))
    : ((!入住月份 || 月份 >= 入住月份) ? 舍入(待补押金 + 待补房卡押金) : 0);
  const 押金未付说明 = 记录.当月押金未付说明
    || (押金未付 > 0
      ? [待补押金 > 0 ? `房屋押金 ¥${待补押金}` : '', 待补房卡押金 > 0 ? `房卡押金 ¥${待补房卡押金}` : ''].filter(Boolean).join(' + ')
      : '');
  // 抄表前已补收的押金（扣补缴部分，如 10 月抄表前补 30、11 月抄表前补齐 1288）：不计入抄表后账单应付
  const 早补押金 = (补收押金 > 0 && 记录.补收押金项 && Number(记录.补收押金项.扣补缴) > 0)
    ? Math.min(补收押金, 舍入(Number(记录.补收押金项.扣补缴))) : 0;
  let 押金应付 = 0;
  let 合同房屋押金 = 0, 合同房卡押金 = 0, 已交房屋押金 = 0, 已交房卡押金 = 0;
  if (当月新租) {
    const 房押总 = 舍入((Number(房.押金) || 0) + (Number(房.房卡押金) || 0));
    // 计入本任租客（入住月份 <= 月份 <= 退房截止月）的全部补收押金，排除前任及后任补收，避免跨任误扣或双算
    const 本任补收总 = 舍入((data.bills || [])
      .filter(b => b.房号 === 房.房号 && b.月份 && (!入住月份 || b.月份 >= 入住月份) && (!房._退房截止月 || b.月份 <= 房._退房截止月))
      .reduce((s, b) => s + Math.max(0, Number(b.补收押金) || 0), 0));
    if (!房.押金不计入入住月) {
      押金应付 = Math.max(0, 舍入(房押总 - 本任补收总));
    } else if (本任补收总 > 0 || (待补押金 + 待补房卡押金) > 0) {
      押金应付 = Math.max(0, 舍入(房押总 - 本任补收总));
    } else {
      押金应付 = 0; // 纯手工标记「押金已在后续账单补收」且无补收押金流水记录的老房
    }
    合同房屋押金 = 舍入((Number(房.押金) || 0) + 待补押金);
    合同房卡押金 = 舍入((Number(房.房卡押金) || 0) + 待补房卡押金);
    if (押金应付 > 0) {
      const 累计补卡 = 舍入((data.bills || [])
        .filter(b => b.房号 === 房.房号 && b.月份 && (!入住月份 || b.月份 >= 入住月份) && (!房._退房截止月 || b.月份 <= 房._退房截止月))
        .reduce((s, b) => s + Math.max(0, Number(b.补收押金项 && b.补收押金项.房卡) || 0), 0));
      已交房卡押金 = Math.max(0, Math.min(押金应付, 舍入((Number(房.房卡押金) || 0) - 累计补卡)));
      已交房屋押金 = Math.max(0, 舍入(押金应付 - 已交房卡押金));
    }
  }
  const 新收押金 = 舍入(押金应付 + 补收押金); // 入住月押金 + 本月从实收中划转的补收押金，统一显示在「新收押金」列
  // 预缴：走「按次记录 + 余额池」，见上面 算预缴()。结果与老算法逐月等价，历史月金额不变。
  const 预缴态 = 算预缴(data, 房, 月份);
  const 有月租覆盖 = 记录.月租覆盖 !== undefined && 记录.月租覆盖 !== '' && 记录.月租覆盖 !== null;
  const 有管理覆盖 = 记录.管理费覆盖 !== undefined && 记录.管理费覆盖 !== '' && 记录.管理费覆盖 !== null;
  const 房租实际 = 有月租覆盖 ? Number(记录.月租覆盖) : 预缴态.房租应收;
  const 管理费实际 = 有管理覆盖 ? Number(记录.管理费覆盖) : 预缴态.管理费应收;
  // 预缴收入：在「交钱的那个月」一次性计入已收（不再写死入住月，补交/续交也能进当月总账）
  const 预缴 = 舍入(预缴态.当月预缴房租 + 预缴态.当月预缴管理费);
  // 房租/管理费展示列：交预缴那个月显示这笔预缴总额（客人实际给的钱），其余月份显示本月应收
  const 房租展示 = 有月租覆盖 ? 舍入(房租实际) : 舍入(房租实际 + 预缴态.当月预缴房租);
  const 管理费展示 = 有管理覆盖 ? 舍入(管理费实际) : 舍入(管理费实际 + 预缴态.当月预缴管理费);
  // 交租日覆盖：解锁时从快照固定下来的号数，优先于房间档案的当前入住日；拼接日期按当月天数夹紧防无效日历日
  const 交租日值 = (记录.交租日覆盖 != null && 记录.交租日覆盖 !== '') ? Number(记录.交租日覆盖) : 交租日(房);
  const 有效交租日 = 交租日值 ? 当月有效日(月份, 交租日值) : null;
  const 交租日期 = 有效交租日 ? `${月份}-${String(有效交租日).padStart(2, '0')}` : '';
  const 房间损耗 = Number(记录.房间损耗) || 0;
  const 损耗说明 = 记录.损耗说明 || '';
  const 补缴 = Number(记录.补缴) || 0; // 本月补收上月欠款（追缴），只进「已收」，不动应付/结转
  const 结转 = Number(记录.结转) || 0; // 上月转入本月的拖欠（固定原值，追缴不冲减它）
  const 转下月 = Number(记录.转下月) || 0; // 本月已结转下月的拖欠（转出后本月状态=欠费）
  const 是当前活跃月 = Boolean(data.settings && 月份 === data.settings.当前月份 && !月份已锁定(data, 月份));
  const 已发送 = 记录.已发送 === true ? true : (记录.已发送 === false ? false : !是当前活跃月);
  const 拆 = 补缴拆分(data, 房, 月份, 记录, 已发送);
  const 早补结转 = Math.min(结转, 拆.早补);            // 发送前追缴，冲减上月结转（减少应付）
  const 晚补结转 = Math.min(结转 - 早补结转, 拆.晚补); // 发送后追缴，仅下方显示，不减应付
  const 早补余 = 舍入(拆.早补 - 早补结转);              // 发送前追缴超出结转的部分，等同本月已收
  const 早补本金 = 舍入(早补余 + (押金应付 > 0 ? 押金应付 : 0)); // 含入住已交押金，一并从票面应付中扣减并显示已付
  // 可计算 = 本月已抄表，或当月新租（当月新租水电尚无跨月用量，按 0 计即可正常核收房租+管理费）
  const 可计算 = (水电.本月水底 !== null && 水电.本月电底 !== null) || 当月新租;
  const 待发送 = 可计算 && !已发送;      // 可计算且未发送 → 总览状态页显示「待发送账单」
  // 应付 = 本月房租/管理费/水电/损耗/入住月押金/本月划入的补收押金（不含上月结转与尚未补交的待补押金）
  const 应付租金 = 可计算 ? 舍入(房租实际 + 管理费实际 + 水电.水费 + 水电.电费 + 房间损耗 + 押金应付 + 补收押金) : null;
  const 已收 = 舍入(Number(记录.实收 || 0) + 补缴 + 押金应付 + 补收押金); // 本账核对已收：实收 + 追缴 + 入住月押金 + 本月已划入的补收押金（与应付对称，划入押金永不冲突）
  // 上月结转（旧欠款）与本月分开：追缴先冲上月结转；若实收超出本月应付且结转仍有余款，超出部分自动冲抵剩余结转（已收 = 冲结转 + 本月可用）
  const 追缴冲结转 = 舍入(早补结转 + 晚补结转);
  const 剩余结转 = 舍入(结转 - 追缴冲结转);
  const 追缴后可用 = 舍入(已收 - 追缴冲结转);
  const 实收冲结转 = (可计算 && 剩余结转 > 0 && 追缴后可用 > 应付租金) ? Math.min(剩余结转, 舍入(追缴后可用 - 应付租金)) : 0;
  const 冲结转 = 舍入(追缴冲结转 + 实收冲结转);
  const 结转未付 = 舍入(结转 - 冲结转);
  const 本月可用 = 舍入(已收 - 冲结转);
  const 本月欠款 = 可计算 ? 舍入(Math.max(0, 应付租金 - 本月可用)) : 0;
  const 实收 = Number(记录.实收) || 0; // 本月核收实收
  const 强制 = 记录.强制 === true;
  const 平账 = 记录.平账 === true;
  let 状态, 欠款额;
  if (!可计算) {
    // 未抄表算不出本月费用；但上月结转仍要显示成「欠款」，金额 = 结转 − 实收 − 补缴。
    // 已核收/平账（收清结转欠款）照常标记「已核收」，从状态页消失。
    if (强制 || 平账) { 状态 = '已核收'; 欠款额 = 0; }
    else if (结转 > 0) { 状态 = '欠款'; 欠款额 = 舍入(Math.max(0, 结转 - 实收 - 补缴)); }
    else { 状态 = '未交'; 欠款额 = 0; }
  }
  else if (强制 || 平账) { 状态 = '已核收'; 欠款额 = 0; }
  else if (转下月 > 0) { 状态 = '欠款'; 欠款额 = 转下月; } // 已欠费滚存：欠费金额 = 滚存金额
  else if (结转 > 0 || 实收 > 0 || 补缴 > 0) { 状态 = '欠款'; 欠款额 = 舍入(结转未付 + 本月欠款); } // 欠款 = 上月结转未付 + 本月欠款
  else { 状态 = '未交'; 欠款额 = 0; }
  return {
    房号: 房.房号, 租客: 房.租客姓名 || '', 交租日: 交租日值, 交租日期, 房间备注: 房.备注 || '',
    房租: 房租展示, 新收押金, 补收押金, 早补押金, 押金未收: 0, 押金未付, 押金未付说明, 押金应付, 待补押金, 待补房卡押金, 合同房屋押金, 合同房卡押金, 已交房屋押金, 已交房卡押金, 管理费: 管理费展示, 水费: 水电.水费, 电费: 水电.电费, 房间损耗, 损耗说明, 补缴, 结转, 转下月, 预缴, 应付租金, 冲结转, 结转未付, 本月可用, 本月欠款,
    水费单价: 水电.水费单价 ?? 房水价(data, 房, 月份), 电费单价: 水电.电费单价 ?? 房电价(data, 房, 月份),
    上月水底: 水电.上月水底, 本月水底: 水电.本月水底, 用水量: 水电.用水量,
    上月电底: 水电.上月电底, 本月电底: 水电.本月电底, 用电量: 水电.用电量,
    可计算, 当月新租, 实收, 平账, 已收, 早补结转, 晚补结转, 早补本金, 状态, 欠款: 欠款额, 已发送, 待发送,
    发送快照: 记录.发送快照 || null,
    // 预缴：免缴月份让前端显示「已预缴」而不是 0；余额用于退房结算
    房租已预缴: 预缴态.房租已预缴, 管理费已预缴: 预缴态.管理费已预缴,
    预缴余额房租: 预缴态.房租余额, 预缴余额管理费: 预缴态.管理费余额,
    当月预缴房租: 预缴态.当月预缴房租, 当月预缴管理费: 预缴态.当月预缴管理费,
    收款日期: 记录.收款日期 || '', 账务备注: String(记录.账务备注 || ''), 月份,
    前任退房: (data.退房记录 || [])
      .filter(记 => {
        if (记.房号 !== 房.房号 || 记.id === 房._退房记录id) return false;
        const 退月 = 记.日期 ? String(记.日期).slice(0, 7) : '';
        if (房._退房截止月 && 退月 > 房._退房截止月) return false;
        if (房._退房记录id && 退月 > String(月份).slice(0, 7)) return false;
        if (退月 === String(月份).slice(0, 7)) return true;
        const 倒 = 取退房倒补摘要(data, 记, 月份);
        return Boolean(倒 && 倒.命中);
      })
      .map(记 => 构造前任退房项(data, 记, 月份))
  };
}
function 缺项(房) {
  const 必填 = { 房号: '房号', 月租金: '月租金', 管理费: '管理费' };
  return Object.entries(必填).filter(([k]) => 房[k] === '' || 房[k] == null).map(([, v]) => v);
}

// ============ 切月锁死（快照 + 写锁） ============
// 目标：切月后，上月及更早的账单全部锁死成快照，后面怎么改都不影响历史。
//   - 切月（/api/settle）时，把当月每间房「算好的账单明细」固化进 月度快照；
//   - 读历史月（/api/bills、/api/history）直接读快照，不再现算；
//   - 写接口对「已锁定月」一律拒绝，要改必须先解锁。
// 为什么快照「生成账单的输出」而不是源数据：生成账单会读房间档案的当前租金/入住日/押金，
//   以及 meters/预缴记录跨月滚动，现算的话改现在的东西会追溯影响历史月（坑 22）。快照输出就彻底解耦。
function 锁定月集合(data) { return new Set((data.月度快照 || []).map(k => k.月份)); }
function 月份已锁定(data, 月份) {
  let m = String(月份 || '').trim();
  const mat = /^(\d{4})-(\d{1,2})(?:-|$)/.exec(m);
  if (mat) m = `${mat[1]}-${mat[2].padStart(2, '0')}`;
  else m = m.slice(0, 7);
  return !!m && 锁定月集合(data).has(m);
}
// 生成某月完整的「月度账单列表」：在租房的账单 + 空置房占位 + 已退房房（保留其核收/追缴）。与 /api/bills 口径一致。
// 查找已退房房间在指定月份对应的房间快照（入住月 <= 月份 <= 退房月，便于历史月还原完整水电与房租账单）
function 找退房记录(data, 房号, 月份) {
  const 候 = (data.退房记录 || []).filter(记 => 记.房号 === 房号 && 记.房间快照);
  if (!候.length) return null;
  const 匹配 = 候.filter(记 => {
    const 入 = 记.房间快照.入住日 ? String(记.房间快照.入住日).slice(0, 7) : '';
    const 退 = 记.日期 ? String(记.日期).slice(0, 7) : '';
    return (!入 || 入 <= 月份) && (!退 || 退 >= 月份);
  }).sort((a, b) => {
    // 同月既有前任退房又有新任入住（如 602 在 9 月 21 退、9 月 26 新租）：优先取当月新入住的一任，其次取退房日更晚的一任
    const a新 = String(a.房间快照.入住日 || '').slice(0, 7) === 月份 ? 1 : 0;
    const b新 = String(b.房间快照.入住日 || '').slice(0, 7) === 月份 ? 1 : 0;
    if (b新 !== a新) return b新 - a新;
    return String(b.日期 || '').localeCompare(String(a.日期 || ''));
  });
  if (匹配.length) return 匹配[0];
  const 兜 = 候.filter(记 => {
    const 入 = 记.房间快照.入住日 ? String(记.房间快照.入住日).slice(0, 7) : '';
    const 退 = 记.日期 ? String(记.日期).slice(0, 7) : '';
    return (!入 || 入 <= 月份) && (!退 || 退 >= 月份);
  }).sort((a, b) => String(a.日期 || '').localeCompare(String(b.日期 || '')));
  return 兜[0] || null;
}
function 找换房原快照(data, 房号, 月份) {
  const 候 = (data.换房记录 || []).filter(记 => 记 && 记.原房号 === 房号 && 记.原房间快照);
  if (!候.length) return null;
  const 匹配 = 候.filter(记 => {
    const 原入 = 记.原房间快照.换入日 ? String(记.原房间快照.换入日).slice(0, 7) : (记.原房间快照.入住日 ? String(记.原房间快照.入住日).slice(0, 7) : '');
    const 换月 = 记.日期 ? String(记.日期).slice(0, 7) : '';
    return (!原入 || 原入 <= 月份) && (!换月 || 换月 > 月份);
  }).sort((a, b) => String(a.日期 || '').localeCompare(String(b.日期 || '')));
  return 匹配[0] ? { ...匹配[0].原房间快照, _历史快照: true } : null;
}
function 找退房快照(data, 房号, 月份) {
  const 记 = 找退房记录(data, 房号, 月份);
  return 记 ? 记.房间快照 : null;
}
function 生成已退房账单(data, 房号, 月份, b) {
  const 记 = 找退房记录(data, 房号, 月份);
  const 补收 = Math.max(0, 舍入(Number(b && b.补收押金) || 0));
  if (记 && 记.房间快照) {
    const 退截止 = 记.日期 ? String(记.日期).slice(0, 7) : '';
    const 算 = 生成账单(data, { ...记.房间快照, _退房记录id: 记.id, _退房截止月: 退截止 }, 月份);
    const 倒补 = 取退房倒补摘要(data, 记, 月份);
    const 加实收 = (倒补 && 倒补.命中) ? 倒补.当月实收 : 0;
    const 是无账当月退 = 退截止 === String(月份 || '').slice(0, 7)
      && !记.退房当月账单
      && !(Number(算.实收) > 0 || Number(算.补缴) > 0 || Number(算.新收押金) > 0 || Number(算.预缴) > 0 || Number(算.结转) > 0 || Number(算.转下月) > 0 || 加实收 > 0 || 算.平账 || (b && b.强制));
    return {
      ...算,
      ...(是无账当月退 ? { 应付租金: 0, 欠款: 0 } : {}),
      实收: 舍入((Number(算.实收) || 0) + 加实收),
      状态: '已退房',
      当月状态: 算.状态,
      退房日期: 记.日期 || '',
      已退房: true,
      补收押金: 补收,
      账务备注: String((b && b.账务备注) || 记.账务备注 || 记.倒补备注 || 记.备注 || ''),
      退房id: 记.id,
      退入金额: Number(记.退入金额) || 0,
      ...(倒补 && 倒补.命中 ? {
        倒补应补: 倒补.应补,
        倒补实收: 加实收,
        倒补状态: 倒补.状态,
        倒补处理方式: 记.倒补处理方式 || '',
        倒补核收月份: 记.倒补核收月份 || '',
        倒补平账月份: 记.倒补平账月份 || '',
      } : {}),
    };
  }
  const 退房新押 = 舍入(退房房新收押金(data, 房号, 月份) + 补收);
  const 换快照 = 找换房原快照(data, 房号, 月份);
  if (换快照) {
    return 生成账单(data, 换快照, 月份);
  }
  const 跨月倒补们 = (data.退房记录 || [])
    .filter(r => r.房号 === 房号 && String(r.日期 || '').slice(0, 7) < String(月份).slice(0, 7) && (取退房倒补摘要(data, r, 月份)?.命中 === true))
    .sort((a, b2) => String(b2.日期 || '').localeCompare(String(a.日期 || '')) || (Number(b2.id) || 0) - (Number(a.id) || 0));
  if (跨月倒补们.length) {
    const 主记 = 跨月倒补们[0];
    const 主倒补 = 取退房倒补摘要(data, 主记, 月份);
    const 其余 = 跨月倒补们.slice(1).map(r => 构造前任退房项(data, r, 月份));
    return {
      房号, 租客: 主记.租客 || (主记.房间快照 && 主记.房间快照.租客姓名) || '',
      状态: '已退房', 当月状态: '已退房', 退房日期: 主记.日期 || '', 已退房: true, 跨月倒补: true,
      交租日: null, 交租日期: '', 房租: null, 管理费: null, 水费: null, 电费: null,
      补收押金: 补收, 新收押金: 退房新押,
      补缴: (b && b.补缴) || 0, 结转: (b && b.结转) || 0, 转下月: (b && b.转下月) || 0, 预缴: 0, 应付租金: null,
      实收: 舍入(((b && b.实收) || 0) + (主倒补 ? 主倒补.当月实收 : 0)),
      欠款: 0, 可计算: false, 月份,
      账务备注: String((b && b.账务备注) || 主记.账务备注 || 主记.倒补备注 || 主记.备注 || ''),
      退房id: 主记.id, 退入金额: Number(主记.退入金额) || 0,
      倒补应补: 主倒补 ? 主倒补.应补 : 0,
      倒补实收: 主倒补 ? 主倒补.当月实收 : 0,
      倒补状态: 主倒补 ? 主倒补.状态 : '',
      倒补处理方式: 主记.倒补处理方式 || '',
      倒补核收月份: 主记.倒补核收月份 || '',
      倒补平账月份: 主记.倒补平账月份 || '',
      ...(其余.length ? { 前任退房: 其余 } : {}),
    };
  }
  const 有无快照退房 = (data.退房记录 || []).some(c => c.房号 === 房号 && (!c.日期 || String(c.日期).slice(0, 7) >= 月份));
  if (!有无快照退房) {
    const 参考快 = ((data.解锁前快照 && data.解锁前快照[月份]) || (data.月度快照 || []).find(k => k.月份 === 月份) || {}).账单 || [];
    const 旧快 = 参考快.find(x => x.房号 === 房号 && x.状态 !== '未出租' && x.状态 !== '已退房' && x.房租 != null) || null;
    if (旧快 || (b && b.月租覆盖 != null)) {
      const 虚拟房 = {
        房号,
        租客姓名: (旧快 && 旧快.租客) || '',
        月租金: (b && b.月租覆盖 != null) ? b.月租覆盖 : 旧快.房租,
        管理费: (b && b.管理费覆盖 != null) ? b.管理费覆盖 : (旧快 && 旧快.管理费 != null ? 旧快.管理费 : 20),
        水费单价: (旧快 && 旧快.水费单价 != null) ? 旧快.水费单价 : '',
        电费单价: (旧快 && 旧快.电费单价 != null) ? 旧快.电费单价 : '',
        水表底度: (旧快 && 旧快.上月水底 != null) ? 旧快.上月水底 : 0,
        电表底度: (旧快 && 旧快.上月电底 != null) ? 旧快.上月电底 : 0,
        入住日: (旧快 && 旧快.当月新租) ? `${月份}-01` : '',
        押金: (旧快 && 旧快.当月新租) ? (旧快.新收押金 || 0) : 0,
        房卡押金: 0,
        押金不计入入住月: !(旧快 && 旧快.当月新租),
        _历史快照: true,
      };
      return 生成账单(data, 虚拟房, 月份);
    }
  }
  const 无快照当月退 = (data.退房记录 || []).find(r => r.房号 === 房号 && String(r.日期 || '').slice(0, 7) === String(月份).slice(0, 7)) || null;
  const 兜底倒补 = 无快照当月退 ? 取退房倒补摘要(data, 无快照当月退, 月份) : null;
  const 兜底加实收 = (兜底倒补 && 兜底倒补.命中) ? 兜底倒补.当月实收 : 0;
  return {
    房号, 租客: (无快照当月退 && 无快照当月退.租客) || '', 状态: '已退房', 当月状态: '已退房',
    退房日期: (无快照当月退 && 无快照当月退.日期) || '', 已退房: true, 交租日: null, 交租日期: '',
    房租: null, 管理费: null, 水费: null, 电费: null, 补收押金: 补收, 新收押金: 退房新押,
    补缴: (b && b.补缴) || 0, 结转: (b && b.结转) || 0, 转下月: (b && b.转下月) || 0, 预缴: 0, 应付租金: null,
    实收: 舍入(((b && b.实收) || 0) + 兜底加实收), 欠款: 0, 可计算: false, 月份,
    账务备注: String((b && b.账务备注) || (无快照当月退 && (无快照当月退.账务备注 || 无快照当月退.倒补备注 || 无快照当月退.备注)) || ''),
    ...(无快照当月退 ? { 退房id: 无快照当月退.id, 退入金额: Number(无快照当月退.退入金额) || 0 } : {}),
    ...(兜底倒补 && 兜底倒补.命中 ? {
      倒补应补: 兜底倒补.应补, 倒补实收: 兜底加实收, 倒补状态: 兜底倒补.状态,
      倒补处理方式: 无快照当月退.倒补处理方式 || '', 倒补核收月份: 无快照当月退.倒补核收月份 || '', 倒补平账月份: 无快照当月退.倒补平账月份 || '',
    } : {}),
  };
}
function 生成月度账单列表(data, 月份) {
  const 列表 = data.rooms.filter(租客存在);
  按房号排序(列表);
  const 账单 = [];
  const 有效在租 = new Set();
  for (const 房 of 列表) {
    const 起住月 = 推断本房起住月(data, 房);
    if (起住月 && 月份 && 起住月 > 月份) continue;
    有效在租.add(房.房号);
    账单.push(生成账单(data, 房, 月份));
  }
  const 已出账 = new Set(有效在租);
  for (const b of data.bills) {
    if (b.月份 !== 月份 || 已出账.has(b.房号)) continue;
    已出账.add(b.房号);
    账单.push(生成已退房账单(data, b.房号, 月份, b));
  }
  // 补充：当月退房或有跨月退房倒补（待补缴 / 当月核收 / 当月平账）但尚未出账的房间，在月租表里标为「已退房」而不是「未出租」
  for (const 记 of (data.退房记录 || [])) {
    if (!记.房号 || 已出账.has(记.房号)) continue;
    const 退月 = 记.日期 ? String(记.日期).slice(0, 7) : '';
    const 倒 = 取退房倒补摘要(data, 记, 月份);
    if (退月 !== 月份 && !(倒 && 倒.命中)) continue;
    已出账.add(记.房号);
    账单.push(生成已退房账单(data, 记.房号, 月份, {}));
  }
  for (const p of (data.预缴记录 || [])) {
    if (p.月份 !== 月份 || !p.房号 || 已出账.has(p.房号)) continue;
    已出账.add(p.房号);
    账单.push(生成已退房账单(data, p.房号, 月份, {}));
  }
  for (const m of (data.meters || [])) {
    if (!String(m.日期 || '').startsWith(月份) || !m.房号 || 已出账.has(m.房号)) continue;
    const 历史行 = 生成已退房账单(data, m.房号, 月份, {});
    if (历史行 && 历史行.可计算) {
      已出账.add(m.房号);
      账单.push(历史行);
    }
  }
  const 隐藏 = new Set(data.settings.隐藏房号 || []);
  for (const h of data.房源) {
    if (!已出账.has(h.房号) && !隐藏.has(h.房号)) 账单.push({ 房号: h.房号, 租客: '', 状态: '未出租', 交租日: null });
  }
  按房号排序(账单);
  return 账单;
}
// 取某房某月的账单行：锁定月读快照（找不到说明该房当月无账单），否则现算（历史月若为前任租客则用退房快照）
function 取月度账单行(data, 房, 月) {
  const 规范月 = (typeof 月 === 'string' && /^\d{4}-\d{1,2}$/.test(月.trim()))
    ? (规范查询年月(月).值 || 月.trim())
    : String(月 || '').slice(0, 7);
  if (月份已锁定(data, 规范月)) {
    const 快照 = data.月度快照.find(k => k.月份 === 规范月);
    if (快照) return 快照.账单.find(b => b.房号 === 房.房号 && b.状态 !== '未出租') || null;
    return null;
  }
  const 起住月 = 推断本房起住月(data, 房);
  if (起住月 && 规范月 && 起住月 > 规范月) {
    const 账记 = (data.bills || []).find(b => b.房号 === 房.房号 && b.月份 === 规范月);
    const 有旧表 = (data.meters || []).some(m => m.房号 === 房.房号 && String(m.日期 || '').startsWith(规范月));
    const 有旧预 = (data.预缴记录 || []).some(p => p.房号 === 房.房号 && p.月份 === 规范月);
    if (!账记 && !有旧表 && !有旧预) return null;
    const 退行 = 生成已退房账单(data, 房.房号, 规范月, 账记 || {});
    return (退行 && (退行.可计算 || 退行.实收 > 0 || 退行.补缴 > 0 || 退行.转下月 > 0)) ? 退行 : null;
  }
  return 生成账单(data, 房, 规范月);
}
function 同步前任退房备注展示(data, 副本) {
  if (!副本 || !Array.isArray(副本.前任退房) || !副本.前任退房.length) return 副本;
  let 改了 = false;
  const 新前 = 副本.前任退房.map(p => {
    if (!p || !p.退房id) return p;
    const 记 = (data.退房记录 || []).find(c => Number(c.id) === Number(p.退房id));
    if (!记) return p;
    const 注 = String(记.账务备注 !== undefined ? 记.账务备注 : (p.账务备注 || 记.倒补备注 || 记.备注 || ''));
    if (注 !== String(p.账务备注 || '')) { 改了 = true; return { ...p, 账务备注: 注 }; }
    return p;
  });
  return 改了 ? { ...副本, 前任退房: 新前 } : 副本;
}
// 纯只读补齐：为历史「已发送快照 / 月度锁定快照」补回房屋押金与房卡押金拆解展示字段（不写盘、不动财务数额）
function 补齐快照押金展示字段(data, 快照行, 目标月) {
  if (!快照行 || typeof 快照行 !== 'object' || 快照行.状态 === '未出租') return 快照行;
  let 副本 = 快照行;
  const 月 = String(副本.月份 || 目标月 || '').slice(0, 7);
  if (副本.账务备注 === undefined && 月 && 副本.房号) {
    const 源账 = (data.bills || []).find(b => b.房号 === 副本.房号 && b.月份 === 月);
    const 源退 = 副本.退房id ? (data.退房记录 || []).find(c => Number(c.id) === Number(副本.退房id)) : null;
    const 补注 = String((源账 && 源账.账务备注) || (源退 && (源退.账务备注 || 源退.倒补备注 || 源退.备注)) || '');
    if (补注) 副本 = { ...副本, 账务备注: 补注 };
  }
  副本 = 同步前任退房备注展示(data, 副本);
  if (副本.发送快照 && typeof 副本.发送快照 === 'object') {
    const 补快照 = 补齐快照押金展示字段(data, 副本.发送快照, 月);
    if (补快照 !== 副本.发送快照) 副本 = { ...副本, 发送快照: 补快照 };
  }
  if (!副本.当月新租 || (副本.合同房屋押金 != null || 副本.合同房卡押金 != null)) return 副本;
  const 房号 = 副本.房号;
  if (!房号 || !月) return 副本;
  const 在租 = (data.rooms || []).find(r => r.房号 === 房号 && String(r.入住日 || '').slice(0, 7) === 月);
  const 源 = 在租 || 找退房快照(data, 房号, 月);
  if (!源) return 副本;
  const 合房 = 舍入((Number(源.押金) || 0) + Math.max(0, Number(源.待补押金) || 0));
  const 合卡 = 舍入((Number(源.房卡押金) || 0) + Math.max(0, Number(源.待补房卡押金) || 0));
  const 账单押金 = 舍入(Math.max(0, (Number(副本.新收押金) || 0) - Math.max(0, Number(副本.早补押金) || 0)) + Math.max(0, Number(副本.押金未付) || 0));
  if ((合房 <= 0 && 合卡 <= 0) || Math.abs(账单押金 - (合房 + 合卡)) >= 0.01) return 副本;
  const 待房 = 副本.待补押金 != null ? Math.max(0, Number(副本.待补押金) || 0) : Math.max(0, Number(源.待补押金) || 0);
  const 待卡 = 副本.待补房卡押金 != null ? Math.max(0, Number(副本.待补房卡押金) || 0) : Math.max(0, Number(源.待补房卡押金) || 0);
  const 交房 = Math.max(0, 舍入(合房 - 待房));
  const 交卡 = Math.max(0, 舍入(合卡 - 待卡));
  return {
    ...副本,
    合同房屋押金: 合房,
    合同房卡押金: 合卡,
    已交房屋押金: 交房,
    已交房卡押金: 交卡,
  };
}
// 某房退房后当月应收的「净新收押金」：扣减该任期内 bills 已划转的补收押金，防止入住月与划押月双算
function 退房快照净押金(data, 记, 月份) {
  if (!记 || !记.房间快照) return 0;
  const 快 = 记.房间快照;
  const 入住月 = 快.入住日 ? String(快.入住日).slice(0, 7) : '';
  if (入住月 !== 月份) return 0;
  const 退截止 = 记.日期 ? String(记.日期).slice(0, 7) : '';
  const 本任补收 = (data.bills || [])
    .filter(b => b.房号 === 记.房号 && b.月份 && b.月份 >= 入住月 && (!退截止 || b.月份 <= 退截止))
    .reduce((s, b) => s + Math.max(0, Number(b.补收押金) || 0), 0);
  const 待补总 = Math.max(0, Number(快.待补押金) || 0) + Math.max(0, Number(快.待补房卡押金) || 0);
  if (快.押金不计入入住月 && 本任补收 <= 0 && 待补总 <= 0) return 0;
  const 押总 = (Number(快.押金) || 0) + (Number(快.房卡押金) || 0);
  return Math.max(0, 舍入(押总 - 本任补收));
}
function 退房房新收押金(data, 房号, 月份) {
  // 同一房号可能有多次退房记录（每次入住各一条），要把「入住月 = 本月」的全部加起来，不能只取第一条
  let 合计 = 0;
  for (const 记 of (data.退房记录 || [])) {
    if (记.房号 !== 房号) continue;
    合计 += 退房快照净押金(data, 记, 月份);
  }
  return 舍入(合计);
}
// 固化某房历史账单的交租日覆盖：退房/换房/切月前调用，防止换新租客后历史月解锁重算串成新租客入住日
function 固化房交租日(data, 房, 截止月 = '') {
  if (!房 || !房.入住日) return;
  const 号 = 交租日(房);
  if (!(号 >= 1 && 号 <= 31)) return;
  const 起月 = 推断本房起住月(data, 房);
  for (const b of (data.bills || [])) {
    if (b.房号 !== 房.房号) continue;
    if (起月 && b.月份 && b.月份 < 起月) continue;
    if (截止月 && b.月份 && b.月份 > 截止月) continue;
    if (!b.交租日覆盖) b.交租日覆盖 = 号;
  }
}
// 固化某月：算月租/日租/支出写进历史总账单，并把当月账单明细写进 月度快照（切月、重新锁定、补快照共用）
function 固化月份(data, 月份) {
  for (const 房 of (data.rooms || [])) 固化房交租日(data, 房, 月份);
  const 月租已收 = 算月已收(data, 月份);
  const 日租已收 = data.daily.filter(d => (d.日期 || '').startsWith(月份)).reduce((s, d) => s + (Number(d.金额) || 0), 0);
  const 支出 = data.transactions.filter(t => (t.日期 || '').startsWith(月份)).reduce((s, t) => s + (Number(t.金额) || 0), 0);
  let 记录 = data.历史总账单.find(h => h.月份 === 月份);
  if (!记录) { 记录 = { 月份, 月租: 0, 日租: 0, 支出: 0 }; data.历史总账单.push(记录); }
  记录.月租 = 舍入(月租已收); 记录.日租 = 舍入(日租已收); 记录.支出 = 舍入(支出);
  data.历史总账单.sort((a, b) => String(a.月份 || '').localeCompare(String(b.月份 || '')));
  let 快照 = data.月度快照.find(k => k.月份 === 月份);
  if (!快照) { 快照 = { 月份, 锁定时间: new Date().toISOString(), 账单: [] }; data.月度快照.push(快照); }
  快照.账单 = 生成月度账单列表(data, 月份);
  data.月度快照.sort((a, b) => String(a.月份 || '').localeCompare(String(b.月份 || '')));
  return 记录;
}
// 补历史月快照：升级到本版时，把「历史总账单里、真实出现过数据、但还没有快照」的旧月一次性固化（如老数据 2026-08）。
// 只在第一次读时跑一次（用 settings.已补快照 打标记），之后不再自动补——否则用户「解锁」某月后，下一次读又会把它自动锁回去。
function 补快照(data) {
  if (!Array.isArray(data.月度快照)) data.月度快照 = [];
  if (data.settings.已补快照 === true) return false; // 已经迁移过，解锁后不自动重新锁定
  const 已锁 = 锁定月集合(data);
  const 实时月 = new Set();
  for (const b of data.bills) if (b.月份) 实时月.add(b.月份);
  for (const d of data.daily) if (d.日期) 实时月.add(String(d.日期).slice(0, 7));
  for (const t of data.transactions) if (t.日期) 实时月.add(String(t.日期).slice(0, 7));
  for (const h of (data.历史总账单 || [])) {
    if (!实时月.has(h.月份) || 已锁.has(h.月份)) continue;
    固化月份(data, h.月份);   // 会顺带把历史总账单旧值（如 2026-08 支出 20820.4 这种取整前旧值）刷新成当前正确值
    已锁.add(h.月份);
  }
  data.settings.已补快照 = true;
  return true; // 第一次跑：补快照 + 打标记，写回一次；之后不再自动补
}

// ============ API ============
app.get('/api/all', (req, res) => {
  const data = 读数据();
  res.json(Object.assign({}, data, { settings: 脱敏设置(data.settings, data) }));
});
const 允许设置键 = new Set([
  '当前月份', '水价', '电价', '默认管理费', '钟点房默认价',
  '隐藏房号', '空置脏房', 'ICP备案', '公安备案',
  'TurnstileSiteKey', 'TurnstileSecretKey', '工资分段', '房租成本分段', '外观',
  '敏感操作二次验密',
]);
app.post('/api/settings', (req, res) => {
  const data = 读数据();
  const 补丁 = {};
  for (const k of Object.keys(req.body || {})) {
    if (允许设置键.has(k)) 补丁[k] = req.body[k];
  }
  if ('敏感操作二次验密' in 补丁) {
    补丁.敏感操作二次验密 = Boolean(补丁.敏感操作二次验密);
    if (data.settings && data.settings.敏感操作二次验密 === true && 补丁.敏感操作二次验密 === false) {
      if (需要二次验密拦截(req, res, data)) return;
    }
  }
  if ('工资分段' in 补丁) {
    const arr = Array.isArray(补丁.工资分段) ? 补丁.工资分段 : null;
    if (!arr) return res.status(400).json({ 错误: '工资分段格式无效' });
    const 规范工资 = new Map();
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const 月检 = 校验年月(item.起始月份);
      if (!月检.ok) return res.status(400).json({ 错误: `工资起始月份无效：${月检.错误}` });
      const 额检 = 解析有限金额(item.金额, { 允许负: false, 允许零: true, 最大值: 1e7, 字段: '工资分段金额' });
      if (!额检.ok) return res.status(400).json({ 错误: 额检.错误 });
      规范工资.set(月检.值, { 起始月份: 月检.值, 金额: 额检.值 });
    }
    补丁.工资分段 = [...规范工资.values()].sort((a, b) => a.起始月份.localeCompare(b.起始月份));
  }
  if ('房租成本分段' in 补丁) {
    const arr = Array.isArray(补丁.房租成本分段) ? 补丁.房租成本分段 : null;
    if (!arr) return res.status(400).json({ 错误: '房租成本分段格式无效' });
    const 规范段 = new Map();
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const 月检 = 校验年月(item.起始月份);
      if (!月检.ok) return res.status(400).json({ 错误: `房租成本起始月份无效：${月检.错误}` });
      const 周期 = Math.trunc(Number(item.周期月数));
      if (!(周期 >= 1 && 周期 <= 24)) return res.status(400).json({ 错误: '房租成本分摊周期月数需为 1~24 之间的整数' });
      const 额 = Number(item.总额);
      if (!Number.isFinite(额) || 额 < 0) return res.status(400).json({ 错误: '房租成本周期总额必须是不小于 0 的数字' });
      规范段.set(月检.值, { 起始月份: 月检.值, 周期月数: 周期, 总额: 舍入(额) });
    }
    补丁.房租成本分段 = [...规范段.values()].sort((a, b) => a.起始月份.localeCompare(b.起始月份));
  }
  // 当前月份必须为有效 YYYY-MM 且不能设回「已锁定」的月：锁定月只读，要编辑得先在设置里解锁
  if ('当前月份' in 补丁) {
    const 月检 = 校验年月(补丁.当前月份);
    if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
    补丁.当前月份 = 月检.值;
    if (月份已锁定(data, 月检.值)) return res.status(400).json({ 错误: `月份 ${月检.值} 已锁定，如需编辑请先在「设置 → 参数 → 已锁定月份」里解锁` });
  }
  // 水电单价存进来必须是大于 0 的有限数字：存成空串/文字/Infinity 会让 房水价() 退化成 0，整月水电费白算
  for (const 键 of ['水价', '电价']) {
    if (!(键 in 补丁)) continue;
    const 值 = Number(补丁[键]);
    if (!Number.isFinite(值) || 值 <= 0 || 值 > 1e6) return res.status(400).json({ 错误: `${键}必须是大于 0 的有限数字` });
    补丁[键] = 舍入(值);
  }
  if ('默认管理费' in 补丁) {
    const 值 = Number(补丁['默认管理费']);
    if (!Number.isFinite(值) || 值 < 0 || 值 > 1e6) return res.status(400).json({ 错误: '默认管理费必须是不小于 0 的有限数字' });
    补丁['默认管理费'] = 舍入(值);
  }
  // 钟点房默认价：办入住选钟点房时自动带出的房费，同样必须大于 0，防存成空串退化成 0
  if ('钟点房默认价' in 补丁) {
    const 值 = Number(补丁['钟点房默认价']);
    if (!Number.isFinite(值) || 值 <= 0 || 值 > 1e6) return res.status(400).json({ 错误: '钟点房默认价必须是大于 0 的有限数字' });
    补丁['钟点房默认价'] = 舍入(值);
  }
  if ('ICP备案' in 补丁) 补丁.ICP备案 = String(补丁.ICP备案 || '').trim();
  if ('公安备案' in 补丁) 补丁.公安备案 = String(补丁.公安备案 || '').trim();
  if ('TurnstileSiteKey' in 补丁) 补丁.TurnstileSiteKey = String(补丁.TurnstileSiteKey || '').trim();
  if ('TurnstileSecretKey' in 补丁) {
    if (补丁.TurnstileSecretKey === undefined) delete 补丁.TurnstileSecretKey;
    else 补丁.TurnstileSecretKey = String(补丁.TurnstileSecretKey || '').trim();
  }
  if ('外观' in 补丁) {
    if (补丁.外观 && typeof 补丁.外观 === 'object' && !Array.isArray(补丁.外观)) {
      补丁.外观 = 规范化外观配置(补丁.外观);
    } else {
      delete 补丁.外观;
    }
  }
  const 敏感或复合 = new Set(['TurnstileSecretKey', 'TurnstileSiteKey', '工资分段', '房租成本分段', '外观']);
  const 值相等 = (a, b) => {
    if (a === b) return true;
    if (a != null && typeof a === 'object' || b != null && typeof b === 'object') {
      return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    }
    return String(a ?? '') === String(b ?? '');
  };
  const 变更项 = [];
  const 变更明细 = [];
  for (const k of Object.keys(补丁)) {
    const 旧 = data.settings[k];
    const 新 = 补丁[k];
    if (值相等(旧, 新)) continue;
    变更项.push(k === 'TurnstileSecretKey' ? 'TurnstileSecretKey(已更新)' : k);
    变更明细.push(敏感或复合.has(k) ? `${k}: 已更新` : `${k}: ${旧 ?? '空'} → ${新 ?? '空'}`);
  }
  const 需验密设置键 = new Set(['TurnstileSecretKey', '水价', '电价', '工资分段', '房租成本分段']);
  if (Object.keys(补丁).some(k => 需验密设置键.has(k) && !值相等(data.settings[k], 补丁[k]))) {
    if (需要二次验密拦截(req, res, data)) return;
  }
  记录全局价格变更(data, 补丁, 补丁.当前月份 ? String(补丁.当前月份).slice(0, 7) : data.settings.当前月份);
  Object.assign(data.settings, 补丁);
  if (变更项.length > 0) {
    记操作日志(data, 当前操作人(), '修改系统设置', 变更项.join('、'), 变更明细.join('；'));
  }
  写数据(data);
  res.json(脱敏设置(data.settings, data));
});

// 按需读取 Turnstile Secret Key（仅已登录管理员使用；若来自环境变量则不回传明文）
app.get('/api/settings/turnstile-secret', (req, res) => {
  const data = 读数据();
  if (需要二次验密拦截(req, res, data)) return;
  const cfg = 读Turnstile配置(data);
  if (cfg.secretSource === 'env') {
    return res.json({ source: 'env', secretKey: '' });
  }
  return res.json({ source: cfg.secretSource, secretKey: cfg.secretKey });
});

// 测试 Cloudflare Turnstile Secret Key 连通性与有效性
app.post('/api/settings/turnstile-test', async (req, res) => {
  const 传入 = String((req.body && req.body.secretKey) || '').trim();
  const cfg = 读Turnstile配置(读数据());
  const secretKey = 传入 || cfg.secretKey;
  if (!secretKey) return res.status(400).json({ ok: false, 错误: '未配置 Turnstile Secret Key，无法测试' });
  try {
    const vr = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: secretKey, response: '__turnstile_connectivity_test__' }),
      signal: AbortSignal.timeout(8000),
    }).then(r => r.json());
    const codes = Array.isArray(vr && vr['error-codes']) ? vr['error-codes'] : [];
    if (codes.includes('invalid-input-secret')) {
      return res.json({ ok: false, 可达: true, 错误: '已连通 Cloudflare，但 Secret Key 无效（invalid-input-secret）' });
    }
    return res.json({ ok: true, 可达: true, 消息: 'Cloudflare Turnstile 接口连通正常，Secret Key 有效' });
  } catch (e) {
    记系统错误('turnstile-test', e, 'POST /api/settings/turnstile-test');
    return res.status(502).json({ ok: false, 可达: false, 错误: '无法连接 Cloudflare Turnstile：' + e.message });
  }
});

// 登录账号：只回用户名与两步验证状态，绝不返回哈希/盐/TOTP密钥
app.get('/api/account', (req, res) => {
  const p = 读凭据();
  res.json({
    用户名: p.用户名,
    totpEnabled: Boolean(p.totpEnabled),
    恢复码剩余: Array.isArray(p.totpRecoveryHashes) ? p.totpRecoveryHashes.length : 0,
  });
});
// 修改登录账号密码：必须先验证当前密码（带连续输错限流）
app.post('/api/password', (req, res) => {
  const 改密键 = `pwd:${登录来源键(req, 取客户端IP(req))}`;
  const 全锁键 = 'pwd:global';
  const 锁剩余 = Math.max(查登录锁(改密键), 查登录锁(全锁键));
  if (锁剩余 > 0) return res.status(429).json({ 错误: `当前密码输错次数过多，请 ${Math.ceil(锁剩余 / 60000)} 分钟后再试` });
  const { 当前密码, 新用户名, 新密码, 确认密码 } = req.body || {};
  const 凭据 = 读凭据();
  if (!校验凭据(凭据.用户名, String(当前密码 || ''))) {
    记登录失败(改密键);
    记账号失败(全锁键);
    return res.status(403).json({ 错误: '当前密码不正确' });
  }
  登录失败表.delete(改密键);
  登录失败表.delete(全锁键);
  const 用户名 = String(新用户名 == null || 新用户名 === '' ? 凭据.用户名 : 新用户名).trim();
  const 密码 = String(新密码 || '');
  if (!用户名) return res.status(400).json({ 错误: '用户名不能为空' });
  if (密码.length < 8) return res.status(400).json({ 错误: '新密码至少 8 位' });
  // 前端已比对过两次输入，这里再兜一次，防止绕过页面直接调接口打错密码把自己锁在外面
  if (确认密码 != null && String(确认密码) !== 密码) return res.status(400).json({ 错误: '两次输入的新密码不一致' });
  const 新凭据 = 造凭据(用户名, 密码);
  if (凭据.totpEnabled && 凭据.totpSecret) {
    新凭据.totpEnabled = true;
    新凭据.totpSecret = 凭据.totpSecret;
    新凭据.totpRecoveryHashes = Array.isArray(凭据.totpRecoveryHashes) ? 凭据.totpRecoveryHashes : [];
    新凭据.totpLastStep = 凭据.totpLastStep || 0;
  }
  写凭据(新凭据);
  活跃会话表.clear();
  保存活跃会话(true);
  const data = 读数据();
  记操作日志(data, 凭据.用户名, '修改登录密码', 用户名, '账号或密码已更新');
  写数据(data);
  清登录Cookie(res, req);
  res.json({ ok: true, 用户名 });
});

// 两步验证（TOTP）设置与管理（默认关闭，纯可选）
app.post('/api/totp/setup', (req, res) => {
  const 凭据 = 读凭据();
  const secret = totp库.生成TOTP密钥(20);
  const uri = totp库.生成OtpAuthUri({ secret, accountName: 凭据.用户名 || 'admin', issuer: '租房管家' });
  const qrSvg = totp库.生成二维码SVG(uri);
  const jti = (req.当前会话 && req.当前会话.jti) || 'default';
  const now = Date.now();
  for (const [k, v] of 待绑定TOTP表) {
    if (!v || v.expMs <= now) 待绑定TOTP表.delete(k);
  }
  待绑定TOTP表.set(jti, { secret, expMs: now + 15 * 60 * 1000 });
  res.json({
    ok: true,
    secret,
    secret分组: totp库.格式化密钥分组(secret),
    otpauthUri: uri,
    qrSvg,
  });
});

app.post('/api/totp/enable', (req, res) => {
  const 键 = `pwd:${登录来源键(req, 取客户端IP(req))}`;
  const 全锁键 = 'pwd:global';
  const 锁剩余 = Math.max(查登录锁(键), 查登录锁(全锁键));
  if (锁剩余 > 0) return res.status(429).json({ 错误: `当前密码输错次数过多，请 ${Math.ceil(锁剩余 / 60000)} 分钟后再试` });
  const { 当前密码, secret, code } = req.body || {};
  const 凭据 = 读凭据();
  if (!校验凭据(凭据.用户名, String(当前密码 || ''))) {
    记登录失败(键);
    记账号失败(全锁键);
    return res.status(403).json({ 错误: '当前登录密码不正确' });
  }
  登录失败表.delete(键);
  登录失败表.delete(全锁键);
  const jti = (req.当前会话 && req.当前会话.jti) || 'default';
  const 待绑 = 待绑定TOTP表.get(jti);
  if (!待绑 || !待绑.secret || 待绑.expMs <= Date.now()) {
    待绑定TOTP表.delete(jti);
    return res.status(400).json({ 错误: '请先生成绑定二维码（或二维码已过期，请刷新）' });
  }
  if (secret && String(secret).trim() !== 待绑.secret) {
    return res.status(400).json({ 错误: '绑定密钥与服务端会话不匹配，请重新生成二维码' });
  }
  const 候选密钥 = 待绑.secret;
  const 验 = totp库.校验TOTP码(候选密钥, code, 1);
  if (!验.ok) return res.status(400).json({ 错误: '6 位动态验证码不正确，请核对手机认证器时间' });
  const { 明文们, 哈希们 } = totp库.生成恢复码列表(8);
  const 更新凭据 = {
    ...凭据,
    totpEnabled: true,
    totpSecret: 候选密钥,
    totpRecoveryHashes: 哈希们,
    totpLastStep: 验.step,
  };
  写凭据(更新凭据);
  待绑定TOTP表.delete(jti);
  try {
    const data = 读数据();
    记操作日志(data, 当前操作人(), '开启两步验证', 凭据.用户名, '已绑定 TOTP 动态口令并生成 8 组恢复码');
    写数据(data);
  } catch (e) {}
  追加独立审计(当前操作人(), '开启两步验证', 凭据.用户名, '已开启 TOTP');
  res.json({ ok: true, totpEnabled: true, 恢复码: 明文们 });
});

app.post('/api/totp/disable', (req, res) => {
  const 键 = `pwd:${登录来源键(req, 取客户端IP(req))}`;
  const 全锁键 = 'pwd:global';
  const 锁剩余 = Math.max(查登录锁(键), 查登录锁(全锁键));
  if (锁剩余 > 0) return res.status(429).json({ 错误: `当前密码输错次数过多，请 ${Math.ceil(锁剩余 / 60000)} 分钟后再试` });
  const { 当前密码 } = req.body || {};
  const 凭据 = 读凭据();
  if (!校验凭据(凭据.用户名, String(当前密码 || ''))) {
    记登录失败(键);
    记账号失败(全锁键);
    return res.status(403).json({ 错误: '当前登录密码不正确' });
  }
  登录失败表.delete(键);
  登录失败表.delete(全锁键);
  const 更新凭据 = { 用户名: 凭据.用户名, 盐: 凭据.盐, 哈希: 凭据.哈希 };
  写凭据(更新凭据);
  清TOTP信任Cookie(res, req);
  try {
    const data = 读数据();
    记操作日志(data, 当前操作人(), '关闭两步验证', 凭据.用户名, '已停用 TOTP 动态口令');
    写数据(data);
  } catch (e) {}
  追加独立审计(当前操作人(), '关闭两步验证', 凭据.用户名, '已关闭 TOTP');
  res.json({ ok: true, totpEnabled: false });
});

// 在线登录设备（活跃会话列表与踢下线）
app.get('/api/sessions', (req, res) => {
  const now = Date.now();
  const 当前jti = req.当前会话 && req.当前会话.jti;
  const 列表 = [];
  for (const [jti, s] of 活跃会话表) {
    if (!(Number(s.exp) > now) || 已吊销会话.has(jti)) {
      活跃会话表.delete(jti);
      continue;
    }
    列表.push({
      sid: s.sid,
      用户名: s.用户名,
      ip: s.ip,
      设备: s.设备,
      登录时间: s.登录时间,
      最后活跃: s.最后活跃,
      最后活跃时间戳: s.最后活跃时间戳 || s.登录时间戳 || 0,
      当前设备: Boolean(当前jti && jti === 当前jti),
    });
  }
  列表.sort((a, b) => (b.当前设备 - a.当前设备) || ((b.最后活跃时间戳 || 0) - (a.最后活跃时间戳 || 0)));
  res.json({ ok: true, 列表 });
});

app.post('/api/sessions/revoke', (req, res) => {
  const b = (req.body && typeof req.body === 'object') ? req.body : {};
  const 当前jti = req.当前会话 && req.当前会话.jti;
  let 踢出数 = 0;
  let 已退出当前 = false;
  if (b.全部其它 === true) {
    for (const [jti, s] of [...活跃会话表.entries()]) {
      if (jti === 当前jti) continue;
      已吊销会话.set(jti, Number(s.exp) || (Date.now() + 会话有效期秒 * 1000));
      活跃会话表.delete(jti);
      踢出数++;
    }
    if (踢出数 > 0) {
      清理已吊销会话(true);
      保存活跃会话(true);
      追加独立审计(当前操作人(), '踢出其它登录设备', `共 ${踢出数} 台`, '');
    }
    return res.json({ ok: true, 踢出数, 已退出当前: false });
  }
  const sid = String(b.sid || '').trim();
  if (!sid) return res.status(400).json({ 错误: '缺少设备会话标识' });
  for (const [jti, s] of 活跃会话表) {
    if (s.sid !== sid) continue;
    已吊销会话.set(jti, Number(s.exp) || (Date.now() + 会话有效期秒 * 1000));
    活跃会话表.delete(jti);
    踢出数++;
    if (jti === 当前jti) {
      清登录Cookie(res, req);
      已退出当前 = true;
    }
    追加独立审计(当前操作人(), '强制设备下线', `${s.设备} (${s.ip})`, '');
    break;
  }
  if (!踢出数) return res.status(404).json({ 错误: '该会话已失效或不存在' });
  清理已吊销会话(true);
  保存活跃会话(true);
  res.json({ ok: true, 踢出数, 已退出当前 });
});

// 授时：前端拿它校准自己的时钟（手机/电脑时间设错了也不影响记账），每 6 小时校一次
app.get('/api/now', (req, res) => {
  const b = 北京();
  res.json({
    时间戳: Date.now(),
    北京时间: `${北京日期()} ${补零(b.getUTCHours())}:${补零(b.getUTCMinutes())}`,
    营业日: 营业日()
  });
});

// 客人档案：带 name 查这个人（用于自动填身份证/电话），不带 name 回姓名清单（给输入框做建议）
app.get('/api/guests', (req, res) => {
  const 名 = String(req.query.name || '').trim();
  const 档案 = 读客人档案();
  if (!名) {
    const 姓名们 = [...new Set(档案.map(x => x.姓名).filter(Boolean))].slice(0, 300);
    return res.json({ 命中: null, 姓名们, 总数: 档案.length });
  }
  // 同名可能是好几个人（身份证/电话不同），全部回给前端，由用户挑；最近登记的排前面
  const 候选 = 档案.filter(x => x.姓名 === 名)
    .sort((a, b) => String(b.更新时间 || '').localeCompare(String(a.更新时间 || '')));
  res.json({ 候选, 同名数: 候选.length, 总数: 档案.length });
});

// 客人历史日租入住记录与统计（只读，按身份证优先 + 姓名精确匹配，排除同名不同人）
app.get('/api/guests/history', (req, res) => {
  const name = String(req.query.name || '').trim();
  const idCard = String(req.query.idCard || '').trim();
  if (!name && !idCard) {
    return res.json({ 姓名: '', 总次数: 0, 全日次数: 0, 钟点次数: 0, 总晚数: 0, 累计消费: 0, 常住房号: '', 首次入住: '', 最近入住: '', 记录: [] });
  }
  const data = 读数据();
  const 房态按日租id = new Map();
  for (const 态 of (data.日租房态 || [])) {
    if (态 && (态.状态 === '在住' || 态.状态 === '脏房') && 态.日租id != null) {
      房态按日租id.set(Number(态.日租id), 态);
    }
  }
  const 已入住预订 = (data.日租预订 || []).filter(b => b && b.状态 === 'checkedin');
  const 拆名 = s => String(s || '').split(/[、,，/\s]+/).map(x => x.trim()).filter(Boolean);
  const 提取渠道 = (房号, 入住日, 客人名, 备注, 额外 = {}) => {
    if (额外 && 额外.渠道) return String(额外.渠道).trim();
    if (额外 && 额外.预订id != null) {
      const 精订 = (data.日租预订 || []).find(b => b && b.id === Number(额外.预订id));
      if (精订 && 精订.渠道) return String(精订.渠道).trim();
    }
    const 同房日 = 已入住预订.filter(b => b.房号 === 房号 && String(b.入住日 || '').slice(0, 10) === 入住日);
    if (同房日.length) {
      const 客名们 = 拆名(客人名);
      let 订 = 客名们.length ? 同房日.find(b => {
        const 订名们 = [...拆名(b.客户), ...(Array.isArray(b.客人们) ? b.客人们.flatMap(g => 拆名(g && g.姓名)) : [])];
        return 订名们.some(n => 客名们.includes(n));
      }) : null;
      if (!订 && !额外.是钟点 && 额外.金额 != null) {
        订 = 同房日.find(b => Math.abs((Number(b.金额) || 0) - Number(额外.金额)) < 0.01) || null;
      }
      if (!订 && !额外.是钟点 && 同房日.length === 1) 订 = 同房日[0];
      if (订 && 订.渠道) return String(订.渠道).trim();
    }
    const m = String(备注 || '').match(/(微信|美团|携程|电话|到店)预订/);
    return m ? m[1] : '';
  };
  const 匹配记录 = (recNameStr, recIdCard) => {
    const 证 = String(recIdCard || '').trim();
    if (idCard && 证 && 证 === idCard) return true;
    const 姓名们 = String(recNameStr || '').split(/[、,，/]+/).map(s => s.trim()).filter(Boolean);
    if (name && 姓名们.includes(name)) {
      if (idCard && 证 && 证 !== idCard) {
        return 姓名们.length > 1 && 姓名们[0] !== name;
      }
      return true;
    }
    return false;
  };

  const 记录 = [];
  for (const rec of (data.daily || [])) {
    if (!rec) continue;
    const 入住日 = String(rec.日期 || '').slice(0, 10);
    if (!入住日) continue;
    const recId = rec.id != null ? Number(rec.id) : null;
    const 态 = recId != null ? (房态按日租id.get(recId) || null) : null;
    const 客人文本 = String(rec.客人 || (态 && 态.客人) || '').trim();
    let 命中 = 匹配记录(客人文本, rec.身份证);
    if (!命中 && 态 && Array.isArray(态.客人们)) {
      命中 = 态.客人们.some(g => g && 匹配记录(g.姓名, g.身份证));
    }
    if (!命中) continue;
    const 是钟点 = rec.房型 === '钟点' || !!(态 && (态.房型 === '钟点' || Number(态.时长小时) > 0));
    const 天数 = 是钟点 ? 1 : Math.max(1, Number(rec.入住天数) || 1);
    const 离店日 = 加天(入住日, 天数) || 入住日;
    const 备注 = 态 ? String(态.备注 || '') : '';
    const 渠道 = 提取渠道(rec.房号 || '', 入住日, 客人文本, 备注, {
      渠道: (态 && 态.渠道) || rec.渠道 || '',
      预订id: 态 ? 态.预订id : null,
      金额: Number(rec.金额) || 0,
      是钟点
    });
    记录.push({
      id: recId,
      日期: 入住日,
      离店日,
      房号: String(rec.房号 || ''),
      房型: 是钟点 ? '钟点' : '全天',
      天数,
      时长小时: 态 ? (Number(态.时长小时) || 0) : 0,
      金额: 舍入(Number(rec.金额) || 0),
      客人: 客人文本,
      状态: 态 ? (态.状态 === '在住' ? '在住' : '刚退房') : '已退房',
      渠道,
      备注,
      退房时间: 态 ? String(态.退房时间 || '') : ''
    });
  }
  // 补齐 0 元未入账的在住 / 脏房记录
  for (const 态 of (data.日租房态 || [])) {
    if (!态 || (态.状态 !== '在住' && 态.状态 !== '脏房') || 态.日租id != null || !态.入住日) continue;
    const 入住日 = String(态.入住日).slice(0, 10);
    if (!入住日) continue;
    let 命中 = 匹配记录(态.客人, 态.身份证);
    if (!命中 && Array.isArray(态.客人们)) {
      命中 = 态.客人们.some(g => g && 匹配记录(g.姓名, g.身份证));
    }
    if (!命中) continue;
    const 是钟点 = 态.房型 === '钟点' || Number(态.时长小时) > 0;
    const 天数 = 是钟点 ? 1 : Math.max(1, Number(态.天数) || 1);
    const 离店日 = 加天(入住日, 天数) || 入住日;
    const 备注 = String(态.备注 || '');
    const 渠道 = 提取渠道(态.房号 || '', 入住日, 态.客人 || '', 备注, {
      渠道: 态.渠道 || '',
      预订id: 态.预订id ?? null,
      金额: 0,
      是钟点
    });
    记录.push({
      id: null,
      日期: 入住日,
      离店日,
      房号: String(态.房号 || ''),
      房型: 是钟点 ? '钟点' : '全天',
      天数,
      时长小时: Number(态.时长小时) || 0,
      金额: 0,
      客人: String(态.客人 || '').trim(),
      状态: 态.状态 === '在住' ? '在住' : '刚退房',
      渠道,
      备注,
      退房时间: String(态.退房时间 || '')
    });
  }

  记录.sort((a, b) => b.日期.localeCompare(a.日期) || (Number(b.id) || 0) - (Number(a.id) || 0));
  const 钟点次数 = 记录.filter(x => x.房型 === '钟点').length;
  const 全日次数 = 记录.length - 钟点次数;
  const 总晚数 = 记录.filter(x => x.房型 !== '钟点').reduce((s, x) => s + (Number(x.天数) || 1), 0);
  const 累计消费 = 舍入(记录.reduce((s, x) => s + (Number(x.金额) || 0), 0));
  const 房计数 = new Map();
  for (const x of 记录) {
    if (x.房号) 房计数.set(x.房号, (房计数.get(x.房号) || 0) + 1);
  }
  let 常住房号 = '';
  let 最高次 = 1;
  for (const [房, 次] of 房计数.entries()) {
    if (次 > 最高次) { 最高次 = 次; 常住房号 = 房; }
  }
  const 首次入住 = 记录.length ? 记录[记录.length - 1].日期 : '';
  const 最近入住 = 记录.length ? 记录[0].日期 : '';
  res.json({
    姓名: name || (记录[0] ? 记录[0].客人 : ''),
    总次数: 记录.length,
    全日次数,
    钟点次数,
    总晚数,
    累计消费,
    常住房号,
    首次入住,
    最近入住,
    记录
  });
});

// 房间档案列表 = 房源清单（全部房号）合并其「在租」档案；空置房源返回空字段 + 房源id
app.get('/api/rooms', (req, res) => {
  const data = 读数据();
  const 列表 = data.房源.map(源 => {
    const 在租 = data.rooms.find(r => r.房号 === 源.房号);
    if (在租) {
      // 附带预缴摘要：前端用 预缴笔数 判断要不要显示绿色「预缴」按钮，用余额显示「还剩几个月」
      const 概 = 预缴概况(data, 在租);
      return { ...在租, 预缴笔数: 概.笔数, 预缴余额: 概.余额, 预缴余额房租: 概.余额房租, 预缴余额管理费: 概.余额管理费, 预缴剩余月数: 概.剩余月数房租 };
    }
    return { id: 源.id, 房源id: 源.id, 房号: 源.房号, 月租金: '', 管理费: '', 押金: '', 房卡押金: '', 水表底度: '', 电表底度: '', 水费单价: '', 电费单价: '', 分月单价: [], 租客姓名: '', 电话: '', 随从人员: [], 入住日: '', 到期日: '', 备注: '', 预缴笔数: 0, 预缴余额: 0 };
  });
  res.json(按房号排序(列表));
});
function 规范化随从人员(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map(p => ({
      姓名: String(p?.姓名 || '').trim(),
      电话: String(p?.电话 || '').trim(),
      身份证: String(p?.身份证 || '').trim()
    }))
    .filter(p => p.姓名 || p.电话 || p.身份证);
}
function 规范化分月单价(list) {
  if (!Array.isArray(list)) return { 列表: [], 错误: '' };
  const 结果 = [];
  for (const item of list) {
    const 水空 = item?.水费单价 === undefined || item?.水费单价 === '' || item?.水费单价 === null;
    const 电空 = item?.电费单价 === undefined || item?.电费单价 === '' || item?.电费单价 === null;
    if (水空 && 电空) continue;
    const 起 = Number(item?.起始月), 止 = Number(item?.结束月);
    if (!Number.isInteger(起) || 起 < 1 || 起 > 12 || !Number.isInteger(止) || 止 < 1 || 止 > 12) {
      return { 列表: [], 错误: '按月单价的起始月和结束月必须是 1~12 的整数' };
    }
    const 项 = { 起始月: 起, 结束月: 止, 水费单价: '', 电费单价: '' };
    if (!水空) {
      const n = Number(item.水费单价);
      if (!Number.isFinite(n) || n < 0 || n > 1e8) return { 列表: [], 错误: '按月水费单价必须是有效的非负数字' };
      项.水费单价 = 舍入(n);
    }
    if (!电空) {
      const n = Number(item.电费单价);
      if (!Number.isFinite(n) || n < 0 || n > 1e8) return { 列表: [], 错误: '按月电费单价必须是有效的非负数字' };
      项.电费单价 = 舍入(n);
    }
    结果.push(项);
  }
  return { 列表: 结果, 错误: '' };
}
function 规范化房间数值字段(目标) {
  const 数值键 = ['月租金', '管理费', '押金', '房卡押金', '待补押金', '待补房卡押金', '水费单价', '电费单价', '水表底度', '电表底度'];
  for (const k of 数值键) {
    if (目标[k] === undefined || 目标[k] === '' || 目标[k] === null) continue;
    const n = Number(目标[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1e8) return `${k}必须是有效的非负数字`;
    目标[k] = 舍入(n);
  }
  return '';
}
const 允许房间字段 = new Set([
  '租客姓名', '电话', '身份证', '月租金', '管理费', '押金', '房卡押金',
  '待补押金', '待补房卡押金', '押金收款日期', '押金不计入入住月',
  '水费单价', '电费单价', '水表底度', '电表底度',
  '入住日', '到期日', '备注', '随从人员', '分月单价',
]);
function 挑出房间白名单(body, { 允许房号 = false, 允许换入日 = false } = {}) {
  const out = {};
  for (const k of Object.keys(body || {})) {
    if (允许房间字段.has(k) || (允许房号 && k === '房号') || (允许换入日 && k === '换入日')) {
      out[k] = body[k];
    }
  }
  return out;
}
app.post('/api/rooms', (req, res) => {
  const data = 读数据();
  const 房号 = req.body.房号;
  if (!房号 || !data.房源.some(h => h.房号 === 房号)) return res.status(400).json({ 错误: `房号「${房号}」不在房源清单里，请先在「设置 → 房源信息」添加` });
  if (data.rooms.some(r => r.房号 === 房号)) return res.status(400).json({ 错误: `房号「${房号}」已在租` });
  const 档案id = req.body.档案id;
  const 房 = { ...挑出房间白名单(req.body, { 允许房号: true }), id: 新id(data.rooms), 价格历史: [] };   // 字段白名单 + 服务端 id 放最后
  for (const 日键 of ['入住日', '到期日', '押金收款日期']) {
    if (房[日键]) {
      const 日检 = 校验日期(房[日键]);
      if (!日检.ok) return res.status(400).json({ 错误: `${日键}：${日检.错误}` });
      房[日键] = 日检.值;
    }
  }
  const 数值错 = 规范化房间数值字段(房);
  if (数值错) return res.status(400).json({ 错误: 数值错 });
  房.随从人员 = 规范化随从人员(房.随从人员);
  const 月价检 = 规范化分月单价(房.分月单价);
  if (月价检.错误) return res.status(400).json({ 错误: 月价检.错误 });
  房.分月单价 = 月价检.列表;

  let 附件新增;
  try { 附件新增 = 认领附件(req.body.附件); } catch (e) { return res.status(400).json({ 错误: e.message }); }
  房.附件 = [];
  // 预缴金不再存在房间上，改成一条「预缴记录」，便于以后多次续交和查明细。
  // 月份优先用表单填的「哪个月交的」（补录以前交的钱要靠它），没填才回退到入住月
  const 入住月 = 房.入住日 ? String(房.入住日).slice(0, 7) : (data.settings.当前月份 || 当前月份());
  let 预缴月 = 入住月;
  if (req.body.预缴月份) {
    const 预检 = 校验年月(req.body.预缴月份);
    if (!预检.ok) return res.status(400).json({ 错误: `预缴月份：${预检.错误}` });
    预缴月 = 预检.值;
  }
  const 预缴检 = (req.body.预缴金 !== undefined && req.body.预缴金 !== null && req.body.预缴金 !== '')
    ? 解析有限金额(req.body.预缴金, { 允许负: false, 允许零: true, 字段: '预缴金' })
    : { ok: true, 值: 0 };
  if (!预缴检.ok) return res.status(400).json({ 错误: 预缴检.错误 });
  const 管预检 = (req.body.管理费预缴金 !== undefined && req.body.管理费预缴金 !== null && req.body.管理费预缴金 !== '')
    ? 解析有限金额(req.body.管理费预缴金, { 允许负: false, 允许零: true, 字段: '管理费预缴金' })
    : { ok: true, 值: 0 };
  if (!管预检.ok) return res.status(400).json({ 错误: 管预检.错误 });
  const 预缴房租额 = 预缴检.值;
  const 预缴管理额 = 管预检.值;
  const 有预缴 = 预缴房租额 > 0 || 预缴管理额 > 0;
  if (有预缴) {
    if (预缴月 < 入住月) return res.status(400).json({ 错误: `预缴月份 ${预缴月} 早于入住月 ${入住月}，请改成入住当月或之后` });
    if (月份已锁定(data, 预缴月)) return res.status(400).json({ 错误: `预缴月份 ${预缴月} 已锁定，请先在设置里解锁` });
  }
  const 需建初抄 = Boolean(房.入住日 && ((房.水表底度 !== '' && 房.水表底度 != null) || (房.电表底度 !== '' && 房.电表底度 != null)));
  if (需建初抄 && 月份已锁定(data, 房.入住日)) {
    return res.status(400).json({ 错误: `入住日所在月（${String(房.入住日).slice(0, 7)}）已锁定，请先在设置里解锁` });
  }
  记预缴(data, 房号, 预缴月, 预缴房租额, 预缴管理额, '入住时预缴');
  // 若同月已有前任退房并留有当月账单：把前任当月已收剥离到退房记录.退房当月账单，清空 bills 让新租客从零计账
  if (房.入住日) {
    const 同月退 = (data.退房记录 || [])
      .filter(记 => 记.房号 === 房号 && String(记.日期 || '').slice(0, 7) === 入住月 && 记.房间快照)
      .sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')) || (b.id || 0) - (a.id || 0))[0];
    const 旧账 = data.bills.find(b => b.房号 === 房号 && b.月份 === 入住月);
    if (同月退 && 旧账) {
      if (!同月退.退房当月账单) {
        const 退前账 = 生成账单(data, { ...同月退.房间快照, _退房记录id: 同月退.id }, 入住月);
        同月退.退房当月账单 = {
          租客: 同月退.租客 || 同月退.房间快照.租客姓名 || '',
          交租日期: 退前账.交租日期 || '',
          房租: 退前账.房租 || 0, 管理费: 退前账.管理费 || 0,
          水费: 退前账.水费 || 0, 电费: 退前账.电费 || 0,
          新收押金: 退前账.新收押金 || 0, 补收押金: 退前账.补收押金 || 0,
          预缴: 退前账.预缴 || 0, 实收: 退前账.实收 || 0,
          补缴: 退前账.补缴 || 0, 结转: 退前账.结转 || 0,
          应付租金: 退前账.应付租金 ?? 0, 当月状态: 退前账.状态 || '未交'
        };
      }
      data.bills = data.bills.filter(b => b !== 旧账);
    }
  }
  房.附件 = 附件新增;
  const 已有名称 = new Set();
  for (const m of 房.附件) {
    m.名称 = 附件库.生成附件规范名(房, m, 已有名称);
    移动附件(m, '附件/在租');
  }
  data.rooms.push(房);
  if (Array.isArray(data.settings.空置脏房)) data.settings.空置脏房 = data.settings.空置脏房.filter(x => x !== 房号);
  记客人(房.租客姓名, 房.身份证, 房.电话, '', 档案id);   // 月租不带备注（按用户要求）
  for (const p of 房.随从人员) 记客人(p.姓名, p.身份证, p.电话, '');
  // 自动生成初始抄表记录：日期=入住日，读数=水电底度（严格保留 0 度读数）
  if (需建初抄) {
    const 初始水 = (房.水表底度 !== '' && 房.水表底度 != null) ? Number(房.水表底度) : null;
    const 初始电 = (房.电表底度 !== '' && 房.电表底度 != null) ? Number(房.电表底度) : null;
    data.meters.push({ id: 新id(data.meters), 日期: 房.入住日, 房号, 水表: 初始水, 电表: 初始电 });
  }
  记操作日志(data, 当前操作人(), '月租入住', `${房号} (${房.租客姓名 || '—'})`, `月租 ¥${房.月租金 || 0}`);
  写数据(data); res.json(房);
});
app.put('/api/rooms/:id', (req, res) => {
  const data = 读数据(); const i = data.rooms.findIndex(r => r.id == req.params.id);
  if (i < 0) return res.status(404).json({ 错误: '房间不存在' });
  const 档案id = req.body.档案id;
  let 附件新增;
  try { 附件新增 = 认领附件(req.body.附件); } catch (e) { return res.status(400).json({ 错误: e.message }); }
  const 补丁 = 挑出房间白名单(req.body, { 允许房号: false, 允许换入日: true });
  for (const 日键 of ['入住日', '到期日', '押金收款日期', '换入日']) {
    if (补丁[日键]) {
      const 日检 = 校验日期(补丁[日键]);
      if (!日检.ok) return res.status(400).json({ 错误: `${日键}：${日检.错误}` });
      补丁[日键] = 日检.值;
    }
  }
  const 数值错 = 规范化房间数值字段(补丁);
  if (数值错) return res.status(400).json({ 错误: 数值错 });
  if (补丁.随从人员 !== undefined) 补丁.随从人员 = 规范化随从人员(补丁.随从人员);
  if (补丁.分月单价 !== undefined) {
    const 月价检 = 规范化分月单价(补丁.分月单价);
    if (月价检.错误) return res.status(400).json({ 错误: 月价检.错误 });
    补丁.分月单价 = 月价检.列表;
  }
  const 原房 = { ...data.rooms[i] };
  const 该房入住月 = (补丁.入住日 !== undefined ? 补丁.入住日 : 原房.入住日) ? String(补丁.入住日 !== undefined ? 补丁.入住日 : 原房.入住日).slice(0, 7) : '';
  let 追加月 = data.settings.当前月份;
  if (req.body.预缴月份) {
    const 预检 = 校验年月(req.body.预缴月份);
    if (!预检.ok) return res.status(400).json({ 错误: `预缴月份：${预检.错误}` });
    追加月 = 预检.值;
  }
  const 追预检 = (req.body.预缴金 !== undefined && req.body.预缴金 !== null && req.body.预缴金 !== '')
    ? 解析有限金额(req.body.预缴金, { 允许负: false, 允许零: true, 字段: '预缴金' })
    : { ok: true, 值: 0 };
  if (!追预检.ok) return res.status(400).json({ 错误: 追预检.错误 });
  const 追管检 = (req.body.管理费预缴金 !== undefined && req.body.管理费预缴金 !== null && req.body.管理费预缴金 !== '')
    ? 解析有限金额(req.body.管理费预缴金, { 允许负: false, 允许零: true, 字段: '管理费预缴金' })
    : { ok: true, 值: 0 };
  if (!追管检.ok) return res.status(400).json({ 错误: 追管检.错误 });
  const 有追加预缴 = 追预检.值 > 0 || 追管检.值 > 0;
  if (有追加预缴) {
    if (该房入住月 && 追加月 < 该房入住月) return res.status(400).json({ 错误: `预缴月份 ${追加月} 早于入住月 ${该房入住月}，请改成入住当月或之后` });
    if (月份已锁定(data, 追加月)) return res.status(400).json({ 错误: `预缴月份 ${追加月} 已锁定，请先在设置里解锁` });
  }
  data.rooms[i] = { ...data.rooms[i], ...补丁, id: data.rooms[i].id, 房号: 原房.房号 };
  delete data.rooms[i].档案id;
  // 若押金已补齐（新押金比原押金增加并覆盖待补押金，或勾选了「押金已在后续账单补收」且押金 > 0），自动重置待补押金为 0
  const 旧押 = Number(原房.押金) || 0, 新押 = Number(data.rooms[i].押金) || 0, 原待 = Number(原房.待补押金) || 0;
  if (新押 > 旧押 && 原待 > 0) {
    data.rooms[i].待补押金 = Math.max(0, 舍入(原待 - (新押 - 旧押)));
  } else if (data.rooms[i].押金不计入入住月 && 新押 > 0 && Number(data.rooms[i].待补押金) > 0 && Number(data.rooms[i].待补押金) === 新押) {
    data.rooms[i].待补押金 = 0;
  }
  // 价格历史只由服务端维护，不接受前端覆盖；改了价则记录变更（旧价留给往期月份）
  data.rooms[i].价格历史 = 原房.价格历史 || [];
  记录价格变更(data.rooms[i], 原房, data.settings.当前月份);   // 同上：不存进房间档案
  // 编辑时填了预缴金 = 追加一笔预缴（不是覆盖）。月份取表单里的「哪个月交的」，没填才用当前月份。
  记预缴(data, data.rooms[i].房号, 追加月, req.body.预缴金, req.body.管理费预缴金, '编辑时补录');
  delete data.rooms[i].预缴金; delete data.rooms[i].管理费预缴金; delete data.rooms[i].预缴月份;
  for (const m of 附件新增) 移动附件(m, '附件/在租');
  data.rooms[i].附件 = [...(data.rooms[i].附件 || []), ...附件新增];
  // 编辑保存时统一按最新规则（房号_类型_姓名[_序号].扩展名）同步重命名，改姓名或清理旧命名都能自动对齐
  const 已有名称 = new Set();
  for (const a of data.rooms[i].附件) a.名称 = 附件库.生成附件规范名(data.rooms[i], a, 已有名称);
  const 变更字段 = ['租客姓名', '电话', '身份证', '月租金', '管理费', '押金', '房卡押金', '水费单价', '电费单价', '入住日', '到期日', '备注']
    .filter(k => String(原房[k] ?? '') !== String(data.rooms[i][k] ?? ''))
    .map(k => `${k}: ${原房[k] ?? '空'} → ${data.rooms[i][k] ?? '空'}`);
  if (JSON.stringify(原房.随从人员 || []) !== JSON.stringify(data.rooms[i].随从人员 || [])) 变更字段.push(`随从人员 ${(data.rooms[i].随从人员 || []).length} 人`);
  if (JSON.stringify(原房.分月单价 || []) !== JSON.stringify(data.rooms[i].分月单价 || [])) 变更字段.push(`按月单价 ${(data.rooms[i].分月单价 || []).length} 条`);
  if (附件新增.length) 变更字段.push(`新增附件 ${附件新增.length} 条`);
  if ((Number(req.body.预缴金) || 0) > 0 || (Number(req.body.管理费预缴金) || 0) > 0) 变更字段.push(`追加预缴 房租¥${Number(req.body.预缴金) || 0}/管理费¥${Number(req.body.管理费预缴金) || 0}`);
  记操作日志(data, 当前操作人(), '修改房间档案', `${data.rooms[i].房号} (${data.rooms[i].租客姓名 || '—'})`, 变更字段.join('；') || '无字段变化');
  写数据(data);
  记客人(data.rooms[i].租客姓名, data.rooms[i].身份证, data.rooms[i].电话, '', 档案id);   // 编辑时补填的也存档
  for (const p of (data.rooms[i].随从人员 || [])) 记客人(p.姓名, p.身份证, p.电话, '');
  res.json(data.rooms[i]);
});
// 删除：有租客的房间锁定，不能删
app.delete('/api/rooms/:id', (req, res) => {
  const data = 读数据(); const 房 = data.rooms.find(r => r.id == req.params.id);
  if (!房) return res.status(404).json({ 错误: '房间不存在' });
  if (租客存在(房)) return res.status(400).json({ 错误: '该房有租客，请先退房或换房' });
  data.rooms = data.rooms.filter(r => r.id != req.params.id);
  记操作日志(data, 当前操作人(), '删除房间档案', 房.房号, '');
  写数据(data); res.json({ ok: true });
});

// 房源信息：楼里全部房号清单（设置页维护）
app.get('/api/houses', (req, res) => res.json(按房号排序(读数据().房源)));
app.post('/api/houses', (req, res) => {
  const data = 读数据(); const 房号 = String(req.body.房号 || '').trim();
  if (!房号) return res.status(400).json({ 错误: '请填房号' });
  if (!/^[\u4e00-\u9fa5A-Za-z0-9_-]{1,20}$/.test(房号)) {
    return res.status(400).json({ 错误: '房号仅允许中文、字母、数字、下划线或连字符（1~20 位）' });
  }
  if (data.房源.some(h => h.房号 === 房号)) return res.status(400).json({ 错误: `房号「${房号}」已存在` });
  const 允许房型 = ['月租', '日租', '自住房'];
  const 房源 = { id: 新id(data.房源), 房号, 房型: 允许房型.includes(req.body.房型) ? req.body.房型 : '月租' };
  data.房源.push(房源);
  记操作日志(data, 当前操作人(), '新增房源', 房号, `房型:${房源.房型}`);
  写数据(data); res.json(房源);
});
// 修改房源（如切换房型月租/日租/自住房）
app.put('/api/houses/:id', (req, res) => {
  const data = 读数据(); const i = data.房源.findIndex(h => h.id == req.params.id);
  if (i < 0) return res.status(404).json({ 错误: '房源不存在' });
  const 旧房型 = data.房源[i].房型 || '月租';
  const 允许房型 = ['月租', '日租', '自住房'];
  if (req.body.房型 !== undefined && 允许房型.includes(req.body.房型)) data.房源[i].房型 = req.body.房型;
  if (req.body.备注 !== undefined) data.房源[i].备注 = String(req.body.备注 || '');
  const 新房型 = data.房源[i].房型 || '月租';
  记操作日志(data, 当前操作人(), '修改房源', data.房源[i].房号, 旧房型 !== 新房型 ? `房型: ${旧房型} → ${新房型}` : `房型:${新房型}`);
  写数据(data); res.json(data.房源[i]);
});
app.delete('/api/houses/:id', (req, res) => {
  const data = 读数据(); const 源 = data.房源.find(h => h.id == req.params.id);
  if (!源) return res.status(404).json({ 错误: '房源不存在' });
  if (data.rooms.some(r => r.房号 === 源.房号)) return res.status(400).json({ 错误: `房号「${源.房号}」正在出租，请先退房` });
  data.房源 = data.房源.filter(h => h.id != req.params.id);
  记操作日志(data, 当前操作人(), '删除房源', 源.房号, '');
  写数据(data); res.json({ ok: true });
});

// ============ 预缴 API ============
// 写一笔预缴（房租 / 管理费各一条）。金额 <= 0 或留空就跳过，返回新增了几条
function 记预缴(data, 房号, 月份, 房租额, 管理费额, 备注) {
  if (!Array.isArray(data.预缴记录)) data.预缴记录 = [];
  const 月 = String(月份 || data.settings.当前月份 || 当前月份()).slice(0, 7);
  let 条数 = 0;
  for (const [值, 类型] of [[房租额, '房租'], [管理费额, '管理费']]) {
    const 额 = Number(值) || 0;
    if (额 <= 0) continue;
    data.预缴记录.push({ id: 新id(data.预缴记录), 房号, 月份: 月, 类型, 金额: 舍入(额), 备注: 备注 || '', 录入时间: new Date().toISOString() });
    条数 += 1;
  }
  return 条数;
}
// 某房的预缴明细 + 余额 + 还能抵几个月
app.get('/api/prepay', (req, res) => {
  const data = 读数据();
  const 房号 = String(req.query.房号 || '').trim();
  const 房 = data.rooms.find(r => r.房号 === 房号);
  if (!房) return res.status(404).json({ 错误: '房间不存在或当前未出租' });
  res.json(预缴概况(data, 房));
});
// 追加一笔预缴
app.post('/api/prepay', (req, res) => {
  const data = 读数据();
  const 房号 = String(req.body.房号 || '').trim();
  const 房 = data.rooms.find(r => r.房号 === 房号);
  if (!房) return res.status(404).json({ 错误: '房间不存在或当前未出租' });
  const 验 = 解析有限金额(req.body.金额, { 允许负: false, 允许零: false, 字段: '预缴金额' });
  if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
  const 金额 = 验.值;
  const 类型 = req.body.类型 === '管理费' ? '管理费' : '房租';
  const 月检 = 校验年月(req.body.月份 || data.settings.当前月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `预缴起抵月（${月份}）已锁定，如需修改请先在设置里解锁` });
  // 早于入住月的预缴算不进当前租客，直接挡掉，免得录进去却看不到效果
  const 起始 = 预缴起始月(data, 房);
  if (月份 < 起始) return res.status(400).json({ 错误: `预缴月份不能早于入住月 ${起始}` });
  const 备注 = String(req.body.备注 || '');
  记预缴(data, 房号, 月份, 类型 === '房租' ? 金额 : 0, 类型 === '管理费' ? 金额 : 0, 备注);
  记操作日志(data, 当前操作人(), '新增预缴', `${房号} (${月份})`, `${类型} ¥${金额}${备注 ? ` · ${备注}` : ''}`);
  写数据(data);
  res.json(预缴概况(data, 房));
});
// 删除一笔录错的预缴
app.delete('/api/prepay/:id', (req, res) => {
  const data = 读数据();
  const 条 = data.预缴记录.find(p => p.id == req.params.id);
  if (!条) return res.status(404).json({ 错误: '预缴记录不存在' });
  if (月份已锁定(data, 条.月份)) return res.status(400).json({ 错误: `该笔预缴的起抵月（${String(条.月份).slice(0, 7)}）已锁定，如需修改请先在设置里解锁` });
  移入回收站(data, {
    类型: '预缴',
    标题: `${条.房号} ${条.类型 || '房租'}预缴`,
    摘要: `${条.月份} · ¥${条.金额 || 0}${条.备注 ? ' · ' + 条.备注 : ''}`,
    月份: String(条.月份 || '').slice(0, 7),
    原数据: 条,
  });
  data.预缴记录 = data.预缴记录.filter(p => p.id != req.params.id);
  记操作日志(data, 当前操作人(), '删除预缴', `${条.房号} (${条.月份})`, `${条.类型 || '房租'} ¥${条.金额 || 0}`);
  写数据(data);
  const 房 = data.rooms.find(r => r.房号 === 条.房号);
  res.json(房 ? 预缴概况(data, 房) : { ok: true, 房号: 条.房号, 明细: [], 余额: 0 });
});

// ============ 附件 & 退房归档 ============
// 附件与归档都加密保存，需要先解锁备份密钥（或配置 BACKUP_KEY）。未解锁只影响附件与归档，不影响其它业务。
function 确保目录(p) { fs.mkdirSync(p, { recursive: true }); }
function 确保密钥校验文件(密钥) {
  if (!密钥 || fs.existsSync(密钥校验文件)) return;
  确保目录(附件根目录);
  const 包 = 附件库.生成密钥校验包(密钥);
  const 临时 = 密钥校验文件 + '.tmp';
  fs.writeFileSync(临时, JSON.stringify(包, null, 2), 'utf8');
  fs.renameSync(临时, 密钥校验文件);
}
function 校验密钥一致性(密钥) {
  if (!fs.existsSync(密钥校验文件)) return true;
  try {
    const 包 = JSON.parse(fs.readFileSync(密钥校验文件, 'utf8'));
    return 附件库.验证密钥校验包(包, 密钥);
  } catch (e) {
    return false;
  }
}
function 未解锁HTML页(标题) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${附件库.转义HTML(标题)}</title>
<style>body{font-family:"Microsoft YaHei",system-ui,sans-serif;margin:0;padding:48px 20px;background:#f7f5f0;color:#1d1b18;text-align:center}.卡{max-width:440px;margin:0 auto;background:#fff;border:1px solid #e3ddd0;border-radius:12px;padding:28px 24px}h1{font-size:18px;margin:0 0 10px}p{font-size:14px;color:#6b655c;line-height:1.6;margin:0 0 18px}button{padding:8px 18px;border:none;border-radius:8px;background:#8a6a2e;color:#fff;font-size:14px;cursor:pointer}</style>
</head><body><div class="卡"><h1>${附件库.转义HTML(标题)}</h1><p>请先回到租房管家「设置 → 数据备份」中解锁备份密钥，解锁后再重新打开即可查看。</p><button onclick="window.close()">关闭页面</button></div></body></html>`;
}
function 需要备份密钥(res, req, 浏览器友好 = false) {
  if (读自动备份密钥()) return true;
  if (浏览器友好 && req && /text\/html/i.test(String(req.headers.accept || ''))) {
    res.status(400).setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(未解锁HTML页('请先解锁备份密钥'));
    return false;
  }
  res.status(400).json({ 错误: '请先解锁备份密钥（附件和退房归档需要加密保存，解锁后即可使用）', 需解锁: true });
  return false;
}
function 附件绝对路径(相对) {
  const 安全 = 附件库.安全相对路径(相对);
  return 安全 ? path.join(数据目录, 安全) : null;
}
// 待上传（未保存到房间）的附件超过 24 小时自动清理，避免表单取消后残留
function 清理待上传附件() {
  try {
    if (!fs.existsSync(附件待上传目录)) return;
    const 截止 = Date.now() - 24 * 3600 * 1000;
    for (const f of fs.readdirSync(附件待上传目录)) {
      const p = path.join(附件待上传目录, f);
      if (fs.statSync(p).mtimeMs < 截止) fs.rmSync(p, { force: true });
    }
  } catch (e) { /* 清理失败不影响业务 */ }
}
// 把附件文件从当前位置挪到目标目录（如 附件/在租、归档/xxx/附件），并更新元数据里的路径
function 移动附件(meta, 目标相对目录) {
  const 旧 = 附件绝对路径(meta.路径);
  const 新相对 = `${目标相对目录}/${meta.pid}.enc`;
  const 新 = 附件绝对路径(新相对);
  if (!新) throw new Error('附件路径不合法');
  if (旧 && 旧 !== 新 && fs.existsSync(旧)) { 确保目录(path.dirname(新)); fs.renameSync(旧, 新); }
  meta.路径 = 新相对;
  return meta;
}
// 把前端传来的待上传附件（只认编号）转成房间上的附件元数据；文件校验存在才通过
function 认领附件(列表) {
  const 结果 = [];
  for (const a of (Array.isArray(列表) ? 列表 : [])) {
    const pid = String((a && a.pid) || '');
    if (!附件库.合法附件ID.test(pid)) throw new Error('附件编号不合法，请重新上传');
    if (!fs.existsSync(path.join(附件待上传目录, `${pid}.enc`))) throw new Error('附件已失效，请重新上传');
    结果.push({
      pid,
      类型: 附件库.允许类型.includes(a.类型) ? a.类型 : '其他',
      名称: 附件库.清理文件名(a.名称),
      大小: Number(a.大小) || 0,
      路径: `附件/待上传/${pid}.enc`,
      上传时间: new Date().toISOString(),
    });
  }
  return 结果;
}
function 查找附件(data, pid) {
  for (const r of (data.rooms || [])) for (const a of (r.附件 || [])) if (a.pid === pid) return a;
  for (const c of (data.退房记录 || [])) for (const a of (c.附件 || [])) if (a.pid === pid) return a;
  return null;
}
function 附件保留年限(data) { return Number(data.settings && data.settings.附件保留年限) || 3; }
function 下月(月) {
  let [y, m] = String(月).split('-').map(Number);
  m += 1; if (m > 12) { y += 1; m = 1; }
  return `${y}-${补零(m)}`;
}
// 匹配锁定月快照里的账单：先房号+租客精确匹配，找不到再兜底取同房号非空置账单（多条时取交租日最接近入住日号者）
function 匹配快照账单(快照账单列表, 房) {
  const 列表 = Array.isArray(快照账单列表) ? 快照账单列表 : [];
  const 精确 = 列表.find(b => b.房号 === 房.房号 && b.租客 === 房.租客姓名);
  if (精确) return 精确;
  const 候选 = 列表.filter(b => b.房号 === 房.房号 && b.状态 !== '未出租' && b.租客);
  if (候选.length === 0) return null;
  if (候选.length === 1) return 候选[0];
  const 入住日号 = Number(String(房.入住日 || '').slice(8, 10)) || 0;
  if (!入住日号) return 候选[0];
  return 候选.slice().sort((a, b) => Math.abs((Number(a.交租日) || 0) - 入住日号) - Math.abs((Number(b.交租日) || 0) - 入住日号))[0];
}
// 组装一段租期的档案：房间快照、退房记录、逐月账单（已锁定月用快照，未锁定月现算）
function 组装档案(data, 房, 记录) {
  const 月账单 = [];
  const 入住日合法 = /^\d{4}-\d{2}-\d{2}$/.test(String(房.入住日 || ''));
  const 退房日合法 = /^\d{4}-\d{2}-\d{2}$/.test(String(记录.日期 || ''));
  let 逐月账单缺失 = false;
  if (!入住日合法) {
    逐月账单缺失 = true;
  } else {
    const 起 = String(房.入住日).slice(0, 7);
    const 止 = 退房日合法 ? String(记录.日期).slice(0, 7) : String(今天()).slice(0, 7);
    let 步 = 0;
    for (let m = 起; m <= 止 && 步 < 240; m = 下月(m), 步 += 1) {
      try {
        if (月份已锁定(data, m)) {
          const 快照 = (data.月度快照 || []).find(k => k.月份 === m);
          const 账 = 匹配快照账单(快照 && 快照.账单, 房);
          if (账) 月账单.push({ ...账, 月份: m });
        } else {
          const 账 = 生成账单(data, { ...房, _退房记录id: 记录.id }, m);
          if (账 && 账.状态 !== '未出租' && 账.状态 !== '已退房' && (账.可计算 || 账.实收 > 0 || 账.补缴 > 0)) 月账单.push({ ...账, 月份: m });
        }
      } catch (e) { 记系统错误('归档逐月账单', e, 'archive'); }
    }
  }
  return {
    版本: 1,
    房号: 房.房号,
    租客: 记录.租客,
    电话: 记录.电话,
    身份证: 记录.身份证,
    入住日: 房.入住日 || '',
    退房日期: 记录.日期,
    逐月账单缺失,
    房间快照: JSON.parse(JSON.stringify(房)),
    退房记录: JSON.parse(JSON.stringify(记录)),
    月账单,
    附件: (记录.附件 || []).map(a => ({ ...a })),
  };
}
// 写入一个归档文件夹：按 归档/房号/租客_入住日至退房日 存放；有附件才创建 附件/ 子目录
// 若传入有效的 覆盖相对目录 且目录已存在，则原位覆写 档案.enc 与 快照.enc，不产生 _2 新目录
function 写入归档(记录, 档案, 覆盖相对目录 = '') {
  let 名 = '';
  let 目录 = '';
  const 可覆盖 = 覆盖相对目录 && 附件库.安全相对路径(`归档/${覆盖相对目录}`);
  if (可覆盖) {
    const 候选 = 附件绝对路径(`归档/${覆盖相对目录}`);
    if (候选 && fs.existsSync(候选)) {
      名 = 覆盖相对目录;
      目录 = 候选;
    }
  }
  if (!名) {
    const 房号目 = 附件库.归档房号目录(档案.房号);
    const 房号路径 = path.join(归档根目录, 房号目);
    确保目录(房号路径);
    const 已有 = new Set(fs.readdirSync(房号路径));
    const 租期目 = 附件库.归档目录名(档案.房号, 档案.入住日, 档案.退房日期, 已有, 档案.租客);
    名 = `${房号目}/${租期目}`;
    目录 = path.join(房号路径, 租期目);
    确保目录(目录);
  }
  if (Array.isArray(档案.附件) && 档案.附件.length > 0) {
    确保目录(path.join(目录, '附件'));
    for (const a of 档案.附件) {
      const 目标相对 = `归档/${名}/附件/${a.pid}.enc`;
      if (a.路径 !== 目标相对) 移动附件(a, `归档/${名}/附件`);
    }
  }
  记录.附件 = (档案.附件 || []).map(a => ({ ...a }));
  记录.归档目录 = 名;
  档案.归档目录 = 名;
  档案.保留至 = 记录.保留至 || '';
  const 北京此刻 = 北京();
  档案.生成时间 = `${北京日期()} ${补零(北京此刻.getUTCHours())}:${补零(北京此刻.getUTCMinutes())}`;
  档案.退房记录 = JSON.parse(JSON.stringify(记录));
  const 密钥 = 读自动备份密钥();
  确保密钥校验文件(密钥);
  fs.writeFileSync(path.join(目录, '档案.enc'), 附件库.加密字节(Buffer.from(JSON.stringify(档案), 'utf8'), 密钥));
  fs.writeFileSync(path.join(目录, '快照.enc'), 附件库.加密字节(Buffer.from(附件库.生成快照HTML(档案), 'utf8'), 密钥));
  return 名;
}
function 删除归档目录(归档相对名) {
  if (!归档相对名) return;
  const 目标 = 附件绝对路径(`归档/${归档相对名}`);
  if (!目标) return;
  fs.rmSync(目标, { recursive: true, force: true });
  // 如果房号父目录已空，一并清理，避免残留空文件夹
  const 父 = path.dirname(目标);
  if (父 !== 归档根目录 && 父.startsWith(归档根目录 + path.sep) && fs.existsSync(父)) {
    try { if (fs.readdirSync(父).length === 0) fs.rmdirSync(父); } catch (e) {}
  }
}
// 解锁备份密钥后，把之前因未解锁而排队的退房归档补上
function 处理待归档(data) {
  if (!读自动备份密钥() || !Array.isArray(data.待归档) || data.待归档.length === 0) return 0;
  let 完成 = 0;
  const 剩余 = [];
  for (const 项 of data.待归档) {
    const 记录 = (data.退房记录 || []).find(r => r.id == 项.记录id);
    if (!记录) continue;
    try {
      写入归档(记录, 项.档案);
      记录.归档状态 = '已归档';
      完成 += 1;
    } catch (e) { 记系统错误('补归档', e, 'archive'); 剩余.push(项); }
  }
  data.待归档 = 剩余;
  return 完成;
}
// 备份时显式收集：密钥校验.json、附件/在租/、归档/（排除 附件/待上传/ 里的未保存临时文件）
function 收集附件文件() {
  const 结果 = {};
  const 走 = 目录 => {
    if (!fs.existsSync(目录)) return;
    for (const f of fs.readdirSync(目录, { withFileTypes: true })) {
      const p = path.join(目录, f.name);
      if (f.isDirectory()) 走(p);
      else if (f.isFile()) {
        const 相对 = path.relative(数据目录, p).split(path.sep).join('/');
        结果[相对] = fs.readFileSync(p).toString('base64');
      }
    }
  };
  if (fs.existsSync(密钥校验文件)) 结果['附件/密钥校验.json'] = fs.readFileSync(密钥校验文件).toString('base64');
  走(附件在租目录);
  走(归档根目录);
  return 结果;
}
function 统计附件大小() {
  let 总字节 = 0, 文件数 = 0;
  const 走 = 目录 => {
    if (!fs.existsSync(目录)) return;
    for (const f of fs.readdirSync(目录, { withFileTypes: true })) {
      const p = path.join(目录, f.name);
      if (f.isDirectory()) 走(p);
      else if (f.isFile()) { 总字节 += fs.statSync(p).size; 文件数 += 1; }
    }
  };
  走(附件在租目录);
  走(归档根目录);
  return { 总字节, 文件数 };
}
// 镜像还原附件与归档：仅在备份包含「文件」字段时调用，先在临时 staging 目录写齐再与正式目录原子互换，避免写盘中途异常导致丢档
function 还原附件文件(文件表) {
  const 暂存根 = path.join(数据目录, `.restore-stage-${process.pid}-${Date.now()}`);
  const 旧在租 = path.join(数据目录, `.restore-old-active-${process.pid}-${Date.now()}`);
  const 旧归档 = path.join(数据目录, `.restore-old-archive-${process.pid}-${Date.now()}`);
  const 移动还原 = (源, 目标) => {
    if (fs.existsSync(源)) fs.renameSync(源, 目标);
  };
  let 已换在租 = false;
  let 已换归档 = false;
  try {
    确保目录(暂存根);
    for (const [相对, b64] of Object.entries(文件表 || {})) {
      const 安全 = 附件库.安全相对路径(相对);
      if (!安全 || typeof b64 !== 'string') continue;
      const p = path.join(暂存根, 安全);
      if (!p.startsWith(暂存根 + path.sep)) continue;
      确保目录(path.dirname(p));
      fs.writeFileSync(p, Buffer.from(b64, 'base64'));
    }
    const 暂在租 = path.join(暂存根, '附件', '在租');
    const 暂归档 = path.join(暂存根, '归档');
    const 暂校验 = path.join(暂存根, '附件', '密钥校验.json');
    移动还原(附件在租目录, 旧在租);
    已换在租 = true;
    if (fs.existsSync(暂在租)) {
      确保目录(path.dirname(附件在租目录));
      fs.renameSync(暂在租, 附件在租目录);
    }
    移动还原(归档根目录, 旧归档);
    已换归档 = true;
    if (fs.existsSync(暂归档)) {
      确保目录(path.dirname(归档根目录));
      fs.renameSync(暂归档, 归档根目录);
    }
    if (fs.existsSync(暂校验)) {
      确保目录(附件根目录);
      fs.copyFileSync(暂校验, path.join(附件根目录, '密钥校验.json'));
    }
    fs.rmSync(旧在租, { recursive: true, force: true });
    fs.rmSync(旧归档, { recursive: true, force: true });
  } catch (e) {
    if (已换在租) {
      try { fs.rmSync(附件在租目录, { recursive: true, force: true }); } catch {}
      try { 移动还原(旧在租, 附件在租目录); } catch {}
    }
    if (已换归档) {
      try { fs.rmSync(归档根目录, { recursive: true, force: true }); } catch {}
      try { 移动还原(旧归档, 归档根目录); } catch {}
    }
    throw e;
  } finally {
    try { fs.rmSync(暂存根, { recursive: true, force: true }); } catch {}
  }
}

// 附件与归档磁盘占用统计（供导出备份弹窗提示）
app.get('/api/attachments/stats', (req, res) => {
  res.json(统计附件大小());
});
// 附件：上传（先放待上传区，保存房间时再认领）
app.post('/api/attachments', express.raw({ type: 'application/octet-stream', limit: '6mb' }), (req, res) => {
  if (!需要备份密钥(res, req)) return;
  const 类型 = String(req.query.类型 || '其他');
  const 校验 = 附件库.校验附件(类型, req.body);
  if (校验.错误) return res.status(400).json({ 错误: 校验.错误 });
  确保目录(附件待上传目录);
  const 密钥 = 读自动备份密钥();
  确保密钥校验文件(密钥);
  const pid = crypto.randomBytes(16).toString('hex');
  const 包 = 附件库.加密字节(req.body, 密钥);
  fs.writeFileSync(path.join(附件待上传目录, `${pid}.enc`), 包);
  清理待上传附件();
  res.json({ pid, 类型, 名称: 附件库.清理文件名(req.query.名称), 大小: req.body.length });
});
// 取消表单时删除还没保存的待上传附件（只会删待上传区的文件）
app.delete('/api/attachments/:pid', (req, res) => {
  if (!附件库.合法附件ID.test(req.params.pid)) return res.status(400).json({ 错误: '附件编号不合法' });
  fs.rmSync(path.join(附件待上传目录, `${req.params.pid}.enc`), { force: true });
  res.json({ ok: true });
});
// 查看附件：解密后按真实文件类型返回
app.get('/api/attachments/:pid', (req, res) => {
  if (!附件库.合法附件ID.test(req.params.pid)) return res.status(400).json({ 错误: '附件编号不合法' });
  if (!需要备份密钥(res, req, true)) return;
  const data = 读数据();
  const 元 = 查找附件(data, req.params.pid);
  if (!元) return res.status(404).json({ 错误: '附件不存在' });
  const 文件 = 附件绝对路径(元.路径);
  if (!文件 || !fs.existsSync(文件)) return res.status(404).json({ 错误: '附件文件丢失' });
  try {
    const 明文 = 附件库.解密字节(fs.readFileSync(文件), 读自动备份密钥());
    const 识别 = 附件库.识别文件(明文);
    const 下载 = req.query.download === '1' || req.query.download === 'true';
    res.setHeader('Content-Type', 识别 ? 识别.类型 : 'application/octet-stream');
    res.setHeader('Content-Disposition', `${下载 ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(元.名称 || 'attachment')}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(明文);
  } catch (e) {
    res.status(500).json({ 错误: '附件解密失败，请确认备份密钥是否正确' });
  }
});
// 删除某个在租房间上的附件（文件与引用一起删）
app.delete('/api/rooms/:id/attachments/:pid', (req, res) => {
  const data = 读数据();
  const 房 = data.rooms.find(r => r.id == req.params.id);
  if (!房) return res.status(404).json({ 错误: '房间不存在' });
  const 条 = (房.附件 || []).find(a => a.pid === req.params.pid);
  if (!条) return res.status(404).json({ 错误: '附件不存在' });
  房.附件 = 房.附件.filter(a => a.pid !== req.params.pid);
  const 文件 = 附件绝对路径(条.路径);
  记操作日志(data, 当前操作人(), '删除附件', 房.房号, `${条.类型}：${条.名称}`);
  写数据(data);
  if (文件) fs.rmSync(文件, { force: true });
  res.json({ ok: true, 附件: 房.附件 });
});
// 退租快照（解密后的 HTML；同时支持 query ?dir= 与路径参数，兼容两层 房号/租期 目录）
function 返回退租快照(req, res, 名) {
  if (!需要备份密钥(res, req, true)) return;
  const 目录名 = String(名 || '');
  const data = 读数据();
  const 记录 = (data.退房记录 || []).find(r => r.归档目录 === 目录名);
  if (!记录) return res.status(404).json({ 错误: '归档不存在' });
  const 文件 = 附件绝对路径(`归档/${记录.归档目录}/快照.enc`);
  const 档案文件 = 附件绝对路径(`归档/${记录.归档目录}/档案.enc`);
  if (!文件 || !fs.existsSync(文件)) return res.status(404).json({ 错误: '快照文件丢失' });
  try {
    let html;
    if (档案文件 && fs.existsSync(档案文件)) {
      const 档案 = JSON.parse(附件库.解密字节(fs.readFileSync(档案文件), 读自动备份密钥()).toString('utf8'));
      // 兼容旧版归档漏掉「无姓名房间入住月」的情况：若归档缺入住月，从历史快照/记录补全展示
      const 起月 = /^\d{4}-\d{2}-\d{2}$/.test(String(档案.入住日 || '')) ? String(档案.入住日).slice(0, 7) : '';
      if (起月 && Array.isArray(档案.月账单) && !档案.月账单.some(b => b.月份 === 起月) && 档案.房间快照) {
        const 补档 = 组装档案(data, 档案.房间快照, 记录);
        if (补档.月账单 && 补档.月账单.length > 档案.月账单.length) 档案.月账单 = 补档.月账单;
      }
      if (档案 && 档案.退房记录 && typeof 档案.退房记录 === 'object') {
        for (const k of ['倒补已结清', '倒补处理方式', '倒补实收', '倒补核收月份', '倒补平账月份', '倒补处理日期']) {
          if (记录[k] !== undefined) 档案.退房记录[k] = 记录[k];
          else delete 档案.退房记录[k];
        }
      }
      html = 附件库.生成快照HTML(档案);
    } else {
      html = 附件库.解密字节(fs.readFileSync(文件), 读自动备份密钥()).toString('utf8');
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(html);
  } catch (e) {
    res.status(500).json({ 错误: '快照解密失败，请确认备份密钥是否正确' });
  }
}
app.get('/api/archives/snapshot', (req, res) => 返回退租快照(req, res, req.query.dir));
app.get('/api/archives/:dir/snapshot', (req, res) => 返回退租快照(req, res, req.params.dir));

// 解析前端传入的退房未结账单拆解明细，并校验字段类型与净额一致性
function 解析欠款对冲明细(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, 错误: '欠款对冲明细格式无效' };
  }
  const 金额键 = ['上月结转', '本期房租', '本期管理费', '原账单损耗', '其它补扣', '已收抵扣', '多收转留存'];
  const 明细 = {};
  for (const k of 金额键) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') { 明细[k] = 0; continue; }
    const 验 = 解析有限金额(v, { 允许负: k === '其它补扣', 允许零: true, 字段: k });
    if (!验.ok) return { ok: false, 错误: 验.错误 };
    明细[k] = 验.值;
  }
  for (const k of ['本月已抄水底', '本月已抄电底']) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') { 明细[k] = null; continue; }
    const 验 = 解析有限金额(v, { 允许负: k === '其它补扣', 允许零: true, 字段: k });
    if (!验.ok) return { ok: false, 错误: 验.错误 };
    明细[k] = 验.值;
  }
  const 来源 = String(raw.起度来源 || '').trim();
  if (!['上月底度', '本月底度', '最近抄表', ''].includes(来源)) {
    return { ok: false, 错误: '欠款对冲明细起度来源无效' };
  }
  明细.起度来源 = 来源;
  明细.其它说明 = raw.其它说明 !== undefined ? String(raw.其它说明 || '').trim().slice(0, 1000) : '';
  if (raw.房租含管理费) 明细.房租含管理费 = true;
  if (raw.其它补扣项 !== undefined && raw.其它补扣项 !== null) {
    if (!Array.isArray(raw.其它补扣项)) return { ok: false, 错误: '其它补扣项格式无效' };
    if (raw.其它补扣项.length > 50) return { ok: false, 错误: '其它补扣项最多支持 50 条' };
    const 项列表 = [];
    for (const item of raw.其它补扣项) {
      if (!item || typeof item !== 'object') return { ok: false, 错误: '其它补扣项条目格式无效' };
      const 说明 = String(item.说明 || '').trim().slice(0, 500);
      const v = item.金额;
      let 额 = 0;
      if (v !== undefined && v !== null && v !== '') {
        const 验 = 解析有限金额(v, { 允许负: true, 允许零: true, 字段: '其它补扣项金额' });
        if (!验.ok) return { ok: false, 错误: 验.错误 };
        额 = 验.值;
      }
      if (说明 || 额 !== 0) 项列表.push({ 说明, 金额: 额 });
    }
    if (项列表.length) {
      const 项合 = 舍入(项列表.reduce((s, x) => s + x.金额, 0));
      if (Math.abs(项合 - 明细.其它补扣) > 0.01) {
        return { ok: false, 错误: '其它补扣项明细与其它补扣合计不一致' };
      }
      明细.其它补扣项 = 项列表;
    }
  }
  const 净欠 = 舍入((明细.上月结转 + 明细.本期房租 + 明细.本期管理费 + 明细.原账单损耗 + 明细.其它补扣) - 明细.已收抵扣);
  const 预期对冲 = Math.max(0, 净欠);
  const 预期多收 = 净欠 < 0 ? 舍入(-净欠) : 0;
  if (Math.abs(明细.多收转留存 - 预期多收) > 0.01) {
    return { ok: false, 错误: '多收转留存金额与未结账单明细不一致' };
  }
  return { ok: true, 明细, 预期对冲, 预期多收 };
}

function 构造退房预览数据(data, 房, 退房日期) {
  const 月份 = 退房日期.slice(0, 7);
  const 账 = 生成账单(data, 房, 月份);
  const 水价 = 账.水费单价 ?? 房水价(data, 房, 月份);
  const 电价 = 账.电费单价 ?? 房电价(data, 房, 月份);
  const 预缴 = 预缴概况(data, 房);
  const 当月价 = 房价格(房, 月份);
  const 已交齐 = 账.状态 === '已核收';

  const 有数值 = v => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v));
  const 留空或数 = v => (v === undefined || v === null || v === '') ? '' : Number(v);
  let 默认起水 = '';
  let 默认起电 = '';
  let 起度来源 = '最近抄表';

  if (有数值(账.本月水底) && 有数值(账.本月电底) && !账.当月新租) {
    if (已交齐) {
      默认起水 = Number(账.本月水底);
      默认起电 = Number(账.本月电底);
      起度来源 = '本月底度';
    } else {
      默认起水 = 有数值(账.上月水底) ? Number(账.上月水底) : 留空或数(房.水表底度);
      默认起电 = 有数值(账.上月电底) ? Number(账.上月电底) : 留空或数(房.电表底度);
      起度来源 = '上月底度';
    }
  } else {
    const 起住月 = 推断本房起住月(data, 房);
    const 近抄 = (data.meters || [])
      .filter(m => m.房号 === 房.房号 && String(m.日期 || '') <= 退房日期 && (!起住月 || String(m.日期 || '') >=起住月 + '-01'))
      .sort((a, b) => String(a.日期 || '').localeCompare(String(b.日期 || '')) || (Number(a.id) || 0) - (Number(b.id) || 0));
    const 末条 = 近抄[近抄.length - 1];
    默认起水 = 末条 && 有数值(末条.水表) ? Number(末条.水表) : 留空或数(房.水表底度);
    默认起电 = 末条 && 有数值(末条.电表) ? Number(末条.电表) : 留空或数(房.电表底度);
    起度来源 = '最近抄表';
  }

  const 入住月_p = 房.入住日 ? String(房.入住日).slice(0, 7) : '';
  const 已交押总_p = 舍入((Number(房.押金) || 0) + (Number(房.房卡押金) || 0));
  const 待补总_p = 舍入((Number(房.待补押金) || 0) + (Number(房.待补房卡押金) || 0));
  const 入住快照_p = 入住月_p ? (data.月度快照 || []).find(k => k.月份 === 入住月_p) : null;
  const 入住行_p = 入住快照_p && Array.isArray(入住快照_p.账单) ? 入住快照_p.账单.find(x => x.房号 === 房.房号) : null;
  const 本任补收_p = (data.bills || []).filter(x => x.房号 === 房.房号 && x.月份 && (!入住月_p || x.月份 >= 入住月_p)).reduce((s, x) => s + Math.max(0, Number(x.补收押金) || 0), 0);
  const 押金未入入住月告警 = Boolean(房.押金不计入入住月 && 已交押总_p > 0 && 待补总_p <= 0 && 本任补收_p <= 0 && (!入住行_p || (Number(入住行_p.新收押金) || 0) <= 0));

  const 预缴详情 = 算预缴详情(data, 房, data.settings.当前月份 || 月份);

  return {
    房号: 房.房号,
    租客姓名: 房.租客姓名 || '',
    电话: 房.电话 || '',
    身份证: 房.身份证 || '',
    入住日: 房.入住日 || '',
    退房日期,
    月份,
    月份已锁定: 月份已锁定(data, 退房日期),
    已交押金: Math.max(0, 舍入(Number(房.押金) || 0)),
    已交房卡押金: Math.max(0, 舍入(Number(房.房卡押金) || 0)),
    待补押金: Math.max(0, 舍入(Number(房.待补押金) || 0)),
    待补房卡押金: Math.max(0, 舍入(Number(房.待补房卡押金) || 0)),
    押金未入入住月告警,
    预缴房: Boolean(预缴 && 预缴.笔数 > 0),
    预缴留存: Math.max(0, 舍入(Number(预缴 && 预缴.余额) || 0)),
    预缴详情,
    水价,
    电价,
    默认起水,
    默认起电,
    起度来源,
    账单: {
      状态: 账.状态,
      已交齐,
      可计算: Boolean(账.可计算),
      当月新租: Boolean(账.当月新租),
      交租日期: 账.交租日期 || '',
      交租日: 账.交租日 || null,
      上月水底: 账.上月水底 ?? null,
      本月水底: 账.本月水底 ?? null,
      上月电底: 账.上月电底 ?? null,
      本月电底: 账.本月电底 ?? null,
      水费: Number(账.水费) || 0,
      电费: Number(账.电费) || 0,
      房租: Number(账.房租) || 0,
      管理费: Number(账.管理费) || 0,
      合同月租金: Math.max(0, 舍入(Number(当月价.月租金) || 0)),
      合同管理费: Math.max(0, 舍入(Number(当月价.管理费) || 0)),
      房租已预缴: Boolean(账.房租已预缴),
      管理费已预缴: Boolean(账.管理费已预缴),
      房间损耗: Number(账.房间损耗) || 0,
      损耗说明: 账.损耗说明 || '',
      结转: Number(账.结转) || 0,
      已收非押金: 舍入((Number(账.实收) || 0) + (Number(账.补缴) || 0)),
      欠款: Number(账.欠款) || 0,
    },
  };
}

function 校验并算退房单(data, 房, body) {
  const { 日期, 上月水底, 上月电底, 退房水底, 退房电底, 退房卫生费, 房间损耗, 损耗说明, 退押金, 退房卡押金, 留存金额, 留存说明, 电话, 身份证, 备注, 欠款对冲, 欠款对冲明细 } = body || {};
  const 退日检 = 校验日期(日期 || 今天());
  if (!退日检.ok) return { ok: false, 错误: `退房日期：${退日检.错误}` };
  const 退房日期 = 退日检.值;
  if (月份已锁定(data, 退房日期)) return { ok: false, 错误: '该退房日期所在月已锁定，如需修改请先在设置里解锁' };
  for (const [k, v] of [['上月水底', 上月水底], ['上月电底', 上月电底], ['退房水底', 退房水底], ['退房电底', 退房电底]]) {
    if (v === undefined || v === null || v === '') continue;
    const 验 = 解析有限金额(v, { 允许负: false, 允许零: true, 字段: k });
    if (!验.ok) return { ok: false, 错误: 验.错误 };
  }
  const 保零 = v => (v !== undefined && v !== null && v !== '') ? Number(v) : '';
  // 押金/房卡押金：仅按实际已交金额参与退还/抵扣（待补押金未收，退房不退也不计欠）
  const 押金额 = (退押金 === false) ? 0 : (Number(房.押金) || 0);
  const 房卡押金额 = (退房卡押金 === false) ? 0 : (Number(房.房卡押金) || 0);
  const 待补押金 = Math.max(0, 舍入(Number(房.待补押金) || 0));
  const 待补房卡押金 = Math.max(0, 舍入(Number(房.待补房卡押金) || 0));
  const 留存 = Number(留存金额) || 0;
  if (!Number.isFinite(留存) || 留存 < 0) return { ok: false, 错误: '留存金额不能为负数或无效数字' };
  // 欠款对冲：优先按前端传入的拆解明细校验，未传明细且未传对冲额时兼容旧版自动按账单欠款对冲
  const 月份 = 退房日期.slice(0, 7);
  let 对冲明细 = null;
  let 对冲 = 0;
  if (欠款对冲明细 !== undefined && 欠款对冲明细 !== null) {
    const 拆检 = 解析欠款对冲明细(欠款对冲明细);
    if (!拆检.ok) return { ok: false, 错误: 拆检.错误 };
    对冲明细 = 拆检.明细;
    if (欠款对冲 !== '' && 欠款对冲 != null) {
      const 冲检 = 解析有限金额(欠款对冲, { 允许负: false, 允许零: true, 字段: '欠款对冲' });
      if (!冲检.ok) return { ok: false, 错误: 冲检.错误 };
      if (Math.abs(冲检.值 - 拆检.预期对冲) > 0.01) {
        return { ok: false, 错误: '欠款对冲金额与明细合计不一致' };
      }
      对冲 = 冲检.值;
    } else {
      对冲 = 拆检.预期对冲;
    }
  } else {
    let 默认对冲 = 0;
    try { const 预览 = 生成账单(data, 房, 月份); 默认对冲 = Math.max(0, Number(预览 && 预览.欠款) || 0); } catch (e) { 默认对冲 = 0; }
    对冲 = 默认对冲;
    if (欠款对冲 !== '' && 欠款对冲 != null) {
      const 冲检 = 解析有限金额(欠款对冲, { 允许负: false, 允许零: true, 字段: '欠款对冲' });
      if (!冲检.ok) return { ok: false, 错误: 冲检.错误 };
      对冲 = 冲检.值;
    }
  }
  // 退房水电结算：按退房月份取历史单价（避免跨调价月补录退房误用新价）
  const 水价 = 房水价(data, 房, 月份), 电价 = 房电价(data, 房, 月份);
  const 用水量 = 舍入(Math.max(0, (Number(退房水底) || 0) - (Number(上月水底) || 0)));
  const 用电量 = 舍入(Math.max(0, (Number(退房电底) || 0) - (Number(上月电底) || 0)));
  const 水费 = 舍入(用水量 * 水价), 电费 = 舍入(用电量 * 电价), 水电总额 = 舍入(水费 + 电费);
  const 卫生费 = Number(退房卫生费) || 0, 损耗 = Number(房间损耗) || 0;
  if (!Number.isFinite(卫生费) || 卫生费 < 0 || !Number.isFinite(损耗) || 损耗 < 0) {
    return { ok: false, 错误: '退房卫生费和房间损耗不能为负数' };
  }
  // 退还金额 = 押金 + 房卡押金 + 留存金额 − 水电费 − 卫生费 − 损耗费 − 欠款对冲。
  // 半值远离零取整：实际退钱是整数元，取整后流水、结算单、支出统计三处一致，且负数 .5 朝远离零方向舍入。
  const 退入金额 = 取整元(押金额 + 房卡押金额 + 留存 - 水电总额 - 卫生费 - 损耗 - 对冲);
  const 清洗留存说明 = 留存说明 !== undefined && 留存说明 !== null ? String(留存说明 || '').trim().slice(0, 500) : '';
  return {
    ok: true,
    退房日期,
    月份,
    对冲,
    退入金额,
    记录字段: {
      日期: 退房日期,
      房号: 房.房号,
      租客: 房.租客姓名 || '',
      电话: 电话 || 房.电话 || '',
      身份证: 身份证 || 房.身份证 || '',
      押金: 押金额,
      房卡押金: 房卡押金额,
      ...(待补押金 > 0 || 待补房卡押金 > 0 ? { 未交押金快照: { 押金: 待补押金, 房卡押金: 待补房卡押金 } } : {}),
      上月水底: 保零(上月水底), 上月电底: 保零(上月电底), 退房水底: 保零(退房水底), 退房电底: 保零(退房电底),
      水费单价: 水价, 电费单价: 电价, 用水量, 用电量, 水费, 电费, 水电总额,
      退房卫生费: 卫生费, 房间损耗: 损耗, 损耗说明: 损耗说明 || '',
      留存金额: 留存, ...(清洗留存说明 ? { 留存说明: 清洗留存说明 } : {}),
      欠款对冲: 对冲, 欠款对冲月份: 月份, ...(对冲明细 ? { 欠款对冲明细: 对冲明细 } : {}),
      退入金额, 备注: 备注 || '',
    },
  };
}

// 退房预览（只读）：返回押金/未交押金、按交齐状态自动选定的水电起度及当月未结账单拆解数据
app.get('/api/checkout/preview', (req, res) => {
  const data = 读数据();
  const 房号 = String(req.query.房号 || '').trim();
  if (!房号) return res.status(400).json({ 错误: '请提供房号' });
  const 退日检 = 校验日期(req.query.日期 || 今天());
  if (!退日检.ok) return res.status(400).json({ 错误: `退房日期：${退日检.错误}` });
  const 房 = data.rooms.find(r => r.房号 === 房号);
  if (!房) return res.status(404).json({ 错误: '房间不存在' });
  res.json(构造退房预览数据(data, 房, 退日检.值));
});

// 退房：记录退房信息 + 清空房间租客
app.post('/api/checkout', (req, res) => {
  const data = 读数据();
  const 房号 = req.body.房号;
  const 房 = data.rooms.find(r => r.房号 === 房号);
  if (!房) return res.status(404).json({ 错误: '房间不存在' });
  const 算 = 校验并算退房单(data, 房, req.body);
  if (!算.ok) return res.status(400).json({ 错误: 算.错误 });
  const { 月份, 对冲, 退入金额, 记录字段 } = 算;
  const 记录 = {
    id: 新id(data.退房记录),
    ...记录字段,
    房间快照: 房
  };
  data.退房记录.push(记录);
  // 标记本任全部未作废预缴记录（含未来月份续交预缴）已随退房作废，避免同月或后续新租客继承白嫖免租（撤销退房时会还原）
  const 入住月 = 房.入住日 ? String(房.入住日).slice(0, 7) : '';
  for (const p of (data.预缴记录 || [])) {
    if (p.房号 === 房号 && !p.已退房作废 && (!入住月 || String(p.月份) >= 入住月)) {
      p.已退房作废 = 记录.id;
    }
  }
  // 退房即结清：清零前记录原值（供 3 天内撤销退房时原样恢复，防欠款永久丢失）
  {
    const 退房账 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
    const 下月 = 加月(月份, 1);
    const 下月账 = data.bills.find(b => b.房号 === 房号 && b.月份 === 下月);
    const 原转下月 = (退房账 && (Number(退房账.转下月) || 0) > 0) ? Number(退房账.转下月) : 0;
    const 原下月结转 = (下月账 && (Number(下月账.结转) || 0) > 0 && !(Number(下月账.实收) > 0) && !(Number(下月账.补缴) > 0)) ? Number(下月账.结转) : 0;
    if (原转下月 > 0 || 原下月结转 > 0) {
      记录.清零前结转 = { 月份, 转下月: 原转下月, 下月, 下月结转: 原下月结转 };
    }
    if (原转下月 > 0) 退房账.转下月 = 0;
    if (原下月结转 > 0) 下月账.结转 = 0;
  }
  // 只有实退 > 0 才补支出流水（退房退还）；≤ 0 说明没实际退钱，不进支出列表、也不存流水 id
  if (退入金额 > 0) {
    const 流水 = { id: 新id(data.transactions), 日期: 记录.日期, 事项: `${房号}退房退还`, 金额: 退入金额 };
    data.transactions.push(流水);
    记录.流水id = 流水.id;
  }
  // 退房前固化该房历史账单的交租日覆盖，避免后续新租客入住后历史月解锁重算串号
  固化房交租日(data, 房, 月份);
  // 退房后从 rooms 移除该房，房号留在房源表 → 自动变空置
  记录.附件 = (房.附件 || []).map(a => ({ ...a }));
  记录.保留至 = 附件库.加年(记录.日期, 附件保留年限(data));
  const 档案 = 组装档案(data, 房, 记录);
  if (读自动备份密钥()) { 写入归档(记录, 档案); 记录.归档状态 = '已归档'; }
  else { 记录.归档状态 = '待归档'; data.待归档 = [...(data.待归档 || []), { 记录id: 记录.id, 档案 }]; }
  data.rooms = data.rooms.filter(r => r.房号 !== 房号);
  if (!data.settings) data.settings = {};
  if (!Array.isArray(data.settings.空置脏房)) data.settings.空置脏房 = [];
  if (!data.settings.空置脏房.includes(房号)) data.settings.空置脏房.push(房号);
  记操作日志(data, 当前操作人(), '月租退房', `${房号} (${记录.租客 || '—'})`, `退房日期:${记录.日期}，欠款对冲 ¥${对冲}，实退 ¥${退入金额}`);
  写数据(data);
  res.json(记录);
});
// ============ 北京时间（全局时间基准） ============
// 固定 UTC+8，不看服务器时区：机器时区设错了也照样按北京时间算账。
// 做法是把时间戳加 8 小时，再用 getUTC* 读——读出来的就是北京的年月日时分。
function 北京(时刻) { const d = 时刻 ? new Date(时刻) : new Date(); return new Date(d.getTime() + 8 * 3600 * 1000); }
function 补零(n) { return String(n).padStart(2, '0'); }
function 北京日期(时刻) { const b = 北京(时刻); return `${b.getUTCFullYear()}-${补零(b.getUTCMonth() + 1)}-${补零(b.getUTCDate())}`; }
function 今天() { return 北京日期(); }
// 某日期距今天多少天（今天=0，昨天=1，前天=2…）。统一基于北京时间 UTC+8，不随服务器时区偏移
function 距今天数(日期) {
  const [y, m, d] = String(日期).slice(0, 10).split('-').map(Number);
  const 目标 = Date.UTC(y, m - 1, d);
  const b = 北京();
  const 今天零点 = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  return Math.round((今天零点 - 目标) / 86400000);
}

// 换房：把租客移到新房
// 划转待补押金（含房卡押金）：从指定月份的实收/补缴中划出金额记入该月「新收押金」列（一减一加，月租总收一分不变），同时更新房间押金/房卡押金并扣减待补
app.post('/api/rooms/apply-deposit', (req, res) => {
  const data = 读数据();
  const { 房号, 金额, 押金金额, 房卡金额, 月份 } = req.body;
  const 房 = data.rooms.find(r => r.房号 === 房号);
  if (!房) return res.status(404).json({ 错误: '房间不存在' });
  const 月检 = 规范查询年月(月份 || data.settings.当前月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 目标月 = 月检.值;
  if (月份已锁定(data, 目标月)) return res.status(400).json({ 错误: `${目标月} 已锁定，请先在设置里解锁该月后再划转押金` });
  const 划押 = Math.max(0, 舍入(Number(押金金额 !== undefined ? 押金金额 : 金额) || 0));
  const 划卡 = Math.max(0, 舍入(Number(房卡金额) || 0));
  const 划总 = 舍入(划押 + 划卡);
  if (!(划总 > 0)) return res.status(400).json({ 错误: '划转金额必须大于 0' });
  let 账 = data.bills.find(b => b.房号 === 房号 && b.月份 === 目标月);
  if (!账) { 账 = { id: 新id(data.bills), 房号, 月份: 目标月, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', 补缴: 0, 结转: 0, 转下月: 0, ...((data.settings && 目标月 === data.settings.当前月份 && !月份已锁定(data, 目标月)) ? { 已发送: false } : {}) }; data.bills.push(账); }
  const 可划 = 舍入((Number(账.实收) || 0) + (Number(账.补缴) || 0));
  if (Math.round(划总 * 100) > Math.round(可划 * 100)) return res.status(400).json({ 错误: `${目标月} 该房已收仅 ¥${可划}，不足以划出 ¥${划总} 到新收押金` });
  const 扣实收 = Math.min(Number(账.实收) || 0, 划总);
  const 扣补缴 = 舍入(划总 - 扣实收);
  账.实收 = 舍入((Number(账.实收) || 0) - 扣实收);
  if (扣补缴 > 0) {
    账.补缴 = 舍入((Number(账.补缴) || 0) - 扣补缴);
    账.补缴明细 = [...(Array.isArray(账.补缴明细) ? 账.补缴明细 : []), { 日期: 北京日期(), 金额: -扣补缴, 来源: '划转至新收押金' }];
  }
  账.补收押金 = 舍入((Number(账.补收押金) || 0) + 划总);
  const 旧拆 = 账.补收押金项 || { 押金: 0, 房卡: 0, 扣实收: 0, 扣补缴: 0 };
  账.补收押金项 = {
    押金: 舍入((Number(旧拆.押金) || 0) + 划押),
    房卡: 舍入((Number(旧拆.房卡) || 0) + 划卡),
    扣实收: 舍入((Number(旧拆.扣实收) || 0) + 扣实收),
    扣补缴: 舍入((Number(旧拆.扣补缴) || 0) + 扣补缴),
  };
  记财务(账, '划转新收押金', 划总);
  const 旧押 = 舍入(Number(房.押金) || 0), 旧卡 = 舍入(Number(房.房卡押金) || 0);
  const 旧待押 = Math.max(0, 舍入(Number(房.待补押金) || 0)), 旧待卡 = Math.max(0, 舍入(Number(房.待补房卡押金) || 0));
  房.押金 = 舍入(旧押 + 划押);
  房.房卡押金 = 舍入(旧卡 + 划卡);
  房.待补押金 = Math.max(0, 舍入(旧待押 - 划押));
  房.待补房卡押金 = Math.max(0, 舍入(旧待卡 - 划卡));
  // 仅当入住时未交任何押金（旧押===0 && 旧卡===0）时才置标记，避免覆盖已有首笔押金的房间
  if (旧押 === 0 && 旧卡 === 0) 房.押金不计入入住月 = true;
  记操作日志(data, 当前操作人(), '划转补交押金', `${房号} (${目标月})`, `划入押金 ¥${划押} + 房卡 ¥${划卡} 到 ${目标月} 新收押金；房间押金 ¥${旧押}→¥${房.押金}，房卡 ¥${旧卡}→¥${房.房卡押金}`);
  写数据(data);
  res.json({ ok: true, 房号, 月份: 目标月, 押金: 房.押金, 房卡押金: 房.房卡押金, 待补押金: 房.待补押金, 待补房卡押金: 房.待补房卡押金, 补收押金: 账.补收押金 });
});
// 撤销划转补交押金：把指定月份已划入「新收押金」的金额原路退回该月实收/补缴，并恢复房间待补押金，方便输错重划
app.post('/api/rooms/revert-deposit', (req, res) => {
  const data = 读数据();
  const { 房号, 月份 } = req.body;
  const 房 = data.rooms.find(r => r.房号 === 房号);
  if (!房) return res.status(404).json({ 错误: '房间不存在' });
  const 月检 = 规范查询年月(月份 || data.settings.当前月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 目标月 = 月检.值;
  if (月份已锁定(data, 目标月)) return res.status(400).json({ 错误: `${目标月} 已锁定，请先在设置里解锁该月后再撤销押金划转` });
  const 账 = data.bills.find(b => b.房号 === 房号 && b.月份 === 目标月);
  const 补总 = 舍入(Number(账 && 账.补收押金) || 0);
  if (!账 || !(补总 > 0)) return res.status(400).json({ 错误: `${目标月} 该房没有已划入的补收押金记录` });
  const 拆 = 账.补收押金项 || null;
  const 退实收 = 拆 ? 舍入(Number(拆.扣实收) || 0) : 补总;
  const 退补缴 = 拆 ? 舍入(Number(拆.扣补缴) || 0) : 0;
  let 退押 = 拆 ? 舍入(Number(拆.押金) || 0) : Math.min(补总, 舍入(Number(房.押金) || 0));
  let 退卡 = 拆 ? 舍入(Number(拆.房卡) || 0) : 舍入(Math.max(0, 补总 - 退押));
  const 旧押 = 舍入(Number(房.押金) || 0), 旧卡 = 舍入(Number(房.房卡押金) || 0);
  const 旧待押 = Math.max(0, 舍入(Number(房.待补押金) || 0)), 旧待卡 = Math.max(0, 舍入(Number(房.待补房卡押金) || 0));
  账.实收 = 舍入((Number(账.实收) || 0) + 退实收);
  if (退补缴 > 0) {
    账.补缴 = 舍入((Number(账.补缴) || 0) + 退补缴);
    账.补缴明细 = [...(Array.isArray(账.补缴明细) ? 账.补缴明细 : []), { 日期: 北京日期(), 金额: 退补缴, 来源: '撤销押金划转退回' }];
  }
  delete 账.补收押金;
  delete 账.补收押金项;
  记财务(账, '撤销划转新收押金', -补总);
  房.押金 = Math.max(0, 舍入(旧押 - 退押));
  房.房卡押金 = Math.max(0, 舍入(旧卡 - 退卡));
  房.待补押金 = 舍入(旧待押 + 退押);
  房.待补房卡押金 = 舍入(旧待卡 + 退卡);
  记操作日志(data, 当前操作人(), '撤销划转押金', `${房号} (${目标月})`, `退回 ¥${补总} 至 ${目标月} 实收/补缴；房间押金 ¥${旧押}→¥${房.押金}，房卡 ¥${旧卡}→¥${房.房卡押金}，恢复待补 ¥${房.待补押金}+¥${房.待补房卡押金}`);
  写数据(data);
  res.json({ ok: true, 房号, 月份: 目标月, 退回金额: 补总, 押金: 房.押金, 房卡押金: 房.房卡押金, 待补押金: 房.待补押金, 待补房卡押金: 房.待补房卡押金 });
});
app.post('/api/switch', (req, res) => {
  const data = 读数据();
  const { 原房号, 新房号, 新水底, 新电底 } = req.body;
  const 原房 = data.rooms.find(r => r.房号 === 原房号);
  if (!原房) return res.status(404).json({ 错误: '原房间不存在' });
  const 目标房源 = data.房源.find(h => h.房号 === 新房号);
  if (!目标房源) return res.status(400).json({ 错误: `新房号「${新房号}」不在房源清单里，请先在「设置 → 房源信息」添加` });
  if (目标房源.房型 && 目标房源.房型 !== '月租') return res.status(400).json({ 错误: `新房号「${新房号}」为${目标房源.房型}，只能换入月租房源` });
  // 换房前固化原房历史账单交租日，防后续串号
  固化房交租日(data, 原房, data.settings.当前月份 || '');
  let 新房 = data.rooms.find(r => r.房号 === 新房号);
  if (新房 && 租客存在(新房)) return res.status(400).json({ 错误: `新房 ${新房号} 已有租客` });
  if (!新房) {
    新房 = {
      id: 新id(data.rooms), 房号: 新房号,
      月租金: 原房.月租金, 押金: 原房.押金, 管理费: 原房.管理费, 房卡押金: 原房.房卡押金,
      待补押金: 原房.待补押金 || 0, 待补房卡押金: 原房.待补房卡押金 || 0,
      押金不计入入住月: Boolean(原房.押金不计入入住月),
      水费单价: 原房.水费单价, 电费单价: 原房.电费单价,
      分月单价: Array.isArray(原房.分月单价) ? 原房.分月单价.map(x => ({ ...x })) : [],
      价格历史: Array.isArray(原房.价格历史) ? 原房.价格历史.map(x => ({ ...x })) : [],
      水表底度: '', 电表底度: '', 租客姓名: '', 电话: '', 随从人员: [], 入住日: '', 到期日: '', 备注: '', 附件: []
    };
    data.rooms.push(新房);
  }
  // 记录换房前原房完整档案快照，保障日后解锁历史月份时原房不丢失状态、新房不串用前任历史月
  const 当月 = data.settings.当前月份 || 北京日期().slice(0, 7);
  const 今日 = 北京日期();
  const 换房日期 = String(req.body.换房日 || '').trim() || (今日.startsWith(当月) ? 今日 : `${当月}-01`);
  const 换日检 = 校验日期(换房日期);
  if (!换日检.ok) return res.status(400).json({ 错误: `换房日期：${换日检.错误}` });
  for (const [k, v] of [['新水底', 新水底], ['新电底', 新电底]]) {
    if (v === undefined || v === null || v === '') continue;
    const 验 = 解析有限金额(v, { 允许负: k === '其它补扣', 允许零: true, 字段: k });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
  }
  const 保零读 = v => (v !== undefined && v !== null && v !== '') ? 舍入(Number(v)) : '';
  data.换房记录.push({
    id: 新id(data.换房记录),
    原房号,
    新房号,
    日期: 换日检.值,
    原房间快照: JSON.parse(JSON.stringify(原房)),
  });
  const 换房附件 = (原房.附件 || []).map(a => ({ ...a }));
  const 换房随从 = Array.isArray(原房.随从人员) ? 原房.随从人员.map(x => ({ ...x })) : [];
  const 换房月价 = Array.isArray(原房.分月单价) ? 原房.分月单价.map(x => ({ ...x })) : [];
  Object.assign(新房, { 租客姓名: 原房.租客姓名, 电话: 原房.电话, 身份证: 原房.身份证 || '', 随从人员: 换房随从, 分月单价: 换房月价, 入住日: 原房.入住日, 到期日: 原房.到期日, 换入日: 换日检.值, 换自房号: 原房号, 水表底度: 保零读(新水底), 电表底度: 保零读(新电底), 备注: 原房.备注, 附件: 换房附件 });
  const 新名集 = new Set();
  for (const a of 新房.附件) a.名称 = 附件库.生成附件规范名(新房, a, 新名集);
  // 仅迁移本任租客未作废的预缴记录，避免把前任历史预缴串到新房号
  const 原入住月 = 原房.入住日 ? String(原房.入住日).slice(0, 7) : '';
  for (const p of (data.预缴记录 || [])) {
    if (p.房号 === 原房号 && !p.已退房作废 && (!原入住月 || String(p.月份) >= 原入住月)) p.房号 = 新房号;
  }
  // 当前月若原房已有未锁定账单（含已收部分房租或上月结转），迁到新房号；若新房同月刚有前任退房并留有旧账单，先剥离前任退房当月账单防撞车
  if (当月 && !月份已锁定(data, 当月)) {
    const 同月退新 = (data.退房记录 || [])
      .filter(记 => 记.房号 === 新房号 && String(记.日期 || '').slice(0, 7) === 当月 && 记.房间快照)
      .sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')) || (b.id || 0) - (a.id || 0))[0];
    const 新旧账 = data.bills.find(b => b.房号 === 新房号 && b.月份 === 当月);
    if (同月退新 && 新旧账) {
      if (!同月退新.退房当月账单) {
        const 退前账 = 生成账单(data, { ...同月退新.房间快照, _退房记录id: 同月退新.id }, 当月);
        同月退新.退房当月账单 = {
          租客: 同月退新.租客 || 同月退新.房间快照.租客姓名 || '',
          交租日期: 退前账.交租日期 || '',
          房租: 退前账.房租 || 0, 管理费: 退前账.管理费 || 0,
          水费: 退前账.水费 || 0, 电费: 退前账.电费 || 0,
          新收押金: 退前账.新收押金 || 0, 补收押金: 退前账.补收押金 || 0,
          预缴: 退前账.预缴 || 0, 实收: 退前账.实收 || 0,
          补缴: 退前账.补缴 || 0, 结转: 退前账.结转 || 0,
          应付租金: 退前账.应付租金 ?? 0, 当月状态: 退前账.状态 || '未交'
        };
      }
      data.bills = data.bills.filter(b => b !== 新旧账);
    }
    const 原月账 = data.bills.find(b => b.房号 === 原房号 && b.月份 === 当月);
    const 新月账 = data.bills.find(b => b.房号 === 新房号 && b.月份 === 当月);
    if (原月账 && !新月账) 原月账.房号 = 新房号;
  }
  // 原房换出后从 rooms 移除，同时清理目标房的空置脏房状态并记操作日志
  data.rooms = data.rooms.filter(r => r.房号 !== 原房号);
  if (Array.isArray(data.settings.空置脏房)) data.settings.空置脏房 = data.settings.空置脏房.filter(x => x !== 新房号);
  记操作日志(data, 当前操作人(), '月租换房', `${原房号} → ${新房号} (${原房.租客姓名 || '—'})`, '');
  写数据(data);
  res.json(新房);
});

// 计算某房（或已退房记录快照）截至指定月份的结构化预缴明细摘要（纯只读）
function 算预缴详情(data, 房, 截止月) {
  if (!房) return null;
  const 明细 = 本租客预缴(data, 房)
    .sort((a, b) => String(a.月份).localeCompare(String(b.月份)) || (a.id - b.id));
  if (!明细.length) return null;
  const 目标月 = String(截止月 || (data.settings && data.settings.当前月份) || '');
  const 态 = 算预缴(data, 房, 目标月);
  const 总房租 = 舍入(明细.filter(x => x.类型 !== '管理费').reduce((s, x) => s + (Number(x.金额) || 0), 0));
  const 总管理费 = 舍入(明细.filter(x => x.类型 === '管理费').reduce((s, x) => s + (Number(x.金额) || 0), 0));
  const 总额 = 舍入(总房租 + 总管理费);
  const 余额房租 = Math.max(0, 舍入(Number(态.房租余额) || 0));
  const 余额管理费 = Math.max(0, 舍入(Number(态.管理费余额) || 0));
  const 余额 = 舍入(余额房租 + 余额管理费);
  const 已抵扣 = Math.max(0, 舍入(总额 - 余额));
  const 价 = 房价格(房, 目标月);
  const 月租 = Number(价.月租金 ?? 房.月租金) || 0;
  const 管理费 = Number(价.管理费 ?? 房.管理费) || 0;
  const 单月合 = 舍入(月租 + 管理费);
  const 格式化月 = n => Math.round(n * 10) / 10;
  const 总月数 = 单月合 > 0 ? 格式化月(总额 / 单月合) : 0;
  const 已用月数 = 单月合 > 0 ? 格式化月(已抵扣 / 单月合) : 0;
  const 剩余月数 = 单月合 > 0 ? 格式化月(余额 / 单月合) : (月租 > 0 ? Math.floor(余额房租 / 月租) : 0);
  const 说明 = 单月合 > 0
    ? `共预缴 ¥${总额}，已抵扣 ${已用月数} 个月 ¥${已抵扣}，剩余 ${剩余月数} 个月 ¥${余额}`
    : `共预缴 ¥${总额}，已抵扣 ¥${已抵扣}，剩余 ¥${余额}`;
  return {
    总额, 总房租, 总管理费, 已抵扣, 余额,
    余额房租, 余额管理费,
    总月数, 已用月数, 剩余月数,
    说明,
  };
}

// 退房记录
app.get('/api/checkouts', (req, res) => {
  const data = 读数据();
  const 列表 = data.退房记录
    .slice()
    .sort((a, b) => (b.日期 || '').localeCompare(a.日期 || '') || (b.id - a.id))
    .map(r => {
      if (r && r.房间快照 && Number(r.留存金额) > 0) {
        const 预缴详情 = 算预缴详情(data, { ...r.房间快照, _退房记录id: r.id }, String(r.日期 || '').slice(0, 7));
        if (预缴详情) return { ...r, 预缴详情 };
      }
      return r;
    });
  res.json(列表);
});
// 公共前置校验：确认退房记录是否允许撤销或原位修改
function 校验可改撤退房(data, id, { 拦已结清倒补 = false, 动作名 = '撤销' } = {}) {
  const i = data.退房记录.findIndex(r => r.id == id);
  if (i < 0) return { status: 404, 错误: '退房记录不存在' };
  const 记录 = data.退房记录[i];
  if (月份已锁定(data, 记录.日期)) return { status: 400, 错误: '该退房记录所在月已锁定，如需修改请先在设置里解锁' };
  if (记录.倒补核收月份 && 月份已锁定(data, 记录.倒补核收月份)) {
    return { status: 400, 错误: `该退房记录已将倒补款核收入已锁定月份（${记录.倒补核收月份}），请先在设置里解锁后再${动作名}` };
  }
  if (拦已结清倒补 && 记录.倒补已结清) {
    return { status: 400, 错误: '该退房记录已做过补缴核收/平账处理，请先在退租单上点「撤销处理」后再修改' };
  }
  // 老版本退房没存快照（房间档案随退房一起删了），恢复不出月租金/管理费/入住日，只能人工重建
  if (!记录.房间快照) {
    return { status: 400, 错误: `这条退房记录是旧版本写的，没保存「${记录.房号}」退房前的房间档案（月租金、管理费、入住日等），无法自动${动作名 === '修改' ? '修改' : '恢复成在租'}。请去「房间档案 → 添加租户」手动把 ${记录.房号} 建回来，再删掉这条退房记录。` };
  }
  // 退房超过 3 天不再允许撤销/修改（防止旧账被误动，也避免拿错流水）
  if (记录.日期 && 距今天数(记录.日期) > 3) {
    return { status: 400, 错误: `退房已超过 3 天，不能再${动作名}${动作名 === '撤销' ? `（如需恢复请去「房间档案 → 添加租户」手动重建 ${记录.房号}）` : ''}` };
  }
  if (data.rooms.some(r => r.房号 === 记录.房号)) {
    return { status: 400, 错误: `房号「${记录.房号}」已在租，无法${动作名 === '修改' ? '修改退租单' : '撤销退房'}` };
  }
  return { ok: true, index: i, 记录 };
}

// 构造用于编辑预览/校验的内存拟态数据（绝不修改入参 data）
function 构造退房拟态数据(data, 原记录) {
  const 拟 = JSON.parse(JSON.stringify(data));
  const 房 = JSON.parse(JSON.stringify(原记录.房间快照));
  拟.rooms.push(房);
  for (const p of (拟.预缴记录 || [])) {
    if (p.已退房作废 === 原记录.id) delete p.已退房作废;
  }
  if (原记录.清零前结转) {
    const { 月份: 退月, 转下月: 原转, 下月, 下月结转: 原结 } = 原记录.清零前结转;
    if (原转 > 0 && 退月) {
      const 退房账 = 拟.bills.find(b => b.房号 === 原记录.房号 && b.月份 === 退月);
      if (退房账) 退房账.转下月 = 原转;
    }
    if (原结 > 0 && 下月) {
      const 下月账 = 拟.bills.find(b => b.房号 === 原记录.房号 && b.月份 === 下月);
      if (下月账) 下月账.结转 = 原结;
    }
  }
  return { 拟, 房 };
}

// 修改退租单预览（纯只读）：在内存拟态上还原退房前房间/预缴/结转，返回编辑所需的预览数据与原记录
app.get('/api/checkouts/:id/edit-preview', (req, res) => {
  const data = 读数据();
  const 验 = 校验可改撤退房(data, req.params.id, { 拦已结清倒补: true, 动作名: '修改' });
  if (!验.ok) return res.status(验.status).json({ 错误: 验.错误 });
  const 原记录 = 验.记录;
  const 退日检 = 校验日期(req.query.日期 || 原记录.日期 || 今天());
  if (!退日检.ok) return res.status(400).json({ 错误: `退房日期：${退日检.错误}` });
  const { 拟, 房 } = 构造退房拟态数据(data, 原记录);
  const 预览 = 构造退房预览数据(拟, 房, 退日检.值);
  res.json({ ...预览, 编辑id: 原记录.id, 原记录 });
});

// 原子原位修改退租单：先在内存拟态完成全部校验与重算，再原位替换退房记录、流水与归档快照
app.put('/api/checkouts/:id', (req, res) => {
  const data = 读数据();
  const 验 = 校验可改撤退房(data, req.params.id, { 拦已结清倒补: true, 动作名: '修改' });
  if (!验.ok) return res.status(验.status).json({ 错误: 验.错误 });
  const { index, 记录: 原记录 } = 验;
  const { 拟, 房: 拟房 } = 构造退房拟态数据(data, 原记录);
  const 算 = 校验并算退房单(拟, 拟房, req.body);
  if (!算.ok) return res.status(400).json({ 错误: 算.错误 });

  const { 月份, 对冲, 退入金额, 记录字段 } = 算;
  const 房 = 原记录.房间快照;

  // 1) 先还原旧的清零前结转，再按新月份重新清零并保存新快照
  if (原记录.清零前结转) {
    const { 月份: 旧退月, 转下月: 原转, 下月: 旧下月, 下月结转: 原结 } = 原记录.清零前结转;
    if (原转 > 0 && 旧退月) {
      const 旧退账 = data.bills.find(b => b.房号 === 原记录.房号 && b.月份 === 旧退月);
      if (旧退账) 旧退账.转下月 = 原转;
    }
    if (原结 > 0 && 旧下月) {
      const 旧下账 = data.bills.find(b => b.房号 === 原记录.房号 && b.月份 === 旧下月);
      if (旧下账) 旧下账.结转 = 原结;
    }
  }

  const 新记录 = {
    id: 原记录.id,
    ...记录字段,
    ...(原记录.账务备注 ? { 账务备注: 原记录.账务备注 } : {}),
    房间快照: 房,
  };

  {
    const 退房账 = data.bills.find(b => b.房号 === 新记录.房号 && b.月份 === 月份);
    const 下月名 = 加月(月份, 1);
    const 下月账 = data.bills.find(b => b.房号 === 新记录.房号 && b.月份 === 下月名);
    const 原转下月 = (退房账 && (Number(退房账.转下月) || 0) > 0) ? Number(退房账.转下月) : 0;
    const 原下月结转 = (下月账 && (Number(下月账.结转) || 0) > 0 && !(Number(下月账.实收) > 0) && !(Number(下月账.补缴) > 0)) ? Number(下月账.结转) : 0;
    if (原转下月 > 0 || 原下月结转 > 0) {
      新记录.清零前结转 = { 月份, 转下月: 原转下月, 下月: 下月名, 下月结转: 原下月结转 };
    }
    if (原转下月 > 0) 退房账.转下月 = 0;
    if (原下月结转 > 0) 下月账.结转 = 0;
  }

  // 2) 同步支出流水与 流水id（严格保持 S4/S8 双向 1-to-1）
  if (退入金额 > 0) {
    const 旧流 = 原记录.流水id != null ? data.transactions.find(t => t.id === 原记录.流水id) : null;
    if (旧流) {
      旧流.日期 = 新记录.日期;
      旧流.事项 = `${新记录.房号}退房退还`;
      旧流.金额 = 退入金额;
      新记录.流水id = 旧流.id;
    } else {
      const 流水 = { id: 新id(data.transactions), 日期: 新记录.日期, 事项: `${新记录.房号}退房退还`, 金额: 退入金额 };
      data.transactions.push(流水);
      新记录.流水id = 流水.id;
    }
  } else if (原记录.流水id != null) {
    data.transactions = data.transactions.filter(t => t.id !== 原记录.流水id);
  }

  // 3) 确保本任未作废预缴保持作废标记、固化交租日与脏房状态
  const 入住月 = 房.入住日 ? String(房.入住日).slice(0, 7) : '';
  for (const p of (data.预缴记录 || [])) {
    if (p.房号 === 新记录.房号 && !p.已退房作废 && (!入住月 || String(p.月份) >= 入住月)) {
      p.已退房作废 = 新记录.id;
    }
  }
  固化房交租日(data, 房, 月份);
  if (!data.settings) data.settings = {};
  if (!Array.isArray(data.settings.空置脏房)) data.settings.空置脏房 = [];
  if (!data.settings.空置脏房.includes(新记录.房号)) data.settings.空置脏房.push(新记录.房号);

  // 4) 原位替换记录并更新归档与退租快照
  const 原归档目录 = 原记录.归档目录 || '';
  data.待归档 = (data.待归档 || []).filter(x => x.记录id != 原记录.id);
  data.退房记录[index] = 新记录;

  if (原记录.归档状态 === '已清理') {
    新记录.归档状态 = '已清理';
    新记录.附件 = [];
    新记录.保留至 = 原记录.保留至 || 附件库.加年(新记录.日期, 附件保留年限(data));
  } else {
    新记录.附件 = (原记录.附件 || []).map(a => ({ ...a }));
    新记录.保留至 = 附件库.加年(新记录.日期, 附件保留年限(data));
    const 档案 = 组装档案(data, 房, 新记录);
    if (读自动备份密钥()) {
      if (原归档目录 && 新记录.日期 === 原记录.日期) {
        写入归档(新记录, 档案, 原归档目录);
      } else {
        写入归档(新记录, 档案);
        if (原归档目录 && 新记录.归档目录 !== 原归档目录) 删除归档目录(原归档目录);
      }
      新记录.归档状态 = '已归档';
    } else {
      if (原归档目录) {
        for (const a of 新记录.附件) 移动附件(a, '附件/在租');
        删除归档目录(原归档目录);
        档案.附件 = 新记录.附件.map(a => ({ ...a }));
      }
      新记录.归档状态 = '待归档';
      data.待归档 = [...(data.待归档 || []), { 记录id: 新记录.id, 档案 }];
    }
  }

  记操作日志(
    data, 当前操作人(), '修改退租单', `${新记录.房号} (${新记录.租客 || '—'})`,
    `退房日期:${原记录.日期}→${新记录.日期}，欠款对冲 ¥${原记录.欠款对冲}→¥${对冲}，实退 ¥${原记录.退入金额}→¥${退入金额}`
  );
  写数据(data);
  res.json(新记录);
});

// 撤销退房：恢复房间为在租 + 删退房记录 + 删退还流水。具体路由写在 /:id 之前
app.post('/api/checkouts/undo/:id', (req, res) => {
  const data = 读数据();
  const 验 = 校验可改撤退房(data, req.params.id, { 拦已结清倒补: false, 动作名: '撤销' });
  if (!验.ok) return res.status(验.status).json({ 错误: 验.错误 });
  const 记录 = 验.记录;
  const 原归档目录 = 记录.归档目录 || '';
  const 原附件们 = (记录.附件 || []).map(a => ({ ...a }));
  if (记录.附件) {
    记录.房间快照.附件 = 原归档目录
      ? 原附件们.map(a => ({ ...a, 路径: `附件/在租/${a.pid}.enc` }))
      : 原附件们.map(a => ({ ...a }));
  }
  data.rooms.push(记录.房间快照); // 恢复房间为在租
  if (data.settings && Array.isArray(data.settings.空置脏房)) {
    data.settings.空置脏房 = data.settings.空置脏房.filter(x => x !== 记录.房号);
  }
  // 还原退房时被作废的本任预缴标记与被清零的结转/转下月欠款
  for (const p of (data.预缴记录 || [])) {
    if (p.已退房作废 === 记录.id) delete p.已退房作废;
  }
  if (记录.清零前结转) {
    const { 月份: 退月, 转下月: 原转, 下月, 下月结转: 原结 } = 记录.清零前结转;
    if (原转 > 0 && 退月) {
      const 退房账 = data.bills.find(b => b.房号 === 记录.房号 && b.月份 === 退月);
      if (退房账) 退房账.转下月 = 原转;
    }
    if (原结 > 0 && 下月) {
      const 下月账 = data.bills.find(b => b.房号 === 记录.房号 && b.月份 === 下月);
      if (下月账) 下月账.结转 = 原结;
    }
  }
  if (记录.流水id) data.transactions = data.transactions.filter(t => t.id !== 记录.流水id); // 删退还流水
  data.退房记录 = data.退房记录.filter(r => r.id != req.params.id);
  data.待归档 = (data.待归档 || []).filter(x => x.记录id != req.params.id);
  记操作日志(data, 当前操作人(), '撤销月租退房', `${记录.房号} (${记录.租客 || '—'})`, `原退房日:${记录.日期}`);
  写数据(data);
  if (原归档目录) {
    for (const a of 原附件们) 移动附件(a, '附件/在租');
    删除归档目录(原归档目录);
  }
  res.json({ ok: true, 房号: 记录.房号 });
});
// 退房倒补处理：核收进当月月租实收 / 平账核销（不计实收）
app.post('/api/checkouts/:id/settled', (req, res) => {
  const data = 读数据();
  const 记 = (data.退房记录 || []).find(r => r.id == req.params.id);
  if (!记) return res.status(404).json({ 错误: '退房记录不存在' });
  if (!(Number(记.退入金额) < 0)) return res.status(400).json({ 错误: '该退房记录无需租客补缴' });
  const 体 = req.body && typeof req.body === 'object' ? req.body : {};
  const 方式 = 体.方式 === '核收' ? '核收' : '平账';
  const 月检 = 校验年月(体.月份 || (data.settings && data.settings.当前月份) || String(记.日期 || '').slice(0, 7));
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 目标月 = 月检.值;
  if (月份已锁定(data, 目标月)) {
    return res.status(400).json({ 错误: `归属月份（${目标月}）已锁定，如需入账请先在设置里解锁或核收到当前月份` });
  }
  if (记.倒补核收月份 && 记.倒补核收月份 !== 目标月 && 月份已锁定(data, 记.倒补核收月份)) {
    return res.status(400).json({ 错误: `该笔补缴此前已核收入已锁定月份（${记.倒补核收月份}），请先解锁原月份再变更` });
  }
  const 退月 = 记.日期 ? String(记.日期).slice(0, 7) : '';
  if (退月 && 退月 > 目标月) {
    return res.status(400).json({ 错误: `核收/平账月份（${目标月}）不能早于退房月份（${退月}）` });
  }
  const 备注 = 体.备注 !== undefined ? String(体.备注 || '').trim().slice(0, 500) : '';
  if (方式 === '核收') {
    const 默认应补 = Math.abs(取整元(Number(记.退入金额) || 0));
    let 实收额 = 默认应补;
    if (体.金额 !== undefined && 体.金额 !== null && 体.金额 !== '') {
      const 验 = 解析有限金额(体.金额, { 允许负: false, 允许零: false, 最大值: 1e7, 字段: '核收金额' });
      if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
      实收额 = 验.值;
    }
    记.倒补已结清 = true;
    记.倒补处理方式 = '核收';
    记.倒补实收 = 实收额;
    记.倒补核收月份 = 目标月;
    记.倒补处理日期 = 北京日期();
    delete 记.倒补平账月份;
    if (备注) { 记.倒补备注 = 备注; 记.账务备注 = 备注; 同步退房快照账务备注(data, 记.id, 备注); }
    else delete 记.倒补备注;
    记操作日志(data, 当前操作人(), '核收退房补缴', `${记.房号} (${记.租客 || '—'})`, `退房日:${记.日期}，核收 ¥${实收额} 计入 ${目标月} 月租实收${备注 ? '；备注:' + 备注 : ''}`);
  } else {
    记.倒补已结清 = true;
    记.倒补处理方式 = '平账';
    记.倒补实收 = 0;
    记.倒补平账月份 = 目标月;
    记.倒补处理日期 = 北京日期();
    delete 记.倒补核收月份;
    if (备注) { 记.倒补备注 = 备注; 记.账务备注 = 备注; 同步退房快照账务备注(data, 记.id, 备注); }
    else delete 记.倒补备注;
    记操作日志(data, 当前操作人(), '平账退房补缴', `${记.房号} (${记.租客 || '—'})`, `退房日:${记.日期}，应补 ¥${Math.abs(Number(记.退入金额) || 0)} 平账核销（不计实收）${备注 ? '；备注:' + 备注 : ''}`);
  }
  写数据(data);
  res.json({ ok: true, id: 记.id, 记录: 记 });
});
// 撤销退房倒补处理（核收/平账 → 恢复待补缴，归属月未锁定时可用）
app.post('/api/checkouts/:id/unsettle', (req, res) => {
  const data = 读数据();
  const 记 = (data.退房记录 || []).find(r => r.id == req.params.id);
  if (!记) return res.status(404).json({ 错误: '退房记录不存在' });
  if (!记.倒补已结清) return res.json({ ok: true, id: 记.id, 记录: 记 });
  const 涉月 = String(记.倒补核收月份 || 记.倒补平账月份 || String(记.日期 || '').slice(0, 7)).slice(0, 7);
  if (涉月 && 月份已锁定(data, 涉月)) {
    return res.status(400).json({ 错误: `该笔退房补缴归属月（${涉月}）已锁定，请先在设置里解锁后再撤销` });
  }
  const 原方式 = 记.倒补处理方式 || '已结清';
  const 原额 = Number(记.倒补实收) || 0;
  delete 记.倒补已结清;
  delete 记.倒补处理方式;
  delete 记.倒补实收;
  delete 记.倒补核收月份;
  delete 记.倒补平账月份;
  delete 记.倒补处理日期;
  delete 记.倒补备注;
  记操作日志(data, 当前操作人(), '撤销退房补缴处理', `${记.房号} (${记.租客 || '—'})`, `原状态:${原方式}${原额 > 0 ? ` ¥${原额}` : ''}`);
  写数据(data);
  res.json({ ok: true, id: 记.id, 记录: 记 });
});
// 同步退房记录的内部账务备注到历史快照（不触碰任何金额字段）
function 同步退房快照账务备注(data, 退房id, 净备注) {
  if (!data || !退房id) return;
  for (const 快 of (data.月度快照 || [])) {
    for (const row of (快.账单 || [])) {
      if (Number(row.退房id) === Number(退房id)) row.账务备注 = 净备注;
      if (Array.isArray(row.前任退房)) {
        for (const p of row.前任退房) {
          if (p && Number(p.退房id) === Number(退房id)) p.账务备注 = 净备注;
        }
      }
    }
  }
}
// 退房账务批注：允许对任意退房记录（含已锁定月份）补充/修改内部账务备注，绝不改动金额
app.post('/api/checkouts/:id/note', (req, res) => {
  const data = 读数据();
  const 记 = (data.退房记录 || []).find(r => r.id == req.params.id);
  if (!记) return res.status(404).json({ 错误: '退房记录不存在' });
  const 体 = req.body && typeof req.body === 'object' ? req.body : {};
  const 净备注 = String(体.账务备注 !== undefined ? 体.账务备注 : (体.备注 || '')).trim().slice(0, 500);
  const 旧注 = String(记.账务备注 || '');
  if (净备注) 记.账务备注 = 净备注;
  else delete 记.账务备注;
  同步退房快照账务备注(data, 记.id, 净备注);
  if (旧注 !== 净备注) {
    记操作日志(data, 当前操作人(), '退房账务批注', `${记.房号} (${记.日期 || ''})`, 净备注 ? `备注: ${净备注}` : '清空账务备注');
    写数据(data);
  }
  res.json({ ok: true, id: 记.id, 账务备注: 净备注, 记录: 记 });
});
app.delete('/api/checkouts/:id', (req, res) => {
  const data = 读数据();
  const 记录 = data.退房记录.find(r => r.id == req.params.id);
  if (记录 && 月份已锁定(data, 记录.日期)) return res.status(400).json({ 错误: '该退房记录所在月已锁定，如需修改请先在设置里解锁' });
  if (记录 && 记录.倒补核收月份 && 月份已锁定(data, 记录.倒补核收月份)) {
    return res.status(400).json({ 错误: `该退房记录已将倒补款核收入已锁定月份（${记录.倒补核收月份}），请先在设置里解锁后再删除` });
  }
  const 删归档 = 记录 ? (记录.归档目录 || '') : '';
  const 删附件路径 = 记录 ? (记录.附件 || []).map(a => a.路径).filter(Boolean) : [];
  if (记录) {
    const 可恢复副本 = { ...记录, 归档目录: '', 附件: [], 归档状态: 记录.归档目录 ? '已清理' : (记录.归档状态 || '') };
    if (可恢复副本.房间快照 && 可恢复副本.房间快照.附件) {
      可恢复副本.房间快照 = { ...可恢复副本.房间快照, 附件: [] };
    }
    移入回收站(data, {
      类型: '退房记录',
      标题: `${记录.房号} 退房记录`,
      摘要: `${记录.日期}${记录.租客 ? ' · ' + 记录.租客 : ''} · 实退 ¥${记录.退入金额 ?? 0}`,
      月份: String(记录.日期 || '').slice(0, 7),
      原数据: 可恢复副本,
    });
  }
  data.待归档 = (data.待归档 || []).filter(x => x.记录id != req.params.id);
  data.退房记录 = data.退房记录.filter(r => r.id != req.params.id);
  if (记录) 记操作日志(data, 当前操作人(), '删除退房记录', `${记录.房号} (${记录.租客 || '—'})`, `退房日:${记录.日期}`);
  写数据(data);
  if (删归档) 删除归档目录(删归档);
  for (const 路 of 删附件路径) { const f = 附件绝对路径(路); if (f) fs.rmSync(f, { force: true }); }
  res.json({ ok: true });
});
// 仅手动删除归档文件夹与附件（完整保留退房结算单与财务流水）
app.delete('/api/checkouts/:id/archive', (req, res) => {
  const data = 读数据();
  if (需要二次验密拦截(req, res, data)) return;
  const 记录 = data.退房记录.find(r => r.id == req.params.id);
  if (!记录) return res.status(404).json({ 错误: '退房记录不存在' });
  const 原目录 = 记录.归档目录 || '';
  const 原附件路径 = (记录.附件 || []).map(a => a.路径).filter(Boolean);
  记录.归档目录 = '';
  记录.附件 = [];
  记录.保留至 = '';
  记录.归档状态 = '已清理';
  if (记录.房间快照 && 记录.房间快照.附件) 记录.房间快照.附件 = [];
  data.待归档 = (data.待归档 || []).filter(x => x.记录id != req.params.id);
  记操作日志(data, 当前操作人(), '手动清理退房归档', `${记录.房号} (${记录.租客 || '—'})`, 原目录 || '待归档');
  写数据(data);
  if (原目录) 删除归档目录(原目录);
  for (const 路 of 原附件路径) { const f = 附件绝对路径(路); if (f) fs.rmSync(f, { force: true }); }
  res.json({ ok: true, 记录 });
});

// 抄表
app.get('/api/meters', (req, res) => {
  const data = 读数据(); const 月份 = req.query.month;
  let 列表 = data.meters;
  if (月份) 列表 = 列表.filter(m => (m.日期 || '').startsWith(月份));
  res.json(列表.sort((a, b) => (b.id || 0) - (a.id || 0))); // 最新录入的抄表排最前
});
app.post('/api/meters', (req, res) => {
  const data = 读数据();
  const 房检 = 校验合法且存在房号(data, req.body && req.body.房号);
  if (!房检.ok) return res.status(400).json({ 错误: 房检.错误 });
  const 房号 = 房检.值;
  const { 水表, 电表, 日期, 上月水表, 上月电表 } = req.body;
  const 房 = data.rooms.find(r => r.房号 === 房号);
  // 抄表日期按交租日（入住日日号，按当月天数夹紧）落到当前月份；无入住日则用传入日期或今天
  let 抄表日期 = String(日期 || '').trim() || 今天();
  if (!日期 && 房 && 房.入住日) {
    const 有效 = 当月有效日(data.settings.当前月份, 交租日(房));
    if (有效) 抄表日期 = `${data.settings.当前月份}-${String(有效).padStart(2, '0')}`;
  }
  const 日检 = 校验日期(抄表日期);
  if (!日检.ok) return res.status(400).json({ 错误: `抄表日期：${日检.错误}` });
  抄表日期 = 日检.值;
  if (月份已锁定(data, 抄表日期)) return res.status(400).json({ 错误: `该抄表日期所在月（${抄表日期.slice(0, 7)}）已锁定，如需修改请先在设置里解锁` });
  for (const [k, v] of [['水表', 水表], ['电表', 电表], ['上月水表', 上月水表], ['上月电表', 上月电表]]) {
    if (v === undefined || v === null || v === '') continue;
    const 验 = 解析有限金额(v, { 允许负: k === '其它补扣', 允许零: true, 字段: k });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
  }
  const 水读 = (水表 !== undefined && 水表 !== null && 水表 !== '') ? 舍入(Number(水表)) : '';
  const 电读 = (电表 !== undefined && 电表 !== null && 电表 !== '') ? 舍入(Number(电表)) : '';
  const 上水 = (上月水表 !== undefined && 上月水表 !== null && 上月水表 !== '') ? 舍入(Number(上月水表)) : '';
  const 上电 = (上月电表 !== undefined && 上月电表 !== null && 上月电表 !== '') ? 舍入(Number(上月电表)) : '';
  const 同读数 = (a, b) => (a === '' || a == null) ? (b === '' || b == null) : (b !== '' && b != null && Number(a) === Number(b));
  if (data.meters.some(m => m.房号 === 房号 && m.日期 === 抄表日期 && 同读数(m.水表, 水读) && 同读数(m.电表, 电读))) {
    return res.status(409).json({ 错误: `${房号} 在 ${抄表日期} 已存在相同读数的抄表记录，请勿重复录入` });
  }
  // 抄表后：该房该月账单进入「待发送」（有新账单要发给租客）。只改发送标记，不碰收租字段。
  const 抄表月 = 抄表日期.slice(0, 7);
  let 账单记录 = data.bills.find(b => b.房号 === 房号 && b.月份 === 抄表月);
  if (!账单记录) { 账单记录 = { id: 新id(data.bills), 房号, 月份: 抄表月, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '' }; data.bills.push(账单记录); }
  账单记录.已发送 = false;
  // 上月水表/电表：水电抄表页允许手动改「上月底度」，改了就连同本月读数一起存，算用量时优先用它
  const 前表列表 = (data.meters || [])
    .filter(m => m.房号 === 房号)
    .sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')) || (Number(b.id) || 0) - (Number(a.id) || 0));
  const 上条 = 前表列表[0] || null;
  const 记录 = { id: 新id(data.meters), 日期: 抄表日期, 房号, 水表: 水读, 电表: 电读, 上月水表: 上水, 上月电表: 上电 };
  data.meters.push(记录);
  const 水详 = 上条 ? `水:${上条.水表 ?? '—'}→${水读 === '' ? '—' : 水读}` : `水:${水读 === '' ? '—' : 水读}`;
  const 电详 = 上条 ? `电:${上条.电表 ?? '—'}→${电读 === '' ? '—' : 电读}` : `电:${电读 === '' ? '—' : 电读}`;
  记操作日志(data, 当前操作人(), '录入抄表', `${房号} (${抄表日期})`, `${水详}，${电详}`);
  写数据(data); res.json(记录);
});
// 删除某房某月最后一条抄表（撤销）—— 必须放在 /:id 之前，否则 /:id 会拦截 /undo
app.delete('/api/meters/undo', (req, res) => {
  const data = 读数据();
  const { 房号, 月份 } = req.query;
  const 月检 = 校验年月(月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  if (月份已锁定(data, 月检.值)) return res.status(400).json({ 错误: `该月（${月检.值}）已锁定，如需修改请先在设置里解锁` });
  const 该房本月 = data.meters
    .filter(m => m.房号 === 房号 && (m.日期 || '').startsWith(月检.值))
    .sort((a, b) => String(a.日期 || '').localeCompare(String(b.日期 || '')) || (Number(a.id) || 0) - (Number(b.id) || 0));
  if (!该房本月.length) return res.status(404).json({ 错误: '无抄表记录' });
  const 最后 = 该房本月[该房本月.length - 1];
  移入回收站(data, {
    类型: '抄表',
    标题: `${最后.房号} 抄表记录`,
    摘要: `${最后.日期} · 水:${最后.水表 ?? '—'} 电:${最后.电表 ?? '—'}`,
    月份: String(最后.日期 || '').slice(0, 7),
    原数据: 最后,
  });
  data.meters = data.meters.filter(m => m.id !== 最后.id);
  记操作日志(data, 当前操作人(), '撤销抄表', `${房号} (${最后.日期})`, `水:${最后.水表 ?? '—'} 电:${最后.电表 ?? '—'}`);
  写数据(data);
  res.json({ ok: true });
});
app.delete('/api/meters/:id', (req, res) => {
  const data = 读数据();
  const 记录 = data.meters.find(m => m.id == req.params.id);
  if (记录 && 月份已锁定(data, 记录.日期)) return res.status(400).json({ 错误: '该抄表所在月已锁定，如需修改请先在设置里解锁' });
  if (记录) {
    移入回收站(data, {
      类型: '抄表',
      标题: `${记录.房号} 抄表记录`,
      摘要: `${记录.日期} · 水:${记录.水表 ?? '—'} 电:${记录.电表 ?? '—'}`,
      月份: String(记录.日期 || '').slice(0, 7),
      原数据: 记录,
    });
  }
  data.meters = data.meters.filter(m => m.id != req.params.id);
  if (记录) 记操作日志(data, 当前操作人(), '删除抄表', `${记录.房号} (${记录.日期})`, `水:${记录.水表 ?? '—'} 电:${记录.电表 ?? '—'}`);
  写数据(data); res.json({ ok: true });
});
app.get('/api/meters/missing', (req, res) => {
  const data = 读数据();
  const 月检 = 规范查询年月(req.query.month || data.settings.当前月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  const 未抄 = data.rooms.filter(租客存在).filter(房 => {
    const 入住月 = 房.入住日 ? String(房.入住日).slice(0, 7) : '';
    if (入住月 && 入住月 === String(月份)) return false; // 当月新租水电免算，不列入待抄表
    return !data.meters.some(m => m.房号 === 房.房号 && (m.日期 || '').startsWith(月份));
  }).map(房 => {
    const 水电 = 算水电(data, 房.房号, 月份);
    return { 房号: 房.房号, 租客: 房.租客姓名, 交租日: 交租日(房), 上月水表: 水电.上月水底, 上月电表: 水电.上月电底 };
  });
  res.json(未抄);
});

// 租客账单
app.get('/api/bills', (req, res) => {
  const data = 读数据();
  const 月检 = 规范查询年月(req.query.month || data.settings.当前月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  const 日 = req.query.day ? Number(req.query.day) : null;
  const 房号 = req.query.房号 ? String(req.query.房号).trim() : '';
  const 全部 = req.query.全部 === '1';
  let 列表 = data.rooms.filter(租客存在);
  if (房号) 列表 = 列表.filter(r => String(r.房号).includes(房号));
  // 按日筛选用「该月账单自己的交租日」（历史月已固定），不用房间档案当前的入住日
  if (日 && !全部) 列表 = 列表.filter(r => 生成账单(data, r, 月份).交租日 === 日);
  按房号排序(列表);
  let 账单;
  if (全部) {
    // 房号搜索「全部」：列出该房号在所有涉及月份（bills 出现过的 + 当前月份）的账单；锁定月读快照，已退房房用退房快照还原
    const 月集合 = new Set([月份]);
    for (const b of data.bills) if (!房号 || String(b.房号).includes(房号)) 月集合.add(b.月份);
    账单 = [];
    const 在租集 = new Set(列表.map(r => r.房号));
    for (const 房 of 列表) for (const 月 of [...月集合].sort()) {
      const 行 = 取月度账单行(data, 房, 月);
      if (行) 账单.push(行);
    }
    // 补充已退房但在 bills 中留有历史记录的房号（如 708）
    const 退房账们 = data.bills.filter(b => !在租集.has(b.房号) && (!房号 || String(b.房号).includes(房号)));
    for (const b of 退房账们) {
      if (月份已锁定(data, b.月份)) {
        const 快照 = data.月度快照.find(k => k.月份 === b.月份);
        const 命 = 快照 && (快照.账单 || []).find(x => x.房号 === b.房号 && x.状态 !== '未出租');
        if (命 && (命.可计算 || 命.房租 != null)) { 账单.push(命); continue; }
      }
      账单.push(生成已退房账单(data, b.房号, b.月份, b));
    }
    账单.sort((a, b) => String(b.月份 || '').localeCompare(String(a.月份 || '')) || String(a.房号 || '').localeCompare(String(b.房号 || ''), 'zh-CN', { numeric: true }));
  } else if (月份已锁定(data, 月份)) {
    // 锁定月：直接读快照（快照里已含空置/已退房占位行，按房号排序好了）
    账单 = (data.月度快照.find(k => k.月份 === 月份) || {}).账单 || [];
    if (房号 || 日) 账单 = 账单.filter(b => b.状态 !== '未出租' && (b.状态 !== '已退房' || b.可计算 || b.实收 > 0 || b.补缴 > 0));
    if (房号) 账单 = 账单.filter(b => String(b.房号 || '').includes(房号));
    if (日) 账单 = 账单.filter(b => b.交租日 === 日);
  } else if (!日 && !房号) {
    // 现算月、无筛选：完整月度账单列表（含空置/已退房占位行）
    账单 = 生成月度账单列表(data, 月份);
  } else {
    // 现算月、按房号/交租日筛选：复用完整月度账单列表过滤，保障换房与退房边界与总表 100% 一致
    账单 = 生成月度账单列表(data, 月份).filter(b => b.状态 !== '未出租' && !(b.跨月倒补 && !b.可计算));
    if (房号) 账单 = 账单.filter(b => String(b.房号 || '').includes(房号));
    if (日) 账单 = 账单.filter(b => b.交租日 === 日);
  }
  res.json(账单.map(x => 补齐快照押金展示字段(data, x, x.月份 || 月份)));
});
app.post('/api/bills/collect', (req, res) => {
  const data = 读数据();
  const 房检 = 校验合法且存在房号(data, req.body && req.body.房号);
  if (!房检.ok) return res.status(400).json({ 错误: 房检.错误 });
  const 房号 = 房检.值;
  const { 实收, 强制, 平账, 房间损耗, 损耗说明, 收款日期, 水费单价, 电费单价, 月租覆盖, 管理费覆盖, 账务备注 } = req.body;
  const 月检 = 校验年月(req.body.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${月份}）已锁定，如需修改请先在设置里解锁` });
  if (收款日期 !== undefined && 收款日期 !== null && String(收款日期).trim() !== '') {
    const 收日检 = 校验日期(收款日期);
    if (!收日检.ok) return res.status(400).json({ 错误: `收款日期：${收日检.错误}` });
  }
  if (实收 !== undefined && 实收 !== '') {
    const 验 = 解析有限金额(实收, { 允许负: false, 允许零: true, 字段: '实收' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
  }
  if (房间损耗 !== undefined && 房间损耗 !== '') {
    // 房间损耗允许负数（业务上用于手工减免/优惠），限制合理上限防极端输入
    const 验 = 解析有限金额(房间损耗, { 允许负: true, 允许零: true, 最大值: 1e6, 字段: '房间损耗' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
  }
  for (const [k, v] of [['水费单价', 水费单价], ['电费单价', 电费单价], ['月租覆盖', 月租覆盖], ['管理费覆盖', 管理费覆盖]]) {
    if (v === undefined || v === '' || v === null) continue;
    const 验 = 解析有限金额(v, { 允许负: k === '其它补扣', 允许零: true, 字段: k });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
  }
  let 记录 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
  const 新建记录 = !记录;
  const 旧态 = 记录
    ? { 实收: Number(记录.实收) || 0, 平账: Boolean(记录.平账), 强制: Boolean(记录.强制), 房间损耗: Number(记录.房间损耗) || 0, 账务备注: String(记录.账务备注 || '') }
    : { 实收: 0, 平账: false, 强制: false, 房间损耗: 0, 账务备注: '' };
  if (!记录) { 记录 = { id: 新id(data.bills), 房号, 月份, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', ...((data.settings && 月份 === data.settings.当前月份 && !月份已锁定(data, 月份)) ? { 已发送: false } : {}) }; data.bills.push(记录); }
  if (实收 !== undefined) 记录.实收 = 实收 === '' ? 0 : 舍入(Number(实收));
  if (强制 !== undefined) 记录.强制 = 强制 === true;
  if (平账 !== undefined) 记录.平账 = 平账 === true;
  if (房间损耗 !== undefined) 记录.房间损耗 = 房间损耗 === '' ? 0 : 舍入(Number(房间损耗));
  if (损耗说明 !== undefined) 记录.损耗说明 = 损耗说明 || '';
  if (收款日期 !== undefined) 记录.收款日期 = 收款日期;
  if (账务备注 !== undefined) {
    const 净注 = String(账务备注 || '').trim().slice(0, 500);
    if (净注) 记录.账务备注 = 净注;
    else delete 记录.账务备注;
  }
  for (const [k, v] of [['水费单价', 水费单价], ['电费单价', 电费单价], ['月租覆盖', 月租覆盖], ['管理费覆盖', 管理费覆盖]]) {
    if (v === undefined) continue;
    if (v === '' || v === null) delete 记录[k];
    else 记录[k] = 舍入(Number(v));
  }
  if (旧态.实收 !== (Number(记录.实收) || 0)) 记财务(记录, '核收', Number(记录.实收) || 0, 记录.收款日期);
  const 差异项 = [];
  const 新实收 = Number(记录.实收) || 0;
  const 新损耗 = Number(记录.房间损耗) || 0;
  if (旧态.实收 !== 新实收 || 新建记录) 差异项.push(新建记录 ? `实收: ¥${新实收}` : `实收: ¥${旧态.实收} → ¥${新实收}`);
  if (旧态.房间损耗 !== 新损耗) 差异项.push(`损耗: ¥${旧态.房间损耗} → ¥${新损耗}`);
  if (旧态.强制 !== Boolean(记录.强制)) 差异项.push(`核收: ${旧态.强制 ? '是' : '否'} → ${记录.强制 ? '是' : '否'}`);
  if (旧态.平账 !== Boolean(记录.平账)) 差异项.push(`平账: ${旧态.平账 ? '是' : '否'} → ${记录.平账 ? '是' : '否'}`);
  if (旧态.账务备注 !== String(记录.账务备注 || '')) 差异项.push(`账务备注: ${记录.账务备注 ? 记录.账务备注 : '(清空)'}`);
  if (!差异项.length) 差异项.push(`实收:¥${新实收}${记录.平账 ? ' 平账' : ''}${记录.强制 ? ' 强制已核收' : ''}${新损耗 ? ` 损耗:¥${新损耗}` : ''}`);
  记操作日志(data, 当前操作人(), '修改账单', `${房号} (${月份})`, 差异项.join('；'));
  写数据(data); res.json(记录);
});
// 内部账务批注（仅房东可见，不影响金额与锁定态；允许对已锁定历史快照直接补写说明）
app.post('/api/bills/note', (req, res) => {
  const data = 读数据();
  const 体 = req.body && typeof req.body === 'object' ? req.body : {};
  const 房号 = String(体.房号 || '').trim();
  if (!房号 || !/^[\u4e00-\u9fa5A-Za-z0-9_-]{1,20}$/.test(房号)) {
    return res.status(400).json({ 错误: '房号格式无效' });
  }
  const 月检 = 校验年月(体.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (是写死历史月(data, 月份)) return res.status(400).json({ 错误: `月份 ${月份} 为历史汇总数据，无单房账单明细可批注` });
  const 净备注 = String(体.账务备注 || '').trim().slice(0, 500);
  let 旧注 = '';
  const 快照 = (data.月度快照 || []).find(k => k.月份 === 月份);
  if (快照) {
    const 快行 = (快照.账单 || []).find(x => x.房号 === 房号 && x.状态 !== '未出租');
    if (!快行) return res.status(404).json({ 错误: `${月份} 快照中未找到房号「${房号}」的有效账单` });
    旧注 = String(快行.账务备注 || '');
    快行.账务备注 = 净备注;
    const 已有账 = (data.bills || []).find(b => b.房号 === 房号 && b.月份 === 月份);
    if (已有账) {
      if (净备注) 已有账.账务备注 = 净备注;
      else delete 已有账.账务备注;
    }
    if (快行.已退房 && 快行.退房id) {
      const 退记 = (data.退房记录 || []).find(c => Number(c.id) === Number(快行.退房id));
      if (退记) {
        if (净备注) 退记.账务备注 = 净备注;
        else delete 退记.账务备注;
      }
    }
  } else {
    let 记录 = (data.bills || []).find(b => b.房号 === 房号 && b.月份 === 月份);
    if (!记录) {
      const 有效行 = 生成月度账单列表(data, 月份).find(x => x.房号 === 房号 && x.状态 !== '未出租');
      if (!有效行) return res.status(404).json({ 错误: `${月份} 该房间未出租或无有效账单，无法添加账务备注` });
      记录 = { id: 新id(data.bills), 房号, 月份, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', ...((data.settings && 月份 === data.settings.当前月份 && !月份已锁定(data, 月份)) ? { 已发送: false } : {}) };
      data.bills.push(记录);
    }
    旧注 = String(记录.账务备注 || '');
    if (净备注) 记录.账务备注 = 净备注;
    else delete 记录.账务备注;
  }
  if (旧注 !== 净备注) {
    记操作日志(data, 当前操作人(), '账务批注', `${房号} (${月份})`, 净备注 ? `备注: ${净备注}` : '清空账务备注');
    写数据(data);
  }
  res.json({ ok: true, 房号, 月份, 账务备注: 净备注 });
});
// 追缴：手动输入金额，累加到本月账单「补缴」字段（不改变状态、不碰历史月）；支持 requestId 幂等防重
const 已处理追缴 = new Map();
const 已处理滚存 = new Map();
app.post('/api/bills/arrears', (req, res) => {
  const data = 读数据();
  const 房检 = 校验合法且存在房号(data, req.body && req.body.房号);
  if (!房检.ok) return res.status(400).json({ 错误: 房检.错误 });
  const 房号 = 房检.值;
  const { 金额, requestId } = req.body;
  const 月检 = 校验年月(req.body.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${月份}）已锁定，如需修改请先在设置里解锁` });
  if (req.body.日期) {
    const 日检 = 校验日期(req.body.日期);
    if (!日检.ok) return res.status(400).json({ 错误: `追缴日期：${日检.错误}` });
  }
  const 验 = 解析有限金额(金额, { 允许负: false, 允许零: false, 字段: '追缴金额' });
  if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
  const 补缴金额 = 验.值;
  const reqId = requestId ? String(requestId).trim().slice(0, 80) : '';
  if (reqId && 已处理追缴.has(reqId)) {
    const 已有 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
    return res.json({ 房号, 月份, 补缴: (已有 && 已有.补缴) || 0, 幂等跳过: true });
  }
  let 本月 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
  if (!本月) { 本月 = { id: 新id(data.bills), 房号, 月份, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', 补缴: 0, ...((data.settings && 月份 === data.settings.当前月份 && !月份已锁定(data, 月份)) ? { 已发送: false } : {}) }; data.bills.push(本月); }
  if (reqId && Array.isArray(本月.补缴明细) && 本月.补缴明细.some(x => x && x.reqId === reqId)) {
    return res.json({ 房号, 月份, 补缴: 本月.补缴 || 0, 幂等跳过: true });
  }
  if (!('补缴' in 本月)) 本月.补缴 = 0;
  本月.补缴 = 舍入((本月.补缴 || 0) + 补缴金额);
  // 记录每笔追缴的日期（用来区分「抄表前补的」与「抄表后补的」）
  const 明细 = { 日期: (/^\d{4}-\d{2}-\d{2}$/.test(String(req.body.日期 || '')) ? String(req.body.日期) : new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)), 金额: 补缴金额 };
  if (reqId) 明细.reqId = reqId;
  本月.补缴明细 = [...(Array.isArray(本月.补缴明细) ? 本月.补缴明细 : []), 明细];
  记财务(本月, '追缴', 补缴金额, req.body.日期);
  记操作日志(data, 当前操作人(), '账单追缴', `${房号} (${月份})`, `追缴 ¥${补缴金额}，累计补缴 ¥${本月.补缴}`);
  写数据(data);
  if (reqId) {
    已处理追缴.set(reqId, Date.now());
    if (已处理追缴.size > 500) {
      const firstKey = 已处理追缴.keys().next().value;
      if (firstKey !== undefined) 已处理追缴.delete(firstKey);
    }
  }
  res.json({ 房号, 月份, 补缴: 本月.补缴 });
});
// 欠费滚存：把本月拖欠金额转到下月账单，本月状态立即变「欠费」（欠费金额=滚存金额），下月计入应付；支持 requestId 幂等防重
app.post('/api/bills/carry', (req, res) => {
  const data = 读数据();
  const { 房号, 金额, requestId } = req.body;
  const 月检 = 校验年月(req.body.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${月份}）已锁定，如需修改请先在设置里解锁` });
  if (月份已锁定(data, 加月(月份, 1))) return res.status(400).json({ 错误: `下月（${加月(月份, 1).slice(0, 7)}）已锁定，欠费滚存会改变下月结转，请先解锁下月` });
  const 房 = data.rooms.find(r => r.房号 === 房号);
  if (!房) return res.status(404).json({ 错误: '房间不存在' });
  const 下月 = 加月(月份, 1);
  const reqId = requestId ? String(requestId).trim().slice(0, 80) : '';
  if (reqId && 已处理滚存.has(reqId)) {
    const 已有本 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
    const 已有下 = data.bills.find(b => b.房号 === 房号 && b.月份 === 下月);
    return res.json({ 房号, 月份, 下月, 结转金额: 0, 结转: (已有下 && 已有下.结转) || 0, 转下月: (已有本 && 已有本.转下月) || 0, 幂等跳过: true });
  }
  const 本月账单 = 生成账单(data, 房, 月份);
  if (本月账单.应付租金 == null) return res.status(400).json({ 错误: '本月账单未抄表无法计算，不能欠费滚存' });
  // 拖欠 = 上月结转未付 + 本月欠款 − 已转下月（应付不含结转，欠款口径见 生成账单）
  const 拖欠 = 舍入((本月账单.结转未付 || 0) + (本月账单.本月欠款 || 0) - (本月账单.转下月 || 0));
  let 结转金额 = 拖欠;
  if (金额 !== undefined && 金额 !== '' && 金额 !== null) {
    const 验 = 解析有限金额(金额, { 允许负: false, 允许零: false, 字段: '滚存金额' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
    结转金额 = 验.值;
  }
  if (结转金额 <= 0) return res.status(400).json({ 错误: '滚存金额需大于 0' });
  // 本月记录：标记已转下月（累加），让本月状态显示「欠费」
  let 本月记录 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
  if (!本月记录) { 本月记录 = { id: 新id(data.bills), 房号, 月份, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', 补缴: 0, 结转: 0, 转下月: 0, ...((data.settings && 月份 === data.settings.当前月份 && !月份已锁定(data, 月份)) ? { 已发送: false } : {}) }; data.bills.push(本月记录); }
  if (!('转下月' in 本月记录)) 本月记录.转下月 = 0;
  本月记录.转下月 = 舍入((本月记录.转下月 || 0) + 结转金额);
  // 下月结转 = 本月累计滚存（设置而非累加，避免旧欠款被重复计入）；结转不计入下月应付
  let 下月记录 = data.bills.find(b => b.房号 === 房号 && b.月份 === 下月);
  if (!下月记录) { 下月记录 = { id: 新id(data.bills), 房号, 月份: 下月, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', 补缴: 0, 结转: 0, 转下月: 0, 已发送: false }; data.bills.push(下月记录); }
  if (!('结转' in 下月记录)) 下月记录.结转 = 0;
  下月记录.结转 = 本月记录.转下月;
  记财务(本月记录, '转下月', 结转金额); 记财务(下月记录, '上月转入', 结转金额);
  记操作日志(data, 当前操作人(), '欠费滚存', `${房号} (${月份} → ${下月})`, `滚存金额 ¥${结转金额}`);
  写数据(data);
  if (reqId) {
    已处理滚存.set(reqId, Date.now());
    if (已处理滚存.size > 500) {
      const firstKey = 已处理滚存.keys().next().value;
      if (firstKey !== undefined) 已处理滚存.delete(firstKey);
    }
  }
  res.json({ 房号, 月份, 下月, 结转金额, 结转: 下月记录.结转, 转下月: 本月记录.转下月 });
});
// 核算修正：直接设定本月「追缴（补缴）」「欠费滚存（转下月）」的绝对值（不是累加）。
// 只把差额写入账单，并同步到下月「结转」，因此下月已锁定时拒绝修改滚存。
app.post('/api/bills/adjust', (req, res) => {
  const data = 读数据();
  const 房检 = 校验合法且存在房号(data, req.body && req.body.房号);
  if (!房检.ok) return res.status(400).json({ 错误: 房检.错误 });
  const 房号 = 房检.值;
  const { 补缴, 转下月, 结转, 同步下月结转, 抄表前, 日期 } = req.body;
  const 月检 = 校验年月(req.body.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${月份}）已锁定，如需修改请先在设置里解锁` });
  const 要改滚存 = 转下月 !== undefined && 转下月 !== null && 转下月 !== '';
  const 要改结转 = 结转 !== undefined && 结转 !== null && 结转 !== '';
  const 下月 = 加月(月份, 1);
  if (要改滚存 && 同步下月结转 && 月份已锁定(data, 下月)) {
    return res.status(400).json({ 错误: `下月（${下月}）已锁定，不能把本月滚存修改同步写入已锁定月份` });
  }
  let 新补值 = null, 新结值 = null, 新转值 = null;
  if (补缴 !== undefined && 补缴 !== null && 补缴 !== '') {
    const 验 = 解析有限金额(补缴, { 允许负: false, 允许零: true, 字段: '补缴' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
    新补值 = 验.值;
  }
  if (要改结转) {
    const 验 = 解析有限金额(结转, { 允许负: false, 允许零: true, 字段: '结转' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
    新结值 = 验.值;
  }
  if (要改滚存) {
    const 验 = 解析有限金额(转下月, { 允许负: false, 允许零: true, 字段: '转下月' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
    新转值 = 验.值;
  }
  if (日期) {
    const 日检 = 校验日期(日期);
    if (!日检.ok) return res.status(400).json({ 错误: `调整日期：${日检.错误}` });
  }
  let 本月 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
  if (!本月) { 本月 = { id: 新id(data.bills), 房号, 月份, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', 补缴: 0, 结转: 0, 转下月: 0, ...((data.settings && 月份 === data.settings.当前月份 && !月份已锁定(data, 月份)) ? { 已发送: false } : {}) }; data.bills.push(本月); }
  const 有效日期 = /^\d{4}-\d{2}-\d{2}$/.test(String(日期 || '')) ? String(日期) : (抄表前 ? `${月份}-01` : 北京日期());
  if (新补值 !== null) {
    const 新补 = 新补值;
    const 旧补 = 舍入(Number(本月.补缴) || 0);
    const 差 = 舍入(新补 - 旧补);
    if (抄表前) {
      // 从核算详情「结转补缴（抄表前）」设定：按抄表前日期记录，确保冲减上月结转与应付
      本月.补缴明细 = 新补 > 0 ? [{ 日期: `${月份}-01`, 金额: 新补, 来源: '核算修正（抄表前）' }] : [];
      if (差 !== 0) 记财务(本月, '追缴修正', 差, 有效日期);
    } else if (差 !== 0) {
      本月.补缴明细 = [...(Array.isArray(本月.补缴明细) ? 本月.补缴明细 : []), { 日期: 有效日期, 金额: 差, 来源: '核算修正' }];
      记财务(本月, '追缴修正', 差, 有效日期);
    }
    本月.补缴 = 新补;
    // 核算里设定的「发送前追缴」整体算早补：已发送的账单把发送分界点同步到新值
    if (抄表前 && 本月.发送时补缴 !== undefined) 本月.发送时补缴 = 新补;
  }
  if (要改结转) {
    const 新结 = 新结值;
    const 差 = 舍入(新结 - (Number(本月.结转) || 0));
    if (差 !== 0) { 本月.结转 = 新结; 记财务(本月, '结转修正', 差, 有效日期); }
  }
  let 下月已同步 = false, 下月提示 = '';
  if (要改滚存) {
    const 新转 = 新转值;
    const 差 = 舍入(新转 - (Number(本月.转下月) || 0));
    if (差 !== 0) { 本月.转下月 = 新转; 记财务(本月, '滚存修正', 差, 有效日期); }
    if (同步下月结转) {
      let 下月记 = data.bills.find(b => b.房号 === 房号 && b.月份 === 下月);
      if (!下月记) { 下月记 = { id: 新id(data.bills), 房号, 月份: 下月, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', 补缴: 0, 结转: 0, 转下月: 0, 已发送: false }; data.bills.push(下月记); }
      下月记.结转 = 新转;
      下月已同步 = true;
    }
  }
  记操作日志(data, 当前操作人(), '核算修正', `${房号} (${月份})`, `追缴 ¥${本月.补缴 || 0}${要改结转 ? `，结转 ¥${本月.结转 || 0}` : ''}${要改滚存 ? `，滚存 ¥${本月.转下月 || 0}${下月已同步 ? '（已同步下月）' : ''}` : ''}`);
  写数据(data);
  res.json({ 房号, 月份, 补缴: 本月.补缴 || 0, 结转: 本月.结转 || 0, 转下月: 本月.转下月 || 0, 下月已同步, 下月提示 });
});
// 标记账单已发送给租客：抄表后默认「待发送」，点「发送账单」后置 true，总览状态页恢复正常显示
app.post('/api/bills/sent', (req, res) => {
  const data = 读数据();
  const { 房号 } = req.body;
  const 月检 = 校验年月(req.body.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${月份}）已锁定，如需修改请先在设置里解锁` });
  const 房 = data.rooms.find(r => r.房号 === 房号);
  let 记录 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
  if (!记录) { 记录 = { id: 新id(data.bills), 房号, 月份, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', ...((data.settings && 月份 === data.settings.当前月份 && !月份已锁定(data, 月份)) ? { 已发送: false } : {}) }; data.bills.push(记录); }
  // 发送即定格：把这一刻的账单完整内容存成快照，之后追缴/核收不再改写这张单子的显示（月度/总账单仍用实时）
  if (房) {
    // 先回到「未发送」口径生成快照：发送这一刻之前的追缴全部算早补
    记录.已发送 = false; delete 记录.发送快照; delete 记录.发送时补缴;
    记录.发送快照 = 生成账单(data, 房, 月份);
  }
  记录.发送时补缴 = 舍入(Number(记录.补缴) || 0); // 发送分界点：此后新增的追缴为晚补
  记录.已发送 = true;
  记操作日志(data, 当前操作人(), '发送账单', `${房号} (${月份})`, '');
  写数据(data);
  res.json({ 房号, 月份, 已发送: true });
});
// 撤销发送：回到待发送（账单内容恢复实时计算），下次发送再重新定格
app.post('/api/bills/unsent', (req, res) => {
  const data = 读数据();
  const { 房号 } = req.body;
  const 月检 = 校验年月(req.body.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${月份}）已锁定，如需修改请先在设置里解锁` });
  const 记录 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
  if (记录) { 记录.已发送 = false; delete 记录.发送快照; delete 记录.发送时补缴; }
  记操作日志(data, 当前操作人(), '撤销发送账单', `${房号} (${月份})`, '');
  写数据(data);
  res.json({ 房号, 月份, 已发送: false });
});
// 删除某房某月的账单记录：保留「结转」（上月滚存欠款），只清空本月的操作字段（追缴/核收/滚存/损耗/补收押金）
app.delete('/api/bills', (req, res) => {
  const data = 读数据();
  const { 房号 } = req.query;
  const 月检 = 校验年月(req.query.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${月份}）已锁定，如需修改请先在设置里解锁` });
  const 记录 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
  if (!记录) return res.json({ ok: true });
  if ((Number(记录.补收押金) || 0) > 0) {
    return res.status(400).json({ 错误: `该账单含已划转的补收押金 ¥${记录.补收押金}，请先退回押金划转后再删除账单，否则会破坏押金对账` });
  }
  // 本月若滚存过（转下月 > 0），下月已锁定时拒绝删除，防止静默篡改已锁月的结转
  const 删除前副本 = JSON.parse(JSON.stringify(记录));
  const 转下月 = Number(记录.转下月) || 0;
  if (转下月 > 0) {
    const 下月 = 加月(月份, 1);
    if (月份已锁定(data, 下月)) return res.status(400).json({ 错误: `下月（${下月}）已锁定，删除本月账单会改变下月结转，请先解锁下月` });
    const 下月记录 = data.bills.find(b => b.房号 === 房号 && b.月份 === 下月);
    if (下月记录) 下月记录.结转 = 舍入(Math.max(0, (Number(下月记录.结转) || 0) - 转下月));
  }
  移入回收站(data, {
    类型: '月租账单',
    标题: `${房号} 月租账单`,
    摘要: `${月份} · 实收 ¥${删除前副本.实收 || 0}${删除前副本.补缴 ? ` · 补缴 ¥${删除前副本.补缴}` : ''}${删除前副本.转下月 ? ` · 转下月 ¥${删除前副本.转下月}` : ''}`,
    月份,
    原数据: 删除前副本,
  });
  if ((Number(记录.结转) || 0) > 0) {
    // 有上月结转：保留结转，彻底清空本月的操作字段与残留明细
    Object.assign(记录, { 补缴: 0, 实收: 0, 强制: false, 平账: false, 房间损耗: 0, 损耗说明: '', 收款日期: '', 转下月: 0, 已发送: false });
    delete 记录.补缴明细;
    delete 记录.补收押金;
    delete 记录.补收押金项;
    delete 记录.发送快照;
    delete 记录.发送时补缴;
  } else {
    data.bills = data.bills.filter(b => !(b.房号 === 房号 && b.月份 === 月份));
  }
  记操作日志(data, 当前操作人(), '删除账单', `${房号} (${月份})`, (Number(记录.结转) || 0) > 0 ? '保留上月结转，已清空本月操作字段' : '已移除账单记录');
  写数据(data);
  res.json({ ok: true, 保留结转: (Number(记录.结转) || 0) > 0 });
});

// 日租
app.get('/api/daily', (req, res) => {
  const data = 读数据();
  const hasFrom = req.query.from !== undefined && req.query.from !== '';
  const hasTo = req.query.to !== undefined && req.query.to !== '';
  if (hasFrom || hasTo) {
    let from = '';
    let to = '';
    if (hasFrom) {
      const 检 = 校验日期(req.query.from);
      if (!检.ok) return res.status(400).json({ 错误: `起始日期：${检.错误}` });
      from = 检.值;
    }
    if (hasTo) {
      const 检 = 校验日期(req.query.to);
      if (!检.ok) return res.status(400).json({ 错误: `结束日期：${检.错误}` });
      to = 检.值;
    }
    if (from && to && from > to) return res.status(400).json({ 错误: '起始日期不能晚于结束日期' });
    const 列表 = data.daily.filter(d => {
      const 入住日 = String(d && d.日期 || '').slice(0, 10);
      if (!入住日) return false;
      const 天数 = d.房型 === '钟点' ? 1 : Math.max(1, Number(d.入住天数) || 1);
      const 离店日 = 加天(入住日, 天数) || 入住日;
      if (from && 离店日 <= from) return false;
      if (to && 入住日 > to) return false;
      return true;
    }).sort((a, b) => (a.日期 || '').localeCompare(b.日期 || '') || (Number(a.id) || 0) - (Number(b.id) || 0));
    return res.json(列表);
  }
  const 月份 = req.query.month || data.settings.当前月份;
  res.json(data.daily.filter(d => (d.日期 || '').startsWith(月份)).sort((a, b) => (a.日期 || '').localeCompare(b.日期 || '')));
});
app.post('/api/daily', (req, res) => {
  const data = 读数据();
  const 日检 = 校验日期(req.body.日期);
  if (!日检.ok) return res.status(400).json({ 错误: 日检.错误 });
  if (月份已锁定(data, 日检.值)) return res.status(400).json({ 错误: '该日期所在月已锁定，如需修改请先在设置里解锁' });
  const 验 = 解析有限金额(req.body.金额, { 允许负: false, 允许零: false, 字段: '日租金额' });
  if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
  const 记录 = {
    id: 新id(data.daily),
    日期: 日检.值,
    房号: String(req.body.房号 || '').trim(),
    客人: String(req.body.客人 || '').trim(),
    身份证: String(req.body.身份证 || '').trim(),
    房型: req.body.房型 ? String(req.body.房型).trim() : '',
    入住天数: Math.max(1, Math.round(Number(req.body.入住天数) || 1)),
    金额: 验.值,
    ...(req.body.备注 !== undefined ? { 备注: String(req.body.备注 || '') } : {}),
  };
  data.daily.push(记录);
  记操作日志(data, 当前操作人(), '新增日租', `${记录.房号 || '—'} (${记录.日期})`, `金额 ¥${记录.金额}`);
  写数据(data); res.json(记录);
});
app.delete('/api/daily/:id', (req, res) => {
  const data = 读数据();
  const 记录 = data.daily.find(d => d.id == req.params.id);
  if (记录 && 月份已锁定(data, 记录.日期)) return res.status(400).json({ 错误: '该日租账单所在月已锁定，如需修改请先在设置里解锁' });
  if (记录) {
    移入回收站(data, {
      类型: '日租',
      标题: `${记录.房号 || '日租'} 收款记录`,
      摘要: `${记录.日期}${记录.客人 ? ' · ' + 记录.客人 : ''} · ¥${记录.金额}`,
      月份: String(记录.日期 || '').slice(0, 7),
      原数据: 记录,
    });
  }
  data.daily = data.daily.filter(d => d.id != req.params.id);
  // 同步清理关联的日租房态流水引用，避免日租时间线残留旧收款金额
  if (记录 && Array.isArray(data.日租房态)) {
    for (const 态 of data.日租房态) {
      if (态 && 态.日租id == 记录.id) { 态.日租id = null; 态.金额 = 0; }
    }
  }
  if (记录) 记操作日志(data, 当前操作人(), '删除日租', `${记录.房号 || '—'} (${记录.日期})`, `金额 ¥${记录.金额}`);
  写数据(data); res.json({ ok: true });
});

// ============ 日租房态（EBK 房态图：空闲 → 在住 → 脏房 → 空闲） ============
// 账单口径不变：daily 仍是日租收入的唯一来源，办入住时写一条，退房/清洁只改房间状态、不动钱。
// 路由一律英文（坑 1：中文 URL 路由会失败）。
const 房态状态集 = ['空闲', '在住', '脏房'];
// 日租营业日：早 6 点换日。8-26 06:00 ~ 8-27 05:59 的生意全算 8-26 这一天。
// 必须用本地时间（服务器在 +08），不能用 toISOString——那是 UTC，中国时间早 8 点前会退成前一天。
function 营业日(时刻) {
  const b = 北京(时刻);
  if (b.getUTCHours() < 6) b.setUTCDate(b.getUTCDate() - 1);
  return `${b.getUTCFullYear()}-${补零(b.getUTCMonth() + 1)}-${补零(b.getUTCDate())}`;
}
// 把房态清回「空闲」：撤销入住、删记录、确认清洁都用它，免得各处漏字段
function 清空房态(态, 额外) {
  Object.assign(态, { 状态: '空闲', 客人: '', 客人们: [], 电话: '', 身份证: '', 入住日: '', 天数: 0, 金额: 0, 备注: '', 日租id: null, 预订id: null, 渠道: '', 入住时间: '', 退房时间: '', 清洁时间: '', 房型: '', 时长小时: 0, 预计退房: '' }, 额外 || {});
}
// 钟点房到点自动转脏房。用「惰性结算」而不是定时器：每次读房态时顺手判一下，
// 服务重启也不会漏（定时器一重启就没了），代价只是没人看页面时状态不会自己变——但看的那一刻就对了
function 结算超时钟点房(data) {
  const 现在 = Date.now();
  let 变了 = false;
  for (const 态 of data.日租房态) {
    if (态.状态 !== '在住' || 态.房型 !== '钟点' || !态.预计退房) continue;
    const 到点 = new Date(态.预计退房).getTime();
    if (isFinite(到点) && 到点 <= 现在) {
      态.状态 = '脏房';
      态.退房时间 = 态.预计退房;   // 记到点时刻，不是发现时刻
      变了 = true;
    }
  }
  return 变了;
}
// 入住登记的客人列表：新版前端传 客人们 数组，老写法（单个 客人/电话/身份证）也认
function 读客人们(体) {
  const 净 = x => ({
    姓名: String(x && x.姓名 || '').trim(), 电话: String(x && x.电话 || '').trim(),
    身份证: String(x && x.身份证 || '').trim(),
    档案id: (x && x.档案id != null && x.档案id !== '') ? Number(x.档案id) : null   // 只用于回写客人档案
  });
  const 有内容 = x => x.姓名 || x.电话 || x.身份证;
  if (Array.isArray(体.客人们)) {
    const 列 = 体.客人们.map(净).filter(有内容);
    if (列.length) return 列;
  }
  const 单 = 净({ 姓名: 体.客人, 电话: 体.电话, 身份证: 体.身份证 });
  return 有内容(单) ? [单] : [];
}
// 钟点房的到点时刻 = 起算时间 + 时长
function 算预计退房(起算, 小时) {
  const t = new Date(起算 || Date.now()).getTime() + (Number(小时) || 0) * 3600 * 1000;
  return new Date(t).toISOString();
}
function 取房态(data, 房号) { return data.日租房态.find(x => x.房号 === 房号) || null; }
// 拿一间房的房态，没有就地建一条「空闲」
function 保房态(data, 房号) {
  let 态 = 取房态(data, 房号);
  if (!态) { 态 = { 房号, 状态: '空闲' }; data.日租房态.push(态); }
  return 态;
}
function 是日租房(data, 房号) { return data.房源.some(h => h.房号 === 房号 && h.房型 === '日租'); }
// 房费必须是「填了的、非负的数字」。注意 Number('') === 0，不先挡空值的话空输入会蒙混成 0 元账单
function 读金额(值) {
  if (值 === '' || 值 == null) return null;
  const n = Number(值);
  return isFinite(n) && n >= 0 ? 舍入(n) : null;
}
// 到期日 = 入住日 + 天数（住 2 晚 = 后天走）
function 加天(日期, 天数) {
  const [y, m, d] = String(日期 || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  const t = new Date(Date.UTC(y, m - 1, d + (Number(天数) || 0)));
  return t.toISOString().slice(0, 10);
}
// 房态图数据：以「房源里房型=日租」为准，房态只是附加信息（房源被删/改房型，这里自动不显示）
app.get('/api/roomstatus', (req, res) => {
  const data = 读数据();
  if (结算超时钟点房(data)) 写数据(data);   // 到点的钟点房先落成脏房，再往下算概览
  const 今日 = 营业日();   // 早 6 点换日，不是自然日
  const 房间 = 按房号排序(data.房源.filter(h => h.房型 === '日租')).map(h => {
    const 态 = 取房态(data, h.房号) || { 房号: h.房号, 状态: '空闲' };
    const 钟点 = 态.房型 === '钟点';
    // 全天房看到期日，钟点房看到点时刻；两者只会有一个生效
    const 到期日 = (态.状态 === '在住' && !钟点) ? 加天(态.入住日, 态.天数) : '';
    const 剩余分钟 = (态.状态 === '在住' && 钟点 && 态.预计退房)
      ? Math.round((new Date(态.预计退房).getTime() - Date.now()) / 60000) : null;
    return {
      房号: h.房号, 状态: 房态状态集.includes(态.状态) ? 态.状态 : '空闲',
      客人: 态.客人 || '', 客人们: Array.isArray(态.客人们) ? 态.客人们 : [], 电话: 态.电话 || '', 身份证: 态.身份证 || '', 入住日: 态.入住日 || '', 天数: Number(态.天数) || 0,
      金额: Number(态.金额) || 0, 备注: 态.备注 || '', 日租id: 态.日租id ?? null, 预订id: 态.预订id ?? null, 渠道: 态.渠道 || '',
      入住时间: 态.入住时间 || '', 退房时间: 态.退房时间 || '', 清洁时间: 态.清洁时间 || '',
      房型: 态.状态 === '在住' ? (钟点 ? '钟点' : '全天') : '', 时长小时: Number(态.时长小时) || 0,
      预计退房: 钟点 ? (态.预计退房 || '') : '', 剩余分钟,
      到期日, 已超期: !!(到期日 && 到期日 < 今日), 今日到期: !!(到期日 && 到期日 === 今日)
    };
  });
  // 今日入住记录 = 本营业日的 daily 流水（新录的在上），可逐条删；删一条 = 那笔生意作废
  const 今日入住 = data.daily.filter(d => (d.日期 || '') === 今日)
    .map(d => ({ id: d.id, 房号: d.房号 || '', 客人: d.客人 || '', 入住天数: Number(d.入住天数) || 1, 金额: Number(d.金额) || 0 }))
    .sort((a, b) => b.id - a.id);
  const 今日收入 = 今日入住.reduce((s, d) => s + d.金额, 0);
  res.json({
    今日: 今日, 房间, 今日入住,
    概览: {
      在住: 房间.filter(r => r.状态 === '在住').length,
      脏房: 房间.filter(r => r.状态 === '脏房').length,
      可用: 房间.filter(r => r.状态 === '空闲').length,
      今日收入: 舍入(今日收入)
    }
  });
});
// 删掉一条入住记录：daily 里那条一起删；哪间房的房态正指着它，就把那间退回「空闲」
app.post('/api/roomstatus/delete-record', (req, res) => {
  const data = 读数据();
  const id = Number(req.body.id);
  const 记录 = data.daily.find(d => d.id === id);
  if (!记录) return res.status(400).json({ 错误: '这条记录已经不在了，刷新一下' });
  if (月份已锁定(data, 记录.日期)) return res.status(400).json({ 错误: '该日租记录所在月已锁定，如需修改请先在设置里解锁' });
  data.daily = data.daily.filter(d => d.id !== id);
  const 态 = data.日租房态.find(x => x.日租id === id);
  if (态) 清空房态(态);
  记操作日志(data, 当前操作人(), '删除日租记录', `${记录.房号 || '—'} (${记录.日期})`, `金额 ¥${Number(记录.金额) || 0}`);
  写数据(data);
  res.json({ ok: true, 房号: 记录.房号 || '', 金额: Number(记录.金额) || 0, 重置房态: !!态 });
});
// 办入住：写一条 daily（账单当天就能看到）+ 房间转「在住」
app.post('/api/roomstatus/checkin', (req, res) => {
  const data = 读数据();
  const 房号 = String(req.body.房号 || '').trim();
  if (!是日租房(data, 房号)) return res.status(400).json({ 错误: '该房号不是日租房（去「设置 → 参数 → 房源信息」把房型改成日租）' });
  const 态 = 保房态(data, 房号);
  if (态.状态 === '在住') return res.status(400).json({ 错误: `${房号} 正在住人，请先退房` });
  if (态.状态 === '脏房') return res.status(400).json({ 错误: `${房号} 还是脏房，请先确认清洁` });
  let 入住日 = 营业日();   // 凌晨办的入住算前一天
  if (req.body.入住日 !== undefined && req.body.入住日 !== null && String(req.body.入住日).trim() !== '') {
    const 日检 = 校验日期(req.body.入住日);
    if (!日检.ok) return res.status(400).json({ 错误: `入住日：${日检.错误}` });
    入住日 = 日检.值;
  }
  if (月份已锁定(data, 入住日)) return res.status(400).json({ 错误: `该入住日所在月（${String(入住日).slice(0, 7)}）已锁定，如需修改请先在设置里解锁` });
  const 预订id校验 = Number(req.body.预订id) || 0;
  if (预订id校验) {
    const 订 = (data.日租预订 || []).find(x => x.id === 预订id校验);
    if (订 && 订.入住日 && 订.入住日 > 营业日()) {
      return res.status(400).json({ 错误: `未到预订入住日（${订.入住日}），暂不能办理入住` });
    }
  }
  const 钟点 = req.body.房型 === '钟点';
  const 时长小时 = 钟点 ? Math.max(0.5, Number(req.body.时长小时) || 3) : 0;   // 钟点房默认 3 小时，可改
  const 天数 = 钟点 ? 1 : Math.max(1, Number(req.body.天数) || 1);            // 钟点房在账单里按 1 个单元记
  const 金额 = 读金额(req.body.金额);
  if (金额 === null) return res.status(400).json({ 错误: '请填写房费金额' });
  // 账单记录：字段与手工录入时完全一致，/api/summary、/api/settle、CSV 导出口径不变
  // 一次入住可以登记多位客人。客人们[0] 当主客，姓名合起来写进账单的「客人」列
  const 客人们 = 读客人们(req.body);
  const 主客 = 客人们[0] || { 姓名: '', 电话: '', 身份证: '' };
  const 客人 = 客人们.map(x => x.姓名).filter(Boolean).join('、');
  const 身份证 = 主客.身份证;
  const 合法渠道集 = ['', '微信', '美团', '携程', '电话', '到店'];
  const 传入渠道 = String(req.body.渠道 || '').trim();
  let 渠道 = 合法渠道集.includes(传入渠道) ? (传入渠道 === '到店' ? '' : 传入渠道) : '';
  const 预订id = Number(req.body.预订id) || 0;
  const 预订对象 = 预订id ? ((data.日租预订 || []).find(x => x.id === 预订id) || null) : null;
  if (预订对象 && req.body.渠道 === undefined && 预订对象.渠道) {
    const 订渠 = String(预订对象.渠道).trim();
    if (合法渠道集.includes(订渠) && 订渠 !== '到店') 渠道 = 订渠;
  }
  // 0 元不入账：房间照样占上（自用/免费房），但不往 daily 写记录，日租id 留空
  let 账单 = null;
  if (金额 > 0) {
    账单 = { id: 新id(data.daily), 日期: 入住日, 房号, 客人, 身份证, 入住天数: 天数, 金额, 房型: 钟点 ? '钟点' : '全天', ...(渠道 ? { 渠道 } : {}) };
    data.daily.push(账单);
  }
  const 入住时间 = new Date().toISOString();
  Object.assign(态, {
    状态: '在住', 客人,
    客人们: 客人们.map(({ 姓名, 电话, 身份证 }) => ({ 姓名, 电话, 身份证 })),   // 档案id 不落进房态
    电话: 主客.电话, 身份证, 入住日, 天数,
    金额, 备注: String(req.body.备注 || '').trim(), 日租id: 账单 ? 账单.id : null, 预订id: 预订对象 ? 预订对象.id : null, 渠道,
    入住时间, 退房时间: '', 清洁时间: '',
    房型: 钟点 ? '钟点' : '全天', 时长小时,
    预计退房: 钟点 ? 算预计退房(入住时间, 时长小时) : ''
  });
  // 每位都存档；备注是整单一个字段，记给第一位客人（过滤预订类临时备注，避免下次入住自动引用）
  客人们.forEach((g, i) => 记客人(g.姓名, g.身份证, g.电话, i === 0 ? 过滤预订类备注(态.备注) : '', g.档案id));
  if (预订对象) 预订对象.状态 = 'checkedin';
  记操作日志(data, 当前操作人(), '日租入住', `${态.房号} (${态.客人 || '—'})`, `${态.房型} ${态.天数}天 ¥${态.金额}${渠道 ? ` [${渠道}]` : ''}`);
  写数据(data);
  res.json({ ok: true, 房态: 态, 账单, 已入账: !!账单 });
});
// 续住 / 改价：同步改掉入住时写的那条 daily，避免房态与账单对不上
app.post('/api/roomstatus/extend', (req, res) => {
  const data = 读数据();
  const 态 = 取房态(data, String(req.body.房号 || '').trim());
  if (!态 || 态.状态 !== '在住') return res.status(400).json({ 错误: '该房间当前没有在住客人' });
  if (月份已锁定(data, 态.入住日)) return res.status(400).json({ 错误: '该房入住的账单所在月已锁定，如需修改请先在设置里解锁' });
  const 钟点 = 态.房型 === '钟点';
  const 天数 = 钟点 ? 1 : Math.max(1, Number(req.body.天数) || 1);
  const 金额 = 读金额(req.body.金额);
  if (金额 === null) return res.status(400).json({ 错误: '请填写房费金额' });
  const 旧天数 = 态.天数 || 1; const 旧金额 = 态.金额 || 0;
  态.天数 = 天数; 态.金额 = 金额;
  // 钟点房改时长：从「入住时刻」重算到点时间（不是从现在起算，否则每改一次就白送一段）
  if (钟点 && req.body.时长小时 != null) {
    态.时长小时 = Math.max(0.5, Number(req.body.时长小时) || 3);
    态.预计退房 = 算预计退房(态.入住时间, 态.时长小时);
  }
  // 客人：支持多位（客人们数组，办入住同款）；没传数组就退回老的单字段写法
  const 客人们 = 读客人们(req.body);
  if (客人们.length) {
    const 主客 = 客人们[0];
    态.客人 = 客人们.map(x => x.姓名).filter(Boolean).join('、');
    态.客人们 = 客人们.map(({ 姓名, 电话, 身份证 }) => ({ 姓名, 电话, 身份证 }));   // 档案id 不落进房态
    态.电话 = 主客.电话; 态.身份证 = 主客.身份证;
  }
  if (req.body.备注 != null) 态.备注 = String(req.body.备注).trim();
  if (req.body.渠道 !== undefined) {
    const 合法渠道集 = ['', '微信', '美团', '携程', '电话', '到店'];
    const 传入渠道 = String(req.body.渠道 || '').trim();
    态.渠道 = 合法渠道集.includes(传入渠道) ? (传入渠道 === '到店' ? '' : 传入渠道) : '';
  }
  // 每位都回写客人档案；备注是整单一个字段，记给第一位客人（过滤预订类临时备注）
  (客人们.length ? 客人们 : [{ 姓名: 态.客人, 电话: 态.电话, 身份证: 态.身份证 }])
    .forEach((g, i) => 记客人(g.姓名, g.身份证, g.电话, i === 0 ? 过滤预订类备注(态.备注) : '', g.档案id));
  // 账单跟着金额走：改成 0 就把账单撤掉，从 0 改成正数就补记一条，否则原地改
  let 账单 = 态.日租id != null ? data.daily.find(d => d.id === 态.日租id) : null;
  let 提示 = '';
  if (金额 > 0) {
    if (账单) {
      账单.入住天数 = 天数; 账单.金额 = 金额; 账单.客人 = 态.客人; 账单.身份证 = 态.身份证;
      if (req.body.渠道 !== undefined) {
        if (态.渠道) 账单.渠道 = 态.渠道;
        else delete 账单.渠道;
      }
    } else {
      账单 = { id: 新id(data.daily), 日期: 态.入住日 || 营业日(), 房号: 态.房号, 客人: 态.客人, 身份证: 态.身份证, 房型: 钟点 ? '钟点' : '全天', 入住天数: 天数, 金额, ...(态.渠道 ? { 渠道: 态.渠道 } : {}) };
      data.daily.push(账单);
      态.日租id = 账单.id;
      提示 = '已补记一条日租账单';
    }
  } else if (账单) {
    data.daily = data.daily.filter(d => d.id !== 账单.id);
    账单 = null; 态.日租id = null;
    提示 = '房费改成 0，已撤掉那条日租账单';
  }
  记操作日志(data, 当前操作人(), '日租续住/改价', `${态.房号} (${态.客人 || '—'})`, `${旧天数}天 ¥${旧金额} → ${天数}天 ¥${金额}`);
  写数据(data);
  res.json({ ok: true, 房态: 态, 账单, 提示 });
});
// 退房：只把房间转「脏房」，钱在入住时已记进 daily，这里不动账
app.post('/api/roomstatus/checkout', (req, res) => {
  const data = 读数据();
  const 态 = 取房态(data, String(req.body.房号 || '').trim());
  if (!态 || 态.状态 !== '在住') return res.status(400).json({ 错误: '该房间当前没有在住客人' });
  态.状态 = '脏房'; 态.退房时间 = new Date().toISOString();
  记操作日志(data, 当前操作人(), '日租退房', `${态.房号} (${态.客人 || '—'})`, '状态: 在住 → 脏房');
  写数据(data);
  res.json({ ok: true, 房态: 态 });
});
// 撤销入住：录错了才用——删掉那条 daily 账单 + 房间退回空闲
app.post('/api/roomstatus/undo-checkin', (req, res) => {
  const data = 读数据();
  const 态 = 取房态(data, String(req.body.房号 || '').trim());
  if (!态 || 态.状态 === '空闲') return res.status(400).json({ 错误: '该房间没有可撤销的入住' });
  if (月份已锁定(data, 态.入住日)) return res.status(400).json({ 错误: '该房入住的账单所在月已锁定，如需修改请先在设置里解锁' });
  const 删了 = 态.日租id != null && data.daily.some(d => d.id === 态.日租id);
  if (删了) data.daily = data.daily.filter(d => d.id !== 态.日租id);
  const 原客 = 态.客人 || '—';
  清空房态(态);
  记操作日志(data, 当前操作人(), '撤销日租入住', `${态.房号} (${原客})`, 删了 ? '已同步撤销日租账单' : '');
  写数据(data);
  res.json({ ok: true, 删除账单: 删了 });
});
// 确认清洁：脏房 → 空闲，并留一条清洁记录
function 做清洁(data, 态) {
  // 清洁记录仍然照记（数据留着，万一以后要查谁什么时候清的），只是界面上不再展示
  const 记录 = { id: 新id(data.日租清洁记录), 房号: 态.房号, 时间: new Date().toISOString(), 上位客人: 态.客人 || '' };
  data.日租清洁记录.push(记录);
  清空房态(态, { 清洁时间: 记录.时间 });
  return 记录;
}
app.post('/api/roomstatus/clean', (req, res) => {
  const data = 读数据();
  const 态 = 取房态(data, String(req.body.房号 || '').trim());
  if (!态 || 态.状态 !== '脏房') return res.status(400).json({ 错误: '该房间不是脏房' });
  const 记录 = 做清洁(data, 态);
  写数据(data);
  res.json({ ok: true, 记录 });
});
// 一键全清：所有脏房一次性标记清洁完毕
app.post('/api/roomstatus/clean-all', (req, res) => {
  const data = 读数据();
  const 脏房 = data.日租房态.filter(x => x.状态 === '脏房' && 是日租房(data, x.房号));
  脏房.forEach(态 => 做清洁(data, 态));
  写数据(data);
  res.json({ ok: true, 数量: 脏房.length, 房号: 脏房.map(x => x.房号) });
});

// ============ 日租预订（未来房态预约 + 冲突检测 + 一键转入住） ============
function 预订冲突检查(data, { 房号, 入住日, 离店日, 排除id = 0 }) {
  const 冲突单 = (data.日租预订 || []).find(b =>
    b.id !== 排除id &&
    (b.状态 === 'pending' || b.状态 === 'confirmed') &&
    b.房号 === 房号 &&
    入住日 < b.离店日 &&
    离店日 > b.入住日
  );
  if (冲突单) return `${房号} 房在 ${冲突单.入住日} ~ ${冲突单.离店日} 已有${冲突单.状态 === 'confirmed' ? '确认' : '待确认'}预订（${冲突单.客户}），请换房或调整日期`;
  const 态 = 取房态(data, 房号);
  if (态 && 态.状态 === '在住' && 态.房型 !== '钟点' && 态.入住日) {
    const 到期 = 加天(态.入住日, Math.max(1, Number(态.天数) || 1));
    if (入住日 < 到期 && 离店日 > 态.入住日) {
      return `${房号} 房当前在住（${态.入住日} ~ ${到期}），日期与在住客冲突`;
    }
  }
  return '';
}
app.get('/api/bookings', (req, res) => {
  const data = 读数据();
  const 列表 = (data.日租预订 || []).slice().sort((a, b) => String(a.入住日 || '').localeCompare(String(b.入住日 || '')));
  res.json({ 今日: 营业日(), 列表 });
});
function 规范化预订客人们(body, 回退 = null) {
  const 列表 = Array.isArray(body.客人们) && body.客人们.length
    ? body.客人们.map(g => ({
      姓名: String(g && g.姓名 || '').trim(),
      电话: String(g && g.电话 || '').trim(),
      身份证: String(g && g.身份证 || '').trim()
    })).filter(g => g.姓名 || g.电话 || g.身份证)
    : [];
  const 主客 = 列表[0] || {
    姓名: String(回退?.客户 || '').trim(),
    电话: String(回退?.电话 || '').trim(),
    身份证: String(回退?.身份证 || '').trim()
  };
  const 客户 = String(body.客户 !== undefined ? body.客户 : 主客.姓名 || '').trim();
  const 电话 = String(body.电话 !== undefined ? body.电话 : 主客.电话 || '').trim();
  const 身份证 = String(body.身份证 !== undefined ? body.身份证 : 主客.身份证 || '').trim();
  return {
    客户, 电话, 身份证,
    客人们: 列表.length ? 列表 : (客户 || 电话 || 身份证 ? [{ 姓名: 客户, 电话, 身份证 }] : [])
  };
}
app.post('/api/bookings', (req, res) => {
  const data = 读数据();
  const 房号 = String(req.body.房号 || '').trim();
  const 入检 = 校验日期(req.body.入住日);
  if (!入检.ok) return res.status(400).json({ 错误: `入住日：${入检.错误}` });
  const 入住日 = 入检.值;
  let 天数 = 0;
  if (req.body.天数 !== undefined && req.body.天数 !== null && req.body.天数 !== '') {
    const 天Raw = Number(req.body.天数);
    if (!Number.isFinite(天Raw) || 天Raw < 0 || 天Raw > 366) return res.status(400).json({ 错误: '预订天数无效' });
    天数 = Math.round(天Raw);
  }
  let 离店日 = '';
  if (req.body.离店日 !== undefined && req.body.离店日 !== null && String(req.body.离店日).trim() !== '') {
    const 离检 = 校验日期(req.body.离店日);
    if (!离检.ok) return res.status(400).json({ 错误: `离店日：${离检.错误}` });
    离店日 = 离检.值;
  } else if (天数 > 0) {
    离店日 = 加天(入住日, 天数);
  }
  const { 客户, 电话, 身份证, 客人们 } = 规范化预订客人们(req.body);
  const 渠道 = String(req.body.渠道 || '电话').trim() || '电话';
  let 人数 = 1;
  if (req.body.人数 !== undefined && req.body.人数 !== null && req.body.人数 !== '') {
    const 人Raw = Number(req.body.人数);
    if (!Number.isFinite(人Raw) || 人Raw < 1 || 人Raw > 100) return res.status(400).json({ 错误: '预订人数必须为 1~100 的有效数字' });
    人数 = Math.round(人Raw);
  }
  const 额检 = 解析有限金额(req.body.金额, { 允许负: false, 允许零: false, 最大值: 1e7, 字段: '预订金额' });
  if (!额检.ok) return res.status(400).json({ 错误: 额检.错误 });
  const 金额 = 额检.值;
  let 定金 = 0;
  if (req.body.定金 !== undefined && req.body.定金 !== null && req.body.定金 !== '') {
    const 定检 = 解析有限金额(req.body.定金, { 允许负: false, 允许零: true, 最大值: 1e7, 字段: '定金' });
    if (!定检.ok) return res.status(400).json({ 错误: 定检.错误 });
    定金 = 定检.值;
  }
  const 备注 = String(req.body.备注 || '').trim();
  if (!是日租房(data, 房号)) return res.status(400).json({ 错误: '请选择有效的日租房号' });
  if (!入住日 || !离店日 || 离店日 <= 入住日) return res.status(400).json({ 错误: '预订天数必须至少 1 天' });
  if (!客户) return res.status(400).json({ 错误: '请填写客户姓名' });
  const 冲突 = 预订冲突检查(data, { 房号, 入住日, 离店日 });
  if (冲突) return res.status(400).json({ 错误: 冲突 });
  const 记录 = {
    id: 新id(data.日租预订),
    房号, 客户, 电话, 身份证,
    客人们,
    渠道, 人数, 天数: 天数 || undefined,
    入住日, 离店日, 金额, 定金,
    状态: 'pending', 备注,
    创建时间: new Date().toISOString()
  };
  data.日租预订.push(记录);
  记操作日志(data, 当前操作人(), '新增日租预订', `${房号} (${客户})`, `${入住日} ~ ${离店日} ¥${金额}`);
  写数据(data);
  res.json({ ok: true, 记录 });
});
app.put('/api/bookings/:id', (req, res) => {
  const data = 读数据();
  const id = Number(req.params.id);
  const 记录 = (data.日租预订 || []).find(x => x.id === id);
  if (!记录) return res.status(404).json({ 错误: '预订不存在' });
  const 目标状态 = req.body.状态;
  if (目标状态 && !['pending', 'confirmed', 'checkedin', 'cancelled'].includes(目标状态)) {
    return res.status(400).json({ 错误: '无效的预订状态' });
  }
  const 核心字段键 = ['房号', '入住日', '离店日', '天数', '金额', '客户', '电话', '身份证', '客人们', '人数', '渠道'];
  const 改核心 = 核心字段键.some(k => req.body[k] !== undefined);
  if (改核心 && (记录.状态 === 'checkedin' || 记录.状态 === 'cancelled')) {
    return res.status(400).json({ 错误: '已入住或已取消的预订不可修改住宿信息' });
  }

  const 旧房号 = 记录.房号;
  const 旧入住 = 记录.入住日;
  const 旧离店 = 记录.离店日;
  const 旧金额 = 记录.金额;
  const 旧状态 = 记录.状态;

  let 新房号 = 记录.房号;
  if (req.body.房号 !== undefined) {
    新房号 = String(req.body.房号 || '').trim();
    if (!是日租房(data, 新房号)) return res.status(400).json({ 错误: '请选择有效的日租房号' });
  }

  let 新入住日 = 记录.入住日;
  if (req.body.入住日 !== undefined) {
    const 入检 = 校验日期(req.body.入住日);
    if (!入检.ok) return res.status(400).json({ 错误: `入住日：${入检.错误}` });
    新入住日 = 入检.值;
  }

  const 原晚数 = Math.max(1, Math.round((new Date(记录.离店日 + 'T00:00:00Z') - new Date(记录.入住日 + 'T00:00:00Z')) / 86400000) || Number(记录.天数) || 1);
  let 新天数 = 原晚数;
  if (req.body.天数 !== undefined && req.body.天数 !== null && req.body.天数 !== '') {
    const 天Raw = Number(req.body.天数);
    if (!Number.isFinite(天Raw) || 天Raw < 0 || 天Raw > 366) return res.status(400).json({ 错误: '预订天数无效' });
    新天数 = Math.round(天Raw);
  }
  let 新离店日 = 记录.离店日;
  if (req.body.离店日 !== undefined && req.body.离店日 !== null && String(req.body.离店日).trim() !== '') {
    const 离检 = 校验日期(req.body.离店日);
    if (!离检.ok) return res.status(400).json({ 错误: `离店日：${离检.错误}` });
    新离店日 = 离检.值;
    新天数 = Math.max(0, Math.round((new Date(新离店日 + 'T00:00:00Z') - new Date(新入住日 + 'T00:00:00Z')) / 86400000));
  } else if (req.body.天数 !== undefined || req.body.入住日 !== undefined) {
    新离店日 = 加天(新入住日, 新天数);
  }
  if (!新入住日 || !新离店日 || 新离店日 <= 新入住日) {
    return res.status(400).json({ 错误: '预订天数必须至少 1 天' });
  }

  const 客信息 = 改核心
    ? 规范化预订客人们(req.body, 记录)
    : { 客户: 记录.客户, 电话: 记录.电话, 身份证: 记录.身份证, 客人们: 记录.客人们 };
  if (改核心 && !客信息.客户) return res.status(400).json({ 错误: '请填写客户姓名' });

  let 新金额 = 记录.金额;
  if (req.body.金额 !== undefined) {
    const 额检 = 解析有限金额(req.body.金额, { 允许负: false, 允许零: false, 最大值: 1e7, 字段: '预订金额' });
    if (!额检.ok) return res.status(400).json({ 错误: 额检.错误 });
    新金额 = 额检.值;
  }
  let 新定金 = 记录.定金;
  if (req.body.定金 !== undefined) {
    if (req.body.定金 === '' || req.body.定金 === null) {
      新定金 = 0;
    } else {
      const 定检 = 解析有限金额(req.body.定金, { 允许负: false, 允许零: true, 最大值: 1e7, 字段: '定金' });
      if (!定检.ok) return res.status(400).json({ 错误: 定检.错误 });
      新定金 = 定检.值;
    }
  }
  let 新人数 = 记录.人数;
  if (req.body.人数 !== undefined && req.body.人数 !== null && req.body.人数 !== '') {
    const 人Raw = Number(req.body.人数);
    if (!Number.isFinite(人Raw) || 人Raw < 1 || 人Raw > 100) return res.status(400).json({ 错误: '预订人数必须为 1~100 的有效数字' });
    新人数 = Math.round(人Raw);
  }

  const 最终状态 = 目标状态 || 记录.状态;
  const 行程变更 = 新房号 !== 旧房号 || 新入住日 !== 旧入住 || 新离店日 !== 旧离店;
  if ((最终状态 === 'pending' || 最终状态 === 'confirmed') && (目标状态 === 'confirmed' || 行程变更)) {
    const 冲突 = 预订冲突检查(data, { 房号: 新房号, 入住日: 新入住日, 离店日: 新离店日, 排除id: id });
    if (冲突) return res.status(400).json({ 错误: 冲突 });
  }

  记录.房号 = 新房号;
  记录.入住日 = 新入住日;
  记录.离店日 = 新离店日;
  if (新天数 > 0) 记录.天数 = 新天数;
  记录.客户 = 客信息.客户;
  记录.电话 = 客信息.电话;
  记录.身份证 = 客信息.身份证;
  if (Array.isArray(客信息.客人们) && 客信息.客人们.length) 记录.客人们 = 客信息.客人们;
  if (req.body.人数 !== undefined) 记录.人数 = 新人数;
  if (req.body.渠道 !== undefined) 记录.渠道 = String(req.body.渠道 || '电话').trim() || '电话';
  记录.金额 = 新金额;
  if (req.body.定金 !== undefined) 记录.定金 = 新定金;
  if (req.body.备注 !== undefined) 记录.备注 = String(req.body.备注 || '').trim();
  if (目标状态) 记录.状态 = 目标状态;

  const 变动 = [];
  if (新房号 !== 旧房号) 变动.push(`换房 ${旧房号}→${新房号}`);
  if (新入住日 !== 旧入住 || 新离店日 !== 旧离店) 变动.push(`日期 ${旧入住}~${旧离店}→${新入住日}~${新离店日}`);
  if (新金额 !== 旧金额) 变动.push(`金额 ¥${旧金额}→¥${新金额}`);
  if (目标状态 && 目标状态 !== 旧状态) 变动.push(`状态 ${旧状态}→${目标状态}`);
  if (!变动.length) 变动.push(改核心 ? '更新预订信息' : '修改预订备注/定金');
  记操作日志(data, 当前操作人(), '更新日租预订', `${记录.房号} (${记录.客户})`, 变动.join('，'));
  写数据(data);
  res.json({ ok: true, 记录 });
});
app.delete('/api/bookings/:id', (req, res) => {
  const data = 读数据();
  const id = Number(req.params.id);
  const 存在 = (data.日租预订 || []).find(x => x.id === id);
  if (!存在) return res.status(404).json({ 错误: '预订不存在' });
  data.日租预订 = data.日租预订.filter(x => x.id !== id);
  记操作日志(data, 当前操作人(), '删除日租预订', `${存在.房号} (${存在.客户})`, `${存在.入住日} ~ ${存在.离店日}`);
  写数据(data);
  res.json({ ok: true });
});

// 收支
app.get('/api/transactions', (req, res) => {
  const data = 读数据(); const 月份 = req.query.month || data.settings.当前月份;
  res.json(data.transactions.filter(t => (t.日期 || '').startsWith(月份)).sort((a, b) => (a.日期 || '').localeCompare(b.日期 || '')));
});
app.post('/api/transactions', (req, res) => {
  const data = 读数据();
  const 日检 = 校验日期(req.body.日期);
  if (!日检.ok) return res.status(400).json({ 错误: 日检.错误 });
  if (月份已锁定(data, 日检.值)) return res.status(400).json({ 错误: '该日期所在月已锁定，如需修改请先在设置里解锁' });
  const 验 = 解析有限金额(req.body.金额, { 允许负: false, 允许零: false, 字段: '支出金额' });
  if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
  const 记录 = { id: 新id(data.transactions), 日期: 日检.值, 事项: String(req.body.事项 || ''), 金额: 验.值 };
  if (req.body.备注 !== undefined) 记录.备注 = String(req.body.备注 || '');
  data.transactions.push(记录);
  记操作日志(data, 当前操作人(), '新增支出', `${记录.事项 || '支出'} (${记录.日期})`, `金额 ¥${记录.金额}`);
  写数据(data); res.json(记录);
});
app.delete('/api/transactions/:id', (req, res) => {
  const data = 读数据();
  const 记录 = data.transactions.find(t => t.id == req.params.id);
  if (记录 && 月份已锁定(data, 记录.日期)) return res.status(400).json({ 错误: '该支出所在月已锁定，如需修改请先在设置里解锁' });
  if (记录) {
    移入回收站(data, {
      类型: '支出',
      标题: 记录.事项 || '支出记录',
      摘要: `${记录.日期} · ¥${记录.金额}`,
      月份: String(记录.日期 || '').slice(0, 7),
      原数据: 记录,
    });
  }
  data.transactions = data.transactions.filter(t => t.id != req.params.id);
  if (记录) 记操作日志(data, 当前操作人(), '删除支出', `${记录.事项 || '支出'} (${记录.日期})`, `金额 ¥${记录.金额}`);
  写数据(data); res.json({ ok: true });
});

// 仅供核算弹窗修正异常使用（前端须带 核算修正: true）：只改金额 / 读数，不增不删；所在月已锁定则拒绝。正常记账仍用 POST / DELETE
app.put('/api/daily/:id', (req, res) => {
  const data = 读数据();
  if (!req.body.核算修正) return res.status(400).json({ 错误: '该接口仅供核算弹窗修正使用' });
  const 记录 = data.daily.find(d => d.id == req.params.id);
  if (!记录) return res.status(404).json({ 错误: '找不到该日租记录' });
  if (月份已锁定(data, 记录.日期)) return res.status(400).json({ 错误: '该日租账单所在月已锁定，如需修改请先在设置里解锁' });
  const 旧额 = Number(记录.金额) || 0;
  if (req.body.金额 !== undefined) {
    const 验 = 解析有限金额(req.body.金额, { 允许负: false, 允许零: false, 字段: '日租金额' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
    记录.金额 = 验.值;
    // 同步更新关联日租房态的金额，防日租时间线与收入明细脱节
    if (Array.isArray(data.日租房态)) {
      for (const 态 of data.日租房态) {
        if (态 && 态.日租id == 记录.id) 态.金额 = 验.值;
      }
    }
  }
  记操作日志(data, 当前操作人(), '核算修正日租', `${记录.房号 || '—'} (${记录.日期})`, `¥${旧额} → ¥${记录.金额}`);
  写数据(data); res.json(记录);
});
app.put('/api/transactions/:id', (req, res) => {
  const data = 读数据();
  if (!req.body.核算修正) return res.status(400).json({ 错误: '该接口仅供核算弹窗修正使用' });
  const 记录 = data.transactions.find(t => t.id == req.params.id);
  if (!记录) return res.status(404).json({ 错误: '找不到该支出记录' });
  if (月份已锁定(data, 记录.日期)) return res.status(400).json({ 错误: '该支出所在月已锁定，如需修改请先在设置里解锁' });
  const 旧额 = Number(记录.金额) || 0;
  if (req.body.金额 !== undefined) {
    const 验 = 解析有限金额(req.body.金额, { 允许负: false, 允许零: false, 字段: '支出金额' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
    记录.金额 = 验.值;
  }
  记操作日志(data, 当前操作人(), '核算修正支出', `${记录.事项 || '—'} (${记录.日期})`, `¥${旧额} → ¥${记录.金额}`);
  写数据(data); res.json(记录);
});
app.put('/api/meters/:id', (req, res) => {
  const data = 读数据();
  if (!req.body.核算修正) return res.status(400).json({ 错误: '该接口仅供核算弹窗修正使用' });
  const 记录 = data.meters.find(m => m.id == req.params.id);
  if (!记录) return res.status(404).json({ 错误: '找不到该抄表记录' });
  if (月份已锁定(data, 记录.日期)) return res.status(400).json({ 错误: '该抄表所在月已锁定，如需修改请先在设置里解锁' });
  for (const k of ['水表', '电表', '上月水表', '上月电表']) {
    if (req.body[k] === undefined) continue;
    if (req.body[k] === '' || req.body[k] === null) delete 记录[k];
    else {
      const 验 = 解析有限金额(req.body[k], { 允许负: false, 允许零: true, 字段: k });
      if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
      记录[k] = 验.值;
    }
  }
  // 读数改了，该房该月账单要重新发送（与新增抄表口径一致）
  const 抄表月 = String(记录.日期 || '').slice(0, 7);
  const 账单记录 = data.bills.find(b => b.房号 === 记录.房号 && b.月份 === 抄表月);
  if (账单记录) 账单记录.已发送 = false;
  记操作日志(data, 当前操作人(), '核算修正抄表', `${记录.房号} (${记录.日期})`, `水:${记录.水表 ?? '—'} 电:${记录.电表 ?? '—'}`);
  写数据(data); res.json(记录);
});

// 核算弹窗修正「新收押金」（押金 / 房卡押金）：只允许改当月入住、仍在租的房间。
// 已退房房间的押金与退还流水绑定，必须去退房详情修改，这里不接受。
app.put('/api/audit/deposit/:房号', (req, res) => {
  const data = 读数据();
  if (!req.body.核算修正) return res.status(400).json({ 错误: '该接口仅供核算弹窗修正使用' });
  const 月检 = 校验年月(req.body.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${月份}）已锁定，如需修改请先在设置里解锁` });
  if (req.body.押金收款日期 !== undefined && String(req.body.押金收款日期 || '').trim() !== '') {
    const 收日检 = 校验日期(req.body.押金收款日期);
    if (!收日检.ok) return res.status(400).json({ 错误: `押金收款日期：${收日检.错误}` });
  }
  const 房号 = req.params.房号;
  const 房 = data.rooms.find(r => r.房号 === 房号 && 租客存在(r));
  if (!房) return res.status(400).json({ 错误: '该房间已退房，押金请到退房详情修改' });
  const 起住月 = 推断本房起住月(data, 房);
  if ((起住月 && 起住月 > 月份) || String(房.入住日 || '').slice(0, 7) !== 月份) return res.status(400).json({ 错误: '该房间不是当月入住，押金计入入住月应付，请在入住月修改' });
  if (req.body.押金 !== undefined) {
    const 验 = 解析有限金额(req.body.押金, { 允许负: false, 允许零: true, 字段: '押金' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
    房.押金 = 验.值;
  }
  if (req.body.房卡押金 !== undefined) {
    const 验 = 解析有限金额(req.body.房卡押金, { 允许负: false, 允许零: true, 字段: '房卡押金' });
    if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
    房.房卡押金 = 验.值;
  }
  if (req.body.押金收款日期 !== undefined) 房.押金收款日期 = String(req.body.押金收款日期 || '').trim();
  // 新收押金变了，该房该月账单要重新发送
  const 账单记录 = data.bills.find(b => b.房号 === 房号 && b.月份 === 月份);
  if (账单记录) 账单记录.已发送 = false;
  记操作日志(data, 当前操作人(), '核算修正押金', `${房号} (${月份})`, `押金:${房.押金} 房卡:${房.房卡押金}`);
  写数据(data); res.json({ ok: true });
});

// 备忘录（全局常驻，与月份无关；未完成排前面，同组内新的在上）
function 备忘录排序(list) { return [...list].sort((a, b) => (a.完成 ? 1 : 0) - (b.完成 ? 1 : 0) || b.id - a.id); }
app.get('/api/memos', (req, res) => res.json(备忘录排序(读数据().备忘录)));
app.post('/api/memos', (req, res) => {
  const data = 读数据();
  const 内容 = String(req.body.内容 || '').trim();
  if (!内容) return res.status(400).json({ 错误: '内容不能为空' });
  const 记录 = { id: 新id(data.备忘录), 内容, 完成: false, 日期: 今天() };
  data.备忘录.push(记录); 写数据(data); res.json(记录);
});
app.put('/api/memos/:id', (req, res) => {
  const data = 读数据(); const i = data.备忘录.findIndex(m => m.id == req.params.id);
  if (i < 0) return res.status(404).json({ 错误: '备忘不存在' });
  const 补丁 = {};
  if ('内容' in (req.body || {})) 补丁.内容 = String(req.body.内容 ?? '').trim();
  if ('完成' in (req.body || {})) 补丁.完成 = Boolean(req.body.完成);
  if ('paper' in (req.body || {})) 补丁.paper = req.body.paper == null ? '' : String(req.body.paper);
  data.备忘录[i] = { ...data.备忘录[i], ...补丁, id: data.备忘录[i].id };
  写数据(data); res.json(data.备忘录[i]);
});
app.delete('/api/memos/:id', (req, res) => {
  const data = 读数据();
  const 目标 = data.备忘录.find(m => m.id == req.params.id);
  if (目标) {
    移入回收站(data, { 类型: '备忘录', 标题: '备忘便签', 摘要: String(目标.内容 || '').slice(0, 60), 原数据: 目标 });
  }
  data.备忘录 = data.备忘录.filter(m => m.id != req.params.id);
  写数据(data); res.json({ ok: true });
});

// 已离租房（退房/换房后房号已不在 rooms）当月仍留有 bills 记录，它们已核收/追缴的钱不能随房间消失：
// 补回实收 + 补缴，让「月租已收」在退房后不缩水。
function 离租房已收(data, 月份, 在租覆盖 = null) {
  const 在租 = 在租覆盖 instanceof Set ? 在租覆盖 : new Set(data.rooms.map(r => r.房号));
  let 合计 = 0;
  for (const b of data.bills) {
    if (b.月份 !== 月份) continue;
    if (在租.has(b.房号)) continue;
    合计 += (b.实收 || 0) + (b.补缴 || 0) + (b.补收押金 || 0);
  }
  // 新收押金：当月入住、后来退房的房间，押金+房卡押金也属于该月已收。
  // 退房后房号不在 rooms，得从退房记录的房间快照里补回来（否则 705 这种 8 月入住、9 月退房的房，押金会凭空从 8 月月租里消失）。
  // 传入 在租覆盖（来自月度快照的非退房在租房号）时，以该月真实在租边界为准，避免换房或同月重租房错算。
  for (const r of (data.退房记录 || [])) {
    if (在租.has(r.房号)) continue;
    合计 += 退房快照净押金(data, r, 月份);
    合计 += 本月倒补实收(r, 月份);
    if (String(r.日期 || '').slice(0, 7) === String(月份).slice(0, 7) && r.退房当月账单) {
      合计 += (Number(r.退房当月账单.实收) || 0) + (Number(r.退房当月账单.补缴) || 0) + (Number(r.退房当月账单.补收押金) || 0);
    }
  }
  // 离租房当月收到的预缴也不能随退房蒸发
  for (const p of (data.预缴记录 || [])) {
    if (p.月份 !== 月份 || 在租.has(p.房号)) continue;
    合计 += Number(p.金额) || 0;
  }
  return 舍入(合计);
}

function 快照行已收(b) {
  if (!b || b.状态 === '未出租') return 0;
  let 合计 = (Number(b.实收) || 0) + (Number(b.补缴) || 0) + (Number(b.新收押金) || 0) + (Number(b.预缴) || 0);
  if (Array.isArray(b.前任退房)) {
    for (const p of b.前任退房) {
      合计 += (Number(p.实收) || 0) + (Number(p.补缴) || 0) + (Number(p.新收押金) || 0) + (Number(p.预缴) || 0);
    }
  }
  return 合计;
}

// 某月月租已收 = 在租房的实收 + 补缴 + 新收押金 + 预缴 + 离租房的实收/补缴（整数分累加防浮点尾差）。
// 与 /api/summary、/api/settle 共用，保证「全部账单」「总账单」「固化」三处口径一致、实时联动。
function 算月已收(data, 月份) {
  const 列表 = 生成月度账单列表(data, 月份);
  const 已计房号 = new Set();
  const 到分 = v => Math.round((Number(v) || 0) * 100);
  let 月租已收分 = 0;
  for (const b of 列表) {
    if (b.状态 === '未出租') continue;
    已计房号.add(b.房号);
    月租已收分 += 到分(b.实收) + 到分(b.补缴) + 到分(b.新收押金) + 到分(b.预缴);
    if (Array.isArray(b.前任退房)) {
      for (const p of b.前任退房) 月租已收分 += 到分(p.实收) + 到分(p.补缴) + 到分(p.新收押金) + 到分(p.预缴);
    }
  }
  // 补充：当月入住或当月交预缴、但在 bills 中尚无记录便退房的房间（扣减本任补收防重复）
  for (const r of (data.退房记录 || [])) {
    if (已计房号.has(r.房号)) continue;
    月租已收分 += 到分(退房快照净押金(data, r, 月份));
  }
  for (const p of (data.预缴记录 || [])) {
    if (p.月份 !== 月份 || 已计房号.has(p.房号)) continue;
    月租已收分 += 到分(p.金额);
  }
  return 月租已收分 / 100;
}

// 「全部账单」数据：始终读取「历史总账单」里的固化数字（切月或确认核算结果后才写入，解锁或临时改动明细不直接改变全部账单）。
// 写死老月份（2024-03 ~ 2026-07，无实时数据）的支出字段里含了工资 4000，读出时减出来。
app.get('/api/history', (req, res) => {
  const data = 读数据();
  const 实时月 = new Set();
  for (const b of data.bills) if (b.月份) 实时月.add(b.月份);
  for (const d of data.daily) if (d.日期) 实时月.add(String(d.日期).slice(0, 7));
  for (const t of data.transactions) if (t.日期) 实时月.add(String(t.日期).slice(0, 7));
  res.json((data.历史总账单 || []).map(h => {
    const 有实时数据 = 实时月.has(h.月份);
    const 支出原始 = (h.支出 || 0) - (有实时数据 ? 0 : (h.月份 >= '2024-03' ? 4000 : 0));
    return {
      月份: h.月份,
      月租总收: h.月租 || 0,
      日租总收: h.日租 || 0,
      支出原始,
      工资: 月工资(data.settings, h.月份)
    };
  }).sort((a, b) => a.月份.localeCompare(b.月份)));
});

// 总览（第二层「总账单」）：直接实时引用第一层明细结果（锁定月读月度快照合计，未锁月现算；日租/支出直接读流水合计）
app.get('/api/summary', (req, res) => {
  const data = 读数据();
  const 月检 = 规范查询年月(req.query.month || data.settings.当前月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  let 月租已收 = 0; const 欠费 = [], 空置 = [], 数据不齐 = [];
  // 空置 = 房源清单 − 在租房号 − 日租房/自住房（日租、自住房不显示为空置）
  const 在租房号 = new Set(data.rooms.map(r => r.房号));
  const 脏房 = new Set(data.settings.空置脏房 || []);
  for (const 源 of data.房源) {
    if (在租房号.has(源.房号)) continue;
    if (源.房型 === '日租' || 源.房型 === '自住房') continue;
    空置.push({ 房号: 源.房号, 脏: 脏房.has(源.房号) });
  }
  for (const 房 of data.rooms) {
    const 缺 = 缺项(房);
    if (缺.length) 数据不齐.push({ 房号: 房.房号, 缺失: 缺 });
    const 账单 = 生成账单(data, 房, 月份);
    // 待发送（抄表未发账单）无条件列入；否则只列未交/欠款且（已抄表 或 尚有欠款）的房，纯未抄表无结转不在总览列
    if (!缺.length && (账单.待发送 || ((账单.状态 === '未交' || 账单.状态 === '欠款') && (账单.可计算 || 账单.欠款 > 0)))) 欠费.push(账单);
  }
  const 锁快照 = 月份已锁定(data, 月份) ? (data.月度快照 || []).find(k => k.月份 === 月份) : null;
  月租已收 = 锁快照
    ? 舍入((锁快照.账单 || []).filter(b => b.状态 !== '未出租').reduce((s, b) => s + 快照行已收(b), 0))
    : 算月已收(data, 月份);
  const 日租已收 = data.daily.filter(d => (d.日期 || '').startsWith(月份)).reduce((s, d) => s + (Number(d.金额) || 0), 0);
  const 支出 = data.transactions.filter(t => (t.日期 || '').startsWith(月份)).reduce((s, t) => s + (Number(t.金额) || 0), 0);
  const 工资 = 月工资(data.settings, 月份); // 工资：按「设置 → 数据 → 工资变量」的分段计算
  res.json({ 月份, 月租已收: 舍入(月租已收), 日租已收: 舍入(日租已收), 支出: 舍入(支出), 工资, 合计: 舍入(月租已收 + 日租已收 - 支出 - 工资), 欠费, 空置, 数据不齐 });
});

// 切换空置房脏/净标记：点一下标「脏房」（黄色），再点一下回「净房」（无色）。房号存在性由前端按房源清单约束
app.post('/api/vacant/toggle', (req, res) => {
  const data = 读数据();
  const 房号 = String(req.body.房号 || '');
  if (!房号) return res.status(400).json({ 错误: '缺少房号' });
  if (!data.settings.空置脏房) data.settings.空置脏房 = [];
  const 列表 = data.settings.空置脏房;
  const i = 列表.indexOf(房号);
  if (i >= 0) 列表.splice(i, 1); else 列表.push(房号);
  写数据(data);
  res.json({ 房号, 脏: i < 0 });
});

// 固化月度总账单：把某月总账单写入历史总账单 + 固化账单明细快照（切月时调用，也可用于「重新锁定某月」）
function 切月数据自检(data, 月份, 记录, 快照) {
  const 差异 = [];
  // 只统计「在租/未出租」行；「已退房」行的收款由 离租房已收 统一计入，否则离租部分会被重复计算
  const 快照账单 = 快照 && Array.isArray(快照.账单) ? 快照.账单 : [];
  const 该月在租行 = 快照账单.filter(b => b.状态 !== '未出租' && b.状态 !== '已退房');
  const 快照在租 = 舍入(该月在租行.reduce((s, b) => s + 快照行已收(b), 0));
  const 离租额 = 舍入(离租房已收(data, 月份, new Set(该月在租行.map(b => b.房号))));
  const 核对月租 = 舍入(快照在租 + 离租额);
  if (Math.abs(核对月租 - (Number(记录.月租) || 0)) > 0.5) {
    差异.push(`月租不一致：历史总账单 ¥${记录.月租}，快照(¥${快照在租}) + 离租补回(¥${离租额}) = ¥${核对月租}`);
  }
  const 核对日租 = 舍入(data.daily.filter(d => (d.日期 || '').startsWith(月份)).reduce((s, d) => s + (Number(d.金额) || 0), 0));
  if (Math.abs(核对日租 - (Number(记录.日租) || 0)) > 0.5) {
    差异.push(`日租不一致：历史总账单 ¥${记录.日租}，日租流水合计 ¥${核对日租}`);
  }
  const 核对支出 = 舍入(data.transactions.filter(t => (t.日期 || '').startsWith(月份)).reduce((s, t) => s + (Number(t.金额) || 0), 0));
  if (Math.abs(核对支出 - (Number(记录.支出) || 0)) > 0.5) {
    差异.push(`支出不一致：历史总账单 ¥${记录.支出}，支出流水合计 ¥${核对支出}`);
  }
  return { 通过: 差异.length === 0, 差异列表: 差异 };
}
function 是写死历史月(data, 月份) {
  if (!月份 || 月份 === data.settings.当前月份) return false;
  const 有历史 = (data.历史总账单 || []).some(h => h.月份 === 月份);
  const 有实时 = (data.bills || []).some(b => b.月份 === 月份)
    || (data.daily || []).some(d => String(d.日期 || '').startsWith(月份))
    || (data.transactions || []).some(t => String(t.日期 || '').startsWith(月份));
  return 有历史 && !有实时;
}
// 核算报错的文字原因：用切月快照逐项对比，指出是哪一项改动造成的，而不是泛泛地提示「去核对」
function 核算差异原因(b, 原, 应付, 差, 状态, 欠款额) {
  const 已收 = (Number(b.实收) || 0) + (Number(b.补缴) || 0);
  const 项 = [['房租', '房租'], ['管理费', '管理费'], ['水费', '水费'], ['电费', '电费'], ['房间损耗', '房间损耗'], ['结转', '结转'], ['实收', '实收'], ['补缴', '补缴'], ['转下月', '转下月']];
  const 变 = [];
  if (原) for (const [名, 键] of 项) {
    const 旧 = Number(原[键]) || 0, 新 = Number(b[键]) || 0;
    if (Math.abs(新 - 旧) > 0.01) 变.push(`${名} ¥${旧} → ¥${新}`);
  }
  const 式 = `应付 ¥${应付} = 房租 ¥${b.房租 || 0} + 管理费 ¥${b.管理费 || 0} + 水费 ¥${b.水费 || 0} + 电费 ¥${b.电费 || 0} + 房间损耗 ¥${b.房间损耗 || 0} + 押金 ¥${Number(b.押金应付) || 0}` + (Number(b.结转) > 0 ? `（另上月结转 ¥${b.结转}，未付 ¥${b.结转未付 ?? b.结转}）` : '');
  let 文;
  if (状态 === '欠款') {
    const 滚存 = Number(b.转下月) || 0;
    文 = 滚存 > 0
      ? `欠款按切月时固化的「转下月」¥${滚存} 计算，核对：已收（实收 ¥${Number(b.实收) || 0} + 补缴 ¥${Number(b.补缴) || 0} = ¥${已收}）+ 欠款 ¥${滚存} = ¥${已收 + 滚存}，比应付 ¥${应付} ${差 > 0 ? '多' : '少'} ¥${舍入(Math.abs(差))}。`
      : `欠款按「应付 − 已收」计算，核对：已收（实收 ¥${Number(b.实收) || 0} + 补缴 ¥${Number(b.补缴) || 0} = ¥${已收}）+ 欠款 ¥${欠款额} = ¥${已收 + 欠款额}，比应付 ¥${应付} ${差 > 0 ? '多' : '少'} ¥${舍入(Math.abs(差))}。`;
  } else {
    文 = `实收（含补缴）¥${已收} 比应付 ¥${应付} ${差 > 0 ? '多' : '少'} ¥${舍入(Math.abs(差))}。`;
  }
  let 判断;
  if (!原) 判断 = '本月没有切月快照可对比，无法判断是哪一步改动造成的，请以实际收款为准修正。';
  else if (变.length) 判断 = `与切月时相比，改动过的项目：${变.join('；')}。差额主要由这些改动造成：切月后改了这些金额，但已固化的欠款/收款没有同步。`;
  else 判断 = '与切月时相比，应付各项没有变化，所以问题在收款或欠款记录本身（实收/补缴录入有误，或切月时欠款就算错了）。';
  // 分三段返回（用换行分隔），界面按段落显示
  return [`${式}。`, 文, 判断].join('\n');
}

// ============ 上月结转核对：本月「结转」应等于上月「转下月」 ============
function 月有账单(data, 月) {
  if (月份已锁定(data, 月)) return (data.月度快照 || []).some(k => k.月份 === 月 && Array.isArray(k.账单) && k.账单.length);
  return data.bills.some(b => b.月份 === 月);
}
function 取结转字段(data, 房号, 月) {
  if (月份已锁定(data, 月)) {
    const 快 = (data.月度快照 || []).find(k => k.月份 === 月);
    const r = 快 && (快.账单 || []).find(b => b.房号 === 房号 && b.状态 !== '未出租');
    return r ? { 结转: Number(r.结转) || 0, 转下月: Number(r.转下月) || 0, 有记录: true } : { 结转: 0, 转下月: 0, 有记录: false };
  }
  const r = data.bills.find(b => b.房号 === 房号 && b.月份 === 月);
  return r ? { 结转: Number(r.结转) || 0, 转下月: Number(r.转下月) || 0, 有记录: true } : { 结转: 0, 转下月: 0, 有记录: false };
}
// 返回 { 跳过: 原因 | null, 行: [...] }
// 上月整月无账单 → 跳过（无法核对）；上月有账单但本户无记录 → 上月空房，应为 0
// 在退房记录里找「欠款对冲金额 = 金额」的记录，只认参考月前两个月内的退房；唯一匹配才返回，多条或没有都返回 null（交人工）
function 找退房对冲(data, 房号, 金额, 参考月) {
  if (!(金额 > 0.01)) return null;
  const 可能月 = [加月(参考月, -2), 加月(参考月, -1), 参考月];
  const 候选 = (data.退房记录 || []).filter(r => r.房号 === 房号
    && 可能月.includes(String(r.日期 || '').slice(0, 7))
    && (Math.abs((Number(r.欠款对冲) || 0) - 金额) < 0.01
      || Math.abs((Number(r.欠款对冲明细 && r.欠款对冲明细.上月结转) || 0) - 金额) < 0.01));
  return 候选.length === 1 ? 候选[0] : null;
}
function 结转核对(data, 月份) {
  const 上月 = 加月(月份, -1);
  if (!月有账单(data, 上月)) return { 跳过: `上月（${上月}）没有账单记录，无法核对结转，本月结转保留手动值`, 行: [] };
  const 房号们 = new Set([
    ...data.rooms.map(r => r.房号),
    ...data.bills.filter(b => b.月份 === 月份 || b.月份 === 上月).map(b => b.房号),
  ]);
  const 行 = [];
  for (const 房号 of 房号们) {
    const 现房 = data.rooms.find(r => r.房号 === 房号);
    const 现起住月 = 现房 ? 推断本房起住月(data, 现房) : '';
    const 房 = (现房 && (!现起住月 || 现起住月 <= 月份)) ? 现房 : 找换房原快照(data, 房号, 月份);
    const 在租 = !!(房 && 租客存在(房));
    const 本 = 取结转字段(data, 房号, 月份);
    const 换入原房 = (!房 || (现起住月 && 现起住月 !== 月份))
      ? ''
      : ((现房 && 现房.换自房号 && 现起住月 === 月份) ? 现房.换自房号 : ((data.换房记录 || []).find(c => c.新房号 === 房号 && String(c.日期 || '').slice(0, 7) === 月份)?.原房号 || ''));
    const 前 = 取结转字段(data, 换入原房 || 房号, 上月);
    const 入住月 = 房 ? (推断本房起住月(data, 房) || (房.入住日 ? String(房.入住日).slice(0, 7) : '')) : '';
    if (!在租 && !本.有记录) {
      const 当月换出 = (data.换房记录 || []).some(c => c.原房号 === 房号 && String(c.日期 || '').slice(0, 7) === 月份);
      if (当月换出) continue; // 本月已换入新房，上月转下月由新房承接，不再误报退房欠款
      if (前.转下月 > 0 && !找退房对冲(data, 房号, 前.转下月, 月份)) 行.push({ 房号, 类型: '退房欠款', 上月转下月: 前.转下月, 本月结转: 0, 应为: null, 差异: null, 说明: '已退房，欠款无处结转，请到退房详情处理' });
      continue;
    }
    if (在租 && 入住月 === 月份 && !换入原房) {
      const 对冲记 = 本.结转 > 0.01 ? 找退房对冲(data, 房号, 本.结转, 月份) : null;
      if (对冲记) { 行.push({ 房号, 类型: '旧欠款已对冲', 上月转下月: 前.转下月, 本月结转: 本.结转, 应为: 0, 差异: 舍入(本.结转), 说明: `旧租客欠款 ¥${本.结转} 已在 ${对冲记.日期} 的退租单对冲，结转应清零` }); continue; }
      // 入住前有过退房（且退房日早于本户入住日）：旧租客的欠款按退租单结清，不转给新租客
      const 入住日 = 房 && 房.入住日 ? String(房.入住日).slice(0, 10) : '';
      const 前退房 = 入住日 ? (data.退房记录 || []).filter(r => r.房号 === 房号 && String(r.日期 || '') < 入住日 && String(r.日期 || '').slice(0, 7) >= 加月(月份, -2)).sort((a, b) => String(b.日期).localeCompare(String(a.日期)))[0] : null;
      if (前退房) {
        if (本.结转 > 0.01) 行.push({ 房号, 类型: '旧租客欠款（退房已结清）', 上月转下月: 前.转下月, 本月结转: 本.结转, 应为: 0, 差异: 舍入(本.结转), 说明: `${前退房.日期} 退房，旧租客欠款 ¥${本.结转} 按退租单结清，不结转给新租客` });
        continue; // 若本月结转已为 0，说明新租客未带旧欠款，属正常换租，不再误报
      }
      if (前.转下月 > 0) 行.push({ 房号, 类型: '旧欠款待处理', 上月转下月: 前.转下月, 本月结转: 本.结转, 应为: null, 差异: null, 说明: '上一租客的欠款，本月新租，需人工处理' });
      else if (Math.abs(本.结转) > 0.01) 行.push({ 房号, 类型: '本月新租', 上月转下月: 0, 本月结转: 本.结转, 应为: 0, 差异: 舍入(本.结转), 说明: '新租户不应有结转' });
      continue;
    }
    const 应为 = 前.转下月 > 0 ? 舍入(前.转下月) : 0;
    const 差 = 舍入(本.结转 - 应为);
    if (Math.abs(差) > 0.01) 行.push({ 房号, 类型: 前.转下月 > 0 ? '正常结转' : '上月无欠款', 上月转下月: 前.转下月, 本月结转: 本.结转, 应为, 差异: 差, 说明: 前.转下月 > 0 ? '应与上月转下月一致' : '上月无欠款，结转应为 0' });
  }
  return { 跳过: null, 行 };
}
// 交租日异常：已锁定月的快照里，某户交租日号数 = 当前租客的交租日（当前租客在本月之后才入住），疑似把新租客的号数串进了旧账单
function 交租日异常(data, 月份) {
  const 快照 = (data.月度快照 || []).find(k => k.月份 === 月份);
  if (!快照 || !Array.isArray(快照.账单)) return [];
  const 行 = [];
  for (const 行账 of 快照.账单) {
    if (!行账.交租日期 || 行账.状态 === '未出租' || 行账.状态 === '已退房') continue;
    const 房 = data.rooms.find(r => r.房号 === 行账.房号);
    if (!房 || !租客存在(房) || !房.入住日) continue;
    const 起住月 = 推断本房起住月(data, 房) || String(房.入住日).slice(0, 7);
    if (起住月 <= 月份) continue; // 当前租客在本月或之前已住进本房，快照号数不是串来的
    const 快照日 = Number(String(行账.交租日期).slice(8, 10));
    if (快照日 === 交租日(房)) 行.push({ 房号: 行账.房号, 快照交租日期: 行账.交租日期, 当前入住日: 房.入住日, 说明: `该月快照的交租日 ${快照日} 号与当前租客（${房.入住日} 入住）相同，疑似串入新租客的交租日，请填写旧租客正确的交租日` });
  }
  return 行;
}
// 修正交租日：写入账单的「交租日覆盖」；已锁定月同时改快照里的交租日期，之后不再串
app.post('/api/audit/fix-rentday', (req, res) => {
  const data = 读数据();
  if (需要二次验密拦截(req, res, data)) return;
  const { 月份, 日 } = req.body;
  const 房检 = 校验合法且存在房号(data, req.body && req.body.房号);
  if (!房检.ok) return res.status(400).json({ 错误: 房检.错误 });
  const 房号 = 房检.值;
  const 月检 = 规范查询年月(月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 规范月 = 月检.值;
  if (是写死历史月(data, 规范月)) return res.status(400).json({ 错误: `月份 ${规范月} 为历史汇总数据，锁死不可修改` });
  if (月份已锁定(data, 规范月)) return res.status(400).json({ 错误: `该月（${规范月}）已锁定，请先在设置里解锁后再修改交租日` });
  const 号 = Math.round(Number(日));
  if (!(号 >= 1 && 号 <= 31)) return res.status(400).json({ 错误: '交租日须为 1–31 号' });
  const 有效号 = 当月有效日(规范月, 号) || 号;
  const 新交租日期 = `${规范月}-${String(有效号).padStart(2, '0')}`;
  const 快照 = (data.月度快照 || []).find(k => k.月份 === 规范月);
  if (快照 && Array.isArray(快照.账单)) for (const 行账 of 快照.账单) if (行账.房号 === 房号) { 行账.交租日 = 有效号; 行账.交租日期 = 新交租日期; }
  let 记 = data.bills.find(b => b.房号 === 房号 && b.月份 === 规范月);
  if (!记) { 记 = { id: 新id(data.bills), 房号, 月份: 规范月, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', 补缴: 0, 结转: 0, 转下月: 0 }; data.bills.push(记); }
  记.交租日覆盖 = 有效号;
  记操作日志(data, 当前操作人(), '修正交租日', `${房号} (${规范月})`, `交租日改为 ${有效号} 号`);
  写数据(data);
  res.json({ 房号, 月份: 规范月, 交租日: 有效号 });
});
// 用新版本覆盖旧退租单：金额按重算结果更新（同步退还流水），其余字段保持原样；标记结算版本=2
app.post('/api/audit/refresh-checkouts', (req, res) => {
  const data = 读数据();
  const { 月份 } = req.body;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${String(月份).slice(0, 7)}）已锁定，请先解锁` });
  const 差 = 退房结算差异(data, 月份);
  for (const x of 差) {
    const 记 = data.退房记录.find(r => r.id === x.id);
    if (!记) continue;
    记.退入金额 = x.新;
    if (记.流水id) {
      const 流 = data.transactions.find(t => t.id === 记.流水id);
      if (x.新 > 0 && 流) 流.金额 = x.新;                                  // 仍是退还：同步金额
      else if (流) { data.transactions = data.transactions.filter(t => t.id !== 记.流水id); delete 记.流水id; } // 变成补缴：没有实退，删退还流水
    } else if (x.新 > 0) {
      // 原先 ≤ 0 无流水，重算后变成 > 0 需要实退：补记一条退房退还支出流水并挂接流水id
      const 新流 = { id: 新id(data.transactions), 日期: 记.日期 || 今天(), 事项: `${记.房号}退房退还`, 金额: x.新 };
      data.transactions.push(新流);
      记.流水id = 新流.id;
    }
  }
  for (const r of data.退房记录) if (String(r.日期 || '').slice(0, 7) === 月份) r.结算版本 = 2;
  记操作日志(data, 当前操作人(), '更新退租单', 月份, `更新 ${差.length} 张退租单金额，其余版本升级为 2`);
  写数据(data);
  res.json({ 同步: 差.length });
});
app.post('/api/bills/sync-carry', (req, res) => {
  const data = 读数据();
  const { 月份, 房号列表 } = req.body;
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `该月（${String(月份).slice(0, 7)}）已锁定，如需修改请先解锁` });
  const 核 = 结转核对(data, 月份);
  if (核.跳过) return res.status(400).json({ 错误: 核.跳过 });
  const 行 = core_filter(核.行, 房号列表);
  for (const r of 行) {
    let 记录 = data.bills.find(b => b.房号 === r.房号 && b.月份 === 月份);
    if (!记录) { 记录 = { id: 新id(data.bills), 房号: r.房号, 月份, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', 补缴: 0, 结转: 0, 转下月: 0 }; data.bills.push(记录); }
    记录.结转 = r.应为;
    if (记录.已发送) { 记录.已发送 = false; delete 记录.发送快照; delete 记录.发送时补缴; }
  }
  记操作日志(data, 当前操作人(), '同步结转', 月份, `同步 ${行.length} 户：${行.map(r => r.房号).join('、') || '无'}`);
  写数据(data);
  res.json({ 同步: 行.length });
});
function core_filter(行, 房号列表) {
  return 行.filter(r => r.应为 !== null && r.差异 !== null && (!Array.isArray(房号列表) || 房号列表.includes(r.房号)));
}

// 退租单按「旧记录的原始输入」重算退入金额（水电/押金/损耗/卫生费/对冲都是存下来的真实数字，不改）
function 重算退入(记) {
  return 取整元((Number(记.押金) || 0) + (Number(记.房卡押金) || 0) + (Number(记.留存金额) || 0) - (Number(记.水电总额) || 0) - (Number(记.退房卫生费) || 0) - (Number(记.房间损耗) || 0) - (Number(记.欠款对冲) || 0));
}
function 检查当月疑似重复流水(data, 月份) {
  const 结果 = [];
  const 归组提示 = (表名, 列表, 键函数, 描述函数) => {
    const map = new Map();
    for (const item of 列表) {
      const k = 键函数(item);
      if (!k) continue;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(item);
    }
    for (const [, arr] of map) {
      if (arr.length > 1) {
        结果.push({ 类型: 表名, 笔数: arr.length, 摘要: 描述函数(arr[0], arr.length) });
      }
    }
  };
  归组提示('月账单重复键', (data.bills || []).filter(b => b.月份 === 月份), b => (b.房号 ? `${b.房号}|${b.月份}` : ''), (b, n) => `${b.房号} (${b.月份}) 存在 ${n} 条月账单记录`);
  归组提示('日租', (data.daily || []).filter(d => String(d.日期 || '').startsWith(月份)), d => `${d.日期}|${d.房号 || ''}|${Number(d.金额) || 0}`, (d, n) => `${d.日期} · ${d.房号 || '—'} · ¥${d.金额}（共 ${n} 笔）`);
  归组提示('支出', (data.transactions || []).filter(t => String(t.日期 || '').startsWith(月份)), t => `${t.日期}|${String(t.事项 || '').trim()}|${Number(t.金额) || 0}`, (t, n) => `${t.日期} · ${t.事项 || '支出'} · ¥${t.金额}（共 ${n} 笔）`);
  归组提示('预缴', (data.预缴记录 || []).filter(p => String(p.月份) === 月份), p => `${p.房号}|${p.类型 || '房租'}|${Number(p.金额) || 0}`, (p, n) => `${p.房号} · ${p.类型 || '房租'} · ¥${p.金额}（共 ${n} 笔）`);
  const 当月追缴 = [];
  for (const b of (data.bills || [])) {
    if (b.月份 !== 月份 || !Array.isArray(b.补缴明细)) continue;
    for (const x of b.补缴明细) if (x && Number(x.金额) > 0) 当月追缴.push({ 房号: b.房号, 日期: x.日期 || 月份, 金额: Number(x.金额) });
  }
  归组提示('追缴', 当月追缴, x => `${x.房号}|${x.日期}|${x.金额}`, (x, n) => `${x.房号} · ${x.日期} 追缴 · ¥${x.金额}（共 ${n} 笔）`);
  归组提示('抄表', (data.meters || []).filter(m => String(m.日期 || '').startsWith(月份)), m => `${m.房号}|${m.日期}|${m.水表 ?? ''}|${m.电表 ?? ''}`, (m, n) => `${m.房号} · ${m.日期} 同读数抄表（共 ${n} 笔）`);
  归组提示('退房', (data.退房记录 || []).filter(r => String(r.日期 || '').startsWith(月份)), r => `${r.房号}|${r.日期}|${Number(r.退入金额) || 0}`, (r, n) => `${r.房号} · ${r.日期} 退房 · ¥${r.退入金额 || 0}（共 ${n} 笔）`);
  return 结果;
}
function 退房结算差异(data, 月份) {
  return (data.退房记录 || []).filter(r => String(r.日期 || '').slice(0, 7) === 月份)
    .map(r => ({ id: r.id, 房号: r.房号, 日期: r.日期, 旧: Number(r.退入金额) || 0, 新: 重算退入(r) }))
    .filter(x => x.旧 !== x.新);
}
function 核算月份差异(data, 月份) {
  const 现算月租 = 舍入(算月已收(data, 月份));
  const 现算日租 = 舍入(data.daily.filter(d => (d.日期 || '').startsWith(月份)).reduce((s, d) => s + (Number(d.金额) || 0), 0));
  const 现算支出 = 舍入(data.transactions.filter(t => (t.日期 || '').startsWith(月份)).reduce((s, t) => s + (Number(t.金额) || 0), 0));
  const 旧记录 = (data.历史总账单 || []).find(h => h.月份 === 月份) || null;
  const 旧汇总 = 旧记录 ? { 月租: Number(旧记录.月租) || 0, 日租: Number(旧记录.日租) || 0, 支出: Number(旧记录.支出) || 0 } : { 月租: 0, 日租: 0, 支出: 0 };
  const 新汇总 = { 月租: 现算月租, 日租: 现算日租, 支出: 现算支出 };
  const 汇总差异 = [];
  for (const 项 of ['月租', '日租', '支出']) {
    const 差额 = 舍入(新汇总[项] - 旧汇总[项]);
    if (Math.abs(差额) > 0.01) 汇总差异.push({ 项目: 项, 旧值: 旧汇总[项], 新值: 新汇总[项], 差额 });
  }
  const 现算账单 = 生成月度账单列表(data, 月份);

  // 第一条核验：逐房核对「本月应付（房租+管理费+水费+电费+损耗+押金） vs 本月已收 + 本月欠款」，上月结转单独核对（见下方结转核对）
  const 第一条异常 = [];
  const 平账明细 = [];
  for (const b of 现算账单) {
    if (b.状态 === '未出租') continue;
    // 已退房房间：退房当月走退房单结算可跳过；但退房之前的历史月（当时还在正常租住且有完整还原账单）同样必须纳入核验
    const 是退房前历史月 = b.状态 === '已退房' && b.可计算 && b.退房日期 && String(b.退房日期).slice(0, 7) > 月份;
    if (b.状态 === '已退房' && !是退房前历史月) continue;
    const 核态 = 是退房前历史月 ? (b.当月状态 || '已核收') : b.状态;
    if (核态 === '未交' && !b.可计算) continue; // 本月未抄表且非新租：尚未出账单
    if (核态 === '欠款' && !b.可计算) continue; // 未抄表的上月结转欠款：无本月应付可核对，不能拿 0 当应付
    const 应付 = Number(b.应付租金) || 0;
    const 实收 = Number(b.实收) || 0;
    const 补缴 = Number(b.补缴) || 0;
    const 欠款 = Number(b.欠款) || 0;
    const 转下月 = Number(b.转下月) || 0;
    const 已收本账 = b.已收 != null ? 舍入(Number(b.已收)) : 舍入(实收 + 补缴);
    let 问题 = '';
    let 差 = 0;
    // 本月口径：本月可用 = 已收 − 冲上月结转；本月应欠 = 应付 − 本月可用；应欠合计 = 上月结转未付 + 本月应欠
    const 冲结转 = Number(b.冲结转) || 0;
    const 本月可用 = b.本月可用 != null ? 舍入(Number(b.本月可用)) : 舍入(已收本账 - 冲结转);
    const 结转未付 = Number(b.结转未付) || 0;
    const 应欠本月 = Math.max(0, 舍入(应付 - 本月可用));
    const 应欠合计 = 舍入(结转未付 + 应欠本月);
    const 新押 = Number(b.新收押金) || 0;
    const 收款说明 = `已收 ¥${已收本账}（实收 ¥${实收} + 补缴 ¥${补缴}${新押 > 0 ? ` + 押金 ¥${新押}` : ''}）`;
    if (核态 === '未交') {
      // 未交状态只检查是否误录了实收/补缴，不把当月新租自动计入的押金误报成已收
      const 录入收款 = 舍入(实收 + 补缴);
      if (录入收款 > 0.01) {
        差 = 录入收款;
        问题 = `状态为「未交」，但已录入实收/补缴 ¥${录入收款}`;
      }
    } else if (核态 === '已核收') {
      if (b.平账) {
        const 平差 = 舍入(本月可用 - 应付 - 结转未付);
        if (Math.abs(平差) > 1) {
          平账明细.push({ 房号: b.房号, 应付, 已收: 已收本账, 差额: 平差, 说明: 平差 < 0 ? `平账抹平少收 ¥${Math.abs(平差)}` : `平账抹平多收 ¥${平差}` });
        }
      } else {
        if (转下月 > 0.01) {
          差 = 转下月;
          问题 = `已核收但仍有滚存欠款 ¥${转下月}，请撤回强制核收或改为欠款状态`;
        } else if (结转未付 > 0.01) {
          差 = 结转未付;
          问题 = `已核收但上月结转仍有 ¥${结转未付} 未付`;
        } else {
          差 = 舍入(本月可用 - 应付);
          if (Math.abs(差) > 1) {
            问题 = 差 > 0
              ? `${收款说明}比本月应付 ¥${应付} 多出 ¥${差}，与租客账单不符`
              : `${收款说明}比本月应付 ¥${应付} 少了 ¥${Math.abs(差)}，且未记欠款/平账`;
          }
        }
      }
    } else if (核态 === '欠款') {
      const 欠款额 = 转下月 > 0 ? 转下月 : 应欠合计;
      差 = 舍入(欠款额 - 应欠合计);
      if (欠款额 < 0 || Math.abs(差) > 1) {
        问题 = `欠款 ¥${欠款额} 与应欠 ¥${应欠合计}（本月 ¥${应欠本月} + 上月结转未付 ¥${结转未付}）不符` + (转下月 > 0 ? '。滚存金额已固化，收款后需重新核对' : '');
      } else if (本月可用 - 应付 > 1) {
        差 = 舍入(本月可用 - 应付);
        问题 = `${收款说明}比本月应付 ¥${应付} 多出 ¥${差}，与租客账单不符`;
      }
    }
    // 补充核对：租客账单展示应付（扣除发送前早补押金/早补结转/早补本金 + 押金未付）是否与「发送后实收 + 应欠 + 押金未付」一致
    if (!问题 && !b.平账 && (核态 === '已核收' || 核态 === '欠款')) {
      const 结转 = Number(b.结转) || 0;
      const 早补结转 = Math.min(结转, Number(b.早补结转) || 0);
      const 早补押金 = Math.max(0, Number(b.早补押金) || 0);
      const 早补本金 = Math.min(Math.max(0, Number(b.早补本金) || 0), Math.max(0, 应付 - 早补押金));
      const 押金未付 = Math.max(0, Number(b.押金未付) || 0);
      const 账单应付 = 舍入(Math.max(0, 应付 - 早补押金 - 早补本金) + Math.max(0, 结转 - 早补结转) + 押金未付);
      const 发送后已收 = 舍入(已收本账 - 早补结转 - 早补押金 - 早补本金);
      const 账单收欠 = 舍入(发送后已收 + 应欠合计 + 押金未付);
      const 账单差 = 舍入(账单应付 - 账单收欠);
      if (Math.abs(账单差) > 1) {
        差 = 账单差;
        问题 = `租客账单应付 ¥${账单应付} 与发送后收欠合计 ¥${账单收欠}（实收 ¥${发送后已收} + 欠款 ¥${应欠合计} + 押金未结清 ¥${押金未付}）相差 ¥${Math.abs(账单差)}`;
      }
    }
    if (问题) {
      const 快照账单 = (data.解锁前快照 && data.解锁前快照[月份] && data.解锁前快照[月份].账单)
        || ((data.月度快照 || []).find(k => k.月份 === 月份) || {}).账单 || [];
      const 原 = 快照账单.find(x => x.房号 === b.房号) || null;
      const 解析 = 核算差异原因(b, 原, 应付, 差, b.状态, (转下月 > 0 ? 转下月 : 欠款));
      第一条异常.push({
        房号: b.房号, 状态: b.状态, 房租: b.房租 || 0, 管理费: b.管理费 || 0,
        水费: b.水费 || 0, 电费: b.电费 || 0, 房间损耗: b.房间损耗 || 0, 结转: b.结转 || 0,
        应付: 应付, 实收, 补缴, 新收押金: b.新收押金 || 0, 预缴: b.预缴 || 0, 欠款: 转下月 > 0 ? 转下月 : 欠款,
        差额: 差, 问题, 解析
      });
    }
  }

  const 参考快照 = (data.月度快照 || []).find(k => k.月份 === 月份) || (data.解锁前快照 && data.解锁前快照[月份]) || null;
  const 房间差异 = [];
  if (参考快照 && Array.isArray(参考快照.账单)) {
    const 合计额 = b => 舍入(快照行已收(b));
    const 前任收 = b => Array.isArray(b && b.前任退房)
      ? 舍入(b.前任退房.reduce((s, p) => s + (Number(p.实收) || 0) + (Number(p.补缴) || 0) + (Number(p.新收押金) || 0) + (Number(p.预缴) || 0), 0))
      : 0;
    const 旧Map = new Map(参考快照.账单.map(b => [b.房号, b]));
    const 新Map = new Map(现算账单.map(b => [b.房号, b]));
    const 全部房号 = [...new Set([...旧Map.keys(), ...新Map.keys()])];
    for (const 房号 of 全部房号) {
      const 旧b = 旧Map.get(房号);
      const 新b = 新Map.get(房号);
      const 旧额 = 旧b ? 合计额(旧b) : 0;
      const 新额 = 新b ? 合计额(新b) : 0;
      const 旧态 = 旧b ? 旧b.状态 : '无记录';
      const 新态 = 新b ? 新b.状态 : '无记录';
      const 差 = 舍入(新额 - 旧额);
      if (Math.abs(差) > 0.01 || 旧态 !== 新态) {
        // 解析原因：合计 = 实收 + 补缴 + 新收押金 + 预缴 + 前任退房收款，列出前后真正变化的分项
        const 分项差 = ['实收', '补缴', '新收押金', '预缴'].map(k => ({
          项: k, 旧: Number((旧b || {})[k]) || 0, 新: Number((新b || {})[k]) || 0,
        })).filter(x => Math.abs(x.新 - x.旧) > 0.005);
        const 旧前 = 前任收(旧b), 新前 = 前任收(新b);
        if (Math.abs(新前 - 旧前) > 0.005) 分项差.push({ 项: '前任退房收款', 旧: 旧前, 新: 新前 });
        房间差异.push({ 房号, 旧状态: 旧态, 新状态: 新态, 旧合计: 旧额, 新合计: 新额, 差额: 差, 分项差, 无快照: !旧b, 无现算: !新b });
      }
    }
  }
  const 快照月租 = 参考快照 && Array.isArray(参考快照.账单)
    ? 舍入(参考快照.账单.filter(b => b.状态 !== '未出租').reduce((s, b) => s + 快照行已收(b), 0))
    : null;
  const 快照不一致 = 快照月租 !== null && Math.abs(快照月租 - 旧汇总.月租) > 0.01;
  const 第一条通过 = 第一条异常.length === 0;
  // 第二层（总账单）在解锁时实时引用第一层，因此第一条与第二层必然同源一致
  const 第二条通过 = 第一条通过;
  const 第三条通过 = 汇总差异.length === 0;
  const 欠款房 = [];
  for (const b of 现算账单) {
    if (b.状态 === '未出租' || b.状态 === '已退房' || b.状态 === '已核收') continue;
    const 未清 = b.可计算
      ? (b.应付租金 || 0) - (b.本月可用 != null ? b.本月可用 : ((b.已收 != null ? b.已收 : ((b.实收 || 0) + (b.补缴 || 0))) - (b.冲结转 || 0))) + (b.结转未付 || 0) - (b.转下月 || 0)
      : (b.结转 || 0) - (b.实收 || 0) - (b.补缴 || 0);
    if (未清 > 0.01) 欠款房.push({ 房号: b.房号, 欠: 舍入(未清) });
  }
  const 未抄表房 = [];
  const 待划押金房 = [];
  for (const b of 现算账单) {
    if (b.状态 === '未出租' || b.状态 === '已退房') continue;
    if (!b.可计算) 未抄表房.push({ 房号: b.房号, 租客: b.租客 || '' });
    const 房 = data.rooms.find(r => r.房号 === b.房号);
    const 待押 = Math.max(0, 舍入(Number(房 && 房.待补押金) || 0));
    const 待卡 = Math.max(0, 舍入(Number(房 && 房.待补房卡押金) || 0));
    const 可划 = 舍入((Number(b.实收) || 0) + (Number(b.补缴) || 0));
    if (待押 + 待卡 > 0 && 可划 > 0) 待划押金房.push({ 房号: b.房号, 待补押金: 待押, 待补房卡押金: 待卡, 可划 });
  }
  const 是当月 = Boolean(data.settings && 月份 === data.settings.当前月份);
  const 退房倒补 = (data.退房记录 || [])
    .filter(r => {
      const 退月 = String(r.日期 || '').slice(0, 7);
      const 月合 = 是当月 ? (退月 && 退月 <= 月份) : (退月 === 月份);
      return 月合 && (Number(r.退入金额) || 0) < 0 && !r.倒补已结清;
    })
    .map(r => ({ id: r.id, 房号: r.房号, 租客: r.租客 || '', 日期: r.日期, 应补: Math.abs(取整元(Number(r.退入金额) || 0)) }));
  const 当月换房 = (data.换房记录 || [])
    .filter(c => String(c.日期 || '').slice(0, 7) === 月份)
    .map(c => ({ 原房号: c.原房号, 新房号: c.新房号, 日期: c.日期 }));
  return {
    月份,
    有差异: 汇总差异.length > 0 || 房间差异.length > 0 || !第一条通过,
    有参考快照: Boolean(参考快照),
    第一条通过, 第一条异常, 平账明细, 退房倒补, 未抄表房, 待划押金房, 当月换房,
    第二条通过,
    第三条通过,
    欠款房,
    汇总差异, 房间差异, 旧汇总, 新汇总, 快照月租, 快照不一致,
    结转核对: 结转核对(data, 月份),
    退房结算差异: 退房结算差异(data, 月份),
    交租日异常: 交租日异常(data, 月份),
    疑似重复流水: 检查当月疑似重复流水(data, 月份),
    影子审计: 运行影子审计(data)
  };
}
app.post('/api/settle', (req, res) => {
  const data = 读数据();
  const 体 = req.body && typeof req.body === 'object' ? req.body : {};
  const 月份 = 体.月份 || data.settings.当前月份;
  // 禁止重新锁定无实时明细的写死历史汇总月（如 2026-08 之前的老月份），防止把历史总账单覆盖成 0
  if (是写死历史月(data, 月份)) {
    return res.status(400).json({ 错误: `月份 ${月份} 为历史汇总数据（无实时明细），禁止重新锁定或覆盖` });
  }
  // 锁定已解锁的历史月时：若历史总账单与当前现算存在未确认的差异，禁止静默覆盖，提示先走「核算」确认
  // 「不确定核算结果，仍然锁定」：前端带 强制覆盖 时允许带着差异锁定（当前账目覆盖历史总账单），并在操作日志里留痕
  let 强制差异 = null;
  if (月份 !== data.settings.当前月份) {
    const 核 = 核算月份差异(data, 月份);
    if ((核.汇总差异.length > 0 || !核.第一条通过) && !体.强制覆盖) {
      return res.status(409).json({
        错误: !核.第一条通过
          ? `月份 ${月份} 存在 ${核.第一条异常.length} 间房实收与应付不符，请先核算检查`
          : `月份 ${月份} 当前账目与历史总账单存在差异，请先点击「核算」确认差异后再锁定`,
        需要核算: true,
        核算: 核
      });
    }
    if (核.汇总差异.length > 0) 强制差异 = 核.汇总差异;
  }
  // 切月（固化为当前月）前检测：欠款未滚存、未抄表在租房、第 1 条逐房核算双保险拦截
  if (月份 === data.settings.当前月份) {
    const 核当月 = 核算月份差异(data, 月份);
    if (核当月.欠款房.length) return res.status(400).json({ 错误: '还有房间欠款未处理，请先欠费滚存再切月', 欠款房: 核当月.欠款房 });
    if (!核当月.第一条通过 && !体.强制覆盖) {
      return res.status(409).json({ 错误: `本月存在 ${核当月.第一条异常.length} 间房实收与应付不符，请先修正后再切月`, 第一条异常: 核当月.第一条异常 });
    }
    if (核当月.未抄表房.length && !体.忽略未抄表 && !体.强制覆盖) {
      return res.status(409).json({ 错误: `本月还有 ${核当月.未抄表房.length} 间在租房未抄表（${核当月.未抄表房.map(x => x.房号).join('、')}），请先抄表或确认忽略后再切月`, 未抄表房: 核当月.未抄表房 });
    }
    if (核当月.疑似重复流水 && 核当月.疑似重复流水.length && !体.忽略重复流水 && !体.强制覆盖) {
      return res.status(409).json({ 错误: `检测到本月有 ${核当月.疑似重复流水.length} 处疑似重复流水（${核当月.疑似重复流水[0].摘要}），请先核实确认非重复录入`, 疑似重复流水: 核当月.疑似重复流水 });
    }
    if (核当月.影子审计 && !核当月.影子审计.ok && !体.强制覆盖) {
      return res.status(409).json({ 错误: `独立影子审计未通过：${核当月.影子审计.异常[0] || '账目异常'}`, 影子审计: 核当月.影子审计 });
    }
  }
  const 记录 = 固化月份(data, 月份);
  if (data.解锁前快照 && data.解锁前快照[月份]) delete data.解锁前快照[月份]; if (data.解锁前流水) delete data.解锁前流水[月份];
  const 快照 = data.月度快照.find(k => k.月份 === 月份);
  const 自检 = 切月数据自检(data, 月份, 记录, 快照);
  if (!自检.通过 && !体.强制覆盖) {
    return res.status(409).json({ 错误: `固化自检发现数据差异：${自检.差异列表.join('；')}`, 自检 });
  }
  记操作日志(data, 当前操作人(), '锁定/固化月份', 月份, 自检.通过 ? '已生成月度快照并锁定（数据自检一致）' : `已锁定，但自检发现差异：${自检.差异列表.join('；')}`);
  if (强制差异) 记操作日志(data, 当前操作人(), '强制锁定（未确认核算差异）', 月份, 强制差异.map(x => `${x.项目} ${x.旧值}→${x.新值}`).join('，'));
  写数据(data);
  清理核算会话();
  res.json({ ...记录, 自检 });
});

// 前端高级参数手动触发全量回归测试（SSE 实时流式推送详细日志，不保存日志文件）
let 回归测试运行中 = false;
app.post('/api/system/regression-test', (req, res) => {
  if (回归测试运行中) return res.status(409).json({ 错误: '已有回归测试正在运行，请稍候完成' });
  const 脚本 = path.join(__dirname, 'test', '核心回归测试.js');
  if (!fs.existsSync(脚本)) return res.status(404).json({ 错误: '未找到回归测试脚本' });
  回归测试运行中 = true;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  const 推送 = (ev, payload) => {
    try { res.write(`event: ${ev}\ndata: ${JSON.stringify(payload)}\n\n`); } catch {}
  };
  const startMs = Date.now();
  推送('meta', { startedAt: new Date().toISOString() });
  const { spawn } = require('child_process');
  const isWin = process.platform === 'win32';
  const 最小测试环境 = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    NODE_ENV: 'test',
    NO_LOG_FILE: '1',
  };
  const child = spawn(process.execPath, [脚本, 'true'], {
    cwd: __dirname,
    env: 最小测试环境,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: !isWin,
    windowsHide: true,
  });
  const 清理测试进程树 = () => {
    if (!child.pid || child.exitCode !== null) return;
    if (isWin) {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      try { process.kill(-child.pid, 'SIGTERM'); } catch {}
      try { child.kill('SIGTERM'); } catch {}
    }
  };
  let bufOut = '', bufErr = '';
  const 发流 = (chunk, isErr) => {
    const s = chunk.toString('utf8');
    if (isErr) {
      bufErr += s;
      const ps = bufErr.split(/\r?\n/); bufErr = ps.pop() || '';
      for (const l of ps) 推送('log', { stream: 'err', line: l });
    } else {
      bufOut += s;
      const ps = bufOut.split(/\r?\n/); bufOut = ps.pop() || '';
      for (const l of ps) 推送('log', { stream: 'out', line: l });
    }
  };
  child.stdout.on('data', c => 发流(c, false));
  child.stderr.on('data', c => 发流(c, true));
  child.on('close', code => {
    if (bufOut) 推送('log', { stream: 'out', line: bufOut });
    if (bufErr) 推送('log', { stream: 'err', line: bufErr });
    回归测试运行中 = false;
    推送('done', { code: code ?? 1, elapsedSec: Number(((Date.now() - startMs) / 1000).toFixed(1)) });
    try { res.end(); } catch {}
  });
  child.on('error', err => {
    回归测试运行中 = false;
    推送('log', { stream: 'err', line: '启动测试进程失败：' + (err && err.message || err) });
    推送('done', { code: 1, elapsedSec: Number(((Date.now() - startMs) / 1000).toFixed(1)) });
    try { res.end(); } catch {}
  });
  req.on('close', () => {
    if (!res.writableEnded) {
      清理测试进程树();
      回归测试运行中 = false;
    }
  });
});
// ============ 自动化核算事务会话（进入建立基线快照，点「取消」全量无痕回滚） ============
const 核算会话文件 = path.join(数据目录, '.audit_session.json');
let 内存核算会话 = null;
function 读核算会话() {
  if (内存核算会话 && typeof 内存核算会话.快照串 === 'string') return 内存核算会话;
  try {
    if (!fs.existsSync(核算会话文件)) return null;
    const raw = JSON.parse(fs.readFileSync(核算会话文件, 'utf8'));
    if (raw && typeof raw.token === 'string' && typeof raw.快照串 === 'string') {
      内存核算会话 = raw;
      return raw;
    }
  } catch (e) {}
  return null;
}
function 写核算会话(会话) {
  内存核算会话 = 会话;
  try {
    const 临时 = 核算会话文件 + '.tmp.' + process.pid;
    fs.writeFileSync(临时, JSON.stringify(会话), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(临时, 核算会话文件);
  } catch (e) {}
}
function 清理核算会话() {
  内存核算会话 = null;
  try { fs.rmSync(核算会话文件, { force: true }); } catch (e) {}
}
function 回滚核算会话到基线(会话, 原因 = '取消核算试算') {
  if (!会话 || typeof 会话.快照串 !== 'string') {
    清理核算会话();
    return { 已还原: false, 月份: '' };
  }
  const 当前 = 读数据();
  const 当前串 = JSON.stringify(当前);
  if (当前串 === 会话.快照串) {
    清理核算会话();
    return { 已还原: false, 月份: 会话.月份 || '' };
  }
  const 基线数据 = JSON.parse(会话.快照串);
  写数据(基线数据);
  追加独立审计(当前操作人(), 原因, 会话.月份 || '', '已撤销未确认的核算试算改动');
  清理核算会话();
  return { 已还原: true, 月份: 会话.月份 || '' };
}

// 开始核算事务会话：若存在上次未关闭的残留试算会话先自动回滚，再固化当前干净数据为基线快照
app.post('/api/audit-month/session/begin', (req, res) => {
  const 体 = req.body && typeof req.body === 'object' ? req.body : {};
  const 月份 = String(体.月份 || '').slice(0, 7);
  if (!月份) return res.status(400).json({ 错误: '缺少月份' });
  const 已有 = 读核算会话();
  let 自动还原 = false;
  if (已有) {
    const 回 = 回滚核算会话到基线(已有, '重开核算回滚未确认残留');
    自动还原 = Boolean(回 && 回.已还原);
  }
  const data = 读数据();
  if (是写死历史月(data, 月份)) return res.status(400).json({ 错误: `月份 ${月份} 为历史汇总数据，锁死不可核算修改` });
  const token = crypto.randomBytes(16).toString('hex');
  写核算会话({ token, 月份, 创建时间: Date.now(), 快照串: JSON.stringify(data) });
  const 核算 = 核算月份差异(data, 月份);
  核算.会话已修改 = false;
  res.json({ ok: true, token, 月份, 自动还原, 核算 });
});

// 取消核算试算：彻底还原本次会话内对业务表、回收站、操作日志的全部未确认修改
app.post('/api/audit-month/session/cancel', (req, res) => {
  const 体 = req.body && typeof req.body === 'object' ? req.body : {};
  const 已有 = 读核算会话();
  if (!已有) return res.json({ ok: true, 已还原: false, 月份: '' });
  if (体.token && String(体.token) !== 已有.token && 体.清理残留 !== true) {
    return res.json({ ok: true, 已还原: false, 月份: 已有.月份 || '' });
  }
  const 结果 = 回滚核算会话到基线(已有, 体.清理残留 ? '页面重载回滚未确认核算' : '取消核算试算');
  res.json({ ok: true, ...结果 });
});

// 确认保留核算试算修改（点「确认修改并核验」后显式提交时清理事务基线）
app.post('/api/audit-month/session/commit', (req, res) => {
  const 体 = req.body && typeof req.body === 'object' ? req.body : {};
  const 已有 = 读核算会话();
  if (!已有) return res.json({ ok: true, 已保存: false });
  if (体.token && String(体.token) !== 已有.token) {
    return res.json({ ok: true, 已保存: false });
  }
  const 已改 = JSON.stringify(读数据()) !== 已有.快照串;
  清理核算会话();
  res.json({ ok: true, 已保存: 已改, 月份: 已有.月份 || '' });
});

// 试算核算某月（纯只读，不改任何数据）
app.post('/api/audit-month', (req, res) => {
  const data = 读数据();
  const 月份 = String((req.body && req.body.月份) || '').slice(0, 7);
  if (!月份) return res.status(400).json({ 错误: '缺少月份' });
  if (是写死历史月(data, 月份)) return res.status(400).json({ 错误: `月份 ${月份} 为历史汇总数据，锁死不可核算修改` });
  const 结果 = 核算月份差异(data, 月份);
  const 会话 = 读核算会话();
  结果.会话已修改 = Boolean(会话 && JSON.stringify(data) !== 会话.快照串);
  res.json(结果);
});
// 原样直接锁定：不理会此次核算结果，先撤销本次未确认核算试算（如有），再按解锁前快照重新锁定
app.post('/api/audit-month/restore-lock', (req, res) => {
  const 已有会话 = 读核算会话();
  let data = 读数据();
  if (已有会话 && typeof 已有会话.快照串 === 'string' && JSON.stringify(data) !== 已有会话.快照串) {
    data = JSON.parse(已有会话.快照串);
  }
  const 月份 = String(req.body.月份 || '').slice(0, 7);
  if (!月份) return res.status(400).json({ 错误: '缺少月份' });
  if (是写死历史月(data, 月份)) return res.status(400).json({ 错误: `月份 ${月份} 为历史汇总数据` });
  const 原快照 = data.解锁前快照 && data.解锁前快照[月份];
  if (!原快照 || !Array.isArray(原快照.账单)) {
    return res.status(400).json({ 错误: `没有找到 ${月份} 解锁前的快照，无法原样恢复锁定` });
  }
  const 流水 = data.解锁前流水 && data.解锁前流水[月份];
  if (流水) {
    // 整月还原：删掉解锁期间本月的日租/支出/水电/账单改动，换回解锁前的记录；历史总账单也回到解锁前
    const 非本月 = (列, 取日期) => (列 || []).filter(x => !String(取日期(x) || '').startsWith(月份));
    data.daily = 非本月(data.daily, d => d.日期).concat(流水.daily || []);
    data.transactions = 非本月(data.transactions, t => t.日期).concat(流水.transactions || []);
    data.meters = 非本月(data.meters, m => m.日期).concat(流水.meters || []);
    data.bills = (data.bills || []).filter(b => b.月份 !== 月份).concat(流水.bills || []);
    if (Array.isArray(流水.预缴记录)) {
      data.预缴记录 = (data.预缴记录 || []).filter(p => String(p.月份) !== 月份).concat(流水.预缴记录);
    }
    if (Array.isArray(流水.退房倒补)) {
      const 补map = new Map(流水.退房倒补.map(x => [x.id, x]));
      const 倒补键 = ['倒补已结清', '倒补处理方式', '倒补实收', '倒补核收月份', '倒补平账月份', '倒补处理日期', '倒补备注'];
      for (const r of (data.退房记录 || [])) {
        const 原 = 补map.get(r.id);
        const 涉当前月 = String(r.日期 || '').startsWith(月份)
          || r.倒补核收月份 === 月份 || r.倒补平账月份 === 月份
          || (原 && (原.倒补核收月份 === 月份 || 原.倒补平账月份 === 月份));
        if (!涉当前月) continue;
        for (const k of 倒补键) {
          if (原 && 原[k] !== undefined) r[k] = 原[k];
          else delete r[k];
        }
      }
    }
    data.历史总账单 = (data.历史总账单 || []).filter(h => h.月份 !== 月份).concat(流水.历史 ? [流水.历史] : []);
    data.历史总账单.sort((a, b) => String(a.月份 || '').localeCompare(String(b.月份 || '')));
    delete data.解锁前流水[月份];
  }
  data.月度快照 = (data.月度快照 || []).filter(k => k.月份 !== 月份);
  data.月度快照.push({ 月份, 锁定时间: 原快照.锁定时间 || new Date().toISOString(), 账单: 原快照.账单 });
  data.月度快照.sort((a, b) => String(a.月份 || '').localeCompare(String(b.月份 || '')));
  delete data.解锁前快照[月份]; if (data.解锁前流水) delete data.解锁前流水[月份];
  记操作日志(data, 当前操作人(), '原样恢复锁定', 月份, 流水 ? '已整月还原：房间账单、日租、支出、水电、历史总账单全部回到锁定前' : '旧版本解锁，无流水备份，仅恢复了房间账单');
  写数据(data);
  清理核算会话();
  res.json({ ok: true, 月份 });
});
// 应用核算结果（支持前端确认或微调后的历史总账单数值，并可一步完成锁定）
app.post('/api/audit-month/apply', (req, res) => {
  const data = 读数据();
  if (需要二次验密拦截(req, res, data)) return;
  const 月检 = 校验年月(req.body.月份);
  if (!月检.ok) return res.status(400).json({ 错误: 月检.错误 });
  const 月份 = 月检.值;
  if (是写死历史月(data, 月份)) return res.status(400).json({ 错误: `月份 ${月份} 为历史汇总数据，锁死不可修改` });
  if (月份已锁定(data, 月份)) return res.status(400).json({ 错误: `月份 ${月份} 已锁定，请先在设置里解锁后再应用核算结果` });
  const 核 = 核算月份差异(data, 月份);
  const 新值表 = { 月租: 核.新汇总.月租, 日租: 核.新汇总.日租, 支出: 核.新汇总.支出 };
  const 手工覆盖项 = [];
  if (req.body.以快照为准 && 核.快照月租 !== null) {
    新值表.月租 = 核.快照月租;
    新值表.日租 = 核.新汇总.日租;
    新值表.支出 = 核.新汇总.支出;
  } else {
    for (const [k, defVal] of [['月租', 核.新汇总.月租], ['日租', 核.新汇总.日租], ['支出', 核.新汇总.支出]]) {
      if (req.body[k] != null && req.body[k] !== '') {
        const 验 = 解析有限金额(req.body[k], { 允许负: false, 允许零: true, 字段: k });
        if (!验.ok) return res.status(400).json({ 错误: 验.错误 });
        if (Math.abs(验.值 - defVal) > 0.01) {
          if (req.body.允许覆盖汇总 !== true) {
            return res.status(400).json({ 错误: `提交的${k}（¥${验.值}）与系统核算汇总（¥${defVal}）不一致，请核对明细或确认覆盖汇总` });
          }
          手工覆盖项.push(`${k}:¥${defVal}→¥${验.值}`);
        }
        新值表[k] = 验.值;
      } else {
        新值表[k] = defVal;
      }
    }
  }
  const 新账单 = 生成月度账单列表(data, 月份);
  const 锁定账单 = req.body.同时锁定
    ? ((req.body.以快照为准 && data.解锁前快照 && data.解锁前快照[月份] && Array.isArray(data.解锁前快照[月份].账单))
      ? data.解锁前快照[月份].账单 : 新账单)
    : null;
  const 候选历史 = (data.历史总账单 || []).filter(h => h.月份 !== 月份).concat([{ 月份, 月租: 新值表.月租, 日租: 新值表.日租, 支出: 新值表.支出 }]);
  候选历史.sort((a, b) => String(a.月份 || '').localeCompare(String(b.月份 || '')));
  const 候选快照 = req.body.同时锁定
    ? (data.月度快照 || []).filter(k => k.月份 !== 月份).concat([{ 月份, 锁定时间: new Date().toISOString(), 账单: 锁定账单 }]).sort((a, b) => String(a.月份 || '').localeCompare(String(b.月份 || '')))
    : (data.月度快照 || []);
  if (req.body.同时锁定 && req.body.强制覆盖 !== true) {
    if (!核.第一条通过) {
      return res.status(409).json({ 错误: `月份 ${月份} 存在 ${核.第一条异常.length} 间房实收与应付不符，请先修正后再锁定`, 第一条异常: 核.第一条异常 });
    }
    const 候审计 = 运行影子审计({ ...data, 历史总账单: 候选历史, 月度快照: 候选快照 });
    if (候审计 && !候审计.ok) {
      return res.status(409).json({ 错误: `独立影子审计未通过：${候审计.异常[0] || '账目异常'}`, 影子审计: 候审计 });
    }
    if (!req.body.以快照为准 && !手工覆盖项.length) {
      const 自检 = 切月数据自检(data, 月份, { 月份, ...新值表 }, { 月份, 账单: 新账单 });
      if (!自检.通过) {
        return res.status(409).json({ 错误: `固化自检发现数据差异：${自检.差异列表.join('；')}`, 自检 });
      }
    }
  }
  const 原历史 = (data.历史总账单 || []).find(h => h.月份 === 月份);
  const 旧文 = 原历史 ? `月租${原历史.月租}/日租${原历史.日租}/支出${原历史.支出}` : '月租0/日租0/支出0';
  data.历史总账单 = 候选历史;
  const 记录 = data.历史总账单.find(h => h.月份 === 月份);
  const 新文 = `月租${记录.月租}/日租${记录.日租}/支出${记录.支出}`;
  const 覆盖注 = 手工覆盖项.length ? `（手工覆盖 ${手工覆盖项.join('、')}）` : '';
  if (req.body.同时锁定) {
    data.月度快照 = 候选快照;
    if (data.解锁前快照 && data.解锁前快照[月份]) delete data.解锁前快照[月份]; if (data.解锁前流水) delete data.解锁前流水[月份];
    记操作日志(data, 当前操作人(), '确定核算并锁定', 月份, `${旧文} → ${新文}${覆盖注}`);
  } else {
    if (!data.解锁前快照) data.解锁前快照 = {};
    data.解锁前快照[月份] = { 锁定时间: new Date().toISOString(), 账单: 新账单 };
    const 锁快照 = (data.月度快照 || []).find(k => k.月份 === 月份);
    if (锁快照) 锁快照.账单 = 新账单;
    记操作日志(data, 当前操作人(), '应用核算结果', 月份, `${旧文} → ${新文}${覆盖注}`);
  }
  写数据(data);
  清理核算会话();
  res.json({ ok: true, 月份, 记录, 已锁定: Boolean(req.body.同时锁定) });
});
// 解锁某月：删掉该月快照，该月回到「现算、可编辑」状态（改完可点核算确认后再锁定）
app.post('/api/unlock', (req, res) => {
  const data = 读数据();
  if (需要二次验密拦截(req, res, data)) return;
  const 月份 = String(req.body.月份 || '').slice(0, 7);
  if (!月份) return res.status(400).json({ 错误: '缺少月份' });
  if (是写死历史月(data, 月份)) return res.status(400).json({ 错误: `月份 ${月份} 为历史汇总数据，锁死不可解锁` });
  const 旧快照 = data.月度快照.find(k => k.月份 === 月份);
  if (旧快照) {
    if (!data.解锁前快照) data.解锁前快照 = {};
    data.解锁前快照[月份] = { 锁定时间: 旧快照.锁定时间, 账单: 旧快照.账单 };
    // 完整备份：解锁前的本月流水与历史总账单，「直接锁定（原样）」时整体还原
    if (!data.解锁前流水) data.解锁前流水 = {};
    const 深拷 = x => JSON.parse(JSON.stringify(x));
    data.解锁前流水[月份] = {
      daily: 深拷((data.daily || []).filter(d => String(d.日期 || '').startsWith(月份))),
      transactions: 深拷((data.transactions || []).filter(t => String(t.日期 || '').startsWith(月份))),
      meters: 深拷((data.meters || []).filter(m => String(m.日期 || '').startsWith(月份))),
      bills: 深拷((data.bills || []).filter(b => b.月份 === 月份)),
      预缴记录: 深拷((data.预缴记录 || []).filter(p => String(p.月份) === 月份)),
      退房倒补: 深拷((data.退房记录 || []).map(r => ({
        id: r.id,
        倒补已结清: r.倒补已结清,
        倒补处理方式: r.倒补处理方式,
        倒补实收: r.倒补实收,
        倒补核收月份: r.倒补核收月份,
        倒补平账月份: r.倒补平账月份,
        倒补处理日期: r.倒补处理日期,
        倒补备注: r.倒补备注,
      }))),
      历史: 深拷((data.历史总账单 || []).find(h => h.月份 === 月份) || null),
    };
    // 解锁保护：若快照里的水电单价或房租/管理费与该月按历史规则算出的当前值不同，自动把快照原值留存进当月 bills，防解锁后自动变价
    for (const kb of (旧快照.账单 || [])) {
      if (kb.状态 === '未出租' || kb.状态 === '已退房') continue;
      const 房 = data.rooms.find(r => r.房号 === kb.房号);
      if (!房) continue;
      const 现水价 = 房水价(data, 房, 月份), 现电价 = 房电价(data, 房, 月份);
      const 当月价 = 房价格(房, 月份);
      const 现房租 = Number(当月价.月租金) || 0, 现管理 = Number(当月价.管理费) || 0;
      const 改水 = kb.水费单价 != null && Math.abs(Number(kb.水费单价) - 现水价) > 0.001;
      const 改电 = kb.电费单价 != null && Math.abs(Number(kb.电费单价) - 现电价) > 0.001;
      const 改租 = kb.房租 != null && !kb.房租已预缴 && !(Number(kb.预缴) > 0) && Math.abs(Number(kb.房租) - 现房租) > 0.01;
      const 改管 = kb.管理费 != null && !kb.管理费已预缴 && !(Number(kb.预缴) > 0) && Math.abs(Number(kb.管理费) - 现管理) > 0.01;
      // 交租日：快照里是哪一号，就固定为哪一号（房间换了新租客、入住日变了，也不能改动往期）
      const 快照交租日 = kb.交租日期 ? Number(String(kb.交租日期).slice(8, 10)) : null;
      const 改交租 = !!快照交租日 && 快照交租日 !== 交租日(房);
      if (改水 || 改电 || 改租 || 改管 || 改交租) {
        let 记 = data.bills.find(b => b.房号 === kb.房号 && b.月份 === 月份);
        if (!记) { 记 = { id: 新id(data.bills), 房号: kb.房号, 月份, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '' }; data.bills.push(记); }
        if (改水 && 记.水费单价 == null) 记.水费单价 = Number(kb.水费单价);
        if (改电 && 记.电费单价 == null) 记.电费单价 = Number(kb.电费单价);
        if (改租 && 记.月租覆盖 == null) 记.月租覆盖 = Number(kb.房租);
        if (改管 && 记.管理费覆盖 == null) 记.管理费覆盖 = Number(kb.管理费);
        if (改交租 && (记.交租日覆盖 == null || 记.交租日覆盖 === '')) 记.交租日覆盖 = 快照交租日;
      }
    }
  }
  const 前 = data.月度快照.length;
  data.月度快照 = data.月度快照.filter(k => k.月份 !== 月份);
  const 已解锁 = 前 > data.月度快照.length;
  if (已解锁) 记操作日志(data, 当前操作人(), '解锁月份', 月份, '已解除月度锁定，允许重新编辑');
  写数据(data);
  清理核算会话();
  res.json({ ok: true, 已解锁, 月份 });
});

// 解锁内存备份密钥（仅存内存，不落盘；未解锁时仅暂停自动备份，不影响任何其它业务；带来源+全局双重限流）
app.post('/api/backup/unlock', (req, res) => {
  const 密钥键 = `unlock:${登录来源键(req, 取客户端IP(req))}`;
  const 全局键 = 'unlock:global';
  const 锁剩余 = Math.max(查登录锁(密钥键), 查登录锁(全局键));
  if (锁剩余 > 0) return res.status(429).json({ 错误: `密钥输错次数过多，请 ${Math.ceil(锁剩余 / 60000)} 分钟后再试` });
  const 密钥 = String((req.body && req.body.密钥) || '').trim();
  if (密钥.length < 12) return res.status(400).json({ 错误: '备份密钥至少需要 12 位' });
  if (!校验密钥一致性(密钥)) {
    记登录失败(密钥键);
    记账号失败(全局键);
    return res.status(400).json({ 错误: '密钥与已加密的数据不一致，请核对后重试' });
  }
  登录失败表.delete(密钥键);
  登录失败表.delete(全局键);
  内存备份密钥 = 密钥;
  追加独立审计(当前操作人(), '解锁备份密钥', '内存密钥', '成功');
  try { const d = 读数据(); if (处理待归档(d) > 0) 写数据(d); } catch (e) { 记系统错误('补归档', e, 'unlock'); }
  try { 每日自动备份(读数据()); } catch (e) {}
  res.json({ ok: true, 自动备份已启用: true });
});

// 异地自动加密备份（WebDAV）与定期恢复演练 + 隔离式回收站
app.get('/api/backup/offsite', (req, res) => {
  res.json({
    ok: true,
    配置: 异地备份.脱敏异地配置(异地备份.读异地配置原始(数据目录)),
    演练: 读备份演练记录(),
  });
});

app.post('/api/backup/offsite', (req, res) => {
  try {
    const data = 安全读数据();
    if (需要二次验密拦截(req, res, data)) return;
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const 原 = 异地备份.读异地配置原始(数据目录);
    const enabled = Boolean(b.enabled);
    const rawUrl = String(b.url || '').trim();
    const url = rawUrl ? 异地备份.规范WebDAV目录(rawUrl, 服务端口) : '';
    if (enabled && !url) return res.status(400).json({ 错误: '启用异地备份必须填写 WebDAV 目录地址' });
    const username = b.username !== undefined ? String(b.username || '').trim() : 原.username;
    const 传密 = b.password !== undefined ? String(b.password) : '';
    const 清密 = b.clearPassword === true;
    const 原地址 = String(原.url || '').trim();
    const 地址变更 = Boolean(url) && url !== 原地址;
    const 账号变更 = username !== String(原.username || '').trim();
    if (原.password && !传密 && !清密 && (地址变更 || 账号变更)) {
      return res.status(400).json({ 错误: '修改 WebDAV 地址或账号时请重新填写密码' });
    }
    const password = 清密 ? '' : (传密 ? 传密 : (url ? 原.password : ''));
    const 新 = 异地备份.写异地配置原始(数据目录, { ...原, enabled, url, username, password });
    try {
      const d = 读数据();
      记操作日志(d, 当前操作人(), '配置异地备份', enabled ? '已开启' : '已停用', url || '未填地址');
      写数据(d);
    } catch (e) {}
    res.json({ ok: true, 配置: 异地备份.脱敏异地配置(新) });
  } catch (e) {
    res.status(400).json({ 错误: e && e.message ? e.message : '保存异地备份配置失败' });
  }
});

app.post('/api/backup/offsite/test', async (req, res) => {
  try {
    if (需要二次验密拦截(req, res, 安全读数据())) return;
    const 密钥 = 读自动备份密钥();
    if (!密钥) return res.status(400).json({ 错误: '请先解锁每日自动备份密钥（异地仅允许推送加密密文包）' });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    // 允许前端在点击测试时顺便保存表单里刚填的地址/账号；变更目标地址或账号且已有存储密码时要求重输密码防外带
    if (b.url || b.username !== undefined || b.password) {
      const 原 = 异地备份.读异地配置原始(数据目录);
      const url = b.url ? 异地备份.规范WebDAV目录(b.url, 服务端口) : 原.url;
      const username = b.username !== undefined ? String(b.username || '').trim() : 原.username;
      if (原.password && !b.password && (url !== 原.url || username !== 原.username)) {
        return res.status(400).json({ 错误: '修改 WebDAV 地址或账号时请重新填写密码' });
      }
      异地备份.写异地配置原始(数据目录, {
        ...原,
        enabled: b.enabled !== undefined ? Boolean(b.enabled) : 原.enabled,
        url,
        username,
        password: b.password ? String(b.password) : 原.password,
      });
    }
    const 数据 = 读数据();
    const 登录凭据 = fs.existsSync(凭据文件) ? JSON.parse(fs.readFileSync(凭据文件, 'utf8')) : null;
    const 客人档案 = 读客人档案();
    const t = 北京();
    const 时间串 = `${t.getUTCFullYear()}${补零(t.getUTCMonth() + 1)}${补零(t.getUTCDate())}_${补零(t.getUTCHours())}${补零(t.getUTCMinutes())}${补零(t.getUTCSeconds())}`;
    const 密文 = 加密备份({
      类型: '租房管家完整备份',
      版本: '1',
      导出时间: 格式化北京时间(),
      数据, 登录凭据, 客人档案,
    }, 密钥);
    const 推 = await 异地备份.推送加密备份到WebDAV(
      数据目录, 密文, `offsite-backup-${时间串}.enc.json`, 服务端口, { 时间文本: 格式化北京时间() }
    );
    res.json({ ok: true, 消息: `测试成功，已加密上传 ${推.文件名}`, 配置: 推.配置 });
  } catch (e) {
    res.status(400).json({ 错误: e && e.message ? e.message : '测试异地备份失败' });
  }
});

app.post('/api/backup/drill', (req, res) => {
  try {
    const 报告 = 执行备份恢复演练();
    res.json({ ok: Boolean(报告.通过), 报告 });
  } catch (e) {
    res.status(400).json({ 错误: e && e.message ? e.message : '恢复演练失败' });
  }
});

app.get('/api/recycle-bin', (req, res) => {
  const data = 读数据();
  清理过期回收站(data);
  res.json({ ok: true, 列表: Array.isArray(data.回收站) ? data.回收站 : [] });
});

app.post('/api/recycle-bin/restore', (req, res) => {
  const data = 读数据();
  清理过期回收站(data);
  const 回收id = Number((req.body && req.body.回收id) || 0);
  const idx = (data.回收站 || []).findIndex(x => Number(x.回收id) === 回收id);
  if (idx < 0) return res.status(404).json({ 错误: '回收站记录不存在或已过期清理' });
  const 项 = data.回收站[idx];
  const 原 = JSON.parse(JSON.stringify(项.原数据 || {}));
  const 目标月 = String(项.月份 || '').slice(0, 7);
  if (目标月 && 月份已锁定(data, 目标月)) {
    return res.status(400).json({ 错误: `该记录所属月份（${目标月}）已锁定，请先解锁后再恢复` });
  }
  let 原审通过 = true;
  try { 原审通过 = Boolean(运行影子审计(读数据()).ok); } catch (e) {}

  const 类型 = 项.类型;
  if (类型 === '支出') {
    if (data.transactions.some(t => t.id === 原.id)) 原.id = 新id(data.transactions);
    data.transactions.push(原);
  } else if (类型 === '抄表') {
    if (data.meters.some(m => m.id === 原.id)) 原.id = 新id(data.meters);
    data.meters.push(原);
  } else if (类型 === '日租') {
    if (data.daily.some(d => d.id === 原.id)) 原.id = 新id(data.daily);
    data.daily.push(原);
  } else if (类型 === '预缴') {
    if (data.预缴记录.some(p => p.id === 原.id)) 原.id = 新id(data.预缴记录);
    data.预缴记录.push(原);
  } else if (类型 === '退房记录') {
    if (data.退房记录.some(c => c.id === 原.id)) 原.id = 新id(data.退房记录);
    data.退房记录.push(原);
  } else if (类型 === '备忘录') {
    if (data.备忘录.some(m => m.id === 原.id)) 原.id = 新id(data.备忘录);
    data.备忘录.push(原);
  } else if (类型 === '月租账单') {
    const 已有 = data.bills.find(b => b.房号 === 原.房号 && b.月份 === 原.月份);
    const 转下 = Number(原.转下月) || 0;
    if (转下 > 0) {
      const 下月 = 加月(原.月份, 1);
      if (月份已锁定(data, 下月)) return res.status(400).json({ 错误: `下月（${下月}）已锁定，恢复此账单会影响结转，请先解锁下月` });
      let 下月记 = data.bills.find(b => b.房号 === 原.房号 && b.月份 === 下月);
      if (!下月记) {
        下月记 = { id: 新id(data.bills), 房号: 原.房号, 月份: 下月, 房间损耗: 0, 损耗说明: '', 实收: 0, 强制: false, 平账: false, 收款日期: '', 补缴: 0, 结转: 0, 转下月: 0, 已发送: false };
        data.bills.push(下月记);
      }
      下月记.结转 = 舍入((Number(下月记.结转) || 0) + 转下);
    }
    if (已有) {
      const 已空白 = (Number(已有.实收) || 0) === 0 && (Number(已有.补缴) || 0) === 0 && !已有.强制 && !已有.平账 && (Number(已有.转下月) || 0) === 0 && (Number(已有.房间损耗) || 0) === 0;
      if (!已空白) return res.status(400).json({ 错误: `房号 ${原.房号} 在 ${原.月份} 已存在新录账单，为防账目冲突拒绝覆盖恢复` });
      const 保留id = 已有.id;
      Object.assign(已有, 原, { id: 保留id });
    } else {
      if (data.bills.some(b => b.id === 原.id)) 原.id = 新id(data.bills);
      data.bills.push(原);
    }
  } else {
    return res.status(400).json({ 错误: `暂不支持恢复类型：${类型}` });
  }

  try {
    断言账务不变量(data);
    const 后审 = 运行影子审计(data);
    if (原审通过 && !后审.ok) {
      return res.status(400).json({ 错误: `恢复后影子审计未通过，已拦截恢复：${(后审.异常 || [])[0] || ''}` });
    }
  } catch (e) {
    return res.status(400).json({ 错误: e && e.message ? e.message : '恢复数据校验失败' });
  }

  data.回收站.splice(idx, 1);
  记操作日志(data, 当前操作人(), '从回收站恢复', `${类型}：${项.标题}`, 项.摘要);
  写数据(data);
  res.json({ ok: true, 已恢复: 项 });
});

app.post('/api/recycle-bin/clear', (req, res) => {
  const data = 读数据();
  if (需要二次验密拦截(req, res, data)) return;
  const 数量 = Array.isArray(data.回收站) ? data.回收站.length : 0;
  data.回收站 = [];
  if (数量 > 0) 记操作日志(data, 当前操作人(), '清空回收站', `共 ${数量} 条`, '');
  写数据(data);
  res.json({ ok: true, 清空数: 数量 });
});

// 导出加密完整备份（POST：口令通过请求体传递，至少 12 位）
app.post('/api/export', (req, res) => {
  try {
    if (需要二次验密拦截(req, res, 安全读数据())) return;
    const 口令 = String((req.body && req.body.口令) || '');
    if (口令.length < 12) return res.status(400).json({ 错误: '备份加密口令至少需要 12 位' });
    const 数据 = 读数据();
    let 登录凭据 = null;
    if (fs.existsSync(凭据文件)) 登录凭据 = JSON.parse(fs.readFileSync(凭据文件, 'utf8'));
    const 客人档案 = 读客人档案();
    const b = 北京();
    const 时间戳 = `${b.getUTCFullYear()}${补零(b.getUTCMonth() + 1)}${补零(b.getUTCDate())}_${补零(b.getUTCHours())}${补零(b.getUTCMinutes())}${补零(b.getUTCSeconds())}`;
    const 导出时间 = `${b.getUTCFullYear()}-${补零(b.getUTCMonth() + 1)}-${补零(b.getUTCDate())} ${补零(b.getUTCHours())}:${补零(b.getUTCMinutes())}:${补零(b.getUTCSeconds())}`;
    const 含附件 = !(req.body && req.body.含附件 === false);
    const 备份 = {
      类型: '租房管家完整备份',
      版本: '1',
      导出时间,
      数据, 登录凭据, 客人档案,
      AI配置: AI客户端.读AI配置原始(数据目录),
      异地备份配置: 异地备份.读异地配置原始(数据目录),
      ...(含附件 ? { 文件: 收集附件文件() } : {}),
    };
    const 密文包 = 加密备份(备份, 口令);
    try {
      数据.settings.上次手动备份 = 导出时间;
      记操作日志(数据, 当前操作人(), '导出加密备份', 含附件 ? '含附件完整备份' : '仅数据备份', '');
      写数据(数据);
    } catch (e) {}
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rental-full-backup-${时间戳}.enc.json"`);
    res.send(JSON.stringify(密文包, null, 2));
  } catch (e) {
    记系统错误('export', e, 'POST /api/export');
    res.status(500).json({ 错误: '导出失败，请查看系统错误日志或稍后重试' });
  }
});
// 导入备份：单独放宽至 100mb（支持含附件完整备份），超限时返回 413 明确提示
const 导入Json解析 = express.json({ limit: '100mb' });
function 导入解析中间件(req, res, next) {
  if (需要二次验密拦截(req, res, 安全读数据())) return;
  导入Json解析(req, res, err => {
    if (err && (err.status === 413 || err.type === 'entity.too.large')) {
      return res.status(413).json({ 错误: '备份文件超过 100 MB 上限，无法直接导入（建议在导出时取消勾选附件或清理旧归档）' });
    }
    if (err) return res.status(400).json({ 错误: '备份文件格式无效' });
    next();
  });
}
// 导入备份：支持加密备份（AES-256-GCM + scrypt）与旧明文备份
app.post('/api/import', 导入解析中间件, (req, res) => {
  try {
    const 请求体 = req.body;
    let 上传 = (请求体 && 请求体.备份 && typeof 请求体.备份 === 'object') ? 请求体.备份 : 请求体;
    const 口令 = (请求体 && typeof 请求体.口令 === 'string') ? 请求体.口令 : '';
    if (!上传 || typeof 上传 !== 'object') {
      return res.status(400).json({ 错误: '数据格式不正确，请上传有效的备份文件' });
    }
    if (上传.类型 === '租房管家加密备份') {
      if (!口令) return res.status(400).json({ 错误: '该备份已加密，请输入解密口令', 需口令: true });
      try {
        上传 = 解密备份(上传, 口令);
      } catch (e) {
        return res.status(400).json({ 错误: '解密失败：口令错误或备份文件已损坏' });
      }
    }
    if (上传.类型 === '租房管家完整备份') {
      if (!上传.数据 || typeof 上传.数据 !== 'object' || !Array.isArray(上传.数据.rooms)) {
        return res.status(400).json({ 错误: '备份里的「数据」不完整，无法导入' });
      }
      if (请求体 && 请求体.覆盖凭据 === true) {
        const 当前凭据 = 读凭据();
        const 当前密码 = String(请求体.当前密码 || '');
        if (!当前密码 || !校验凭据(当前凭据.用户名, 当前密码)) {
          return res.status(403).json({ 错误: '覆盖登录凭据必须先输入当前登录密码验证' });
        }
        if (当前凭据.totpEnabled) {
          const 验二步 = 校验二步动态码或恢复码(当前凭据, 请求体.totpCode);
          if (!验二步.ok) {
            return res.status(403).json({ 错误: 验二步.错误 || '当前账号已开启两步验证，覆盖登录凭据需提供动态验证码或恢复码', 需TOTP: true });
          }
        }
        const 新凭 = 上传.登录凭据;
        if (!新凭 || typeof 新凭 !== 'object' || typeof 新凭.用户名 !== 'string' || !新凭.用户名.trim() || typeof 新凭.盐 !== 'string' || !新凭.盐 || typeof 新凭.哈希 !== 'string' || !新凭.哈希) {
          return res.status(400).json({ 错误: '备份里的登录凭据结构不完整，拒绝覆盖' });
        }
      }
      if (上传.AI配置 && typeof 上传.AI配置 === 'object' && Array.isArray(上传.AI配置.providers)) {
        for (const p of 上传.AI配置.providers) {
          if (!p || typeof p !== 'object') continue;
          if (p.baseUrl) AI客户端.校验BaseUrl(p.baseUrl, 服务端口);
          if (p.proxyUrl) AI客户端.校验ProxyUrl(p.proxyUrl, 服务端口);
          if (p.id != null && !/^[A-Za-z0-9_-]{1,64}$/.test(String(p.id))) {
            p.id = `ai_${crypto.randomBytes(6).toString('hex')}`;
          }
          if (p.name != null) p.name = String(p.name).replace(/[<>\r\n\0]/g, '').trim().slice(0, 60);
          if (p.model != null) p.model = String(p.model).replace(/[<>"'\r\n\0]/g, '').trim().slice(0, 160);
          if (Array.isArray(p.models)) {
            p.models = p.models.map(x => String(x || '').replace(/[<>"'\r\n\0]/g, '').trim()).filter(Boolean);
          }
        }
      }
      if (上传.异地备份配置 && typeof 上传.异地备份配置 === 'object' && 上传.异地备份配置.url) {
        AI客户端.校验BaseUrl(上传.异地备份配置.url, 服务端口);
      }
      迁移(上传.数据);
      记操作日志(上传.数据, 当前操作人(), '导入数据备份', '完整备份', `rooms:${上传.数据.rooms.length}`);
      写数据(上传.数据, { 允许损坏恢复: true });
      if (请求体 && 请求体.覆盖凭据 === true) {
        const 新凭 = 上传.登录凭据;
        const 写回凭 = { 用户名: 新凭.用户名.trim(), 盐: 新凭.盐, 哈希: 新凭.哈希 };
        if (新凭.totpEnabled && typeof 新凭.totpSecret === 'string' && 新凭.totpSecret) {
          写回凭.totpEnabled = true;
          写回凭.totpSecret = 新凭.totpSecret;
          if (Array.isArray(新凭.totpRecoveryHashes)) 写回凭.totpRecoveryHashes = 新凭.totpRecoveryHashes;
          if (Number.isFinite(Number(新凭.totpLastStep))) 写回凭.totpLastStep = Number(新凭.totpLastStep);
        }
        const 临时 = 凭据文件 + '.tmp';
        fs.writeFileSync(临时, JSON.stringify(写回凭, null, 2), { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(临时, 凭据文件);
        凭据缓存 = null;
      }
      if (Array.isArray(上传.客人档案)) 写客人档案(上传.客人档案);
      if (上传.AI配置 && typeof 上传.AI配置 === 'object') AI客户端.写AI配置原始(数据目录, 上传.AI配置);
      if (上传.异地备份配置 && typeof 上传.异地备份配置 === 'object') {
        异地备份.写异地配置原始(数据目录, 上传.异地备份配置);
      }
      if (上传.文件) 还原附件文件(上传.文件);
      清理核算会话();
      res.json({ ok: true, 完整: true });
    } else if (Array.isArray(上传.rooms)) {
      // 旧格式：纯数据.json，只覆盖数据，不动登录凭据和客人档案（向后兼容旧备份）
      迁移(上传);
      记操作日志(上传, 当前操作人(), '导入数据备份', '兼容数据格式', `rooms:${上传.rooms.length}`);
      写数据(上传, { 允许损坏恢复: true });
      清理核算会话();
      res.json({ ok: true, 完整: false });
    } else {
      return res.status(400).json({ 错误: '数据格式不正确，请上传有效的备份文件' });
    }
  } catch (e) {
    const msg = e && e.message ? String(e.message) : '';
    const 可展示 = /账务不变量破坏|Base URL|代理|安全策略|无法解析|仅支持|缺少主机/.test(msg);
    if (!可展示) 记系统错误('import', e, 'POST /api/import');
    res.status(400).json({ 错误: 可展示 ? msg : '导入失败，请检查备份文件或查看系统错误日志' });
  }
});

// ============ 在线更新 API（路由一律英文路径，避开已知坑 1） ============

// 当前版本：轻量，不执行任何 git 网络操作，供前端重启后高频轮询
app.get('/api/version', (req, res) => res.json(读版本()));

// 检查更新
app.get('/api/update/check', async (req, res) => {
  try {
    try { await 跑命令('git', ['rev-parse', '--git-dir'], 5000); }
    catch (e) { return res.json({ 可更新: false, 不可更新原因: '当前目录不是 git 仓库，无法在线更新。请用 git clone 部署，或手动替换文件。' }); }

    await 跑远程Git(['fetch', 'origin', 'main'], 25000);

    const 当前提交 = await 跑命令('git', ['rev-parse', '--short', 'HEAD']);
    const 最新提交 = await 跑命令('git', ['rev-parse', '--short', 'origin/main']);
    const 落后提交数 = Number(await 跑命令('git', ['rev-list', '--count', 'HEAD..origin/main'])) || 0;
    // 也要算本地领先了几个提交：本地有未推送的提交时两边已分叉，
    // git pull --ff-only 必然失败，得提前拦住而不是让用户点了才报错
    const 领先提交数 = Number(await 跑命令('git', ['rev-list', '--count', 'origin/main..HEAD'])) || 0;
    const 有更新 = 落后提交数 > 0;

    const 提交列表 = 有更新
      ? (await 跑命令('git', ['log', '--oneline', 'HEAD..origin/main'])).split('\n').filter(Boolean)
      : [];

    // 更新日志优先读远程（origin/main 上的最新版本），远程读不到才回退本地文件
    let 更新日志 = [];
    try { 更新日志 = 解析更新日志文本(await 跑命令('git', ['show', 'origin/main:更新日志.md'], 10000)); }
    catch (e) { 更新日志 = 读更新日志(); }

    // 必须带 -c core.quotepath=false：默认配置下 git 会把中文文件名转义成八进制
    // （项目备忘.md → "\351\241\271\347\233\256..."），直接显示给用户是一串乱码
    const 状态输出 = await 跑命令('git', ['-c', 'core.quotepath=false', 'status', '--porcelain']);
    const 本地改动 = 状态输出.split('\n').filter(Boolean).map(l => l.replace(/^\s*[A-Z?!]{1,2}\s+/, '').trim());
    const 工作区干净 = 本地改动.length === 0;

    const 当前版本 = 读版本().版本;
    let 最新版本 = 当前版本;
    try { 最新版本 = JSON.parse(await 跑命令('git', ['show', 'origin/main:版本.json'], 10000)).版本 || 当前版本; }
    catch (e) { /* 远程没有版本.json 时用当前版本兜底 */ }

    res.json({
      当前版本, 当前提交, 最新版本, 最新提交,
      有更新, 落后提交数, 领先提交数, 更新日志, 提交列表,
      工作区干净, 本地改动,
      可更新: 有更新 && 工作区干净 && 领先提交数 === 0,
      // 分叉（本地领先 > 0 且远程有新版本）→ 允许一键强制同步到远程
      可强制同步: 有更新 && 工作区干净 && 领先提交数 > 0,
      不可更新原因: !有更新 ? ''
        : !工作区干净 ? '检测到本地有未提交的改动，请先在开发机处理（commit / push 或撤销改动）后再更新'
        : 领先提交数 > 0 ? `本地有 ${领先提交数} 个未推送的提交，与远程已分叉。可点下方「强制同步到远程版本」丢弃本地这些提交、对齐远程最新版。`
        : ''
    });
  } catch (e) {
    记系统错误('update-check', e, 'GET /api/update/check');
    res.status(500).json({ 错误: '拉取远程失败，请检查网络连接或查看系统错误日志' });
  }
});

// 执行更新：拉取 GitHub 最新代码并重启
app.post('/api/update/apply', async (req, res) => {
  if (需要二次验密拦截(req, res, 安全读数据())) return;
  if (更新中) return res.status(409).json({ 错误: '更新正在进行中，请稍候' });
  更新中 = true;
  const 日志 = [];
  try {
    try { await 跑命令('git', ['rev-parse', '--git-dir'], 5000); }
    catch (e) { throw new Error('当前目录不是 git 仓库，无法在线更新'); }

    // -c core.quotepath=false：中文文件名不转义成八进制乱码
    const 状态输出 = await 跑命令('git', ['-c', 'core.quotepath=false', 'status', '--porcelain']);
    if (状态输出.trim()) throw new Error('检测到本地有未提交的改动，为避免误删代码已拒绝更新。请先在开发机 commit / push，或手动处理这些改动后再试。改动文件：' + 状态输出.split('\n').filter(Boolean).map(l => l.replace(/^\s*[A-Z?!]{1,2}\s+/, '').trim()).join('、'));
    日志.push('✅ 工作区干净');

    // 本地领先远程 = 已分叉，--ff-only 一定失败，提前给个说人话的错误
    const 领先提交数 = Number(await 跑命令('git', ['rev-list', '--count', 'origin/main..HEAD'])) || 0;
    if (领先提交数 > 0) throw new Error(`本地有 ${领先提交数} 个未推送的提交，与远程已分叉，无法快进更新。请先 push，或改在部署机上更新。`);

    const 旧版本信息 = { ...读版本() };

    // 备份数据（配置了 BACKUP_KEY 时加密写入，未配置时跳过明文落地）
    const 数据备份目录 = path.join(数据目录, '备份');
    fs.mkdirSync(数据备份目录, { recursive: true });
    const 时间戳 = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
    let 备份文件名 = `更新前_${时间戳}.json`;
    const 备密 = 读自动备份密钥();
    if (!备密) {
      备份文件名 = '';
      日志.push('⏭ 未配置 BACKUP_KEY，已跳过明文更新前备份');
    } else if (fs.existsSync(数据文件)) {
      const 完整 = { 类型: '租房管家完整备份', 版本: '1', 导出时间: 时间戳, 数据: 读数据(), 登录凭据: 读凭据(), 客人档案: 读客人档案() };
      fs.writeFileSync(path.join(数据备份目录, 备份文件名), JSON.stringify(加密备份(完整, 备密), null, 2), 'utf8');
      清理旧备份(数据备份目录);
      日志.push('✅ 已加密备份数据：' + 备份文件名);
    } else {
      日志.push('⏭ 数据文件不存在，跳过备份');
    }

    const pkg路径 = path.join(__dirname, 'package.json');
    let 旧pkg内容 = ''; try { 旧pkg内容 = fs.readFileSync(pkg路径, 'utf8'); } catch (e) {}

    try {
      await 跑远程Git(['pull', '--ff-only', 'origin', 'main'], 60000);
      日志.push('✅ git pull 完成');
    } catch (e) {
      throw new Error('git pull 失败：' + e.message);
    }

    let 装了依赖 = false;
    let 新pkg内容 = ''; try { 新pkg内容 = fs.readFileSync(pkg路径, 'utf8'); } catch (e) {}
    if (新pkg内容 && 新pkg内容 !== 旧pkg内容) {
      try {
        await 跑命令('npm', ['ci', '--omit=dev', '--ignore-scripts'], 180000);
        装了依赖 = true;
        日志.push('✅ 依赖已更新（npm ci --omit=dev --ignore-scripts）');
      } catch (e) {
        日志.push('⚠️ 代码已更新但依赖安装失败，请手动执行 npm install：' + e.message);
      }
    } else {
      日志.push('⏭ 依赖无变化，跳过 npm install');
    }

    版本缓存 = null; // 失效缓存，读取新的 commit / 版本号
    const 新版本信息 = 读版本();

    // 重启前语法与账本影子审计自检：若新代码语法坏了立即自动 git reset --hard 回旧提交
    try {
      await 更新后代码自检();
      日志.push('✅ 更新后语法与账本自检通过');
    } catch (chkErr) {
      日志.push('❌ 更新后自检未通过，正在自动回退到 ' + (旧版本信息.提交 || '旧版本') + '：' + chkErr.message);
      if (旧版本信息.提交) {
        try { await 跑命令('git', ['reset', '--hard', 旧版本信息.提交], 15000); } catch (e) {}
      }
      版本缓存 = null;
      const 更新记录文件 = path.join(数据目录, '更新记录.json');
      let 记录列表 = []; try { 记录列表 = JSON.parse(fs.readFileSync(更新记录文件, 'utf8')); } catch (e) {}
      记录列表.unshift({
        时间: new Date().toLocaleString('zh-CN'),
        更新前提交: 旧版本信息.提交, 更新后提交: 新版本信息.提交,
        更新前版本: 旧版本信息.版本, 更新后版本: 新版本信息.版本,
        备份文件: 备份文件名, 结果: '自检失败已自动回退：' + chkErr.message
      });
      fs.writeFileSync(更新记录文件, JSON.stringify(记录列表.slice(0, 50), null, 2), 'utf8');
      throw new Error('新版代码自检失败，已自动回退至旧版本，保障服务不停服：' + chkErr.message);
    }

    const 更新记录文件 = path.join(数据目录, '更新记录.json');
    let 记录列表 = []; try { 记录列表 = JSON.parse(fs.readFileSync(更新记录文件, 'utf8')); } catch (e) {}
    记录列表.unshift({
      时间: new Date().toLocaleString('zh-CN'),
      更新前提交: 旧版本信息.提交, 更新后提交: 新版本信息.提交,
      更新前版本: 旧版本信息.版本, 更新后版本: 新版本信息.版本,
      备份文件: 备份文件名, 结果: '成功'
    });
    fs.writeFileSync(更新记录文件, JSON.stringify(记录列表.slice(0, 50), null, 2), 'utf8');
    日志.push('🔄 正在重启服务...');

    res.json({ ok: true, 旧版本: 旧版本信息.版本, 新版本: 新版本信息.版本, 需重启: true, 装了依赖, 备份文件: 备份文件名, 日志 });
    触发重启();
  } catch (e) {
    更新中 = false;
    res.status(400).json({ 错误: e.message, 日志 });
  }
});

// 强制同步：本地与远程分叉（历史被 force push 改写）时，丢弃本地旧提交，直接对齐远程最新版。
// 用于部署机本地残留旧历史（含旧密码等）的场景，不用再去命令行敲 git reset --hard。
app.post('/api/update/force-sync', async (req, res) => {
  if (需要二次验密拦截(req, res, 安全读数据())) return;
  if (更新中) return res.status(409).json({ 错误: '更新正在进行中，请稍候' });
  更新中 = true;
  const 日志 = [];
  try {
    try { await 跑命令('git', ['rev-parse', '--git-dir'], 5000); }
    catch (e) { throw new Error('当前目录不是 git 仓库，无法强制同步'); }

    // 工作区必须干净：reset --hard 会丢弃所有未提交改动，绝不能在有改动时执行
    const 状态输出 = await 跑命令('git', ['-c', 'core.quotepath=false', 'status', '--porcelain']);
    if (状态输出.trim()) throw new Error('检测到本地有未提交的改动，已拒绝强制同步。改动文件：' + 状态输出.split('\n').filter(Boolean).map(l => l.slice(3).trim()).join('、'));
    日志.push('✅ 工作区干净');

    // 确认确实分叉，否则不该走强制同步（正常更新走 apply 即可）
    const 领先提交数 = Number(await 跑命令('git', ['rev-list', '--count', 'origin/main..HEAD'])) || 0;
    if (领先提交数 === 0) throw new Error('本地与远程没有分叉，请直接用「立即更新」');
    日志.push(`⚠️ 将丢弃本地 ${领先提交数} 个未推送的提交，强制对齐远程`);

    const 旧版本信息 = { ...读版本() };

    // 备份数据（配置了 BACKUP_KEY 时加密写入，未配置时跳过明文落地）
    const 数据备份目录 = path.join(数据目录, '备份');
    fs.mkdirSync(数据备份目录, { recursive: true });
    const 时间戳 = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
    let 备份文件名 = `强制同步前_${时间戳}.json`;
    const 备密 = 读自动备份密钥();
    if (!备密) {
      备份文件名 = '';
      日志.push('⏭ 未配置 BACKUP_KEY，已跳过明文强制同步前备份');
    } else if (fs.existsSync(数据文件)) {
      const 完整 = { 类型: '租房管家完整备份', 版本: '1', 导出时间: 时间戳, 数据: 读数据(), 登录凭据: 读凭据(), 客人档案: 读客人档案() };
      fs.writeFileSync(path.join(数据备份目录, 备份文件名), JSON.stringify(加密备份(完整, 备密), null, 2), 'utf8');
      清理旧备份(数据备份目录);
      日志.push('✅ 已加密备份数据：' + 备份文件名);
    } else {
      日志.push('⏭ 数据文件不存在，跳过备份');
    }

    const pkg路径 = path.join(__dirname, 'package.json');
    let 旧pkg内容 = ''; try { 旧pkg内容 = fs.readFileSync(pkg路径, 'utf8'); } catch (e) {}

    // 拉最新 + 强制对齐（reset --hard 丢弃本地旧提交）
    try {
      await 跑远程Git(['fetch', 'origin', 'main'], 60000);
      await 跑命令('git', ['reset', '--hard', 'origin/main'], 20000);
      日志.push('✅ 已强制同步到远程最新版');
    } catch (e) {
      throw new Error('强制同步失败：' + e.message);
    }

    let 装了依赖 = false;
    let 新pkg内容 = ''; try { 新pkg内容 = fs.readFileSync(pkg路径, 'utf8'); } catch (e) {}
    if (新pkg内容 && 新pkg内容 !== 旧pkg内容) {
      try {
        await 跑命令('npm', ['ci', '--omit=dev', '--ignore-scripts'], 180000);
        装了依赖 = true;
        日志.push('✅ 依赖已更新（npm ci --omit=dev --ignore-scripts）');
      } catch (e) {
        日志.push('⚠️ 代码已更新但依赖安装失败，请手动执行 npm install：' + e.message);
      }
    } else {
      日志.push('⏭ 依赖无变化，跳过 npm install');
    }

    版本缓存 = null;
    const 新版本信息 = 读版本();

    const 更新记录文件 = path.join(数据目录, '更新记录.json');
    let 记录列表 = []; try { 记录列表 = JSON.parse(fs.readFileSync(更新记录文件, 'utf8')); } catch (e) {}
    记录列表.unshift({
      时间: new Date().toLocaleString('zh-CN'),
      更新前提交: 旧版本信息.提交, 更新后提交: 新版本信息.提交,
      更新前版本: 旧版本信息.版本, 更新后版本: 新版本信息.版本,
      备份文件: 备份文件名, 结果: '强制同步'
    });
    fs.writeFileSync(更新记录文件, JSON.stringify(记录列表.slice(0, 50), null, 2), 'utf8');
    日志.push('🔄 正在重启服务...');

    res.json({ ok: true, 旧版本: 旧版本信息.版本, 新版本: 新版本信息.版本, 需重启: true, 装了依赖, 备份文件: 备份文件名, 日志 });
    触发重启();
  } catch (e) {
    更新中 = false;
    res.status(400).json({ 错误: e.message, 日志 });
  }
});

// 更新后代码自检：校验 server.js 语法、全部前端脚本可编译及现有账本影子审计
async function 更新后代码自检() {
  await 跑命令(process.execPath, ['--check', path.join(__dirname, 'server.js')], 15000);
  const vm = require('vm');
  const jsDir = path.join(__dirname, 'public', 'js');
  if (fs.existsSync(jsDir)) {
    for (const f of fs.readdirSync(jsDir).filter(n => n.endsWith('.js'))) {
      const code = fs.readFileSync(path.join(jsDir, f), 'utf8');
      new vm.Script(code, { filename: f });
    }
  }
  if (fs.existsSync(数据文件)) {
    运行影子审计(读数据());
  }
}

// 更新记录与可回退目标版本查询
app.get('/api/update/history', async (req, res) => {
  const 更新记录文件 = path.join(数据目录, '更新记录.json');
  let 记录 = [];
  try { 记录 = JSON.parse(fs.readFileSync(更新记录文件, 'utf8')); } catch (e) {}
  if (!Array.isArray(记录)) 记录 = [];
  const 当前提交 = (读版本().提交 || '').trim();
  const 候选 = 记录.find(r => r && r.更新前提交 && r.更新前提交 !== 当前提交 && String(r.结果 || '').indexOf('回退') === -1)
    || 记录.find(r => r && r.更新前提交 && r.更新前提交 !== 当前提交);
  let 可回退提交 = '';
  let 可回退版本 = '';
  if (候选 && 候选.更新前提交) {
    try {
      await 跑命令('git', ['cat-file', '-e', `${候选.更新前提交}^{commit}`], 5000);
      可回退提交 = 候选.更新前提交;
      可回退版本 = 候选.更新前版本 || 候选.更新前提交;
    } catch (e) {}
  }
  res.json({ ok: true, 当前提交, 可回退提交, 可回退版本, 记录: 记录.slice(0, 10) });
});

// 一键回退到更新前提交并重启
app.post('/api/update/rollback', async (req, res) => {
  if (需要二次验密拦截(req, res, 安全读数据())) return;
  if (更新中) return res.status(409).json({ 错误: '更新或回退操作正在进行中，请稍候' });
  更新中 = true;
  const 日志 = [];
  try {
    try { await 跑命令('git', ['rev-parse', '--git-dir'], 5000); }
    catch (e) { throw new Error('当前目录不是 git 仓库，无法回退版本'); }
    const 状态输出 = await 跑命令('git', ['-c', 'core.quotepath=false', 'status', '--porcelain']);
    if (状态输出.trim()) throw new Error('检测到本地有未提交的改动，已拒绝回退');
    日志.push('✅ 工作区干净');

    const 更新记录文件 = path.join(数据目录, '更新记录.json');
    let 记录列表 = []; try { 记录列表 = JSON.parse(fs.readFileSync(更新记录文件, 'utf8')); } catch (e) {}
    const 当前信息 = { ...读版本() };
    const 指定提交 = String((req.body && req.body.目标提交) || '').trim();
    if (指定提交) {
      const 匹配 = (Array.isArray(记录列表) ? 记录列表 : []).find(r => r && r.更新前提交 && String(r.更新前提交).trim() === 指定提交);
      if (!匹配) throw new Error('仅允许回退到更新记录中的历史提交版本');
    }
    const 候选 = 指定提交
      ? { 更新前提交: 指定提交, 更新前版本: 指定提交 }
      : (记录列表.find(r => r && r.更新前提交 && r.更新前提交 !== 当前信息.提交 && String(r.结果 || '').indexOf('回退') === -1)
        || 记录列表.find(r => r && r.更新前提交 && r.更新前提交 !== 当前信息.提交));
    const 目标提交 = 候选 && 候选.更新前提交 ? String(候选.更新前提交).trim() : '';
    if (!目标提交 || !/^[0-9a-f]{5,40}$/i.test(目标提交)) throw new Error('暂无可回退的历史版本记录');
    if (目标提交 === 当前信息.提交) throw new Error('当前已位于目标版本');
    await 跑命令('git', ['cat-file', '-e', `${目标提交}^{commit}`], 5000);

    const 数据备份目录 = path.join(数据目录, '备份');
    fs.mkdirSync(数据备份目录, { recursive: true });
    const 时间戳 = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
    let 备份文件名 = '';
    const 备密 = 读自动备份密钥();
    if (备密 && fs.existsSync(数据文件)) {
      备份文件名 = `回滚前_${时间戳}.json`;
      const 完整 = { 类型: '租房管家完整备份', 版本: '1', 导出时间: 时间戳, 数据: 读数据(), 登录凭据: 读凭据(), 客人档案: 读客人档案() };
      fs.writeFileSync(path.join(数据备份目录, 备份文件名), JSON.stringify(加密备份(完整, 备密), null, 2), 'utf8');
      清理旧备份(数据备份目录);
      日志.push('✅ 已加密备份当前数据：' + 备份文件名);
    }

    await 跑命令('git', ['reset', '--hard', 目标提交], 15000);
    日志.push(`✅ 已回退代码至提交 ${目标提交}`);
    await 更新后代码自检();
    日志.push('✅ 回退后语法与账本自检通过');
    版本缓存 = null;
    const 新信息 = 读版本();
    记录列表.unshift({
      时间: new Date().toLocaleString('zh-CN'),
      更新前提交: 当前信息.提交, 更新后提交: 新信息.提交,
      更新前版本: 当前信息.版本, 更新后版本: 新信息.版本,
      备份文件: 备份文件名, 结果: '手动回退成功'
    });
    fs.writeFileSync(更新记录文件, JSON.stringify(记录列表.slice(0, 50), null, 2), 'utf8');
    日志.push('🔄 正在重启服务...');
    res.json({ ok: true, 旧版本: 当前信息.版本, 新版本: 新信息.版本, 需重启: true, 备份文件: 备份文件名, 日志 });
    触发重启();
  } catch (e) {
    更新中 = false;
    res.status(400).json({ 错误: e && e.message ? e.message : '回退失败', 日志 });
  }
});

// 更新日志：读本地「更新日志.md」，按版本切段回给前端（各版本看日志用）
app.get('/api/update/changelog', (req, res) => res.json(读更新日志()));

// 审计操作日志 & 系统运行报错日志
app.get('/api/logs', (req, res) => {
  // 数据文件损坏时也要能看日志（报错日志不依赖数据文件）
  let 操作日志 = [];
  try { const data = 读数据(); 操作日志 = Array.isArray(data.操作日志) ? data.操作日志 : []; } catch (e) {}
  res.json({ 操作日志, 系统错误日志 });
});
app.post('/api/logs/client-error', (req, res) => {
  const b = req.body || {};
  const 信息 = String(b.信息 || '前端未知错误').slice(0, 500);
  const 路由 = String(b.路由 || '').slice(0, 200);
  const 来源 = String(b.来源 || 'frontend').slice(0, 40);
  const 堆栈 = String(b.堆栈 || '').slice(0, 600);
  记系统错误(来源, { message: 信息, stack: 堆栈 }, 路由);
  res.json({ ok: true });
});
app.post('/api/logs/clear-errors', (req, res) => {
  if (需要二次验密拦截(req, res, 安全读数据())) return;
  const 条数 = 系统错误日志.length;
  系统错误日志.length = 0;
  写错误日志(系统错误日志);
  追加独立审计(当前操作人(), '清空系统报错日志', `原 ${条数} 条`, '');
  res.json({ ok: true });
});
app.post('/api/logs/clear-ops', (req, res) => {
  const data = 读数据();
  if (需要二次验密拦截(req, res, data)) return;
  const 条数 = Array.isArray(data.操作日志) ? data.操作日志.length : 0;
  data.操作日志 = [];
  写数据(data);
  追加独立审计(当前操作人(), '清空操作日志', `原 ${条数} 条`, '');
  res.json({ ok: true });
});
app.post('/api/logs/clear-all', (req, res) => {
  const data = 读数据();
  if (需要二次验密拦截(req, res, data)) return;
  const 操作数 = Array.isArray(data.操作日志) ? data.操作日志.length : 0;
  const 错误数 = 系统错误日志.length;
  data.操作日志 = [];
  写数据(data);
  系统错误日志.length = 0;
  写错误日志(系统错误日志);
  追加独立审计(当前操作人(), '清空全部日志', `操作 ${操作数} 条 / 错误 ${错误数} 条`, '');
  res.json({ ok: true });
});

// ============ AI 大模型接口配置与智能分析（仅已登录管理员可用） ============

app.get('/api/ai/providers', (req, res) => {
  res.json(AI客户端.脱敏AI配置(AI客户端.读AI配置原始(数据目录)));
});

app.post('/api/ai/providers', (req, res) => {
  try {
    const 当前数据 = 安全读数据();
    if (需要二次验密拦截(req, res, 当前数据)) return;
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const cfg = AI客户端.读AI配置原始(数据目录);
    const id = String(b.id || '').trim();
    const 协议 = ['openai', 'gemini', 'anthropic'].includes(b.protocol) ? b.protocol : 'openai';
    const 名称 = String(b.name || '').replace(/[<>\r\n\0]/g, '').trim().slice(0, 60);
    if (!名称) return res.status(400).json({ 错误: '请填写接口名称' });
    const 校验后地址 = AI客户端.校验BaseUrl(b.baseUrl, 服务端口);
    const 模型 = String(b.model || '').replace(/[<>"'\r\n\0]/g, '').trim().slice(0, 160);
    const 传入Key = String(b.apiKey || '').trim();
    const 传入代理 = String(b.proxyUrl || '').trim();
    const 清空代理 = b.clearProxy === true;
    const 校验后代理 = 清空代理 ? '' : (传入代理 ? AI客户端.校验ProxyUrl(传入代理, 服务端口) : '');
    const 模型列表 = Array.isArray(b.models) ? b.models.map(x => String(x || '').replace(/[<>"'\r\n\0]/g, '').trim()).filter(Boolean) : null;

    if (id) {
      const idx = cfg.providers.findIndex(p => p.id === id);
      if (idx < 0) return res.status(404).json({ 错误: '未找到该 AI 接口配置' });
      const 原 = cfg.providers[idx];
      const 最终Key = 传入Key || 原.apiKey;
      const 最终代理 = 清空代理 ? '' : (传入代理 ? 校验后代理 : (原.proxyUrl || ''));
      const 原地址 = 原.baseUrl ? (() => { try { return AI客户端.校验BaseUrl(原.baseUrl, 服务端口); } catch { return String(原.baseUrl).trim(); } })() : '';
      const 原代理 = 原.proxyUrl ? (() => { try { return AI客户端.校验ProxyUrl(原.proxyUrl, 服务端口); } catch { return String(原.proxyUrl).trim(); } })() : '';
      const 地址变更 = 校验后地址 !== 原地址;
      const 代理变更 = Boolean(最终代理) && 最终代理 !== 原代理;
      const 协议变更 = 协议 !== String(原.protocol || 'openai');
      if (原.apiKey && !传入Key && (地址变更 || 代理变更 || 协议变更)) {
        return res.status(400).json({ 错误: '修改接口地址、代理地址或协议时，请重新输入 API Key' });
      }
      if (!最终Key) return res.status(400).json({ 错误: '请填写 API Key' });
      if (b.isPrimary === true) cfg.providers.forEach(p => { p.isPrimary = false; });
      cfg.providers[idx] = {
        ...原,
        name: 名称,
        protocol: 协议,
        baseUrl: 校验后地址,
        apiKey: 最终Key,
        proxyUrl: 最终代理,
        model: 模型,
        ...(模型列表 ? { models: 模型列表 } : {}),
        enabled: b.enabled !== undefined ? Boolean(b.enabled) : 原.enabled,
        isPrimary: b.isPrimary !== undefined ? Boolean(b.isPrimary) : 原.isPrimary,
      };
    } else {
      if (!传入Key) return res.status(400).json({ 错误: '首次添加必须填写 API Key' });
      const 设为首要 = b.isPrimary === true || cfg.providers.length === 0;
      if (设为首要) cfg.providers.forEach(p => { p.isPrimary = false; });
      cfg.providers.push({
        id: `ai_${crypto.randomBytes(6).toString('hex')}`,
        name: 名称,
        protocol: 协议,
        baseUrl: 校验后地址,
        apiKey: 传入Key,
        proxyUrl: 校验后代理,
        model: 模型,
        models: 模型列表 || (模型 ? [模型] : []),
        enabled: b.enabled !== false,
        isPrimary: 设为首要,
        lastTest: null,
      });
    }

    const 新配置 = AI客户端.写AI配置原始(数据目录, cfg);
    try {
      const data = 读数据();
      记操作日志(data, 当前操作人(), id ? '修改 AI 接口' : '添加 AI 接口', 名称, `协议:${协议} 模型:${模型 || '未选'}`);
      写数据(data);
    } catch (e) {}
    res.json(AI客户端.脱敏AI配置(新配置));
  } catch (e) {
    res.status(400).json({ 错误: e && e.message ? e.message : '保存失败' });
  }
});

app.put('/api/ai/providers/settings', (req, res) => {
  try {
    if (需要二次验密拦截(req, res, 安全读数据())) return;
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const cfg = AI客户端.读AI配置原始(数据目录);
    if ('autoFallback' in b) cfg.autoFallback = Boolean(b.autoFallback);
    if ('primaryId' in b && b.primaryId) {
      const 目标 = cfg.providers.find(p => p.id === String(b.primaryId));
      if (!目标) return res.status(404).json({ 错误: '未找到指定接口' });
      cfg.providers.forEach(p => { p.isPrimary = (p.id === 目标.id); });
      目标.enabled = true;
    }
    if ('toggleId' in b && b.toggleId) {
      const 目标 = cfg.providers.find(p => p.id === String(b.toggleId));
      if (!目标) return res.status(404).json({ 错误: '未找到指定接口' });
      目标.enabled = Boolean(b.enabled);
    }
    const 新配置 = AI客户端.写AI配置原始(数据目录, cfg);
    try {
      const data = 读数据();
      记操作日志(data, 当前操作人(), '调整 AI 设置', b.primaryId || b.toggleId || '全局', `自动切换:${新配置.autoFallback ? '开' : '关'}`);
      写数据(data);
    } catch (e) {}
    res.json(AI客户端.脱敏AI配置(新配置));
  } catch (e) {
    res.status(400).json({ 错误: e && e.message ? e.message : '更新失败' });
  }
});

app.delete('/api/ai/providers/:id', (req, res) => {
  const 当前数据 = 安全读数据();
  if (需要二次验密拦截(req, res, 当前数据)) return;
  const cfg = AI客户端.读AI配置原始(数据目录);
  const id = String(req.params.id || '').trim();
  const 目标 = cfg.providers.find(p => p.id === id);
  if (!目标) return res.status(404).json({ 错误: '未找到该 AI 接口' });
  cfg.providers = cfg.providers.filter(p => p.id !== id);
  const 新配置 = AI客户端.写AI配置原始(数据目录, cfg);
  try {
    const data = 读数据();
    记操作日志(data, 当前操作人(), '删除 AI 接口', 目标.name, `协议:${目标.protocol}`);
    写数据(data);
  } catch (e) {}
  res.json(AI客户端.脱敏AI配置(新配置));
});

app.post('/api/ai/models', async (req, res) => {
  try {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const cfg = AI客户端.读AI配置原始(数据目录);
    const id = String(b.id || '').trim();
    const 已有 = id ? cfg.providers.find(p => p.id === id) : null;
    const protocol = b.protocol || (已有 && 已有.protocol) || 'openai';
    const baseUrl = String(b.baseUrl || (已有 && 已有.baseUrl) || '').trim();
    const proxyUrl = b.clearProxy === true ? '' : String(b.proxyUrl || (已有 && 已有.proxyUrl) || '').trim();
    if (已有 && !b.apiKey && (baseUrl !== String(已有.baseUrl || '').trim() || proxyUrl !== String(已有.proxyUrl || '').trim() || protocol !== String(已有.protocol || 'openai'))) {
      return res.status(400).json({ ok: false, 错误: '修改接口地址、代理地址或协议测试时，请重新输入 API Key' });
    }
    const apiKey = String(b.apiKey || (已有 && 已有.apiKey) || '').trim();
    const r = await AI客户端.拉取模型列表({ protocol, baseUrl, apiKey, proxyUrl }, 服务端口);
    if (id && Array.isArray(r.models) && r.models.length) {
      const 最新cfg = AI客户端.读AI配置原始(数据目录);
      const 最新已有 = 最新cfg.providers.find(p => p.id === id);
      if (最新已有) {
        最新已有.models = r.models;
        AI客户端.写AI配置原始(数据目录, 最新cfg);
      }
    }
    res.json(r);
  } catch (e) {
    res.status(400).json({ ok: false, 错误: e && e.message ? e.message : '获取模型列表失败' });
  }
});

app.post('/api/ai/test', async (req, res) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const cfg = AI客户端.读AI配置原始(数据目录);
  const id = String(b.id || '').trim();
  const 已有 = id ? cfg.providers.find(p => p.id === id) : null;
  const protocol = b.protocol || (已有 && 已有.protocol) || 'openai';
  const baseUrl = String(b.baseUrl || (已有 && 已有.baseUrl) || '').trim();
  const proxyUrl = b.clearProxy === true ? '' : String(b.proxyUrl || (已有 && 已有.proxyUrl) || '').trim();
  if (已有 && !b.apiKey && (baseUrl !== String(已有.baseUrl || '').trim() || proxyUrl !== String(已有.proxyUrl || '').trim() || protocol !== String(已有.protocol || 'openai'))) {
    return res.status(400).json({ ok: false, 错误: '修改接口地址、代理地址或协议测试时，请重新输入 API Key' });
  }
  const 临时 = {
    protocol,
    baseUrl,
    apiKey: String(b.apiKey || (已有 && 已有.apiKey) || '').trim(),
    proxyUrl,
    model: String(b.model || (已有 && 已有.model) || '').trim(),
  };
  const nowStr = `${北京日期()} ${补零(北京().getUTCHours())}:${补零(北京().getUTCMinutes())}`;
  try {
    const r = await AI客户端.单渠道对话(临时, {
      system: '你是一个连通性测试助手，请只回复简短中文确认。',
      messages: [{ role: 'user', content: '连通性自检：无需思考推理，请直接回复「连接正常」四个字。' }],
      temperature: 0,
      maxTokens: 2048,
      timeoutMs: 35000,
      isProbe: true,
    }, 服务端口);
    const cleanReply = String(r.text || '').replace(/^[\s:："'“”‘’`]+|[\s"'“”‘’`]+$/g, '').slice(0, 80) || '连接正常';
    if (id) {
      const 最新cfg = AI客户端.读AI配置原始(数据目录);
      const 最新已有 = 最新cfg.providers.find(p => p.id === id);
      if (最新已有) {
        最新已有.lastTest = { ok: true, latencyMs: r.latencyMs, time: nowStr, message: '连接正常' };
        AI客户端.写AI配置原始(数据目录, 最新cfg);
      }
    }
    res.json({ ok: true, latencyMs: r.latencyMs, model: r.model, reply: cleanReply });
  } catch (e) {
    const msg = e && e.message ? e.message : '测试失败';
    if (id) {
      const 最新cfg = AI客户端.读AI配置原始(数据目录);
      const 最新已有 = 最新cfg.providers.find(p => p.id === id);
      if (最新已有) {
        最新已有.lastTest = { ok: false, latencyMs: 0, time: nowStr, message: msg.slice(0, 180) };
        AI客户端.写AI配置原始(数据目录, 最新cfg);
      }
    }
    res.status(400).json({ ok: false, 错误: msg });
  }
});

app.post('/api/ai/diagnose-audit', async (req, res) => {
  try {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const data = 读数据();
    const 月份 = String(b.月份 || data.settings.当前月份 || '').trim().slice(0, 7);
    if (!月份) return res.status(400).json({ ok: false, 错误: '缺少月份参数' });
    if (是写死历史月(data, 月份)) return res.status(400).json({ ok: false, 错误: `月份 ${月份} 为历史汇总数据，无明细可诊断` });
    const 房号 = String(b.房号 || '').trim().slice(0, 30);
    const 补充问题 = String(b.补充问题 || '').trim().slice(0, 500);
    const providerId = String(b.providerId || '').trim();

    const 核 = 核算月份差异(data, 月份);
    const 现算账单 = 生成月度账单列表(data, 月份);
    const { systemPrompt, userPrompt } = AI客户端.构建核算诊断数据包(data, 核, { 月份, 房号, 现算账单, 补充问题 });

    const aiRes = await AI客户端.调用AI(数据目录, {
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
      temperature: 0.2,
      maxTokens: 4096,
      timeoutMs: 90000,
    }, { providerId, 当前服务端口: 服务端口 });

    if (!aiRes.ok) return res.status(502).json({ ok: false, 错误: aiRes.错误 });
    res.json({
      ok: true,
      分析: aiRes.text,
      providerId: aiRes.providerId,
      providerName: aiRes.providerName,
      model: aiRes.model,
      latencyMs: aiRes.latencyMs,
      switchedFrom: aiRes.switchedFrom,
    });
  } catch (e) {
    记系统错误('ai-diagnose', e, 'POST /api/ai/diagnose-audit');
    res.status(500).json({ ok: false, 错误: e && e.message ? e.message : '诊断分析失败' });
  }
});

app.post('/api/ai/analyze-data', async (req, res) => {
  try {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const 问题 = String(b.问题 || '').trim().slice(0, 1000);
    if (!问题) return res.status(400).json({ ok: false, 错误: '请输入你想分析的问题' });
    const data = 读数据();
    const 基准月份 = String(b.月份 || data.settings.当前月份 || '').trim().slice(0, 7);
    const 当前场景 = String(b.场景 || '').trim().slice(0, 30);
    let 焦点房号 = String(b.房号 || '').trim().slice(0, 30);
    if (!焦点房号 && 问题) {
      const 按长房号 = (data.房源 || [])
        .map(h => String((h && h.房号) || '').trim())
        .filter(Boolean)
        .sort((a, b2) => b2.length - a.length);
      for (const rm of 按长房号) {
        const 转正则 = rm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(?<![\\dA-Za-z])${转正则}(?![\\dA-Za-z])`).test(问题)) {
          焦点房号 = rm;
          break;
        }
      }
    }
    const providerId = String(b.providerId || '').trim();
    const 敏感词 = AI客户端.收集敏感词(data);

    const 实时月 = new Set();
    for (const x of data.bills) if (x.月份) 实时月.add(x.月份);
    for (const d of data.daily) if (d.日期) 实时月.add(String(d.日期).slice(0, 7));
    for (const t of data.transactions) if (t.日期) 实时月.add(String(t.日期).slice(0, 7));
    const 历史汇总 = (data.历史总账单 || []).map(h => {
      const 有实时数据 = 实时月.has(h.月份);
      const 支出原始 = (h.支出 || 0) - (有实时数据 ? 0 : (h.月份 >= '2024-03' ? 4000 : 0));
      return { 月份: h.月份, 月租总收: h.月租 || 0, 日租总收: h.日租 || 0, 支出原始, 工资: 月工资(data.settings, h.月份) };
    });

    const 锁快照 = 月份已锁定(data, 基准月份) ? (data.月度快照 || []).find(k => k.月份 === 基准月份) : null;
    const 现算账单 = 锁快照 && Array.isArray(锁快照.账单) ? 锁快照.账单 : 生成月度账单列表(data, 基准月份);
    const 月租已收 = 锁快照
      ? 舍入((锁快照.账单 || []).filter(x => x.状态 !== '未出租').reduce((s, x) => s + 快照行已收(x), 0))
      : 算月已收(data, 基准月份);
    const 日租已收 = data.daily.filter(d => String(d.日期 || '').startsWith(基准月份)).reduce((s, d) => s + (Number(d.金额) || 0), 0);
    const 支出 = data.transactions.filter(t => String(t.日期 || '').startsWith(基准月份)).reduce((s, t) => s + (Number(t.金额) || 0), 0);
    const 工资 = 月工资(data.settings, 基准月份);
    const 当月汇总 = { 月份: 基准月份, 月租已收: 舍入(月租已收), 日租已收: 舍入(日租已收), 支出: 舍入(支出), 工资, 合计: 舍入(月租已收 + 日租已收 - 支出 - 工资) };

    const { systemPrompt } = AI客户端.构建经营分析数据包(data, { 基准月份, 现算账单, 历史汇总, 当月汇总, 当前场景, 焦点房号 });
    const 历史 = Array.isArray(b.历史对话) ? b.历史对话.slice(-6) : [];
    const messages = [];
    for (const h of 历史) {
      if (!h || !h.content) continue;
      messages.push({
        role: h.role === 'assistant' ? 'assistant' : 'user',
        content: AI客户端.脱敏自由文本(String(h.content).slice(0, 1500), 敏感词),
      });
    }
    messages.push({ role: 'user', content: AI客户端.脱敏自由文本(问题, 敏感词) });

    const aiRes = await AI客户端.调用AI(数据目录, {
      system: systemPrompt,
      messages,
      temperature: 0.25,
      maxTokens: 4096,
      timeoutMs: 90000,
    }, { providerId, 当前服务端口: 服务端口 });

    if (!aiRes.ok) return res.status(502).json({ ok: false, 错误: aiRes.错误 });
    res.json({
      ok: true,
      分析: aiRes.text,
      providerId: aiRes.providerId,
      providerName: aiRes.providerName,
      model: aiRes.model,
      latencyMs: aiRes.latencyMs,
      switchedFrom: aiRes.switchedFrom,
    });
  } catch (e) {
    记系统错误('ai-analyze', e, 'POST /api/ai/analyze-data');
    res.status(500).json({ ok: false, 错误: e && e.message ? e.message : '数据分析失败' });
  }
});

// 外部自动化只读摘要接口配置（n8n / Webhook：查看状态、生成或重置 Bearer Token）
app.get('/api/digest/config', (req, res) => {
  const c = 读摘要配置();
  res.json({
    ok: true,
    enabled: Boolean(c.enabled),
    hasToken: Boolean(c.tokenHash),
    tokenMask: c.tokenMask || '',
    updatedAt: c.updatedAt || '',
  });
});

app.post('/api/digest/config', (req, res) => {
  const data = 安全读数据();
  if (需要二次验密拦截(req, res, data)) return;
  const b = (req.body && typeof req.body === 'object') ? req.body : {};
  const action = String(b.action || '').trim();
  if (action === 'disable') {
    写摘要配置({ enabled: false, tokenHash: '', tokenMask: '', updatedAt: 格式化北京时间() });
    try {
      const d = 读数据();
      记操作日志(d, 当前操作人(), '停用自动化摘要接口', '/api/digest', '');
      写数据(d);
    } catch (e) {}
    return res.json({ ok: true, enabled: false, hasToken: false, tokenMask: '' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const tokenMask = `${token.slice(0, 6)}••••••${token.slice(-4)}`;
  const updatedAt = 格式化北京时间();
  写摘要配置({ enabled: true, tokenHash, tokenMask, updatedAt });
  try {
    const d = 读数据();
    记操作日志(d, 当前操作人(), '生成自动化摘要密钥', '/api/digest', tokenMask);
    写数据(d);
  } catch (e) {}
  return res.json({ ok: true, enabled: true, hasToken: true, token, tokenMask, updatedAt });
});

// 未匹配的 /api/* 统一返回 JSON 并记入系统错误日志（不再落入 HTML 页面）
app.use('/api', (req, res) => {
  const 目标 = `${req.method} ${req.originalUrl}`;
  记系统错误('api-404', `接口不存在 (${目标})`, 目标);
  res.status(404).json({ 错误: `接口不存在：${目标}` });
});

// 全局 Express 异常兜底与未捕获异常记录
app.use((err, req, res, next) => {
  记系统错误('express', err, `${req.method} ${req.originalUrl}`);
  console.error('[Express Error]', req.method, req.originalUrl, err && err.stack || err);
  if (res.headersSent) return next(err);
  const 状态码 = err.status || 500;
  res.status(状态码).json({ 错误: 状态码 >= 500 ? '服务器内部错误' : ((err && err.message) || '请求参数无效') });
});
process.on('unhandledRejection', reason => {
  记系统错误('unhandledRejection', reason, 'process');
  console.error('[unhandledRejection]', reason);
});
process.on('uncaughtException', err => {
  记系统错误('uncaughtException', err, 'process');
  console.error('[uncaughtException]', err);
});

const 端口 = 服务端口;
// 在线更新重启时，旧进程可能还没完全释放端口，新进程立刻 listen 会 EADDRINUSE。
// 不重试的话新进程会以非 88 的退出码挂掉，guard.js 判定为正常退出跟着一起退出 → 服务彻底下线，
// 用户只看到「重启超时」，必须回电脑重新双击 启动.bat。所以这里必须重试。
// 注意：只建一个 server 对象、只挂一个 error 监听器，重试时复用同一个 server 调 .listen()。
// 不能用 app.listen() 每次重试都调一次——Express 的 app.listen 会在同一个 app 上反复叠
// 加 error 监听器，第 2 次失败时旧监听器也一起触发，重试次数会指数级翻倍。
const 服务 = require('http').createServer(app);
let 重试次数 = 0;
服务.on('error', e => {
  if (e.code === 'EADDRINUSE' && 重试次数 < 6) {
    重试次数 += 1;
    console.log(`端口 ${端口} 暂时被占用，500ms 后重试（${重试次数}/6）`);
    setTimeout(() => 服务.listen(端口, '127.0.0.1'), 500);
  } else {
    console.error('启动失败：' + e.message);
    process.exit(1);
  }
});
服务.listen(端口, '127.0.0.1', () => {
  console.log('租房管家已启动（绑定 127.0.0.1，经 nginx 反代对外）：');
  console.log(`  本机访问：http://localhost:${端口}`);
  console.log('数据文件：' + 数据文件);
  console.log('按 Ctrl+C 停止');
  // 服务启动后补一份当日自动备份（若今日尚未生成）
  每日自动备份();
  清理待上传附件();
});
