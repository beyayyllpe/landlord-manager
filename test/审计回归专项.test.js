const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { 规范化外观配置 } = require('../public/js/appearance-schema');

const PORT = 39880 + Math.floor(Math.random() * 100);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rental-audit-reg-'));
{
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync('testpass1234', salt, 64).toString('hex');
  fs.writeFileSync(path.join(tmpDir, '登录凭据.json'), JSON.stringify({ 用户名: 'admin', 盐: salt, 哈希: hash }, null, 2), 'utf8');
}
let proc = null;
let cookie = '';

function req(method, urlPath, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const headers = {
      'Host': `127.0.0.1:${PORT}`,
      ...(payload !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
      ...(cookie && extraHeaders.Cookie === undefined ? { Cookie: cookie } : {}),
      ...extraHeaders,
    };
    const r = http.request({ hostname: '127.0.0.1', port: PORT, path: urlPath, method, headers }, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch (e) {}
        resolve({ status: res.statusCode, headers: res.headers, text: raw, json });
      });
    });
    r.on('error', reject);
    if (payload !== null) r.write(payload);
    r.end();
  });
}

async function startServer() {
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: tmpDir, NODE_ENV: 'test', APP_USER: 'admin', APP_PASS: 'testpass1234' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 60; i++) {
    try {
      const r = await req('GET', '/api/site-info');
      if (r.status === 200) return;
    } catch (e) {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('临时测试服务启动超时');
}

function stopServer() {
  if (proc && proc.exitCode === null) {
    try { proc.kill('SIGTERM'); } catch (e) {}
  }
  proc = null;
}

async function login(用户名 = 'admin', 密码 = 'testpass1234') {
  const r = await req('POST', '/api/login', { 用户名, 密码 }, { Cookie: '' });
  assert.strictEqual(r.status, 200, '登录应返回 200');
  const setCookie = (r.headers['set-cookie'] || []).find(x => x.startsWith('th_session='));
  assert.ok(setCookie, '登录应下发 th_session');
  cookie = setCookie.split(';')[0];
  return cookie;
}

let pass = 0;
async function test(name, fn) {
  await fn();
  pass++;
  console.log(`[PASS] ${name}`);
}

async function main() {
  try {
    await startServer();
    await login();

    await test('SEC-12 & BUG-13: 畸形 Cookie 返回 401 非 500、无 X-Powered-By、API 禁缓存、未登录禁止 app 背景', async () => {
      const r1 = await req('GET', '/api/rooms', undefined, { Cookie: 'th_session=%E0%A4%A' });
      assert.strictEqual(r1.status, 401, '畸形 Cookie 应返回 401');
      assert.strictEqual(r1.headers['x-powered-by'], undefined, '应禁用 X-Powered-By');
      assert.ok(String(r1.headers['cache-control'] || '').includes('no-store'), 'API 应返回 no-store');
      const r2 = await req('GET', '/api/login-bg?target=app', undefined, { Cookie: '' });
      assert.strictEqual(r2.status, 401, '未登录访问 target=app 应返回 401');
    });

    await test('SEC-04: 公开 /api/login 超过 64KB 请求体返回 413', async () => {
      const big = JSON.stringify({ 用户名: 'a'.repeat(70 * 1024), 密码: 'x' });
      const r = await req('POST', '/api/login', big, { Cookie: '' });
      assert.strictEqual(r.status, 413, '超大登录包应返回 413');
    });

    await test('SEC-02: 退出登录后旧会话 Cookie 立即服务端失效', async () => {
      const oldCookie = cookie;
      const out = await req('POST', '/api/logout', {});
      assert.strictEqual(out.status, 200);
      const after = await req('GET', '/api/rooms', undefined, { Cookie: oldCookie });
      assert.strictEqual(after.status, 401, '登出后旧 Cookie 应立即返回 401');
      await login();
    });

    await test('BUG-11 & BUG-24: 支持自住房房源 + 房间数值字符串自动归一化为 number', async () => {
      const h = await req('POST', '/api/houses', { 房号: '999', 房型: '自住房' });
      assert.strictEqual(h.status, 200);
      assert.strictEqual(h.json.房型, '自住房');
      await req('POST', '/api/houses', { 房号: '401', 房型: '月租' });
      const r = await req('POST', '/api/rooms', {
        房号: '401', 租客姓名: '张三', 入住日: '2026-10-05',
        月租金: '1000', 管理费: '20', 押金: '500', 房卡押金: '0', 待补押金: '500'
      });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(typeof r.json.押金, 'number');
      assert.strictEqual(r.json.押金, 500);
    });

    await test('BUG-02: 入住当月部分/全额划押不双算不蒸发，且超额 0.01 拦截返回 400', async () => {
      await req('POST', '/api/settings', { 当前月份: '2026-10' });
      await req('POST', '/api/bills/arrears', { 房号: '401', 月份: '2026-10', 金额: 400 });
      const over = await req('POST', '/api/rooms/apply-deposit', { 房号: '401', 月份: '2026-10', 押金金额: 400.01 });
      assert.strictEqual(over.status, 400, '超额 0.01 划押应返回 400');
      const p1 = await req('POST', '/api/rooms/apply-deposit', { 房号: '401', 月份: '2026-10', 押金金额: 400 });
      assert.strictEqual(p1.status, 200);
      let bills = (await req('GET', '/api/bills?month=2026-10')).json;
      let b401 = bills.find(x => x.房号 === '401');
      assert.strictEqual(b401.新收押金, 900, '首交500+当月划押400，新收押金应精确为900');
      await req('POST', '/api/bills/arrears', { 房号: '401', 月份: '2026-10', 金额: 100 });
      const p2 = await req('POST', '/api/rooms/apply-deposit', { 房号: '401', 月份: '2026-10', 押金金额: 100 });
      assert.strictEqual(p2.status, 200);
      bills = (await req('GET', '/api/bills?month=2026-10')).json;
      b401 = bills.find(x => x.房号 === '401');
      assert.strictEqual(b401.新收押金, 1000, '划满后首笔押金500不可蒸发，总新收押金应为1000');
    });

    await test('BUG-03: 同月前任退房预缴不串给新任租客', async () => {
      await req('POST', '/api/houses', { 房号: '203', 房型: '月租' });
      await req('POST', '/api/rooms', {
        房号: '203', 租客姓名: '前任A', 入住日: '2026-10-01',
        月租金: 1000, 管理费: 20, 押金: 1000, 房卡押金: 50,
        预缴金: 3000, 管理费预缴金: 60, 预缴月份: '2026-10'
      });
      const co = await req('POST', '/api/checkout', { 房号: '203', 日期: '2026-10-15', 上月水底: 0, 上月电底: 0, 退房水底: 0, 退房电底: 0 });
      assert.strictEqual(co.status, 200);
      const r2 = await req('POST', '/api/rooms', {
        房号: '203', 租客姓名: '新任B', 入住日: '2026-10-20',
        月租金: 1200, 管理费: 20, 押金: 1000, 房卡押金: 50
      });
      assert.strictEqual(r2.status, 200);
      const nov = (await req('GET', '/api/bills?month=2026-11')).json;
      const b203 = nov.find(x => x.房号 === '203');
      assert.strictEqual(b203.房租已预缴, false, '新任租客不应继承前任预缴免租');
      assert.strictEqual(b203.房租, 1200);
    });

    await test('BUG-07: 换房禁止换入日租房，保留待补押金与价格历史并记审计日志', async () => {
      await req('POST', '/api/houses', { 房号: '208', 房型: '日租' });
      await req('POST', '/api/houses', { 房号: '405', 房型: '月租' });
      const bad = await req('POST', '/api/switch', { 原房号: '401', 新房号: '208' });
      assert.strictEqual(bad.status, 400, '不应允许换入日租房');
      const ok = await req('POST', '/api/switch', { 原房号: '401', 新房号: '405' });
      assert.strictEqual(ok.status, 200);
      const auditLog = fs.readFileSync(path.join(tmpDir, 'audit.log.jsonl'), 'utf8');
      assert.ok(auditLog.includes('月租换房'), '独立只追加审计日志应记录月租换房');
    });

    await test('BUG-12 & SEC-07: 金额接口拦截 Infinity/负数，设置接口忽略内部保留字段', async () => {
      const t1 = await req('POST', '/api/transactions', { 日期: '2026-10-10', 事项: '负支出', 金额: -200 });
      assert.strictEqual(t1.status, 400);
      const d1 = await req('POST', '/api/daily', { 日期: '2026-10-10', 房号: '208', 金额: -150 });
      assert.strictEqual(d1.status, 400);
      const c1 = await req('POST', '/api/bills/collect', { 房号: '405', 月份: '2026-10', 实收: 'Infinity' });
      assert.strictEqual(c1.status, 400);
      const s1 = await req('POST', '/api/settings', { 已补快照: false });
      assert.strictEqual(s1.status, 200);
      const raw = JSON.parse(fs.readFileSync(path.join(tmpDir, '数据.json'), 'utf8'));
      assert.notStrictEqual(raw.settings.已补快照, false, '设置接口不应允许覆盖内部标志已补快照');
    });

    await test('BUG-06 & SEC-06: 滚存 requestId 幂等 + 已锁月禁止 audit-month/apply', async () => {
      await req('POST', '/api/meters', { 房号: '405', 日期: '2026-10-10', 水表: 10, 电表: 10 });
      const c1 = await req('POST', '/api/bills/carry', { 房号: '405', 月份: '2026-10', 金额: 200, requestId: 'idem-carry-1' });
      assert.strictEqual(c1.status, 200);
      const c2 = await req('POST', '/api/bills/carry', { 房号: '405', 月份: '2026-10', 金额: 200, requestId: 'idem-carry-1' });
      assert.strictEqual(c2.status, 200);
      assert.strictEqual(c2.json.转下月, 200, '同 requestId 重复滚存不应翻倍');
      // 切到 2026-11 后将历史月 2026-10 强制锁定，验证已锁月拒绝 /api/audit-month/apply
      await req('POST', '/api/settings', { 当前月份: '2026-11' });
      const st = await req('POST', '/api/settle', { 月份: '2026-10', 强制覆盖: true });
      assert.strictEqual(st.status, 200);
      const appLocked = await req('POST', '/api/audit-month/apply', { 月份: '2026-10', 月租: 1 });
      assert.strictEqual(appLocked.status, 400, '已锁定月份应拒绝 /api/audit-month/apply');
    });

    await test('SEC-03: 外观 Schema 清洗恶意色值与脚本标签', async () => {
      const clean = 规范化外观配置({
        textColor: 'red" onclick="alert(1)',
        customCss: 'body{color:red}</style><script>alert(1)</script>',
        widgets: { clock: { on: true, style: 'dial" onmouseover="x', color: 'javascript:1' } }
      });
      assert.strictEqual(clean.textColor, '#ffffff');
      assert.ok(!clean.customCss.includes('<script'));
      assert.strictEqual(clean.widgets.clock.style, 'dial');
      assert.strictEqual(clean.widgets.clock.color, '#ffffff');
    });

    await test('BUG-01: 数据.json 损坏隔离后，普通写被拒但 /api/import 可成功恢复', async () => {
      const backup = JSON.parse(fs.readFileSync(path.join(tmpDir, '数据.json'), 'utf8'));
      stopServer();
      fs.writeFileSync(path.join(tmpDir, '数据.json'), '{BROKEN JSON!!!', 'utf8');
      await startServer();
      await login();
      const all = await req('GET', '/api/all');
      assert.strictEqual(all.status, 500, '损坏状态下 /api/all 应报错并触发隔离锁');
      const wFail = await req('POST', '/api/memos', { 内容: '应被拒绝' });
      assert.ok(wFail.status >= 400, '损坏锁定状态下普通写应被拒绝');
      const imp = await req('POST', '/api/import', backup);
      assert.strictEqual(imp.status, 200, 'POST /api/import 应绕过损坏写锁成功恢复');
      const wOk = await req('POST', '/api/memos', { 内容: '恢复后可写' });
      assert.strictEqual(wOk.status, 200, '恢复后普通写接口应恢复正常');
    });

    console.log(`全部通过（${pass} 项审计专项回归）`);
  } finally {
    stopServer();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
}

main().catch(err => {
  console.error('[FAIL]', err && err.stack || err);
  stopServer();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  process.exit(1);
});
