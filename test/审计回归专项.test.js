const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawn, execFileSync } = require('child_process');
const { 规范化外观配置 } = require('../public/js/appearance-schema');

const PORT = 39880 + Math.floor(Math.random() * 100);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rental-audit-reg-'));
const testKeyPath = path.join(tmpDir, 'fake-gemini.key');
const testCertPath = path.join(tmpDir, 'fake-gemini.crt');

function 查找可用OpenSSL() {
  const candidates = ['openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe', '/usr/bin/openssl'];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch (e) {}
  }
  throw new Error('未找到可用的 openssl 可执行文件，无法生成 AI-08 临时测试证书');
}

{
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync('testpass1234', salt, 64).toString('hex');
  fs.writeFileSync(path.join(tmpDir, '登录凭据.json'), JSON.stringify({ 用户名: 'admin', 盐: salt, 哈希: hash }, null, 2), 'utf8');
  const opensslBin = 查找可用OpenSSL();
  execFileSync(opensslBin, [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', testKeyPath, '-out', testCertPath, '-days', '1',
    '-subj', '/CN=fake-gemini.invalid',
    '-addext', 'subjectAltName=DNS:fake-gemini.invalid',
  ], { stdio: 'ignore' });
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
    env: { ...process.env, PORT: String(PORT), DATA_DIR: tmpDir, NODE_ENV: 'test', APP_USER: 'admin', APP_PASS: 'testpass1234', NODE_EXTRA_CA_CERTS: testCertPath },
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
      const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      assert.ok(/\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/.test(css), 'style.css 必须全局声明 [hidden]{display:none!important} 防 flex/grid 覆盖隐藏属性');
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

    // ============ AI 多路接口、故障转移、SSRF 防护与隐私脱敏专项 ============
    let primaryFail = false;
    const capturedBodies = [];
    const mockAiServer = http.createServer((mreq, mres) => {
      let body = '';
      mreq.on('data', c => { body += c; });
      mreq.on('end', () => {
        const url = String(mreq.url || '');
        if (url.startsWith('/primary/')) {
          if (primaryFail) {
            mres.writeHead(502, { 'Content-Type': 'application/json' });
            mres.end(JSON.stringify({ error: { message: 'upstream 502' } }));
            return;
          }
          if (url === '/primary/v1/models') {
            mres.writeHead(200, { 'Content-Type': 'application/json' });
            mres.end(JSON.stringify({ data: [{ id: 'primary-chat' }, { id: 'primary-pro' }] }));
            return;
          }
          if (url === '/primary/v1/chat/completions') {
            capturedBodies.push({ url, headers: mreq.headers, body });
            mres.writeHead(200, { 'Content-Type': 'application/json' });
            mres.end(JSON.stringify({ choices: [{ message: { content: '连接正常' } }] }));
            return;
          }
        }
        if (url.startsWith('/backup/')) {
          if (url === '/backup/v1/models') {
            mres.writeHead(200, { 'Content-Type': 'application/json' });
            mres.end(JSON.stringify({ data: [{ id: 'backup-chat-1' }, { id: 'backup-reasoner' }] }));
            return;
          }
          if (url === '/backup/v1/chat/completions') {
            capturedBodies.push({ url, headers: mreq.headers, body });
            mres.writeHead(200, { 'Content-Type': 'application/json' });
            mres.end(JSON.stringify({ choices: [{ message: { content: '诊断结论：已切换备用通道完成分析' } }] }));
            return;
          }
        }
        if (url.startsWith('/gemini/')) {
          if (url === '/gemini/v1beta/models') {
            assert.strictEqual(mreq.headers['x-goog-api-key'], 'gem-secret-9999');
            mres.writeHead(200, { 'Content-Type': 'application/json' });
            mres.end(JSON.stringify({
              models: [
                { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
                { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] },
                { name: 'models/gemini-3-pro-image', supportedGenerationMethods: ['generateContent'] },
                { name: 'models/text-embedding-004', supportedGenerationMethods: ['generateContent'] },
              ],
            }));
            return;
          }
          if (url.includes(':generateContent')) {
            assert.strictEqual(mreq.headers['x-goog-api-key'], 'gem-secret-9999');
            capturedBodies.push({ url, headers: mreq.headers, body });
            mres.writeHead(200, { 'Content-Type': 'application/json' });
            mres.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: '连接正常' }] } }] }));
            return;
          }
        }
        mres.writeHead(404, { 'Content-Type': 'application/json' });
        mres.end(JSON.stringify({ error: 'not found' }));
      });
    });

    await new Promise(resolve => mockAiServer.listen(0, '127.0.0.1', resolve));
    const mockPort = mockAiServer.address().port;
    const mockOrigin = `http://127.0.0.1:${mockPort}`;

    try {
      await test('AI-01: 多渠道配置保存、Key 脱敏下发、保留原 Key 与 SSRF 拦截', async () => {
        const ssrfMeta = await req('POST', '/api/ai/providers', {
          name: '恶意元数据', protocol: 'openai', baseUrl: 'http://169.254.169.254/latest', apiKey: 'sk-123456', model: 'x'
        });
        assert.strictEqual(ssrfMeta.status, 400, '应拦截云元数据地址');
        const ssrfSelf = await req('POST', '/api/ai/providers', {
          name: '自指端口', protocol: 'openai', baseUrl: `http://127.0.0.1:${PORT}/api`, apiKey: 'sk-123456', model: 'x'
        });
        assert.strictEqual(ssrfSelf.status, 400, '应拦截本系统自身端口');

        const p1 = await req('POST', '/api/ai/providers', {
          name: '主用通道', protocol: 'openai', baseUrl: `${mockOrigin}/primary/v1`, apiKey: 'sk-primary-secret-1234', model: 'primary-chat', isPrimary: true
        });
        assert.strictEqual(p1.status, 200);
        const p2 = await req('POST', '/api/ai/providers', {
          name: '备用通道', protocol: 'openai', baseUrl: `${mockOrigin}/backup/v1`, apiKey: 'sk-backup-secret-5678', model: 'backup-chat-1'
        });
        assert.strictEqual(p2.status, 200);
        const p3 = await req('POST', '/api/ai/providers', {
          name: 'Gemini通道', protocol: 'gemini', baseUrl: `${mockOrigin}/gemini`, apiKey: 'gem-secret-9999', model: 'gemini-2.5-flash'
        });
        assert.strictEqual(p3.status, 200);

        const listRes = await req('GET', '/api/ai/providers');
        assert.strictEqual(listRes.status, 200);
        assert.strictEqual(listRes.json.providers.length, 3);
        const rawListText = JSON.stringify(listRes.json);
        assert.ok(!rawListText.includes('sk-primary-secret-1234'), '列表接口严禁返回明文 apiKey');
        assert.ok(!rawListText.includes('gem-secret-9999'), '列表接口严禁返回明文 Gemini Key');
        assert.ok(listRes.json.providers.every(p => p.hasKey && p.apiKeyMasked && p.apiKey === undefined));

        // 编辑渠道不传 apiKey 时应保留原密钥
        const primaryItem = listRes.json.providers.find(x => x.name === '主用通道');
        const upd = await req('POST', '/api/ai/providers', {
          id: primaryItem.id, name: '主用通道', protocol: 'openai', baseUrl: `${mockOrigin}/primary/v1`, apiKey: '', model: 'primary-chat'
        });
        assert.strictEqual(upd.status, 200);
        assert.strictEqual(upd.json.providers.find(x => x.id === primaryItem.id).hasKey, true);
      });

      await test('AI-02: 拉取模型列表（OpenAI & Gemini）与测试连接', async () => {
        const listRes = (await req('GET', '/api/ai/providers')).json.providers;
        const p1 = listRes.find(x => x.name === '主用通道');
        const p3 = listRes.find(x => x.name === 'Gemini通道');

        const m1 = await req('POST', '/api/ai/models', { id: p1.id });
        assert.strictEqual(m1.status, 200);
        assert.deepStrictEqual(m1.json.models, ['primary-chat', 'primary-pro']);

        const m3 = await req('POST', '/api/ai/models', { id: p3.id });
        assert.strictEqual(m3.status, 200);
        assert.deepStrictEqual(m3.json.models, ['gemini-2.5-flash']);

        const t1 = await req('POST', '/api/ai/test', { id: p1.id });
        assert.strictEqual(t1.status, 200);
        assert.strictEqual(t1.json.ok, true);

        const t3 = await req('POST', '/api/ai/test', { id: p3.id });
        assert.strictEqual(t3.status, 200);
        assert.strictEqual(t3.json.ok, true);
      });

      await test('AI-03 & AI-04: 主用 502 自动切换备用 + 隐私信息脱敏硬校验', async () => {
        await req('POST', '/api/houses', { 房号: '606', 房型: '月租' });
        await req('POST', '/api/rooms', {
          房号: '606', 租客姓名: '李四隐私名', 电话: '13912345678', 身份证: '440102199003071234',
          随从人员: '王五随从', 入住日: '2026-11-01', 月租金: 1500, 管理费: 20, 押金: 1500, 房卡押金: 50,
          备注: '李四隐私名 联系 13912345678 证 440102199003071234'
        });

        capturedBodies.length = 0;
        primaryFail = true;

        const diag = await req('POST', '/api/ai/diagnose-audit', { 月份: '2026-11', 房号: '606' });
        assert.strictEqual(diag.status, 200, '主渠道 502 时应自动切换到备用渠道返回 200');
        assert.strictEqual(diag.json.ok, true);
        assert.strictEqual(diag.json.providerName, '备用通道');
        assert.strictEqual(diag.json.switchedFrom, '主用通道');

        const ana = await req('POST', '/api/ai/analyze-data', {
          月份: '2026-11',
          问题: '请分析 606 房租客李四隐私名 13912345678 的情况和本月营收'
        });
        assert.strictEqual(ana.status, 200);
        assert.strictEqual(ana.json.ok, true);

        assert.ok(capturedBodies.length >= 2, '上游应至少收到 2 次完整请求');
        for (const reqItem of capturedBodies) {
          assert.ok(!reqItem.body.includes('李四隐私名'), '发给大模型的数据包严禁包含租客真实姓名');
          assert.ok(!reqItem.body.includes('王五随从'), '发给大模型的数据包严禁包含随从姓名');
          assert.ok(!reqItem.body.includes('13912345678'), '发给大模型的数据包严禁包含手机号');
          assert.ok(!reqItem.body.includes('440102199003071234'), '发给大模型的数据包严禁包含身份证号');
        }
        primaryFail = false;

        // 验证跨任前任退房历史快照（如 2026-08 诊断可回溯 2026-10 退房记录）及隐私脱敏
        const AI客户端 = require('../lib/ai-client');
        const pkg = AI客户端.构建核算诊断数据包({
          rooms: [{ 房号: '708', 入住日: '2024-12-01', 水表底度: 388, 电表底度: 5957, 月租金: 1200, 管理费: 20 }],
          meters: [{ 房号: '708', 日期: '2026-08-18', 水表: 367, 电表: 5362 }],
          bills: [],
          退房记录: [{
            id: 8, 房号: '708', 日期: '2026-10-15', 租客: '前任张三隐私名',
            房间快照: { 房号: '708', 租客姓名: '前任张三隐私名', 入住日: '2026-07-18', 水表底度: 361, 电表底度: 5207, 月租金: 1300, 管理费: 20, 押金: 1300, 房卡押金: 50 },
          }],
        }, {}, { 月份: '2026-08', 房号: '708' });
        assert.ok(pkg.userPrompt.includes('2026-07-18') && pkg.userPrompt.includes('361') && pkg.userPrompt.includes('5207'), '应带出跨月前任退房快照底度与入住日证据');
        assert.ok(!pkg.userPrompt.includes('前任张三隐私名'), '跨任前任退房证据中严禁包含前任租客姓名');
      });

      await test('AI-05: 完整加密备份导出与导入保留多路 AI 配置', async () => {
        const exp = await req('POST', '/api/export', { 口令: 'BackupPass123456', 含附件: false });
        assert.strictEqual(exp.status, 200);
        const before = (await req('GET', '/api/ai/providers')).json.providers;
        for (const p of before) {
          const del = await req('DELETE', `/api/ai/providers/${p.id}`);
          assert.strictEqual(del.status, 200);
        }
        assert.strictEqual((await req('GET', '/api/ai/providers')).json.providers.length, 0);

        const imp = await req('POST', '/api/import', { 备份: exp.json, 口令: 'BackupPass123456' });
        assert.strictEqual(imp.status, 200);
        const after = (await req('GET', '/api/ai/providers')).json.providers;
        assert.strictEqual(after.length, 3, '完整备份导入后应还原全部 AI 接口配置');
      });

      await test('AI-06: HTTP 带认证代理转发模型列表与连通测试，且接口列表中脱敏代理密码', async () => {
        let proxyHitCount = 0;
        const mockProxy = http.createServer((preq, pres) => {
          const expectedAuth = 'Basic ' + Buffer.from('proxyuser:proxypass').toString('base64');
          if (preq.headers['proxy-authorization'] !== expectedAuth) {
            pres.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="test"' });
            pres.end('Proxy Auth Required');
            return;
          }
          proxyHitCount++;
          const target = new URL(preq.url);
          const fwdHeaders = { ...preq.headers };
          delete fwdHeaders['proxy-authorization'];
          const fReq = http.request({
            hostname: target.hostname,
            port: target.port,
            path: target.pathname + target.search,
            method: preq.method,
            headers: fwdHeaders,
          }, fRes => {
            pres.writeHead(fRes.statusCode, fRes.headers);
            fRes.pipe(pres);
          });
          fReq.on('error', err => {
            pres.writeHead(502);
            pres.end(err.message);
          });
          preq.pipe(fReq);
        });
        await new Promise(resolve => mockProxy.listen(0, '127.0.0.1', resolve));
        const proxyPort = mockProxy.address().port;

        try {
          const addProxy = await req('POST', '/api/ai/providers', {
            name: '经代理节点',
            protocol: 'openai',
            baseUrl: `${mockOrigin}/backup/v1`,
            apiKey: 'sk-via-proxy-8888',
            proxyUrl: `http://proxyuser:proxypass@127.0.0.1:${proxyPort}`,
            model: 'backup-chat-1',
          });
          assert.strictEqual(addProxy.status, 200);
          const rawJson = JSON.stringify(addProxy.json);
          assert.ok(!rawJson.includes('proxypass'), '返回列表中严禁包含代理明文密码');
          const item = addProxy.json.providers.find(x => x.name === '经代理节点');
          assert.strictEqual(item.hasProxy, true);
          assert.ok(item.proxyUrlMasked.includes('127.0.0.1'));

          const m = await req('POST', '/api/ai/models', { id: item.id });
          assert.strictEqual(m.status, 200);
          assert.deepStrictEqual(m.json.models, ['backup-chat-1', 'backup-reasoner']);

          const t = await req('POST', '/api/ai/test', { id: item.id });
          assert.strictEqual(t.status, 200);
          assert.strictEqual(t.json.ok, true);
          assert.strictEqual(proxyHitCount, 2, '拉取模型与连通测试均应真实经过代理服务器');

          const clr = await req('POST', '/api/ai/providers', {
            id: item.id, name: '经代理节点', protocol: 'openai', baseUrl: `${mockOrigin}/backup/v1`, model: 'backup-chat-1', clearProxy: true
          });
          assert.strictEqual(clr.status, 200);
          assert.strictEqual(clr.json.providers.find(x => x.id === item.id).hasProxy, false, 'clearProxy=true 应清空代理');
        } finally {
          await new Promise(resolve => mockProxy.close(resolve));
        }
      });

      await test('AI-07: SOCKS5 带认证代理转发模型列表与连通测试', async () => {
        const net = require('net');
        let socksHitCount = 0;
        const mockSocks = net.createServer(client => {
          let stage = 0;
          let buf = Buffer.alloc(0);
          let remote = null;
          client.on('data', chunk => {
            if (stage === 3) { if (remote) remote.write(chunk); return; }
            buf = Buffer.concat([buf, chunk]);
            if (stage === 0) {
              if (buf.length < 2) return;
              const nMethods = buf[1];
              if (buf.length < 2 + nMethods) return;
              buf = buf.subarray(2 + nMethods);
              stage = 1;
              client.write(Buffer.from([0x05, 0x02])); // 要求账号密码认证
            }
            if (stage === 1) {
              if (buf.length < 2) return;
              const uLen = buf[1];
              if (buf.length < 3 + uLen) return;
              const pLen = buf[2 + uLen];
              const total = 3 + uLen + pLen;
              if (buf.length < total) return;
              const usr = buf.subarray(2, 2 + uLen).toString('utf8');
              const pwd = buf.subarray(3 + uLen, total).toString('utf8');
              buf = buf.subarray(total);
              if (usr !== 'suser' || pwd !== 'spass') {
                client.end(Buffer.from([0x01, 0x01]));
                return;
              }
              stage = 2;
              client.write(Buffer.from([0x01, 0x00]));
            }
            if (stage === 2) {
              if (buf.length < 4) return;
              const atyp = buf[3];
              let offset = 4;
              let host = '';
              if (atyp === 0x01) {
                if (buf.length < offset + 6) return;
                host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
                offset += 4;
              } else if (atyp === 0x03) {
                if (buf.length < offset + 1) return;
                const dLen = buf[offset];
                if (buf.length < offset + 1 + dLen + 2) return;
                host = buf.subarray(offset + 1, offset + 1 + dLen).toString('utf8');
                offset += 1 + dLen;
              } else {
                client.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
                return;
              }
              const port = buf.readUInt16BE(offset);
              const rest = buf.subarray(offset + 2);
              buf = Buffer.alloc(0);
              stage = 3;
              socksHitCount++;
              remote = net.connect(port, host, () => {
                client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
                if (rest.length) remote.write(rest);
                remote.pipe(client);
              });
              remote.on('error', () => { try { client.destroy(); } catch (e) {} });
            }
          });
          client.on('error', () => { try { if (remote) remote.destroy(); } catch (e) {} });
          client.on('close', () => { try { if (remote) remote.destroy(); } catch (e) {} });
        });
        await new Promise(resolve => mockSocks.listen(0, '127.0.0.1', resolve));
        const socksPort = mockSocks.address().port;

        try {
          const addSocks = await req('POST', '/api/ai/providers', {
            name: '经SOCKS5节点',
            protocol: 'openai',
            baseUrl: `${mockOrigin}/backup/v1`,
            apiKey: 'sk-via-socks-7777',
            proxyUrl: `socks5://suser:spass@127.0.0.1:${socksPort}`,
            model: 'backup-chat-1',
          });
          assert.strictEqual(addSocks.status, 200);
          const item = addSocks.json.providers.find(x => x.name === '经SOCKS5节点');
          assert.strictEqual(item.hasProxy, true);
          assert.ok(!JSON.stringify(addSocks.json).includes('spass'), 'SOCKS5 代理密码不可明文下发');

          const m = await req('POST', '/api/ai/models', { id: item.id });
          assert.strictEqual(m.status, 200);
          assert.deepStrictEqual(m.json.models, ['backup-chat-1', 'backup-reasoner']);

          const t = await req('POST', '/api/ai/test', { id: item.id });
          assert.strictEqual(t.status, 200);
          assert.strictEqual(t.json.ok, true);
          assert.strictEqual(socksHitCount, 2, '拉取模型与连通测试均应真实经过 SOCKS5 代理');
        } finally {
          await new Promise(resolve => mockSocks.close(resolve));
        }
      });

      await test('AI-08: HTTPS 目标经 HTTP CONNECT 与 SOCKS5 代理隧道转发（防绕过隧道直连）', async () => {
        const net = require('net');
        const mockHttpsServer = https.createServer({
          key: fs.readFileSync(testKeyPath),
          cert: fs.readFileSync(testCertPath),
        }, (req2, res2) => {
          let raw = '';
          req2.on('data', c => raw += c);
          req2.on('end', () => {
            if (req2.url === '/v1beta/models' && req2.method === 'GET') {
              assert.strictEqual(req2.headers['x-goog-api-key'], 'gm-https-key');
              res2.writeHead(200, { 'Content-Type': 'application/json' });
              res2.end(JSON.stringify({
                models: [
                  { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
                ],
              }));
              return;
            }
            if (req2.url === '/v1beta/models/gemini-2.5-flash:generateContent' && req2.method === 'POST') {
              assert.strictEqual(req2.headers['x-goog-api-key'], 'gm-https-key');
              res2.writeHead(200, { 'Content-Type': 'application/json' });
              res2.end(JSON.stringify({
                candidates: [{ content: { parts: [{ text: '连接正常' }] } }],
              }));
              return;
            }
            res2.writeHead(404);
            res2.end('Not found');
          });
        });
        await new Promise(resolve => mockHttpsServer.listen(0, '127.0.0.1', resolve));
        const mockHttpsPort = mockHttpsServer.address().port;

        let connectHits = 0;
        const activeConns = new Set();
        const mockConnectProxy = net.createServer(client => {
          activeConns.add(client);
          let buf = Buffer.alloc(0);
          let connected = false;
          let remote = null;
          client.on('data', chunk => {
            if (connected) { if (remote) remote.write(chunk); return; }
            buf = Buffer.concat([buf, chunk]);
            const idx = buf.indexOf('\r\n\r\n');
            if (idx === -1) return;
            const head = buf.subarray(0, idx).toString('latin1');
            const rest = buf.subarray(idx + 4);
            buf = Buffer.alloc(0);
            const firstLine = head.split('\r\n')[0] || '';
            const expectedAuth = 'Basic ' + Buffer.from('cuser:cpass').toString('base64');
            const authLine = head.split('\r\n').find(l => /^proxy-authorization:/i.test(l)) || '';
            const gotAuth = authLine.split(':').slice(1).join(':').trim();
            if (!firstLine.startsWith('CONNECT fake-gemini.invalid:443 ') || gotAuth !== expectedAuth) {
              client.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
              return;
            }
            connected = true;
            connectHits++;
            remote = net.connect(mockHttpsPort, '127.0.0.1', () => {
              client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
              if (rest.length) remote.write(rest);
              remote.pipe(client);
            });
            activeConns.add(remote);
            remote.on('error', () => { try { client.destroy(); } catch (e) {} });
            remote.on('close', () => activeConns.delete(remote));
          });
          client.on('error', () => { try { if (remote) remote.destroy(); } catch (e) {} });
          client.on('close', () => {
            activeConns.delete(client);
            try { if (remote) remote.destroy(); } catch (e) {}
          });
        });
        await new Promise(resolve => mockConnectProxy.listen(0, '127.0.0.1', resolve));
        const connectPort = mockConnectProxy.address().port;

        let socksHttpsHits = 0;
        const mockHttpsSocks = net.createServer(client => {
          activeConns.add(client);
          let stage = 0;
          let buf = Buffer.alloc(0);
          let remote = null;
          client.on('data', chunk => {
            if (stage === 3) { if (remote) remote.write(chunk); return; }
            buf = Buffer.concat([buf, chunk]);
            if (stage === 0) {
              if (buf.length < 2) return;
              const nMethods = buf[1];
              if (buf.length < 2 + nMethods) return;
              buf = buf.subarray(2 + nMethods);
              stage = 1;
              client.write(Buffer.from([0x05, 0x02]));
            }
            if (stage === 1) {
              if (buf.length < 2) return;
              const uLen = buf[1];
              if (buf.length < 3 + uLen) return;
              const pLen = buf[2 + uLen];
              const total = 3 + uLen + pLen;
              if (buf.length < total) return;
              const usr = buf.subarray(2, 2 + uLen).toString('utf8');
              const pwd = buf.subarray(3 + uLen, total).toString('utf8');
              buf = buf.subarray(total);
              if (usr !== 'suser' || pwd !== 'spass') {
                client.end(Buffer.from([0x01, 0x01]));
                return;
              }
              stage = 2;
              client.write(Buffer.from([0x01, 0x00]));
            }
            if (stage === 2) {
              if (buf.length < 4) return;
              const atyp = buf[3];
              let offset = 4;
              let host = '';
              if (atyp === 0x03) {
                if (buf.length < offset + 1) return;
                const dLen = buf[offset];
                if (buf.length < offset + 1 + dLen + 2) return;
                host = buf.subarray(offset + 1, offset + 1 + dLen).toString('utf8');
                offset += 1 + dLen;
              } else {
                client.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
                return;
              }
              const port = buf.readUInt16BE(offset);
              const rest = buf.subarray(offset + 2);
              buf = Buffer.alloc(0);
              if (host !== 'fake-gemini.invalid' || port !== 443) {
                client.end(Buffer.from([0x05, 0x04, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
                return;
              }
              stage = 3;
              socksHttpsHits++;
              remote = net.connect(mockHttpsPort, '127.0.0.1', () => {
                client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
                if (rest.length) remote.write(rest);
                remote.pipe(client);
              });
              activeConns.add(remote);
              remote.on('error', () => { try { client.destroy(); } catch (e) {} });
              remote.on('close', () => activeConns.delete(remote));
            }
          });
          client.on('error', () => { try { if (remote) remote.destroy(); } catch (e) {} });
          client.on('close', () => {
            activeConns.delete(client);
            try { if (remote) remote.destroy(); } catch (e) {}
          });
        });
        await new Promise(resolve => mockHttpsSocks.listen(0, '127.0.0.1', resolve));
        const socksHttpsPort = mockHttpsSocks.address().port;

        try {
          const m1 = await req('POST', '/api/ai/models', {
            protocol: 'gemini',
            baseUrl: 'https://fake-gemini.invalid',
            apiKey: 'gm-https-key',
            proxyUrl: `http://cuser:cpass@127.0.0.1:${connectPort}`,
          });
          assert.strictEqual(m1.status, 200, 'HTTPS 目标经 HTTP CONNECT 代理拉取模型应返回 200');
          assert.deepStrictEqual(m1.json.models, ['gemini-2.5-flash']);

          const t1 = await req('POST', '/api/ai/test', {
            protocol: 'gemini',
            baseUrl: 'https://fake-gemini.invalid',
            apiKey: 'gm-https-key',
            proxyUrl: `http://cuser:cpass@127.0.0.1:${connectPort}`,
            model: 'gemini-2.5-flash',
          });
          assert.strictEqual(t1.status, 200, 'HTTPS 目标经 HTTP CONNECT 代理连通测试应返回 200');
          assert.strictEqual(t1.json.ok, true);
          assert.strictEqual(connectHits, 2, '两次 HTTPS 请求必须均走 HTTP CONNECT 隧道，严禁绕过直连');

          const m2 = await req('POST', '/api/ai/models', {
            protocol: 'gemini',
            baseUrl: 'https://fake-gemini.invalid',
            apiKey: 'gm-https-key',
            proxyUrl: `socks5://suser:spass@127.0.0.1:${socksHttpsPort}`,
          });
          assert.strictEqual(m2.status, 200, 'HTTPS 目标经 SOCKS5 代理拉取模型应返回 200');
          assert.deepStrictEqual(m2.json.models, ['gemini-2.5-flash']);

          const t2 = await req('POST', '/api/ai/test', {
            protocol: 'gemini',
            baseUrl: 'https://fake-gemini.invalid',
            apiKey: 'gm-https-key',
            proxyUrl: `socks5://suser:spass@127.0.0.1:${socksHttpsPort}`,
            model: 'gemini-2.5-flash',
          });
          assert.strictEqual(t2.status, 200, 'HTTPS 目标经 SOCKS5 代理连通测试应返回 200');
          assert.strictEqual(t2.json.ok, true);
          assert.strictEqual(socksHttpsHits, 2, '两次 HTTPS 请求必须均走 SOCKS5 隧道，严禁绕过直连');
        } finally {
          for (const s of activeConns) { try { s.destroy(); } catch (e) {} }
          await new Promise(resolve => mockConnectProxy.close(resolve));
          await new Promise(resolve => mockHttpsSocks.close(resolve));
          await new Promise(resolve => mockHttpsServer.close(resolve));
        }
      });

      await test('AI-09: Gemini 深度思考模型探针 maxOutputTokens 放宽与纯思考响应兼容', async () => {
        const seenMaxTokens = [];
        const thinkingMock = http.createServer((req2, res2) => {
          let raw = '';
          req2.on('data', c => raw += c);
          req2.on('end', () => {
            try {
              const payload = JSON.parse(raw || '{}');
              seenMaxTokens.push(payload.generationConfig && payload.generationConfig.maxOutputTokens);
            } catch (e) {}
            res2.writeHead(200, { 'Content-Type': 'application/json' });
            res2.end(JSON.stringify({
              candidates: [{
                content: { parts: [{ thought: true, thoughtSignature: 'sig_test_123' }] },
                finishReason: 'MAX_TOKENS',
              }],
              usageMetadata: { thoughtsTokenCount: 2048 },
            }));
          });
        });
        await new Promise(resolve => thinkingMock.listen(0, '127.0.0.1', resolve));
        const tPort = thinkingMock.address().port;
        let createdId = '';
        try {
          const probeRes = await req('POST', '/api/ai/test', {
            protocol: 'gemini',
            baseUrl: `http://127.0.0.1:${tPort}`,
            apiKey: 'gm-thinking-probe',
            model: 'gemini-4-neon',
          });
          assert.strictEqual(probeRes.status, 200, '纯思考响应的连通探针应判定连通成功');
          assert.strictEqual(probeRes.json.ok, true);
          assert.ok(seenMaxTokens[0] >= 2048, `探针 maxOutputTokens 应 >= 2048，实际 ${seenMaxTokens[0]}`);

          const addRes = await req('POST', '/api/ai/providers', {
            name: '思考模型测试节点',
            protocol: 'gemini',
            baseUrl: `http://127.0.0.1:${tPort}`,
            apiKey: 'gm-thinking-probe',
            model: 'gemini-4-neon',
          });
          assert.strictEqual(addRes.status, 200);
          createdId = addRes.json.providers.find(p => p.name === '思考模型测试节点').id;
          await req('PUT', '/api/ai/providers/settings', { autoFallback: false });

          const diagRes = await req('POST', '/api/ai/diagnose-audit', {
            月份: '2026-11',
            房号: '606',
            providerId: createdId,
          });
          assert.strictEqual(diagRes.status, 502);
          assert.ok(seenMaxTokens[1] >= 8192, `正式分析 maxOutputTokens 应 >= 8192，实际 ${seenMaxTokens[1]}`);
          assert.ok(String(diagRes.json.错误 || '').includes('思考耗尽了输出长度上限'), '正式诊断遇纯思考截断应给出明确中文原因');
        } finally {
          await req('PUT', '/api/ai/providers/settings', { autoFallback: true }).catch(() => {});
          if (createdId) {
            await req('DELETE', `/api/ai/providers/${createdId}`).catch(() => {});
          }
          await new Promise(resolve => thinkingMock.close(resolve));
        }
      });

      await test('BUG-SWITCH-HIST: 老租客跨月换房（418→718）后解锁历史月不串档、原房不丢账、空置月不变未交（含存量无换房记录兼容）', async () => {
        await req('POST', '/api/houses', { 房号: '418', 房型: '月租' });
        await req('POST', '/api/houses', { 房号: '718', 房型: '月租' });
        await req('POST', '/api/settings', { 当前月份: '2030-08' });

        // 418 为 2028-12 首租的老租客；718 为 2030-07 新入并在 2030-10 退房的前任租客
        await req('POST', '/api/rooms', {
          房号: '418', 租客姓名: '老王418', 电话: '13800004180', 月租金: 1300, 管理费: 20, 押金: 1300, 房卡押金: 50,
          水费单价: 5, 电费单价: 1.3, 入住日: '2028-12-01', 水表底度: 170, 电表底度: 6800,
        });
        await req('POST', '/api/rooms', {
          房号: '718', 租客姓名: '前任718', 电话: '13800007180', 月租金: 1300, 管理费: 20, 押金: 1300, 房卡押金: 50,
          水费单价: 5, 电费单价: 1.3, 入住日: '2030-07-18', 水表底度: 361, 电表底度: 5207,
        });

        // 2030-08 抄表与记账
        await req('POST', '/api/meters', { 房号: '418', 日期: '2030-08-31', 水表: 178, 电表: 6845 });
        await req('POST', '/api/meters', { 房号: '718', 日期: '2030-08-18', 水表: 367, 电表: 5362 });
        await req('POST', '/api/bills/collect', { 房号: '418', 月份: '2030-08', 实收: 1418.5, 强制: true });
        await req('POST', '/api/bills/carry', { 房号: '718', 月份: '2030-08', 金额: 1552 });
        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2030-08', 忽略未抄表: true })).status, 200);

        // 2030-09 抄表、追缴并结清锁定
        await req('POST', '/api/settings', { 当前月份: '2030-09' });
        await req('POST', '/api/meters', { 房号: '418', 日期: '2030-09-01', 水表: 183, 电表: 7159 });
        await req('POST', '/api/bills/collect', { 房号: '418', 月份: '2030-09', 实收: 1753.2, 强制: true });
        await req('POST', '/api/meters', { 房号: '718', 日期: '2030-09-18', 水表: 377, 电表: 5684 });
        assert.strictEqual((await req('POST', '/api/bills/arrears', { 房号: '718', 月份: '2030-09', 金额: 1552 })).status, 200);
        await req('POST', '/api/bills/collect', { 房号: '718', 月份: '2030-09', 实收: 1789, 强制: true });
        const s09 = await req('POST', '/api/settle', { 月份: '2030-09', 忽略未抄表: true });
        assert.strictEqual(s09.status, 200, `settle 2030-09 失败: ${JSON.stringify(s09.json)}`);

        // 2030-10：418 正常收租，718 于 2030-10-15 退房
        await req('POST', '/api/settings', { 当前月份: '2030-10' });
        await req('POST', '/api/meters', { 房号: '418', 日期: '2030-10-01', 水表: 189, 电表: 7705 });
        await req('POST', '/api/bills/collect', { 房号: '418', 月份: '2030-10', 实收: 2060, 强制: true });
        assert.strictEqual((await req('POST', '/api/checkout', {
          房号: '718', 日期: '2030-10-15', 上月水底: 377, 上月电底: 5684, 退房水底: 377, 退房电底: 5684,
          退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: true,
        })).status, 200);
        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2030-10', 忽略未抄表: true })).status, 200);

        // 2030-11：418 正常收租，718 整月空置（未出租）
        await req('POST', '/api/settings', { 当前月份: '2030-11' });
        await req('POST', '/api/meters', { 房号: '418', 日期: '2030-11-01', 水表: 191, 电表: 7837 });
        await req('POST', '/api/bills/collect', { 房号: '418', 月份: '2030-11', 实收: 1502, 强制: true });
        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2030-11', 忽略未抄表: true })).status, 200);

        // 2030-12：将老租客 418 换房至空置 718（新底度 388 / 5957）
        await req('POST', '/api/settings', { 当前月份: '2030-12' });
        const swRes = await req('POST', '/api/switch', { 原房号: '418', 新房号: '718', 新水底: 388, 新电底: 5957 });
        assert.strictEqual(swRes.status, 200);
        assert.strictEqual(swRes.json.换自房号, '418');
        assert.ok(String(swRes.json.换入日 || '').startsWith('2030-12'), '换房应写入 2030-12 换入日');

        // 验证 2030-12：718 不重复收押金，抄表从新底度 388/5957 起算（绝不串用前任 377/5684）
        await req('POST', '/api/meters', { 房号: '718', 日期: '2030-12-25', 水表: 395, 电表: 6057 });
        const b12 = (await req('GET', `/api/bills?month=2030-12&${encodeURIComponent('房号')}=718`)).json.find(x => x.房号 === '718');
        assert.strictEqual(b12.新收押金, 0, '老租客换房当月不得重复计收押金');
        assert.strictEqual(b12.上月水底, 388);
        assert.strictEqual(b12.上月电底, 5957);
        assert.strictEqual(b12.水费, 35);
        assert.strictEqual(b12.电费, 130);

        const 校验历史无误 = async () => {
          const a08 = (await req('POST', '/api/audit-month', { 月份: '2030-08' })).json;
          assert.strictEqual(a08.第一条通过, true, '解锁 2030-08 后 718 应走前任快照，第1条必须通过');
          const diff08 = (a08.房间差异 || []).filter(d => d.房号 === '418' || (d.房号 === '718' && Math.abs(d.差额) > 0.01));
          assert.deepStrictEqual(diff08, [], `2030-08 中 418 或 718 不应产生金额差异: ${JSON.stringify(diff08)}`);
          const b08_718 = (await req('GET', `/api/bills?month=2030-08&${encodeURIComponent('房号')}=718`)).json.find(x => x.房号 === '718');
          assert.strictEqual(b08_718.水费, 30, '2030-08 718 水费应保持 30（不串用换入新底度）');
          assert.strictEqual(b08_718.电费, 201.5, '2030-08 718 电费应保持 201.5');
          assert.strictEqual(b08_718.应付租金, 1551.5);

          const a11 = (await req('POST', '/api/audit-month', { 月份: '2030-11' })).json;
          assert.ok(!(a11.房间差异 || []).some(d => d.房号 === '418' || d.房号 === '718'), '2030-11 中 418 不得变已退房、718 不得变未交');
          assert.ok(!(a11.未抄表房 || []).some(x => x.房号 === '718'), '2030-11 中 718 仍为空房，不得触发未抄表提醒');

          const b11_418 = (await req('GET', `/api/bills?month=2030-11&${encodeURIComponent('房号')}=418`)).json;
          assert.ok(b11_418.some(x => x.房号 === '418' && x.状态 === '已核收'), '解锁前/未锁查 2030-11 418 均应保持已核收');
        };

        assert.strictEqual((await req('POST', '/api/unlock', { 月份: '2030-08' })).status, 200);
        assert.strictEqual((await req('POST', '/api/unlock', { 月份: '2030-11' })).status, 200);
        await 校验历史无误();

        // 模拟存量无 换入日 的旧换房数据：清除 718 换入日 后，仍必须靠 推断本房起住月 与 快照兜底通过核验
        assert.strictEqual((await req('PUT', `/api/rooms/${swRes.json.id}`, { 换入日: '' })).status, 200);
        await 校验历史无误();
        const relock11 = await req('POST', '/api/settle', { 月份: '2030-11' });
        assert.strictEqual(relock11.status, 200, `relock 2030-11: ${JSON.stringify(relock11.json)}`);
        const relock08 = await req('POST', '/api/settle', { 月份: '2030-08' });
        assert.strictEqual(relock08.status, 200, `relock 2030-08: ${JSON.stringify(relock08.json)}`);
      });

      await test('AUDIT-SYNC-01: 换房跨月欠款结转衔接、影子审计 8/8 全通与当月换房核算联动', async () => {
        await req('POST', '/api/houses', { 房号: '518', 房型: '月租' });
        await req('POST', '/api/houses', { 房号: '519', 房型: '月租' });
        await req('POST', '/api/settings', { 当前月份: '2031-04' });
        await req('POST', '/api/rooms', {
          房号: '518', 租客姓名: '换房结转户', 电话: '13800138518', 身份证: '44010119920101518X',
          月租金: 1000, 管理费: 20, 押金: 1000, 房卡押金: 50,
          水费单价: 5, 电费单价: 1.3, 入住日: '2031-03-01', 水表底度: 10, 电表底度: 100,
        });
        await req('POST', '/api/meters', { 房号: '518', 日期: '2031-04-25', 水表: 12, 电表: 120 });
        await req('POST', '/api/bills/collect', { 房号: '518', 月份: '2031-04', 实收: 856, 强制: false });
        await req('POST', '/api/bills/carry', { 房号: '518', 月份: '2031-04', 金额: 200 });
        const st04 = await req('POST', '/api/settle', { 月份: '2031-04', 忽略未抄表: true });
        assert.strictEqual(st04.status, 200, `settle 2031-04 失败: ${JSON.stringify(st04.json)}`);

        await req('POST', '/api/settings', { 当前月份: '2031-05' });
        const sw = await req('POST', '/api/switch', { 原房号: '518', 新房号: '519', 新水底: 50, 新电底: 500 });
        assert.strictEqual(sw.status, 200);

        const aud05 = (await req('POST', '/api/audit-month', { 月份: '2031-05' })).json;
        assert.ok((aud05.当月换房 || []).some(c => c.原房号 === '518' && c.新房号 === '519'), '核算结果应带出当月换房记录');
        assert.strictEqual((aud05.结转核对 && aud05.结转核对.行 || []).length, 0, `跨月换房承接欠款后结转核对不得误报: ${JSON.stringify(aud05.结转核对)}`);
        assert.strictEqual(aud05.影子审计.ok, true, `影子审计 8 项应全通过: ${JSON.stringify(aud05.影子审计.异常)}`);
        assert.strictEqual(aud05.影子审计.通过数, 8, '独立影子审计应包含 S1~S8 共 8 项');

        await req('POST', '/api/meters', { 房号: '519', 日期: '2031-05-25', 水表: 52, 电表: 510 });
        await req('POST', '/api/bills/arrears', { 房号: '519', 月份: '2031-05', 金额: 200 });
        await req('POST', '/api/bills/collect', { 房号: '519', 月份: '2031-05', 实收: 1043, 强制: true });
        const st05 = await req('POST', '/api/settle', { 月份: '2031-05', 忽略未抄表: true });
        assert.strictEqual(st05.status, 200, `settle 2031-05 失败: ${JSON.stringify(st05.json)}`);
        assert.strictEqual(st05.json.自检.通过, true);
      });

      await test('AUDIT-FLOW-02: 锁定月解锁改错拦截 → 原样恢复锁定（restore-lock）→ 再解锁改对并同步锁定（apply）', async () => {
        assert.strictEqual((await req('POST', '/api/unlock', { 月份: '2031-05' })).status, 200);
        await req('POST', '/api/bills/collect', { 房号: '519', 月份: '2031-05', 实收: 500, 强制: true });
        const badAud = (await req('POST', '/api/audit-month', { 月份: '2031-05' })).json;
        assert.strictEqual(badAud.第一条通过, false, '改错实收后第1条核验必须拦截');
        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2031-05' })).status, 409, '存在第1条异常时不得直接重新锁定');

        const rst = await req('POST', '/api/audit-month/restore-lock', { 月份: '2031-05' });
        assert.strictEqual(rst.status, 200);
        const restoredBill = (await req('GET', `/api/bills?month=2031-05&${encodeURIComponent('房号')}=519`)).json.find(x => x.房号 === '519');
        assert.strictEqual(restoredBill.实收, 1043, 'restore-lock 必须整月无损还原至解锁前金额');

        assert.strictEqual((await req('POST', '/api/unlock', { 月份: '2031-05' })).status, 200);
        const txAdd = await req('POST', '/api/transactions', { 日期: '2031-05-12', 事项: '公区灯泡维修', 金额: 88 });
        assert.strictEqual(txAdd.status, 200);
        const audDiff = (await req('POST', '/api/audit-month', { 月份: '2031-05' })).json;
        assert.ok((audDiff.汇总差异 || []).some(x => x.项目 === '支出' && x.差额 === 88), '解锁后新增支出应在汇总差异准确体现');

        const ap = await req('POST', '/api/audit-month/apply', { 月份: '2031-05', 同时锁定: true });
        assert.strictEqual(ap.status, 200);
        assert.strictEqual(ap.json.已锁定, true);
        assert.strictEqual(ap.json.记录.支出, 88);

        const afterAud = (await req('POST', '/api/audit-month', { 月份: '2031-05' })).json;
        assert.strictEqual(afterAud.第一条通过, true);
        assert.strictEqual(afterAud.第三条通过, true);
        assert.strictEqual(afterAud.影子审计.ok, true);
        assert.strictEqual(afterAud.影子审计.通过数, 8);
      });

      await test('AI-DIAG-03: 换房与历史核验诊断（单房 + 整月）端到端脱敏与换房上下文传递', async () => {
        primaryFail = false;
        capturedBodies.length = 0;

        const dRoom = await req('POST', '/api/ai/diagnose-audit', { 月份: '2030-08', 房号: '718' });
        assert.strictEqual(dRoom.status, 200, `718 单房诊断失败: ${JSON.stringify(dRoom.json)}`);
        assert.strictEqual(dRoom.json.ok, true);
        assert.ok(String(dRoom.json.分析 || '').length > 0);

        const dMonth = await req('POST', '/api/ai/diagnose-audit', { 月份: '2031-05' });
        assert.strictEqual(dMonth.status, 200, `2031-05 整月诊断失败: ${JSON.stringify(dMonth.json)}`);
        assert.strictEqual(dMonth.json.ok, true);

        const ana = await req('POST', '/api/ai/analyze-data', {
          月份: '2031-05',
          问题: '请核查换房结转户 13800138518 身份证 44010119920101518X 的本月收益与公区维修支出'
        });
        assert.strictEqual(ana.status, 200);
        assert.strictEqual(ana.json.ok, true);

        assert.strictEqual(capturedBodies.length, 3, '三次调用应全部打到 Mock 模型并留存请求体');
        for (const item of capturedBodies) {
          assert.ok(!item.body.includes('换房结转户'), '出站数据包必须剥离租客姓名');
          assert.ok(!item.body.includes('13800138518'), '出站数据包必须剥离手机号');
          assert.ok(!item.body.includes('44010119920101518X'), '出站数据包必须剥离身份证号');
        }
        assert.ok(capturedBodies[0].body.includes('361') && capturedBodies[0].body.includes('5207'), '718 诊断包应带上历史前任快照底度证据');
        assert.ok(capturedBodies[1].body.includes('518') && capturedBodies[1].body.includes('519'), '2031-05 整月诊断包应包含换房关联信息');
      });

      await test('AUDIT-CL01-03: 退房补收押金不双算(S7) / 补收押金账单防删(CL-13) / adjust锁下月拦400(CL-03)', async () => {
        await req('POST', '/api/houses', { 房号: '610', 房型: '月租' });
        await req('POST', '/api/settings', { 当前月份: '2031-07' });
        await req('POST', '/api/rooms', {
          房号: '610', 租客姓名: '补押退房户', 月租金: 1000, 管理费: 20, 押金: 0, 待补押金: 500, 房卡押金: 50,
          水费单价: 5, 电费单价: 1, 入住日: '2031-07-01', 水表底度: 0, 电表底度: 0,
        });
        await req('POST', '/api/bills/collect', { 房号: '610', 月份: '2031-07', 实收: 1020, 强制: true });
        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2031-07', 忽略未抄表: true })).status, 200);

        await req('POST', '/api/settings', { 当前月份: '2031-08' });
        await req('POST', '/api/meters', { 房号: '610', 日期: '2031-08-15', 水表: 1, 电表: 2 });
        await req('POST', '/api/bills/collect', { 房号: '610', 月份: '2031-08', 实收: 1527, 强制: false });
        const depApp = await req('POST', '/api/rooms/apply-deposit', { 房号: '610', 月份: '2031-08', 押金金额: 500, 房卡金额: 0 });
        assert.strictEqual(depApp.status, 200);

        const delLockedDep = await req('DELETE', `/api/bills?${encodeURIComponent('房号')}=610&${encodeURIComponent('月份')}=2031-08`);
        assert.strictEqual(delLockedDep.status, 400, '含补收押金账单不得直接 DELETE，必须先退回押金划转');

        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2031-08', 忽略未抄表: true })).status, 200);
        await req('POST', '/api/settings', { 当前月份: '2031-09' });
        const co610 = await req('POST', '/api/checkout', { 房号: '610', 日期: '2031-09-05', 上月水底: 1, 上月电底: 2, 退房水底: 1, 退房电底: 2, 退房卫生费: 0, 房间损耗: 0, 欠款对冲: 0 });
        assert.strictEqual(co610.status, 200);

        assert.strictEqual((await req('POST', '/api/unlock', { 月份: '2031-07' })).status, 200);
        const b07 = (await req('GET', `/api/bills?month=2031-07&${encodeURIComponent('房号')}=610`)).json.find(x => x.房号 === '610');
        assert.strictEqual(b07.新收押金, 50, 'CL-01: 退房后重算入住月新收押金不得重复加回后续月份补收的 500');
        const aud07 = (await req('POST', '/api/audit-month', { 月份: '2031-07' })).json;
        assert.strictEqual(aud07.第一条通过, true);
        assert.strictEqual(aud07.影子审计.ok, true);
        assert.strictEqual((await req('POST', '/api/audit-month/restore-lock', { 月份: '2031-07' })).status, 200);

        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2031-09', 忽略未抄表: true })).status, 200);
        assert.strictEqual((await req('POST', '/api/unlock', { 月份: '2031-08' })).status, 200);
        const badAdj = await req('POST', '/api/bills/adjust', { 房号: '610', 月份: '2031-08', 转下月: 100, 同步下月结转: true });
        assert.strictEqual(badAdj.status, 400, 'CL-03: 下月已锁定时同步修改滚存必须返回 400');
        assert.strictEqual((await req('POST', '/api/audit-month/restore-lock', { 月份: '2031-08' })).status, 200);
      });

      await test('AUDIT-CL02-08-10-11: 负抄表/抄表防重/月末交租日夹紧/非法日期/非零补月锁/半值取整/重复流水拦截', async () => {
        await req('POST', '/api/houses', { 房号: '611', 房型: '月租' });
        await req('POST', '/api/houses', { 房号: 'D61', 房型: '日租' });
        await req('POST', '/api/settings', { 当前月份: '2033-01' });
        await req('POST', '/api/rooms', {
          房号: '611', 租客姓名: '月末交租户', 月租金: 800, 管理费: 20, 押金: 800, 房卡押金: 0,
          水费单价: 5, 电费单价: 1, 入住日: '2033-01-31', 水表底度: 10, 电表底度: 20,
        });
        await req('POST', '/api/bills/collect', { 房号: '611', 月份: '2033-01', 实收: 820, 强制: true });
        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2033-01', 忽略未抄表: true })).status, 200);

        await req('POST', '/api/settings', { 当前月份: '2033-02' });
        const bFeb = (await req('GET', `/api/bills?month=2033-02&${encodeURIComponent('房号')}=611`)).json.find(x => x.房号 === '611');
        assert.strictEqual(bFeb.交租日期, '2033-02-28', 'CL-10: 31 号入住在 2033-02 交租日期必须夹紧为 2033-02-28');

        const negM = await req('POST', '/api/meters', { 房号: '611', 日期: '2033-02-20', 水表: -5, 电表: 30 });
        assert.strictEqual(negM.status, 400, 'CL-02: 负数水表读数必须拒绝');
        const okM = await req('POST', '/api/meters', { 房号: '611', 日期: '2033-02-20', 水表: 12, 电表: 25 });
        assert.strictEqual(okM.status, 200);
        const dupM = await req('POST', '/api/meters', { 房号: '611', 日期: '2033-02-20', 水表: 12, 电表: 25 });
        assert.strictEqual(dupM.status, 409, '同日同读数抄表必须返回 409 防重');

        assert.strictEqual((await req('POST', '/api/daily', { 日期: '2033-02-30', 房号: 'D61', 金额: 100 })).status, 400, 'CL-08: 2月30日非法日历日期拒绝');
        assert.strictEqual((await req('POST', '/api/transactions', { 日期: '2033-02-29', 事项: '测试', 金额: 10 })).status, 400, 'CL-08: 平年2月29日非法日期拒绝');
        assert.strictEqual((await req('POST', '/api/bills/collect', { 房号: '611', 月份: '2033-1', 实收: 10 })).status, 400, 'CL-08: 非补零月份 YYYY-M 拒绝');

        await req('POST', '/api/bills/collect', { 房号: '611', 月份: '2033-02', 实收: 835, 强制: true });
        const d1 = await req('POST', '/api/daily', { 日期: '2033-02-10', 房号: 'D61', 金额: 120 });
        const d2 = await req('POST', '/api/daily', { 日期: '2033-02-10', 房号: 'D61', 金额: 120 });
        assert.strictEqual(d1.status, 200);
        assert.strictEqual(d2.status, 200);
        const audDup = (await req('POST', '/api/audit-month', { 月份: '2033-02' })).json;
        assert.ok((audDup.疑似重复流水 || []).some(x => x.类型 === '日租'), '核算必须检测到同日同房同额疑似重复日租流水');
        const settleBlocked = await req('POST', '/api/settle', { 月份: '2033-02', 忽略未抄表: true });
        assert.strictEqual(settleBlocked.status, 409, '存在疑似重复流水时未确认忽略应拦截切月');
        assert.strictEqual((await req('DELETE', `/api/daily/${d2.json.id}`)).status, 200);

        const coNegHalf = await req('POST', '/api/checkout', { 房号: '611', 日期: '2033-02-25', 上月水底: 12, 上月电底: 25, 退房水底: 12, 退房电底: 25, 退押金: false, 退房卡押金: false, 退房卫生费: 12.5, 房间损耗: 0, 欠款对冲: 0 });
        assert.strictEqual(coNegHalf.status, 200);
        assert.strictEqual(coNegHalf.json.退入金额, -13, 'CL-11: -12.5 半值远离零取整必须等于 -13');
        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2033-02', 忽略未抄表: true })).status, 200);
      });

      await test('AUDIT-CL04-05-06-07-09: 换房撞车剥离 / 退房作废未来预缴 / 0度初抄 / 解锁恢复预缴', async () => {
        await req('POST', '/api/houses', { 房号: '612', 房型: '月租' });
        await req('POST', '/api/houses', { 房号: '613', 房型: '月租' });
        await req('POST', '/api/houses', { 房号: '614', 房型: '月租' });
        await req('POST', '/api/settings', { 当前月份: '2033-03' });

        await req('POST', '/api/rooms', {
          房号: '612', 租客姓名: '零度预缴户', 月租金: 900, 管理费: 20, 押金: 900, 房卡押金: 0,
          水费单价: 5, 电费单价: 1, 入住日: '2033-03-01', 水表底度: 0, 电表底度: 0,
        });
        const meters03 = (await req('GET', '/api/meters?month=2033-03')).json;
        const m612 = meters03.find(m => m.房号 === '612');
        assert.ok(m612 && m612.水表 === 0 && m612.电表 === 0, 'CL-07: 入住初抄 0 度水电底度必须原样保留，不得变 null');

        await req('POST', '/api/prepay', { 房号: '612', 月份: '2033-03', 类型: '房租', 金额: 900 });
        await req('POST', '/api/prepay', { 房号: '612', 月份: '2033-05', 类型: '房租', 金额: 900 });
        await req('POST', '/api/bills/collect', { 房号: '612', 月份: '2033-03', 实收: 20, 强制: true });

        await req('POST', '/api/rooms', { 房号: '614', 租客姓名: '614前任', 月租金: 800, 管理费: 20, 押金: 800, 入住日: '2033-03-01', 水表底度: 0, 电表底度: 0 });
        await req('POST', '/api/bills/collect', { 房号: '614', 月份: '2033-03', 实收: 820, 强制: true });
        await req('POST', '/api/checkout', { 房号: '614', 日期: '2033-03-10', 上月水底: 0, 上月电底: 0, 退房水底: 0, 退房电底: 0, 退房卫生费: 0, 房间损耗: 0, 欠款对冲: 0 });

        await req('POST', '/api/rooms', { 房号: '613', 租客姓名: '613换房客', 月租金: 850, 管理费: 20, 押金: 850, 入住日: '2033-03-01', 水表底度: 0, 电表底度: 0 });
        await req('POST', '/api/bills/collect', { 房号: '613', 月份: '2033-03', 实收: 100, 强制: false });
        const sw614 = await req('POST', '/api/switch', { 原房号: '613', 新房号: '614', 新水底: 0, 新电底: 0, 换房日: '2033-03-15' });
        assert.strictEqual(sw614.status, 200);
        assert.strictEqual(sw614.json.水表底度, 0, 'CL-07: 换房新水底 0 必须保留');
        const b614 = (await req('GET', `/api/bills?month=2033-03&${encodeURIComponent('房号')}=614`)).json.find(x => x.房号 === '614');
        assert.strictEqual(b614.实收, 100, 'CL-04: 同月前任退房后换房入驻，新租客当月已收不得被前任旧账单阻断丢失');
        await req('POST', '/api/bills/collect', { 房号: '614', 月份: '2033-03', 实收: 870, 强制: true });

        assert.strictEqual((await req('POST', '/api/settle', { 月份: '2033-03', 忽略未抄表: true })).status, 200);
        assert.strictEqual((await req('POST', '/api/unlock', { 月份: '2033-03' })).status, 200);
        const allBeforeDel = (await req('GET', '/api/all')).json;
        const prepay03 = (allBeforeDel.预缴记录 || []).find(p => p.房号 === '612' && p.月份 === '2033-03');
        assert.ok(prepay03);
        assert.strictEqual((await req('DELETE', `/api/prepay/${prepay03.id}`)).status, 200);
        assert.strictEqual((await req('POST', '/api/audit-month/restore-lock', { 月份: '2033-03' })).status, 200);
        const allAfterRst = (await req('GET', '/api/all')).json;
        assert.ok((allAfterRst.预缴记录 || []).some(p => p.id === prepay03.id), 'CL-09: 解锁后删除当月预缴，原样恢复锁定必须完整还原该笔预缴');

        await req('POST', '/api/settings', { 当前月份: '2033-04' });
        const co612 = await req('POST', '/api/checkout', { 房号: '612', 日期: '2033-04-02', 上月水底: 0, 上月电底: 0, 退房水底: 0, 退房电底: 0, 退房卫生费: 0, 房间损耗: 0, 留存金额: 900, 欠款对冲: 0 });
        assert.strictEqual(co612.status, 200);
        const allAfterCo = (await req('GET', '/api/all')).json;
        const p612_05 = (allAfterCo.预缴记录 || []).find(p => p.房号 === '612' && p.月份 === '2033-05');
        assert.ok(p612_05 && p612_05.已退房作废 === co612.json.id, 'CL-05: 退房必须连带作废未来月份未到期预缴记录');
      });

      await test('AUDIT-SEC-NEW: XFF反代/登出吊销持久化/白名单防注入/导入覆盖密码验证/CSS外链剥离/AI-SSRF', async () => {
        const AI客户端 = require('../lib/ai-client');
        assert.throws(() => AI客户端.校验BaseUrl('http://169.254.169.254/latest/meta-data/'), /公网|内网|回环|云元数据|禁止/);
        assert.throws(() => AI客户端.校验BaseUrl('http://[::ffff:a9fe:a9fe]/latest'), /公网|内网|回环|云元数据|禁止/);
        assert.strictEqual(AI客户端.校验ProxyUrl('http://10.0.0.4:7891'), 'http://10.0.0.4:7891', 'WireGuard 私网代理 10.0.0.4:7891 必须保持兼容放行');

        const cssCleaned = 规范化外观配置({ customCss: '@import url("https://evil.test/x.css"); body{background:url(https://evil.test/a.png)}' }).customCss;
        assert.ok(!/@import/i.test(cssCleaned) && !/evil\.test/i.test(cssCleaned), 'SEC-01: 清洗自定义CSS必须剥离@import与外部URL');

        await req('POST', '/api/houses', { 房号: '615', 房型: '月租' });
        const injRoom = await req('POST', '/api/rooms', {
          房号: '615', 租客姓名: '白名单测试', 月租金: 1000, 管理费: 20, 押金: 1000, 押金不计入入住月: true,
          入住日: '2033-04-01', _历史快照: true, _退房记录id: 999, 换自房号: '999', 未知注入字段: 'evil',
        });
        assert.strictEqual(injRoom.status, 200);
        assert.strictEqual(injRoom.json.押金不计入入住月, true, '白名单必须保留合法字段 押金不计入入住月');
        assert.strictEqual(injRoom.json._历史快照, undefined);
        assert.strictEqual(injRoom.json._退房记录id, undefined);
        assert.strictEqual(injRoom.json.换自房号, undefined);
        assert.strictEqual(injRoom.json.未知注入字段, undefined);

        const impNoPwd = await req('POST', '/api/import', {
          备份: { 类型: '租房管家完整备份', 数据: { rooms: [], bills: [], meters: [], daily: [], transactions: [], 房源: [], settings: {} }, 登录凭据: { 用户名: 'x', 盐: 's', 哈希: 'h' } },
          覆盖凭据: true,
        });
        assert.strictEqual(impNoPwd.status, 403, 'SEC-06: 未提供正确当前密码时禁止导入覆盖登录凭据');

        const badLoginRes = [];
        for (let k = 0; k < 5; k++) {
          badLoginRes.push(await req('POST', '/api/login', { 用户名: 'probe_xff', 密码: 'wrong' }, { 'X-Forwarded-For': `1.2.3.${k}, 203.0.113.99` }));
        }
        const sixthSpoof = await req('POST', '/api/login', { 用户名: 'probe_xff', 密码: 'wrong' }, { 'X-Forwarded-For': '9.9.9.9, 203.0.113.99' });
        assert.strictEqual(sixthSpoof.status, 429, 'SEC-03: 伪造左侧 X-Forwarded-For 不得绕过限流');

        const loginOk = await req('POST', '/api/login', { 用户名: 'admin', 密码: 'testpass1234' });
        assert.strictEqual(loginOk.status, 200);
        const setCookie = loginOk.headers['set-cookie'];
        const tokCookie = Array.isArray(setCookie) ? setCookie[0].split(';')[0] : String(setCookie || '').split(';')[0];
        assert.ok(tokCookie.startsWith('th_session='));
        const lo = await req('POST', '/api/logout', {}, { Cookie: tokCookie });
        assert.strictEqual(lo.status, 200);
        assert.ok(fs.existsSync(path.join(tmpDir, '.revoked_sessions.json')), 'SEC-05: 登出必须将已吊销 jti 持久化到磁盘');
        const afterLogout = await req('GET', '/api/account', undefined, { Cookie: tokCookie });
        assert.strictEqual(afterLogout.status, 401, 'SEC-05: 已登出吊销的 Cookie 必须立即失效');
      });

      await test('AUDIT-UI-01: AI GFM 表格解析（含跨空行）、API 设置去角标、切月双确认及移动端防重叠', async () => {
        const vm = require('vm');
        const coreCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'core.js'), 'utf8');
        const sbWindow = { addEventListener: () => {} };
        const sbDoc = { addEventListener: () => {}, getElementById: () => null, querySelectorAll: () => [] };
        const ctx = { window: sbWindow, document: sbDoc, localStorage: { getItem: () => null, setItem: () => {} }, navigator: {}, location: {}, setTimeout, clearTimeout };
        vm.runInNewContext(coreCode, ctx);
        const renderAI = ctx.window.渲染AI文本HTML;
        assert.strictEqual(typeof renderAI, 'function');

        const mdTbl = [
          '二、各房号收益表现',
          '',
          '| 房号 | 笔数 | 收入 |',
          '',
          '|---|---|---:|',
          '',
          '| **803** | 8 | 1356 |',
          '',
          '| 合计 | 8 | 1356 |',
        ].join('\n');
        const htmlTbl = renderAI(mdTbl);
        assert.ok(htmlTbl.includes('<div class="ai表框"><table class="ai表">'), 'GFM 管道表格应渲染为 .ai表');
        assert.ok(htmlTbl.includes('<th>房号</th>') && htmlTbl.includes('<th class="右">收入</th>'), '表头与右对齐列必须正确解析');
        assert.ok(htmlTbl.includes('<td><b>803</b></td>') && htmlTbl.includes('<td class="右">1356</td>'), '表格单元格与内联加粗必须正确渲染');

        const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'settings.js'), 'utf8');
        assert.ok(!/API 设置\$\{/.test(settingsSrc) && !/'API 设置'\s*\+/.test(settingsSrc), 'API 设置页签不应再拼接数字角标');
        assert.ok(settingsSrc.includes('确认开始切月核验') && settingsSrc.includes('window.确认执行切月固化'), '切下月必须具备入口确认与固化前二次确认双保险');

        const summarySrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'summary.js'), 'utf8');
        assert.ok(summarySrc.includes('class="ai黑关钮"') && summarySrc.includes('class="ai输入舱"') && !summarySrc.includes('>发送</button>'), '智能分析抽屉应使用右上角黑底关闭钮并移除右下角发送按钮');

        const checkoutsSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'checkouts.js'), 'utf8');
        assert.ok(!checkoutsSrc.includes('table-layout:fixed') && checkoutsSrc.includes('class="退房表"'), '退房记录表必须移除内联 table-layout:fixed 防手机端列重叠');
      });

      await test('AUDIT-CO-SUPP-01: 退房需补缴（总览/核收进当月/平账不计实收/已重租前任不冲突/跨月核收与锁月还原/S1~S8）', async () => {
        const { 运行影子审计 } = require('./财务影子审计');
        // 切换到一个独立月 2034-01，启用三间新房 711(空置核收), 712(平账+撤销), 713(重租零冲突)
        for (const rm of ['711', '712', '713']) {
          assert.strictEqual((await req('POST', '/api/houses', { 房号: rm, 房型: '月租' })).status, 200);
        }
        assert.strictEqual((await req('POST', '/api/settings', { 当前月份: '2034-01' })).status, 200);

        // 场景1：711 退房倒补 -598（房间保持空置）→ 未处理时出现在核算退房倒补 → 核收进 2034-01
        await req('POST', '/api/rooms', {
          房号: '711', 租客姓名: '711退补客', 月租金: 900, 管理费: 20, 押金: 725, 房卡押金: 0,
          水费单价: 5, 电费单价: 1, 入住日: '2034-01-01', 押金不计入入住月: true, 水表底度: 10, 电表底度: 100,
        });
        const co711 = await req('POST', '/api/checkout', {
          房号: '711', 日期: '2034-01-10', 上月水底: 0, 上月电底: 0, 退房水底: 0, 退房电底: 1323,
          退房卫生费: 0, 房间损耗: 0, 欠款对冲: 0,
        });
        assert.strictEqual(co711.status, 200);
        assert.strictEqual(co711.json.退入金额, -598, '711 应为退还金额 -598');
        const auditPre711 = (await req('POST', '/api/audit-month', { 月份: '2034-01' })).json;
        assert.ok((auditPre711.退房倒补 || []).some(x => x.id === co711.json.id && x.应补 === 598), '未结清负退房必须在核算.退房倒补中');

        const sumBefore711 = (await req('GET', '/api/summary?month=2034-01')).json;
        const col711 = await req('POST', `/api/checkouts/${co711.json.id}/settled`, { 方式: '核收', 金额: 598, 月份: '2034-01' });
        assert.strictEqual(col711.status, 200);
        assert.strictEqual(col711.json.记录.倒补处理方式, '核收');
        assert.strictEqual(col711.json.记录.倒补实收, 598);

        const bills711 = (await req('GET', '/api/bills?month=2034-01')).json;
        const row711 = bills711.find(b => b.房号 === '711');
        assert.ok(row711 && row711.状态 === '已退房' && row711.倒补状态 === '已核收', '711 核收后仍必须保持已退房状态');
        assert.strictEqual(row711.实收, 598, '711 已退房行实收必须计入核收 598');
        const sumAfter711 = (await req('GET', '/api/summary?month=2034-01')).json;
        assert.strictEqual(Math.round((sumAfter711.月租已收 - sumBefore711.月租已收) * 100), 59800, '核收后当月月租已收应精确增加 598');

        // 场景2：712 退房倒补 -320 → 平账不计实收 → 撤销恢复待补缴 → 再平账
        await req('POST', '/api/rooms', {
          房号: '712', 租客姓名: '712赖账客', 月租金: 800, 管理费: 20, 押金: 500, 房卡押金: 0,
          水费单价: 5, 电费单价: 1, 入住日: '2034-01-01', 押金不计入入住月: true, 水表底度: 0, 电表底度: 0,
        });
        const co712 = await req('POST', '/api/checkout', {
          房号: '712', 日期: '2034-01-12', 上月水底: 0, 上月电底: 0, 退房水底: 0, 退房电底: 820,
          退房卫生费: 0, 房间损耗: 0, 欠款对冲: 0,
        });
        assert.strictEqual(co712.status, 200);
        assert.strictEqual(co712.json.退入金额, -320);

        const sumBefore712 = (await req('GET', '/api/summary?month=2034-01')).json;
        const wo712 = await req('POST', `/api/checkouts/${co712.json.id}/settled`, { 方式: '平账', 月份: '2034-01' });
        assert.strictEqual(wo712.status, 200);
        assert.strictEqual(wo712.json.记录.倒补处理方式, '平账');
        assert.strictEqual(wo712.json.记录.倒补实收, 0, '平账后倒补实收必须严格为 0');
        const sumAfter712 = (await req('GET', '/api/summary?month=2034-01')).json;
        assert.strictEqual(sumAfter712.月租已收, sumBefore712.月租已收, '平账款项严禁计入当月月租实收');

        const row712Wo = (await req('GET', '/api/bills?month=2034-01')).json.find(b => b.房号 === '712');
        assert.ok(row712Wo && row712Wo.状态 === '已退房' && row712Wo.倒补状态 === '已平账' && row712Wo.实收 === 0);

        // 撤销平账后回到待补缴，再平账
        assert.strictEqual((await req('POST', `/api/checkouts/${co712.json.id}/unsettle`)).status, 200);
        const row712Pend = (await req('GET', '/api/bills?month=2034-01')).json.find(b => b.房号 === '712');
        assert.strictEqual(row712Pend.倒补状态, '待补缴', '撤销处理后应回到待补缴状态');
        assert.strictEqual((await req('POST', `/api/checkouts/${co712.json.id}/settled`, { 方式: '平账', 月份: '2034-01' })).status, 200);

        // 场景3：713 最复杂冲突场景 —— 前任退房欠 -450 未给钱时，同一房立即新租给新租客；切到下月 2034-02 后前任跨月核收 450
        await req('POST', '/api/rooms', {
          房号: '713', 租客姓名: '713前任', 月租金: 1000, 管理费: 20, 押金: 600, 房卡押金: 0,
          水费单价: 5, 电费单价: 1, 入住日: '2034-01-01', 押金不计入入住月: true, 水表底度: 0, 电表底度: 0,
        });
        const co713 = await req('POST', '/api/checkout', {
          房号: '713', 日期: '2034-01-05', 上月水底: 0, 上月电底: 0, 退房水底: 0, 退房电底: 1050,
          退房卫生费: 0, 房间损耗: 0, 欠款对冲: 0,
        });
        assert.strictEqual(co713.status, 200);
        assert.strictEqual(co713.json.退入金额, -450);

        // 同月立即出租给新租客（完全独立）
        const new713 = await req('POST', '/api/rooms', {
          房号: '713', 租客姓名: '713现任新客', 月租金: 1100, 管理费: 20, 押金: 1100, 房卡押金: 0,
          水费单价: 5, 电费单价: 1, 入住日: '2034-01-10', 水表底度: 20, 电表底度: 200,
        });
        assert.strictEqual(new713.status, 200);
        await req('POST', '/api/bills/collect', { 房号: '713', 月份: '2034-01', 实收: 1120, 强制: true });

        const bill713_01 = (await req('GET', '/api/bills?month=2034-01')).json.find(b => b.房号 === '713');
        assert.strictEqual(bill713_01.租客, '713现任新客', '主行租客必须为现任新客');
        assert.strictEqual(bill713_01.实收, 1120, '新客实收 1120 严禁混入前任退房欠款');
        assert.strictEqual(bill713_01.新收押金, 1100, '新客押金 1100 严禁受前任影响');
        assert.ok(Array.isArray(bill713_01.前任退房) && bill713_01.前任退房.some(p => p.退房id === co713.json.id && p.倒补状态 === '待补缴' && p.倒补应补 === 450 && p.实收 === 0),
          '前任待补缴必须安全挂接在 前任退房 折叠子行中');

        // 切月固化 2034-01（此时前任 -450 仍未收回，不影响切月与自检）
        const settle01 = await req('POST', '/api/settle', { 月份: '2034-01', 忽略未抄表: true });
        assert.strictEqual(settle01.status, 200, `2034-01 切月失败: ${JSON.stringify(settle01.json)}`);
        assert.strictEqual((await req('POST', '/api/settings', { 当前月份: '2034-02' })).status, 200);

        // 下月（2034-02）：现任新客正常抄表核收
        await req('POST', '/api/meters', { 房号: '713', 日期: '2034-02-10', 水表: 22, 电表: 210 });
        await req('POST', '/api/bills/collect', { 房号: '713', 月份: '2034-02', 实收: 1140, 强制: true });
        const sum02Pre = (await req('GET', '/api/summary?month=2034-02')).json;

        // 2034-02 时 713 前任把 450 给钱了 → 核收进 2034-02（绝对不改动已锁定的 2034-01）
        const col713_02 = await req('POST', `/api/checkouts/${co713.json.id}/settled`, { 方式: '核收', 金额: 450, 月份: '2034-02' });
        assert.strictEqual(col713_02.status, 200);
        const sum02Post = (await req('GET', '/api/summary?month=2034-02')).json;
        assert.strictEqual(Math.round((sum02Post.月租已收 - sum02Pre.月租已收) * 100), 45000, '跨月核收必须精确加到 2034-02 月租已收');

        const bill713_02 = (await req('GET', '/api/bills?month=2034-02')).json.find(b => b.房号 === '713');
        assert.strictEqual(bill713_02.实收, 1140, '713 现任 2034-02 实收 1140 不得改变');
        const sub713 = (bill713_02.前任退房 || []).find(p => p.退房id === co713.json.id);
        assert.ok(sub713 && sub713.跨月倒补 === true && sub713.倒补状态 === '已核收' && sub713.实收 === 450,
          '2034-02 713 前任折叠子行必须显示跨月倒补已核收 450');

        // 切月固化 2034-02（触发 切月数据自检 + 8 项影子审计）
        const settle02 = await req('POST', '/api/settle', { 月份: '2034-02', 忽略未抄表: true });
        assert.strictEqual(settle02.status, 200, `2034-02 切月失败: ${JSON.stringify(settle02.json)}`);
        assert.ok(settle02.json.自检 && settle02.json.自检.通过, '2034-02 切月数据自检必须通过');

        // 场景4：已锁定核收月防撤销 + 解锁与 restore-lock 原样还原
        const lockedUnsettle = await req('POST', `/api/checkouts/${co713.json.id}/unsettle`);
        assert.strictEqual(lockedUnsettle.status, 400, '归属月已锁定时必须拒绝撤销退房倒补');
        assert.strictEqual((await req('POST', '/api/unlock', { 月份: '2034-02' })).status, 200);
        assert.strictEqual((await req('POST', `/api/checkouts/${co713.json.id}/unsettle`)).status, 200);
        assert.strictEqual((await req('POST', '/api/audit-month/restore-lock', { 月份: '2034-02' })).status, 200);

        const finalAll = (await req('GET', '/api/all')).json;
        const co713Restored = (finalAll.退房记录 || []).find(x => x.id === co713.json.id);
        assert.ok(co713Restored && co713Restored.倒补已结清 === true && co713Restored.倒补处理方式 === '核收' && co713Restored.倒补实收 === 450,
          '解锁撤销后点原样恢复锁定必须完整还原倒补字段');
        const shadowRes = 运行影子审计(finalAll);
        assert.ok(shadowRes.ok, `独立影子审计必须全部通过: ${JSON.stringify(shadowRes.异常)}`);
      });

      await test('AUDIT-AI-CTX-01: 全站上下文感知AI助手、自动单房穿透脱敏、分享选芯与顶栏统一入口', async () => {
        const prevLen = capturedBodies.length;
        const anaCtx = await req('POST', '/api/ai/analyze-data', {
          月份: '2034-02',
          场景: '日租',
          问题: '请帮我核查 713 房的近期账单、前任退房倒补情况以及本月日租预订概况',
        });
        assert.strictEqual(anaCtx.status, 200);
        assert.strictEqual(anaCtx.json.ok, true);
        const cap = capturedBodies.slice(prevLen).find(x => String(x.body || '').includes('聚焦单房深度档案'));
        assert.ok(cap, '出站 AI 请求必须附带聚焦单房深度档案');
        const bodyStr = String(cap.body || '');
        for (const k of ['当前用户视图', '在租房间合约概况', '有效预缴池', '基准月抄表进度', '日租实时房态与预订', '退房与倒补概况']) {
          assert.ok(bodyStr.includes(k), `全模块数据包应包含字段: ${k}`);
        }
        assert.ok(!bodyStr.includes('713现任新客') && !bodyStr.includes('713前任'), '单房深度穿透严禁泄露任何真实租客姓名');

        const shareSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'share-bill.js'), 'utf8');
        assert.ok(shareSrc.includes('class="分享选芯') && !shareSrc.includes('type="checkbox"'), '分享月度账单必须使用自定义胶囊选芯并移除原生 checkbox');
        const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        assert.ok(htmlSrc.includes('id="顶栏AI钮"'), '顶栏必须挂载统一智能助手入口 #顶栏AI钮');
        const summarySrc2 = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'summary.js'), 'utf8');
        assert.ok(!summarySrc2.includes('>✨ 智能分析</button>') && summarySrc2.includes('探测AI当前上下文'), '汇总页不应保留冗余智能分析按钮，且应实现上下文动态感知');
      });

      await test('AUDIT-V220-PERF-SEC: Gzip压缩传输、在线登录设备踢下线与可选高危二次验密保护', async () => {
        const zlib = require('zlib');
        const reqBin = (urlPath, extraHeaders = {}) => new Promise((resolve, reject) => {
          const r = http.request({
            hostname: '127.0.0.1',
            port: PORT,
            path: urlPath,
            method: 'GET',
            headers: { Host: `127.0.0.1:${PORT}`, Cookie: cookie, ...extraHeaders },
          }, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) }));
          });
          r.on('error', reject);
          r.end();
        });

        const cssGz = await reqBin('/style.css', { 'Accept-Encoding': 'gzip' });
        assert.strictEqual(cssGz.status, 200);
        assert.strictEqual(cssGz.headers['content-encoding'], 'gzip', 'style.css 应对支持 gzip 的客户端返回 gzip 压缩');
        assert.ok(zlib.gunzipSync(cssGz.buf).toString('utf8').includes('--surface'), '解压后的 style.css 应完整可读');

        const apiGz = await reqBin('/api/all', { 'Accept-Encoding': 'gzip' });
        assert.strictEqual(apiGz.status, 200);
        assert.strictEqual(apiGz.headers['content-encoding'], 'gzip', '/api/all 应返回 gzip 压缩 JSON');
        const parsedAll = JSON.parse(zlib.gunzipSync(apiGz.buf).toString('utf8'));
        assert.ok(parsedAll && parsedAll.settings, '解压后的 /api/all JSON 应完整有效');

        // 新建第二个独立会话并查看/踢下线
        const login2 = await req('POST', '/api/login', { 用户名: 'admin', 密码: 'testpass1234' }, { Cookie: '', 'User-Agent': 'MobileTestDevice/1.0' });
        assert.strictEqual(login2.status, 200);
        const cookie2 = (login2.headers['set-cookie'] || []).find(x => x.startsWith('th_session=')).split(';')[0];
        assert.ok(cookie2 && cookie2 !== cookie, '第二个会话应签发独立 th_session');

        const sessList = await req('GET', '/api/sessions');
        assert.strictEqual(sessList.status, 200);
        assert.ok(Array.isArray(sessList.json.列表) && sessList.json.列表.length >= 2, '在线会话列表应至少包含 2 个活跃设备');
        assert.ok(sessList.json.列表.some(x => x.当前设备 === true), '当前会话应标记为 当前设备:true');

        const kick = await req('POST', '/api/sessions/revoke', { 全部其它: true });
        assert.strictEqual(kick.status, 200);
        assert.ok(kick.json.踢出数 >= 1);
        const rKicked = await req('GET', '/api/rooms', undefined, { Cookie: cookie2 });
        assert.strictEqual(rKicked.status, 401, '被踢出的其它设备会话必须立即返回 401 失效');
        const rSelf = await req('GET', '/api/rooms');
        assert.strictEqual(rSelf.status, 200, '当前主会话不得被「踢出其它全部设备」误杀');

        // 可选高危二次验密保护：开启后拦截未带密码请求，关闭前同样必须验证登录密码
        const onRes = await req('POST', '/api/settings', { 敏感操作二次验密: true });
        assert.strictEqual(onRes.status, 200);
        assert.strictEqual(onRes.json.敏感操作二次验密, true);

        const blockedUnlock = await req('POST', '/api/unlock', { 月份: '2034-02' });
        assert.strictEqual(blockedUnlock.status, 403);
        assert.strictEqual(blockedUnlock.json.需验证密码, true, '开启二次验密后未传密码解锁月份应返回 403 + 需验证密码');

        const blockedDisable = await req('POST', '/api/settings', { 敏感操作二次验密: false });
        assert.strictEqual(blockedDisable.status, 403);
        assert.strictEqual(blockedDisable.json.需验证密码, true, '开启状态下未验密禁止直接关闭二次验密保护');

        const passDisable = await req('POST', '/api/settings', { 敏感操作二次验密: false }, { 'X-Confirm-Password': encodeURIComponent('testpass1234') });
        assert.strictEqual(passDisable.status, 200);
        assert.strictEqual(passDisable.json.敏感操作二次验密, false);
      });

      await test('AUDIT-V220-TOTP: 零依赖TOTP与SVG二维码、恢复码、两步登录及信任设备30天免验证', async () => {
        const totp = require('../lib/totp');
        const setupRes = await req('POST', '/api/totp/setup');
        assert.strictEqual(setupRes.status, 200);
        assert.ok(setupRes.json.secret && setupRes.json.qrSvg.includes('<svg'), 'setup 应返回 Base32 密钥与本地 SVG 二维码');

        const codeNow = totp.计算TOTP码(setupRes.json.secret);
        assert.strictEqual(totp.校验TOTP码(setupRes.json.secret, codeNow).ok, true);
        const enRes = await req('POST', '/api/totp/enable', {
          当前密码: 'testpass1234',
          secret: setupRes.json.secret,
          code: codeNow,
        });
        assert.strictEqual(enRes.status, 200);
        assert.strictEqual(enRes.json.totpEnabled, true);
        assert.ok(Array.isArray(enRes.json.恢复码) && enRes.json.恢复码.length === 8, '开启两步验证应生成 8 组恢复码');

        // 第1步密码登录应要求二步验证，不下发 th_session
        const step1 = await req('POST', '/api/login', { 用户名: 'admin', 密码: 'testpass1234' }, { Cookie: '' });
        assert.strictEqual(step1.status, 200);
        assert.strictEqual(step1.json.需要两步验证, true);
        assert.ok(step1.json.totpTicket, '应签发一次性 totpTicket');
        const noSess = (step1.headers['set-cookie'] || []).find(x => x.startsWith('th_session='));
        assert.ok(!noSess, '未过二步验证绝不能下发登录会话 Cookie');

        // 用恢复码 + 信任设备完成第2步登录（避开同一 30s 步长防重放冲突）
        const step2 = await req('POST', '/api/login', {
          totpTicket: step1.json.totpTicket,
          totpCode: enRes.json.恢复码[0],
          信任设备: true,
        }, { Cookie: '' });
        assert.strictEqual(step2.status, 200);
        assert.strictEqual(step2.json.ok, true);
        const trustCookie = (step2.headers['set-cookie'] || []).find(x => x.startsWith('th_totp_trust='));
        assert.ok(trustCookie, '勾选信任设备应下发 th_totp_trust Cookie');

        // 携带信任设备 Cookie 登录可直接一步放行
        const trustedLogin = await req('POST', '/api/login', { 用户名: 'admin', 密码: 'testpass1234' }, { Cookie: trustCookie.split(';')[0] });
        assert.strictEqual(trustedLogin.status, 200);
        assert.strictEqual(trustedLogin.json.ok, true);
        assert.ok(!trustedLogin.json.需要两步验证, '有效信任设备 Cookie 应免输二次验证码');

        // 恢复关闭两步验证，避免影响后续脚本环境
        const disRes = await req('POST', '/api/totp/disable', { 当前密码: 'testpass1234' });
        assert.strictEqual(disRes.status, 200);
        assert.strictEqual(disRes.json.totpEnabled, false);
      });

      await test('AUDIT-V220-BACKUP-RECYCLE: WebDAV密文同步、备份恢复解密影子审计演练与隔离回收站还原', async () => {
        const unlockRes = await req('POST', '/api/backup/unlock', { 密钥: 'backupKey_v220_test' });
        assert.strictEqual(unlockRes.status, 200);

        const davCalls = [];
        const mockDav = http.createServer((rq, rs) => {
          const chunks = [];
          rq.on('data', c => chunks.push(c));
          rq.on('end', () => {
            davCalls.push({ method: rq.method, url: rq.url, body: Buffer.concat(chunks).toString('utf8') });
            rs.writeHead(rq.method === 'MKCOL' ? 201 : 201);
            rs.end('ok');
          });
        });
        await new Promise(resolve => mockDav.listen(0, '127.0.0.1', resolve));
        const davPort = mockDav.address().port;
        try {
          const syncRes = await req('POST', '/api/backup/offsite/test', {
            enabled: false,
            url: `http://127.0.0.1:${davPort}/dav-bak`,
            username: 'davuser',
            password: 'davpass_secret',
          });
          assert.strictEqual(syncRes.status, 200, `WebDAV 测试同步应成功: ${JSON.stringify(syncRes.json)}`);
          const putCall = davCalls.find(c => c.method === 'PUT');
          assert.ok(putCall && putCall.body, 'WebDAV 服务端应收到 PUT 加密备份包');
          const uploadedPkg = JSON.parse(putCall.body);
          assert.strictEqual(uploadedPkg.类型, '租房管家加密备份', '推送至异地的文件必须是加密密文包，严禁明文');
          assert.ok(!putCall.body.includes('713现任新客'), '异地密文包中绝不能出现任何明文业务数据');
        } finally {
          await new Promise(resolve => mockDav.close(resolve));
        }

        // 定期/手动恢复演练：真实解密最新每日备份并通过 S1~S8 影子审计
        const drillRes = await req('POST', '/api/backup/drill');
        assert.strictEqual(drillRes.status, 200, `恢复演练应通过: ${JSON.stringify(drillRes.json)}`);
        assert.strictEqual(drillRes.json.ok, true);
        assert.strictEqual(drillRes.json.报告.通过, true);
        assert.strictEqual(drillRes.json.报告.审计通过数, drillRes.json.报告.审计总数);

        // 隔离回收站：进入未锁定月 2034-03 新增支出 -> 删除进回收站 -> 还原回流水 -> 影子审计零异常
        await req('POST', '/api/settings', { 当前月份: '2034-03' });
        const addTx = await req('POST', '/api/transactions', { 日期: '2034-03-08', 事项: '回收站测试维修', 金额: 88.5 });
        assert.strictEqual(addTx.status, 200);
        const delTx = await req('DELETE', `/api/transactions/${addTx.json.id}`);
        assert.strictEqual(delTx.status, 200);

        const binRes = await req('GET', '/api/recycle-bin');
        assert.strictEqual(binRes.status, 200);
        const binItem = (binRes.json.列表 || []).find(x => x.类型 === '支出' && x.标题 === '回收站测试维修');
        assert.ok(binItem, '删除的支出必须进入独立回收站');

        const resRestore = await req('POST', '/api/recycle-bin/restore', { 回收id: binItem.回收id });
        assert.strictEqual(resRestore.status, 200);
        const txList = (await req('GET', '/api/transactions?month=2034-03')).json;
        assert.ok(txList.some(t => t.事项 === '回收站测试维修' && Number(t.金额) === 88.5), '恢复后支出应完整回到当月流水');
        const allAfterRestore = (await req('GET', '/api/all')).json;
        const { 运行影子审计 } = require('./财务影子审计');
        assert.strictEqual(运行影子审计(allAfterRestore).ok, true, '回收站恢复后独立影子审计必须继续全绿');
      });

      await test('AUDIT-V220-UX-DIGEST: 改账前后对比日志、底租分段零误差、n8n摘要鉴权与识表功能下线校验', async () => {
        const { 运行影子审计 } = require('./财务影子审计');
        // 1. 账单修改前后对比日志
        await req('POST', '/api/bills/collect', { 房号: '713', 月份: '2034-03', 实收: 500, 强制: false });
        await req('POST', '/api/bills/collect', { 房号: '713', 月份: '2034-03', 实收: 620, 房间损耗: 30, 强制: true });
        const logsRes = await req('GET', '/api/logs');
        assert.strictEqual(logsRes.status, 200);
        const billDiffLog = (logsRes.json.操作日志 || []).find(x => x.动作 === '修改账单' && String(x.对象).includes('713 (2034-03)'));
        assert.ok(billDiffLog && String(billDiffLog.详情).includes('¥500 → ¥620') && String(billDiffLog.详情).includes('¥0 → ¥30'),
          `账单修改日志应包含旧→新对比，实际: ${billDiffLog && billDiffLog.详情}`);

        // 2. 大房东底租成本分段算法与原硬编码 100% 一致
        const vm = require('vm');
        const coreCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'core.js'), 'utf8');
        const sbox = {
          window: {},
          document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
          fetch: () => {},
          localStorage: { getItem: () => null, setItem: () => {} },
          location: {},
        };
        sbox.window = sbox;
        vm.runInNewContext(coreCode, sbox);
        assert.strictEqual(sbox.算月房租成本('2025-06', null), 25000);
        assert.strictEqual(sbox.算月房租成本('2026-09', null), 18333);
        assert.strictEqual(sbox.算月房租成本('2027-02', null), 18335);

        // 3. 外部自动化只读摘要接口 GET /api/digest
        const unauthDigest = await req('GET', '/api/digest', undefined, { Cookie: '' });
        assert.strictEqual(unauthDigest.status, 401, '未启用或无 Token 访问 /api/digest 必须 401');
        const genTok = await req('POST', '/api/digest/config', { action: 'generate' });
        assert.strictEqual(genTok.status, 200);
        assert.ok(genTok.json.token, '应生成一次性 Bearer Token');
        const okDigest = await req('GET', '/api/digest', undefined, { Cookie: '', Authorization: `Bearer ${genTok.json.token}` });
        assert.strictEqual(okDigest.status, 200);
        assert.ok(okDigest.json.文本摘要 && okDigest.json.统计, '/api/digest 应返回脱敏待办摘要');
        assert.ok(!JSON.stringify(okDigest.json).includes('713现任新客'), '摘要接口严禁返回租客个人姓名');
        await req('POST', '/api/digest/config', { action: 'disable' });

        // 4. 验证水电抄表 AI 拍照识表功能已彻底下线
        const ocrGone = await req('POST', '/api/ai/ocr-meter', { 房号: '713' });
        assert.strictEqual(ocrGone.status, 404, '下线后 POST /api/ai/ocr-meter 应返回 404');
        assert.strictEqual(require('../lib/ai-client').调用AI识图, undefined, 'lib/ai-client.js 不应再导出 调用AI识图');
        const metersCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'meters.js'), 'utf8');
        for (const removed of ['触发拍照识表', '处理抄表识图文件', '/api/ai/ocr-meter', '📷 识表']) {
          assert.ok(!metersCode.includes(removed), `meters.js 不应保留识表代码「${removed}」`);
        }

        // 5. 手机端与中屏经营概览 CSS 级联防回归（防止 .总览全景双栏 基础规则覆盖 max-width: 1380px 及 max-width: 960px 漏重置 align-items: stretch）
        const styleCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
        const basePanoramaIdx = styleCss.indexOf('.总览全景双栏 {');
        const media1380BlockMatch = styleCss.match(/@media\s*\(max-width:\s*1380px\)\s*\{[\s\S]*?\.总览全景双栏[\s\S]*?display:\s*contents/);
        assert.ok(basePanoramaIdx >= 0 && media1380BlockMatch, 'style.css 应包含 .总览全景双栏 基础定义与 1380px display:contents 规则');
        assert.ok(media1380BlockMatch.index > basePanoramaIdx,
          '@media (max-width: 1380px) 中包含 .总览全景双栏 { display: contents } 的规则必须出现在基础 .总览全景双栏 定义之后');
        const media960Match = styleCss.match(/@media\s*\(max-width:\s*960px\)\s*\{[\s\S]*?\.总览双栏\s*\{[\s\S]*?align-items:\s*stretch/);
        assert.ok(media960Match, '@media (max-width: 960px) 下 .总览双栏 必须显式设置 align-items: stretch 防止卡片按内容收缩');
        assert.strictEqual(运行影子审计((await req('GET', '/api/all')).json).ok, true);
      });

      await test('AUDIT-V229-01: 安全加固（X-Real-IP防XFF绕过、凭据修改绑定、房号/预订校验、二次验密补全与锁月fix-rentday拦截）', async () => {
        // 1. R-01: X-Real-IP 优先于 X-Forwarded-For，轮换 XFF 不能绕过同一 X-Real-IP 的 5 次限流
        for (let k = 0; k < 5; k++) {
          const lr = await req('POST', '/api/login', { 用户名: 'probe_realip', 密码: 'wrong' }, {
            'X-Real-IP': '198.51.100.88',
            'X-Forwarded-For': `10.9.8.${k}, 198.51.100.88`,
          });
          assert.strictEqual(lr.status, 401);
        }
        const sixthRealIp = await req('POST', '/api/login', { 用户名: 'probe_realip', 密码: 'wrong' }, {
          'X-Real-IP': '198.51.100.88',
          'X-Forwarded-For': '203.0.113.77',
        });
        assert.strictEqual(sixthRealIp.status, 429, 'R-01: 存在合法非反代 X-Real-IP 时，轮换 XFF 不得绕过限流');

        // 2. R-02: AI 与 WebDAV 保存接口修改目标地址/账号/协议时必须重新提交凭据；仅改其它字段可保留原凭据
        const addAi = await req('POST', '/api/ai/providers', {
          name: 'V229测试AI<script>',
          protocol: 'openai',
          baseUrl: `http://127.0.0.1:${mockPort}/v1`,
          apiKey: 'sk-v229-keep-secret',
          model: 'gpt-4o<mini>',
        });
        assert.strictEqual(addAi.status, 200);
        const aiItem = addAi.json.providers.find(p => String(p.name).startsWith('V229测试AI'));
        assert.ok(aiItem && !aiItem.name.includes('<') && !aiItem.model.includes('<'), 'AI 名称与模型必须清洗危险字符');
        const chgUrlNoKey = await req('POST', '/api/ai/providers', {
          id: aiItem.id,
          name: 'V229测试AI',
          protocol: 'openai',
          baseUrl: `http://127.0.0.1:${mockPort}/v2`,
          model: 'gpt-4o',
        });
        assert.strictEqual(chgUrlNoKey.status, 400, 'R-02: 修改 AI baseUrl 且未重填 apiKey 必须返回 400');
        const chgProtoNoKey = await req('POST', '/api/ai/providers', {
          id: aiItem.id,
          name: 'V229测试AI',
          protocol: 'anthropic',
          baseUrl: `http://127.0.0.1:${mockPort}/v1`,
          model: 'claude-sonnet',
        });
        assert.strictEqual(chgProtoNoKey.status, 400, 'R-02: 修改 AI protocol 且未重填 apiKey 必须返回 400');
        const sameUrlEdit = await req('POST', '/api/ai/providers', {
          id: aiItem.id,
          name: 'V229测试AI-改名',
          protocol: 'openai',
          baseUrl: `http://127.0.0.1:${mockPort}/v1`,
          model: 'gpt-4o-mini',
        });
        assert.strictEqual(sameUrlEdit.status, 200, 'R-02: 地址未变仅改名称/模型应允许保留原 apiKey');
        assert.strictEqual((await req('DELETE', `/api/ai/providers/${aiItem.id}`)).status, 200);

        const davInfo = (await req('GET', '/api/backup/offsite')).json.配置;
        const davChgUrl = await req('POST', '/api/backup/offsite', {
          enabled: false,
          url: 'http://127.0.0.1:19999/evil-dav',
          username: davInfo.username || 'davuser',
        });
        assert.strictEqual(davChgUrl.status, 400, 'R-02: 存在已存密码时修改 WebDAV url 且未重填密码必须返回 400');
        const davKeepUrl = await req('POST', '/api/backup/offsite', {
          enabled: false,
          url: davInfo.url,
          username: davInfo.username,
        });
        assert.strictEqual(davKeepUrl.status, 200, 'R-02: 未修改 WebDAV 地址与账号时应允许保留原密码');

        // 3. R-03 & LA-12 & LA-14: 房号白名单/存在性、日租预订 Infinity 拦截、底度数值化、记财务不重复追加
        for (const [ep, body] of [
          ['/api/bills/collect', { 房号: "999');x();//", 月份: '2034-03', 实收: 10 }],
          ['/api/bills/collect', { 房号: 'NONEXIST_999', 月份: '2034-03', 实收: 10 }],
          ['/api/bills/arrears', { 房号: 'NONEXIST_999', 月份: '2034-03', 金额: 10 }],
          ['/api/bills/adjust', { 房号: 'NONEXIST_999', 月份: '2034-03', 结转: 10 }],
          ['/api/meters', { 房号: 'NONEXIST_999', 日期: '2034-03-10', 水表: 1, 电表: 1 }],
          ['/api/audit/fix-rentday', { 房号: 'NONEXIST_999', 月份: '2034-03', 日: 10 }],
        ]) {
          const badR = await req('POST', ep, body);
          assert.strictEqual(badR.status, 400, `${ep} 必须拦截非法或不存在房号: ${JSON.stringify(body)}`);
        }

        await req('POST', '/api/houses', { 房号: '802', 房型: '日租' });
        const bkInf1 = await req('POST', '/api/bookings', { 房号: '802', 入住日: '2034-03-20', 天数: 1, 客户: '测试客', 金额: 'Infinity' });
        assert.strictEqual(bkInf1.status, 400, 'LA-14: 预订金额 Infinity 必须返回 400');
        const bkInf2 = await req('POST', '/api/bookings', { 房号: '802', 入住日: '2034-03-20', 天数: 1, 客户: '测试客', 金额: 200, 定金: '1e999' });
        assert.strictEqual(bkInf2.status, 400, 'LA-14: 预订定金 1e999 必须返回 400');

        await req('POST', '/api/houses', { 房号: '803', 房型: '月租' });
        const rmNum = await req('POST', '/api/rooms', {
          房号: '803', 租客姓名: '底度数值客', 月租金: '1000', 管理费: '20', 押金: '1000',
          水表底度: '0', 电表底度: '12.5', 入住日: '2034-03-01',
        });
        assert.strictEqual(rmNum.status, 200);
        assert.strictEqual(rmNum.json.水表底度, 0);
        assert.strictEqual(typeof rmNum.json.水表底度, 'number', 'LA-14: 水表底度 0 必须数值化落盘');
        assert.strictEqual(rmNum.json.电表底度, 12.5);
        assert.strictEqual(typeof rmNum.json.电表底度, 'number', 'LA-14: 电表底度必须数值化落盘');

        await req('POST', '/api/bills/collect', { 房号: '803', 月份: '2034-03', 实收: 100, 损耗说明: '说明1' });
        const col1Len = (await req('GET', '/api/all')).json.bills.find(b => b.房号 === '803' && b.月份 === '2034-03').财务记录.length;
        await req('POST', '/api/bills/collect', { 房号: '803', 月份: '2034-03', 损耗说明: '说明2' });
        const col2Len = (await req('GET', '/api/all')).json.bills.find(b => b.房号 === '803' && b.月份 === '2034-03').财务记录.length;
        assert.strictEqual(col2Len, col1Len, 'LA-15: 实收未变仅改损耗说明不得重复追加 核收 财务记录');

        // 4. R-04 & LA-11: audit-month/apply 拒收伪造汇总、fix-rentday 拦截已锁月、高危接口补齐二次验密
        const fakeApply = await req('POST', '/api/audit-month/apply', { 月份: '2034-03', 月租: 999999, 日租: 1, 支出: 0 });
        assert.strictEqual(fakeApply.status, 400, 'LA-11: 未带 允许覆盖汇总 时偏离核算汇总必须返回 400');
        const lockedFix = await req('POST', '/api/audit/fix-rentday', { 月份: '2031-05', 房号: '519', 日: 15 });
        assert.strictEqual(lockedFix.status, 400, 'LA-11: 已锁定月份禁止直接 /api/audit/fix-rentday 改快照');

        assert.strictEqual((await req('POST', '/api/settings', { 敏感操作二次验密: true })).status, 200);
        try {
          for (const [m, ep, body] of [
            ['POST', '/api/audit-month/apply', { 月份: '2034-03' }],
            ['POST', '/api/audit/fix-rentday', { 月份: '2034-03', 房号: '803', 日: 15 }],
            ['POST', '/api/recycle-bin/clear', {}],
            ['DELETE', '/api/checkouts/1/archive', undefined],
            ['PUT', '/api/ai/providers/settings', { autoFallback: true }],
            ['POST', '/api/settings', { 水价: 6 }],
          ]) {
            const blk = await req(m, ep, body);
            assert.strictEqual(blk.status, 403, `R-04: 开启二次验密后 ${m} ${ep} 未传口令必须 403`);
            assert.strictEqual(blk.json.需验证密码, true);
          }
          const nonSens = await req('POST', '/api/settings', { ICP备案: '测试备案号' });
          assert.strictEqual(nonSens.status, 200, '修改非敏感外观/备案字段不应误触发二次验密拦截');
        } finally {
          await req('POST', '/api/settings', { 敏感操作二次验密: false, 验证密码: 'testpass1234' });
        }
      });

      await test('AUDIT-V229-02: 逻辑边界回归（同月无bills前任退房押金、跨任退房不串档、当月无账退房应付归零、前端VM断言）', async () => {
        const { 运行影子审计 } = require('./财务影子审计');
        // 1. LA-01: 同月前任无 bills 退房 + 新租 + 后任再退空置
        await req('POST', '/api/settings', { 当前月份: '2034-05' });
        await req('POST', '/api/houses', { 房号: '801', 房型: '月租' });
        await req('POST', '/api/rooms', {
          房号: '801', 租客姓名: '801前任A', 月租金: 1000, 管理费: 20, 押金: 1000, 房卡押金: 0,
          水表底度: 0, 电表底度: 0, 入住日: '2034-05-01',
        });
        const coA = await req('POST', '/api/checkout', {
          房号: '801', 日期: '2034-05-05', 上月水底: 0, 上月电底: 0, 退房水底: 0, 退房电底: 0,
          退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: true, 欠款对冲: 0,
        });
        assert.strictEqual(coA.status, 200);
        await req('POST', '/api/rooms', {
          房号: '801', 租客姓名: '801后任B', 月租金: 1200, 管理费: 20, 押金: 2000, 房卡押金: 0,
          水表底度: 0, 电表底度: 0, 入住日: '2034-05-10',
        });
        const b801 = (await req('GET', `/api/bills?month=2034-05&${encodeURIComponent('房号')}=801`)).json.find(x => x.房号 === '801');
        assert.ok(b801 && Array.isArray(b801.前任退房) && b801.前任退房.length === 1);
        assert.strictEqual(b801.前任退房[0].新收押金, 1000, 'LA-01: 无 bills 前任退房项必须保留前任新收押金 1000');
        const sumBeforeB = (await req('GET', '/api/summary?month=2034-05')).json.月租已收;
        assert.ok(sumBeforeB >= 3000, `LA-01: 当月月租已收应同时计入前任 1000 与后任 2000，实际=${sumBeforeB}`);

        const coB = await req('POST', '/api/checkout', {
          房号: '801', 日期: '2034-05-20', 上月水底: 0, 上月电底: 0, 退房水底: 0, 退房电底: 0,
          退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: true, 欠款对冲: 0,
        });
        assert.strictEqual(coB.status, 200);
        const st052034 = await req('POST', '/api/settle', { 月份: '2034-05', 忽略未抄表: true });
        assert.strictEqual(st052034.status, 200, `LA-01: 前任+后任同月均退空置后切月自检不得 409: ${JSON.stringify(st052034.json)}`);
        assert.strictEqual(st052034.json.自检.通过, true);

        // 2. LA-10: 历史遗留空账单不得错配未来入住的退房记录
        await req('POST', '/api/settings', { 当前月份: '2034-06' });
        await req('POST', '/api/houses', { 房号: '804', 房型: '月租' });
        await req('POST', '/api/rooms', {
          房号: '804', 租客姓名: '804未来客', 月租金: 1000, 管理费: 20, 押金: 1000,
          水表底度: 0, 电表底度: 0, 入住日: '2034-08-05',
        });
        await req('POST', '/api/bills/collect', { 房号: '804', 月份: '2034-06', 实收: 0, 强制: false });
        await req('POST', '/api/settings', { 当前月份: '2034-09' });
        const co804 = await req('POST', '/api/checkout', {
          房号: '804', 日期: '2034-09-10', 上月水底: 0, 上月电底: 0, 退房水底: 0, 退房电底: 0,
          退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: false, 欠款对冲: 0,
        });
        assert.strictEqual(co804.status, 200);
        const row804Jun = (await req('GET', '/api/bills?month=2034-06')).json.find(x => x.房号 === '804');
        assert.ok(!row804Jun || row804Jun.退房id !== co804.json.id, 'LA-10: 2034-06 不得跨任错配 2034-08 才入住的退房记录');

        // 3. LA-13: 退房当月有抄表但无月租账单/实收时，已退房行应付租金应为 0
        await req('POST', '/api/houses', { 房号: '805', 房型: '月租' });
        await req('POST', '/api/rooms', {
          房号: '805', 租客姓名: '805退房客', 月租金: 700, 管理费: 20, 押金: 700, 押金不计入入住月: true,
          水表底度: 10, 电表底度: 100, 入住日: '2034-08-05',
        });
        await req('POST', '/api/meters', { 房号: '805', 日期: '2034-09-05', 水表: 12, 电表: 120 });
        await req('POST', '/api/checkout', {
          房号: '805', 日期: '2034-09-06', 上月水底: 10, 上月电底: 100, 退房水底: 12, 退房电底: 120,
          退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: false, 欠款对冲: 0,
        });
        const row805 = (await req('GET', '/api/bills?month=2034-09')).json.find(x => x.房号 === '805');
        assert.strictEqual(row805.状态, '已退房');
        assert.strictEqual(row805.应付租金, 0, 'LA-13: 退房月仅走退房结算单时月租表不应虚列整月应付租金');
        assert.strictEqual(运行影子审计((await req('GET', '/api/all')).json).ok, true);

        // 4. 前端核心修复 VM 断言（LA-02 / LA-03 / LA-09 / R-03）
        const vm = require('vm');
        const els = {};
        const mkEl = (val = '', ds = {}) => ({ value: val, dataset: ds, style: {}, classList: { toggle: () => {} } });
        const sb2 = {
          console, Math, Date, Number, String, Array, Object, Set, Map, JSON, RegExp, Error, Promise, URLSearchParams, Intl,
          全局: { settings: { 水价: 5, 电价: 1, 默认管理费: 20, 当前月份: '2034-09' } },
          当前编辑房间id: 1, 待传附件: [], 已有附件: [], 房间模式: '普通',
          setTimeout: () => {}, clearTimeout: () => {},
          localStorage: { getItem: () => null, setItem: () => {} },
          sessionStorage: { getItem: () => null, setItem: () => {} },
          location: { replace: () => {}, reload: () => {}, hash: '' },
          document: {
            documentElement: { setAttribute: () => {} },
            body: { classList: { toggle: () => {}, add: () => {}, remove: () => {} } },
            getElementById: id => els[id] || null,
            querySelectorAll: () => [],
            querySelector: () => null,
            addEventListener: () => {},
          },
          window: {},
        };
        sb2.window = sb2;
        vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'core.js'), 'utf8'), sb2);
        vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'bills.js'), 'utf8'), sb2);
        vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rooms.js'), 'utf8'), sb2);

        assert.ok(!sb2.状态徽章('<img src=x onerror=1>').includes('<img'), 'R-03: 状态徽章必须转义未知状态');
        const prepSplit = sb2.预缴展示拆分({ 房租: 3000, 管理费: 60, 预缴: 3060, 预缴余额房租: 3500, 预缴余额管理费: 100, 当月预缴房租: 3000, 当月预缴管理费: 60 });
        assert.strictEqual(prepSplit.房租显, 0);
        assert.strictEqual(prepSplit.管理显, 0);
        assert.strictEqual(prepSplit.预缴款, 3060, 'LA-03: 预缴展示拆分必须封顶为当月续交预缴额');

        const html0 = sb2.房间表单HTML({ 房号: '806', 月租金: 1000, 管理费: 20, 押金: 500, 房卡押金: 0, 待补押金: 0, 待补房卡押金: 50 }, true);
        assert.ok(html0.includes('id="f待补押金" step="0.01" value="0"'), 'LA-02: 待补押金为 0 时表单必须回显 0 而非空串');
        Object.assign(els, {
          f押金模式: mkEl('暂未交', { keepNoEntry: '0' }),
          f月租: mkEl('1000'), f管理费: mkEl('20'), f押金: mkEl('500'), f房卡押金: mkEl('0'),
          f待补押金: mkEl('0'), f待补房卡押金: mkEl('50'),
          f水单价: mkEl(''), f电单价: mkEl(''), f水底: mkEl('0'), f电底: mkEl('0'),
          f租客: mkEl('测试', {}), f电话: mkEl(''), f身份证: mkEl(''), f入住: mkEl('2034-09-01'), f到期: mkEl(''), f备注: mkEl(''),
        });
        const collected = sb2.收集房间数据();
        assert.strictEqual(collected.待补押金, 0, 'LA-02: 收集房间数据必须保留待补押金 0');
        assert.strictEqual(collected.押金不计入入住月, false, 'LA-09: 已交押金>0 时不得设 押金不计入入住月: true');
      });
    } finally {
      await new Promise(resolve => mockAiServer.close(resolve));
    }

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
