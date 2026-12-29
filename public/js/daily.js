// ============ 日租房态图（EBK 式：空闲 → 在住 → 脏房 → 空闲） + 未来预订 ============
// 钱只在「办入住」那一步记进 daily（账单页/总账单的口径没变），退房和清洁只改房间状态。
let 房态数据 = null;   // 最近一次 /api/roomstatus 的结果，弹窗里要用
let 预订缓存 = { 今日: '', 列表: [] };
let 日租趋势月 = 读状态('日租趋势月', '');
let 日租记录日期 = 读状态('日租记录日期', ''); // 空表示默认看今日（d.今日）
let 日租页视图 = 读状态('日租页视图', '状态'); // '状态' | '预订'
const 默认左回看天数 = 3;
const 热力回看天数 = 30;
const 最大回看天数 = 90;
const 未来总天数 = 60;
const 热力总天数 = 热力回看天数 + 未来总天数; // 前 30 天 + 后 60 天 = 90 天
let 时间线未来天数 = Number(读状态('时间线窗宽', 14)); // 7 天 | 14 天 | 30 天（今天起的未来天数）
if (![7, 14, 30].includes(时间线未来天数)) 时间线未来天数 = 14;
function 时间线总列数(未来天 = 时间线未来天数) { return 默认左回看天数 + 未来天; } // 10 | 17 | 33 列
function 默认时间线起点() { return -默认左回看天数; } // 左侧恒默认保留 3 天
let 时间线起点偏移 = 默认时间线起点();
let 时间线流水缓存 = [];
let 已退日历详情表 = new Map();
let 已退日历组表 = new Map();
let 时间线筛选集 = new Set(); // 可选值：'在住'|'已退房'|'微信'|'美团'|'携程'|'电话/到店'|'待确认'
let 预订列表视图 = '未来'; // '未来'（pending/confirmed） | '历史'（checkedin/cancelled）

function 日租加天(日期, 偏移) {
  const [y, m, d] = String(日期).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 偏移));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}
function 晚数差(a, b) {
  if (!a || !b) return 0;
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
}
function 有效预订列表() {
  return (预订缓存.列表 || []).filter(b => b.状态 === 'pending' || b.状态 === 'confirmed');
}

async function 渲染日租(容器, ctx) {
  const 当前月 = 全局.settings.当前月份 || 营业日().slice(0, 7);
  if (!日租趋势月) 日租趋势月 = 当前月;
  const reqOpt = ctx && ctx.signal ? { signal: ctx.signal } : undefined;
  const 基准日 = 营业日();
  const 流水请求 = 日租页视图 === '预订'
    ? api(`/api/daily?from=${日租加天(基准日, -(最大回看天数 + 2))}&to=${日租加天(基准日, 2)}`, reqOpt).catch(e => { if (e && e.name === 'AbortError') throw e; return []; })
    : api(`/api/daily?month=${日租趋势月}`, reqOpt).catch(e => { if (e && e.name === 'AbortError') throw e; return []; });
  const [d, 流水结果, 预订包] = await Promise.all([
    api('/api/roomstatus', reqOpt),
    流水请求,
    api('/api/bookings', reqOpt).catch(e => { if (e && e.name === 'AbortError') throw e; return { 今日: 营业日(), 列表: [] }; })
  ]);
  if (ctx && !ctx.有效()) return;
  let 月流水 = 流水结果;
  if (日租页视图 === '预订') {
    let 时间线流水 = Array.isArray(流水结果) ? 流水结果 : [];
    const 服务端今日 = d.今日 || 基准日;
    if (Math.abs(晚数差(基准日, 服务端今日)) > 2) {
      const 补拉 = await api(`/api/daily?from=${日租加天(服务端今日, -最大回看天数)}&to=${服务端今日}`, reqOpt).catch(e => { if (e && e.name === 'AbortError') throw e; return []; });
      if (ctx && !ctx.有效()) return;
      时间线流水 = Array.isArray(补拉) ? 补拉 : [];
    }
    时间线流水缓存 = 时间线流水;
  }
  房态数据 = d;
  预订缓存 = 预订包 || { 今日: d.今日 || 营业日(), 列表: [] };
  const 概 = d.概览;
  const 有效数 = 有效预订列表().length;
  const 今农 = 农历信息(d.今日 || 营业日());

  const 顶栏 = `
    <div class="日租顶栏">
      <div>
        <h2 style="margin:0;font-size:var(--fs-lg)">日租工作台</h2>
        <div class="日租副标">${中文日期(d.今日)} · ${今农.周} · 农历${今农.全称}</div>
      </div>
      <div class="日租顶右">
        <div class="分段胶囊" role="tablist">
          <button type="button" aria-selected="${日租页视图 === '状态'}" onclick="切日租视图('状态')">当前状态</button>
          <button type="button" aria-selected="${日租页视图 === '预订'}" onclick="切日租视图('预订')">预订${有效数 ? `<span class="胶囊数">${有效数}</span>` : ''}</button>
        </div>
        <button type="button" class="btn" onclick="打开预订抽屉()">+ 新增预订</button>
      </div>
    </div>`;

  (window.requestIdleCallback || (fn => setTimeout(fn, 120)))(() => {
    if (typeof 确保预订抽屉 === 'function') 确保预订抽屉();
  });

  if (日租页视图 === '预订') {
    if (ctx && ctx.标记已写入) ctx.标记已写入();
    容器.innerHTML = 顶栏 + 渲染日租预订HTML(d);
    requestAnimationFrame(() => { if (!ctx || ctx.有效()) 绑定预订交互(d); });
    return;
  }

  if (ctx && ctx.标记已写入) ctx.标记已写入();
  容器.innerHTML = `
    ${顶栏}
    <div class="卡片 趋势卡" id="日租趋势区"></div>
    <div class="卡片">
      <div class="工具栏"><span style="color:var(--次文字);font-size:var(--fs-sm);flex:1">共 ${d.房间.length} 间日租房</span>
        ${概.脏房 ? `<button class="btn 日租全清钮" onclick="一键全清()">全部标记为净房（${概.脏房}）</button>` : ''}
      </div>
      <div class="汇总网格">
        <div class="汇总项"><div class="标签"><i class="汇总圆点 收入"></i>在住</div><div class="数值">${概.在住} 间</div></div>
        <div class="汇总项"><div class="标签">脏房待清洁</div><div class="数值">${概.脏房} 间</div></div>
        <div class="汇总项"><div class="标签">可用</div><div class="数值">${概.可用} 间</div></div>
        <div class="汇总项"><div class="标签"><i class="汇总圆点 收入"></i>今日日租收入</div><div class="数值">${金额HTML(概.今日收入)}</div></div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;color:var(--次文字);font-size:var(--fs-xs);margin-top:12px">
        <span class="状态点标" style="color:var(--text-daily-occupied)"><i></i>在住</span>
        <span class="状态点标" style="color:var(--text-dirty)"><i></i>脏房待清洁</span>
        <span class="状态点标" style="color:var(--text-daily-label)"><i></i>空闲</span>
        <span>点卡片办理入住 / 退房 / 清洁，房费在办入住时记入日租账单</span>
      </div>
      ${d.房间.length ? `<div class="房态网格">${d.房间.map(房态卡).join('')}</div>`
        : '<p class="空">还没有日租房间。去「设置 → 运营配置 → 房源档案」把房间的房型切成「日租」。</p>'}
    </div>
    <div class="卡片" id="日租入住记录卡"></div>`;
  const 记录月 = (日租记录日期 || d.今日).slice(0, 7);
  const 月表 = (记录月 === 日租趋势月 && Array.isArray(月流水))
    ? 月流水
    : await api(`/api/daily?month=${记录月}`, reqOpt).catch(e => { if (e && e.name === 'AbortError') throw e; return []; });
  if (ctx && !ctx.有效()) return;
  渲染入住记录卡(日租记录日期 || d.今日, d.今日, 月表);
  渲染日租本月趋势(日租趋势月, d.今日, Array.isArray(月流水) ? 月流水 : []);
}
function 渲染入住记录卡(查询日, 今日, 月流水) {
  const 卡 = document.getElementById('日租入住记录卡');
  if (!卡) return;
  const 列表 = (月流水 || []).filter(x => x.日期 === 查询日);
  const 当日收入 = 列表.reduce((s, x) => s + (Number(x.金额) || 0), 0);
  const 是今天 = 查询日 === 今日;
  const 昨天 = 日租加天(今日, -1);
  const 可删 = 启用删除 && (typeof 月份锁定 !== 'function' || !月份锁定(查询日));
  卡.innerHTML = `
    <div class="工具栏" style="flex-wrap:wrap;gap:10px">
      <h2 style="margin:0">${是今天 ? '今日入住记录' : '入住记录'}</h2>
      <div class="日期微调">
        <button type="button" onclick="步进入住记录日(-1)" title="前一天">‹</button>
        <span class="日期微调字"><span>${中文日期(查询日)}</span><input type="date" value="${查询日}" onchange="切入住记录日(this.value)"></span>
        <button type="button" onclick="步进入住记录日(1)" title="后一天">›</button>
      </div>
      ${查询日 !== 昨天 ? `<button type="button" class="淡操作链" onclick="切入住记录日('${昨天}')">昨天</button>` : ''}
      ${!是今天 ? `<button type="button" class="淡操作链" onclick="切入住记录日('${今日}')">回今天</button>` : ''}
      <span style="color:var(--次文字);font-size:14px;flex:1">合计 ${金额HTML(当日收入)}</span>
      ${删除模式开关HTML()}
    </div>
    <p style="color:var(--次文字);font-size:13px;margin-bottom:12px">按<b>营业日</b>统计：早上 6 点换日，${短日期(查询日)} 6:00 到次日 5:59 记的都算这一天。</p>
    <div class="表格容器"><table>
      <tr><th>房号</th><th>客人</th><th>晚数</th><th class="数字">金额</th>${可删 ? '<th class="操作列"></th>' : ''}</tr>
      ${列表.map(x => `<tr>
        <td><b>${转义(x.房号 || '—')}</b></td>
        <td>${转义(x.客人 || '—')}</td>
        <td>${x.入住天数} 晚</td>
        <td class="数字">¥${数字(x.金额)}</td>
        ${可删 ? `<td class="操作列">${行删钮HTML(`删除入住记录(${x.id},'${转义(x.房号 || '')}',${x.金额})`)}</td>` : ''}
      </tr>`).join('')}
      ${列表.length ? '' : `<tr><td colspan="${可删?5:4}" class="空">${是今天 ? '今天还没有入住记录' : `${短日期(查询日)} 没有入住记录`}</td></tr>`}
    </table></div>`;
}
window.切入住记录日 = async function(目标日) {
  if (!目标日) return;
  const 今日 = (房态数据 && 房态数据.今日) || 营业日();
  日租记录日期 = (目标日 === 今日) ? '' : 目标日;
  写状态('日租记录日期', 日租记录日期);
  const 月表 = await api(`/api/daily?month=${目标日.slice(0, 7)}`).catch(() => []);
  渲染入住记录卡(目标日, 今日, Array.isArray(月表) ? 月表 : []);
};
window.步进入住记录日 = function(偏移) {
  const 今日 = (房态数据 && 房态数据.今日) || 营业日();
  const 当前 = 日租记录日期 || 今日;
  切入住记录日(日租加天(当前, 偏移));
};
window.切日租视图 = function(视图) {
  日租页视图 = 视图;
  写状态('日租页视图', 日租页视图);
  渲染();
};
const 农历日名 = ['', '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
const 周名 = ['日', '一', '二', '三', '四', '五', '六'];
let _农历格式化 = null;
function 农历节日(日期, 农月, 农日) {
  const md = String(日期 || '').slice(5);
  if (md === '01-01') return '元旦';
  if (md === '05-01') return '劳动节';
  if (md === '10-01') return '国庆';
  if (md === '04-05') return '清明';
  if (农月 === '正月' && 农日 === '初一') return '春节';
  if (农月 === '正月' && 农日 === '十五') return '元宵';
  if (农月 === '五月' && 农日 === '初五') return '端午';
  if (农月 === '七月' && 农日 === '初七') return '七夕';
  if (农月 === '八月' && 农日 === '十五') return '中秋';
  if (农月 === '九月' && 农日 === '初九') return '重阳';
  if (农月 === '腊月' && (农日 === '廿九' || 农日 === '三十')) {
    const 次日 = 日租加天(日期, 1);
    const 次农 = 农历信息Raw(次日);
    if (次农.月 === '正月' && 次农.日 === '初一') return '除夕';
  }
  return '';
}
function 农历信息Raw(日期) {
  try {
    if (!_农历格式化) _农历格式化 = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'short', day: 'numeric' });
    const dt = new Date(日期 + 'T12:00:00');
    if (isNaN(dt)) return { 月: '', 日: '', 周: '' };
    const 周 = '周' + 周名[dt.getDay()];
    const str = _农历格式化.format(dt);
    const m = str.match(/^(.*?)(\d+)日?$/);
    if (!m) return { 月: '', 日: str, 周 };
    const 月 = m[1];
    const dNum = Number(m[2]);
    return { 月, 日: 农历日名[dNum] || String(dNum), 周 };
  } catch (e) {
    return { 月: '', 日: '', 周: '' };
  }
}
function 农历信息(日期) {
  const r = 农历信息Raw(日期);
  const 节 = 农历节日(日期, r.月, r.日);
  const 短标 = 节 || (r.日 === '初一' ? r.月 : r.日);
  return { 月: r.月, 日: r.日, 节, 短标, 全称: `${r.月}${r.日}`, 周: r.周 };
}

function 计算热力视口几何(偏移, 总列数 = 时间线总列数()) {
  const 视起 = Math.max(0, 偏移 + 热力回看天数);
  const 视止 = Math.min(热力总天数, 偏移 + 总列数 + 热力回看天数);
  const 可见格 = 视止 - 视起;
  if (可见格 <= 0) return { 可见: false, 左: '0px', 宽: '0px' };
  const 隙总 = `${热力总天数 - 1} * var(--热力隙, 2px)`;
  return {
    可见: true,
    左: `calc(${视起} * (100% - ${隙总}) / ${热力总天数} + ${视起} * var(--热力隙, 2px))`,
    宽: `calc(${可见格} * (100% - ${隙总}) / ${热力总天数} + ${可见格 - 1} * var(--热力隙, 2px))`
  };
}

function 更新热力视口UI(d, 无动画 = false) {
  const 视口 = document.getElementById('热力视口');
  const 范围 = document.getElementById('热力范围');
  const cols = 时间线总列数();
  const 几何 = 计算热力视口几何(时间线起点偏移, cols);
  if (视口) {
    视口.style.transition = 无动画 ? 'none' : '';
    if (几何.可见) {
      视口.style.opacity = '';
      视口.style.left = 几何.左;
      视口.style.width = 几何.宽;
    } else {
      视口.style.opacity = '0';
    }
  }
  if (范围 && d) {
    const 今日 = d.今日 || 营业日();
    const 起 = 日租加天(今日, 时间线起点偏移);
    const 止 = 日租加天(今日, 时间线起点偏移 + cols - 1);
    const 更早 = (时间线起点偏移 + cols <= -热力回看天数) ? '（更早历史）' : '';
    范围.textContent = `当前窗口 ${起.slice(5).replace('-', '/')} – ${止.slice(5).replace('-', '/')}${更早}`;
  }
}

window.切时间线偏移 = function(新偏移, 仅滑窗 = false) {
  const cols = 时间线总列数();
  const 下限 = -最大回看天数;
  const 上限 = Math.max(下限, 未来总天数 - cols);
  const 目标 = Math.max(下限, Math.min(上限, Number(新偏移)));
  if (目标 === 时间线起点偏移 && 仅滑窗) return;
  时间线起点偏移 = 目标;
  if (!房态数据) return;
  更新热力视口UI(房态数据, 仅滑窗);
  if (仅滑窗) {
    if (!window._时间线raf) {
      window._时间线raf = requestAnimationFrame(() => {
        window._时间线raf = 0;
        const 板区 = document.getElementById('时间线主卡');
        if (板区) { 板区.outerHTML = 渲染时间线卡片HTML(房态数据); 绑定日历面板交互(房态数据); }
      });
    }
  } else {
    const 板区 = document.getElementById('时间线主卡');
    if (板区) { 板区.outerHTML = 渲染时间线卡片HTML(房态数据); 绑定日历面板交互(房态数据); }
  }
};
window.切时间线窗宽 = function(新未来天) {
  时间线未来天数 = [7, 14, 30].includes(新未来天) ? 新未来天 : 14;
  写状态('时间线窗宽', 时间线未来天数);
  时间线起点偏移 = 默认时间线起点(); // 右上角表示从今天起的未来天数，左侧恒默认保留 3 天
  if (!房态数据) return;
  更新热力视口UI(房态数据, false);
  const 板区 = document.getElementById('时间线主卡');
  if (板区) { 板区.outerHTML = 渲染时间线卡片HTML(房态数据); 绑定日历面板交互(房态数据); }
};
window.切日租趋势月 = async function(新月) {
  if (!新月) return;
  日租趋势月 = 新月;
  const 月流水 = await api(`/api/daily?month=${日租趋势月}`).catch(() => []);
  const 今日 = (房态数据 && 房态数据.今日) || 营业日();
  渲染日租本月趋势(日租趋势月, 今日, Array.isArray(月流水) ? 月流水 : []);
};
function 渲染日租本月趋势(月份, 今日日期, 月流水) {
  const 区 = document.getElementById('日租趋势区');
  if (!区) return;
  const [y, m] = 月份.split('-').map(Number);
  const 月末日 = new Date(y, m, 0).getDate();
  const 是当月 = !!(今日日期 && 今日日期.startsWith(月份));
  const 截止日 = 是当月 ? Math.min(月末日, Number(今日日期.slice(8, 10)) || 月末日) : 月末日;
  const 按日额 = new Map(), 按日单 = new Map();
  for (const x of 月流水) {
    const dt = String(x.日期 || '').slice(0, 10);
    按日额.set(dt, (按日额.get(dt) || 0) + (Number(x.金额) || 0));
    按日单.set(dt, (按日单.get(dt) || 0) + 1);
  }
  const 标签列表 = [], 金额序列 = [], 单数序列 = [];
  let 月累计 = 0;
  for (let day = 1; day <= 截止日; day++) {
    const dt = `${月份}-${String(day).padStart(2, '0')}`;
    const 额 = 按日额.get(dt) || 0;
    月累计 += 额;
    标签列表.push(`${m}-${String(day).padStart(2, '0')}`);
    金额序列.push(额);
    单数序列.push(按日单.get(dt) || 0);
  }
  const 日均 = 截止日 > 0 ? Math.round(月累计 / 截止日) : 0;
  const 开关HTML = `<div class="日期微调">
    <button type="button" onclick="切日租趋势月(加月('${月份}',-1))" title="上月">‹</button>
    <span class="日期微调字">${中文年月(月份)}<input type="month" value="${月份}" onchange="切日租趋势月(this.value)"></span>
    <button type="button" onclick="切日租趋势月(加月('${月份}',1))" title="下月">›</button>
  </div>`;
  绘制趋势图(区, {
    标题: `日租趋势（${m}月1日 – ${m}月${截止日}日）`,
    副标题: `累计 ¥${千分位(月累计)} · 日均 ¥${千分位(日均)}`,
    开关HTML,
    标签列表,
    序列们: [{ 名称: '日租收入', 颜色: '#6B5EA8', 数据: 金额序列 }],
    浮窗后缀: idx => `${单数序列[idx]} 笔`,
  });
}
// 一间房一张卡：颜色=状态，在住的把客人信息直接印在卡上
function 房态卡(r) {
  const 状态类 = r.状态 === '在住' ? '在住' : (r.状态 === '脏房' ? '脏房' : '空闲');
  let 正文 = '';
  if (r.状态 === '在住') {
    const 钟点 = r.房型 === '钟点';
    const 期 = 钟点
      ? (r.剩余分钟 != null && r.剩余分钟 <= 0 ? `<span class="房态行 警">已到点</span>` : `<span class="房态行${r.剩余分钟 != null && r.剩余分钟 <= 30 ? ' 警' : ''}">${时刻到点(r.预计退房)}到点</span>`)
      : (r.已超期 ? `<span class="房态行 警">已超期</span>` : (r.今日到期 ? `<span class="房态行 警">今天到期</span>` : `<span class="房态行">${短日期(r.到期日)}到期</span>`));
    const 人数 = (r.客人们 || []).length;
    正文 = `
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:6px">
        <div class="房态客人">${转义(r.客人 || '在住')}${人数 > 1 ? `<span class="房态人数">${人数}人</span>` : ''}</div>
        <div class="房态钱" style="margin:0">${金额HTML(r.金额)}</div>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
        <span class="房态行">${短日期(r.入住日)} · ${钟点 ? `${r.时长小时}h` : `${r.天数}天`}</span>
        ${期}
      </div>`;
  } else if (r.状态 === '脏房') {
    正文 = `<div class="房态行">${r.退房时间 ? `${转义(时刻(r.退房时间))} 退房` : '待清洁'}</div>`;
  } else {
    const 今订 = 找房间今日预订(r.房号);
    if (今订) {
      正文 = `
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:6px">
          <div class="房态客人">${转义(今订.客户 || '预订')}</div>
          <div class="房态钱" style="margin:0">${金额HTML(今订.金额)}</div>
        </div>
        <div class="房态行" style="color:${今订.状态 === 'pending' ? 'var(--warn-text)' : 'var(--ok-text)'}">今日${今订.状态 === 'pending' ? '待确认' : ''}预订 · ${转义(今订.渠道 || '电话')}</div>`;
    } else {
      const 未来订 = 有效预订列表().filter(b => b.房号 === r.房号).sort((a, b) => a.入住日.localeCompare(b.入住日))[0];
      if (未来订) {
        正文 = `<div class="房态行" style="color:${未来订.状态 === 'pending' ? 'var(--warn-text)' : 'var(--ok-text)'}">有${未来订.状态 === 'pending' ? '待确认' : ''}预订 ${未来订.入住日.slice(5)}</div>`;
      } else {
        正文 = `<div class="房态行 淡">${r.清洁时间 ? `${转义(时刻(r.清洁时间))} 净房` : '&nbsp;'}</div>`;
      }
    }
  }
  return `<button class="房态卡 ${状态类}" data-room="${转义(r.房号)}" onclick="点房间(this.dataset.room)">
    <div class="房态卡头"><b>${转义(r.房号)}</b><span class="房态签 ${状态类}">${r.状态}</span></div>
    <div class="房态卡身">${正文}</div>
  </button>`;
}
// ISO 时间戳 → "8月26日 14:30"（房态记的是 new Date().toISOString()）。按北京时间读
function 时刻(iso) {
  if (!iso) return '';
  const t = new Date(iso);
  if (isNaN(t)) return '';
  const b = 北京(t);
  return `${b.getUTCMonth() + 1}月${b.getUTCDate()}日 ${北京时分(t)}`;
}
function 找房态(房号) { return (房态数据 && 房态数据.房间.find(r => r.房号 === 房号)) || null; }
function 找房间今日预订(房号) {
  const 今日 = (房态数据 && 房态数据.今日) || 营业日();
  const 候选 = 有效预订列表().filter(b => b.房号 === 房号 && b.入住日 <= 今日 && b.离店日 > 今日);
  if (!候选.length) return null;
  候选.sort((a, b) => {
    const pa = a.状态 === 'confirmed' ? 0 : 1;
    const pb = b.状态 === 'confirmed' ? 0 : 1;
    return pa - pb || String(a.入住日 || '').localeCompare(String(b.入住日 || ''));
  });
  return 候选[0];
}
window.切换空白入住 = function(房号) {
  const r = 找房态(房号);
  if (r) 打开入住模态(r, null);
};
window.切换引用预订 = function(房号, bid) {
  const r = 找房态(房号);
  const b = (预订缓存.列表 || []).find(x => x.id === Number(bid));
  if (r) 打开入住模态(r, b || null);
};
// 钟点房到点时刻，只要时分："18:30"（北京时间）
function 时刻到点(iso) {
  if (!iso) return '';
  const t = new Date(iso);
  return isNaN(t) ? '' : 北京时分(t);
}

// 点房间：按当前状态给不同的弹窗
window.点房间 = function(房号) {
  const r = 找房态(房号);
  if (!r) { 提示('房间信息已过期，正在刷新'); 渲染(); return; }
  if (r.状态 === '在住') 打开在住详情(r);
  else if (r.状态 === '脏房') 打开脏房详情(r);
  else 打开入住模态(r, 找房间今日预订(r.房号));
};
function 打开入住模态(r, 预订 = null) {
  const 预订id = 预订 ? 预订.id : 0;
  const 天数 = 预订 ? Math.max(1, 晚数差(预订.入住日, 预订.离店日)) : 1;
  const 金额 = 预订 ? 预订.金额 : '';
  const 入住日 = 预订 ? (预订.入住日 >= 营业日() ? 预订.入住日 : 营业日()) : 营业日();
  const 订平台 = 预订 ? String(预订.渠道 || '').trim() : '';
  const 订额 = 预订 ? (Number(预订.金额) || Number(预订.定金) || 0) : 0;
  const 订标 = 预订 ? (订额 > 0 ? `${订平台 ? `${订平台}预订` : '预订'} ¥${数字(订额)}` : (订平台 ? `${订平台}预订` : '')) : '';
  const 备注 = 预订 ? [订标, 预订.备注].filter(Boolean).join('；') : '';
  const 预设客人们 = 预订 && Array.isArray(预订.客人们) && 预订.客人们.length
    ? 预订.客人们
    : (预订 ? [{ 姓名: 预订.客户, 电话: 预订.电话, 身份证: 预订.身份证 }] : []);
  const 今日可引 = !预订 ? 找房间今日预订(r.房号) : null;
  const 引用条HTML = 预订
    ? `<div class="预订引用条">
        <span>已引用预订：<b>${转义(预订.客户 || '预订')}</b> · ${转义(订平台 || '电话')} · ${转义(String(预订.入住日 || '').slice(5))} → ${转义(String(预订.离店日 || '').slice(5))} · ¥${数字(订额)}${预订.状态 === 'pending' ? '（待确认）' : ''}</span>
        <button type="button" class="文字链" data-room="${转义(r.房号)}" onclick="切换空白入住(this.dataset.room)">改按散客入住</button>
      </div>`
    : (今日可引
      ? `<div class="预订引用条 淡">
          <span>该房今日有预订：<b>${转义(今日可引.客户 || '预订')}</b> · ${转义(今日可引.渠道 || '电话')} · ¥${数字(Number(今日可引.金额) || Number(今日可引.定金) || 0)}${今日可引.状态 === 'pending' ? '（待确认）' : ''}</span>
          <button type="button" class="文字链 主" data-room="${转义(r.房号)}" data-bid="${今日可引.id}" onclick="切换引用预订(this.dataset.room, Number(this.dataset.bid))">引用该预订</button>
        </div>`
      : '');
  打开模态(`<div class="模态头">
      <h2>${预订 ? `预订转入住 —— ${转义(r.房号)}` : `办理入住 —— ${转义(r.房号)}`}</h2>
      <button type="button" class="btn 小" onclick="请求关闭模态()">关闭</button>
    </div>
    ${引用条HTML}
    <div class="房型区">
      <div class="房型选">
        <button class="房型卡 选中" data-房型="全天" onclick="选住房型('全天')">
          <span class="房型图"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/></svg></span><span class="房型名">全日房</span>
        </button>
        <button class="房型卡" data-房型="钟点" onclick="选住房型('钟点')">
          <span class="房型图"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg></span><span class="房型名">钟点房</span>
        </button>
      </div>
      <div class="字段" id="住时长区" style="display:none"><label>钟点时长（小时）</label><input id="住时长" type="number" min="0.5" step="0.5" value="3" style="width:130px"></div>
    </div>
    <div id="客人区">${
      预设客人们.length
        ? 预设客人们.map((g, i) => 客人行HTML(i === 0, g)).join('')
        : 客人行HTML(true, null)
    }</div>
    <div id="入住熟客历史区"></div>
    <div class="行三" style="margin-top:10px">
      <div class="字段"><label>入住日期</label><input id="住日期" type="date" value="${入住日}"></div>
      <div class="字段"><label>入住天数 *</label><input id="住天数" type="number" min="1" value="${天数}"></div>
      <div class="字段"><label>金额 *</label><input id="住金额" type="number" min="0" value="${金额}" placeholder="总房费"></div>
    </div>
    <div class="字段" style="margin-top:10px">
      <label>来源 / 平台</label>
      <div class="渠道组" id="住渠道组">
        ${[
          { 值: '', 标: '非平台 / 到店' },
          { 值: '微信', 标: '微信' },
          { 值: '美团', 标: '美团' },
          { 值: '携程', 标: '携程' },
          { 值: '电话', 标: '电话' }
        ].map(o => `<button type="button" class="渠道钮" data-channel="${o.值}" aria-pressed="${(预订 && ['微信', '美团', '携程', '电话'].includes(订平台) ? 订平台 : '') === o.值}" onclick="选入住渠道(this)">${o.标}</button>`).join('')}
      </div>
    </div>
    <div class="字段" style="margin-top:10px"><label>备注信息</label><input id="住备注" value="${转义(备注)}" placeholder="选填"></div>
    <div style="margin-top:16px;display:flex;justify-content:flex-end">
      <div class="分段操作栏">
        <button type="button" class="分段钮 绿" onclick="办入住('${转义(r.房号)}',${预订id})">确认入住</button>
      </div>
    </div>`);
  if (预设客人们.length) 刷新入住熟客历史();
}
// 一位客人一行：姓名 / 电话 / 身份证。第一行末尾是「+」加人，后续行是「−」删掉这行
function 客人行HTML(首行, 预设 = null) {
  return `<div class="客人行">
    <div class="字段"><label>姓名</label><input class="客名" value="${转义(预设?.姓名 || '')}" placeholder="姓名" onchange="带出客人行(this)"></div>
    <div class="字段"><label>电话</label><input class="客话" value="${转义(预设?.电话 || '')}" placeholder="电话"></div>
    <div class="字段"><label>身份证</label><input class="客证" value="${转义(预设?.身份证 || '')}" placeholder="身份证"></div>
    ${首行
      ? `<button class="btn 客人加减" onclick="加客人行()" title="再登记一位客人">+</button>`
      : `<button class="btn 次 客人加减" onclick="this.closest('.客人行').remove()" title="删掉这一位">−</button>`}
  </div>`;
}
window.加客人行 = function() {
  const 区 = document.getElementById('客人区');
  if (!区) return;
  区.insertAdjacentHTML('beforeend', 客人行HTML(false));
  const 行们 = 区.querySelectorAll('.客人行');
  行们[行们.length - 1].querySelector('.客名').focus();
};
window.选入住渠道 = function(btn) {
  document.querySelectorAll('#住渠道组 .渠道钮').forEach(x => x.setAttribute('aria-pressed', 'false'));
  btn.setAttribute('aria-pressed', 'true');
};
window.选住房型 = function(房型) {
  const 钟点 = 房型 === '钟点';
  document.querySelectorAll('.房型卡').forEach(b => b.classList.toggle('选中', b.dataset.房型 === 房型));
  document.getElementById('住时长区').style.display = 钟点 ? '' : 'none';
  const 天数框 = document.getElementById('住天数');
  天数框.disabled = 钟点;                       // 钟点房按小时算，天数没意义
  天数框.value = 钟点 ? 1 : (天数框.value || 1);
  // 钟点房带出默认价（可在「设置 → 参数 → 钟点房变量」改）。只在金额空着时填，不覆盖手输的数；切回全日房时再把自动填的那笔清掉
  const 金额框 = document.getElementById('住金额');
  if (钟点) {
    if (!金额框.value.trim()) { 金额框.value = Number(全局.settings.钟点房默认价) || 60; 金额框.dataset.自动 = '1'; }
  } else if (金额框.dataset.自动 === '1') {
    金额框.value = ''; delete 金额框.dataset.自动;
  }
};
// 行内版的「按姓名带出档案」：从同一行里找电话和身份证框。
// 备注是整单一个框，只让**第一位**客人带出来，免得后面几行互相覆盖
window.带出客人行 = async function(名框) {
  const 行 = 名框.closest('.客人行');
  if (!行) return;
  const 区 = document.getElementById('客人区');
  const 首行 = 区 && 区.querySelector('.客人行') === 行;
  await 带出客人到(名框, 行.querySelector('.客证'), 行.querySelector('.客话'), 首行 ? document.getElementById('住备注') : null);
  刷新入住熟客历史();
};
function 收集客人们() {
  return [...document.querySelectorAll('#客人区 .客人行')].map(行 => {
    const 名框 = 行.querySelector('.客名');
    return {
      姓名: 名框.value.trim(),
      电话: 行.querySelector('.客话').value.trim(),
      身份证: 行.querySelector('.客证').value.trim(),
      // 从档案带出来的才有：后端按它覆盖原条目，而不是新增一条
      档案id: 名框.dataset.档案id ? Number(名框.dataset.档案id) : null
    };
  }).filter(x => x.姓名 || x.电话 || x.身份证);
}
function 打开在住详情(r) {
  在住编辑中 = false;
  const 行 = (标, 值) => `<div class="详情项"><span>${标}</span><b>${转义(值 == null || 值 === '' ? '—' : String(值))}</b></div>`;
  const 钟点 = r.房型 === '钟点';
  const 客人们 = (r.客人们 && r.客人们.length) ? r.客人们 : [{ 姓名: r.客人, 电话: r.电话, 身份证: r.身份证 }];
  const 单价 = 钟点 ? 0 : Math.round((Number(r.金额) || 0) / Math.max(1, Number(r.天数) || 1));
  const 客人行们 = 客人们.map(g => `<div class="客人行">
      <div class="字段"><label>姓名</label><input class="客名" value="${转义(g.姓名 || '')}" disabled></div>
      <div class="字段"><label>电话</label><input class="客话" value="${转义(g.电话 || '')}" disabled></div>
      <div class="字段"><label>身份证</label><input class="客证" value="${转义(g.身份证 || '')}" disabled></div>
    </div>`).join('');
  打开模态(`<div class="模态头">
      <h2>${转义(r.房号)} —— 在住中${钟点 ? '（钟点房）' : ''}</h2>
      <button type="button" class="btn 小" onclick="请求关闭模态()">关闭</button>
    </div>
    <div id="编辑区">
      ${客人行们}
      <div class="详情格三" style="margin-top:12px">
        ${行('入住日', r.入住日)}
        ${钟点 ? 行('到点时刻', 时刻(r.预计退房)) : 行('到期日', r.到期日)}
        ${行('办理时间', 时刻(r.入住时间))}
      </div>
      <div class="表单 两列" style="margin-top:12px">
        ${钟点
          ? `<div class="字段"><label>时长（小时）</label><input id="续时长" type="number" min="0.5" step="0.5" value="${r.时长小时 || 3}" disabled></div>`
          : `<div class="字段"><label>入住天数</label><input id="续天数" type="number" min="1" value="${r.天数 || 1}" disabled></div>`}
        <div class="字段"><label>金额（累计）</label><input id="续金额" type="number" min="0" value="${r.金额}" disabled></div>
        <div class="字段"><label>备注</label><input id="续备注" value="${转义(r.备注 || '')}" disabled></div>
        <div class="字段"><label>来源 / 平台</label><select id="续渠道" disabled>${(() => {
          const 原渠 = 推断住宿渠道(r.房号, r.入住日, r.客人, r.备注, { 渠道: r.渠道, 预订id: r.预订id, 金额: r.金额, 是钟点: 钟点 });
          const 当前渠 = ['微信', '美团', '携程', '电话'].includes(原渠) ? 原渠 : '';
          return [
            { 值: '', 标: '非平台 / 到店' },
            { 值: '微信', 标: '微信' },
            { 值: '美团', 标: '美团' },
            { 值: '携程', 标: '携程' },
            { 值: '电话', 标: '电话' }
          ].map(o => `<option value="${o.值}"${当前渠 === o.值 ? ' selected' : ''}>${o.标}</option>`).join('');
        })()}</select></div>
      </div>
      <p style="color:var(--次文字);font-size:13px;margin-top:8px">默认只读，点「修改」解锁后可改客人、备注、${钟点 ? '时长' : '入住天数'}和金额，改完点「保存」生效；改成 <b>0 元会撤掉账单</b>，从 0 改成正数会补记一条。${r.日租id == null ? '（当前 0 元未入账）' : ''}</p>
    </div>
    <div id="在住熟客历史区"></div>
    ${r.已超期 ? '<p style="color:var(--红);font-size:13px;margin-top:10px">已超过到期日，点「续住」加天数。</p>' : ''}
    ${钟点 && r.剩余分钟 != null && r.剩余分钟 <= 0 ? '<p style="color:var(--红);font-size:13px;margin-top:10px">⏰ 已到点，刷新后会自动转成脏房；要延时请点「续住」。</p>' : ''}
    <div id="续住区" style="display:none;margin-top:16px;padding:12px;border:1px solid var(--主色);border-radius:8px;background:var(--灰)">
      <div style="font-weight:600;margin-bottom:8px">续住${钟点 ? '（延时）' : ''}</div>
      <div class="表单 两列">
        ${钟点
          ? `<div class="字段"><label>延时后总时长（小时）</label><input id="续住时长" type="number" min="0.5" step="0.5" value="${r.时长小时 || 3}"></div>`
          : `<div class="字段"><label>续住天数</label><input id="续住天数" type="number" min="1" value="1"></div>`}
        <div class="字段"><label>${钟点 ? '金额' : '本次缴纳金额'}</label><input id="续住金额" type="number" min="0" value="${钟点 ? (Number(r.金额) || 0) : 单价}"></div>
      </div>
      <p style="color:var(--次文字);font-size:13px;margin-top:8px">${钟点 ? '改成延时后的总时长和金额，点右下角「保存」按新时长重算到点时间。' : '只填<b>本次</b>续住的天数和钱，点右下角「保存」自动累加到上面的累计值。'}</p>
    </div>
    <div style="margin-top:16px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
      <button type="button" class="文字链 危" onclick="撤销入住('${转义(r.房号)}')">撤销入住</button>
      <div class="分段操作栏" style="margin-left:auto">
        <button type="button" class="分段钮 紫" id="续住钮" onclick="切换续住区()">续住</button>
        <button type="button" class="分段钮 红" onclick="房间退房('${转义(r.房号)}')">退房</button>
        <button type="button" class="分段钮 黄" id="修改钮" onclick="切换编辑()">修改</button>
        <button type="button" class="分段钮 绿" id="保存钮" onclick="保存在住('${转义(r.房号)}')" disabled>保存</button>
      </div>
    </div>`);
  加载熟客历史区块('在住熟客历史区', 客人们, { 当前日租id: r.日租id });
}
function 同步在住保存钮() {
  const 续住开 = document.getElementById('续住区')?.style.display !== 'none';
  const 可保存 = 在住编辑中 || 续住开;
  const 保存钮 = document.getElementById('保存钮');
  if (保存钮) {
    保存钮.disabled = !可保存;
    保存钮.classList.toggle('激活', 可保存);
  }
}
// 点「修改」：解锁/锁定可编辑字段（默认只读锁定，改完点「保存」才生效）
let 在住编辑中 = false;
window.切换编辑 = function() {
  在住编辑中 = !在住编辑中;
  if (在住编辑中) {
    const 续区 = document.getElementById('续住区');
    if (续区) 续区.style.display = 'none';
    document.getElementById('续住钮')?.classList.remove('激活');
  }
  const 区 = document.getElementById('编辑区');
  if (区) 区.querySelectorAll('input, select').forEach(el => { el.disabled = !在住编辑中; });
  const 修改钮 = document.getElementById('修改钮');
  if (修改钮) {
    修改钮.textContent = 在住编辑中 ? '锁定' : '修改';
    修改钮.classList.toggle('激活', 在住编辑中);
  }
  同步在住保存钮();
};
// 点「续住」：展开/收起续住区（不点不显示）。展开后直接点右下角「保存」提交续住
window.切换续住区 = function() {
  const 区 = document.getElementById('续住区');
  if (!区) return;
  const 显示 = 区.style.display === 'none';
  if (显示 && 在住编辑中) 切换编辑();
  区.style.display = 显示 ? '' : 'none';
  document.getElementById('续住钮')?.classList.toggle('激活', 显示);
  同步在住保存钮();
  if (显示) {
    const 框 = document.getElementById('续住天数') || document.getElementById('续住时长');
    框 && 框.focus();
  }
};
function 打开脏房详情(r) {
  打开模态(`<div class="模态头">
      <h2>${转义(r.房号)} —— 脏房待清洁</h2>
      <button type="button" class="btn 小" onclick="请求关闭模态()">关闭</button>
    </div>
    <p style="color:var(--次文字);font-size:14px">${r.客人 ? '上一位客人：<b style="color:var(--文字)">' + 转义(r.客人) + '</b>　' : ''}退房时间：<b style="color:var(--文字)">${转义(时刻(r.退房时间) || '—')}</b></p>
    <p style="color:var(--次文字);font-size:13px;margin-top:10px">确认清洁后房间恢复「可用」，并留一条清洁记录。</p>
    <div style="margin-top:16px">
      <div class="分段操作栏">
        <button type="button" class="分段钮 绿" onclick="确认清洁('${转义(r.房号)}')">确认清洁</button>
      </div>
    </div>`);
}
window.办入住 = async function(房号, 预订id = 0) {
  const 房型 = document.querySelector('.房型卡.选中')?.dataset.房型 || '全天';
  const 钟点 = 房型 === '钟点';
  const 时长小时 = 钟点 ? Number(document.getElementById('住时长').value) || 0 : 0;
  const 天数 = 钟点 ? 1 : (Number(document.getElementById('住天数').value) || 0);
  const 金额值 = document.getElementById('住金额').value;
  if (钟点 && 时长小时 < 0.5) { 提示('钟点时长至少 0.5 小时'); return; }
  if (!钟点 && 天数 < 1) { 提示('入住天数要填 1 以上'); return; }
  if (金额值 === '') { 提示('请填金额'); return; }
  const 金额 = Number(金额值);
  if (!(金额 >= 0)) { 提示('金额不对'); return; }
  const 客人们 = 收集客人们();
  for (const 客 of 客人们) {
    const 话 = 校验手机号(客.电话);
    if (!话.有效) { 提示(`${客.姓名 || '客人'} 的手机号${话.原因}`); return; }
    const 证 = 校验身份证(客.身份证);
    if (!证.有效) { 提示(`${客.姓名 || '客人'} 的身份证${证.原因}`); return; }
  }
  const 名字 = 客人们.map(x => x.姓名).filter(Boolean).join('、');
  const 渠道 = document.querySelector('#住渠道组 .渠道钮[aria-pressed="true"]')?.dataset.channel || '';
  const 时长文 = 钟点 ? `钟点房 ${时长小时} 小时` : `${天数} 天`;
  if (!await 询问确认('确认办理入住？',
    `${转义(房号)}　${转义(名字 || '未留姓名')}${客人们.length > 1 ? `（${客人们.length} 人）` : ''}${渠道 ? ` · ${转义(渠道)}` : ''}<br>${时长文}　¥${数字(金额)}${金额 > 0 ? '' : '（0 元只占房、不入账）'}`)) return;
  const r = await api('/api/roomstatus/checkin', { method: 'POST', body: {
    房号, 客人们, 入住日: document.getElementById('住日期').value,
    天数, 金额, 房型, 时长小时, 渠道,
    备注: document.getElementById('住备注').value.trim(),
    预订id: 预订id || undefined
  } });
  if (r.错误) { 提示(r.错误); return; }
  if (预订id) 日租页视图 = '状态';
  提示(`${房号} 已入住`); 关闭模态(); 渲染();
};
// 保存：续住区展开时走续住提交，否则保存「修改」解锁后的编辑字段
window.保存在住 = async function(房号) {
  const 续住区 = document.getElementById('续住区');
  if (续住区 && 续住区.style.display !== 'none') return window.提交续住(房号);
  const 时长框 = document.getElementById('续时长');
  const 钟点 = !!时长框;
  const 时长小时 = 钟点 ? Number(时长框.value) || 0 : 0;
  const 天数 = 钟点 ? 1 : (Number(document.getElementById('续天数').value) || 0);
  const 金额值 = document.getElementById('续金额').value;
  if (钟点 && 时长小时 < 0.5) { 提示('钟点时长至少 0.5 小时'); return; }
  if (!钟点 && 天数 < 1) { 提示('入住天数要填 1 以上'); return; }
  if (金额值 === '') { 提示('请填金额'); return; }
  const 金额 = Number(金额值);
  if (!(金额 >= 0)) { 提示('金额不对'); return; }
  // 收集客人（姓名/电话/身份证），去掉整行全空的
  const 客人们 = [...document.querySelectorAll('#编辑区 .客人行')].map(行 => ({
    姓名: 行.querySelector('.客名').value.trim(),
    电话: 行.querySelector('.客话').value.trim(),
    身份证: 行.querySelector('.客证').value.trim()
  })).filter(x => x.姓名 || x.电话 || x.身份证);
  for (const 客 of 客人们) {
    const 话 = 校验手机号(客.电话);
    if (!话.有效) { 提示(`${客.姓名 || '客人'} 的手机号${话.原因}`); return; }
    const 证 = 校验身份证(客.身份证);
    if (!证.有效) { 提示(`${客.姓名 || '客人'} 的身份证${证.原因}`); return; }
  }
  const 备注 = document.getElementById('续备注').value.trim();
  const 渠道 = document.getElementById('续渠道')?.value ?? '';
  const 名字 = 客人们.map(x => x.姓名).filter(Boolean).join('、');
  if (!await 询问确认('确认保存？',
    `${转义(房号)}　${转义(名字 || '未留姓名')}　改为 ${钟点 ? 时长小时 + ' 小时（从入住时刻起算）' : 天数 + ' 天'}　¥${数字(金额)}<br>对应的日租账单会一起改。`)) return;
  const r = await api('/api/roomstatus/extend', { method: 'POST', body: { 房号, 天数, 金额, 时长小时, 客人们, 备注, 渠道 } });
  if (r.错误) { 提示(r.错误); return; }
  提示(r.提示 || '已保存'); 关闭模态(); 渲染();
};
// 续住：全天房只填本次增量（天数+金额）自动累加；钟点房填延时后的总时长+金额
window.提交续住 = async function(房号) {
  const r = 找房态(房号);
  if (!r) { 提示('房间信息已过期，正在刷新'); 渲染(); return; }
  const 钟点 = r.房型 === '钟点';
  const 金额值 = document.getElementById('续住金额').value;
  if (金额值 === '') { 提示('请填金额'); return; }
  const 金额 = Number(金额值);
  if (!(金额 >= 0)) { 提示('金额不对'); return; }
  if (钟点) {
    const 时长小时 = Number(document.getElementById('续住时长').value) || 0;
    if (时长小时 < 0.5) { 提示('延时时长至少 0.5 小时'); return; }
    if (!await 询问确认('确认延时？', `${转义(房号)}　延时后 ${时长小时} 小时　¥${数字(金额)}<br>对应的日租账单会一起改。`)) return;
    const res = await api('/api/roomstatus/extend', { method: 'POST', body: { 房号, 天数: 1, 金额, 时长小时 } });
    if (res.错误) { 提示(res.错误); return; }
    提示(res.提示 || '已延时'); 关闭模态(); 渲染();
    return;
  }
  const 续住天数 = Number(document.getElementById('续住天数').value) || 0;
  if (续住天数 < 1) { 提示('续住天数要填 1 以上'); return; }
  const 续住金额 = 金额;
  const 天数 = (Number(r.天数) || 0) + 续住天数;
  const 总金额 = (Number(r.金额) || 0) + 续住金额;
  if (!await 询问确认('确认续住？',
    `${转义(房号)}　续住 ${续住天数} 天，本次 ¥${数字(续住金额)}<br>累计后：${天数} 天　共 ¥${数字(总金额)}`)) return;
  const res = await api('/api/roomstatus/extend', { method: 'POST', body: { 房号, 天数, 金额: 总金额 } });
  if (res.错误) { 提示(res.错误); return; }
  提示(res.提示 || '续住成功'); 关闭模态(); 渲染();
};
window.房间退房 = async function(房号) {
  if (!await 询问确认('确认退房？', `${转义(房号)} 转为「脏房」等待清洁。<br>房费已在入住时记账，退房不影响账单。`)) return;
  const r = await api('/api/roomstatus/checkout', { method: 'POST', body: { 房号 } });
  if (r.错误) { 提示(r.错误); return; }
  提示(`${房号} 已退房，待清洁`); 关闭模态(); 渲染();
};
window.撤销入住 = async function(房号) {
  if (!await 询问确认('撤销这次入住？', `录错了才用。<br><b>会删掉入住时记的那条日租账单</b>，${转义(房号)} 退回「可用」。`)) return;
  const r = await api('/api/roomstatus/undo-checkin', { method: 'POST', body: { 房号 } });
  if (r.错误) { 提示(r.错误); return; }
  提示(r.删除账单 ? '已撤销，账单记录同步删除' : '已撤销（未找到对应账单）'); 关闭模态(); 渲染();
};
window.确认清洁 = async function(房号) {
  if (!await 询问确认('确认已清洁？', `${转义(房号)} 恢复「可用」，可以接新客人。`)) return;
  const r = await api('/api/roomstatus/clean', { method: 'POST', body: { 房号 } });
  if (r.错误) { 提示(r.错误); return; }
  提示(`${房号} 已清洁`); 关闭模态(); 渲染();
};
// 删掉一条今日入住记录：账单里那笔一起删，房态若正指着它就退回「可用」
window.删除入住记录 = async function(id, 房号, 金额) {
  if (!await 询问确认('删除这条入住记录？', `${转义(房号 || '未填房号')}　¥${数字(金额)}<br><b>日租账单里的这一笔会一起删掉</b>，这间房如果还挂着这笔生意会退回「可用」。`)) return;
  const r = await api('/api/roomstatus/delete-record', { method: 'POST', body: { id } });
  if (r.错误) { 提示(r.错误); return; }
  提示(r.重置房态 ? `已删除，${r.房号} 退回可用` : '已删除');
  渲染();
};
window.一键全清 = async function() {
  const 脏 = 房态数据 ? 房态数据.概览.脏房 : 0;
  if (!脏) { 提示('当前没有脏房'); return; }
  if (!await 询问确认('全部标记为净房？', `${脏} 间脏房一次性恢复「可用」，每间各留一条清洁记录。`)) return;
  const r = await api('/api/roomstatus/clean-all', { method: 'POST' });
  if (r.错误) { 提示(r.错误); return; }
  提示(`${r.数量} 间已标记为净房`); 渲染();
};

// ============ 日租预订视图 v2（单行摘要 + 60 天热力导航 + 14/30 天拖拽时间线 + 渠道配色 + 预订列表） ============
function 预订渠道色类(渠道) {
  if (渠道 === '微信') return '渠微信';
  if (渠道 === '美团') return '渠美团';
  if (渠道 === '携程') return '渠携程';
  return '渠本地'; // 电话 / 到店
}
function 预订平台归类(渠道) {
  if (渠道 === '微信') return '微信';
  if (渠道 === '美团') return '美团';
  if (渠道 === '携程') return '携程';
  return '电话/到店';
}
function 拆客人名(s) {
  return String(s || '').split(/[、,，/\s]+/).map(x => x.trim()).filter(Boolean);
}
function 匹配已入住预订(房号, 入住日, 客人名, 选项 = {}) {
  const 列表 = 预订缓存.列表 || [];
  if (选项 && 选项.预订id != null) {
    const 精 = 列表.find(b => b && b.id === Number(选项.预订id));
    if (精) return 精;
  }
  const 入日 = String(入住日 || '').slice(0, 10);
  const 同房日 = 列表.filter(b => b && b.状态 === 'checkedin' && b.房号 === 房号 && String(b.入住日 || '').slice(0, 10) === 入日);
  if (!同房日.length) return null;
  const 客名们 = 拆客人名(客人名);
  if (客名们.length) {
    const 名命中 = 同房日.find(b => {
      const 订名们 = [...拆客人名(b.客户), ...(Array.isArray(b.客人们) ? b.客人们.flatMap(g => 拆客人名(g && g.姓名)) : [])];
      return 订名们.some(n => 客名们.includes(n));
    });
    if (名命中) return 名命中;
  }
  if (!选项.是钟点) {
    if (选项.金额 != null) {
      const 额命中 = 同房日.find(b => Math.abs((Number(b.金额) || 0) - Number(选项.金额)) < 0.01);
      if (额命中) return 额命中;
    }
    if (同房日.length === 1) return 同房日[0];
  }
  return null;
}
function 推断住宿渠道(房号, 入住日, 客人名, 备注, 额外 = {}) {
  if (额外 && 额外.渠道) return String(额外.渠道).trim();
  const 订 = 匹配已入住预订(房号, 入住日, 客人名, 额外);
  if (订 && 订.渠道) return String(订.渠道).trim();
  const m = String(备注 || '').match(/(微信|美团|携程|电话|到店)预订/);
  return m ? m[1] : '';
}
function 匹配时间线筛选({ 类型, 渠道 = '', 待确认 = false }) {
  if (!时间线筛选集.size) return true;
  const 平台们 = ['微信', '美团', '携程', '电话/到店'].filter(k => 时间线筛选集.has(k));
  const 状态们 = ['在住', '已退房', '待确认'].filter(k => 时间线筛选集.has(k));
  const 平台通过 = !平台们.length || 平台们.includes(预订平台归类(渠道));
  const 状态通过 = !状态们.length || 状态们.includes(类型) || (待确认 && 状态们.includes('待确认'));
  return 平台通过 && 状态通过;
}
window.切时间线筛选 = function(键) {
  if (!键) 时间线筛选集.clear();
  else if (时间线筛选集.has(键)) 时间线筛选集.delete(键);
  else 时间线筛选集.add(键);
  if (!房态数据) return;
  const 板区 = document.getElementById('时间线主卡');
  if (板区) { 板区.outerHTML = 渲染时间线卡片HTML(房态数据); 绑定日历面板交互(房态数据); }
  const 表卡 = document.getElementById('预订列表卡');
  if (表卡) 表卡.outerHTML = 渲染预订列表卡HTML(房态数据);
};
window.切换熟客历史 = function(按钮) {
  const 卡 = 按钮 && 按钮.closest('.熟客历史卡');
  if (!卡) return;
  const 表 = 卡.querySelector('.熟客记录表');
  if (!表) return;
  const 将展开 = 表.hasAttribute('hidden');
  if (将展开) 表.removeAttribute('hidden');
  else 表.setAttribute('hidden', '');
  按钮.setAttribute('aria-expanded', 将展开 ? 'true' : 'false');
  const 字 = 按钮.querySelector('.熟客展字');
  if (字) 字.textContent = 将展开 ? '收起 ▴' : '查看记录 ▾';
};
function 刷新入住熟客历史() {
  const 区 = document.getElementById('入住熟客历史区');
  if (!区) return;
  const 客人们 = 收集客人们();
  if (!客人们.some(g => g.姓名 || g.身份证)) { 区.innerHTML = ''; return; }
  加载熟客历史区块('入住熟客历史区', 客人们);
}
async function 加载熟客历史区块(容器id, 客人们, 选项 = {}) {
  const 目标 = document.getElementById(容器id);
  if (!目标) return;
  const 当前id = 选项 && 选项.当前日租id != null ? Number(选项.当前日租id) : null;
  const 有效客 = [];
  const 已见 = new Set();
  for (const g of (Array.isArray(客人们) ? 客人们 : [])) {
    const 姓名 = String(g && g.姓名 || '').trim();
    const 身份证 = String(g && g.身份证 || '').trim();
    if (!姓名 && !身份证) continue;
    const k = `${姓名}|${身份证}`;
    if (已见.has(k)) continue;
    已见.add(k);
    有效客.push({ 姓名, 身份证 });
    if (有效客.length >= 4) break;
  }
  if (!有效客.length) { 目标.innerHTML = ''; return; }
  const 查们 = await Promise.all(有效客.map(g => {
    const q = [];
    if (g.姓名) q.push('name=' + encodeURIComponent(g.姓名));
    if (g.身份证) q.push('idCard=' + encodeURIComponent(g.身份证));
    return api('/api/guests/history?' + q.join('&')).catch(() => null);
  }));
  const 现容器 = document.getElementById(容器id);
  if (!现容器) return;
  const 熟客们 = [];
  for (let i = 0; i < 有效客.length; i++) {
    const 响 = 查们[i];
    if (!响 || !Array.isArray(响.记录) || !响.记录.length) continue;
    const 往期数 = 当前id != null ? 响.记录.filter(x => x.id !== 当前id).length : 响.总次数;
    if (往期数 <= 0) continue;
    熟客们.push({ 客: 有效客[i], 响, 往期数 });
  }
  if (!熟客们.length) { 现容器.innerHTML = ''; return; }
  const 显示名 = 熟客们.length > 1 || 有效客.length > 1;
  现容器.innerHTML = 熟客们.map(({ 客, 响, 往期数 }) => {
    const 名标 = 显示名 ? `<b>${转义(客.姓名 || 响.姓名 || '客人')}</b> ` : '';
    const 次文 = 当前id != null ? `历史共 ${响.总次数} 次（往期 ${往期数} 次）` : `曾住 ${响.总次数} 次`;
    const 晚钟 = [
      响.总晚数 > 0 ? `${响.总晚数}晚` : '',
      响.钟点次数 > 0 ? `${响.钟点次数}次钟点` : ''
    ].filter(Boolean).join(' · ');
    const 摘要 = [晚钟, `累计 ¥${数字(响.累计消费)}`, 响.常住房号 ? `常住 ${转义(响.常住房号)}` : ''].filter(Boolean).join(' · ');
    const 行们 = 响.记录.map(rec => {
      const 是本次 = 当前id != null && rec.id != null && Number(rec.id) === 当前id;
      const 房型文 = rec.房型 === '钟点' ? (rec.时长小时 ? `钟点 ${rec.时长小时}h` : '钟点房') : `${rec.天数 || 1}晚`;
      const 标签 = [
        是本次 ? '<span class="小签 本次">本次</span>' : '',
        rec.渠道 ? `<span class="小签">${转义(rec.渠道)}</span>` : '',
        (!是本次 && rec.状态 && rec.状态 !== '已退房') ? `<span class="小签">${转义(rec.状态)}</span>` : ''
      ].filter(Boolean).join('');
      return `<div class="熟客记录行">
        <span class="记日">${转义(String(rec.日期 || '').slice(0, 10))}</span>
        <span class="记房" title="${转义(`${rec.房号} · ${房型文}${rec.备注 ? ' · ' + rec.备注 : ''}`)}"><b>${转义(rec.房号 || '—')}</b> · ${转义(房型文)}</span>
        <span class="记签">${标签}</span>
        <span class="记额">¥${数字(rec.金额)}</span>
      </div>`;
    }).join('');
    return `<div class="熟客历史卡">
      <button type="button" class="熟客历史头" aria-expanded="false" onclick="切换熟客历史(this)">
        <span><span class="熟客标">熟客</span>${名标}${次文}</span>
        <span class="熟客摘要">${摘要}</span>
        <span class="熟客展字">查看记录 ▾</span>
      </button>
      <div class="熟客记录表" hidden>${行们}</div>
    </div>`;
  }).join('');
}

function 房间某日占用(房号, 日期, d) {
  const 有效 = 有效预订列表();
  if (有效.some(b => b.房号 === 房号 && 日期 >= b.入住日 && 日期 < b.离店日)) return true;
  const 态 = (d.房间 || []).find(r => r.房号 === 房号);
  if (态 && 态.状态 === '在住' && 态.入住日) {
    const 离店 = 态.房型 === '钟点' ? 日租加天(态.入住日, 1) : 日租加天(态.入住日, Math.max(1, Number(态.天数) || 1));
    if (日期 >= 态.入住日 && 日期 < 离店) return true;
  }
  return false;
}

function 区间冲突检查(房号, 入住日, 离店日, d) {
  if (!入住日 || !离店日) return false;
  const 有效 = 有效预订列表();
  if (有效.some(b => b.房号 === 房号 && 入住日 < b.离店日 && 离店日 > b.入住日)) return true;
  const 态 = (d.房间 || []).find(r => r.房号 === 房号);
  if (态 && 态.状态 === '在住' && 态.入住日) {
    const 离店 = 态.房型 === '钟点' ? 日租加天(态.入住日, 1) : 日租加天(态.入住日, Math.max(1, Number(态.天数) || 1));
    if (入住日 < 离店 && 离店日 > 态.入住日) return true;
  }
  return false;
}

function 按楼层分日租房(房间列表) {
  const 组 = new Map();
  for (const r of 房间列表) {
    const n = parseInt(r.房号);
    const 层 = r.房号 === '阁楼' ? '阁楼' : (isNaN(n) ? '其他' : `${Math.floor(n / 100)}F`);
    if (!组.has(层)) 组.set(层, []);
    组.get(层).push(r);
  }
  return [...组.entries()].sort((a, b) => (parseInt(a[0]) || 99) - (parseInt(b[0]) || 99));
}

function 提取已退日租列表(d) {
  const 今日 = (d && d.今日) || 营业日();
  const 房间集 = new Set((d && Array.isArray(d.房间) ? d.房间 : []).map(r => r.房号));
  const 在住日租id集 = new Set();
  const 脏房按日租id = new Map();
  for (const r of (d && Array.isArray(d.房间) ? d.房间 : [])) {
    if (r.状态 === '在住' && r.日租id != null) 在住日租id集.add(Number(r.日租id));
    if (r.状态 === '脏房' && r.日租id != null) 脏房按日租id.set(Number(r.日租id), r);
  }
  const 已入住预订 = (预订缓存.列表 || []).filter(b => b && b.状态 === 'checkedin');
  const 结果 = [];
  const 已见脏房 = new Set();
  for (const rec of (Array.isArray(时间线流水缓存) ? 时间线流水缓存 : [])) {
    if (!rec || !房间集.has(rec.房号)) continue;
    const 入住日 = String(rec.日期 || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(入住日)) continue;
    const recId = rec.id != null ? Number(rec.id) : null;
    if (recId != null && 在住日租id集.has(recId)) continue;
    const 脏 = recId != null ? (脏房按日租id.get(recId) || null) : null;
    if (脏) 已见脏房.add(脏.房号);
    const 客人名 = String(rec.客人 || (脏 && 脏.客人) || '').trim();
    const 是钟点 = rec.房型 === '钟点' || !!(脏 && (脏.房型 === '钟点' || Number(脏.时长小时) > 0));
    const 匹配订 = 匹配已入住预订(rec.房号, 入住日, 客人名, { 预订id: 脏 ? 脏.预订id : null, 金额: rec.金额, 是钟点 });
    const 原晚数 = 是钟点 ? 1 : Math.max(1, Number(rec.入住天数) || 1);
    const 计划离店日 = 日租加天(入住日, 原晚数);
    let 显示离店日 = 计划离店日;
    let 已提前截断 = false;
    if (入住日 < 今日 && 显示离店日 > 今日) {
      显示离店日 = 今日;
      已提前截断 = true;
    }
    const 客人们 = (脏 && Array.isArray(脏.客人们) && 脏.客人们.length)
      ? 脏.客人们
      : (匹配订 && Array.isArray(匹配订.客人们) && 匹配订.客人们.length
        ? 匹配订.客人们
        : (客人名 || rec.身份证 ? [{ 姓名: 客人名, 电话: (脏 && 脏.电话) || (匹配订 && 匹配订.电话) || '', 身份证: rec.身份证 || (脏 && 脏.身份证) || (匹配订 && 匹配订.身份证) || '' }] : []));
    结果.push({
      key: recId != null ? `d-${recId}` : `d-${rec.房号}-${入住日}-${结果.length}`,
      id: recId,
      房号: rec.房号,
      入住日,
      计划离店日,
      显示离店日,
      已提前截断,
      原晚数,
      房型: 是钟点 ? '钟点' : '全天',
      时长小时: 脏 ? (Number(脏.时长小时) || 0) : 0,
      金额: Number(rec.金额) || 0,
      客人: 客人名,
      客人们,
      备注: (脏 && 脏.备注) || (匹配订 && 匹配订.备注) || '',
      渠道: String((脏 && 脏.渠道) || rec.渠道 || (匹配订 && 匹配订.渠道) || '').trim(),
      退房时间: (脏 && 脏.退房时间) || '',
      待清洁: !!脏
    });
  }
  // 补齐 0 元免费/自用房刚退房尚处于脏房且无 daily 流水的记录
  for (const r of (d && Array.isArray(d.房间) ? d.房间 : [])) {
    if (r.状态 !== '脏房' || r.日租id != null || !r.入住日 || 已见脏房.has(r.房号)) continue;
    const 入住日 = String(r.入住日).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(入住日)) continue;
    const 是钟点 = r.房型 === '钟点' || Number(r.时长小时) > 0;
    const 原晚数 = 是钟点 ? 1 : Math.max(1, Number(r.天数) || 1);
    const 计划离店日 = 日租加天(入住日, 原晚数);
    let 显示离店日 = 计划离店日;
    let 已提前截断 = false;
    if (入住日 < 今日 && 显示离店日 > 今日) {
      显示离店日 = 今日;
      已提前截断 = true;
    }
    const 客人名 = String(r.客人 || '').trim();
    const 客人们 = Array.isArray(r.客人们) && r.客人们.length
      ? r.客人们
      : (客人名 || r.身份证 ? [{ 姓名: 客人名, 电话: r.电话 || '', 身份证: r.身份证 || '' }] : []);
    结果.push({
      key: `dirty-${r.房号}`,
      id: null,
      房号: r.房号,
      入住日,
      计划离店日,
      显示离店日,
      已提前截断,
      原晚数,
      房型: 是钟点 ? '钟点' : '全天',
      时长小时: Number(r.时长小时) || 0,
      金额: 0,
      客人: 客人名,
      客人们,
      备注: r.备注 || '',
      渠道: '',
      退房时间: r.退房时间 || '',
      待清洁: true
    });
  }
  return 结果;
}

function 渲染热力导航HTML(d) {
  const 今日 = d.今日 || 营业日();
  const 房数 = Math.max(1, (d.房间 || []).length);
  const 天列 = Array.from({ length: 热力总天数 }, (_, i) => 日租加天(今日, i - 热力回看天数));
  const 热力起日 = 天列[0];
  const 历史占用日集合 = new Set();
  for (const p of 提取已退日租列表(d)) {
    let dt = p.入住日 < 热力起日 ? 热力起日 : p.入住日;
    while (dt < 今日 && dt < p.显示离店日) {
      历史占用日集合.add(`${p.房号}|${dt}`);
      dt = 日租加天(dt, 1);
    }
  }
  const cols = 时间线总列数();
  const 几何 = 计算热力视口几何(时间线起点偏移, cols);
  const 窗起 = 日租加天(今日, 时间线起点偏移);
  const 窗止 = 日租加天(今日, 时间线起点偏移 + cols - 1);
  const 更早 = (时间线起点偏移 + cols <= -热力回看天数) ? '（更早历史）' : '';

  const 格们 = 天列.map((dt, i) => {
    const 是历史 = i < 热力回看天数;
    const 是今天 = i === 热力回看天数;
    const 用数 = (d.房间 || []).filter(r => 房间某日占用(r.房号, dt, d) || (是历史 && 历史占用日集合.has(`${r.房号}|${dt}`))).length;
    const 比例 = Math.min(100, Math.round((用数 / 房数) * 100));
    const 初一 = dt.endsWith('-01');
    const 提示 = 是历史
      ? `${dt.slice(5)} · 历史已住 ${用数}/${房数} 间（${比例}%）`
      : `${dt.slice(5)} · 已占 ${用数}/${房数} 间（${比例}%）`;
    return `<div class="热力格${是历史 ? ' 历史' : ''}${是今天 ? ' 今天' : ''}${初一 ? ' 月初' : ''}" data-hi="${i}" title="${提示}">${比例 > 0 ? `<span class="热力柱" style="height:${比例}%"></span>` : ''}</div>`;
  }).join('');

  const 刻度项 = [];
  const 月初索引 = [];
  天列.forEach((dt, i) => { if (dt.endsWith('-01')) 月初索引.push(i); });
  if (!月初索引.length || 月初索引[0] >= 6) {
    刻度项.push({ i: 0, 文: `${Number(天列[0].slice(5, 7))}月${Number(天列[0].slice(8, 10))}日`, 今天: false });
  }
  for (const idx of 月初索引) {
    const dt = 天列[idx];
    刻度项.push({ i: idx, 文: `${Number(dt.slice(5, 7))}月1日`, 今天: false });
  }
  if (!月初索引.some(idx => Math.abs(idx - 热力回看天数) < 5)) {
    刻度项.push({ i: 热力回看天数, 文: '今天', 今天: true });
  }
  刻度项.sort((a, b) => a.i - b.i);
  const 刻度 = 刻度项.map(it => {
    const 靠右 = it.i > 热力总天数 - 6 ? ' 靠右' : '';
    const 左 = ((it.i / 热力总天数) * 100).toFixed(2);
    return `<span class="热力刻度标${it.今天 ? ' 今天' : ''}${靠右}" style="left:${左}%">${it.文}</span>`;
  }).join('');

  return `
    <div class="卡片 热力导航卡" id="热力导航卡">
      <div class="热力头">
        <h2>房态占比（前 ${热力回看天数} 天 ～ 后 ${未来总天数} 天）</h2>
        <div class="热力图例"><i style="background:var(--surface-muted)"></i>空<i class="热力历史例"></i>历史已住<i style="background:var(--daily-occupied-text)"></i>在住/预订 · 顶金线为月初</div>
        <span class="热力范围" id="热力范围">当前窗口 ${窗起.slice(5).replace('-', '/')} – ${窗止.slice(5).replace('-', '/')}${更早}</span>
      </div>
      <div class="热力条" id="热力条" style="--热力列:${热力总天数}">
        ${格们}
        <div class="热力视口" id="热力视口" style="left:${几何.左};width:${几何.宽};${几何.可见 ? '' : 'opacity:0'}"></div>
      </div>
      <div class="热力刻度">${刻度}</div>
    </div>`;
}

function 渲染时间线卡片HTML(d) {
  const 今日 = d.今日 || 营业日();
  const 未来天 = 时间线未来天数;
  const cols = 时间线总列数(未来天);
  const start = 时间线起点偏移;
  const winEnd = start + cols;
  const 楼层们 = 按楼层分日租房(d.房间 || []);
  const 有效 = 有效预订列表();
  const 已退列表 = 提取已退日租列表(d);
  已退日历详情表 = new Map(已退列表.map(x => [x.key, x]));
  已退日历组表 = new Map();
  let 退组序号 = 0;
  const 注册退组 = items => {
    const gKey = `g-${++退组序号}`;
    已退日历组表.set(gKey, items);
    return gKey;
  };
  const 已退按房 = new Map();
  for (const p of 已退列表) {
    if (!已退按房.has(p.房号)) 已退按房.set(p.房号, []);
    已退按房.get(p.房号).push(p);
  }

  let 表头日期 = '';
  for (let i = start; i < winEnd; i++) {
    const dt = 日租加天(今日, i);
    const dtObj = new Date(dt + 'T12:00:00');
    const 周末 = dtObj.getDay() === 0 || dtObj.getDay() === 6;
    const 今天 = i === 0;
    const 农 = 农历信息(dt);
    const 初一 = 农.日 === '初一';
    const 月标 = (i === start || dt.endsWith('-01')) ? `<span class="月标">${Number(dt.slice(5, 7))}月</span>` : '';
    表头日期 += `<div class="日历头格${周末 ? ' 周末' : ''}${今天 ? ' 今天' : ''}${农.节 ? ' 有节日' : ''}" title="${dt} ${农.周} 农历${农.全称}${农.节 ? ' · ' + 农.节 : ''}">
      ${月标}
      <div class="周">${今天 ? '今天' : 农.周}</div>
      <div class="日">${Number(dt.slice(8, 10))}</div>
      <div class="农${农.节 ? ' 节日' : (初一 ? ' 初一' : '')}">${农.短标}</div>
    </div>`;
  }

  let 楼层行HTML = '';
  for (const [层, 房们] of 楼层们) {
    楼层行HTML += `<div class="日历楼层头"><span class="日历楼层标"><b>${转义(层)}</b><span>${房们.length} 间</span></span></div>`;
    for (const r of 房们) {
      let 格们 = '';
      for (let i = start; i < winEnd; i++) {
        const dt = 日租加天(今日, i);
        const 周末 = [0, 6].includes(new Date(dt + 'T12:00:00').getDay());
        格们 += `<div class="日历格${周末 ? ' 周末' : ''}${i === 0 ? ' 今天' : ''}" data-i="${i}" data-dt="${dt}"></div>`;
      }
      // 收集可见色块（在住 + 有效预订 + 已退房），同房同日多次开房统一行高不膨胀（叠卡胶囊 ×N / 活跃块内嵌 +N退）
      const 活跃块们 = [];
      const 加入活跃 = obj => {
        const vs = Math.max(obj.s, start), ve = Math.min(obj.e, winEnd);
        if (ve <= vs) return;
        活跃块们.push({ 前标: '', ...obj, vs, ve, 附退列表: [] });
      };

      if (r.状态 === '在住' && r.入住日) {
        const 在住渠道 = 推断住宿渠道(r.房号, r.入住日, r.客人, r.备注, {
          渠道: r.渠道, 预订id: r.预订id, 金额: r.金额, 是钟点: r.房型 === '钟点'
        });
        if (匹配时间线筛选({ 类型: '在住', 渠道: 在住渠道 })) {
          const 离店 = r.房型 === '钟点' ? 日租加天(r.入住日, 1) : 日租加天(r.入住日, Math.max(1, Number(r.天数) || 1));
          const s = 晚数差(今日, r.入住日), e = 晚数差(今日, 离店);
          加入活跃({
            s, e, 优先级: 0, 类: '在住',
            名字: r.客人 || '在住',
            数据属性: `data-live-room="${转义(r.房号)}"`,
            标题提示: `${转义(r.房号)} · ${转义(r.客人 || '在住')}（在住${在住渠道 ? ' · ' + 转义(在住渠道) : ''} · ${r.入住日.slice(5)} → ${离店.slice(5)}）`
          });
        }
      }
      for (const b of 有效.filter(x => x.房号 === r.房号)) {
        if (!匹配时间线筛选({ 类型: '预订', 渠道: b.渠道 || '', 待确认: b.状态 === 'pending' })) continue;
        const s = 晚数差(今日, b.入住日), e = 晚数差(今日, b.离店日);
        const 渠类 = 预订渠道色类(b.渠道);
        const 待类 = b.状态 === 'pending' ? ' 待确认' : '';
        加入活跃({
          s, e, 优先级: 1, 类: `${渠类}${待类}`,
          名字: b.客户 || '预订',
          数据属性: `data-bid="${b.id}"`,
          标题提示: `${转义(b.房号)} · ${转义(b.客户)}（${转义(b.渠道 || '电话')} · ${b.状态 === 'pending' ? '待确认' : '已确认'}）`
        });
      }

      const 已退可见 = [];
      for (const p of (已退按房.get(r.房号) || [])) {
        const 退渠道 = p.渠道 || 推断住宿渠道(p.房号, p.入住日, p.客人, p.备注, {
          渠道: p.渠道, 金额: p.金额, 是钟点: p.房型 === '钟点'
        });
        if (!匹配时间线筛选({ 类型: '已退房', 渠道: 退渠道 })) continue;
        const s = 晚数差(今日, p.入住日);
        const e = Math.max(s + 1, 晚数差(今日, p.显示离店日));
        const vs = Math.max(s, start), ve = Math.min(e, winEnd);
        if (ve <= vs) continue;
        已退可见.push({ ...p, 退渠道, s, e, vs, ve });
      }
      已退可见.sort((a, b) => a.vs - b.vs || a.ve - b.ve);

      // 合并重叠的已退房为连通簇
      const 退簇们 = [];
      for (const p of 已退可见) {
        const last = 退簇们[退簇们.length - 1];
        if (!last || p.vs >= last.ve) {
          退簇们.push({ s: p.s, e: p.e, vs: p.vs, ve: p.ve, items: [p] });
        } else {
          last.s = Math.min(last.s, p.s);
          last.e = Math.max(last.e, p.e);
          last.ve = Math.max(last.ve, p.ve);
          last.items.push(p);
        }
      }

      const 待渲块 = [...活跃块们];
      const 推入已退簇 = (簇, vs, ve) => {
        if (ve <= vs) return;
        const items = 簇.items;
        if (items.length === 1) {
          const p = items[0];
          const 名字 = p.客人 || (p.房型 === '钟点' ? '钟点客' : '散客');
          const 副文自定 = (ve - vs) >= 2
            ? (p.已提前截断 ? `${p.原晚数}晚 · 早退` : `${p.房型 === '钟点' ? '钟点' : `${p.原晚数}晚`} · 已退`)
            : '';
          待渲块.push({
            s: 簇.s, e: 簇.e, vs, ve, 类: '已退房', 无斜纹: true,
            前标: '<span class="退钩" aria-hidden="true">✓</span>',
            名字, 副文自定,
            数据属性: `data-past-key="${转义(p.key)}"`,
            标题提示: `${转义(p.房号)} · ${转义(名字)}（${p.待清洁 ? '已退房·待清洁' : '已退房'}${p.退渠道 ? ' · ' + 转义(p.退渠道) : ''} · ${p.房型 === '钟点' ? '钟点房' : `${p.原晚数}晚`} · ${p.入住日.slice(5)} → ${p.计划离店日.slice(5)} · ¥${数字(p.金额)}）`,
            附退列表: []
          });
        } else {
          const gKey = 注册退组(items);
          const 首全天 = items.find(x => x.房型 !== '钟点' && x.客人);
          const 首有客 = items.find(x => x.客人);
          const 全钟点 = items.every(x => x.房型 === '钟点');
          const 主名 = (首全天 && 首全天.客人) || (首有客 && 首有客.客人) || (全钟点 ? '钟点客' : '散客');
          const 合计额 = items.reduce((sum, x) => sum + (Number(x.金额) || 0), 0);
          const 详情文 = items.map((x, idx) => `${idx + 1}. ${转义(x.客人 || (x.房型 === '钟点' ? '钟点客' : '散客'))}（${x.房型 === '钟点' ? '钟点' : `${x.原晚数}晚`} · ¥${数字(x.金额)}）`).join('&#10;');
          待渲块.push({
            s: 簇.s, e: 簇.e, vs, ve, 类: '已退房 多单', 无斜纹: true,
            前标: '<span class="退钩" aria-hidden="true">✓</span>',
            名字: 主名, 副文自定: '',
            尾标: `<span class="多单标">×${items.length}</span>`,
            数据属性: `data-past-group="${转义(gKey)}"`,
            标题提示: `${转义(r.房号)} · 同日已退 ${items.length} 笔（合计 ¥${数字(合计额)}）&#10;${详情文}`,
            附退列表: []
          });
        }
      };

      for (const 簇 of 退簇们) {
        const 重叠活跃 = 活跃块们.filter(a => 簇.vs < a.ve && 簇.ve > a.vs);
        if (!重叠活跃.length) {
          推入已退簇(簇, 簇.vs, 簇.ve);
        } else {
          const 最早活跃起 = Math.min(...重叠活跃.map(a => a.vs));
          if (簇.vs < 最早活跃起) 推入已退簇(簇, 簇.vs, 最早活跃起);
          if (簇.ve > 最早活跃起) {
            const 首活跃 = 重叠活跃.sort((a, b) => a.优先级 - b.优先级 || a.vs - b.vs)[0];
            for (const item of 簇.items) {
              if (!首活跃.附退列表.some(x => x.key === item.key)) 首活跃.附退列表.push(item);
            }
          }
        }
      }

      let 块们 = '';
      for (const 块 of 待渲块) {
        const left = ((块.vs - start) / cols) * 100;
        const width = ((块.ve - 块.vs) / cols) * 100;
        const 总晚 = Math.max(1, 块.e - 块.s);
        const 已住晚 = Math.max(0, Math.min(总晚, 0 - 块.s));
        const 剩晚 = Math.max(0, 总晚 - 已住晚);
        const 视图已过 = 块.无斜纹 ? 0 : Math.max(0, Math.min(块.ve, 0) - 块.vs);
        const 过比 = 块.无斜纹 ? 0 : Math.round((视图已过 / (块.ve - 块.vs)) * 100);
        const 截左 = 块.s < start;
        const 截右 = 块.e > winEnd;
        const 副文 = 块.副文自定 !== undefined
          ? 块.副文自定
          : ((截左 || 截右) && 已住晚 > 0 ? `已住${已住晚}晚 · 剩${剩晚}晚` : `${总晚}晚`);
        const 附徽 = 块.附退列表 && 块.附退列表.length
          ? `<button type="button" class="同日退徽" data-past-group="${转义(注册退组(块.附退列表))}" title="当日另有 ${块.附退列表.length} 笔已退房记录，点击查看">+${块.附退列表.length}退</button>`
          : (块.尾标 || '');
        块们 += `<div class="日历块 ${块.类}${截左 ? ' 截左' : ''}${截右 ? ' 截右' : ''}" ${块.数据属性} style="left:${left}%;width:calc(${width}% - 4px)" title="${块.标题提示}">
          ${过比 > 0 ? `<span class="已住斜纹" style="width:${过比}%"></span>` : ''}
          <span class="块文">${块.前标 || ''}<span class="块名">${转义(块.名字)}</span>${副文 && !块.附退列表?.length ? `<span class="晚">${副文}</span>` : ''}${附徽}</span>
        </div>`;
      }
      const 房标状态 = r.状态 === '在住' ? '<small>在住</small>' : (r.状态 === '脏房' ? '<small class="脏">脏房</small>' : '');

      楼层行HTML += `
        <div class="日历房行" data-room="${转义(r.房号)}">
          <div class="日历房标"><span>${转义(r.房号)}</span>${房标状态}</div>
          <div class="日历格行">${格们}${块们}</div>
        </div>`;
    }
  }

  const 左禁 = start <= -最大回看天数 ? ' disabled' : '';
  const 右禁 = start >= 未来总天数 - cols ? ' disabled' : '';
  const 有筛选 = 时间线筛选集.size > 0;
  const 图例钮 = (键, 图标类, 文, 额外类 = '') => `<button type="button" class="图例筛${额外类 ? ' ' + 额外类 : ''}" data-filter="${转义(键)}" aria-pressed="${时间线筛选集.has(键)}" onclick="切时间线筛选(this.dataset.filter)">${图标类 ? `<i class="${图标类}"></i>` : ''}${文}</button>`;

  return `
    <div class="卡片 时间线主卡" id="时间线主卡">
      <div class="时间线工具头">
        <div>
          <h2 style="margin:0">房间时间线</h2>
          <div style="font-size:12px;color:var(--ink-3);margin-top:2px">桌面端可拖选或双击空白格创建预订 · 点击色块查看详情 · 点底部图例可筛选</div>
        </div>
        <div class="时间线控">
          <button type="button" class="微丸钮 步" onclick="切时间线偏移(${start - 未来天})" title="向前翻 ${未来天} 天"${左禁}>‹</button>
          <button type="button" class="微丸钮" onclick="切时间线偏移(${默认时间线起点()})">今天</button>
          <button type="button" class="微丸钮 步" onclick="切时间线偏移(${start + 未来天})" title="向后翻 ${未来天} 天"${右禁}>›</button>
          <span style="width:4px"></span>
          <button type="button" class="微丸钮${未来天 === 7 ? ' 激活' : ''}" onclick="切时间线窗宽(7)" title="左侧默认 3 天 + 未来 7 天">7 天</button>
          <button type="button" class="微丸钮${未来天 === 14 ? ' 激活' : ''}" onclick="切时间线窗宽(14)" title="左侧默认 3 天 + 未来 14 天">14 天</button>
          <button type="button" class="微丸钮${未来天 === 30 ? ' 激活' : ''}" onclick="切时间线窗宽(30)" title="左侧默认 3 天 + 未来 30 天">30 天</button>
        </div>
      </div>

      <div class="日历面板" id="日历面板" data-cols="${cols}" style="--cols:${cols}">
        <div class="日历画布">
          <div class="日历表头行">
            <div class="日历角">房间</div>
            <div class="日历日期列">${表头日期}</div>
          </div>
          ${楼层行HTML || '<p class="空" style="padding:24px">暂无日租房间</p>'}
        </div>
      </div>

      <div class="日历图例${有筛选 ? ' 有筛选' : ''}">
        ${图例钮('在住', '图-住', '在住')}
        ${图例钮('已退房', '图-退', '已退房')}
        ${图例钮('微信', '图-wx', '微信')}
        ${图例钮('美团', '图-mt', '美团')}
        ${图例钮('携程', '图-xc', '携程')}
        ${图例钮('电话/到店', '图-bd', '电话 / 到店')}
        ${图例钮('待确认', '', '虚线框 = 待确认', '虚例')}
        ${有筛选 ? '<button type="button" class="图例清" onclick="切时间线筛选(\'\')">显示全部</button>' : ''}
        <span class="提示">滚轮或鼠标拖选日期 · 历史可从下方划条拉看</span>
      </div>
    </div>`;
}

function 绑定预订交互(d) {
  // 1. 90 天热力条丝滑点击/拖动定位（不重建热力条 DOM，零延迟跟手）
  const 热条 = document.getElementById('热力条');
  if (热条 && !热条.dataset.bound) {
    热条.dataset.bound = '1';
    let 拖中 = false;
    const 算偏移 = cx => {
      const r = 热条.getBoundingClientRect();
      const x = Math.max(0, Math.min(r.width - 1, cx - r.left));
      const cols = 时间线总列数();
      const 粗 = Math.floor((x / r.width) * 热力总天数) - 热力回看天数 - Math.floor(cols / 2);
      return Math.max(-热力回看天数, Math.min(未来总天数 - cols, 粗));
    };
    热条.addEventListener('pointerdown', e => {
      拖中 = true;
      热条.setPointerCapture(e.pointerId);
      切时间线偏移(算偏移(e.clientX), true);
    });
    热条.addEventListener('pointermove', e => {
      if (!拖中) return;
      切时间线偏移(算偏移(e.clientX), true);
    });
    const 放开 = () => {
      if (!拖中) return;
      拖中 = false;
      更新热力视口UI(d, false);
    };
    热条.addEventListener('pointerup', 放开);
    热条.addEventListener('pointercancel', 放开);
  }
  绑定日历面板交互(d);
}

function 绑定日历面板交互(d) {
  const 今日 = d.今日 || 营业日();
  // 2. 日历面板拖拽选多天 + 滚轮翻页 + 点击色块定位
  const 面 = document.getElementById('日历面板');
  if (!面 || 面.dataset.bound) return;
  面.dataset.bound = '1';

  let 滚锁 = 0;
  面.addEventListener('wheel', e => {
    const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(dx) < 6) return;
    const 可横滚 = 面.scrollWidth > 面.clientWidth + 2;
    if (可横滚) {
      const 靠左 = 面.scrollLeft <= 1;
      const 靠右 = 面.scrollLeft + 面.clientWidth >= 面.scrollWidth - 1;
      if ((dx > 0 && !靠右) || (dx < 0 && !靠左)) {
        e.preventDefault();
        面.scrollLeft += dx;
        return;
      }
    }
    e.preventDefault();
    const now = performance.now();
    if (now - 滚锁 < 140) return;
    滚锁 = now;
    切时间线偏移(时间线起点偏移 + (dx > 0 ? 1 : -1));
  }, { passive: false });

  let 选 = null;
  const 染选区 = () => {
    面.querySelectorAll('.日历格.选中, .日历格.冲突').forEach(el => el.classList.remove('选中', '冲突'));
    if (!选) return;
    const lo = Math.min(选.a, 选.b), hi = Math.max(选.a, 选.b);
    const 行 = 面.querySelector(`.日历房行[data-room="${CSS.escape(选.room)}"]`);
    if (!行) return;
    const bad = 区间冲突检查(选.room, 日租加天(今日, lo), 日租加天(今日, hi + 1), d);
    行.querySelectorAll('.日历格').forEach(c => {
      const i = Number(c.dataset.i);
      if (i >= lo && i <= hi) c.classList.add(bad ? '冲突' : '选中');
    });
  };
  面.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') return;
    if (e.target.closest('.日历块')) return;
    const c = e.target.closest('.日历格');
    const 行 = e.target.closest('.日历房行');
    if (!c || !行) return;
    选 = { room: 行.dataset.room, a: Number(c.dataset.i), b: Number(c.dataset.i) };
    染选区();
  });
  面.addEventListener('pointerover', e => {
    if (!选) return;
    const c = e.target.closest('.日历格');
    const 行 = e.target.closest('.日历房行');
    if (!c || !行 || 行.dataset.room !== 选.room) return;
    选.b = Number(c.dataset.i);
    染选区();
  });
  const 结束拖拽 = () => {
    if (!选) return;
    const s = 选; 选 = null;
    面.querySelectorAll('.日历格.选中, .日历格.冲突').forEach(el => el.classList.remove('选中', '冲突'));
    const lo = Math.min(s.a, s.b), hi = Math.max(s.a, s.b);
    if (hi > lo) {
      打开预订抽屉(s.room, 日租加天(今日, lo), hi - lo + 1);
    }
  };
  if (window.__日租时间线结束拖拽) window.removeEventListener('pointerup', window.__日租时间线结束拖拽);
  window.__日租时间线结束拖拽 = 结束拖拽;
  window.addEventListener('pointerup', 结束拖拽);

  面.addEventListener('dblclick', e => {
    if (e.target.closest('.日历块')) return;
    const c = e.target.closest('.日历格');
    const 行 = e.target.closest('.日历房行');
    if (!c || !行) return;
    打开预订抽屉(行.dataset.room, 日租加天(今日, Number(c.dataset.i)), 1);
  });

  面.addEventListener('click', e => {
    const 退组 = e.target.closest('[data-past-group]');
    if (退组) { e.stopPropagation(); 打开已退组详情(退组.dataset.pastGroup); return; }
    const 块 = e.target.closest('.日历块[data-bid]');
    if (块) { 打开预订详情弹窗(Number(块.dataset.bid)); return; }
    const 住块 = e.target.closest('.日历块[data-live-room]');
    if (住块) { 打开在住日历详情(住块.dataset.liveRoom); return; }
    const 退块 = e.target.closest('.日历块[data-past-key]');
    if (退块) 打开已退日历详情(退块.dataset.pastKey);
  });
}

window.打开已退组详情 = function(groupKey) {
  const items = 已退日历组表.get(groupKey);
  if (!Array.isArray(items) || !items.length) return;
  if (items.length === 1) { 打开已退日历详情(items[0].key); return; }
  const 房号 = items[0].房号 || '';
  const 合计额 = items.reduce((sum, x) => sum + (Number(x.金额) || 0), 0);
  const 项HTML = items.map((p, idx) => {
    const 名字 = p.客人 || (p.房型 === '钟点' ? '钟点客' : '散客');
    const 房型文 = p.房型 === '钟点' ? (p.时长小时 ? `钟点 ${p.时长小时}h` : '钟点房') : `${p.原晚数}晚`;
    const 退时刻 = p.退房时间 ? 时刻(p.退房时间) : '';
    const 标签 = [
      `<span class="小签">${转义(房型文)}</span>`,
      p.退渠道 ? `<span class="小签">${转义(p.退渠道)}</span>` : '',
      p.待清洁 ? '<span class="小签 脏">待清洁</span>' : '',
      p.已提前截断 ? '<span class="小签">早退</span>' : ''
    ].filter(Boolean).join('');
    return `<div class="多单明细项">
      <div class="多单明细头">
        <div class="多单左"><span class="多单序">${idx + 1}</span><b>${转义(名字)}</b>${标签}</div>
        <b class="多单额">¥${数字(p.金额)}</b>
      </div>
      <div class="多单明细底">
        <span class="多单期">${转义(p.入住日)} → ${转义(p.计划离店日)}${退时刻 ? ` · ${转义(退时刻)} 退` : ''}${p.备注 ? ` · ${转义(p.备注)}` : ''}</span>
        <span class="多单钮">
          ${p.待清洁 ? `<button type="button" class="文字链" data-room="${转义(p.房号)}" onclick="关闭模态();点房间(this.dataset.room)">处理清洁</button>` : ''}
          <button type="button" class="文字链 主" data-past-key="${转义(p.key)}" onclick="打开已退日历详情(this.dataset.pastKey)">详情</button>
        </span>
      </div>
    </div>`;
  }).join('');
  打开模态(`
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:10px">
        <h2 style="margin:0">已退房记录 · ${转义(房号)}</h2>
        <span class="徽章 灰">共 ${items.length} 笔</span>
      </div>
      <span style="font-size:13px;color:var(--ink-2);font-variant-numeric:tabular-nums">合计 <b style="color:var(--ink)">¥${数字(合计额)}</b></span>
    </div>
    <div class="多单明细列表">${项HTML}</div>
    <div style="display:flex;justify-content:flex-end;margin-top:14px">
      <div class="分段操作栏">
        <button type="button" class="分段钮" onclick="请求关闭模态()">关闭</button>
      </div>
    </div>`);
};

window.打开已退日历详情 = function(key) {
  const item = 已退日历详情表.get(key);
  if (!item) return;
  const 农入 = 农历信息(item.入住日);
  const 农离 = 农历信息(item.计划离店日);
  const 右标 = item.房型 === '钟点'
    ? (item.时长小时 ? `钟点房 · ${item.时长小时}h` : '钟点房')
    : `共 ${item.原晚数} 晚`;
  const 退时刻 = item.退房时间 ? 时刻(item.退房时间) : '';
  const 客人列表 = Array.isArray(item.客人们) ? item.客人们.filter(g => g && (g.姓名 || g.电话 || g.身份证)) : [];
  const 离店附注 = [
    item.已提前截断 ? '提前退房' : '',
    退时刻 ? `退房时刻 ${转义(退时刻)}` : ''
  ].filter(Boolean).join(' · ');
  打开模态(`
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:10px">
        <h2 style="margin:0">已退房详情 · ${转义(item.房号)}</h2>
        <span class="徽章 灰">${item.待清洁 ? '已退房 · 待清洁' : '已退房'}</span>
      </div>
      <span style="font-size:12.5px;color:var(--ink-3)">${右标}${item.渠道 ? ` · ${转义(item.渠道)}` : ''}</span>
    </div>
    <div class="详情格" style="margin-bottom:12px">
      <div class="详情项"><span class="详情键">入住日期</span><span class="详情值">${转义(item.入住日)} <small style="color:var(--ink-3);font-weight:400">农历${农入.全称}</small></span></div>
      <div class="详情项"><span class="详情键">离店日期</span><span class="详情值">${转义(item.计划离店日)} <small style="color:var(--ink-3);font-weight:400">农历${农离.全称}${离店附注 ? ` · ${离店附注}` : ''}</small></span></div>
      <div class="详情项" style="grid-column:1 / -1"><span class="详情键">实收房费</span><span class="详情值">¥${数字(item.金额)}${item.id == null ? ' <small style="color:var(--ink-3);font-weight:400">（未入账）</small>' : ''}</span></div>
    </div>
    <div class="卡片" style="margin-bottom:12px;background:var(--surface-muted);padding:12px 14px">
      <div style="font-size:12px;color:var(--ink-3);margin-bottom:8px">登记客人${客人列表.length ? `（${客人列表.length} 位）` : ''}</div>
      ${客人列表.length
        ? 客人列表.map(g => `<div style="display:flex;justify-content:space-between;gap:12px;padding:4px 0;font-size:13.5px;flex-wrap:wrap">
            <b>${转义(g.姓名 || '未登记姓名')}</b>
            <span style="color:var(--ink-2);font-variant-numeric:tabular-nums">${转义(g.电话 || '—')}${g.身份证 ? ` · ${转义(g.身份证)}` : ''}</span>
          </div>`).join('')
        : '<div style="font-size:13.5px;color:var(--ink-2)">未登记姓名</div>'}
      ${item.备注 ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);font-size:13px;color:var(--ink-2)">备注：${转义(item.备注)}</div>` : ''}
    </div>
    <div id="已退日历熟客区"></div>
    <div style="display:flex;justify-content:flex-end">
      <div class="分段操作栏">
        ${item.待清洁 ? `<button type="button" class="分段钮 黄" data-room="${转义(item.房号)}" onclick="关闭模态();点房间(this.dataset.room)">处理清洁</button>` : ''}
        <button type="button" class="分段钮" onclick="请求关闭模态()">关闭</button>
      </div>
    </div>`);
  加载熟客历史区块('已退日历熟客区', 客人列表, { 当前日租id: item.id });
};

window.打开在住日历详情 = function(房号) {
  const r = 找房态(房号);
  if (!r || r.状态 !== '在住') return;
  const 今日 = (房态数据 && 房态数据.今日) || 营业日();
  const 离店 = r.房型 === '钟点' ? 日租加天(r.入住日, 1) : 日租加天(r.入住日, Math.max(1, Number(r.天数) || 1));
  const 总晚 = Math.max(1, 晚数差(r.入住日, 离店));
  const 已住晚 = Math.max(0, Math.min(总晚, 晚数差(r.入住日, 今日)));
  const 剩晚 = Math.max(0, 总晚 - 已住晚);
  const 客人们 = (r.客人们 && r.客人们.length) ? r.客人们 : [{ 姓名: r.客人, 电话: r.电话, 身份证: r.身份证 }];
  const 农入 = 农历信息(r.入住日);
  const 农离 = 农历信息(离店);
  const 在住渠道 = 推断住宿渠道(r.房号, r.入住日, r.客人, r.备注, { 渠道: r.渠道, 预订id: r.预订id, 金额: r.金额, 是钟点: r.房型 === '钟点' });
  打开模态(`
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:10px">
        <h2 style="margin:0">在住详情 · ${转义(r.房号)}</h2>
        <span class="徽章" style="background:var(--daily-occupied-bg);color:var(--daily-occupied-text)">在住中</span>
      </div>
      <span style="font-size:12.5px;color:var(--ink-3)">${在住渠道 ? `${转义(在住渠道)} · ` : ''}已住 ${已住晚} 晚 · 剩 ${剩晚} 晚</span>
    </div>
    <div class="详情格" style="margin-bottom:12px">
      <div class="详情项"><span class="详情键">入住日期</span><span class="详情值">${转义(r.入住日)} <small style="color:var(--ink-3);font-weight:400">农历${农入.全称}</small></span></div>
      <div class="详情项"><span class="详情键">预计离店</span><span class="详情值">${转义(离店)} <small style="color:var(--ink-3);font-weight:400">共${总晚}晚 · 农历${农离.全称}</small></span></div>
      <div class="详情项" style="grid-column:1 / -1"><span class="详情键">累计房费</span><span class="详情值">¥${数字(r.金额)}</span></div>
    </div>
    <div class="卡片" style="margin-bottom:12px;background:var(--surface-muted);padding:12px 14px">
      <div style="font-size:12px;color:var(--ink-3);margin-bottom:8px">在住客人（${客人们.length} 位）</div>
      ${客人们.map(g => `<div style="display:flex;justify-content:space-between;gap:12px;padding:4px 0;font-size:13.5px;flex-wrap:wrap">
        <b>${转义(g.姓名 || '—')}</b>
        <span style="color:var(--ink-2);font-variant-numeric:tabular-nums">${转义(g.电话 || '—')}${g.身份证 ? ` · ${转义(g.身份证)}` : ''}</span>
      </div>`).join('')}
      ${r.备注 ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);font-size:13px;color:var(--ink-2)">备注：${转义(r.备注)}</div>` : ''}
    </div>
    <div id="在住日历熟客区"></div>
    <div style="display:flex;justify-content:flex-end">
      <div class="分段操作栏">
        <button type="button" class="分段钮 绿" onclick="关闭模态();点房间('${转义(r.房号)}')">续住 / 退房 / 修改</button>
        <button type="button" class="分段钮" onclick="请求关闭模态()">关闭</button>
      </div>
    </div>`);
  加载熟客历史区块('在住日历熟客区', 客人们, { 当前日租id: r.日租id });
};

function 预订实时状态(b, d) {
  if (!b) return { 文: '未知', 类: '灰' };
  if (b.状态 === 'pending') return { 文: '待确认', 类: '警告' };
  if (b.状态 === 'confirmed') return { 文: '已确认', 类: '已核收' };
  if (b.状态 === 'cancelled') return { 文: '已取消', 类: '欠款' };
  if (b.状态 === 'checkedin') {
    const 房列表 = (d && Array.isArray(d.房间)) ? d.房间 : [];
    const 在住中 = 房列表.some(r =>
      r && r.状态 === '在住' && r.房号 === b.房号 &&
      ((r.预订id != null && Number(r.预订id) === Number(b.id)) ||
        (r.入住日 === b.入住日 && (!b.客户 || String(r.客人 || '').includes(b.客户))))
    );
    return 在住中 ? { 文: '在住中', 类: '已核收' } : { 文: '已退房', 类: '灰' };
  }
  return { 文: b.状态 || '未知', 类: '灰' };
}

window.切预订列表视图 = function(视图) {
  预订列表视图 = 视图 === '历史' ? '历史' : '未来';
  const 表卡 = document.getElementById('预订列表卡');
  if (表卡 && 房态数据) 表卡.outerHTML = 渲染预订列表卡HTML(房态数据);
};

window.打开预订详情弹窗 = function(id) {
  const b = (预订缓存.列表 || []).find(x => x.id === id);
  if (!b) return;
  const 今日 = (房态数据 && 房态数据.今日) || 营业日();
  const 未到入住日 = b.入住日 > 今日;
  const 晚 = Math.max(1, 晚数差(b.入住日, b.离店日));
  const 待补 = Math.max(0, (Number(b.金额) || 0) - (Number(b.定金) || 0));
  const 实时态 = 预订实时状态(b, 房态数据);
  const 客人们 = (Array.isArray(b.客人们) && b.客人们.length) ? b.客人们 : [{ 姓名: b.客户, 电话: b.电话, 身份证: b.身份证 }];
  const 农入 = 农历信息(b.入住日);
  const 农离 = 农历信息(b.离店日);
  打开模态(`
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:10px">
        <h2 style="margin:0">预订详情 · ${转义(b.房号)}</h2>
        <span class="徽章 ${实时态.类}">${转义(实时态.文)}</span>
      </div>
      <span style="font-size:12.5px;color:var(--ink-3)">${转义(b.渠道 || '电话')} · ${b.人数 || 1} 人</span>
    </div>
    <div class="详情格" style="margin-bottom:12px">
      <div class="详情项"><span class="详情键">入住日期</span><span class="详情值">${转义(b.入住日)} <small style="color:var(--ink-3);font-weight:400">农历${农入.全称}</small></span></div>
      <div class="详情项"><span class="详情键">离店日期</span><span class="详情值">${转义(b.离店日)} <small style="color:var(--ink-3);font-weight:400">${晚}晚 · 农历${农离.全称}</small></span></div>
      <div class="详情项" style="grid-column:1 / -1"><span class="详情键">预订金额（预付款）</span><span class="详情值">¥${数字(b.金额)}</span></div>
    </div>
    <div class="卡片" style="margin-bottom:12px;background:var(--surface-muted);padding:12px 14px">
      <div style="font-size:12px;color:var(--ink-3);margin-bottom:8px">登记客人（${客人们.length} 位）</div>
      ${客人们.map(g => `<div style="display:flex;justify-content:space-between;gap:12px;padding:4px 0;font-size:13.5px;flex-wrap:wrap">
        <b>${转义(g.姓名 || '—')}</b>
        <span style="color:var(--ink-2);font-variant-numeric:tabular-nums">${转义(g.电话 || '—')}${g.身份证 ? ` · ${转义(g.身份证)}` : ''}</span>
      </div>`).join('')}
      ${b.备注 ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);font-size:13px;color:var(--ink-2)">备注：${转义(b.备注)}</div>` : ''}
    </div>
    <div id="预订熟客历史区"></div>
    ${未到入住日 && b.状态 === 'confirmed' ? `<div style="font-size:12.5px;color:var(--warn-text);margin-bottom:10px">提示：未到预订入住日（${转义(b.入住日)}），暂不可办理入住</div>` : ''}
    <div style="display:flex;justify-content:flex-end">
      <div class="分段操作栏">
        ${b.状态 === 'pending' ? `<button type="button" class="分段钮 绿" onclick="关闭模态();改预订状态(${b.id},'confirmed')">确认预订</button>` : ''}
        ${b.状态 === 'confirmed' && !未到入住日 ? `<button type="button" class="分段钮 绿" onclick="关闭模态();预订办理入住(${b.id})">办理入住</button>` : ''}
        ${(b.状态 === 'pending' || b.状态 === 'confirmed') ? `<button type="button" class="分段钮 黄" onclick="关闭模态();编辑预订(${b.id})">修改</button>` : ''}
        ${(b.状态 === 'pending' || b.状态 === 'confirmed') ? `<button type="button" class="分段钮 红" onclick="关闭模态();取消预订(${b.id})">取消预订</button>` : ''}
        <button type="button" class="分段钮" onclick="请求关闭模态()">关闭</button>
      </div>
    </div>`);
  加载熟客历史区块('预订熟客历史区', 客人们);
};

function 渲染预订列表卡HTML(d) {
  const 今日 = (d && d.今日) || 营业日();
  const 平台们 = ['微信', '美团', '携程', '电话/到店'].filter(k => 时间线筛选集.has(k));
  const 筛待确认 = 时间线筛选集.has('待确认');
  const 仅预订筛选 = 平台们.length > 0 || 筛待确认;
  const 筛选标签 = [...平台们, ...(筛待确认 ? ['待确认'] : [])];
  const 当前视图 = 筛待确认 ? '未来' : 预订列表视图;
  const 匹配平台 = b => !平台们.length || 平台们.includes(预订平台归类(b.渠道));
  const 全部 = (预订缓存.列表 || []).filter(Boolean);
  const 未来列表 = 全部
    .filter(b => (b.状态 === 'pending' || b.状态 === 'confirmed') && 匹配平台(b) && (!筛待确认 || b.状态 === 'pending'))
    .sort((a, b) => String(a.入住日 || '').localeCompare(String(b.入住日 || '')) || (Number(a.id) || 0) - (Number(b.id) || 0));
  const 历史列表 = 筛待确认
    ? []
    : 全部
      .filter(b => (b.状态 === 'checkedin' || b.状态 === 'cancelled') && 匹配平台(b))
      .sort((a, b) => String(b.入住日 || '').localeCompare(String(a.入住日 || '')) || (Number(b.id) || 0) - (Number(a.id) || 0));
  const 显示列表 = 当前视图 === '历史' ? 历史列表 : 未来列表;
  const 空文 = 当前视图 === '历史'
    ? (仅预订筛选 ? '当前筛选条件下暂无历史预订' : '暂无历史预订记录')
    : (仅预订筛选 ? '当前筛选条件下暂无待入住预订' : '暂无未来预订，点右上角「+ 新增预订」登记');
  return `
    <div class="卡片" id="预订列表卡">
      <div class="工具栏" style="flex-wrap:wrap;gap:8px">
        <h2 style="margin:0;white-space:nowrap;margin-right:auto">预订列表${仅预订筛选 ? `<span style="font-size:12px;font-weight:400;color:var(--ink-3);margin-left:8px">已筛选：${筛选标签.map(转义).join('、')}</span>` : ''}</h2>
        ${仅预订筛选 ? `<button type="button" class="文字链" onclick="切时间线筛选('')">显示全部</button>` : ''}
        <div class="时间线控" role="tablist" aria-label="预订列表范围">
          <button type="button" class="微丸钮${当前视图 === '未来' ? ' 激活' : ''}" aria-selected="${当前视图 === '未来'}" onclick="切预订列表视图('未来')">待入住 (${未来列表.length})</button>
          <button type="button" class="微丸钮${当前视图 === '历史' ? ' 激活' : ''}" aria-selected="${当前视图 === '历史'}" onclick="切预订列表视图('历史')">历史 (${历史列表.length})</button>
        </div>
        <span style="font-size:12px;color:var(--次文字)">${当前视图 === '历史' ? '按最近入住倒序' : '按入住日期升序'}</span>
      </div>
      <div class="表格容器"><table>
        <tr><th>入住 → 离店</th><th>房间</th><th>客户</th><th class="数字">金额</th><th>状态</th><th>备注</th><th class="操作列">操作</th></tr>
        ${显示列表.map(b => {
          const s = 预订实时状态(b, d);
          const 晚 = Math.max(1, 晚数差(b.入住日, b.离店日));
          const 可改 = b.状态 === 'pending' || b.状态 === 'confirmed';
          const 已过期 = 当前视图 === '未来' && b.离店日 && b.离店日 <= 今日;
          return `<tr data-booking-id="${b.id}">
            <td><b>${b.入住日.slice(5).replace('-', '/')} → ${b.离店日.slice(5).replace('-', '/')}</b><div style="font-size:12px;color:var(--次文字)">${晚} 晚 · ${b.人数 || 2} 人${已过期 ? '<span class="小签 脏" style="margin-left:4px">已过期</span>' : ''}</div></td>
            <td><b>${转义(b.房号)}</b></td>
            <td><b>${转义(b.客户)}</b><div style="font-size:12px;color:var(--次文字)">${[b.电话, b.渠道 || '电话'].filter(Boolean).map(转义).join(' · ')}</div></td>
            <td class="数字"><b>¥${数字(b.金额)}</b><div style="font-size:12px;color:var(--次文字)">预付款</div></td>
            <td><span class="徽章 ${s.类}">${转义(s.文)}</span></td>
            <td style="color:var(--次文字);font-size:13px">${b.备注 ? 转义(b.备注) : '—'}</td>
            <td class="操作列" style="white-space:nowrap">
              ${b.状态 === 'pending' ? `<button type="button" class="文字链 绿" onclick="改预订状态(${b.id},'confirmed')">确认</button>` : ''}
              ${b.状态 === 'confirmed' ? (b.入住日 > 今日 ? `<span style="font-size:12px;color:var(--ink-3);margin-right:6px" title="未到入住日（${b.入住日}）不可提前办理">未到入住日</span>` : `<button type="button" class="文字链 主" onclick="预订办理入住(${b.id})">办理入住</button>`) : ''}
              ${可改 ? `<button type="button" class="文字链" onclick="编辑预订(${b.id})">修改</button>` : ''}
              ${可改 ? `<button type="button" class="文字链 危" onclick="取消预订(${b.id})">取消</button>` : `<button type="button" class="文字链" onclick="删除预订(${b.id})">删除</button>`}
            </td>
          </tr>`;
        }).join('')}
      </table></div>
      ${显示列表.length ? '' : `<p class="空" style="padding:20px 12px;margin:0">${空文}</p>`}
    </div>`;
}

function 渲染日租预订HTML(d) {
  const 今日 = d.今日 || 营业日();
  const 六十日止 = 日租加天(今日, 未来总天数);
  const 有效 = 有效预订列表();
  const 近两月 = 有效.filter(b => b.入住日 <= 六十日止);
  const 待确认数 = 近两月.filter(b => b.状态 === 'pending').length;
  const 金额合计 = 近两月.reduce((s, b) => s + (Number(b.金额) || 0), 0);
  let 空置房晚7 = 0;
  for (let i = 0; i < 7; i++) {
    const dt = 日租加天(今日, i);
    for (const r of (d.房间 || [])) if (!房间某日占用(r.房号, dt, d)) 空置房晚7++;
  }

  return `
    <div class="预订摘要条">
      <div class="摘要格"><div class="k">未来 60 天预订</div><div class="v">${近两月.length}<small>单</small></div></div>
      <div class="摘要格"><div class="k"><i class="点" style="background:var(--warn-text)"></i>待确认</div><div class="v">${待确认数}<small>单</small></div></div>
      <div class="摘要格"><div class="k">预订金额</div><div class="v"><span class="币">¥</span>${千分位(金额合计)}</div></div>
      <div class="摘要格"><div class="k">空置房晚（未来 7 天）</div><div class="v">${空置房晚7}<small>晚</small></div></div>
    </div>

    ${渲染时间线卡片HTML(d)}
    ${渲染热力导航HTML(d)}
    ${渲染预订列表卡HTML(d)}`;
}

window.改预订状态 = async function(id, 状态) {
  const r = await api(`/api/bookings/${id}`, { method: 'PUT', body: { 状态 } });
  if (r.错误) { 提示(r.错误); return; }
  提示(状态 === 'confirmed' ? '预订已确认' : '已更新');
  渲染();
};
window.取消预订 = async function(id) {
  if (!await 询问确认('取消预订？', '确定要取消这笔预订吗？取消后房间日期将释放。')) return;
  const r = await api(`/api/bookings/${id}`, { method: 'PUT', body: { 状态: 'cancelled' } });
  if (r.错误) { 提示(r.错误); return; }
  提示('预订已取消');
  渲染();
};
window.删除预订 = async function(id) {
  if (!await 询问确认('删除记录？', '确认从列表移除这条历史预订记录？')) return;
  const r = await api(`/api/bookings/${id}`, { method: 'DELETE' });
  if (r.错误) { 提示(r.错误); return; }
  提示('已删除');
  渲染();
};
window.预订办理入住 = function(id) {
  const b = (预订缓存.列表 || []).find(x => x.id === id);
  if (!b) return;
  const 今日 = (房态数据 && 房态数据.今日) || 营业日();
  if (b.入住日 > 今日) { 提示(`未到预订入住日（${b.入住日}），暂不能办理入住`); return; }
  const 态 = 找房态(b.房号);
  if (!态) { 提示(`${b.房号} 不是有效的日租房`); return; }
  if (态.状态 === '在住') { 提示(`${b.房号} 当前还在住人，请先退房再办理入住`); return; }
  if (态.状态 === '脏房') { 提示(`${b.房号} 还是脏房，请先到「当前状态」确认清洁`); return; }
  打开入住模态(态, b);
};

// ============ 右侧滑出抽屉（新增 / 修改预订） ============
let 当前编辑预订id = 0;

function 渲染预订客户组(预设客人们 = null) {
  const 人数 = Math.max(1, Number(document.getElementById('订人数')?.value) || 1);
  const 容器 = document.getElementById('订客户组容器');
  if (!容器) return;
  const 旧值 = Array.isArray(预设客人们)
    ? 预设客人们
    : [...容器.querySelectorAll('.订客户行')].map(行 => ({
      姓名: 行.querySelector('.订名').value,
      电话: 行.querySelector('.订话').value,
      身份证: 行.querySelector('.订证').value
    }));
  容器.innerHTML = Array.from({ length: 人数 }, (_, i) => {
    const v = 旧值[i] || {};
    const 主 = i === 0;
    return `<div class="订客户行">
      ${人数 > 1 ? `<div class="订客户标">第 ${i + 1} 位客人${主 ? '（主联系人）' : ''}</div>` : ''}
      <div class="抽屉网">
        <div class="字段"><label>客户姓名${主 ? ' *' : ''}</label><input class="订名" value="${转义(v.姓名 || '')}" placeholder="姓名或称呼"></div>
        <div class="字段"><label>联系电话</label><input class="订话" value="${转义(v.电话 || '')}" inputmode="tel" placeholder="选填（11 位手机号）"></div>
        <div class="字段 整行"><label>身份证号</label><input class="订证" value="${转义(v.身份证 || '')}" placeholder="18 位身份证号"></div>
      </div>
    </div>`;
  }).join('');
}
window.切预订人数 = function() { 渲染预订客户组(); };

function 确保预订抽屉() {
  if (document.getElementById('预订抽屉')) return;
  document.body.insertAdjacentHTML('beforeend', `
    <div class="预订遮罩" id="预订遮罩" onclick="关闭预订抽屉()"></div>
    <aside class="预订抽屉" id="预订抽屉" aria-hidden="true">
      <div class="抽屉头">
        <div>
          <h2 id="订抽屉标题">新增预订</h2>
          <p id="订抽屉副标">登记未来订房，日期与在住或已有预订冲突时自动拦截</p>
        </div>
        <button type="button" class="ai黑关钮" onclick="关闭预订抽屉()" aria-label="关闭"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg><span>关闭</span></button>
      </div>
      <div class="抽屉正文">
        <div class="抽屉节">住宿信息</div>
        <div class="抽屉网">
          <div class="字段"><label>房间 *</label><select id="订房号"></select></div>
          <div class="字段"><label>人数</label><select id="订人数" onchange="切预订人数()"><option value="1" selected>1 人</option><option value="2">2 人</option><option value="3">3 人</option><option value="4">4 人</option></select></div>
          <div class="字段"><label>入住日期 * <span id="订入住农历" style="color:var(--ink-3);font-weight:400;margin-left:4px"></span></label><input type="date" id="订入住" onchange="重算预订()"></div>
          <div class="字段"><label>预订天数 *</label><input type="number" id="订天数" min="1" value="1" oninput="重算预订()"></div>
          <div class="抽屉试算" style="grid-template-columns: 1fr 1fr">
            <div>预计离店<b id="订离店显">—</b></div>
            <div>预订金额（预付款）<b id="订总额">¥0</b></div>
          </div>
          <div class="抽屉错" id="订错误"></div>
        </div>

        <div class="抽屉节">客户信息</div>
        <div id="订客户组容器"></div>
        <div class="字段" style="margin-top:10px">
          <label>预订渠道</label>
          <div class="渠道组" id="订渠道组">
            ${['电话', '微信', '美团', '携程', '到店'].map((c, i) =>
              `<button type="button" class="渠道钮" aria-pressed="${i === 0}" onclick="选预订渠道(this)">${c}</button>`
            ).join('')}
          </div>
        </div>

        <div class="抽屉节">金额与备注</div>
        <div class="抽屉网">
          <div class="字段 整行"><label>预订金额（预付款） *</label><input id="订金额" type="number" min="0" placeholder="0" oninput="重算预订()"></div>
          <div class="字段 整行"><label>备注</label><input id="订备注" placeholder="例如：需要加床、晚到、特殊要求"></div>
        </div>
      </div>
      <div class="抽屉底">
        <button type="button" class="btn 次" onclick="关闭预订抽屉()">取消</button>
        <button type="button" class="btn" id="订保存钮" onclick="保存预订()">保存预订</button>
      </div>
    </aside>`);
}

function 填充预订房号下拉(选中房号 = '') {
  const 房下拉 = document.getElementById('订房号');
  if (!房下拉) return;
  const 房们 = (房态数据 && 房态数据.房间) ? 房态数据.房间.map(r => r.房号) : [];
  const 全房 = (选中房号 && !房们.includes(选中房号)) ? [选中房号, ...房们] : 房们;
  房下拉.innerHTML = `<option value="">请选择房间</option>${全房.map(f => `<option value="${转义(f)}">${转义(f)}</option>`).join('')}`;
  房下拉.value = 选中房号 || '';
}
function 设置预订抽屉渠道(渠道 = '电话') {
  const 钮们 = [...document.querySelectorAll('#订渠道组 .渠道钮')];
  let 命中 = false;
  钮们.forEach(x => {
    const 同 = x.textContent.trim() === 渠道;
    if (同) 命中 = true;
    x.setAttribute('aria-pressed', 同 ? 'true' : 'false');
  });
  if (!命中 && 钮们[0]) 钮们[0].setAttribute('aria-pressed', 'true');
}
function 显示预订抽屉(刚挂载) {
  const 罩 = document.getElementById('预订遮罩');
  const 抽 = document.getElementById('预订抽屉');
  if (刚挂载 && 抽) void 抽.offsetWidth; // 首次即时挂载先提交初始 translate3d 合成层
  requestAnimationFrame(() => {
    罩?.classList.add('开');
    if (抽) { 抽.classList.add('开'); 抽.setAttribute('aria-hidden', 'false'); }
  });
}

window.打开预订抽屉 = function(预设房号 = '', 预设入住 = '', 预设天数 = 1) {
  const 刚挂载 = !document.getElementById('预订抽屉');
  确保预订抽屉();
  当前编辑预订id = 0;
  document.getElementById('订抽屉标题').textContent = '新增预订';
  document.getElementById('订抽屉副标').textContent = '登记未来订房，日期与在住或已有预订冲突时自动拦截';
  document.getElementById('订保存钮').textContent = '保存预订';
  填充预订房号下拉(预设房号);
  const 今日 = (房态数据 && 房态数据.今日) || 营业日();
  document.getElementById('订入住').value = 预设入住 || 今日;
  document.getElementById('订天数').value = String(Math.max(1, Number(预设天数) || 1));
  document.getElementById('订人数').value = '1';
  渲染预订客户组([]);
  设置预订抽屉渠道('电话');
  document.getElementById('订金额').value = '';
  document.getElementById('订备注').value = '';
  const 错 = document.getElementById('订错误');
  错.textContent = ''; 错.classList.remove('开');
  重算预订();
  显示预订抽屉(刚挂载);
};
window.编辑预订 = function(id) {
  const b = (预订缓存.列表 || []).find(x => x.id === Number(id));
  if (!b) return;
  if (b.状态 !== 'pending' && b.状态 !== 'confirmed') {
    提示('仅待确认或已确认的预订可修改');
    return;
  }
  const 刚挂载 = !document.getElementById('预订抽屉');
  确保预订抽屉();
  当前编辑预订id = b.id;
  document.getElementById('订抽屉标题').textContent = `修改预订 · ${b.房号}`;
  document.getElementById('订抽屉副标').textContent = '可调整房号（换房）、入住日期、天数、客人信息及金额，保存时自动检测冲突';
  document.getElementById('订保存钮').textContent = '保存修改';
  填充预订房号下拉(b.房号);
  const 客人们 = (Array.isArray(b.客人们) && b.客人们.length)
    ? b.客人们
    : [{ 姓名: b.客户 || '', 电话: b.电话 || '', 身份证: b.身份证 || '' }];
  const 人数 = Math.min(4, Math.max(1, Number(b.人数) || 客人们.length || 1));
  document.getElementById('订人数').value = String(人数);
  document.getElementById('订入住').value = b.入住日 || '';
  document.getElementById('订天数').value = String(Math.max(1, 晚数差(b.入住日, b.离店日) || Number(b.天数) || 1));
  渲染预订客户组(客人们);
  设置预订抽屉渠道(b.渠道 || '电话');
  document.getElementById('订金额').value = b.金额 != null ? String(b.金额) : '';
  document.getElementById('订备注').value = b.备注 || '';
  const 错 = document.getElementById('订错误');
  错.textContent = ''; 错.classList.remove('开');
  重算预订();
  显示预订抽屉(刚挂载);
};
window.关闭预订抽屉 = function() {
  document.getElementById('预订遮罩')?.classList.remove('开');
  const 抽 = document.getElementById('预订抽屉');
  if (抽) { 抽.classList.remove('开'); 抽.setAttribute('aria-hidden', 'true'); }
};
window.选预订渠道 = function(btn) {
  document.querySelectorAll('#订渠道组 .渠道钮').forEach(x => x.setAttribute('aria-pressed', 'false'));
  btn.setAttribute('aria-pressed', 'true');
};
window.重算预订 = function() {
  const inD = document.getElementById('订入住')?.value;
  const 天数 = Math.max(0, Number(document.getElementById('订天数')?.value) || 0);
  const amt = parseFloat(document.getElementById('订金额')?.value) || 0;
  const 农el = document.getElementById('订入住农历');
  if (农el) 农el.textContent = inD ? `农历${农历信息(inD).全称}` : '';
  const 离店 = (inD && 天数 > 0) ? 日租加天(inD, 天数) : '';
  const 离el = document.getElementById('订离店显');
  if (离el) 离el.textContent = 离店 ? `${离店.slice(5).replace('-', '/')} (${天数}晚)` : '—';
  const 总el = document.getElementById('订总额');
  if (总el) 总el.textContent = `¥${数字(amt)}`;
};
window.保存预订 = async function() {
  const 错 = document.getElementById('订错误');
  const 房号 = document.getElementById('订房号').value;
  const 人数 = Math.max(1, Number(document.getElementById('订人数').value) || 1);
  const 入住日 = document.getElementById('订入住').value;
  const 天数 = Number(document.getElementById('订天数').value) || 0;
  const 离店日 = 入住日 && 天数 > 0 ? 日租加天(入住日, 天数) : '';
  const 客人们 = [...document.querySelectorAll('#订客户组容器 .订客户行')].map(行 => ({
    姓名: 行.querySelector('.订名').value.trim(),
    电话: 行.querySelector('.订话').value.trim(),
    身份证: 行.querySelector('.订证').value.trim()
  }));
  const 主 = 客人们[0] || { 姓名: '', 电话: '', 身份证: '' };
  const 渠道 = document.querySelector('#订渠道组 .渠道钮[aria-pressed="true"]')?.textContent || '电话';
  const 金额 = Number(document.getElementById('订金额').value);
  const 定金 = 金额;
  const 备注 = document.getElementById('订备注').value.trim();

  const 缺 = [];
  if (!房号) 缺.push('房间');
  if (!入住日) 缺.push('入住日期');
  if (!(天数 >= 1)) 缺.push('预订天数');
  if (!主.姓名) 缺.push('客户姓名');
  if (!(金额 > 0)) 缺.push('预订金额');
  if (缺.length) { 错.textContent = '请填写：' + 缺.join('、'); 错.classList.add('开'); return; }

  for (let i = 0; i < 客人们.length; i++) {
    const 客 = 客人们[i];
    const 话 = 校验手机号(客.电话);
    if (!话.有效) { 错.textContent = `${客.姓名 || `第 ${i + 1} 位客人`} 手机号${话.原因}`; 错.classList.add('开'); return; }
    const 证 = 校验身份证(客.身份证);
    if (!证.有效) { 错.textContent = `${客.姓名 || `第 ${i + 1} 位客人`} 身份证${证.原因}`; 错.classList.add('开'); return; }
  }

  const 是编辑 = 当前编辑预订id > 0;
  const url = 是编辑 ? `/api/bookings/${当前编辑预订id}` : '/api/bookings';
  const r = await api(url, {
    method: 是编辑 ? 'PUT' : 'POST',
    body: {
      房号, 人数, 天数, 入住日, 离店日,
      客户: 主.姓名, 电话: 主.电话, 身份证: 主.身份证,
      客人们: 客人们.filter(x => x.姓名 || x.电话 || x.身份证),
      渠道, 金额, 定金, 备注
    }
  });
  if (r.错误) { 错.textContent = r.错误; 错.classList.add('开'); return; }
  错.classList.remove('开');
  当前编辑预订id = 0;
  关闭预订抽屉();
  日租页视图 = '预订';
  提示(是编辑 ? `${房号} 预订已更新` : `${房号} 预订已登记`);
  渲染();
};

