// 租房管家 —— 独立只读财务影子审计（零业务源码依赖，全程整数分计算）
// 用法：node test/财务影子审计.js；或 require('./财务影子审计').运行影子审计(data)
// 当真实 data/数据.json 存在时全量校验真账；开源空白环境无数据时自动跳过。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '..', 'data', '数据.json');

const 分 = v => Math.round((Number(v) || 0) * 100);
const 元 = f => (f / 100).toFixed(2);
const 取整元 = f => {
  const v = f / 100;
  if (!Number.isFinite(v) || v === 0) return 0;
  return Math.sign(v) * Math.round(Math.abs(v) + 1e-9);
};
const 是有效年月 = s => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ''));
const 是有效日历日期 = s => {
  const mat = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(String(s || ''));
  if (!mat) return false;
  const y = Number(mat[1]), m = Number(mat[2]), d = Number(mat[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const 月份加 = (ym, delta) => {
  const [y, m] = String(ym).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

function 运行影子审计(data) {
  const 检查明细 = [];
  const 异常 = [];
  let 通过数 = 0;

  const 跑一项 = (名称, fn) => {
    try {
      fn();
      通过数++;
      检查明细.push({ 名称, ok: true });
    } catch (e) {
      const msg = (e && e.message) ? String(e.message) : String(e);
      异常.push(`${名称}：${msg}`);
      检查明细.push({ 名称, ok: false, 错误: msg });
    }
  };

  跑一项('S1. 历史总账单与锁定月快照、日租、支出总分平守恒', () => {
    const 历史 = data.历史总账单 || [];
    const 快照列表 = data.月度快照 || [];
    const 日租 = data.daily || [];
    const 流水 = data.transactions || [];

    for (const h of 历史) {
      if (!h.月份 || String(h.月份) < '2026-08') continue;
      const snap = 快照列表.find(s => s.月份 === h.月份);

      // 1) 日租与支出流水总分平（只要 >= 2026-08，无论是否解锁都必须与历史总账单一致）
      const 日租分 = 日租.filter(d => String(d.日期 || '').startsWith(h.月份)).reduce((s, d) => s + 分(d.金额), 0);
      const 历史日租分 = 分(h.日租 ?? h.日租总收);
      assert.strictEqual(日租分, 历史日租分, `${h.月份} 日租流水(${元(日租分)}) !== 历史总账单(${元(历史日租分)})`);

      const 支出分 = 流水.filter(t => String(t.日期 || '').startsWith(h.月份)).reduce((s, t) => s + 分(t.金额), 0);
      const 历史支出分 = 分(h.支出);
      assert.strictEqual(支出分, 历史支出分, `${h.月份} 支出流水(${元(支出分)}) !== 历史总账单(${元(历史支出分)})`);

      // 2) 若该月处于已锁定状态，进一步校验快照无重复房号 & 月租总分平
      if (!snap) continue;
      const 账单 = snap.账单 || [];

      const seen = new Set();
      for (const b of 账单) {
        assert.ok(!seen.has(b.房号), `快照 ${h.月份} 存在重复房号 ${b.房号}`);
        seen.add(b.房号);
      }

      const 快照月租分 = 账单
        .filter(b => b.状态 !== '未出租')
        .reduce((s, b) => {
          const 前任 = Array.isArray(b.前任退房) ? b.前任退房.reduce((p, x) => p + 分(x.实收) + 分(x.补缴) + 分(x.新收押金) + 分(x.预缴), 0) : 0;
          return s + 分(b.实收) + 分(b.补缴) + 分(b.新收押金) + 分(b.预缴) + 前任;
        }, 0);
      const 历史月租分 = 分(h.月租 ?? h.月租总收);
      assert.strictEqual(快照月租分, 历史月租分, `${h.月份} 快照月租合计(${元(快照月租分)}) !== 历史总账单(${元(历史月租分)})`);
    }
  });

  跑一项('S2. 锁定月快照水电横平与应付分项守恒校验', () => {
    for (const snap of (data.月度快照 || [])) {
      for (const b of (snap.账单 || [])) {
        if (b.状态 === '未出租') continue;
        if (b.本月水底 != null && b.上月水底 != null && b.水费单价 != null) {
          const 算水分 = Math.round((Number(b.用水量) || 0) * (Number(b.水费单价) || 0) * 100);
          assert.strictEqual(分(b.水费), 算水分, `${snap.月份} ${b.房号} 水费(${b.水费}) !== 用量×单价(${元(算水分)})`);
        }
        if (b.本月电底 != null && b.上月电底 != null && b.电费单价 != null) {
          const 算电分 = Math.round((Number(b.用电量) || 0) * (Number(b.电费单价) || 0) * 100);
          assert.strictEqual(分(b.电费), 算电分, `${snap.月份} ${b.房号} 电费(${b.电费}) !== 用量×单价(${元(算电分)})`);
        }
        if (b.状态 !== '已退房' && b.可计算 && b.应付租金 != null && !(Number(b.预缴) > 0) && !b.房租已预缴 && !b.管理费已预缴 && b.房租 != null && b.管理费 != null) {
          const 算应付分 = 分(b.房租) + 分(b.管理费) + 分(b.水费) + 分(b.电费) + 分(b.房间损耗) + 分(b.新收押金);
          const 记应付分 = 分(b.应付租金);
          assert.ok(Math.abs(算应付分 - 记应付分) <= 1, `${snap.月份} ${b.房号} 应付租金(${元(记应付分)}) !== 分项合计(${元(算应付分)})`);
        }
      }
    }
  });

  跑一项('S3. 跨月纵平：最近锁定月（含换房迁移）结转链连续、水电无负用量', () => {
    const 当前月 = (data.settings && data.settings.当前月份) || '';
    const 上月 = 当前月 ? 月份加(当前月, -1) : '';
    const 上月快照 = (data.月度快照 || []).find(s => s.月份 === 上月);
    const 账单表 = data.bills || [];
    const 抄表表 = data.meters || [];

    if (上月快照) {
      const 当月换入表 = new Map();
      for (const c of (data.换房记录 || [])) {
        if (c && c.新房号 && c.原房号 && String(c.日期 || '').startsWith(当前月)) {
          当月换入表.set(c.新房号, c.原房号);
        }
      }
      for (const 房 of (data.rooms || [])) {
        const 换自 = (String(房.换入日 || '').startsWith(当前月) ? 房.换自房号 : '') || 当月换入表.get(房.房号) || '';
        const 兼容换入 = !换自 && 房.入住日 && (data.退房记录 || []).some(r =>
          r.房号 === 房.房号 && r.房间快照 && r.房间快照.入住日 &&
          String(r.房间快照.入住日).slice(0, 7) > String(房.入住日).slice(0, 7)
        );
        if (!换自 && String(房.入住日 || '').startsWith(当前月)) continue;
        const 查前房号 = 换自 || 房.房号;
        const prev = (上月快照.账单 || []).find(b => b.房号 === 查前房号);
        if (!prev || prev.状态 === '未出租') continue;
        if (!换自 && 兼容换入 && prev.状态 === '已退房') continue;
        const curBill = 账单表.find(b => b.房号 === 房.房号 && b.月份 === 当前月) || {};
        const 转下 = 分(prev.转下月);
        const 结转 = 分(curBill.结转);
        assert.strictEqual(结转, 转下, `${房.房号}${换自 ? `（由 ${换自} 换入）` : ''} ${上月}→${当前月} 结转断链：上月转下月 ${元(转下)} !== 本月结转 ${元(结转)}`);
      }
    }

    for (const m of 抄表表) {
      if (m.水表 != null && m.上月水表 != null && m.水表 !== '' && m.上月水表 !== '') {
        assert.ok(Number(m.水表) >= Number(m.上月水表), `${m.房号} (${m.日期}) 水表倒退：${m.上月水表} → ${m.水表}`);
      }
      if (m.电表 != null && m.上月电表 != null && m.电表 !== '' && m.上月电表 !== '') {
        assert.ok(Number(m.电表) >= Number(m.上月电表), `${m.房号} (${m.日期}) 电表倒退：${m.上月电表} → ${m.电表}`);
      }
    }
  });

  跑一项('S4. 全部退房结算单算术与退还支出流水闭环', () => {
    const 流水 = data.transactions || [];
    const 快照列表 = data.月度快照 || [];
    for (const r of (data.退房记录 || [])) {
      const 应收分 = 分(r.押金) + 分(r.房卡押金) + 分(r.留存金额);
      const 应扣分 = 分(r.水费) + 分(r.电费) + 分(r.退房卫生费) + 分(r.房间损耗) + 分(r.欠款对冲);
      const 算退 = 取整元(应收分 - 应扣分);
      const 实退 = Math.round(Number(r.退入金额) || 0);
      assert.strictEqual(实退, 算退, `退房记录 #${r.id} (${r.房号} ${r.日期}) 实退(${实退}) !== 算退(${算退})`);

      if (实退 > 0) {
        const 同月退还 = 流水.filter(t => String(t.日期 || '') === String(r.日期 || '') && String(t.事项 || '').includes(r.房号) && 分(t.金额) === 分(实退));
        assert.ok(同月退还.length >= 1, `退房记录 #${r.id} (${r.房号} ${r.日期}) 实退 ¥${实退} 缺少对应支出流水`);
      }

      if (r.倒补实收 != null && r.倒补实收 !== '') {
        assert.ok(Number.isFinite(Number(r.倒补实收)) && 分(r.倒补实收) >= 0, `退房记录 #${r.id} 倒补实收非法: ${r.倒补实收}`);
      }
      if (r.倒补处理方式 === '平账') {
        assert.ok(r.倒补已结清 === true && 分(r.倒补实收) === 0, `退房记录 #${r.id} (${r.房号}) 平账后倒补实收必须为 0`);
      } else if (r.倒补处理方式 === '核收') {
        assert.ok(实退 < 0 && r.倒补已结清 === true, `退房记录 #${r.id} (${r.房号}) 核收状态不完整`);
        assert.ok(分(r.倒补实收) > 0, `退房记录 #${r.id} (${r.房号}) 核收倒补实收必须 > 0`);
        assert.ok(是有效年月(r.倒补核收月份), `退房记录 #${r.id} (${r.房号}) 倒补核收月份无效: ${r.倒补核收月份}`);
        const snap = 快照列表.find(s => s.月份 === r.倒补核收月份);
        if (snap) {
          const row = (snap.账单 || []).find(b => b.房号 === r.房号 && b.状态 !== '未出租');
          assert.ok(row, `锁定月 ${r.倒补核收月份} 快照缺少房号 ${r.房号} 的退房倒补核收记录`);
          const 核收分 = 分(r.倒补实收);
          if (row.状态 === '已退房') {
            const 前任实收 = Array.isArray(row.前任退房) ? row.前任退房.reduce((s, p) => s + 分(p.实收), 0) : 0;
            assert.ok(分(row.实收) + 前任实收 >= 核收分, `锁定月 ${r.倒补核收月份} ${r.房号} 快照实收不足以覆盖倒补核收 ¥${元(核收分)}`);
          } else {
            const hit = Array.isArray(row.前任退房) && row.前任退房.find(p => p.退房id === r.id);
            assert.ok(hit && 分(hit.实收) >= 核收分, `锁定月 ${r.倒补核收月份} ${r.房号} 前任退房子行未完整计入倒补核收 ¥${元(核收分)}`);
          }
        }
      }
    }
  });

  跑一项('S5. 在租押金非负守恒、日租合法性及空置脏房状态无冲突', () => {
    const 在租 = data.rooms || [];
    const 在租房号 = new Set(在租.map(r => r.房号));
    for (const r of 在租) {
      assert.ok(分(r.押金) >= 0 && 分(r.房卡押金) >= 0, `${r.房号} 押金/房卡押金不能为负`);
      assert.ok(分(r.待补押金) >= 0 && 分(r.待补房卡押金) >= 0, `${r.房号} 待补押金不能为负`);
    }
    const 脏房冲突 = ((data.settings && data.settings.空置脏房) || []).filter(f => 在租房号.has(f));
    assert.strictEqual(脏房冲突.length, 0, `settings.空置脏房 存在已在租房号残留：${脏房冲突.join(', ')}`);

    const dailyIds = new Set();
    for (const d of (data.daily || [])) {
      assert.ok(!dailyIds.has(d.id), `daily 存在重复 id: ${d.id}`);
      dailyIds.add(d.id);
      assert.ok(Number(d.金额) > 0, `daily #${d.id} 金额非正：${d.金额}`);
    }
  });

  跑一项('S6. 换房记录、已发送快照与预缴池数据完整性校验', () => {
    for (const c of (data.换房记录 || [])) {
      assert.ok(c && c.原房号 && c.新房号 && c.原房号 !== c.新房号, `换房记录 #${c && c.id} 原/新房号无效`);
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(String(c.日期 || '')), `换房记录 #${c && c.id} 日期格式无效: ${c && c.日期}`);
      assert.ok(c.原房间快照 && typeof c.原房间快照 === 'object', `换房记录 #${c && c.id} 缺少原房间快照`);
    }
    for (const b of (data.bills || [])) {
      if (!b.发送快照) continue;
      assert.strictEqual(typeof b.发送快照, 'object', `${b.房号} (${b.月份}) 发送快照结构无效`);
      for (const k of ['早补本金', '早补押金', '早补结转', '合同房屋押金', '合同房卡押金']) {
        if (b.发送快照[k] != null) {
          const n = Number(b.发送快照[k]);
          assert.ok(Number.isFinite(n) && n >= 0, `${b.房号} (${b.月份}) 发送快照.${k} 非法: ${b.发送快照[k]}`);
        }
      }
    }
    for (const p of (data.预缴记录 || [])) {
      assert.ok(p && p.房号 && /^\d{4}-\d{2}$/.test(String(p.月份 || '')), `预缴记录 #${p && p.id} 房号或月份无效`);
      assert.ok(Number(p.金额) > 0, `预缴记录 #${p && p.id} 金额非正: ${p && p.金额}`);
    }
  });

  跑一项('S7. 押金全生命周期防重算与退房预缴作废闭环', () => {
    const 在租集 = new Set((data.rooms || []).map(r => r.房号));
    const 快照表 = data.月度快照 || [];
    const 账单表 = data.bills || [];
    const 退房表 = data.退房记录 || [];

    // 1) 退房记录：入住月快照新收押金 + 同任后续月份补收押金 <= 合同押金 + 房卡押金（防 CL-01 同源双算）
    for (const c of 退房表) {
      if (!c || !c.房间快照 || c.房间快照.押金不计入入住月) continue;
      const 入住月 = c.房间快照.入住日 ? String(c.房间快照.入住日).slice(0, 7) : '';
      const 退房月 = c.日期 ? String(c.日期).slice(0, 7) : '';
      if (!入住月 || 入住月 < '2026-08') continue;
      const 有重叠同房 = 退房表.some(x =>
        x && x.id !== c.id && x.房号 === c.房号 &&
        String(x.日期 || '').slice(0, 7) >= 入住月 &&
        String((x.房间快照 && x.房间快照.入住日) || '').slice(0, 7) <= (退房月 || '9999-99')
      );
      if (有重叠同房) continue;
      const 入住快照 = 快照表.find(s => s.月份 === 入住月);
      const 快照行 = 入住快照 && (入住快照.账单 || []).find(b => b.房号 === c.房号 && b.状态 !== '未出租');
      if (!快照行) continue;
      // 若入住月已重租/换入新租客，前任的新收押金剥离在 快照行.前任退房 中，主行属于新任
      const 前任客名 = String(c.租客 || c.房间快照.租客姓名 || '').trim();
      const 前任匹配 = Array.isArray(快照行.前任退房) && 快照行.前任退房.find(p =>
        (p.退房id != null && p.退房id === c.id) ||
        (String(p.退房日期 || '') === String(c.日期 || '') && (!前任客名 || String(p.租客 || '').trim() === 前任客名))
      );
      if (入住月 === 退房月 && !前任匹配 && 在租集.has(c.房号)) continue;
      const 入住押金分 = 前任匹配 ? 分(前任匹配.新收押金) : 分(快照行.新收押金);
      const 后续补收分 = 账单表
        .filter(b => b.房号 === c.房号 && b.月份 > 入住月 && (!退房月 || b.月份 <= 退房月))
        .reduce((s, b) => s + Math.max(0, 分(b.补收押金)), 0);
      const 押金上限分 = 分(c.房间快照.押金) + 分(c.房间快照.房卡押金);
      assert.ok(入住押金分 + 后续补收分 <= 押金上限分, `${c.房号}（${入住月}~${退房月}）押金超额：入住新收 ${元(入住押金分)} + 后续补收 ${元(后续补收分)} > 押金总额 ${元(押金上限分)}`);
    }

    // 2) 已退房且未在租的空房：名下不得残留未标记「已退房作废」的预缴记录（防 CL-05 未来预缴漏作废）
    for (const p of (data.预缴记录 || [])) {
      if (!在租集.has(p.房号) && !p.已退房作废) {
        assert.fail(`非在租房 ${p.房号} 存在未作废预缴记录 #${p.id}（${p.月份} ¥${p.金额}）`);
      }
    }
  });

  跑一项('S8. 主键唯一性、有效日历日期与退房退还流水双向防重校验', () => {
    const 账单键 = new Set();
    for (const b of (data.bills || [])) {
      assert.ok(是有效年月(b.月份), `bills #${b.id} (${b.房号}) 月份格式非法: ${b.月份}`);
      const k = `${b.房号}|${b.月份}`;
      assert.ok(!账单键.has(k), `bills 存在重复记录 (${k})`);
      账单键.add(k);
    }
    const 历史月 = new Set();
    for (const h of (data.历史总账单 || [])) {
      assert.ok(!历史月.has(h.月份), `历史总账单存在重复月份 ${h.月份}`);
      历史月.add(h.月份);
    }
    const 快照月 = new Set();
    for (const snap of (data.月度快照 || [])) {
      assert.ok(!快照月.has(snap.月份), `月度快照存在重复月份 ${snap.月份}`);
      快照月.add(snap.月份);
      for (const b of (snap.账单 || [])) {
        if (b.交租日期) {
          assert.ok(是有效日历日期(b.交租日期), `快照 ${snap.月份} ${b.房号} 交租日期非法: ${b.交租日期}`);
        }
      }
    }
    for (const [表名, 表] of [['daily', data.daily], ['transactions', data.transactions], ['meters', data.meters], ['退房记录', data.退房记录]]) {
      for (const r of (表 || [])) {
        assert.ok(是有效日历日期(r.日期), `${表名} #${r.id} 日期非法: ${r.日期}`);
      }
    }
    const 流水表 = data.transactions || [];
    const 流水ById = new Map(流水表.map(t => [t.id, t]));
    const 已挂流水 = new Set();
    for (const r of (data.退房记录 || [])) {
      if (String(r.日期 || '') < '2026-08') continue;
      if (r.流水id != null) {
        assert.ok(!已挂流水.has(r.流水id), `退房记录 #${r.id} 复用了重复流水id=${r.流水id}`);
        已挂流水.add(r.流水id);
        const 流 = 流水ById.get(r.流水id);
        assert.ok(流 && 分(流.金额) === 分(r.退入金额), `退房记录 #${r.id} 挂接流水 #${r.流水id} 缺失或金额不符`);
      }
    }
    const 退还流水数 = 流水表.filter(t => String(t.日期 || '') >= '2026-08' && /退房退还/.test(String(t.事项 || ''))).length;
    const 正退房数 = (data.退房记录 || []).filter(r => String(r.日期 || '') >= '2026-08' && Math.round(Number(r.退入金额) || 0) > 0).length;
    assert.strictEqual(退还流水数, 正退房数, `2026-08 起退房退还支出流水笔数(${退还流水数}) !== 实退>0 退房记录数(${正退房数})`);
  });

  return { ok: 异常.length === 0, 通过数, 检查明细, 异常 };
}

if (require.main === module) {
  if (!fs.existsSync(DATA_FILE)) {
    console.log('  [PASS] 未检测到真实 data/数据.json，已跳过线上账本影子审计');
    process.exit(0);
  }
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  console.log('开始执行真实账本独立影子审计（只读模式，整数分基准）...\n');
  const res = 运行影子审计(data);
  for (const item of res.检查明细) {
    if (item.ok) console.log(`  [PASS] ${item.名称}`);
    else console.error(`  [FAIL] ${item.名称}\n         ${item.错误}`);
  }
  if (!res.ok) process.exit(1);
  console.log(`\n全部 ${res.通过数} 项真实账本独立影子审计通过！`);
}

module.exports = { 运行影子审计 };
