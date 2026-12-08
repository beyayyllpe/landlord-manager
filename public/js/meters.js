// ============ 水电抄表 ============
let 抄表页 = 读状态('抄表页', 1);
let 抄表每页 = Number(localStorage.getItem('抄表每页')) || 50;
let 抄表月筛选 = 读状态('抄表月筛选', null); // null=首次默认当月; ''=全部月份
let 抄表房号筛选 = 读状态('抄表房号筛选', '');
async function 渲染抄表(容器) {
  const 月份 = 全局.settings.当前月份;
  const 初始月 = 抄表月筛选 === null ? (月份 || '') : 抄表月筛选;
  const [所有抄表, 未抄, rooms] = await Promise.all([api('/api/meters'), api(`/api/meters/missing?month=${月份}`), api('/api/rooms')]);
  // 未抄表只显示「未来两天要抄」+「今天及之前已到期未抄」，按交租日升序（无交租日排最后）
  const 今天 = new Date();
  const 未来两天 = new Date(今天.getFullYear(), 今天.getMonth(), 今天.getDate() + 2).getTime();
  const 月末日 = new Date(Number(String(月份).slice(0, 4)), Number(String(月份).slice(5, 7)), 0).getDate();
  const 未抄表列表 = 未抄
    .map(x => {
      const 有效交租日 = x.交租日 ? Math.min(Number(x.交租日), 月末日) : null;
      return { ...x, 交租日期: 有效交租日 ? new Date(`${月份}-${String(有效交租日).padStart(2, '0')}T00:00:00`).getTime() : null };
    })
    .filter(x => x.交租日期 == null || x.交租日期 <= 未来两天)
    .sort((a, b) => (a.交租日期 ?? Infinity) - (b.交租日期 ?? Infinity));
  容器.innerHTML = `
    ${未抄表列表.length ? `<div class="卡片">
      <div class="未抄头">
        <h2 style="margin:0">未抄表<span class="未抄计">${未抄表列表.length}</span></h2>
        <span class="未抄示">点击上月底数可直接修改 · 回车跳下一格并保存</span>
      </div>
      <div class="未抄列表">
        <input type="file" id="抄表识图输入" accept="image/*" capture="environment" style="display:none" onchange="处理抄表识图文件(this)">
        ${未抄表列表.map((x, idx) => {
          const 下一房 = 未抄表列表[idx + 1] ? 未抄表列表[idx + 1].房号 : '';
          return `<div class="未抄行">
            <div class="未抄房区">
              <b class="未抄房号">${转义(x.房号)}</b>
              <span class="未抄日标">${x.交租日 ? x.交租日 + '号' : '—'}</span>
              ${x.租客 ? `<span class="未抄租客">${转义(x.租客)}</span>` : ''}
            </div>
            <div class="未抄表组">
              <div class="读数胶囊 水">
                <span class="读数标">水</span>
                <button type="button" id="只读上月水${转义(x.房号)}" class="读数上月" title="点击修改上月水表底数" data-原值="${x.上月水表 ?? ''}" data-room="${转义(x.房号)}" onclick="解锁上月读数('水',this.dataset.room)">${x.上月水表 ?? '—'}</button>
                <input type="hidden" id="快上月水${转义(x.房号)}" value="${x.上月水表 ?? ''}" data-room="${转义(x.房号)}" onblur="收起上月读数('水',this.dataset.room)" onkeydown="if(event.key==='Enter'){event.preventDefault();收起上月读数('水',this.dataset.room);document.getElementById('快水'+this.dataset.room)?.focus();}">
                <span class="读数箭">→</span>
                <input type="number" class="读数本月" id="快水${转义(x.房号)}" placeholder="本月水表" data-room="${转义(x.房号)}" onkeydown="if(event.key==='Enter'){event.preventDefault();document.getElementById('快电'+this.dataset.room)?.focus();}">
              </div>
              <div class="读数胶囊 电">
                <span class="读数标">电</span>
                <button type="button" id="只读上月电${转义(x.房号)}" class="读数上月" title="点击修改上月电表底数" data-原值="${x.上月电表 ?? ''}" data-room="${转义(x.房号)}" onclick="解锁上月读数('电',this.dataset.room)">${x.上月电表 ?? '—'}</button>
                <input type="hidden" id="快上月电${转义(x.房号)}" value="${x.上月电表 ?? ''}" data-room="${转义(x.房号)}" onblur="收起上月读数('电',this.dataset.room)" onkeydown="if(event.key==='Enter'){event.preventDefault();收起上月读数('电',this.dataset.room);document.getElementById('快电'+this.dataset.room)?.focus();}">
                <span class="读数箭">→</span>
                <input type="number" class="读数本月" id="快电${转义(x.房号)}" placeholder="本月电表" data-room="${转义(x.房号)}" data-next="${转义(下一房)}" onkeydown="if(event.key==='Enter'){event.preventDefault();window.抄表下个焦点=this.dataset.next;快速抄表(this.dataset.room);}">
              </div>
            </div>
            <div class="未抄操区">
              <button type="button" class="btn 次 行内 未抄拍钮" id="识表钮${转义(x.房号)}" data-room="${转义(x.房号)}" onclick="触发拍照识表(this.dataset.room)" title="AI 拍照识别水表/电表读数（只填格不自动保存）">📷 识表</button>
              <button type="button" class="btn 行内 未抄录钮" data-room="${转义(x.房号)}" onclick="快速抄表(this.dataset.room)">记录</button>
            </div>
          </div>`;
        }).join('')}
      </div>
    </div>` : `<div class="卡片" style="padding:14px 20px;display:flex;align-items:center;gap:10px"><span class="状态点标" style="color:var(--ok-text);font-size:15px;font-weight:var(--fw-semibold);letter-spacing:.01em"><i></i>本月全部已抄表</span></div>`}
    <div class="卡片">
      <h2>抄表记录（搜索）</h2>
      <div class="工具栏">
        <input id="抄表搜房号" placeholder="按房号搜索" value="${转义(抄表房号筛选)}" style="width:140px">
        <div class="日期微调"><button type="button" onclick="步进抄表月(-1)" title="上月">‹</button><span class="日期微调字"><span id="抄表搜日期字">${初始月 ? 中文年月(初始月) : '全部月份'}</span><input type="month" id="抄表搜日期" value="${初始月}" data-allow-empty="1" onchange="同步抄表月字(this.value);抄表页=1;过滤抄表()"></span><button type="button" onclick="步进抄表月(1)" title="下月">›</button></div>
        <button type="button" id="抄表清月钮" class="淡操作链" style="${初始月 ? '' : 'display:none'}" onclick="清空抄表月()">× 返回全部</button>
        <select id="抄表每页选" onchange="抄表每页=Number(this.value)||50;localStorage.setItem('抄表每页',String(抄表每页));抄表页=1;过滤抄表()" title="每页显示条数">
          ${[20, 50, 100, 500].map(n => `<option value="${n}" ${抄表每页===n?'selected':''}>${n} 条/页</option>`).join('')}
        </select>
        ${删除模式开关HTML()}
        <span id="抄表计数" style="color:var(--次文字);font-size:13px"></span>
      </div>
      <div class="表格容器"><table id="抄表记录表">
        <tr><th>房号</th><th>日期</th><th>水表</th><th>实用</th><th class="抄表分组">电表</th><th>实用</th><th></th></tr>
      </table></div>
      <div id="抄表分页" class="抄表分页"></div>
    </div>`;
  window.所有抄表数据 = 所有抄表;
  // 房号 → 房间底度与入住月，用于第一条抄表记录及当月新租初始底度隔离前任读数
  window.房间底度 = {};
  for (const r of rooms) if (r.月租金 !== '' && r.月租金 != null) {
    window.房间底度[r.房号] = { 水: r.水表底度, 电: r.电表底度, 入住月: r.入住日 ? String(r.入住日).slice(0, 7) : '' };
  }
  过滤抄表();
  document.getElementById('抄表搜房号').addEventListener('input', () => { 抄表页 = 1; 过滤抄表(); });
}
window.同步抄表月字 = function(v) {
  const z = document.getElementById('抄表搜日期字');
  const q = document.getElementById('抄表清月钮');
  if (z) z.textContent = v ? 中文年月(v) : '全部月份';
  if (q) q.style.display = v ? '' : 'none';
};
window.步进抄表月 = function(差) {
  const inp = document.getElementById('抄表搜日期');
  if (!inp) return;
  const 基 = inp.value || (全局.settings && 全局.settings.当前月份) || 今天().slice(0, 7);
  const 新值 = typeof 加月 === 'function' ? 加月(基, 差) : 基;
  inp.value = 新值;
  同步抄表月字(新值);
  抄表页 = 1;
  过滤抄表();
};
window.清空抄表月 = function() {
  const inp = document.getElementById('抄表搜日期');
  if (!inp) return;
  inp.value = '';
  同步抄表月字('');
  抄表页 = 1;
  过滤抄表();
};
window.切抄表页 = function(目标) {
  抄表页 = Math.max(1, Number(目标) || 1);
  过滤抄表();
};
window.过滤抄表 = function() {
  const 房号词 = (document.getElementById('抄表搜房号')?.value || '').trim().toLowerCase();
  const 日期词 = (document.getElementById('抄表搜日期')?.value || '').trim();
  抄表房号筛选 = document.getElementById('抄表搜房号')?.value || '';
  抄表月筛选 = 日期词;
  写状态('抄表房号筛选', 抄表房号筛选);
  写状态('抄表月筛选', 抄表月筛选);
  写状态('抄表页', 抄表页);
  const 数据 = window.所有抄表数据 || [];
  const 底度 = window.房间底度 || {};
  // 计算每房每条记录的「上月底度」：同房按日期排序后，上月底度 = 前一条读数（无前条则用房间底度）
  const 按房 = {};
  for (const m of 数据) (按房[m.房号] = 按房[m.房号] || []).push(m);
  for (const 房号 in 按房) 按房[房号].sort((a, b) => (a.日期 || '').localeCompare(b.日期 || '') || (a.id || 0) - (b.id || 0));
  const 上月 = {};
  for (const 房号 in 按房) {
    let 前 = null;
    const 新入住月 = 底度[房号]?.入住月 || '';
    for (const m of 按房[房号]) {
      const 是新租初抄 = Boolean(新入住月 && String(m.日期 || '').slice(0, 7) === 新入住月);
      if (是新租初抄) {
        上月[m.id] = { 水: m.水表, 电: m.电表 };
        前 = null;
        continue;
      }
      const 水起 = (m.上月水表 !== '' && m.上月水表 != null) ? m.上月水表 : (前 ? 前.水表 : (底度[房号]?.水 ?? ''));
      const 电起 = (m.上月电表 !== '' && m.上月电表 != null) ? m.上月电表 : (前 ? 前.电表 : (底度[房号]?.电 ?? ''));
      上月[m.id] = { 水: 水起, 电: 电起 };
      前 = m;
    }
  }
  const 列表 = 数据.filter(m => (!房号词 || String(m.房号).toLowerCase().includes(房号词)) && (!日期词 || String(m.日期).startsWith(日期词)));
  列表.sort((a, b) => (b.id || 0) - (a.id || 0)); // 最新录入的抄表排最前
  const 表 = document.getElementById('抄表记录表');
  const 读数列 = (前, 现, 单位, 组类 = '') => {
    const 差 = (前 !== '' && 前 != null && 现 !== '' && 现 != null) ? Math.max(0, Number(现) - Number(前)) : null;
    const 前文 = (前 !== '' && 前 != null) ? 前 : '—';
    const 现文 = (现 !== '' && 现 != null) ? 现 : '—';
    return `<td class="${组类}" style="color:var(--次文字);font-variant-numeric:tabular-nums">${前文} → ${现文}</td><td style="color:var(--文字);font-weight:500;font-variant-numeric:tabular-nums">${差 != null ? `${精金额(差)} ${单位}` : '—'}</td>`;
  };
  const 总数 = 列表.length;
  const 总页 = Math.max(1, Math.ceil(总数 / 抄表每页));
  if (抄表页 > 总页) 抄表页 = 总页;
  const 页列表 = 列表.slice((抄表页 - 1) * 抄表每页, 抄表页 * 抄表每页);
  表.innerHTML = `<tr><th>房号</th><th>日期</th><th>水表</th><th>实用</th><th class="抄表分组">电表</th><th>实用</th><th></th></tr>` +
    (页列表.length ? 页列表.map(m => `<tr><td><b>${转义(m.房号)}</b></td><td style="color:var(--次文字);font-variant-numeric:tabular-nums">${转义(m.日期)}</td>${读数列((上月[m.id] || {}).水, m.水表, '方')}${读数列((上月[m.id] || {}).电, m.电表, '度', '抄表分组')}<td class="操作列">${启用删除 && !月份锁定(m.日期) ? 行删钮HTML(`撤销抄表记录('${转义(m.房号)}','${转义(m.日期)}')`, '撤销') : ''}</td></tr>`).join('') : '<tr><td colspan="7" class="空">无记录</td></tr>');
  const 计数 = document.getElementById('抄表计数');
  if (计数) 计数.textContent = (房号词 || 日期词) ? `匹配 ${总数} 条` : `共 ${总数} 条`;
  const 分页区 = document.getElementById('抄表分页');
  if (分页区) {
    if (总页 <= 1) {
      分页区.innerHTML = '';
    } else {
      分页区.innerHTML = `
        <span class="抄表分页信息">共 ${总数} 条 · 第 ${抄表页} / ${总页} 页</span>
        <div class="抄表分页钮组">
          <button type="button" class="btn 次 小" ${抄表页<=1?'disabled':''} onclick="切抄表页(${抄表页-1})">上一页</button>
          <button type="button" class="btn 次 小" ${抄表页>=总页?'disabled':''} onclick="切抄表页(${抄表页+1})">下一页</button>
        </div>`;
    }
  }
};
window.解锁上月读数 = function(类型, 房号) {
  const 钮 = document.getElementById(`只读上月${类型}${房号}`);
  const 框 = document.getElementById(`快上月${类型}${房号}`);
  if (!框) return;
  框.type = 'number';
  框.className = '读数上月输';
  框.placeholder = '上月';
  if (钮) 钮.style.display = 'none';
  框.focus();
  框.select();
};
window.收起上月读数 = function(类型, 房号) {
  const 钮 = document.getElementById(`只读上月${类型}${房号}`);
  const 框 = document.getElementById(`快上月${类型}${房号}`);
  if (!框 || !钮) return;
  const 值 = String(框.value ?? '').trim();
  const 原值 = String(钮.getAttribute('data-原值') ?? '');
  框.type = 'hidden';
  框.className = '';
  钮.textContent = 值 !== '' ? 值 : '—';
  钮.classList.toggle('已改', 值 !== 原值);
  钮.style.display = '';
};
window.快速抄表 = async function(房号) {
  const 水 = document.getElementById('快水' + 房号).value, 电 = document.getElementById('快电' + 房号).value;
  const 上月水 = document.getElementById('快上月水' + 房号)?.value ?? '', 上月电 = document.getElementById('快上月电' + 房号)?.value ?? '';
  if (水 === '' && 电 === '') { 提示('请填读数'); return; }
  const r = await api('/api/meters', { method: 'POST', body: { 房号, 水表: 水 === '' ? null : 水, 电表: 电 === '' ? null : 电, 上月水表: 上月水, 上月电表: 上月电 } });
  if (r && r.错误) { 提示(r.错误); return; }
  提示('已记录');
  const 下房 = window.抄表下个焦点 || '';
  window.抄表下个焦点 = '';
  await 渲染();
  if (下房) document.getElementById('快水' + 下房)?.focus();
};
window.撤销抄表记录 = async function(房号, 日期) {
  const 月份 = String(日期 || '').slice(0, 7);
  if (!await 询问确认('撤销抄表', `确定撤销 ${转义(房号)} ${月份} 最后一条抄表记录？`)) return;
  const r = await api(`/api/meters/undo?房号=${encodeURIComponent(房号)}&月份=${encodeURIComponent(月份)}`, { method: 'DELETE' });
  if (r && r.错误) { 提示(r.错误); return; }
  提示('已撤销'); 渲染();
};

// AI 拍照识表：前端等比压缩照片至 1280px JPEG 后识别，只代填输入框、必须人工核对点「记录」才入账
let 当前识表目标房号 = '';
window.触发拍照识表 = function(房号) {
  当前识表目标房号 = String(房号 || '');
  const inp = document.getElementById('抄表识图输入');
  if (!inp) return;
  inp.value = '';
  inp.click();
};
function 压缩表盘图片为DataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('无法解析该图片格式'));
      img.onload = () => {
        const maxSide = 1280;
        let w = img.naturalWidth || img.width || 800;
        let h = img.naturalHeight || img.height || 600;
        if (w > maxSide || h > maxSide) {
          const r = Math.min(maxSide / w, maxSide / h);
          w = Math.max(1, Math.round(w * r));
          h = Math.max(1, Math.round(h * r));
        }
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(cv.toDataURL('image/jpeg', 0.84));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
window.处理抄表识图文件 = async function(inp) {
  const file = inp && inp.files && inp.files[0];
  const 房号 = 当前识表目标房号;
  if (!file || !房号) return;
  const 钮 = document.getElementById('识表钮' + 房号);
  const 原字 = 钮 ? 钮.textContent : '📷 识表';
  if (钮) { 钮.disabled = true; 钮.textContent = '识别中…'; }
  try {
    const dataUrl = await 压缩表盘图片为DataUrl(file);
    const 上月水表 = document.getElementById('快上月水' + 房号)?.value ?? '';
    const 上月电表 = document.getElementById('快上月电' + 房号)?.value ?? '';
    const r = await api('/api/ai/ocr-meter', {
      method: 'POST',
      body: { imageDataUrl: dataUrl, 房号, 上月水表, 上月电表 },
    });
    if (!r || !r.ok || r.错误) {
      提示((r && r.错误) || '识表失败，请手动输入');
      return;
    }
    const 水框 = document.getElementById('快水' + 房号);
    const 电框 = document.getElementById('快电' + 房号);
    const 填了 = [];
    if (r.水表 != null && 水框) {
      水框.value = String(r.水表);
      水框.classList.add('ai识表高亮');
      setTimeout(() => 水框.classList.remove('ai识表高亮'), 3200);
      填了.push(`水表 ${r.水表}`);
    }
    if (r.电表 != null && 电框) {
      电框.value = String(r.电表);
      电框.classList.add('ai识表高亮');
      setTimeout(() => 电框.classList.remove('ai识表高亮'), 3200);
      填了.push(`电表 ${r.电表}`);
    }
    if (!填了.length && r.读数 != null) {
      const 目标框 = (电框 && !电框.value) ? 电框 : 水框;
      if (目标框) {
        目标框.value = String(r.读数);
        目标框.classList.add('ai识表高亮');
        setTimeout(() => 目标框.classList.remove('ai识表高亮'), 3200);
        填了.push(`读数 ${r.读数}`);
      }
    }
    if (电框 && r.电表 != null) 电框.focus();
    else if (水框 && r.水表 != null) 水框.focus();
    提示(填了.length ? `📷 ${房号} 已填入${填了.join('、')}，请核对后点「记录」` : '未识出读数，请手动输入');
  } catch (e) {
    提示('识表出错：' + (e && e.message ? e.message : '请重试'));
  } finally {
    if (钮) { 钮.disabled = false; 钮.textContent = 原字; }
    if (inp) inp.value = '';
  }
};

