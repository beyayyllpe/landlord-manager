'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const dns = require('dns');

const 允许协议 = new Set(['openai', 'gemini', 'anthropic']);
const 内置CLAUDE模型 = [
  'claude-sonnet-4-5',
  'claude-3-7-sonnet-latest',
  'claude-3-5-sonnet-latest',
  'claude-3-5-haiku-latest',
];

function 配置文件路径(数据目录) {
  return path.join(数据目录, 'ai-providers.json');
}

function 掩码Key(apiKey) {
  const s = String(apiKey || '').trim();
  if (!s) return '';
  if (s.length >= 10) return `${s.slice(0, 4)}••••••••${s.slice(-4)}`;
  return `${s.slice(0, Math.min(2, s.length))}••••••`;
}

function 规范化Provider(p) {
  const item = p && typeof p === 'object' ? p : {};
  const protocol = 允许协议.has(item.protocol) ? item.protocol : 'openai';
  const models = Array.isArray(item.models)
    ? [...new Set(item.models.map(x => String(x || '').trim()).filter(Boolean))].slice(0, 300)
    : [];
  let lastTest = null;
  if (item.lastTest && typeof item.lastTest === 'object') {
    lastTest = {
      ok: Boolean(item.lastTest.ok),
      latencyMs: Number(item.lastTest.latencyMs) || 0,
      time: String(item.lastTest.time || '').slice(0, 40),
      message: String(item.lastTest.message || '').slice(0, 200),
    };
  }
  return {
    id: String(item.id || `ai_${crypto.randomBytes(6).toString('hex')}`).replace(/[^\w-]/g, '').slice(0, 40) || `ai_${crypto.randomBytes(6).toString('hex')}`,
    name: String(item.name || '').trim().slice(0, 60) || '未命名接口',
    protocol,
    baseUrl: String(item.baseUrl || '').trim().slice(0, 400),
    apiKey: String(item.apiKey || '').trim().slice(0, 500),
    proxyUrl: String(item.proxyUrl || '').trim().slice(0, 400),
    model: String(item.model || '').trim().slice(0, 160),
    models,
    enabled: item.enabled !== false,
    isPrimary: Boolean(item.isPrimary),
    lastTest,
  };
}

function 规范化配置(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const list = Array.isArray(obj.providers) ? obj.providers.map(规范化Provider) : [];
  let seenPrimary = false;
  for (const p of list) {
    if (p.isPrimary && p.enabled && !seenPrimary) {
      seenPrimary = true;
    } else {
      p.isPrimary = false;
    }
  }
  if (!seenPrimary) {
    const firstEnabled = list.find(p => p.enabled);
    if (firstEnabled) firstEnabled.isPrimary = true;
  }
  return {
    autoFallback: obj.autoFallback !== false,
    providers: list,
  };
}

function 读AI配置原始(数据目录) {
  try {
    const file = 配置文件路径(数据目录);
    if (!fs.existsSync(file)) return { autoFallback: true, providers: [] };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return 规范化配置(parsed);
  } catch (e) {
    return { autoFallback: true, providers: [] };
  }
}

function 写AI配置原始(数据目录, cfg) {
  const normalized = 规范化配置(cfg);
  fs.mkdirSync(数据目录, { recursive: true });
  const file = 配置文件路径(数据目录);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
  return normalized;
}

function 脱敏AI配置(cfg) {
  const c = 规范化配置(cfg);
  return {
    autoFallback: Boolean(c.autoFallback),
    providers: c.providers.map(p => ({
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      baseUrl: p.baseUrl,
      model: p.model,
      models: Array.isArray(p.models) ? p.models : [],
      enabled: Boolean(p.enabled),
      isPrimary: Boolean(p.isPrimary),
      lastTest: p.lastTest || null,
      hasKey: Boolean(p.apiKey),
      apiKeyMasked: 掩码Key(p.apiKey),
      hasProxy: Boolean(p.proxyUrl),
      proxyUrlMasked: 掩码ProxyUrl(p.proxyUrl),
    })),
  };
}

function 统计可用AI渠道数(数据目录) {
  const cfg = 读AI配置原始(数据目录);
  return cfg.providers.filter(p => p.enabled && p.baseUrl && p.apiKey && p.model).length;
}

function 规范化主机IP(rawHost) {
  const h = String(rawHost || '').trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (!h) return '';
  const mDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(h);
  if (mDotted && net.isIPv4(mDotted[1])) return mDotted[1];
  const mHex = /^(?:::ffff:|(?:0{1,4}:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(h);
  if (mHex) {
    const hi = parseInt(mHex[1], 16), lo = parseInt(mHex[2], 16);
    if (Number.isFinite(hi) && Number.isFinite(lo) && hi <= 0xffff && lo <= 0xffff) {
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }
  return h;
}

function 校验IP安全(rawHost, port, 当前服务端口 = 3000, 场景 = 'Base URL') {
  const host = 规范化主机IP(rawHost);
  if (!host) throw new Error(`${场景}缺少主机地址`);
  const selfPort = Number(当前服务端口) || 3000;
  const 阻塞提示 = 场景 === '代理地址' ? '安全策略拒绝使用云元数据地址作为代理' : '安全策略拒绝访问云元数据或保留地址';

  if (
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host === '100.100.100.200' ||
    host === 'fd00:ec2::254'
  ) {
    throw new Error(阻塞提示);
  }

  if (net.isIPv4(host)) {
    const [a, b] = host.split('.').map(Number);
    if (a === 169 && b === 254) throw new Error(阻塞提示);
    if (a === 0 || host === '255.255.255.255') throw new Error(阻塞提示);
    if (a === 127 && Number(port) === selfPort) {
      throw new Error(`${场景 === '代理地址' ? '代理端口' : 'Base URL '}不能指向当前系统自身端口`);
    }
    if (process.env.AI_BLOCK_PRIVATE_NET === '1' && 场景 === 'Base URL') {
      if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 127) {
        throw new Error('安全策略拒绝访问内网或回环地址');
      }
    }
    return;
  }

  if (net.isIPv6(host)) {
    const 纯 = host.replace(/^0+:0+:0+:0+:0+:0+:0+:0+$/, '::');
    if (纯 === '::' || /^fe[89ab][0-9a-f]:/i.test(host) || host === 'fe80::' || /^fe[89ab][0-9a-f]$/i.test(host.split(':')[0])) {
      throw new Error(阻塞提示);
    }
    if ((host === '::1' || /^(?:0{1,4}:){7}0{0,3}1$/.test(host)) && Number(port) === selfPort) {
      throw new Error(`${场景 === '代理地址' ? '代理端口' : 'Base URL '}不能指向当前系统自身端口`);
    }
    if (process.env.AI_BLOCK_PRIVATE_NET === '1' && 场景 === 'Base URL' && (/^f[cd]/i.test(host) || host === '::1')) {
      throw new Error('安全策略拒绝访问内网或回环地址');
    }
    return;
  }

  if (host === 'localhost' && Number(port) === selfPort) {
    throw new Error(`${场景 === '代理地址' ? '代理端口' : 'Base URL '}不能指向当前系统自身端口`);
  }
}

function 校验BaseUrl(rawUrl, 当前服务端口 = 3000) {
  const s = String(rawUrl || '').trim();
  if (!s) throw new Error('Base URL 不能为空');
  let u;
  try {
    u = new URL(s);
  } catch (e) {
    throw new Error('Base URL 格式不正确，请包含 http:// 或 https://');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Base URL 仅支持 http:// 或 https:// 协议');
  }
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) throw new Error('Base URL 缺少主机地址');
  const port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80);
  校验IP安全(host, port, 当前服务端口, 'Base URL');
  return u.toString().replace(/\/+$/, '');
}

function 掩码ProxyUrl(rawProxy) {
  const s = String(rawProxy || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.username || u.password) {
      const dec = v => { try { return decodeURIComponent(v); } catch (e) { return v; } };
      const usr = dec(u.username || '');
      const uMask = usr ? `${usr.slice(0, 2)}•••@` : '•••@';
      return `${u.protocol}//${uMask}${u.host}`;
    }
    return `${u.protocol}//${u.host}`;
  } catch (e) {
    return '已配置代理';
  }
}

function 校验ProxyUrl(rawProxy, 当前服务端口 = 3000) {
  const s = String(rawProxy || '').trim();
  if (!s) return '';
  let u;
  try {
    u = new URL(s);
  } catch (e) {
    throw new Error('代理地址格式不正确，支持 http:// 或 socks5://（如 http://127.0.0.1:7890）');
  }
  if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(u.protocol)) {
    throw new Error('代理协议仅支持 http://、https://、socks5:// 或 socks5h://');
  }
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) throw new Error('代理地址缺少主机名');
  const defaultPort = u.protocol === 'https:' ? 443 : (u.protocol === 'http:' ? 80 : 1080);
  const port = u.port ? Number(u.port) : defaultPort;
  校验IP安全(host, port, 当前服务端口, '代理地址');
  return u.toString().replace(/\/+$/, '');
}

function 创建Socket缓冲读取器(sock) {
  let buf = Buffer.alloc(0);
  let closed = false;
  let errObj = null;
  let waiter = null;

  const notify = () => {
    if (waiter) {
      const w = waiter;
      waiter = null;
      w();
    }
  };
  const onData = chunk => {
    buf = Buffer.concat([buf, chunk]);
    notify();
  };
  const onErr = err => {
    errObj = err || new Error('代理连接异常');
    notify();
  };
  const onClose = () => {
    closed = true;
    notify();
  };

  sock.on('data', onData);
  sock.on('error', onErr);
  sock.on('close', onClose);

  const waitMore = (timeoutMs, timeoutMsg) => new Promise((resolve, reject) => {
    let timer = null;
    const done = () => {
      if (timer) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      if (waiter === done) waiter = null;
      reject(new Error(timeoutMsg || '代理握手超时'));
    }, timeoutMs);
    waiter = done;
  });

  return {
    async readExact(needBytes, timeoutMs = 6000, timeoutMsg = '代理握手超时，请核对协议与端口是否匹配（HTTP 常用 7890，SOCKS5 常用 7891）') {
      while (buf.length < needBytes) {
        if (errObj) throw errObj;
        if (closed) throw new Error('代理连接提前关闭');
        await waitMore(timeoutMs, timeoutMsg);
      }
      const head = buf.subarray(0, needBytes);
      buf = buf.subarray(needBytes);
      return head;
    },
    async readUntilDoubleCrlf(timeoutMs = 6000) {
      while (true) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx !== -1) {
          const head = buf.subarray(0, idx).toString('latin1');
          buf = buf.subarray(idx + 4);
          return head;
        }
        if (buf.length > 16384) throw new Error('代理响应头过长');
        if (errObj) throw errObj;
        if (closed) throw new Error('代理连接提前关闭');
        await waitMore(timeoutMs, '代理 CONNECT 握手超时，请核对代理协议与端口是否匹配');
      }
    },
    detach() {
      sock.pause();
      sock.removeListener('data', onData);
      sock.removeListener('error', onErr);
      sock.removeListener('close', onClose);
      if (buf.length > 0) sock.unshift(buf);
      buf = Buffer.alloc(0);
    },
  };
}

async function 建立HTTP代理连接(proxyUrlObj, targetHost, targetPort, timeoutMs) {
  const pHost = String(proxyUrlObj.hostname || '').replace(/^\[|\]$/g, '');
  const pPort = Number(proxyUrlObj.port) || (proxyUrlObj.protocol === 'https:' ? 443 : 80);
  const dec = v => { try { return decodeURIComponent(v); } catch (e) { return v; } };
  const auth = (proxyUrlObj.username || proxyUrlObj.password)
    ? 'Basic ' + Buffer.from(`${dec(proxyUrlObj.username)}:${dec(proxyUrlObj.password)}`).toString('base64')
    : '';
  const stepTimeout = Math.min(timeoutMs || 15000, 6000);

  const sock = await new Promise((resolve, reject) => {
    const s = proxyUrlObj.protocol === 'https:'
      ? tls.connect({ host: pHost, port: pPort, servername: pHost })
      : net.connect(pPort, pHost);
    const readyEvent = proxyUrlObj.protocol === 'https:' ? 'secureConnect' : 'connect';
    const timer = setTimeout(() => { try { s.destroy(); } catch (e) {} reject(new Error('连接代理服务器超时')); }, stepTimeout);
    s.once(readyEvent, () => { clearTimeout(timer); resolve(s); });
    s.once('error', err => { clearTimeout(timer); reject(new Error(`连接代理失败：${err.message}`)); });
  });

  const reader = 创建Socket缓冲读取器(sock);
  try {
    const hostPort = `${targetHost}:${targetPort}`;
    const lines = [
      `CONNECT ${hostPort} HTTP/1.1`,
      `Host: ${hostPort}`,
      ...(auth ? [`Proxy-Authorization: ${auth}`] : []),
      'Connection: keep-alive',
      '',
      '',
    ];
    sock.write(lines.join('\r\n'));

    const head = await reader.readUntilDoubleCrlf(stepTimeout);
    const statusLine = head.split('\r\n')[0] || '';
    const m = statusLine.match(/^HTTP\/1\.[01]\s+(\d{3})/);
    const code = m ? Number(m[1]) : 0;
    if (code !== 200) {
      throw new Error(`代理 CONNECT 握手失败：${statusLine || 'HTTP ' + code}`);
    }
    reader.detach();
    return sock;
  } catch (e) {
    reader.detach();
    try { sock.destroy(); } catch (err) {}
    throw e;
  }
}

async function 建立SOCKS5连接(proxyUrlObj, targetHost, targetPort, timeoutMs) {
  const pHost = String(proxyUrlObj.hostname || '').replace(/^\[|\]$/g, '');
  const pPort = Number(proxyUrlObj.port) || 1080;
  const dec = v => { try { return decodeURIComponent(v); } catch (e) { return v; } };
  const usr = dec(proxyUrlObj.username || '');
  const pwd = dec(proxyUrlObj.password || '');
  const hasAuth = Boolean(usr || pwd);
  const stepTimeout = Math.min(timeoutMs || 15000, 6000);

  const sock = await new Promise((resolve, reject) => {
    const s = net.connect(pPort, pHost);
    const timer = setTimeout(() => { try { s.destroy(); } catch (e) {} reject(new Error('连接 SOCKS5 代理超时')); }, stepTimeout);
    s.once('connect', () => { clearTimeout(timer); resolve(s); });
    s.once('error', err => { clearTimeout(timer); reject(new Error(`连接 SOCKS5 代理失败：${err.message}`)); });
  });

  const reader = 创建Socket缓冲读取器(sock);
  try {
    const methods = hasAuth ? [0x00, 0x02] : [0x00];
    sock.write(Buffer.from([0x05, methods.length, ...methods]));
    const sel = await reader.readExact(2, stepTimeout);
    if (sel[0] === 0x48) {
      throw new Error('该端口返回了 HTTP 响应而非 SOCKS5 协议，请将前缀改为 http:// 或更换为 SOCKS5 端口');
    }
    if (sel[0] !== 0x05) throw new Error('SOCKS5 协议版本异常（请检查代理协议与端口是否匹配）');
    if (sel[1] === 0xFF) throw new Error('SOCKS5 代理拒绝了认证方式');

    if (sel[1] === 0x02) {
      if (!hasAuth) throw new Error('SOCKS5 代理要求用户名和密码');
      const uBuf = Buffer.from(usr, 'utf8');
      const pBuf = Buffer.from(pwd, 'utf8');
      if (uBuf.length > 255 || pBuf.length > 255) throw new Error('SOCKS5 用户名或密码过长');
      sock.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
      const authResp = await reader.readExact(2, stepTimeout);
      if (authResp[1] !== 0x00) throw new Error('SOCKS5 账号或密码认证失败');
    } else if (sel[1] !== 0x00) {
      throw new Error(`不支持的 SOCKS5 认证方式：${sel[1]}`);
    }

    let addrBuf;
    if (net.isIPv4(targetHost)) {
      addrBuf = Buffer.from([0x01, ...targetHost.split('.').map(n => Number(n) & 0xff)]);
    } else {
      const hBuf = Buffer.from(targetHost, 'utf8');
      if (hBuf.length > 255) throw new Error('目标域名过长');
      addrBuf = Buffer.concat([Buffer.from([0x03, hBuf.length]), hBuf]);
    }
    const portBuf = Buffer.from([(targetPort >> 8) & 0xff, targetPort & 0xff]);
    sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrBuf, portBuf]));

    const head = await reader.readExact(4, stepTimeout);
    if (head[1] !== 0x00) throw new Error(`SOCKS5 CONNECT 失败（错误码 ${head[1]}）`);
    if (head[3] === 0x01) await reader.readExact(6, stepTimeout);
    else if (head[3] === 0x04) await reader.readExact(18, stepTimeout);
    else if (head[3] === 0x03) {
      const l = await reader.readExact(1, stepTimeout);
      await reader.readExact(l[0] + 2, stepTimeout);
    }
    reader.detach();
    return sock;
  } catch (e) {
    reader.detach();
    try { sock.destroy(); } catch (err) {}
    throw e;
  }
}

async function 经过代理请求(targetUrl, { method = 'GET', headers = {}, body = null, timeoutMs = 25000, proxyUrl = '' }) {
  const t = new URL(targetUrl);
  const p = new URL(proxyUrl);
  const isHttpsTarget = t.protocol === 'https:';
  const tHost = String(t.hostname || '').replace(/^\[|\]$/g, '');
  const tPort = Number(t.port) || (isHttpsTarget ? 443 : 80);

  // HTTP 目标 + HTTP 代理：直接发标准绝对 URL 代理请求，兼容常规与轻量测试 HTTP 代理
  if (!isHttpsTarget && p.protocol === 'http:') {
    const pHost = String(p.hostname || '').replace(/^\[|\]$/g, '');
    const pPort = Number(p.port) || 80;
    const dec = v => { try { return decodeURIComponent(v); } catch (e) { return v; } };
    const auth = (p.username || p.password)
      ? 'Basic ' + Buffer.from(`${dec(p.username)}:${dec(p.password)}`).toString('base64')
      : '';
    return await new Promise((resolve, reject) => {
      const reqHeaders = { ...headers, Host: t.host, Connection: 'close' };
      if (auth) reqHeaders['Proxy-Authorization'] = auth;
      if (body != null && reqHeaders['Content-Length'] == null && reqHeaders['content-length'] == null) {
        reqHeaders['Content-Length'] = Buffer.byteLength(body);
      }
      const req = http.request({
        host: pHost,
        port: pPort,
        method,
        path: targetUrl,
        headers: reqHeaders,
        timeout: timeoutMs,
      }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const status = Number(res.statusCode) || 0;
          resolve({ ok: status >= 200 && status < 300, status, text });
        });
      });
      req.on('timeout', () => { req.destroy(new Error('代理请求超时')); });
      req.on('error', err => reject(err));
      if (body != null) req.write(body);
      req.end();
    });
  }

  const baseSock = (p.protocol === 'socks5:' || p.protocol === 'socks5h:')
    ? await 建立SOCKS5连接(p, tHost, tPort, Math.min(timeoutMs, 15000))
    : await 建立HTTP代理连接(p, tHost, tPort, Math.min(timeoutMs, 15000));

  const reqLib = isHttpsTarget ? https : http;
  return await new Promise((resolve, reject) => {
    let settled = false;
    let tlsSock = null;
    const reqHeaders = { ...headers, Connection: 'close' };
    if (body != null && reqHeaders['Content-Length'] == null && reqHeaders['content-length'] == null) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body);
    }

    const proxyAgent = new reqLib.Agent({ keepAlive: false });
    proxyAgent.createConnection = () => {
      if (!isHttpsTarget) {
        process.nextTick(() => {
          if (!baseSock.destroyed && baseSock.isPaused()) baseSock.resume();
        });
        return baseSock;
      }
      tlsSock = tls.connect({
        socket: baseSock,
        ...(net.isIP(tHost) ? {} : { servername: tHost }),
        ALPNProtocols: ['http/1.1'],
      });
      return tlsSock;
    };

    let req = null;
    const cleanup = () => {
      clearTimeout(overallTimer);
      try { if (req) req.destroy(); } catch (e) {}
      try { if (tlsSock) tlsSock.destroy(); } catch (e) {}
      try { baseSock.destroy(); } catch (e) {}
    };
    const overallTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('代理响应超时'));
    }, timeoutMs);

    req = reqLib.request({
      hostname: tHost,
      port: tPort,
      method,
      path: `${t.pathname || '/'}${t.search || ''}`,
      headers: reqHeaders,
      agent: proxyAgent,
      timeout: timeoutMs,
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        if (settled) return;
        settled = true;
        const text = Buffer.concat(chunks).toString('utf8');
        const status = Number(res.statusCode) || 0;
        cleanup();
        resolve({ ok: status >= 200 && status < 300, status, text });
      });
      res.on('error', err => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      });
    });
    req.on('timeout', () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('代理响应超时'));
    });
    req.on('error', err => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });
    if (body != null) req.write(body);
    req.end();
  });
}

async function 解析并校验域名目标(rawUrl, 默认端口, 当前服务端口, 场景) {
  const u = new URL(rawUrl);
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const port = u.port ? Number(u.port) : 默认端口;
  校验IP安全(host, port, 当前服务端口, 场景);
  const norm = 规范化主机IP(host);
  if (!net.isIP(norm)) {
    const addrs = await dns.promises.lookup(host, { all: true });
    if (!Array.isArray(addrs) || !addrs.length) throw new Error(`无法解析${场景}主机名`);
    for (const a of addrs) 校验IP安全(a.address, port, 当前服务端口, 场景);
  }
}

async function 统一请求(targetUrl, { method = 'GET', headers = {}, body = null, timeoutMs = 25000, proxyUrl = '', 当前服务端口 = 3000 } = {}) {
  const cleanProxy = String(proxyUrl || '').trim();
  if (cleanProxy) {
    const pu = new URL(cleanProxy);
    const pDef = pu.protocol === 'https:' ? 443 : (pu.protocol === 'http:' ? 80 : 1080);
    await 解析并校验域名目标(cleanProxy, pDef, 当前服务端口, '代理地址');
    const tu = new URL(targetUrl);
    const tHost = String(tu.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    const tPort = tu.port ? Number(tu.port) : (tu.protocol === 'https:' ? 443 : 80);
    校验IP安全(tHost, tPort, 当前服务端口, 'Base URL');
    return await 经过代理请求(targetUrl, { method, headers, body, timeoutMs, proxyUrl: cleanProxy });
  }
  const tu = new URL(targetUrl);
  const tDef = tu.protocol === 'https:' ? 443 : 80;
  await 解析并校验域名目标(targetUrl, tDef, 当前服务端口, 'Base URL');
  const resp = await fetch(targetUrl, {
    method,
    headers,
    ...(body != null ? { body } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  return {
    ok: resp.ok,
    status: resp.status,
    text: await resp.text(),
  };
}

function 解析协议端点(protocol, baseUrl, model = '') {
  const proto = 允许协议.has(protocol) ? protocol : 'openai';
  const cleanUrl = String(baseUrl || '').trim().replace(/\/+$/, '');
  const u = new URL(cleanUrl);
  let pathname = u.pathname.replace(/\/+$/, '');

  if (proto === 'openai') {
    if (pathname.endsWith('/chat/completions')) {
      pathname = pathname.slice(0, -'/chat/completions'.length);
    } else if (pathname.endsWith('/models')) {
      pathname = pathname.slice(0, -'/models'.length);
    }
    if (!pathname || pathname === '/') {
      pathname = '/v1';
    }
    const prefix = `${u.origin}${pathname}`;
    return {
      chatUrl: `${prefix}/chat/completions`,
      modelsUrl: `${prefix}/models`,
    };
  }

  if (proto === 'gemini') {
    if (pathname.endsWith('/v1beta/models')) pathname = pathname.slice(0, -'/v1beta/models'.length);
    else if (pathname.endsWith('/v1beta')) pathname = pathname.slice(0, -'/v1beta'.length);
    const root = `${u.origin}${pathname}`;
    const cleanModel = String(model || '').trim().replace(/^models\//, '');
    return {
      chatUrl: `${root}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`,
      modelsUrl: `${root}/v1beta/models`,
    };
  }

  // anthropic
  if (pathname.endsWith('/v1/messages')) pathname = pathname.slice(0, -'/v1/messages'.length);
  else if (pathname.endsWith('/v1/models')) pathname = pathname.slice(0, -'/v1/models'.length);
  else if (pathname.endsWith('/v1')) pathname = pathname.slice(0, -'/v1'.length);
  const root = `${u.origin}${pathname}`;
  return {
    chatUrl: `${root}/v1/messages`,
    modelsUrl: `${root}/v1/models`,
  };
}

function 解析错误文本(rawText, status) {
  const txt = String(rawText || '').trim();
  if (/^\s*<!doctype|^\s*<html/i.test(txt)) {
    return `接口返回了网页而非 JSON（HTTP ${status}），请检查 Base URL 是否正确`;
  }
  try {
    const j = JSON.parse(txt);
    const msg =
      (j && j.error && (j.error.message || j.error.code || (typeof j.error === 'string' ? j.error : ''))) ||
      (j && (j.message || j.msg || j.错误 || j.detail));
    if (msg) return `HTTP ${status}: ${String(msg).slice(0, 360)}`;
  } catch (e) {}
  return `HTTP ${status}: ${txt.slice(0, 200) || '请求失败'}`;
}

async function 拉取模型列表({ protocol = 'openai', baseUrl, apiKey, proxyUrl = '' }, 当前服务端口 = 3000) {
  const proto = 允许协议.has(protocol) ? protocol : 'openai';
  const checkedUrl = 校验BaseUrl(baseUrl, 当前服务端口);
  const checkedProxy = 校验ProxyUrl(proxyUrl, 当前服务端口);
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('请先填写 API Key 再获取模型列表');

  const { modelsUrl } = 解析协议端点(proto, checkedUrl, '');
  const headers = { Accept: 'application/json' };
  if (proto === 'openai') headers.Authorization = `Bearer ${key}`;
  else if (proto === 'gemini') headers['x-goog-api-key'] = key;
  else {
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  }

  let resp;
  try {
    resp = await 统一请求(modelsUrl, {
      method: 'GET',
      headers,
      timeoutMs: 15000,
      proxyUrl: checkedProxy,
      当前服务端口,
    });
  } catch (e) {
    throw new Error(`连接模型列表接口失败：${e && e.message ? e.message : '网络异常'}`);
  }

  const rawText = resp.text;
  if (!resp.ok) {
    if (proto === 'anthropic' && (resp.status === 404 || resp.status === 405 || resp.status === 501)) {
      return {
        ok: true,
        models: [...内置CLAUDE模型],
        fallbackBuiltin: true,
        提示: '该接口未开放模型列表查询，已提供常用 Claude 模型，也可直接手动输入',
      };
    }
    throw new Error(解析错误文本(rawText, resp.status));
  }

  if (/^\s*<!doctype|^\s*<html/i.test(rawText)) {
    throw new Error(`接口返回了网页而非 JSON（HTTP ${resp.status}），请检查 Base URL 是否正确`);
  }

  let json;
  try {
    json = JSON.parse(rawText);
  } catch (e) {
    throw new Error('模型列表接口返回的不是合法 JSON');
  }

  let list = [];
  if (proto === 'gemini') {
    const arr = Array.isArray(json && json.models) ? json.models : [];
    list = arr
      .filter(m => !Array.isArray(m.supportedGenerationMethods) || m.supportedGenerationMethods.includes('generateContent'))
      .map(m => String(m.name || '').replace(/^models\//, '').trim())
      .filter(Boolean);
  } else {
    const arr = Array.isArray(json && json.data) ? json.data : (Array.isArray(json && json.models) ? json.models : []);
    list = arr
      .map(m => (typeof m === 'string' ? m : String((m && (m.id || m.name)) || '')))
      .map(s => s.trim())
      .filter(Boolean);
  }

  const 非对话模型正则 = /(?:^|[-/.])(text-embedding|embedding|embeddings|whisper|dall-e|imagen|veo|lyria|moderation|babbage|davinci|aqa|transcribe)(?:[-/.]|$)|-tts(?:-|$)|-image(?:-preview)?$/i;
  list = [...new Set(list.filter(id => !非对话模型正则.test(id)))].sort((a, b) => a.localeCompare(b));
  return {
    ok: true,
    models: list,
    fallbackBuiltin: false,
    提示: list.length ? `已获取 ${list.length} 个可用模型` : '接口连接正常，但未返回模型，可手动输入模型名',
  };
}

function 解析OpenAI文本(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) throw new Error('模型返回内容为空');
  // 兼容部分中转站无视 stream:false 仍回 SSE 流的情况
  if (txt.startsWith('data:')) {
    let acc = '';
    let reasoning = '';
    for (const line of txt.split(/\r?\n/)) {
      const s = line.trim();
      if (!s.startsWith('data:')) continue;
      const body = s.slice(5).trim();
      if (!body || body === '[DONE]') continue;
      try {
        const chunk = JSON.parse(body);
        const delta = chunk && chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
        if (delta && typeof delta.content === 'string') acc += delta.content;
        if (delta && typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
      } catch (e) {}
    }
    const out = acc.trim() || reasoning.trim();
    if (out) return out;
  }

  const json = JSON.parse(txt);
  const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
  if (!choice) throw new Error('OpenAI 响应缺少 choices');
  const msg = choice.message || {};
  let content = '';
  if (typeof msg.content === 'string') content = msg.content;
  else if (Array.isArray(msg.content)) {
    content = msg.content.map(p => (typeof p === 'string' ? p : String((p && p.text) || ''))).join('');
  } else if (typeof choice.text === 'string') {
    content = choice.text;
  }
  const out = content.trim() || String(msg.reasoning_content || '').trim();
  if (!out) throw new Error('模型未返回有效文本');
  return out;
}

function 解析Gemini文本(rawText, { isProbe = false } = {}) {
  const json = JSON.parse(String(rawText || ''));
  const blockReason = json && json.promptFeedback && json.promptFeedback.blockReason;
  if (blockReason) {
    throw new Error(`Gemini 安全策略拦截了请求（${blockReason}）`);
  }
  const cand = json && Array.isArray(json.candidates) ? json.candidates[0] : null;
  const parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
  const out = parts
    .filter(p => p && !p.thought && typeof p.text === 'string')
    .map(p => p.text)
    .join('')
    .trim();
  if (out) return out;

  const fallback = parts.filter(p => p && typeof p.text === 'string').map(p => p.text).join('').trim();
  if (fallback) return fallback;

  const finish = cand && cand.finishReason ? String(cand.finishReason) : '';
  if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'RECITATION'].includes(finish)) {
    throw new Error(`Gemini 安全策略拦截了响应（${finish}）`);
  }
  const thoughtsTokens = Number(json && json.usageMetadata && json.usageMetadata.thoughtsTokenCount) || 0;
  const hasThoughtPart = parts.some(p => p && (p.thought || p.thoughtSignature));
  if (isProbe && (thoughtsTokens > 0 || hasThoughtPart || finish === 'MAX_TOKENS') && cand) {
    return '连接正常';
  }
  if (finish === 'MAX_TOKENS') {
    throw new Error(`Gemini 思考耗尽了输出长度上限${thoughtsTokens ? `（思考已耗 ${thoughtsTokens} tokens）` : ''}，请重试或改用 Flash 模型`);
  }
  throw new Error(`Gemini 响应中没有可用文本${finish ? `（${finish}）` : ''}`);
}

function 解析Anthropic文本(rawText, { isProbe = false } = {}) {
  const json = JSON.parse(String(rawText || ''));
  const arr = Array.isArray(json && json.content) ? json.content : [];
  const out = arr
    .filter(b => b && b.type === 'text' && typeof b.text === 'string')
    .map(b => b.text)
    .join('')
    .trim();
  if (out) return out;
  if (isProbe && arr.some(b => b && b.type === 'thinking')) {
    return '连接正常';
  }
  throw new Error('Claude 响应中没有可用文本');
}

async function 单渠道对话(provider, { system = '', messages = [], temperature = 0.2, maxTokens = 4096, timeoutMs = 90000, isProbe = false }, 当前服务端口 = 3000) {
  const proto = 允许协议.has(provider.protocol) ? provider.protocol : 'openai';
  const baseUrl = 校验BaseUrl(provider.baseUrl, 当前服务端口);
  const checkedProxy = 校验ProxyUrl(provider.proxyUrl || '', 当前服务端口);
  const apiKey = String(provider.apiKey || '').trim();
  const model = String(provider.model || '').trim();
  if (!apiKey) throw new Error('未配置 API Key');
  if (!model) throw new Error('未选择模型名称');

  const { chatUrl } = 解析协议端点(proto, baseUrl, model);
  const cleanMsgs = (Array.isArray(messages) ? messages : [])
    .filter(m => m && String(m.content || '').trim())
    .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) }));
  if (!cleanMsgs.length) throw new Error('缺少对话消息');

  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  let payload;
  if (proto === 'openai') {
    headers.Authorization = `Bearer ${apiKey}`;
    const fullMsgs = system ? [{ role: 'system', content: String(system) }, ...cleanMsgs] : cleanMsgs;
    payload = { model, messages: fullMsgs, temperature, max_tokens: maxTokens, stream: false };
  } else if (proto === 'gemini') {
    headers['x-goog-api-key'] = apiKey;
    const geminiMaxTokens = isProbe ? Math.max(Number(maxTokens) || 0, 2048) : Math.max(Number(maxTokens) || 0, 8192);
    payload = {
      ...(system ? { systemInstruction: { parts: [{ text: String(system) }] } } : {}),
      contents: cleanMsgs.map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: { temperature, maxOutputTokens: geminiMaxTokens },
    };
  } else {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    payload = {
      model,
      ...(system ? { system: String(system) } : {}),
      max_tokens: maxTokens,
      temperature,
      messages: cleanMsgs,
    };
  }

  const startMs = Date.now();
  const bodyStr = JSON.stringify(payload);
  let lastErr = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await 统一请求(chatUrl, {
        method: 'POST',
        headers,
        body: bodyStr,
        timeoutMs,
        proxyUrl: checkedProxy,
        当前服务端口,
      });
      const rawText = resp.text;
      if (!resp.ok) {
        const msg = 解析错误文本(rawText, resp.status);
        const 可重试 = resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504;
        if (可重试 && attempt === 0) {
          lastErr = new Error(msg);
          await new Promise(r => setTimeout(r, 900));
          continue;
        }
        throw new Error(msg);
      }
      if (/^\s*<!doctype|^\s*<html/i.test(rawText)) {
        throw new Error(`接口返回了网页而非 JSON（HTTP ${resp.status}），请检查 Base URL 是否正确`);
      }
      const text = proto === 'openai'
        ? 解析OpenAI文本(rawText)
        : (proto === 'gemini' ? 解析Gemini文本(rawText, { isProbe }) : 解析Anthropic文本(rawText, { isProbe }));
      return { text, latencyMs: Date.now() - startMs, model };
    } catch (e) {
      lastErr = e;
      if (attempt === 0 && /fetch failed|ECONNRESET|ETIMEDOUT|network|timeout|aborted/i.test(String(e && e.message))) {
        await new Promise(r => setTimeout(r, 900));
        continue;
      }
      throw e;
    }
  }
  throw lastErr || new Error('调用大模型失败');
}

async function 调用AI(数据目录, 调用参数, { providerId = '', 当前服务端口 = 3000 } = {}) {
  const cfg = 读AI配置原始(数据目录);
  const 可用 = cfg.providers.filter(p => p.enabled && p.baseUrl && p.apiKey && p.model);
  if (!可用.length) {
    return { ok: false, 错误: '尚未配置可用的 AI 接口，请先在「设置 → 安全与灾备 → API 与外部连接」中添加并测试连接' };
  }

  let 队列 = [];
  if (providerId) {
    const 指定 = 可用.find(p => p.id === providerId);
    if (!指定) {
      return { ok: false, 错误: '指定的 AI 接口不存在或未启用/未填写完整' };
    }
    队列 = cfg.autoFallback ? [指定, ...可用.filter(p => p.id !== providerId)] : [指定];
  } else {
    const 主 = 可用.find(p => p.isPrimary) || 可用[0];
    队列 = cfg.autoFallback ? [主, ...可用.filter(p => p.id !== 主.id)] : [主];
  }

  const 失败日志 = [];
  let 首个失败渠道 = '';

  for (const p of 队列) {
    try {
      const res = await 单渠道对话(p, 调用参数, 当前服务端口);
      return {
        ok: true,
        text: res.text,
        providerId: p.id,
        providerName: p.name,
        model: res.model,
        latencyMs: res.latencyMs,
        switchedFrom: 首个失败渠道,
      };
    } catch (e) {
      if (!首个失败渠道) 首个失败渠道 = p.name;
      失败日志.push(`${p.name}（${e && e.message ? e.message : '请求失败'}）`);
    }
  }

  return { ok: false, 错误: `AI 接口调用失败：${失败日志.join('；')}` };
}

function 解析识图DataUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(s);
  if (!m) throw new Error('图片格式无效，仅支持 JPG、PNG 或 WebP 照片');
  const mimeType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
  const base64Clean = m[2].replace(/\s+/g, '');
  const bytes = Math.floor(base64Clean.length * 3 / 4);
  if (!base64Clean || bytes > 5 * 1024 * 1024) {
    throw new Error('图片大小超过 5 MB 上限，请重新拍摄或裁剪后再试');
  }
  return {
    mimeType,
    base64Clean,
    cleanDataUrl: `data:${mimeType};base64,${base64Clean}`,
  };
}

function 是视觉友好模型(provider) {
  if (!provider) return false;
  if (provider.protocol === 'gemini' || provider.protocol === 'anthropic') return true;
  return /gemini|gpt-4o|gpt-4\.1|gpt-5|claude|vl|vision|omni|pixtral|glm-4v|qwen.*vl|minimax/i.test(String(provider.model || ''));
}

async function 单渠道识图(provider, { system = '', prompt = '', imageDataUrl = '', timeoutMs = 45000 }, 当前服务端口 = 3000) {
  const proto = 允许协议.has(provider.protocol) ? provider.protocol : 'openai';
  const baseUrl = 校验BaseUrl(provider.baseUrl, 当前服务端口);
  const checkedProxy = 校验ProxyUrl(provider.proxyUrl || '', 当前服务端口);
  const apiKey = String(provider.apiKey || '').trim();
  const model = String(provider.model || '').trim();
  if (!apiKey) throw new Error('未配置 API Key');
  if (!model) throw new Error('未选择模型名称');
  const { mimeType, base64Clean, cleanDataUrl } = 解析识图DataUrl(imageDataUrl);
  const { chatUrl } = 解析协议端点(proto, baseUrl, model);

  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  let payload;
  if (proto === 'openai') {
    headers.Authorization = `Bearer ${apiKey}`;
    const userContent = [
      { type: 'text', text: String(prompt || '请识别图中的水表或电表读数') },
      { type: 'image_url', image_url: { url: cleanDataUrl } },
    ];
    const fullMsgs = system
      ? [{ role: 'system', content: String(system) }, { role: 'user', content: userContent }]
      : [{ role: 'user', content: userContent }];
    payload = { model, messages: fullMsgs, temperature: 0.1, max_tokens: 512, stream: false };
  } else if (proto === 'gemini') {
    headers['x-goog-api-key'] = apiKey;
    payload = {
      ...(system ? { systemInstruction: { parts: [{ text: String(system) }] } } : {}),
      contents: [{
        role: 'user',
        parts: [
          { text: String(prompt || '请识别图中的水表或电表读数') },
          { inlineData: { mimeType, data: base64Clean } },
        ],
      }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 1024 },
    };
  } else {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    payload = {
      model,
      ...(system ? { system: String(system) } : {}),
      max_tokens: 512,
      temperature: 0.1,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mimeType, data: base64Clean } },
          { type: 'text', text: String(prompt || '请识别图中的水表或电表读数') },
        ],
      }],
    };
  }

  const startMs = Date.now();
  const resp = await 统一请求(chatUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    timeoutMs,
    proxyUrl: checkedProxy,
    当前服务端口,
  });
  if (!resp.ok) throw new Error(解析错误文本(resp.text, resp.status));
  if (/^\s*<!doctype|^\s*<html/i.test(resp.text)) {
    throw new Error(`接口返回了网页而非 JSON（HTTP ${resp.status}），请检查 Base URL`);
  }
  const text = proto === 'openai'
    ? 解析OpenAI文本(resp.text)
    : (proto === 'gemini' ? 解析Gemini文本(resp.text) : 解析Anthropic文本(resp.text));
  return { text, latencyMs: Date.now() - startMs, model };
}

async function 调用AI识图(数据目录, 调用参数, { providerId = '', 当前服务端口 = 3000 } = {}) {
  const cfg = 读AI配置原始(数据目录);
  const 可用 = cfg.providers.filter(p => p.enabled && p.baseUrl && p.apiKey && p.model);
  if (!可用.length) {
    return { ok: false, 错误: '尚未配置可用的 AI 接口，请先在「设置 → 安全与灾备 → API 与外部连接」中添加（拍照识表需支持视觉识别的模型，如 Gemini / GPT-4o / Claude / Qwen-VL）' };
  }
  const 优先视觉 = [...可用].sort((a, b) => {
    const va = 是视觉友好模型(a) ? 1 : 0;
    const vb = 是视觉友好模型(b) ? 1 : 0;
    if (va !== vb) return vb - va;
    return (b.isPrimary ? 1 : 0) - (a.isPrimary ? 1 : 0);
  });
  let 队列;
  if (providerId) {
    const 指定 = 可用.find(p => p.id === providerId);
    if (!指定) return { ok: false, 错误: '指定的 AI 接口不存在或未启用' };
    队列 = cfg.autoFallback ? [指定, ...优先视觉.filter(p => p.id !== providerId)] : [指定];
  } else {
    队列 = cfg.autoFallback ? 优先视觉 : [优先视觉[0]];
  }
  const 失败日志 = [];
  for (const p of 队列) {
    try {
      const res = await 单渠道识图(p, 调用参数, 当前服务端口);
      return { ok: true, text: res.text, providerId: p.id, providerName: p.name, model: res.model, latencyMs: res.latencyMs };
    } catch (e) {
      失败日志.push(`${p.name}（${e && e.message ? e.message : '识别失败'}）`);
    }
  }
  return { ok: false, 错误: `AI 识表失败：${失败日志.join('；')}` };
}

// ============ 隐私脱敏与业务证据构建（严禁泄露姓名/电话/身份证/Key） ============

function 收集敏感词(data) {
  const 词集 = new Set();
  const 加名 = v => {
    const s = String(v || '').trim();
    if (!s) return;
    for (const part of s.split(/[、,，/\s]+/)) {
      const p = part.trim();
      if (p.length >= 2) 词集.add(p);
    }
  };
  for (const r of (data.rooms || [])) {
    加名(r.租客姓名);
    if (Array.isArray(r.随从人员)) for (const g of r.随从人员) 加名(g && g.姓名);
    else 加名(r.随从人员);
  }
  for (const c of (data.退房记录 || [])) {
    加名(c.租客);
    if (c.房间快照) {
      加名(c.房间快照.租客姓名);
      if (Array.isArray(c.房间快照.随从人员)) for (const g of c.房间快照.随从人员) 加名(g && g.姓名);
    }
  }
  for (const s of (data.换房记录 || [])) {
    if (s && s.原房间快照) {
      加名(s.原房间快照.租客姓名);
      if (Array.isArray(s.原房间快照.随从人员)) for (const g of s.原房间快照.随从人员) 加名(g && g.姓名);
    }
  }
  for (const d of (data.daily || [])) 加名(d.客人);
  for (const s of (data.日租房态 || [])) {
    加名(s.客人);
    if (Array.isArray(s.客人们)) for (const g of s.客人们) 加名(g && g.姓名);
  }
  for (const b of (data.日租预订 || [])) {
    加名(b.客户);
    if (Array.isArray(b.客人们)) for (const g of b.客人们) 加名(g && g.姓名);
  }
  return [...词集].sort((a, b) => b.length - a.length);
}

function 脱敏自由文本(str, 敏感词 = []) {
  let s = String(str == null ? '' : str);
  if (!s) return '';
  for (const w of 敏感词) {
    if (s.includes(w)) s = s.split(w).join('[租客]');
  }
  s = s.replace(/\b\d{17}[\dXx]\b/g, '[身份证已脱敏]');
  s = s.replace(/\b\d{15}\b/g, '[身份证已脱敏]');
  s = s.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[电话已脱敏]');
  return s;
}

function 脱敏账单行(b, 敏感词) {
  if (!b || typeof b !== 'object') return null;
  return {
    房号: b.房号,
    状态: b.状态,
    当月状态: b.当月状态 || undefined,
    交租日期: b.交租日期 || '',
    房租: b.房租,
    管理费: b.管理费,
    水费: b.水费,
    电费: b.电费,
    用水量: b.用水量,
    用电量: b.用电量,
    上月水底: b.上月水底,
    本月水底: b.本月水底,
    水费单价: b.水费单价,
    上月电底: b.上月电底,
    本月电底: b.本月电底,
    电费单价: b.电费单价,
    房间损耗: b.房间损耗 || 0,
    损耗说明: 脱敏自由文本(b.损耗说明, 敏感词),
    结转: b.结转 || 0,
    早补结转: b.早补结转 || 0,
    晚补结转: b.晚补结转 || 0,
    冲结转: b.冲结转 || 0,
    结转未付: b.结转未付 || 0,
    新收押金: b.新收押金 || 0,
    补收押金: b.补收押金 || 0,
    早补押金: b.早补押金 || 0,
    押金应付: b.押金应付 || 0,
    押金未付: b.押金未付 || 0,
    待补押金: b.待补押金 || 0,
    待补房卡押金: b.待补房卡押金 || 0,
    预缴: b.预缴 || 0,
    房租已预缴: Boolean(b.房租已预缴),
    管理费已预缴: Boolean(b.管理费已预缴),
    应付租金: b.应付租金,
    实收: b.实收 || 0,
    补缴: b.补缴 || 0,
    已收: b.已收 || 0,
    本月可用: b.本月可用,
    早补本金: b.早补本金 || 0,
    转下月: b.转下月 || 0,
    欠款: b.欠款 || 0,
    平账: Boolean(b.平账),
    已发送: Boolean(b.已发送),
    当月新租: Boolean(b.当月新租),
    可计算: Boolean(b.可计算),
    房间备注: 脱敏自由文本(b.房间备注, 敏感词),
  };
}

function 偏移月份(ym, delta) {
  const [y, m] = String(ym || '').slice(0, 7).split('-').map(Number);
  if (!y || !m) return '';
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function 构建核算诊断数据包(data, 核算结果, { 月份, 房号 = '', 现算账单 = [], 补充问题 = '' } = {}) {
  const 敏感词 = 收集敏感词(data);
  const 上月 = 偏移月份(月份, -1);

  const systemPrompt = [
    '你是「租房管家」账务系统的资深财务诊断助手。用户解锁历史月份或核验当月时，经常看不懂系统自动生成的抽象差异说明，你需要把真实数据翻译成人话并给出精确的操作修复方案。',
    '【核心算账规则（只读依据，不得自行杜撰规则）】',
    '1. 本月应付租金 = 房租 + 管理费 + 水费 + 电费 + 房间损耗(其它) + 押金应付(入住月新收/本月补收押金) + 当月预缴（注意：上月结转单独列示，不计入应付租金）。',
    '2. 已收合计 = 实收(核收/发送后录入) + 补缴(追缴) + 新收押金 + 当月预缴；其中追缴先冲「上月结转」，若实收超出本月应付则自动再冲剩余结转，剩余部分叫「本月可用」。',
    '3. 第1条逐房核验：检查「本月可用」与「本月应付」，以及「转下月滚存」和「上月结转未付」是否对齐；若开启「平账」会抹平差额，若既「已核收」又有「转下月>0」则会冲突报错。',
    '4. 租客账单展示规则：发送前补缴的钱按抄表日分为「早补结转 / 早补押金 / 早补本金」，会从发送后的展示应付中先扣减；而欠费金额 = 上月结转未付 + 本月欠款（或固化的转下月）。',
    '5. 汇总三层规则：① 逐房应付核验 → ② 总账单月租合计 → ③ 历史总账单（固化值）。解锁后若改过房租、水电、实收、押金或退房，会造成现算与历史总账单不一致；若想用最新现算同步历史，可点「确认修改并核验 → 确定核算结果并锁定」，若想放弃修改回到解锁前，可点「直接锁定(原样)」。',
    '6. 跨任与换房串档识别：若发现「当前房间档案」水电底度高于历史抄表，或当前「入住日」早于该房「历史退房记录」前任租期：先查看「换入日 / 换自房号」及「该房相关换房记录」——① 若明确为老租客换房（或虽未写换入日但前任租客入住日更晚），说明是老租客保留原首租入住日从原房换入本房，**绝对不能建议修改老租客的原入住日**，应提醒点击「直接锁定(原样)」或确认换房边界即可；② 仅当同房号无换房关联且新租客刚入住却写错入住年份（如 2026 误写成 2024）时，才提示去「房间档案」修正入住日。',
    '【回答格式要求】',
    '严格使用简体中文、清晰简洁，分三段输出：',
    '1. **核心原因**：一句话用大白话讲清楚为什么报这个错/为什么差了这笔钱；',
    '2. **关键数字对账**：把解锁前快照 vs 当前现算、应付 vs 已收/结转/滚存的算式列出来验证；',
    '3. **下一步怎么修**：直接告诉用户在核算弹窗或对应页面点哪个按钮、改哪一个数字（严禁建议用户手动修改 JSON 数据库文件）。',
    '严禁编造数据中不存在的金额；除已知房间号外不输出任何个人身份信息。',
  ].join('\n');

  const 目标房号 = String(房号 || '').trim();
  const 证据 = { 月份 };

  if (目标房号) {
    证据.诊断对象 = `单间 ${目标房号}`;
    const 房 = (data.rooms || []).find(r => r.房号 === 目标房号) || null;
    if (房) {
      证据.当前房间档案合同字段 = {
        房号: 房.房号,
        月租金: 房.月租金,
        管理费: 房.管理费,
        押金: 房.押金,
        房卡押金: 房.房卡押金,
        待补押金: 房.待补押金 || 0,
        待补房卡押金: 房.待补房卡押金 || 0,
        水费单价: 房.水费单价,
        电费单价: 房.电费单价,
        分月单价: 房.分月单价 || null,
        水表底度: 房.水表底度,
        电表底度: 房.电表底度,
        入住日: 房.入住日 || '',
        到期日: 房.到期日 || '',
        换入日: 房.换入日 || '',
        换自房号: 房.换自房号 || '',
        备注: 脱敏自由文本(房.备注, 敏感词),
      };
    }
    const 抄表 = (data.meters || [])
      .filter(m => m.房号 === 目标房号)
      .sort((a, b) => String(a.日期 || '').localeCompare(String(b.日期 || '')))
      .slice(-12)
      .map(m => ({ 日期: m.日期, 上月水表: m.上月水表, 水表: m.水表, 上月电表: m.上月电表, 电表: m.电表 }));
    证据.该房近期抄表序列 = 抄表;

    证据.当月与上月账单记录 = (data.bills || [])
      .filter(b => b.房号 === 目标房号 && (b.月份 === 月份 || b.月份 === 上月))
      .map(b => ({
        月份: b.月份,
        月租覆盖: b.月租覆盖,
        管理费覆盖: b.管理费覆盖,
        水费单价覆盖: b.水费单价,
        电费单价覆盖: b.电费单价,
        交租日覆盖: b.交租日覆盖,
        房间损耗: b.房间损耗,
        损耗说明: 脱敏自由文本(b.损耗说明, 敏感词),
        实收: b.实收,
        补缴: b.补缴,
        结转: b.结转,
        转下月: b.转下月,
        补收押金: b.补收押金,
        补收房卡押金: b.补收房卡押金,
        强制: Boolean(b.强制),
        平账: Boolean(b.平账),
        已发送: Boolean(b.已发送),
        收款日期: b.收款日期 || '',
        发送快照摘要: b.发送快照 ? 脱敏账单行(b.发送快照, 敏感词) : null,
      }));

    const 现算该房 = (现算账单 || []).find(b => b.房号 === 目标房号) || null;
    if (现算该房) 证据.当前实时试算账单 = 脱敏账单行(现算该房, 敏感词);

    const 解锁前快照列 = (data.解锁前快照 && data.解锁前快照[月份] && data.解锁前快照[月份].账单)
      || ((data.月度快照 || []).find(k => k.月份 === 月份) || {}).账单 || [];
    const 原房 = 解锁前快照列.find(x => x.房号 === 目标房号) || null;
    if (原房) 证据.解锁前原账单快照 = 脱敏账单行(原房, 敏感词);

    证据.预缴记录 = (data.预缴记录 || [])
      .filter(p => p.房号 === 目标房号)
      .map(p => ({ 月份: p.月份, 类型: p.类型, 金额: p.金额, 备注: 脱敏自由文本(p.备注, 敏感词) }));

    const 退房 = (data.退房记录 || [])
      .filter(c => c.房号 === 目标房号)
      .sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')))
      .slice(0, 8);
    if (退房.length) {
      证据.该房历史退房记录 = 退房.map(c => ({
        退房日期: c.日期,
        押金: c.押金,
        房卡押金: c.房卡押金,
        留存金额: c.留存金额,
        水电总额: c.水电总额,
        退房卫生费: c.退房卫生费,
        房间损耗: c.房间损耗,
        欠款对冲: c.欠款对冲,
        退入金额: c.退入金额,
        损耗说明: 脱敏自由文本(c.损耗说明, 敏感词),
        前任房间快照: c.房间快照 ? {
          入住日: c.房间快照.入住日 || '',
          到期日: c.房间快照.到期日 || '',
          月租金: c.房间快照.月租金,
          管理费: c.房间快照.管理费,
          水表底度: c.房间快照.水表底度,
          电表底度: c.房间快照.电表底度,
          押金: c.房间快照.押金,
          房卡押金: c.房间快照.房卡押金,
        } : null,
      }));
    }

    const 换房 = (data.换房记录 || [])
      .filter(s => s && (s.原房号 === 目标房号 || s.新房号 === 目标房号))
      .map(s => ({ 原房号: s.原房号, 新房号: s.新房号, 换房日期: s.日期 || '' }));
    if (换房.length) 证据.该房相关换房记录 = 换房;

    证据.该房异常与差异 = {
      第一条异常: (核算结果.第一条异常 || []).filter(x => x.房号 === 目标房号).map(x => ({
        ...x,
        问题: 脱敏自由文本(x.问题, 敏感词),
        解析: 脱敏自由文本(x.解析, 敏感词),
      })),
      房间差异: (核算结果.房间差异 || []).filter(x => x.房号 === 目标房号),
      结转核对: (核算结果.结转核对 && 核算结果.结转核对.行 || []).filter(x => x.房号 === 目标房号),
      交租日异常: (核算结果.交租日异常 || []).filter(x => x.房号 === 目标房号),
    };
  } else {
    证据.诊断对象 = `整月 ${月份} 综合异常与解锁变动`;
    证据.汇总对照 = {
      旧汇总: 核算结果.旧汇总,
      新汇总: 核算结果.新汇总,
      快照月租: 核算结果.快照月租,
      快照不一致: 核算结果.快照不一致,
      汇总差异: 核算结果.汇总差异,
      第一条通过: 核算结果.第一条通过,
      第二条通过: 核算结果.第二条通过,
      第三条通过: 核算结果.第三条通过,
    };
    证据.第一条异常清单 = (核算结果.第一条异常 || []).slice(0, 20).map(x => ({
      ...x,
      问题: 脱敏自由文本(x.问题, 敏感词),
      解析: 脱敏自由文本(x.解析, 敏感词),
    }));
    证据.解锁后房间金额差异 = (核算结果.房间差异 || []).slice(0, 30);
    证据.结转核对 = 核算结果.结转核对;
    证据.退房结算差异 = 核算结果.退房结算差异;
    证据.交租日异常 = 核算结果.交租日异常;
    证据.欠款房 = 核算结果.欠款房;
    证据.未抄表房 = (核算结果.未抄表房 || []).map(x => ({ 房号: x.房号 }));
    证据.待划押金房 = 核算结果.待划押金房;
    证据.退房倒补 = 核算结果.退房倒补;
    const 相关换房 = (data.换房记录 || [])
      .filter(s => s && (!s.日期 || String(s.日期).slice(0, 7) >= 月份))
      .map(s => ({ 原房号: s.原房号, 新房号: s.新房号, 换房日期: s.日期 || '', 原首租入住日: (s.原房间快照 && s.原房间快照.入住日) || '' }));
    if (相关换房.length) 证据.当月及后续换房记录 = 相关换房;
    if (核算结果.影子审计) {
      证据.影子审计结果 = {
        ok: 核算结果.影子审计.ok,
        通过数: 核算结果.影子审计.通过数,
        异常: (核算结果.影子审计.异常 || []).map(a => 脱敏自由文本(a, 敏感词)),
      };
    }
  }

  const userPrompt = [
    `请帮我诊断以下账务异常/差异数据（已剥离个人身份信息）：`,
    '```json',
    JSON.stringify(证据, null, 2),
    '```',
    补充问题 ? `用户补充提问：${脱敏自由文本(补充问题, 敏感词)}` : '',
  ].filter(Boolean).join('\n');

  return { systemPrompt, userPrompt };
}

function 构建经营分析数据包(data, { 基准月份, 现算账单 = [], 历史汇总 = [], 当月汇总 = {}, 当前场景 = '', 焦点房号 = '' } = {}) {
  const 敏感词 = 收集敏感词(data);
  const 月 = String(基准月份 || (data.settings && data.settings.当前月份) || '').slice(0, 7);
  const bDt = new Date(Date.now() + 8 * 3600 * 1000);
  const 今日日期 = bDt.toISOString().slice(0, 10);

  const 在租房号 = new Set((data.rooms || []).map(r => r.房号));
  const 日租房号 = (data.房源 || []).filter(h => h.房型 === '日租').map(h => h.房号);
  const 自住房数 = (data.房源 || []).filter(h => h.房型 === '自住房').length;
  const 脏空置集 = new Set((data.settings && data.settings.空置脏房) || []);
  const 空置房 = (data.房源 || [])
    .filter(h => !在租房号.has(h.房号) && h.房型 !== '日租' && h.房型 !== '自住房')
    .map(h => (脏空置集.has(h.房号) ? `${h.房号}(待清洁)` : h.房号));

  const 硬账目月租合计 = (data.rooms || []).reduce((s, r) => s + (Number(r.月租金) || 0), 0);
  const 硬账目管理费合计 = (data.rooms || []).reduce((s, r) => s + (Number(r.管理费) || 0), 0);

  const 待补押金列表 = (data.rooms || [])
    .filter(r => (Number(r.待补押金) || 0) > 0 || (Number(r.待补房卡押金) || 0) > 0)
    .map(r => ({ 房号: r.房号, 待补房屋押金: Number(r.待补押金) || 0, 待补房卡押金: Number(r.待补房卡押金) || 0 }));

  const 在租房间合约概况 = (data.rooms || []).map(r => ({
    房号: r.房号,
    月租金: Number(r.月租金) || 0,
    管理费: Number(r.管理费) || 0,
    押金: Number(r.押金) || 0,
    房卡押金: Number(r.房卡押金) || 0,
    待补押金: Math.round(((Number(r.待补押金) || 0) + (Number(r.待补房卡押金) || 0)) * 100) / 100,
    入住日: r.入住日 || '',
    到期日: r.到期日 || '',
  }));

  const 有效预缴池 = (data.预缴记录 || [])
    .filter(p => !p.已退房作废)
    .map(p => ({ 房号: p.房号, 起抵月份: p.月份, 类型: p.类型 || '房租', 金额: Number(p.金额) || 0 }));

  const 本月抄表房号 = new Set((data.meters || []).filter(m => String(m.日期 || '').startsWith(月)).map(m => m.房号));
  const 未抄表在租房号 = (data.rooms || [])
    .filter(r => {
      const 入月 = r.入住日 ? String(r.入住日).slice(0, 7) : '';
      if (入月 && 入月 === 月) return false;
      return !本月抄表房号.has(r.房号);
    })
    .map(r => r.房号);

  const 分段源 = (data && data.settings && Array.isArray(data.settings.房租成本分段) && data.settings.房租成本分段.length)
    ? data.settings.房租成本分段
    : [
        { 起始月份: '2023-03', 周期月数: 6, 总额: 150000 },
        { 起始月份: '2026-09', 周期月数: 6, 总额: 110000 },
      ];
  const 月房租成本 = m => {
    const mmStr = String(m || '').slice(0, 7);
    const 匹配 = 分段源.filter(x => x && x.起始月份 && String(x.起始月份) <= mmStr)
      .sort((a, b) => String(a.起始月份).localeCompare(String(b.起始月份)));
    if (!匹配.length) return 0;
    const 档 = 匹配[匹配.length - 1];
    const [sy, sm] = String(档.起始月份).split('-').map(Number);
    const [ty, tm] = mmStr.split('-').map(Number);
    const 差月 = (ty - sy) * 12 + (tm - sm);
    const 周期 = Math.max(1, Math.trunc(Number(档.周期月数) || 1));
    const 总额 = Math.max(0, Number(档.总额) || 0);
    const base = Math.floor(总额 / 周期);
    const 位置 = ((差月 % 周期) + 周期) % 周期;
    return 位置 === 周期 - 1 ? Math.round((总额 - base * (周期 - 1)) * 100) / 100 : base;
  };

  const 近期历史 = [...(Array.isArray(历史汇总) ? 历史汇总 : [])]
    .sort((a, b) => String(a.月份).localeCompare(String(b.月份)))
    .slice(-12)
    .map(r => {
      const 支出 = Number(r.支出原始 || 0);
      const 工资 = Number(r.工资 || 0);
      const 利润 = Math.round(((Number(r.月租总收) || 0) + (Number(r.日租总收) || 0) - 支出 - 工资) * 100) / 100;
      const 房租成本 = 月房租成本(r.月份);
      return {
        月份: r.月份,
        月租收入: r.月租总收 || 0,
        日租收入: r.日租总收 || 0,
        支出,
        工资,
        利润,
        固定房租成本: 房租成本,
        净利润: Math.round((利润 - 房租成本) * 100) / 100,
      };
    });

  const 月租明细 = (现算账单 || [])
    .filter(b => b.状态 !== '未出租')
    .map(b => ({
      房号: b.房号,
      状态: b.状态,
      当月新租: Boolean(b.当月新租),
      房租: b.房租,
      管理费: b.管理费,
      用水方: b.用水量,
      水费: b.水费,
      用电度: b.用电量,
      电费: b.电费,
      新收押金: b.新收押金 || 0,
      结转: b.结转 || 0,
      应付: b.应付租金,
      已收: b.已收 || 0,
      欠款: b.欠款 || 0,
      ...(b.退房日期 ? { 退房日期: b.退房日期 } : {}),
      ...(b.倒补状态 ? { 倒补状态: b.倒补状态, 倒补应补: b.倒补应补 || 0, 倒补实收: b.倒补实收 || 0 } : {}),
      ...(Array.isArray(b.前任退房) && b.前任退房.length
        ? {
          前任退房: b.前任退房.map(p => ({
            退房日期: p.退房日期 || '',
            实收: p.实收 || 0,
            跨月倒补: Boolean(p.跨月倒补),
            倒补状态: p.倒补状态 || '',
            倒补应补: p.倒补应补 || 0,
            倒补实收: p.倒补实收 || 0,
          })),
        }
        : {}),
    }));

  const 本月日租流水 = (data.daily || []).filter(d => String(d.日期 || '').startsWith(月));
  const 日租按房 = new Map();
  let 钟点单数 = 0;
  for (const d of 本月日租流水) {
    const key = d.房号 || '未填房号';
    if (!日租按房.has(key)) 日租按房.set(key, { 房号: key, 入住笔数: 0, 晚数或次: 0, 收入: 0 });
    const stat = 日租按房.get(key);
    stat.入住笔数 += 1;
    stat.晚数或次 += Number(d.入住天数) || 1;
    stat.收入 += Number(d.金额) || 0;
    if (d.房型 === '钟点') 钟点单数 += 1;
  }

  const 日租实时房态与预订 = {
    实时房态: (data.日租房态 || [])
      .filter(x => x && x.状态 && x.状态 !== '空闲')
      .map(x => ({ 房号: x.房号, 状态: x.状态, 房型: x.房型 || '', 入住日: x.入住日 || '', 天数: x.天数 || 0, 金额: Number(x.金额) || 0, 到期或退房: x.预计退房 || '' })),
    待入住预订: (data.日租预订 || [])
      .filter(bk => bk && (bk.状态 === 'pending' || bk.状态 === 'confirmed'))
      .sort((a, b) => String(a.入住日 || '').localeCompare(String(b.入住日 || '')))
      .slice(0, 30)
      .map(bk => ({ 房号: bk.房号, 入住日: bk.入住日, 离店日: bk.离店日, 天数: bk.天数 || 1, 金额: Number(bk.金额) || 0, 定金: Number(bk.定金) || 0, 渠道: bk.渠道 || '', 状态: bk.状态 })),
  };

  const 退房记录列表 = Array.isArray(data.退房记录) ? data.退房记录 : [];
  const 未结清退房倒补 = 退房记录列表
    .filter(r => (Number(r.退入金额) || 0) < 0 && !r.倒补已结清)
    .sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')))
    .map(r => ({ 房号: r.房号, 退房日期: r.日期 || '', 应补金额: Math.abs(Math.round(Number(r.退入金额) || 0)), 已重租: 在租房号.has(r.房号) }));
  const 近期退房结算 = [...退房记录列表]
    .sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')) || (Number(b.id) || 0) - (Number(a.id) || 0))
    .slice(0, 15)
    .map(r => ({
      房号: r.房号,
      退房日期: r.日期 || '',
      押金合: (Number(r.押金) || 0) + (Number(r.房卡押金) || 0) + (Number(r.留存金额) || 0),
      水电总额: Number(r.水电总额) || 0,
      卫生费: Number(r.退房卫生费) || 0,
      房间损耗: Number(r.房间损耗) || 0,
      欠款对冲: Number(r.欠款对冲) || 0,
      退入金额: Number(r.退入金额) || 0,
      倒补已结清: Boolean(r.倒补已结清),
      倒补处理方式: r.倒补处理方式 || '',
      倒补实收: Number(r.倒补实收) || 0,
      倒补归属月: r.倒补核收月份 || r.倒补平账月份 || '',
    }));

  const 本月支出明细 = (data.transactions || [])
    .filter(t => String(t.日期 || '').startsWith(月))
    .map(t => ({
      日期: t.日期,
      事项: 脱敏自由文本(t.事项, 敏感词),
      金额: Number(t.金额) || 0,
      备注: 脱敏自由文本(t.备注, 敏感词),
    }));

  const 目标房 = String(焦点房号 || '').trim();
  let 聚焦单房深度档案 = null;
  if (目标房) {
    const 现房 = (data.rooms || []).find(r => r.房号 === 目标房) || null;
    const 房源项 = (data.房源 || []).find(h => h.房号 === 目标房) || null;
    const 近账 = (data.bills || [])
      .filter(b => b.房号 === 目标房)
      .sort((a, b) => String(b.月份 || '').localeCompare(String(a.月份 || '')))
      .slice(0, 12)
      .map(b => 脱敏账单行(b, 敏感词));
    const 近表 = (data.meters || [])
      .filter(m => m.房号 === 目标房)
      .sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')) || (Number(b.id) || 0) - (Number(a.id) || 0))
      .slice(0, 12)
      .map(m => ({ 日期: m.日期, 水表: m.水表, 电表: m.电表, 上月水表: m.上月水表, 上月电表: m.上月电表 }));
    const 房退 = 退房记录列表
      .filter(r => r.房号 === 目标房)
      .sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')))
      .slice(0, 8)
      .map(r => ({
        退房日期: r.日期 || '',
        退入金额: Number(r.退入金额) || 0,
        水电总额: Number(r.水电总额) || 0,
        卫生费: Number(r.退房卫生费) || 0,
        房间损耗: Number(r.房间损耗) || 0,
        欠款对冲: Number(r.欠款对冲) || 0,
        倒补已结清: Boolean(r.倒补已结清),
        倒补处理方式: r.倒补处理方式 || '',
        倒补实收: Number(r.倒补实收) || 0,
        倒补归属月: r.倒补核收月份 || r.倒补平账月份 || '',
        前任入住日: (r.房间快照 && r.房间快照.入住日) || '',
        前任月租: r.房间快照 ? Number(r.房间快照.月租金) || 0 : undefined,
      }));
    const 房换 = (data.换房记录 || [])
      .filter(s => s && (s.原房号 === 目标房 || s.新房号 === 目标房))
      .map(s => ({ 原房号: s.原房号, 新房号: s.新房号, 换房日期: s.日期 || '' }));
    const 现算命中 = (现算账单 || []).find(b => b.房号 === 目标房) || null;
    聚焦单房深度档案 = {
      房号: 目标房,
      房型: (房源项 && 房源项.房型) || (现房 ? '月租' : '未登记'),
      当前在租合约: 现房 ? {
        入住日: 现房.入住日 || '', 到期日: 现房.到期日 || '',
        月租金: Number(现房.月租金) || 0, 管理费: Number(现房.管理费) || 0,
        押金: Number(现房.押金) || 0, 房卡押金: Number(现房.房卡押金) || 0,
        待补押金: Number(现房.待补押金) || 0, 待补房卡押金: Number(现房.待补房卡押金) || 0,
        水费单价: 现房.水费单价 ?? '', 电费单价: 现房.电费单价 ?? '',
        初始水底: 现房.水表底度 ?? '', 初始电底: 现房.电表底度 ?? '',
        换自房号: 现房.换自房号 || '', 换入日: 现房.换入日 || '',
      } : null,
      基准月算单: 现算命中 ? 脱敏账单行(现算命中, 敏感词) : null,
      近期月账单明细: 近账,
      近期抄表读数: 近表,
      该房历史退房记录: 房退,
      该房相关换房记录: 房换,
    };
  }

  const 数据包 = {
    当前用户视图: {
      所在模块: 当前场景 || '综合',
      聚焦房号: 目标房 || null,
      分析基准月份: 月,
      当前系统月份: (data.settings && data.settings.当前月份) || 月,
      今日日期,
    },
    房源概况: {
      月租在租间数: data.rooms ? data.rooms.length : 0,
      空置房间列表: 空置房,
      日租房列表: 日租房号,
      自住房数,
      在租满月固定应收: { 月租金合计: 硬账目月租合计, 管理费合计: 硬账目管理费合计, 固定总额: 硬账目月租合计 + 硬账目管理费合计 },
      待补押金房间: 待补押金列表,
    },
    在租房间合约概况,
    有效预缴池,
    基准月抄表进度: { 已抄表房数: 本月抄表房号.size, 未抄表在租房号 },
    基准月当月汇总: {
      月租已收: 当月汇总.月租已收 || 0,
      日租已收: 当月汇总.日租已收 || 0,
      支出: 当月汇总.支出 || 0,
      工资: 当月汇总.工资 || 0,
      净收支不含房租成本: 当月汇总.合计 || 0,
      基准月固定房租成本: 月房租成本(月),
    },
    基准月日租汇总: {
      总笔数: 本月日租流水.length,
      其中钟点房笔数: 钟点单数,
      分房统计: [...日租按房.values()],
    },
    日租实时房态与预订,
    退房与倒补概况: { 未结清退房倒补, 近期退房结算 },
    基准月支出明细: 本月支出明细,
    基准月月租逐房概况: 月租明细,
    近12个月收支与净利润趋势: 近期历史,
    ...(聚焦单房深度档案 ? { 聚焦单房深度档案 } : {}),
  };

  const systemPrompt = [
    '你是「租房管家」全站智能经营与账务助手。你会收到一份已经完全剥离租客姓名、手机号、身份证号的全模块脱敏数据包（涵盖总览、在租合约与到期日、水电抄表进度、月租明细与前任退房倒补、日租实时房态与预订、退房结算、日常支出及近12个月利润趋势；若聚焦单房，还附带单房深度档案）。',
    '请严格基于数据包里的真实数字回答问题，语言直白精炼、条理清晰（需要对比多房或多月时多用紧凑 Markdown 表格）；',
    '注意当前用户所在模块与聚焦房号，优先解答当下关注的切面，并主动点出关联风险（如高欠款、未结清退房倒补、即将到期合约、水电异常、待补押金、日租排期空档、大额支出）。',
    '分析利润时注意区分「毛利（月租+日租-日常支出-工资）」与「净利润（再减去楼栋半年摊销固定房租成本）」；绝不编造数据包里不存在的数字。',
    '参考经营上下文（已脱敏）：',
    JSON.stringify(数据包),
  ].join('\n');

  return { systemPrompt, 数据包 };
}

module.exports = {
  配置文件路径,
  读AI配置原始,
  写AI配置原始,
  脱敏AI配置,
  统计可用AI渠道数,
  校验BaseUrl,
  校验ProxyUrl,
  校验IP安全,
  解析并校验域名目标,
  掩码ProxyUrl,
  解析协议端点,
  拉取模型列表,
  单渠道对话,
  调用AI,
  调用AI识图,
  收集敏感词,
  脱敏自由文本,
  构建核算诊断数据包,
  构建经营分析数据包,
};
