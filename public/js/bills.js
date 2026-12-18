// ============ 租客账单 ============
let 账单日期 = 读状态('账单日期', 今天()); let 账单搜索房号 = 读状态('账单搜索房号', ''); let 账单搜索范围 = 读状态('账单搜索范围', '本月'); let 账单指定月 = 读状态('账单指定月', '');
// 追缴拆分显示：抄表前补的（早补）写在「上月结转」后面；只有抄表后补的（晚补）才写在下方。
// 优先用服务端算好的 早补结转/晚补结转；老快照没有这两个字段时，按「已抄表=晚补、未抄表=早补」兜底。
function 追缴拆分显示(b) {
  const 结转 = Number(b.结转) || 0;
  const 补缴总 = Number(b.补缴) || 0;
  const 总 = Math.min(结转, 补缴总);
  const 有 = b.早补结转 !== undefined && b.早补结转 !== null;
  const 早 = 有 ? (Number(b.早补结转) || 0) : (b.可计算 ? 0 : 总);
  // 抄表后实际追缴金额 = 总补缴 − 抄表前已冲结转部分（不再被上月结转截断，与本月实收严格一致）
  const 晚 = b.可计算 ? Math.round(Math.max(0, 补缴总 - 早) * 100) / 100 : 0;
  const 行内文 = 早 > 0 ? (早 >= 结转 ? '已清完' : `已追缴 ¥${数字(早)}`) : '';
  // 抄表后补的：尚欠 = 这张账单目前总共还欠多少（应付 − 已收），和下面红字「欠 ¥X」同一个数；
  // 不能只算结转剩余，否则应付 4846、补 1846 会显示成尚欠 1654 而不是 3000
  const 欠 = b.欠款 != null ? Math.max(0, Number(b.欠款) || 0) : Math.max(0, 结转 - 早 - 晚);
  const 下方文 = 晚 > 0 ? `已追缴 ¥${数字(晚)}${欠 > 0.5 ? '' : '，已结清'}` : '';
  return { 早, 晚, 行内文, 下方文 };
}
// 红字只留一行：欠多少，有滚存就接一句。有抄表后追缴时写「尚欠」，否则写「欠」。
function 预缴展示拆分(b) {
  const 预缴总 = Math.max(0, Number(b.预缴) || 0);
  if (!(预缴总 > 0)) return { 有预缴: false, 房租显: b.房租, 管理显: b.管理费, 预缴款: 0, 预缴说明: '', 预缴总: 0 };
  const 房租值 = Math.max(0, Number(b.房租) || 0);
  const 管理值 = Math.max(0, Number(b.管理费) || 0);
  const 预房上限 = b.当月预缴房租 != null ? Math.min(房租值, Math.max(0, Number(b.当月预缴房租) || 0)) : Math.min(房租值, 预缴总);
  const 预房余 = Math.min(Math.max(0, Number(b.预缴余额房租) || 0), 预房上限);
  const 预管上限 = b.当月预缴管理费 != null ? Math.min(管理值, Math.max(0, Number(b.当月预缴管理费) || 0)) : Math.min(管理值, Math.max(0, 预缴总 - 预房余));
  const 预管余 = Math.min(Math.max(0, Number(b.预缴余额管理费) || 0), 预管上限);
  const 房租显 = Math.max(0, Math.round((房租值 - 预房余) * 100) / 100);
  const 管理显 = Math.max(0, Math.round((管理值 - 预管余) * 100) / 100);
  const 预缴款 = Math.round((预房余 + 预管余) * 100) / 100;
  const 预缴说明 = [预房余 > 0 ? `房租 ¥${数字(预房余)}` : '', 预管余 > 0 ? `管理费 ¥${数字(预管余)}` : ''].filter(Boolean).join(' + ');
  return { 有预缴: true, 房租显, 管理显, 预缴款, 预缴说明, 预缴总 };
}
function 合成展示账单(原始) {
  if (!原始 || typeof 原始 !== 'object') return 原始;
  const 锁定发送 = 原始.已发送 && 原始.发送快照;
  if (!锁定发送) return 原始;
  const b = {
    ...原始.发送快照,
    已发送: 原始.已发送,
    待发送: 原始.待发送,
    房间备注: 原始.房间备注,
    月份: 原始.月份 || 原始.发送快照.月份,
    房号: 原始.房号 || 原始.发送快照.房号,
  };
  // 兜底回填旧发送快照中缺少的房屋/房卡押金拆解字段（只读展示，不改发送快照总金额）
  if (b.当月新租 && b.合同房屋押金 == null && b.合同房卡押金 == null && (原始.合同房屋押金 != null || 原始.合同房卡押金 != null)) {
    const 账押 = Math.round((Math.max(0, (Number(b.新收押金) || 0) - Math.max(0, Number(b.早补押金) || 0)) + Math.max(0, Number(b.押金未付) || 0)) * 100) / 100;
    const 合总 = Math.round(((Number(原始.合同房屋押金) || 0) + (Number(原始.合同房卡押金) || 0)) * 100) / 100;
    if (Math.abs(账押 - 合总) < 0.01) {
      b.合同房屋押金 = Number(原始.合同房屋押金) || 0;
      b.合同房卡押金 = Number(原始.合同房卡押金) || 0;
      b.已交房屋押金 = Number(原始.已交房屋押金) || 0;
      b.已交房卡押金 = Number(原始.已交房卡押金) || 0;
    }
  }
  return b;
}
function 取押金与已付明细(b) {
  const 早押 = Math.max(0, Number(b.早补押金) || 0);
  const 押未付 = Math.max(0, Number(b.押金未付) || 0);
  const 账单押金 = Math.round((Math.max(0, (Number(b.新收押金) || 0) - 早押) + 押未付) * 100) / 100;
  let 押金行 = null;
  if (b.当月新租 && 账单押金 > 0) {
    const 合房 = Number(b.合同房屋押金) || 0, 合卡 = Number(b.合同房卡押金) || 0;
    const 构成 = (合房 > 0 || 合卡 > 0)
      ? [合房 > 0 ? `房屋押金 ¥${数字(合房)}` : '', 合卡 > 0 ? `房卡押金 ¥${数字(合卡)}` : ''].filter(Boolean).join(' + ')
      : `押金合计 ¥${数字(账单押金)}`;
    押金行 = {
      名称: '押金',
      说明: 构成 + (押未付 > 0 ? `（未结清 ¥${数字(押未付)}）` : ''),
      说明HTML: `${转义(构成)}${押未付 > 0 ? `<span style="color:var(--红,#DC2626)">（未结清 ¥${数字(押未付)}）</span>` : ''}`,
      金额文: `¥${数字(账单押金)}`,
      色: ''
    };
  } else if (押未付 > 0) {
    const 明 = b.押金未付说明 || [Number(b.待补押金) > 0 ? `房屋押金 ¥${数字(b.待补押金)}` : '', Number(b.待补房卡押金) > 0 ? `房卡押金 ¥${数字(b.待补房卡押金)}` : ''].filter(Boolean).join(' + ');
    押金行 = { 名称: '押金未结清', 说明: 明, 说明HTML: 转义(明), 金额文: `¥${数字(押未付)}`, 色: '红' };
  }

  const 早补本金 = Math.max(0, Number(b.早补本金) || 0);
  let 已付行 = null;
  if (早补本金 > 0) {
    const 押付 = Math.max(0, Number(b.押金应付) || 0);
    const 费付 = Math.max(0, Math.round((早补本金 - 押付) * 100) / 100);
    const 预 = 预缴展示拆分(b);
    const 房租显 = Number(预.房租显) || 0, 管理显 = Number(预.管理显) || 0;
    const 段 = [];
    if (费付 > 0) {
      if (房租显 > 0 && Math.abs(费付 - 房租显) < 0.01) 段.push(`租金 ¥${数字(费付)}`);
      else if (管理显 > 0 && Math.abs(费付 - (房租显 + 管理显)) < 0.01) 段.push(`租金 ¥${数字(房租显)} + 管理费 ¥${数字(管理显)}`);
      else 段.push(`预付费用 ¥${数字(费付)}`);
    }
    if (押付 > 0) {
      const 交房 = Number(b.已交房屋押金) || 0, 交卡 = Number(b.已交房卡押金) || 0;
      if (交房 > 0 || 交卡 > 0) {
        if (交房 > 0) 段.push(`房屋押金 ¥${数字(交房)}`);
        if (交卡 > 0) 段.push(`房卡押金 ¥${数字(交卡)}`);
      } else {
        段.push(`押金 ¥${数字(押付)}`);
      }
    }
    const 说明 = 段.join(' + ') || `已付 ¥${数字(早补本金)}`;
    已付行 = { 名称: '本期已付', 说明, 说明HTML: 转义(说明), 金额文: `-¥${数字(早补本金)}`, 色: '绿' };
  }
  return { 押金行, 已付行 };
}
function 欠款提示(b) {
  const 欠 = b.状态 === '欠款' ? Math.round(Math.max(0, Number(b.欠款) || 0)) : 0;
  const 转 = Math.round(Math.max(0, Number(b.转下月) || 0));
  if (欠 > 0 && 转 > 0) return Math.abs(欠 - 转) < 1 ? `欠 ¥${数字(欠)}，已滚存到下月` : `欠 ¥${数字(欠)}，其中 ¥${数字(转)} 已滚存到下月`;
  if (欠 > 0) return `欠 ¥${数字(欠)}`;
  if (转 > 0) return `已滚存 ¥${数字(转)} 到下月`;
  return '';
}
function 加日(日期, 偏移) {
  const [y, m, d] = String(日期).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 偏移));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}
async function 渲染租客账单(容器, ctx) {
  if (ctx && !ctx.有效()) return;
  写状态('账单日期', 账单日期); 写状态('账单搜索房号', 账单搜索房号); 写状态('账单搜索范围', 账单搜索范围); 写状态('账单指定月', 账单指定月);
  const 全部 = 账单搜索范围 === '全部';
  const 整月 = 账单搜索范围 === '整月';
  const 按日 = !全部 && !整月;
  const 查询月 = (账单搜索范围 === '指定' || 整月) ? (账单指定月 || 全局.settings.当前月份) : 全局.settings.当前月份;
  const 非今天 = 账单日期 !== 今天();
  const 非本月 = 查询月 !== 全局.settings.当前月份;
  if (ctx && ctx.标记已写入) ctx.标记已写入();
  容器.innerHTML = `
    <div class="卡片 账单筛选卡">
      <div class="账单筛选行">
        <div class="账单筛选左">
          <div class="分段操作栏">
            <button type="button" class="分段钮 ${按日?'激活':''}" onclick="切账单范围('本月')">按日</button>
            <button type="button" class="分段钮 ${整月?'激活':''}" onclick="切整月('${查询月}')">整月</button>
            <button type="button" class="分段钮 ${全部?'激活':''}" onclick="切账单范围('全部')">全部</button>
          </div>
          ${按日 ? `<span id="账单日期区" style="display:${账单搜索房号.trim()?'none':'inline-flex'};align-items:center;gap:8px"><div class="日期微调">
            <button type="button" onclick="改账单日期(加日('${账单日期}',-1))" title="前一天">‹</button>
            <span class="日期微调字">${账单日期}<input type="date" value="${账单日期}" onchange="改账单日期(this.value)"></span>
            <button type="button" onclick="改账单日期(加日('${账单日期}',1))" title="后一天">›</button>
          </div>
          ${非今天 ? `<button type="button" class="淡操作链" onclick="改账单日期(今天())">今天</button>` : ''}</span>` : ''}
          ${整月 ? `<span id="账单日期区" style="display:${账单搜索房号.trim()?'none':'inline-flex'};align-items:center;gap:8px"><div class="日期微调">
            <button type="button" onclick="切整月(加月('${查询月}',-1))" title="上月">‹</button>
            <span class="日期微调字">${中文年月(查询月)}<input type="month" value="${查询月}" onchange="切整月(this.value)"></span>
            <button type="button" onclick="切整月(加月('${查询月}',1))" title="下月">›</button>
          </div>
          ${非本月 ? `<button type="button" class="淡操作链" onclick="切整月('${全局.settings.当前月份}')">本月</button>` : ''}</span>` : ''}
        </div>
        <div class="账单筛选右">
          <div class="搜房盒">
            <input id="账单搜房号" placeholder="搜房号（跨日直达）" value="${转义(账单搜索房号)}" oninput="clearTimeout(window._搜防抖);window._搜防抖=setTimeout(()=>{账单搜索房号=this.value;写状态('账单搜索房号',账单搜索房号);加载租客账单列表();更新搜房UI();},220)">
            <button type="button" id="搜房清除钮" class="搜房清" style="${账单搜索房号?'':'display:none'}" onclick="账单搜索房号='';渲染()" title="清空">×</button>
          </div>
        </div>
      </div>
    </div>
    <div id="租客账单列表"></div>`;
  await 加载租客账单列表(ctx);
}
window.切账单范围 = function(范围) { 账单搜索范围 = 范围; 渲染(); };
window.改账单日期 = function(新日) {
  if (!新日) return;
  账单日期 = 新日;
  const 目标月 = 新日.slice(0, 7);
  if (目标月 !== 全局.settings.当前月份) {
    账单搜索范围 = '指定';
    账单指定月 = 目标月;
  } else if (账单搜索范围 === '指定' || 账单搜索范围 === '整月') {
    账单搜索范围 = '本月';
  }
  渲染();
};
window.更新搜房UI = function() {
  const 清 = document.getElementById('搜房清除钮');
  if (清) 清.style.display = 账单搜索房号 ? '' : 'none';
  const 日区 = document.getElementById('账单日期区');
  if (日区) 日区.style.display = 账单搜索房号.trim() ? 'none' : 'inline-flex';
};
let _租客账单加载序号 = 0;
async function 加载租客账单列表(ctx) {
  const seq = ++_租客账单加载序号;
  const 房号词 = 账单搜索房号.trim();
  const 日 = Number(账单日期.slice(8, 10));
  const 全部 = 账单搜索范围 === '全部';
  const 整月 = 账单搜索范围 === '整月';
  const 查询月 = (账单搜索范围 === '指定' || 整月) ? (账单指定月 || 全局.settings.当前月份) : 全局.settings.当前月份;
  const 参数 = new URLSearchParams();
  if (房号词) 参数.set('房号', 房号词);
  if (全部) 参数.set('全部', '1');
  else {
    参数.set('month', 查询月);
    if (!房号词 && !整月 && 日) 参数.set('day', 日);
  }
  const reqOpt = ctx && ctx.signal ? { signal: ctx.signal } : undefined;
  const 账单 = await api(`/api/bills?${参数.toString()}`, reqOpt);
  if (seq !== _租客账单加载序号 || (ctx && !ctx.有效())) return;
  const el = document.getElementById('租客账单列表');
  if (!el) return;
  el.classList.toggle('单张', 账单.length === 1);
  if (!账单.length) { el.innerHTML = '<div class="空" style="grid-column:1/-1">没有匹配的账单</div>'; return; }
  window._当前账单列表 = 账单;
  el.innerHTML = 账单.map((原始, idx) => {
    // 已发送且定格：票面内容读发送快照（应付/结转/明细/损耗/早补定格），卡片边框色与下方状态栏读实时数据
    const 锁定发送 = 原始.已发送 && 原始.发送快照;
    const b = 合成展示账单(原始);
    const 未抄 = 原始.状态 === '未交' && !原始.可计算;
    const 免算 = b.当月新租 && b.本月水底 == null; // 当月新租且无本月抄表：水电免算
    const 水电可用 = !未抄 && !免算; // 有抄表读数才显示水电底度明细
    const 结转 = Number(b.结转) || 0;       // 上月滚存进来的拖欠（原值，不动）
    const 补缴 = Number(b.补缴) || 0;       // 本月追缴补收（只冲欠款，不动应付口径）
    const 已追缴结转 = Math.min(结转, 补缴);  // 结转里已被追缴清掉的部分
    const 结转剩余 = 结转 - 已追缴结转;       // 结转里还没追缴清的部分
    const 状态色类 = 未抄 ? '状态-未抄' : (原始.状态 === '已核收' ? '状态-已核收' : (原始.状态 === '欠款' || 原始.状态 === '未交' ? '状态-欠款' : ''));
    return `<div class="账单卡 ${状态色类}">
      <div class="账单卡头">
        <b class="房号">房号：${转义(b.房号)}</b>
        <span class="单标题">（房租缴纳单）${锁定徽章(b.月份)}</span>
        <span class="头日期">${中文日期(b.交租日期)}</span>
      </div>

      <div class="房租单明细">
        <div class="明细行">
          <span class="明细标签"><span class="标签名">水费<small class="单价">${精金额(b.水费单价)}元/方</small></span></span>
          <span class="明细底度">${b.上月水底 ?? '—'} → ${b.本月水底 ?? '—'}</span>
          <span class="明细用量">${水电可用 ? `${精金额(b.用水量)} 方` : ''}</span>
          <span class="明细金额"><b class="钱数">${水电可用 ? '¥' + 精金额(b.水费) : '—'}</b></span>
        </div>
        <div class="明细行">
          <span class="明细标签"><span class="标签名">电费<small class="单价">${精金额(b.电费单价)}元/度</small></span></span>
          <span class="明细底度">${b.上月电底 ?? '—'} → ${b.本月电底 ?? '—'}</span>
          <span class="明细用量">${水电可用 ? `${精金额(b.用电量)} 度` : ''}</span>
          <span class="明细金额"><b class="钱数">${水电可用 ? '¥' + 精金额(b.电费) : '—'}</b></span>
        </div>
        ${(() => {
          const 不可改其它 = 月份锁定(b.月份) || (b.可计算 && b.已发送);
          if (不可改其它) {
            return `<div class="明细行">
              <span class="明细标签"><span class="标签名">其它</span></span>
              <span class="明细底度">${转义((b.损耗说明 && String(b.损耗说明).trim()) ? b.损耗说明 : '—')}</span>
              <span class="明细用量"></span>
              <span class="明细金额"><b class="钱数">¥${数字(b.房间损耗)}</b></span>
            </div>`;
          }
          return `<div class="明细行">
            <span class="明细标签"><span class="标签名">其它</span></span>
            <span class="明细底度"><input id="损${转义(b.房号)}说明" class="其它无框输" value="${转义(b.损耗说明||'')}" placeholder="点击添加备注说明…" data-room="${转义(b.房号)}" data-month="${转义(b.月份)}" onchange="改损耗说明(this.dataset.room,this.dataset.month,this.value,${锁定发送 ? 'true' : 'false'})"></span>
            <span class="明细用量"></span>
            <span class="明细金额"><input id="损${转义(b.房号)}金额" type="number" class="其它无框输 钱数" value="${b.房间损耗 || ''}" placeholder="¥0" data-room="${转义(b.房号)}" data-month="${转义(b.月份)}" onchange="改损耗(this.dataset.room,this.dataset.month,this.value,${锁定发送 ? 'true' : 'false'})"></span>
          </div>`;
        })()}
        ${(() => {
          const 预 = 预缴展示拆分(b);
          if (!(预.预缴款 > 0)) return '';
          return `<div class="明细行">
            <span class="明细标签"><span class="标签名">预缴款</span></span>
            <span class="明细底度">${转义(预.预缴说明 ? `${预.预缴说明}（预付后续月份）` : '预付后续月份')}</span>
            <span class="明细用量"></span>
            <span class="明细金额"><b class="钱数">¥${数字(预.预缴款)}</b></span>
          </div>`;
        })()}
        ${(() => {
          const { 押金行, 已付行 } = 取押金与已付明细(b);
          let html = '';
          if (押金行) {
            const 色样式 = 押金行.色 === '红' ? ' style="color:var(--红,#DC2626)"' : '';
            html += `<div class="明细行">
              <span class="明细标签"><span class="标签名"${色样式}>${转义(押金行.名称)}</span></span>
              <span class="明细底度">${押金行.说明HTML}</span>
              <span class="明细用量"></span>
              <span class="明细金额"><b class="钱数"${色样式}>${押金行.金额文}</b></span>
            </div>`;
          }
          if (已付行) {
            html += `<div class="明细行">
              <span class="明细标签"><span class="标签名" style="color:var(--绿,#2F6845)">${转义(已付行.名称)}</span></span>
              <span class="明细底度">${已付行.说明HTML}</span>
              <span class="明细用量"></span>
              <span class="明细金额"><b class="钱数" style="color:var(--绿,#2F6845)">${已付行.金额文}</b></span>
            </div>`;
          }
          return html;
        })()}
      </div>

      <div class="汇总行">
        <div class="汇总明细">
          ${(() => {
            const 预 = 预缴展示拆分(b);
            return `<span>租金 <b>${b.房租已预缴 ? '已预缴' : '¥' + 数字(预.房租显)}</b></span>
              <span>管理费 <b>${b.管理费已预缴 ? '已预缴' : '¥' + 数字(预.管理显)}</b></span>`;
          })()}
          <span>水费 <b>${水电可用 ? '¥' + 数字(b.水费) : '—'}</b></span>
          <span>电费 <b>${水电可用 ? '¥' + 数字(b.电费) : '—'}</b></span>
          <span>其它 <b>¥${数字(b.房间损耗)}</b></span>
          ${(() => {
            const 预 = 预缴展示拆分(b);
            return 预.预缴款 > 0 ? `<span>预缴款 <b>¥${数字(预.预缴款)}</b></span>` : '';
          })()}
          ${(() => {
            const 早押 = Math.max(0, Number(b.早补押金) || 0);
            const 账单押金 = Math.round((Math.max(0, (Number(b.新收押金) || 0) - 早押) + Math.max(0, Number(b.押金未付) || 0)) * 100) / 100;
            if (账单押金 > 0) return `<span>押金 <b>¥${数字(账单押金)}</b></span>`;
            if (早押 > 0) return `<span class="绿字" style="font-weight:600">押金 ¥${数字(早押)}(已清)</span>`;
            return '';
          })()}
          ${结转 ? (() => {
            const 拆 = 追缴拆分显示(b);
            if (拆.早 >= 结转) return `<span class="绿字" style="font-weight:600">上月结转 ¥${数字(结转)}(已清)</span>`;
            if (拆.早 > 0) return `<span>上月结转 <b>余¥${数字(结转 - 拆.早)}</b><em class="绿字">(已付¥${数字(拆.早)})</em></span>`;
            return `<span>上月结转 <b>¥${数字(结转)}</b></span>`;
          })() : ''}
          ${Number(b.早补本金) > 0 ? `<span class="绿字" style="font-weight:600">已付 ¥${数字(b.早补本金)}</span>` : ''}
        </div>
        <span class="应付"><span class="金额词">应付：</span><b class="钱数">${应付文值(b)}</b></span>
      </div>

      ${未抄 ? '<div class="账单底度">水电未抄，无法计算</div>' : ''}
      ${(免算 || (b.当月新租 && (Number(b.用水量) || 0) === 0 && (Number(b.用电量) || 0) === 0)) ? '<div class="账单底度">当月新租，水电免算</div>' : ''}
      ${账单状态栏(原始, Number(原始.结转) || 0)}
      ${b.房间备注 ? `<div class="账单备注">房间备注：${转义(b.房间备注)}</div>` : ''}
      <div style="margin-top:12px;display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap">
        ${!月份锁定(b.月份) && b.可计算 && !b.已发送 ? `<button class="btn 成功" data-room="${转义(b.房号)}" data-month="${转义(b.月份)}" onclick="标记已发送(this.dataset.room,this.dataset.month,${idx})">发送账单</button>` : ''}
        ${b.可计算 ? `<button class="btn 次 小 仅电脑复制图钮" onclick="复制账单图片(${idx})">复制图片</button>` : ''}
        ${b.可计算 ? `<button class="btn 次 小 仅手机分享图钮" onclick="分享账单图片(${idx})">分享图片</button>` : ''}
        ${!月份锁定(b.月份) && b.可计算 && !b.已发送 ? `<span style="font-size:var(--fs-xs);color:var(--次文字)">点「发送账单」定格并自动复制或分享账单图片</span>` : ''}
        ${b.可计算 && b.已发送 && !月份锁定(b.月份) ? `<button class="btn 次 小" data-room="${转义(b.房号)}" data-month="${转义(b.月份)}" onclick="撤销发送(this.dataset.room,this.dataset.month)">撤销发送</button>` : ''}
      </div>
    </div>`;
  }).join('');
}
function 画圆角矩形(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function dataUrl转Blob(dataUrl, fallbackMime = 'image/png') {
  const s = String(dataUrl || '');
  const idx = s.indexOf(',');
  const head = idx >= 0 ? s.slice(0, idx) : '';
  const body = idx >= 0 ? s.slice(idx + 1) : s;
  const m = head.match(/data:([^;]+)/i);
  const mime = (m && m[1]) || fallbackMime;
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function 生成账单图片数据(原始) {
  const b = 合成展示账单(原始);
  const 未抄 = b.状态 === '未交' && !b.可计算;
  const 免算 = b.当月新租 && b.本月水底 == null;
  const 水电可用 = !未抄 && !免算;
  const 结转 = Number(b.结转) || 0;
  const 补缴 = Number(b.补缴) || 0;
  const 已追缴结转 = Math.min(结转, 补缴);
  const 结转剩余 = 结转 - 已追缴结转;
  const 应付文 = 应付文值(b);
  const 明细拆 = 取押金与已付明细(b);
  const 预拆 = 预缴展示拆分(b);
  const 有预缴行 = 预拆.预缴款 > 0;

  const W = 980;
  const padX = 32;
  const rowH = 54;
  const 行数 = 3 + (有预缴行 ? 1 : 0) + (明细拆.押金行 ? 1 : 0) + (明细拆.已付行 ? 1 : 0);
  const headerH = 68;
  const summaryH = 64;
  const H = headerH + 行数 * rowH + 22 + summaryH + 28;
  const dpr = 2;

  const canvas = document.createElement('canvas');
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const fontSans = '"PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif';
  // 外层白底圆角卡
  ctx.fillStyle = '#FFFFFF';
  画圆角矩形(ctx, 0.5, 0.5, W - 1, H - 1, 14);
  ctx.fill();
  ctx.strokeStyle = '#E6E3DC';
  ctx.lineWidth = 1;
  ctx.stroke();

  // 顶部标题栏
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1F2329';
  ctx.font = `700 24px ${fontSans}`;
  const 房号文 = `房号：${b.房号}`;
  ctx.fillText(房号文, padX, 38);
  const 房号宽 = ctx.measureText(房号文).width;

  ctx.fillStyle = '#6F6B63';
  ctx.font = `400 14px ${fontSans}`;
  ctx.fillText('（房租缴纳单）', padX + 房号宽 + 6, 40);

  ctx.textAlign = 'right';
  ctx.fillText(中文日期(b.交租日期) || b.月份 || '', W - padX, 39);
  ctx.textAlign = 'left';

  // 明细行绘制
  const 画明细行 = (y, 名称, 单价, 底度, 用量, 金额, 主色 = '#1F2329') => {
    const cy = y + rowH / 2;
    ctx.strokeStyle = '#EEECE6';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, y + rowH);
    ctx.lineTo(W - padX, y + rowH);
    ctx.stroke();

    ctx.fillStyle = 主色;
    ctx.font = `600 16px ${fontSans}`;
    ctx.fillText(名称, padX, cy);
    if (单价) {
      const 名宽 = ctx.measureText(名称).width;
      ctx.fillStyle = '#6F6B63';
      ctx.font = `400 13px ${fontSans}`;
      ctx.fillText(单价, padX + 名宽 + 8, cy + 1);
    }

    ctx.fillStyle = '#55524C';
    ctx.font = `400 15px ${fontSans}`;
    ctx.fillText(底度, padX + 145, cy);

    ctx.textAlign = 'right';
    ctx.fillStyle = 主色;
    ctx.font = `600 15px ${fontSans}`;
    if (用量) ctx.fillText(用量, W - padX - 110, cy);
    ctx.font = `700 16px ${fontSans}`;
    ctx.fillText(金额, W - padX, cy);
    ctx.textAlign = 'left';
  };

  let curY = headerH;
  画明细行(
    curY,
    '水费',
    `${精金额(b.水费单价)}元/方`,
    水电可用 ? `${b.上月水底 ?? '—'} → ${b.本月水底 ?? '—'}` : (免算 ? '当月新租免算' : '未抄表'),
    水电可用 ? `${精金额(b.用水量)} 方` : '',
    水电可用 ? `¥${精金额(b.水费)}` : '—'
  );
  curY += rowH;

  画明细行(
    curY,
    '电费',
    `${精金额(b.电费单价)}元/度`,
    水电可用 ? `${b.上月电底 ?? '—'} → ${b.本月电底 ?? '—'}` : (免算 ? '当月新租免算' : '未抄表'),
    水电可用 ? `${精金额(b.用电量)} 度` : '',
    水电可用 ? `¥${精金额(b.电费)}` : '—'
  );
  curY += rowH;

  画明细行(
    curY,
    '其它',
    '',
    String(b.损耗说明 || '').trim() || '—',
    '',
    `¥${数字(b.房间损耗)}`
  );
  curY += rowH;

  if (有预缴行) {
    画明细行(
      curY,
      '预缴款',
      '',
      预拆.预缴说明 ? `${预拆.预缴说明}（预付后续月份）` : '预付后续月份',
      '',
      `¥${数字(预拆.预缴款)}`
    );
    curY += rowH;
  }
  if (明细拆.押金行) {
    画明细行(
      curY,
      明细拆.押金行.名称,
      '',
      明细拆.押金行.说明,
      '',
      明细拆.押金行.金额文,
      明细拆.押金行.色 === '红' ? '#DC2626' : '#1F2329'
    );
    curY += rowH;
  }
  if (明细拆.已付行) {
    画明细行(
      curY,
      明细拆.已付行.名称,
      '',
      明细拆.已付行.说明,
      '',
      明细拆.已付行.金额文,
      '#2F6845'
    );
    curY += rowH;
  }

  // 底部浅灰汇总条
  const sumY = curY + 18;
  ctx.fillStyle = '#F2F1EC';
  画圆角矩形(ctx, padX, sumY, W - padX * 2, summaryH, 10);
  ctx.fill();

  const sumCy = sumY + summaryH / 2;
  let tx = padX + 18;
  const 画汇总项 = (标签, 值) => {
    ctx.fillStyle = '#6F6B63';
    ctx.font = `400 14px ${fontSans}`;
    ctx.fillText(标签 + ' ', tx, sumCy);
    tx += ctx.measureText(标签 + ' ').width;
    ctx.fillStyle = '#1F2329';
    ctx.font = `600 14px ${fontSans}`;
    ctx.fillText(值, tx, sumCy);
    tx += ctx.measureText(值).width + 18;
  };
  const 画绿项 = 文本 => {
    ctx.fillStyle = '#2F6845';
    ctx.font = `600 14px ${fontSans}`;
    ctx.fillText(文本, tx, sumCy);
    tx += ctx.measureText(文本).width + 18;
  };
  画汇总项('租金', b.房租已预缴 ? '已预缴' : '¥' + 数字(预拆.房租显));
  画汇总项('管理费', b.管理费已预缴 ? '已预缴' : '¥' + 数字(预拆.管理显));
  画汇总项('水费', 水电可用 ? '¥' + 数字(b.水费) : '—');
  画汇总项('电费', 水电可用 ? '¥' + 数字(b.电费) : '—');
  画汇总项('其它', '¥' + 数字(b.房间损耗));
  if (有预缴行) 画汇总项('预缴款', '¥' + 数字(预拆.预缴款));
  const 早押 = Math.max(0, Number(b.早补押金) || 0);
  const 账单押金 = Math.round((Math.max(0, (Number(b.新收押金) || 0) - 早押) + Math.max(0, Number(b.押金未付) || 0)) * 100) / 100;
  if (账单押金 > 0) 画汇总项('押金', '¥' + 数字(账单押金));
  else if (早押 > 0) 画绿项(`押金 ¥${数字(早押)}(已清)`);
  if (结转) {
    const 拆 = 追缴拆分显示(b);
    if (拆.早 >= 结转) {
      画绿项(`上月结转 ¥${数字(结转)}(已清)`);
    } else if (拆.早 > 0) {
      画汇总项('上月结转', `余¥${数字(结转 - 拆.早)}`);
      tx -= 14;
      ctx.fillStyle = '#2F6845';
      ctx.font = `600 13px ${fontSans}`;
      ctx.fillText(`(已付¥${数字(拆.早)})`, tx, sumCy);
      tx += ctx.measureText(`(已付¥${数字(拆.早)})`).width + 18;
    } else {
      画汇总项('上月结转', '¥' + 数字(结转));
    }
  }
  if (Number(b.早补本金) > 0) 画绿项(`已付 ¥${数字(b.早补本金)}`);

  // 右侧合计应付
  ctx.textAlign = 'right';
  ctx.fillStyle = '#1F2329';
  ctx.font = `700 25px ${fontSans}`;
  ctx.fillText(应付文, W - padX - 18, sumCy);
  const 应付宽 = ctx.measureText(应付文).width;
  ctx.fillStyle = '#6F6B63';
  ctx.font = `400 14px ${fontSans}`;
  ctx.fillText('应付：', W - padX - 18 - 应付宽 - 4, sumCy + 2);
  ctx.textAlign = 'left';

  const dataUrl = canvas.toDataURL('image/png');
  const blob = dataUrl转Blob(dataUrl, 'image/png');
  const rClean = String(原始.房号 || 'room').replace(/[^a-zA-Z0-9_-]/g, '') || 'room';
  const mClean = String(原始.月份 || 'bill').replace(/[^a-zA-Z0-9_-]/g, '') || 'bill';
  const safeName = `bill_${rClean}_${mClean}`;
  return {
    canvas,
    dataUrl,
    blob,
    safeName,
    转JpegFile: () => {
      const jpgUrl = canvas.toDataURL('image/jpeg', 0.92);
      const jpgBlob = dataUrl转Blob(jpgUrl, 'image/jpeg');
      return new File([jpgBlob], `${safeName}.jpg`, { type: 'image/jpeg' });
    },
  };
}

function 生成账单图片Blob(原始) {
  try {
    return Promise.resolve(生成账单图片数据(原始).blob);
  } catch (e) {
    return Promise.reject(e);
  }
}

async function 尝试复制图片到剪贴板(blob) {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof window === 'undefined' || typeof window.ClipboardItem !== 'function' || typeof navigator.clipboard.write !== 'function') {
    return { ok: false, reason: 'no-clipboard' };
  }
  try {
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
    return { ok: true, reason: '' };
  } catch (e) {
    return { ok: false, reason: (e && e.name) || 'copy-err' };
  }
}

async function 尝试系统分享文件(file, 标题, 图数据) {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return { ok: false, cancelled: false, notAllowed: false, reason: 'no-share', detail: 'share=否' };
  }
  let 目标文件 = file;
  let pngCan = '无canShare';
  let jpgCan = '';
  if (typeof navigator.canShare === 'function') {
    let okPng = false;
    try { okPng = Boolean(navigator.canShare({ files: [file] })); } catch (e) { okPng = false; }
    pngCan = okPng ? '是' : '否';
    if (!okPng && 图数据 && typeof 图数据.转JpegFile === 'function') {
      try {
        const jpgFile = 图数据.转JpegFile();
        const okJpg = Boolean(navigator.canShare({ files: [jpgFile] }));
        jpgCan = okJpg ? '是' : '否';
        if (okJpg) 目标文件 = jpgFile;
      } catch (e) {
        jpgCan = '否';
      }
    }
  }
  const detail = `canShare(png)=${pngCan}${jpgCan ? ` · jpg=${jpgCan}` : ''}`;
  try {
    await navigator.share(标题 ? { files: [目标文件], title: 标题 } : { files: [目标文件] });
    return { ok: true, cancelled: false, notAllowed: false, reason: '', detail };
  } catch (err) {
    if (err && err.name === 'TypeError' && 标题) {
      try {
        await navigator.share({ files: [目标文件] });
        return { ok: true, cancelled: false, notAllowed: false, reason: '', detail };
      } catch (err2) {
        err = err2;
      }
    }
    if (err && err.name === 'AbortError') {
      return { ok: false, cancelled: true, notAllowed: false, reason: 'AbortError', detail };
    }
    if (err && err.name === 'NotAllowedError') {
      return { ok: false, cancelled: false, notAllowed: true, reason: 'NotAllowedError', detail };
    }
    return { ok: false, cancelled: false, notAllowed: false, reason: (err && err.name) || 'share-err', detail };
  }
}

async function 询问并标记已发送(原始, 选项 = {}) {
  if (!原始 || 选项.不重复询问发送 || 原始.已发送 || 月份锁定(原始.月份)) return;
  if (await 询问确认('是否标记为已发送？', `已分享 ${转义(原始.房号)}（${原始.月份}）账单，要同时标记为「已发送」吗？`)) {
    const r = await api('/api/bills/sent', { method: 'POST', body: { 房号: 原始.房号, 月份: 原始.月份 } });
    if (!r.错误) { 提示('已标记为已发送'); 渲染(); }
  }
}

window.复制账单图片 = async function(idx, 选项 = {}) {
  const 原始 = 选项.账单对象 || (window._当前账单列表 || [])[idx];
  if (!原始) return false;
  try {
    const 图 = 生成账单图片数据(原始);
    const 复制 = await 尝试复制图片到剪贴板(图.blob);
    if (复制.ok) {
      if (!选项.静默成功) 提示(`已复制 ${原始.房号} 账单图片，可直接粘贴发送`);
      return true;
    }
    if (!选项.不下载) {
      const a = document.createElement('a');
      a.href = 图.dataUrl;
      a.download = `房租账单_${原始.房号}_${原始.月份}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      提示(`当前环境不支持直接写图片到剪贴板，已保存 ${原始.房号} 账单图片`);
    }
    return false;
  } catch (e) {
    if (!选项.不下载) 提示('复制图片失败（请确认在 HTTPS 或本地环境打开）');
    return false;
  }
};

function 弹出账单大图预览(图, 原始, 状态 = {}) {
  const 已有遮 = document.getElementById('账单大图预览遮罩');
  if (已有遮 && typeof 已有遮.remove === 'function') 已有遮.remove();
  const 遮罩 = document.createElement('div');
  遮罩.id = '账单大图预览遮罩';
  遮罩.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.86);backdrop-filter:blur(6px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:20px';

  let 顶部HTML = '当前浏览器未开放系统图片分享，可点「复制图片」去微信粘贴，或<b>长按下方图片</b>保存/转发';
  if (状态.已自动复制) {
    顶部HTML = '已自动复制账单图片，切到微信粘贴即可发送（也可<b>长按下方图片</b>转发或保存）';
  } else if (状态.手势过期) {
    顶部HTML = '账单已生成，请再点一下<b>「立即分享」</b>呼出系统分享';
  }

  const 主钮白 = 'background:#fff;color:#111;border-color:#fff;font-weight:600';
  const 次钮暗 = 'background:rgba(255,255,255,0.14);color:#fff;border-color:rgba(255,255,255,0.28);text-decoration:none';
  遮罩.innerHTML = `
    <div data-role="hint" style="color:rgba(255,255,255,0.9);font-size:13px;text-align:center;line-height:1.5;max-width:90vw">${顶部HTML}</div>
    <img src="${图.dataUrl}" draggable="true" alt="${转义(原始.房号)} 账单图片" style="max-width:92vw;max-height:70vh;object-fit:contain;border-radius:12px;box-shadow:0 20px 50px rgba(0,0,0,0.45)">
    <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
      ${状态.可再试分享 ? `<button type="button" data-act="share" class="btn 次 小" style="${状态.手势过期 ? 主钮白 : 次钮暗}">立即分享</button>` : ''}
      <button type="button" data-act="copy" class="btn 次 小" style="${!状态.手势过期 ? 主钮白 : 次钮暗}">复制图片</button>
      <a data-act="save" href="${图.dataUrl}" download="房租账单_${转义(原始.房号)}_${转义(原始.月份)}.png" class="btn 次 小" style="${次钮暗}">保存图片</a>
      <button type="button" data-act="close" class="btn 次 小" style="${次钮暗}">关闭</button>
    </div>
    ${状态.诊断文 ? `<div data-role="diag" style="font-size:11px;color:rgba(255,255,255,0.48);text-align:center;max-width:90vw;word-break:break-all">${转义(状态.诊断文)}</div>` : ''}`;

  const 关闭 = () => { 遮罩.remove(); };
  const hintEl = 遮罩.querySelector('[data-role="hint"]');
  const diagEl = 遮罩.querySelector('[data-role="diag"]');

  const 分享钮 = 遮罩.querySelector('[data-act="share"]');
  if (分享钮) {
    分享钮.addEventListener('click', async () => {
      const r = await 尝试系统分享文件(状态.文件, 状态.标题, 图);
      if (r.ok) {
        关闭();
        await 询问并标记已发送(原始, 状态.选项);
        return;
      }
      if (r.cancelled) return;
      if (diagEl) diagEl.textContent = `检测：share=是 · ${r.detail || ''} · 原因=${r.reason}`;
      if (!r.notAllowed) {
        const 复制 = await 尝试复制图片到剪贴板(图.blob);
        if (复制.ok) {
          提示(`已复制 ${原始.房号} 账单图片，去微信粘贴即可发送`);
          if (hintEl) hintEl.innerHTML = '系统分享未调起，已自动复制图片，切到微信粘贴即可（也可<b>长按下方图片</b>转发）';
          return;
        }
      }
      if (hintEl) hintEl.innerHTML = '当前浏览器仍无法呼出系统分享，请点「复制图片」或<b>长按下方图片</b>保存/转发';
    });
  }

  const 复制钮 = 遮罩.querySelector('[data-act="copy"]');
  if (复制钮) {
    复制钮.addEventListener('click', async () => {
      const 复制 = await 尝试复制图片到剪贴板(图.blob);
      if (复制.ok) {
        提示(`已复制 ${原始.房号} 账单图片，去微信粘贴即可发送`);
        if (hintEl) hintEl.innerHTML = '已复制账单图片，切到微信粘贴即可发送（也可<b>长按下方图片</b>转发或保存）';
      } else {
        提示('复制失败，请长按图片保存或转发');
        if (diagEl) diagEl.textContent = `${diagEl.textContent ? diagEl.textContent + ' · ' : ''}复制=${复制.reason}`;
      }
    });
  }

  遮罩.addEventListener('click', (e) => { if (e.target === 遮罩) 关闭(); });
  遮罩.querySelector('[data-act="close"]')?.addEventListener('click', 关闭);
  document.body.appendChild(遮罩);
}

window.分享账单图片 = async function(idx, 选项 = {}) {
  const 原始 = 选项.账单对象 || (window._当前账单列表 || [])[idx];
  if (!原始) return false;
  try {
    const 图 = 生成账单图片数据(原始);
    const file = new File([图.blob], `${图.safeName}.png`, { type: 'image/png' });
    const 标题 = `${原始.房号} 房租账单`;
    const 有Share = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    const 有Clip = typeof navigator !== 'undefined' && Boolean(navigator.clipboard && typeof window !== 'undefined' && typeof window.ClipboardItem === 'function' && typeof navigator.clipboard.write === 'function');

    if (!有Share) {
      const 复制 = await 尝试复制图片到剪贴板(图.blob);
      if (复制.ok) 提示(`已复制 ${原始.房号} 账单图片，去微信粘贴即可发送`);
      弹出账单大图预览(图, 原始, {
        已自动复制: 复制.ok,
        可再试分享: false,
        诊断文: `检测：share=否 · clipboard=${有Clip ? (复制.ok ? '已复制' : 复制.reason) : '否'}`,
        选项,
      });
      return false;
    }

    const res = await 尝试系统分享文件(file, 标题, 图);
    if (res.ok) {
      await 询问并标记已发送(原始, 选项);
      return true;
    }
    if (res.cancelled) return false;

    if (res.notAllowed) {
      弹出账单大图预览(图, 原始, {
        手势过期: true,
        可再试分享: true,
        文件: file,
        标题,
        诊断文: `检测：share=是 · ${res.detail || ''} · 原因=NotAllowedError`,
        选项,
      });
      return false;
    }

    const 复制 = await 尝试复制图片到剪贴板(图.blob);
    if (复制.ok) 提示(`已复制 ${原始.房号} 账单图片，去微信粘贴即可发送`);
    弹出账单大图预览(图, 原始, {
      已自动复制: 复制.ok,
      可再试分享: true,
      文件: file,
      标题,
      诊断文: `检测：share=是 · ${res.detail || ''} · 原因=${res.reason} · clipboard=${有Clip ? (复制.ok ? '已复制' : 复制.reason) : '否'}`,
      选项,
    });
    return false;
  } catch (e) {
    提示('分享失败：' + (e && e.message || '请稍后重试'));
    return false;
  }
};

window.复制租客账单 = async function(idx) {
  const 原始 = (window._当前账单列表 || [])[idx];
  if (!原始) return;
  const b = 合成展示账单(原始);
  const 未抄 = b.状态 === '未交' && !b.可计算;
  const 免算 = b.当月新租 && b.本月水底 == null;
  const 水电可用 = !未抄 && !免算;
  const 结转 = Number(b.结转) || 0;
  const 补缴 = Number(b.补缴) || 0;
  const 已追缴结转 = Math.min(结转, 补缴);
  const 应付 = 应付文值(b);
  const 行们 = [
    `【房租缴纳单】房号：${b.房号}（${中文日期(b.交租日期) || b.月份}）`,
    `租金：${b.房租已预缴 ? '已预缴' : '¥' + 数字(b.房租)}　管理费：${b.管理费已预缴 ? '已预缴' : '¥' + 数字(b.管理费)}`,
    水电可用 ? `水费：${b.上月水底 ?? '—'} → ${b.本月水底 ?? '—'}（用 ${精金额(b.用水量)} 方 × ${精金额(b.水费单价)} = ¥${精金额(b.水费)}）` : `水费：${免算 ? '当月新租免算' : '未抄表'}`,
    水电可用 ? `电费：${b.上月电底 ?? '—'} → ${b.本月电底 ?? '—'}（用 ${精金额(b.用电量)} 度 × ${精金额(b.电费单价)} = ¥${精金额(b.电费)}）` : `电费：${免算 ? '当月新租免算' : '未抄表'}`,
  ];
  行们.push(`其它：¥${数字(b.房间损耗)}${b.损耗说明 ? '（' + b.损耗说明 + '）' : ''}`);
  const { 押金行: 复制押金行, 已付行: 复制已付行 } = 取押金与已付明细(b);
  if (复制押金行) 行们.push(`${复制押金行.名称}：${复制押金行.金额文}（${复制押金行.说明}）`);
  if (复制已付行) 行们.push(`${复制已付行.名称}：${复制已付行.金额文}（${复制已付行.说明}）`);
  if (!复制押金行 && Number(b.新收押金) > 0) 行们.push(`押金：¥${数字(b.新收押金)}`);
  if (结转) 行们.push(`上月结转：¥${数字(结转)}${追缴拆分显示(b).行内文 ? '（' + 追缴拆分显示(b).行内文 + '）' : ''}`);
  行们.push(`合计应付：${应付}`);
  if (Number(原始.结转) > 0 && 追缴拆分显示(原始).下方文) 行们.push(追缴拆分显示(原始).下方文);
  const 文本 = 行们.join('\n');
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(文本);
    } else {
      const ta = document.createElement('textarea');
      ta.value = 文本; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    提示(`已复制 ${b.房号} 账单文本`);
  } catch (e) { 提示('复制失败，请手动截图'); }
};
// 修改「其它」金额/备注。账单已发送时先确认，确认后自动撤销发送（回到待发送），改完再重新发送定格
async function 保存其它(房号, 月份, 字段, 已发送) {
  const 滚Y = window.scrollY;
  if (已发送) {
    if (!(await 询问确认('修改后需重新发送', `${转义(房号)}　${月份} 账单已发送给租客。修改其它金额会撤销发送，账单回到「待发送」，改完需重新点「发送账单」。`))) {
      await 加载租客账单列表(); window.scrollTo(0, 滚Y); return;
    }
    const u = await api('/api/bills/unsent', { method: 'POST', body: { 房号, 月份 } });
    if (u && u.错误) { 提示(u.错误); return; }
  }
  const r = await api('/api/bills/collect', { method: 'POST', body: { 房号, 月份, ...字段 } });
  if (r && r.错误) 提示(r.错误);
  await 加载租客账单列表();
  window.scrollTo(0, 滚Y);
}
window.改损耗说明 = function(房号, 月份, 值, 已发送) { return 保存其它(房号, 月份, { 损耗说明: 值 }, 已发送); };
window.改损耗 = function(房号, 月份, 值, 已发送) { return 保存其它(房号, 月份, { 房间损耗: 值 }, 已发送); };


// 选择整月：直接查看该月全部账单（不限某一天）
window.切整月 = function(月份) {
  if (!月份) return;
  账单搜索范围 = '整月';
  账单指定月 = String(月份).slice(0, 7);
  账单搜索房号 = '';
  渲染租客账单(document.getElementById('内容'));
};

// 卡片「应付」显示规则（按是否已抄表）：
//   未抄表：本月项目未知，应付 = 上月结转剩余（结转 − 已追缴）；无结转则显示「—」
//   已抄表：租客账单应付 = 本月应付 + (上月结转 − 抄表前已追缴)；抄表后追缴不改应付，在下方状态栏显示
//   兼容老发送快照：老快照(无 冲结转 字段)的 应付租金 已包含结转，不再重复累加
function 应付文值(b) {
  const 结转 = Number(b.结转) || 0;
  const 早补 = Math.min(结转, Number(b.早补结转) || 0);
  const 押金未付 = Math.max(0, Number(b.押金未付) || 0);
  if (!b.可计算) {
    const 剩 = Math.max(0, 结转 - Math.min(结转, Number(b.补缴) || 0)) + 押金未付;
    return 剩 > 0 ? '¥' + 数字(剩) : '—';
  }
  const 早补本金 = Math.max(0, Number(b.早补本金) || 0);
  const 应付基数 = Math.max(0, (Number(b.应付租金) || 0) - (Number(b.早补押金) || 0)) + Math.max(0, Number(b.预缴) || 0);
  const 需补结转 = b.冲结转 !== undefined; // 新版服务端 应付租金 不含上月结转，租客账单展示时补加上月结转 − 发送前追缴 + 押金未付 + 当月预缴（并扣除发送前已结清的押金和本金）
  const 扣前总 = 需补结转 ? (应付基数 + Math.max(0, 结转 - 早补) + 押金未付) : (Math.max(0, 应付基数 - 早补) + 押金未付);
  const 总应付 = Math.max(0, Math.round((扣前总 - 早补本金) * 100) / 100);
  return '¥' + 数字(总应付);
}

// 租客账单底部的状态：欠款放红框，本月实收放绿框，押金未交齐放黄框（可点击直接划转押金）
function 账单状态栏(b, 结转) {
  const 拆 = 追缴拆分显示(b);
  const 芯 = [];
  const 房租欠文 = 欠款提示(b, 拆.晚);
  const 押未付 = Math.round(Math.max(0, Number(b.押金未付) || 0));
  const 欠整 = b.状态 === '欠款' ? Math.round(Math.max(0, Number(b.欠款) || 0)) : 0;
  const 转整 = Math.round(Math.max(0, Number(b.转下月) || 0));
  const 是当前月 = 全局 && 全局.settings && b.月份 === 全局.settings.当前月份;
  if (押未付 > 0 && (欠整 > 0 || 转整 > 0)) {
    const 欠数 = 欠整 > 0 ? 欠整 : 转整;
    芯.push(`<span class="状态芯 红">押金未结清 ¥${数字(押未付)}，本月账单未结清 ¥${数字(欠数)}${转整 > 0 ? '（已滚存）' : ''}</span>`);
  } else if (押未付 > 0) {
    芯.push(`<span class="状态芯 红">押金未结清 ¥${数字(押未付)}${是当前月 ? '' : '（已滚存）'}</span>`);
  } else if (房租欠文) {
    芯.push(`<span class="状态芯 红">${转义(房租欠文)}</span>`);
  }
  const 已计押金 = b.状态 === '未交' ? (Number(b.补收押金) || 0) : (Number(b.新收押金) || Number(b.补收押金) || 0);
  const 本月实收 = Math.round(((Number(b.实收) || 0) + (Number(b.补缴) || 0) + 已计押金 + (Number(b.预缴) || 0)) * 100) / 100;
  if (本月实收 > 0) 芯.push(`<span class="状态芯 绿">本月实收 ¥${数字(本月实收)}</span>`);
  const 待补押 = Number(b.待补押金) || 0, 待补卡 = Number(b.待补房卡押金) || 0;
  if (是当前月 && (待补押 > 0 || 待补卡 > 0)) {
    const 标 = [待补押 > 0 ? `押金 ¥${数字(待补押)}` : '', 待补卡 > 0 ? `房卡 ¥${数字(待补卡)}` : ''].filter(Boolean).join(' + ');
    const 可划额 = Math.round(((Number(b.实收) || 0) + (Number(b.补缴) || 0)) * 100) / 100;
    if (可划额 > 0 && !月份锁定(b.月份)) {
      芯.push(`<span class="状态芯 黄" style="cursor:pointer" title="点击从本月实收中划出押金/房卡记入本月新收押金" data-room="${转义(b.房号)}" data-month="${转义(b.月份)}" data-msg="将从 ${转义(b.月份)} 实收（可划 ¥${数字(可划额)}）中划出押金/房卡记入本月「新收押金」列，总实收不变：" onclick="打开划转押金弹窗(this.dataset.room,${待补押},${待补卡},this.dataset.msg,this.dataset.month)">待补 ${标} · 点此划入</span>`);
    }
  }
  return 芯.length ? `<div class="状态栏">${芯.join('')}</div>` : '';
}
