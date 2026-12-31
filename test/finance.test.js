// 租房管家 —— 核心财务与安全回归测试（零外部依赖，完全隔离临时数据目录）
// 用法：node test/finance.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const { spawn } = require('child_process');

let PORT = 0;
let BASE = '';
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tianhui-test-'));

function 找空闲端口() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
    srv.on('error', reject);
  });
}

function 北京日期() {
  const b = new Date(Date.now() + 8 * 3600 * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${b.getUTCFullYear()}-${p(b.getUTCMonth() + 1)}-${p(b.getUTCDate())}`;
}

function 准备隔离数据() {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync('testpass123', salt, 64).toString('hex');
  fs.writeFileSync(
    path.join(TMP_DIR, '登录凭据.json'),
    JSON.stringify({ 用户名: 'admin', 盐: salt, 哈希: hash }, null, 2),
    'utf8'
  );
  // 预置 32 份旧的每日备份 + 1 份手动备份，测试 30 天滚动清理与手动文件保护
  const dailyDir = path.join(TMP_DIR, '备份', 'daily');
  fs.mkdirSync(dailyDir, { recursive: true });
  for (let i = 1; i <= 32; i++) {
    const day = String(i).padStart(2, '0');
    const name = i <= 28 ? `2025-01-${day}.json` : `2025-02-${String(i - 28).padStart(2, '0')}.json`;
    fs.writeFileSync(path.join(dailyDir, name), '{"dummy":true}', 'utf8');
  }
  fs.writeFileSync(path.join(dailyDir, 'manual-keep.json'), '{"manual":true}', 'utf8');
}

async function 等待就绪(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/login`, { redirect: 'manual' });
      if (r.status === 200) return;
    } catch (e) {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('测试服务启动超时');
}

let cookie = '';
async function req(method, url, body, useCookie = true) {
  const headers = {};
  if (useCookie && cookie) headers['Cookie'] = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${BASE}${url}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const setCookie = r.headers.get('set-cookie');
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) {}
  return { status: r.status, json, text, setCookie, headers: r.headers };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

async function main() {
  PORT = await 找空闲端口();
  BASE = `http://127.0.0.1:${PORT}`;
  准备隔离数据();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP_DIR, BACKUP_KEY: 'test-backup-key-123456' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const 清理子进程 = () => {
    try { if (!child.killed) child.kill('SIGTERM'); } catch (e) {}
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch (e) {}
  };
  process.once('SIGTERM', () => { 清理子进程(); process.exit(143); });
  process.once('SIGINT', () => { 清理子进程(); process.exit(130); });
  process.once('exit', 清理子进程);

  let stderrBuf = '';
  child.stderr.on('data', d => { stderrBuf += d.toString(); });

  try {
    await 等待就绪();
    console.log('开始执行租房管家核心财务与安全回归测试...\n');

    await test('1. 鉴权拦截：未登录访问 API 返回 401，访问首页 302 跳转 /login，登录页和样式表公开 200', async () => {
      const apiRes = await req('GET', '/api/all', undefined, false);
      assert.strictEqual(apiRes.status, 401);
      const homeRes = await req('GET', '/', undefined, false);
      assert.strictEqual(homeRes.status, 302);
      assert.strictEqual(homeRes.headers.get('location'), '/login');
      const loginRes = await req('GET', '/login', undefined, false);
      assert.strictEqual(loginRes.status, 200);
      const cssRes = await req('GET', '/style.css', undefined, false);
      assert.strictEqual(cssRes.status, 200);
      const siteRes = await req('GET', '/api/site-info', undefined, false);
      assert.strictEqual(siteRes.status, 200);
      assert.deepStrictEqual(Object.keys(siteRes.json).sort(), ['ICP备案', 'turnstileSiteKey', '公安备案', '外观']);
    });

    await test('2. 登录校验：错误密码返回 401，正确密码返回 200 且签发 HttpOnly Cookie', async () => {
      const bad = await req('POST', '/api/login', { 用户名: 'admin', 密码: 'wrong' }, false);
      assert.strictEqual(bad.status, 401);
      const ok = await req('POST', '/api/login', { 用户名: 'admin', 密码: 'testpass123' }, false);
      assert.strictEqual(ok.status, 200);
      assert.ok(ok.setCookie && ok.setCookie.includes('th_session=') && ok.setCookie.includes('HttpOnly'));
      cookie = ok.setCookie.split(';')[0];
    });

    await test('3. 房源创建、月租入住、新收押金与水电跨月滚动计费', async () => {
      // 设当前月份为 2026-09，水价 5、电价 1.3
      const s0 = await req('POST', '/api/settings', { 当前月份: '2026-09', 水价: 5, 电价: 1.3 });
      assert.strictEqual(s0.status, 200);

      for (const [房号, 房型] of [['201', '月租'], ['202', '月租'], ['801', '日租']]) {
        const h = await req('POST', '/api/houses', { 房号, 房型 });
        assert.strictEqual(h.status, 200);
      }

      // 201 入住（2026-09-10）
      const r201 = await req('POST', '/api/rooms', {
        房号: '201', 租客姓名: '张三', 电话: '13800000001',
        月租金: 1000, 管理费: 30, 押金: 1000, 房卡押金: 50,
        水表底度: 100, 电表底度: 200, 入住日: '2026-09-10',
      });
      assert.strictEqual(r201.status, 200);

      // 2026-09 当月新租：新收押金 = 1050
      const bills09 = await req('GET', '/api/bills?month=2026-09&房号=201');
      assert.strictEqual(bills09.status, 200);
      assert.strictEqual(bills09.json.length, 1);
      assert.strictEqual(bills09.json[0].新收押金, 1050);

      // 切到 2026-10，录 201 抄表（水 112 -> 12方*5=60，电 250 -> 50度*1.3=65）
      await req('POST', '/api/settings', { 当前月份: '2026-10' });
      const m201 = await req('POST', '/api/meters', { 房号: '201', 水表: 112, 电表: 250, 日期: '2026-10-10' });
      assert.strictEqual(m201.status, 200);

      const bills10 = await req('GET', '/api/bills?month=2026-10&房号=201');
      const b = bills10.json[0];
      assert.strictEqual(b.用水量, 12);
      assert.strictEqual(b.水费, 60);
      assert.strictEqual(b.用电量, 50);
      assert.strictEqual(b.电费, 65);
      assert.strictEqual(b.新收押金, 0); // 跨月押金归 0
      assert.strictEqual(b.应付租金, 1155); // 1000 + 30 + 60 + 65
    });

    await test('4. 预缴余额池：房租与管理费各自逐月抵扣，到期自动恢复', async () => {
      // 202 入住（2026-10-05，月租 800，管理费 20）
      const r202 = await req('POST', '/api/rooms', {
        房号: '202', 租客姓名: '李四', 月租金: 800, 管理费: 20, 押金: 800,
        水表底度: 10, 电表底度: 20, 入住日: '2026-10-05',
      });
      assert.strictEqual(r202.status, 200);

      // 2026-10 预缴房租 2400（抵 10/11/12 三月）+ 管理费 40（抵 10/11 两月）
      const p1 = await req('POST', '/api/prepay', { 房号: '202', 月份: '2026-10', 类型: '房租', 金额: 2400 });
      assert.strictEqual(p1.status, 200);
      const p2 = await req('POST', '/api/prepay', { 房号: '202', 月份: '2026-10', 类型: '管理费', 金额: 40 });
      assert.strictEqual(p2.status, 200);

      // 2026-10 抄表：当月新租水电不结算（水电记 0，下期从入住底度合并结算），押金 800 计入入住月应付
      await req('POST', '/api/meters', { 房号: '202', 水表: 14, 电表: 30, 日期: '2026-10-05' });
      const b10 = (await req('GET', '/api/bills?month=2026-10&房号=202')).json[0];
      assert.strictEqual(b10.水费, 0);
      assert.strictEqual(b10.电费, 0);
      assert.strictEqual(b10.押金应付, 800);
      assert.strictEqual(b10.应付租金, 800); // 房租与管理费已由预缴抵扣，入住月水电记 0，仅含押金应付 800
      assert.strictEqual(b10.预缴, 2440);
      assert.strictEqual(b10.预缴余额房租, 1600);
      assert.strictEqual(b10.预缴余额管理费, 20);

      // 2026-12（第 3 个月）：房租仍抵 0（房租已预缴=true），管理费余额耗尽恢复应收 20；水电从入住底度 10/20 结算(20+13=33)
      await req('POST', '/api/meters', { 房号: '202', 水表: 14, 电表: 30, 日期: '2026-12-05' });
      const b12 = (await req('GET', '/api/bills?month=2026-12&房号=202')).json[0];
      assert.strictEqual(b12.房租, 0);
      assert.strictEqual(b12.房租已预缴, true);
      assert.strictEqual(b12.管理费, 20);
      assert.strictEqual(b12.管理费已预缴, false);
      assert.strictEqual(b12.水费, 20);
      assert.strictEqual(b12.电费, 13);

      // 2027-01（第 4 个月）：房租和管理费全部恢复应收
      await req('POST', '/api/meters', { 房号: '202', 水表: 14, 电表: 30, 日期: '2027-01-05' });
      const b01 = (await req('GET', '/api/bills?month=2027-01&房号=202')).json[0];
      assert.strictEqual(b01.房租, 800);
      assert.strictEqual(b01.管理费, 20);
    });

    await test('5. 部分核收、追缴累加、欠费滚存跨月结转、发送快照与撤销', async () => {
      // 201 在 2026-10 应付 1155：先发送定格
      const sent = await req('POST', '/api/bills/sent', { 房号: '201', 月份: '2026-10' });
      assert.strictEqual(sent.status, 200);
      assert.strictEqual(sent.json.已发送, true);

      // 部分实收 500 + 追缴 155 -> 欠费 500
      await req('POST', '/api/bills/collect', { 房号: '201', 月份: '2026-10', 实收: 500, 强制: false });
      const arr = await req('POST', '/api/bills/arrears', { 房号: '201', 月份: '2026-10', 金额: 155 });
      assert.strictEqual(arr.status, 200);
      assert.strictEqual(arr.json.补缴, 155);

      const b10BeforeCarry = (await req('GET', '/api/bills?month=2026-10&房号=201')).json[0];
      assert.strictEqual(b10BeforeCarry.欠款, 500);

      // 欠费滚存 -> 转下月 500，下月（2026-11）结转 500
      const carry = await req('POST', '/api/bills/carry', { 房号: '201', 月份: '2026-10' });
      assert.strictEqual(carry.status, 200);
      assert.strictEqual(carry.json.结转金额, 500);
      assert.strictEqual(carry.json.下月, '2026-11');

      const b11 = (await req('GET', '/api/bills?month=2026-11&房号=201')).json[0];
      assert.strictEqual(b11.结转, 500);

      // 回归验证：2026-11 抄表前追缴 500 冲清结转，随后抄表时不得重复扣减早补结转
      await req('POST', '/api/bills/arrears', { 房号: '201', 月份: '2026-11', 金额: 500, 日期: '2026-11-02' });
      await req('POST', '/api/meters', { 房号: '201', 水表: 112, 电表: 250, 日期: '2026-11-10' });
      const b11After = (await req('GET', '/api/bills?month=2026-11&房号=201')).json[0];
      assert.strictEqual(b11After.早补结转, 500);
      assert.strictEqual(b11After.结转未付, 0);
      assert.strictEqual(b11After.本月可用, 0); // 早补 500 正好冲抵结转 500，本月可用应为 0 而非 -500
      assert.strictEqual(b11After.本月欠款, 1030); // 仅欠本月房租 1000 + 管理费 30

      // 撤销发送
      const unsent = await req('POST', '/api/bills/unsent', { 房号: '201', 月份: '2026-10' });
      assert.strictEqual(unsent.status, 200);
      assert.strictEqual(unsent.json.已发送, false);
    });

    await test('6. 切月固化与锁定拦截：有未处理欠款阻止切月；结清后锁定月拒绝写入，解锁后恢复', async () => {
      // 给 202 在 2026-10 记一笔未收的房间损耗 33（未核收），settle 必须被 400 拦住
      await req('POST', '/api/bills/collect', { 房号: '202', 月份: '2026-10', 房间损耗: 33, 实收: 0, 强制: false });
      const blocked = await req('POST', '/api/settle', { 月份: '2026-10' });
      assert.strictEqual(blocked.status, 400);

      // 将 202 在 2026-10 核收，再次 settle 应成功
      await req('POST', '/api/bills/collect', { 房号: '202', 月份: '2026-10', 实收: 33, 强制: true });
      const settled = await req('POST', '/api/settle', { 月份: '2026-10' });
      assert.strictEqual(settled.status, 200);

      // 锁定后，向 2026-10 写入抄表/核收/追缴/预缴/支出均返回 400
      const mLocked = await req('POST', '/api/meters', { 房号: '201', 水表: 120, 电表: 260, 日期: '2026-10-15' });
      assert.strictEqual(mLocked.status, 400);
      const cLocked = await req('POST', '/api/bills/collect', { 房号: '201', 月份: '2026-10', 实收: 600 });
      assert.strictEqual(cLocked.status, 400);
      const pLocked = await req('POST', '/api/prepay', { 房号: '202', 月份: '2026-10', 类型: '房租', 金额: 800 });
      assert.strictEqual(pLocked.status, 400);

      // 解锁 2026-10 后恢复可写
      const unlocked = await req('POST', '/api/unlock', { 月份: '2026-10' });
      assert.strictEqual(unlocked.status, 200);
      assert.strictEqual(unlocked.json.已解锁, true);
      const cAfter = await req('POST', '/api/bills/collect', { 房号: '202', 月份: '2026-10', 实收: 33, 强制: true });
      assert.strictEqual(cAfter.status, 200);
    });

    await test('7. 退房与撤销退房：实退 > 0 自动写支出流水并支持撤销；实退 <= 0 绝不写支出流水', async () => {
      const today = 北京日期();
      // 201 退房：押金 1000 + 房卡 50 - 水(10*5=50) - 电(20*1.3=26) - 卫生 50 = 924
      const co1 = await req('POST', '/api/checkout', {
        房号: '201', 日期: today,
        上月水底: 112, 退房水底: 122, 上月电底: 250, 退房电底: 270,
        退房卫生费: 50, 房间损耗: 0, 退押金: true, 退房卡押金: true,
      });
      assert.strictEqual(co1.status, 200);
      assert.strictEqual(co1.json.退入金额, 924);
      assert.ok(co1.json.流水id, '实退 > 0 必须生成支出流水');

      const todayMonth = today.slice(0, 7);
      const txAfterCo1 = (await req('GET', `/api/transactions?month=${todayMonth}`)).json;
      assert.ok(txAfterCo1.some(t => t.id === co1.json.流水id && t.金额 === 924));
      assert.ok(((await req('GET', '/api/all')).json.settings.空置脏房 || []).includes('201'), '退房后应自动标记为空置脏房');

      // 撤销退房：房间恢复、退房记录删除、对应支出流水同步删除
      const undo = await req('POST', `/api/checkouts/undo/${co1.json.id}`);
      assert.strictEqual(undo.status, 200);
      const roomsAfterUndo = (await req('GET', '/api/rooms')).json;
      assert.ok(roomsAfterUndo.some(r => r.房号 === '201'));
      assert.ok(!((await req('GET', '/api/all')).json.settings.空置脏房 || []).includes('201'), '撤销退房后必须清除空置脏房标记');
      const txAfterUndo = (await req('GET', `/api/transactions?month=${todayMonth}`)).json;
      assert.ok(!txAfterUndo.some(t => t.id === co1.json.流水id), '撤销退房必须删除对应支出流水');

      // 再次退房但扣款大于押金（实退 = 1050 - 1200 = -150 <= 0）
      const co2 = await req('POST', '/api/checkout', {
        房号: '201', 日期: today,
        上月水底: 112, 退房水底: 112, 上月电底: 250, 退房电底: 250,
        退房卫生费: 200, 房间损耗: 1000, 退押金: true, 退房卡押金: true,
      });
      assert.strictEqual(co2.status, 200);
      assert.strictEqual(co2.json.退入金额, -150);
      assert.strictEqual(co2.json.流水id, undefined, '实退 <= 0 绝不能写入支出流水');
    });

    await test('8. 日租状态机：入住入账 -> 续住同步改账 -> 退房变脏房不动账 -> 清洁变空闲 -> 撤销入住删账', async () => {
      const ci = await req('POST', '/api/roomstatus/checkin', {
        房号: '801', 入住日: '2026-10-12', 天数: 2, 金额: 200, 客人: '王五',
      });
      assert.strictEqual(ci.status, 200);
      assert.strictEqual(ci.json.房态.状态, '在住');
      assert.strictEqual(ci.json.账单.金额, 200);

      // 续住/改价：3 天 300 元，必须原地改同一条 daily
      const ext = await req('POST', '/api/roomstatus/extend', {
        房号: '801', 天数: 3, 金额: 300, 客人: '王五',
      });
      assert.strictEqual(ext.status, 200);
      assert.strictEqual(ext.json.账单.id, ci.json.账单.id);
      assert.strictEqual(ext.json.账单.金额, 300);

      // 退房变脏房，不动账
      const co = await req('POST', '/api/roomstatus/checkout', { 房号: '801' });
      assert.strictEqual(co.status, 200);
      assert.strictEqual(co.json.房态.状态, '脏房');
      const dailyList1 = (await req('GET', '/api/daily')).json;
      assert.strictEqual(dailyList1.filter(d => d.房号 === '801').length, 1);
      assert.strictEqual(dailyList1.find(d => d.房号 === '801').金额, 300);

      // 清洁变空闲
      const cl = await req('POST', '/api/roomstatus/clean', { 房号: '801' });
      assert.strictEqual(cl.status, 200);

      // 再入住后撤销入住：房态归空闲且新账单被删
      const ci2 = await req('POST', '/api/roomstatus/checkin', {
        房号: '801', 入住日: '2026-10-15', 天数: 1, 金额: 120, 客人: '赵六',
      });
      assert.strictEqual(ci2.status, 200);
      const undoCi = await req('POST', '/api/roomstatus/undo-checkin', { 房号: '801' });
      assert.strictEqual(undoCi.status, 200);
      assert.strictEqual(undoCi.json.删除账单, true);
      const dailyList2 = (await req('GET', '/api/daily')).json;
      assert.strictEqual(dailyList2.filter(d => d.房号 === '801').length, 1);
    });

    await test('9. 每日自动滚动备份：加密存储、自动清理至近 7 天、保留手动备份文件及导出解密校验', async () => {
      const dailyDir = path.join(TMP_DIR, '备份', 'daily');
      const allFiles = fs.readdirSync(dailyDir);
      const todayPrefix = `${北京日期()}_`;
      const todayName = allFiles.find(f => f.startsWith(todayPrefix) && /^\d{4}-\d{2}-\d{2}_\d{4}\.json$/.test(f));
      assert.ok(todayName, `应已生成形如 YYYY-MM-DD_HHmm.json 的当日自动备份文件，实际: ${allFiles.join(', ')}`);

      const encPkg = JSON.parse(fs.readFileSync(path.join(dailyDir, todayName), 'utf8'));
      assert.strictEqual(encPkg.类型, '租房管家加密备份');
      assert.strictEqual(encPkg.算法, 'scrypt-aes-256-gcm');
      const key = crypto.scryptSync('test-backup-key-123456', Buffer.from(encPkg.salt, 'hex'), 32);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(encPkg.iv, 'hex'));
      decipher.setAuthTag(Buffer.from(encPkg.tag, 'hex'));
      const parsed = JSON.parse(Buffer.concat([decipher.update(Buffer.from(encPkg.data, 'base64')), decipher.final()]).toString('utf8'));
      assert.strictEqual(parsed.类型, '租房管家完整备份');
      assert.ok(parsed.数据 && Array.isArray(parsed.数据.rooms));
      assert.ok(parsed.登录凭据 && parsed.登录凭据.用户名 === 'admin');
      assert.ok(Array.isArray(parsed.客人档案));

      const autoFiles = allFiles.filter(f => /^\d{4}-\d{2}-\d{2}(_\d{4})?\.json$/.test(f));
      assert.strictEqual(autoFiles.length, 7, `自动备份应滚动保留 7 份，实际 ${autoFiles.length}`);
      assert.ok(allFiles.includes('manual-keep.json'), '不得误删用户手动放入的备份文件');

      // 验证 POST /api/export 弱口令拦截、12位口令加密导出及错口令导入拦截
      const weakExp = await req('POST', '/api/export', { 口令: '123456' });
      assert.strictEqual(weakExp.status, 400);
      const okExp = await req('POST', '/api/export', { 口令: 'StrongPass123456' });
      assert.strictEqual(okExp.status, 200);
      assert.strictEqual(okExp.json.类型, '租房管家加密备份');
      const badImp = await req('POST', '/api/import', { 备份: okExp.json, 口令: 'WrongPass123456' });
      assert.strictEqual(badImp.status, 400);
      const okImp = await req('POST', '/api/import', { 备份: okExp.json, 口令: 'StrongPass123456' });
      assert.strictEqual(okImp.status, 200);
      assert.strictEqual(okImp.json.完整, true);

      // 验证内存备份密钥解锁接口
      const badUnlock = await req('POST', '/api/backup/unlock', { 密钥: 'short' });
      assert.strictEqual(badUnlock.status, 400);
      const okUnlock = await req('POST', '/api/backup/unlock', { 密钥: 'test-backup-key-123456' });
      assert.strictEqual(okUnlock.status, 200);
      assert.strictEqual(okUnlock.json.自动备份已启用, true);
    });

    await test('10. 修改密码：旧会话 Cookie 立即失效，新密码可正常登录', async () => {
      const ch = await req('POST', '/api/password', {
        当前密码: 'testpass123', 用户名: 'admin', 新密码: 'newpass456', 确认密码: 'newpass456',
      });
      assert.strictEqual(ch.status, 200);

      // 旧 Cookie 必须立即失效
      const oldCheck = await req('GET', '/api/all');
      assert.strictEqual(oldCheck.status, 401);

      // 新密码可重新登录
      const relogin = await req('POST', '/api/login', { 用户名: 'admin', 密码: 'newpass456' }, false);
      assert.strictEqual(relogin.status, 200);
      cookie = relogin.setCookie.split(';')[0];
    });

    await test('11. 前端模块化静态资源：首页版本号注入正常，分级缓存、Gzip 压缩与 PWA 清单均正常', async () => {
      const home = await req('GET', '/');
      assert.strictEqual(home.status, 200);
      assert.ok(!home.text.includes('__版本__'), '首页版本号占位符必须已被替换');
      const scripts = [...home.text.matchAll(/<script\s+src="([^"]+)"/g)].map(m => m[1]);
      assert.ok(scripts.length >= 10, `应加载全部前端模块脚本，实际 ${scripts.length}`);
      for (const s of scripts) {
        const res = await req('GET', '/' + s);
        assert.strictEqual(res.status, 200, `脚本加载失败: ${s}`);
        const cc = res.headers.get('cache-control') || '';
        if (/[?&]v=[0-9a-f]{6,40}$/i.test(s)) {
          assert.ok(cc.includes('max-age='), `带提交哈希的脚本应启用强缓存: ${s}, 实际 ${cc}`);
        } else {
          assert.ok(cc.includes('no-cache'), `未带提交哈希的脚本缺少禁缓存头: ${s}, 实际 ${cc}`);
        }
      }
      const bare = await req('GET', '/js/core.js');
      assert.strictEqual(bare.status, 200);
      assert.ok((bare.headers.get('cache-control') || '').includes('no-cache'), '无 ?v= 裸请求应保持 no-cache');
      const manifestRes = await req('GET', '/manifest.json');
      assert.strictEqual(manifestRes.status, 200);
      const iconRes = await req('GET', '/icon.svg');
      assert.strictEqual(iconRes.status, 200);
    });

    await test('12. 前端模块静态完整性：所有脚本联合加载无重名冲突且内联事件函数均已定义', async () => {
      const vm = require('vm');
      const jsDir = path.join(__dirname, '..', 'public', 'js');
      const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const order = [...html.matchAll(/<script\s+src="js\/([^"?]+)/g)].map(m => m[1]);
      const noop = () => {};
      const el = () => ({ style: {}, classList: { toggle: noop, add: noop, remove: noop }, dataset: {}, addEventListener: noop, querySelectorAll: () => [], querySelector: () => null, innerHTML: '', textContent: '' });
      const sandbox = {
        console, Math, Date, Number, String, Array, Object, Set, Map, JSON, RegExp, Error, Promise, URLSearchParams, Intl,
        setTimeout: noop, clearTimeout: noop, setInterval: noop, clearInterval: noop, requestAnimationFrame: noop,
        fetch: async (url) => ({ ok: true, status: 200, json: async () => (url === '/api/all' ? { settings: { 当前月份: '2026-03' }, 房源: [], rooms: [], meters: [], bills: [], daily: [], transactions: [], 退房记录: [], 历史总账单: [], 预缴记录: [], 月度快照: [], 备忘录: [], 日租房态: [] } : (String(url).includes('/api/summary') ? { 数据不齐: [], 欠费: [], 月租已收: 0, 日租已收: 0, 支出: 0, 工资: 0, 合计: 0 } : [])) }),
        localStorage: { getItem: () => null, setItem: noop },
        sessionStorage: { getItem: () => null, setItem: noop },
        location: { replace: noop, reload: noop, hash: '' },
        document: {
          documentElement: { setAttribute: noop },
          body: { classList: { toggle: noop, add: noop, remove: noop }, insertAdjacentHTML: noop },
          getElementById: () => el(), querySelectorAll: () => [], querySelector: () => null, addEventListener: noop
        },
        window: {}
      };
      sandbox.window = sandbox;
      for (const f of order) {
        vm.runInNewContext(fs.readFileSync(path.join(jsDir, f), 'utf8'), sandbox, { filename: f });
      }

      const allJs = fs.readdirSync(jsDir).filter(f => f.endsWith('.js'))
        .map(f => fs.readFileSync(path.join(jsDir, f), 'utf8')).join('\n');
      const defs = new Set();
      for (const m of allJs.matchAll(/(?:^|\n)(?:async\s+)?function\s+([\w\u4e00-\u9fa5$]+)\s*\(/g)) defs.add(m[1]);
      for (const m of allJs.matchAll(/window\.([\w\u4e00-\u9fa5$]+)\s*=/g)) defs.add(m[1]);
      const builtins = new Set(['if', 'setTimeout', 'clearTimeout', 'document', 'location', 'window', 'this', 'event', 'Number', 'String', 'Math', 'Array', 'Date', 'JSON', 'console', 'navigator', 'fetch']);
      const missing = new Set();
      for (const m of allJs.matchAll(/on(?:click|change|input|keydown)="([^"]+)"/g)) {
        for (const call of m[1].matchAll(/(?<![.\w\u4e00-\u9fa5$])([\w\u4e00-\u9fa5$]+)\s*\(/g)) {
          const name = call[1];
          if (!builtins.has(name) && !defs.has(name)) missing.add(name);
        }
      }
      assert.deepStrictEqual([...missing], [], `发现未定义的内联事件处理函数: ${[...missing].join(', ')}`);

      // 实际执行渲染总览()，防止模块内局部作用域 ReferenceError 等运行时空白故障
      sandbox.fetch = async (url) => ({
        ok: true, status: 200,
        json: async () => {
          const u = String(url);
          if (u.includes('/api/summary')) return { 数据不齐: [], 欠费: [], 空置: [{ 房号: '402', 脏: true }], 月租已收: 1100, 日租已收: 200, 支出: 500, 工资: 400, 合计: 400 };
          if (u.includes('/api/bills')) return [
            { 房号: '201', 状态: '已核收', 可计算: true, 房租: 1000, 管理费: 50, 水费: 20, 电费: 30, 应付租金: 1100, 实收: 1100, 交租日期: '2026-03-02' },
            { 房号: '202', 状态: '待抄表', 可计算: false, 房租: 1100, 管理费: 50, 交租日期: '2026-03-25' },
            { 房号: '305', 状态: '欠款', 可计算: false, 房租: 1200, 管理费: 50, 欠款: 500, 结转: 500, 交租日期: '2026-03-05' },
            { 房号: '701', 状态: '未交', 可计算: true, 待发送: true, 房租: 1000, 管理费: 50, 应付租金: 1050, 交租日期: '2026-03-04' }
          ];
          if (u.includes('/api/roomstatus')) return { 房间: [{ 房号: '803', 状态: '脏房', 退房时间: '2026-03-08 12:00' }, { 房号: '808', 状态: '在住', 客人: '客甲', 今日到期: true, 天数: 2, 金额: 200 }] };
          if (u.includes('/api/history')) return [{ 月份: '2026-02', 月租总收: 2000, 日租总收: 300, 支出原始: 400, 工资: 400 }];
          return {
            settings: { 当前月份: '2026-03' },
            房源: [
              { 房号: '201', 房型: '月租' }, { 房号: '202', 房型: '月租' },
              { 房号: '305', 房型: '月租' }, { 房号: '402', 房型: '月租' },
              { 房号: '701', 房型: '月租' }, { 房号: '803', 房型: '日租' },
              { 房号: '808', 房型: '日租' }
            ],
            rooms: [
              { 房号: '201', 租客姓名: '张三', 入住日: '2026-01-02', 月租金: 1000, 管理费: 50 },
              { 房号: '202', 租客姓名: '李四', 入住日: '2026-01-25', 月租金: 1100, 管理费: 50 },
              { 房号: '305', 租客姓名: '王五', 入住日: '2026-01-05', 月租金: 1200, 管理费: 50 },
              { 房号: '701', 租客姓名: '赵六', 入住日: '2026-01-04', 月租金: 1000, 管理费: 50 }
            ],
            daily: [{ 日期: '2026-03-02', 金额: 200 }],
            transactions: [{ 日期: '2026-03-03', 事项: '电费', 金额: 500 }],
            退房记录: [{ id: 1, 房号: '405', 租客: '前任', 日期: '2026-02-20', 退入金额: -50, 倒补已结清: false }],
            预缴记录: [], 备忘录: []
          };
        }
      });
      sandbox.__ovBox = { innerHTML: '' };
      await vm.runInNewContext('渲染总览(__ovBox)', sandbox);
      assert(sandbox.__ovBox.innerHTML.includes('实时房态'), '总览渲染缺少实时房态');
      assert(sandbox.__ovBox.innerHTML.includes('待办提醒'), '总览渲染缺少待办提醒');
      assert(sandbox.__ovBox.innerHTML.includes('财务简报'), '总览渲染缺少财务简报');
      assert(sandbox.__ovBox.innerHTML.includes('月租清洁'), '总览渲染缺少月租清洁');
      assert(sandbox.__ovBox.innerHTML.includes('脏房'), '总览渲染缺少脏房标注');
      assert(!sandbox.__ovBox.innerHTML.includes('月租空房 · 待搞卫生'), '月租清洁未精简为脏房');
      assert(!sandbox.__ovBox.innerHTML.includes('4号 · 赵六'), '待办提醒行仍含租客姓名');
      assert(sandbox.__ovBox.innerHTML.includes('收支统计'), '总览渲染缺少圆环收支统计');
      assert(sandbox.__ovBox.innerHTML.includes('本月收租进度'), '总览渲染缺少本月收租进度');
    });

    await test('13. 日租预订状态机：免填电话 -> 冲突拦截 -> 修改与换房 -> 确认 -> 转入住后锁改', async () => {
      await req('POST', '/api/houses', { 房号: '802', 房型: '日租' });
      const bkList0 = await req('GET', '/api/bookings');
      const today = bkList0.json.今日;
      const b1 = await req('POST', '/api/bookings', {
        房号: '801', 客户: '预订客甲', 电话: '13800001111', 渠道: '微信', 人数: 2,
        入住日: today, 天数: 2, 金额: 320, 定金: 100, 备注: '测试预订'
      });
      assert.strictEqual(b1.status, 200);
      assert.strictEqual(b1.json.记录.状态, 'pending');

      // 免填联系电话也应成功登记预订
      const bNoPhone = await req('POST', '/api/bookings', {
        房号: '802', 客户: '无号散客', 电话: '', 渠道: '到店', 人数: 1,
        入住日: today, 天数: 1, 金额: 160
      });
      assert.strictEqual(bNoPhone.status, 200);
      assert.strictEqual(bNoPhone.json.记录.电话, '');

      // 修改预订：改天数不自撞冲突；换房到已占用的 801 应拦截 400
      const selfEdit = await req('PUT', `/api/bookings/${bNoPhone.json.记录.id}`, {
        房号: '802', 天数: 2, 金额: 300, 渠道: '携程', 备注: '已改期'
      });
      assert.strictEqual(selfEdit.status, 200);
      assert.strictEqual(selfEdit.json.记录.金额, 300);
      assert.strictEqual(selfEdit.json.记录.渠道, '携程');
      assert.strictEqual(selfEdit.json.记录.备注, '已改期');

      const moveConflict = await req('PUT', `/api/bookings/${bNoPhone.json.记录.id}`, {
        房号: '801', 入住日: today, 天数: 2
      });
      assert.strictEqual(moveConflict.status, 400);

      // 801 换房到空闲的 802（先错开日期）后再换回 801，验证换房落库
      const nextWeek = new Date(new Date(today + 'T00:00:00Z').getTime() + 7 * 86400000).toISOString().slice(0, 10);
      const swapOk = await req('PUT', `/api/bookings/${bNoPhone.json.记录.id}`, {
        房号: '801', 入住日: nextWeek, 天数: 3, 金额: 480
      });
      assert.strictEqual(swapOk.status, 200);
      assert.strictEqual(swapOk.json.记录.房号, '801');
      assert.strictEqual(swapOk.json.记录.入住日, nextWeek);
      assert.strictEqual(swapOk.json.记录.金额, 480);

      // 同房同区间应触发冲突拦截 400
      const dup = await req('POST', '/api/bookings', {
        房号: '801', 客户: '冲突客', 电话: '13900002222',
        入住日: today, 天数: 2, 金额: 180
      });
      assert.strictEqual(dup.status, 400);

      // 确认预订
      const cfm = await req('PUT', `/api/bookings/${b1.json.记录.id}`, { 状态: 'confirmed' });
      assert.strictEqual(cfm.status, 200);
      assert.strictEqual(cfm.json.记录.状态, 'confirmed');

      // 预订转入住：房态转在住 + daily 入账 + 预订状态变为 checkedin
      const ci = await req('POST', '/api/roomstatus/checkin', {
        房号: '801', 入住日: today, 天数: 2, 金额: 320,
        客人们: [{ 姓名: '预订客甲', 电话: '13800001111' }],
        预订id: b1.json.记录.id
      });
      assert.strictEqual(ci.status, 200);
      assert.strictEqual(ci.json.已入账, true);

      const list = await req('GET', '/api/bookings');
      const hit = list.json.列表.find(x => x.id === b1.json.记录.id);
      assert.strictEqual(hit.状态, 'checkedin');

      // 已入住的预订不允许再修改房号/日期等核心住宿信息
      const lockEdit = await req('PUT', `/api/bookings/${b1.json.记录.id}`, { 房号: '802' });
      assert.strictEqual(lockEdit.status, 400);

      // 还原：撤销入住 + 删除测试预订
      await req('POST', '/api/roomstatus/undo-checkin', { 房号: '801' });
      const del = await req('DELETE', `/api/bookings/${b1.json.记录.id}`);
      assert.strictEqual(del.status, 200);
      const del2 = await req('DELETE', `/api/bookings/${bNoPhone.json.记录.id}`);
      assert.strictEqual(del2.status, 200);
    });

    await test('14. Turnstile Secret 脱敏、按需读取与操作审计日志', async () => {
      const saved = await req('POST', '/api/settings', {
        TurnstileSiteKey: '0x4AAAAAAATestSite',
        TurnstileSecretKey: '0x4AAAAAAATestSecret'
      });
      assert.strictEqual(saved.status, 200);
      assert.strictEqual(saved.json.TurnstileSecretKey, undefined);
      assert.strictEqual(saved.json.TurnstileSecret已配置, true);
      assert.strictEqual(saved.json.TurnstileSecret来源, 'settings');

      const all = await req('GET', '/api/all');
      assert.strictEqual(all.status, 200);
      assert.strictEqual(all.json.settings.TurnstileSecretKey, undefined);
      assert.strictEqual(all.json.settings.TurnstileSecret已配置, true);

      const sec = await req('GET', '/api/settings/turnstile-secret');
      assert.strictEqual(sec.status, 200);
      assert.strictEqual(sec.json.secretKey, '0x4AAAAAAATestSecret');

      const notFound = await req('GET', '/api/no-such-endpoint-for-test');
      assert.strictEqual(notFound.status, 404);
      const clientErr = await req('POST', '/api/logs/client-error', {
        来源: 'frontend-api', 路由: '/api/test', 信息: '模拟前端接口报错'
      });
      assert.strictEqual(clientErr.status, 200);

      const logs = await req('GET', '/api/logs');
      assert.strictEqual(logs.status, 200);
      assert.ok(Array.isArray(logs.json.操作日志) && logs.json.操作日志.length > 0);
      assert.ok(logs.json.操作日志.some(x => x.动作 === '修改账单'));
      assert.ok(logs.json.操作日志.some(x => x.动作 === '解锁月份'));
      assert.ok(Array.isArray(logs.json.系统错误日志) && logs.json.系统错误日志.length >= 2);
      assert.ok(logs.json.系统错误日志.some(x => x.来源 === 'api-404'));
      assert.ok(logs.json.系统错误日志.some(x => x.来源 === 'frontend-api'));
      assert.ok(logs.json.系统错误日志.some(x => x.来源 === 'login'));

      const cleared = await req('POST', '/api/logs/clear-all');
      assert.strictEqual(cleared.status, 200);
      const logsAfter = await req('GET', '/api/logs');
      assert.strictEqual(logsAfter.json.操作日志.length, 0);
      assert.strictEqual(logsAfter.json.系统错误日志.length, 0);
    });

    await test('15. 报错日志同类合并与登录失败限流保护', async () => {
      // 清空第 14 项留下的 Turnstile 测试密钥，以便直测密码错误限流
      await req('POST', '/api/settings', { TurnstileSiteKey: '', TurnstileSecretKey: '' });
      // 同类报错连续上报两次应合并为 1 条且 次数 === 2
      await req('POST', '/api/logs/client-error', { 来源: 'frontend-api', 路由: '/api/dup', 信息: '重复报错A' });
      await req('POST', '/api/logs/client-error', { 来源: 'frontend-api', 路由: '/api/dup', 信息: '重复报错A' });
      const logs = await req('GET', '/api/logs');
      const dupRows = logs.json.系统错误日志.filter(x => x.路由 === '/api/dup');
      assert.strictEqual(dupRows.length, 1);
      assert.strictEqual(dupRows[0].次数, 2);

      // 登录连续输错 5 次触发 429 限流（第 6 次）
      for (let i = 0; i < 5; i++) {
        const bad = await req('POST', '/api/login', { 用户名: 'admin', 密码: 'wrong-password-' + i }, false);
        assert.strictEqual(bad.status, 401);
      }
      const locked = await req('POST', '/api/login', { 用户名: 'admin', 密码: 'newpass456' }, false);
      assert.strictEqual(locked.status, 429);
    });

    await test('16. 换房财务结转、抄表撤销重算与预缴删除回退', async () => {
      // 准备房源 901、902；把 901 租客带预缴与押金换到 902
      const curMonth = (await req('GET', '/api/all')).json.settings.当前月份;
      await req('POST', '/api/houses', { 房号: '901', 房型: '月租' });
      await req('POST', '/api/houses', { 房号: '902', 房型: '月租' });
      const r901 = await req('POST', '/api/rooms', {
        房号: '901', 租客姓名: '周换房', 电话: '13900001111',
        月租金: 1800, 押金: 1800, 管理费: 100, 房卡押金: 50,
        水费单价: 5, 电费单价: 1, 水表底度: 10, 电表底度: 100,
        入住日: `${curMonth}-01`
      });
      assert.strictEqual(r901.status, 200);

      // 给 901 录一笔 1 个月房租预缴（1800）
      const prepayAdd = await req('POST', '/api/prepay', {
        房号: '901', 月份: curMonth, 金额: 1800, 月数: 1, 类别: '房租', 备注: '测试预缴'
      });
      assert.strictEqual(prepayAdd.status, 200);
      const prepayId = prepayAdd.json.明细[0].id;

      // 换房到 902，新水底 20、新电底 200
      const sw = await req('POST', '/api/switch', { 原房号: '901', 新房号: '902', 新水底: 20, 新电底: 200 });
      assert.strictEqual(sw.status, 200);
      assert.strictEqual(sw.json.房号, '902');
      assert.strictEqual(Number(sw.json.月租金), 1800);
      assert.strictEqual(Number(sw.json.押金), 1800);
      assert.strictEqual(Number(sw.json.管理费), 100);
      assert.strictEqual(Number(sw.json.水表底度), 20);
      assert.strictEqual(Number(sw.json.电表底度), 200);

      // 901 应进入空置，902 应继承预缴抵扣（当月新租含押金应付 1850，应付 = 管理费 100 + 押金 1850 = 1950）
      const sumAfterSw = await req('GET', `/api/summary?month=${curMonth}`);
      assert.ok(sumAfterSw.json.空置.some(v => v.房号 === '901'));
      const bills902 = (await req('GET', `/api/bills?month=${curMonth}&房号=902`)).json;
      assert.strictEqual(bills902.length, 1);
      assert.strictEqual(bills902[0].应付租金, 1950);
      assert.strictEqual(bills902[0].房租, 1800);

      // 次月录水电抄表（入住月水电不结算，次月从新底度 20/200 算：水 25-20=5t*5=25，电 250-200=50度*1=50，共 75 + 房租 1800 + 管理费 100 = 1975）
      const [cy, cm] = curMonth.split('-').map(Number);
      const nextMonth = cm === 12 ? `${cy + 1}-01` : `${cy}-${String(cm + 1).padStart(2, '0')}`;
      const mAdd = await req('POST', '/api/meters', { 房号: '902', 日期: `${nextMonth}-15`, 水表: 25, 电表: 250 });
      assert.strictEqual(mAdd.status, 200);
      let b = (await req('GET', `/api/bills?month=${nextMonth}&房号=902`)).json[0];
      assert.strictEqual(b.水费, 25);
      assert.strictEqual(b.电费, 50);
      assert.strictEqual(b.应付租金, 1975);

      // /api/meters/undo 撤销后水电费归零，次月未抄表应付租金回退为 null
      const mUndo = await req('DELETE', `/api/meters/undo?房号=902&月份=${nextMonth}`);
      assert.strictEqual(mUndo.status, 200);
      b = (await req('GET', `/api/bills?month=${nextMonth}&房号=902`)).json[0];
      assert.strictEqual(b.水费, 0);
      assert.strictEqual(b.电费, 0);
      assert.strictEqual(b.应付租金, null);

      // 再录一次并用 DELETE /api/meters/:id 删除，同样精准回退
      const mAdd2 = await req('POST', '/api/meters', { 房号: '902', 日期: `${nextMonth}-16`, 水表: 22, 电表: 210 });
      assert.strictEqual(mAdd2.status, 200);
      const mId = mAdd2.json.id;
      const mDel = await req('DELETE', `/api/meters/${mId}`);
      assert.strictEqual(mDel.status, 200);
      b = (await req('GET', `/api/bills?month=${nextMonth}&房号=902`)).json[0];
      assert.strictEqual(b.应付租金, null);

      // 删除预缴记录后，902 不再免交房租，当月应付租金恢复 1800 + 100 + 押金 1850 = 3750
      const pDel = await req('DELETE', `/api/prepay/${prepayId}`);
      assert.strictEqual(pDel.status, 200);
      assert.strictEqual(pDel.json.余额, 0);
      b = (await req('GET', `/api/bills?month=${curMonth}&房号=902`)).json[0];
      assert.strictEqual(b.房租, 1800);
      assert.strictEqual(b.应付租金, 3750);
    });

    await test('17. 房间/房源编辑与历史总账单现算口径一致', async () => {
      const curMonth = (await req('GET', '/api/all')).json.settings.当前月份;
      const rooms = (await req('GET', '/api/rooms')).json;
      const r902 = rooms.find(r => r.房号 === '902');
      assert.ok(r902);

      // 编辑房间月租金 1800 -> 2000、管理费 100 -> 150，当月应付租金应变为 2150 + 押金 1850 = 4000
      const putRoom = await req('PUT', `/api/rooms/${r902.id}`, { 月租金: 2000, 管理费: 150 });
      assert.strictEqual(putRoom.status, 200);
      const b902 = (await req('GET', `/api/bills?month=${curMonth}&房号=902`)).json[0];
      assert.strictEqual(b902.房租, 2000);
      assert.strictEqual(b902.管理费, 150);
      assert.strictEqual(b902.应付租金, 4000);

      // 历史总账单：接口正常返回数组且按月份升序排列
      const hist = await req('GET', '/api/history');
      assert.strictEqual(hist.status, 200);
      assert.ok(Array.isArray(hist.json));
      for (let i = 1; i < hist.json.length; i++) {
        assert.ok(hist.json[i].月份 >= hist.json[i - 1].月份);
      }

      // 在租房间禁止直接 DELETE /api/rooms/:id（必须返回 400 防误删）
      const delRoomBlocked = await req('DELETE', `/api/rooms/${r902.id}`);
      assert.strictEqual(delRoomBlocked.status, 400);

      // 正常退房后再清理空置房源 901/902
      const co902 = await req('POST', '/api/checkout', { 房号: '902', 退房日期: `${curMonth}-20`, 水表: 20, 电表: 200, 退房类型: '正常', 退还金额: 1800 });
      assert.strictEqual(co902.status, 200);
      const houses = (await req('GET', '/api/houses')).json;
      for (const no of ['901', '902']) {
        const h = houses.find(x => x.房号 === no);
        if (h) assert.strictEqual((await req('DELETE', `/api/houses/${h.id}`)).status, 200);
      }
    });

    await test('18. 前端硬账目汇总计算与外观 Schema 边界裁剪校验', async () => {
      const vm = require('vm');
      const schema = require('../public/js/appearance-schema');
      const clamped = schema.规范化外观配置({
        appBrightness: 999,
        appBlur: -5,
        appGlass: 150,
        appTextMode: 'invalid-mode',
        appBgPos: 'unknown-pos',
        __protoHack: 'bad'
      });
      assert.strictEqual(clamped.appBrightness, 200);
      assert.strictEqual(clamped.appBlur, 0);
      assert.strictEqual(clamped.appGlass, 100);
      assert.strictEqual(clamped.appTextMode, 'auto');
      assert.strictEqual(clamped.appBgPos, 'center');
      assert.strictEqual(clamped.__protoHack, undefined);

      // 在沙箱中执行 rooms.js 硬账目卡片，核对精确汇总数字
      const ctx = {
        window: {},
        document: {},
        数字: n => String(Number(n) || 0),
        转义: s => String(s || ''),
        api: async () => [],
      };
      ctx.window = ctx;
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rooms.js'), 'utf8'), ctx);
      const html = ctx.硬账目卡片([
        { 房号: '201', 月租金: 1500, 管理费: 80 },
        { 房号: '202', 月租金: 2200, 管理费: 120 },
      ]);
      const text = html.replace(/<[^>]+>/g, '');
      assert.ok(text.includes('2 间在租'));
      assert.ok(text.includes('¥3700'));
      assert.ok(text.includes('¥200'));
      assert.ok(text.includes('¥3900'));
    });

    await test('19. 深层财务口径：早补结转防双重扣减、溢缴自动冲抵剩余结转与核算零误报', async () => {
      // 切到独立测试月 2027-01
      const setM = await req('POST', '/api/settings', { 当前月份: '2027-01' });
      assert.strictEqual(setM.status, 200);
      await req('POST', '/api/houses', { 房号: '701', 房型: '月租' });
      const add = await req('POST', '/api/rooms', {
        房号: '701', 租客姓名: '结转测试', 月租金: 1000, 管理费: 20, 押金: 1000, 房卡押金: 50,
        入住日: '2026-12-10', 水表底度: 10, 电表底度: 100
      });
      assert.strictEqual(add.status, 200);
      // 模拟上月结转 300；抄表前先追缴 200（早补），抄表后实收 1120（本月应付 1020 + 剩余结转 100）
      await req('POST', '/api/bills/adjust', { 房号: '701', 月份: '2027-01', 结转: 300, 补缴: 200, 抄表前: true });
      await req('POST', '/api/meters', { 房号: '701', 日期: '2027-01-10', 水表: 10, 电表: 100 });
      await req('POST', '/api/bills/collect', { 房号: '701', 月份: '2027-01', 实收: 1120, 强制: true });
      const bills = (await req('GET', '/api/bills?month=2027-01')).json;
      const b701 = bills.find(x => x.房号 === '701');
      assert.ok(b701, '应生成 701 账单');
      assert.strictEqual(b701.已收, 1320, '已收应 = 实收1120 + 补缴200，不双扣');
      assert.strictEqual(b701.冲结转, 300, '早补200 + 溢缴100 应冲抵全部 300 结转');
      assert.strictEqual(b701.本月可用, 1020, '本月可用应等于本月应付 1020');
      assert.strictEqual(b701.状态, '已核收');
      const audit = (await req('POST', '/api/audit-month', { 月份: '2027-01' })).json;
      assert.ok(!(audit.第一条异常 || []).some(x => x.房号 === '701'), '701 核算不应误报差异');
    });

    await test('20. 押金全周期：暂未交押金保留房卡 -> 划入新收押金总收入不变 -> 撤销划入退回重划', async () => {
      await req('POST', '/api/houses', { 房号: '702', 房型: '月租' });
      const add = await req('POST', '/api/rooms', {
        房号: '702', 租客姓名: '押金测试', 月租金: 1000, 管理费: 20, 押金: 0, 房卡押金: 100,
        待补押金: 1000, 待补房卡押金: 0, 押金不计入入住月: true,
        入住日: '2026-12-05', 水表底度: 20, 电表底度: 200
      });
      assert.strictEqual(add.status, 200);
      await req('POST', '/api/meters', { 房号: '702', 日期: '2027-01-05', 水表: 20, 电表: 200 });
      await req('POST', '/api/bills/collect', { 房号: '702', 月份: '2027-01', 实收: 2020, 强制: true });
      const sumBefore = (await req('GET', '/api/summary?month=2027-01')).json.月租已收;
      // 入住月 2026-12 已交房卡 100（租房押金暂未交），入住月押金应付应保留 ¥100 不被归零
      const b702In = (await req('GET', '/api/bills?month=2026-12')).json.find(x => x.房号 === '702');
      assert.strictEqual(b702In.押金应付, 100, '暂未交押金但入住月已交房卡 100 时，入住月押金应付应保留 100');
      const bBefore = (await req('GET', '/api/bills?month=2027-01')).json.find(x => x.房号 === '702');
      assert.strictEqual(bBefore.押金未付, 1000, '未划入押金前账单应携带 押金未付=1000');
      // 划入 1000 押金
      const appDep = await req('POST', '/api/rooms/apply-deposit', { 房号: '702', 月份: '2027-01', 押金金额: 1000, 房卡金额: 0 });
      assert.strictEqual(appDep.status, 200);
      assert.strictEqual(appDep.json.押金, 1000);
      assert.strictEqual(appDep.json.房卡押金, 100, '已有房卡押金应保留不归零');
      assert.strictEqual(appDep.json.待补押金, 0);
      const b702InAfter = (await req('GET', '/api/bills?month=2026-12')).json.find(x => x.房号 === '702');
      assert.strictEqual(b702InAfter.押金应付, 100, '次月划入 1000 押金后，入住月仍只计原房卡 100，不重复计入');
      const bAfter = (await req('GET', '/api/bills?month=2027-01')).json.find(x => x.房号 === '702');
      assert.strictEqual(bAfter.押金未付, 0, '划入押金后 押金未付 应清零');
      assert.strictEqual(bAfter.应付租金, 2020, '划入押金后应付含补收押金=2020');
      assert.strictEqual(bAfter.已收, 2020, '划入押金后已收含补收押金=2020，与应付对称');
      const sumAfter = (await req('GET', '/api/summary?month=2027-01')).json.月租已收;
      assert.strictEqual(sumAfter, sumBefore, '划转押金后当月月租总收入必须一分不变');
      // 撤销划入押金（输错重划）
      const rev = await req('POST', '/api/rooms/revert-deposit', { 房号: '702', 月份: '2027-01' });
      assert.strictEqual(rev.status, 200);
      assert.strictEqual(rev.json.退回金额, 1000);
      assert.strictEqual(rev.json.押金, 0);
      assert.strictEqual(rev.json.房卡押金, 100);
      assert.strictEqual(rev.json.待补押金, 1000);
      const sumRev = (await req('GET', '/api/summary?month=2027-01')).json.月租已收;
      assert.strictEqual(sumRev, sumBefore, '撤销划入后总收入仍保持一致');
      // 重新划入正确金额 1000
      const reApp = await req('POST', '/api/rooms/apply-deposit', { 房号: '702', 月份: '2027-01', 押金金额: 1000, 房卡金额: 0 });
      assert.strictEqual(reApp.status, 200);
      assert.strictEqual(reApp.json.押金, 1000);
    });

    await test('21. 切月 5 大盲区门禁：未抄表在租房拦截、待划押金检测、退房倒补结清与后端双保险', async () => {
      await req('POST', '/api/houses', { 房号: '703', 房型: '月租' });
      await req('POST', '/api/rooms', {
        房号: '703', 租客姓名: '未抄测试', 月租金: 900, 管理费: 20, 押金: 900, 房卡押金: 50,
        入住日: '2026-12-08', 水表底度: 5, 电表底度: 50
      });
      // 先将前序测试遗留房在 2027-01 的欠款平账清理，确保精准命中未抄表 409 拦截
      const preAudit = (await req('POST', '/api/audit-month', { 月份: '2027-01' })).json;
      for (const d of (preAudit.欠款房 || [])) {
        await req('POST', '/api/bills/collect', { 房号: d.房号, 月份: '2027-01', 平账: true });
      }
      // 703 本月未抄表，直接调 /api/settle 应被后端 409 拦截
      const audit1 = (await req('POST', '/api/audit-month', { 月份: '2027-01' })).json;
      assert.ok((audit1.未抄表房 || []).some(x => x.房号 === '703'), '核算应检出未抄表房 703');
      const settleBlock = await req('POST', '/api/settle', { 月份: '2027-01' });
      assert.strictEqual(settleBlock.status, 409, '有未抄表房时后端 /api/settle 必须拦截');
      assert.ok((settleBlock.json.未抄表房 || []).some(x => x.房号 === '703'), '409 响应应携带未抄表房 703');
      // 给 703 抄表并核收结清
      await req('POST', '/api/meters', { 房号: '703', 日期: '2027-01-08', 水表: 5, 电表: 50 });
      await req('POST', '/api/bills/collect', { 房号: '703', 月份: '2027-01', 实收: 920, 强制: true });
      // 测试退房倒补识别与结清
      await req('POST', '/api/houses', { 房号: '704', 房型: '月租' });
      await req('POST', '/api/rooms', {
        房号: '704', 租客姓名: '倒补测试', 月租金: 800, 管理费: 20, 押金: 100, 房卡押金: 0,
        入住日: '2026-12-01', 水表底度: 0, 电表底度: 0
      });
      const co = await req('POST', '/api/checkout', {
        房号: '704', 日期: '2027-01-12', 上月水底: 0, 上月电底: 0, 退房水底: 10, 退房电底: 200,
        退房卫生费: 100, 房间损耗: 0, 退押金: true, 退房卡押金: false
      });
      assert.strictEqual(co.status, 200);
      assert.ok(co.json.退入金额 < 0, '押金不足抵扣时应产生负数退入金额（退房倒补）');
      const audit2 = (await req('POST', '/api/audit-month', { 月份: '2027-01' })).json;
      assert.ok((audit2.退房倒补 || []).some(x => x.房号 === '704'), '核算应检出未结清的退房倒补');
      const settled = await req('POST', `/api/checkouts/${co.json.id}/settled`);
      assert.strictEqual(settled.status, 200);
      const audit3 = (await req('POST', '/api/audit-month', { 月份: '2027-01' })).json;
      assert.ok(!(audit3.退房倒补 || []).some(x => x.房号 === '704'), '标记结清后不再提示退房倒补');
    });

    await test('22. 历史交租日覆盖固化防串号与 /api/audit/fix-rentday 修正校验', async () => {
      // 703 退房后换新租客（新入住日 22 号），2027-01 固化后交租日应锁定原 8 号不串成 22 号
      const settleOk = await req('POST', '/api/settle', { 月份: '2027-01', 忽略未抄表: true, 强制覆盖: true });
      assert.strictEqual(settleOk.status, 200);
      assert.strictEqual(settleOk.json.自检.通过, true, '切月数据自检必须通过');
      await req('POST', '/api/settings', { 当前月份: '2027-02' });
      // 退掉 703 并换 22 号入住的新租客
      await req('POST', '/api/checkout', {
        房号: '703', 日期: '2027-02-05', 上月水底: 5, 上月电底: 50, 退房水底: 5, 退房电底: 50,
        退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: true
      });
      await req('POST', '/api/rooms', {
        房号: '703', 租客姓名: '新租客703', 月租金: 950, 管理费: 20, 押金: 950, 房卡押金: 50,
        入住日: '2027-02-22', 水表底度: 5, 电表底度: 50
      });
      // 解锁 2027-01 重算，703 的交租日应保持 8 号而非 22 号
      await req('POST', '/api/unlock', { 月份: '2027-01' });
      const bOld = (await req('GET', '/api/bills?month=2027-01')).json.find(x => x.房号 === '703');
      assert.strictEqual(bOld.交租日, 8, '已固化历史账单的交租日不应串成新租客 22 号');
      // 手动调 /api/audit/fix-rentday 改成 9 号也应生效
      const fix = await req('POST', '/api/audit/fix-rentday', { 月份: '2027-01', 房号: '703', 日: 9 });
      assert.strictEqual(fix.status, 200);
      const bFixed = (await req('GET', '/api/bills?month=2027-01')).json.find(x => x.房号 === '703');
      assert.strictEqual(bFixed.交租日期, '2027-01-09');
      // 2027-02 才新入住的空房 705，在 2027-01（当时为空房且无任何记录）应为「未出租」而非「未交」
      await req('POST', '/api/houses', { 房号: '705', 房型: '月租' });
      await req('POST', '/api/rooms', {
        房号: '705', 租客姓名: '后入住705', 月租金: 1000, 管理费: 20, 押金: 1000, 房卡押金: 50,
        入住日: '2027-02-10', 水表底度: 1, 电表底度: 10
      });
      const b705Jan = (await req('GET', '/api/bills?month=2027-01')).json.find(x => x.房号 === '705');
      assert.strictEqual(b705Jan.状态, '未出租', '晚于目标月才入住且无历史记录的房间，历史月必须显示未出租而非未交');
      // 原样重新锁定 2027-01
      const relock = await req('POST', '/api/settle', { 月份: '2027-01', 强制覆盖: true });
      assert.strictEqual(relock.status, 200);
    });

    await test('23. 离租房预缴归属与切月自检账实一致、工资分段与支出锁定月拦截', async () => {
      // 给 703 录入一笔 2027-02 预缴后当月退房，验证离租房已收包含预缴且切月自检 100% 一致
      const pre = await req('POST', '/api/prepay', { 房号: '703', 月份: '2027-02', 类型: '房租', 金额: 1900, 备注: '预缴2月' });
      assert.strictEqual(pre.status, 200);
      await req('POST', '/api/checkout', {
        房号: '703', 日期: '2027-02-25', 上月水底: 5, 上月电底: 50, 退房水底: 5, 退房电底: 50,
        退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: true
      });
      const sumFeb = (await req('GET', '/api/summary?month=2027-02')).json;
      assert.ok(sumFeb.月租已收 >= 1900, '离租房当月预缴必须计入月租已收');
      // 验证支出写入已锁定月 2027-01 被 400 拦截，写入当前月 2027-02 成功
      const expLock = await req('POST', '/api/transactions', { 日期: '2027-01-15', 事项: '锁月测试', 金额: 50 });
      assert.strictEqual(expLock.status, 400, '已锁定月必须拒绝新增支出');
      const expOk = await req('POST', '/api/transactions', { 日期: '2027-02-15', 事项: '维修测试', 金额: 88 });
      assert.strictEqual(expOk.status, 200);
      // 工资分段变量生效（未来月份工资为 0，历史/当前真实月份命中最新分段）
      const sal = await req('POST', '/api/settings', { 工资分段: [{ 起始月份: '2024-03', 金额: 4000 }, { 起始月份: '2026-10', 金额: 5200 }] });
      assert.strictEqual(sal.status, 200);
      const sumFuture = (await req('GET', '/api/summary?month=2027-02')).json;
      assert.strictEqual(sumFuture.工资, 0, '未来月份工资应为 0');
      const sumPast = (await req('GET', '/api/summary?month=2026-10')).json;
      assert.strictEqual(sumPast.工资, 5200, '2026-10 工资应命中最新分段 5200');
    });

    await test('24. 平账抹平 vs 强制核收核算区分与备忘录 paper 持久化', async () => {
      // 701 在 2027-02 抄表后少收 20 并开启平账，核算第 1 条应通过并记录到平账明细
      await req('POST', '/api/meters', { 房号: '701', 日期: '2027-02-10', 水表: 10, 电表: 100 });
      await req('POST', '/api/bills/collect', { 房号: '701', 月份: '2027-02', 实收: 1000, 平账: true });
      const auditFlat = (await req('POST', '/api/audit-month', { 月份: '2027-02' })).json;
      assert.ok(!(auditFlat.第一条异常 || []).some(x => x.房号 === '701'), '平账房不应报错');
      assert.ok((auditFlat.平账明细 || []).some(x => x.房号 === '701'), '平账差额应记录进平账明细供复核');
      // 备忘录增改删 + paper 字段持久化
      const mAdd = await req('POST', '/api/memos', { 内容: '[color=#DC2626]测试备忘[/color]' });
      assert.strictEqual(mAdd.status, 200);
      const mUpd = await req('PUT', `/api/memos/${mAdd.json.id}`, { paper: 'linen', 完成: true });
      assert.strictEqual(mUpd.status, 200);
      assert.strictEqual(mUpd.json.paper, 'linen');
      const mList = (await req('GET', '/api/memos')).json;
      assert.ok(mList.some(x => x.id === mAdd.json.id && x.paper === 'linen' && x.完成 === true));
      const mDel = await req('DELETE', `/api/memos/${mAdd.json.id}`);
      assert.strictEqual(mDel.status, 200);
    });

    await test('25. 暂未交押金/分次早补与晚补押金口径 + 核验终端账单应付自洽', async () => {
      // 模拟 901/908 混合场景：801 于 2027-02 入住，月租 1200、管理费 20，已交房卡押金 100，待补房屋押金 1000
      await req('POST', '/api/properties', { 房号: '801', 房型: '月租' });
      const rAdd = await req('POST', '/api/rooms', {
        房号: '801', 租客姓名: '押金测试', 月租金: 1200, 管理费: 20,
        押金: 100, 房卡押金: 0, 待补押金: 1000, 待补房卡押金: 0, 押金不计入入住月: true,
        入住日: '2027-02-10', 水表底度: 10, 电表底度: 100
      });
      assert.strictEqual(rAdd.status, 200);
      const bFeb = (await req('GET', '/api/bills?month=2027-02&房号=801')).json.find(x => x.房号 === '801');
      assert.strictEqual(bFeb.新收押金, 100, '入住月已交的 100 押金必须保留，不得被暂未交押金清零');
      assert.strictEqual(bFeb.押金未付, 1000, '应准确展示押金未付 1000');
      assert.ok(String(bFeb.押金未付说明 || '').includes('1000'), '押金未付说明应自动带出房屋押金明细');
      // 2月收房租 1000，滚存欠款 220 到 3 月，并将当前月切到 2027-03
      await req('POST', '/api/bills/collect', { 房号: '801', 月份: '2027-02', 实收: 1000 });
      const c801 = await req('POST', '/api/bills/carry', { 房号: '801', 月份: '2027-02' });
      assert.strictEqual(c801.status, 200);
      await req('POST', '/api/settings', { 当前月份: '2027-03' });
      // 3月抄表前（03-05）追缴 300：220 清上月结转 + 80 划入押金（此时实收=0，扣补缴=80）
      await req('POST', '/api/bills/arrears', { 房号: '801', 月份: '2027-03', 金额: 300, 日期: '2027-03-05' });
      const allocPre = await req('POST', '/api/rooms/apply-deposit', { 房号: '801', 月份: '2027-03', 押金金额: 80, 房卡金额: 0 });
      assert.strictEqual(allocPre.status, 200);
      // 3月抄表（03-10）水用 2 方(10元)、电用 10 度(13元)，抄表后实收 1343（1243 清房租水电 + 100 补押金）
      await req('POST', '/api/meters', { 房号: '801', 日期: '2027-03-10', 水表: 12, 电表: 110 });
      await req('POST', '/api/bills/collect', { 房号: '801', 月份: '2027-03', 实收: 1343, 强制: true, 收款日期: '2027-03-10' });
      const allocPost = await req('POST', '/api/rooms/apply-deposit', { 房号: '801', 月份: '2027-03', 押金金额: 100, 房卡金额: 0 });
      assert.strictEqual(allocPost.status, 200);
      const bMar = (await req('GET', '/api/bills?month=2027-03&房号=801')).json.find(x => x.房号 === '801');
      assert.strictEqual(bMar.早补结转, 220, '抄表前追缴应结清上月结转 220');
      assert.strictEqual(bMar.早补押金, 80, '抄表前先补的 80 押金必须计入早补押金，不得重复算进抄表后应付');
      assert.strictEqual(bMar.押金未付, 820, '剩余押金未付应为 820');
      // 核验终端第 1 条（含租客账单应付自洽校验）必须通过
      const aud = (await req('POST', '/api/audit-month', { 月份: '2027-03' })).json;
      assert.ok(!(aud.第一条异常 || []).some(x => x.房号 === '801'), `801 应通过核验，实际异常: ${JSON.stringify(aud.第一条异常)}`);
    });

    await test('26. 已退房房间历史水电账单还原、快照唯一去重与跨月结转读取', async () => {
      // 882 在 2027-03 入住（底度 50/500），2027-04 抄表（60/600）欠款滚存 500，2027-05 退房
      await req('POST', '/api/houses', { 房号: '882', 房型: '月租' });
      const r882 = await req('POST', '/api/rooms', {
        房号: '882', 租客姓名: '退房历史测', 月租金: 1000, 管理费: 20,
        押金: 1000, 房卡押金: 50, 入住日: '2027-03-15', 水表底度: 50, 电表底度: 500
      });
      assert.strictEqual(r882.status, 200, `创建 882 失败: ${JSON.stringify(r882.json)}`);
      await req('POST', '/api/settings', { 当前月份: '2027-04' });
      await req('POST', '/api/meters', { 房号: '882', 日期: '2027-04-15', 水表: 60, 电表: 600 });
      await req('POST', '/api/bills/collect', { 房号: '882', 月份: '2027-04', 实收: 700 });
      const c882 = await req('POST', '/api/bills/carry', { 房号: '882', 月份: '2027-04' });
      assert.strictEqual(c882.status, 200);
      // 退房
      await req('POST', '/api/settings', { 当前月份: '2027-05' });
      const co = await req('POST', '/api/checkout', {
        房号: '882', 日期: '2027-05-05', 上月水底: 60, 上月电底: 600, 退房水底: 62, 退房电底: 610,
        退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: true
      });
      assert.strictEqual(co.status, 200);
      // 1) 月度账单列表中 882 必须唯一（不得同时出现未出租 + 已退房双行）
      const aprAll = (await req('GET', '/api/bills?month=2027-04')).json;
      const hit882 = aprAll.filter(x => x.房号 === '882');
      assert.strictEqual(hit882.length, 1, `已退房房号在月度列表中只能出现 1 次，实际 ${hit882.length}`);
      assert.strictEqual(hit882[0].上月水底, 50, '已退房历史月必须通过退房快照还原上月水底');
      assert.strictEqual(hit882[0].本月水底, 60, '已退房历史月必须还原本月水底');
      assert.strictEqual(hit882[0].水费, 50, '已退房历史月水费应精确为 50');
      assert.strictEqual(hit882[0].电费, 130, '已退房历史月电费应精确为 130');
      assert.strictEqual(hit882[0].房租, 1000, '已退房历史月房租应为 1000');
      assert.strictEqual(hit882[0].转下月, 500, '已退房历史月转下月应保留 500');
      assert.strictEqual(hit882[0].当月状态, '欠款', '退房前的历史月应保留当月真实状态（欠款），供总账单展示');
      assert.strictEqual(hit882[0].退房日期, '2027-05-05', '应携带退房日期以便区分退房前后的展示状态');
      // 2) 搜房号全部历史也能查到已退房的 882 完整账单
      const all882 = (await req('GET', '/api/bills?全部=1&房号=882')).json;
      assert.ok(all882.some(x => x.月份 === '2027-04' && x.水费 === 50 && x.电费 === 130), '全部历史搜索必须包含已退房完整账单');
    });

    await test('27. 换新租客后历史月优先用前任退房快照（不串用新租客月租与水电底度）', async () => {
      // 给刚退房的 882 换入新租客（2027-05-10 入住，月租 1500、底度 62/610）
      const rNew = await req('POST', '/api/rooms', {
        房号: '882', 租客姓名: '新租客', 月租金: 1500, 管理费: 30,
        押金: 1500, 房卡押金: 50, 入住日: '2027-05-10', 水表底度: 62, 电表底度: 610
      });
      assert.strictEqual(rNew.status, 200);
      // 回查 2027-04 历史月：必须仍用前任租客（月租 1000、管理费 20、底度 50/500），绝不串成新租客的 1500/62
      const apr882 = (await req('GET', '/api/bills?month=2027-04')).json.find(x => x.房号 === '882');
      assert.strictEqual(apr882.房租, 1000, '换新租客后历史月房租必须保持前任的 1000');
      assert.strictEqual(apr882.管理费, 20, '换新租客后历史月管理费必须保持前任的 20');
      assert.strictEqual(apr882.上月水底, 50, '换新租客后历史月水表底度必须保持前任的 50');
      assert.strictEqual(apr882.水费, 50, '换新租客后历史月水费必须保持 50');
    });

    await test('28. 追缴按「发送账单」自动拆分早补/晚补（发送前冲应付、发送后不减应付）', async () => {
      // 883 在 2027-05 欠款滚存 300 到 2027-06；2027-06 先追缴 100，再抄表并发送账单，发送后追缴 200
      await req('POST', '/api/houses', { 房号: '883', 房型: '月租' });
      const r883 = await req('POST', '/api/rooms', {
        房号: '883', 租客姓名: '追缴拆分测', 月租金: 900, 管理费: 20,
        押金: 900, 房卡押金: 50, 入住日: '2027-05-12', 水表底度: 20, 电表底度: 200
      });
      assert.strictEqual(r883.status, 200);
      await req('POST', '/api/bills/collect', { 房号: '883', 月份: '2027-05', 实收: 620 });
      const c883 = await req('POST', '/api/bills/carry', { 房号: '883', 月份: '2027-05' });
      assert.strictEqual(c883.status, 200);
      await req('POST', '/api/settings', { 当前月份: '2027-06' });
      await req('POST', '/api/bills/arrears', { 房号: '883', 月份: '2027-06', 金额: 100, 日期: '2027-06-08' });
      await req('POST', '/api/meters', { 房号: '883', 日期: '2027-06-12', 水表: 22, 电表: 210 });
      // 已抄表但还没发送：仍是发送前，追缴 100 全部算早补
      const bPre = (await req('GET', '/api/bills?month=2027-06&房号=883')).json.find(x => x.房号 === '883');
      assert.strictEqual(bPre.早补结转, 100, '未发送账单时追缴应全部算早补（不再以抄表为界）');
      assert.strictEqual(bPre.晚补结转, 0);
      await req('POST', '/api/bills/sent', { 房号: '883', 月份: '2027-06' });
      await req('POST', '/api/bills/arrears', { 房号: '883', 月份: '2027-06', 金额: 200, 日期: '2027-06-15' });
      const bJun = (await req('GET', '/api/bills?month=2027-06&房号=883')).json.find(x => x.房号 === '883');
      assert.strictEqual(bJun.结转, 300);
      assert.strictEqual(bJun.早补结转, 100, '发送账单前追缴的 100 应计入早补结转');
      assert.strictEqual(bJun.晚补结转, 200, '发送账单后追缴的 200 应计入晚补结转');
      // 撤销发送后回到发送前口径：全部算早补
      await req('POST', '/api/bills/unsent', { 房号: '883', 月份: '2027-06' });
      const bUn = (await req('GET', '/api/bills?month=2027-06&房号=883')).json.find(x => x.房号 === '883');
      assert.strictEqual(bUn.早补结转, 300, '撤销发送后追缴应全部回到早补');
      assert.strictEqual(bUn.晚补结转, 0);
    });

    await test('29. 同月前任退房+新任入住优先匹配新任 & 跨租客水电底度隔离（602 场景）', async () => {
      // 884 前任于 2027-06-10 入住（月租 950、底度 100/1000），2027-07-15 退房；新任于 2027-07-20 入住（月租 900、底度 115/1120），2027-08-25 退房
      await req('POST', '/api/houses', { 房号: '884', 房型: '月租' });
      await req('POST', '/api/settings', { 当前月份: '2027-06' });
      await req('POST', '/api/rooms', {
        房号: '884', 租客姓名: '前任A', 月租金: 950, 管理费: 20, 押金: 950, 房卡押金: 50,
        入住日: '2027-06-10', 水表底度: 100, 电表底度: 1000
      });
      await req('POST', '/api/meters', { 房号: '884', 日期: '2027-06-10', 水表: 100, 电表: 1000 });
      await req('POST', '/api/bills/collect', { 房号: '884', 月份: '2027-06', 实收: 970, 强制: true });
      await req('POST', '/api/settings', { 当前月份: '2027-07' });
      await req('POST', '/api/checkout', {
        房号: '884', 日期: '2027-07-15', 上月水底: 100, 上月电底: 1000, 退房水底: 115, 退房电底: 1120,
        退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: true
      });
      // 同月 07-20 新任 B 入住并交首月房租 920，次月 08-25 退房
      await req('POST', '/api/rooms', {
        房号: '884', 租客姓名: '新任B', 月租金: 900, 管理费: 20, 押金: 900, 房卡押金: 100,
        入住日: '2027-07-20', 水表底度: 115, 电表底度: 1120
      });
      await req('POST', '/api/bills/collect', { 房号: '884', 月份: '2027-07', 实收: 920, 强制: true });
      await req('POST', '/api/settings', { 当前月份: '2027-08' });
      // 在 2027-08 留一条空账单后退房，测试跨租客上月底度隔离
      await req('POST', '/api/bills/collect', { 房号: '884', 月份: '2027-08', 损耗说明: '退房前备注' });
      await req('POST', '/api/checkout', {
        房号: '884', 日期: '2027-08-25', 上月水底: 115, 上月电底: 1120, 退房水底: 120, 退房电底: 1180,
        退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: true
      });
      // 验证 2027-07 匹配新任 B（月租 900、交租日 20、当月新租）
      const jul884 = (await req('GET', '/api/bills?month=2027-07&房号=884')).json.find(x => x.房号 === '884');
      assert.strictEqual(jul884.房租, 900, '同月退房+新租应匹配新入住租客（月租 900）');
      assert.strictEqual(jul884.交租日, 20, '交租日应为新任的 20 号');
      assert.strictEqual(jul884.当月新租, true, '新任入住当月应标为当月新租');
      // 验证 2027-08 上月底度是新任 B 的 115/1120，绝不串回前任 A 的 100/1000
      const aug884 = (await req('GET', '/api/bills?month=2027-08&房号=884')).json.find(x => x.房号 === '884');
      assert.strictEqual(aug884.上月水底, 115, '上月水底必须隔离前任旧抄表，保持新任底度 115');
      assert.strictEqual(aug884.上月电底, 1120, '上月电底必须保持新任底度 1120');
    });

    await test('30. 退房前历史月纳入核验第 1 条异常拦截 & 总账单与月度列表口径恒等', async () => {
      // 故意把已退房的 884 在 2027-06（退房前历史月）实收改错为 500（应为 970），核验第 1 条必须抓出异常！
      await req('POST', '/api/bills/collect', { 房号: '884', 月份: '2027-06', 实收: 500, 强制: true });
      const audBad = (await req('POST', '/api/audit-month', { 月份: '2027-06' })).json;
      assert.ok((audBad.第一条异常 || []).some(x => x.房号 === '884'), '退房前历史月出现实收与应付不符时，核验第 1 条必须拦截报错');
      // 改回正确实收 970 后核验消除，且 /api/summary 月租已收与 /api/bills 非未出租行合计严格相等
      await req('POST', '/api/bills/collect', { 房号: '884', 月份: '2027-06', 实收: 970, 强制: true });
      const audOk = (await req('POST', '/api/audit-month', { 月份: '2027-06' })).json;
      assert.ok(!(audOk.第一条异常 || []).some(x => x.房号 === '884'), '修正后 884 核验异常应消除');
      const sum06 = (await req('GET', '/api/summary?month=2027-06')).json;
      const list06 = (await req('GET', '/api/bills?month=2027-06')).json;
      const listTotal = Math.round(list06.filter(b => b.状态 !== '未出租').reduce((s, b) => s + (Number(b.实收) || 0) + (Number(b.补缴) || 0) + (Number(b.新收押金) || 0) + (Number(b.预缴) || 0), 0) * 100) / 100;
      assert.strictEqual(sum06.月租已收, listTotal, '算月已收与月度账单列表实收合计必须 100% 恒等');
    });

    await test('31. 追缴 requestId 幂等防重：同笔请求重复提交不翻倍记账', async () => {
      await req('POST', '/api/houses', { 房号: '885', 房型: '月租' });
      await req('POST', '/api/rooms', {
        房号: '885', 租客姓名: '幂等测试', 月租金: 1000, 管理费: 20, 押金: 1000,
        水表底度: 10, 电表底度: 10, 入住日: '2027-07-05',
      });
      const reqId = 'test-arrears-req-001';
      const a1 = await req('POST', '/api/bills/arrears', { 房号: '885', 月份: '2027-07', 金额: 300, 日期: '2027-07-10', requestId: reqId });
      assert.strictEqual(a1.status, 200);
      assert.strictEqual(a1.json.补缴, 300);
      const a2 = await req('POST', '/api/bills/arrears', { 房号: '885', 月份: '2027-07', 金额: 300, 日期: '2027-07-10', requestId: reqId });
      assert.strictEqual(a2.status, 200);
      assert.strictEqual(a2.json.补缴, 300, '相同 requestId 重复提交应幂等跳过，不能变成 600');
      assert.strictEqual(a2.json.幂等跳过, true);
    });

    await test('32. 安全加固：GET 回归接口已禁用、跨站 Origin 拦截、解锁密钥限流', async () => {
      const getReg = await req('GET', '/api/system/regression-test');
      assert.notStrictEqual(getReg.status, 200, 'GET /api/system/regression-test 应已禁用');
      // 跨站 Origin 应被 403 拦截
      const badOrigin = await fetch(`${BASE}/api/settings`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
        body: JSON.stringify({ 水价: 5 }),
      });
      assert.strictEqual(badOrigin.status, 403, '跨站 Origin 应返回 403');
      // 连续 5 次错误解锁备份密钥后触发 429 限流
      for (let i = 0; i < 5; i++) {
        const u = await req('POST', '/api/backup/unlock', { 密钥: 'wrong-key-12345678' });
        assert.strictEqual(u.status, 400);
      }
      const u6 = await req('POST', '/api/backup/unlock', { 密钥: 'wrong-key-12345678' });
      assert.strictEqual(u6.status, 429, '连续 5 次输错备份密钥应触发 429 限流');
    });

    await test('33. 随从人员 + 按月分月单价 + 当月新租不列入待抄表', async () => {
      await req('POST', '/api/houses', { 房号: '905', 房型: '月租' });
      const add = await req('POST', '/api/rooms', {
        房号: '905',
        租客姓名: '主租客',
        电话: '13800138000',
        入住日: '2027-08-10',
        月租金: 900,
        管理费: 20,
        押金: 900,
        水表底度: '',
        电表底度: '',
        随从人员: [{ 姓名: '随从甲', 电话: '13900139000', 身份证: '' }],
        分月单价: [{ 起始月: 7, 结束月: 12, 水费单价: '', 电费单价: 1.1 }]
      });
      assert.strictEqual(add.status, 200);
      assert.strictEqual(add.json.随从人员.length, 1);
      assert.strictEqual(add.json.随从人员[0].姓名, '随从甲');
      assert.strictEqual(add.json.分月单价[0].电费单价, 1.1);

      // 当月新租（2027-08）即使无抄表记录也不应出现在未抄表列表
      const missAug = await req('GET', '/api/meters/missing?month=2027-08');
      assert.ok(!missAug.json.some(x => x.房号 === '905'), '当月新租不应出现在待抄表列表');

      // 2027-09（7-12月区间内）：电费单价应为 1.1
      await req('POST', '/api/meters', { 房号: '905', 日期: '2027-09-10', 水表: 10, 电表: 100 });
      const billsSep = await req('GET', '/api/bills?month=2027-09&房号=905');
      const bSep = billsSep.json.find(x => x.房号 === '905');
      assert.strictEqual(bSep.电费单价, 1.1, '7-12月应命中分月电费单价 1.1');

      // 2028-01（7-12月区间外）：电费单价应回退全局默认 1.3
      await req('POST', '/api/meters', { 房号: '905', 日期: '2028-01-10', 水表: 15, 电表: 200 });
      const billsJan = await req('GET', '/api/bills?month=2028-01&房号=905');
      const bJan = billsJan.json.find(x => x.房号 === '905');
      assert.strictEqual(bJan.电费单价, 1.3, '非7-12月应回退默认电费单价 1.3');
    });

    await test('34. 同月退房再新租：前任实收剥离折叠、新任独立计账、汇总实收自动叠加', async () => {
      await req('POST', '/api/houses', { 房号: '906', 房型: '月租' });
      await req('POST', '/api/settings', { 当前月份: '2028-02' });
      await req('POST', '/api/rooms', {
        房号: '906', 租客姓名: '前任老王', 月租金: 1000, 管理费: 0, 押金: 800, 房卡押金: 0,
        入住日: '2028-01-10', 水表底度: 10, 电表底度: 100
      });
      await req('POST', '/api/meters', { 房号: '906', 日期: '2028-02-10', 水表: 10, 电表: 100 });
      await req('POST', '/api/bills/collect', { 房号: '906', 月份: '2028-02', 实收: 1000, 强制: true });
      // 20 号退房：退 800（计入支出）
      const co = await req('POST', '/api/checkout', {
        房号: '906', 日期: '2028-02-20', 上月水底: 10, 上月电底: 100, 退房水底: 10, 退房电底: 100,
        退房卫生费: 0, 房间损耗: 0, 退押金: true, 退房卡押金: false
      });
      assert.strictEqual(co.status, 200);
      assert.strictEqual(co.json.退入金额, 800);
      // 25 号新租客入住：月租 1000 + 押金 1000，并核收 1000 房租（新任共收 2000）
      await req('POST', '/api/rooms', {
        房号: '906', 租客姓名: '新任小李', 月租金: 1000, 管理费: 0, 押金: 1000, 房卡押金: 0,
        入住日: '2028-02-25', 水表底度: 10, 电表底度: 100
      });
      const beforeCollect = (await req('GET', '/api/bills?month=2028-02&房号=906')).json.find(x => x.房号 === '906');
      assert.strictEqual(beforeCollect.状态, '未交', '新租客未核收前不得继承前任已核收状态');
      assert.strictEqual(beforeCollect.前任退房.length, 1, '应携带同月前任退房记录');
      assert.strictEqual(beforeCollect.前任退房[0].实收, 1000, '前任退房实收应保留 1000');

      await req('POST', '/api/bills/collect', { 房号: '906', 月份: '2028-02', 实收: 1000, 强制: true });
      const sumBefore = (await req('GET', '/api/summary?month=2028-02')).json;
      assert.ok(sumBefore.月租已收 >= 3000, '汇总月租已收应包含前任 1000 + 新任 2000');
      const aud = (await req('POST', '/api/audit-month', { 月份: '2028-02' })).json;
      assert.ok(!(aud.第一条异常 || []).some(x => x.房号 === '906'), '同月退房再新租的 906 必须通过核验第 1 条');
    });

    await test('35. 708 场景：未发送时追缴不自动置已发送、早补本金扣减应付，发送后快照定格且核验自洽', async () => {
      await req('POST', '/api/houses', { 房号: '907', 房型: '月租' });
      await req('POST', '/api/settings', { 当前月份: '2028-03' });
      await req('POST', '/api/rooms', {
        房号: '907', 租客姓名: '预收测', 月租金: 1200, 管理费: 20, 押金: 1200, 房卡押金: 50,
        入住日: '2028-02-01', 水表底度: 100, 电表底度: 1000
      });
      await req('POST', '/api/meters', { 房号: '907', 日期: '2028-03-01', 水表: 100, 电表: 1000 });
      const bBefore = (await req('GET', '/api/bills?month=2028-03&房号=907')).json.find(x => x.房号 === '907');
      assert.strictEqual(bBefore.已发送, false, '抄表后未点发送前应为未发送');

      // 发送前追缴 1200（无上月结转）
      const arr = await req('POST', '/api/bills/arrears', { 房号: '907', 月份: '2028-03', 金额: 1200, 日期: '2028-03-02' });
      assert.strictEqual(arr.status, 200);
      const bAfterArr = (await req('GET', '/api/bills?month=2028-03&房号=907')).json.find(x => x.房号 === '907');
      assert.strictEqual(bAfterArr.已发送, false, '未点发送前追缴绝不得自动变成已发送');
      assert.strictEqual(bAfterArr.早补本金, 1200, '发送前追缴应计入早补本金 1200');
      assert.strictEqual(bAfterArr.欠款, 20, '应付 1220 扣减发送前追缴 1200 后，欠款应为 20');

      // 点发送账单定格快照
      const sent = await req('POST', '/api/bills/sent', { 房号: '907', 月份: '2028-03' });
      assert.strictEqual(sent.status, 200);
      const bSent = (await req('GET', '/api/bills?month=2028-03&房号=907')).json.find(x => x.房号 === '907');
      assert.strictEqual(bSent.已发送, true);
      assert.strictEqual(bSent.发送快照.早补本金, 1200, '发送快照应定格早补本金 1200');

      // 发送后核收剩余 20：快照不变，实时状态已核收且核验通过
      await req('POST', '/api/bills/collect', { 房号: '907', 月份: '2028-03', 实收: 20, 强制: true });
      const bPaid = (await req('GET', '/api/bills?month=2028-03&房号=907')).json.find(x => x.房号 === '907');
      assert.strictEqual(bPaid.状态, '已核收');
      assert.strictEqual(bPaid.欠款, 0);
      assert.strictEqual(bPaid.发送快照.早补本金, 1200, '发送后核收不得改写发送快照');
      assert.strictEqual(bPaid.发送快照.欠款, 20, '发送后核收不得改写发送快照欠款');
      const aud = (await req('POST', '/api/audit-month', { 月份: '2028-03' })).json;
      assert.ok(!(aud.第一条异常 || []).some(x => x.房号 === '907'), `907 应通过核验第 1 条，实际异常: ${JSON.stringify(aud.第一条异常)}`);

      // 405 混合新租场景：月租 800 + 管理费 20 + 入住交押金 500 + 待补押金 400 + 发送前追缴 800
      await req('POST', '/api/houses', { 房号: '908B', 房型: '月租' });
      await req('POST', '/api/rooms', {
        房号: '908B', 租客姓名: '新租405测', 月租金: 800, 管理费: 20,
        押金: 450, 房卡押金: 50, 待补押金: 400, 待补房卡押金: 0, 押金不计入入住月: true,
        入住日: '2028-03-04', 水表底度: 17, 电表底度: 9601
      });
      await req('POST', '/api/bills/arrears', { 房号: '908B', 月份: '2028-03', 金额: 800, 日期: '2028-03-04' });
      const b405 = (await req('GET', '/api/bills?month=2028-03&房号=908B')).json.find(x => x.房号 === '908B');
      assert.strictEqual(b405.新收押金, 500);
      assert.strictEqual(b405.押金未付, 400);
      assert.strictEqual(b405.合同房屋押金, 850);
      assert.strictEqual(b405.合同房卡押金, 50);
      assert.strictEqual(b405.已交房屋押金, 450);
      assert.strictEqual(b405.已交房卡押金, 50);
      assert.strictEqual(b405.早补本金, 1300, '新租入住已交押金 500 + 发送前追缴 800 应合计已付 1300');
      assert.strictEqual(b405.欠款, 20);
      assert.strictEqual(b405.应付租金 + b405.押金未付 - b405.早补本金, 420, '票面剩余应付应为 420（管理费20 + 待补押金400）');
      await req('POST', '/api/bills/sent', { 房号: '908B', 月份: '2028-03' });
      const b405Sent = (await req('GET', '/api/bills?month=2028-03&房号=908B')).json.find(x => x.房号 === '908B');
      assert.strictEqual(b405Sent.发送快照.合同房屋押金, 850);
      assert.strictEqual(b405Sent.发送快照.合同房卡押金, 50);

      // 模拟旧版无拆解字段的发送快照：/api/bills 应自动只读补回房屋押金与房卡押金拆解
      const dataPath405 = path.join(TMP_DIR, '数据.json');
      const raw405 = JSON.parse(fs.readFileSync(dataPath405, 'utf8'));
      const rec405 = raw405.bills.find(x => x.房号 === '908B' && x.月份 === '2028-03');
      delete rec405.发送快照.合同房屋押金;
      delete rec405.发送快照.合同房卡押金;
      delete rec405.发送快照.已交房屋押金;
      delete rec405.发送快照.已交房卡押金;
      fs.writeFileSync(dataPath405, JSON.stringify(raw405, null, 2), 'utf8');
      const nowT = new Date(Date.now() + 2000);
      fs.utimesSync(dataPath405, nowT, nowT);
      const b405Legacy = (await req('GET', '/api/bills?month=2028-03&房号=908B')).json.find(x => x.房号 === '908B');
      assert.strictEqual(b405Legacy.发送快照.合同房屋押金, 850, '旧发送快照缺失字段时应只读补回房屋押金');
      assert.strictEqual(b405Legacy.发送快照.合同房卡押金, 50, '旧发送快照缺失字段时应只读补回房卡押金');
      assert.strictEqual(b405Legacy.发送快照.已交房屋押金, 450);
      assert.strictEqual(b405Legacy.发送快照.已交房卡押金, 50);

      await req('POST', '/api/bills/carry', { 房号: '908B', 月份: '2028-03', 金额: 20 });
      const aud2 = (await req('POST', '/api/audit-month', { 月份: '2028-03' })).json;
      assert.ok(!(aud2.第一条异常 || []).some(x => x.房号 === '908B'), `908B 应通过核验第 1 条，实际异常: ${JSON.stringify(aud2.第一条异常)}`);
    });

    await test('36. 审计安全加固与代码边界防护：防 Infinity 单价、房号 XSS、损坏导入、AI 密钥外带、二次验密及舍入归一化', async () => {
      // 1) /api/settings 拒绝 Infinity 单价与非法工资分段
      const badPrice = await req('POST', '/api/settings', { 水价: 'Infinity' });
      assert.strictEqual(badPrice.status, 400);
      const badWage = await req('POST', '/api/settings', { 工资分段: [{ 起始月份: '2026-08', 金额: -100 }] });
      assert.strictEqual(badWage.status, 400);

      // 2) /api/houses 拒绝带单引号/尖括号的恶意房号（防 DOM XSS）
      const badHouse = await req('POST', '/api/houses', { 房号: "101');alert(1)//", 房型: '月租' });
      assert.strictEqual(badHouse.status, 400);

      // 3) /api/import 拒绝含负数实收的损坏备份覆盖主库
      const expOk = await req('POST', '/api/export', { 口令: 'StrongPass123456', 含附件: false });
      assert.strictEqual(expOk.status, 200);
      const rawData = JSON.parse(fs.readFileSync(path.join(TMP_DIR, '数据.json'), 'utf8'));
      rawData.bills.push({ id: 999999, 房号: '9999', 月份: '2028-05', 实收: -50 });
      const badImp = await req('POST', '/api/import', { 备份: rawData });
      assert.strictEqual(badImp.status, 400);

      // 4) /api/ai/test 修改已存渠道 baseUrl 且不传 apiKey 时拒绝外带密钥
      const aiAdd = await req('POST', '/api/ai/providers', {
        name: '测试渠道', protocol: 'openai', baseUrl: 'https://api.openai.com', apiKey: 'sk-test-secret-123456', model: 'gpt-4o-mini', enabled: true
      });
      assert.strictEqual(aiAdd.status, 200);
      const pid = aiAdd.json.providers[0].id;
      const aiSteal = await req('POST', '/api/ai/test', { id: pid, baseUrl: 'https://attacker.example', model: 'gpt-4o-mini' });
      assert.strictEqual(aiSteal.status, 400);
      assert.strictEqual((await req('DELETE', `/api/ai/providers/${pid}`)).status, 200);

      // 5) 开启敏感操作二次验密后，导出/读 Turnstile/清日志未验密均返回 403
      assert.strictEqual((await req('POST', '/api/settings', { 敏感操作二次验密: true })).status, 200);
      const expBlk = await req('POST', '/api/export', { 口令: 'StrongPass123456' });
      assert.strictEqual(expBlk.status, 403);
      assert.strictEqual(expBlk.json.需验证密码, true);
      const secBlk = await req('GET', '/api/settings/turnstile-secret');
      assert.strictEqual(secBlk.status, 403);
      assert.strictEqual(secBlk.json.需验证密码, true);
      const clrBlk = await req('POST', '/api/logs/clear-errors');
      assert.strictEqual(clrBlk.status, 403);
      assert.strictEqual(clrBlk.json.需验证密码, true);
      assert.strictEqual((await req('POST', '/api/settings', { 敏感操作二次验密: false, 验证密码: 'newpass456' })).status, 200);

      // 6) 查询月份补零归一化 + fix-rentday 夹紧 2 月 31 号 + 前端半值远离零舍入
      const billsNorm = await req('GET', '/api/bills?month=2028-3&房号=908B');
      assert.strictEqual(billsNorm.status, 200);
      assert.ok(Array.isArray(billsNorm.json) && billsNorm.json.some(x => x.房号 === '908B'));
      const fixDay = await req('POST', '/api/audit/fix-rentday', { 月份: '2026-02', 房号: '908B', 日: 31 });
      assert.strictEqual(fixDay.status, 200);
      assert.strictEqual(fixDay.json.交租日, 28);

      const vm = require('vm');
      const sb = {
        console, Math, Date, Number, String, Array, Object, Set, Map, JSON, RegExp, Error, Promise, URLSearchParams, Intl,
        setTimeout: () => {}, clearTimeout: () => {}, localStorage: { getItem: () => null, setItem: () => {} },
        sessionStorage: { getItem: () => null, setItem: () => {} },
        location: { replace: () => {}, reload: () => {} },
        document: { documentElement: { setAttribute: () => {} }, body: { classList: { toggle: () => {}, add: () => {}, remove: () => {} } }, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null, addEventListener: () => {} },
        window: {}
      };
      sb.window = sb;
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'core.js'), 'utf8'), sb, { filename: 'core.js' });
      assert.strictEqual(vm.runInNewContext('数字(-100.5)', sb), '-101');
      assert.strictEqual(vm.runInNewContext('精金额(1.005)', sb), '1.01');
    });

    await test('37. 平账说明与事后账务批注：未锁/已锁快照月及退房记录可批注且不进租客账单', async () => {
      // 1) 平账时带入账务备注
      const flat = await req('POST', '/api/bills/collect', { 房号: '908B', 月份: '2028-03', 平账: true, 账务备注: '租客尾差1元免收抹零' });
      assert.strictEqual(flat.status, 200);
      const bBeforeLock = (await req('GET', '/api/bills?month=2028-03&房号=908B')).json.find(x => x.房号 === '908B');
      assert.strictEqual(bBeforeLock.状态, '已核收');
      assert.strictEqual(bBeforeLock.账务备注, '租客尾差1元免收抹零');

      // 2) 切月锁定 2028-03 后，事后通过 /api/bills/note 修改账务备注（不解锁、不动金额）
      const settleRes = await req('POST', '/api/settle', { 月份: '2028-03', 忽略未抄表: true, 强制覆盖: true });
      assert.strictEqual(settleRes.status, 200);
      const noteLocked = await req('POST', '/api/bills/note', { 房号: '908B', 月份: '2028-03', 账务备注: '锁月后复核补充：免收尾差已确认' });
      assert.strictEqual(noteLocked.status, 200);
      assert.strictEqual(noteLocked.json.ok, true);
      const bAfterLock = (await req('GET', '/api/bills?month=2028-03&房号=908B')).json.find(x => x.房号 === '908B');
      assert.strictEqual(bAfterLock.账务备注, '锁月后复核补充：免收尾差已确认');
      assert.strictEqual(bAfterLock.实收, bBeforeLock.实收, '账务批注绝不能改动实收金额');
      assert.strictEqual(bAfterLock.应付租金, bBeforeLock.应付租金, '账务批注绝不能改动应付金额');

      // 3) 写死历史汇总月（如 2024-03 仅有汇总无快照）应拒绝批注；入住前无账单的未锁定月也拒绝建幽灵记录
      const dataPath37 = path.join(TMP_DIR, '数据.json');
      const raw37 = JSON.parse(fs.readFileSync(dataPath37, 'utf8'));
      raw37.历史总账单 = Array.isArray(raw37.历史总账单) ? raw37.历史总账单 : [];
      if (!raw37.历史总账单.some(h => h.月份 === '2024-03')) {
        raw37.历史总账单.push({ 月份: '2024-03', 月租: 1000, 日租: 0, 支出: 0 });
      }
      fs.writeFileSync(dataPath37, JSON.stringify(raw37, null, 2), 'utf8');
      const futureT37 = new Date(Date.now() + 3000);
      fs.utimesSync(dataPath37, futureT37, futureT37);
      const deadNote = await req('POST', '/api/bills/note', { 房号: '908B', 月份: '2024-03', 账务备注: '测试写死月' });
      assert.strictEqual(deadNote.status, 400);
      const preCheckinNote = await req('POST', '/api/bills/note', { 房号: '908B', 月份: '2026-05', 账务备注: '入住前测试' });
      assert.strictEqual(preCheckinNote.status, 404);

      // 4) 退房记录批注接口
      const cos = (await req('GET', '/api/checkouts')).json;
      assert.ok(Array.isArray(cos) && cos.length > 0, '应存在测试退房记录');
      const coId = cos[0].id;
      const coNote = await req('POST', `/api/checkouts/${coId}/note`, { 账务备注: '前任退房超租按天折算并线下结清' });
      assert.strictEqual(coNote.status, 200);
      assert.strictEqual(coNote.json.账务备注, '前任退房超租按天折算并线下结清');
      const cosAfter = (await req('GET', '/api/checkouts')).json.find(x => Number(x.id) === Number(coId));
      assert.strictEqual(cosAfter.账务备注, '前任退房超租按天折算并线下结清');

      // 5) 严格隔离校验：租客账单与分享账单源码绝不能输出内部账务备注
      const billsSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'bills.js'), 'utf8');
      const shareSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'share-bill.js'), 'utf8');
      assert.ok(!billsSrc.includes('账务备注'), 'bills.js 不得包含内部账务备注展示');
      assert.ok(!shareSrc.includes('账务备注'), 'share-bill.js 不得包含内部账务备注展示');
    });

    await test('38. 自动化核算事务会话：修改日租/支出/月租后点取消 100% 回滚（含回收站与日志），确认后持久生效', async () => {
      // 确保使用未锁定的 2028-04 作为测试当前月，并预置基线日租与支出流水
      const curM = '2028-04';
      assert.strictEqual((await req('POST', '/api/settings', { 当前月份: curM })).status, 200);
      await req('POST', '/api/houses', { 房号: '881', 房型: '日租' });
      const dSeed = await req('POST', '/api/daily', { 日期: `${curM}-02`, 房号: '881', 金额: 180, 入住天数: 1, 房型: '全天', 客人: '测A' });
      assert.strictEqual(dSeed.status, 200);
      const tSeed = await req('POST', '/api/transactions', { 日期: `${curM}-02`, 事项: '核算回滚测试支出', 金额: 95 });
      assert.strictEqual(tSeed.status, 200);

      const snapBefore = (await req('GET', '/api/all')).json;
      const baseDailyJson = JSON.stringify(snapBefore.daily);
      const baseTxJson = JSON.stringify(snapBefore.transactions);
      const baseBillsJson = JSON.stringify(snapBefore.bills);
      const baseLogLen = (snapBefore.操作日志 || []).length;
      const dId = dSeed.json.id;
      const tId = tSeed.json.id;

      // 1) 开启核算会话 → 试算改日租、加日租、删支出（会写回收站与日志）、改月租实收
      const beg1 = await req('POST', '/api/audit-month/session/begin', { 月份: curM });
      assert.strictEqual(beg1.status, 200);
      assert.ok(beg1.json.token);
      assert.strictEqual(beg1.json.核算.会话已修改, false);

      assert.strictEqual((await req('PUT', `/api/daily/${dId}`, { 金额: 999, 核算修正: true })).status, 200);
      assert.strictEqual((await req('POST', '/api/daily', { 日期: `${curM}-03`, 房号: '881', 金额: 220, 入住天数: 1, 房型: '全天', 客人: '' })).status, 200);
      assert.strictEqual((await req('DELETE', `/api/transactions/${tId}`)).status, 200);
      assert.strictEqual((await req('POST', '/api/bills/collect', { 房号: '908B', 月份: curM, 实收: 555 })).status, 200);

      const midAudit = await req('POST', '/api/audit-month', { 月份: curM });
      assert.strictEqual(midAudit.status, 200);
      assert.strictEqual(midAudit.json.会话已修改, true, '试算修改后 会话已修改 必须为 true');

      // 2) 点击「取消」：全量回滚至进入前
      const cancel1 = await req('POST', '/api/audit-month/session/cancel', { token: beg1.json.token });
      assert.strictEqual(cancel1.status, 200);
      assert.strictEqual(cancel1.json.已还原, true);

      const afterCancel = (await req('GET', '/api/all')).json;
      assert.strictEqual(JSON.stringify(afterCancel.daily), baseDailyJson, '取消后日租必须 100% 还原');
      assert.strictEqual(JSON.stringify(afterCancel.transactions), baseTxJson, '取消后支出必须 100% 还原');
      assert.strictEqual(JSON.stringify(afterCancel.bills), baseBillsJson, '取消后月租账单必须 100% 还原');
      assert.strictEqual((afterCancel.操作日志 || []).length, baseLogLen, '取消后操作日志必须一并还原不留试算垃圾');

      // 3) 开启第二次会话 → 修改日租 → 显式 commit 确认保存，不再被 cancel 回滚
      const beg2 = await req('POST', '/api/audit-month/session/begin', { 月份: curM });
      assert.strictEqual(beg2.status, 200);
      assert.strictEqual((await req('PUT', `/api/daily/${dId}`, { 金额: 280, 核算修正: true })).status, 200);
      const cmt = await req('POST', '/api/audit-month/session/commit', { token: beg2.json.token });
      assert.strictEqual(cmt.status, 200);
      assert.strictEqual(cmt.json.已保存, true);

      const noRollback = await req('POST', '/api/audit-month/session/cancel', { 清理残留: true });
      assert.strictEqual(noRollback.status, 200);
      assert.strictEqual(noRollback.json.已还原, false, '已确认保存的数据绝不得再被清理残留误回滚');
      const dCommitted = (await req('GET', '/api/all')).json.daily.find(x => x.id === dId);
      assert.strictEqual(dCommitted.金额, 280);

      // 4) 开启第三次会话 → 修改但不保存 → 模拟页面刷新调 清理残留:true 自动还原至 280
      const beg3 = await req('POST', '/api/audit-month/session/begin', { 月份: curM });
      assert.strictEqual(beg3.status, 200);
      assert.strictEqual((await req('PUT', `/api/daily/${dId}`, { 金额: 666, 核算修正: true })).status, 200);
      const reloadCancel = await req('POST', '/api/audit-month/session/cancel', { 清理残留: true });
      assert.strictEqual(reloadCancel.status, 200);
      assert.strictEqual(reloadCancel.json.已还原, true);
      const dRestored = (await req('GET', '/api/all')).json.daily.find(x => x.id === dId);
      assert.strictEqual(dRestored.金额, 280);
    });

    await test('39. 设置中心四维架构：运营配置/安全与灾备/系统与维护渲染无异常且旧路由自动兼容映射', async () => {
      const vm = require('vm');
      const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      for (const label of ['个性设置', '运营配置', '安全与灾备', '系统与维护']) {
        assert.ok(htmlSrc.includes(`<span class="菜单字">${label}</span>`), `左侧导航应包含「${label}」`);
      }

      const jsDir = path.join(__dirname, '..', 'public', 'js');
      const order = [...htmlSrc.matchAll(/<script\s+src="js\/([^"?]+)/g)].map(m => m[1]);
      const noop = () => {};
      const el = () => ({
        style: { setProperty: noop }, hidden: false, classList: { toggle: noop, add: noop, remove: noop }, dataset: {},
        toggleAttribute: noop, addEventListener: noop, querySelectorAll: () => [], querySelector: () => null,
        getAttribute: () => '', setAttribute: noop, innerHTML: '', textContent: '', value: ''
      });
      const mockFetch = async (url) => {
        const u = String(url);
        const mk = (data) => ({ ok: true, status: 200, json: async () => data });
        if (u.includes('/api/houses')) return mk([{ id: 1, 房号: '201', 房型: '月租' }]);
        if (u.includes('/api/rooms')) return mk([]);
        if (u.includes('/api/roomstatus')) return mk({ 房间: [] });
        if (u.includes('/api/account')) return mk({ 用户名: 'admin', totpEnabled: true, 恢复码剩余: 6 });
        if (u.includes('/api/ai/providers')) return mk({ autoFallback: true, providers: [] });
        if (u.includes('/api/sessions')) return mk({ 列表: [{ sid: 's1', 设备: 'Chrome', ip: '127.0.0.1', 当前设备: true }] });
        if (u.includes('/api/digest/config')) return mk({ enabled: false, hasToken: false, tokenMask: '' });
        if (u.includes('/api/backup/offsite')) return mk({ 配置: { enabled: true, url: 'https://dav.example.com/bak', username: 'u', hasPassword: true, lastSyncOk: true, lastSyncAt: '2026-12-09 01:00' }, 演练: { 通过: true, 审计通过数: 8, 审计总数: 8 } });
        if (u.includes('/api/version')) return mk({ 版本: '2.2.2', 提交: '4d54cec', 日期: '2026-12-09' });
        if (u.includes('/api/recycle-bin')) return mk({ 列表: [{ 回收id: 9, 类型: '支出', 标题: '测试误删', 删除时间: '2026-12-09' }] });
        if (u.includes('/api/update/history')) return mk({ ok: false });
        if (u.includes('/api/logs')) return mk({ 操作日志: [], 系统错误日志: [] });
        if (u.includes('/api/summary')) return mk({ 数据不齐: [], 欠费: [], 空置: [], 月租已收: 0, 日租已收: 0, 支出: 0, 工资: 0, 合计: 0 });
        if (u.includes('/api/all')) return mk({ settings: { 当前月份: '2026-03', 水价: 5, 电价: 1.5, 钟点房默认价: 60, 自动备份已启用: true }, 房源: [], rooms: [], meters: [], bills: [], daily: [], transactions: [], 退房记录: [], 历史总账单: [], 预缴记录: [], 月度快照: [], 备忘录: [], 日租房态: [] });
        return mk([]);
      };
      const sandbox = {
        console, Math, Date, Number, String, Array, Object, Set, Map, JSON, RegExp, Error, Promise, URLSearchParams, Intl,
        setTimeout: noop, clearTimeout: noop, setInterval: noop, clearInterval: noop, requestAnimationFrame: noop,
        fetch: mockFetch,
        localStorage: { getItem: () => null, setItem: noop },
        sessionStorage: { getItem: () => null, setItem: noop },
        history: { pushState: noop, replaceState: noop },
        location: { replace: noop, reload: noop, hash: '' },
        document: {
          documentElement: { setAttribute: noop, style: { setProperty: noop } },
          body: { classList: { toggle: noop, add: noop, remove: noop }, insertAdjacentHTML: noop },
          getElementById: () => el(), querySelectorAll: () => [], querySelector: () => null, addEventListener: noop
        },
        window: {},
        全局: {
          settings: { 当前月份: '2026-03', 水价: 5, 电价: 1.5, 钟点房默认价: 60, 自动备份已启用: true },
          月度快照: [], 历史总账单: [], bills: [], daily: [], transactions: [], 回收站: []
        }
      };
      sandbox.window = sandbox;
      const ctx = vm.createContext(sandbox);
      for (const f of order) {
        vm.runInContext(fs.readFileSync(path.join(jsDir, f), 'utf8'), ctx, { filename: f });
      }
      // 还原测试全局（main.js 顶部会覆盖全局但 fetch 返回同一口径，补全水电默认参数）
      vm.runInContext(`全局.settings = Object.assign({ 当前月份: '2026-03', 水价: 5, 电价: 1.5, 钟点房默认价: 60, 自动备份已启用: true }, 全局.settings || {});`, ctx);

      // 0) 个性设置：全站统一 .高设页头 + 下划线 .高设页签栏 + 四大清晰页签（工作台默认隐藏登录预览）
      const themeHtml = await vm.runInContext(`设置_主题()`, ctx);
      for (const piece of ['class="高设页头"', '<h1>个性设置</h1>', 'class="高设页签栏"', '工作台主题', '登录页背景与品牌', '登录表单与挂件', '装饰与自定义 CSS', '外设操作卡', '外设放大预览()']) {
        assert.ok(themeHtml.includes(piece), `个性设置应包含「${piece}」`);
      }
      const themeLegacy = vm.runInContext(`(() => { 外设切标签('logo'); return 外设当前标签; })()`, ctx);
      assert.strictEqual(themeLegacy, 'login-bg', '旧个性页签键名应自动映射到新页签');

      // 1) 运营配置：4 个页签均可正常渲染，且「报表导出」归入运营配置
      for (const tab of ['账期与锁月', '计费与成本', '房源档案', '报表导出']) {
        const htmlOut = await vm.runInContext(`(async () => { 高级设置页签 = '${tab}'; return await 设置_参数(); })()`, ctx);
        assert.ok(htmlOut.includes('<h1>运营配置</h1>'), `${tab} 应渲染在运营配置下`);
        if (tab === '报表导出') assert.ok(htmlOut.includes('月度财务报表导出') && htmlOut.includes('id="导类型"'), '报表导出应在运营配置中渲染');
      }

      // 2) 安全与灾备：正常无冗余四格/提醒条，密钥未解锁或同步异常时按需浮现单行快捷处理条
      const secHtml = await vm.runInContext(`设置_安全()`, ctx);
      assert.ok(!secHtml.includes('安全态势四格') && !secHtml.includes('安全提醒条'), '正常状态下安全与灾备不应展示多余的态势卡或提醒条');
      for (const piece of ['身份认证与防护策略', '加密备份与灾备', '自动异地加密备份（WebDAV）', '恢复演练校验', 'API 与外部连接', '安全面板_密码', '安全面板_ts']) {
        assert.ok(secHtml.includes(piece), `安全与灾备应包含「${piece}」`);
      }
      const secWarnHtml = await vm.runInContext(`(async () => { 全局.settings.自动备份已启用 = false; return await 设置_安全(); })()`, ctx);
      assert.ok(secWarnHtml.includes('安全提醒条') && secWarnHtml.includes('立即输入密钥'), '备份密钥未解锁时应按需出现单行快捷解锁提醒条');

      // 3) 系统与维护：页签顺序 误删回收站 → 系统回归测试 → 运行与审计日志 → 关于与更新（含备案）
      const sysHtml = await vm.runInContext(`设置_关于()`, ctx);
      const idxRec = sysHtml.indexOf('误删回收站');
      const idxTest = sysHtml.indexOf('系统回归测试');
      const idxLog = sysHtml.indexOf('运行与审计日志');
      const idxAbout = sysHtml.indexOf('关于与更新');
      assert.ok(idxRec > 0 && idxRec < idxTest && idxTest < idxLog && idxLog < idxAbout, '系统与维护页签顺序必须为：回收站 → 回归测试 → 日志 → 关于与更新');
      assert.ok(sysHtml.includes('id="设ICP备案"') && sysHtml.includes('id="安全回归运行钮"'), '系统与维护应包含回归测试终端与底部备案设置');

      // 4) 旧历史 hash 自动兼容映射到新四维目录
      const mapCheck = vm.runInContext(`(() => {
        const res = [];
        location.hash = '#' + encodeURIComponent('设置/参数/日志'); 恢复当前路由(); res.push(设置节点 + ':' + 关于页签);
        location.hash = '#' + encodeURIComponent('设置/参数/备案信息'); 恢复当前路由(); res.push(设置节点 + ':' + 关于页签);
        location.hash = '#' + encodeURIComponent('设置/安全/test'); 恢复当前路由(); res.push(设置节点 + ':' + 关于页签);
        location.hash = '#' + encodeURIComponent('设置/关于/backup'); 恢复当前路由(); res.push(设置节点 + ':' + 安全设置页签);
        location.hash = '#' + encodeURIComponent('设置/参数/变量设置'); 恢复当前路由(); res.push(设置节点 + ':' + 高级设置页签);
        location.hash = '#' + encodeURIComponent('设置/主题/form'); 恢复当前路由(); res.push(设置节点 + ':' + 外设当前标签);
        return res;
      })()`, ctx);
      assert.deepStrictEqual(Array.from(mapCheck), ['关于:logs', '关于:about', '关于:test', '安全:backup', '参数:计费与成本', '主题:login-ui']);

      // 5) 事项便签双主题与主色调适配核验
      const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      for (const token of [':root[data-theme="dark"] .mb-win', ':root[data-theme="dark"] .paper-pure', ':root[data-theme="dark"] .paper-rice', ':root[data-theme="dark"] .paper-linen', ':root[data-theme="dark"] .paper-dot', ':root[data-theme="dark"] .paper-cream', 'var(--accent)', 'var(--accent-fg)']) {
        assert.ok(cssSrc.includes(token), `style.css 应包含事项便签主题/主色调规则「${token}」`);
      }
      assert.ok(/\.mb-save-btn\s*\{[^}]*background:\s*var\(--accent\)[^}]*color:\s*var\(--accent-fg\)/.test(cssSrc), '.mb-save-btn 应联动主色调');
      assert.ok(/\.mb-chk\.checked\s*\{[^}]*background:\s*var\(--accent\)[^}]*color:\s*var\(--accent-fg\)/.test(cssSrc), '.mb-chk.checked 应联动主色调与对比前景色');
      const memoSrc = fs.readFileSync(path.join(jsDir, 'memo-board.js'), 'utf8');
      assert.ok(!memoSrc.includes('stroke="white"'), 'memo-board.js 不得写死 stroke="white"');
      const todoPreview = vm.runInContext(`写板渲染MD('- [x] 测试待办')`, ctx);
      assert.ok(todoPreview.includes('stroke="currentColor"'), '写板渲染待办勾选框应继承 currentColor');
    });

    await test('40. 退房预览与结算优化：未交押金剔除、按交齐状态自动选水电起度、协商房租及多收转留存', async () => {
      assert.strictEqual((await req('POST', '/api/settings', { 当前月份: '2028-04', 水价: 5, 电价: 1.3 })).status, 200);
      for (const h of ['918', '919', '920']) {
        assert.strictEqual((await req('POST', '/api/houses', { 房号: h, 房型: '月租' })).status, 200);
      }

      // 1) 场景 A（同 901）：2028-04-07 入住（已交押金 100 + 待补押金 900），2028-05 抄表 209/6045 并滚存 100，2028-06 抄表 226/6241 未交齐
      assert.strictEqual((await req('POST', '/api/rooms', {
        房号: '918', 租客姓名: '欠费退房客', 月租金: 1000, 管理费: 20,
        押金: 100, 房卡押金: 0, 待补押金: 900, 水表底度: 193, 电表底度: 5832, 入住日: '2028-04-07'
      })).status, 200);
      assert.strictEqual((await req('POST', '/api/rooms', {
        房号: '919', 租客姓名: '交齐退房客', 月租金: 1000, 管理费: 20,
        押金: 1000, 房卡押金: 0, 水表底度: 100, 电表底度: 500, 入住日: '2028-04-07'
      })).status, 200);
      assert.strictEqual((await req('POST', '/api/rooms', {
        房号: '920', 租客姓名: '多收留存客', 月租金: 1000, 管理费: 20,
        押金: 500, 房卡押金: 0, 水表底度: 10, 电表底度: 100, 入住日: '2028-04-07'
      })).status, 200);

      // 进入 2028-05 录上期抄表，并给 918 设置结转 100 到 2028-06
      assert.strictEqual((await req('POST', '/api/settings', { 当前月份: '2028-05' })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '918', 日期: '2028-05-07', 水表: 209, 电表: 6045 })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '919', 日期: '2028-05-07', 水表: 110, 电表: 550 })).status, 200);
      const dataPath40 = path.join(TMP_DIR, '数据.json');
      const raw40 = JSON.parse(fs.readFileSync(dataPath40, 'utf8'));
      const b918May = raw40.bills.find(b => b.房号 === '918' && b.月份 === '2028-05') || { 房号: '918', 月份: '2028-05' };
      if (!raw40.bills.includes(b918May)) raw40.bills.push(b918May);
      b918May.转下月 = 100;
      raw40.bills.push({ 房号: '918', 月份: '2028-06', 结转: 100, 实收: 0, 补缴: 0, 房间损耗: 0, 转下月: 0, 已发送: true });
      fs.writeFileSync(dataPath40, JSON.stringify(raw40, null, 2), 'utf8');
      const ft40 = new Date(Date.now() + 4000);
      fs.utimesSync(dataPath40, ft40, ft40);

      // 进入 2028-06 录本期抄表并验证退房预览与结算
      assert.strictEqual((await req('POST', '/api/settings', { 当前月份: '2028-06' })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '918', 日期: '2028-06-07', 水表: 226, 电表: 6241 })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '919', 日期: '2028-06-07', 水表: 120, 电表: 600 })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '920', 日期: '2028-06-07', 水表: 15, 电表: 150 })).status, 200);

      // 校验 918 预览：未交齐 → 默认取上月底度 209/6045，已交押金 100，待补押金 900
      const pv918 = await req('GET', '/api/checkout/preview?房号=918&日期=2028-06-18');
      assert.strictEqual(pv918.status, 200);
      assert.strictEqual(pv918.json.已交押金, 100);
      assert.strictEqual(pv918.json.待补押金, 900);
      assert.strictEqual(pv918.json.起度来源, '上月底度');
      assert.strictEqual(pv918.json.默认起水, 209);
      assert.strictEqual(pv918.json.默认起电, 6045);
      assert.strictEqual(pv918.json.账单.已交齐, false);
      assert.strictEqual(pv918.json.账单.结转, 100);
      assert.strictEqual(pv918.json.账单.合同月租金, 1000);

      // 918 退房（水电 209→230 / 6045→6280 = 105 + 305.5 = 410.5，结转 100 + 协商房租 367 = 467；100 - 410.5 - 467 = -777.5 → -778）
      const co918 = await req('POST', '/api/checkout', {
        房号: '918', 日期: '2028-06-18',
        上月水底: 209, 上月电底: 6045, 退房水底: 230, 退房电底: 6280,
        退押金: true, 退房卡押金: false, 退房卫生费: 0, 房间损耗: 0, 留存金额: 0,
        欠款对冲: 467,
        欠款对冲明细: {
          上月结转: 100, 本期房租: 367, 本期管理费: 0, 原账单损耗: 0, 其它补扣: 0,
          已收抵扣: 0, 多收转留存: 0, 起度来源: '上月底度', 本月已抄水底: 226, 本月已抄电底: 6241
        }
      });
      assert.strictEqual(co918.status, 200);
      assert.strictEqual(co918.json.退入金额, -778);
      assert.strictEqual(co918.json.流水id, undefined);
      assert.deepStrictEqual(co918.json.未交押金快照, { 押金: 900, 房卡押金: 0 });
      assert.strictEqual(co918.json.欠款对冲明细.本期房租, 367);
      assert.ok(((await req('GET', '/api/all')).json.settings.空置脏房 || []).includes('918'), '918 退房后应进入空置脏房');

      // 校验 919 核收后预览：已交齐 → 默认取本月底度 120/600；并测多条其它补扣项校验与落库
      assert.strictEqual((await req('POST', '/api/bills/collect', { 房号: '919', 月份: '2028-06', 强制: true, 实收: 1135 })).status, 200);
      const pv919 = await req('GET', '/api/checkout/preview?房号=919&日期=2028-06-18');
      assert.strictEqual(pv919.status, 200);
      assert.strictEqual(pv919.json.账单.已交齐, true);
      assert.strictEqual(pv919.json.起度来源, '本月底度');
      assert.strictEqual(pv919.json.默认起水, 120);
      assert.strictEqual(pv919.json.默认起电, 600);

      const badItems919 = await req('POST', '/api/checkout', {
        房号: '919', 日期: '2028-06-18',
        上月水底: 120, 上月电底: 600, 退房水底: 120, 退房电底: 600,
        欠款对冲: 50,
        欠款对冲明细: {
          上月结转: 0, 本期房租: 0, 本期管理费: 0, 原账单损耗: 0, 其它补扣: 50, 已收抵扣: 0, 多收转留存: 0,
          其它补扣项: [{ 说明: '门禁卡', 金额: 20 }, { 说明: '钥匙', 金额: 10 }]
        }
      });
      assert.strictEqual(badItems919.status, 400);

      const okCo919 = await req('POST', '/api/checkout', {
        房号: '919', 日期: '2028-06-18',
        上月水底: 120, 上月电底: 600, 退房水底: 120, 退房电底: 600,
        退押金: true, 退房卡押金: false, 退房卫生费: 20, 房间损耗: 0,
        欠款对冲: 80,
        欠款对冲明细: {
          上月结转: 0, 本期房租: 0, 本期管理费: 0, 房租含管理费: true, 原账单损耗: 0, 其它补扣: 80,
          其它说明: '门禁卡；床垫污渍', 已收抵扣: 0, 多收转留存: 0, 起度来源: '本月底度',
          其它补扣项: [{ 说明: '门禁卡', 金额: 30 }, { 说明: '床垫污渍', 金额: 50 }]
        }
      });
      assert.strictEqual(okCo919.status, 200);
      assert.strictEqual(okCo919.json.退入金额, 900);
      assert.strictEqual(okCo919.json.欠款对冲明细.其它补扣项.length, 2);
      assert.strictEqual(okCo919.json.欠款对冲明细.房租含管理费, true);

      // 校验 920 无结转部分实收 600：先测明细篡改 400，再测多收转留存 300 精确入留存
      assert.strictEqual((await req('POST', '/api/bills/collect', { 房号: '920', 月份: '2028-06', 实收: 600, 强制: false })).status, 200);
      const pv920 = await req('GET', '/api/checkout/preview?房号=920&日期=2028-06-18');
      assert.strictEqual(pv920.status, 200);
      assert.strictEqual(pv920.json.账单.已交齐, false);
      assert.strictEqual(pv920.json.起度来源, '上月底度');
      assert.strictEqual(pv920.json.默认起水, 10);
      assert.strictEqual(pv920.json.默认起电, 100);
      assert.strictEqual(pv920.json.账单.已收非押金, 600);

      const badCo920 = await req('POST', '/api/checkout', {
        房号: '920', 日期: '2028-06-18',
        上月水底: 10, 上月电底: 100, 退房水底: 15, 退房电底: 150,
        欠款对冲: 99,
        欠款对冲明细: { 上月结转: 0, 本期房租: 300, 本期管理费: 0, 原账单损耗: 0, 其它补扣: 0, 已收抵扣: 600, 多收转留存: 300 }
      });
      assert.strictEqual(badCo920.status, 400);

      const okCo920 = await req('POST', '/api/checkout', {
        房号: '920', 日期: '2028-06-18',
        上月水底: 10, 上月电底: 100, 退房水底: 15, 退房电底: 150,
        退押金: true, 退房卡押金: false, 留存金额: 300, 留存说明: '本月多收转留存 ¥300',
        欠款对冲: 0,
        欠款对冲明细: { 上月结转: 0, 本期房租: 300, 本期管理费: 0, 原账单损耗: 0, 其它补扣: 0, 已收抵扣: 600, 多收转留存: 300, 起度来源: '上月底度' }
      });
      assert.strictEqual(okCo920.status, 200);
      assert.strictEqual(okCo920.json.退入金额, 710);
      assert.strictEqual(okCo920.json.欠款对冲, 0);
      assert.strictEqual(okCo920.json.欠款对冲明细.多收转留存, 300);
    });

    await test('41. 前端切页导航与弱网竞态：初始化排队、早鸟暂存、乱序防护、失败回滚重试、窄屏取消与超时中止', async () => {
      const vm = require('vm');
      const jsDir = path.join(__dirname, '..', 'public', 'js');
      const coreCode = fs.readFileSync(path.join(jsDir, 'core.js'), 'utf8');
      const overviewCode = fs.readFileSync(path.join(jsDir, 'overview.js'), 'utf8');
      const mainCode = fs.readFileSync(path.join(jsDir, 'main.js'), 'utf8');

      const makeClassList = (initial = []) => {
        const set = new Set(initial);
        return {
          add: (...cls) => cls.forEach(c => set.add(c)),
          remove: (...cls) => cls.forEach(c => set.delete(c)),
          toggle: (c, force) => {
            if (force === undefined) {
              if (set.has(c)) { set.delete(c); return false; }
              set.add(c); return true;
            }
            if (force) set.add(c); else set.delete(c);
            return Boolean(force);
          },
          contains: c => set.has(c),
        };
      };

      const 创建导航沙箱 = ({ 初始hash = '', 预设待切页 = null, 初始宽 = 1280, fetchHandler, renderHandler, 加载总览模块 = false } = {}) => {
        const noop = () => {};
        const 页面名称映射 = { '总览': '经营概览', '房间': '房间档案', '抄表': '水电抄表', '退房': '退房' };
        const 导航按钮表 = new Map();
        for (const [page, label] of Object.entries(页面名称映射)) {
          const btn = {
            dataset: { page },
            classList: makeClassList(page === '总览' ? ['激活'] : []),
            querySelector: sel => (sel === '.菜单字' ? { textContent: label } : null),
            closest: sel => (sel === 'button[data-page]' ? btn : null),
          };
          导航按钮表.set(page, btn);
        }
        const 侧边栏监听 = [];
        const 侧边栏 = {
          addEventListener: (ev, fn) => { if (ev === 'click') 侧边栏监听.push(fn); },
          querySelectorAll: sel => (String(sel).includes('button[data-page]') ? [...导航按钮表.values()] : []),
          async clickPage(page) {
            const btn = 导航按钮表.get(page);
            assert.ok(btn, `缺少测试菜单按钮: ${page}`);
            const ev = { target: { closest: sel => (sel === 'button[data-page]' ? btn : null) } };
            for (const fn of 侧边栏监听) await fn(ev);
          },
        };
        const 内容 = { id: '内容', dataset: {}, style: {}, classList: makeClassList(), innerHTML: '', offsetHeight: 400 };
        const 提示 = { id: '提示', classList: makeClassList(), textContent: '' };
        const 当前页标题 = { id: '当前页标题', textContent: '经营概览' };
        const 顶部元素 = [];
        const body = {
          classList: makeClassList(),
          insertAdjacentHTML: noop,
          appendChild: el => { 顶部元素.push(el); return el; },
        };
        const windowListeners = new Map();
        const storage = new Map();
        const sandbox = {
          console, Math, Date, Number, String, Array, Object, Set, Map, JSON, RegExp, Error, Promise, URLSearchParams, Intl, AbortController,
          setTimeout, clearTimeout, setInterval: noop, clearInterval: noop,
          requestAnimationFrame: fn => fn(),
          innerWidth: 初始宽,
          scrollY: 0,
          scrollTo: noop,
          localStorage: { getItem: k => storage.get('l:' + k) ?? null, setItem: (k, v) => storage.set('l:' + k, String(v)) },
          sessionStorage: { getItem: k => storage.get('s:' + k) ?? null, setItem: (k, v) => storage.set('s:' + k, String(v)) },
          location: { replace: noop, reload: noop, pathname: '/', hash: 初始hash },
          history: { pushState: noop, replaceState: noop },
          document: {
            documentElement: { setAttribute: noop, scrollTop: 0 },
            body,
            createElement: tag => ({ tagName: String(tag || 'div').toUpperCase(), id: '', className: '', classList: makeClassList(), style: {}, setAttribute: noop, addEventListener: noop, querySelector: () => null }),
            getElementById: id => ({ '侧边栏': 侧边栏, '内容': 内容, '提示': 提示, '当前页标题': 当前页标题 }[id] || null),
            querySelectorAll: sel => (String(sel).includes('button[data-page]') ? [...导航按钮表.values()] : []),
            querySelector: sel => {
              if (sel === '.侧边栏 button[data-page].激活 .菜单字') {
                for (const b of 导航按钮表.values()) {
                  if (b.classList.contains('激活')) return b.querySelector('.菜单字');
                }
              }
              return null;
            },
            addEventListener: noop,
          },
          addEventListener: (ev, fn) => {
            if (!windowListeners.has(ev)) windowListeners.set(ev, []);
            windowListeners.get(ev).push(fn);
          },
          dispatchEvent: noop,
          Event: function(type) { this.type = type; },
          应用主题: noop,
          设置节点: '主题',
          fetch: fetchHandler,
          window: null,
        };
        sandbox.window = sandbox;
        if (预设待切页) sandbox.__待切页 = 预设待切页;

        vm.runInNewContext(coreCode, sandbox, { filename: 'core.js' });
        if (加载总览模块) {
          vm.runInNewContext(overviewCode, sandbox, { filename: 'overview.js' });
        }
        const renderNames = ['渲染总览', '渲染房间', '渲染抄表', '渲染租客账单', '渲染月租', '渲染账单', '渲染日租', '渲染退房', '渲染收支', '渲染设置'];
        const pageMap = { '渲染总览': '总览', '渲染房间': '房间', '渲染抄表': '抄表', '渲染租客账单': '账单', '渲染月租': '月租', '渲染账单': '月度账单', '渲染日租': '日租', '渲染退房': '退房', '渲染收支': '收支', '渲染设置': '设置' };
        if (!加载总览模块) {
          for (const fnName of renderNames) {
            sandbox[fnName] = (box, ctx) => renderHandler(pageMap[fnName], box, ctx);
          }
        } else {
          for (const fnName of renderNames) {
            if (fnName !== '渲染总览') sandbox[fnName] = (box, ctx) => renderHandler(pageMap[fnName], box, ctx);
          }
        }
        vm.runInNewContext(mainCode, sandbox, { filename: 'main.js' });
        const getGlobalMonth = () => vm.runInNewContext('全局 && 全局.settings && 全局.settings.当前月份', sandbox);
        return { sandbox, 侧边栏, 导航按钮表, 内容, 提示, 当前页标题, windowListeners, getGlobalMonth };
      };

      const 等微任务 = (ms = 25) => new Promise(r => setTimeout(r, ms));
      const 标准All响应 = {
        settings: { 当前月份: '2026-03' },
        房源: [{ 房号: '201', 房型: '月租' }],
        rooms: [{ 房号: '201', 租客姓名: '测试客', 入住日: '2026-01-02', 月租金: 1000, 管理费: 50 }],
        meters: [], bills: [], daily: [], transactions: [], 退房记录: [], 历史总账单: [], 预缴记录: [], 月度快照: [], 备忘录: [], 日租房态: [],
      };
      const 通用Fetch = (覆盖All) => async (url) => {
        const u = String(url);
        if (u.includes('/api/now')) return { ok: true, status: 200, text: async () => JSON.stringify({ 时间戳: Date.now() }) };
        if (u.includes('/api/audit-month/session/cancel')) return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
        if (u.includes('/api/all')) return { ok: true, status: 200, text: async () => JSON.stringify(覆盖All || 标准All响应) };
        if (u.includes('/api/summary')) return { ok: true, status: 200, text: async () => JSON.stringify({ 数据不齐: [], 欠费: [], 空置: [], 月租已收: 1000, 日租已收: 0, 支出: 0, 工资: 0, 合计: 1000 }) };
        if (u.includes('/api/bills')) return { ok: true, status: 200, text: async () => JSON.stringify([]) };
        if (u.includes('/api/roomstatus')) return { ok: true, status: 200, text: async () => JSON.stringify({ 房间: [] }) };
        if (u.includes('/api/history')) return { ok: true, status: 200, text: async () => JSON.stringify([]) };
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      };

      // 子项 1：早鸟点击暂存（即使 hash 原本在 抄表，用户点击了 总览 应直接渲染 总览）
      {
        const 调用 = [];
        const env = 创建导航沙箱({
          初始hash: '#' + encodeURIComponent('抄表'),
          预设待切页: { 页: '总览', 设置节点: '' },
          fetchHandler: 通用Fetch(),
          renderHandler: async (page, box, ctx) => {
            调用.push({ page, reuse: Boolean(ctx && ctx.复用刚拉取全局) });
            box.innerHTML = `<div>${page}内容</div>`;
          },
        });
        await 等微任务(40);
        assert.strictEqual(env.sandbox.__导航已就绪, true);
        assert.deepStrictEqual(调用, [{ page: '总览', reuse: true }], '早鸟点击应直接切到目标页并复用全局快照');
      }

      // 子项 2：初始化未完成时切页排队，且初始化完成后只渲染新目标页一次
      {
        let 放行All;
        const 调用 = [];
        const env = 创建导航沙箱({
          fetchHandler: async (url) => {
            if (String(url).includes('/api/all')) {
              return new Promise(resolve => {
                放行All = () => resolve({ ok: true, status: 200, text: async () => JSON.stringify(标准All响应) });
              });
            }
            return 通用Fetch()(url);
          },
          renderHandler: async (page, box) => {
            调用.push({ page, curMonth: env.getGlobalMonth() });
            box.innerHTML = `<div>${page}</div>`;
          },
        });
        await 等微任务(15);
        assert.ok(typeof 放行All === 'function', '初始化应正在等待 /api/all');
        const clickPromise = env.侧边栏.clickPage('房间');
        await 等微任务(25);
        assert.strictEqual(调用.length, 0, '/api/all 未完成前不得带着空全局触发页面渲染');
        放行All();
        await clickPromise;
        await 等微任务(25);
        assert.deepStrictEqual(调用, [{ page: '房间', curMonth: '2026-03' }], '初始化期间切页应只渲染一次目标页且带有完整当前月份');
      }

      // 子项 3 & 4：慢请求乱序不反杀 + 同页加载中不打断 + 失败回滚与二次点击重试 + dataset.page 不提前切走
      {
        const 控制池 = [];
        const env = 创建导航沙箱({
          fetchHandler: 通用Fetch(),
          renderHandler: (page, box, ctx) => {
            return new Promise((resolve, reject) => {
              控制池.push({ page, box, ctx, resolve, reject });
            });
          },
        });
        await 等微任务(25);
        assert.strictEqual(控制池.length, 1);
        assert.strictEqual(控制池[0].page, '总览');
        控制池[0].box.innerHTML = '<div>总览内容</div>';
        控制池[0].resolve();
        await 等微任务(20);
        assert.strictEqual(env.内容.dataset.page, '总览');

        // 切到 抄表（挂起），此时 dataset.page 必须仍保持 总览；在途再点 抄表 不重发渲染；切 总览（快）抢先完成后 抄表 回包不得反杀
        const pMeterSlow = env.侧边栏.clickPage('抄表');
        await 等微任务(10);
        assert.strictEqual(控制池.length, 2);
        assert.strictEqual(env.内容.dataset.page, '总览', '新页异步完成前不得提前切走 dataset.page');
        await env.侧边栏.clickPage('抄表');
        assert.strictEqual(控制池.length, 2, '加载中短时间内连点同一菜单不得取消或重发渲染');

        const pOvFast = env.侧边栏.clickPage('总览');
        await 等微任务(10);
        assert.strictEqual(控制池.length, 3);
        assert.strictEqual(控制池[1].ctx.signal.aborted, true, '切走后旧页面渲染信号必须被中止');
        assert.strictEqual(控制池[1].ctx.有效(), false);
        控制池[2].box.innerHTML = '<div>总览新版</div>';
        控制池[2].resolve();
        await pOvFast;
        assert.strictEqual(env.内容.innerHTML, '<div>总览新版</div>');

        // 模拟旧 抄表 仍滞后 resolve 且试图写入，外加自身正常返回值
        控制池[1].resolve();
        await pMeterSlow;
        assert.strictEqual(env.内容.innerHTML, '<div>总览新版</div>', '过时抄表完成不得覆盖总览内容');
        assert.strictEqual(env.内容.dataset.page, '总览');

        // 再次点 抄表 并让其失败 → 回滚导航态与高亮、不污染内容、再次点击可重试成功
        const pMeterFail = env.侧边栏.clickPage('抄表');
        await 等微任务(10);
        assert.strictEqual(控制池.length, 4);
        控制池[3].reject(new Error('接口返回非 JSON（HTTP 502）'));
        await pMeterFail;
        assert.strictEqual(env.内容.dataset.page, '总览');
        assert.strictEqual(env.内容.innerHTML, '<div>总览新版</div>');
        assert.strictEqual(env.导航按钮表.get('总览').classList.contains('激活'), true, '切换失败后高亮应回滚到当前已渲染页');
        assert.strictEqual(env.导航按钮表.get('抄表').classList.contains('激活'), false);
        assert.strictEqual(env.当前页标题.textContent, '经营概览');
        assert.ok(env.提示.textContent.includes('失败'), '失败后应向用户展示明确提示');

        // 失败后立即重点 抄表 必须允许重试（不能死锁）
        const pMeterRetry = env.侧边栏.clickPage('抄表');
        await 等微任务(10);
        assert.strictEqual(控制池.length, 5, '切换失败后重点同一菜单应能重新发起渲染');
        控制池[4].box.innerHTML = '<div>抄表重试成功</div>';
        控制池[4].resolve();
        await pMeterRetry;
        assert.strictEqual(env.内容.dataset.page, '抄表');
        assert.strictEqual(env.内容.innerHTML, '<div>抄表重试成功</div>');
      }

      // 子项 5：窄屏 185ms 抽屉关闭延迟期间改点另一菜单，前一次切页取消
      {
        const 渲染列表 = [];
        const env = 创建导航沙箱({
          初始宽: 390,
          fetchHandler: 通用Fetch(),
          renderHandler: async (page, box) => {
            渲染列表.push(page);
            box.innerHTML = `<div>${page}</div>`;
          },
        });
        await 等微任务(25);
        渲染列表.length = 0;
        env.sandbox.document.body.classList.add('抽屉开');
        const pRoom = env.侧边栏.clickPage('房间');
        await 等微任务(30);
        env.sandbox.document.body.classList.add('抽屉开');
        const pCheckout = env.侧边栏.clickPage('退房');
        await Promise.all([pRoom, pCheckout]);
        assert.deepStrictEqual(渲染列表, ['退房'], '窄屏抽屉延迟期间被后续点击取代的前一次切页不应再执行');
      }

      // 子项 6：api() 超时、外部 AbortSignal、timeout: 0 与 unhandledrejection AbortError 过滤
      {
        let 上报次数 = 0;
        const env = 创建导航沙箱({
          fetchHandler: async (url, opts) => {
            const u = String(url);
            if (u.includes('/api/logs/client-error')) { 上报次数++; return { ok: true, status: 200, text: async () => '{}' }; }
            if (u.includes('/api/hang')) {
              return new Promise((resolve, reject) => {
                if (opts && opts.signal) {
                  if (opts.signal.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); return; }
                  opts.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
                }
              });
            }
            if (u.includes('/api/slow-ok')) {
              await 等微任务(50);
              return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
            }
            return 通用Fetch()(url);
          },
          renderHandler: async (page, box) => { box.innerHTML = `<div>${page}</div>`; },
        });
        await 等微任务(25);

        await assert.rejects(
          () => env.sandbox.api('/api/hang', { timeout: 30 }),
          err => err && String(err.message).includes('超时')
        );

        const ac = new AbortController();
        const pAbort = env.sandbox.api('/api/hang', { signal: ac.signal, timeout: 0 });
        ac.abort();
        let caughtErr = null;
        try { await pAbort; } catch (e) { caughtErr = e; }
        assert.ok(caughtErr && caughtErr.name === 'AbortError', '外部 AbortSignal 应抛出 AbortError');

        let prevented = false;
        for (const fn of (env.windowListeners.get('unhandledrejection') || [])) {
          fn({ reason: caughtErr, preventDefault: () => { prevented = true; } });
        }
        assert.strictEqual(prevented, true);
        assert.strictEqual(上报次数, 0, 'AbortError 不得上报到 /api/logs/client-error');

        const okSlow = await env.sandbox.api('/api/slow-ok', { timeout: 0 });
        assert.strictEqual(okSlow.ok, true, 'timeout: 0 不应过早中止慢请求');

        env.sandbox._全局同步时刻 = Date.now();
        await env.sandbox.api('/api/write-test', { method: 'POST', body: { a: 1 } });
        assert.strictEqual(env.sandbox._全局同步时刻, 0, '非 GET 写操作成功后应清空 _全局同步时刻');
      }

      // 子项 7：真实 渲染总览() 首屏复用 /api/all，非复用与写操作后重拉 /api/all
      {
        let all请求数 = 0;
        const env = 创建导航沙箱({
          加载总览模块: true,
          fetchHandler: async (url, opts) => {
            if (String(url).includes('/api/all')) all请求数++;
            return 通用Fetch()(url, opts);
          },
          renderHandler: async (page, box) => { box.innerHTML = `<div>${page}</div>`; },
        });
        await 等微任务(40);
        assert.strictEqual(all请求数, 1, '首屏加载 总览 应复用 初始化 刚拉取的 /api/all');
        assert.ok(env.内容.innerHTML.includes('实时房态'), '总览应正常渲染内容');

        await env.sandbox.渲染({ 立即显加载: true });
        assert.strictEqual(all请求数, 2, '后续重绘 总览 应正常重新拉取 /api/all');
      }
    });

    await test('42. 手机端账单图片分享兼容：同步调用栈、title+files 回退、NotAllowedError 重试、AbortError 静默与自动复制兜底', async () => {
      const vm = require('vm');
      const jsDir = path.join(__dirname, '..', 'public', 'js');
      const coreCode = fs.readFileSync(path.join(jsDir, 'core.js'), 'utf8');
      const billsCode = fs.readFileSync(path.join(jsDir, 'bills.js'), 'utf8');
      const 样本账单 = {
        房号: '202房', 月份: '2026-12', 交租日期: '2026-12-18', 状态: '未交', 可计算: true, 已发送: false,
        房租: 1630, 管理费: 20, 水费单价: 5, 电费单价: 1.1,
        上月水底: 732, 本月水底: 751, 用水量: 19, 水费: 95,
        上月电底: 6558, 本月电底: 6774, 用电量: 216, 电费: 237.6, 应付租金: 1983,
      };

      const 创建分享沙箱 = ({ shareFn, canShareFn, clipboardWriteFn, 有ClipboardItem = true } = {}) => {
        const noop = () => {};
        const bodyNodes = new Set();
        const 提示历史 = [];
        const makeNode = () => {
          const listeners = new Map();
          const children = new Map();
          const node = {
            id: '',
            style: {},
            _html: '',
            get innerHTML() { return this._html; },
            set innerHTML(v) {
              this._html = String(v);
              for (const sel of ['[data-act="share"]', '[data-act="copy"]', '[data-act="close"]', '[data-role="hint"]', '[data-role="diag"]']) {
                const attr = sel.slice(1, -1);
                if (this._html.includes(attr) && !children.has(sel)) children.set(sel, makeNode());
              }
            },
            textContent: '',
            addEventListener: (ev, fn) => {
              if (!listeners.has(ev)) listeners.set(ev, []);
              listeners.get(ev).push(fn);
            },
            querySelector: sel => children.get(sel) || null,
            remove: () => { bodyNodes.delete(node); },
            async click() { for (const fn of (listeners.get('click') || [])) await fn({ target: node }); },
          };
          return node;
        };
        const fakeCtx = {
          scale: noop, beginPath: noop, moveTo: noop, lineTo: noop, arcTo: noop, closePath: noop,
          fill: noop, stroke: noop, fillText: noop,
          measureText: t => ({ width: String(t || '').length * 10 }),
        };
        const sandbox = {
          console, Math, Date, Number, String, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, Promise, URLSearchParams, Intl,
          Uint8Array, atob, Blob, File,
          setTimeout: noop, clearTimeout: noop,
          localStorage: { getItem: () => null, setItem: noop },
          sessionStorage: { getItem: () => null, setItem: noop },
          location: { replace: noop, reload: noop, pathname: '/', hash: '' },
          document: {
            documentElement: { setAttribute: noop },
            body: {
              appendChild: n => { bodyNodes.add(n); return n; },
            },
            createElement: tag => tag === 'canvas'
              ? { width: 0, height: 0, getContext: () => fakeCtx, toDataURL: (mime) => `data:${mime || 'image/png'};base64,iVBORw0KGgo=` }
              : makeNode(),
            getElementById: id => {
              for (const n of bodyNodes) if (n.id === id) return n;
              return { id, classList: { toggle: noop, add: noop, remove: noop }, textContent: '', innerHTML: '' };
            },
            querySelectorAll: () => [],
            querySelector: () => null,
            addEventListener: noop,
          },
          navigator: {
            ...(shareFn ? { share: shareFn } : {}),
            ...(canShareFn ? { canShare: canShareFn } : {}),
            ...(clipboardWriteFn ? { clipboard: { write: clipboardWriteFn } } : {}),
          },
          fetch: async () => ({ ok: true, status: 200, text: async () => '{}' }),
          window: null,
        };
        if (有ClipboardItem) {
          sandbox.ClipboardItem = function(items) { this.items = items; };
        }
        sandbox.window = sandbox;
        vm.runInNewContext(coreCode, sandbox, { filename: 'core.js' });
        vm.runInNewContext(billsCode, sandbox, { filename: 'bills.js' });
        sandbox.提示 = m => { 提示历史.push(String(m)); };
        sandbox.询问确认 = async () => false;
        sandbox.window._当前账单列表 = [样本账单];
        return {
          sandbox, 提示历史,
          取预览遮罩: () => {
            for (const n of bodyNodes) if (n.id === '账单大图预览遮罩') return n;
            return null;
          },
        };
      };

      // 子项 1：首次调用必须在同一同步 tick 发起 navigator.share、使用 ASCII 文件名，且 title+files 抛 TypeError 时自动降级仅 files 重试
      {
        const calls = [];
        let inSyncTick = false;
        const env = 创建分享沙箱({
          canShareFn: data => Boolean(data && data.files && data.files[0]),
          shareFn: async (data) => {
            calls.push({
              inSyncTick,
              name: data && data.files && data.files[0] && data.files[0].name,
              hasTitle: 'title' in (data || {}),
            });
            if (data && 'title' in data) {
              const e = new TypeError('files + title unsupported');
              e.name = 'TypeError';
              throw e;
            }
          },
        });
        inSyncTick = true;
        const p = env.sandbox.分享账单图片(0);
        inSyncTick = false;
        const ok = await p;
        assert.strictEqual(ok, true, '降级仅传 files 重试后应分享成功');
        assert.strictEqual(calls.length, 2);
        assert.strictEqual(calls[0].inSyncTick, true, 'navigator.share 必须在同一同步事件栈内调用以保留用户手势');
        assert.strictEqual(calls[0].name, 'bill_202_2026-12.png', '分享文件名应剥离中文避免手机内核拒绝');
        assert.strictEqual(calls[0].hasTitle, true);
        assert.strictEqual(calls[1].hasTitle, false);
        assert.strictEqual(env.取预览遮罩(), null);
      }

      // 子项 2：触发 NotAllowedError 时弹出带「立即分享」重试钮的遮罩，点击重试成功并关闭
      {
        let 次数 = 0;
        const env = 创建分享沙箱({
          canShareFn: () => true,
          shareFn: async () => {
            次数++;
            if (次数 === 1) {
              const e = new Error('gesture lost');
              e.name = 'NotAllowedError';
              throw e;
            }
          },
        });
        const ok = await env.sandbox.分享账单图片(0);
        assert.strictEqual(ok, false);
        const mask = env.取预览遮罩();
        assert.ok(mask && mask.innerHTML.includes('立即分享'), 'NotAllowedError 应引导用户点「立即分享」重试');
        assert.ok(mask.innerHTML.includes('data:image/png;base64,') && !mask.innerHTML.includes('blob:'), '预览图应使用 data URL 提升手机保存/长按兼容性');
        await mask.querySelector('[data-act="share"]').click();
        assert.strictEqual(次数, 2, '点击「立即分享」应再次调用系统分享');
        assert.strictEqual(env.取预览遮罩(), null, '重试成功后应自动关闭预览遮罩');
      }

      // 子项 3：不支持 navigator.share 时自动尝试剪贴板复制并保留复制按钮与诊断栏
      {
        const written = [];
        const env = 创建分享沙箱({
          clipboardWriteFn: async items => { written.push(items); },
          有ClipboardItem: true,
        });
        const ok = await env.sandbox.分享账单图片(0);
        assert.strictEqual(ok, false);
        assert.strictEqual(written.length, 1, '不支持 navigator.share 时应自动写入 image/png 到剪贴板');
        assert.ok(written[0][0].items['image/png'] instanceof Blob);
        assert.ok(env.提示历史.some(m => m.includes('已复制')), '自动复制成功应提示用户去微信粘贴');
        const mask = env.取预览遮罩();
        assert.ok(mask && mask.innerHTML.includes('复制图片') && mask.innerHTML.includes('检测：share=否'));
      }

      // 子项 4：用户主动取消系统分享（AbortError）应静默返回，不弹预览遮罩
      {
        const env = 创建分享沙箱({
          canShareFn: () => true,
          shareFn: async () => {
            const e = new Error('user cancelled');
            e.name = 'AbortError';
            throw e;
          },
        });
        const ok = await env.sandbox.分享账单图片(0);
        assert.strictEqual(ok, false);
        assert.strictEqual(env.取预览遮罩(), null);
      }
    });

    await test('43. 日租时间线3天左留白、图例筛选、预订备注防引用、熟客历史记录与防 XSS 回归', async () => {
      // 1) 后端 GET /api/daily 跨月范围查询与参数校验
      const c1 = await req('POST', '/api/daily', { 日期: '2031-09-29', 房号: '801', 房型: '全天', 入住天数: 4, 金额: 400, 客人: '跨月客' });
      const c2 = await req('POST', '/api/daily', { 日期: '2031-10-05', 房号: '801', 房型: '全天', 入住天数: 1, 金额: 120, 客人: '十月客' });
      const c3 = await req('POST', '/api/daily', { 日期: '2031-10-25', 房号: '801', 房型: '全天', 入住天数: 1, 金额: 150, 客人: '下旬客' });
      const c4 = await req('POST', '/api/daily', { 日期: '2031-09-30', 房号: '801', 房型: '全天', 入住天数: 1, 金额: 99, 客人: '边界离店客' });
      assert.strictEqual(c1.status, 200);
      assert.strictEqual(c2.status, 200);
      assert.strictEqual(c3.status, 200);
      assert.strictEqual(c4.status, 200);

      const rangeRes = await req('GET', '/api/daily?from=2031-10-01&to=2031-10-20');
      assert.strictEqual(rangeRes.status, 200);
      const rangeIds = rangeRes.json.map(x => x.id);
      assert.ok(rangeIds.includes(c1.json.id), '跨 from 边界的多晚住宿应被包含');
      assert.ok(rangeIds.includes(c2.json.id), '区间内记录应被包含');
      assert.ok(!rangeIds.includes(c3.json.id), '晚于 to 的记录应被排除');
      assert.ok(!rangeIds.includes(c4.json.id), '恰好在 from 当天离店的记录不应混入');

      const badOrder = await req('GET', '/api/daily?from=2031-10-20&to=2031-10-01');
      assert.strictEqual(badOrder.status, 400, 'from > to 应返回 400');
      const badDate = await req('GET', '/api/daily?from=2031-02-30&to=2031-03-01');
      assert.strictEqual(badDate.status, 400, '非法日期应返回 400');

      const monthRes = await req('GET', '/api/daily?month=2031-10');
      assert.strictEqual(monthRes.status, 200);
      assert.ok(monthRes.json.every(x => String(x.日期).startsWith('2031-10')), '按月查询须保持原口径');
      assert.ok(monthRes.json.some(x => x.id === c2.json.id));
      assert.ok(monthRes.json.some(x => x.id === c3.json.id));
      assert.ok(!monthRes.json.some(x => x.id === c1.json.id));

      // 2) 后端预订类备注不污染客人档案 + GET /api/guests/history 全量历史统计与防错配
      const idA = '110101199001011234';
      const idB = '110101199202022345';
      const idSameName = '110101199505055678';
      const ensureClean801 = async () => {
        const rs = await req('GET', '/api/roomstatus');
        const r801 = (rs.json.房间 || []).find(x => x.房号 === '801');
        if (r801 && r801.状态 === '在住') await req('POST', '/api/roomstatus/checkout', { 房号: '801' });
        const rs2 = await req('GET', '/api/roomstatus');
        const r801b = (rs2.json.房间 || []).find(x => x.房号 === '801');
        if (r801b && r801b.状态 === '脏房') await req('POST', '/api/roomstatus/clean', { 房号: '801' });
      };
      await ensureClean801();
      // 第一次入住：纯预订备注（房态保留，档案不存；未清洁时历史接口可从房态备注识别渠道）
      const hi1 = await req('POST', '/api/roomstatus/checkin', {
        房号: '801', 入住日: '2031-11-01', 天数: 2, 金额: 252,
        客人们: [{ 姓名: '熟客测试甲', 电话: '13800001111', 身份证: idA }],
        备注: '携程预订 ¥126'
      });
      assert.strictEqual(hi1.status, 200);
      assert.strictEqual(hi1.json.房态.备注, '携程预订 ¥126', '当次房态应保留完整预订备注');
      const gA1 = await req('GET', '/api/guests?name=' + encodeURIComponent('熟客测试甲'));
      assert.strictEqual(gA1.status, 200);
      assert.strictEqual(gA1.json.候选[0].备注, '', '纯预订备注不得写入客人档案');
      const histLive = await req('GET', '/api/guests/history?name=' + encodeURIComponent('熟客测试甲') + '&idCard=' + idA);
      assert.strictEqual(histLive.json.记录[0].状态, '在住');
      assert.strictEqual(histLive.json.记录[0].渠道, '携程', '在住期间应能从房态备注识别渠道');
      await req('POST', '/api/roomstatus/checkout', { 房号: '801' });
      await req('POST', '/api/roomstatus/clean', { 房号: '801' });

      // 第二次入住：混合备注（仅保留真实个人备注）+ 同住副客
      const hi2 = await req('POST', '/api/roomstatus/checkin', {
        房号: '801', 入住日: '2031-11-10', 天数: 1, 金额: 108,
        客人们: [
          { 姓名: '熟客测试甲', 电话: '13800001111', 身份证: idA },
          { 姓名: '同住副客乙', 电话: '13800002222', 身份证: idB }
        ],
        备注: '美团预订 ¥108；爱住高楼层'
      });
      assert.strictEqual(hi2.status, 200);
      const gA2 = await req('GET', '/api/guests?name=' + encodeURIComponent('熟客测试甲'));
      assert.strictEqual(gA2.json.候选[0].备注, '爱住高楼层', '混合备注仅保留真实个人偏好');
      await req('POST', '/api/roomstatus/checkout', { 房号: '801' });
      await req('POST', '/api/roomstatus/clean', { 房号: '801' });

      // 第三次入住：0 元钟点脏房（未入账）也应纳入历史且不重复，并保留备注渠道识别
      const hi3 = await req('POST', '/api/roomstatus/checkin', {
        房号: '801', 入住日: '2031-11-15', 房型: '钟点', 时长小时: 3, 金额: 0,
        客人们: [{ 姓名: '熟客测试甲', 电话: '13800001111', 身份证: idA }],
        备注: '美团预订 ¥60；老客体验'
      });
      assert.strictEqual(hi3.status, 200);
      await req('POST', '/api/roomstatus/checkout', { 房号: '801' });

      // 历史统计断言
      const histA = await req('GET', '/api/guests/history?name=' + encodeURIComponent('熟客测试甲') + '&idCard=' + idA);
      assert.strictEqual(histA.status, 200);
      assert.strictEqual(histA.json.总次数, 3, '含 2 次入账 + 1 次 0 元刚退房');
      assert.strictEqual(histA.json.全日次数, 2);
      assert.strictEqual(histA.json.钟点次数, 1);
      assert.strictEqual(histA.json.总晚数, 3, '钟点房不应虚增晚数');
      assert.strictEqual(histA.json.累计消费, 360);
      assert.strictEqual(histA.json.常住房号, '801');
      assert.strictEqual(histA.json.首次入住, '2031-11-01');
      assert.strictEqual(histA.json.最近入住, '2031-11-15');
      assert.strictEqual(histA.json.记录[0].状态, '刚退房');
      assert.strictEqual(histA.json.记录[0].渠道, '美团', '刚退房脏房应从房态备注识别渠道');
      assert.strictEqual(histA.json.记录[1].状态, '已退房');
      assert.strictEqual(histA.json.记录[2].状态, '已退房');

      // 同住副客可查到同住记录
      const histB = await req('GET', '/api/guests/history?name=' + encodeURIComponent('同住副客乙') + '&idCard=' + idB);
      assert.strictEqual(histB.json.总次数, 1, '多客同住副客应能查到历史记录');

      // 同名不同身份证应排除
      const histDiff = await req('GET', '/api/guests/history?name=' + encodeURIComponent('熟客测试甲') + '&idCard=' + idSameName);
      assert.strictEqual(histDiff.json.总次数, 0, '同名不同身份证不得误串历史');

      await ensureClean801();

      // 2b) 后端预订转入住必须持久化 预订id 与 渠道 到日租房态
      const todayRs = await req('GET', '/api/roomstatus');
      const todayStr = todayRs.json.今日;
      const nextStr = new Date(new Date(todayStr + 'T00:00:00Z').getTime() + 86400000).toISOString().slice(0, 10);
      const bk801 = await req('POST', '/api/bookings', {
        房号: '801', 入住日: todayStr, 离店日: nextStr, 天数: 1, 客户: '渠道测试客', 渠道: '美团', 金额: 118, 定金: 118, 状态: 'confirmed'
      });
      assert.strictEqual(bk801.status, 200);
      const bk801Id = bk801.json.记录.id;
      const ci801 = await req('POST', '/api/roomstatus/checkin', {
        房号: '801', 入住日: todayStr, 天数: 1, 金额: 118, 预订id: bk801Id,
        客人们: [{ 姓名: '渠道测试客' }, { 姓名: '同行人甲' }], 备注: ''
      });
      assert.strictEqual(ci801.status, 200);
      const afterRs = await req('GET', '/api/roomstatus');
      const r801Live = (afterRs.json.房间 || []).find(x => x.房号 === '801');
      assert.strictEqual(r801Live.预订id, bk801Id, '房态应持久化预订id');
      assert.strictEqual(r801Live.渠道, '美团', '房态应持久化预订渠道');
      await req('POST', '/api/roomstatus/undo-checkin', { 房号: '801' });
      await req('DELETE', `/api/bookings/${bk801Id}`);
      await ensureClean801();

      // 2c) 非预订直接入住默认非平台，可自选平台并持久化至 daily，extend 可改平台，退房清洁后历史仍保留
      const ciPlain = await req('POST', '/api/roomstatus/checkin', {
        房号: '801', 入住日: '2031-12-01', 天数: 1, 金额: 100, 客人们: [{ 姓名: '直住无平台客' }]
      });
      assert.strictEqual(ciPlain.status, 200);
      assert.strictEqual(ciPlain.json.房态.渠道, '', '非预订未传渠道应默认非平台');
      assert.strictEqual(ciPlain.json.账单.渠道, undefined, '非平台 daily 记录不写冗余渠道字段');
      await req('POST', '/api/roomstatus/undo-checkin', { 房号: '801' });

      const ciWalkinMt = await req('POST', '/api/roomstatus/checkin', {
        房号: '801', 入住日: '2031-12-02', 天数: 1, 金额: 130, 渠道: '美团',
        客人们: [{ 姓名: '非预订平台客' }]
      });
      assert.strictEqual(ciWalkinMt.status, 200);
      assert.strictEqual(ciWalkinMt.json.房态.渠道, '美团');
      assert.strictEqual(ciWalkinMt.json.账单.渠道, '美团', '非预订自选平台应同步写入 daily');

      const extCh = await req('POST', '/api/roomstatus/extend', {
        房号: '801', 天数: 1, 金额: 130, 渠道: '携程'
      });
      assert.strictEqual(extCh.status, 200);
      assert.strictEqual(extCh.json.房态.渠道, '携程');
      assert.strictEqual(extCh.json.账单.渠道, '携程', '修改在住平台应同步更新 daily');
      await req('POST', '/api/roomstatus/checkout', { 房号: '801' });
      await req('POST', '/api/roomstatus/clean', { 房号: '801' });
      const histCh = await req('GET', '/api/guests/history?name=' + encodeURIComponent('非预订平台客'));
      assert.strictEqual(histCh.json.记录[0].渠道, '携程', '已清洁的非预订平台单仍应在历史中保留渠道');
      await ensureClean801();

      // 3) 前端 core.js 过滤函数 + daily.js VM 沙箱回归
      const vm = require('vm');
      const stateStore = new Map();
      const domMap = new Map();
      let lastModalHtml = '';
      const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      const sandbox = {
        console,
        document: {
          getElementById: id => domMap.get(id) || null,
          querySelectorAll: () => [],
          body: { insertAdjacentHTML: () => {} },
        },
        Map, Set, Array, Object, Number, String, Boolean, Math, Date, JSON, Intl, RegExp, Promise,
        requestAnimationFrame: fn => fn(),
        requestIdleCallback: fn => fn(),
        setTimeout, clearTimeout,
        CSS: { escape: s => String(s) },
        读状态: (k, def) => (stateStore.has(k) ? stateStore.get(k) : def),
        写状态: (k, v) => stateStore.set(k, v),
        营业日: () => '2026-12-19',
        全局: { settings: { 当前月份: '2026-12', 钟点房默认价: 60 } },
        转义: esc,
        数字: n => String(Math.round(Number(n) || 0)),
        千分位: n => String(Math.round(Number(n) || 0)),
        金额HTML: n => `¥${Math.round(Number(n) || 0)}`,
        中文日期: s => s,
        短日期: s => s,
        北京: t => new Date(new Date(t).getTime() + 8 * 3600 * 1000),
        北京时分: () => '14:00',
        api: async url => {
          if (String(url).includes('/api/guests/history') && String(url).includes(encodeURIComponent('熟客甲'))) {
            return {
              姓名: '熟客甲', 总次数: 2, 全日次数: 2, 钟点次数: 0, 总晚数: 3, 累计消费: 320, 常住房号: '801',
              记录: [
                { id: 301, 日期: '2026-12-16', 离店日: '2026-12-18', 房号: '801', 房型: '全天', 天数: 2, 时长小时: 0, 金额: 200, 状态: '已退房', 渠道: '携程', 备注: '<script>xss</script>' },
                { id: 302, 日期: '2026-12-01', 离店日: '2026-12-02', 房号: '805', 房型: '全天', 天数: 1, 时长小时: 0, 金额: 120, 状态: '已退房', 渠道: '', 备注: '' },
              ]
            };
          }
          if (String(url).includes('/api/guests/history')) return { 姓名: '', 总次数: 0, 记录: [] };
          return [];
        },
        启用删除: false,
        提示: () => {},
        询问确认: async () => true,
        打开模态: html => { lastModalHtml = html; },
        关闭模态: () => {},
        请求关闭模态: () => {},
        删除模式开关HTML: () => '',
        行删钮HTML: () => '',
      };
      sandbox.window = sandbox;
      const ctx = vm.createContext(sandbox);

      // 验证 core.js 中的真实 过滤预订类备注 实现
      const coreJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'core.js'), 'utf8');
      const filterFnMatch = coreJs.match(/function 过滤预订类备注\(备注\)[\s\S]*?\n\}/);
      assert.ok(filterFnMatch, 'core.js 应定义 过滤预订类备注');
      vm.runInContext(filterFnMatch[0], ctx, { filename: 'core-filter.js' });
      assert.strictEqual(vm.runInContext('过滤预订类备注("携程预订 ¥126")', ctx), '');
      assert.strictEqual(vm.runInContext('过滤预订类备注("预订已收定金 ¥126")', ctx), '');
      assert.strictEqual(vm.runInContext('过滤预订类备注("美团预订 ¥108；晚到需要加被")', ctx), '晚到需要加被');
      assert.strictEqual(vm.runInContext('过滤预订类备注("安静朝南")', ctx), '安静朝南');

      const dailyJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'daily.js'), 'utf8');
      vm.runInContext(dailyJs, ctx, { filename: 'daily.js' });

      // 左侧固定 3 天 + 右上角 7/14/30 表示未来天数（总列数 10/17/33）
      assert.strictEqual(vm.runInContext('时间线未来天数', ctx), 14);
      assert.strictEqual(vm.runInContext('时间线起点偏移', ctx), -3, '左侧默认恒保留 3 天');
      assert.strictEqual(vm.runInContext('时间线总列数()', ctx), 17, '14 天未来窗总列数应为 3+14=17');
      vm.runInContext('切时间线窗宽(7)', ctx);
      assert.strictEqual(vm.runInContext('时间线起点偏移', ctx), -3);
      assert.strictEqual(vm.runInContext('时间线总列数()', ctx), 10, '7 天未来窗总列数应为 3+7=10');
      assert.strictEqual(stateStore.get('时间线窗宽'), 7, '切时间线窗宽应持久化');
      vm.runInContext('切时间线窗宽(30)', ctx);
      assert.strictEqual(vm.runInContext('时间线起点偏移', ctx), -3);
      assert.strictEqual(vm.runInContext('时间线总列数()', ctx), 33, '30 天未来窗总列数应为 3+30=33');
      vm.runInContext('切时间线窗宽(14)', ctx);
      assert.strictEqual(vm.runInContext('时间线起点偏移', ctx), -3);

      vm.runInContext('切时间线偏移(-90)', ctx);
      assert.strictEqual(vm.runInContext('时间线起点偏移', ctx), -90, '应支持回看 90 天');
      vm.runInContext('切时间线偏移(-120)', ctx);
      assert.strictEqual(vm.runInContext('时间线起点偏移', ctx), -90, '超过 90 天应钳位在 -90');
      assert.strictEqual(vm.runInContext('计算热力视口几何(-70, 17).可见', ctx), false, '超出热力 30 天范围时视口框应隐藏');
      vm.runInContext('切时间线偏移(-3)', ctx);

      // 注入测试房态、流水与预订数据
      sandbox.__mockData = {
        今日: '2026-12-19',
        房间: [
          { 房号: '801', 状态: '空闲', 入住日: '', 天数: 0, 房型: '', 日租id: null, 金额: 0, 客人们: [] },
          { 房号: '802', 状态: '在住', 入住日: '2026-12-18', 天数: 2, 房型: '全天', 日租id: 201, 金额: 200, 客人: '在住甲', 备注: '携程预订 ¥200', 客人们: [] },
          { 房号: '803', 状态: '脏房', 入住日: '2026-12-19', 天数: 1, 房型: '', 时长小时: 3, 日租id: 204, 金额: 60, 客人: '钟点脏客', 退房时间: '2026-12-19T04:00:00.000Z', 客人们: [] },
          { 房号: '806', 状态: '空闲', 入住日: '', 天数: 0, 房型: '', 日租id: null, 金额: 0, 客人们: [] },
        ],
      };
      sandbox.__mockDaily = [
        { id: 201, 日期: '2026-12-18', 房号: '802', 房型: '全天', 入住天数: 2, 金额: 200, 客人: '在住甲' },
        { id: 202, 日期: '2026-12-18', 房号: '802', 房型: '钟点', 入住天数: 1, 金额: 60, 客人: '同日钟点客' },
        { id: 203, 日期: '2026-12-16', 房号: '801', 房型: '全天', 入住天数: 6, 金额: 600, 客人: '<img src=x onerror=1>' },
        { id: 204, 日期: '2026-12-19', 房号: '803', 房型: '钟点', 入住天数: 1, 金额: 60, 客人: '钟点脏客' },
        // 806 同日 2 笔已退钟点客（必须合并为等高叠卡胶囊 ×2，不拉高行高）
        { id: 205, 日期: '2026-12-17', 房号: '806', 房型: '钟点', 入住天数: 1, 金额: 60, 客人: '' },
        { id: 206, 日期: '2026-12-17', 房号: '806', 房型: '钟点', 入住天数: 1, 金额: 60, 客人: '<script>m</script>' },
      ];
      sandbox.__mockBookings = [
        { id: 9, 房号: '801', 入住日: '2026-12-16', 离店日: '2026-12-22', 客户: '<img src=x onerror=1>', 渠道: '微信', 备注: '<script>alert(1)</script>', 状态: 'checkedin' },
        { id: 10, 房号: '801', 入住日: '2026-12-20', 离店日: '2026-12-22', 客户: '携程新单', 渠道: '携程', 金额: 126, 状态: 'pending' },
        { id: 11, 房号: '803', 入住日: '2026-12-20', 离店日: '2026-12-21', 客户: '美团确认单', 渠道: '美团', 金额: 108, 状态: 'confirmed' },
        { id: 12, 房号: '806', 入住日: '2026-12-19', 离店日: '2026-12-20', 客户: '今订客人', 渠道: '携程', 金额: 126, 定金: 126, 状态: 'confirmed', 备注: '' },
      ];
      vm.runInContext('房态数据 = __mockData; 时间线流水缓存 = __mockDaily; 预订缓存 = { 今日: "2026-12-19", 列表: __mockBookings };', ctx);

      // 已退房不得影响未来占用与冲突检查
      assert.strictEqual(vm.runInContext('房间某日占用("801", "2026-12-19", __mockData)', ctx), false, '已退房记录不得占用今日');
      assert.strictEqual(vm.runInContext('区间冲突检查("801", "2026-12-19", "2026-12-21", __mockData)', ctx), true, '未来预订仍正常冲突');
      assert.strictEqual(vm.runInContext('区间冲突检查("802", "2026-12-18", "2026-12-19", __mockData)', ctx), true, '在住仍正常冲突');

      const tlHtml = vm.runInContext('渲染时间线卡片HTML(__mockData)', ctx);
      assert.ok(!tlHtml.includes('data-past-key="d-201"'), '在住记录不得重复渲染为已退房');
      assert.ok(tlHtml.includes('data-past-key="d-203"'), '801 已退房记录应渲染');
      assert.ok(tlHtml.includes('data-past-key="d-204"'), '803 脏房已退记录应渲染');
      assert.ok(tlHtml.includes('早退'), '提前退房多晚记录应标注早退');
      assert.ok(!tlHtml.includes('height:76px') && !tlHtml.includes('top:40px'), '同房同日多次开房不得拉高行高');
      assert.ok(tlHtml.includes('日历块 已退房 多单') && tlHtml.includes('×2'), '806 同日 2 笔已退钟点客应合并为等高叠卡胶囊 ×2');
      assert.ok(tlHtml.includes('class="同日退徽"') && tlHtml.includes('+1退'), '802 同日在住与已退钟点单应内嵌 +1退 徽标');
      assert.ok(!tlHtml.includes('<img src=x onerror=1>'), '时间线 HTML 不得透出未转义标签');
      assert.ok(!tlHtml.includes('<script>m</script>'), '多单叠卡提示不得透出未转义标签');
      assert.ok(!tlHtml.includes('undefined'), '时间线 HTML 绝不得输出 undefined');
      assert.ok(tlHtml.includes('<small class="脏">脏房</small>'), '脏房房标应显示脏房提示');
      assert.ok(tlHtml.includes('class="图例筛'), '左下角图例应为可点击筛选按钮');

      // 点击已退组详情弹窗（多笔汇总 + 防 XSS）
      const grpMatch = tlHtml.match(/class="日历块 已退房 多单" data-past-group="([^"]+)"/);
      assert.ok(grpMatch, '应生成 806 多单 data-past-group');
      vm.runInContext(`打开已退组详情(${JSON.stringify(grpMatch[1])})`, ctx);
      assert.ok(lastModalHtml.includes('共 2 笔') && lastModalHtml.includes('¥120'), '分组弹窗应汇总笔数与金额');
      assert.ok(lastModalHtml.includes('&lt;script&gt;m&lt;/script&gt;') && !lastModalHtml.includes('<script>m</script>'), '分组弹窗须防 XSS');
      assert.ok(!lastModalHtml.includes('undefined'), '分组弹窗不得输出 undefined');

      // 缺陷回归：多人同行匹配美团单人预订、入住改名匹配携程预订、散客归入电话/到店
      sandbox.__filterData = {
        今日: '2026-12-19',
        房间: [
          { 房号: '801', 状态: '在住', 入住日: '2026-12-19', 天数: 1, 房型: '全天', 日租id: 301, 金额: 105, 客人: '卢林宁', 备注: '', 客人们: [] },
          { 房号: '805', 状态: '在住', 入住日: '2026-12-19', 天数: 1, 房型: '全天', 日租id: 302, 金额: 80, 客人: '黄锐滨、黄钰莎', 备注: '', 客人们: [] },
          { 房号: '808', 状态: '在住', 入住日: '2026-12-19', 天数: 1, 房型: '全天', 日租id: 303, 金额: 90, 客人: '到店散客', 备注: '', 客人们: [] },
        ],
      };
      sandbox.__filterBookings = [
        { id: 21, 房号: '801', 入住日: '2026-12-19', 离店日: '2026-12-20', 客户: '卢林英', 渠道: '携程', 金额: 105, 状态: 'checkedin' },
        { id: 22, 房号: '805', 入住日: '2026-12-19', 离店日: '2026-12-20', 客户: '黄锐滨', 渠道: '美团', 金额: 80, 状态: 'checkedin' },
      ];
      vm.runInContext('房态数据 = __filterData; 时间线流水缓存 = []; 预订缓存 = { 今日: "2026-12-19", 列表: __filterBookings };', ctx);
      vm.runInContext('切时间线筛选("美团")', ctx);
      const mtTl = vm.runInContext('渲染时间线卡片HTML(__filterData)', ctx);
      assert.ok(mtTl.includes('data-live-room="805"') && !mtTl.includes('data-live-room="801"') && !mtTl.includes('data-live-room="808"'), '多人同行入住应能匹配美团单人预订');
      assert.ok(!mtTl.includes('undefined'), '美团筛选结果不得输出 undefined');
      vm.runInContext('切时间线筛选("")', ctx);
      vm.runInContext('切时间线筛选("携程")', ctx);
      const xcRenameTl = vm.runInContext('渲染时间线卡片HTML(__filterData)', ctx);
      assert.ok(xcRenameTl.includes('data-live-room="801"') && !xcRenameTl.includes('data-live-room="805"') && !xcRenameTl.includes('data-live-room="808"'), '入住改名/互换房间应能按同房日金额匹配携程预订');
      vm.runInContext('切时间线筛选("")', ctx);
      vm.runInContext('切时间线筛选("电话/到店")', ctx);
      const walkinTl = vm.runInContext('渲染时间线卡片HTML(__filterData)', ctx);
      assert.ok(walkinTl.includes('data-live-room="808"') && !walkinTl.includes('data-live-room="801"') && !walkinTl.includes('data-live-room="805"'), '无渠道散客应归入电话/到店筛选');
      vm.runInContext('切时间线筛选("")', ctx);
      // 还原 mock 数据供后续断言使用
      vm.runInContext('房态数据 = __mockData; 时间线流水缓存 = __mockDaily; 预订缓存 = { 今日: "2026-12-19", 列表: __mockBookings };', ctx);

      // 「当前状态」空闲房今日预订直引 + 改按散客 / 切回引用
      const card806 = vm.runInContext('房态卡(__mockData.房间[3])', ctx);
      assert.ok(card806.includes('今订客人') && card806.includes('¥126') && card806.includes('今日预订 · 携程'), '空闲房卡片应醒目展示今日预订详情');
      vm.runInContext('点房间("806")', ctx);
      assert.ok(lastModalHtml.includes('预订转入住 —— 806'), '点击有今日预订的空闲房应直接打开预订转入住');
      assert.ok(lastModalHtml.includes('已引用预订：') && lastModalHtml.includes('改按散客入住'), '应显示引用条与改按散客切换钮');
      assert.ok(lastModalHtml.includes('value="携程预订 ¥126"'), '应自动带出携程预订备注');
      vm.runInContext('切换空白入住("806")', ctx);
      assert.ok(lastModalHtml.includes('办理入住 —— 806') && lastModalHtml.includes('引用该预订'), '切回散客入住应提供一键重引今日预订按钮');
      vm.runInContext('切换引用预订("806", 12)', ctx);
      assert.ok(lastModalHtml.includes('预订转入住 —— 806') && lastModalHtml.includes('今订客人'), '应可一键切回引用今日预订');

      // 左下角图例平台与状态筛选（联动时间线与预订列表，不影响冲突检查）
      vm.runInContext('切时间线筛选("携程")', ctx);
      const xcTl = vm.runInContext('渲染时间线卡片HTML(__mockData)', ctx);
      assert.ok(xcTl.includes('data-bid="10"'), '携程筛选应保留携程预订');
      assert.ok(xcTl.includes('data-live-room="802"'), '携程筛选应匹配备注含携程预订的在住单');
      assert.ok(!xcTl.includes('undefined'), '携程筛选结果不得输出 undefined');
      assert.ok(!xcTl.includes('data-bid="11"'), '携程筛选应隐藏美团预订');
      assert.ok(!xcTl.includes('data-past-key="d-203"'), '携程筛选应隐藏微信已退房记录');
      const xcList = vm.runInContext('渲染预订列表卡HTML(__mockData)', ctx);
      assert.ok(xcList.includes('携程新单') && !xcList.includes('美团确认单'), '预订列表应同步按平台筛选');
      assert.strictEqual(vm.runInContext('区间冲突检查("803", "2026-12-20", "2026-12-21", __mockData)', ctx), true, '筛选不得影响冲突检查');

      // 预订列表：默认仅展示「待入住」（pending/confirmed，过期单标「已过期」），历史视图倒序区分「在住中 / 已退房 / 已取消」
      vm.runInContext('切时间线筛选("")', ctx);
      sandbox.__splitData = {
        今日: '2026-12-19',
        房间: [
          { 房号: '801', 状态: '空闲' },
          { 房号: '802', 状态: '在住', 入住日: '2026-12-18', 天数: 2, 房型: '全天', 预订id: 32, 客人: '在住预订客' },
        ],
      };
      sandbox.__splitBookings = [
        { id: 31, 房号: '801', 入住日: '2026-12-15', 离店日: '2026-12-16', 客户: '已退历史客', 渠道: '携程', 金额: 100, 状态: 'checkedin' },
        { id: 32, 房号: '802', 入住日: '2026-12-18', 离店日: '2026-12-20', 客户: '在住预订客', 渠道: '美团', 金额: 120, 状态: 'checkedin' },
        { id: 33, 房号: '801', 入住日: '2026-12-17', 离店日: '2026-12-18', 客户: '已取消客', 渠道: '微信', 金额: 90, 状态: 'cancelled' },
        { id: 34, 房号: '801', 入住日: '2026-12-17', 离店日: '2026-12-18', 客户: '过期未住客', 渠道: '电话', 金额: 88, 状态: 'confirmed' },
        { id: 35, 房号: '801', 入住日: '2026-12-22', 离店日: '2026-12-23', 客户: '未来待住客', 渠道: '携程', 金额: 138, 状态: 'pending' },
      ];
      vm.runInContext('房态数据 = __splitData; 预订缓存 = { 今日: "2026-12-19", 列表: __splitBookings }; 切预订列表视图("未来");', ctx);
      const futureListHtml = vm.runInContext('渲染预订列表卡HTML(__splitData)', ctx);
      assert.ok(futureListHtml.includes('待入住 (2)') && futureListHtml.includes('历史 (3)'), '预订列表应显示待入住与历史准确计数');
      assert.ok(futureListHtml.includes('未来待住客') && futureListHtml.includes('过期未住客'), '待入住视图应保留未来与过期未处理的 pending/confirmed 单');
      assert.ok(!futureListHtml.includes('已退历史客') && !futureListHtml.includes('在住预订客') && !futureListHtml.includes('已取消客'), '待入住视图不应混入 checkedin 与 cancelled 单');
      assert.ok(futureListHtml.includes('已过期'), '离店日 <= 今日的未入住单应标注已过期');
      vm.runInContext('切预订列表视图("历史");', ctx);
      const historyListHtml = vm.runInContext('渲染预订列表卡HTML(__splitData)', ctx);
      assert.ok(historyListHtml.includes('按最近入住倒序'), '历史视图应提示按最近入住倒序');
      assert.ok(historyListHtml.includes('在住中') && historyListHtml.includes('已退房') && historyListHtml.includes('已取消'), '历史视图应实时区分在住中/已退房/已取消');
      assert.ok(historyListHtml.indexOf('data-booking-id="32"') < historyListHtml.indexOf('data-booking-id="33"') && historyListHtml.indexOf('data-booking-id="33"') < historyListHtml.indexOf('data-booking-id="31"'), '历史视图应按入住日期倒序排列');
      // 还原
      vm.runInContext('切预订列表视图("未来"); 房态数据 = __mockData; 预订缓存 = { 今日: "2026-12-19", 列表: __mockBookings }; 切时间线筛选("携程");', ctx);

      vm.runInContext('切时间线筛选("待确认")', ctx);
      const xcPending = vm.runInContext('渲染时间线卡片HTML(__mockData)', ctx);
      assert.ok(xcPending.includes('data-bid="10"') && !xcPending.includes('data-live-room="802"'), '携程+待确认应取交集');

      vm.runInContext('切时间线筛选("")', ctx);
      vm.runInContext('切时间线筛选("已退房")', ctx);
      const pastOnly = vm.runInContext('渲染时间线卡片HTML(__mockData)', ctx);
      assert.ok(pastOnly.includes('data-past-key="d-203"') && !pastOnly.includes('data-bid="10"'), '已退房筛选仅显示已退房块');
      vm.runInContext('切时间线筛选("")', ctx);

      // 热力条 90 天历史 + 今天 + 精确百分比刻度
      const hmHtml = vm.runInContext('渲染热力导航HTML(__mockData)', ctx);
      assert.ok(hmHtml.includes('热力格 历史'), '热力条应渲染历史格');
      assert.ok(hmHtml.includes('热力格 今天'), '热力条应标记今天');
      assert.ok(hmHtml.includes('--热力列:90'), '热力条应配置 90 列');
      assert.ok(hmHtml.includes('class="热力刻度标') && hmHtml.includes('style="left:'), '热力刻度应按列百分比精确定位');
      assert.ok(!hmHtml.includes('height:133%') && !hmHtml.includes('height:200%'), '同房多单历史热力柱不得超过 100%');
      assert.ok(!hmHtml.includes('undefined'), '热力条 HTML 不得输出 undefined');

      // 预订转入住备注格式：携程预订 ¥126（无旧文案「预订已收定金」）+ 来源平台默认与预选检查
      vm.runInContext('打开入住模态(__mockData.房间[0], null)', ctx);
      assert.ok(lastModalHtml.includes('data-channel="" aria-pressed="true"'), '非预订办理入住应默认选中「非平台 / 到店」');
      assert.ok(lastModalHtml.includes('非平台 / 到店') && lastModalHtml.includes('data-channel="美团"'), '入住弹窗应提供来源平台选项');
      vm.runInContext('打开入住模态(__mockData.房间[0], { id: 10, 房号: "801", 入住日: "2026-12-19", 离店日: "2026-12-20", 客户: "新客", 渠道: "携程", 金额: 126, 定金: 126, 备注: "" })', ctx);
      assert.ok(lastModalHtml.includes('data-channel="携程" aria-pressed="true"'), '预订转入住应默认选中对应平台');
      assert.ok(lastModalHtml.includes('value="携程预订 ¥126"'), '预订转入住备注应为 携程预订 ¥126');
      assert.ok(!lastModalHtml.includes('预订已收定金'), '不得再出现旧文案 预订已收定金');

      // 已退房 daily 记录直存渠道（无预订记录）也应能被平台筛选命中
      sandbox.__pastChDaily = [
        { id: 401, 日期: '2026-12-17', 房号: '801', 房型: '全天', 入住天数: 1, 金额: 110, 客人: '美团直住已退', 渠道: '美团' },
      ];
      vm.runInContext('时间线流水缓存 = __pastChDaily; 预订缓存 = { 今日: "2026-12-19", 列表: [] }; 切时间线筛选("美团");', ctx);
      const pastMtTl = vm.runInContext('渲染时间线卡片HTML(__mockData)', ctx);
      assert.ok(pastMtTl.includes('data-past-key="d-401"') && !pastMtTl.includes('undefined'), '直存渠道的已退房记录应被美团筛选命中且无 undefined');
      vm.runInContext('切时间线筛选(""); 房态数据 = __mockData; 时间线流水缓存 = __mockDaily; 预订缓存 = { 今日: "2026-12-19", 列表: __mockBookings }; 渲染时间线卡片HTML(__mockData);', ctx);

      // 熟客历史卡：新客为空、熟客渲染折叠态且严格防 XSS
      const histBox = { innerHTML: '' };
      domMap.set('测试熟客区', histBox);
      await vm.runInContext('加载熟客历史区块("测试熟客区", [{ 姓名: "全新客人" }])', ctx);
      assert.strictEqual(histBox.innerHTML, '', '新客人不应渲染熟客历史卡');
      await vm.runInContext('加载熟客历史区块("测试熟客区", [{ 姓名: "熟客甲" }])', ctx);
      assert.ok(histBox.innerHTML.includes('class="熟客历史卡"') && histBox.innerHTML.includes('hidden'), '熟客应默认折叠展示历史卡');
      assert.ok(histBox.innerHTML.includes('曾住 2 次') && histBox.innerHTML.includes('常住 801'), '熟客摘要应展示次数与常住房号');
      assert.ok(!histBox.innerHTML.includes('<script>xss</script>'), '熟客记录不得透出未转义标签');

      // 详情弹窗防 XSS
      vm.runInContext('打开已退日历详情("d-203")', ctx);
      assert.ok(lastModalHtml.includes('&lt;img src=x onerror=1&gt;'), '详情弹窗客人名须 HTML 转义');
      assert.ok(lastModalHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), '详情弹窗备注须 HTML 转义');
      assert.ok(!lastModalHtml.includes('<script>alert(1)</script>'), '详情弹窗不得含原始 script 标签');
      vm.runInContext('打开已退日历详情("d-204")', ctx);
      assert.ok(lastModalHtml.includes('处理清洁') && lastModalHtml.includes('data-room="803"'), '脏房已退详情应提供安全 data-room 处理清洁按钮');
    });

    await test('44. 预缴房提前退房：不退押金+手改留存退部分租金、退租快照不虚增退房月房租、撤销与同月重租隔离', async () => {
      assert.strictEqual((await req('POST', '/api/houses', { 房号: '695', 房型: '月租' })).status, 200);
      assert.strictEqual((await req('POST', '/api/settings', { 当前月份: '2029-08', 水价: 5, 电价: 1.3 })).status, 200);
      assert.strictEqual((await req('POST', '/api/rooms', {
        房号: '695', 租客姓名: '半年预缴客', 月租金: 1000, 管理费: 20,
        押金: 1000, 房卡押金: 50, 水表底度: 261, 电表底度: 4448, 入住日: '2029-08-20'
      })).status, 200);
      assert.strictEqual((await req('POST', '/api/prepay', { 房号: '695', 月份: '2029-08', 类型: '房租', 金额: 6000 })).status, 200);
      assert.strictEqual((await req('POST', '/api/prepay', { 房号: '695', 月份: '2029-08', 类型: '管理费', 金额: 120 })).status, 200);

      // 推进至 2029-12（第 5 个月，未锁），录入本月抄表并核收本月水电 54 元
      assert.strictEqual((await req('POST', '/api/settings', { 当前月份: '2029-12' })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '695', 日期: '2029-11-20', 水表: 270, 电表: 5170 })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '695', 日期: '2029-12-20', 水表: 272, 电表: 5204 })).status, 200);
      assert.strictEqual((await req('POST', '/api/bills/collect', { 房号: '695', 月份: '2029-12', 实收: 54, 强制: true, 收款日期: '2029-12-27' })).status, 200);

      const pv = await req('GET', '/api/checkout/preview?房号=695&日期=2029-12-30');
      assert.strictEqual(pv.status, 200);
      assert.strictEqual(pv.json.预缴房, true);
      assert.strictEqual(pv.json.预缴留存, 1020, '第 5 个月后应剩 1000 房租 + 20 管理费 = 1020');
      assert.strictEqual(pv.json.起度来源, '本月底度');
      assert.strictEqual(pv.json.默认起水, 272);
      assert.strictEqual(pv.json.默认起电, 5204);

      // 提前退房：不退押金/房卡，手改留存为协商退租 500，水电 49，卫生费 30 → 实退 421
      const coPayload = {
        房号: '695', 日期: '2029-12-30',
        上月水底: 272, 上月电底: 5204, 退房水底: 274, 退房电底: 5234,
        退房卫生费: 30, 房间损耗: 0, 损耗说明: '',
        欠款对冲: 0,
        欠款对冲明细: { 上月结转: 0, 本期房租: 0, 本期管理费: 0, 房租含管理费: true, 原账单损耗: 0, 其它补扣: 0, 其它说明: '', 其它补扣项: [], 已收抵扣: 0, 多收转留存: 0, 起度来源: '本月底度', 本月已抄水底: 272, 本月已抄电底: 5204 },
        退押金: false, 退房卡押金: false, 留存金额: 500, 留存说明: '预缴剩余 ¥500（协商退租）',
        备注: '未到期退房不退押金，协商退租金500',
      };
      const co = await req('POST', '/api/checkout', coPayload);
      assert.strictEqual(co.status, 200);
      assert.strictEqual(co.json.退入金额, 421, '实退应为 500 - 49 - 30 = 421');
      assert.strictEqual(co.json.押金, 0);
      assert.strictEqual(co.json.房卡押金, 0);
      assert.ok(co.json.流水id > 0, '实退 > 0 必须自动记入支出流水');

      // 校验退租快照：未锁退房月 2029-12 必须保持房租 0 / 管理费 0，不得虚增 1000+20
      const snap = await req('GET', `/api/archives/snapshot?dir=${encodeURIComponent(co.json.归档目录)}`);
      assert.strictEqual(snap.status, 200);
      const decRow = (snap.text.match(/<tr[^>]*>[\s\S]*?2029-12[\s\S]*?<\/tr>/) || [''])[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      assert.ok(decRow.includes('0 0 — 54'), `退租快照未锁退房月不得虚增房租/管理费，实际行：${decRow}`);
      assert.ok(snap.text.includes('已扣留未退'), '未退押金应在快照中明确标注已扣留未退');
      assert.ok(snap.text.includes('−421'), '退租快照结算行应展示 −421 实退租客');

      // 校验撤销退房：预缴记录恢复、支出流水撤回
      const undo = await req('POST', `/api/checkouts/undo/${co.json.id}`);
      assert.strictEqual(undo.status, 200);
      const pvUndo = await req('GET', '/api/checkout/preview?房号=695&日期=2029-12-30');
      assert.strictEqual(pvUndo.json.预缴房, true);
      assert.strictEqual(pvUndo.json.预缴留存, 1020, '撤销退房后预缴留存应原样恢复');
      const txUndo = await req('GET', '/api/transactions?month=2029-12');
      assert.ok(!(txUndo.json || []).some(t => String(t.事项 || '').includes('695退房退还')), '撤销退房后应撤回退还支出流水');

      // 重新退房并同月新租：新租客不得继承已作废预缴
      const co2 = await req('POST', '/api/checkout', coPayload);
      assert.strictEqual(co2.status, 200);
      assert.strictEqual(co2.json.退入金额, 421);
      const addNew = await req('POST', '/api/rooms', {
        房号: '695', 租客姓名: '同月新租客', 月租金: 1050, 管理费: 20,
        押金: 1050, 房卡押金: 50, 水表底度: 274, 电表底度: 5234, 入住日: '2029-12-31'
      });
      assert.strictEqual(addNew.status, 200);
      const b695New = (await req('GET', '/api/bills?month=2029-12')).json.find(x => x.房号 === '695');
      assert.strictEqual(b695New.房租已预缴, false, '同月新租客不得继承前任预缴');
      assert.strictEqual(b695New.预缴余额房租, 0, '同月新租客预缴余额必须为 0');
      assert.strictEqual(b695New.房租, 1050);

      // 校验确认文案不再把押金不退时的留存误写为「已交押金抵扣」
      const roomsJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rooms.js'), 'utf8');
      assert.ok(roomsJs.includes('押金不退') && roomsJs.includes('预缴/留存退抵'), '退房确认文案应明确区分押金与预缴/留存');
    });

    await test('45. 退房约定备注独立展示于退租单 + 其它补扣支持负数补贴（净退与抵减双场景 + 防篡改 + 快照）', async () => {
      // 场景 A：账单已结清 + 负数其它补扣（-200）→ 自动转留存增加应退 + 备注保存且账务备注为空
      assert.strictEqual((await req('POST', '/api/houses', { 房号: '696', 房型: '月租' })).status, 200);
      assert.strictEqual((await req('POST', '/api/settings', { 当前月份: '2029-12', 水价: 5, 电价: 1.3 })).status, 200);
      assert.strictEqual((await req('POST', '/api/rooms', {
        房号: '696', 租客姓名: '补贴测客A', 月租金: 1000, 管理费: 20,
        押金: 1000, 房卡押金: 50, 水表底度: 100, 电表底度: 1000, 入住日: '2029-10-01'
      })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '696', 日期: '2029-12-01', 水表: 105, 电表: 1050 })).status, 200);
      const bA = (await req('GET', '/api/bills?month=2029-12&房号=696')).json.find(x => x.房号 === '696');
      assert.strictEqual((await req('POST', '/api/bills/collect', { 房号: '696', 月份: '2029-12', 实收: bA.应付租金, 强制: true, 收款日期: '2029-12-05' })).status, 200);

      const coA = await req('POST', '/api/checkout', {
        房号: '696', 日期: '2029-12-30',
        上月水底: 105, 上月电底: 1050, 退房水底: 105, 退房电底: 1050,
        退房卫生费: 0, 房间损耗: 0, 损耗说明: '',
        欠款对冲: 0,
        欠款对冲明细: {
          上月结转: 0, 本期房租: 0, 本期管理费: 0, 房租含管理费: true, 原账单损耗: 0,
          其它补扣: -200, 其它说明: '空调故障补偿', 其它补扣项: [{ 说明: '空调故障补偿', 金额: -200 }],
          已收抵扣: 0, 多收转留存: 200, 起度来源: '本月底度', 本月已抄水底: 105, 本月已抄电底: 1050
        },
        退押金: true, 退房卡押金: true, 留存金额: 200, 留存说明: '其它补贴 ¥200',
        备注: '双方约定空调故障补偿200元',
      });
      assert.strictEqual(coA.status, 200, `场景 A 退房应成功，实际：${JSON.stringify(coA.json)}`);
      assert.strictEqual(coA.json.欠款对冲, 0);
      assert.strictEqual(coA.json.留存金额, 200);
      assert.strictEqual(coA.json.退入金额, 1250, '实退应为 1000 + 50 + 200 = 1250');
      assert.strictEqual(coA.json.备注, '双方约定空调故障补偿200元');
      assert.ok(!coA.json.账务备注, '退房约定备注不得自动写入内部账务备注');

      const snapA = await req('GET', `/api/archives/snapshot?dir=${encodeURIComponent(coA.json.归档目录)}`);
      assert.strictEqual(snapA.status, 200);
      assert.ok(snapA.text.includes('其它补贴') && snapA.text.includes('空调故障补偿'), '退租快照应显示负数其它补贴及说明');
      assert.ok(snapA.text.includes('+¥200'), '退租快照其它补贴应显示 +¥200');
      assert.ok(snapA.text.includes('双方约定空调故障补偿200元'), '退租快照应显示退房备注');

      // 场景 B：有未结本期房租 500 + 负数其它补扣（-200）→ 净欠款对冲 300，多收转留存 0
      assert.strictEqual((await req('POST', '/api/houses', { 房号: '697', 房型: '月租' })).status, 200);
      assert.strictEqual((await req('POST', '/api/rooms', {
        房号: '697', 租客姓名: '补贴测客B', 月租金: 1000, 管理费: 20,
        押金: 1000, 房卡押金: 0, 水表底度: 100, 电表底度: 1000, 入住日: '2029-11-01'
      })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '697', 日期: '2029-12-01', 水表: 100, 电表: 1000 })).status, 200);

      // 场景 C：防篡改校验（负数本期房租 / 不一致多收转留存均返回 400）
      const badRent = await req('POST', '/api/checkout', {
        房号: '697', 日期: '2029-12-30',
        上月水底: 100, 上月电底: 1000, 退房水底: 100, 退房电底: 1000,
        退房卫生费: 0, 房间损耗: 0, 欠款对冲: 0,
        欠款对冲明细: { 上月结转: 0, 本期房租: -100, 本期管理费: 0, 原账单损耗: 0, 其它补扣: 0, 已收抵扣: 0, 多收转留存: 100, 起度来源: '上月底度' },
        退押金: true, 退房卡押金: true, 留存金额: 100
      });
      assert.strictEqual(badRent.status, 400, '负数本期房租必须被拦截');

      const badMismatch = await req('POST', '/api/checkout', {
        房号: '697', 日期: '2029-12-30',
        上月水底: 100, 上月电底: 1000, 退房水底: 100, 退房电底: 1000,
        退房卫生费: 0, 房间损耗: 0, 欠款对冲: 300,
        欠款对冲明细: { 上月结转: 0, 本期房租: 500, 本期管理费: 0, 原账单损耗: 0, 其它补扣: -200, 其它补扣项: [{ 说明: '搬家补贴', 金额: -200 }], 已收抵扣: 0, 多收转留存: 200, 起度来源: '上月底度' },
        退押金: true, 退房卡押金: true, 留存金额: 0
      });
      assert.strictEqual(badMismatch.status, 400, '不一致的多收转留存必须被拦截');

      const coB = await req('POST', '/api/checkout', {
        房号: '697', 日期: '2029-12-30',
        上月水底: 100, 上月电底: 1000, 退房水底: 100, 退房电底: 1000,
        退房卫生费: 0, 房间损耗: 0, 欠款对冲: 300,
        欠款对冲明细: {
          上月结转: 0, 本期房租: 500, 本期管理费: 0, 房租含管理费: true, 原账单损耗: 0,
          其它补扣: -200, 其它说明: '搬家补贴', 其它补扣项: [{ 说明: '搬家补贴', 金额: -200 }],
          已收抵扣: 0, 多收转留存: 0, 起度来源: '上月底度'
        },
        退押金: true, 退房卡押金: true, 留存金额: 0,
        备注: '协商搬家补贴200抵扣当期房租'
      });
      assert.strictEqual(coB.status, 200, `场景 B 退房应成功，实际：${JSON.stringify(coB.json)}`);
      assert.strictEqual(coB.json.欠款对冲, 300);
      assert.strictEqual(coB.json.留存金额, 0);
      assert.strictEqual(coB.json.退入金额, 700, '实退应为 1000 - 300 = 700');

      // 校验影子审计 S4/S8 恒等式：针对两条新退房记录均成立（共享 TMP_DIR 前序用例会制造 S1 历史日租夹具，这里精确核对退房相关项）
      const allData = JSON.parse(fs.readFileSync(path.join(TMP_DIR, '数据.json'), 'utf8'));
      const { 运行影子审计 } = require('./财务影子审计');
      const auditRes = 运行影子审计(allData);
      for (const prefix of ['S4.', 'S8.']) {
        const chk = (auditRes.检查明细 || []).find(c => String(c.名称 || '').startsWith(prefix));
        assert.ok(chk && chk.ok, `负数补贴退房后影子审计 ${prefix} 应通过，实际：${JSON.stringify(chk || auditRes.异常)}`);
      }

      // 前端源码静态回归：checkouts.js 退租单展示约定备注、列表账务备注不再回退 r.备注；rooms.js 支持负数补扣
      const checkoutsJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'checkouts.js'), 'utf8');
      assert.ok(!checkoutsJs.includes('r.账务备注 || r.倒补备注 || r.备注'), '退房列表账务备注不得回退至共议备注 r.备注');
      assert.ok(checkoutsJs.includes('退租备注条') && checkoutsJs.includes('备注 / 约定条款'), '退租结算单应独立展示 r.备注');
      assert.ok(checkoutsJs.includes('其它补贴'), '退租结算单应正确展示负数其它补贴');
      const roomsJs45 = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rooms.js'), 'utf8');
      assert.ok(!roomsJs45.includes('class="退补金额" type="number" min="0"'), '其它补扣金额输入不得再限制 min="0"');
      assert.ok(!roomsJs45.includes('Math.max(0, n)'), '其它补扣收集计算不得再截断负数');
    });

    await test('46. 修改退租单（原位编辑+流水/归档同步+正负翻转）+ 其它补扣长文本零截断 + 边界拦截', async () => {
      assert.strictEqual((await req('POST', '/api/houses', { 房号: '698', 房型: '月租' })).status, 200);
      assert.strictEqual((await req('POST', '/api/settings', { 当前月份: '2029-12', 水价: 5, 电价: 1.3 })).status, 200);
      assert.strictEqual((await req('POST', '/api/rooms', {
        房号: '698', 租客姓名: '编辑测客', 月租金: 1000, 管理费: 20,
        押金: 1000, 房卡押金: 50, 水表底度: 100, 电表底度: 1000, 入住日: '2029-08-20'
      })).status, 200);
      assert.strictEqual((await req('POST', '/api/prepay', { 房号: '698', 月份: '2029-08', 类型: '房租', 金额: 6000 })).status, 200);
      assert.strictEqual((await req('POST', '/api/prepay', { 房号: '698', 月份: '2029-08', 类型: '管理费', 金额: 120 })).status, 200);
      assert.strictEqual((await req('POST', '/api/meters', { 房号: '698', 日期: '2029-12-20', 水表: 110, 电表: 1100 })).status, 200);
      const b698 = (await req('GET', '/api/bills?month=2029-12&房号=698')).json.find(x => x.房号 === '698');
      assert.strictEqual((await req('POST', '/api/bills/collect', { 房号: '698', 月份: '2029-12', 实收: b698.应付租金, 强制: true, 收款日期: '2029-12-21' })).status, 200);

      // 首次退房：实退 1000+50+1020-5-13-50-1000 = 1002
      const co0 = await req('POST', '/api/checkout', {
        房号: '698', 日期: '2029-12-30',
        上月水底: 110, 上月电底: 1100, 退房水底: 111, 退房电底: 1110,
        退房卫生费: 50, 房间损耗: 0, 损耗说明: '',
        欠款对冲: 1000,
        欠款对冲明细: {
          上月结转: 0, 本期房租: 0, 本期管理费: 0, 房租含管理费: true, 原账单损耗: 0,
          其它补扣: 1000, 其它说明: '未满期扣押金', 其它补扣项: [{ 说明: '未满期扣押金', 金额: 1000 }],
          已收抵扣: 0, 多收转留存: 0, 起度来源: '本月底度', 本月已抄水底: 110, 本月已抄电底: 1100
        },
        退押金: true, 退房卡押金: true, 留存金额: 1020, 留存说明: '预缴剩余 ¥1020',
        备注: '初次备注',
      });
      assert.strictEqual(co0.status, 200, `首次退房应成功：${JSON.stringify(co0.json)}`);
      assert.strictEqual(co0.json.退入金额, 1002);
      const origId = co0.json.id;
      const origDir = co0.json.归档目录;
      const origTxId = co0.json.流水id;
      assert.ok(origTxId > 0, '正实退应生成支出流水');

      // 补充内部账务备注，后续 PUT 修改退租单必须原样保留
      assert.strictEqual((await req('POST', `/api/checkouts/${origId}/note`, { 账务备注: '内部核对留痕' })).status, 200);

      // 1) edit-preview 纯只读预览
      const ep = await req('GET', `/api/checkouts/${origId}/edit-preview`);
      assert.strictEqual(ep.status, 200, `edit-preview 应成功：${JSON.stringify(ep.json)}`);
      assert.strictEqual(ep.json.已交押金, 1000);
      assert.strictEqual(ep.json.已交房卡押金, 50);
      assert.strictEqual(ep.json.预缴房, true);
      assert.strictEqual(ep.json.预缴留存, 1020);
      assert.ok(ep.json.预缴详情 && ep.json.预缴详情.总额 === 6120 && ep.json.预缴详情.余额 === 1020, `edit-preview 应返回结构化预缴详情，实际：${JSON.stringify(ep.json.预缴详情)}`);
      assert.ok(ep.json.预缴详情.说明.includes('共预缴') && ep.json.预缴详情.说明.includes('剩余'), `预缴详情说明应清晰可读：${ep.json.预缴详情.说明}`);
      assert.strictEqual(ep.json.原记录.id, origId);
      const listWithPrepay = (await req('GET', '/api/checkouts')).json.find(x => x.id === origId);
      assert.ok(listWithPrepay && listWithPrepay.预缴详情 && listWithPrepay.预缴详情.总额 === 6120 && listWithPrepay.预缴详情.余额 === 1020 && listWithPrepay.预缴详情.说明.includes('共预缴'), 'GET /api/checkouts 应为老退租单自动附带只读预缴详情');
      const roomsNow = (await req('GET', '/api/rooms')).json;
      const r698Now = roomsNow.find(x => x.房号 === '698');
      assert.ok(r698Now && !r698Now.租客姓名, 'edit-preview 不得将已退房间写入在租状态');
      const diskAfterEp = JSON.parse(fs.readFileSync(path.join(TMP_DIR, '数据.json'), 'utf8'));
      assert.ok(!diskAfterEp.rooms.some(x => x.房号 === '698'), 'edit-preview 不得污染磁盘 rooms');

      // 2) 原位修改：修改电表底度(1110->1120，电费26)+卫生费(50->80)+220字以上长说明+备注
      const 长说明 = '合同租期约定核对说明：' + '退房按实际居住自然月折算并保留全部协商明细记录，'.repeat(10);
      assert.ok(长说明.length > 220 && 长说明.length <= 500, `测试长说明应大于 220 且不超过 500 字，实际 ${长说明.length}`);
      const edit1 = await req('PUT', `/api/checkouts/${origId}`, {
        房号: '698', 日期: '2029-12-30',
        上月水底: 110, 上月电底: 1100, 退房水底: 111, 退房电底: 1120,
        退房卫生费: 80, 房间损耗: 0, 损耗说明: '',
        欠款对冲: 1000,
        欠款对冲明细: {
          上月结转: 0, 本期房租: 0, 本期管理费: 0, 房租含管理费: true, 原账单损耗: 0,
          其它补扣: 1000, 其它说明: 长说明, 其它补扣项: [{ 说明: 长说明, 金额: 1000 }],
          已收抵扣: 0, 多收转留存: 0, 起度来源: '本月底度', 本月已抄水底: 110, 本月已抄电底: 1100
        },
        退押金: true, 退房卡押金: true, 留存金额: 1020, 留存说明: '预缴剩余 ¥1020',
        备注: '修改后约定备注',
      });
      assert.strictEqual(edit1.status, 200, `原位修改应成功：${JSON.stringify(edit1.json)}`);
      assert.strictEqual(edit1.json.id, origId, '修改应保留原记录 id');
      assert.strictEqual(edit1.json.退入金额, 959, '实退应更新为 2070 - 5 - 26 - 80 - 1000 = 959');
      assert.strictEqual(edit1.json.账务备注, '内部核对留痕', '修改退租单不得抹掉已有内部账务备注');
      assert.strictEqual(edit1.json.备注, '修改后约定备注');
      assert.strictEqual(edit1.json.欠款对冲明细.其它补扣项[0].说明, 长说明, '长说明必须完整落库零截断');
      assert.strictEqual(edit1.json.欠款对冲明细.其它说明, 长说明, '其它说明汇总必须完整落库零截断');
      assert.strictEqual(edit1.json.流水id, origTxId, '正→正修改应原位复用支出流水 id');
      assert.strictEqual(edit1.json.归档目录, origDir, '同日期修改应复用原归档目录不产生 _2 后缀');

      const tx698 = (await req('GET', '/api/transactions?month=2029-12')).json.filter(t => String(t.事项 || '').includes('698退房退还'));
      assert.strictEqual(tx698.length, 1, '原位修改不得产生重复退还支出流水');
      assert.strictEqual(tx698[0].金额, 959, '原位修改必须同步更新支出流水金额');

      const snap1 = await req('GET', `/api/archives/snapshot?dir=${encodeURIComponent(origDir)}`);
      assert.strictEqual(snap1.status, 200);
      assert.ok(snap1.text.includes(长说明), '退租快照应完整展示 220+ 字长说明无截断');
      assert.ok(snap1.text.includes('修改后约定备注'), '退租快照应刷新为修改后备注');
      assert.ok(snap1.text.includes('959'), '退租快照应刷新为新实退金额 959');

      // 3) 实退正→负翻转：删除旧支出流水并解除 流水id
      const editNeg = await req('PUT', `/api/checkouts/${origId}`, {
        房号: '698', 日期: '2029-12-30',
        上月水底: 110, 上月电底: 1100, 退房水底: 111, 退房电底: 1120,
        退房卫生费: 80, 房间损耗: 0, 损耗说明: '',
        欠款对冲: 2500,
        欠款对冲明细: {
          上月结转: 0, 本期房租: 0, 本期管理费: 0, 房租含管理费: true, 原账单损耗: 0,
          其它补扣: 2500, 其它说明: '测试转补缴', 其它补扣项: [{ 说明: '测试转补缴', 金额: 2500 }],
          已收抵扣: 0, 多收转留存: 0, 起度来源: '本月底度', 本月已抄水底: 110, 本月已抄电底: 1100
        },
        退押金: true, 退房卡押金: true, 留存金额: 1020, 留存说明: '预缴剩余 ¥1020',
        备注: '改为应补缴',
      });
      assert.strictEqual(editNeg.status, 200);
      assert.strictEqual(editNeg.json.退入金额, -541, '应为 2070 - 5 - 26 - 80 - 2500 = -541');
      assert.strictEqual(editNeg.json.流水id, undefined, '实退<=0 时不得挂 流水id');
      const txAfterNeg = (await req('GET', '/api/transactions?month=2029-12')).json.filter(t => String(t.事项 || '').includes('698退房退还'));
      assert.strictEqual(txAfterNeg.length, 0, '正→负修改必须删除旧退还支出流水');

      // 4) 边界拦截：已平账的倒补记录禁止直接修改
      assert.strictEqual((await req('POST', `/api/checkouts/${origId}/settled`, { 方式: '平账', 月份: '2029-12' })).status, 200);
      const blkEp = await req('GET', `/api/checkouts/${origId}/edit-preview`);
      assert.strictEqual(blkEp.status, 400, '已处理补缴记录 edit-preview 应返回 400');
      assert.ok(String(blkEp.json.错误 || '').includes('撤销处理'));
      assert.strictEqual((await req('POST', `/api/checkouts/${origId}/unsettle`)).status, 200);

      // 5) 实退负→正翻转：自动重建支出流水并校验 S4/S8 闭环
      const editBackPos = await req('PUT', `/api/checkouts/${origId}`, {
        房号: '698', 日期: '2029-12-30',
        上月水底: 110, 上月电底: 1100, 退房水底: 111, 退房电底: 1120,
        退房卫生费: 80, 房间损耗: 0, 损耗说明: '',
        欠款对冲: 1000,
        欠款对冲明细: {
          上月结转: 0, 本期房租: 0, 本期管理费: 0, 房租含管理费: true, 原账单损耗: 0,
          其它补扣: 1000, 其它说明: 长说明, 其它补扣项: [{ 说明: 长说明, 金额: 1000 }],
          已收抵扣: 0, 多收转留存: 0, 起度来源: '本月底度', 本月已抄水底: 110, 本月已抄电底: 1100
        },
        退押金: true, 退房卡押金: true, 留存金额: 1020, 留存说明: '预缴剩余 ¥1020',
        备注: '改回正实退',
      });
      assert.strictEqual(editBackPos.status, 200);
      assert.strictEqual(editBackPos.json.退入金额, 959);
      assert.ok(editBackPos.json.流水id > 0, '负→正修改应重建支出流水');
      const allData46 = JSON.parse(fs.readFileSync(path.join(TMP_DIR, '数据.json'), 'utf8'));
      const { 运行影子审计 } = require('./财务影子审计');
      const auditRes46 = 运行影子审计(allData46);
      for (const prefix of ['S4.', 'S8.']) {
        const chk = (auditRes46.检查明细 || []).find(c => String(c.名称 || '').startsWith(prefix));
        assert.ok(chk && chk.ok, `修改退租单后影子审计 ${prefix} 应通过，实际：${JSON.stringify(chk || auditRes46.异常)}`);
      }

      // 6) 边界拦截：房间已重新入住后禁止修改旧退租单
      assert.strictEqual((await req('POST', '/api/rooms', {
        房号: '698', 租客姓名: '后任新客', 月租金: 1000, 管理费: 20,
        押金: 1000, 房卡押金: 50, 水表底度: 111, 电表底度: 1120, 入住日: '2029-12-31'
      })).status, 200);
      const blkOccupied = await req('PUT', `/api/checkouts/${origId}`, { 房号: '698', 日期: '2029-12-30' });
      assert.strictEqual(blkOccupied.status, 400, '已重新入住房间修改旧退租单应返回 400');

      // 7) 前端源码静态回归
      const coJs46 = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'checkouts.js'), 'utf8');
      assert.ok(coJs46.includes('打开撤销退房选择') && coJs46.includes('修改退租单') && coJs46.includes('打开修改退租单'), 'checkouts.js 应提供修改退租单/撤销退房二选一');
      const rmJs46 = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rooms.js'), 'utf8');
      assert.ok(rmJs46.includes('<textarea rows="1" class="退补说明"') && rmJs46.includes('<textarea rows="2" id="退备注"'), '补扣说明与备注应升级为多行自适应 textarea');
      assert.ok(rmJs46.includes('`/api/checkouts/${编辑id}`'), 'rooms.js 编辑模式应调用 PUT /api/checkouts/:id');
      const css46 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
      assert.ok(!css46.includes('.退租表 td:first-child { white-space: nowrap; }'), '退租表左列不得再强制不换行截断长文本');
      assert.ok(css46.includes('.退租表 th.数字, .退租表 td.数字') && css46.includes('vertical-align: middle'), '退租表金额表头与数字应统一右对齐并垂直居中');
      assert.ok(!css46.includes('.退租总.退 .退租总额 { color: var(--ok-text'), '实退金额应保持红色展示');
      assert.ok(coJs46.includes('徽章 已平账') && css46.includes('.徽章.已平账'), '已平账应使用胶囊徽章样式');
      assert.ok(css46.includes('.字段 input, .字段 select, .字段 textarea') && css46.includes('resize: none;'), 'textarea 应继承统一圆角表单样式且去掉拖拽角');
      assert.ok(coJs46.includes('退租总左') && coJs46.includes('退租总标'), '退租结算单总计行实退/应补缴应左对齐展示');
      assert.ok(rmJs46.includes('id="退留存说明"') && rmJs46.includes('预缴台账：'), '退房弹窗应展示预缴台账提示与可编辑留存说明');
    });

    console.log(`\n全部 ${passed} 项核心回归测试通过！`);
  } finally {
    child.kill();
    await new Promise(r => setTimeout(r, 250));
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch (e) {}
    if (stderrBuf.trim()) {
      console.error('子进程 stderr 输出：\n' + stderrBuf);
    }
  }
}

main().catch(err => {
  console.error('\n[FAIL] 测试失败：', err);
  process.exit(1);
});
