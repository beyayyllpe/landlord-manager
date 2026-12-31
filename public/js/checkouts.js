// ============ 退房 ============
let 退房搜索词 = 读状态('退房搜索词', '');
async function 渲染退房(容器, ctx) {
  const reqOpt = ctx && ctx.signal ? { signal: ctx.signal } : undefined;
  const list = await api('/api/checkouts', reqOpt);
  if (ctx && !ctx.有效()) return;
  if (ctx && ctx.标记已写入) ctx.标记已写入();
  容器.innerHTML = `
    <div class="卡片">
      <h2>退房记录</h2>
      <div class="工具栏"><input id="退房搜房号" placeholder="按房号或姓名搜索" value="${转义(退房搜索词)}" style="width:170px"><span id="退房计数" style="color:var(--次文字);font-size:13px"></span></div>
      <div class="表格容器"><table id="退房记录表" class="退房表">
        <tr><th>日期</th><th>房号</th><th>姓名</th><th>总押金</th><th>水电总额</th><th>卫生费</th><th>退还金额</th><th></th></tr>
      </table></div>
    </div>`;
  window.退房数据 = list;
  过滤退房();
  document.getElementById('退房搜房号').addEventListener('input', 过滤退房);
}
function 归档已到期(r) {
  if (!r || !r.保留至) return false;
  const 今日 = 今天();
  return String(r.保留至) < 今日;
}
window.过滤退房 = function() {
  退房搜索词 = document.getElementById('退房搜房号')?.value || '';
  写状态('退房搜索词', 退房搜索词);
  const 关键词 = 退房搜索词.trim().toLowerCase();
  const 列表 = (window.退房数据 || []).filter(r => (!关键词 || String(r.房号 || '').toLowerCase().includes(关键词) || String(r.租客 || '').toLowerCase().includes(关键词)));
  const 表 = document.getElementById('退房记录表');
  表.innerHTML =
    `<tr><th>日期</th><th>房号</th><th>姓名</th><th>总押金</th><th>水电总额</th><th>卫生费</th><th>退还金额</th><th class="操作列"></th></tr>` +
    (列表.length ? 列表.map(r => {
      const 退数 = Number(r.退入金额) || 0;
      const 倒补标 = 退数 < 0
        ? (!r.倒补已结清
          ? ' <span class="徽章 欠款" style="margin-left:4px">待补缴</span>'
          : (r.倒补处理方式 === '核收'
            ? ` <span class="徽章 已核收" style="margin-left:4px">已核收 ¥${数字(r.倒补实收)}</span>`
            : ' <span class="徽章 已平账" style="margin-left:4px">已平账</span>'))
        : '';
      const 退注 = String(r.账务备注 || r.倒补备注 || '').trim();
      const 退注钮 = 退注
        ? `<button type="button" class="账注徽章" data-note-kind="checkout" data-checkout-id="${Number(r.id)}" data-room="${转义(r.房号)}" data-note="${转义(退注)}" onclick="点击行账务备注(this, event)" title="查看或编辑账务备注">注</button>`
        : `<button type="button" class="账注轻钮" data-note-kind="checkout" data-checkout-id="${Number(r.id)}" data-room="${转义(r.房号)}" data-note="" onclick="点击行账务备注(this, event)" title="添加账务备注">注+</button>`;
      const 行类名 = [归档已到期(r) ? '归档过期行' : '', 退注 ? '有账务备注' : ''].filter(Boolean).join(' ');
      const 行属性 = `data-note-kind="checkout" data-checkout-id="${Number(r.id)}" data-room="${转义(r.房号)}"${退注 ? ` data-acct-note="${转义(退注)}" data-acct-note-title="${转义(`${r.房号} · ${r.日期 || ''} 退房账务备注`)}"` : ''}`;
      return `<tr${行类名 ? ` class="${行类名}"` : ''} ${行属性}>
      <td>${转义(r.日期)}${归档已到期(r) ? ' <span class="归档过期标" title="已超过资料保留期限，可按需人工清理">已到期</span>' : ''}</td><td><b>${转义(r.房号)}</b>${退注钮}</td>
      <td>${转义(r.租客 || '—')}</td>
      <td>¥${数字((Number(r.押金)||0)+(Number(r.房卡押金)||0))}</td>
      <td>¥${数字(r.水电总额)}</td>
      <td>¥${数字(r.退房卫生费)}</td>
      <td style="color:var(--红);font-weight:var(--fw-semibold)">¥${数字(r.退入金额)}${倒补标}</td>
      <td class="操作列"><button class="文字链 主" onclick="打开退房详情(${r.id})">详细</button></td>
    </tr>`;
    }).join('') : '<tr><td colspan="8" class="空">暂无退房记录</td></tr>');
  const 计数 = document.getElementById('退房计数');
  if (计数) 计数.textContent = 关键词 ? `匹配 ${列表.length} 条` : '';
};
window.打开退租快照 = function(id) {
  if (全局 && 全局.settings && !全局.settings.自动备份已启用) {
    提示('请先解锁备份密钥后再查看退租快照');
    if (typeof 弹出备份密钥解锁 === 'function') 弹出备份密钥解锁(true);
    return;
  }
  const r = (window.退房数据 || []).find(x => x.id === id);
  if (r && r.归档目录) window.open(`/api/archives/snapshot?dir=${encodeURIComponent(r.归档目录)}`, '_blank', 'noopener');
};
function 归档条HTML(r) {
  const 附件 = r.附件 || [];
  const 附件html = 附件.length
    ? 附件.map(a => `<span class="归档附件项"><a href="javascript:void(0)" data-pid="${转义(a.pid)}" data-name="${转义(a.名称 || '')}" onclick="查看附件(this.dataset.pid,this.dataset.name)">${转义(a.类型)}：${转义(a.名称)}</a> <button type="button" class="文字链" data-pid="${转义(a.pid)}" data-name="${转义(a.名称 || '')}" onclick="下载附件(this.dataset.pid,this.dataset.name)">下载</button></span>`).join('　')
    : '<span style="color:var(--次文字)">无附件</span>';
  const 可清归档 = r.归档状态 === '已归档' || r.归档状态 === '待归档' || !!r.归档目录 || 附件.length > 0;
  const 删档钮 = 可清归档
    ? `<button type="button" class="btn 危险 小" onclick="删除退房归档(${Number(r.id)})">删除归档</button>`
    : '';
  let 状态;
  if (r.归档状态 === '已归档') {
    状态 = `<span>已归档（${转义(r.归档目录)}）</span> <button type="button" class="btn 次 小" onclick="打开退租快照(${Number(r.id)})">查看退租快照</button> ${删档钮}`;
  } else if (r.归档状态 === '待归档') {
    状态 = `<span style="color:var(--warn-text, #8a5a00)">待归档：请先在「设置」里解锁备份密钥，解锁后自动完成</span> ${删档钮}`;
  } else if (r.归档状态 === '已清理') {
    状态 = '<span style="color:var(--次文字)">归档文件已手动删除（退房结算记录已保留）</span>';
  } else {
    状态 = '<span style="color:var(--次文字)">旧版本记录，未归档</span>';
  }
  const 过期 = 归档已到期(r);
  const 保留文案 = r.归档状态 === '已清理' ? '' : (过期
    ? `<div style="color:var(--红);font-weight:500">资料保留至 ${转义(r.保留至)}（已超过保留期限，可点击上方「删除归档」清理）</div>`
    : `<div style="color:var(--次文字)">资料保留至 ${转义(r.保留至 || '—')}（到期仅提醒，不会自动删除）</div>`);
  return `<div class="归档条"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${状态}</div><div>附件：${附件html}</div>${保留文案}</div>`;
}
window.删除退房归档 = async function(id) {
  const r = (window.退房数据 || []).find(x => x.id === id);
  if (!await 询问确认('手动删除归档', `确定删除「${转义(r?.房号 || '')}」的归档文件夹和加密附件？删除后不可恢复，但会保留退房结算单记录。`)) return;
  const res = await api(`/api/checkouts/${id}/archive`, { method: 'DELETE' });
  if (res.错误) { 提示(res.错误); return; }
  提示('已删除归档文件（退房记录已保留）');
  关闭模态();
  渲染();
};
window.打开退房详情 = function(id) {
  const r = (window.退房数据 || []).find(x => x.id === id);
  if (!r) return;
  const 数 = v => Number(v) || 0;
  const 应收 = 数(r.押金) + 数(r.房卡押金) + 数(r.留存金额);
  const 应扣 = 数(r.水电总额) + 数(r.退房卫生费) + 数(r.房间损耗) + 数(r.欠款对冲);
  const 净额 = 应收 - 应扣;
  const 应退还 = 净额 === 0 ? 0 : Math.sign(净额) * Math.round(Math.abs(净额) + 1e-9); // 半值远离零取整，与后端退入金额完全一致
  const 对不上 = Math.abs(应退还 - 数(r.退入金额)) > 0.5; // 旧版本漏减水电写下的老记录会在这里露馅（取整后按整数比较）
  // 单据行：说明走小字副行；水电底度并进说明里，不再单列一张明细表（原版和「应扣款项」两处重复）
  const 行 = (标签, 值, 说明) => `<tr><td>${标签}${说明 ? `<div class="退租说明">${转义(说明)}</div>` : ''}</td><td class="数字">${值}</td></tr>`;
  const 有读 = v => v !== '' && v != null;
  const 抄表说明 = (上, 退, 量, 单位, 单价) => `${有读(上) ? 上 : '—'} → ${有读(退) ? 退 : '—'}　用 ${量} ${单位} × ${单价} 元`;
  const 信息项 = (标签, 值) => `<div><span>${标签}</span><b>${转义(值 || '—')}</b></div>`;
  打开模态(`<h2>退租结算单</h2>
    <div class="退租单">
      <div class="退租单头">
        <div class="退租单号"><span>房号</span><b>${转义(r.房号)}</b></div>
        <div class="退租单信息">
          ${信息项('租客', r.租客)}
          ${信息项('退房日期', r.日期)}
          ${信息项('电话', r.电话)}
          ${信息项('身份证', r.身份证)}
        </div>
      </div>
      <table class="退租表">
        <tr class="退租组头 应退"><th>应退款项</th><th class="数字">金额</th></tr>
        ${行('押金', '¥' + 数字(r.押金))}
        ${行('房卡押金', '¥' + 数字(r.房卡押金))}
        ${(() => {
          const 未 = r.未交押金快照;
          const 未总 = 未 ? (数(未.押金) + 数(未.房卡押金)) : 0;
          if (!(未总 > 0)) return '';
          const 说明 = [数(未.押金) > 0 ? `房屋押金 ¥${数字(未.押金)}` : '', 数(未.房卡押金) > 0 ? `房卡押金 ¥${数字(未.房卡押金)}` : ''].filter(Boolean).join(' + ');
          return 行('未交押金（未收，已免计）', '¥0', `合同待补 ${说明}，退房不退也不计欠`);
        })()}
        ${数(r.留存金额) ? (() => {
          const 原注 = String(r.留存说明 || '').trim();
          const 预注 = r.预缴详情 && r.预缴详情.说明 ? String(r.预缴详情.说明).trim() : '';
          let 展示注 = 原注 || '预缴剩余';
          if (预注) {
            if (!原注 || /^预缴剩余\s*¥[\d,.]+$/.test(原注)) 展示注 = 预注;
            else if (/^预缴剩余\s*¥[\d,.]+\s*\+/.test(原注)) 展示注 = 原注.replace(/^预缴剩余\s*¥[\d,.]+/, 预注);
          }
          return 行('预缴 / 留存', '¥' + 数字(r.留存金额), 展示注);
        })() : ''}
        <tr class="退租小计"><td>应退小计</td><td class="数字">¥${数字(应收)}</td></tr>
        <tr class="退租组头 应扣"><th>应扣款项</th><th class="数字">金额</th></tr>
        ${(() => {
          const 含上期 = r.欠款对冲明细 && r.欠款对冲明细.起度来源 === '上月底度' ? '（含上期未结）' : '';
          return `
            ${行('水费', '−¥' + 数字(r.水费), 抄表说明(r.上月水底, r.退房水底, r.用水量, '方', r.水费单价) + 含上期)}
            ${行('电费', '−¥' + 数字(r.电费), 抄表说明(r.上月电底, r.退房电底, r.用电量, '度', r.电费单价) + 含上期)}`;
        })()}
        ${数(r.退房卫生费) ? 行('退房卫生费', '−¥' + 数字(r.退房卫生费)) : ''}
        ${数(r.房间损耗) ? 行('房间损耗', '−¥' + 数字(r.房间损耗), r.损耗说明) : ''}
        ${(() => {
          const d = r.欠款对冲明细;
          const 有拆 = d && (数(d.上月结转) + 数(d.本期房租) + 数(d.本期管理费) + 数(d.原账单损耗) + Math.abs(数(d.其它补扣)) + 数(d.已收抵扣) + 数(d.多收转留存) > 0 || (Array.isArray(d.其它补扣项) && d.其它补扣项.length > 0));
          if (!有拆) {
            return 数(r.欠款对冲) ? 行('欠款对冲（押金抵扣）', '−¥' + 数字(r.欠款对冲), `${r.欠款对冲月份 ? r.欠款对冲月份 + ' 月账单欠款' : '退房前欠款'}，不计入收入`) : '';
          }
          const 项 = [];
          if (数(d.上月结转) > 0) 项.push(行('未结账单 · 上月结转', '−¥' + 数字(d.上月结转)));
          if (数(d.本期房租) > 0) 项.push(行(d.房租含管理费 ? '未结账单 · 本期房租+管理费' : '未结账单 · 本期房租（协商）', '−¥' + 数字(d.本期房租)));
          if (数(d.本期管理费) > 0) 项.push(行('未结账单 · 本期管理费', '−¥' + 数字(d.本期管理费)));
          if (数(d.原账单损耗) > 0) 项.push(行('未结账单 · 原账单损耗', '−¥' + 数字(d.原账单损耗)));
          if (Array.isArray(d.其它补扣项) && d.其它补扣项.length) {
            for (const x of d.其它补扣项) {
              const 额 = 数(x.金额);
              if (额 > 0) {
                项.push(行('其它补扣', '−¥' + 数字(额), x.说明 || ''));
              } else if (额 < 0) {
                const 补注 = 数(d.多收转留存) > 0 ? '已计入上方留存应退' : '已抵减待结欠款';
                项.push(行('其它补贴', '+¥' + 数字(Math.abs(额)), [x.说明 || '', 补注].filter(Boolean).join(' · ')));
              }
            }
          } else if (数(d.其它补扣) > 0) {
            项.push(行('其它补扣', '−¥' + 数字(d.其它补扣), d.其它说明 || ''));
          } else if (数(d.其它补扣) < 0) {
            const 补注 = [d.其它说明 || '', 数(d.多收转留存) > 0 ? '已计入上方留存应退' : '已抵减待结欠款'].filter(Boolean).join(' · ');
            项.push(行('其它补贴', '+¥' + 数字(Math.abs(数(d.其它补扣))), 补注));
          }
          if (数(d.已收抵扣) > 0) 项.push(行('本月已收/补缴抵扣', '+¥' + 数字(d.已收抵扣), 数(d.多收转留存) > 0 ? `已从应扣扣减，多出 ¥${数字(d.多收转留存)} 已计入上方留存抵扣` : '已从上述未结项扣减'));
          return 项.join('');
        })()}
        <tr class="退租小计"><td>应扣小计</td><td class="数字">−¥${数字(应扣)}</td></tr>
      </table>
      <div class="退租总 ${数(r.退入金额) < 0 ? '补' : '退'}">
        <div class="退租总左">
          <div class="退租总标">${数(r.退入金额) < 0 ? '应补缴' : '实退'}</div>
          <div class="退租总算式">应退 ¥${数字(应收)} − 应扣 ¥${数字(应扣)}</div>
        </div>
        <b class="退租总额">¥${数字(Math.abs(r.退入金额))}</b>
      </div>
      ${(() => {
        const 约定备注 = String(r.备注 || '').trim();
        return 约定备注 ? `<div class="退租备注条"><span>备注 / 约定条款</span><p>${转义(约定备注)}</p></div>` : '';
      })()}
      ${对不上 ? `<div class="退租警告">提示：退还金额 ¥${数字(r.退入金额)} 与「应退 − 应扣」= ¥${数字(应退还)} 对不上，这是旧版本漏减水电费留下的老记录</div>` : ''}
      ${数(r.退入金额) < 0 ? (() => {
        const 涉月 = String(r.倒补核收月份 || r.倒补平账月份 || r.日期 || '').slice(0, 7);
        const 可撤 = Boolean(r.倒补已结清 && (!涉月 || !月份锁定(涉月)));
        if (!r.倒补已结清) {
          return `<div class="退租补缴栏 待补">
            <div><b>待租客补缴 ¥${数字(Math.abs(数(r.退入金额)))}</b><span>可核收到当月实收，或点平账核销（不计实收）</span></div>
            <button type="button" class="btn 小" onclick="打开退房补缴弹窗(${Number(r.id)},'',()=>{过滤退房();打开退房详情(${Number(r.id)})})">核收 / 平账</button>
          </div>`;
        }
        const 文 = r.倒补处理方式 === '核收'
          ? `已核收补缴 ¥${数字(r.倒补实收)}（已计入 ${转义(r.倒补核收月份 || '当前月')} 月租实收${r.倒补处理日期 ? ' · ' + 转义(r.倒补处理日期) : ''}）`
          : `已平账核销（未收回款项，实收计 ¥0${r.倒补平账月份 ? ' · ' + 转义(r.倒补平账月份) : ''}）`;
        return `<div class="退租补缴栏 ${r.倒补处理方式 === '核收' ? '已核收' : '已平账'}">
          <div><b>${r.倒补处理方式 === '核收' ? '补缴已核收' : '补缴已平账'}</b><span>${文}</span></div>
          ${可撤 ? `<button type="button" class="btn 次 小" onclick="撤销退房补缴处理(${Number(r.id)},()=>{过滤退房();打开退房详情(${Number(r.id)})})">撤销处理</button>` : ''}
        </div>`;
      })() : ''}
      ${(() => {
        const 房东注 = String(r.账务备注 || r.倒补备注 || '').trim();
        return 房东注 ? `<div class="退租内部备注条"><span>内部账务备注</span><p>${转义(房东注)}</p></div>` : '';
      })()}
    </div>
    ${归档条HTML(r)}
    <div style="margin-top:14px;display:flex;align-items:center;gap:8px;justify-content:flex-end;flex-wrap:wrap">
      ${月份锁定(r.日期)
        ? `<span style="color:var(--次文字);font-size:13px;margin-right:auto">该月已锁定，不可修改金额（可随时补充内部账务备注）</span>`
        : (距今天数(r.日期) > 3
          ? `<span style="color:var(--次文字);font-size:13px;margin-right:auto">退房已超过 3 天，不可撤销</span>`
          : '')}
      <div class="分段操作栏">
        <button type="button" class="分段钮" data-note-kind="checkout" data-checkout-id="${Number(r.id)}" data-room="${转义(r.房号)}" data-from-detail="1" data-note="${转义(String(r.账务备注 || r.倒补备注 || ''))}" onclick="点击行账务备注(this, event)">账务备注</button>
        ${!月份锁定(r.日期) && 距今天数(r.日期) <= 3 ? `<button type="button" class="分段钮 红" onclick="打开撤销退房选择(${r.id})">撤销退房</button>` : ''}
        ${启用删除 && !月份锁定(r.日期) ? `<button type="button" class="分段钮 红" onclick="删除退房(${r.id})">删除记录</button>` : ''}
        <button type="button" class="btn" onclick="请求关闭模态()">关闭</button>
      </div>
    </div>`);
};
window.打开撤销退房选择 = function(id) {
  const r = (window.退房数据 || []).find(x => x.id === id);
  if (!r) return;
  const 退数 = Number(r.退入金额) || 0;
  const 金额摘要 = 退数 < 0 ? `应补缴 ¥${数字(Math.abs(退数))}` : `实退 ¥${数字(退数)}`;
  const 禁改 = Boolean(r.倒补已结清);
  打开模态(`<h2>${转义(r.房号)} 退租操作</h2>
    <p style="margin:6px 0 14px;font-size:13px;color:var(--次文字)">
      ${转义(r.租客 || '未填姓名')} · 退房日期 ${转义(r.日期 || '—')} · ${金额摘要}
    </p>
    <div class="退房撤销选组">
      <button type="button" class="退房撤销选卡 主" ${禁改 ? 'disabled' : ''} onclick="打开修改退租单(${Number(r.id)})">
        <b>修改退租单</b>
        <span>${禁改
          ? '该记录已核收/平账补缴，请先返回退租单点「撤销处理」后再修改'
          : '保留已填水电、押金勾选、补扣项与备注直接修改；保存后原位更新退租单、流水与快照，取消不改动任何数据'}</span>
      </button>
      <button type="button" class="退房撤销选卡 危" onclick="撤销退房(${Number(r.id)})">
        <b>撤销退房</b>
        <span>彻底撤销本次退房，恢复房间为在租状态，并删除本条退房记录与退还支出流水</span>
      </button>
    </div>
    <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="btn 次" onclick="打开退房详情(${Number(r.id)})">返回退租单</button>
    </div>`);
};
window.打开修改退租单 = function(id) {
  const r = (window.退房数据 || []).find(x => x.id === id);
  if (!r) return;
  if (r.倒补已结清) {
    提示('该退房记录已做过补缴核收/平账处理，请先在退租单点「撤销处理」后再修改');
    return;
  }
  打开退房模态(r.房号, r.日期 || '', { 编辑id: r.id });
};
window.撤销退房 = async function(id) {
  if (window._退房操作中) return;
  const r = (window.退房数据 || []).find(x => x.id === id);
  if (!await 询问确认('撤销退房', `确定撤销「${转义(r?.房号 || '')}」的退房？房间将恢复为在租状态，退还流水一并删除。`)) return;
  window._退房操作中 = true;
  try {
    const 结果 = await api(`/api/checkouts/undo/${id}`, { method: 'POST' });
    if (结果 && 结果.错误) { 提示(结果.错误); return; }
    提示(`已撤销 ${结果.房号} 的退房`); 关闭模态(); 渲染();
  } finally { window._退房操作中 = false; }
};
window.删除退房 = async function(id) {
  if (!await 询问确认('删除退房记录', '确定删除这条退房记录？')) return;
  const r = await api(`/api/checkouts/${id}`, { method: 'DELETE' });
  if (r && r.错误) { 提示(r.错误); return; }
  提示('已删除'); 关闭模态(); 渲染();
};

