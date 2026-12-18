// ============ 收支 ============
let 支出月份 = 读状态('支出月份', '');
window.切支出月份 = function(月) { 支出月份 = 月 || ''; 写状态('支出月份', 支出月份); 渲染(); };
async function 渲染收支(容器, ctx) {
  const 月份 = 支出月份 || 全局.settings.当前月份;
  const 锁 = 月份锁定(月份);
  const reqOpt = ctx && ctx.signal ? { signal: ctx.signal } : undefined;
  const list = await api(`/api/transactions?month=${月份}`, reqOpt);
  if (ctx && !ctx.有效()) return;
  if (ctx && ctx.标记已写入) ctx.标记已写入();
  const 合计 = list.reduce((s, t) => s + (Number(t.金额) || 0), 0);
  容器.innerHTML = `
    <div class="卡片">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <h2 style="margin:0">支出流水${锁定徽章(月份)}</h2>
          <div class="日期微调">
            <button type="button" onclick="切支出月份(加月('${月份}',-1))" title="上月">‹</button>
            <span class="日期微调字"><span>${中文年月(月份)}</span><input type="month" value="${月份}" onchange="切支出月份(this.value)"></span>
            <button type="button" onclick="切支出月份(加月('${月份}',1))" title="次月">›</button>
          </div>
          ${月份 !== 全局.settings.当前月份 ? `<button type="button" class="淡操作链" onclick="切支出月份('')">回本月</button>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:14px">
          ${删除模式开关HTML()}
          <span style="font-size:var(--fs-sm);color:var(--次文字)">本月合计 <b style="color:var(--红);font-size:var(--fs-md);font-variant-numeric:tabular-nums">−¥${数字(合计)}</b></span>
        </div>
      </div>
      ${锁 ? '' : `<div class="工具栏 支出输入栏">
        <div class="日期微调">
          <button type="button" onclick="步进收日期(-1)" title="前一天">‹</button>
          <span class="日期微调字"><span id="收日期字">${今天()}</span><input id="收日期" type="date" value="${今天()}" onchange="同步收日期字(this.value)"></span>
          <button type="button" onclick="步进收日期(1)" title="后一天">›</button>
        </div>
        <input id="收事项" placeholder="支出事项（如：维修水龙头）" style="flex:1;min-width:160px" onkeydown="if(event.key==='Enter')document.getElementById('收金额').focus()">
        <input id="收金额" type="number" placeholder="金额" style="width:110px" onkeydown="if(event.key==='Enter')新增收支()">
        <button class="btn" onclick="新增收支()">记一笔</button>
      </div>`}
      <div class="表格容器"><table>
        <tr><th>日期</th><th>事项</th><th class="数字">金额</th><th class="操作列"></th></tr>
        ${list.map(t => `<tr><td>${转义(t.日期)}</td><td>${转义(t.事项 || t.项目 || '')}</td><td class="数字" style="color:var(--红)">−¥${数字(t.金额)}</td><td class="操作列">${启用删除 && !锁 ? 行删钮HTML(`删除收支(${t.id})`) : ''}</td></tr>`).join('')}
        ${list.length ? `<tr class="表格合计行"><td colspan="2" style="font-weight:var(--fw-semibold)">合计（${list.length} 笔）</td><td class="数字" style="color:var(--红);font-weight:var(--fw-semibold)">−¥${数字(合计)}</td><td></td></tr>` : '<tr><td colspan="4" class="空">本月无支出记录</td></tr>'}
      </table></div>
    </div>`;
}
window.同步收日期字 = function(值) {
  const el = document.getElementById('收日期字');
  if (el && 值) el.textContent = 值;
};
window.步进收日期 = function(差) {
  const inp = document.getElementById('收日期');
  if (!inp) return;
  const 基 = inp.value || 今天();
  const 新值 = typeof 加日 === 'function' ? 加日(基, 差) : 基;
  inp.value = 新值;
  同步收日期字(新值);
};
window.新增收支 = async function() {
  const 日期 = document.getElementById('收日期').value, 事项 = document.getElementById('收事项').value, 金额 = document.getElementById('收金额').value;
  if (!日期 || !事项 || 金额 === '') { 提示('请填完整'); return; }
  const r = await api('/api/transactions', { method: 'POST', body: { 日期, 事项, 金额 } });
  if (r && r.错误) { 提示(r.错误); return; }
  提示('已记录'); 渲染();
};
window.删除收支 = async function(id) {
  const r = await api(`/api/transactions/${id}`, { method: 'DELETE' });
  if (r && r.错误) { 提示(r.错误); return; }
  提示('已删除'); 渲染();
};

