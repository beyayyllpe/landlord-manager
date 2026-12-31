// 附件与退房归档的纯函数部分（不依赖 express，便于单独测试）
// 加密：scrypt 派生密钥 + AES-256-GCM，文件格式 = 魔数 "RMENC1" + salt(16) + iv(12) + tag(16) + 密文
const crypto = require('crypto');

const 允许类型 = ['合同', '身份证', '收据', '其他'];
const 最大字节 = 5 * 1024 * 1024;
const 文件头 = [
  { 扩展: 'jpg', 类型: 'image/jpeg', 匹配: b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { 扩展: 'png', 类型: 'image/png', 匹配: b => b.length > 8 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) },
  { 扩展: 'pdf', 类型: 'application/pdf', 匹配: b => b.length > 4 && b.subarray(0, 4).toString('latin1') === '%PDF' },
];

function 识别文件(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  const 命中 = 文件头.find(h => h.匹配(buf));
  return 命中 ? { 扩展: 命中.扩展, 类型: 命中.类型 } : null;
}

// 按真实文件头校验，不信任扩展名或浏览器上报的 MIME
function 校验附件(类型, buf) {
  if (!允许类型.includes(类型)) return { 错误: '附件类型只能是：合同、身份证、收据、其他' };
  if (!Buffer.isBuffer(buf) || buf.length === 0) return { 错误: '文件为空' };
  if (buf.length > 最大字节) return { 错误: '单个附件不能超过 5 MB，请先压缩后再上传' };
  const 文件 = 识别文件(buf);
  if (!文件) return { 错误: '仅支持 JPG、PNG 图片或 PDF 文件' };
  return { ok: true, ...文件 };
}

function 清理文件名(name) {
  const 基 = String(name || '').split(/[\\/]/).pop().replace(/[\x00-\x1f<>:"'`\\|?*]/g, '_').trim();
  return (基 || '附件').slice(0, 80);
}

// 自动更名：房号_类型_姓名(无则跳过)[_序号].扩展名
function 生成附件规范名(房, 附件, 已有名称集合) {
  const 净 = s => String(s || '').replace(/[\\/:*?"'`<>|\s]+/g, '').trim().slice(0, 30);
  const 原始 = String((附件 && 附件.名称) || '');
  const 扩展匹配 = /\.([a-zA-Z0-9]{2,5})$/.exec(原始);
  const 扩展 = 扩展匹配 ? 扩展匹配[1].toLowerCase() : 'jpg';
  const 段 = [
    净(房 && 房.房号),
    净(附件 && 附件.类型) || '附件',
    净(房 && 房.租客姓名),
  ].filter(Boolean);
  const 基 = 段.join('_') || '附件';
  let 名 = `${基}.${扩展}`, n = 2;
  while (已有名称集合 && 已有名称集合.has(名)) 名 = `${基}_${n++}.${扩展}`;
  if (已有名称集合) 已有名称集合.add(名);
  return 名;
}

const 魔数 = Buffer.from('RMENC1');
const 头长 = 魔数.length + 16 + 12 + 16;
const 密钥校验明文 = 'LANDLORD-MANAGER-KEY-CHECK-V1';

function 派生密钥(口令, salt) { return crypto.scryptSync(String(口令), salt, 32); }

function 加密字节(buf, 口令) {
  if (!String(口令 || '')) throw new Error('缺少加密密钥');
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', 派生密钥(口令, salt), iv);
  const 密文 = Buffer.concat([cipher.update(buf), cipher.final()]);
  return Buffer.concat([魔数, salt, iv, cipher.getAuthTag(), 密文]);
}

function 解密字节(packed, 口令) {
  if (!Buffer.isBuffer(packed) || packed.length < 头长 || !packed.subarray(0, 魔数.length).equals(魔数)) {
    throw new Error('文件格式不正确');
  }
  let p = 魔数.length;
  const salt = packed.subarray(p, p + 16); p += 16;
  const iv = packed.subarray(p, p + 12); p += 12;
  const tag = packed.subarray(p, p + 16); p += 16;
  const 密文 = packed.subarray(p);
  const decipher = crypto.createDecipheriv('aes-256-gcm', 派生密钥(口令, salt), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(密文), decipher.final()]);
}

// 密钥一致性校验包：仅保存密文，不保存口令本身；解锁时尝试解开并比对固定明文
function 生成密钥校验包(口令) {
  const 包 = 加密字节(Buffer.from(密钥校验明文, 'utf8'), 口令);
  return { 版本: 1, 密文: 包.toString('base64') };
}

function 验证密钥校验包(校验包, 口令) {
  if (!校验包 || typeof 校验包.密文 !== 'string' || !String(口令 || '')) return false;
  try {
    const 明文 = 解密字节(Buffer.from(校验包.密文, 'base64'), 口令).toString('utf8');
    return 明文 === 密钥校验明文;
  } catch (e) {
    return false;
  }
}

// 归档两层目录名：房号/租客_入住日至退房日（无姓名则省略租客；同房同名追加 _2、_3）
function 归档房号目录(房号) {
  return String(房号 || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^\.+/, '').slice(0, 40) || '房间';
}
function 归档目录名(房号, 入住日, 退房日, 已有, 租客 = '') {
  const 净 = s => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^\.+/, '').slice(0, 40);
  const 日期段 = `${净(入住日) || '未知'}至${净(退房日) || '未知'}`;
  const 租客净 = 净(租客);
  const 基 = 租客净 ? `${租客净}_${日期段}` : 日期段;
  let 名 = 基, n = 2;
  while (已有 && 已有.has(名)) 名 = `${基}_${n++}`;
  return 名;
}

function 加年(日期, 年) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(日期 || ''));
  if (!m) return '';
  return new Date(Date.UTC(Number(m[1]) + 年, Number(m[2]) - 1, Number(m[3]))).toISOString().slice(0, 10);
}

// 只允许 附件/ 或 归档/ 下的相对路径，禁止 .. 与绝对路径
function 安全相对路径(p) {
  const s = String(p || '').replace(/\\/g, '/');
  if (!/^(附件|归档)\//.test(s)) return null;
  if (s.includes('\0') || s.split('/').some(seg => seg === '..' || seg === '')) return null;
  return s;
}

const 合法附件ID = /^[a-f0-9]{32}$/;

function 转义HTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function 取整(n) {
  const x = Number(n) || 0;
  if (!Number.isFinite(x) || x === 0) return 0;
  const r = Math.sign(x) * Math.round(Math.abs(x) + 1e-9);
  return r === 0 ? 0 : r;
}

function 金额(n) {
  return 取整(n).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
}

function 脱敏身份证(号) {
  const s = String(号 || '');
  if (s.length < 10) return s ? '已填写' : '—';
  return `${s.slice(0, 6)}********${s.slice(-4)}`;
}

// 生成退租快照（自包含 HTML，可打印或另存为 PDF）。只读归档数据，不读实时数据。
function 生成快照HTML(档案) {
  const 记 = 档案.退房记录 || {};
  const 房 = 档案.房间快照 || {};
  const 账单 = Array.isArray(档案.月账单) ? 档案.月账单 : [];
  const 附件 = Array.isArray(档案.附件) ? 档案.附件 : [];
  const 到分 = v => Math.round((Number(v) || 0) * 100);
  const 入住月 = /^\d{4}-\d{2}-\d{2}$/.test(String(档案.入住日 || '')) ? String(档案.入住日).slice(0, 7) : '';
  const 退房日 = String(档案.退房日期 || 记.日期 || '');
  const 退房月 = /^\d{4}-\d{2}-\d{2}/.test(退房日) ? 退房日.slice(0, 7) : '';
  const 对冲明细 = 记.欠款对冲明细 && typeof 记.欠款对冲明细 === 'object' ? 记.欠款对冲明细 : null;
  const 退房月账单 = 退房月 ? 账单.find(b => b && b.月份 === 退房月) : null;
  const 退房月已转结算 = Boolean(
    对冲明细 &&
    退房月账单 &&
    退房月账单.状态 !== '已核收' &&
    (
      对冲明细.起度来源 === '上月底度' ||
      对冲明细.房租含管理费 === true ||
      Number(对冲明细.本期房租) > 0 ||
      Number(对冲明细.本期管理费) > 0 ||
      Number(对冲明细.上月结转) > 0 ||
      Number(对冲明细.已收抵扣) > 0 ||
      Number(对冲明细.原账单损耗) > 0
    )
  );
  const 退房水电含本月原单 = Boolean(退房月已转结算 && 对冲明细 && 对冲明细.起度来源 === '上月底度');

  const 行 = (标, 值, 强调 = false, 副注 = '') => `<div class="信息行${强调 ? ' 强调' : ''}"><div class="行左"><span>${转义HTML(标)}</span>${副注 ? `<div class="行注">${转义HTML(副注)}</div>` : ''}</div><b>${转义HTML(值 === '' || 值 == null ? '—' : 值)}</b></div>`;
  const 格 = (标, 值, 副 = '') => `<div class="格"><div class="标">${转义HTML(标)}</div><div class="值">${转义HTML(值)}</div>${副 ? `<div class="格副">${转义HTML(副)}</div>` : ''}</div>`;
  const 天数 = 记.入住天数 || (() => {
    const a = Date.parse(档案.入住日 || ''), b = Date.parse(档案.退房日期 || '');
    return a && b ? Math.max(1, Math.round((b - a) / 86400000)) : '—';
  })();

  let 逐月房租分 = 0;
  let 逐月管理分 = 0;
  let 逐月水电分 = 0;
  let 逐月损耗分 = 0;
  let 已去重原单水电分 = 0;
  let 租期已交费用分 = 0;
  let 租期实收押金分 = 0;

  for (const b of 账单) {
    if (!b) continue;
    const 是被替代 = Boolean(退房月已转结算 && b === 退房月账单);
    const 当月押金分 = Math.max(0, 到分(b.新收押金 ?? b.补收押金));
    const 当月费用交分 = 到分(b.实收) + 到分(b.补缴) + 到分(b.预缴);
    租期已交费用分 += 当月费用交分;
    租期实收押金分 += 当月押金分;
    const 原单水电分 = 到分(b.水费) + 到分(b.电费);
    if (!是被替代) {
      逐月房租分 += 到分(b.房租);
      逐月管理分 += 到分(b.管理费);
      逐月水电分 += 原单水电分;
      逐月损耗分 += 到分(b.房间损耗);
    } else if (退房水电含本月原单) {
      已去重原单水电分 += 原单水电分;
    } else {
      逐月水电分 += 原单水电分;
    }
  }

  const 退房月未交齐 = !(退房月账单 && 退房月账单.状态 === '已核收');
  const 结算房租分 = (对冲明细 && 退房月未交齐) ? 到分(对冲明细.本期房租) : 0;
  const 结算管理分 = (对冲明细 && 退房月未交齐) ? 到分(对冲明细.本期管理费) : 0;
  const 结算原损耗分 = (对冲明细 && 退房月未交齐) ? 到分(对冲明细.原账单损耗) : 0;
  const 退房水电分 = 到分(记.水费) + 到分(记.电费);
  const 退房卫生分 = 到分(记.退房卫生费);
  const 退房损耗分 = 到分(记.房间损耗);
  const 退房其它补扣分 = 对冲明细 ? 到分(对冲明细.其它补扣) : 0;

  const 总房管分 = 逐月房租分 + 逐月管理分 + 结算房租分 + 结算管理分;
  const 总水电分 = 逐月水电分 + 退房水电分;
  const 总损耗卫生分 = 逐月损耗分 + 结算原损耗分 + 退房卫生分 + 退房损耗分 + 退房其它补扣分;
  const 整期应收分 = 总房管分 + 总水电分 + 总损耗卫生分;

  const 退房押金分 = 到分(记.押金) + 到分(记.房卡押金);
  const 有效实收押金分 = Math.max(租期实收押金分, 退房押金分);
  const 押金按退房补计 = 有效实收押金分 > 租期实收押金分;
  const 未交押金分 = 记.未交押金快照 ? (到分(记.未交押金快照.押金) + 到分(记.未交押金快照.房卡押金)) : 0;

  const 退入分 = 到分(记.退入金额);
  const 退房已补收分 = (退入分 < 0 && 记.倒补已结清 && 记.倒补处理方式 === '核收') ? 到分(记.倒补实收) : 0;
  const 退房已平账分 = (退入分 < 0 && 记.倒补已结清 && 记.倒补处理方式 === '平账') ? Math.abs(退入分) : 0;
  const 退房待补分 = (退入分 < 0 && !记.倒补已结清) ? Math.abs(退入分) : 0;
  const 退房实退分 = 退入分 > 0 ? 退入分 : 0;
  const 累计净实收分 = 租期已交费用分 + 有效实收押金分 + 退房已补收分 - 退房实退分;
  const 资金钩稽合计分 = 累计净实收分 + 退房待补分 + 退房已平账分;
  const 钩稽差分 = 资金钩稽合计分 - 整期应收分;

  const 房管副 = (对冲明细 && 对冲明细.房租含管理费 && (结算房租分 + 结算管理分) > 0)
    ? `租期房租 ¥${金额(逐月房租分 / 100)} + 管理 ¥${金额(逐月管理分 / 100)} + 退房月 ¥${金额((结算房租分 + 结算管理分) / 100)}`
    : `房租 ¥${金额((逐月房租分 + 结算房租分) / 100)} + 管理费 ¥${金额((逐月管理分 + 结算管理分) / 100)}`;

  const 水电副项 = [];
  if (逐月水电分 > 0) 水电副项.push(`逐月 ¥${金额(逐月水电分 / 100)}`);
  if (退房水电分 > 0) 水电副项.push(`退房 ¥${金额(退房水电分 / 100)}`);
  let 水电副 = 水电副项.join(' + ') || '无';
  if (已去重原单水电分 > 0) {
    水电副 += `（已去重 ${退房月.slice(5)} 月原单 ¥${金额(已去重原单水电分 / 100)}）`;
  }

  const 杂费副项 = [];
  if (逐月损耗分 + 结算原损耗分 > 0) 杂费副项.push(`租期损耗 ¥${金额((逐月损耗分 + 结算原损耗分) / 100)}`);
  if (退房卫生分 > 0) 杂费副项.push(`退房卫生 ¥${金额(退房卫生分 / 100)}`);
  if (退房损耗分 > 0) 杂费副项.push(`退房损耗 ¥${金额(退房损耗分 / 100)}`);
  if (退房其它补扣分 > 0) 杂费副项.push(`其它补扣 ¥${金额(退房其它补扣分 / 100)}`);
  else if (退房其它补扣分 < 0) 杂费副项.push(`其它补贴 −¥${金额(Math.abs(退房其它补扣分) / 100)}`);
  const 杂费副 = 杂费副项.join(' + ') || '无';

  let 押金副 = '无押金';
  if (未交押金分 > 0) 押金副 = `未交 ¥${金额(未交押金分 / 100)} 已免计`;
  else if (押金按退房补计) 押金副 = '按退房记录补计';
  else if (有效实收押金分 > 退房押金分) 押金副 = `已扣留未退 ¥${金额((有效实收押金分 - 退房押金分) / 100)}`;
  else if (有效实收押金分 > 0) 押金副 = '退房已抵扣/退还';

  let 净实收副 = `费用 ¥${金额(租期已交费用分 / 100)} + 押金 ¥${金额(有效实收押金分 / 100)}`;
  if (退房实退分 > 0) 净实收副 = `累计交 ¥${金额((租期已交费用分 + 有效实收押金分) / 100)} − 实退 ¥${金额(退房实退分 / 100)}`;
  else if (退房已补收分 > 0) 净实收副 += ` + 补缴 ¥${金额(退房已补收分 / 100)}`;
  else if (退房已平账分 > 0) 净实收副 += ` · 已平账 ¥${金额(退房已平账分 / 100)}`;
  else if (退房待补分 > 0) 净实收副 = `含押金抵扣 ¥${金额(有效实收押金分 / 100)} · 待补 ¥${金额(退房待补分 / 100)}`;

  const 钩稽段 = [`已交费用 ¥${金额(租期已交费用分 / 100)}`, `押金 ¥${金额(有效实收押金分 / 100)}`];
  if (退房已补收分 > 0) 钩稽段.push(`已补缴 ¥${金额(退房已补收分 / 100)}`);
  if (退房待补分 > 0) 钩稽段.push(`待补缴 ¥${金额(退房待补分 / 100)}`);
  if (退房已平账分 > 0) 钩稽段.push(`已平账 ¥${金额(退房已平账分 / 100)}`);
  const 资金式前 = 钩稽段.join(' + ') + (退房实退分 > 0 ? ` − 实退 ¥${金额(退房实退分 / 100)}` : '');
  const 应收元 = 取整(整期应收分 / 100);
  const 钩稽元 = 取整(资金钩稽合计分 / 100);
  const 差元 = 钩稽元 - 应收元;
  let 钩稽差注 = '';
  if (差元 !== 0) {
    const 符 = 差元 > 0 ? '+' : '−';
    const 差值 = `¥${金额(Math.abs(差元))}`;
    钩稽差注 = Math.abs(差元) <= 5
      ? `（各期取整差 ${符}${差值}）`
      : `（差额 ${符}${差值}，含未退押金/平账减免/历史缺月）`;
  }
  const 有角分取整 = (整期应收分 % 100 !== 0) || (总水电分 % 100 !== 0) || (资金钩稽合计分 % 100 !== 0);

  const 空行提示 = 档案.逐月账单缺失 ? '逐月账单缺失（入住日未填写或格式异常）' : '无逐月账单数据';
  const 月行 = 账单.map(b => {
    const 是入住月 = !!(入住月 && b.月份 === 入住月) || b.当月新租;
    const 是退房月 = !!(退房月 && b.月份 === 退房月);
    const 是被替代 = Boolean(退房月已转结算 && b === 退房月账单);
    const 当月押金分 = Math.max(0, 到分(b.新收押金 ?? b.补收押金));
    const 当月费用交分 = 到分(b.实收) + 到分(b.补缴) + 到分(b.预缴);
    const 本月实交分 = 当月费用交分 + 当月押金分;

    let 押金文 = '<span class="淡">—</span>';
    if (是入住月) {
      const 入住未交分 = b.押金未付 != null
        ? 到分(b.押金未付)
        : (到分(b.待补押金) + 到分(b.待补房卡押金) || 未交押金分);
      if (当月押金分 > 0 || 入住未交分 > 0) {
        押金文 = `${金额(当月押金分 / 100)}${入住未交分 > 0 ? `<div class="小注 不折">未交 ${金额(入住未交分 / 100)}</div>` : ''}`;
      }
    } else if (当月押金分 > 0) {
      押金文 = `${金额(当月押金分 / 100)}<div class="小注 不折">补收</div>`;
    }

    const 标列表 = [];
    if (是入住月) 标列表.push('<span class="微标">入住月</span>');
    if (是被替代) 标列表.push('<span class="微标 退">退房 · 转结算</span>');
    else if (是退房月) 标列表.push('<span class="微标 退">退房月</span>');

    const 房租文 = 是被替代 ? `<span class="删线">${金额(b.房租)}</span>` : 金额(b.房租);
    const 管理文 = 是被替代 ? `<span class="删线">${金额(b.管理费)}</span>` : 金额(b.管理费);
    const 用量注 = (是入住月 && !(Number(b.水费) > 0 || Number(b.电费) > 0))
      ? '<div class="小注 不折">入住月免算</div>'
      : `<div class="小注 不折">水 ${转义HTML(b.用水量 ?? 0)} 方 · 电 ${转义HTML(b.用电量 ?? 0)} 度</div>`;
    const 水电额 = (到分(b.水费) + 到分(b.电费)) / 100;
    const 水电主 = (是被替代 && 退房水电含本月原单)
      ? `<span class="删线">${金额(水电额)}</span>`
      : 金额(水电额);
    const 水电文 = `${水电主}${用量注}${(是被替代 && 退房水电含本月原单) ? '<div class="小注 不折">已并入退房</div>' : ''}`;
    const 损耗额 = Number(b.房间损耗) || 0;
    const 损耗文 = 损耗额
      ? `${是被替代 ? `<span class="删线">${金额(损耗额)}</span>` : 金额(损耗额)}${b.损耗说明 ? `<div class="小注">${转义HTML(b.损耗说明)}</div>` : ''}`
      : '<span class="淡">—</span>';

    const 实交注 = [];
    if (当月押金分 > 0 && 当月费用交分 > 0) 实交注.push(`费用 ${金额(当月费用交分 / 100)} + 押金 ${金额(当月押金分 / 100)}`);
    if (到分(b.结转) > 0 && !是被替代) 实交注.push(`含结转 ${金额(b.结转)}`);
    if (是被替代 && 本月实交分 > 0) 实交注.push('已转结算抵扣');
    const 实交文 = `<span class="主数">${金额(本月实交分 / 100)}</span>${实交注.length ? `<div class="小注 不折">${实交注.join(' · ')}</div>` : ''}`;

    const 欠款文 = 是被替代
      ? `已转结算<div class="小注 不折">原单 ${金额(b.欠款)}</div>`
      : `${金额(b.欠款)}${到分(b.转下月) > 0 ? '<div class="小注 不折">滚存下月</div>' : ''}`;

    return `<tr${是被替代 ? ' class="已转结算"' : ''}>
      <td><div class="月主">${转义HTML(b.月份 || '')}</div>${标列表.length ? `<div class="月副">${标列表.join(' ')}</div>` : ''}</td>
      <td class="数">${房租文}</td>
      <td class="数">${管理文}</td>
      <td class="数">${押金文}</td>
      <td class="数">${水电文}</td>
      <td class="数">${损耗文}</td>
      <td class="数">${实交文}</td>
      <td class="数">${欠款文}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="8" class="空">${转义HTML(空行提示)}</td></tr>`;

  const 有退房结算行 = 账单.length > 0 && (
    退房水电分 > 0 || 退房卫生分 > 0 || 退房损耗分 > 0 || 退房其它补扣分 !== 0 ||
    结算房租分 > 0 || 结算管理分 > 0 || 退房押金分 > 0 || 退入分 !== 0
  );
  let 退房结算行HTML = '';
  if (有退房结算行) {
    const 结房租文 = (对冲明细 && 对冲明细.房租含管理费 && (结算房租分 + 结算管理分) > 0)
      ? `${金额((结算房租分 + 结算管理分) / 100)}<div class="小注 不折">含管理费</div>`
      : (结算房租分 > 0 ? 金额(结算房租分 / 100) : '<span class="淡">—</span>');
    const 结管理文 = (对冲明细 && 对冲明细.房租含管理费)
      ? '<span class="淡">—</span>'
      : (结算管理分 > 0 ? 金额(结算管理分 / 100) : '<span class="淡">—</span>');
    const 结押金文 = 退房押金分 > 0
      ? `<span class="淡 不折">${退入分 > 0 ? '抵/退' : '抵扣'} ${金额(退房押金分 / 100)}</span>`
      : '<span class="淡">—</span>';
    const 有退房用量 = (Number(记.用水量) || 0) > 0 || (Number(记.用电量) || 0) > 0 || (记.退房水底 !== '' &&记.退房水底 != null) || (记.退房电底 !== '' && 记.退房电底 != null);
    const 结水电文 = `${金额(退房水电分 / 100)}${有退房用量 ? `<div class="小注 不折">水 ${转义HTML(记.用水量 ?? 0)} 方 · 电 ${转义HTML(记.用电量 ?? 0)} 度</div>` : ''}${退房水电含本月原单 ? '<div class="小注 不折">含上期未结</div>' : ''}`;
    const 行杂分 = 结算原损耗分 + 退房卫生分 + 退房损耗分 + 退房其它补扣分;
    const 行杂项 = [
      结算原损耗分 > 0 ? '原单损耗' : '',
      退房卫生分 > 0 ? '卫生费' : '',
      退房损耗分 > 0 ? '退房损耗' : '',
      退房其它补扣分 > 0 ? '其它补扣' : (退房其它补扣分 < 0 ? '其它补贴' : ''),
    ].filter(Boolean);
    const 结杂文 = 行杂分 !== 0
      ? `${行杂分 < 0 ? '−' : ''}${金额(Math.abs(行杂分) / 100)}${行杂项.length ? `<div class="小注 不折">${行杂项.join(' + ')}</div>` : ''}`
      : '<span class="淡">—</span>';
    let 结实交文 = '<span class="主数">0</span><div class="小注 不折">收支两清</div>';
    if (退房实退分 > 0) 结实交文 = `<span class="主数">−${金额(退房实退分 / 100)}</span><div class="小注 不折">实退租客</div>`;
    else if (退房已补收分 > 0) 结实交文 = `<span class="主数">${金额(退房已补收分 / 100)}</span><div class="小注 不折">补缴已核收</div>`;
    else if (退房已平账分 > 0) 结实交文 = '<span class="主数">0</span><div class="小注 不折">已平账核销</div>';
    else if (退房待补分 > 0) 结实交文 = '<span class="主数">0</span><div class="小注 不折">待补缴</div>';
    let 结欠款文 = '0<div class="小注 不折">已结清</div>';
    if (退房待补分 > 0) 结欠款文 = `${金额(退房待补分 / 100)}<div class="小注 不折">待补缴</div>`;
    else if (退房已平账分 > 0) 结欠款文 = '0<div class="小注 不折">已平账</div>';

    退房结算行HTML = `<tr class="结算行">
      <td><div class="月主">退房结算</div><div class="小注 不折">${转义HTML(退房日 || '—')}</div></td>
      <td class="数">${结房租文}</td>
      <td class="数">${结管理文}</td>
      <td class="数">${结押金文}</td>
      <td class="数">${结水电文}</td>
      <td class="数">${结杂文}</td>
      <td class="数">${结实交文}</td>
      <td class="数">${结欠款文}</td>
    </tr>`;
  }

  const 附件行 = 附件.length
    ? 附件.map(a => `<li>${转义HTML(a.类型)}：${转义HTML(a.名称)}</li>`).join('')
    : '<li class="淡">无附件</li>';

  const 退还正 = 退入分 >= 0;
  const 有读 = v => v !== '' && v != null;
  const 含上期注 = 退房水电含本月原单 ? '（含上期未结）' : '';
  const 退房水说明 = (有读(记.上月水底) || 有读(记.退房水底))
    ? `${有读(记.上月水底) ? 记.上月水底 : '—'} → ${有读(记.退房水底) ? 记.退房水底 : '—'} · 用 ${记.用水量 ?? 0} 方 × ${记.水费单价 ?? 0} 元${含上期注}`
    : '';
  const 退房电说明 = (有读(记.上月电底) || 有读(记.退房电底))
    ? `${有读(记.上月电底) ? 记.上月电底 : '—'} → ${有读(记.退房电底) ? 记.退房电底 : '—'} · 用 ${记.用电量 ?? 0} 度 × ${记.电费单价 ?? 0} 元${含上期注}`
    : '';

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>退租快照 ${转义HTML(档案.房号)}</title>
<style>
  *{box-sizing:border-box}
  body{font-family:"Microsoft YaHei",system-ui,sans-serif;color:#1d1b18;margin:0;padding:28px 20px;background:#faf8f4;font-size:14px;line-height:1.55}
  .页{max-width:980px;margin:0 auto;background:#fff;border:1px solid #e8e2d7;border-radius:16px;padding:28px 32px;box-shadow:0 4px 20px rgba(29,27,24,.04)}
  .顶栏{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding-bottom:16px;border-bottom:1px solid #ece6dc}
  h1{font-size:22px;margin:0 0 4px;letter-spacing:-.01em}
  .副{color:#6b655c;font-size:13.5px}
  .操作 button{border:1px solid #d9d1c3;background:#fff;color:#1d1b18;padding:7px 14px;border-radius:9px;font-size:13px;cursor:pointer}
  .操作 button:hover{background:#f5f2ec}
  h2{font-size:15px;margin:24px 0 10px;padding-left:10px;border-left:3px solid #8a6a2e;color:#1d1b18}
  .格组{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px}
  .格{background:#f7f4ee;border:1px solid #ebe5da;border-radius:11px;padding:12px 14px}
  .标{color:#6b655c;font-size:12px}
  .值{font-size:18px;font-weight:700;margin-top:4px;font-variant-numeric:tabular-nums}
  .格副{color:#8a8478;font-size:11.5px;margin-top:3px;line-height:1.4}
  .对账条{margin-top:10px;padding:9px 14px;background:#faf8f4;border:1px solid #ebe5da;border-radius:9px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 14px;font-size:12.5px;color:#5c564e;font-variant-numeric:tabular-nums}
  .对账条 b{color:#1d1b18}
  .表壳{overflow-x:auto;border:1px solid #ebe5da;border-radius:10px}
  table{width:100%;border-collapse:collapse;min-width:780px}
  th{background:#f7f4ee;color:#5c564e;font-weight:600;font-size:12.5px;white-space:nowrap}
  th,td{padding:10px 9px;border-bottom:1px solid #eee9df;text-align:left}
  td{vertical-align:top}
  tr:last-child td{border-bottom:none}
  tr.已转结算{background:#fcfbf8;color:#7a746a}
  tr.结算行{background:#f9f6ef;border-top:1.5px solid #dfd7c7}
  .删线{text-decoration:line-through;color:#9a9387}
  .数{text-align:right;font-variant-numeric:tabular-nums}
  .主数{font-weight:600;color:#1d1b18}
  .不折{white-space:nowrap}
  .月主{font-weight:700;white-space:nowrap;color:#1d1b18}
  tr.已转结算 .月主{color:#6b655c}
  .月副{margin-top:3px}
  .空{text-align:center;color:#6b655c;padding:16px}
  .淡{color:#9a9387}
  .小注{font-size:11.5px;color:#8a8478;margin-top:2px;line-height:1.35}
  .微标{display:inline-block;padding:1px 7px;border-radius:999px;background:#efe9dd;color:#6b5733;font-size:11px;font-weight:500;white-space:nowrap;line-height:1.45}
  .微标.退{background:#fdecec;color:#a83232}
  .双卡{display:grid;grid-template-columns:1.15fr 1fr;gap:16px;margin-top:22px}
  .双卡 h2{margin-top:0}
  .信息卡{background:#faf8f4;border:1px solid #ebe5da;border-radius:12px;padding:16px 18px}
  .信息行{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:7px 0;border-bottom:1px dashed #e6dfd2;font-size:13.5px}
  .信息行:last-child{border-bottom:none}
  .行左{flex:0 0 auto;max-width:64%;display:flex;flex-direction:column;gap:2px}
  .行左 span{color:#6b655c;word-break:break-word;overflow-wrap:anywhere;line-height:1.45}
  .行注{font-size:11.5px;color:#8a8478;line-height:1.45;word-break:break-word;overflow-wrap:anywhere}
  .信息行 b{flex:1 1 0%;min-width:0;font-weight:600;color:#1d1b18;text-align:right;font-variant-numeric:tabular-nums;word-break:break-word;overflow-wrap:anywhere;line-height:1.5}
  .信息行.强调{margin-top:6px;padding:10px 12px;border-bottom:none;border-radius:9px;background:#eaf6ee;color:#166534;align-items:center}
  .信息行.强调 .行左 span{color:#166534;font-weight:600}
  .信息行.强调 b{flex:0 0 auto;color:#166534;font-size:17px;font-weight:700}
  .信息行.强调.补{background:#fef2f2;color:#b91c1c}
  .信息行.强调.补 .行左 span,.信息行.强调.补 b{color:#b91c1c}
  ul{margin:0;padding-left:18px}
  .脚{margin-top:24px;padding-top:14px;border-top:1px solid #ece6dc;color:#8a8478;font-size:12px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}
  @media (max-width:760px){.格组{grid-template-columns:repeat(2,1fr)} .双卡{grid-template-columns:1fr} .页{padding:18px}}
  @media print{.操作{display:none} body{padding:0;background:#fff} .页{border:none;box-shadow:none;padding:0} .表壳{overflow:visible} table{min-width:0}}
</style></head>
<body><div class="页">
  <div class="顶栏">
    <div>
      <h1>${转义HTML(档案.房号)} 退租快照</h1>
      <div class="副">${转义HTML(档案.租客 || '未填姓名')} ｜ ${转义HTML(档案.入住日 || '—')} 至 ${转义HTML(档案.退房日期 || '—')} ｜ 共 ${转义HTML(天数)} 天</div>
    </div>
    <div class="操作"><button onclick="window.print()">打印 / 存为 PDF</button></div>
  </div>

  <h2>租期概览</h2>
  <div class="格组">
    ${格('房租+管理费（应收）', '¥' + 金额(总房管分 / 100), 房管副)}
    ${格('水电合计（应收）', '¥' + 金额(总水电分 / 100), 水电副)}
    ${格('卫生与损耗（应收）', '¥' + 金额(总损耗卫生分 / 100), 杂费副)}
    ${格('实收押金', '¥' + 金额(有效实收押金分 / 100), 押金副)}
    ${格('累计净实收', '¥' + 金额(累计净实收分 / 100), 净实收副)}
  </div>
  <div class="对账条">
    <span>整期应收（不含押金）：<b>¥${金额(整期应收分 / 100)}</b></span>
    <span>资金构成：${资金式前} = <b>¥${金额(资金钩稽合计分 / 100)}</b>${转义HTML(钩稽差注)}${有角分取整 ? ' · <span class="淡">金额按元四舍五入</span>' : ''}</span>
  </div>

  <h2>逐月明细</h2>
  <div class="表壳"><table>
    <colgroup>
      <col style="width:14%"><col style="width:10%"><col style="width:8%"><col style="width:11%">
      <col style="width:18%"><col style="width:10%"><col style="width:17%"><col style="width:12%">
    </colgroup>
    <tr><th>月份</th><th class="数">房租</th><th class="数">管理费</th><th class="数">押金</th><th class="数">水电</th><th class="数">其它/损耗</th><th class="数">本月实交</th><th class="数">月末欠款</th></tr>
    ${月行}
    ${退房结算行HTML}
  </table></div>

  <div class="双卡">
    <div class="信息卡">
      <h2>押金与退房结算</h2>
      ${行('押金', '¥' + 金额(记.押金))}
      ${行('房卡押金', '¥' + 金额(记.房卡押金))}
      ${未交押金分 > 0 ? (() => {
        const 房屋未 = Number(记.未交押金快照.押金) || 0;
        const 房卡未 = Number(记.未交押金快照.房卡押金) || 0;
        const 详 = [房屋未 > 0 ? `房屋押金 ¥${金额(房屋未)}` : '', 房卡未 > 0 ? `房卡押金 ¥${金额(房卡未)}` : ''].filter(Boolean).join(' + ');
        return 行('未交押金（已免计）', '¥0', false, `合同待补 ${详}，退房不退也不计欠`);
      })() : ''}
      ${行(记.留存说明 ? `预缴/留存（${记.留存说明}）` : '预缴留存', '¥' + 金额(记.留存金额))}
      ${行('退房水费', '−¥' + 金额(记.水费), false, 退房水说明)}
      ${行('退房电费', '−¥' + 金额(记.电费), false, 退房电说明)}
      ${行('退房卫生费', '−¥' + 金额(记.退房卫生费))}
      ${行('退房损耗', '−¥' + 金额(记.房间损耗))}
      ${(() => {
        const d = 对冲明细;
        const 有拆解 = d && (到分(d.上月结转) + 到分(d.本期房租) + 到分(d.本期管理费) + 到分(d.原账单损耗) + Math.abs(到分(d.其它补扣)) + 到分(d.已收抵扣) + 到分(d.多收转留存) > 0 || (Array.isArray(d.其它补扣项) && d.其它补扣项.length > 0));
        if (有拆解) {
          const 项 = [];
          if (Number(d.上月结转) > 0) 项.push(行('上月结转', '−¥' + 金额(d.上月结转)));
          if (Number(d.本期房租) > 0) 项.push(行(d.房租含管理费 ? '本期房租+管理费' : '本期房租（协商）', '−¥' + 金额(d.本期房租)));
          if (Number(d.本期管理费) > 0) 项.push(行('本期管理费', '−¥' + 金额(d.本期管理费)));
          if (Number(d.原账单损耗) > 0) 项.push(行('原账单损耗', '−¥' + 金额(d.原账单损耗)));
          if (Array.isArray(d.其它补扣项) && d.其它补扣项.length) {
            for (const x of d.其它补扣项) {
              const 额 = Number(x.金额) || 0;
              if (额 > 0) 项.push(行('其它补扣', '−¥' + 金额(额), false, x.说明 || ''));
              else if (额 < 0) 项.push(行('其它补贴', '+¥' + 金额(Math.abs(额)), false, [x.说明 || '', Number(d.多收转留存) > 0 ? '已计入预缴/留存应退' : '已抵减待结欠款'].filter(Boolean).join(' · ')));
            }
          } else if (Number(d.其它补扣) > 0) {
            项.push(行('其它补扣', '−¥' + 金额(d.其它补扣), false, d.其它说明 || ''));
          } else if (Number(d.其它补扣) < 0) {
            const 补注 = [d.其它说明 || '', Number(d.多收转留存) > 0 ? '已计入预缴/留存应退' : '已抵减待结欠款'].filter(Boolean).join(' · ');
            项.push(行('其它补贴', '+¥' + 金额(Math.abs(Number(d.其它补扣))), false, 补注));
          }
          if (Number(d.已收抵扣) > 0) {
            const 抵注 = Number(d.多收转留存) > 0 ? `多出 ¥${金额(d.多收转留存)} 已转入预缴留存` : '';
            项.push(行('已收/补缴抵扣', '+¥' + 金额(d.已收抵扣), false, 抵注));
          }
          return 项.join('') || (Number(记.欠款对冲) > 0 ? 行('欠款对冲', '−¥' + 金额(记.欠款对冲)) : '');
        }
        return Number(记.欠款对冲) > 0 ? 行('欠款对冲', '−¥' + 金额(记.欠款对冲)) : '';
      })()}
      <div class="信息行 强调${退还正 ? '' : ' 补'}"><div class="行左"><span>${退还正 ? '实际退还' : '租客应补缴'}</span></div><b>¥${金额(Math.abs(Number(记.退入金额) || 0))}</b></div>
      ${!退还正 ? 行(
        '结清状态',
        记.倒补已结清
          ? (记.倒补处理方式 === '核收'
            ? `已核收 ¥${金额(记.倒补实收)}（${记.倒补核收月份 || '—'}）`
            : `已平账核销（实收 ¥0${记.倒补平账月份 ? ' · ' + 记.倒补平账月份 : ''}）`)
          : '待租客补缴'
      ) : ''}
    </div>
    <div class="信息卡">
      <h2>租客与房间</h2>
      ${行('房号', 档案.房号)}
      ${行('租客', 档案.租客)}
      ${行('电话', 档案.电话)}
      ${行('身份证', 脱敏身份证(档案.身份证))}
      ${行('月租金', '¥' + 金额(房.月租金))}
      ${行('管理费', '¥' + 金额(房.管理费))}
      ${行('退房损耗说明', 记.损耗说明)}
      ${行('备注', 记.备注)}
    </div>
  </div>

  <h2>附件</h2>
  <ul>${附件行}</ul>

  <div class="脚">
    <span>归档编号 ${转义HTML(档案.归档目录 || '')}</span>
    <span>生成时间 ${转义HTML(档案.生成时间 || '')} ｜ 资料保留至 ${转义HTML(档案.保留至 || '—')}</span>
  </div>
</div></body></html>`;
}

module.exports = {
  允许类型, 最大字节, 识别文件, 校验附件, 清理文件名, 生成附件规范名,
  加密字节, 解密字节, 生成密钥校验包, 验证密钥校验包,
  归档房号目录, 归档目录名, 加年, 安全相对路径, 合法附件ID,
  转义HTML, 金额, 脱敏身份证, 生成快照HTML,
};
