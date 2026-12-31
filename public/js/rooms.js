// ============ 房间档案 ============
async function 渲染房间(容器, ctx) {
  const reqOpt = ctx && ctx.signal ? { signal: ctx.signal } : undefined;
  const rooms = await api('/api/rooms', reqOpt);
  if (ctx && !ctx.有效()) return;
  if (ctx && ctx.标记已写入) ctx.标记已写入();
  const 在租列表 = rooms.filter(r => r.月租金 !== '' && r.月租金 != null);
  容器.innerHTML = `
    ${硬账目卡片(在租列表)}
    <div class="卡片">
      <div class="工具栏"><span style="color:var(--次文字);font-size:var(--fs-sm);flex:1">共 ${在租列表.length} 间在租</span><button class="btn" onclick="打开房间模态()">+ 添加租户</button></div>
      <div class="表格容器"><table class="固定首列 房档表">
        <tr><th class="列-房号">房号</th><th class="列-租客">租客</th><th class="列-电话">电话</th><th class="数字 列-月租">月租</th><th class="数字 列-押金">押金</th><th class="数字 列-房卡">房卡</th><th class="列-入住">入住日</th><th class="操作列 列-操作">操作</th></tr>
        ${在租列表.map(r => {
          const 欠押 = Number(r.待补押金) || 0;
          const 欠卡 = Number(r.待补房卡押金) || 0;
          return `<tr>
          <td class="列-房号"><b>${转义(r.房号)}</b></td>
          <td class="列-租客">${r.租客姓名 ? 转义(r.租客姓名) : '<span class="淡占位">—</span>'}</td>
          <td class="列-电话" style="color:var(--次文字);font-variant-numeric:tabular-nums">${r.电话 ? 转义(r.电话) : '<span class="淡占位">—</span>'}</td>
          <td class="数字 列-月租 房钱"><span class="币">¥</span>${数字(r.月租金)}</td>
          <td class="数字 列-押金"><span class="币">¥</span>${数字(r.押金)}${欠押 > 0 ? `<span class="房欠标">待补${数字(欠押)}</span>` : ''}</td>
          <td class="数字 列-房卡"><span class="币">¥</span>${数字(r.房卡押金)}${欠卡 > 0 ? `<span class="房欠标">待补${数字(欠卡)}</span>` : ''}</td>
          <td class="列-入住" style="color:var(--次文字);font-variant-numeric:tabular-nums">${转义(r.入住日||'—')}</td>
          <td class="操作列 列-操作" style="white-space:nowrap">
            <button type="button" class="文字链 主" onclick="打开详情('${转义(r.房号)}')">详情</button>
            <button type="button" class="文字链 黄" onclick="打开换房模态('${转义(r.房号)}')">换房</button>
            ${(r.预缴笔数 || 0) > 0 ? `<button type="button" class="文字链 绿" onclick="打开预缴模态('${转义(r.房号)}')" title="预缴余额 ¥${数字(r.预缴余额 || 0)}">预缴</button>` : ''}
            <button type="button" class="文字链 危" onclick="打开退房模态('${转义(r.房号)}')">退房</button>
          </td>
        </tr>`;
        }).join('')}
        ${在租列表.length ? '' : '<tr><td colspan="8" class="空">暂无在租房间，点右上角「添加租户」录入</td></tr>'}
      </table></div>
    </div>`;
}
// 硬账目：当前在租房间「月租金 + 管理费」的应收总额（满租满月的理论值，不含水电/损耗，也不看实际收没收）
function 硬账目卡片(在租列表) {
  const 合计 = (键) => 在租列表.reduce((和, r) => 和 + (Number(r[键]) || 0), 0);
  const 房租 = 合计('月租金'), 管理费 = 合计('管理费');
  const 总额 = 房租 + 管理费;
  const 房租比 = 总额 > 0 ? Math.round(房租 / 总额 * 1000) / 10 : 0;
  const 管理费比 = 总额 > 0 ? Math.round((100 - 房租比) * 10) / 10 : 0;
  return `<div class="卡片 利润总览卡">
    <div class="利润总览头">
      <span>硬账目（${在租列表.length} 间在租）</span>
    </div>
    <div class="利润三栏">
      <div class="利润栏">
        <div class="利润栏标">硬账目合计</div>
        <div class="利润主数"><span class="币">¥</span><b>${数字(总额)}</b></div>
        <div class="利润占比字">均摊 ¥${在租列表.length ? 数字(总额 / 在租列表.length) : 0} / 间</div>
      </div>
      <div class="利润栏">
        <div class="利润栏标"><i class="深"></i>房租合计</div>
        <div class="利润副数"><span class="币">¥</span><b>${数字(房租)}</b></div>
      </div>
      <div class="利润栏">
        <div class="利润栏标"><i class="浅"></i>管理费合计</div>
        <div class="利润副数"><span class="币">¥</span><b>${数字(管理费)}</b></div>
      </div>
    </div>
    <div class="通栏比例条">
      <span class="主段" style="width:${房租比}%"></span>
      <span class="副段" style="width:${管理费比}%"></span>
    </div>
    <div class="通栏图例">
      <span class="项" style="width:${Math.max(18, Math.min(82, 房租比))}%"><i class="深"></i>房租 ${房租比.toFixed(1)}%</span>
      <span class="项"><i class="浅"></i>管理费 ${管理费比.toFixed(1)}%</span>
    </div>
  </div>`;
}
function 交租日显示(房) { if (!房.入住日) return '—'; const d = Number(String(房.入住日).slice(8, 10)); return d ? d + '号' : '—'; }
function 脱敏身份证文本(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length <= 8) return s.slice(0, 2) + '••••' + s.slice(-2);
  return s.slice(0, 4) + '••••••••••' + s.slice(-4);
}
window.切换身份证显隐 = function(el) {
  if (!el) return;
  const full = el.getAttribute('data-full') || '';
  const mask = el.getAttribute('data-mask') || '';
  const shown = el.getAttribute('data-shown') === '1';
  const span = el.querySelector('.证件密文');
  const tip = el.querySelector('.证件切字');
  if (span) span.textContent = shown ? mask : full;
  if (tip) tip.textContent = shown ? '显示' : '隐藏';
  el.setAttribute('data-shown', shown ? '0' : '1');
};
function 脱敏身份证显示HTML(raw) {
  const s = String(raw || '').trim();
  if (!s) return '—';
  const m = 脱敏身份证文本(s);
  return `<button type="button" class="证件脱敏钮" data-full="${转义(s)}" data-mask="${转义(m)}" data-shown="0" onclick="切换身份证显隐(this)" title="点击显示/隐藏完整身份证号"><span class="证件密文">${转义(m)}</span><span class="证件切字">显示</span></button>`;
}

// 添加租户表单模式：正常 / 预缴（右上角切换）
let 房间模式 = '正常';

// 合同与附件（可选）：选类型后上传，保存房间时随表单一起认领；未解锁备份密钥时上传会被拒绝
const 附件类型选项 = ['合同', '身份证', '收据', '其他'];
let 当前附件类型 = '合同';
let 待传附件 = [];        // 本次表单新上传、还没保存到房间的附件
let 已有附件 = [];        // 编辑模式下房间已保存的附件
let 上传中附件 = [];      // 正在压缩或上传的卡片（含实时进度）
let 当前编辑房间id = null;
let 保留附件标记 = false;  // 切换「正常/预缴」模式重开模态框时，保留刚上传但未保存的附件
let 附件上传中数 = 0;

function 更新附件上传态() {
  const 保存钮 = document.getElementById('房间表单保存钮');
  if (保存钮) {
    保存钮.disabled = 附件上传中数 > 0;
    保存钮.textContent = 附件上传中数 > 0 ? '附件上传中…' : '保存';
  }
}
function 附件大小文本(n) {
  n = Number(n) || 0;
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}
function 附件类型样式(类型) {
  if (类型 === '合同') return '合同';
  if (类型 === '身份证') return '身份证';
  if (类型 === '收据') return '收据';
  return '其他';
}
function 是PDF文件(名称) { return /\.pdf$/i.test(String(名称 || '')); }
function 附件图标SVG(名称) {
  if (是PDF文件(名称)) {
    return `<svg class="附件图标" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><text x="12" y="17.2" text-anchor="middle" font-size="6.2" font-weight="700" fill="currentColor" stroke="none">PDF</text></svg>`;
  }
  return `<svg class="附件图标" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 15l-4.5-4.5L9 18"/></svg>`;
}
function 附件分类统计(列表) {
  const 计 = {};
  for (const a of 列表) 计[a.类型 || '其他'] = (计[a.类型 || '其他'] || 0) + 1;
  return 附件类型选项.filter(t => 计[t]).map(t => `${t} ${计[t]}`).join(' · ');
}
function 附件卡片HTML(a, 删除调用 = '', 显示下载 = false) {
  const 类 = 附件类型样式(a.类型);
  const 删钮 = 删除调用
    ? `<button type="button" class="附件删钮" title="删除附件" onclick="event.stopPropagation();${删除调用}">×</button>`
    : '';
  const 下钮 = 显示下载
    ? `<button type="button" class="附件下钮" title="下载文件" data-pid="${转义(a.pid)}" data-name="${转义(a.名称 || '')}" onclick="event.stopPropagation();下载附件(this.dataset.pid,this.dataset.name)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>`
    : '';
  const 已解锁 = !(全局 && 全局.settings && !全局.settings.自动备份已启用);
  const 缩略地址 = !是PDF文件(a.名称) ? (a._预览 || (已解锁 ? `/api/attachments/${a.pid}` : '')) : '';
  const 预览内容 = 缩略地址
    ? `<img class="附件缩略图" src="${缩略地址}" loading="lazy" alt="${转义(a.名称)}" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display=''"><span style="display:none">${附件图标SVG(a.名称)}</span>`
    : 附件图标SVG(a.名称);
  return `<div class="附件卡" data-pid="${转义(a.pid)}" data-name="${转义(a.名称 || '')}" data-preview="${转义(a._预览 || '')}" onclick="查看附件(this.dataset.pid,this.dataset.name,this.dataset.preview||undefined)" title="点击预览 ${转义(a.名称)}">
    <div class="附件卡预">${预览内容}</div>
    <div class="附件卡底">
      <div class="附件卡顶行">
        <span class="附件徽章 ${类}">${转义(a.类型)}</span>
        <span class="附件卡操">${下钮}${删钮}</span>
      </div>
      <div class="附件卡名">${转义(a.名称)}</div>
      <div class="附件卡量">${附件大小文本(a.大小)}</div>
    </div>
  </div>`;
}
function 上传中卡片HTML(u) {
  const 进度 = Math.max(0, Math.min(100, Math.round(u.进度 || 0)));
  const 态文 = u.阶段 === '压缩' ? '正在压缩照片…' : `正在加密上传 ${进度}%`;
  return `<div class="附件卡 上传中" data-uid="${u.uid}">
    <div class="附件卡预"><span class="附件加载环"></span></div>
    <div class="附件卡底">
      <div class="附件卡名">${转义(u.名称)}</div>
      <div class="附件进度轨"><div class="附件进度条" style="width:${u.阶段 === '压缩' ? 18 : 进度}%"></div></div>
      <div class="附件卡量">${态文}</div>
    </div>
  </div>`;
}
function 附件列表HTML() {
  const 已完成 = [...已有附件, ...待传附件];
  const 总数 = 已完成.length + 上传中附件.length;
  if (!总数) return '';
  const 统计 = 附件分类统计(已完成);
  const 卡片 = [
    ...已有附件.map(a => 附件卡片HTML(a, `删除已有附件('${a.pid}')`)),
    ...待传附件.map(a => 附件卡片HTML(a, `移除待传附件('${a.pid}')`)),
    ...上传中附件.map(u => 上传中卡片HTML(u)),
  ].join('');
  return `
    <div class="附件列头">
      <span>已添加 ${已完成.length} 份${上传中附件.length ? `（${上传中附件.length} 份上传中）` : ''}</span>
      ${统计 ? `<span class="注">${转义(统计)}</span>` : ''}
    </div>
    <div class="附件网格">${卡片}</div>`;
}
function 附件区HTML() {
  return `
    <section class="房表节">
      <div class="房表节头"><span class="条"></span><h2>合同与附件</h2><span class="注">可选 · 已加密保存</span></div>
      <div class="附件区">
        <div class="附件类型栏">
          <div class="附件类型标头">附件类型</div>
          <div class="附件胶囊组" id="附件类型组" role="group" aria-label="附件类型">
            ${附件类型选项.map(t => `<button type="button" class="附件胶囊${当前附件类型 === t ? ' 选中' : ''}" aria-pressed="${当前附件类型 === t}" onclick="选附件类型('${t}')">${t}</button>`).join('')}
          </div>
        </div>
        <div class="附件拖放区" id="附件拖放区"
          onclick="触发选附件()"
          ondragover="拖入附件高亮(event)"
          ondragleave="拖离附件高亮(event)"
          ondrop="拖放附件(event)">
          <input type="file" id="f附件文件" accept="image/jpeg,image/png,application/pdf" multiple hidden onchange="选择附件(this)">
          <div class="附件云标">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 16l-4-4-4 4"/><path d="M12 12v9"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>
          </div>
          <div class="附件拖放主">拖入文件，或点击选择</div>
          <div class="附件拖放副">JPG、PNG、PDF，单个不超过 5 MB · 照片自动压缩</div>
          <button type="button" class="附件选钮" onclick="event.stopPropagation();触发选附件()">选择文件</button>
        </div>
        <div id="附件列表" class="附件列表">${附件列表HTML()}</div>
      </div>
    </section>`;
}
function 刷新附件列表() { const el = document.getElementById('附件列表'); if (el) el.innerHTML = 附件列表HTML(); }
window.选附件类型 = function(类型) {
  if (!附件类型选项.includes(类型)) return;
  当前附件类型 = 类型;
  const 组 = document.getElementById('附件类型组');
  if (!组) return;
  组.querySelectorAll('.附件胶囊').forEach(b => {
    const 中 = b.textContent === 类型;
    b.classList.toggle('选中', 中);
    b.setAttribute('aria-pressed', String(中));
  });
};
window.触发选附件 = function() {
  const input = document.getElementById('f附件文件');
  if (input) input.click();
};
window.拖入附件高亮 = function(e) {
  e.preventDefault();
  const el = document.getElementById('附件拖放区');
  if (el) el.classList.add('拖入中');
};
window.拖离附件高亮 = function(e) {
  const el = document.getElementById('附件拖放区');
  if (el && !el.contains(e.relatedTarget)) el.classList.remove('拖入中');
};
window.拖放附件 = function(e) {
  e.preventDefault();
  const el = document.getElementById('附件拖放区');
  if (el) el.classList.remove('拖入中');
  const files = e.dataTransfer && e.dataTransfer.files;
  if (files && files.length) 处理附件上传(Array.from(files));
};
// 照片压缩：长边不超过 2000px，JPEG 0.82；PDF 原样；压缩后反而更大则保留原图
async function 压缩附件(file) {
  if (!/^image\/(jpeg|png)$/.test(file.type)) return { blob: file, 转JPEG: false };
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const 比例 = Math.min(1, 2000 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * 比例); c.height = Math.round(img.height * 比例);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
    return blob && blob.size < file.size ? { blob, 转JPEG: true } : { blob: file, 转JPEG: false };
  } catch (e) { return { blob: file, 转JPEG: false }; }
  finally { URL.revokeObjectURL(url); }
}
function 上传单个附件XHR(地址, 包, 进度回调) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', 地址, true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = e => {
      if (e.lengthComputable && e.total > 0) 进度回调(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      let json = {};
      try { json = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
      resolve({ status: xhr.status, ok: xhr.status >= 200 && xhr.status < 300, json });
    };
    xhr.onerror = () => reject(new Error('网络错误，上传失败'));
    xhr.send(包);
  });
}
async function 处理附件上传(文件组) {
  if (!文件组.length) return;
  const 类型 = 当前附件类型 || '合同';
  附件上传中数 += 1;
  更新附件上传态();
  try {
    for (const f of 文件组) {
      const uid = `u_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const 项 = { uid, 名称: f.name, 阶段: '压缩', 进度: 0 };
      上传中附件.push(项);
      刷新附件列表();
      try {
        const { blob: 包, 转JPEG } = await 压缩附件(f);
        if (包.size > 5 * 1024 * 1024) { 提示(`${f.name} 压缩后仍超过 5 MB，请换一张小一点的`); continue; }
        const 名称 = (转JPEG && /\.png$/i.test(f.name)) ? f.name.replace(/\.png$/i, '.jpg') : f.name;
        项.名称 = 名称; 项.阶段 = '上传'; 项.进度 = 5;
        刷新附件列表();
        const 地址 = `/api/attachments?类型=${encodeURIComponent(类型)}&名称=${encodeURIComponent(名称)}`;
        const r = await 上传单个附件XHR(地址, 包, p => {
          项.进度 = p;
          const 卡 = document.querySelector(`.附件卡.上传中[data-uid="${uid}"]`);
          if (卡) {
            const 条 = 卡.querySelector('.附件进度条');
            const 文 = 卡.querySelector('.附件卡量');
            if (条) 条.style.width = `${p}%`;
            if (文) 文.textContent = `正在加密上传 ${p}%`;
          }
        });
        if (r.status === 401) { location.replace('/login'); return; }
        if (!r.ok) {
          提示((r.json && r.json.错误) || '上传失败');
          if (r.json && r.json.需解锁 && typeof 弹出备份密钥解锁 === 'function') 弹出备份密钥解锁(true);
          continue;
        }
        const 新项 = { ...r.json };
        if (!是PDF文件(名称)) 新项._预览 = URL.createObjectURL(包);
        待传附件.push(新项);
      } catch (e) {
        提示(e.message || '上传失败');
      } finally {
        上传中附件 = 上传中附件.filter(x => x.uid !== uid);
        刷新附件列表();
      }
    }
  } finally {
    附件上传中数 = Math.max(0, 附件上传中数 - 1);
    更新附件上传态();
    刷新附件列表();
  }
}
window.选择附件 = async function(input) {
  const 文件组 = Array.from(input.files || []);
  input.value = '';
  await 处理附件上传(文件组);
};
window.移除待传附件 = async function(pid) {
  待传附件 = 待传附件.filter(a => a.pid !== pid);
  fetch(`/api/attachments/${pid}`, { method: 'DELETE' }).catch(() => {});
  刷新附件列表();
};
window.删除已有附件 = async function(pid) {
  if (!(await 询问确认('删除附件', '确定删除这份附件？删除后无法恢复。'))) return;
  const r = await api(`/api/rooms/${当前编辑房间id}/attachments/${pid}`, { method: 'DELETE' });
  if (r.错误) { 提示(r.错误); return; }
  已有附件 = r.附件 || [];
  刷新附件列表();
};
window.关闭附件预览 = function() {
  const el = document.getElementById('附件预览灯箱');
  if (el) el.remove();
};
window.查看附件 = function(pid, 名称 = '', 本地地址 = '') {
  if (!本地地址 && 全局 && 全局.settings && !全局.settings.自动备份已启用) {
    提示('请先解锁备份密钥后再查看附件');
    if (typeof 弹出备份密钥解锁 === 'function') 弹出备份密钥解锁(true);
    return;
  }
  关闭附件预览();
  const 地址 = 本地地址 || `/api/attachments/${pid}`;
  const 标题 = 名称 || '附件预览';
  const 是PDF = 是PDF文件(名称);
  const 主体 = 是PDF
    ? `<iframe class="附件灯箱框" src="${地址}" title="${转义(标题)}"></iframe>`
    : `<img class="附件灯箱图" src="${地址}" alt="${转义(标题)}">`;
  const 层 = document.createElement('div');
  层.id = '附件预览灯箱';
  层.className = '附件灯箱';
  层.onclick = e => { if (e.target === 层) 关闭附件预览(); };
  层.innerHTML = `
    <div class="附件灯箱头">
      <div class="附件灯箱名" title="${转义(标题)}">${转义(标题)}</div>
      <div class="附件灯箱操">
        ${本地地址 ? '' : `<button type="button" class="附件灯箱钮" data-pid="${转义(pid)}" data-name="${转义(标题)}" onclick="下载附件(this.dataset.pid,this.dataset.name)">下载</button>`}
        <a class="附件灯箱钮" href="${地址}" target="_blank" rel="noopener">新窗口打开</a>
        <button type="button" class="附件灯箱钮 关" onclick="关闭附件预览()">关闭</button>
      </div>
    </div>
    <div class="附件灯箱身" onclick="if(event.target===this)关闭附件预览()">${主体}</div>`;
  document.body.appendChild(层);
};
window.下载附件 = async function(pid, 默认名 = '附件') {
  if (全局 && 全局.settings && !全局.settings.自动备份已启用) {
    提示('请先解锁备份密钥后再下载附件');
    if (typeof 弹出备份密钥解锁 === 'function') 弹出备份密钥解锁(true);
    return;
  }
  try {
    const r = await fetch(`/api/attachments/${pid}?download=1`);
    if (r.status === 401) { location.replace('/login'); return; }
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      提示(err.错误 || '下载失败');
      if (err.需解锁 && typeof 弹出备份密钥解锁 === 'function') 弹出备份密钥解锁(true);
      return;
    }
    const blob = await r.blob();
    const disp = r.headers.get('Content-Disposition') || '';
    const m = /filename\*=UTF-8''([^;]+)/i.exec(disp);
    const 文件名 = m ? decodeURIComponent(m[1]) : (默认名 || '附件');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 文件名;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    提示('下载失败：' + (e.message || '网络异常'));
  }
};
function 随从行HTML(p = {}) {
  return `<div class="房表随从行">
    <input class="随姓名" value="${转义(p.姓名 || '')}" placeholder="随从姓名" onchange="带出随从客人(this)">
    <input class="随电话" value="${转义(p.电话 || '')}" placeholder="手机号码" inputmode="tel">
    <input class="随身份证" value="${转义(p.身份证 || '')}" placeholder="身份证号码">
    <button type="button" class="btn 次 小 房表删行" onclick="this.closest('.房表随从行').remove()" title="删掉这一位">−</button>
  </div>`;
}
window.加随从行 = function() {
  const 区 = document.getElementById('随从人员区');
  if (!区) return;
  区.insertAdjacentHTML('beforeend', 随从行HTML());
  区.querySelector('.房表随从行:last-child .随姓名')?.focus();
};
window.带出随从客人 = function(名框) {
  const 行 = 名框.closest('.房表随从行');
  if (!行) return;
  带出客人到(名框, 行.querySelector('.随身份证'), 行.querySelector('.随电话'), null);
};
function 收集随从人员() {
  return [...document.querySelectorAll('#随从人员区 .房表随从行')].map(行 => ({
    姓名: 行.querySelector('.随姓名')?.value.trim() || '',
    电话: 行.querySelector('.随电话')?.value.trim() || '',
    身份证: 行.querySelector('.随身份证')?.value.trim() || ''
  })).filter(p => p.姓名 || p.电话 || p.身份证);
}
function 分月单价行HTML(g = {}) {
  const 月选 = (cls, val) => `<select class="${cls}">${Array.from({ length: 12 }, (_, i) => i + 1).map(m => `<option value="${m}" ${Number(val) === m ? 'selected' : ''}>${m}月</option>`).join('')}</select>`;
  return `<div class="房表月价行">
    ${月选('月价起', g.起始月 || 7)}
    <span class="月价至">至</span>
    ${月选('月价止', g.结束月 || 12)}
    <input class="月价水" type="number" step="0.01" value="${g.水费单价 ?? ''}" placeholder="水单价(留空不变)">
    <input class="月价电" type="number" step="0.01" value="${g.电费单价 ?? ''}" placeholder="电单价(留空不变)">
    <button type="button" class="btn 次 小 房表删行" onclick="this.closest('.房表月价行').remove()" title="删掉这条">−</button>
  </div>`;
}
window.加分月单价行 = function() {
  const 区 = document.getElementById('分月单价区');
  if (!区) return;
  区.insertAdjacentHTML('beforeend', 分月单价行HTML());
};
function 收集分月单价() {
  return [...document.querySelectorAll('#分月单价区 .房表月价行')].map(行 => ({
    起始月: Number(行.querySelector('.月价起')?.value) || 1,
    结束月: Number(行.querySelector('.月价止')?.value) || 12,
    水费单价: 行.querySelector('.月价水')?.value ?? '',
    电费单价: 行.querySelector('.月价电')?.value ?? ''
  })).filter(x => x.水费单价 !== '' || x.电费单价 !== '');
}
function 校验随从与月价(数据) {
  for (let i = 0; i < (数据.随从人员 || []).length; i++) {
    const p = 数据.随从人员[i];
    const 称呼 = p.姓名 || `第 ${i + 1} 位随从人员`;
    const 话 = 校验手机号(p.电话);
    if (!话.有效) return `${称呼}手机号${话.原因}`;
    const 证 = 校验身份证(p.身份证);
    if (!证.有效) return `${称呼}身份证${证.原因}`;
  }
  for (const g of (数据.分月单价 || [])) {
    if (g.水费单价 !== '' && (!Number.isFinite(Number(g.水费单价)) || Number(g.水费单价) < 0)) return '按月水费单价必须是非负数字';
    if (g.电费单价 !== '' && (!Number.isFinite(Number(g.电费单价)) || Number(g.电费单价) < 0)) return '按月电费单价必须是非负数字';
  }
  return '';
}
// 房间表单（新增/编辑共用；r 为空则空表单，有值则预填；预缴模式实时试算可抵月数与期间）
function 房间表单HTML(r = {}, 编辑 = false, 房号控件HTML = '') {
  const 预缴开 = 房间模式 === '预缴';
  const 字 = (k, id, 标, 占位 = '', 额外 = '') => `<div class="房表字段"><label>${标}</label><input id="${id}" value="${转义(r[k] ?? '')}" placeholder="${占位}" ${额外}></div>`;
  const 数 = (k, id, 标, 占位 = '0', 额外 = '') => `<div class="房表字段"><label>${标}</label><input id="${id}" type="number" value="${r[k] ?? ''}" placeholder="${占位}" ${额外}></div>`;
  const 默认月 = r.入住日 && !编辑 ? String(r.入住日).slice(0, 7) : (全局.settings.当前月份 || '');
  return `
    ${房号控件HTML ? `<div class="房表选房">${房号控件HTML}</div>` : ''}

    <section class="房表节">
      <div class="房表节头"><span class="条"></span><h2>租客信息</h2><button type="button" class="btn 次 小" style="margin-left:auto" onclick="加随从行()">+ 添加随从人员</button></div>
      <div class="房表网 三">
        ${字('租客姓名', 'f租客', '租客姓名（主承租人）', '请输入姓名', `onchange="带出客人('f租客','f身份证','f电话')"`)}
        ${字('电话', 'f电话', '电话', '手机号码', 'inputmode="tel"')}
        ${字('身份证', 'f身份证', '身份证', '身份证号码')}
      </div>
      <div id="随从人员区" class="房表随从区">${(Array.isArray(r.随从人员) ? r.随从人员 : []).map(p => 随从行HTML(p)).join('')}</div>
    </section>

    <section class="房表节">
      <div class="房表节头"><span class="条"></span><h2>租期</h2></div>
      <div class="房表网">
        <div class="房表字段"><label>入住日</label><input id="f入住" type="date" value="${r.入住日 || ''}"></div>
        <div class="房表字段"><label>到期日</label><input id="f到期" type="date" value="${r.到期日 || ''}"></div>
      </div>
    </section>

    <section class="房表节">
      <div class="房表节头"><span class="条"></span><h2>费用</h2></div>
      <div class="房表网">
        ${数('月租金', 'f月租', '月租金<span class="req">*</span>', '0', 'oninput="更新预缴试算()"')}
        ${数('管理费', 'f管理费', '管理费<span class="req">*</span>', '0')}
        ${数('押金', 'f押金', '押金', '0')}
        ${数('房卡押金', 'f房卡押金', '房卡押金', '0')}
        ${(() => {
          const 有待补 = Number(r.待补押金) > 0 || Number(r.待补房卡押金) > 0;
          const 押金模式 = 有待补 ? '暂未交' : '已交';
          return `
        <div class="房表字段 整行" style="padding-top:4px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <span style="font-size:12.5px;color:var(--次文字)">押金收缴方式</span>
            <input type="hidden" id="f押金模式" value="${押金模式}" data-keep-no-entry="${!有待补 && r.押金不计入入住月 ? '1' : '0'}">
            <div class="房表押金段" id="房表押金段">
              <button type="button" class="${押金模式 === '已交' ? '开' : ''}" onclick="切换押金模式('已交')">随入住收齐</button>
              <button type="button" class="${押金模式 === '暂未交' ? '开' : ''}" onclick="切换押金模式('暂未交')">暂未交（后续划转）</button>
            </div>
          </div>
          <div id="押金模式提示" style="font-size:12px;color:var(--次文字);margin-top:4px">${押金模式 === '暂未交' ? '将标红提示待补押金，后续收款后可点「划入押金」从实收划转' : ''}</div>
        </div>
        <div id="待补押金行" class="房表字段 整行" style="display:${有待补 ? 'grid' : 'none'};grid-template-columns:1fr 1fr;gap:12px;padding:10px 12px;border-radius:10px;background:var(--surface-muted);border:1px solid var(--border)">
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:var(--次文字)">
            <span>待补押金（元）</span>
            <input type="number" id="f待补押金" step="0.01" value="${r.待补押金 != null ? r.待补押金 : ''}" placeholder="默认 1 个月租金">
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:var(--次文字)">
            <span>待补房卡押金（元）</span>
            <input type="number" id="f待补房卡押金" step="0.01" value="${r.待补房卡押金 != null ? r.待补房卡押金 : ''}" placeholder="已交房卡填 0">
          </label>
        </div>`;
        })()}
      </div>
    </section>

    <section class="房表节" id="预缴信息节" style="${预缴开 ? '' : 'display:none'}">
      <div class="房表节头"><span class="条"></span><h2>预缴信息</h2><span class="注">${编辑 ? '填追加金额，不覆盖已有记录' : '预缴金按实际交的总额填写'}</span></div>
      <div class="房表网">
        <div class="房表字段"><label>${编辑 ? '追加预缴（房租）' : '预缴金（房租）'}</label><input id="f预缴金" type="number" value="${r.预缴金 ?? ''}" placeholder="0" oninput="更新预缴试算()"></div>
        <div class="房表字段"><label>${编辑 ? '追加预缴（管理费）' : '预缴金（管理费）'}</label><input id="f管理费预缴金" type="number" value="${r.管理费预缴金 ?? ''}" placeholder="0"></div>
        <div class="房表字段 整行"><label>从哪个月开始抵<span class="req">*</span></label><input id="f预缴月份" type="month" value="${默认月}" oninput="更新预缴试算()"></div>
      </div>
      <div class="房表试算" id="预缴试算卡">
        <div class="大数" id="预缴试算月数">0<small>个月</small></div>
        <div class="文" id="预缴试算范围">请填写月租金与预缴金额</div>
        <div class="文 副">能抵月数 = 预缴金 ÷ 月租金，向下取整</div>
      </div>
    </section>

    <section class="房表节">
      <div class="房表节头"><span class="条"></span><h2>单价与抄表</h2><span class="注">空白则使用默认单价</span><button type="button" class="btn 次 小" style="margin-left:8px" onclick="加分月单价行()">+ 按月单价</button></div>
      <div class="房表网">
        <div class="房表字段"><label>水费单价<span class="默认标">默认 ${全局.settings.水价}</span></label><input id="f水单价" type="number" value="${r.水费单价 ?? ''}" placeholder="留空使用默认"></div>
        <div class="房表字段"><label>电费单价<span class="默认标">默认 ${全局.settings.电价}</span></label><input id="f电单价" type="number" value="${r.电费单价 ?? ''}" placeholder="留空使用默认"></div>
        ${数('水表底度', 'f水底', '水表底度', '0')}
        ${数('电表底度', 'f电底', '电表底度', '0')}
      </div>
      <div id="分月单价区" class="房表月价区">${(Array.isArray(r.分月单价) ? r.分月单价 : []).map(g => 分月单价行HTML(g)).join('')}</div>
    </section>

    <section class="房表节">
      <div class="房表字段"><label>备注</label><textarea id="f备注" rows="1" placeholder="例如：电费下调、特殊约定等">${转义(r.备注 ?? '')}</textarea></div>
    </section>

    ${附件区HTML()}`;
}
window.更新预缴试算 = function() {
  const 月数el = document.getElementById('预缴试算月数');
  const 范围el = document.getElementById('预缴试算范围');
  if (!月数el || !范围el) return;
  const 月租 = parseFloat(document.getElementById('f月租')?.value);
  const 预缴 = parseFloat(document.getElementById('f预缴金')?.value);
  const 起始 = document.getElementById('f预缴月份')?.value;
  if (!(月租 > 0) || !(预缴 > 0) || !起始) {
    月数el.innerHTML = '0<small>个月</small>';
    范围el.textContent = '请填写月租金与预缴金额';
    return;
  }
  const 月数 = Math.floor(预缴 / 月租);
  月数el.innerHTML = `${月数}<small>个月</small>`;
  const [y, m] = 起始.split('-').map(Number);
  const 止 = new Date(y, m - 1 + Math.max(0, 月数 - 1), 1);
  const fmt = d => `${d.getFullYear()}年${d.getMonth() + 1}月`;
  范围el.textContent = 月数 > 0 ? `抵扣期间：${fmt(new Date(y, m - 1, 1))} – ${fmt(止)}` : '预缴金不足一个月租金';
};
window.切换押金模式 = function(模式) {
  const 隐藏 = document.getElementById('f押金模式');
  if (隐藏) 隐藏.value = 模式;
  document.querySelectorAll('#房表押金段 button').forEach(btn => {
    const t = btn.textContent || '';
    const 匹配 = (模式 === '已交' && t.includes('随入住')) || (模式 === '暂未交' && t.includes('暂未交'));
    btn.classList.toggle('开', 匹配);
  });
  const 提示框 = document.getElementById('押金模式提示');
  if (提示框) {
    提示框.textContent = 模式 === '暂未交'
      ? '将标红提示待补押金，后续收款后可点「划入押金」从实收划转'
      : '';
  }
  const e押 = document.getElementById('f押金');
  const 行 = document.getElementById('待补押金行'), e待押 = document.getElementById('f待补押金'), e待卡 = document.getElementById('f待补房卡押金');
  if (行) 行.style.display = 模式 === '暂未交' ? 'grid' : 'none';
  if (模式 === '暂未交') {
    if (e押) e押.value = '0';
    const 月租数 = Number(document.getElementById('f月租')?.value) || 0;
    const 房卡数 = Number(document.getElementById('f房卡押金')?.value) || 0;
    if (e待押 && !(Number(e待押.value) > 0)) e待押.value = 月租数 || '';
    if (e待卡 && e待卡.value === '') e待卡.value = 房卡数 > 0 ? '0' : '50';
  }
};
function 收集房间数据() {
  const 隐藏 = document.getElementById('f押金模式');
  const 模式 = 隐藏?.value || '已交';
  const 暂未 = 模式 === '暂未交';
  const 保留不计 = 隐藏?.dataset?.keepNoEntry === '1';
  const 月租数 = Number(document.getElementById('f月租').value) || 0;
  const 已交押金数 = Number(document.getElementById('f押金').value) || 0;
  const 房卡数 = Number(document.getElementById('f房卡押金').value) || 0;
  const 待押输 = document.getElementById('f待补押金')?.value;
  const 待卡输 = document.getElementById('f待补房卡押金')?.value;
  return {
    月租金: document.getElementById('f月租').value, 押金: document.getElementById('f押金').value,
    管理费: document.getElementById('f管理费').value, 房卡押金: document.getElementById('f房卡押金').value,
    待补押金: 暂未 ? (待押输 !== '' && 待押输 != null ? Math.max(0, Number(待押输) || 0) : 月租数) : 0,
    待补房卡押金: 暂未 ? (待卡输 !== '' && 待卡输 != null ? Math.max(0, Number(待卡输) || 0) : (房卡数 > 0 ? 0 : 50)) : 0,
    押金不计入入住月: 暂未 ? (已交押金数 <= 0 && 房卡数 <= 0) : 保留不计,
    水费单价: document.getElementById('f水单价').value, 电费单价: document.getElementById('f电单价').value,
    分月单价: 收集分月单价(),
    水表底度: document.getElementById('f水底').value, 电表底度: document.getElementById('f电底').value,
    租客姓名: document.getElementById('f租客').value, 电话: document.getElementById('f电话').value,
    随从人员: 收集随从人员(),
    // 从客人档案带出来的话记着来源，改了字段就覆盖那条（后端不会把这个字段存进房间）
    档案id: document.getElementById('f租客').dataset.档案id ? Number(document.getElementById('f租客').dataset.档案id) : null,
    身份证: document.getElementById('f身份证')?.value || '',
    预缴金: 房间模式 === '预缴' ? (document.getElementById('f预缴金')?.value || '') : '',
    管理费预缴金: 房间模式 === '预缴' ? (document.getElementById('f管理费预缴金')?.value || '') : '',
    预缴月份: 房间模式 === '预缴' ? (document.getElementById('f预缴月份')?.value || '') : '',
    入住日: document.getElementById('f入住').value, 到期日: document.getElementById('f到期').value,
    备注: document.getElementById('f备注').value,
    附件: 待传附件.map(a => ({ pid: a.pid, 类型: a.类型, 名称: a.名称, 大小: a.大小 }))
  };
}
window.打开房间模态 = async function(预设房号, 已选房号) {
  if (保留附件标记) { 保留附件标记 = false; } else { 待传附件 = []; 已有附件 = []; 当前编辑房间id = null; }
  const [rooms, 房源] = await Promise.all([api('/api/rooms'), api('/api/houses')]);
  const 在租房号 = new Set(rooms.filter(r => r.月租金 !== '' && r.月租金 != null).map(r => r.房号));
  // 与总览「空置房间」口径一致：排除在租 + 日租房/自住房（见 server.js 的 /api/summary），
  // 否则自住房/日租房也会出现在添加租户的下拉里
  const 空置房号 = 房源.filter(h => !在租房号.has(h.房号) && h.房型 !== '日租' && h.房型 !== '自住房').map(h => h.房号);
  // 从空置房「出租」进入时锁定房号；点「+ 添加租户」时下拉选空置房号
  const 房号控件 = 预设房号
    ? `<div class="标">出租房间<br><b>房号已选定</b></div><input id="f房号" class="选房框" value="${转义(预设房号)}" disabled>`
    : `<div class="标">选择房间<br><b>房号必选</b></div><select id="f房号" class="选房框"><option value="">请选择房号</option>${空置房号.map(f => `<option ${f === (已选房号 || '') ? 'selected' : ''}>${转义(f)}</option>`).join('')}</select>`;
  打开模态(`
    <div class="房表外卡">
      <header class="房表头">
        <div>
          <h1>${预设房号 ? `出租房间 ${转义(预设房号)}` : '添加租户'}</h1>
          <p>填写租客信息、租期与费用，带 <span class="req">*</span> 为必填</p>
        </div>
        <div class="房表分段" role="group" aria-label="录入模式">
          <button type="button" aria-pressed="${房间模式 === '正常'}" onclick="切房间模式('正常')">正常模式</button>
          <button type="button" aria-pressed="${房间模式 === '预缴'}" onclick="切房间模式('预缴')">预缴模式</button>
        </div>
      </header>
      <div class="房表正文">
        ${房间表单HTML({}, false, 房号控件)}
      </div>
      <footer class="房表底栏">
        <button type="button" class="btn 次" onclick="请求关闭模态()">取消</button>
        <button type="button" id="房间表单保存钮" class="btn" onclick="保存房间()">保存</button>
      </footer>
    </div>`);
  if (房间模式 === '预缴') 更新预缴试算();
};
window.切房间模式 = function(模式) {
  房间模式 = 模式;
  const 预缴节 = document.getElementById('预缴信息节');
  if (预缴节) 预缴节.style.display = 模式 === '预缴' ? '' : 'none';
  document.querySelectorAll('.房表分段 button').forEach(btn => {
    const 是正常 = btn.textContent.trim() === '正常模式';
    btn.setAttribute('aria-pressed', String((模式 === '正常' && 是正常) || (模式 === '预缴' && !是正常)));
  });
  if (模式 === '预缴') 更新预缴试算();
};
window.保存房间 = async function() {
  if (附件上传中数 > 0) { 提示('附件上传中，请稍候'); return; }
  const 数据 = { 房号: document.getElementById('f房号').value, ...收集房间数据() };
  if (!数据.房号) { 提示('请选择房号'); return; }
  const 话 = 校验手机号(数据.电话);
  if (!话.有效) { 提示('手机号' + 话.原因); return; }
  const 证 = 校验身份证(数据.身份证);
  if (!证.有效) { 提示('身份证' + 证.原因); return; }
  const 额外错 = 校验随从与月价(数据);
  if (额外错) { 提示(额外错); return; }
  if (!(await 询问确认('确认保存？', `${转义(数据.房号)}　出租信息`))) return;
  const r = await api('/api/rooms', { method: 'POST', body: 数据 });
  if (r.错误) { 提示(r.错误); return; }
  提示('已保存'); 关闭模态(); 渲染();
};
// 编辑在租房间（房号锁定，走 PUT 更新）
window.打开编辑模态 = async function(房号) {
  const rooms = await api('/api/rooms');
  const r = rooms.find(x => x.房号 === 房号);
  if (!r) return;
  已有附件 = r.附件 || []; 当前编辑房间id = r.id;
  if (保留附件标记) { 保留附件标记 = false; } else { 待传附件 = []; }
  const 房号控件 = `<div class="标">当前房间<br><b>房号锁定</b></div><input id="f房号" class="选房框" value="${转义(房号)}" disabled>`;
  打开模态(`
    <div class="房表外卡">
      <header class="房表头">
        <div>
          <h1>编辑房间 ${转义(房号)}</h1>
          <p>修改租客信息、租期或费用，带 <span class="req">*</span> 为必填</p>
        </div>
        <div class="房表分段" role="group" aria-label="录入模式">
          <button type="button" aria-pressed="${房间模式 === '正常'}" onclick="切编辑模式('正常','${转义(房号)}')">正常模式</button>
          <button type="button" aria-pressed="${房间模式 === '预缴'}" onclick="切编辑模式('预缴','${转义(房号)}')">预缴模式</button>
        </div>
      </header>
      <div class="房表正文">
        ${房间表单HTML(r, true, 房号控件)}
      </div>
      <footer class="房表底栏">
        <button type="button" class="btn 次" onclick="请求关闭模态()">取消</button>
        <button type="button" id="房间表单保存钮" class="btn" onclick="保存编辑('${转义(房号)}')">保存</button>
      </footer>
    </div>`);
  if (房间模式 === '预缴') 更新预缴试算();
};
// 编辑弹窗里切模式：没预缴的租客改成预缴模式，就是在这里切
window.切编辑模式 = function(模式) { 切房间模式(模式); };
window.保存编辑 = async function(房号) {
  if (附件上传中数 > 0) { 提示('附件上传中，请稍候'); return; }
  const rooms = await api('/api/rooms');
  const r = rooms.find(x => x.房号 === 房号);
  if (!r) return;
  const 话 = 校验手机号(document.getElementById('f电话')?.value || '');
  if (!话.有效) { 提示('手机号' + 话.原因); return; }
  const 证 = 校验身份证(document.getElementById('f身份证')?.value || '');
  if (!证.有效) { 提示('身份证' + 证.原因); return; }
  const 数据 = 收集房间数据();
  const 额外错 = 校验随从与月价(数据);
  if (额外错) { 提示(额外错); return; }
  if (!(await 询问确认('确认保存？', `${转义(房号)}　房间信息修改`))) return;
  const res = await api(`/api/rooms/${r.id}`, { method: 'PUT', body: 数据 }); // 房号由 URL 定位，不可改
  if (res && res.错误) { 提示(res.错误); return; }
  提示('已保存'); 关闭模态(); 渲染();
};
// 房间详情弹框（Hero + 三核心指标 + 分节明细 + 备注提示卡 + 底部操作）
window.打开详情 = async function(房号) {
  const rooms = await api('/api/rooms');
  const r = rooms.find(x => x.房号 === 房号);
  if (!r) return;
  const 金额 = v => (v !== '' && v != null) ? 数字(v) : '0';
  const 字段 = (k, v, 空字 = '暂无', html = false) => {
    const 无值 = v == null || v === '';
    const 内容 = 无值 ? 空字 : (html ? v : 转义(v));
    return `<div class="房详字段"><span class="k">${k}</span><span class="v${无值 ? ' 房详空' : ''}">${内容}</span></div>`;
  };
  const 交租号 = 交租日显示(r);
  const 入住展示 = r.入住日 ? `${转义(r.入住日)}${交租号 !== '—' ? ` · ${交租号}` : ''}` : '';
  const 电话Html = r.电话 ? `<a href="tel:${转义(r.电话)}" style="color:inherit;text-decoration:none">${转义(r.电话)}</a>` : '';
  const 水价展示 = (r.水费单价 !== '' && r.水费单价 != null) ? `${精金额(r.水费单价)} 元/方` : `默认（${全局.settings.水价} 元/方）`;
  const 电价展示 = (r.电费单价 !== '' && r.电费单价 != null) ? `${精金额(r.电费单价)} 元/度` : `默认（${全局.settings.电价} 元/度）`;
  const 有预缴 = (r.预缴笔数 || 0) > 0;

  打开模态(`
    <div class="房详外卡">
      <header class="房详卡头">
        <div>
          <div class="房详眉标">Room Detail</div>
          <div class="房详标题">${转义(r.房号)}<small>房间详情</small></div>
        </div>
        <span class="房详状态">${有预缴 ? '已预缴 · 在租' : '在租中'}</span>
      </header>

      <section class="房详四指标">
        <div class="房详指标 主">
          <div class="标">月租金</div>
          <div class="数">${金额(r.月租金)}<em>元/月</em></div>
        </div>
        <div class="房详指标">
          <div class="标">管理费</div>
          <div class="数">${金额(r.管理费)}<em>元/月</em></div>
        </div>
        <div class="房详指标">
          <div class="标">押金</div>
          <div class="数">${金额(r.押金)}<em>元</em></div>
        </div>
        <div class="房详指标">
          <div class="标">房卡押金</div>
          <div class="数">${金额(r.房卡押金)}<em>元</em></div>
        </div>
      </section>

      <div class="房详正文">
        <section class="房详节">
          <div class="房详节头"><span class="条"></span><h2>租客信息</h2></div>
          <div class="房详网格">
            ${字段('租客', r.租客姓名)}
            ${字段('联系电话', 电话Html, '暂无', true)}
            ${r.身份证 ? 字段('身份证', 脱敏身份证显示HTML(r.身份证), '暂无', true) : ''}
          </div>
          ${Array.isArray(r.随从人员) && r.随从人员.length ? `<div class="房详随从">${r.随从人员.map((p, idx) => `<div class="房详随从项"><span>随从 ${idx + 1}：<b>${转义(p.姓名 || '—')}</b></span><span>${转义(p.电话 || '—')}</span><span>${p.身份证 ? 脱敏身份证显示HTML(p.身份证) : '—'}</span></div>`).join('')}</div>` : ''}
        </section>

        <section class="房详节">
          <div class="房详节头"><span class="条"></span><h2>租期</h2></div>
          <div class="房详网格">
            ${字段('入住日期', 入住展示, '暂无', true)}
            ${字段('到期日期', r.到期日)}
          </div>
        </section>

        <section class="房详节">
          <div class="房详节头"><span class="条"></span><h2>费用标准</h2></div>
          <div class="房详网格">
            ${字段('水费单价', 水价展示)}
            ${字段('电费单价', 电价展示)}
          </div>
          ${Array.isArray(r.分月单价) && r.分月单价.length ? `<div class="房详随从">${r.分月单价.map(g => {
            const 项 = [g.水费单价 !== '' && g.水费单价 != null ? `水 ${精金额(g.水费单价)}元/方` : '', g.电费单价 !== '' && g.电费单价 != null ? `电 ${精金额(g.电费单价)}元/度` : ''].filter(Boolean).join(' · ');
            return `<div class="房详随从项"><span><b>${g.起始月}–${g.结束月}月</b></span><span>${项}</span></div>`;
          }).join('')}</div>` : ''}
        </section>

        <section class="房详节">
          <div class="房详节头"><span class="条"></span><h2>抄表读数</h2></div>
          <div class="房详网格">
            ${字段('水表底度', r.水表底度)}
            ${字段('电表底度', r.电表底度)}
          </div>
        </section>

        ${有预缴 ? `
        <section class="房详节">
          <div class="房详节头"><span class="条"></span><h2>预缴抵扣</h2></div>
          <div class="房详网格">
            ${字段('预缴余额', `¥${数字(r.预缴余额 || 0)}`)}
            ${字段('房租可抵', `${r.预缴剩余月数 || 0} 个月`)}
          </div>
        </section>` : ''}

        ${r.备注 ? `
        <section class="房详节">
          <div class="房详备注">
            <span class="标">!</span>
            <div>
              <div class="名">备注</div>
              <div class="文">${转义(r.备注)}</div>
            </div>
          </div>
        </section>` : ''}

        ${(r.附件 && r.附件.length) ? `
        <section class="房详节">
          <div class="房详节头"><span class="条"></span><h2>合同与附件</h2><span class="房详附计">${r.附件.length} 份 · ${转义(附件分类统计(r.附件))}</span></div>
          <div class="附件网格 详情态">${r.附件.map(a => 附件卡片HTML(a, '', true)).join('')}</div>
        </section>` : ''}
      </div>

      <footer class="房详底栏">
        ${有预缴 ? `<button type="button" class="btn 成功" onclick="关闭模态();打开预缴模态('${转义(房号)}')">预缴明细</button>` : ''}
        <button type="button" class="btn 次" onclick="关闭模态();打开编辑模态('${转义(房号)}')">编辑</button>
        <button type="button" class="btn" onclick="请求关闭模态()">关闭</button>
      </footer>
    </div>`);
};
window.删除房源 = async function(id) { if (!await 询问确认('删除房源', '确定删除这个房源？')) return; const r = await api(`/api/houses/${id}`, { method: 'DELETE' }); if (r.错误) { 提示(r.错误); return; } 提示('已删除'); 渲染(); };

let _退房预览 = null;
function 舍入2(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}
function 取整元前端(v) {
  const n = Number(v) || 0;
  return n === 0 ? 0 : Math.sign(n) * Math.round(Math.abs(n) + 1e-9);
}
function 天数差UTC(a, b) {
  if (!a || !b) return 0;
  const t1 = Date.parse(String(a).slice(0, 10) + 'T00:00:00Z');
  const t2 = Date.parse(String(b).slice(0, 10) + 'T00:00:00Z');
  return (Number.isFinite(t1) && Number.isFinite(t2)) ? Math.round((t2 - t1) / 86400000) : 0;
}
function 算退房折算天数(退房日期, 预览) {
  if (!退房日期 || !预览 || !预览.账单) return 0;
  const b = 预览.账单;
  const 入住日 = 预览.入住日 || '';
  if (b.交租日期) {
    if (退房日期 >= b.交租日期) {
      const d = 天数差UTC(b.交租日期, 退房日期);
      return (d > 0 && d <= 60) ? d : 0;
    }
    const [y, m] = String(退房日期).slice(0, 7).split('-').map(Number);
    const 日号 = Number(b.交租日 || String(b.交租日期).slice(8, 10)) || 0;
    if (y > 0 && m > 0 && 日号 > 0) {
      const pm = m === 1 ? 12 : m - 1;
      const py = m === 1 ? y - 1 : y;
      const 末日 = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      const 上期日 = `${py}-${String(pm).padStart(2, '0')}-${String(Math.min(日号, 末日)).padStart(2, '0')}`;
      if (!入住日 || 上期日 >= 入住日) {
        const d = 天数差UTC(上期日, 退房日期);
        return (d > 0 && d <= 60) ? d : 0;
      }
    }
  }
  if (入住日 && 退房日期 >= 入住日) {
    const d = 天数差UTC(入住日, 退房日期);
    return (d > 0 && d <= 60) ? d : 0;
  }
  return 0;
}
window.填退房快捷额 = function(元素id, 金额) {
  const el = document.getElementById(元素id);
  if (!el) return;
  el.value = String(Math.round(Number(金额) || 0));
  重算退房预览();
};
window.自动增高文本域 = function(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.max(38, el.scrollHeight)}px`;
};
let _退房编辑id = null;
function 收集退房编辑草稿() {
  const 读值 = id => document.getElementById(id)?.value;
  return {
    电话: 读值('退电话'),
    身份证: 读值('退身份证'),
    退押金: document.getElementById('退押金')?.checked,
    退房卡押金: document.getElementById('退房卡押金')?.checked,
    留存: 读值('退留存'),
    留存说明: 读值('退留存说明'),
    上月水: 读值('退上月水'),
    退房水: 读值('退水底'),
    上月电: 读值('退上月电'),
    退房电: 读值('退电底'),
    卫生费: 读值('退卫生费'),
    结转: 读值('退结转'),
    协商房租: 读值('退协商房租'),
    原损耗: 读值('退原损耗'),
    已收抵扣: 读值('退已收抵扣'),
    补扣项: [...document.querySelectorAll('#退房补扣区 .退房补扣行')].map(行 => ({
      说明: 行.querySelector('.退补说明')?.value || '',
      金额: 行.querySelector('.退补金额')?.value || '',
    })),
    备注: 读值('退备注'),
  };
}
function 其它补扣行HTML(首行, 预设 = null) {
  const 值 = 预设?.金额 !== undefined && 预设?.金额 !== null && 预设?.金额 !== '' && Number(预设.金额) !== 0
    ? 精金额(预设.金额)
    : '';
  return `<div class="退房补扣行">
    <textarea rows="1" class="退补说明" placeholder="说明（如：门禁卡扣款、空调故障补贴，支持多行长说明）" oninput="自动增高文本域(this)">${转义(预设?.说明 || '')}</textarea>
    <input class="退补金额" type="number" step="0.01" value="${值}" placeholder="金额（正扣/负补）" oninput="重算退房预览()">
    ${首行
      ? `<button type="button" class="btn 退房补扣钮" onclick="加退房补扣行()" title="再加一项补扣">+</button>`
      : `<button type="button" class="btn 次 退房补扣钮" onclick="删退房补扣行(this)" title="删掉这一项">−</button>`}
  </div>`;
}
window.加退房补扣行 = function() {
  const 区 = document.getElementById('退房补扣区');
  if (!区) return;
  区.insertAdjacentHTML('beforeend', 其它补扣行HTML(false));
  const 行们 = 区.querySelectorAll('.退房补扣行');
  行们[行们.length - 1]?.querySelector('.退补说明')?.focus();
};
window.删退房补扣行 = function(btn) {
  btn.closest('.退房补扣行')?.remove();
  重算退房预览();
};
window.切换退房日期 = function(新日期) {
  if (!_退房预览 || !新日期) return;
  const 新月 = String(新日期).slice(0, 7);
  if (新月 && 新月 !== _退房预览.月份) {
    if (_退房编辑id) {
      打开退房模态(_退房预览.房号, 新日期, { 编辑id: _退房编辑id, 草稿: 收集退房编辑草稿() });
    } else {
      打开退房模态(_退房预览.房号, 新日期);
    }
    return;
  }
  刷新退房折算快捷钮(新日期);
  重算退房预览();
};
function 刷新退房折算快捷钮(退房日期) {
  const p = _退房预览;
  if (!p) return;
  const 天数 = 算退房折算天数(退房日期, p);
  const b = p.账单 || {};
  const 合基数 = 舍入2((b.房租已预缴 ? 0 : (Number(b.合同月租金) || 0)) + (b.管理费已预缴 ? 0 : (Number(b.合同管理费) || 0)));
  const 房租天btn = document.getElementById('退房租天钮');
  if (房租天btn) {
    if (天数 > 0 && 合基数 > 0) {
      const 额 = Math.round((合基数 / 30) * 天数);
      房租天btn.style.display = '';
      房租天btn.textContent = `按${天数}天 ¥${额}`;
      房租天btn.onclick = () => 填退房快捷额('退协商房租', 额);
    } else {
      房租天btn.style.display = 'none';
    }
  }
  const 日期注 = document.getElementById('退房日期天数注');
  if (日期注) {
    日期注.textContent = 天数 > 0 ? `距交租日已住 ${天数} 天` : '';
  }
}
function 收集并计算退房试算() {
  const p = _退房预览 || {};
  const b = p.账单 || {};
  const 读数 = id => {
    const v = document.getElementById(id)?.value;
    return (v === undefined || v === null || String(v).trim() === '') ? null : Number(v);
  };
  const 读额 = id => {
    const v = Number(document.getElementById(id)?.value || 0);
    return Number.isFinite(v) ? 舍入2(Math.max(0, v)) : 0;
  };
  const 起水 = 读数('退上月水');
  const 止水 = 读数('退水底');
  const 起电 = 读数('退上月电');
  const 止电 = 读数('退电底');
  const 水价 = Number(p.水价) || 0;
  const 电价 = Number(p.电价) || 0;
  const 水量 = (止水 !== null && 起水 !== null) ? 舍入2(Math.max(0, 止水 - 起水)) : 0;
  const 电量 = (止电 !== null && 起电 !== null) ? 舍入2(Math.max(0, 止电 - 起电)) : 0;
  const 水费 = 舍入2(水量 * 水价);
  const 电费 = 舍入2(电量 * 电价);
  const 水电总额 = 舍入2(水费 + 电费);

  const 退押金 = document.getElementById('退押金')?.checked ?? true;
  const 退房卡 = document.getElementById('退房卡押金')?.checked ?? true;
  const 已交押金 = 退押金 ? (Number(p.已交押金) || 0) : 0;
  const 已交房卡 = 退房卡 ? (Number(p.已交房卡押金) || 0) : 0;
  const 预缴留存 = document.getElementById('退留存') ? 读额('退留存') : 0;

  const 卫生费 = 读额('退卫生费');
  const 退房损耗 = 0;

  const 上月结转 = b.已交齐 ? 0 : 读额('退结转');
  const 本期房租 = b.已交齐 ? 0 : 读额('退协商房租');
  const 本期管理费 = 0;
  const 原账单损耗 = b.已交齐 ? 0 : 读额('退原损耗');
  const 其它补扣项 = [...document.querySelectorAll('#退房补扣区 .退房补扣行')].map(行 => {
    const 说明 = (行.querySelector('.退补说明')?.value || '').trim();
    const n = Number(行.querySelector('.退补金额')?.value || 0);
    const 金额 = Number.isFinite(n) ? 舍入2(n) : 0;
    return { 说明, 金额 };
  }).filter(x => x.说明 || x.金额 !== 0);
  const 其它补扣 = 舍入2(其它补扣项.reduce((s, x) => s + x.金额, 0));
  const 其它说明 = 其它补扣项.filter(x => x.说明).map(x => x.说明).join('；').slice(0, 1000);
  const 已收抵扣 = b.已交齐 ? 0 : 读额('退已收抵扣');

  const 未结小计 = 舍入2(上月结转 + 本期房租 + 本期管理费 + 原账单损耗 + 其它补扣);
  const 净欠 = 舍入2(未结小计 - 已收抵扣);
  const 欠款对冲 = 净欠 > 0 ? 净欠 : 0;
  const 多收转留存 = 净欠 < 0 ? 舍入2(-净欠) : 0;
  const 总留存 = 舍入2(预缴留存 + 多收转留存);

  const 应收合计 = 舍入2(已交押金 + 已交房卡 + 总留存);
  const 应扣合计 = 舍入2(水电总额 + 卫生费 + 退房损耗 + 欠款对冲);
  const 退入金额 = 取整元前端(应收合计 - 应扣合计);

  const 水倒退 = 止水 !== null && 起水 !== null && 止水 < 起水;
  const 电倒退 = 止电 !== null && 起电 !== null && 止电 < 起电;
  const 疑重复水 = p.起度来源 === '上月底度' && 起水 !== null && b.本月水底 !== null && 起水 >= Number(b.本月水底);
  const 疑重复电 = p.起度来源 === '上月底度' && 起电 !== null && b.本月电底 !== null && 起电 >= Number(b.本月电底);

  return {
    起水, 止水, 起电, 止电, 水价, 电价, 水量, 电量, 水费, 电费, 水电总额,
    退押金, 退房卡, 已交押金, 已交房卡, 预缴留存, 多收转留存, 总留存,
    卫生费, 退房损耗,
    上月结转, 本期房租, 本期管理费, 原账单损耗, 其它补扣, 其它说明, 其它补扣项, 已收抵扣,
    未结小计, 欠款对冲, 应收合计, 应扣合计, 退入金额,
    水倒退, 电倒退, 疑重复水, 疑重复电,
    欠款对冲明细: {
      上月结转, 本期房租, 本期管理费, 房租含管理费: true, 原账单损耗,
      其它补扣, 其它说明, 其它补扣项, 已收抵扣, 多收转留存,
      起度来源: p.起度来源 || '',
      本月已抄水底: b.本月水底 ?? null,
      本月已抄电底: b.本月电底 ?? null,
    }
  };
}
window.重算退房预览 = function() {
  const s = 收集并计算退房试算();
  const 水电el = document.getElementById('退水电实时');
  if (水电el) {
    const 缺止 = s.止水 === null && s.止电 === null;
    水电el.innerHTML = 缺止
      ? `<span>水电单价：水 <b>${s.水价}</b> 元/方 · 电 <b>${s.电价}</b> 元/度</span><span>请填写退房水电实抄底度</span>`
      : `<span>用水 <b>${数字(s.水量)}</b> 方 (¥${数字(s.水费)}) · 用电 <b>${数字(s.电量)}</b> 度 (¥${数字(s.电费)})</span><b>水电合计 −¥${数字(s.水电总额)}</b>`;
  }
  const 警el = document.getElementById('退水电警示');
  if (警el) {
    const 警项 = [];
    if (s.水倒退) 警项.push('退房水表底度不能小于起始水表');
    if (s.电倒退) 警项.push('退房电表底度不能小于起始电表');
    if (!s.水倒退 && !s.电倒退 && (s.疑重复水 || s.疑重复电)) {
      警项.push('当前已将水电起度改为本月底度，而账单上期水电尚未结清；若仍要收上期水电请改回上月底度或填进「其它补扣」');
    }
    if (警项.length) {
      警el.style.display = '';
      警el.className = `退房提示条 ${(s.水倒退 || s.电倒退) ? '危' : '暖'}`;
      警el.textContent = 警项.join('；');
    } else {
      警el.style.display = 'none';
    }
  }
  const 留注 = document.getElementById('退多收转留存注');
  if (留注) {
    if (s.多收转留存 > 0) {
      留注.style.display = '';
      if (s.已收抵扣 === 0 && s.其它补扣 < 0) {
        留注.textContent = `其它补贴净额 ¥${数字(s.多收转留存)} 已自动计入上方应退（留存）`;
      } else if (s.已收抵扣 > 0 && s.其它补扣 < 0) {
        留注.textContent = `本月已收款与其它补贴净额 ¥${数字(s.多收转留存)} 已自动计入上方应退（留存）`;
      } else {
        留注.textContent = `本月已收款超出待结账单项，多出 ¥${数字(s.多收转留存)} 已自动计入上方应退留存抵扣`;
      }
    } else {
      留注.style.display = 'none';
    }
  }
  const 汇el = document.getElementById('退房汇总条');
  if (汇el) {
    const 补 = s.退入金额 < 0;
    汇el.className = `退房汇总条 ${补 ? '补' : '退'}`;
    汇el.innerHTML = `
      <div class="退房汇总左">
        <span>应退（已交押金${s.总留存 > 0 ? '+留存' : ''}）¥${数字(s.应收合计)} − 应扣 ¥${数字(s.应扣合计)}</span>
        ${s.欠款对冲 > 0 ? `<small>含未结账单 ¥${数字(s.欠款对冲)} · 退房水电 ¥${数字(s.水电总额)}${s.卫生费 > 0 ? ` · 退房卫生费 ¥${数字(s.卫生费)}` : ''}</small>` : ''}
      </div>
      <div class="退房汇总右">
        <span>${补 ? '租客应补缴' : '实际退还'}</span>
        <b>¥${数字(Math.abs(s.退入金额))}</b>
      </div>`;
  }
};

window.打开退房模态 = async function(房号, 指定日期 = '', 选项 = null) {
  const 编辑id = 选项 && 选项.编辑id ? Number(选项.编辑id) : null;
  const 草稿 = 选项 && 选项.草稿 ? 选项.草稿 : null;
  const url = 编辑id
    ? `/api/checkouts/${编辑id}/edit-preview${指定日期 ? `?日期=${encodeURIComponent(指定日期)}` : ''}`
    : `/api/checkout/preview?房号=${encodeURIComponent(房号)}${指定日期 ? `&日期=${encodeURIComponent(指定日期)}` : ''}`;
  const p = await api(url);
  if (!p || p.错误) { 提示((p && p.错误) || '获取退房信息失败'); return; }
  _退房编辑id = 编辑id;
  _退房预览 = p;
  const 原 = 编辑id ? (p.原记录 || null) : null;
  const 原明细 = 原 && 原.欠款对冲明细 && typeof 原.欠款对冲明细 === 'object' ? 原.欠款对冲明细 : null;
  const b = p.账单 || {};
  const 有草 = (k) => 草稿 && 草稿[k] !== undefined;
  const 未交押总 = 舍入2((Number(p.待补押金) || 0) + (Number(p.待补房卡押金) || 0));
  const 初始电话 = 有草('电话') ? 草稿.电话 : (原 ? (原.电话 || '') : (p.电话 || ''));
  const 初始证 = 有草('身份证') ? 草稿.身份证 : (原 ? (原.身份证 || '') : (p.身份证 || ''));
  const 退押勾选 = 有草('退押金') ? Boolean(草稿.退押金) : (原 && Number(p.已交押金) > 0 ? Number(原.押金) > 0 : true);
  const 退卡勾选 = 有草('退房卡押金') ? Boolean(草稿.退房卡押金) : (原 && Number(p.已交房卡押金) > 0 ? Number(原.房卡押金) > 0 : true);
  const 原手填留存 = 原 ? Math.max(0, 舍入2((Number(原.留存金额) || 0) - (Number(原明细?.多收转留存) || 0))) : (Number(p.预缴留存) || 0);
  const 初始留存 = 有草('留存') ? 草稿.留存 : 精金额(原手填留存);
  const 显留存 = Boolean(p.预缴房 || (原 && 原手填留存 > 0) || (有草('留存') && Number(草稿.留存) > 0));
  const 剥自动留存尾 = (txt) => String(txt || '')
    .replace(/\s*\+\s*(?:其它补贴|已收\/补贴转留存|本月多收转留存)\s*¥[\d,.]+$/g, '')
    .replace(/^(?:其它补贴|已收\/补贴转留存|本月多收转留存)\s*¥[\d,.]+$/g, '')
    .trim();
  const 原手填留存说明 = 原 ? 剥自动留存尾(原.留存说明) : '';
  const 初始留存说明 = 有草('留存说明') ? 草稿.留存说明 : (原 ? 原手填留存说明 : (p.预缴详情?.说明 || ''));
  const 预缴默认说明 = p.预缴详情?.说明 || '';
  const 起水文 = 有草('上月水') ? 草稿.上月水 : (原 && 原.上月水底 !== '' && 原.上月水底 != null ? 原.上月水底 : (p.默认起水 === '' || p.默认起水 == null ? '' : p.默认起水));
  const 止水文 = 有草('退房水') ? 草稿.退房水 : (原 && 原.退房水底 !== '' && 原.退房水底 != null ? 原.退房水底 : '');
  const 起电文 = 有草('上月电') ? 草稿.上月电 : (原 && 原.上月电底 !== '' && 原.上月电底 != null ? 原.上月电底 : (p.默认起电 === '' || p.默认起电 == null ? '' : p.默认起电));
  const 止电文 = 有草('退房电') ? 草稿.退房电 : (原 && 原.退房电底 !== '' && 原.退房电底 != null ? 原.退房电底 : '');
  const 初始卫生费 = 有草('卫生费') ? 草稿.卫生费 : (原 && Number(原.退房卫生费) > 0 ? 精金额(原.退房卫生费) : '');
  const 初始结转 = 有草('结转') ? 草稿.结转 : (原明细 ? (Number(原明细.上月结转) > 0 ? 精金额(原明细.上月结转) : '') : (b.结转 > 0 ? 精金额(b.结转) : ''));
  const 原合并房租 = 原明细 ? 舍入2((Number(原明细.本期房租) || 0) + (Number(原明细.本期管理费) || 0)) : 0;
  const 初始协商房租 = 有草('协商房租') ? 草稿.协商房租 : (原合并房租 > 0 ? 精金额(原合并房租) : '');
  const 初始原损耗 = 有草('原损耗') ? 草稿.原损耗 : (原明细 ? (Number(原明细.原账单损耗) > 0 ? 精金额(原明细.原账单损耗) : '') : (b.房间损耗 > 0 ? 精金额(b.房间损耗) : ''));
  const 初始已收抵扣 = 有草('已收抵扣') ? 草稿.已收抵扣 : (原明细 ? (Number(原明细.已收抵扣) > 0 ? 精金额(原明细.已收抵扣) : '') : (b.已收非押金 > 0 ? 精金额(b.已收非押金) : ''));
  let 初始补扣项 = [];
  if (有草('补扣项') && Array.isArray(草稿.补扣项)) {
    初始补扣项 = 草稿.补扣项;
  } else if (原明细 && Array.isArray(原明细.其它补扣项) && 原明细.其它补扣项.length) {
    初始补扣项 = 原明细.其它补扣项.map(x => ({ 说明: x.说明 || '', 金额: x.金额 }));
  } else if (原明细 && (Number(原明细.其它补扣) || 0) !== 0) {
    初始补扣项 = [{ 说明: 原明细.其它说明 || '', 金额: 原明细.其它补扣 }];
  } else if (原 && (Number(原.房间损耗) || 0) > 0) {
    初始补扣项 = [{ 说明: 原.损耗说明 || '房间损耗', 金额: 原.房间损耗 }];
  } else if (原 && !原明细 && (Number(原.欠款对冲) || 0) > 0 && b.已交齐) {
    初始补扣项 = [{ 说明: '欠款对冲', 金额: 原.欠款对冲 }];
  }
  const 初始补扣HTML = 初始补扣项.length
    ? 初始补扣项.map((x, idx) => 其它补扣行HTML(idx === 0, x)).join('')
    : 其它补扣行HTML(true);
  const 初始备注 = 有草('备注') ? 草稿.备注 : (原 ? (原.备注 || '') : '');
  const 账水电 = 舍入2((Number(b.水费) || 0) + (Number(b.电费) || 0));
  const 合基数 = 舍入2((b.房租已预缴 ? 0 : (Number(b.合同月租金) || 0)) + (b.管理费已预缴 ? 0 : (Number(b.合同管理费) || 0)));
  const 整月整数 = Math.round(合基数);
  const 预缴注 = (b.房租已预缴 && b.管理费已预缴)
    ? ' <span style="color:var(--ok-text)">(已预缴)</span>'
    : (b.房租已预缴 ? ' <span style="color:var(--ok-text)">(房租已预缴)</span>' : '');

  let 起度提示文 = '';
  if (p.起度来源 === '上月底度') {
    起度提示文 = `${转义(b.交租日期 || p.月份)} 账单<b>未交齐</b> → 已默认取账单<b>上月底度</b>（含上期水电 ¥${数字(账水电)}，下方不再重复计入）`;
  } else if (p.起度来源 === '本月底度') {
    起度提示文 = `${转义(b.交租日期 || p.月份)} 账单<b>已交齐</b> → 已默认取账单<b>本月底度</b>，只算此后新增水电`;
  } else {
    起度提示文 = `本月尚未出账抄表 → 已默认取最近抄表底度`;
  }

  打开模态(`<div class="退房新卡">
    <div class="模态头">
      <div>
        <h2>${编辑id ? '修改退租单' : '退房结算'} —— ${转义(p.房号)} ${p.租客姓名 ? `<small style="font-size:13px;font-weight:500;color:var(--ink-3)">(${转义(p.租客姓名)})</small>` : ''}</h2>
      </div>
      <button type="button" class="btn 小" onclick="请求关闭模态()">关闭</button>
    </div>
    ${p.月份已锁定 ? `<div class="退房提示条 危" style="margin-bottom:10px">当前退房日期所在月份（${转义(p.月份)}）已锁定，请更换日期或先到设置解锁</div>` : ''}
    <div class="表单块" style="margin-top:0">
      <div class="行三">
        <div class="字段"><label>退房日期 <span id="退房日期天数注" style="color:var(--ink-3);font-weight:400"></span></label><input id="退日期" type="date" value="${转义(p.退房日期)}" onchange="切换退房日期(this.value)"></div>
        <div class="字段"><label>手机</label><input id="退电话" value="${转义(初始电话)}"></div>
        <div class="字段"><label>身份证</label><input id="退身份证" value="${转义(初始证)}"></div>
      </div>

      <div class="退房区块">
        <div class="退房区块头"><b>1. 实交押金与预缴</b><span>仅按已收金额参与抵扣/退还</span></div>
        <div class="行 退房押金组">
          <label class="退房押金项"><input type="checkbox" id="退押金" ${退押勾选 ? 'checked' : ''} onchange="重算退房预览()"><span class="退房勾"></span><span>已交押金 ¥${数字(p.已交押金)}（勾选退还/抵扣）</span></label>
          <label class="退房押金项"><input type="checkbox" id="退房卡押金" ${退卡勾选 ? 'checked' : ''} onchange="重算退房预览()"><span class="退房勾"></span><span>房卡押金 ¥${数字(p.已交房卡押金)}（勾选退还/抵扣）</span></label>
        </div>
        ${未交押总 > 0 ? `<div class="退房提示条">合同另有未交押金 <b>¥${数字(未交押总)}</b>（${p.待补押金 > 0 ? `房屋押金 ¥${数字(p.待补押金)}` : ''}${p.待补押金 > 0 && p.待补房卡押金 > 0 ? ' + ' : ''}${p.待补房卡押金 > 0 ? `房卡 ¥${数字(p.待补房卡押金)}` : ''}）—— 因从未收取，退房已自动剔除，不计退也不计欠。</div>` : ''}
        ${p.押金未入入住月告警 ? `<div class="退房提示条">提示：该房曾标记「押金不计入入住月」，入住月快照未计入新收押金且无补收记录，请核对押金实际收取时间后再确认退还/抵扣。</div>` : ''}
        ${显留存 ? `
          ${p.预缴详情 && p.预缴详情.总额 > 0 ? `<div class="退房提示条" style="margin-top:8px">预缴台账：共预缴 <b>¥${数字(p.预缴详情.总额)}</b>，已抵扣 ${p.预缴详情.已用月数 > 0 ? `${p.预缴详情.已用月数} 个月 ` : ''}<b>¥${数字(p.预缴详情.已抵扣)}</b>，系统算得剩余 ${p.预缴详情.剩余月数 > 0 ? `${p.预缴详情.剩余月数} 个月 ` : ''}<b>¥${数字(p.预缴详情.余额)}</b></div>` : ''}
          <div class="退房留存行">
            <div class="字段"><label>留存金额（可改）</label><input id="退留存" type="number" min="0" step="0.01" value="${转义(初始留存)}" oninput="重算退房预览()"></div>
            <div class="字段">
              <div class="退房字段头">
                <label for="退留存说明">预缴 / 留存说明</label>
                ${预缴默认说明 && 初始留存说明 !== 预缴默认说明 ? `<button type="button" class="退房行内轻链" onclick="const el=document.getElementById('退留存说明');if(el){el.value=${JSON.stringify(预缴默认说明).replace(/"/g, '&quot;')};this.remove();}">填入预缴明细</button>` : ''}
              </div>
              <input id="退留存说明" value="${转义(初始留存说明)}" placeholder="如：共预缴 ¥6120，已抵扣 5 个月，剩余 1 个月 ¥1020">
            </div>
          </div>` : ''}
      </div>

      <div class="退房区块">
        <div class="退房区块头"><b>2. 退房水电</b><span>水 ${p.水价} 元/方 · 电 ${p.电价} 元/度</span></div>
        <div class="退房提示条 暖" style="margin-bottom:10px">${起度提示文}</div>
        <div class="行四">
          <div class="字段"><label>起始水表</label><input id="退上月水" type="number" min="0" step="0.01" value="${起水文}" oninput="重算退房预览()"></div>
          <div class="字段"><label>退房水表底度</label><input id="退水底" type="number" min="0" step="0.01" value="${止水文}" placeholder="填今天实抄" oninput="重算退房预览()"></div>
          <div class="字段"><label>起始电表</label><input id="退上月电" type="number" min="0" step="0.01" value="${起电文}" oninput="重算退房预览()"></div>
          <div class="字段"><label>退房电表底度</label><input id="退电底" type="number" min="0" step="0.01" value="${止电文}" placeholder="填今天实抄" oninput="重算退房预览()"></div>
        </div>
        <div class="退房实时水电" id="退水电实时"></div>
        <div class="退房提示条" id="退水电警示" style="display:none;margin-top:8px"></div>
      </div>

      <div class="退房区块">
        <div class="退房区块头"><b>3. 未结账单与退房杂费</b><span>${b.已交齐 ? '本月账单已交齐' : '本月账单未交齐 · 以下均可按协商结果手改（留空按 0 计）'}</span></div>
        ${!b.已交齐 ? `
          <div class="行三">
            <div class="字段"><label>上月结转旧欠</label><input id="退结转" type="number" min="0" step="0.01" value="${转义(初始结转)}" placeholder="0" oninput="重算退房预览()"></div>
            <div class="字段">
              <label>本期房租+管理费${预缴注}</label>
              <input id="退协商房租" type="number" min="0" step="0.01" value="${转义(初始协商房租)}" placeholder="${b.房租已预缴 && b.管理费已预缴 ? '已预缴，无需再收' : '填协商金额（留空=0）'}" oninput="重算退房预览()">
              ${整月整数 > 0 ? `<div class="退房快捷组">
                <button type="button" class="退房快钮" id="退房租天钮" style="display:none"></button>
                <button type="button" class="退房快钮" onclick="填退房快捷额('退协商房租', ${整月整数})">整月 ¥${整月整数}</button>
              </div>` : ''}
            </div>
            <div class="字段"><label>退房卫生费</label><input id="退卫生费" type="number" min="0" step="0.01" value="${转义(初始卫生费)}" placeholder="0（不收留空）" oninput="重算退房预览()"></div>
          </div>
          ${(b.房间损耗 > 0 || b.已收非押金 > 0 || Number(初始原损耗) > 0 || Number(初始已收抵扣) > 0) ? `<div class="行" style="margin-top:8px">
            ${(b.房间损耗 > 0 || Number(初始原损耗) > 0) ? `<div class="字段"><label>原账单损耗${b.损耗说明 ? `（${转义(b.损耗说明)}）` : ''}</label><input id="退原损耗" type="number" min="0" step="0.01" value="${转义(初始原损耗)}" oninput="重算退房预览()"></div>` : ''}
            ${(b.已收非押金 > 0 || Number(初始已收抵扣) > 0) ? `<div class="字段"><label>本月已收/补缴抵扣</label><input id="退已收抵扣" type="number" min="0" step="0.01" value="${转义(初始已收抵扣)}" oninput="重算退房预览()"></div>` : ''}
          </div>` : ''}
        ` : `
          <div class="字段"><label>退房卫生费</label><input id="退卫生费" type="number" min="0" step="0.01" value="${转义(初始卫生费)}" placeholder="0（不收留空）" oninput="重算退房预览()"></div>
        `}
        <div class="字段" style="margin-top:10px">
          <label>其它补扣 / 补贴（说明在前、金额在后，正数扣款、负数补给租客，可点 + 新增）</label>
          <div id="退房补扣区">${初始补扣HTML}</div>
        </div>
        <div class="退房提示条" id="退多收转留存注" style="display:none;margin-top:8px"></div>
        <div class="字段" style="margin-top:10px"><label>备注</label><textarea rows="2" id="退备注" placeholder="选填（将显示在退租结算单上），如：协商折算说明、共同约定条款等" oninput="自动增高文本域(this)">${转义(初始备注)}</textarea></div>
      </div>

      <div class="退房汇总条" id="退房汇总条"></div>
    </div>
    <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px">
      <button class="btn 次" onclick="${编辑id ? `打开退房详情(${编辑id})` : '请求关闭模态()'}">取消</button>
      <button class="btn" onclick="确认退房('${转义(房号)}')">${编辑id ? '保存修改' : '确认退房'}</button>
    </div>
  </div>`);
  document.querySelectorAll('.退房新卡 textarea').forEach(el => 自动增高文本域(el));
  刷新退房折算快捷钮(p.退房日期);
  重算退房预览();
};
window.确认退房 = async function(房号) {
  const 退电话 = document.getElementById('退电话')?.value || '';
  const 话 = 校验手机号(退电话);
  if (!话.有效) { 提示('手机号' + 话.原因); return; }
  const 退证 = document.getElementById('退身份证')?.value || '';
  const 证 = 校验身份证(退证);
  if (!证.有效) { 提示('身份证' + 证.原因); return; }

  const s = 收集并计算退房试算();
  if (s.水倒退) { 提示('退房水表底度不能小于起始水表'); return; }
  if (s.电倒退) { 提示('退房电表底度不能小于起始电表'); return; }

  const 手填留存说明 = (document.getElementById('退留存说明')?.value || '').trim();
  const 留存说明 = [
    s.预缴留存 > 0 ? (手填留存说明 || `预缴剩余 ¥${数字(s.预缴留存)}`) : '',
    s.多收转留存 > 0
      ? (s.已收抵扣 === 0 && s.其它补扣 < 0
        ? `其它补贴 ¥${数字(s.多收转留存)}`
        : (s.其它补扣 < 0 ? `已收/补贴转留存 ¥${数字(s.多收转留存)}` : `本月多收转留存 ¥${数字(s.多收转留存)}`))
      : ''
  ].filter(Boolean).join(' + ');

  const body = {
    房号,
    日期: document.getElementById('退日期').value,
    上月水底: s.起水 === null ? '' : s.起水,
    上月电底: s.起电 === null ? '' : s.起电,
    退房水底: s.止水 === null ? '' : s.止水,
    退房电底: s.止电 === null ? '' : s.止电,
    退房卫生费: s.卫生费,
    房间损耗: 0,
    损耗说明: '',
    欠款对冲: s.欠款对冲,
    欠款对冲明细: s.欠款对冲明细,
    退押金: s.退押金,
    退房卡押金: s.退房卡押金,
    留存金额: s.总留存,
    留存说明,
    电话: 退电话,
    身份证: 退证,
    备注: document.getElementById('退备注')?.value || ''
  };
  const 结果文 = s.退入金额 < 0
    ? `<b>租客应补缴 ¥${数字(Math.abs(s.退入金额))}</b>`
    : `<b>实退 ¥${数字(s.退入金额)}</b>`;
  const 已交押金退抵 = 舍入2(s.已交押金 + s.已交房卡);
  const 确认副 = [
    已交押金退抵 > 0 ? `押金退抵 ¥${数字(已交押金退抵)}` : '押金不退',
    s.总留存 > 0 ? `预缴/留存退抵 ¥${数字(s.总留存)}` : '',
    `退房水电 ¥${数字(s.水电总额)}`,
    s.欠款对冲 > 0 ? `未结账单 ¥${数字(s.欠款对冲)}` : '',
    s.卫生费 > 0 ? `退房卫生费 ¥${数字(s.卫生费)}` : ''
  ].filter(Boolean).join(' · ');
  const 是编辑 = Boolean(_退房编辑id);
  const 编辑id = _退房编辑id;
  if (!(await 询问确认(是编辑 ? '保存退租单修改？' : '确认退房？', `${转义(房号)}　${结果文}<br><span style="color:var(--次文字);font-size:12.5px">${确认副}</span>`))) return;
  const r = 是编辑
    ? await api(`/api/checkouts/${编辑id}`, { method: 'PUT', body })
    : await api('/api/checkout', { method: 'POST', body });
  if (r.错误) { 提示(r.错误); return; }
  _退房编辑id = null;
  const 归档提示 = r.归档状态 === '待归档' ? '；归档待解锁备份密钥后自动完成' : (r.归档状态 === '已归档' ? (是编辑 ? '；快照已更新' : '；已归档') : '');
  const 金额提示 = Number(r.退入金额) < 0 ? `租客应补缴 ¥${数字(Math.abs(r.退入金额))}` : `实退 ¥${数字(r.退入金额)}`;
  提示(`${是编辑 ? '已更新退租结算单' : '退房完成'}，${金额提示}${归档提示}`);
  关闭模态();
  await 渲染();
  if (是编辑 && typeof 打开退房详情 === 'function') 打开退房详情(r.id);
};
// ============ 预缴明细 ============
// 唯一数据源是后端的 预缴记录，这里加一笔/删一笔之后整页重渲染，
// 房间档案、月度账单、退房结算、总账单都会跟着一起变（数据联动）
window.打开预缴模态 = async function(房号) {
  const g = await api(`/api/prepay?房号=${encodeURIComponent(房号)}`);
  if (g.错误) { 提示(g.错误); return; }
  const 行 = (p) => `<tr>
    <td>${转义(p.月份)}</td>
    <td>${转义(p.类型)}</td>
    <td class="数字">¥${数字(p.金额)}</td>
    <td>${转义(p.备注 || '')}</td>
    <td class="操作列">${行删钮HTML(`删除预缴(${p.id},'${转义(房号)}')`)}</td>
  </tr>`;
  打开模态(`<h2>预缴 —— ${转义(房号)}　${转义(g.租客 || '')}</h2>
    <div class="汇总网格">
      <div class="汇总项 收入"><div class="标签">房租预缴余额</div><div class="数值">¥${数字(g.余额房租)}</div></div>
      <div class="汇总项 收入"><div class="标签">管理费预缴余额</div><div class="数值">¥${数字(g.余额管理费)}</div></div>
      <div class="汇总项"><div class="标签">房租还能抵</div><div class="数值">${g.剩余月数房租} 个月</div></div>
    </div>
    <p style="color:var(--次文字);font-size:13px;margin:10px 0">月租 ¥${数字(g.月租金)}／管理费 ¥${数字(g.管理费)}。每个月按单价从余额里扣一次，扣完自动恢复收租；涨价后按新价扣。</p>
    <div class="表格容器"><table>
      <tr><th>月份</th><th>类型</th><th class="数字">金额</th><th>备注</th><th></th></tr>
      ${g.明细.map(行).join('') || '<tr><td colspan="5" class="空">还没有预缴记录</td></tr>'}
    </table></div>
    <div class="表单块" style="margin-top:14px">
      <h3 style="margin:0 0 10px">追加一笔预缴</h3>
      <div class="行三">
        <div class="字段"><label>从哪个月开始抵</label><input id="预缴月份" type="month" value="${转义(全局.settings.当前月份)}"></div>
        <div class="字段"><label>类型</label><select id="预缴类型"><option value="房租">房租</option><option value="管理费">管理费</option></select></div>
        <div class="字段"><label>金额（客人实际交的）</label><input id="预缴金额" type="number" placeholder="如 6000"></div>
      </div>
      <div class="字段"><label>备注</label><input id="预缴备注" placeholder="选填，如：续交半年"></div>
    </div>
    <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px">
      <button class="btn 次" onclick="请求关闭模态()">关闭</button>
      <button class="btn" onclick="确认追加预缴('${转义(房号)}')">确认追加</button>
    </div>`);
};
window.确认追加预缴 = async function(房号) {
  const body = {
    房号, 月份: document.getElementById('预缴月份').value,
    类型: document.getElementById('预缴类型').value,
    金额: document.getElementById('预缴金额').value,
    备注: document.getElementById('预缴备注').value
  };
  if (!(Number(body.金额) > 0)) { 提示('请填预缴金额'); return; }
  if (!(await 询问确认('确认追加预缴？', `${转义(房号)}　${转义(body.类型)} ¥${数字(body.金额)}，从 ${转义(body.月份)} 开始抵`))) return;
  const r = await api('/api/prepay', { method: 'POST', body });
  if (r.错误) { 提示(r.错误); return; }
  提示('已追加'); 关闭模态(); 渲染(); 打开预缴模态(房号);
};
window.删除预缴 = async function(id, 房号) {
  if (!(await 询问确认('确认删除这笔预缴？', '删除后账单会立即重算'))) return;
  const r = await api('/api/prepay/' + id, { method: 'DELETE' });
  if (r.错误) { 提示(r.错误); return; }
  提示('已删除'); 关闭模态(); 渲染(); 打开预缴模态(房号);
};

window.打开换房模态 = function(原房号) {
  打开模态(`<h2>换房 —— ${转义(原房号)} 换到</h2>
    <div class="表单块">
      <div class="字段"><label>新换的房号</label><input id="换新房号"></div>
      <div class="行">
        <div class="字段"><label>新房水表底度</label><input id="换水底" type="number"></div>
        <div class="字段"><label>新房电表底度</label><input id="换电底" type="number"></div>
      </div>
    </div>
    <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px">
      <button class="btn 次" onclick="请求关闭模态()">取消</button>
      <button class="btn" onclick="确认换房('${转义(原房号)}')">确认换房</button>
    </div>`);
};
window.确认换房 = async function(原房号) {
  const body = { 原房号, 新房号: document.getElementById('换新房号').value, 新水底: document.getElementById('换水底').value, 新电底: document.getElementById('换电底').value };
  if (!body.新房号) { 提示('请填新房号'); return; }
  if (!(await 询问确认('确认换房？', `${转义(原房号)}　换到 ${转义(body.新房号)}`))) return;
  const r = await api('/api/switch', { method: 'POST', body });
  if (r.错误) { 提示(r.错误); return; }
  提示(`已换到 ${body.新房号}`); 关闭模态(); 渲染();
};

