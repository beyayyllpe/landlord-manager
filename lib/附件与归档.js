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

function 金额(n) {
  return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
  const 入住月 = /^\d{4}-\d{2}-\d{2}$/.test(String(档案.入住日 || '')) ? String(档案.入住日).slice(0, 7) : '';
  const 求和 = k => 账单.reduce((s, b) => s + (Number(b[k]) || 0), 0);
  const 行 = (标, 值, 强调 = false) => `<div class="信息行${强调 ? ' 强调' : ''}"><span>${转义HTML(标)}</span><b>${转义HTML(值 === '' || 值 == null ? '—' : 值)}</b></div>`;
  const 格 = (标, 值, 副 = '') => `<div class="格"><div class="标">${转义HTML(标)}</div><div class="值">${转义HTML(值)}</div>${副 ? `<div class="格副">${转义HTML(副)}</div>` : ''}</div>`;
  const 天数 = 记.入住天数 || (() => {
    const a = Date.parse(档案.入住日 || ''), b = Date.parse(档案.退房日期 || '');
    return a && b ? Math.max(1, Math.round((b - a) / 86400000)) : '—';
  })();
  const 退房水电 = (Number(记.水费) || 0) + (Number(记.电费) || 0);
  const 逐月水电 = 求和('水费') + 求和('电费');
  const 总水电 = 逐月水电 + 退房水电;
  const 平时损耗 = 求和('房间损耗');
  const 退房杂费 = (Number(记.退房卫生费) || 0) + (Number(记.房间损耗) || 0);
  const 总损耗卫生 = 平时损耗 + 退房杂费;
  const 到分 = v => Math.round((Number(v) || 0) * 100);
  const 总实收 = 账单.reduce((s, b) => s + 到分(b.实收) + 到分(b.补缴) + 到分(b.新收押金 ?? b.补收押金) + 到分(b.预缴), 0) / 100;

  const 空行提示 = 档案.逐月账单缺失 ? '逐月账单缺失（入住日未填写或格式异常）' : '无逐月账单数据';
  const 月行 = 账单.map(b => {
    const 是入住月 = !!(入住月 && b.月份 === 入住月) || b.当月新租;
    const 用量文 = 是入住月 && !(Number(b.水费) > 0 || Number(b.电费) > 0)
      ? '<span class="淡">入住月免算</span>'
      : `水 ${转义HTML(b.用水量 ?? 0)} 方 / 电 ${转义HTML(b.用电量 ?? 0)} 度`;
    const 损耗额 = Number(b.房间损耗) || 0;
    const 损耗文 = 损耗额 ? `${金额(损耗额)}${b.损耗说明 ? `<div class="小注">${转义HTML(b.损耗说明)}</div>` : ''}` : '<span class="淡">—</span>';
    const 本月实收 = (到分(b.实收) + 到分(b.补缴) + 到分(b.新收押金 ?? b.补收押金) + 到分(b.预缴)) / 100;
    return `<tr>
      <td><b>${转义HTML(b.月份 || '')}</b>${是入住月 ? '<span class="微标">入住月</span>' : ''}</td>
      <td class="数">${金额(b.房租)}</td>
      <td class="数">${金额(b.管理费)}</td>
      <td class="数">${用量文}</td>
      <td class="数">${金额((Number(b.水费) || 0) + (Number(b.电费) || 0))}</td>
      <td class="数">${损耗文}</td>
      <td class="数">${金额(本月实收)}</td>
      <td class="数">${金额(b.欠款)}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="8" class="空">${转义HTML(空行提示)}</td></tr>`;

  const 附件行 = 附件.length
    ? 附件.map(a => `<li>${转义HTML(a.类型)}：${转义HTML(a.名称)}</li>`).join('')
    : '<li class="淡">无附件</li>';

  const 退还正 = (Number(记.退入金额) || 0) >= 0;

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>退租快照 ${转义HTML(档案.房号)}</title>
<style>
  *{box-sizing:border-box}
  body{font-family:"Microsoft YaHei",system-ui,sans-serif;color:#1d1b18;margin:0;padding:28px 20px;background:#faf8f4;font-size:14px;line-height:1.55}
  .页{max-width:920px;margin:0 auto;background:#fff;border:1px solid #e8e2d7;border-radius:16px;padding:28px 32px;box-shadow:0 4px 20px rgba(29,27,24,.04)}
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
  .格副{color:#8a8478;font-size:11.5px;margin-top:3px}
  table{width:100%;border-collapse:collapse;border:1px solid #ebe5da;border-radius:10px;overflow:hidden}
  th{background:#f7f4ee;color:#5c564e;font-weight:600;font-size:12.5px}
  th,td{padding:9px 10px;border-bottom:1px solid #eee9df;text-align:left;vertical-align:middle}
  tr:last-child td{border-bottom:none}
  .数{text-align:right;font-variant-numeric:tabular-nums}
  .空{text-align:center;color:#6b655c;padding:16px}
  .淡{color:#9a9387}
  .小注{font-size:11.5px;color:#8a8478;margin-top:2px}
  .微标{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:999px;background:#efe9dd;color:#6b5733;font-size:11px;font-weight:500;vertical-align:middle}
  .双卡{display:grid;grid-template-columns:1.15fr 1fr;gap:16px;margin-top:22px}
  .双卡 h2{margin-top:0}
  .信息卡{background:#faf8f4;border:1px solid #ebe5da;border-radius:12px;padding:16px 18px}
  .信息行{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px dashed #e6dfd2;font-size:13.5px}
  .信息行:last-child{border-bottom:none}
  .信息行 span{color:#6b655c;flex-shrink:0}
  .信息行 b{font-weight:600;color:#1d1b18;text-align:right;font-variant-numeric:tabular-nums;word-break:break-all}
  .信息行.强调{margin-top:6px;padding:10px 12px;border-bottom:none;border-radius:9px;background:#eaf6ee;color:#166534}
  .信息行.强调 span{color:#166534;font-weight:600}
  .信息行.强调 b{color:#166534;font-size:17px;font-weight:700}
  .信息行.强调.补{background:#fef2f2;color:#b91c1c}
  .信息行.强调.补 span,.信息行.强调.补 b{color:#b91c1c}
  ul{margin:0;padding-left:18px}
  .脚{margin-top:24px;padding-top:14px;border-top:1px solid #ece6dc;color:#8a8478;font-size:12px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}
  @media (max-width:760px){.格组{grid-template-columns:repeat(2,1fr)} .双卡{grid-template-columns:1fr} .页{padding:18px}}
  @media print{.操作{display:none} body{padding:0;background:#fff} .页{border:none;box-shadow:none;padding:0}}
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
    ${格('房租合计', '¥' + 金额(求和('房租')))}
    ${格('管理费合计', '¥' + 金额(求和('管理费')))}
    ${格('水电合计', '¥' + 金额(总水电), 退房水电 > 0 ? `含退房水电 ¥${金额(退房水电)}` : '')}
    ${格('损耗与卫生费', '¥' + 金额(总损耗卫生), 平时损耗 > 0 ? `租期 ¥${金额(平时损耗)} + 退房 ¥${金额(退房杂费)}` : (退房杂费 > 0 ? `退房卫生/损耗` : '无'))}
    ${格('实收合计', '¥' + 金额(总实收))}
  </div>

  <h2>逐月明细</h2>
  <table>
    <tr><th>月份</th><th class="数">房租</th><th class="数">管理费</th><th class="数">用量</th><th class="数">水电金额</th><th class="数">其它/损耗</th><th class="数">实收</th><th class="数">欠款</th></tr>
    ${月行}
  </table>

  <div class="双卡">
    <div class="信息卡">
      <h2>押金与退房结算</h2>
      ${行('押金', '¥' + 金额(记.押金))}
      ${行('房卡押金', '¥' + 金额(记.房卡押金))}
      ${记.未交押金快照 && ((Number(记.未交押金快照.押金) || 0) + (Number(记.未交押金快照.房卡押金) || 0)) > 0 ? 行('未交押金（已免计）', '¥0') : ''}
      ${行(记.留存说明 ? `预缴/留存（${记.留存说明}）` : '预缴留存', '¥' + 金额(记.留存金额))}
      ${行('退房水费', '−¥' + 金额(记.水费))}
      ${行('退房电费', '−¥' + 金额(记.电费))}
      ${行('退房卫生费', '−¥' + 金额(记.退房卫生费))}
      ${行('退房损耗', '−¥' + 金额(记.房间损耗))}
      ${(() => {
        const d = 记.欠款对冲明细;
        if (d && Number(记.欠款对冲) > 0) {
          const 项 = [];
          if (Number(d.上月结转) > 0) 项.push(行('上月结转', '−¥' + 金额(d.上月结转)));
          if (Number(d.本期房租) > 0) 项.push(行(d.房租含管理费 ? '本期房租+管理费' : '本期房租（协商）', '−¥' + 金额(d.本期房租)));
          if (Number(d.本期管理费) > 0) 项.push(行('本期管理费', '−¥' + 金额(d.本期管理费)));
          if (Number(d.原账单损耗) > 0) 项.push(行('原账单损耗', '−¥' + 金额(d.原账单损耗)));
          if (Array.isArray(d.其它补扣项) && d.其它补扣项.length) {
            for (const x of d.其它补扣项) {
              if (Number(x.金额) > 0) 项.push(行(x.说明 ? `其它补扣 · ${x.说明}` : '其它补扣', '−¥' + 金额(x.金额)));
            }
          } else if (Number(d.其它补扣) > 0) {
            项.push(行('其它补扣', '−¥' + 金额(d.其它补扣)));
          }
          if (Number(d.已收抵扣) > 0) 项.push(行('已收/补缴抵扣', '+¥' + 金额(d.已收抵扣)));
          return 项.join('') || 行('欠款对冲', '−¥' + 金额(记.欠款对冲));
        }
        return Number(记.欠款对冲) > 0 ? 行('欠款对冲', '−¥' + 金额(记.欠款对冲)) : '';
      })()}
      <div class="信息行 强调${退还正 ? '' : ' 补'}"><span>${退还正 ? '实际退还' : '租客应补缴'}</span><b>¥${金额(Math.abs(Number(记.退入金额) || 0))}</b></div>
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
