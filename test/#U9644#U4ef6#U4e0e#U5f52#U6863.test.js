const assert = require('assert');
const L = require('../lib/附件与归档.js');
// 文件头识别
const jpg = Buffer.concat([Buffer.from([0xff,0xd8,0xff]), Buffer.alloc(100)]);
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), Buffer.alloc(100)]);
const pdf = Buffer.from('%PDF-1.4 hello');
assert.deepStrictEqual(L.校验附件('合同', jpg), { ok: true, 扩展: 'jpg', 类型: 'image/jpeg' });
assert.equal(L.校验附件('收据', png).扩展, 'png');
assert.equal(L.校验附件('其他', pdf).扩展, 'pdf');
assert.ok(L.校验附件('合同', Buffer.from('<html>evil')).错误);       // 伪装成图片的 html 被拒
assert.ok(L.校验附件('木马', jpg).错误);                             // 类型白名单
assert.ok(L.校验附件('合同', Buffer.alloc(0)).错误);
assert.ok(L.校验附件('合同', Buffer.concat([jpg, Buffer.alloc(5*1024*1024)])).错误); // 超 5MB
// 加解密往返 + 错误口令 + 篡改检测
const 密钥 = 'correct-horse-battery';
const 包 = L.加密字节(Buffer.from('身份证照片内容'), 密钥);
assert.equal(L.解密字节(包, 密钥).toString(), '身份证照片内容');
assert.throws(() => L.解密字节(包, 'wrong-passphrase!!'));
const 篡改 = Buffer.from(包); 篡改[包.length - 1] ^= 1;
assert.throws(() => L.解密字节(篡改, 密钥));
assert.throws(() => L.解密字节(Buffer.from('not encrypted at all, plain text'), 密钥));
assert.ok(!包.includes('身份证照片内容'));                              // 密文里看不到明文
// 每次加密结果不同（随机 salt/iv）
assert.notDeepStrictEqual(L.加密字节(Buffer.from('a'), 密钥), L.加密字节(Buffer.from('a'), 密钥));
// 密钥一致性校验包
const 校验包 = L.生成密钥校验包(密钥);
assert.equal(L.验证密钥校验包(校验包, 密钥), true);
assert.equal(L.验证密钥校验包(校验包, 'wrong-passphrase!!'), false);
assert.equal(L.验证密钥校验包(null, 密钥), false);
assert.ok(!JSON.stringify(校验包).includes(密钥), '校验包不得包含明文口令');
// 归档两层目录名（房号目录 + 租客_入住日至退房日）
assert.equal(L.归档房号目录('A202'), 'A202');
assert.equal(L.归档房号目录('../a/b'), '_a_b');
const 已有 = new Set();
assert.equal(L.归档目录名('A202', '2024-03-18', '2026-11-28', 已有, '张三'), '张三_2024-03-18至2026-11-28');
已有.add('张三_2024-03-18至2026-11-28');
assert.equal(L.归档目录名('A202', '2024-03-18', '2026-11-28', 已有, '张三'), '张三_2024-03-18至2026-11-28_2');
assert.equal(L.归档目录名('A202', '2024-03-18', '2026-11-28', new Set(), ''), '2024-03-18至2026-11-28');
// 路径穿越
assert.equal(L.安全相对路径('附件/在租/x.enc'), '附件/在租/x.enc');
assert.equal(L.安全相对路径('附件/密钥校验.json'), '附件/密钥校验.json');
assert.equal(L.安全相对路径('../数据.json'), null);
assert.equal(L.安全相对路径('附件/../数据.json'), null);
assert.equal(L.安全相对路径('/etc/passwd'), null);
assert.equal(L.安全相对路径('数据.json'), null);
assert.equal(L.合法附件ID.test('0123456789abcdef0123456789abcdef'), true);
assert.equal(L.合法附件ID.test('../../etc'), false);
// 加年 / 文件名 / 自动更名规则
assert.equal(L.加年('2026-11-28', 3), '2029-11-28');
assert.equal(L.清理文件名('C:\\tmp\\..\\身份证:正面?.jpg'), '身份证_正面_.jpg');
const 名集 = new Set();
assert.equal(L.生成附件规范名({ 房号: 'A202', 租客姓名: '张三', 入住日: '2026-10-05' }, { 类型: '合同', 名称: 'IMG_001.jpg' }, 名集), 'A202_合同_张三.jpg');
assert.equal(L.生成附件规范名({ 房号: 'A202', 租客姓名: '张三', 入住日: '2026-10-05' }, { 类型: '合同', 名称: 'IMG_002.jpg' }, 名集), 'A202_合同_张三_2.jpg');
assert.equal(L.生成附件规范名({ 房号: 'A202', 租客姓名: '', 入住日: '2026-10-05' }, { 类型: '身份证', 名称: 'scan.pdf' }, new Set()), 'A202_身份证.pdf');
// 快照 HTML：转义、身份证脱敏、结构
const html = L.生成快照HTML({
  房号: 'A202', 租客: '<script>x</script>', 入住日: '2024-03-18', 退房日期: '2026-11-28',
  身份证: '110101199001011234', 归档目录: 'A202_2024-03-18_2026-11-28', 生成时间: '2026-11-28 10:00', 保留至: '2029-11-28',
  房间快照: { 月租金: 1630, 管理费: 20 },
  退房记录: { 押金: 1650, 房卡押金: 100, 留存金额: 0, 水费: 30, 电费: 40, 水电总额: 70, 退房卫生费: 0, 房间损耗: 0, 退入金额: 1700, 备注: '墙面修补', 入住天数: 990 },
  月账单: [{ 月份: '2025-01', 房租: 1630, 管理费: 20, 用水量: 3, 用电量: 20, 水费: 15, 电费: 26, 实收: 1650, 欠款: 0 }],
  附件: [{ 类型: '合同', 名称: '合同正页.jpg' }],
});
assert.ok(!html.includes('<script>x</script>'), 'script must be escaped');
assert.ok(html.includes('&lt;script&gt;'));
assert.ok(html.includes('110101********1234'), '身份证脱敏');
assert.ok(!html.includes('110101199001011234'), '完整身份证不得出现在快照');
assert.ok(html.includes('墙面修补') && html.includes('合同正页.jpg'));
assert.ok(html.includes('2025-01'));
// 逐月账单缺失提示
const 缺html = L.生成快照HTML({ 房号: 'A202', 租客: '测试', 逐月账单缺失: true, 月账单: [] });
assert.ok(缺html.includes('逐月账单缺失'), '缺少合法入住日时应注明逐月账单缺失');
console.log('ALL LIB TESTS PASSED');
