// ============ 账单（总账单 + 月度账单） ============
let 账单tab = 读状态('账单tab', '月度账单'); let 汇总类型 = 读状态('汇总类型', '月租'); let 汇总月份 = 读状态('汇总月份', null); let 账单状态筛选 = 读状态('账单状态筛选', '全部');
const 汇总趋势项集 = new Set(['月租', '日租', '支出']); let 汇总趋势跨度 = 读状态('汇总趋势跨度', 6);
let 日租视图 = 读状态('日租视图', '表格'); let 支出视图 = 读状态('支出视图', '表格'); let 日租搜索日 = 读状态('日租搜索日', '');
let 日租姓名筛选 = 读状态('日租姓名筛选', ''); let 日租房号筛选 = 读状态('日租房号筛选', '');   // 只作用在日租的「表格模式」，图表模式按天汇总金额、不看客人
function 保存汇总状态() {
  写状态('账单tab', 账单tab); 写状态('汇总类型', 汇总类型); 写状态('汇总月份', 汇总月份); 写状态('账单状态筛选', 账单状态筛选);
  写状态('汇总趋势跨度', 汇总趋势跨度); 写状态('日租视图', 日租视图); 写状态('支出视图', 支出视图); 写状态('日租搜索日', 日租搜索日);
  写状态('日租姓名筛选', 日租姓名筛选); 写状态('日租房号筛选', 日租房号筛选);
}
async function 渲染账单(容器, ctx) {
  if (!汇总月份) 汇总月份 = 全局.settings.当前月份;
  保存汇总状态();
  if (typeof 写入当前路由 === 'function') 写入当前路由(false);
  const 月 = 汇总月份;
  const reqOpt = ctx && ctx.signal ? { signal: ctx.signal } : undefined;
  const [s, 账单, daily, 支出, 历史汇总] = await Promise.all([
    api(`/api/summary?month=${月}`, reqOpt),
    汇总类型 === '月租' ? api(`/api/bills?month=${月}`, reqOpt) : Promise.resolve(null),
    汇总类型 === '日租' ? api(`/api/daily?month=${月}`, reqOpt) : Promise.resolve(null),
    汇总类型 === '支出' ? api(`/api/transactions?month=${月}`, reqOpt) : Promise.resolve(null),
    api('/api/history', reqOpt).catch(e => { if (e && e.name === 'AbortError') throw e; return []; })
  ]);
  if (ctx && !ctx.有效()) return;
  if (ctx && ctx.标记已写入) ctx.标记已写入();
  let el = document.getElementById('账单tab内容');
  if (!el || !容器.contains(el)) {
    容器.innerHTML = `<div id="账单tab内容"></div>`;
    el = document.getElementById('账单tab内容');
  }

  const 子筛选HTML = `<div class="工具栏" style="margin-bottom:12px">
    <select onchange="汇总类型=this.value;渲染()">
      <option ${汇总类型==='月租'?'selected':''}>月租</option>
      <option ${汇总类型==='日租'?'selected':''}>日租</option>
      <option ${汇总类型==='支出'?'selected':''}>支出</option>
    </select>
    ${汇总类型 === '日租'
      ? `<div class="日期微调">
           <button type="button" onclick="选日租日(加日(日租搜索日||今天(),-1))" title="前一天">‹</button>
           <span class="日期微调字">${日租搜索日 || '全部日期'}<input type="date" data-allow-empty="1" value="${日租搜索日}" onchange="选日租日(this.value)"></span>
           <button type="button" onclick="选日租日(加日(日租搜索日||今天(),1))" title="后一天">›</button>
         </div>
         ${日租搜索日 ? `<button type="button" class="淡操作链" onclick="日租搜索日='';渲染()">× 返回全部</button>` : ''}
         ${日租视图 === '表格' ? `
           <input value="${转义(日租姓名筛选)}" placeholder="客人姓名" style="width:110px" oninput="日租姓名筛选=this.value" onchange="渲染()" onkeydown="if(event.key==='Enter'&&!event.isComposing)渲染()">
           <input value="${转义(日租房号筛选)}" placeholder="房号" style="width:90px" oninput="日租房号筛选=this.value" onchange="渲染()" onkeydown="if(event.key==='Enter'&&!event.isComposing)渲染()">
           ${(日租姓名筛选 || 日租房号筛选) ? `<button class="btn 次" onclick="日租姓名筛选='';日租房号筛选='';渲染()">清空筛选</button>` : ''}` : ''}
         <button class="btn 次" style="margin-left:auto" onclick="日租视图='${日租视图==='表格'?'图表':'表格'}';渲染()">${日租视图==='表格'?'图表模式':'表格模式'}</button>` : ''}
    ${汇总类型 === '月租' ? `<select onchange="账单状态筛选=this.value;渲染()">
      <option value="全部" ${账单状态筛选==='全部'?'selected':''}>全部状态</option>
      <option value="实收" ${账单状态筛选==='实收'?'selected':''}>实收</option>
      <option value="已核收" ${账单状态筛选==='已核收'?'selected':''}>已核收</option>
      <option value="新租" ${账单状态筛选==='新租'?'selected':''}>新租</option>
      <option value="未交" ${账单状态筛选==='未交'?'selected':''}>未交</option>
      <option value="欠款" ${账单状态筛选==='欠款'?'selected':''}>欠款</option>
      <option value="未出租" ${账单状态筛选==='未出租'?'selected':''}>未出租</option>
    </select>` : ''}
    ${汇总类型 === '支出' ? `<button class="btn 次" style="margin-left:auto" onclick="支出视图='${支出视图==='表格'?'图表':'表格'}';渲染()">${支出视图==='表格'?'图表模式':'表格模式'}</button>` : ''}
  </div>`;

  let 明细卡片HTML = '';
  if (汇总类型 === '月租') {
    明细卡片HTML = 月租表HTML(账单, 月, true, 子筛选HTML);
  } else if (汇总类型 === '日租') {
    let dList = daily || [];
    if (日租搜索日) dList = dList.filter(d => d.日期 === 日租搜索日);
    const 姓 = 日租姓名筛选.trim(), 房 = 日租房号筛选.trim();
    const 有筛选 = 日租视图 === '表格' && (姓 || 房);
    const 表格数据 = 有筛选
      ? dList.filter(d => (!姓 || String(d.客人 || '').includes(姓)) && (!房 || String(d.房号 || '').includes(房)))
      : dList;
    const 合计 = (日租视图 === '表格' ? 表格数据 : dList).reduce((sum, d) => sum + (Number(d.金额) || 0), 0);
    const 筛选说明 = 有筛选 ? ` · 筛选${姓 ? ' 客人「' + 转义(姓) + '」' : ''}${房 ? ' 房号「' + 转义(房) + '」' : ''}（${表格数据.length} 条）` : '';
    明细卡片HTML = `<div class="卡片">
      <div class="月租表头行"><h2 style="margin:0">日租（${日租搜索日 ? 中文日期(日租搜索日) : 中文年月(月)}${筛选说明}）${锁定徽章(月)}</h2><div class="月租表统计"><span>合计 <b>${金额HTML(合计)}</b></span></div></div>
      ${子筛选HTML}
      ${日租视图 === '表格' ? 日租表格(表格数据, 月, 日租搜索日, !有筛选) : 日租图表(dList, 月, 日租搜索日)}
    </div>`;
  } else {
    const tList = 支出 || [];
    const 合计 = tList.reduce((sum, t) => sum + (Number(t.金额) || 0), 0);
    明细卡片HTML = `<div class="卡片">
      <div class="月租表头行"><h2 style="margin:0">支出（${月}）${锁定徽章(月)}</h2><div class="月租表统计"><span>合计 <b>${金额HTML(合计)}</b></span></div></div>
      ${子筛选HTML}
      ${支出视图 === '图表' ? 支出图表(tList, 月) : `<div class="表格容器"><table><tr><th>日期</th><th>事项</th><th class="数字">金额</th><th>备注</th></tr>
        ${tList.map(t => `<tr><td>${转义(t.日期)}</td><td>${转义(t.事项)}</td><td class="数字">${数字(t.金额)}</td><td>${转义(t.备注||'')}</td></tr>`).join('') || '<tr><td colspan="4" class="空">暂无支出</td></tr>'}
      </table></div>`}</div>`;
  }

  const 总收入 = (Number(s.月租已收) || 0) + (Number(s.日租已收) || 0);
  const 总支出 = (Number(s.支出) || 0) + (Number(s.工资) || 0);
  const 占比 = (v, 基准) => 基准 > 0 ? Math.min(100, Math.round((Number(v) || 0) / 基准 * 100)) : 0;
  const 支出基准 = 总收入 > 0 ? 总收入 : 总支出;

  el.innerHTML = `
    <div class="总账单主卡">
      <div class="总账单左">
        <div class="总账单左顶">
          <div class="总账单左标"><span>总账单</span>${锁定徽章(月)}</div>
          <div class="深色月切" id="汇总主月切">
            <button type="button" onclick="汇总月份=加月('${月}',-1);渲染()" title="上月">‹</button>
            <span class="深色月字">${中文年月(月)}<input type="month" value="${月}" onchange="汇总月份=this.value;渲染()"></span>
            <button type="button" onclick="汇总月份=加月('${月}',1);渲染()" title="次月">›</button>
          </div>
        </div>
        <div class="总账单净区">
          <div class="净标">净收支</div>
          <div class="净数"><span class="币">¥</span><b>${千分位(s.合计)}</b></div>
          <div class="净副">收入 ${千分位(总收入)}　支出 ${千分位(总支出)}</div>
        </div>
      </div>
      <div class="总账单右">
        <div class="总账单右顶">
          <button type="button" class="淡操作链" onclick="汇总月份=全局.settings.当前月份;渲染()">本月</button>
          <button type="button" class="淡操作链" onclick="打开分享账单弹窗('${月}')">分享账单</button>
          <button type="button" class="黑胶囊钮" onclick="显示全部账单()">全部账单</button>
        </div>
        <div class="总账单两列">
          <div class="总账单列">
            <div class="总账单列头"><span>收入</span><b>¥${千分位(总收入)}</b></div>
            <div class="总账单细项">
              <div class="总账单细名">月租已收</div>
              <div class="总账单细数"><span class="币">¥</span><b>${千分位(s.月租已收)}</b></div>
              <div class="细比例轨"><i class="绿" style="width:${占比(s.月租已收, 总收入)}%"></i></div>
            </div>
            <div class="总账单细项">
              <div class="总账单细名">日租已收</div>
              <div class="总账单细数"><span class="币">¥</span><b>${千分位(s.日租已收)}</b></div>
              <div class="细比例轨"><i class="绿" style="width:${占比(s.日租已收, 总收入)}%"></i></div>
            </div>
          </div>
          <div class="总账单列">
            <div class="总账单列头"><span>支出</span><b>¥${千分位(总支出)}</b></div>
            <div class="总账单细项">
              <div class="总账单细名">支出</div>
              <div class="总账单细数"><span class="币">¥</span><b>${千分位(s.支出)}</b></div>
              <div class="细比例轨"><i class="红" style="width:${占比(s.支出, 支出基准)}%"></i></div>
            </div>
            <div class="总账单细项">
              <div class="总账单细名">工资</div>
              <div class="总账单细数"><span class="币">¥</span><b>${千分位(s.工资)}</b></div>
              <div class="细比例轨"><i class="红" style="width:${占比(s.工资, 支出基准)}%"></i></div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="卡片 趋势卡" id="汇总对比趋势区"></div>
    ${明细卡片HTML}`;
  const 历史map = new Map((Array.isArray(历史汇总) ? 历史汇总 : []).map(r => [r.月份, r]));
  // 确保当前正在看的基准月也在对比数据集里（尚未切月的当月直接用实时 summary s）
  if (!历史map.has(月)) {
    历史map.set(月, { 月份: 月, 月租总收: s.月租已收 || 0, 日租总收: s.日租已收 || 0, 支出原始: s.支出 || 0, 工资: s.工资 || 0 });
  }
  window._汇总历史缓存 = [...历史map.values()];
  window._汇总基准月 = 月;
  const 顶栏槽 = typeof document !== 'undefined' ? document.getElementById('顶栏汇总月切') : null;
  if (顶栏槽) {
    顶栏槽.innerHTML = `<div class="日期微调"><button type="button" onclick="汇总月份=加月('${月}',-1);渲染()" title="上月">‹</button><span class="日期微调字"><span>${中文年月(月)}</span><input type="month" value="${月}" onchange="汇总月份=this.value;渲染()"></span><button type="button" onclick="汇总月份=加月('${月}',1);渲染()" title="次月">›</button></div>`;
  }
  if (typeof window.刷新汇总顶栏月切 === 'function') window.刷新汇总顶栏月切();
  渲染汇总对比图();
  if (typeof window !== 'undefined') {
    (window.requestIdleCallback || (fn => setTimeout(fn, 120)))(() => {
      if (typeof 确保AI分析抽屉DOM === 'function') 确保AI分析抽屉DOM();
    });
  }
}
window.刷新汇总顶栏月切 = function() {
  if (typeof document === 'undefined') return;
  const 顶栏槽 = document.getElementById('顶栏汇总月切');
  if (!顶栏槽) return;
  if (typeof 当前页 !== 'undefined' && 当前页 !== '月度账单') { 顶栏槽.hidden = true; return; }
  const 主月切 = document.getElementById('汇总主月切');
  if (!主月切 || typeof 主月切.getBoundingClientRect !== 'function') { 顶栏槽.hidden = true; return; }
  const rect = 主月切.getBoundingClientRect();
  顶栏槽.hidden = rect.bottom > 62;
};
window.切汇总趋势项 = function(项) {
  if (汇总趋势项集.has(项)) {
    if (汇总趋势项集.size <= 1) { 提示('至少保留一条曲线'); return; }
    汇总趋势项集.delete(项);
  } else {
    汇总趋势项集.add(项);
  }
  渲染汇总对比图();
};
window.切汇总趋势跨度 = function(跨度) { 汇总趋势跨度 = 跨度; 渲染汇总对比图(); };
function 渲染汇总对比图() {
  const 区 = document.getElementById('汇总对比趋势区');
  if (!区) return;
  const 基准月 = window._汇总基准月 || 全局.settings.当前月份;
  const 按月全 = [...(window._汇总历史缓存 || [])].sort((a, b) => String(a.月份).localeCompare(String(b.月份)));
  const 截取 = 汇总趋势跨度 > 0 ? 按月全.filter(r => r.月份 <= 基准月).slice(-汇总趋势跨度) : 按月全.filter(r => r.月份 <= 基准月);
  const 全部序列 = [
    { 键: '月租', 名称: '月租总收', 颜色: '#2D6A4F', 数据: 截取.map(r => Number(r.月租总收) || 0) },
    { 键: '日租', 名称: '日租总收', 颜色: '#6B5EA8', 数据: 截取.map(r => Number(r.日租总收) || 0) },
    { 键: '支出', 名称: '支出（含工资）', 颜色: '#C94A6A', 数据: 截取.map(r => (Number(r.支出原始) || 0) + (Number(r.工资) || 0)) },
  ];
  const 序列们 = 全部序列.filter(s => 汇总趋势项集.has(s.键));
  const 标题 = 序列们.length === 1 ? `${序列们[0].名称}趋势` : '月度收支趋势';

  const 开关HTML = `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
    <div class="分段操作栏">
      <button type="button" class="分段钮 绿 ${汇总趋势项集.has('月租')?'激活':''}" onclick="切汇总趋势项('月租')">月租</button>
      <button type="button" class="分段钮 紫 ${汇总趋势项集.has('日租')?'激活':''}" onclick="切汇总趋势项('日租')">日租</button>
      <button type="button" class="分段钮 红 ${汇总趋势项集.has('支出')?'激活':''}" onclick="切汇总趋势项('支出')">支出</button>
    </div>
    <div class="分段操作栏">
      <button type="button" class="分段钮 ${汇总趋势跨度===3?'激活':''}" onclick="切汇总趋势跨度(3)">3月</button>
      <button type="button" class="分段钮 ${汇总趋势跨度===6?'激活':''}" onclick="切汇总趋势跨度(6)">6月</button>
      <button type="button" class="分段钮 ${汇总趋势跨度===12?'激活':''}" onclick="切汇总趋势跨度(12)">12月</button>
      <button type="button" class="分段钮 ${汇总趋势跨度===0?'激活':''}" onclick="切汇总趋势跨度(0)">全部</button>
    </div>
  </div>`;

  绘制趋势图(区, {
    标题,
    开关HTML,
    标签列表: 截取.map(r => r.月份),
    序列们,
  });
}
let 账单月份筛选 = 读状态('账单月份筛选', ''); let 账单盈亏筛选 = 读状态('账单盈亏筛选', '全部'); let 账单排序字段 = 读状态('账单排序字段', ''); let 全部趋势模式 = 读状态('全部趋势模式', '累计');
let 账单页 = 读状态('账单页', 1); let 账单每页 = Number(localStorage.getItem('账单每页')) || 50;
window.显示全部账单 = async function() {
  const el = document.getElementById('账单tab内容');
  if (!el) return;
  // 实时历史汇总：改历史数据后自动联动（后端 /api/history 按 summary 同一口径现算，不再读切月固化的快照）
  const 结果 = await api('/api/history');
  const 设置对象 = (typeof 全局 !== 'undefined' && 全局 && 全局.settings) ? 全局.settings : null;
  for (const r of 结果) {
    r.支出 = r.支出原始 || 0; // 支出（写死月已在后端减掉工资 4000，实时月为流水真实支出）
    r.利润 = (r.月租总收 || 0) + (r.日租总收 || 0) - r.支出 - (r.工资 || 0); // 利润（毛利）= 月租 + 日租 − 支出 − 工资
    r.房租支出 = 算月房租成本(r.月份, 设置对象);
    r.净利润 = r.利润 - r.房租支出; // 净利润（纯利润）= 利润 − 房租支出
  }
  window.全部账单数据 = 结果;
  el.innerHTML = `<div class="卡片 利润总览卡" id="全部账单透视区"></div>
    <div class="卡片 趋势卡" id="全部账单趋势区"></div>
    <div class="卡片">
      <div class="账单筛栏">
        <h2 style="margin:0">全部账单</h2>
        <div class="账单筛组">
          <div class="日期微调">
            <button type="button" onclick="步进全部账单月(-1)" title="上月">‹</button>
            <span class="日期微调字"><span id="账单月份搜字">${账单月份筛选 ? 中文年月(账单月份筛选) : '全部月份'}</span><input type="month" id="账单月份搜" data-allow-empty="1" value="${账单月份筛选}" onchange="设置全部账单月(this.value)"></span>
            <button type="button" onclick="步进全部账单月(1)" title="下月">›</button>
          </div>
          <button type="button" id="账单清月钮" class="淡操作链" style="${账单月份筛选 ? '' : 'display:none'}" onclick="设置全部账单月('')">× 返回全部</button>
          <select id="账单每页选" class="账单选框" onchange="账单每页=Number(this.value)||50;localStorage.setItem('账单每页',String(账单每页));账单页=1;渲染全部账单表()" title="每页显示条数">
            ${[20, 50, 100, 500].map(n => `<option value="${n}" ${账单每页===n?'selected':''}>${n} 条/页</option>`).join('')}
          </select>
          <select id="账单盈亏筛" class="账单选框" onchange="账单盈亏筛选=this.value;账单页=1;渲染全部账单表()">
            <option value="全部" ${账单盈亏筛选==='全部'?'selected':''}>全部</option>
            <option value="盈利" ${账单盈亏筛选==='盈利'?'selected':''}>盈利</option>
            <option value="亏本" ${账单盈亏筛选==='亏本'?'selected':''}>亏本</option>
          </select>
          <select id="账单排序选" class="账单选框" onchange="账单排序字段=this.value;账单页=1;渲染全部账单表()">
            <option value="" ${账单排序字段===''?'selected':''}>默认排序</option>
            <option value="净利润" ${账单排序字段==='净利润'?'selected':''}>按净利润</option>
            <option value="日租" ${账单排序字段==='日租'?'selected':''}>按日租</option>
            <option value="月租" ${账单排序字段==='月租'?'selected':''}>按月租</option>
            <option value="支出" ${账单排序字段==='支出'?'selected':''}>按支出</option>
          </select>
        </div>
      </div>
      <div id="全部账单表区"></div>
      <div id="全部账单分页" class="抄表分页"></div>
    </div>`;
  渲染全部账单表();
};
window.设置全部账单月 = function(v) {
  账单月份筛选 = v || '';
  账单页 = 1;
  const inp = document.getElementById('账单月份搜');
  const z = document.getElementById('账单月份搜字');
  const q = document.getElementById('账单清月钮');
  if (inp) inp.value = 账单月份筛选;
  if (z) z.textContent = 账单月份筛选 ? 中文年月(账单月份筛选) : '全部月份';
  if (q) q.style.display = 账单月份筛选 ? '' : 'none';
  渲染全部账单表();
};
window.步进全部账单月 = function(差) {
  const 基 = 账单月份筛选 || (全局.settings && 全局.settings.当前月份) || 今天().slice(0, 7);
  设置全部账单月(typeof 加月 === 'function' ? 加月(基, 差) : 基);
};
window.切全部账单页 = function(目标) {
  账单页 = Math.max(1, Number(目标) || 1);
  渲染全部账单表();
};
window.渲染全部账单表 = function() {
  写状态('账单月份筛选', 账单月份筛选);
  写状态('账单盈亏筛选', 账单盈亏筛选);
  写状态('账单排序字段', 账单排序字段);
  写状态('全部趋势模式', 全部趋势模式);
  写状态('账单页', 账单页);
  const 数据 = window.全部账单数据 || [];
  let 列表 = 数据;
  if (账单月份筛选) 列表 = 列表.filter(r => r.月份 === 账单月份筛选);
  if (账单盈亏筛选 === '盈利') 列表 = 列表.filter(r => r.净利润 >= 0);
  if (账单盈亏筛选 === '亏本') 列表 = 列表.filter(r => r.净利润 < 0);
  if (账单排序字段) {
    const 字段 = { '净利润': '净利润', '日租': '日租总收', '月租': '月租总收', '支出': '支出' }[账单排序字段];
    列表 = [...列表].sort((a, b) => (b[字段] || 0) - (a[字段] || 0));
  }
  const 总数 = 列表.length;
  const 总页 = Math.max(1, Math.ceil(总数 / 账单每页));
  if (账单页 > 总页) 账单页 = 总页;
  const 页列表 = 列表.slice((账单页 - 1) * 账单每页, 账单页 * 账单每页);
  const 表区 = document.getElementById('全部账单表区');
  if (表区) {
    表区.innerHTML = `<div class="表格容器"><table class="斑马">
      <tr><th>月份</th><th class="数字">月租总收</th><th class="数字">日租总收</th><th class="数字">支出</th><th class="数字">工资</th><th class="数字">利润</th><th class="数字">房租支出</th><th class="数字">净利润</th></tr>
      ${页列表.map(r => `<tr><td><b>${r.月份}</b></td><td class="数字">¥${数字(r.月租总收)}</td><td class="数字">¥${数字(r.日租总收)}</td><td class="数字">¥${数字(r.支出)}</td><td class="数字">¥${数字(r.工资)}</td><td class="数字">¥${数字(r.利润)}</td><td class="数字">¥${数字(r.房租支出)}</td><td class="数字">¥${数字(r.净利润)}</td></tr>`).join('')}
      ${页列表.length?'':'<tr><td colspan="8" class="空">无匹配数据</td></tr>'}
    </table></div>`;
  }
  const 分页区 = document.getElementById('全部账单分页');
  if (分页区) {
    if (总页 <= 1) {
      分页区.innerHTML = '';
    } else {
      分页区.innerHTML = `
        <span class="抄表分页信息">共 ${总数} 条 · 第 ${账单页} / ${总页} 页</span>
        <div class="抄表分页钮组">
          <button type="button" class="btn 次 小" ${账单页<=1?'disabled':''} onclick="切全部账单页(${账单页-1})">上一页</button>
          <button type="button" class="btn 次 小" ${账单页>=总页?'disabled':''} onclick="切全部账单页(${账单页+1})">下一页</button>
        </div>`;
    }
  }
  const 透视区 = document.getElementById('全部账单透视区');
  if (透视区) {
    const 总利润 = 列表.reduce((s, r) => s + r.利润, 0);
    const 房租支出之和 = 列表.reduce((s, r) => s + r.房租支出, 0);
    const 总净利润 = 列表.reduce((s, r) => s + r.净利润, 0);
    const 净利正 = Math.max(0, 总净利润);
    const 构成基数 = 净利正 + Math.max(0, 房租支出之和);
    const 净利比 = 构成基数 > 0 ? Math.round(净利正 / 构成基数 * 1000) / 10 : 0;
    const 房租比 = 构成基数 > 0 ? Math.round((100 - 净利比) * 10) / 10 : 0;
    透视区.innerHTML = `
      <div class="利润总览头" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
        <span>利润总览（累计）</span>
        <button type="button" class="黑胶囊钮" onclick="账单tab='总账单';渲染()">返回</button>
      </div>
      <div class="利润三栏">
        <div class="利润栏">
          <div class="利润栏标">净利润</div>
          <div class="利润主数"><span class="币">¥</span><b>${千分位(总净利润)}</b></div>
          <div class="利润占比字">占总利润 ${净利比.toFixed(1)}%</div>
        </div>
        <div class="利润栏">
          <div class="利润栏标"><i class="深"></i>总利润</div>
          <div class="利润副数"><span class="币">¥</span><b>${千分位(总利润)}</b></div>
        </div>
        <div class="利润栏">
          <div class="利润栏标"><i class="浅"></i>房租支出之和</div>
          <div class="利润副数"><span class="币">¥</span><b>${千分位(房租支出之和)}</b></div>
        </div>
      </div>
      <div class="通栏比例条">
        <span class="主段" style="width:${净利比}%"></span>
        <span class="副段" style="width:${房租比}%"></span>
      </div>
      <div class="通栏图例">
        <span class="项" style="width:${Math.max(18, Math.min(82, 净利比))}%"><i class="深"></i>净利润 ${净利比.toFixed(1)}%</span>
        <span class="项"><i class="浅"></i>房租支出 ${房租比.toFixed(1)}%</span>
      </div>`;
  }
  渲染全部账单趋势图(列表);
};

function 渲染全部账单趋势图(列表) {
  const 区 = document.getElementById('全部账单趋势区');
  if (!区) return;
  const 按月 = [...列表].sort((a, b) => String(a.月份).localeCompare(String(b.月份)));
  let 线1名, 线2名, 序列1 = [], 序列2 = [];
  if (全部趋势模式 === '累计') {
    线1名 = '累计总利润'; 线2名 = '累计净利润';
    let 累1 = 0, 累2 = 0;
    for (const r of 按月) {
      累1 += r.利润 || 0;
      累2 += r.净利润 || 0;
      序列1.push(累1);
      序列2.push(累2);
    }
  } else {
    线1名 = '月总收入'; 线2名 = '月总支出';
    for (const r of 按月) {
      序列1.push((r.月租总收 || 0) + (r.日租总收 || 0));
      序列2.push((r.支出 || 0) + (r.工资 || 0) + (r.房租支出 || 0));
    }
  }
  const 开关HTML = `<div class="分段操作栏">
    <button type="button" class="分段钮 绿 ${全部趋势模式==='累计'?'激活':''}" onclick="切全部趋势('累计')">累计利润</button>
    <button type="button" class="分段钮 ${全部趋势模式==='月度'?'激活':''}" onclick="切全部趋势('月度')">月度收支</button>
  </div>`;
  绘制趋势图(区, {
    标题: '收支与利润趋势',
    开关HTML,
    标签列表: 按月.map(r => r.月份),
    序列们: [
      { 名称: 线1名, 颜色: '#2D6A4F', 数据: 序列1 },
      { 名称: 线2名, 颜色: '#C94A6A', 数据: 序列2 },
    ],
  });
}
window.切全部趋势 = function(模式) { 全部趋势模式 = 模式; 渲染全部账单表(); };
// 日租按天搜索：选了哪天就把月份一起跳过去，免得选的日子不在当前月、结果一条都搜不出来
window.选日租日 = function(值) {
  日租搜索日 = 值 || '';
  if (日租搜索日) 汇总月份 = 日租搜索日.slice(0, 7);
  渲染();
};
window.删除账单 = async function(房号, 月份) {
  if (!await 询问确认('删除账单', `确定删除 ${转义(房号)} ${月份} 的账单记录？<br>若有上月结转欠款，会保留结转、只清空本月操作（追缴/核收/滚存/损耗）。`)) return;
  const r = await api(`/api/bills?房号=${encodeURIComponent(房号)}&月份=${encodeURIComponent(月份)}`, { method: 'DELETE' });
  if (!r || r.错误) { 提示((r && r.错误) || '删除账单失败'); return; }
  提示(r.保留结转 ? '已清空本月操作（保留上月结转）' : '已删除'); 渲染();
};
const 展开前任键 = new Set();
window.切换前任展开 = function(键) {
  if (展开前任键.has(键)) 展开前任键.delete(键);
  else 展开前任键.add(键);
  渲染();
};
// 月租表（独立导航页「月租」可编辑；「汇总」页引用为只读）
function 月租表HTML(账单, 月, 只读, 嵌入工具栏 = '') {
  const 在租账单 = 账单.filter(b => b.状态 !== '未出租');
  const 目标月 = String(月 || '').slice(0, 7);
  const 应收分 = 在租账单.reduce((s, b) => {
    if (b.状态 === '已退房' && String(b.退房日期 || '').slice(0, 7) === 目标月) {
      const 本实收 = (Number(b.实收) || 0) + (Number(b.补缴) || 0) + (Number(b.新收押金) || 0) + (Number(b.预缴) || 0);
      if (本实收 <= 0) return s;
    }
    return s + Math.round((Number(b.应付租金) || 0) * 100);
  }, 0);
  const 实收分 = 在租账单.reduce((s, b) => {
    const 前任分 = Array.isArray(b.前任退房) ? b.前任退房.reduce((ps, p) => ps + Math.round(((Number(p.实收) || 0) + (Number(p.补缴) || 0) + (Number(p.新收押金) || 0) + (Number(p.预缴) || 0)) * 100), 0) : 0;
    return s + Math.round(((Number(b.实收) || 0) + (Number(b.补缴) || 0) + (Number(b.新收押金) || 0) + (Number(b.预缴) || 0)) * 100) + 前任分;
  }, 0);
  const 未收分 = 在租账单.reduce((s, b) => {
    if (b.状态 === '已核收' || b.状态 === '已退房') return s;
    if (b.状态 === '欠款') return s + Math.max(0, Math.round((Number(b.欠款) || 0) * 100));
    return s + Math.max(0, Math.round((Number(b.应付租金) || 0) * 100));
  }, 0);
  const 应收 = 应收分 / 100;
  const 实收 = 实收分 / 100;
  const 未收 = 未收分 / 100;
  const 进度 = 应收 > 0 ? Math.min(100, Math.round((实收 / 应收) * 100)) : 0;
  const 行有实收 = b => {
    if (!b || b.状态 === '未出租') return false;
    const 本行 = (Number(b.实收) || 0) + (Number(b.补缴) || 0) + (Number(b.新收押金) || 0) + (Number(b.预缴) || 0);
    if (本行 > 0) return true;
    return Array.isArray(b.前任退房) && b.前任退房.some(p => ((Number(p.实收) || 0) + (Number(p.补缴) || 0) + (Number(p.新收押金) || 0) + (Number(p.预缴) || 0)) > 0);
  };
  const 显示账单 = 账单状态筛选 === '全部'
    ? 账单
    : (账单状态筛选 === '实收'
      ? 账单.filter(行有实收)
      : (账单状态筛选 === '新租'
        ? 账单.filter(b => b.当月新租 && b.状态 !== '未出租' && b.状态 !== '已退房')
        : (账单状态筛选 === '已退房'
          ? 账单.filter(b => b.状态 === '已退房' || (Array.isArray(b.前任退房) && b.前任退房.length > 0))
          : 账单.filter(b => b.状态 === 账单状态筛选))));
  const 倒补状态HTML = (条, 可操作) => {
    const 态 = 条 && 条.倒补状态;
    if (!态) return '';
    if (态 === '待补缴') {
      const 钮 = (可操作 && 条.退房id)
        ? `<button type="button" class="前任折叠钮 待补钮" onclick="打开退房补缴弹窗(${Number(条.退房id)},'${转义(月)}')">处理</button>`
        : '';
      return ` <span style="color:var(--红);font-size:var(--fs-xs);font-weight:600">待补¥${数字(条.倒补应补 || 0)}</span>${钮}`;
    }
    if (态 === '已核收') {
      return ` <span style="color:var(--绿);font-size:var(--fs-xs)">补缴已收¥${数字(条.倒补实收 || 0)}</span>`;
    }
    if (态 === '已平账') {
      return ` <span style="color:var(--次文字);font-size:var(--fs-xs)">补缴¥${数字(条.倒补应补 || 0)}已平账</span>`;
    }
    return '';
  };
  const 有押金 = 显示账单.some(b => (b.新收押金 || 0) > 0);
  const 显示操作列 = !只读 && 启用删除;
  const 总列数 = 9 + (有押金 ? 1 : 0) + (显示操作列 ? 1 : 0);
  return `<div class="卡片">
    <div class="月租表头行">
      <h2 style="margin:0">月租账单（${月}）${锁定徽章(月)} <span style="font-size:var(--fs-xs);font-weight:400;color:var(--次文字);margin-left:6px">单位：元</span></h2>
      <div class="月租表统计">
        <span>应付 <b>${数字(应收)}</b></span>
        <span>已收 <b style="color:var(--绿)">${数字(实收)}</b></span>
        <span>未收 <b style="color:${未收 > 0 ? 'var(--红)' : 'var(--次文字)'}">${数字(未收)}</b></span>
        <span>${进度}%</span>
      </div>
    </div>
    <div class="进度条底"><div class="进度条填" style="width:${进度}%"></div></div>
    ${嵌入工具栏}
    <div class="表格容器"><table>
      <tr><th>房号</th><th>状态</th><th>交租日期</th><th class="数字">房租</th>${有押金 ? '<th class="数字">新收押金</th>' : ''}<th class="数字">管理费</th><th class="数字">水费</th><th class="数字">电费</th><th class="数字">欠费滚存</th><th class="数字">实收</th>${显示操作列 ? '<th></th>' : ''}</tr>
    ${显示账单.map(b => {
      const 未出租 = b.状态 === '未出租';
      if (未出租) {
        return `<tr><td><b style="color:var(--次文字)">${转义(b.房号)}</b></td><td colspan="${总列数 - 1}" style="color:var(--次文字)">${状态徽章('未出租')}</td></tr>`;
      }
      const 已退房 = b.状态 === '已退房';
      const 空列 = 已退房 && !b.可计算 && b.房租 == null;
      const 显示状态 = (已退房 && b.当月状态 && b.退房日期 && String(b.退房日期).slice(0, 7) > 月) ? b.当月状态 : b.状态;
      const 是新租 = !已退房 && b.当月新租;
      const 徽章HTML = 是新租 ? '<span class="徽章 新租">新租</span>' : 状态徽章(显示状态);
      const 欠款数 = !空列 && b.欠款 > 0 ? Number(b.欠款) : 0;
      const 押金欠 = !空列 && Number(b.押金未付) > 0 ? Number(b.押金未付) : 0;
      const 欠款提示 = [欠款数 > 0 ? `欠${数字(欠款数)}` : '', 押金欠 > 0 ? `押金欠${数字(押金欠)}` : ''].filter(Boolean).join(' · ');
      const 操作 = !显示操作列 ? '' : (已退房 ? '<td></td>' : `<td class="操作列">${行删钮HTML(`删除账单('${转义(b.房号)}','${月}')`)}</td>`);
      const 房租列 = 空列 ? '—' : (b.房租已预缴 ? '<span class="已预缴">已预缴</span>' : 数字(b.房租));
      const 管理费列 = 空列 ? '—' : (b.管理费已预缴 ? '<span class="已预缴">已预缴</span>' : 数字(b.管理费));
      const 当月实收 = (b.实收 || 0) + (b.补缴 || 0) + (b.新收押金 || 0) + (b.预缴 || 0);
      const 前任列表 = Array.isArray(b.前任退房) ? b.前任退房 : [];
      const 有前任待补 = 前任列表.some(p => p.倒补状态 === '待补缴');
      const 键 = `${月}_${b.房号}`;
      const 已展开 = 展开前任键.has(键);
      const 可操作倒补 = !只读 && !月份锁定(月);
      const 主倒补 = 已退房 ? 倒补状态HTML(b, 可操作倒补) : '';
      const 交租日期列 = 空列 ? (b.退房日期 ? `${转义(b.退房日期)} 退` : '—') : 转义(b.交租日期 || '');
      const 折叠钮 = 前任列表.length ? `<button type="button" class="前任折叠钮${有前任待补 ? ' 有待补' : ''}" data-key="${转义(键)}" onclick="切换前任展开(this.dataset.key)" title="查看前任退房记录">${已展开 ? '▾' : '▸'} 前任(${前任列表.length})${有前任待补 ? '·待补' : ''}</button>` : '';
      const 账注 = String(b.账务备注 || '').trim();
      const 账注钮 = 账注
        ? `<button type="button" class="账注徽章" data-note-kind="bill" data-room="${转义(b.房号)}" data-month="${转义(月)}" data-note="${转义(账注)}" onclick="点击行账务备注(this, event)" title="查看或编辑账务备注">注</button>`
        : `<button type="button" class="账注轻钮" data-note-kind="bill" data-room="${转义(b.房号)}" data-month="${转义(月)}" data-note="" onclick="点击行账务备注(this, event)" title="添加账务备注">注+</button>`;
      const 主行属性 = `data-note-kind="bill" data-room="${转义(b.房号)}" data-month="${转义(月)}"${账注 ? ` data-acct-note="${转义(账注)}" data-acct-note-title="${转义(`${b.房号} · ${月} 账务备注`)}"` : ''}`;
      const 主行 = `<tr${账注 ? ' class="有账务备注"' : ''} ${主行属性}><td><b>${转义(b.房号)}</b>${账注钮}${折叠钮}</td><td>${徽章HTML}${主倒补}${欠款提示 ? ` <span style="color:var(--红);font-size:var(--fs-xs);font-variant-numeric:tabular-nums">${欠款提示}</span>` : ''}</td><td style="color:var(--次文字);font-variant-numeric:tabular-nums">${交租日期列}</td><td class="数字">${房租列}</td>${有押金 ? `<td class="数字">${空列 ? '—' : (b.新收押金 ? 数字(b.新收押金) : '')}</td>` : ''}<td class="数字">${管理费列}</td><td class="数字">${空列 ? '—' : 数字(b.水费)}</td><td class="数字">${空列 ? '—' : 数字(b.电费)}</td><td class="数字">${空列 ? '—' : (b.结转 ? 数字(b.结转) : '')}</td><td class="数字">${当月实收 > 0 ? 数字(当月实收) : '<span style="color:var(--次文字)">—</span>'}</td>${操作}</tr>`;
      const 子行们 = (前任列表.length && 已展开) ? 前任列表.map(p => {
        const 前实收 = (p.实收 || 0) + (p.补缴 || 0) + (p.新收押金 || 0) + (p.预缴 || 0);
        const 跨月空 = Boolean(p.跨月倒补);
        const 退注 = (!p.倒补状态 && Number(p.退入金额) > 0) ? ` <span style="color:var(--次文字);font-size:var(--fs-xs)">(退¥${数字(p.退入金额)})</span>` : '';
        const 子倒补 = 倒补状态HTML(p, 可操作倒补);
        const 前注 = String(p.账务备注 || '').trim();
        const 前注钮 = p.退房id
          ? (前注
            ? `<button type="button" class="账注徽章" data-note-kind="checkout" data-checkout-id="${Number(p.退房id)}" data-room="${转义(b.房号)}" data-note="${转义(前注)}" onclick="点击行账务备注(this, event)" title="查看或编辑退房账务备注">注</button>`
            : `<button type="button" class="账注轻钮" data-note-kind="checkout" data-checkout-id="${Number(p.退房id)}" data-room="${转义(b.房号)}" data-note="" onclick="点击行账务备注(this, event)" title="添加账务备注">注+</button>`)
          : '';
        const 子行属性 = p.退房id
          ? `data-note-kind="checkout" data-checkout-id="${Number(p.退房id)}" data-room="${转义(b.房号)}"${前注 ? ` data-acct-note="${转义(前注)}" data-acct-note-title="${转义(`${b.房号}（前任退房 · ${p.退房日期 || 月}）账务备注`)}"` : ''}`
          : '';
        return `<tr class="前任退房子行${前注 ? ' 有账务备注' : ''}" ${子行属性}><td><span class="前任子标">前任 ${转义(p.租客 || '—')}</span>${前注钮}</td><td>${状态徽章('已退房')}${子倒补}${退注}</td><td style="color:var(--次文字);font-variant-numeric:tabular-nums">${转义(p.退房日期 || p.交租日期 || '')}</td><td class="数字">${跨月空 ? '—' : 数字(p.房租 || 0)}</td>${有押金 ? `<td class="数字">${!跨月空 && p.新收押金 ? 数字(p.新收押金) : ''}</td>` : ''}<td class="数字">${跨月空 ? '—' : 数字(p.管理费 || 0)}</td><td class="数字">${跨月空 ? '—' : 数字(p.水费 || 0)}</td><td class="数字">${跨月空 ? '—' : 数字(p.电费 || 0)}</td><td class="数字">${!跨月空 && p.结转 ? 数字(p.结转) : ''}</td><td class="数字">${前实收 > 0 ? 数字(前实收) : '<span style="color:var(--次文字)">—</span>'}</td>${显示操作列 ? '<td></td>' : ''}</tr>`;
      }).join('') : '';
      return 主行 + 子行们;
    }).join('')}</table></div></div>`;
}
async function 渲染月租(容器, ctx) {
  写状态('账单状态筛选', 账单状态筛选);
  if (typeof 写入当前路由 === 'function') 写入当前路由(false);
  const 月 = 全局.settings.当前月份;
  const reqOpt = ctx && ctx.signal ? { signal: ctx.signal } : undefined;
  const 账单 = await api(`/api/bills?month=${月}`, reqOpt);
  if (ctx && !ctx.有效()) return;
  if (ctx && ctx.标记已写入) ctx.标记已写入();
  const 工具栏HTML = `<div class="工具栏" style="margin-top:12px;margin-bottom:12px">
      <select onchange="账单状态筛选=this.value;渲染()">
        <option value="全部" ${账单状态筛选==='全部'?'selected':''}>全部状态</option>
        <option value="实收" ${账单状态筛选==='实收'?'selected':''}>实收</option>
        <option value="已核收" ${账单状态筛选==='已核收'?'selected':''}>已核收</option>
        <option value="新租" ${账单状态筛选==='新租'?'selected':''}>新租</option>
        <option value="未交" ${账单状态筛选==='未交'?'selected':''}>未交</option>
        <option value="欠款" ${账单状态筛选==='欠款'?'selected':''}>欠款</option>
        <option value="已退房" ${账单状态筛选==='已退房'?'selected':''}>已退房</option>
        <option value="未出租" ${账单状态筛选==='未出租'?'selected':''}>未出租</option>
      </select>
      ${删除模式开关HTML()}
    </div>`;
  容器.innerHTML = 月租表HTML(账单, 月, false, 工具栏HTML);
}

// 日租表按实时日期封顶：当月只出到今天为止的日子（没到的日子不显示），历史月出整月。指定搜索日就只出那一天。
function 月内日期们(月, 单日) {
  if (单日) return [单日];
  if (!月) return [];
  const [年, 月数] = String(月).split('-').map(Number);
  const 天数 = new Date(年, 月数, 0).getDate(); // 第 0 天 = 上月末日，即本月总天数
  let 止日 = 天数;
  if (月 === 今天().slice(0, 7)) { // 只看当月：以实时日期封顶
    const 今天日 = Number(今天().slice(8, 10));
    if (!isNaN(今天日)) 止日 = Math.min(天数, 今天日);
  }
  return Array.from({ length: 止日 }, (_, i) => `${月}-${String(i + 1).padStart(2, '0')}`);
}
function 按日期分组(daily) {
  const 按日 = {};
  for (const d of daily) (按日[d.日期] = 按日[d.日期] || []).push(d);
  return 按日;
}
// 日租表格模式：完整字段列表。空白天只显示日期，其余列留空
// 补空白=false 用于「按姓名/房号筛选」时：只列命中的记录，不再把整月没客人的天也铺出来
function 日租表格(daily, 月, 单日, 补空白 = true) {
  if (!补空白) {
    const 命中 = [...daily].sort((a, b) => (a.日期 || '').localeCompare(b.日期 || '') || a.id - b.id);
    return `<div class="表格容器"><table><tr><th>日期</th><th>房号</th><th>客人</th><th>天数</th><th class="数字">金额</th></tr>
      ${命中.map(d => `<tr><td>${转义(d.日期)}</td><td>${转义(d.房号||'—')}</td><td>${转义(d.客人||'—')}</td><td>${d.入住天数||1}晚</td><td class="数字">¥${数字(d.金额)}</td></tr>`).join('')
        || '<tr><td colspan="5" class="空">没有匹配的记录</td></tr>'}</table></div>`;
  }
  const 按日 = 按日期分组(daily);
  const 日期们 = 月内日期们(月, 单日);
  const 行 = 日期们.map(日期 => {
    const 记录 = 按日[日期] || [];
    if (!记录.length) return `<tr class="空白日"><td>${转义(日期)}</td><td></td><td></td><td></td><td class="数字"></td></tr>`;
    return 记录.map(d => `<tr><td>${转义(d.日期)}</td><td>${转义(d.房号||'—')}</td><td>${转义(d.客人||'—')}</td><td>${d.入住天数||1}晚</td><td class="数字">¥${数字(d.金额)}</td></tr>`).join('');
  }).join('');
  return `<div class="表格容器"><table><tr><th>日期</th><th>房号</th><th>客人</th><th>天数</th><th class="数字">金额</th></tr>
    ${行 || '<tr><td colspan="5" class="空">无日租</td></tr>'}</table></div>`;
}
// 日租图表模式：每行一天，金额依次展现 + 当日合计。空白天金额与合计留空
function 日租图表(daily, 月, 单日) {
  const 按日 = 按日期分组(daily);
  const 行 = 月内日期们(月, 单日).map(日期 => {
    const 金额们 = (按日[日期] || []).map(d => Number(d.金额) || 0);
    if (!金额们.length) return `<tr class="空白日"><td>${中文日期(日期)}</td><td></td><td class="数字"></td></tr>`;
    const 合计 = 金额们.reduce((s, x) => s + x, 0);
    const 金额格 = 金额们.map(a => `<span class="图表金额">${数字(a)}</span>`).join('');
    return `<tr><td>${中文日期(日期)}</td><td><div class="图表金额行">${金额格}</div></td><td class="数字">¥${数字(合计)}</td></tr>`;
  }).join('');
  return `<div class="表格容器"><table><tr><th>日期</th><th>金额</th><th class="数字">当日合计</th></tr>
    ${行 || '<tr><td colspan="3" class="空">无日租</td></tr>'}</table></div>`;
}
function 支出图表(list, 月) {
  const 按日 = 按日期分组(list);
  const 行 = 月内日期们(月, '').map(日期 => {
    const 笔们 = 按日[日期] || [];
    if (!笔们.length) return `<tr class="空白日"><td>${中文日期(日期)}</td><td></td><td class="数字"></td></tr>`;
    const 合计 = 笔们.reduce((s, x) => s + (Number(x.金额) || 0), 0);
    const 格 = 笔们.map(t => `<span class="图表金额" title="${转义(t.备注 || '')}">${转义(t.事项 || '支出')} ¥${数字(t.金额)}</span>`).join('');
    return `<tr><td>${中文日期(日期)}</td><td><div class="图表金额行">${格}</div></td><td class="数字">¥${数字(合计)}</td></tr>`;
  }).join('');
  return `<div class="表格容器"><table><tr><th>日期</th><th>明细</th><th class="数字">当日合计</th></tr>
    ${行 || '<tr><td colspan="3" class="空">暂无支出</td></tr>'}</table></div>`;
}

// ============ 全站统一：上下文感知智能助手抽屉（顶栏单入口 + 快捷键 Ctrl+K / Esc + 场景与单房动态穿透） ============
const AI图 = {
  柱状: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><rect x="7" y="10" width="3" height="7" rx="1"/><rect x="12" y="6" width="3" height="11" rx="1"/><rect x="17" y="13" width="3" height="4" rx="1"/></svg>',
  床位: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/></svg>',
  水电: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  趋势: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>',
  门牌: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4h3a2 2 0 0 1 2 2v14"/><path d="M2 20h3"/><path d="M13 20h9"/><path d="M10 12v.01"/><path d="M13 4.562v16.157a1 1 0 0 1-1.242.97L5 20V5.562a2 2 0 0 1 1.515-1.94l4-1A2 2 0 0 1 13 4.561Z"/></svg>',
  账单: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/></svg>',
  退房: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>',
  钱包: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></svg>',
};

const AI场景标签映射 = {
  '总览': '楼栋总览工作台',
  '房间': '房间合约档案',
  '抄表': '水电抄表管理',
  '账单': '租客账单明细',
  '月租': '月租收缴台账',
  '日租': '日租房态与预订',
  '退房': '退房与倒补结算',
  '收支': '日常支出流水',
  '月度账单': '月度汇总总账单',
  '设置': '系统设置',
};

function 生成当前AI快捷列表(场景, 焦点房号) {
  if (焦点房号) {
    const f = 焦点房号;
    return [
      { 标题: `核查 ${f} 房账单与欠款`, 图标: AI图.账单, 问题: `请重点核查 ${f} 房基准月及近期的月租账单明细、应收实收、结转欠款与退房倒补状态，指出有无异常。` },
      { 标题: `排查 ${f} 房水电波动`, 图标: AI图.水电, 问题: `请结合 ${f} 房的抄表读数序列与单价，检查近期用水用电量及底度衔接是否合理，有无暴增或归零异常。` },
      { 标题: `检查押金、预缴与租期`, 图标: AI图.门牌, 问题: `请梳理 ${f} 房当前合约月租、已交与待补押金、有效预缴余额以及入住/合同到期时间。` },
      { 标题: `溯源退换房与前任记录`, 图标: AI图.退房, 问题: `请结合历史退房记录与换房记录，梳理 ${f} 房前任租客退房结算、倒补是否结清及换房脉络（若有）。` },
    ];
  }
  const 映射 = {
    '总览': [
      { 标题: '今日待办优先级梳理', 图标: AI图.柱状, 问题: '请按紧急程度梳理本月欠款房间、未交租金、押金未结清以及未结清的退房待补缴，给出优先跟进顺序。' },
      { 标题: '空置房源与去化建议', 图标: AI图.门牌, 问题: '请统计当前所有空置房间、近期即将到期租约及待清洁状态，给出招租优先级建议。' },
      { 标题: '欠款/欠押与倒补盘点', 图标: AI图.账单, 问题: '请逐一列出当前存在的租金欠款、待补押金和退房待补缴记录，核对各自金额与状态。' },
      { 标题: '当月实时净收支速评', 图标: AI图.趋势, 问题: '结合当前月租已收、日租已收、日常支出与工资，客观评估本月迄今经营结余表现及同比/环比变化。' },
    ],
    '房间': [
      { 标题: '近期合同即将到期预警', 图标: AI图.门牌, 问题: '请排查在租房间档案中的到期日，找出近期即将到期或已过期需要提前沟通续租的房号。' },
      { 标题: '在租租金结构体检', 图标: AI图.柱状, 问题: '请汇总当前在租房间的满月固定月租与管理费总盘，并分析空置房源占全部月租房的比例。' },
      { 标题: '预缴余额与待补押金盘点', 图标: AI图.钱包, 问题: '请列出所有仍存在有效预缴余额或尚有待补房屋/房卡押金未结清的房间明细。' },
      { 标题: '空置与房型分布概览', 图标: AI图.床位, 问题: '请盘点全楼月租、日租、自住房与空置房的分布情况，分析可增收调整空间。' },
    ],
    '抄表': [
      { 标题: '水电暴增或归零异常排查', 图标: AI图.水电, 问题: '请排查基准月水费、电费异常偏高，或用水/用电量为 0 且非当月新租的房间，分析可能原因。' },
      { 标题: '本月尚未抄表房间核对', 图标: AI图.门牌, 问题: '请列出当前未抄表的在租老房号，确认哪些房间需要尽快补抄才能出账。' },
      { 标题: '整栋水电费与用量总结', 图标: AI图.柱状, 问题: '请统计基准月全部房间的总水费、总电费与平均单房水电消费，列出用电/用水前五名房号。' },
      { 标题: '底度衔接与异常读数检查', 图标: AI图.趋势, 问题: '请检查本月抄表与账单中的用量分布，提示可能存在漏抄、抄错或需要人工复核底度的房号。' },
    ],
    '账单': [
      { 标题: '未交与欠款滚存跟进清单', 图标: AI图.账单, 问题: '请整理基准月处于未交、欠款或存在上月结转滚存的房号明细，算出待收总额并按金额排序。' },
      { 标题: '待发单与预缴抵扣核对', 图标: AI图.门牌, 问题: '请检查本月已预缴房间抵扣情况，以及抄表后账单与实收是否对得上。' },
      { 标题: '退房倒补与前任子行核对', 图标: AI图.退房, 问题: '请核对基准月或历史尚未结清的退房倒补款项，注明哪些房已重租由前任子行跟踪。' },
      { 标题: '本月应收实收差额复盘', 图标: AI图.柱状, 问题: '请对比本月应付总额与已收总额（含押金与追缴），说明收缴进度与尚未收回的差额构成。' },
    ],
    '日租': [
      { 标题: '各日租房收益与入住排名', 图标: AI图.床位, 问题: '请按房号统计本月的日租入住笔数、入住晚数与收益总额，排出表现最好和偏低的日租房。' },
      { 标题: '未来预订排期与空档机会', 图标: AI图.趋势, 问题: '请结合当前日租房态与未来待入住预订（pending/confirmed），分析近期排期饱满度与空置空档。' },
      { 标题: '钟点房 vs 全天房收益对比', 图标: AI图.柱状, 问题: '请对比本月钟点房与全天房的单数、营收占比及单笔均价，给出排房定价建议。' },
      { 标题: '实时房态与周转检查', 图标: AI图.门牌, 问题: '请查看当前在住日租房、脏房及今日待办周转情况，提醒需要注意超期或清洁的房号。' },
    ],
    '退房': [
      { 标题: '退房倒补未收回与平账盘点', 图标: AI图.退房, 问题: '请列出所有退还金额为负（需租客补缴）的退房单，明确哪些仍待追回、哪些已核收或已平账。' },
      { 标题: '近期退房押金扣减统计', 图标: AI图.钱包, 问题: '请统计近期退房单中的总押金、水电扣除、卫生费、房间损耗与欠款对冲情况。' },
      { 标题: '高水电损耗退房单复盘', 图标: AI图.水电, 问题: '请找出水电或损耗扣费明显偏高的退房记录，总结共性问题并给出退房验收建议。' },
      { 标题: '高频退房与空置联动分析', 图标: AI图.柱状, 问题: '结合近期退房房间与当前空置清单，看看哪些退房后仍未重新出租，需重点招租。' },
    ],
    '收支': [
      { 标题: '本月大额支出与构成拆解', 图标: AI图.钱包, 问题: '请汇总基准月全部日常支出明细，按事项归类并列出前几大高额支出项。' },
      { 标题: '退房退押金占支出比重', 图标: AI图.退房, 问题: '请区分日常经营/维修杂支与退房退还押金流水，分析本月真实运营成本。' },
      { 标题: '近月支出波动环比对比', 图标: AI图.趋势, 问题: '对比近 12 个月支出与工资走势，指出基准月支出是否明显偏高及原因。' },
      { 标题: '疑似重复或异常支出排查', 图标: AI图.账单, 问题: '请检查本月支出流水中有无同日相似事项、同额或异常突增的开销项供我核对。' },
    ],
    '经营': [
      { 标题: '本月经营与收租诊断', 图标: AI图.柱状, 问题: '请帮我全面分析当前基准月份的月租收缴进度、未收欠款、待补押金与空置情况，指出最需要跟进的风险房号。' },
      { 标题: '日租入住与收益分析', 图标: AI图.床位, 问题: '请帮我分析本月的日租入住笔数、各房号收益表现和钟点房占比，哪几间日租房表现好或偏低？' },
      { 标题: '水电与支出异常排查', 图标: AI图.水电, 问题: '请排查本月水费/电费偏高或为 0 的异常房间，以及支出明细中有无大额或需要关注的项目。' },
      { 标题: '近期利润走势总结', 图标: AI图.趋势, 问题: '结合近 12 个月历史趋势，总结月租、日租、支出与净利润（扣完固定房租成本后）的走势与改进建议。' },
    ],
  };
  映射['月租'] = 映射['账单'];
  return 映射[场景] || 映射['经营'];
}

function 探测AI当前上下文() {
  const 默认月 = (全局.settings && 全局.settings.当前月份) || 今天().slice(0, 7);
  let 场景 = typeof 当前页 !== 'undefined' ? 当前页 : '总览';
  let 月份 = 默认月;
  if (场景 === '月度账单' && typeof 汇总月份 !== 'undefined' && 汇总月份) 月份 = 汇总月份;
  else if (场景 === '账单' && typeof 账单搜索范围 !== 'undefined' && (账单搜索范围 === '指定' || 账单搜索范围 === '整月') && typeof 账单指定月 !== 'undefined' && 账单指定月) {
    月份 = 账单指定月;
  }

  let 房号 = '';
  const 房号集 = new Set((全局.房源 || []).map(h => String(h.房号)));
  if (typeof document !== 'undefined') {
    const 详房 = document.querySelector('.总详头 .房号淡')?.textContent?.trim();
    const 退房 = document.querySelector('.退租单号 b')?.textContent?.trim();
    const 核详房 = document.querySelector('.房详标行 h2')?.textContent?.trim();
    const 核月 = document.querySelector('.房详当前月')?.textContent?.trim();
    if (核月 && /^\d{4}-\d{2}$/.test(核月)) 月份 = 核月;
    for (const 候 of [核详房, 详房, 退房]) {
      if (候 && 房号集.has(候)) { 房号 = 候; break; }
    }
  }
  if (!房号 && 场景 === '账单' && typeof 账单搜索房号 !== 'undefined') {
    const 搜 = String(账单搜索房号 || '').trim();
    if (搜 && 房号集.has(搜)) 房号 = 搜;
  }
  return { 场景, 月份, 房号 };
}

function 同步顶栏AI按钮状态() {
  if (typeof document === 'undefined') return;
  const st = window._ai分析状态;
  const 抽 = document.getElementById('ai分析抽屉');
  const 钮 = document.getElementById('顶栏AI钮');
  const 点 = document.getElementById('顶栏AI点');
  const 打开中 = Boolean(抽 && 抽.classList.contains('开'));
  if (钮) 钮.classList.toggle('激活', 打开中);
  if (点) {
    const 有值 = Boolean(st && (st.加载中 || (st.对话 && st.对话.length)));
    点.hidden = !有值;
    点.classList.toggle('加载', Boolean(st && st.加载中));
  }
}

function 确保AI分析状态(月份, 选项 = {}) {
  const 探测 = 探测AI当前上下文();
  const 目标月 = 月份 || 探测.月份 || (全局.settings && 全局.settings.当前月份) || '';
  if (!window._ai分析状态) {
    window._ai分析状态 = {
      月份: 目标月,
      当前场景: 选项.场景 || 探测.场景 || '总览',
      焦点房号: 选项.房号 !== undefined ? 选项.房号 : (探测.房号 || ''),
      手工选月: false,
      手工聚焦: false,
      对话: [],
      加载中: false,
      渠道列表: [],
      选渠道: '',
      已拉取渠道: false,
    };
  } else {
    window._ai分析状态.当前场景 = 选项.场景 || 探测.场景 || window._ai分析状态.当前场景 || '总览';
    if (月份 && !window._ai分析状态.手工选月 && !window._ai分析状态.对话.length) {
      window._ai分析状态.月份 = 月份;
    } else if (!window._ai分析状态.手工选月 && !window._ai分析状态.对话.length && 探测.月份) {
      window._ai分析状态.月份 = 探测.月份;
    }
    if (!window._ai分析状态.手工聚焦) {
      window._ai分析状态.焦点房号 = 选项.房号 !== undefined ? 选项.房号 : (探测.房号 || '');
    }
  }
  return window._ai分析状态;
}

function 确保AI分析抽屉DOM() {
  if (typeof document === 'undefined' || !document.body) return null;
  let 罩 = document.getElementById('ai分析遮罩');
  let 抽 = document.getElementById('ai分析抽屉');
  if (罩 && 抽) return { 罩, 抽, 刚创建: false };
  document.body.insertAdjacentHTML('beforeend', `
    <div class="ai分析遮罩" id="ai分析遮罩" onclick="关闭AI数据分析()"></div>
    <aside class="ai分析抽屉" id="ai分析抽屉" role="dialog" aria-label="全站经营与账务智能助手" aria-hidden="true">
      <div class="ai分析顶">
        <div class="ai分析头主">
          <div>
            <h2 class="ai分析标题">✨ 全站智能经营助手</h2>
            <div class="ai分析副标" id="ai分析副标">基于全模块脱敏账务数据实时穿透分析</div>
          </div>
          <button type="button" class="ai黑关钮" onclick="关闭AI数据分析()" aria-label="关闭">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            <span>关闭</span>
          </button>
        </div>
        <div class="ai分析控栏">
          <div class="ai月选胶囊" title="切换分析基准月份">
            <button type="button" class="ai月步钮" onclick="步进AI分析月份(-1)" aria-label="上一月">‹</button>
            <span class="ai月选核">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="3"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              <span id="ai分析月字">—</span>
              <input type="month" id="ai分析月输" onchange="切换AI分析月份(this.value)">
            </span>
            <button type="button" class="ai月步钮" onclick="步进AI分析月份(1)" aria-label="下一月">›</button>
          </div>
          <div id="ai分析聚焦盒" class="ai聚焦壳"></div>
          <div id="ai分析渠道盒" class="ai分析渠道盒"></div>
          <button type="button" class="ai轻清钮" id="ai分析清空钮" onclick="清空AI分析对话()" hidden>清空对话</button>
        </div>
      </div>
      <div class="ai快捷区" id="ai分析快捷区"></div>
      <div class="ai聊滚动" id="ai分析消息区"></div>
      <div class="ai分析底">
        <div class="ai输入舱" id="ai分析输入舱">
          <textarea id="ai分析输入框" rows="1" placeholder="输入任何房号、账单、日租、水电或收支问题，按 Enter 发送…" oninput="自适应AI分析输入(this)" onkeydown="处理AI分析按键(event)"></textarea>
          <div class="ai输入底标">
            <span class="ai回车提示"><kbd>↵ Enter</kbd> 发送 · <kbd>Shift + ↵</kbd> 换行 · <kbd>Ctrl/⌘ + K</kbd> 呼出</span>
          </div>
        </div>
      </div>
    </aside>`);
  return { 罩: document.getElementById('ai分析遮罩'), 抽: document.getElementById('ai分析抽屉'), 刚创建: true };
}

function 渲染AI快捷卡片区() {
  const st = 确保AI分析状态('');
  const 快捷区 = document.getElementById('ai分析快捷区');
  if (!快捷区) return;
  const 列表 = 生成当前AI快捷列表(st.当前场景, st.焦点房号);
  window._当前AI快捷项 = 列表;
  快捷区.innerHTML = 列表.map((x, idx) => `<button type="button" class="ai快捷卡" ${st.加载中 ? 'disabled' : ''} onclick="发送AI快捷分析(${idx})" title="${转义(x.问题)}"><span class="ai快卡图">${x.图标}</span><span class="ai快卡字">${转义(x.标题)}</span><span class="ai快卡箭">→</span></button>`).join('');
}

function 更新AI分析头部控件() {
  const st = 确保AI分析状态('');
  const 副标 = document.getElementById('ai分析副标');
  if (副标) {
    const 场景名 = AI场景标签映射[st.当前场景] || '全局综合视角';
    副标.textContent = st.焦点房号
      ? `当前感知：聚焦 ${st.焦点房号} 房档案与历史账务 · 全模块脱敏实时穿透`
      : `当前感知：${场景名} · 全模块脱敏数据实时穿透（可直接提问任意房号）`;
  }
  const 月字 = document.getElementById('ai分析月字');
  const 月输 = document.getElementById('ai分析月输');
  if (月字) 月字.textContent = st.月份 ? 中文年月(st.月份) : '选择月份';
  if (月输 && st.月份) 月输.value = st.月份;

  const 聚焦盒 = document.getElementById('ai分析聚焦盒');
  if (聚焦盒) {
    const 场景名 = AI场景标签映射[st.当前场景] || '全局';
    const 房号表 = [...(全局.房源 || [])]
      .sort((a, b) => String(a.房号 || '').localeCompare(String(b.房号 || ''), 'zh-CN', { numeric: true }));
    聚焦盒.innerHTML = `<div class="ai渠选壳" title="切换分析范围（默认自动感知当前页面，也可指定单房穿透）">
      <select id="ai分析聚焦选" class="ai渠选精修" onchange="切换AI焦点房号(this.value)">
        <option value="" ${!st.焦点房号 ? 'selected' : ''}>全盘 · ${转义(场景名)}</option>
        ${房号表.map(h => `<option value="${转义(h.房号)}" ${st.焦点房号 === h.房号 ? 'selected' : ''}>聚焦：${转义(h.房号)}（${转义(h.房型 || '月租')}）</option>`).join('')}
      </select>
      <svg class="ai渠选箭" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
    </div>`;
  }

  const 渠道盒 = document.getElementById('ai分析渠道盒');
  const 可用 = st.渠道列表 || [];
  if (渠道盒) {
    if (可用.length) {
      渠道盒.innerHTML = `<div class="ai渠选壳">
        <select id="ai分析渠道选" class="ai渠选精修" onchange="切换AI分析渠道(this.value)">
          <option value="" ${!st.选渠道 ? 'selected' : ''}>${可用.length > 1 ? '自动（主用优先容灾）' : `${转义(可用[0].name)} · ${转义(可用[0].model)}`}</option>
          ${可用.length > 1 ? 可用.map(p => `<option value="${转义(p.id)}" ${st.选渠道 === p.id ? 'selected' : ''}>${转义(p.name)}${p.isPrimary ? ' [首选]' : ''} · ${转义(p.model)}</option>`).join('') : ''}
        </select>
        <svg class="ai渠选箭" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      </div>`;
    } else if (st.已拉取渠道) {
      渠道盒.innerHTML = `<button type="button" class="ai轻清钮" onclick="关闭AI数据分析();跳转AI接口设置()">前往配置 API</button>`;
    } else {
      渠道盒.innerHTML = `<span class="ai渠道载标">加载模型节点…</span>`;
    }
  }

  const 清空钮 = document.getElementById('ai分析清空钮');
  if (清空钮) 清空钮.hidden = !(st.对话 && st.对话.length);

  渲染AI快捷卡片区();
  const inp = document.getElementById('ai分析输入框');
  if (inp) {
    inp.disabled = Boolean(st.加载中);
    inp.placeholder = (!st.已拉取渠道 || 可用.length)
      ? (st.焦点房号
        ? `针对 ${st.焦点房号} 房或全盘提问，按 Enter 发送（Shift+Enter 换行）…`
        : '输入任何房号、账单、日租、退房、水电或收支问题，按 Enter 发送…')
      : '请先在「设置 → 安全与灾备 → API 与外部连接」中配置至少一个可用的模型端点';
  }
  同步顶栏AI按钮状态();
}

function 渲染AI数据分析内容() {
  确保AI分析抽屉DOM();
  更新AI分析头部控件();
  const st = 确保AI分析状态('');
  const sc = document.getElementById('ai分析消息区');
  if (!sc) return;

  const 消息HTML = st.对话.length
    ? st.对话.map((m, idx) => {
        if (m.role === 'user') {
          return `<div class="ai聊泡 我"><div class="ai聊内容">${转义(m.content)}</div></div>`;
        }
        const 切标 = m.switchedFrom ? `（${转义(m.switchedFrom)} 异常已自动切换）` : '';
        return `<div class="ai聊泡 助手${m.isErr ? ' 错' : ''}">
          <div class="ai聊头">
            <span>${m.isErr ? '✕ 请求失败' : `✨ ${转义(m.providerName || 'AI')} · ${转义(m.model || '')} · ${m.latencyMs || 0}ms${切标}`}</span>
            ${!m.isErr ? `<button type="button" class="ai微钮" onclick="复制AI分析消息(${idx})">复制</button>` : ''}
          </div>
          <div class="ai诊断正文">${m.isErr ? 转义(m.content) : 渲染AI文本HTML(m.content)}</div>
        </div>`;
      }).join('')
    : `<div class="ai空引导">
        <b>全站任意页面均可随时呼出：点上方快捷卡片，或直接按 Enter 自由提问</b>（例如：“713 退房倒补和现在新租客冲突吗？”、“哪些日租房最近预订多/收益高？”、“哪几间合约快到期了？”）。<br>
        <span>出站数据包已自动剥离租客姓名、手机号与身份证号，AI 仅只读分析、绝不改账。</span>
      </div>`;

  sc.innerHTML = `${消息HTML}${st.加载中 ? '<div class="ai聊泡 助手 加载"><span>⏳ 正在分析全站账务数据，请稍候…</span></div>' : ''}`;
  sc.scrollTop = sc.scrollHeight;
  同步顶栏AI按钮状态();
}

window.预挂载AI助手抽屉 = function() {
  确保AI分析抽屉DOM();
};

window.切换AI数据分析 = function() {
  const 抽 = document.getElementById('ai分析抽屉');
  if (抽 && 抽.classList.contains('开')) window.关闭AI数据分析();
  else window.打开AI数据分析();
};

window.打开AI数据分析 = function(月份, 选项 = {}) {
  const st = 确保AI分析状态(月份, 选项);
  const res = 确保AI分析抽屉DOM();
  if (!res) return;
  const { 罩, 抽, 刚创建 } = res;
  渲染AI数据分析内容();
  if (刚创建 && 抽) void 抽.offsetWidth; // 确保首次即时创建时先提交初始 translate3d 帧
  requestAnimationFrame(() => {
    罩.classList.add('开');
    抽.classList.add('开');
    抽.setAttribute('aria-hidden', 'false');
    同步顶栏AI按钮状态();
  });
  // 异步刷新节点列表，返回后仅局部更新下拉框与输入提示，不整块重绘消息区打断动画
  api('/api/ai/providers').then(cfg => {
    st.已拉取渠道 = true;
    st.渠道列表 = ((cfg && cfg.providers) || []).filter(p => p.enabled && p.hasKey && p.model);
    更新AI分析头部控件();
  }).catch(() => {
    st.已拉取渠道 = true;
    更新AI分析头部控件();
  });
};

window.关闭AI数据分析 = function() {
  const 罩 = document.getElementById('ai分析遮罩');
  const 抽 = document.getElementById('ai分析抽屉');
  if (罩) 罩.classList.remove('开');
  if (抽) {
    抽.classList.remove('开');
    抽.setAttribute('aria-hidden', 'true');
  }
  同步顶栏AI按钮状态();
};

window.步进AI分析月份 = function(差) {
  const st = 确保AI分析状态('');
  const 基 = st.月份 || (全局.settings && 全局.settings.当前月份) || '';
  if (!基 || typeof 加月 !== 'function') return;
  st.手工选月 = true;
  st.月份 = 加月(基, 差);
  更新AI分析头部控件();
};

window.自适应AI分析输入 = function(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(132, Math.max(36, el.scrollHeight))}px`;
};

window.切换AI分析月份 = function(v) {
  const st = 确保AI分析状态('');
  if (v) {
    st.手工选月 = true;
    st.月份 = v;
    更新AI分析头部控件();
  }
};

window.切换AI焦点房号 = function(房号) {
  const st = 确保AI分析状态('');
  st.手工聚焦 = Boolean(房号);
  st.焦点房号 = 房号 || '';
  更新AI分析头部控件();
};

window.切换AI分析渠道 = function(v) {
  const st = 确保AI分析状态('');
  st.选渠道 = v || '';
};

window.清空AI分析对话 = function() {
  const st = 确保AI分析状态('');
  st.对话 = [];
  st.手工选月 = false;
  st.手工聚焦 = false;
  渲染AI数据分析内容();
};

window.发送AI快捷分析 = function(idx) {
  const 列表 = window._当前AI快捷项 || 生成当前AI快捷列表('', '');
  const item = 列表[idx];
  if (!item) return;
  const inp = document.getElementById('ai分析输入框');
  if (inp) inp.value = item.问题;
  提交AI分析问题();
};

window.处理AI分析按键 = function(ev) {
  if (ev && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    提交AI分析问题();
  }
};

window.提交AI分析问题 = async function() {
  const st = 确保AI分析状态('');
  if (st.加载中) return;
  const inp = document.getElementById('ai分析输入框');
  const 问题 = String((inp && inp.value) || '').trim();
  if (!问题) { 提示('请输入想分析的问题'); return; }
  if (!st.渠道列表 || !st.渠道列表.length) {
    提示('请先在「设置 → 安全与灾备 → API 与外部连接」中新增并启用至少一个服务节点');
    return;
  }
  const 历史对话 = st.对话.filter(m => !m.isErr).slice(-6).map(m => ({ role: m.role, content: m.content }));
  st.对话.push({ role: 'user', content: 问题 });
  st.加载中 = true;
  if (inp) { inp.value = ''; 自适应AI分析输入(inp); }
  渲染AI数据分析内容();

  try {
    const r = await api('/api/ai/analyze-data', {
      method: 'POST',
      timeout: 0,
      body: {
        月份: st.月份,
        场景: st.当前场景 || '总览',
        房号: st.焦点房号 || '',
        问题,
        历史对话,
        providerId: st.选渠道 || '',
      },
    });
    if (r && r.ok) {
      st.对话.push({
        role: 'assistant',
        content: r.分析 || '',
        providerName: r.providerName,
        model: r.model,
        latencyMs: r.latencyMs,
        switchedFrom: r.switchedFrom || '',
      });
    } else {
      st.对话.push({ role: 'assistant', isErr: true, content: (r && r.错误) || '请求失败' });
    }
  } catch (e) {
    st.对话.push({ role: 'assistant', isErr: true, content: e.message || '网络异常' });
  } finally {
    st.加载中 = false;
    渲染AI数据分析内容();
    const ta = document.getElementById('ai分析输入框');
    if (ta) ta.focus();
  }
};

window.复制AI分析消息 = async function(idx) {
  const st = 确保AI分析状态('');
  const m = st.对话[idx];
  if (!m || !m.content) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(m.content);
    } else {
      const ta = document.createElement('textarea');
      ta.value = m.content;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    提示('已复制分析内容');
  } catch (e) {
    提示('复制失败，请手动选中复制');
  }
};


