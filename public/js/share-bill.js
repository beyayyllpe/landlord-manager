// ============ 分享当月账单（单文件手机互动 HTML 账单 + 自带竖版 PDF 打印 + 微信文字快报） ============
(function() {
  const 分享态 = {
    月份: '',
    数据: null,
    隐藏隐私: true,
    含工资: true,
    含日租: true,
    含支出: true,
  };

  function 转义H(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  function 格式化元(n) {
    const v = Math.round((Number(n) || 0) * 100) / 100;
    return Number.isInteger(v) ? v.toLocaleString('zh-CN') : v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function 生成微信快报() {
    const { 月份, 数据, 隐藏隐私, 含工资, 含日租, 含支出 } = 分享态;
    if (!数据) return '';
    const { s, 账单, daily, 支出 } = 数据;
    const 月租已收 = Number(s.月租已收) || 0;
    const 日租已收 = 含日租 ? (Number(s.日租已收) || 0) : 0;
    const 日常支出 = 含支出 ? (Number(s.支出) || 0) : 0;
    const 工资 = 含工资 ? (Number(s.工资) || 0) : 0;
    const 总收入 = Math.round((月租已收 + 日租已收) * 100) / 100;
    const 总支出 = Math.round((日常支出 + 工资) * 100) / 100;
    const 净收支 = Math.round((总收入 - 总支出) * 100) / 100;

    const 在租 = (账单 || []).filter(b => b.状态 !== '未出租' && b.状态 !== '已退房');
    const 已核 = 在租.filter(b => b.状态 === '已核收');
    const 欠款 = 在租.filter(b => b.状态 === '欠款');
    const 未交 = 在租.filter(b => b.状态 === '未交');

    const 行 = [
      `【${月份} 月度经营账单快报】`,
      `━━━━━━━━━━━━━━`,
      `💰 净收支：¥${格式化元(净收支)}`,
      `📈 总收入：¥${格式化元(总收入)}`,
      `   · 月租已收：¥${格式化元(月租已收)}（已核收 ${已核.length}/${在租.length} 间）`,
    ];
    if (含日租) 行.push(`   · 日租已收：¥${格式化元(日租已收)}（${(daily || []).length} 笔）`);
    行.push(`📉 总支出：¥${格式化元(总支出)}`);
    if (含支出) 行.push(`   · 日常支出：¥${格式化元(日常支出)}（${(支出 || []).length} 笔）`);
    if (含工资) 行.push(`   · 工资支出：¥${格式化元(工资)}`);

    if (欠款.length) {
      行.push('', `⚠ 欠款房间（${欠款.length} 间）：`);
      for (const b of 欠款) {
        const 名 = (!隐藏隐私 && b.租客) ? `（${b.租客}）` : '';
        行.push(`   · ${b.房号}${名} 欠 ¥${格式化元(b.欠款 || 0)}`);
      }
    }
    if (未交.length) {
      行.push('', `⏳ 待收房间（${未交.length} 间）：${未交.map(b => b.房号).join('、')}`);
    }
    if (含支出 && (支出 || []).length) {
      const 前几 = [...支出].sort((a, b) => (Number(b.金额) || 0) - (Number(a.金额) || 0)).slice(0, 5);
      行.push('', `🧾 主要支出（前 ${前几.length} 笔）：`);
      for (const t of 前几) {
        行.push(`   · ${String(t.日期 || '').slice(5)} ${t.事项 || '支出'} ¥${格式化元(t.金额)}`);
      }
    }
    行.push('', `— 生成于 ${new Date().toLocaleString('zh-CN', { hour12: false })}`);
    return 行.join('\n');
  }

  function 生成互动HTML() {
    const { 月份, 数据, 隐藏隐私, 含工资, 含日租, 含支出 } = 分享态;
    const { s, 账单, daily, 支出 } = 数据;
    const 月租已收 = Number(s.月租已收) || 0;
    const 日租已收 = 含日租 ? (Number(s.日租已收) || 0) : 0;
    const 日常支出 = 含支出 ? (Number(s.支出) || 0) : 0;
    const 工资 = 含工资 ? (Number(s.工资) || 0) : 0;
    const 总收入 = Math.round((月租已收 + 日租已收) * 100) / 100;
    const 总支出 = Math.round((日常支出 + 工资) * 100) / 100;
    const 净收支 = Math.round((总收入 - 总支出) * 100) / 100;

    const 月租清理 = (账单 || []).filter(b => b.状态 !== '未出租').map(b => {
      const 前任分收 = Array.isArray(b.前任退房)
        ? b.前任退房.reduce((s, p) => s + (Number(p.实收) || 0) + (Number(p.补缴) || 0) + (Number(p.新收押金) || 0) + (Number(p.预缴) || 0), 0)
        : 0;
      return {
        房号: b.房号,
        租客: 隐藏隐私 ? '' : (b.租客 || ''),
        状态: b.状态 || '未交',
        房租: Number(b.房租) || 0,
        管理费: Number(b.管理费) || 0,
        水费: Number(b.水费) || 0,
        电费: Number(b.电费) || 0,
        用水量: b.用水量 ?? '',
        用电量: b.用电量 ?? '',
        房间损耗: Number(b.房间损耗) || 0,
        损耗说明: b.损耗说明 || '',
        结转: Number(b.结转) || 0,
        应付: b.应付租金 == null ? null : Number(b.应付租金),
        实收: Number(b.实收) || 0,
        补缴: Number(b.补缴) || 0,
        新收押金: Number(b.新收押金) || 0,
        预缴: Number(b.预缴) || 0,
        已收: Math.round(((Number(b.实收) || 0) + (Number(b.补缴) || 0) + (Number(b.新收押金) || 0) + (Number(b.预缴) || 0) + 前任分收) * 100) / 100,
        欠款: Number(b.欠款) || 0,
        交租日期: b.交租日期 || '',
      };
    });
    const 日租清理 = 含日租 ? (daily || []).map(d => ({
      日期: d.日期 || '',
      房号: d.房号 || '',
      客人: 隐藏隐私 ? '' : (d.客人 || ''),
      天数: d.入住天数 || 1,
      金额: Number(d.金额) || 0,
    })) : [];
    const 支出清理 = 含支出 ? (支出 || []).map(t => ({
      日期: t.日期 || '',
      事项: t.事项 || '',
      金额: Number(t.金额) || 0,
      备注: t.备注 || '',
    })) : [];

    const 载荷 = JSON.stringify({
      月份,
      生成时间: new Date().toLocaleString('zh-CN', { hour12: false }),
      含工资, 含日租, 含支出, 隐藏隐私,
      汇总: { 总收入, 总支出, 净收支, 月租已收, 日租已收, 日常支出, 工资 },
      月租: 月租清理,
      日租: 日租清理,
      支出: 支出清理,
    }).replace(/</g, '\\u003c');

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<title>${转义H(月份)} 月度经营账单</title>
<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
body{background:#F5F4F0;color:#1C1917;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;font-size:14px;line-height:1.55;padding-bottom:36px}
.wrap{max-width:680px;margin:0 auto;padding:14px}
.hero{background:linear-gradient(145deg,#1F2329,#2D3139);color:#FAF9F6;border-radius:18px;padding:18px 18px 16px;box-shadow:0 12px 30px -10px rgba(28,25,23,.28)}
.hero-top{display:flex;align-items:center;justify-content:space-between;gap:10px}
.hero-m{font-size:13px;color:rgba(255,255,255,.72);font-weight:600}
.print-btn{border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.08);color:#FFF;font-size:12px;padding:4px 10px;border-radius:999px;cursor:pointer}
.hero-lbl{font-size:12px;color:rgba(255,255,255,.62);margin-top:12px}
.hero-net{font-size:32px;font-weight:700;letter-spacing:-.5px;font-variant-numeric:tabular-nums;margin-top:2px}
.hero-sub{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,.12)}
.hero-sub div span{display:block;font-size:11.5px;color:rgba(255,255,255,.6)}
.hero-sub div b{font-size:16px;font-variant-numeric:tabular-nums}
.tabs{position:sticky;top:8px;z-index:10;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:4px;background:rgba(235,232,225,.92);backdrop-filter:blur(10px);padding:4px;border-radius:12px;margin:14px 0 12px}
.tabs button{border:none;background:transparent;color:#78716C;font-size:13px;font-weight:600;padding:8px 4px;border-radius:9px;cursor:pointer}
.tabs button.on{background:#FFF;color:#1C1917;box-shadow:0 2px 6px rgba(28,25,23,.08)}
.card{background:#FFF;border:1px solid #EAE7E0;border-radius:14px;padding:14px;margin-bottom:10px}
.card h3{font-size:14px;font-weight:700;margin-bottom:10px;display:flex;align-items:center;justify-content:space-between}
.kv{display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid #F3F1EC;font-size:13.5px}
.kv:last-child{border-bottom:none}
.kv span{color:#78716C}
.kv b{font-variant-numeric:tabular-nums}
.bar{display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap}
.search{flex:1;min-width:120px;padding:8px 12px;border-radius:10px;border:1px solid #E2DFD7;background:#FFF;font-size:13.5px;outline:none}
.pills{display:flex;gap:5px;flex-wrap:wrap;margin-bottom:10px}
.pills button{border:1px solid #E2DFD7;background:#FFF;color:#57534E;font-size:12px;padding:5px 10px;border-radius:999px;cursor:pointer}
.pills button.on{background:#1C1917;color:#FFF;border-color:#1C1917}
.room{background:#FFF;border:1px solid #EAE7E0;border-radius:13px;margin-bottom:8px;overflow:hidden}
.room-h{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;cursor:pointer}
.room-l{display:flex;align-items:center;gap:8px;min-width:0}
.rno{font-size:15px;font-weight:700}
.tag{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px}
.tag-ok{background:#DCFCE7;color:#15803D}
.tag-warn{background:#FEF3C7;color:#B45309}
.tag-err{background:#FEE2E2;color:#DC2626}
.tag-gray{background:#F3F1EC;color:#78716C}
.room-r{text-align:right;font-variant-numeric:tabular-nums}
.room-r b{font-size:15px;display:block}
.room-r small{font-size:11px;color:#A8A29E}
.room-d{display:none;padding:0 14px 12px;border-top:1px dashed #EFECE6;background:#FAF9F6;font-size:12.5px}
.room.open .room-d{display:block}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:6px 12px;padding-top:10px}
.grid2 div{display:flex;justify-content:space-between;color:#57534E}
.grid2 div b{color:#1C1917;font-variant-numeric:tabular-nums}
.row-item{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:10px 0;border-bottom:1px solid #F3F1EC}
.row-item:last-child{border-bottom:none}
.row-item .t{font-weight:600;color:#1C1917}
.row-item .s{font-size:12px;color:#A8A29E;margin-top:2px}
.row-item .v{font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.empty{text-align:center;color:#A8A29E;padding:28px 0;font-size:13px}
.foot{text-align:center;color:#A8A29E;font-size:11.5px;margin-top:18px}
.pane{display:none}.pane.on{display:block}
@media print{
  body{background:#FFF;padding:0}
  .tabs,.bar,.pills,.print-btn{display:none!important}
  .pane{display:block!important;page-break-inside:avoid}
  .room-d{display:block!important}
  .hero{background:#1F2329!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
</style>
</head>
<body>
<div class="wrap" id="app"></div>
<script>
const D = ${载荷};
const fmt = n => { const v = Math.round((Number(n)||0)*100)/100; return Number.isInteger(v) ? v.toLocaleString('zh-CN') : v.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let curTab = 'overview', q = '', st = '全部';
function tagCls(s){ return s==='已核收'?'tag-ok':(s==='欠款'?'tag-err':(s==='未交'?'tag-warn':'tag-gray')); }
function renderRooms(){
  const list = D.月租.filter(b => {
    if (st !== '全部' && b.状态 !== st) return false;
    if (q && !String(b.房号).toLowerCase().includes(q.toLowerCase()) && !String(b.租客||'').toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });
  const el = document.getElementById('roomList');
  if (!el) return;
  if (!list.length) { el.innerHTML = '<div class="empty">无匹配房间</div>'; return; }
  el.innerHTML = list.map(b => \`
    <div class="room" onclick="this.classList.toggle('open')">
      <div class="room-h">
        <div class="room-l">
          <span class="rno">\${esc(b.房号)}</span>
          <span class="tag \${tagCls(b.状态)}">\${esc(b.状态)}</span>
          \${b.租客 ? \`<span style="color:#78716C;font-size:12.5px">\${esc(b.租客)}</span>\` : ''}
        </div>
        <div class="room-r">
          <b>¥\${fmt(b.已收)}</b>
          <small>\${b.欠款>0 ? '欠 ¥'+fmt(b.欠款) : (b.应付!=null ? '应付 ¥'+fmt(b.应付) : '未抄表')}</small>
        </div>
      </div>
      <div class="room-d"><div class="grid2">
        <div><span>房租</span><b>¥\${fmt(b.房租)}</b></div>
        <div><span>管理费</span><b>¥\${fmt(b.管理费)}</b></div>
        <div><span>水费\${b.用水量!==''?' ('+esc(b.用水量)+'方)':''}</span><b>¥\${fmt(b.水费)}</b></div>
        <div><span>电费\${b.用电量!==''?' ('+esc(b.用电量)+'度)':''}</span><b>¥\${fmt(b.电费)}</b></div>
        \${b.房间损耗? \`<div><span>其它损耗</span><b>¥\${fmt(b.房间损耗)}</b></div>\` : ''}
        \${b.结转? \`<div><span>上月结转</span><b>¥\${fmt(b.结转)}</b></div>\` : ''}
        \${b.新收押金? \`<div><span>新收押金</span><b>¥\${fmt(b.新收押金)}</b></div>\` : ''}
        \${b.预缴? \`<div><span>预缴</span><b>¥\${fmt(b.预缴)}</b></div>\` : ''}
        <div><span>实收+补缴</span><b>¥\${fmt(b.实收 + b.补缴)}</b></div>
        <div><span>交租日</span><b>\${esc(b.交租日期||'—')}</b></div>
      </div></div>
    </div>\`).join('');
}
function switchTab(t){
  curTab = t;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', p.id === 'pane-' + t));
}
(function init(){
  const 在租 = D.月租.filter(b => b.状态 !== '已退房');
  const 欠款 = 在租.filter(b => b.状态 === '欠款');
  const 未交 = 在租.filter(b => b.状态 === '未交');
  const 已核 = 在租.filter(b => b.状态 === '已核收');
  const tabs = [['overview','总览'],['rent','月租 '+D.月租.length]];
  if (D.含日租) tabs.push(['daily','日租 '+D.日租.length]);
  if (D.含支出) tabs.push(['exp','支出 '+D.支出.length]);
  document.getElementById('app').innerHTML = \`
    <div class="hero">
      <div class="hero-top">
        <span class="hero-m">\${esc(D.月份)} 月度经营账单</span>
        <button class="print-btn" onclick="window.print()">打印 / 存PDF</button>
      </div>
      <div class="hero-lbl">本月净收支</div>
      <div class="hero-net">¥\${fmt(D.汇总.净收支)}</div>
      <div class="hero-sub">
        <div><span>总收入</span><b>¥\${fmt(D.汇总.总收入)}</b></div>
        <div><span>总支出</span><b>¥\${fmt(D.汇总.总支出)}</b></div>
      </div>
    </div>
    <div class="tabs">\${tabs.map(([k,n])=>\`<button data-t="\${k}" class="\${k===curTab?'on':''}" onclick="switchTab('\${k}')">\${n}</button>\`).join('')}</div>
    <div id="pane-overview" class="pane on">
      <div class="card">
        <h3>收支构成</h3>
        <div class="kv"><span>月租已收（已核收 \${已核.length}/\${在租.length} 间）</span><b>¥\${fmt(D.汇总.月租已收)}</b></div>
        \${D.含日租 ? \`<div class="kv"><span>日租已收（\${D.日租.length} 笔）</span><b>¥\${fmt(D.汇总.日租已收)}</b></div>\` : ''}
        \${D.含支出 ? \`<div class="kv"><span>日常支出（\${D.支出.length} 笔）</span><b style="color:#DC2626">-¥\${fmt(D.汇总.日常支出)}</b></div>\` : ''}
        \${D.含工资 ? \`<div class="kv"><span>工资支出</span><b style="color:#DC2626">-¥\${fmt(D.汇总.工资)}</b></div>\` : ''}
      </div>
      \${欠款.length || 未交.length ? \`<div class="card">
        <h3>待处理提醒</h3>
        \${欠款.map(b=>\`<div class="kv"><span>\${esc(b.房号)} 欠款</span><b style="color:#DC2626">¥\${fmt(b.欠款)}</b></div>\`).join('')}
        \${未交.length ? \`<div class="kv"><span>待收未交（\${未交.length} 间）</span><b>\${未交.map(b=>esc(b.房号)).join('、')}</b></div>\` : ''}
      </div>\` : ''}
    </div>
    <div id="pane-rent" class="pane">
      <div class="bar"><input class="search" placeholder="搜索房号..." oninput="q=this.value;renderRooms()"></div>
      <div class="pills">\${['全部','已核收','欠款','未交'].map(s=>\`<button class="\${s==='全部'?'on':''}" onclick="st='\${s}';this.parentNode.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===this));renderRooms()">\${s}</button>\`).join('')}</div>
      <div id="roomList"></div>
    </div>
    \${D.含日租 ? \`<div id="pane-daily" class="pane"><div class="card"><h3>日租流水 <span>¥\${fmt(D.汇总.日租已收)}</span></h3>\${D.日租.length ? D.日租.map(d=>\`<div class="row-item"><div><div class="t">\${esc(d.房号)}\${d.客人?' · '+esc(d.客人):''}</div><div class="s">\${esc(d.日期)} · \${d.天数} 晚</div></div><div class="v">¥\${fmt(d.金额)}</div></div>\`).join('') : '<div class="empty">本月暂无日租记录</div>'}</div></div>\` : ''}
    \${D.含支出 ? \`<div id="pane-exp" class="pane"><div class="card"><h3>支出明细 <span>¥\${fmt(D.汇总.日常支出)}</span></h3>\${D.支出.length ? D.支出.map(t=>\`<div class="row-item"><div><div class="t">\${esc(t.事项)}</div><div class="s">\${esc(t.日期)}\${t.备注?' · '+esc(t.备注):''}</div></div><div class="v" style="color:#DC2626">-¥\${fmt(t.金额)}</div></div>\`).join('') : '<div class="empty">本月暂无支出记录</div>'}</div></div>\` : ''}
    <div class="foot">租房管家 · 离线互动账单 · 生成于 \${esc(D.生成时间)}</div>\`;
  renderRooms();
})();
</script>
</body>
</html>`;
  }

  function 刷新分享弹窗() {
    const pre = document.getElementById('分享快报预览');
    if (pre) pre.textContent = 生成微信快报();
  }

  window.切换分享选项 = function(键, 值) {
    分享态[键] = !!值;
    刷新分享弹窗();
  };

  window.切换分享选芯 = function(键, btn) {
    分享态[键] = !分享态[键];
    if (btn) {
      btn.classList.toggle('开', 分享态[键]);
      btn.setAttribute('aria-pressed', 分享态[键] ? 'true' : 'false');
    }
    刷新分享弹窗();
  };

  window.复制微信快报 = async function() {
    const text = 生成微信快报();
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      提示('微信账单快报已复制，可直接粘贴发送');
    } catch {
      提示('复制失败，请手动全选下方文本框复制');
    }
  };

  window.导出手机互动账单 = async function(仅预览 = false) {
    const html = 生成互动HTML();
    const 文件名 = `租房账单_${分享态.月份}.html`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    if (仅预览) {
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      return;
    }
    try {
      const file = new File([blob], 文件名, { type: 'text/html' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: `${分享态.月份} 月度经营账单`, files: [file] });
        提示('已调起系统分享');
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 文件名;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    提示(`已导出 ${文件名}，直接发微信即可手机竖屏互动浏览`);
  };

  window.打开分享账单弹窗 = async function(月份) {
    const 月 = 月份 || (typeof 汇总月份 !== 'undefined' && 汇总月份) || (全局.settings && 全局.settings.当前月份) || '';
    if (!月) return;
    分享态.月份 = 月;
    const [s, 账单, daily, 支出] = await Promise.all([
      api(`/api/summary?month=${月}`),
      api(`/api/bills?month=${月}`),
      api(`/api/daily?month=${月}`),
      api(`/api/transactions?month=${月}`),
    ]);
    分享态.数据 = { s, 账单, daily, 支出 };
    const 选芯HTML = (键, 文案) => {
      const 开 = !!分享态[键];
      return `<button type="button" class="分享选芯${开 ? ' 开' : ''}" data-key="${转义H(键)}" onclick="切换分享选芯(this.dataset.key,this)" aria-pressed="${开 ? 'true' : 'false'}">
        <span class="分享勾" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>
        <span>${文案}</span>
      </button>`;
    };
    打开模态(`
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px">
        <h2 style="margin:0">分享 ${转义H(月)} 月度账单</h2>
        <button type="button" class="ai黑关钮" onclick="关闭模态()" aria-label="关闭">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          <span>关闭</span>
        </button>
      </div>
      <div class="分享选项栏">
        ${选芯HTML('隐藏隐私', '隐藏租客姓名（保护隐私）')}
        ${选芯HTML('含工资', '包含工资项')}
        ${选芯HTML('含日租', '包含日租明细')}
        ${选芯HTML('含支出', '包含支出明细')}
      </div>
      <div style="margin-bottom:12px">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
          <b style="font-size:13px">微信文字快报预览</b>
          <button type="button" class="btn 小 次" onclick="复制微信快报()">复制微信快报</button>
        </div>
        <pre id="分享快报预览" class="分享快报框"></pre>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--border)">
        <span style="font-size:12px;color:var(--ink-3)">单文件手机互动账单约 30KB，发微信直接竖屏点开、搜房号，支持打印/存竖版 PDF</span>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn 次" onclick="导出手机互动账单(true)">浏览器预览 / 存PDF</button>
          <button type="button" class="btn" onclick="导出手机互动账单(false)">导出手机互动账单 (.html)</button>
        </div>
      </div>`);
    刷新分享弹窗();
  };
})();
