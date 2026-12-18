// 附件与退房归档端到端测试（零外部依赖，隔离临时数据目录）
// 用法：node test/attachments.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const { spawn } = require('child_process');

const KEY = 'test-backup-key-123456';
const PASS = 'testpass123';
const 活动子进程 = new Set();
const 临时目录表 = new Set();
function 兜底清理() {
  for (const c of 活动子进程) { try { if (!c.killed) c.kill('SIGTERM'); } catch (e) {} }
  for (const d of 临时目录表) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} }
}
process.once('SIGTERM', () => { 兜底清理(); process.exit(143); });
process.once('SIGINT', () => { 兜底清理(); process.exit(130); });
process.once('exit', 兜底清理);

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

function 准备数据目录(dir) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(PASS, salt, 64).toString('hex');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '登录凭据.json'), JSON.stringify({ 用户名: 'admin', 盐: salt, 哈希: hash }), 'utf8');
}

// 用与服务端一致的口令加密格式解开导出的备份
function 解开备份(包, 口令) {
  const key = crypto.scryptSync(口令, Buffer.from(包.salt, 'hex'), 32);
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(包.iv, 'hex'));
  d.setAuthTag(Buffer.from(包.tag, 'hex'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(包.data, 'base64')), d.final()]).toString('utf8'));
}

function 造JPEG(n = 3000) { return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(n)]); }
function 造PDF(n = 2000) { return Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(n)]); }

async function 启动服务(port, dataDir, withKey, reuseDir = false) {
  const 实际端口 = port || await 找空闲端口();
  临时目录表.add(dataDir);
  if (!reuseDir) 准备数据目录(dataDir);
  const env = { ...process.env, PORT: String(实际端口), DATA_DIR: dataDir };
  if (withKey) env.BACKUP_KEY = KEY; else delete env.BACKUP_KEY;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  活动子进程.add(child);
  child.on('exit', () => 活动子进程.delete(child));
  child.stderr.on('data', () => {});
  const base = `http://127.0.0.1:${实际端口}`;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${base}/login`); if (r.status === 200) break; } catch (e) {}
    await new Promise(r => setTimeout(r, 100));
  }
  const ctx = { base, cookie: '', child, dataDir };
  const login = await 请求(ctx, 'POST', '/api/login', { 用户名: 'admin', 密码: PASS }, false);
  assert.strictEqual(login.status, 200, '登录失败');
  ctx.cookie = login.setCookie.split(';')[0];
  return ctx;
}

async function 请求(ctx, method, url, body, useCookie = true, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (useCookie && ctx.cookie) headers.Cookie = ctx.cookie;
  let payload;
  if (Buffer.isBuffer(body)) { headers['Content-Type'] = headers['Content-Type'] || 'application/octet-stream'; payload = body; }
  else if (typeof body === 'string') { headers['Content-Type'] = headers['Content-Type'] || 'application/json'; payload = body; }
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(ctx.base + url, { method, headers, body: payload, redirect: 'manual' });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString('utf8')); } catch (e) {}
  return { status: r.status, json, buf, text: buf.toString('utf8'), type: r.headers.get('content-type') || '', headers: r.headers, setCookie: r.headers.get('set-cookie') };
}

async function 停止(ctx) { ctx.child.kill(); await new Promise(r => setTimeout(r, 200)); }

let 通过 = 0, 失败 = 0;
async function 用例(名, 函数) {
  try { await 函数(); 通过 += 1; console.log(`  [PASS] ${名}`); }
  catch (e) { 失败 += 1; console.log(`  [FAIL] ${名}\n         ${e.message}`); }
}

async function 场景A_已配置密钥() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-a-'));
  const ctx = await 启动服务(0, dir, true);
  const 房号 = 'A202';
  let jpgPid, pdfPid, jpgBytes, pdfBytes, roomId, checkoutId, archiveDir;
  try {
    await 用例('A1 房源可创建（附件测试前置）', async () => {
      const h = await 请求(ctx, 'POST', '/api/houses', { 房号, 房型: '月租' });
      assert.ok(h.status === 200 || h.status === 201, `status ${h.status} ${h.text}`);
    });

    await 用例('A2 非图片/PDF 内容（伪装成图片的 HTML）被拒绝', async () => {
      const r = await 请求(ctx, 'POST', '/api/attachments?类型=合同&名称=evil.jpg', Buffer.from('<html><script>alert(1)</script></html>'));
      assert.strictEqual(r.status, 400);
      assert.ok(r.json.错误);
    });

    await 用例('A3 超过 5 MB 被拒绝，类型不在白名单被拒绝', async () => {
      const big = await 请求(ctx, 'POST', '/api/attachments?类型=合同&名称=big.jpg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(5 * 1024 * 1024)]));
      assert.strictEqual(big.status, 400);
      const bad = await 请求(ctx, 'POST', '/api/attachments?类型=木马&名称=a.jpg', 造JPEG());
      assert.strictEqual(bad.status, 400);
    });

    await 用例('A4 合法 JPEG 合同照片上传成功，落盘加密并生成密钥校验文件', async () => {
      jpgBytes = 造JPEG();
      const r = await 请求(ctx, 'POST', '/api/attachments?类型=合同&名称=' + encodeURIComponent('合同正页.jpg'), jpgBytes);
      assert.strictEqual(r.status, 200, r.text);
      assert.match(r.json.pid, /^[a-f0-9]{32}$/);
      assert.strictEqual(r.json.类型, '合同');
      assert.strictEqual(r.json.名称, '合同正页.jpg');
      jpgPid = r.json.pid;
      const 待 = path.join(dir, '附件', '待上传', `${jpgPid}.enc`);
      assert.ok(fs.existsSync(待), '待上传文件应落盘');
      assert.ok(!fs.readFileSync(待).subarray(0, 3).equals(jpgBytes.subarray(0, 3)), '磁盘上不得是明文');
      assert.strictEqual(fs.readFileSync(待).subarray(0, 6).toString(), 'RMENC1', '应为加密格式');
      assert.ok(fs.existsSync(path.join(dir, '附件', '密钥校验.json')), '应生成密钥校验文件');
    });

    await 用例('A5 PDF 身份证附件上传成功', async () => {
      pdfBytes = 造PDF();
      const r = await 请求(ctx, 'POST', '/api/attachments?类型=身份证&名称=' + encodeURIComponent('身份证.pdf'), pdfBytes);
      assert.strictEqual(r.status, 200, r.text);
      pdfPid = r.json.pid;
    });

    await 用例('A6 新增租客时认领附件：文件从待上传移到在租，并写入房间', async () => {
      const r = await 请求(ctx, 'POST', '/api/rooms', {
        房号, 租客姓名: '王五', 电话: '13800000002', 身份证: '110101199001011234',
        月租金: 1200, 管理费: 20, 押金: 1200, 房卡押金: 0, 入住日: '2026-10-05',
        附件: [
          { pid: jpgPid, 类型: '合同', 名称: '合同正页.jpg', 大小: 3000 },
          { pid: pdfPid, 类型: '身份证', 名称: '身份证.pdf', 大小: 2000 },
        ],
      });
      assert.strictEqual(r.status, 200, r.text);
      roomId = r.json.id;
      assert.strictEqual(r.json.附件.length, 2);
      assert.strictEqual(r.json.附件[0].名称, 'A202_合同_王五.jpg', '保存房间时应自动按 房号_类型_姓名 更名');
      assert.strictEqual(r.json.附件[1].名称, 'A202_身份证_王五.pdf');
      assert.ok(fs.existsSync(path.join(dir, '附件', '在租', `${jpgPid}.enc`)));
      assert.ok(!fs.existsSync(path.join(dir, '附件', '待上传', `${jpgPid}.enc`)));
    });

    await 用例('A7 已认领的附件编号不能被第二个房间重复认领', async () => {
      const r = await 请求(ctx, 'POST', '/api/rooms', { 房号: 'A203', 租客姓名: '重复', 附件: [{ pid: jpgPid, 类型: '合同', 名称: 'x.jpg' }] });
      assert.strictEqual(r.status, 400);
    });

    await 用例('A8 查看与下载附件：解密还原原始字节，带 nosniff，download=1 返回 attachment', async () => {
      const r = await 请求(ctx, 'GET', `/api/attachments/${jpgPid}`);
      assert.strictEqual(r.status, 200, r.text);
      assert.strictEqual(r.type, 'image/jpeg');
      assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
      assert.ok((r.headers.get('content-disposition') || '').startsWith('inline;'));
      assert.ok(r.buf.equals(jpgBytes), '解密内容必须与上传原文一致');
      const p = await 请求(ctx, 'GET', `/api/attachments/${pdfPid}?download=1`);
      assert.strictEqual(p.type, 'application/pdf');
      assert.ok((p.headers.get('content-disposition') || '').startsWith('attachment;'));
      assert.ok((p.headers.get('content-disposition') || '').includes(encodeURIComponent('A202_身份证_王五.pdf')));
      assert.ok(p.buf.equals(pdfBytes));
    });

    await 用例('A9 未登录不能查看附件', async () => {
      const r = await 请求(ctx, 'GET', `/api/attachments/${jpgPid}`, undefined, false);
      assert.strictEqual(r.status, 401);
    });

    await 用例('A10 换房保留附件：换房后新房保留附件且仍可查看', async () => {
      await 请求(ctx, 'POST', '/api/houses', { 房号: 'A209', 房型: '月租' });
      const sw = await 请求(ctx, 'POST', '/api/switch', { 原房号: 房号, 新房号: 'A209', 新水底: 10, 新电底: 20 });
      assert.strictEqual(sw.status, 200, sw.text);
      assert.strictEqual((sw.json.附件 || []).length, 2, '换房后新房应保留 2 份附件');
      const 看 = await 请求(ctx, 'GET', `/api/attachments/${jpgPid}`);
      assert.strictEqual(看.status, 200, '换房后附件仍应可查看');
      // 换回 A202 继续后续测试
      const back = await 请求(ctx, 'POST', '/api/switch', { 原房号: 'A209', 新房号: 房号, 新水底: 10, 新电底: 20 });
      assert.strictEqual(back.status, 200, back.text);
      roomId = back.json.id;
      assert.strictEqual((back.json.附件 || []).length, 2);
    });

    await 用例('A11 编辑房间时追加附件；删除单个附件后文件与引用同时消失', async () => {
      const 新 = await 请求(ctx, 'POST', '/api/attachments?类型=收据&名称=' + encodeURIComponent('押金收据.jpg'), 造JPEG(800));
      assert.strictEqual(新.status, 200);
      const put = await 请求(ctx, 'PUT', `/api/rooms/${roomId}`, { 租客姓名: '王五', 月租金: 1200, 管理费: 20, 入住日: '2026-10-05', 附件: [{ pid: 新.json.pid, 类型: '收据', 名称: '押金收据.jpg', 大小: 800 }] });
      assert.strictEqual(put.status, 200, put.text);
      assert.strictEqual(put.json.附件.length, 3, '编辑后应为 3 份附件');
      const del = await 请求(ctx, 'DELETE', `/api/rooms/${roomId}/attachments/${新.json.pid}`);
      assert.strictEqual(del.status, 200);
      assert.strictEqual(del.json.附件.length, 2);
      assert.ok(!fs.existsSync(path.join(dir, '附件', '在租', `${新.json.pid}.enc`)));
    });

    await 用例('A12 退房：按 房号/租客_入住日至退房日 生成两层归档目录，有附件则搬入附件子目录', async () => {
      const today = 北京日期();
      const r = await 请求(ctx, 'POST', '/api/checkout', { 房号, 日期: today, 上月水底: 10, 退房水底: 12, 上月电底: 20, 退房电底: 25, 退押金: true, 退房卡押金: true, 身份证: '110101199001011234' });
      assert.strictEqual(r.status, 200, r.text);
      assert.strictEqual(r.json.归档状态, '已归档');
      checkoutId = r.json.id;
      archiveDir = r.json.归档目录;
      assert.strictEqual(archiveDir, `A202/王五_2026-10-05至${today}`);
      assert.strictEqual(r.json.保留至, `${Number(today.slice(0, 4)) + 3}${today.slice(4)}`, '保留期默认 3 年');
      const base = path.join(dir, '归档', ...archiveDir.split('/'));
      assert.ok(fs.existsSync(path.join(base, '档案.enc')));
      assert.ok(fs.existsSync(path.join(base, '快照.enc')));
      assert.ok(fs.existsSync(path.join(base, '附件', `${jpgPid}.enc`)));
      assert.ok(!fs.existsSync(path.join(dir, '附件', '在租', `${jpgPid}.enc`)), '附件应已搬离在租');
      const 档案原文 = fs.readFileSync(path.join(base, '档案.enc'));
      assert.ok(!档案原文.toString('utf8').includes('王五'), '档案磁盘文件不得出现明文姓名');
    });

    await 用例('A13 快照：解密后是退租快照页，带 CSP 安全头，身份证已脱敏', async () => {
      const r = await 请求(ctx, 'GET', `/api/archives/snapshot?dir=${encodeURIComponent(archiveDir)}`);
      assert.strictEqual(r.status, 200, r.text);
      assert.ok(r.type.startsWith('text/html'));
      assert.ok((r.headers.get('content-security-policy') || '').includes("default-src 'none'"));
      assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(r.text.includes('退租快照') && r.text.includes('A202') && r.text.includes('王五'));
      assert.ok(r.text.includes('110101********1234'));
      assert.ok(!r.text.includes('110101199001011234'));
      assert.ok(r.text.includes('A202_合同_王五.jpg'));
    });

    await 用例('A14 归档中的附件仍可查看（通过退房记录找到）', async () => {
      const r = await 请求(ctx, 'GET', `/api/attachments/${jpgPid}`);
      assert.strictEqual(r.status, 200, r.text);
      assert.ok(r.buf.equals(jpgBytes));
    });

    await 用例('A15 路径穿越与非法编号被拒绝', async () => {
      const 穿越 = await 请求(ctx, 'GET', '/api/archives/..%2F..%2Fdata/snapshot');
      assert.strictEqual(穿越.status, 404);
      const 坏 = await 请求(ctx, 'GET', '/api/attachments/..%2F..%2F%E6%95%B0%E6%8D%AE');
      assert.strictEqual(坏.status, 400);
      const 删 = await 请求(ctx, 'DELETE', '/api/attachments/..%2Fx');
      assert.strictEqual(删.status, 400);
    });

    await 用例('A16 撤销退房（3 天内）：附件搬回在租，房间恢复附件，归档文件夹删除', async () => {
      const r = await 请求(ctx, 'POST', `/api/checkouts/undo/${checkoutId}`);
      assert.strictEqual(r.status, 200, r.text);
      assert.ok(!fs.existsSync(path.join(dir, '归档', archiveDir)), '归档文件夹应删除');
      assert.ok(fs.existsSync(path.join(dir, '附件', '在租', `${jpgPid}.enc`)), '附件应回到在租');
      const 房 = (await 请求(ctx, 'GET', '/api/rooms')).json.find(x => x.房号 === 房号);
      assert.ok(房 && 房.附件 && 房.附件.length === 2, '房间应恢复两份附件');
    });

    await 用例('A17 手动删除归档（保留退房结算单），以及删除整条退房记录', async () => {
      // 先测试仅删除归档文件，保留退房结算记录
      const r1 = await 请求(ctx, 'POST', '/api/checkout', { 房号, 日期: 北京日期(), 上月水底: 12, 退房水底: 12, 上月电底: 25, 退房电底: 25, 退押金: false, 退房卡押金: false });
      assert.strictEqual(r1.status, 200, r1.text);
      const 目录1 = path.join(dir, '归档', ...r1.json.归档目录.split('/'));
      assert.ok(fs.existsSync(目录1));
      const 清 = await 请求(ctx, 'DELETE', `/api/checkouts/${r1.json.id}/archive`);
      assert.strictEqual(清.status, 200, 清.text);
      assert.ok(!fs.existsSync(目录1), '手动删除归档后文件夹应删除');
      const 列 = (await 请求(ctx, 'GET', '/api/checkouts')).json;
      const 条 = 列.find(x => x.id === r1.json.id);
      assert.ok(条, '退房结算记录应保留');
      assert.strictEqual(条.归档状态, '已清理');
      // 再删除整条退房记录
      const d = await 请求(ctx, 'DELETE', `/api/checkouts/${r1.json.id}`);
      assert.strictEqual(d.status, 200);
    });

    await 用例('A18 无附件且异常入住日退房归档：不建附件空目录，快照注明逐月账单缺失', async () => {
      await 请求(ctx, 'POST', '/api/houses', { 房号: 'A210', 房型: '月租' });
      const 入 = await 请求(ctx, 'POST', '/api/rooms', { 房号: 'A210', 租客姓名: '缺日租客', 月租金: 800, 管理费: 0, 入住日: '' });
      assert.strictEqual(入.status, 200);
      const 出 = await 请求(ctx, 'POST', '/api/checkout', { 房号: 'A210', 日期: 北京日期(), 上月水底: 0, 退房水底: 0, 上月电底: 0, 退房电底: 0 });
      assert.strictEqual(出.status, 200);
      const 归档路径 = path.join(dir, '归档', ...出.json.归档目录.split('/'));
      assert.ok(fs.existsSync(path.join(归档路径, '档案.enc')));
      assert.ok(!fs.existsSync(path.join(归档路径, '附件')), '没有附件时不应自动生成 附件/ 文件夹');
      const 快 = await 请求(ctx, 'GET', `/api/archives/snapshot?dir=${encodeURIComponent(出.json.归档目录)}`);
      assert.strictEqual(快.status, 200);
      assert.ok(快.text.includes('逐月账单缺失'), '快照页应注明逐月账单缺失');
    });

    await 用例('A18b 补缴核收与撤销状态实时同步到退租快照且严格隔离内部备注', async () => {
      await 请求(ctx, 'POST', '/api/houses', { 房号: 'A211', 房型: '月租' });
      const 入 = await 请求(ctx, 'POST', '/api/rooms', {
        房号: 'A211', 租客姓名: '测试补缴客', 月租金: 1000, 管理费: 20,
        押金: 100, 房卡押金: 0, 入住日: '2026-09-07',
      });
      assert.strictEqual(入.status, 200, 入.text);
      const today = 北京日期();
      const 出 = await 请求(ctx, 'POST', '/api/checkout', {
        房号: 'A211', 日期: today, 上月水底: 0, 退房水底: 50, 上月电底: 0, 退房电底: 0, 退房卫生费: 0,
      });
      assert.strictEqual(出.status, 200, 出.text);
      assert.strictEqual(出.json.退入金额, -150);

      const s1 = await 请求(ctx, 'GET', `/api/archives/snapshot?dir=${encodeURIComponent(出.json.归档目录)}`);
      assert.strictEqual(s1.status, 200);
      assert.ok(s1.text.includes('待租客补缴'), '初始快照应标注待租客补缴');

      const 核收 = await 请求(ctx, 'POST', `/api/checkouts/${出.json.id}/settled`, {
        方式: '核收', 金额: 150, 月份: today.slice(0, 7), 备注: '内部私密核收备注XYZ',
      });
      assert.strictEqual(核收.status, 200, 核收.text);
      const s2 = await 请求(ctx, 'GET', `/api/archives/snapshot?dir=${encodeURIComponent(出.json.归档目录)}`);
      assert.strictEqual(s2.status, 200);
      assert.ok(s2.text.includes('已核收 ¥150.00'), '核收后快照应实时同步已核收金额');
      assert.ok(!s2.text.includes('内部私密核收备注XYZ'), '房东内部备注绝不能进入可打印退租快照');

      const 撤 = await 请求(ctx, 'POST', `/api/checkouts/${出.json.id}/unsettle`);
      assert.strictEqual(撤.status, 200, 撤.text);
      const s3 = await 请求(ctx, 'GET', `/api/archives/snapshot?dir=${encodeURIComponent(出.json.归档目录)}`);
      assert.strictEqual(s3.status, 200);
      assert.ok(s3.text.includes('待租客补缴'), '撤销核收后快照应恢复待租客补缴');
    });

    let 导出pid, 临时pid;
    await 用例('A19 导出：含在租附件与密钥校验文件，排除待上传临时文件；关闭后不含文件', async () => {
      await 请求(ctx, 'POST', '/api/houses', { 房号: 'A205', 房型: '月租' });
      const 临时 = await 请求(ctx, 'POST', '/api/attachments?类型=其他&名称=未保存临时.jpg', 造JPEG(500));
      临时pid = 临时.json.pid;
      const 上传 = await 请求(ctx, 'POST', '/api/attachments?类型=合同&名称=导出用.jpg', 造JPEG(1200));
      assert.strictEqual(上传.status, 200);
      导出pid = 上传.json.pid;
      const 入 = await 请求(ctx, 'POST', '/api/rooms', { 房号: 'A205', 租客姓名: '导出测试', 月租金: 500, 管理费: 0, 入住日: '2026-10-05', 附件: [{ pid: 导出pid, 类型: '合同', 名称: '导出用.jpg', 大小: 1200 }] });
      assert.strictEqual(入.status, 200, 入.text);
      const 口令 = 'export-passphrase-123';
      const 有 = await 请求(ctx, 'POST', '/api/export', { 口令 });
      assert.strictEqual(有.status, 200, 有.text);
      const 包 = 解开备份(有.json, 口令);
      assert.ok(包.文件 && 包.文件[`附件/在租/${导出pid}.enc`], '应包含在租附件');
      assert.ok(包.文件['附件/密钥校验.json'], '应显式包含密钥校验文件');
      assert.ok(!包.文件[`附件/待上传/${临时pid}.enc`], '不应包含待上传临时文件');
      const 无 = await 请求(ctx, 'POST', '/api/export', { 口令, 含附件: false });
      assert.ok(!解开备份(无.json, 口令).文件, '关闭附件时不应包含文件');
    });

    await 用例('A20 导入还原：删掉在租附件、两层归档与校验文件并制造多余归档后，导入精确镜像还原', async () => {
      const 口令 = 'export-passphrase-123';
      const 有 = await 请求(ctx, 'POST', '/api/export', { 口令 });
      const 文件 = path.join(dir, '附件', '在租', `${导出pid}.enc`);
      const 校验 = path.join(dir, '附件', '密钥校验.json');
      const 归档房目录 = path.join(dir, '归档', 'A210');
      const 多余归档 = path.join(dir, '归档', 'Z999', '多余租客_2026-01-01至2026-02-01');
      const 原 = fs.readFileSync(文件);
      fs.rmSync(文件);
      fs.rmSync(校验);
      fs.rmSync(归档房目录, { recursive: true, force: true });
      fs.mkdirSync(多余归档, { recursive: true });
      fs.writeFileSync(path.join(多余归档, '档案.enc'), 'extra');
      const 导入 = await 请求(ctx, 'POST', '/api/import', { 备份: 有.json, 口令 });
      assert.strictEqual(导入.status, 200, 导入.text);
      assert.ok(fs.existsSync(文件), '导入后附件文件应被还原');
      assert.ok(fs.existsSync(校验), '导入后密钥校验文件应被还原');
      assert.ok(fs.existsSync(归档房目录), '导入后两层归档文件夹应还原到正确位置');
      assert.ok(!fs.existsSync(path.join(dir, '归档', 'Z999')), '备份中不存在的多余归档目录应被清除');
      assert.ok(fs.readFileSync(文件).equals(原), '还原的文件应与备份一致');
    });

    await 用例('A21 大备份导入（>20MB 成功）与超 100MB 明确返回 413', async () => {
      // 上传 3 个 4.5MB 附件（合计 13.5MB，双重 Base64 后导出 JSON > 24MB，超过全局 20MB 限制）
      await 请求(ctx, 'POST', '/api/houses', { 房号: 'A206', 房型: '月租' });
      const 列表 = [];
      for (let i = 0; i < 3; i++) {
        const up = await 请求(ctx, 'POST', `/api/attachments?类型=合同&名称=big${i}.jpg`, 造JPEG(4.5 * 1024 * 1024));
        assert.strictEqual(up.status, 200, up.text);
        列表.push(up.json);
      }
      const 入 = await 请求(ctx, 'POST', '/api/rooms', { 房号: 'A206', 租客姓名: '大附件', 月租金: 1000, 管理费: 0, 入住日: '2026-10-05', 附件: 列表 });
      assert.strictEqual(入.status, 200, 入.text);
      const 统计 = await 请求(ctx, 'GET', '/api/attachments/stats');
      assert.strictEqual(统计.status, 200);
      assert.ok(统计.json.总字节 > 13 * 1024 * 1024, '统计应反映真实磁盘大小');
      const 口令 = 'big-backup-passphrase';
      const 导 = await 请求(ctx, 'POST', '/api/export', { 口令 });
      assert.strictEqual(导.status, 200, 导.text);
      assert.ok(导.buf.length > 20 * 1024 * 1024, `导出包应超过 20MB，实际 ${(导.buf.length / 1024 / 1024).toFixed(1)} MB`);
      const 复 = await 请求(ctx, 'POST', '/api/import', { 备份: 导.json, 口令 });
      assert.strictEqual(复.status, 200, `大于 20MB 的导入应成功，实际 ${复.status} ${复.text}`);
      // 测试超过 100MB 返回 413 且有明确提示
      const 超大 = Buffer.concat([Buffer.from('{"pad":"'), Buffer.alloc(101 * 1024 * 1024, 65), Buffer.from('"}')]);
      const 拒 = await 请求(ctx, 'POST', '/api/import', 超大, true, { 'Content-Type': 'application/json' });
      assert.strictEqual(拒.status, 413, `超过 100MB 应返回 413，实际 ${拒.status}`);
      assert.ok(拒.json && 拒.json.错误 && 拒.json.错误.includes('100 MB'), `应有明确 100 MB 提示，实际 ${拒.text}`);
    });
  } finally {
    await 停止(ctx);
  }
}

async function 场景B_未解锁排队与密钥校验() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-b-'));
  let ctx = await 启动服务(0, dir, false);
  let 归档名;
  try {
    await 用例('B1 未解锁备份密钥时，附件上传被拒绝并提示解锁', async () => {
      const r = await 请求(ctx, 'POST', '/api/attachments?类型=合同&名称=a.jpg', 造JPEG());
      assert.strictEqual(r.status, 400);
      assert.strictEqual(r.json.需解锁, true);
    });

    await 用例('B2 未解锁时仍可正常入住与退房（业务不受影响），归档进入待归档', async () => {
      await 请求(ctx, 'POST', '/api/houses', { 房号: 'B301', 房型: '月租' });
      const 入 = await 请求(ctx, 'POST', '/api/rooms', { 房号: 'B301', 租客姓名: '赵六', 月租金: 900, 管理费: 10, 押金: 900, 入住日: '2026-10-05' });
      assert.strictEqual(入.status, 200, 入.text);
      const 出 = await 请求(ctx, 'POST', '/api/checkout', { 房号: 'B301', 日期: 北京日期(), 上月水底: 0, 退房水底: 0, 上月电底: 0, 退房电底: 0 });
      assert.strictEqual(出.status, 200, 出.text);
      assert.strictEqual(出.json.归档状态, '待归档');
    });

    await 用例('B3 未解锁时：API 请求返回 JSON 需解锁，浏览器直接访问返回友好 HTML 提示页', async () => {
      const r = await 请求(ctx, 'GET', '/api/archives/whatever/snapshot');
      assert.strictEqual(r.status, 400);
      assert.strictEqual(r.json.需解锁, true);
      const html = await 请求(ctx, 'GET', '/api/archives/whatever/snapshot', undefined, true, { Accept: 'text/html,application/xhtml+xml' });
      assert.strictEqual(html.status, 400);
      assert.ok(html.type.startsWith('text/html'), '浏览器访问应返回 HTML 提示页');
      assert.ok(html.text.includes('请先解锁备份密钥'));
    });

    await 用例('B4 解锁密钥后，待归档自动补齐并生成密钥校验文件', async () => {
      const 解锁 = await 请求(ctx, 'POST', '/api/backup/unlock', { 密钥: KEY });
      assert.strictEqual(解锁.status, 200, 解锁.text);
      const 列 = (await 请求(ctx, 'GET', '/api/checkouts')).json;
      const 条 = 列.find(x => x.房号 === 'B301');
      assert.strictEqual(条.归档状态, '已归档');
      归档名 = 条.归档目录;
      assert.ok(fs.existsSync(path.join(dir, '归档', 归档名, '档案.enc')));
      assert.ok(fs.existsSync(path.join(dir, '附件', '密钥校验.json')));
    });

    await 用例('B5 重启后：错误密钥解锁被拒绝（400），原密钥解锁通过且数据可读', async () => {
      await 停止(ctx);
      ctx = await 启动服务(0, dir, false, true);
      const 错 = await 请求(ctx, 'POST', '/api/backup/unlock', { 密钥: 'wrong-backup-key-999' });
      assert.strictEqual(错.status, 400, '错误密钥应返回 400');
      assert.ok(错.json.错误 && 错.json.错误.includes('不一致'));
      // 错误密钥不能写入内存：此时上传附件仍应提示需解锁
      const 传 = await 请求(ctx, 'POST', '/api/attachments?类型=收据&名称=r.jpg', 造JPEG());
      assert.strictEqual(传.status, 400);
      assert.strictEqual(传.json.需解锁, true);
      // 用正确密钥解锁成功
      const 对 = await 请求(ctx, 'POST', '/api/backup/unlock', { 密钥: KEY });
      assert.strictEqual(对.status, 200, 对.text);
      const 快照 = await 请求(ctx, 'GET', `/api/archives/${encodeURIComponent(归档名)}/snapshot`);
      assert.strictEqual(快照.status, 200, 快照.text);
      assert.ok(快照.text.includes('赵六'));
    });
  } finally {
    await 停止(ctx);
  }
}

(async () => {
  console.log('附件与退房归档端到端测试开始...\n');
  console.log('场景 A：已配置备份密钥');
  await 场景A_已配置密钥();
  console.log('\n场景 B：未解锁备份密钥（排队补归档 + 密钥一致性校验）');
  await 场景B_未解锁排队与密钥校验();
  console.log(`\n结果：通过 ${通过}，失败 ${失败}`);
  process.exit(失败 ? 1 : 0);
})().catch(e => { console.error('测试异常：', e); process.exit(1); });
