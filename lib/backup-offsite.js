'use strict';

const fs = require('fs');
const path = require('path');
const { 校验BaseUrl, 解析并校验域名目标 } = require('./ai-client');

const 配置文件名 = 'offsite-backup.json';

function 配置路径(数据目录) {
  return path.join(数据目录, 配置文件名);
}

function 默认异地配置() {
  return {
    enabled: false,
    type: 'webdav',
    url: '',
    username: '',
    password: '',
    lastSyncAt: '',
    lastSyncFile: '',
    lastSyncOk: null,
    lastSyncMsg: '',
  };
}

function 读异地配置原始(数据目录) {
  const fp = 配置路径(数据目录);
  try {
    if (!fs.existsSync(fp)) return 默认异地配置();
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (!raw || typeof raw !== 'object') return 默认异地配置();
    return { ...默认异地配置(), ...raw, type: 'webdav' };
  } catch (e) {
    return 默认异地配置();
  }
}

function 写异地配置原始(数据目录, cfg) {
  const 规范 = { ...默认异地配置(), ...(cfg || {}), type: 'webdav' };
  fs.mkdirSync(数据目录, { recursive: true });
  const fp = 配置路径(数据目录);
  const tmp = `${fp}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(规范, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, fp);
  return 规范;
}

function 脱敏异地配置(cfg) {
  const c = cfg || 默认异地配置();
  return {
    enabled: Boolean(c.enabled),
    type: 'webdav',
    url: String(c.url || ''),
    username: String(c.username || ''),
    hasPassword: Boolean(c.password),
    lastSyncAt: String(c.lastSyncAt || ''),
    lastSyncFile: String(c.lastSyncFile || ''),
    lastSyncOk: c.lastSyncOk === null || c.lastSyncOk === undefined ? null : Boolean(c.lastSyncOk),
    lastSyncMsg: String(c.lastSyncMsg || ''),
  };
}

function 规范WebDAV目录(rawUrl, 当前服务端口 = 3000) {
  const cleaned = 校验BaseUrl(rawUrl, 当前服务端口).replace(/\/+$/, '');
  return cleaned;
}

function 构建Auth头(username, password) {
  if (!username && !password) return '';
  return 'Basic ' + Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
}

function 安全文件段(name) {
  const clean = path.basename(String(name || '')).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
  return clean || `backup_${Date.now()}.enc.json`;
}

function 是合法加密包(pkg) {
  return Boolean(
    pkg &&
    typeof pkg === 'object' &&
    pkg.类型 === '租房管家加密备份' &&
    pkg.salt &&
    pkg.iv &&
    pkg.tag &&
    pkg.data
  );
}

async function 确保WebDAV目录存在(dirUrl, authHeader) {
  try {
    const resp = await fetch(dirUrl + '/', {
      method: 'MKCOL',
      headers: authHeader ? { Authorization: authHeader } : {},
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    // 201 Created, 405 Already exists, 301/302/200/204 均视为目录可用
    if (resp.status === 401 || resp.status === 403) {
      throw new Error(`WebDAV 认证或权限被拒绝（HTTP ${resp.status}）`);
    }
  } catch (e) {
    if (e && /WebDAV 认证或权限/.test(e.message)) throw e;
    // 部分 WebDAV 服务（如已存在父目录限制）允许直接 PUT，MKCOL 非 401/403 不硬阻断
  }
}

async function 推送加密备份到WebDAV(数据目录, 加密包, 文件名, 当前服务端口 = 3000, { 时间文本 = '' } = {}) {
  const cfg = 读异地配置原始(数据目录);
  if (!cfg.url) throw new Error('尚未配置 WebDAV 目标地址');
  if (!是合法加密包(加密包)) {
    throw new Error('安全拦截：禁止向异地推送未加密明文备份');
  }
  const dirUrl = 规范WebDAV目录(cfg.url, 当前服务端口);
  const auth = 构建Auth头(cfg.username || '', cfg.password || '');
  const safeName = 安全文件段(文件名);
  const fileUrl = `${dirUrl}/${encodeURIComponent(safeName)}`;
  const body = JSON.stringify(加密包, null, 2);

  try {
    const du = new URL(dirUrl);
    await 解析并校验域名目标(dirUrl, du.protocol === 'https:' ? 443 : 80, 当前服务端口, 'Base URL');
    await 确保WebDAV目录存在(dirUrl, auth);
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      ...(auth ? { Authorization: auth } : {}),
    };
    const resp = await fetch(fileUrl, {
      method: 'PUT',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`WebDAV 上传失败（HTTP ${resp.status}${errText ? '：' + errText.slice(0, 120) : ''}）`);
    }
    const 更新 = {
      ...cfg,
      lastSyncAt: 时间文本 || new Date().toISOString(),
      lastSyncFile: safeName,
      lastSyncOk: true,
      lastSyncMsg: `已加密同步 ${safeName}（${Math.max(1, Math.round(Buffer.byteLength(body, 'utf8') / 1024))} KB）`,
    };
    写异地配置原始(数据目录, 更新);
    return { ok: true, 文件名: safeName, 状态: resp.status, 配置: 脱敏异地配置(更新) };
  } catch (e) {
    const 失败 = {
      ...cfg,
      lastSyncAt: 时间文本 || new Date().toISOString(),
      lastSyncFile: safeName,
      lastSyncOk: false,
      lastSyncMsg: (e && e.message) ? e.message : '同步失败',
    };
    try { 写异地配置原始(数据目录, 失败); } catch (err) {}
    throw e;
  }
}

module.exports = {
  读异地配置原始,
  写异地配置原始,
  脱敏异地配置,
  规范WebDAV目录,
  推送加密备份到WebDAV,
};
