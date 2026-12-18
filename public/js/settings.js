// ============ 设置（左侧目录树 + 右侧详情） ============
let 设置节点 = '主题';   // 当前选中的目录项，本次会话内保留（刷新页面回到主题模式）
function 归一化设置节点(键) {
  if (键 === '运营' || 键 === '参数') return '参数';
  if (键 === '系统' || 键 === '关于') return '关于';
  if (键 === '安全') return '安全';
  return '主题';
}
function 归一化运营页签(键) {
  const 映射 = { '账单与月份': '账期与锁月', '变量设置': '计费与成本', '房源信息': '房源档案' };
  const 目标 = 映射[键] || 键;
  return ['账期与锁月', '计费与成本', '房源档案', '报表导出'].includes(目标) ? 目标 : '账期与锁月';
}
let 高级设置页签 = 归一化运营页签('账期与锁月');
function 归一化安全页签(键) {
  return (键 === 'backup' || 键 === 'ai') ? 键 : 'auth';
}
function 归一化维护页签(键) {
  const 映射 = { 'update': 'about' };
  const 目标 = 映射[键] || 键;
  return ['recycle', 'test', 'logs', 'about'].includes(目标) ? 目标 : 'recycle';
}
let 安全设置页签 = 归一化安全页签(读状态('安全设置页签', 'auth'));
let 关于页签 = 归一化维护页签(读状态('关于页签', 'recycle'));
let _安全展开项 = '';   // '' | '密码' | 'ts'
let 日志筛选 = 读状态('日志筛选', '全部');
let 日志搜索 = 读状态('日志搜索', '');
let 日志月份 = 读状态('日志月份', '');
let 日志每页 = Number(localStorage.getItem('日志每页')) || 50;
let 日志页码 = 读状态('日志页码', 1);
let 更新历史缓存 = null;
const 日志展开集 = new Set();
let 日志原始缓存 = { 操作日志: [], 系统错误日志: [], 用户名: '管理员' };
let 主题 = localStorage.getItem('主题') || '跟随系统';   // 明亮 / 暗黑 / 跟随系统（每台设备各自记）
let 房源删除模式 = false; const 房源选中 = new Set();
let ts密钥显隐定时器 = null;

// 设置目录树：加项 / 改顺序只动这张表，各项的详情由对应的 设置_xxx() 返回 HTML
const 设置目录 = [
  { 键: '主题', 图标: '🎨', 名: '个性设置', 渲染: 设置_主题 },
  { 键: '参数', 图标: '⚙️', 名: '运营配置', 渲染: 设置_参数 },
  { 键: '安全', 图标: '🔒', 名: '安全与灾备', 渲染: 设置_安全 },
  { 键: '关于', 图标: '🛠️', 名: '系统与维护', 渲染: 设置_关于 }
];
function 当前设置项() { return 设置目录.find(x => x.键 === 归一化设置节点(设置节点)) || 设置目录[0]; }

function 系统暗黑中() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}
function 解析实际暗黑() {
  if (主题 === '暗黑') return true;
  if (主题 === '明亮') return false;
  return 系统暗黑中();
}
function 更新顶栏主题图标() {
  const btn = document.getElementById('顶栏主题钮');
  if (!btn) return;
  const 暗 = 解析实际暗黑();
  btn.title = 暗 ? '切换到明亮模式' : '切换到暗黑模式';
  btn.innerHTML = 暗
    ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>'
    : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
}
const 主色调清单 = [
  { 名: '墨黑', 亮色: '#1F2329', 暗色: '#E8E8E6' },
  { 名: '靛蓝', 亮色: '#25539C', 暗色: '#60A5FA' },
  { 名: '松绿', 亮色: '#236143', 暗色: '#4ADE80' },
  { 名: '焦糖棕', 亮色: '#8A531E', 暗色: '#F59E0B' },
  { 名: '紫罗兰', 亮色: '#5B459E', 暗色: '#A78BFA' },
];
function 取实际模式键() { return 解析实际暗黑() ? 'dark' : 'light'; }
function 取当前主色调(模式 = 取实际模式键()) {
  const 存 = localStorage.getItem('主色调_' + 模式) || '墨黑';
  return 主色调清单.some(x => x.名 === 存) ? 存 : '墨黑';
}
function 主色调选择器HTML() {
  const 暗 = 解析实际暗黑();
  const 模式 = 暗 ? 'dark' : 'light';
  const 当前 = 取当前主色调(模式);
  return `<div class="主色调组" role="group" aria-label="主色调">
    ${主色调清单.map(c => `<button type="button" class="主色调钮${c.名 === 当前 ? ' 选中' : ''}" aria-pressed="${c.名 === 当前}" onclick="切换主色调('${c.名}')"><span class="主色调点" style="background:${暗 ? c.暗色 : c.亮色}"></span>${c.名}</button>`).join('')}
  </div>`;
}
function 应用主题() {
  const 模式 = 取实际模式键();
  const 色 = 取当前主色调(模式);
  document.documentElement.setAttribute('data-theme', 模式);
  document.documentElement.setAttribute('data-accent', 色 || '墨黑');
  更新顶栏主题图标();
}
if (window.matchMedia) {
  const 媒体监听 = window.matchMedia('(prefers-color-scheme: dark)');
  const 监听回调 = () => { if (主题 === '跟随系统') { 应用主题(); if (设置节点 === '主题') 刷新设置详情(); } };
  if (媒体监听.addEventListener) 媒体监听.addEventListener('change', 监听回调);
  else if (媒体监听.addListener) 媒体监听.addListener(监听回调);
}
window.快捷切主题 = function() {
  切换主题(解析实际暗黑() ? '明亮' : '暗黑');
};
async function 渲染设置(容器, ctx) {
  if (ctx && !ctx.有效()) return;
  应用主题();
  同步导航高亮();
  更新当前页标题();
  if (ctx && ctx.标记已写入) ctx.标记已写入();
  容器.innerHTML = `<div class="设置详情" id="设置详情"></div>`;
  await 刷新设置详情(ctx);
}
// 只重绘右侧详情，不动左边目录（保存后刷新、在线更新轮询都走这里）
let _设置详情序号 = 0;
async function 刷新设置详情(ctx) {
  const seq = ++_设置详情序号;
  const el = document.getElementById('设置详情');
  if (!el) return;
  const html = await 当前设置项().渲染();
  if (seq !== _设置详情序号 || (ctx && !ctx.有效())) return;
  const 最新 = document.getElementById('设置详情');
  if (最新) 最新.innerHTML = html;
}
window.选设置项 = async function(键) {
  const 目标键 = 归一化设置节点(键);
  if (设置节点 === 目标键) return;
  if (设置节点 === '主题' && typeof window.离开个性设置还原未保存 === 'function') {
    window.离开个性设置还原未保存();
  }
  _安全展开项 = '';
  设置节点 = 目标键;
  房源删除模式 = false; 房源选中.clear();   // 换页时退出删除模式，避免残留勾选
  同步导航高亮();
  更新当前页标题();
  window.scrollTo(0, 0);
  await 刷新设置详情();
};
// 「在线更新」卡片：检查更新 / 一键更新 / 更新日志（看各版本）。放在设置 tab 最底部
function 在线更新卡片() {
  const v = 当前版本信息 || { 版本: '未知', 提交: '', 日期: '', 仓库: '' };
  const 版本行 = `<p style="color:var(--次文字);font-size:13px;margin-bottom:10px">
    当前版本 <b style="color:var(--文字)">v${转义(v.版本)}</b> · <code>${转义(v.提交 || '—')}</code>${v.日期 ? ' · ' + 转义(v.日期) : ''}${v.仓库 ? `<br>更新源 <code>${转义(v.仓库)}</code>` : ''}
  </p>`;

  const 结果 = 更新检查结果;
  let 状态区 = '';

  if (更新执行中) {
    状态区 = `<div class="更新日志区">${(更新日志缓存 || []).map(l => `<div>${转义(l)}</div>`).join('')}</div>
      <p style="color:var(--次文字);font-size:13px;margin-top:8px">服务重启中，请稍候，完成后页面会自动刷新…</p>`;
  } else if (更新检查中) {
    状态区 = `<p style="color:var(--次文字);font-size:13px">正在检查…</p>`;
  } else if (结果 && 结果.错误) {
    状态区 = `<p style="color:var(--红);font-size:13px">${转义(结果.错误)}</p>`;
  } else if (结果 && 结果.当前提交 === undefined) {
    // /api/update/check 对「非 git 仓库」只返回 可更新/不可更新原因 两个字段
    状态区 = `<p style="color:var(--次文字);font-size:13px">${转义(结果.不可更新原因 || '当前无法在线更新。')}</p>`;
  } else if (结果 && !结果.有更新) {
    状态区 = `<p style="color:var(--绿);font-size:14px">已是最新版本 v${转义(结果.当前版本)}</p>`;
  } else if (结果) {
    const 日志段 = (结果.更新日志 || []).slice(0, 3);
    const 日志HTML = 日志段.length
      ? 日志段.map(段 => `<div style="margin-bottom:8px">
          <b>${转义(段.版本)}</b>${段.日期 ? ` <span style="color:var(--次文字);font-size:12px">— ${转义(段.日期)}</span>` : ''}
          <ul style="margin:4px 0 0 18px;font-size:13px">${(段.条目 || []).map(条 => `<li>${转义(条)}</li>`).join('')}</ul>
        </div>`).join('')
      : `<div style="font-size:13px;color:var(--次文字)">${(结果.提交列表 || []).map(c => `<div>${转义(c)}</div>`).join('')}</div>`;

    // 统一显示后端给的「不可更新原因」（工作区脏 / 本地已分叉），脏工作区再把具体文件列出来
    const 阻止提示 = 结果.可更新 ? '' : `<p style="color:var(--红);font-size:13px;margin-top:8px">${转义(结果.不可更新原因 || '当前无法更新')}${(结果.本地改动 && 结果.本地改动.length) ? '。改动文件：' + 转义(结果.本地改动.join('、')) : ''}。</p>`;

    // 分叉时提供「强制同步到远程版本」按钮，丢弃本地旧提交、对齐远程（部署机常用）
    const 强制同步按钮 = 结果.可强制同步
      ? `<button class="btn 危险" onclick="强制同步()">强制同步到远程版本</button>`
      : '';

    状态区 = `
      <p style="color:var(--主色);font-weight:var(--fw-semibold);margin-bottom:8px">发现新版本 v${转义(结果.最新版本)}（落后 ${结果.落后提交数} 个提交）</p>
      <div class="更新日志区">${日志HTML}</div>
      ${阻止提示}
      <div class="工具栏" style="margin-top:12px">
        <button class="btn 成功" ${结果.可更新 ? '' : 'disabled'} onclick="立即更新()">立即更新</button>
        ${强制同步按钮}
      </div>`;
  }

  return `<div class="高设卡">
    <div class="高设卡头" style="margin-bottom:10px">
      <div>
        <h2>版本与在线更新 <span class="徽章 已核收">v${转义(v.版本)}</span></h2>
        <div style="margin-top:4px">${版本行}</div>
      </div>
    </div>
    <div class="工具栏">
      <button class="btn" ${更新执行中 || 更新检查中 ? 'disabled' : ''} onclick="检查更新()">检查更新</button>
      <button class="btn 次" ${更新执行中 ? 'disabled' : ''} onclick="看更新日志()">更新日志</button>
      ${(更新历史缓存 && 更新历史缓存.可回退提交 && !更新执行中) ? `<button type="button" class="btn 次" onclick="回退上一版本()" title="回退代码到更新前提交 ${转义(更新历史缓存.可回退提交)}">回退上一版本 (${转义(更新历史缓存.可回退版本 || 更新历史缓存.可回退提交)})</button>` : ''}
    </div>
    ${状态区}
  </div>`;
}
window.检查更新 = async function() {
  更新检查中 = true;
  await 刷新设置详情();
  // 必须兜底：服务端返回非 JSON（重启中拿到 HTML 错误页等）时 r.json() 会抛错，
  // 不catch 的话 更新检查中 永远停在 true，按钮一直灰着，只能刷新页面才能恢复
  try {
    更新检查结果 = await api('/api/update/check', { timeout: 60000 });
  } catch (e) {
    更新检查结果 = { 错误: '检查更新失败：' + (e && e.message ? e.message : '服务无响应') };
  } finally {
    更新检查中 = false;
  }
  刷新设置详情();
};
window.立即更新 = async function() {
  if (!更新检查结果 || !更新检查结果.可更新) return;
  const ok = await 询问确认('确认更新', `将从 GitHub 拉取 v${更新检查结果.最新版本}（落后 ${更新检查结果.落后提交数} 个提交）并自动重启服务，期间页面会短暂无法访问。数据已自动备份。`);
  if (!ok) return;
  const 旧提交 = (当前版本信息 && 当前版本信息.提交) || '';
  更新执行中 = true; 更新日志缓存 = ['⏳ 正在拉取更新…'];
  刷新设置详情();
  const r = await api('/api/update/apply', { method: 'POST', timeout: 0 });
  if (r.错误) {
    更新执行中 = false; 更新日志缓存 = r.日志 || [];
    提示('更新失败：' + r.错误);
    刷新设置详情();
    return;
  }
  更新日志缓存 = r.日志 || [];
  刷新设置详情();
  await 等服务重启(旧提交);
};
window.强制同步 = async function() {
  if (!更新检查结果 || !更新检查结果.可强制同步) return;
  const ok = await 询问确认('确认强制同步', `将丢弃本地 ${更新检查结果.领先提交数} 个未推送的提交，强制对齐到远程最新版 v${更新检查结果.最新版本}。期间服务会重启，数据已自动备份。`);
  if (!ok) return;
  const 旧提交 = (当前版本信息 && 当前版本信息.提交) || '';
  更新执行中 = true; 更新日志缓存 = ['⏳ 正在强制同步…'];
  刷新设置详情();
  const r = await api('/api/update/force-sync', { method: 'POST', timeout: 0 });
  if (r.错误) {
    更新执行中 = false; 更新日志缓存 = r.日志 || [];
    提示('强制同步失败：' + r.错误);
    刷新设置详情();
    return;
  }
  更新日志缓存 = r.日志 || [];
  刷新设置详情();
  await 等服务重启(旧提交);
};
// 更新日志：弹模态框看，日志长了在框内滚动，不把设置页撑长
window.看更新日志 = async function() {
  if (!版本日志缓存) {
    打开模态(`<h2>更新日志</h2>
      <p style="color:var(--次文字);font-size:13px">正在读取…</p>`);
    版本日志缓存 = await api('/api/update/changelog').catch(() => []);
  }
  const 段落 = 版本日志缓存 || [];
  const 正文 = 段落.length
    ? 段落.map(段 => `<div class="日志段">
        <div class="日志段头"><b>${转义(段.版本)}</b>${段.日期 ? `<span>${转义(段.日期)}</span>` : ''}</div>
        <ul>${(段.条目 || []).map(条 => `<li>${转义(条)}</li>`).join('') || '<li style="color:var(--次文字)">（本版本无条目）</li>'}</ul>
      </div>`).join('')
    : '<div style="color:var(--次文字);padding:8px 0">暂无更新日志</div>';
  打开模态(`<h2>更新日志</h2>
    <div class="日志滚动区">${正文}</div>
    <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px">
      <button class="btn" onclick="关闭模态()">关闭</button>
    </div>`);
};
// 更新/回滚成功后轮询 /api/version，等新进程真的起来了（提交号变化）再刷新页面。
// 重启期间连不上是预期行为，不弹错误提示。
async function 等服务重启(旧提交) {
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 1000));
    try {
      const v = await api('/api/version');
      if (v.提交 && v.提交 !== 旧提交) {
        更新执行中 = false;
        提示('更新完成，正在刷新');
        location.reload();
        return;
      }
    } catch (e) { /* 重启中连不上是正常的，继续等 */ }
  }
  更新执行中 = false;
  提示('服务重启超时，请手动刷新页面或检查服务端窗口');
  刷新设置详情();
}
let 外设草稿 = null;
let 外设快照 = null;
let 外设预览设备 = 'phone';
let 外设meta = { hasBg: false, mobileHasBg: false, logoHasBg: false, appHasBg: false, kind: 'image', mobileKind: 'image', appKind: 'image' };
let 外设图版本 = Date.now();
let 全站背景已探测 = false;

function 默认外观配置() {
  return 创建默认外观配置(typeof 主题 === 'string' && 主题 ? 主题 : '跟随系统');
}

function 深拷贝外观(obj) {
  return JSON.parse(JSON.stringify(obj || {}));
}

function 读外观配置() {
  const saved = (typeof 全局 !== 'undefined' && 全局 && 全局.settings && 全局.settings.外观 && typeof 全局.settings.外观 === 'object')
    ? 全局.settings.外观 : {};
  return Object.assign(默认外观配置(), 深拷贝外观(saved));
}

function 同步全站背景DOM() {
  if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return;
  const 有 = Boolean(外设meta && 外设meta.appHasBg);
  document.body.classList.toggle('有全站背景', 有);
  let 层 = document.getElementById('全站背景层');
  if (!有) {
    if (层) 层.style.display = 'none';
    return;
  }
  if (!层) {
    层 = document.createElement('div');
    层.id = '全站背景层';
    层.className = '全站背景层';
    层.setAttribute('aria-hidden', 'true');
    层.innerHTML = '<img alt="">';
    document.body.insertBefore(层, document.body.firstChild);
  }
  层.style.display = '';
  const img = 层.querySelector('img');
  const url = `/api/login-bg?target=app&t=${外设图版本}`;
  if (img && img.getAttribute('src') !== url) {
    img.classList.remove('就绪');
    img.onload = () => img.classList.add('就绪');
    img.src = url;
    if (img.complete) img.classList.add('就绪');
  }
}

function 分析图片亮度(file) {
  return new Promise(resolve => {
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 24; c.height = 24;
          const g = c.getContext('2d');
          g.drawImage(img, 0, 0, 24, 24);
          const d = g.getImageData(0, 0, 24, 24).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          resolve(Math.round(sum / (d.length / 4)));
        } catch (e) { resolve(null); }
        finally { URL.revokeObjectURL(url); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    } catch (e) { resolve(null); }
  });
}

function 应用全局外观(cfg) {
  const c = Object.assign(默认外观配置(), cfg || 读外观配置());
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  if (root && root.style && typeof root.style.setProperty === 'function') {
    const 亮度 = c.appBrightness != null && !Number.isNaN(Number(c.appBrightness)) ? Number(c.appBrightness) : 100;
    const 模糊 = c.appBlur != null && !Number.isNaN(Number(c.appBlur)) ? Number(c.appBlur) : 0;
    const 透明 = c.appGlass != null && !Number.isNaN(Number(c.appGlass)) ? Number(c.appGlass) : 72;
    const 焦点映射 = { top: '50% 15%', center: '50% 50%', bottom: '50% 85%' };
    root.style.setProperty('--app-radius', `${c.cardRadius ?? 12}px`);
    root.style.setProperty('--app-bg-brightness', (Math.max(0, 亮度) / 100).toFixed(2));
    root.style.setProperty('--app-bg-blur', `${Math.max(0, 模糊)}px`);
    root.style.setProperty('--app-bg-pos', 焦点映射[c.appBgPos] || '50% 50%');
    root.style.setProperty('--app-glass', String(Math.max(0, Math.min(100, 透明))));
    root.style.zoom = ((Number(c.fontScale) || 100) / 100).toFixed(2);
    if (typeof root.setAttribute === 'function') {
      root.setAttribute('data-text-mode', c.appTextMode || 'auto');
    }
  }
  if (typeof document !== 'undefined' && document.body && document.body.classList) {
    const 玻璃 = c.appGlass != null && !Number.isNaN(Number(c.appGlass)) ? Number(c.appGlass) : 72;
    document.body.classList.toggle('compact', Boolean(c.compact));
    document.body.classList.toggle('still', Boolean(c.reduceMotion));
    document.body.classList.toggle('全透无磨砂', 玻璃 <= 0);
    同步全站背景DOM();
    if (!全站背景已探测 && typeof fetch === 'function') {
      全站背景已探测 = true;
      fetch('/api/login-bg/meta').then(r => r.json()).then(m => {
        if (m && typeof m === 'object') {
          外设meta = Object.assign({}, 外设meta, m);
          同步全站背景DOM();
        }
      }).catch(() => {});
    }
  }
}

function 外设是否未保存() {
  if (!外设草稿 || !外设快照) return false;
  return JSON.stringify(外设草稿) !== JSON.stringify(外设快照);
}

function 外设键已改(键) {
  if (!键 || !外设草稿 || !外设快照) return false;
  return JSON.stringify(外设草稿[键]) !== JSON.stringify(外设快照[键]);
}

function 更新外设状态条() {
  const el = document.getElementById('外设状态条');
  if (el) {
    const 脏 = 外设是否未保存();
    el.textContent = 脏 ? '有未保存的更改' : '已同步';
    el.classList.toggle('脏', 脏);
  }
  if (typeof document.querySelectorAll === 'function') {
    document.querySelectorAll('[data-dirty-key]').forEach(dot => {
      dot.hidden = !外设键已改(dot.getAttribute('data-dirty-key'));
    });
  }
}

function 应用预览自定义CSS(cssText) {
  let styleEl = document.getElementById('外设预览自定义CSS');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = '外设预览自定义CSS';
    document.head.appendChild(styleEl);
  }
  const clean = String(cssText || '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  if (!clean) { styleEl.textContent = ''; return; }
  styleEl.textContent = clean.replace(/([^{}]+)\{([^}]*)\}/g, (_, sel, body) => {
    const scoped = sel.split(',').map(s => {
      const t = s.trim().replace(/^body(\.有背景)?\s*/i, '');
      if (!t || t.startsWith('@')) return t;
      return `#外设预览舞台 ${t}, #外设预览舞台_大 ${t}`;
    }).filter(Boolean).join(', ');
    const impBody = body.replace(/([^;{}\s][^;{}]*?)(!important)?\s*(;|$)/g, (m, prop, imp, end) => {
      const p = prop.trim();
      if (!p || p.includes('{')) return m;
      return `${p} !important${end || ';'}`;
    });
    return `${scoped} { ${impBody} }`;
  });
}

function 渲染预览舞台到(后缀) {
  const shell = document.getElementById('外设预览壳' + 后缀);
  const stage = document.getElementById('外设预览舞台' + 后缀);
  if (!shell || !stage || !外设草稿) return;
  const c = 外设草稿;
  const 是电脑 = 外设预览设备 === 'desktop';
  shell.className = '外设预览壳' + (是电脑 ? ' 电脑' : '');
  stage.className = '外设预览舞台' + (是电脑 ? ' 电脑' : '') + (c.bgFit === 'fit' ? ' 完整图' : '');

  const 基准宽 = 是电脑 ? 1280 : 390;
  const 壳宽 = shell.clientWidth || (是电脑 ? 450 : 292);
  stage.style.transform = `scale(${壳宽 / 基准宽})`;

  const 有底图 = 是电脑 ? 外设meta.hasBg : (外设meta.mobileHasBg || 外设meta.hasBg);
  const 底图地址 = 有底图
    ? `/api/login-bg?${(!是电脑 && 外设meta.mobileHasBg) ? 'target=mobile&' : ''}t=${外设图版本}`
    : '';
  const imgMain = document.getElementById('外设预览底图' + 后缀);
  const imgBlur = document.getElementById('外设预览底模糊' + 后缀);
  if (imgMain && imgBlur) {
    if (底图地址) {
      if (imgMain.getAttribute('src') !== 底图地址) imgMain.src = 底图地址;
      if (imgBlur.getAttribute('src') !== 底图地址) imgBlur.src = 底图地址;
      imgMain.style.display = 'block';
      const bgPx = Math.max(0, Number(c.bgBlur) || 0);
      imgMain.style.filter = bgPx > 0 ? `blur(${bgPx}px)` : '';
      imgMain.style.transform = bgPx > 0 ? 'scale(1.06)' : '';
    } else {
      imgMain.style.display = 'none';
      imgBlur.style.display = 'none';
    }
  }

  const mask = document.getElementById('外设预览遮罩' + 后缀);
  if (mask) mask.style.background = `rgba(10, 12, 14, ${(Number(c.overlay) || 0) / 100})`;

  const tc = c.textColor || '#ffffff';
  const tw = c.textWeight || '500';
  const ts = Number(c.textStroke) || 0;
  const tsc = c.textStrokeColor || '#000000';
  const tsh = Number(c.textShadow) || 0;
  const textShadowCss = tsh > 0 ? `0 2px ${tsh}px rgba(0,0,0,0.65)` : 'none';
  const textStrokeCss = ts > 0 ? `${ts}px ${tsc}` : '0';

  const titleBox = document.getElementById('外设预览标题区' + 后缀);
  if (titleBox) {
    titleBox.style.top = `${c.titleY}%`;
    titleBox.style.color = tc;
    titleBox.style.fontWeight = tw;
    titleBox.style.textShadow = textShadowCss;
    titleBox.style.webkitTextStroke = textStrokeCss;
  }

  const logoWrap = document.getElementById('外设预览Logo盒' + 后缀);
  const logoTintBox = document.getElementById('外设预览Logo着色' + 后缀);
  const logoImg = document.getElementById('外设预览Logo' + 后缀);
  if (logoWrap && logoTintBox && logoImg) {
    logoWrap.style.display = 外设meta.logoHasBg ? 'inline-flex' : 'none';
    const scale = (Number(c.logoSize) || 100) / 100;
    logoWrap.style.transform = `scale(${scale})`;
    logoWrap.style.transformOrigin = 'center center';
    logoWrap.style.filter = 'none';
    const tint = String(c.logoTint || '').trim();
    if (tint && 外设meta.logoHasBg) {
      const src = logoImg.getAttribute('src') || '';
      logoTintBox.style.backgroundColor = tint;
      logoTintBox.style.webkitMask = `url("${src}") center / contain no-repeat`;
      logoTintBox.style.mask = `url("${src}") center / contain no-repeat`;
      logoImg.style.opacity = '0';
    } else {
      logoTintBox.style.backgroundColor = 'transparent';
      logoTintBox.style.webkitMask = 'none';
      logoTintBox.style.mask = 'none';
      logoImg.style.opacity = '1';
    }
  }

  const textLayer = document.getElementById('外设预览文字层' + 后缀);
  if (textLayer) {
    const list = Array.isArray(c.texts) ? c.texts : [];
    textLayer.innerHTML = list.filter(t => t && String(t.text || '').trim()).map(t => {
      const tr = ((Number(t.tracking) || 0) / 100).toFixed(2) + 'em';
      const itemColor = t.color || tc;
      const sty = `left:${Number(t.x ?? 50)}%;top:${Number(t.y ?? 34)}%;font-size:${Number(t.size) || 13}px;letter-spacing:${tr};color:${itemColor};font-weight:${tw};text-shadow:${textShadowCss};-webkit-text-stroke:${textStrokeCss};`;
      const cls = t.line ? '外设预览文项 双线英 带双线' : '外设预览文项 双线副';
      return t.line
        ? `<div class="${cls}" style="${sty}"><i></i><em style="padding-left:${tr}">${转义(t.text)}</em><i></i></div>`
        : `<div class="${cls}" style="${sty}"><em style="padding-left:${tr}">${转义(t.text)}</em></div>`;
    }).join('');
  }

function 计算节气(d) {
  const names = ['小寒','大寒','立春','雨水','惊蛰','春分','清明','谷雨','立夏','小满','芒种','夏至','小暑','大暑','立秋','处暑','白露','秋分','寒露','霜降','立冬','小雪','大雪','冬至'];
  const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
  const c = [5.4055,20.12,3.87,18.73,5.63,20.646,4.81,20.1,5.52,21.04,5.678,21.37,7.108,22.83,7.5,23.13,7.646,23.042,8.318,23.438,7.438,22.36,7.18,21.94];
  const idx1 = m * 2, idx2 = m * 2 + 1;
  const d1 = Math.floor((y % 100) * 0.2422 + c[idx1]) - Math.floor((y % 100 - 1) / 4);
  const d2 = Math.floor((y % 100) * 0.2422 + c[idx2]) - Math.floor((y % 100 - 1) / 4);
  if (day === d1) return names[idx1];
  if (day === d2) return names[idx2];
  return '';
}
if (typeof window !== 'undefined') window.计算节气 = 计算节气;

function 生成表盘SVG(d) {
  const hr = (d.getHours() % 12) * 30 + d.getMinutes() * 0.5;
  const mn = d.getMinutes() * 6 + d.getSeconds() * 0.1;
  const sc = d.getSeconds() * 6;
  const ticks = Array.from({ length: 12 }, (_, i) => {
    const a = i * 30;
    const isQ = i % 3 === 0;
    return `<line x1="50" y1="${isQ ? 6 : 8}" x2="50" y2="${isQ ? 13 : 11}" stroke="currentColor" stroke-width="${isQ ? 1.8 : 1}" stroke-opacity="${isQ ? .85 : .45}" transform="rotate(${a} 50 50)"/>`;
  }).join('');
  return `<svg width="92" height="92" viewBox="0 0 100 100" style="display:block;overflow:visible">
    <circle cx="50" cy="50" r="46" fill="rgba(18,20,24,0.26)" stroke="currentColor" stroke-width="1.2" stroke-opacity=".42"/>
    ${ticks}
    <line x1="50" y1="50" x2="50" y2="26" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" transform="rotate(${hr} 50 50)"/>
    <line x1="50" y1="50" x2="50" y2="17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" transform="rotate(${mn} 50 50)"/>
    <line x1="50" y1="56" x2="50" y2="14" stroke="currentColor" stroke-width="0.9" stroke-opacity=".75" stroke-linecap="round" transform="rotate(${sc} 50 50)"/>
    <circle cx="50" cy="50" r="2.6" fill="currentColor"/>
  </svg>`;
}

  const widgetLayer = document.getElementById('外设预览控件层' + 后缀);
  if (widgetLayer) {
    const ws = (c.widgets && typeof c.widgets === 'object') ? c.widgets : {};
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const hm = `${hh}:${mm}`;
    const week = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][now.getDay()];
    const dateStr = `${now.getMonth() + 1}月${now.getDate()}日 · ${week}`;
    let lunarStr = '';
    try {
      const opt = (ws.lunar && ws.lunar.mode === 'date') ? { day: 'numeric' } : { month: 'long', day: 'numeric' };
      lunarStr = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', opt).format(now);
    } catch (e) {}
    const jq = (ws.lunar && ws.lunar.solarTerm !== false) ? 计算节气(now) : '';
    const htmls = [];
    if (ws.clock && ws.clock.on) {
      const v = ws.clock;
      const st = v.style || 'dial';
      const sty = `left:${Number(v.x ?? 50)}%;top:${Number(v.y ?? 14)}%;transform:translate(-50%,-50%) scale(${(Number(v.size)||100)/100});color:${v.color || '#ffffff'};text-shadow:0 2px 10px rgba(0,0,0,0.55);`;
      if (st === 'dial') {
        htmls.push(`<div class="外设预览控件 控件-clock 样式-dial 登录控件 登录控件-clock" style="${sty}">${生成表盘SVG(now)}</div>`);
      } else if (st === 'flip') {
        htmls.push(`<div class="外设预览控件 控件-clock 样式-flip 登录控件 登录控件-clock" style="${sty}"><div class="翻页盒"><div class="翻页卡">${hh}</div><span style="opacity:.7;font-size:24px">:</span><div class="翻页卡">${mm}</div></div><div class="期">${dateStr}</div></div>`);
      } else if (st === 'pill') {
        htmls.push(`<div class="外设预览控件 控件-clock 样式-pill 登录控件 登录控件-clock" style="${sty}"><span style="width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.85"></span><span class="时">${hm}</span><span class="期">${now.getMonth() + 1}/${now.getDate()} ${week.replace('星期','周')}</span></div>`);
      } else {
        htmls.push(`<div class="外设预览控件 控件-clock 样式-editorial 登录控件 登录控件-clock" style="${sty}"><div class="时">${hm}</div><div class="期">${now.getMonth() + 1}月${now.getDate()}日<br>${week}</div></div>`);
      }
    }
    if (ws.lunar && ws.lunar.mode && ws.lunar.mode !== 'hide') {
      const v = ws.lunar;
      const sty = `left:${Number(v.x ?? 50)}%;top:${Number(v.y ?? 26)}%;transform:translate(-50%,-50%) scale(${(Number(v.size)||100)/100});color:${v.color || '#ffffff'};text-shadow:0 2px 10px rgba(0,0,0,0.55);`;
      const txt = (v.mode === 'date' ? lunarStr : `农历 ${lunarStr}`) + (jq ? ` · ${jq}` : '');
      htmls.push(`<div class="外设预览控件 控件-lunar 登录控件 登录控件-lunar" style="${sty}">${txt}</div>`);
    }
    const divs = Array.isArray(c.dividers) ? c.dividers : [];
    divs.forEach((d, idx) => {
      if (!d) return;
      const op = ((Number(d.opacity ?? 45)) / 100).toFixed(2);
      const col = d.color || '#ffffff';
      const st = d.style || 'solid';
      const sc = (Number(d.size) || 100) / 100;
      const base = `left:${Number(d.x ?? 50)}%;top:${Number(d.y ?? 45)}%;color:${col};opacity:${op};`;
      if (st === 'fade') {
        htmls.push(`<div class="外设预览控件 控件-divider 登录控件 登录控件-divider-${idx}" style="${base}transform:translate(-50%,-50%) scaleX(${sc});width:240px;height:1px;border:0;background:linear-gradient(90deg,transparent,currentColor,transparent);"></div>`);
      } else if (st === 'dotend') {
        htmls.push(`<div class="外设预览控件 控件-divider 登录控件 登录控件-divider-${idx}" style="${base}transform:translate(-50%,-50%) scaleX(${sc});width:240px;height:5px;border:0;display:flex;align-items:center;"><i style="width:4px;height:4px;border-radius:50%;background:currentColor"></i><span style="flex:1;height:1px;background:currentColor"></span><i style="width:4px;height:4px;border-radius:50%;background:currentColor"></i></div>`);
      } else if (st === 'vline' || st === 'vdouble') {
        const bw = st === 'vdouble' ? '3px double' : '1px solid';
        htmls.push(`<div class="外设预览控件 控件-divider 登录控件 登录控件-divider-${idx}" style="${base}transform:translate(-50%,-50%) scaleY(${sc});width:0;height:80px;border:0;border-left:${bw} currentColor;"></div>`);
      } else {
        const bw = st === 'double' ? '3px double' : `1px ${st}`;
        htmls.push(`<div class="外设预览控件 控件-divider 登录控件 登录控件-divider-${idx}" style="${base}transform:translate(-50%,-50%) scaleX(${sc});width:240px;height:0;border:0;border-top:${bw} currentColor;"></div>`);
      }
    });
    widgetLayer.innerHTML = htmls.join('');
  }

  const formBox = document.getElementById('外设预览表单' + 后缀);
  if (formBox) {
    formBox.style.top = `${c.formY}%`;
    formBox.className = `外设预览表单 登录卡 样式-${c.formStyle || 'glass'}`;
    stage.style.setProperty('--preview-blur', `${Number(c.blur) || 0}px`);
    stage.style.setProperty('--preview-form-w', `${Number(c.formWidth) || 320}px`);
    stage.style.setProperty('--preview-ir', `${Number(c.inputRadius ?? 23)}px`);
    formBox.style.color = c.formStyle === 'solid' ? '#1f2329' : tc;
    formBox.style.fontWeight = tw;
    formBox.style.textShadow = c.formStyle === 'solid' ? 'none' : textShadowCss;
    const btnEl = formBox.querySelector('.外设预览假钮');
    if (btnEl) btnEl.textContent = String(c.btnText || '登 录').trim() || '登 录';
  }

  const foot = document.getElementById('外设预览备案' + 后缀);
  if (foot) {
    foot.style.display = 'block';
    foot.style.color = tc;
    foot.style.textShadow = textShadowCss;
  }
}

function 更新外设预览() {
  if (外设草稿) 应用预览自定义CSS(外设草稿.customCss);
  渲染预览舞台到('');
  渲染预览舞台到('_大');
  const tip = document.getElementById('外设预览尺寸提示');
  if (tip) tip.textContent = 外设预览设备 === 'desktop' ? '16:10 桌面视图' : '9:16 手机视图';
  更新外设状态条();
}

function 外设调色(键, 值) {
  if (!外设草稿) return;
  外设草稿[键] = 值;
  更新外设预览();
}

function 外设清除Logo色() {
  if (!外设草稿) return;
  外设草稿.logoTint = '';
  const inp = document.getElementById('外设Logo取色');
  if (inp) inp.value = '#f6d594';
  更新外设预览();
}

function 外设放大预览() {
  if (document.getElementById('外设放大遮罩')) return;
  const c = 外设草稿 || 默认外观配置();
  const logoSrc = 外设meta.logoHasBg ? `/api/login-bg?target=logo&t=${外设图版本}` : 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="44"><text x="90" y="31" text-anchor="middle" fill="#ffffff" font-size="28" font-family="serif" letter-spacing="4">租房管家</text></svg>');
  const wrap = document.createElement('div');
  wrap.id = '外设放大遮罩';
  wrap.className = '外设放大遮罩';
  wrap.onclick = e => { if (e.target === wrap) 关闭外设放大预览(); };
  wrap.innerHTML = `
    <div class="外设放大顶栏">
      <div class="外设分段">
        <button type="button" class="外设分段钮 ${外设预览设备 === 'phone' ? '选中' : ''}" onclick="外设切预览('phone', true)">手机 9:16</button>
        <button type="button" class="外设分段钮 ${外设预览设备 === 'desktop' ? '选中' : ''}" onclick="外设切预览('desktop', true)">电脑 16:10</button>
      </div>
      <button type="button" class="btn 次" onclick="关闭外设放大预览()">关闭预览</button>
    </div>
    <div class="外设放大舞台盒">
      <div class="外设预览壳" id="外设预览壳_大">
        <div class="外设预览舞台" id="外设预览舞台_大">
          <img class="外设预览底模糊" id="外设预览底模糊_大" alt="">
          <img class="外设预览底图 背景主层" id="外设预览底图_大" alt="">
          <div class="外设预览遮罩 背景遮罩" id="外设预览遮罩_大"></div>
          <div class="外设预览标题区 双线头部" id="外设预览标题区_大">
            <div class="Logo滤镜盒" id="外设预览Logo盒_大"><div class="Logo着色层" id="外设预览Logo着色_大"><img class="外设预览Logo" id="外设预览Logo_大" src="${logoSrc}" alt="Logo"></div></div>
          </div>
          <div class="外设预览文字层" id="外设预览文字层_大"></div>
          <div class="外设预览控件层" id="外设预览控件层_大"></div>
          <div class="外设预览表单 登录卡" id="外设预览表单_大">
            <div class="外设预览假框">账号 / Account</div>
            <div class="外设预览假框">密码 / Password</div>
            <div class="外设预览假钮 登录钮">登 录</div>
          </div>
          <div class="外设预览备案 备案底栏" id="外设预览备案_大">备案号示例 · 租房管家</div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  更新外设预览();
}

function 关闭外设放大预览() {
  const el = document.getElementById('外设放大遮罩');
  if (el) el.remove();
}

function 外设选(键, 值, 按钮El) {
  if (!外设草稿) return;
  外设草稿[键] = 值;
  if (键 === 'theme') 切换主题(值);
  if (['appTextMode', 'appBgPos'].includes(键)) 应用全局外观(外设草稿);
  if (按钮El && 按钮El.parentElement) {
    Array.from(按钮El.parentElement.children).forEach(el => el.classList.remove('选中'));
    按钮El.classList.add('选中');
    更新外设预览();
    return;
  }
  刷新设置详情();
}

function 外设滑(键, 值, 来源) {
  if (!外设草稿) return;
  const num = Number(值);
  if (Number.isNaN(num)) return;
  外设草稿[键] = num;
  const rng = document.getElementById(`外设滑_${键}`);
  const inp = document.getElementById(`外设数_${键}`);
  if (来源 !== 'range' && rng) rng.value = num;
  if (来源 !== 'num' && inp) inp.value = num;
  if (['cardRadius', 'fontScale', 'appBrightness', 'appBlur', 'appGlass'].includes(键)) 应用全局外观(外设草稿);
  更新外设预览();
}

function 外设开(键, checked) {
  if (!外设草稿) return;
  外设草稿[键] = Boolean(checked);
  if (['compact', 'reduceMotion'].includes(键)) 应用全局外观(外设草稿);
  更新外设预览();
}

function 外设字(键, 值) {
  if (!外设草稿) return;
  外设草稿[键] = String(值 || '');
  更新外设预览();
}

window.套用外观预设 = function(方案) {
  if (!外设草稿) return;
  const 预设表 = {
    glass: { appGlass: 65, appBlur: 8, appBrightness: 95, cardRadius: 14 },
    paper: { appGlass: 88, appBlur: 18, appBrightness: 100, cardRadius: 12 },
    solid: { appGlass: 100, appBlur: 0, appBrightness: 100, cardRadius: 10 },
  };
  const p = 预设表[方案];
  if (!p) return;
  Object.assign(外设草稿, p);
  应用全局外观(外设草稿);
  for (const [k, v] of Object.entries(p)) {
    const r = document.getElementById('外设滑_' + k);
    const n = document.getElementById('外设数_' + k);
    const d = document.querySelector(`[data-dirty-key="${k}"]`);
    if (r) r.value = String(v);
    if (n) n.value = String(v);
    if (d) d.hidden = !外设键已改(k);
  }
  document.querySelectorAll('[data-外观预设]').forEach(btn => {
    btn.classList.toggle('选中', btn.dataset.外观预设 === 方案);
  });
  更新外设状态条();
};
function 当前风格预设名(c) {
  if (Number(c.appGlass) === 100 && Number(c.appBlur) === 0) return 'solid';
  if (Number(c.appGlass) <= 70 && Number(c.appBlur) <= 10) return 'glass';
  if (Number(c.appGlass) >= 82 && Number(c.appBlur) >= 14) return 'paper';
  return '';
}
function 外设切预览(设备, 保持放大) {
  外设预览设备 = 设备 === 'desktop' ? 'desktop' : 'phone';
  const btnP = document.getElementById('外设切手机钮');
  const btnD = document.getElementById('外设切电脑钮');
  if (btnP) btnP.classList.toggle('选中', 外设预览设备 === 'phone');
  if (btnD) btnD.classList.toggle('选中', 外设预览设备 === 'desktop');
  if (保持放大) {
    关闭外设放大预览();
    外设放大预览();
  } else {
    更新外设预览();
  }
}

function 外设撤销() {
  if (!外设快照) return;
  外设草稿 = 深拷贝外观(外设快照);
  if (外设草稿.theme && 外设草稿.theme !== 主题) 切换主题(外设草稿.theme);
  应用全局外观(外设草稿);
  更新外设状态条();
  刷新设置详情();
  提示('已撤销未保存的更改');
}

// 切出「个性设置」页面时若仍有未保存更改，静默回滚到已保存的外观快照，保证「保存后才真正生效」
window.离开个性设置还原未保存 = function() {
  if (!外设草稿 || !外设快照) return;
  if (外设是否未保存()) {
    外设草稿 = 深拷贝外观(外设快照);
    if (外设草稿.theme && 外设草稿.theme !== 主题) 切换主题(外设草稿.theme);
    应用全局外观(外设草稿);
  }
  外设草稿 = null;
  外设快照 = null;
};

function 外设重置分组(分组 = 'all') {
  const 默认 = 默认外观配置();
  if (!外设草稿) 外设草稿 = 深拷贝外观(默认);
  const 键表 = 获取外观分组键(分组);
  键表.forEach(k => {
    if (!(k in 默认)) return;
    const v = 默认[k];
    外设草稿[k] = (v && typeof v === 'object') ? 深拷贝外观(v) : v;
  });
  if (分组 !== 'login') 应用全局外观(外设草稿);
  更新外设状态条();
  刷新设置详情();
  const 名称 = 分组 === 'app' ? '工作台外观' : 分组 === 'login' ? '登录页设置' : '默认外观';
  提示(`已重置${名称}预览，请点击“保存设置”生效`);
}

async function 外设保存() {
  if (!外设草稿) return;
  const 新设置 = await api('/api/settings', { method: 'POST', body: { 外观: 外设草稿 } });
  if (新设置 && 新设置.错误) { 提示(新设置.错误); return; }
  if (typeof 全局 === 'object' && 全局) 全局.settings = 新设置;
  if (外设草稿.theme && 外设草稿.theme !== 主题) 切换主题(外设草稿.theme);
  应用全局外观(外设草稿);
  外设快照 = 深拷贝外观(外设草稿);
  更新外设状态条();
  提示('外观与登录页设置已保存');
}

function 外设磁贴HTML(标题, target, has, kind, cls) {
  const url = `/api/login-bg?target=${target}&t=${外设图版本}`;
  const 预览内容 = !has
    ? `<span class="外设磁贴空">未上传，点击上传</span>`
    : (kind === 'video'
      ? `<video src="${url}" muted loop autoplay playsinline></video>`
      : `<img src="${url}" alt="${标题}">`);
  return `
    <div class="外设磁贴">
      <div class="外设磁贴框 ${cls || ''}" onclick="${has ? `放大预览登录背景('${kind || 'image'}','${target}')` : `document.getElementById('外设传_${target}').click()`}">
        ${预览内容}
      </div>
      <div class="外设磁贴脚">
        <span class="外设磁贴名">${标题}</span>
        <div class="外设磁贴钮组">
          <input type="file" id="外设传_${target}" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" style="display:none" onchange="上传登录背景(this,'${target}')">
          <button type="button" class="外设小钮" onclick="document.getElementById('外设传_${target}').click()">${has ? '更换' : '上传'}</button>
          ${has ? `<button type="button" class="外设小钮 危" onclick="恢复默认登录背景('${target}')">清除</button>` : ''}
        </div>
      </div>
    </div>`;
}

function 外设分段HTML(键, 选项列表, 当前值) {
  return `<div class="外设分段">${选项列表.map(([v, t]) =>
    `<button type="button" class="外设分段钮 ${当前值 === v ? '选中' : ''}" onclick="外设选('${键}','${v}',this)">${t}</button>`
  ).join('')}</div>`;
}

function 归一化外设页签(键) {
  const 映射 = { look: 'app', bg: 'login-bg', logo: 'login-bg', form: 'login-ui', widget: 'login-adv', adv: 'login-adv' };
  const 目标 = 映射[键] || 键;
  return ['app', 'login-bg', 'login-ui', 'login-adv'].includes(目标) ? 目标 : 'app';
}
let 外设当前标签 = 归一化外设页签(读状态('外设当前标签', 'app'));
const 外设标签列表 = [
  ['app', '工作台主题'],
  ['login-bg', '登录页背景与品牌'],
  ['login-ui', '登录表单与挂件'],
  ['login-adv', '装饰与自定义 CSS'],
];

function 外设微调同步(el, val) {
  const row = el && el.parentElement;
  if (!row) return;
  row.querySelectorAll('input').forEach(inp => { if (inp !== el && inp.value !== String(val)) inp.value = val; });
}

function 外设微调HTML(label, min, max, val, unit, onfn) {
  return `<label class="外设文项"><span>${label}</span><input type="range" min="${min}" max="${max}" step="1" value="${val}" oninput="${onfn}"><input class="外设数字框" type="number" min="${min}" max="${max}" step="1" value="${val}" oninput="${onfn}"><span class="外设单位">${unit}</span></label>`;
}

function 外设件改(k, 键, 值, el) {
  if (!外设草稿) return;
  if (!外设草稿.widgets || typeof 外设草稿.widgets !== 'object') {
    外设草稿.widgets = 深拷贝外观(默认外观配置().widgets);
  }
  const item = 外设草稿.widgets[k] || (外设草稿.widgets[k] = {});
  if (['on', 'solarTerm'].includes(键)) {
    item[键] = Boolean(值);
    if (键 === 'on') {
      const body = document.getElementById(`外设件体_${k}`);
      if (body) body.hidden = !item.on;
    }
  } else if (['color', 'custom', 'style', 'mode'].includes(键)) {
    item[键] = String(值);
    if (el && el.parentElement && ['style', 'mode'].includes(键)) {
      Array.from(el.parentElement.children).forEach(b => b.classList.remove('选中'));
      el.classList.add('选中');
    }
    if (键 === 'mode') {
      const body = document.getElementById(`外设件体_${k}`);
      if (body) body.hidden = 值 === 'hide';
    }
  } else {
    const num = Number(值);
    if (Number.isNaN(num)) return;
    item[键] = num;
    外设微调同步(el, num);
  }
  更新外设预览();
}

function 外设线HTML(list) {
  const 线型表 = [
    ['solid', '实线'], ['double', '双线'], ['dashed', '虚线'], ['dotted', '点线'],
    ['fade', '渐隐线'], ['dotend', '端圆点'], ['vline', '竖直线'], ['vdouble', '双竖线']
  ];
  return (Array.isArray(list) ? list : []).map((d, i) => `
    <div class="外设文卡">
      <div class="外设文头" style="justify-content:space-between">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <input type="color" class="外设取色" value="${d.color || '#ffffff'}" oninput="外设线改(${i},'color',this.value)" title="细线颜色">
          <div class="外设分段">${线型表.map(([v, t]) =>
            `<button type="button" class="外设分段钮 ${(d.style || 'solid') === v ? '选中' : ''}" onclick="外设线改(${i},'style','${v}',this)">${t}</button>`
          ).join('')}</div>
        </div>
        <button type="button" class="外设小钮 危" onclick="外设线删(${i})">删除</button>
      </div>
      <div class="外设文格">
        ${外设微调HTML('透明', 0, 100, d.opacity ?? 45, '%', `外设线改(${i},'opacity',this.value,this)`)}
        ${外设微调HTML('长度', 1, 500, d.size ?? 100, '%', `外设线改(${i},'size',this.value,this)`)}
        ${外设微调HTML('上下', 0, 100, d.y ?? 45, '%', `外设线改(${i},'y',this.value,this)`)}
        ${外设微调HTML('左右', 0, 100, d.x ?? 50, '%', `外设线改(${i},'x',this.value,this)`)}
      </div>
    </div>`).join('');
}

function 刷新装饰线列表() {
  const box = document.getElementById('外设装饰线列表');
  if (box && 外设草稿) box.innerHTML = 外设线HTML(外设草稿.dividers);
  更新外设预览();
}

function 外设线改(i, 键, 值, el) {
  if (!外设草稿 || !Array.isArray(外设草稿.dividers) || !外设草稿.dividers[i]) return;
  const item = 外设草稿.dividers[i];
  if (['color', 'style'].includes(键)) {
    item[键] = String(值);
    if (键 === 'style' && el && el.parentElement) {
      Array.from(el.parentElement.children).forEach(b => b.classList.remove('选中'));
      el.classList.add('选中');
    }
  } else {
    const num = Number(值);
    if (Number.isNaN(num)) return;
    item[键] = num;
    外设微调同步(el, num);
  }
  更新外设预览();
}

function 外设线增() {
  if (!外设草稿) return;
  if (!Array.isArray(外设草稿.dividers)) 外设草稿.dividers = [];
  const last = 外设草稿.dividers[外设草稿.dividers.length - 1] || { style: 'solid', opacity: 45, color: '#ffffff', y: 45, x: 50, size: 100 };
  外设草稿.dividers.push({
    style: last.style || 'solid',
    opacity: Number(last.opacity ?? 45),
    color: last.color || '#ffffff',
    y: Math.min(88, (Number(last.y) || 45) + 8),
    x: Number(last.x ?? 50),
    size: Number(last.size || 100)
  });
  刷新装饰线列表();
}

function 外设线删(i) {
  if (!外设草稿 || !Array.isArray(外设草稿.dividers)) return;
  外设草稿.dividers.splice(i, 1);
  刷新装饰线列表();
}

const 外设滑块推荐 = 获取外观推荐提示表();

function 外设滑块HTML(键, 最小, 最大, 步长, 当前) {
  const 单位 = ['blur', 'bgBlur', 'appBlur', 'formWidth', 'inputRadius', 'cardRadius'].includes(键) ? 'px' : '%';
  const 推荐 = 外设滑块推荐[键] ? `<span class="外设推注">${外设滑块推荐[键]}</span>` : '';
  return `<div class="外设滑块包">
    <div class="外设滑块">
      <input id="外设滑_${键}" type="range" min="${最小}" max="${最大}" step="${步长}" value="${当前}" oninput="外设滑('${键}',this.value,'range')">
      <input id="外设数_${键}" class="外设数字框" type="number" min="${最小}" max="${最大}" step="${步长}" value="${当前}" oninput="外设滑('${键}',this.value,'num')">
      <span class="外设单位">${单位}</span>
    </div>${推荐}
  </div>`;
}

function 外设开关HTML(键, 开) {
  return `<label class="外设开关"><input type="checkbox" ${开 ? 'checked' : ''} onchange="外设开('${键}',this.checked)"><span class="外设开关轨"></span></label>`;
}

function 外设行HTML(标签, 说明, 控件, 修饰, 键) {
  const 改点 = 键 ? `<span class="外设改点" data-dirty-key="${键}" ${外设键已改(键) ? '' : 'hidden'} title="有未保存的更改"></span>` : '';
  return `
    <div class="外设行 ${修饰 || ''}">
      <div class="外设标签">${标签}${改点}${说明 ? `<small>${说明}</small>` : ''}</div>
      <div class="外设控件">${控件}</div>
    </div>`;
}

function 外设分组HTML(名) {
  return `<h4 class="外设分组名">${名}</h4>`;
}

function 外设文改(idx, 键, 值, el) {
  if (!外设草稿) return;
  if (!Array.isArray(外设草稿.texts)) 外设草稿.texts = 默认外观配置().texts;
  const item = 外设草稿.texts[idx];
  if (!item) return;
  if (键 === 'text' || 键 === 'color') item[键] = String(值);
  else if (键 === 'line') item[键] = Boolean(值);
  else {
    const num = Number(值);
    if (Number.isNaN(num)) return;
    item[键] = num;
    外设微调同步(el, num);
  }
  更新外设预览();
}

function 外设自由文字HTML(list) {
  return (Array.isArray(list) ? list : []).map((t, i) => `
    <div class="外设文卡">
      <div class="外设文头">
        <input type="color" class="外设取色" value="${t.color || '#ffffff'}" oninput="外设文改(${i},'color',this.value)" title="该行文字颜色">
        <input type="text" class="外设输入框" value="${转义(t.text || '')}" maxlength="60" oninput="外设文改(${i},'text',this.value)" placeholder="输入任意文字...">
        <button type="button" class="外设小钮 危" onclick="外设文删(${i})">删除</button>
      </div>
      <div class="外设文格">
        ${外设微调HTML('上下', 0, 100, t.y ?? 34, '%', `外设文改(${i},'y',this.value,this)`)}
        ${外设微调HTML('左右', 0, 100, t.x ?? 50, '%', `外设文改(${i},'x',this.value,this)`)}
        ${外设微调HTML('大小', 1, 120, t.size ?? 13, 'px', `外设文改(${i},'size',this.value,this)`)}
        ${外设微调HTML('间距', 0, 200, t.tracking ?? 20, '', `外设文改(${i},'tracking',this.value,this)`)}
      </div>
    </div>`).join('');
}

function 刷新自由文字列表() {
  const box = document.getElementById('外设自由文字列表');
  if (box && 外设草稿) box.innerHTML = 外设自由文字HTML(外设草稿.texts);
  更新外设预览();
}

function 外设文增() {
  if (!外设草稿) return;
  if (!Array.isArray(外设草稿.texts)) 外设草稿.texts = [];
  const last = 外设草稿.texts[外设草稿.texts.length - 1] || { text: '', line: false, color: '#ffffff', y: 36, x: 50, size: 13, tracking: 20 };
  外设草稿.texts.push({
    text: last.text ? `${last.text}` : '自定义文字',
    line: false,
    color: last.color || '#ffffff',
    y: Math.min(88, (Number(last.y) || 34) + 6),
    x: Number(last.x ?? 50),
    size: Number(last.size || 13),
    tracking: Number(last.tracking || 20)
  });
  刷新自由文字列表();
}

function 外设文删(idx) {
  if (!外设草稿 || !Array.isArray(外设草稿.texts)) return;
  外设草稿.texts.splice(idx, 1);
  刷新自由文字列表();
}

function 外设切标签(键) {
  const 目标 = 归一化外设页签(键);
  外设当前标签 = 目标;
  写状态('外设当前标签', 目标);
  if (typeof 写入当前路由 === 'function') 写入当前路由();
  document.querySelectorAll('[data-面板]').forEach(el => {
    const 隐 = el.dataset.面板 !== 目标;
    el.hidden = 隐;
    if (typeof el.toggleAttribute === 'function') el.toggleAttribute('hidden', 隐);
  });
  document.querySelectorAll('[data-页签]').forEach(el => el.classList.toggle('激活', el.dataset.页签 === 目标));
  const 页盒 = document.getElementById('外设页');
  if (页盒) 页盒.classList.toggle('工作台态', 目标 === 'app');
  const 双栏 = document.getElementById('外设双栏');
  if (双栏) 双栏.classList.toggle('单栏模式', 目标 === 'app');
  const 预区 = document.getElementById('外设预览区');
  if (预区) {
    预区.hidden = 目标 === 'app';
    if (typeof 预区.toggleAttribute === 'function') 预区.toggleAttribute('hidden', 目标 === 'app');
  }
  if (目标 !== 'app') {
    更新外设预览();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => 更新外设预览());
  }
}

async function 设置_主题() {
  外设meta = await fetch('/api/login-bg/meta').then(r => r.json()).catch(() => ({ hasBg: false, mobileHasBg: false, logoHasBg: false, kind: 'image', mobileKind: 'image' }));
  外设图版本 = Date.now();
  if (!外设快照) {
    外设快照 = 读外观配置();
    外设快照.theme = 主题;
    外设草稿 = 深拷贝外观(外设快照);
  } else {
    外设草稿.theme = 主题;
    外设快照.theme = 主题;
  }
  const c = 外设草稿;
  if (!Array.isArray(c.texts)) c.texts = 默认外观配置().texts;
  if (!c.widgets || typeof c.widgets !== 'object') c.widgets = 深拷贝外观(默认外观配置().widgets);
  const logoSrc = 外设meta.logoHasBg ? `/api/login-bg?target=logo&t=${外设图版本}` : '';

  外设当前标签 = 归一化外设页签(外设当前标签);
  const 是工作台 = 外设当前标签 === 'app';
  if (!是工作台) setTimeout(更新外设预览, 0);

  const 页签HTML = 外设标签列表.map(([键, 名]) =>
    `<button type="button" class="高设页签${键 === 外设当前标签 ? ' 激活' : ''}" data-页签="${键}" onclick="外设切标签('${键}')">${名}</button>`
  ).join('');
  const 面板 = (键, 内容) =>
    `<section class="外设面板栈" data-面板="${键}" ${键 === 外设当前标签 ? '' : 'hidden'}>${内容}</section>`;
  const 卡盒 = (标题, 副标, 内容) => `
    <div class="高设卡">
      <div class="高设卡头" style="margin-bottom:8px">
        <div><h2>${标题}</h2>${副标 ? `<p>${副标}</p>` : ''}</div>
      </div>
      ${内容}
    </div>`;

  const 实际暗 = 解析实际暗黑();
  const 预设命中 = 当前风格预设名(c);
  const 推荐字色提示 = 外设meta.appLuma != null
    ? (外设meta.appLuma < 125 ? '（检测到背景偏暗，推荐「提亮纯白」）' : '（检测到背景偏亮，推荐「加深纯黑」）')
    : '（深色图选提亮纯白，浅色图选加深纯黑）';

  const 工作台面板 = 面板('app', [
    卡盒('主题配色与界面质感', '控制工作台明暗基调、强调色、卡片圆角与排版密度', [
      外设行HTML('主题模式', '明亮深墨白底 / 暗黑护眼深底，本设备独立记忆',
        外设分段HTML('theme', [['明亮', '明亮'], ['暗黑', '暗黑'], ['跟随系统', '跟随系统']], c.theme)),
      外设行HTML(`主色调（${实际暗 ? '暗黑' : '明亮'}模式独立）`, `仅对当前「${实际暗 ? '暗黑' : '明亮'}」模式生效，切换明暗互不影响`,
        主色调选择器HTML()),
      外设行HTML('紧凑模式', '收紧卡片与列表间距，适合小屏或高密度看数',
        外设开关HTML('compact', c.compact), '', 'compact'),
      外设行HTML('减少动效', '关掉过渡、动画与移动端背景模糊，提升流畅度',
        外设开关HTML('reduceMotion', c.reduceMotion), '', 'reduceMotion'),
      外设行HTML('卡片圆角', '全局统一按比例缩放大卡片与小控件圆角',
        外设滑块HTML('cardRadius', 0, 32, 1, c.cardRadius ?? 12), '', 'cardRadius'),
      外设行HTML('界面字号缩放', '照顾不同屏幕分辨率的整体阅读比例',
        外设滑块HTML('fontScale', 75, 150, 1, c.fontScale ?? 100), '', 'fontScale'),
    ].join('')),
    卡盒('工作台整体背景', '登录后全站主界面底图与磨砂玻璃通透质感，支持一键风格预设', [
      外设行HTML('整体背景图', '支持 JPG / PNG / WebP / GIF',
        `<div class="外设磁贴列 单格">
          ${外设磁贴HTML('工作台背景', 'app', Boolean(外设meta.appHasBg), 'image', '')}
        </div>`, '顶对齐'),
      外设行HTML('风格预设', '一键套用常用透明度、模糊与圆角搭配',
        `<div class="外设分段">
          <button type="button" class="外设分段钮 ${预设命中 === 'glass' ? '选中' : ''}" data-外观预设="glass" onclick="套用外观预设('glass')">通透玻璃</button>
          <button type="button" class="外设分段钮 ${预设命中 === 'paper' ? '选中' : ''}" data-外观预设="paper" onclick="套用外观预设('paper')">温润纸感</button>
          <button type="button" class="外设分段钮 ${预设命中 === 'solid' ? '选中' : ''}" data-外观预设="solid" onclick="套用外观预设('solid')">纯色简约</button>
        </div>`),
      外设行HTML('整体背景明暗', '调暗或提亮工作台整体背景图（0% 为纯黑）',
        外设滑块HTML('appBrightness', 0, 200, 1, c.appBrightness ?? 100), '', 'appBrightness'),
      外设行HTML('整体背景模糊', '给工作台整体背景图添加柔和模糊',
        外设滑块HTML('appBlur', 0, 30, 1, c.appBlur ?? 0), '', 'appBlur'),
      外设行HTML('卡片不透明度', '0% 为全透明，100% 为纯实色不透明',
        外设滑块HTML('appGlass', 0, 100, 1, c.appGlass ?? 72), '', 'appGlass'),
      外设行HTML('全局字体加深', `有背景图时提升文字清晰度${推荐字色提示}`,
        外设分段HTML('appTextMode', [['auto', '默认'], ['dark', '加深纯黑'], ['light', '提亮纯白']], c.appTextMode || 'auto'), '', 'appTextMode'),
    ].join('')),
  ].join(''));

  const 登录背景面板 = 面板('login-bg', [
    卡盒('登录页双端壁纸', '分别为桌面宽屏与手机竖屏配置登录背景与遮罩氛围，右侧实时预览', [
      外设行HTML('背景图片', '支持静态图片或循环短视频背景',
        `<div class="外设磁贴列 双格">
          ${外设磁贴HTML('16:9 电脑端', 'desktop', Boolean(外设meta.hasBg), 外设meta.kind, '')}
          ${外设磁贴HTML('9:16 手机端', 'mobile', Boolean(外设meta.mobileHasBg), 外设meta.mobileKind, '竖')}
        </div>`, '顶对齐'),
      外设行HTML('背景填充', '裁切铺满屏幕或完整居中留边显示',
        外设分段HTML('bgFit', [['fill', '铺满裁切'], ['fit', '完整显示']], c.bgFit), '', 'bgFit'),
      外设行HTML('遮罩强度', '压暗背景，提升前景文字与卡片可读性',
        外设滑块HTML('overlay', 0, 100, 1, c.overlay), '', 'overlay'),
      外设行HTML('背景模糊', '给登录页背景图添加高斯模糊效果',
        外设滑块HTML('bgBlur', 0, 30, 1, c.bgBlur ?? 0), '', 'bgBlur'),
    ].join('')),
    卡盒('品牌 Logo 与排版位置', '上传透明 PNG 图标并动态着色、调整大小与纵坐标', [
      外设行HTML('品牌 Logo', '推荐透明背景 PNG',
        `<div class="外设磁贴列 单格">
          ${外设磁贴HTML('Logo', 'logo', Boolean(外设meta.logoHasBg), 'image', 'Logo框')}
        </div>`, '顶对齐'),
      外设行HTML('Logo 染色', '透明 PNG 可任意叠加单色遮罩',
        `<input type="color" id="外设Logo取色" class="外设取色" value="${c.logoTint || '#f6d594'}" oninput="外设调色('logoTint',this.value)" title="选择 Logo 染色">
         <button type="button" class="外设小钮" onclick="外设调色('logoTint','#ffffff')">纯白</button>
         <button type="button" class="外设小钮" onclick="外设调色('logoTint','#1f2329')">深黑</button>
         <button type="button" class="外设小钮" onclick="外设清除Logo色()">还原</button>`, '', 'logoTint'),
      外设行HTML('Logo 大小', '按默认高度等比缩放',
        外设滑块HTML('logoSize', 10, 400, 1, c.logoSize), '', 'logoSize'),
      外设行HTML('Logo 位置', '距离屏幕顶部的百分比',
        外设滑块HTML('titleY', 0, 100, 1, c.titleY), '', 'titleY'),
    ].join('')),
  ].join(''));

  const ws = c.widgets;
  const clk = ws.clock || { on: false, style: 'dial', color: '#ffffff', y: 14, x: 50, size: 100 };
  const lun = ws.lunar || { mode: 'hide', solarTerm: true, color: '#ffffff', y: 26, x: 50, size: 100 };
  const 登录UI面板 = 面板('login-ui', [
    卡盒('登录表单样式与排版', '自定义登录框材质、宽度、垂直位置与提交按钮文案', [
      外设行HTML('表单样式', '选择磨砂玻璃、纯色、描边或极简无框',
        外设分段HTML('formStyle', [['glass', '玻璃'], ['solid', '实色'], ['outline', '描边'], ['minimal', '极简']], c.formStyle || 'glass'), '', 'formStyle'),
      外设行HTML('表单宽度', '桌面视口下的登录卡片最大宽度',
        外设滑块HTML('formWidth', 180, 600, 1, c.formWidth || 320), '', 'formWidth'),
      外设行HTML('表单位置', '距离屏幕顶部的百分比',
        外设滑块HTML('formY', 0, 100, 1, c.formY), '', 'formY'),
      外设行HTML('输入框圆角', '登录输入框与主按钮圆角半径',
        外设滑块HTML('inputRadius', 0, 40, 1, c.inputRadius ?? 23), '', 'inputRadius'),
      外设行HTML('玻璃模糊', '透明表单的磨砂强度',
        外设滑块HTML('blur', 0, 40, 1, c.blur), '', 'blur'),
      外设行HTML('按钮文字', '自定义登录主按钮显示文案',
        `<input type="text" class="外设输入框" value="${转义(c.btnText || '登 录')}" maxlength="20" oninput="外设字('btnText',this.value)" placeholder="登 录">`, '', 'btnText'),
    ].join('')),
    卡盒('实时时钟与农历挂件', '在登录页任意坐标叠加时间、公历与传统节气信息', `
      <div class="外设文卡" style="margin-top:0;margin-bottom:10px">
        <div class="外设文头" style="justify-content:space-between">
          <div><b style="font-size:13.5px">实时时钟</b> <small style="color:var(--ink-2);font-size:12px;margin-left:6px">圆表盘 / 翻页 / 杂志 / 胶囊</small></div>
          <label class="外设开关"><input type="checkbox" ${clk.on ? 'checked' : ''} onchange="外设件改('clock','on',this.checked)"><span class="外设开关轨"></span></label>
        </div>
        <div id="外设件体_clock" ${clk.on ? '' : 'hidden'} style="padding-top:8px;border-top:1px solid color-mix(in srgb, var(--border) 70%, transparent)">
          <div class="外设文头" style="margin-bottom:8px;justify-content:space-between">
            <div class="外设分段">${[['dial','圆形表盘'],['flip','翻页卡片'],['editorial','极细杂志'],['pill','玻璃胶囊']].map(([v, t]) =>
              `<button type="button" class="外设分段钮 ${(clk.style || 'dial') === v ? '选中' : ''}" onclick="外设件改('clock','style','${v}',this)">${t}</button>`
            ).join('')}</div>
            <input type="color" class="外设取色" value="${clk.color || '#ffffff'}" oninput="外设件改('clock','color',this.value)" title="时钟颜色">
          </div>
          <div class="外设文格">
            ${外设微调HTML('上下', 0, 100, clk.y ?? 14, '%', `外设件改('clock','y',this.value,this)`)}
            ${外设微调HTML('左右', 0, 100, clk.x ?? 50, '%', `外设件改('clock','x',this.value,this)`)}
            ${外设微调HTML('大小', 10, 400, clk.size ?? 100, '%', `外设件改('clock','size',this.value,this)`)}
          </div>
        </div>
      </div>
      <div class="外设文卡" style="margin-top:0">
        <div class="外设文头" style="justify-content:space-between">
          <div><b style="font-size:13.5px">今日农历</b> <small style="color:var(--ink-2);font-size:12px;margin-left:6px">完整农历 / 仅日期 / 隐藏</small></div>
          <div class="外设分段">${[['full','完整农历'],['date','仅日期'],['hide','隐藏']].map(([v, t]) =>
            `<button type="button" class="外设分段钮 ${(lun.mode || 'hide') === v ? '选中' : ''}" onclick="外设件改('lunar','mode','${v}',this)">${t}</button>`
          ).join('')}</div>
        </div>
        <div id="外设件体_lunar" ${(lun.mode && lun.mode !== 'hide') ? '' : 'hidden'} style="padding-top:8px;border-top:1px solid color-mix(in srgb, var(--border) 70%, transparent)">
          <div class="外设文头" style="margin-bottom:8px;justify-content:space-between">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--ink-2);cursor:pointer">
              <input type="checkbox" ${lun.solarTerm !== false ? 'checked' : ''} onchange="外设件改('lunar','solarTerm',this.checked)">显示节气
            </label>
            <input type="color" class="外设取色" value="${lun.color || '#ffffff'}" oninput="外设件改('lunar','color',this.value)" title="农历颜色">
          </div>
          <div class="外设文格">
            ${外设微调HTML('上下', 0, 100, lun.y ?? 26, '%', `外设件改('lunar','y',this.value,this)`)}
            ${外设微调HTML('左右', 0, 100, lun.x ?? 50, '%', `外设件改('lunar','x',this.value,this)`)}
            ${外设微调HTML('大小', 10, 400, lun.size ?? 100, '%', `外设件改('lunar','size',this.value,this)`)}
          </div>
        </div>
      </div>`),
  ].join(''));

  const 装饰高级面板 = 面板('login-adv', [
    卡盒('标语文字与装饰细线', '自由添加多行主题文案、分割细线与字距排版', `
      <h4 class="外设分组名" style="margin-top:0;padding-top:0;border-top:0">自由文字</h4>
      <div id="外设自由文字列表">${外设自由文字HTML(c.texts)}</div>
      <button type="button" class="外设文增钮" onclick="外设文增()" title="添加文字"><span class="外设文增标">＋ 添加文字</span></button>
      <h4 class="外设分组名">装饰细线</h4>
      <div id="外设装饰线列表">${外设线HTML(c.dividers)}</div>
      <button type="button" class="外设文增钮" onclick="外设线增()" title="添加装饰细线"><span class="外设文增标">＋ 添加细线</span></button>`),
    卡盒('登录页自定义 CSS', '仅作用于登录页与右侧实时预览（已自动过滤外部脚本与外链 URL），不影响后台样式',
      `<textarea class="外设代码框" oninput="外设字('customCss',this.value)" placeholder="示例：\n.双线英 { color: #f6d594; font-weight: 700; }">${转义(c.customCss || '')}</textarea>`),
  ].join(''));

  return `
  <div class="外设页${是工作台 ? ' 工作台态' : ''}" id="外设页">
    <div class="高设页头">
      <div class="高设面包屑">设置 / 个性设置</div>
      <h1>个性设置</h1>
      <p>定制后台工作台主题风格与登录页视觉展示，修改实时预览、保存后持久生效。</p>
    </div>

    <nav class="高设页签栏" role="tablist">${页签HTML}</nav>

    <div class="外设双栏${是工作台 ? ' 单栏模式' : ''}" id="外设双栏">
      <div class="外设左列">
        ${工作台面板}
        ${登录背景面板}
        ${登录UI面板}
        ${装饰高级面板}
        <div class="高设卡 外设操作卡">
          <span id="外设状态条" class="外设状态${外设是否未保存() ? ' 脏' : ''}">${外设是否未保存() ? '有未保存的更改' : '已同步'}</span>
          <div class="外设底操作">
            <span class="外设重置组">
              <button type="button" class="btn 次" onclick="外设重置分组('app')">重置工作台</button>
              <button type="button" class="btn 次" onclick="外设重置分组('login')">重置登录页</button>
            </span>
            <button type="button" class="btn 次" onclick="外设撤销()">撤销</button>
            <button type="button" class="btn" onclick="外设保存()">保存设置</button>
          </div>
        </div>
      </div>

      <aside class="外设预览区" id="外设预览区" ${是工作台 ? 'hidden' : ''}>
        <div class="外设预览卡">
          <div class="外设预览顶">
            <span>实时预览</span>
            <div class="外设预览操作">
              <div class="外设分段">
                <button type="button" id="外设切手机钮" class="外设分段钮 ${外设预览设备 === 'phone' ? '选中' : ''}" onclick="外设切预览('phone')">手机</button>
                <button type="button" id="外设切电脑钮" class="外设分段钮 ${外设预览设备 === 'desktop' ? '选中' : ''}" onclick="外设切预览('desktop')">电脑</button>
              </div>
              <button type="button" class="外设小钮" onclick="外设放大预览()">放大</button>
            </div>
          </div>
          <div class="外设预览壳" id="外设预览壳" ondblclick="外设放大预览()" title="双击可放大预览">
            <div class="外设预览舞台" id="外设预览舞台">
              <img class="外设预览底模糊" id="外设预览底模糊" alt="">
              <img class="外设预览底图 背景主层" id="外设预览底图" alt="">
              <div class="外设预览遮罩 背景遮罩" id="外设预览遮罩"></div>
              <div class="外设预览标题区 双线头部" id="外设预览标题区">
                <div class="Logo滤镜盒" id="外设预览Logo盒"><div class="Logo着色层" id="外设预览Logo着色"><img class="外设预览Logo" id="外设预览Logo" src="${logoSrc}" alt="Logo"></div></div>
              </div>
              <div class="外设预览文字层" id="外设预览文字层"></div>
              <div class="外设预览控件层" id="外设预览控件层"></div>
              <div class="外设预览表单 登录卡" id="外设预览表单">
                <div class="外设预览假框">账号 / Account</div>
                <div class="外设预览假框">密码 / Password</div>
                <div class="外设预览假钮 登录钮">登 录</div>
              </div>
              <div class="外设预览备案 备案底栏" id="外设预览备案">备案号示例 · 租房管家</div>
            </div>
          </div>
          <div class="外设预览提示">
            <span id="外设预览尺寸提示">${外设预览设备 === 'desktop' ? '16:10 桌面视图' : '9:16 手机视图'}</span>
            <span>保存后同步登录页</span>
          </div>
        </div>
      </aside>
    </div>
  </div>`;
}
window.放大预览登录背景 = function(kind, target = 'desktop') {
  const qs = target === 'desktop' ? '' : `target=${target}&`;
  const src = `/api/login-bg?${qs}t=${Date.now()}`;
  const 遮罩 = document.createElement('div');
  遮罩.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.82);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:20px;cursor:zoom-out';
  const 内容 = kind === 'video'
    ? `<video src="${src}" autoplay muted loop playsinline controls style="max-width:92vw;max-height:88vh;border-radius:12px;box-shadow:0 20px 50px rgba(0,0,0,0.45);cursor:default" onclick="event.stopPropagation()"></video>`
    : `<img src="${src}" alt="登录背景放大预览" style="max-width:92vw;max-height:88vh;object-fit:contain;border-radius:12px;box-shadow:0 20px 50px rgba(0,0,0,0.45);cursor:default" onclick="event.stopPropagation()">`;
  遮罩.innerHTML = `${内容}<button type="button" aria-label="关闭预览" style="position:fixed;top:16px;right:20px;width:36px;height:36px;border-radius:50%;border:1px solid rgba(255,255,255,0.28);background:rgba(20,20,22,0.7);color:#fff;font-size:20px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center">×</button>`;
  const 关闭 = () => { 遮罩.remove(); document.removeEventListener('keydown', 键关); };
  const 键关 = (e) => { if (e.key === 'Escape') 关闭(); };
  遮罩.addEventListener('click', 关闭);
  遮罩.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); 关闭(); });
  document.addEventListener('keydown', 键关);
  document.body.appendChild(遮罩);
};
window.上传登录背景 = async function(input, target = 'desktop') {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) { 提示('文件不能超过 20MB'); return; }
  提示('正在上传背景...');
  try {
    const url = target === 'desktop' ? '/api/login-bg' : `/api/login-bg?target=${target}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file
    });
    if (r.status === 401) { location.replace('/login'); return; }
    if (r.status === 413) { 提示('文件超过服务器 Nginx 上传限制（413），请在反代配置添加 client_max_body_size 25m;'); return; }
    const res = await r.json().catch(() => ({}));
    if (!r.ok || res.错误) { 提示(res.错误 || '上传失败'); return; }
    if (target === 'app' && res.target !== 'app') {
      提示('后端服务尚未重启，请先重启租房管家服务后再上传整体背景');
      return;
    }
    const 名 = target === 'logo' ? '登录页标题图' : (target === 'app' ? '工作台整体背景' : ((target === 'mobile' ? '手机端' : '电脑端') + '登录背景'));
    外设图版本 = Date.now();
    if (target === 'app') {
      外设meta.appHasBg = true;
      const 亮度 = await 分析图片亮度(file);
      if (亮度 != null) 外设meta.appLuma = 亮度;
      应用全局外观(外设草稿 || 读外观配置());
      const 建议 = 亮度 != null ? (亮度 < 125 ? '（图片偏暗，推荐字体选「提亮纯白」）' : '（图片偏亮，推荐字体选「加深纯黑」）') : '';
      提示(名 + '已更新' + 建议);
    } else {
      提示(名 + '已更新');
    }
    刷新设置详情();
  } catch (e) { 提示('上传失败：' + e.message); }
};
window.恢复默认登录背景 = async function(target = 'desktop') {
  const 文 = target === 'logo' ? '登录页标题图' : (target === 'app' ? '工作台整体背景' : (target === 'mobile' ? '手机端背景' : '电脑端背景'));
  if (!await 询问确认(`恢复${文}默认`, `确定要移除自定义${文}吗？`)) return;
  const url = target === 'desktop' ? '/api/login-bg' : `/api/login-bg?target=${target}`;
  const r = await api(url, { method: 'DELETE' });
  if (r.错误) { 提示(r.错误); return; }
  if (target === 'app') {
    外设meta.appHasBg = false;
    应用全局外观(外设草稿 || 读外观配置());
  }
  提示(`已移除自定义${文}`);
  刷新设置详情();
};
// 安全设置：登录密码 + Turnstile 人机验证（Secret Key 默认圆点隐藏，点眼睛按需显示 30 秒自动收起）
const TS眼睛图标 = {
  闭: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>',
  开: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>'
};
function 密码框HTML(id, autocomplete) {
  return `<div style="position:relative;display:flex;align-items:center">
    <input id="${id}" type="password" autocomplete="${autocomplete}" style="width:100%;padding-right:38px">
    <button type="button" onclick="切换密码框显隐('${id}', this)" aria-label="显示或隐藏密码" title="显示或隐藏密码" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;padding:4px;cursor:pointer;color:var(--次文字);display:flex;align-items:center;justify-content:center">${TS眼睛图标.闭}</button>
  </div>`;
}
window.切换密码框显隐 = function(id, btn) {
  const input = document.getElementById(id);
  if (!input || !btn) return;
  const 显 = input.type === 'password';
  input.type = 显 ? 'text' : 'password';
  btn.innerHTML = 显 ? TS眼睛图标.开 : TS眼睛图标.闭;
};
function 清理TS密钥定时() {
  if (ts密钥显隐定时器) { clearTimeout(ts密钥显隐定时器); ts密钥显隐定时器 = null; }
}
function 切安全页签(键) {
  const 目标 = 归一化安全页签(键);
  安全设置页签 = 目标;
  写状态('安全设置页签', 目标);
  if (typeof 写入当前路由 === 'function') 写入当前路由();
  document.querySelectorAll('[data-安全面板]').forEach(el => {
    const 隐 = el.dataset.安全面板 !== 目标;
    el.hidden = 隐;
    if (typeof el.toggleAttribute === 'function') el.toggleAttribute('hidden', 隐);
  });
  document.querySelectorAll('[data-安全页签]').forEach(el => el.classList.toggle('激活', el.dataset.安全页签 === 目标));
}

function 切关于页签(键) {
  const 目标 = 归一化维护页签(键);
  关于页签 = 目标;
  写状态('关于页签', 目标);
  if (typeof 写入当前路由 === 'function') 写入当前路由();
  document.querySelectorAll('[data-关于面板]').forEach(el => {
    const 隐 = el.dataset.关于面板 !== 目标;
    el.hidden = 隐;
    if (typeof el.toggleAttribute === 'function') el.toggleAttribute('hidden', 隐);
  });
  document.querySelectorAll('[data-关于页签]').forEach(el => el.classList.toggle('激活', el.dataset.关于页签 === 目标));
}

window.切换安全内联面板 = function(键) {
  _安全展开项 = (_安全展开项 === 键) ? '' : 键;
  if (_安全展开项 !== 'ts') {
    清理TS密钥定时();
    const inp = document.getElementById('设TS密钥');
    const tip = document.getElementById('设TS密钥提示');
    if (inp && inp.type === 'text') { inp.type = 'password'; inp.value = ''; }
    if (tip) tip.textContent = '';
  }
  const pPwd = document.getElementById('安全面板_密码');
  const pTs = document.getElementById('安全面板_ts');
  if (pPwd) {
    const 隐 = _安全展开项 !== '密码';
    pPwd.hidden = 隐;
    if (typeof pPwd.toggleAttribute === 'function') pPwd.toggleAttribute('hidden', 隐);
  }
  if (pTs) {
    const 隐 = _安全展开项 !== 'ts';
    pTs.hidden = 隐;
    if (typeof pTs.toggleAttribute === 'function') pTs.toggleAttribute('hidden', 隐);
  }
  const bPwd = document.getElementById('改密折叠钮');
  if (bPwd) bPwd.textContent = _安全展开项 === '密码' ? '收起' : '修改密码';
  const bTs = document.getElementById('TS折叠钮');
  if (bTs) {
    const 默认文 = bTs.getAttribute('data-label') || '配置密钥';
    bTs.textContent = _安全展开项 === 'ts' ? '收起' : 默认文;
  }
};

if (typeof window !== 'undefined') {
  window.切安全页签 = 切安全页签;
  window.切关于页签 = 切关于页签;
}

async function 设置_安全() {
  清理TS密钥定时();
  const [账号, aiCfg, 会话包, 摘要包, 异地包] = await Promise.all([
    api('/api/account').catch(() => ({ 用户名: '', totpEnabled: false, 恢复码剩余: 0 })),
    api('/api/ai/providers').catch(() => ({ autoFallback: true, providers: [] })),
    api('/api/sessions').catch(() => ({ 列表: [] })),
    api('/api/digest/config').catch(() => ({ enabled: false, hasToken: false, tokenMask: '' })),
    api('/api/backup/offsite').catch(() => null),
  ]);
  window._ai设置缓存 = aiCfg || { autoFallback: true, providers: [] };
  window._会话列表缓存 = Array.isArray(会话包 && 会话包.列表) ? 会话包.列表 : [];
  window._摘要配置缓存 = 摘要包 || { enabled: false, hasToken: false, tokenMask: '' };
  const s = 全局.settings || {};
  const 密钥已配 = Boolean(s.TurnstileSecret已配置);
  const 站点由环境 = s.TurnstileSite来源 === 'env';
  const 密钥由环境 = s.TurnstileSecret来源 === 'env';
  const 已开 = Boolean(s.TurnstileSiteKey && 密钥已配);
  const 备份已解锁 = Boolean(s.自动备份已启用);
  const 二步已开 = Boolean(账号 && 账号.totpEnabled);
  const 二次验密开 = Boolean(s.敏感操作二次验密);
  const 会话列表 = window._会话列表缓存 || [];
  const 异地 = (异地包 && 异地包.配置) || s.异地备份 || {};
  const 演练 = (异地包 && 异地包.演练) || s.最近备份演练 || null;
  const 密钥占位 = 密钥由环境
    ? '已通过服务端环境变量配置（TURNSTILE_SECRET_KEY）'
    : (密钥已配 ? '••••••••••••••••••••••••' : '0x4AAAAAAA...');
  const 当前页签 = 归一化安全页签(安全设置页签);
  安全设置页签 = 当前页签;
  const TS按钮文 = 已开 ? '管理密钥' : '配置密钥';
  const 异常条列表 = [];
  if (!备份已解锁) {
    异常条列表.push(`
      <div class="安全提醒条 警" role="status">
        <span class="安全提醒左"><i class="点"></i><span>备份与附件主密钥尚未解锁，每日自动加密备份与退房归档暂已挂起（不影响收租与抄表）。</span></span>
        <button type="button" class="btn 小" onclick="弹出备份密钥解锁(true)">立即输入密钥</button>
      </div>`);
  }
  if (演练 && 演练.通过 === false) {
    异常条列表.push(`
      <div class="安全提醒条 危" role="alert">
        <span class="安全提醒左"><i class="点"></i><span>最近一次备份恢复演练未通过（${转义(演练.错误 || '校验异常')}），请立即排查。</span></span>
        <button type="button" class="btn 次 小" onclick="切安全页签('backup');运行备份恢复演练()">重新演练校验</button>
      </div>`);
  }
  if (异地.enabled && 异地.lastSyncOk === false) {
    异常条列表.push(`
      <div class="安全提醒条 危" role="alert">
        <span class="安全提醒左"><i class="点"></i><span>WebDAV 异地加密同步上次执行失败${异地.lastSyncMsg ? `（${转义(异地.lastSyncMsg)}）` : ''}。</span></span>
        <button type="button" class="btn 次 小" onclick="切安全页签('backup')">检查异地配置</button>
      </div>`);
  }

  return `
    <div class="高设容器">
      <div class="高设页头">
        <div class="高设面包屑">设置 / 安全与灾备</div>
        <h1>安全与灾备</h1>
        <p>管理身份认证防线、活跃登录设备、本地与 WebDAV 异地加密容灾及外部 API 网关鉴权。</p>
      </div>

      ${异常条列表.length ? `<div class="安全提醒栈">${异常条列表.join('')}</div>` : ''}

      <div class="高设页签栏">
        <button type="button" class="高设页签${当前页签 === 'auth' ? ' 激活' : ''}" data-安全页签="auth" onclick="切安全页签('auth')">身份与访问控制</button>
        <button type="button" class="高设页签${当前页签 === 'backup' ? ' 激活' : ''}" data-安全页签="backup" onclick="切安全页签('backup')">加密备份与灾备${备份已解锁 ? '' : '<i class="页签状态点" title="备份密钥待解锁"></i>'}</button>
        <button type="button" class="高设页签${当前页签 === 'ai' ? ' 激活' : ''}" data-安全页签="ai" onclick="切安全页签('ai')">API 与外部连接</button>
      </div>

      <div class="安全凭据栈" data-安全面板="auth" ${当前页签 === 'auth' ? '' : 'hidden'}>
        <div class="高设卡 安全策略组卡">
          <div class="高设卡头" style="margin-bottom:4px">
            <div>
              <h2>身份认证与防护策略</h2>
              <p>所有账号凭据与风控策略集中管理，需要修改参数时点击右侧操作按需展开。</p>
            </div>
          </div>
          <div class="安全策略表">
            <div class="安全策略项">
              <div class="安全策略行">
                <div class="安全策略左">
                  <div class="安全策略标" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg></div>
                  <div class="安全策略文">
                    <div class="安全策略题">登录账号与密码 <span class="徽章 已核收">${转义(账号.用户名 || '管理员')}</span></div>
                    <div class="安全策略述">支持更改管理员用户名与登录密码；修改成功后当前会话作废，需使用新密码重新登录。</div>
                  </div>
                </div>
                <div class="安全策略右">
                  <button type="button" class="btn 次 行内" id="改密折叠钮" onclick="切换安全内联面板('密码')">${_安全展开项 === '密码' ? '收起' : '修改密码'}</button>
                </div>
              </div>
              <div class="安全内联抽屉" id="安全面板_密码" ${_安全展开项 === '密码' ? '' : 'hidden'}>
                <div class="表单 两列">
                  <div class="字段"><label>当前密码</label>${密码框HTML('密当前', 'current-password')}</div>
                  <div class="字段"><label>新用户名（留空则不变）</label><input id="密用户" autocomplete="username"></div>
                  <div class="字段"><label>新密码（至少 8 位）</label>${密码框HTML('密新', 'new-password')}</div>
                  <div class="字段"><label>确认新密码（再输一次）</label>${密码框HTML('密新2', 'new-password')}</div>
                </div>
                <div class="工具栏" style="margin:12px 0 0">
                  <button type="button" class="btn" onclick="修改密码()">确认修改密码</button>
                  <button type="button" class="btn 次" onclick="切换安全内联面板('密码')">取消</button>
                </div>
              </div>
            </div>

            <div class="安全策略项">
              <div class="安全策略行">
                <div class="安全策略左">
                  <div class="安全策略标" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/></svg></div>
                  <div class="安全策略文">
                    <div class="安全策略题">两步验证（TOTP 动态口令）${二步已开 ? ' <span class="徽章 已核收">已开启</span>' : ' <span class="徽章">可选 · 未开启</span>'}</div>
                    <div class="安全策略述">${二步已开 ? `已绑定手机认证器；当前剩余 ${Number(账号.恢复码剩余 || 0)} 组一次性恢复码，登录支持「信任设备 30 天」。` : '默认关闭。可绑定 Google / 微软认证器 6 位动态密码，防止密码泄露后被异地登录。'}</div>
                  </div>
                </div>
                <div class="安全策略右">
                  ${二步已开
                    ? `<button type="button" class="btn 次 行内" onclick="打开停用TOTP弹窗()">停用两步验证</button>`
                    : `<button type="button" class="btn 行内" onclick="打开绑定TOTP弹窗()">启用两步验证</button>`}
                </div>
              </div>
            </div>

            <div class="安全策略项">
              <div class="安全策略行">
                <div class="安全策略左">
                  <div class="安全策略标" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg></div>
                  <div class="安全策略文">
                    <div class="安全策略题">高危操作二次验证密码${二次验密开 ? ' <span class="徽章 已核收">已开启</span>' : ' <span class="徽章">可选 · 未开启</span>'}</div>
                    <div class="安全策略述">开启后，在「解锁已锁月份」「导出/导入整库备份」「读写 AI 密钥」「清空日志」「版本回退」前需再输一次登录密码。</div>
                  </div>
                </div>
                <div class="安全策略右">
                  <label class="ai容灾胶囊" style="flex-shrink:0">
                    <input type="checkbox" ${二次验密开 ? 'checked' : ''} onchange="切换敏感二次验密(this.checked)">
                    <span class="ai拨杆轨"></span>
                    <span>${二次验密开 ? '已开启' : '未开启'}</span>
                  </label>
                </div>
              </div>
            </div>

            <div class="安全策略项">
              <div class="安全策略行">
                <div class="安全策略左">
                  <div class="安全策略标" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg></div>
                  <div class="安全策略文">
                    <div class="安全策略题">人机验证（Cloudflare Turnstile）${已开 ? ' <span class="徽章 已核收">已开启</span>' : ' <span class="徽章">未开启</span>'}${密钥由环境 ? ' <span class="徽章">环境变量</span>' : ''}</div>
                    <div class="安全策略述">登录页静默防爆破与人机校验；推荐在服务端通过 <code>TURNSTILE_SITE_KEY</code> / <code>TURNSTILE_SECRET_KEY</code> 环境变量注入。</div>
                  </div>
                </div>
                <div class="安全策略右">
                  <button type="button" class="btn 次 行内" id="TS折叠钮" data-label="${TS按钮文}" onclick="切换安全内联面板('ts')">${_安全展开项 === 'ts' ? '收起' : TS按钮文}</button>
                </div>
              </div>
              <div class="安全内联抽屉" id="安全面板_ts" ${_安全展开项 === 'ts' ? '' : 'hidden'}>
                <div class="表单 两列">
                  <div class="字段">
                    <label>Site Key（站点密钥）${站点由环境 ? ' · 已由环境变量注入' : ''}</label>
                    <div style="position:relative;display:flex;align-items:center">
                      <input id="设TS站点" type="password" placeholder="0x4AAAAAAA..." value="${转义(s.TurnstileSiteKey || '')}" autocomplete="new-password" data-lpignore="true" ${站点由环境 ? 'disabled' : ''} style="width:100%;padding-right:38px">
                      <button type="button" onclick="切换密码框显隐('设TS站点', this)" aria-label="显示或隐藏 Site Key" title="显示或隐藏 Site Key" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;padding:4px;cursor:pointer;color:var(--次文字);display:flex;align-items:center;justify-content:center">${TS眼睛图标.闭}</button>
                    </div>
                  </div>
                  <div class="字段">
                    <label>Secret Key（密钥）${密钥已配 && !密钥由环境 ? ' · 已配置' : ''}${密钥由环境 ? ' · 已由环境变量注入' : ''}</label>
                    <div style="position:relative;display:flex;align-items:center">
                      <input id="设TS密钥" type="password" placeholder="${密钥占位}" value="" autocomplete="new-password" data-lpignore="true" ${密钥由环境 ? 'disabled' : ''} style="width:100%;padding-right:38px">
                      ${(!密钥由环境 && 密钥已配) ? `<button type="button" id="显TS密钥钮" onclick="切换显示TS密钥()" title="点击查看 Secret Key（30秒后自动隐藏）" aria-label="显示或隐藏密钥" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;padding:4px;cursor:pointer;color:var(--次文字);display:flex;align-items:center;justify-content:center">${TS眼睛图标.闭}</button>` : ''}
                    </div>
                    <div id="设TS密钥提示" style="font-size:12px;color:var(--次文字);margin-top:4px;min-height:16px"></div>
                  </div>
                </div>
                <div class="工具栏" style="margin:10px 0 0">
                  ${!(站点由环境 && 密钥由环境) ? `<button type="button" class="btn" onclick="保存Turnstile()">保存人机验证</button>` : ''}
                  <button type="button" class="btn 次" id="测TS连接钮" onclick="测试Turnstile()">测试连接</button>
                  ${(已开 && !(站点由环境 && 密钥由环境)) ? `<button type="button" class="btn 次" onclick="关闭Turnstile()">清空并关闭</button>` : ''}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="高设卡">
          <div class="高设卡头" style="margin-bottom:10px">
            <div>
              <h2>在线登录设备 <span style="color:var(--ink-3);font-weight:500">${会话列表.length}</span></h2>
              <p>查看当前有效的登录会话，发现陌生设备可立即一键踢下线（服务端即刻作废 Cookie）。</p>
            </div>
            ${会话列表.some(x => !x.当前设备) ? `<button type="button" class="btn 次 行内" onclick="踢出其它设备()">踢出其它全部设备</button>` : ''}
          </div>
          <div class="高设表框"><table>
            <tr><th>设备</th><th>IP</th><th>登录时间</th><th>最后活跃</th><th class="高设操头">操作</th></tr>
            ${会话列表.length ? 会话列表.map(sess => `<tr>
              <td><b>${转义(sess.设备 || '浏览器')}</b>${sess.当前设备 ? ' <span class="徽章 已核收">当前设备</span>' : ''}</td>
              <td style="font-variant-numeric:tabular-nums;color:var(--次文字)">${转义(sess.ip || '—')}</td>
              <td style="font-variant-numeric:tabular-nums;color:var(--次文字);font-size:12.5px">${转义(sess.登录时间 || '—')}</td>
              <td style="font-variant-numeric:tabular-nums;color:var(--次文字);font-size:12.5px">${转义(sess.最后活跃 || '—')}</td>
              <td class="高设操列"><button type="button" class="文字链 危" data-sid="${转义(sess.sid)}" data-cur="${sess.当前设备 ? '1' : '0'}" onclick="踢出登录设备(this.dataset.sid, this.dataset.cur === '1')">${sess.当前设备 ? '退出' : '踢下线'}</button></td>
            </tr>`).join('') : '<tr><td colspan="5" class="空">暂无在线会话记录</td></tr>'}
          </table></div>
        </div>
      </div>

      <div class="安全凭据栈" data-安全面板="backup" ${当前页签 === 'backup' ? '' : 'hidden'}>
        ${渲染加密灾备面板HTML(s, { 异地, 演练 })}
      </div>

      <div class="高设卡" data-安全面板="ai" ${当前页签 === 'ai' ? '' : 'hidden'}>
        ${渲染AI设置面板HTML()}
      </div>
    </div>`;
}
window.切换显示TS密钥 = async function() {
  const input = document.getElementById('设TS密钥');
  const btn = document.getElementById('显TS密钥钮');
  const tip = document.getElementById('设TS密钥提示');
  if (!input || !btn) return;
  if (input.type === 'text' && input.value) {
    清理TS密钥定时();
    input.type = 'password';
    input.value = '';
    btn.innerHTML = TS眼睛图标.闭;
    if (tip) tip.textContent = '';
    return;
  }
  const r = await api('/api/settings/turnstile-secret').catch(e => ({ 错误: e.message }));
  if (r.错误) { 提示(r.错误); return; }
  if (r.source === 'env') { 提示('当前由服务端环境变量提供，页面不展示明文'); return; }
  if (!r.secretKey) { 提示('尚未配置 Secret Key'); return; }
  input.value = r.secretKey;
  input.type = 'text';
  btn.innerHTML = TS眼睛图标.开;
  let 剩余 = 30;
  if (tip) tip.textContent = `已显示，${剩余} 秒后自动隐藏`;
  清理TS密钥定时();
  ts密钥显隐定时器 = setInterval(() => {
    剩余 -= 1;
    const elInput = document.getElementById('设TS密钥');
    const elBtn = document.getElementById('显TS密钥钮');
    const elTip = document.getElementById('设TS密钥提示');
    if (!elInput || !elBtn) { 清理TS密钥定时(); return; }
    if (剩余 <= 0) {
      清理TS密钥定时();
      elInput.type = 'password';
      elInput.value = '';
      elBtn.innerHTML = TS眼睛图标.闭;
      if (elTip) elTip.textContent = '';
    } else if (elTip) {
      elTip.textContent = `已显示，${剩余} 秒后自动隐藏`;
    }
  }, 1000);
};
window.测试Turnstile = async function() {
  const btn = document.getElementById('测TS连接钮');
  const 临时密钥 = (document.getElementById('设TS密钥')?.value || '').trim();
  if (btn) { btn.disabled = true; btn.textContent = '测试中...'; }
  try {
    const r = await api('/api/settings/turnstile-test', {
      method: 'POST',
      body: 临时密钥 ? { secretKey: 临时密钥 } : {}
    });
    if (r.ok) 提示(r.消息 || 'Turnstile 连接测试通过');
    else 提示(r.错误 || 'Turnstile 连接测试失败');
  } catch (e) {
    提示('测试请求失败：' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '测试连接'; }
  }
};
window.保存Turnstile = async function() {
  const s = 全局.settings || {};
  const 站点由环境 = s.TurnstileSite来源 === 'env';
  const 密钥由环境 = s.TurnstileSecret来源 === 'env';
  const TurnstileSiteKey = 站点由环境 ? undefined : (document.getElementById('设TS站点')?.value || '').trim();
  const 输入密钥 = 密钥由环境 ? '' : (document.getElementById('设TS密钥')?.value || '').trim();
  const 已有密钥 = Boolean(s.TurnstileSecret已配置);
  if (!站点由环境 && TurnstileSiteKey && !输入密钥 && !已有密钥) {
    提示('首次开启需同时填写 Site Key 和 Secret Key');
    return;
  }
  if (!站点由环境 && !TurnstileSiteKey && 输入密钥) {
    提示('Site Key 和 Secret Key 需要同时填写，或同时留空关闭');
    return;
  }
  const body = {};
  if (TurnstileSiteKey !== undefined) body.TurnstileSiteKey = TurnstileSiteKey;
  if (!密钥由环境) {
    if (输入密钥) body.TurnstileSecretKey = 输入密钥;
    else if (!TurnstileSiteKey) body.TurnstileSecretKey = '';
  }
  const r = await api('/api/settings', { method: 'POST', body });
  if (r.错误) { 提示(r.错误); return; }
  清理TS密钥定时();
  全局.settings = r;
  提示((r.TurnstileSiteKey && r.TurnstileSecret已配置) ? '人机验证已保存（下次登录生效）' : '人机验证已关闭');
  刷新设置详情();
};
window.关闭Turnstile = async function() {
  if (!await 询问确认('关闭人机验证', '确定清空密钥并关闭登录人机验证吗？')) return;
  const r = await api('/api/settings', { method: 'POST', body: { TurnstileSiteKey: '', TurnstileSecretKey: '' } });
  if (r.错误) { 提示(r.错误); return; }
  清理TS密钥定时();
  全局.settings = r;
  提示('人机验证已关闭');
  刷新设置详情();
};
function 渲染加密灾备面板HTML(s, 附加 = {}) {
  const 异地 = 附加.异地 || s.异地备份 || {};
  const 演练 = 附加.演练 || s.最近备份演练 || null;
  const 备份已解锁 = Boolean(s.自动备份已启用);
  const 上次 = s.上次手动备份 ? `上次下载：${转义(s.上次手动备份)}` : '尚未手动下载过完整备份';
  const 演练提示 = 演练
    ? (演练.通过
      ? `<span style="color:var(--ok-text)">通过（${转义(演练.时间 || '')} · ${转义(演练.文件名 || '')} · 影子审计 ${演练.审计通过数}/${演练.审计总数} 项）</span>`
      : `<span style="color:var(--danger-text)">异常（${转义(演练.时间 || '')}）：${转义(演练.错误 || '校验未通过')}</span>`)
    : '<span style="color:var(--次文字)">尚未执行过自动解密恢复演练</span>';
  const 同步提示 = 异地.lastSyncAt
    ? `<span style="color:${异地.lastSyncOk ? 'var(--ok-text)' : 'var(--danger-text)'}">最近同步（${转义(异地.lastSyncAt)}）：${转义(异地.lastSyncMsg || (异地.lastSyncOk ? '成功' : '失败'))}</span>`
    : '<span style="color:var(--次文字)">尚未同步过异地备份</span>';

  return `
    <div class="灾备双栏">
      <div class="高设卡 灾备子卡">
        <div class="高设卡头" style="margin-bottom:10px">
          <div>
            <h2>备份与附件加密主密钥 ${备份已解锁 ? '<span class="徽章 已核收">已解锁</span>' : '<span class="徽章">未解锁</span>'}</h2>
            <p>所有每日自动备份、合同附件及退房归档均采用 <code>scrypt + AES-256-GCM</code> 强加密存储。</p>
          </div>
        </div>
        <div class="灾备状态盒">
          <div class="灾备状态行"><span>内存密钥</span><b>${备份已解锁 ? '已载入（不写磁盘）' : '未加载（重启动后需输入）'}</b></div>
          <div class="灾备状态行"><span>自动备份与归档</span><span>${备份已解锁 ? '正常运行中' : '已暂停（不影响收租/抄表）'}</span></div>
          <div class="灾备状态行"><span>自动注入变量</span><code>BACKUP_KEY</code></div>
        </div>
        <div class="灾备卡底">
          <button type="button" class="btn" onclick="弹出备份密钥解锁(true)">${备份已解锁 ? '重新校验 / 更换密钥' : '输入密钥解锁'}</button>
        </div>
      </div>

      <div class="高设卡 灾备子卡">
        <div class="高设卡头" style="margin-bottom:10px">
          <div>
            <h2>整库备份、迁移与恢复演练</h2>
            <p>输入 ≥12 位口令生成整库密文迁移包（含账目、凭据与附件归档），支持自动解密自检。</p>
          </div>
        </div>
        <div class="灾备状态盒">
          <div class="灾备状态行"><span>手动完整备份</span><span>${上次}</span></div>
          <div class="灾备状态行"><span>最近恢复演练</span>${演练提示}</div>
        </div>
        <div class="灾备卡底 工具栏" style="margin:0">
          <button type="button" class="btn" onclick="导出加密备份弹窗()">导出加密备份</button>
          <input type="file" id="导入文件" accept=".json,application/json" style="display:none" onchange="导入数据(this.files[0]);this.value=''">
          <button type="button" class="btn 次" onclick="document.getElementById('导入文件').click()">导入数据备份</button>
          <button type="button" class="btn 次" onclick="运行备份恢复演练()">恢复演练校验</button>
        </div>
      </div>
    </div>

    <div class="高设卡">
      <div class="高设卡头" style="margin-bottom:12px">
        <div>
          <h2>自动异地加密备份（WebDAV）${异地.enabled ? ' <span class="徽章 已核收">已开启</span>' : ' <span class="徽章">可选</span>'}</h2>
          <p>每日自动备份完成后，自动将高强度密文包（<code>AES-256-GCM</code>）推送至坚果云 / Nextcloud / 自建 NAS，绝不传输明文。</p>
        </div>
        <label class="ai容灾胶囊" style="flex-shrink:0">
          <input type="checkbox" id="异地启用" ${异地.enabled ? 'checked' : ''}>
          <span class="ai拨杆轨"></span>
          <span>开启同步</span>
        </label>
      </div>
      <div class="表单 三列">
        <div class="字段"><label>WebDAV 目录地址</label><input id="异地地址" placeholder="如：https://dav.jianguoyun.com/dav/租房管家备份" value="${转义(异地.url || '')}"></div>
        <div class="字段"><label>账号</label><input id="异地用户" autocomplete="off" placeholder="WebDAV 用户名/邮箱" value="${转义(异地.username || '')}"></div>
        <div class="字段"><label>应用密码${异地.hasPassword ? '（已配置，留空保持不变）' : ''}</label><input id="异地密码" type="password" autocomplete="new-password" placeholder="${异地.hasPassword ? '••••••••••••' : 'WebDAV 授权密码'}"></div>
      </div>
      <div class="高设卡底">
        <span class="注">${同步提示}</span>
        <div class="工具栏" style="margin:0">
          <button type="button" class="btn 次" onclick="测试异地备份()">测试并立即同步</button>
          <button type="button" class="btn" onclick="保存异地备份()">保存异地配置</button>
        </div>
      </div>
    </div>`;
}

function 渲染回收站卡片HTML(回收站 = []) {
  return `
    <div class="高设卡">
      <div class="高设卡头" style="margin-bottom:12px">
        <div>
          <h2>误删回收站 <span style="color:var(--ink-3);font-weight:500">${回收站.length}</span></h2>
          <p>误删的支出、抄表、月租/日租账单、预缴、退房记录与备忘会隔离暂存 30 天（不参与任何算账统计，恢复前先过账务自检）。</p>
        </div>
        ${回收站.length ? `<button type="button" class="btn 次 行内" onclick="清空回收站()">清空回收站</button>` : ''}
      </div>
      <div class="高设表框"><table>
        <tr><th>类型</th><th>内容</th><th>删除时间</th><th class="高设操头">操作</th></tr>
        ${回收站.length ? 回收站.slice(0, 30).map(item => `<tr>
          <td><span class="徽章">${转义(item.类型 || '记录')}</span></td>
          <td><b>${转义(item.标题 || '—')}</b>${item.摘要 ? `<div style="color:var(--次文字);font-size:12px;margin-top:2px">${转义(item.摘要)}</div>` : ''}</td>
          <td style="color:var(--次文字);font-size:12.5px;white-space:nowrap">${转义(item.删除时间 || '')}</td>
          <td class="高设操列"><button type="button" class="文字链 主" data-id="${Number(item.回收id)}" onclick="恢复回收站项(Number(this.dataset.id))">恢复</button></td>
        </tr>`).join('') : '<tr><td colspan="4" class="空">回收站为空</td></tr>'}
      </table></div>
    </div>`;
}

function 渲染报表导出卡片HTML(s) {
  return `
    <div class="高设卡">
      <div class="高设卡头" style="margin-bottom:12px">
        <div>
          <h2>月度财务报表导出</h2>
          <p>选择月份和账单类型导出（UTF-8 BOM CSV，可用 Excel 直接打开；日租按天汇总、空置日亦保留完整日历行）。</p>
        </div>
      </div>
      <div class="工具栏">
        <input type="month" id="导月份" value="${转义(s.当前月份 || '')}">
        <select id="导类型" style="width:160px">
          <option value="月租" selected>月租账单</option>
          <option value="日租">日租账单</option>
          <option value="支出">支出账单</option>
          <option value="总账单">总账单</option>
          <option value="全部">全部账单</option>
        </select>
        <button type="button" class="btn" onclick="导出账单()">导出 CSV</button>
      </div>
      <div class="高设卡底 仅注"><span class="注">导出字段自动执行 Excel 公式注入安全转义，可直接用于财务留档或外部对账。</span></div>
    </div>`;
}

function 渲染底部备案卡片HTML(s) {
  return `
    <div class="高设卡">
      <div class="高设卡头">
        <div><h2>网站底部备案信息</h2><p>填写后自动展示在登录页和主界面底部（留空则不显示），仅保存在服务器数据文件中</p></div>
      </div>
      <div class="表单 两列">
        <div class="字段"><label>ICP 备案号</label><input id="设ICP备案" placeholder="如：粤ICP备2025487295号" value="${转义(s.ICP备案 || '')}"></div>
        <div class="字段"><label>公安联网备案号</label><input id="设公安备案" placeholder="如：粤公网安备44051302000259号" value="${转义(s.公安备案 || '')}"></div>
      </div>
      <div class="高设卡底">
        <span class="注">不提交到代码仓库</span>
        <button type="button" class="btn" onclick="保存备案信息()">保存备案信息</button>
      </div>
    </div>`;
}

window.切换高级页签 = function(页签) { 高级设置页签 = 归一化运营页签(页签); if (typeof 写入当前路由 === 'function') 写入当前路由(); 刷新设置详情(); };
function 规范日志项() {
  const ops = (日志原始缓存.操作日志 || []).map((x, idx) => ({
    uid: `op-${x.id || idx}-${x.时间 || ''}`,
    type: 'op',
    t: String(x.时间 || ''),
    action: String(x.动作 || '操作'),
    target: String(x.对象 || ''),
    summary: String(x.详情 || `${x.动作 || '操作'}${x.对象 ? '：' + x.对象 : ''}`),
    chips: [x.操作人 || '管理员'].filter(Boolean),
    detail: { 操作人: x.操作人 || '管理员', 对象: x.对象 || '—', 动作: x.动作 || '—' },
    raw: ''
  }));
  const errs = (日志原始缓存.系统错误日志 || []).map((x, idx) => {
    const info = String(x.信息 || '');
    const ipM = info.match(/IP:([^,\s)]+)/);
    const uaM = info.match(/UA:([^)]+)/);
    const chips = [x.来源 || 'server'];
    if (uaM && uaM[1]) {
      const ua = uaM[1];
      const os = /Android/i.test(ua) ? 'Android' : (/iPhone|iPad/i.test(ua) ? 'iOS' : (/Windows|Win/i.test(ua) ? 'Windows' : (/Linux/i.test(ua) ? 'Linux' : '')));
      const br = /Edg/i.test(ua) ? 'Edge' : (/Chrome/i.test(ua) ? 'Chrome' : (/Safari/i.test(ua) ? 'Safari' : ''));
      if (os || br) chips.push([os, br].filter(Boolean).join(' · '));
    }
    if (ipM && ipM[1]) chips.push(ipM[1]);
    const 次数 = Number(x.次数) || 1;
    if (次数 > 1) chips.push(`已合并 ${次数} 次`);
    return {
      uid: `err-${x.id || idx}-${x.时间 || ''}`,
      type: 'err',
      t: String(x.时间 || ''),
      action: x.来源 === 'turnstile-fe' ? '人机验证超时' : (x.来源 === 'login' ? '登录失败' : '系统报错'),
      target: String(x.路由 || ''),
      summary: info.split(' (IP:')[0] || info,
      chips,
      detail: {
        来源: x.来源 || 'server',
        路由: x.路由 || '—',
        ...(次数 > 1 ? { 累计次数: `${次数} 次`, 首次时间: x.首次时间 || x.时间 || '—' } : {}),
        ...(ipM ? { IP: ipM[1] } : {})
      },
      raw: [info, x.堆栈].filter(Boolean).join('\n')
    };
  });
  return [...errs, ...ops].sort((a, b) => b.t.localeCompare(a.t));
}
function 过滤后日志(all) {
  const q = 日志搜索.trim().toLowerCase();
  const ym = String(日志月份 || '').trim();
  return all.filter(e => {
    if (日志筛选 === '操作日志' && e.type !== 'op') return false;
    if (日志筛选 === '系统报错' && e.type !== 'err') return false;
    if (ym && !String(e.t || '').startsWith(ym)) return false;
    if (!q) return true;
    return [e.action, e.target, e.summary, e.t, ...(e.chips || []), ...Object.values(e.detail || {}), e.raw].join(' ').toLowerCase().includes(q);
  });
}
window.切日志筛选 = function(类) { 日志筛选 = 类; 日志页码 = 1; 写状态('日志筛选', 日志筛选); 写状态('日志页码', 日志页码); 重绘日志视图(); };
window.搜日志 = function(val) { 日志搜索 = val || ''; 日志页码 = 1; 写状态('日志搜索', 日志搜索); 写状态('日志页码', 日志页码); 重绘日志视图(); };
window.切日志月份 = function(val) { 日志月份 = String(val || '').slice(0, 7); 日志页码 = 1; 写状态('日志月份', 日志月份); 写状态('日志页码', 日志页码); 重绘日志视图(); };
window.改日志每页 = function(sz) {
  const firstIdx = (日志页码 - 1) * 日志每页;
  日志每页 = Number(sz) || 50;
  localStorage.setItem('日志每页', String(日志每页));
  日志页码 = Math.floor(firstIdx / 日志每页) + 1;
  写状态('日志页码', 日志页码);
  重绘日志视图();
};
window.跳日志页 = function(p) {
  const rows = 过滤后日志(规范日志项());
  const pages = Math.max(1, Math.ceil(rows.length / 日志每页));
  日志页码 = Math.min(Math.max(1, Number(p) || 1), pages);
  重绘日志视图();
};
window.切日志展开 = function(uid, ev) {
  if (ev && ev.target && ev.target.closest('.日志详情')) return;
  const sel = typeof window !== 'undefined' && window.getSelection ? String(window.getSelection() || '') : '';
  if (sel) return;
  if (日志展开集.has(uid)) 日志展开集.delete(uid);
  else 日志展开集.add(uid);
  const el = document.querySelector(`.日志条[data-uid="${CSS.escape ? CSS.escape(uid) : uid}"]`);
  if (el) el.classList.toggle('展开', 日志展开集.has(uid));
};
window.切日志菜单 = function(ev) {
  if (ev) ev.stopPropagation();
  const m = document.getElementById('日志更多菜单');
  if (!m) return;
  const 要开 = !m.classList.contains('开');
  m.classList.toggle('开', 要开);
  if (要开) {
    const 关 = () => { m.classList.remove('开'); document.removeEventListener('click', 关); };
    setTimeout(() => document.addEventListener('click', 关), 0);
  }
};
window.清空报错日志 = async function() {
  if (!await 询问确认('清空系统报错', '确定清空当前记录的所有系统报错日志吗？（操作审计日志不受影响）')) return;
  const r = await api('/api/logs/clear-errors', { method: 'POST' });
  if (r.错误) { 提示(r.错误); return; }
  提示('系统报错日志已清空');
  刷新设置详情();
};
window.清空操作日志 = async function() {
  if (!await 询问确认('清空操作日志', '确定清空所有操作审计日志吗？（系统报错日志不受影响）')) return;
  const r = await api('/api/logs/clear-ops', { method: 'POST' });
  if (r.错误) { 提示(r.错误); return; }
  提示('操作日志已清空');
  刷新设置详情();
};
window.清空全部日志 = async function() {
  if (!await 询问确认('清空全部日志', '确定清空所有操作审计日志和系统报错日志吗？清空后无法恢复。')) return;
  const r = await api('/api/logs/clear-all', { method: 'POST' });
  if (r.错误) { 提示(r.错误); return; }
  提示('全部日志已清空');
  刷新设置详情();
};
window.导出日志文件 = function(格式) {
  const rows = 过滤后日志(规范日志项());
  const m = document.getElementById('日志更多菜单');
  if (m) m.classList.remove('开');
  let blob, ext;
  if (格式 === 'csv') {
    const 转CSV = typeof 转CSV安全 === 'function' ? 转CSV安全 : (v => `"${String(v || '').replace(/"/g, '""')}"`);
    const 头 = ['时间', '类型', '动作', '对象/路由', '摘要', '原始详情'].map(转CSV).join(',');
    const 行 = rows.map(r => [r.t, r.type === 'err' ? '系统报错' : '操作日志', r.action, r.target, r.summary, r.raw].map(转CSV).join(','));
    blob = new Blob(['\uFEFF' + [头, ...行].join('\n')], { type: 'text/csv;charset=utf-8' });
    ext = 'csv';
  } else {
    blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json;charset=utf-8' });
    ext = 'json';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `租房管家-日志-${今天()}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
function 渲染日志HTML() {
  const all = 规范日志项();
  const ops = all.filter(x => x.type === 'op');
  const errs = all.filter(x => x.type === 'err');
  const 今日 = 今天();
  const 今日报错 = errs.filter(x => x.t.startsWith(今日)).length;
  const 最近报错 = errs.length ? errs[0].t.slice(11, 16) : '—';
  const rows = 过滤后日志(all);
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / 日志每页));
  if (日志页码 > pages) 日志页码 = pages;
  const start = (日志页码 - 1) * 日志每页;
  const slice = rows.slice(start, start + 日志每页);

  let 列表HTML = '';
  if (slice.length) {
    const groups = [];
    let lastDay = null;
    for (const e of slice) {
      const day = e.t.slice(0, 10) || '未知日期';
      if (day !== lastDay) { groups.push({ day, items: [] }); lastDay = day; }
      groups[groups.length - 1].items.push(e);
    }
    列表HTML = groups.map(g => {
      const label = g.day === 今日 ? '今天' : g.day.slice(5);
      const 条们 = g.items.map(e => {
        const isOpen = 日志展开集.has(e.uid);
        const badge = e.type === 'err' ? '<span class="日志标 err">系统报错</span>' : '<span class="日志标 op">操作</span>';
        const kv = Object.entries(e.detail || {}).map(([k, v]) => `<dt>${转义(k)}</dt><dd>${转义(v)}</dd>`).join('');
        return `<article class="日志条${isOpen ? ' 展开' : ''}" data-uid="${转义(e.uid)}" onclick="切日志展开('${转义(e.uid)}', event)">
          <div class="日志时">${转义(e.t.slice(11, 16))}<small>${转义(e.t.slice(5, 10))}</small></div>
          <div>
            <div class="日志头">${badge}<span class="日志动">${转义(e.action)}</span><span class="日志对">${转义(e.target)}</span></div>
            <div class="日志摘">${转义(e.summary)}</div>
            <div class="日志标贴">${(e.chips || []).map(c => `<span class="日志贴">${转义(c)}</span>`).join('')}</div>
          </div>
          <div class="日志详情">
            ${kv ? `<dl class="日志键表">${kv}</dl>` : ''}
            ${e.raw && e.raw !== e.summary ? `<div class="日志原文">${转义(e.raw)}</div>` : ''}
          </div>
        </article>`;
      }).join('');
      return `<div class="日志日分"><span>${转义(label)} · ${g.items.length} 条</span><span></span></div>${条们}`;
    }).join('');
  } else {
    列表HTML = '<div class="日志空">没有符合条件的日志</div>';
  }

  const nums = [...new Set([1, pages, 日志页码 - 1, 日志页码, 日志页码 + 1].filter(n => n >= 1 && n <= pages))].sort((a, b) => a - b);
  let 页码HTML = '';
  let prev = 0;
  for (const n of nums) {
    if (n - prev > 1) 页码HTML += '<span style="color:var(--ink-3);padding:0 2px">…</span>';
    页码HTML += `<button type="button" class="日志页钮${n === 日志页码 ? ' 选中' : ''}" onclick="跳日志页(${n})">${n}</button>`;
    prev = n;
  }

  return `
    <div class="日志概览四格">
      <div class="日志概卡"><div class="键"><i class="点" style="background:var(--info-text)"></i>操作日志</div><div class="值">${ops.length}<small>条 · 保留 300 条</small></div></div>
      <div class="日志概卡"><div class="键"><i class="点" style="background:var(--danger-text)"></i>系统报错</div><div class="值">${今日报错}<small>条 · 今天</small></div></div>
      <div class="日志概卡"><div class="键"><i class="点" style="background:var(--warn-text)"></i>最近报错</div><div class="值 文">${转义(最近报错)}</div></div>
      <div class="日志概卡"><div class="键"><i class="点" style="background:var(--ok-text)"></i>当前管理员</div><div class="值 文">${转义(日志原始缓存.用户名 || '管理员')}</div></div>
    </div>
    <div class="日志主卡">
      <div class="日志工具栏">
        <div class="日志顶行">
          <div class="日志分段">
            ${[['全部', all.length], ['操作日志', ops.length], ['系统报错', errs.length]].map(([k, n]) =>
              `<button type="button" class="${日志筛选 === k ? '选中' : ''}" onclick="切日志筛选('${k}')">${k === '操作日志' ? '操作' : (k === '系统报错' ? '报错' : '全部')} <span class="数">${n}</span></button>`
            ).join('')}
          </div>
          <div class="日志操作群">
            <button type="button" class="btn 次 行内" onclick="刷新设置详情()">刷新</button>
            <div class="日志更多">
              <button type="button" class="btn 次 行内" onclick="切日志菜单(event)">更多 ▾</button>
              <div class="日志菜单" id="日志更多菜单">
                <button type="button" onclick="导出日志文件('csv')">导出为 CSV</button>
                <button type="button" onclick="导出日志文件('json')">导出为 JSON</button>
                <hr>
                <button type="button" class="危" onclick="清空报错日志()">清空报错日志…</button>
                <button type="button" class="危" onclick="清空操作日志()">清空操作日志…</button>
                <button type="button" class="危" onclick="清空全部日志()">清空全部日志…</button>
              </div>
            </div>
          </div>
        </div>
        <div class="日志筛拼">
          <label class="日志搜索盒" style="flex:1">
            <span style="color:var(--ink-3);font-size:13px">⌕</span>
            <input id="日志搜框" placeholder="搜索房号、路径、动作、操作人或报错内容" value="${转义(日志搜索)}" oninput="搜日志(this.value)">
          </label>
          <div class="日志月筛盒">
            <input type="month" id="日志月筛" value="${转义(日志月份)}" onchange="切日志月份(this.value)" title="按月份筛选日志">
            ${日志月份 ? `<button type="button" class="淡操作链" onclick="切日志月份('')" title="查看全部月份">×</button>` : ''}
          </div>
        </div>
      </div>
      <div>${列表HTML}</div>
      <div class="日志分页">
        <div class="日志页尺">
          每页
          <div class="日志分段 小">
            ${[20, 50, 100, 500].map(sz => `<button type="button" class="${日志每页 === sz ? '选中' : ''}" onclick="改日志每页(${sz})">${sz}</button>`).join('')}
          </div>
          条
        </div>
        <div class="日志页导">
          <span class="日志页讯">${total === 0 ? '0 条' : `${start + 1}–${start + slice.length} / ${total} 条`}</span>
          <button type="button" class="日志页钮" ${日志页码 <= 1 ? 'disabled' : ''} onclick="跳日志页(1)" title="第一页">«</button>
          <button type="button" class="日志页钮" ${日志页码 <= 1 ? 'disabled' : ''} onclick="跳日志页(${日志页码 - 1})" title="上一页">‹</button>
          ${页码HTML}
          <button type="button" class="日志页钮" ${日志页码 >= pages ? 'disabled' : ''} onclick="跳日志页(${日志页码 + 1})" title="下一页">›</button>
          <button type="button" class="日志页钮" ${日志页码 >= pages ? 'disabled' : ''} onclick="跳日志页(${pages})" title="最后一页">»</button>
        </div>
      </div>
    </div>`;
}
function 重绘日志视图() {
  const 盒 = document.getElementById('日志视图容器');
  if (!盒) { 刷新设置详情(); return; }
  const active = document.activeElement && document.activeElement.id === '日志搜框';
  const pos = active ? document.activeElement.selectionStart : null;
  盒.innerHTML = 渲染日志HTML();
  if (active) {
    const inp = document.getElementById('日志搜框');
    if (inp) { inp.focus(); if (pos != null) inp.setSelectionRange(pos, pos); }
  }
}

// 运营配置：四分页卡片布局（账期与锁月 / 计费与成本 / 房源档案 / 报表导出）
async function 设置_参数() {
  const s = 全局.settings;
  高级设置页签 = 归一化运营页签(高级设置页签);
  const [房源, rooms, 房态包] = await Promise.all([
    api('/api/houses'),
    api('/api/rooms'),
    高级设置页签 === '房源档案' ? api('/api/roomstatus').catch(() => ({ 房间: [] })) : Promise.resolve({ 房间: [] })
  ]);
  const 在租集合 = new Set(rooms.filter(r => r.月租金 !== '' && r.月租金 != null).map(r => r.房号));
  const 日租态Map = new Map(((房态包 && 房态包.房间) || []).map(x => [x.房号, x]));
  const 分段 = (s.工资分段 || []).slice().sort((a, b) => String(a.起始月份).localeCompare(String(b.起始月份)));
  const 快照Map = new Map((全局.月度快照 || []).map(k => [k.月份, k]));
  // 写死导入的老历史总账单（如 2026-08 之前）无 bills/daily/transactions 实时明细，不列入「已锁定月份」
  const 实时月 = new Set([
    ...(全局.bills || []).map(b => b.月份),
    ...(全局.daily || []).map(d => String(d.日期 || '').slice(0, 7)),
    ...(全局.transactions || []).map(t => String(t.日期 || '').slice(0, 7))
  ].filter(Boolean));
  const 历史月集 = new Set([
    ...(全局.历史总账单 || []).map(h => h.月份).filter(m => 实时月.has(m)),
    ...快照Map.keys()
  ].filter(Boolean));
  const 锁定列表 = [...历史月集].sort().map(月份 => ({ 月份, 快照: 快照Map.get(月份) || null }));
  const 未锁数 = 锁定列表.length - 快照Map.size;

  const 页签列表 = ['账期与锁月', '计费与成本', '房源档案', '报表导出'];
  const 页头 = `
    <div class="高设页头">
      <div class="高设面包屑">设置 / 运营配置</div>
      <h1>运营配置</h1>
      <p>管理账期月结与锁定月份、全楼计费单价与底租摊销、房源档案清单及财务报表导出。</p>
    </div>
    <div class="高设页签栏">
      ${页签列表.map(t => `<button type="button" class="高设页签${高级设置页签 === t ? ' 激活' : ''}" onclick="切换高级页签('${t}')">${t}</button>`).join('')}
    </div>`;

  let 主体 = '';
  if (高级设置页签 === '账期与锁月') {
    主体 = `
      <div class="高设卡">
        <div class="高设卡头">
          <div><h2>当前月份</h2><p>账单默认录入的月份</p></div>
        </div>
        <div class="高设月行">
          <div class="日期微调">
            <button type="button" onclick="步进设月份(-1)" title="上月">‹</button>
            <span class="日期微调字"><span id="设月份字">${中文年月(s.当前月份)}</span><input id="设月份" type="month" value="${s.当前月份}" onchange="同步设月份字(this.value)"></span>
            <button type="button" onclick="步进设月份(1)" title="下月">›</button>
          </div>
          <button class="btn" onclick="保存设置()">保存</button>
          <span class="高设竖线"></span>
          <button class="btn 次" onclick="切下月()">切到下月</button>
        </div>
        <div class="高设卡底 仅注"><span class="注">切到下月时，本月账单会先固化进历史，之后不再随数据变动。</span></div>
      </div>

      ${锁定列表.length ? 折叠卡片('已锁定月', `
        <div class="锁月头">
          <h2 style="margin:0">已锁定月份</h2>
          <span class="锁月计数"><b>${快照Map.size}</b> 已锁${未锁数 > 0 ? ` · ${未锁数} 待锁` : ''}</span>
        </div>`, `
        <div class="锁月列表">${锁定列表.map(锁月卡HTML).join('')}</div>
        <p class="锁月脚注">2026-08 之前的历史汇总永久锁定，不在此列。</p>`) : ''}`;
  } else if (高级设置页签 === '计费与成本') {
    主体 = `
      <div class="高设卡">
        <div class="高设卡头">
          <div><h2>水电与钟点房默认价</h2><p>房间档案或钟点房留空时，自动使用以下默认值</p></div>
        </div>
        <div class="表单 三列">
          <div class="字段"><label>水费单价 <span class="高设单位">元/方</span></label><input id="设水价" type="number" step="0.01" min="0" value="${s.水价}"></div>
          <div class="字段"><label>电费单价 <span class="高设单位">元/度</span></label><input id="设电价" type="number" step="0.01" min="0" value="${s.电价}"></div>
          <div class="字段"><label>钟点房默认房费 <span class="高设单位">元</span></label><input id="设钟点价" type="number" step="0.01" min="0" value="${s.钟点房默认价 ?? 60}"></div>
          <div class="字段"><label>附件保留年限 <span class="高设单位">年</span></label><input id="设附件保留年限" type="number" step="1" min="1" max="20" value="${s.附件保留年限 ?? 3}"></div>
        </div>
        <div class="高设卡底">
          <span class="注">修改后仅影响之后新录入的数据</span>
          <button class="btn" onclick="保存参数变量()">保存默认价</button>
        </div>
      </div>

      <div class="高设卡">
        <div class="高设卡头">
          <div><h2>工资变量</h2><p>按起始月份分段生效，仅影响该月及之后的利润计算</p></div>
          <div class="高设卡右">未匹配到的月份按 0 计算</div>
        </div>
        <div class="高设表框"><table>
          <tr><th>起始月份</th><th class="数字">月工资</th><th class="高设操头">操作</th></tr>
          ${分段.map(x => `<tr>
            <td><b style="font-variant-numeric:tabular-nums">${转义(x.起始月份)}</b></td>
            <td class="数字" style="font-variant-numeric:tabular-nums">¥${数字(x.金额)}</td>
            <td class="高设操列">${行删钮HTML(`删除工资分段('${转义(x.起始月份)}')`)}</td>
          </tr>`).join('')}
          ${分段.length ? '' : '<tr><td colspan="3" class="空">还没有分段（工资按 0 算）</td></tr>'}
        </table></div>
        <div class="高设添行">
          <div class="字段"><label>起始月份</label><input id="新工资起始" type="month" value="${s.当前月份}"></div>
          <div class="字段"><label>月工资（元）</label><input id="新工资金额" type="number" placeholder="例如 4000"></div>
          <button class="btn 次" onclick="添加工资分段()">添加</button>
        </div>
      </div>

      <div class="高设卡">
        <div class="高设卡头">
          <div><h2>大房东底租成本变量</h2><p>按起始月份与交租周期摊销进每月「净利润」核算；支持半年度差额尾差自动补齐</p></div>
        </div>
        <div class="高设表框"><table>
          <tr><th>起始月份</th><th>分摊周期</th><th class="数字">周期总额</th><th class="数字">月均约</th><th class="高设操头">操作</th></tr>
          ${((Array.isArray(s.房租成本分段) && s.房租成本分段.length ? s.房租成本分段 : [{ 起始月份: '2023-03', 周期月数: 6, 总额: 150000 }, { 起始月份: '2026-09', 周期月数: 6, 总额: 110000 }]).slice().sort((a, b) => String(a.起始月份).localeCompare(String(b.起始月份)))).map(x => `<tr>
            <td><b style="font-variant-numeric:tabular-nums">${转义(x.起始月份)}</b></td>
            <td>每 ${Number(x.周期月数) || 6} 个月</td>
            <td class="数字" style="font-variant-numeric:tabular-nums">¥${数字(x.总额)}</td>
            <td class="数字" style="font-variant-numeric:tabular-nums;color:var(--次文字)">¥${数字((Number(x.总额) || 0) / Math.max(1, Number(x.周期月数) || 1))}</td>
            <td class="高设操列">${行删钮HTML(`删除房租分段('${转义(x.起始月份)}')`)}</td>
          </tr>`).join('')}
        </table></div>
        <div class="高设添行">
          <div class="字段"><label>起始月份</label><input id="新底租起始" type="month" value="${s.当前月份}"></div>
          <div class="字段"><label>分摊周期（月）</label><input id="新底租周期" type="number" min="1" max="24" value="6" placeholder="如 6"></div>
          <div class="字段"><label>周期总额（元）</label><input id="新底租总额" type="number" placeholder="例如 110000"></div>
          <button class="btn 次" onclick="添加房租分段()">添加</button>
        </div>
      </div>`;
  } else if (高级设置页签 === '报表导出') {
    主体 = 渲染报表导出卡片HTML(s);
  } else {
    主体 = `
      <div class="高设卡">
        <div class="高设卡头">
          <div><h2>房源档案 <span style="color:var(--ink-3);font-weight:500">${房源.length}</span></h2><p>全楼房号唯一清单，总览空置与房间档案均以此为准；在租、日租、自住房不可删除</p></div>
        </div>
        <div class="工具栏" style="margin-bottom:12px">
          <input id="新房号" placeholder="房号，如 1101" style="width:150px">
          <select id="新房型"><option>月租</option><option>日租</option><option>自住房</option></select>
          <button class="btn" onclick="添加房源()">添加房源</button>
          ${删除模式开关HTML('切换房源删除模式()', 房源删除模式)}
        </div>
        <div class="高设表框"><table>
          <tr><th>房号</th><th>房型</th><th>状态</th><th class="高设操头"></th></tr>
          ${房源.map(h => {
            const 在租 = 在租集合.has(h.房号);
            const 日态 = 日租态Map.get(h.房号);
            const 日占 = 日态 && 日态.状态 && 日态.状态 !== '空闲';
            const 房型 = h.房型 || '月租';
            const 房型类 = 房型 === '日租' ? '黄' : (房型 === '自住房' ? '紫' : '次');
            const 状态字 = 在租 ? '在租' : (日占 ? `日租${日态.状态}` : '<span style="color:var(--ink-3)">空置</span>');
            return `<tr>
              <td><b>${转义(h.房号)}</b></td>
              <td><button class="btn 行内 ${房型类}" data-room="${转义(h.房号)}" onclick="切换房型(${h.id},'${房型}',this.dataset.room)">${房型}</button></td>
              <td>${状态字}</td>
              <td class="高设操列">${房源删除模式 && !在租 && !日占 ? 行删钮HTML(`删除单个房源(${h.id},'${转义(h.房号)}')`) : ''}</td>
            </tr>`;
          }).join('')}
          ${房源.length ? '' : '<tr><td colspan="4" class="空">暂无房源，请先添加</td></tr>'}
        </table></div>
      </div>`;
  }

  return `<div class="高设容器">${页头}${主体}</div>`;
}
window.保存备案信息 = async function() {
  const ICP备案 = (document.getElementById('设ICP备案')?.value || '').trim();
  const 公安备案 = (document.getElementById('设公安备案')?.value || '').trim();
  const r = await api('/api/settings', { method: 'POST', body: { ICP备案, 公安备案 } });
  if (r.错误) { 提示(r.错误); return; }
  全局.settings = r;
  if (typeof 更新备案底栏 === 'function') 更新备案底栏();
  提示('备案信息已保存');
};
// 系统与维护：误删回收站 / 系统回归测试 / 运行与审计日志 / 关于与更新（含备案信息）
async function 设置_关于() {
  const [v, 回收包, 历史包, 日志数据, 账号] = await Promise.all([
    api('/api/version').catch(() => null),
    api('/api/recycle-bin').catch(() => null),
    api('/api/update/history').catch(() => null),
    api('/api/logs').catch(() => ({ 操作日志: [], 系统错误日志: [] })),
    api('/api/account').catch(() => ({ 用户名: '管理员' })),
  ]);
  if (v) 当前版本信息 = v;   // 拉不到（更新重启中）就沿用上一次的，别把版本号抹成「未知」
  if (历史包 && 历史包.ok) 更新历史缓存 = 历史包;
  日志原始缓存 = {
    操作日志: (日志数据 && 日志数据.操作日志) || [],
    系统错误日志: (日志数据 && 日志数据.系统错误日志) || [],
    用户名: (账号 && 账号.用户名) || '管理员'
  };
  const s = 全局.settings || {};
  const 回收站 = (回收包 && Array.isArray(回收包.列表)) ? 回收包.列表 : (Array.isArray(全局.回收站) ? 全局.回收站 : []);
  const 当前页签 = 归一化维护页签(关于页签);
  关于页签 = 当前页签;

  return `
    <div class="高设容器">
      <div class="高设页头">
        <div class="高设面包屑">设置 / 系统与维护</div>
        <h1>系统与维护</h1>
        <p>集中管理误删记录隔离恢复、全量沙箱回归自检、运行与操作审计日志及系统版本更新。</p>
      </div>
      <div class="高设页签栏">
        <button type="button" class="高设页签${当前页签 === 'recycle' ? ' 激活' : ''}" data-关于页签="recycle" onclick="切关于页签('recycle')">误删回收站${回收站.length ? ` <span class="页签微数">${回收站.length}</span>` : ''}</button>
        <button type="button" class="高设页签${当前页签 === 'test' ? ' 激活' : ''}" data-关于页签="test" onclick="切关于页签('test')">系统回归测试</button>
        <button type="button" class="高设页签${当前页签 === 'logs' ? ' 激活' : ''}" data-关于页签="logs" onclick="切关于页签('logs')">运行与审计日志</button>
        <button type="button" class="高设页签${当前页签 === 'about' ? ' 激活' : ''}" data-关于页签="about" onclick="切关于页签('about')">关于与更新</button>
      </div>

      <div data-关于面板="recycle" ${当前页签 === 'recycle' ? '' : 'hidden'}>
        ${渲染回收站卡片HTML(回收站)}
      </div>

      <div class="高设卡" data-关于面板="test" ${当前页签 === 'test' ? '' : 'hidden'}>
        <div class="高设卡头" style="margin-bottom:12px">
          <div>
            <h2>系统全量回归测试</h2>
            <p>在独立临时沙箱目录中端到端执行全部财务口径、换房隔离、日租预订、附件加密归档、AI 脱敏代理及真实账本只读影子审计（零触碰线上数据、不落盘测试日志）。</p>
          </div>
          <div class="回归页头操">
            <button type="button" class="btn" id="安全回归运行钮" onclick="运行安全页回归测试()">开始全量回归测试</button>
            <button type="button" class="btn 次" id="安全回归停止钮" onclick="停止安全页回归测试()" hidden>停止测试</button>
          </div>
        </div>
        <div class="回归套件条">
          <span class="徽章">核心财务与日租预订</span>
          <span class="徽章">附件加密与退房归档</span>
          <span class="徽章">快照与纯函数单测</span>
          <span class="徽章">真账整数分影子审计</span>
          <span class="徽章">安全加固 · 换房 · AI 代理</span>
        </div>
        <div id="安全回归状态" class="回归状态条">就绪 · 点击右上「开始全量回归测试」实时查看各检查项通过情况。</div>
        <div id="安全回归终端" class="核验终端 回归页终端">
          <div class="行"><span class="时">[就绪]</span><span class="info">等待启动隔离测试进程（约需 20–30 秒完成全部端到端校验）…</span></div>
        </div>
      </div>

      <div data-关于面板="logs" ${当前页签 === 'logs' ? '' : 'hidden'}>
        <div id="日志视图容器">${渲染日志HTML()}</div>
      </div>

      <div data-关于面板="about" ${当前页签 === 'about' ? '' : 'hidden'}>
        ${在线更新卡片()}
        ${渲染底部备案卡片HTML(s)}
      </div>
    </div>`;
}
window.切换主色调 = function(色调) {
  if (!主色调清单.some(x => x.名 === 色调)) return;
  localStorage.setItem('主色调_' + 取实际模式键(), 色调);
  应用主题();
  刷新设置详情();
};
window.切换主题 = function(新主题) {
  主题 = 新主题; localStorage.setItem('主题', 主题); 应用主题();
  if (typeof 外设草稿 === 'object' && 外设草稿) 外设草稿.theme = 新主题;
  if (typeof 外设快照 === 'object' && 外设快照) 外设快照.theme = 新主题;
  刷新设置详情();   // 只刷新右侧详情，按钮高亮跟着变
};
window.修改密码 = async function() {
  const 当前 = document.getElementById('密当前').value;
  const 用户名 = document.getElementById('密用户').value.trim();
  const 新密码 = document.getElementById('密新').value;
  const 确认密码 = document.getElementById('密新2').value;
  if (!当前) { 提示('请输入当前密码'); return; }
  if (!新密码 || 新密码.length < 8) { 提示('新密码至少 8 位'); return; }
  if (确认密码 !== 新密码) { 提示('两次输入的新密码不一致'); return; }   // 防打错，后端也再校验一次
  if (!await 询问确认('修改登录密码', `确定要把登录密码改掉吗？<br>改完将跳转到登录页面，需要用新密码重新登录。`)) return;
  const r = await api('/api/password', { method: 'POST', body: { 当前密码: 当前, 新用户名: 用户名, 新密码, 确认密码 } });
  if (r.错误) { 提示(r.错误); return; }
  提示('密码已修改，请使用新密码重新登录');
  setTimeout(() => location.replace('/login'), 900);
};
// 设置页里的操作一律只重绘右侧详情（别整页 渲染()，否则目录树跟着重建、页面会跳）
window.切换房源删除模式 = function() { 房源删除模式 = !房源删除模式; 房源选中.clear(); 刷新设置详情(); };
window.删除单个房源 = async function(id, 房号) {
  if (!await 询问确认('删除房源', `确定删除空置房源「${转义(房号)}」？`)) return;
  const r = await api(`/api/houses/${id}`, { method: 'DELETE' });
  if (r.错误) { 提示(r.错误); return; }
  提示(`已删除 ${房号}`); 刷新设置详情();
};
window.房源选中切换 = function(id, 选中) { 选中 ? 房源选中.add(id) : 房源选中.delete(id); 刷新设置详情(); };
window.房源全选 = function(全选) { 房源选中.clear(); if (全选) document.querySelectorAll('#设置详情 input[type="checkbox"][data-id]').forEach(c => 房源选中.add(Number(c.dataset.id))); 刷新设置详情(); };
window.批量删除房源 = async function() {
  if (!房源选中.size) { 提示('请先选中要删除的房源'); return; }
  if (!await 询问确认('批量删除房源', `确定删除选中的 ${房源选中.size} 间房源？（仅限空置房源）`)) return;
  let 成功 = 0;
  for (const id of [...房源选中]) {
    const r = await api(`/api/houses/${id}`, { method: 'DELETE' });
    if (!r.错误) 成功++;
  }
  房源选中.clear(); 提示(`已删除 ${成功} 间`); 刷新设置详情();
};
// 保存全楼默认水电单价与钟点房默认房费
window.保存参数变量 = async function() {
  const 水价 = Number(document.getElementById('设水价').value);
  const 电价 = Number(document.getElementById('设电价').value);
  const 钟点房默认价 = Number(document.getElementById('设钟点价').value);
  const 附件保留年限 = Math.round(Number(document.getElementById('设附件保留年限')?.value || 3));
  if (!(水价 > 0)) { 提示('水费单价要填大于 0 的数字'); return; }
  if (!(电价 > 0)) { 提示('电费单价要填大于 0 的数字'); return; }
  if (!(钟点房默认价 > 0)) { 提示('钟点房默认房费要填大于 0 的数字'); return; }
  if (!(附件保留年限 >= 1 && 附件保留年限 <= 20)) { 提示('附件保留年限请填 1 到 20 之间的整数'); return; }
  if (!await 询问确认('保存参数变量', `水费 ${精金额(水价)} 元/方、电费 ${精金额(电价)} 元/度、钟点房默认 ${精金额(钟点房默认价)} 元、附件保留 ${附件保留年限} 年。`)) return;
  const s = await api('/api/settings', { method: 'POST', body: { 水价, 电价, 钟点房默认价, 附件保留年限 } });
  if (s.错误) { 提示(s.错误); return; }
  全局.settings = s; 提示('已保存'); 刷新设置详情();
};
window.添加工资分段 = async function() {
  const 起始 = document.getElementById('新工资起始').value;
  const 金额 = Number(document.getElementById('新工资金额').value);
  if (!起始) { 提示('请选起始月份'); return; }
  if (!金额 || 金额 <= 0) { 提示('请输入有效的工资额'); return; }
  const 分段 = 全局.settings.工资分段 || [];
  const 已有 = 分段.find(x => x.起始月份 === 起始);
  const 新分段 = 已有 ? 分段.map(x => x.起始月份 === 起始 ? { 起始月份: 起始, 金额 } : x)
                     : [...分段, { 起始月份: 起始, 金额 }];
  const s = await api('/api/settings', { method: 'POST', body: { 工资分段: 新分段 } });
  if (!s || s.错误) { 提示((s && s.错误) || '保存工资分段失败'); return; }
  全局.settings = s; 提示('已保存'); 刷新设置详情();
};
window.删除工资分段 = async function(起始) {
  if (!await 询问确认('删除工资分段', `确定删除「${转义(起始)}」这个工资分段？`)) return;
  const 新分段 = (全局.settings.工资分段 || []).filter(x => x.起始月份 !== 起始);
  const s = await api('/api/settings', { method: 'POST', body: { 工资分段: 新分段 } });
  if (!s || s.错误) { 提示((s && s.错误) || '删除工资分段失败'); return; }
  全局.settings = s; 提示('已删除'); 刷新设置详情();
};
window.导出账单 = async function() {
  const 月 = document.getElementById('导月份').value;
  const 类型值 = document.getElementById('导类型').value;
  if (!月) { 提示('请选月份'); return; }
  if (!类型值) { 提示('请选导出类型'); return; }
  const 类型 = 类型值 === '全部' ? ['月租', '日租', '支出', '总账单'] : [类型值];
  const 块 = [];
  if (类型.includes('月租')) {
    const 账单 = await api(`/api/bills?month=${月}`);
    const 在租 = 账单.filter(b => b.状态 !== '未出租');
    const 表头 = ['房号', '交租日期', '房租', '新收押金', '管理费', '水费', '电费', '房间损耗', '欠费滚存', '实收', '欠款', '状态'];
    const 舍2 = v => Math.round((Number(v) || 0) * 100) / 100;
    const 行们 = [];
    for (const b of 在租) {
      const 实收额 = 舍2((Number(b.实收) || 0) + (Number(b.补缴) || 0) + (Number(b.新收押金) || 0) + (Number(b.预缴) || 0));
      行们.push([b.房号, b.交租日期 || '', b.房租已预缴 ? '已预缴' : b.房租, b.新收押金 || 0, b.管理费已预缴 ? '已预缴' : b.管理费, b.水费, b.电费, b.房间损耗 || 0, b.结转 || 0, 实收额, b.欠款 || 0, b.状态]);
      if (Array.isArray(b.前任退房)) {
        for (const p of b.前任退房) {
          const 前实收 = 舍2((Number(p.实收) || 0) + (Number(p.补缴) || 0) + (Number(p.新收押金) || 0) + (Number(p.预缴) || 0));
          if (前实收 === 0 && !p.退房日期) continue;
          行们.push([`${b.房号}（前任退房）`, p.退房日期 || '', p.房租 || 0, p.新收押金 || 0, p.管理费 || 0, p.水费 || 0, p.电费 || 0, p.房间损耗 || 0, p.结转 || 0, 前实收, 0, '已退房']);
        }
      }
    }
    块.push([['月租账单'], 表头, ...行们]);
  }
  if (类型.includes('日租')) {
    const daily = await api(`/api/daily?month=${月}`);
    // 图表模式：每行一天，横向每个单元格一个客户金额，末尾当日合计
    const 按日 = {};
    for (const d of daily) (按日[d.日期] = 按日[d.日期] || []).push(Number(d.金额) || 0);
    // 整月每天都出一行，没客人的那天后面各列留空（与页面显示一致）
    const 日期列表 = 月内日期们(月);
    const 最大客户数 = Math.max(1, ...日期列表.map(日 => (按日[日] || []).length));
    const 表头 = ['日期', ...Array.from({ length: 最大客户数 }, (_, i) => '客户' + (i + 1)), '当日合计'];
    const 行们 = 日期列表.map(日 => {
      const 金额们 = 按日[日] || [];
      if (!金额们.length) return [日, ...Array(最大客户数).fill(''), ''];
      return [日, ...金额们, ...Array(最大客户数 - 金额们.length).fill(''), 金额们.reduce((s, x) => s + x, 0)];
    });
    块.push([['日租账单（明细）'], 表头, ...行们]);
  }
  if (类型.includes('支出')) {
    const 支出 = await api(`/api/transactions?month=${月}`);
    const 行们 = 支出.map(t => [t.日期, t.事项, t.金额]);
    块.push([['支出账单'], ['日期', '事项', '金额'], ...行们]);
  }
  if (类型.includes('总账单')) {
    const s = await api(`/api/summary?month=${月}`);
    块.push([['总账单'], ['月份', '月租总收', '日租总收', '支出', '工资', '合计'], [月, s.月租已收, s.日租已收, s.支出, s.工资 || 0, s.合计]]);
  }
  const 单元格CSV = typeof 转CSV安全 === 'function' ? 转CSV安全 : (c => `"${String(c ?? '').replace(/"/g, '""')}"`);
  const csv = '\uFEFF' + 块.map(b => b.map(r => r.map(单元格CSV).join(',')).join('\n')).join('\n\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `账单导出_${月}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(a.href);
  提示('已导出 ' + 月);
};
window.弹出备份密钥解锁 = function(手动点击 = false) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
  if (!手动点击) {
    try { if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('备份解锁暂隐') === '1') return; } catch (e) {}
  }
  打开模态(`
    <h2>启用每日自动加密备份</h2>
    <p style="color:var(--次文字);font-size:13px;margin-bottom:12px">服务重启后内存中的自动备份密钥已清空。输入你的备份密钥（≥ 12 位）仅保存在服务器内存中（不写磁盘）；若暂不输入，<b>仅暂停自动备份，其它所有功能正常使用</b>。</p>
    <div class="表单">
      <div class="字段"><label>备份密钥（至少 12 位）</label>${密码框HTML('解备密钥', 'current-password')}</div>
    </div>
    <div class="模态底部">
      <button type="button" class="btn 次" onclick="暂隐备份解锁()">稍后再说</button>
      <button type="button" class="btn" onclick="提交备份密钥解锁()">解锁到内存</button>
    </div>`);
};

window.暂隐备份解锁 = function() {
  try { if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('备份解锁暂隐', '1'); } catch (e) {}
  关闭模态();
};

window.提交备份密钥解锁 = async function() {
  const 密钥 = ((document.getElementById('解备密钥') || {}).value || '').trim();
  if (密钥.length < 12) { 提示('备份密钥至少需要 12 位'); return; }
  const r = await api('/api/backup/unlock', { method: 'POST', body: { 密钥 } });
  if (r.错误) { 提示(r.错误); return; }
  if (全局 && 全局.settings) 全局.settings.自动备份已启用 = true;
  关闭模态();
  提示('自动备份密钥已加载到内存');
  if (当前页 === '设置') 刷新设置详情();
};

window.导出加密备份弹窗 = function() {
  打开模态(`
    <h2>导出加密完整备份</h2>
    <p style="color:var(--次文字);font-size:13px;margin-bottom:12px">请输入不少于 <b>12 位</b> 的加密口令。备份文件将以 <code>AES-256-GCM</code> 加密保存，<b>口令丢失将无法找回或解密</b>，请务必存入密码管理器。</p>
    <div class="表单">
      <div class="字段"><label>备份加密口令（至少 12 位）</label>${密码框HTML('导备口令', 'new-password')}</div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:13px;color:var(--次文字)"><input type="checkbox" id="导备含附件" checked> 包含附件与退租归档（文件较大；取消则只导出数据）</label>
      <div id="导备附件统计" style="margin-top:6px;font-size:12px;color:var(--次文字)"></div>
    </div>
    <div class="模态底部">
      <button type="button" class="btn 次" onclick="关闭模态()">取消</button>
      <button type="button" class="btn" onclick="执行加密备份导出()">加密并下载</button>
    </div>`);
  api('/api/attachments/stats').then(st => {
    const el = document.getElementById('导备附件统计');
    if (!el || !st || st.错误) return;
    const 字节 = Number(st.总字节) || 0;
    const mb = 字节 / 1024 / 1024;
    const 大小文本 = 字节 >= 1024 * 1024 ? `${mb.toFixed(1)} MB` : `${Math.round(字节 / 1024)} KB`;
    if (mb > 55) {
      el.style.color = 'var(--红)';
      el.textContent = `当前附件与归档共 ${st.文件数 || 0} 个文件（约 ${大小文本}），导出体积可能接近 100 MB 导入上限，建议取消勾选附件或先清理旧归档`;
    } else if (mb > 15) {
      el.style.color = 'var(--warn-text, #8a5a00)';
      el.textContent = `当前附件与归档共 ${st.文件数 || 0} 个文件（约 ${大小文本}），备份较大，请确认存储空间`;
    } else {
      el.textContent = `当前附件与归档共 ${st.文件数 || 0} 个文件（约 ${大小文本}）`;
    }
  }).catch(() => {});
};

window.执行加密备份导出 = async function(覆盖验密头) {
  const 口令 = (document.getElementById('导备口令') || {}).value || '';
  if (口令.length < 12) { 提示('加密口令至少需要 12 位'); return; }
  try {
    const reqHeaders = { 'Content-Type': 'application/json', ...(覆盖验密头 || {}) };
    const r = await fetch('/api/export', {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({ 口令, 含附件: (document.getElementById('导备含附件') || {}).checked !== false })
    });
    if (r.status === 401) { location.replace('/login'); return; }
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      if (r.status === 403 && err.需验证密码 === true && !覆盖验密头 && typeof 询问二次验证密码 === 'function') {
        const pwd = await 询问二次验证密码(err.错误 || '请输入当前登录密码确认');
        if (!pwd) { 提示('已取消导出'); return; }
        return 执行加密备份导出({ 'X-Confirm-Password': encodeURIComponent(pwd) });
      }
      提示(err.错误 || '导出失败');
      return;
    }
    const blob = await r.blob();
    const disp = r.headers.get('Content-Disposition') || '';
    const m = /filename="([^"]+)"/.exec(disp);
    const fname = m ? m[1] : `rental-full-backup.enc.json`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(a.href);
    关闭模态();
    if (typeof 触发手动备份下载 === 'function') 触发手动备份下载();
    else 提示('加密备份已下载，请妥善保存口令');
    if (当前页 === '设置') 刷新设置详情();
  } catch (e) {
    提示('导出失败：' + e.message);
  }
};

window.导入数据 = async function(文件) {
  if (!文件) return;
  const 内容 = await 文件.text();
  let 数据;
  try { 数据 = JSON.parse(内容); } catch (e) { 提示('文件不是有效的 JSON'); return; }
  if (数据 && 数据.类型 === '租房管家加密备份') {
    window._待导入加密包 = 数据;
    打开模态(`
      <h2>解密并导入备份</h2>
      <p style="color:var(--次文字);font-size:13px;margin-bottom:12px">检测到加密备份文件，请输入导出时的口令（若为自动备份，请输入服务端 <code>BACKUP_KEY</code>）。导入将覆盖当前所有数据！</p>
      <div class="表单">
        <div class="字段"><label>解密口令</label>${密码框HTML('导解口令', 'current-password')}</div>
      </div>
      <div class="模态底部">
        <button type="button" class="btn 次" onclick="关闭模态()">取消</button>
        <button type="button" class="btn" onclick="执行加密备份导入()">解密并覆盖导入</button>
      </div>`);
    return;
  }
  if (!await 询问确认('导入覆盖确认', '导入会覆盖当前所有数据，确定继续？建议先「导出」留个备份。')) return;
  const r = await api('/api/import', { method: 'POST', body: 数据, timeout: 0 });
  if (r.错误) { 提示(r.错误); return; }
  提示('数据已导入'); 全局 = await api('/api/all'); 渲染();
};

window.执行加密备份导入 = async function() {
  const 口令 = (document.getElementById('导解口令') || {}).value || '';
  if (!口令) { 提示('请输入解密口令'); return; }
  const 包 = window._待导入加密包;
  if (!包) { 关闭模态(); return; }
  const r = await api('/api/import', { method: 'POST', body: { 备份: 包, 口令 }, timeout: 0 });
  if (r.错误) { 提示(r.错误); return; }
  window._待导入加密包 = null;
  关闭模态();
  提示('加密备份已解密并导入'); 全局 = await api('/api/all'); 渲染();
};
window.同步设月份字 = function(v) {
  const z = document.getElementById('设月份字');
  if (z && v) z.textContent = 中文年月(v);
};
window.步进设月份 = function(差) {
  const inp = document.getElementById('设月份');
  if (!inp) return;
  const 新值 = typeof 加月 === 'function' ? 加月(inp.value || 全局.settings.当前月份, 差) : inp.value;
  inp.value = 新值;
  同步设月份字(新值);
};
window.保存设置 = async function() {
  const s = await api('/api/settings', { method: 'POST', body: { 当前月份: document.getElementById('设月份').value } });
  if (!s || s.错误) { 提示((s && s.错误) || '保存失败'); return; }
  全局.settings = s; 提示('已保存'); 渲染();
};
// 一键切到下月（进入前确认 + 命令行 5 步核验 + 核验全通后再二次确认才正式固化切月）
window.切下月 = async function(选项 = {}) {
  const 当前月 = 全局.settings.当前月份;
  const 下月 = 加月(当前月, 1);
  if (!选项.已确认启动 && !选项.忽略未抄表 && !选项.忽略风控) {
    const 确认启动 = await 询问确认(
      '确认开始切月核验？',
      `即将对 <b>${中文年月(当前月)}（${转义(当前月)}）</b> 执行全部账务与水电核验。<br><span style="color:var(--次文字);font-size:13px">前 5 步核验全部通过后，还会向您展示待锁定汇总并请您再次确认，确认后才会正式锁定本月并切至 ${中文年月(下月)}。</span>`
    );
    if (!确认启动) return;
  }
  打开模态(`
    <h2>切月自动化核验：${转义(当前月)} → ${转义(下月)}</h2>
    <div id="切月终端" class="核验终端"></div>
    <div id="切月终端底栏" class="核算底栏"><button type="button" class="btn 次" onclick="关闭模态()">关闭</button></div>`);
  const 终端 = document.getElementById('切月终端');
  const 底栏 = document.getElementById('切月终端底栏');
  const 打行 = (级别, 文) => {
    if (!终端) return;
    const t = new Date().toTimeString().slice(0, 8);
    终端.insertAdjacentHTML('beforeend', `<div class="行"><span class="时">[${t}]</span><span class="${级别}">${文}</span></div>`);
    终端.scrollTop = 终端.scrollHeight;
  };
  const 停顿 = ms => new Promise(r => setTimeout(r, ms));

  打行('info', `> 开始核验 ${转义(当前月)} 账目...`);
  await 停顿(140);
  const 核 = await api('/api/audit-month', { method: 'POST', body: { 月份: 当前月 } });
  if (核 && 核.错误) { 打行('err', `✕ 核验接口报错：${转义(核.错误)}`); return; }

  // [1/6] 欠款与滚存检查（强拦截）
  打行('info', `[1/6] 检查本月欠款与滚存状态...`);
  await 停顿(120);
  if (核.欠款房 && 核.欠款房.length) {
    打行('err', `✕ 未通过：仍有 ${核.欠款房.length} 间房欠款未处理（${核.欠款房.map(x => `${转义(x.房号)} 欠¥${x.欠}`).join('，')}）`);
    底栏.innerHTML = `<button type="button" class="btn 次" onclick="关闭模态()">关闭</button><button type="button" class="btn 次" data-ai诊键="${转义(构造AI诊断Key(当前月, ''))}" onclick="触发AI核算诊断('${转义(当前月)}','')">${有AI诊断缓存(当前月, '') ? '✨ 查看诊断' : '✨ 智能归因'}</button><button type="button" class="btn" onclick="关闭模态();前往修改月份('月租','${转义(当前月)}')">去处理欠款</button>`;
    return;
  }
  打行('ok', `✓ [1/6] 全部房间已结清或已欠费滚存`);

  // [2/6] 未抄表在租房检查
  打行('info', `[2/6] 检查本月是否漏抄表...`);
  await 停顿(120);
  const 未抄 = 核.未抄表房 || [];
  if (未抄.length && !选项.忽略未抄表) {
    打行('err', `✕ 发现 ${未抄.length} 间在租房本月未抄表（${未抄.map(x => 转义(x.房号)).join('、')}），直接切月会导致本月实收 0 被锁死！`);
    底栏.innerHTML = `<button type="button" class="btn 次" onclick="关闭模态()">关闭</button>
      <button type="button" class="btn 次" onclick="切下月({已确认启动:true,忽略未抄表:true,忽略风控:${!!选项.忽略风控}})">确认忽略未抄表并继续</button>
      <button type="button" class="btn" onclick="关闭模态();前往修改月份('抄表','${转义(当前月)}')">去抄表</button>`;
    return;
  }
  打行(未抄.length ? 'warn' : 'ok', 未抄.length ? `⚠ [2/6] 已手动忽略 ${未抄.length} 间未抄表房` : `✓ [2/6] 所有在租房均已抄表或为新租房`);

  // [3/6] 第1条：逐房应付 vs 实收+欠款（强拦截）
  打行('info', `[3/6] 第1条核验：重算房租/管理费/水电/损耗 vs 实收与欠款...`);
  await 停顿(120);
  if (!核.第一条通过) {
    打行('err', `✕ 第1条未通过：发现 ${核.第一条异常.length} 间房实收与应付不符：`);
    for (const f of 核.第一条异常) 打行('err', `  · ${转义(f.房号)}：${转义(f.问题)}`);
    底栏.innerHTML = `<button type="button" class="btn 次" onclick="关闭模态()">关闭</button><button type="button" class="btn 次" data-ai诊键="${转义(构造AI诊断Key(当前月, ''))}" onclick="触发AI核算诊断('${转义(当前月)}','')">${有AI诊断缓存(当前月, '') ? '✨ 查看诊断' : '✨ 智能归因'}</button><button type="button" class="btn" onclick="核算月('${转义(当前月)}')">打开问题房间修正</button>`;
    return;
  }
  打行('ok', `✓ [3/6] 第1条核验通过（逐房应付与实收/欠款完全一致）`);

  // [4/6] 综合风控检查：待划押金 / 退房倒补 / 结转核对 / 退房结算差异 / 交租日异常 / 疑似重复流水
  打行('info', `[4/6] 综合风控核验（待划押金 / 退房倒补 / 结转核对 / 交租日 / 疑似重复流水 / 总账单）...`);
  await 停顿(120);
  const 风控项 = [];
  for (const d of (核.待划押金房 || [])) 风控项.push(`待划押金：${转义(d.房号)} 尚待补 ¥${d.待补押金 + d.待补房卡押金}（本月可划 ¥${d.可划}）`);
  for (const t of (核.退房倒补 || [])) 风控项.push(`退房倒补未结清：${转义(t.房号)}（${转义(t.日期)}）租客应补 ¥${t.应补}`);
  for (const c of ((核.结转核对 && 核.结转核对.行) || [])) 风控项.push(`结转核对：${转义(c.房号)} 上月转下月 ¥${c.上月转下月} vs 本月结转 ¥${c.本月结转}`);
  for (const s of (核.退房结算差异 || [])) 风控项.push(`退房结算差异：${转义(s.房号)} 旧 ¥${s.旧} → 新 ¥${s.新}`);
  for (const r of (核.交租日异常 || [])) 风控项.push(`交租日串号：${转义(r.房号)} ${转义(r.说明)}`);
  for (const dup of (核.疑似重复流水 || [])) 风控项.push(`疑似重复流水[${转义(dup.类型)}]：${转义(dup.摘要)}`);
  if (核.当月换房 && 核.当月换房.length) {
    打行('info', `  · 检测到本月换房 ${核.当月换房.length} 笔（${核.当月换房.map(x => `${转义(x.原房号)}→${转义(x.新房号)}`).join('、')}），已关联新旧房历史边界与结转衔接`);
  }
  if (风控项.length && !选项.忽略风控) {
    打行('warn', `⚠ 发现 ${风控项.length} 项待确认风险：`);
    for (const w of 风控项) 打行('warn', `  · ${w}`);
    底栏.innerHTML = `<button type="button" class="btn 次" onclick="关闭模态()">关闭</button>
      <button type="button" class="btn 次" onclick="核算月('${转义(当前月)}')">打开核算处理</button>
      <button type="button" class="btn" onclick="切下月({已确认启动:true,忽略未抄表:${!!选项.忽略未抄表},忽略风控:true})">已知晓，继续切月 →</button>`;
    return;
  }
  打行('ok', `✓ [4/6] 综合风控与总账单核对通过（月租 ¥${核.新汇总.月租} / 日租 ¥${核.新汇总.日租} / 支出 ¥${核.新汇总.支出}）`);

  // [5/6] 独立整数分影子审计（S1~S8）
  打行('info', `[5/6] 独立整数分影子审计（S1~S8：总分平 / 横平 / 纵平 / 退房流水 / 押金 / 换房 / 押金防重 / 主键日期）...`);
  await 停顿(120);
  const 影 = 核.影子审计 || { ok: true, 通过数: 0, 检查明细: [], 异常: [] };
  for (const item of (影.检查明细 || [])) {
    打行(item.ok ? 'ok' : 'err', item.ok ? `  ✓ ${转义(item.名称)}` : `  ✕ ${转义(item.名称)}：${转义(item.错误 || '')}`);
  }
  if (!影.ok) {
    打行('err', `✕ [5/6] 独立影子审计发现 ${(影.异常 || []).length} 项异常，已拦截切月！`);
    底栏.innerHTML = `<button type="button" class="btn 次" onclick="关闭模态()">关闭</button><button type="button" class="btn 次" data-ai诊键="${转义(构造AI诊断Key(当前月, ''))}" onclick="触发AI核算诊断('${转义(当前月)}','')">${有AI诊断缓存(当前月, '') ? '✨ 查看诊断' : '✨ 智能归因'}</button><button type="button" class="btn" onclick="核算月('${转义(当前月)}')">去核算检查</button>`;
    return;
  }
  打行('ok', `✓ [5/6] 独立影子审计 ${影.通过数 || 8} 项全部通过`);

  // 第二道保护：核验全部通过后暂停，展示待锁定总账请用户最终确认后再执行固化与切月
  打行('info', `--------------------------------`);
  打行('ok', `★ 前 5 步核验与 ${影.通过数 || 8} 项影子审计全部通过！`);
  打行('info', `  待固化汇总：月租 ¥${核.新汇总.月租} · 日租 ¥${核.新汇总.日租} · 支出 ¥${核.新汇总.支出}`);
  打行('warn', `⚠ 请最后核对无误后点击下方「确认无误，锁定并切至 ${转义(下月)}」，切月后 ${转义(当前月)} 将自动锁定。`);
  底栏.innerHTML = `<button type="button" class="btn 次" onclick="关闭模态()">取消（暂不切月）</button>
    <button type="button" class="btn" id="确认切月固化钮" onclick="确认执行切月固化('${转义(当前月)}','${转义(下月)}',${!!选项.忽略未抄表},${!!选项.忽略风控})">确认无误，锁定并切至 ${转义(下月)} →</button>`;
};

window.确认执行切月固化 = async function(当前月, 下月, 忽略未抄表, 忽略风控) {
  const 终端 = document.getElementById('切月终端');
  const 底栏 = document.getElementById('切月终端底栏');
  const 打行 = (级别, 文) => {
    if (!终端) return;
    const t = new Date().toTimeString().slice(0, 8);
    终端.insertAdjacentHTML('beforeend', `<div class="行"><span class="时">[${t}]</span><span class="${级别}">${文}</span></div>`);
    终端.scrollTop = 终端.scrollHeight;
  };
  const 按钮 = document.getElementById('确认切月固化钮');
  if (按钮) { 按钮.disabled = true; 按钮.textContent = '正在固化切月...'; }

  // [6/6] 执行固化与自检，确认自检 100% 一致后再切到下月
  打行('info', `[6/6] 正在固化 ${转义(当前月)} 至历史总账单与月度快照并执行自检...`);
  const r = await api('/api/settle', { method: 'POST', body: { 月份: 当前月, 忽略未抄表: !!忽略未抄表, 忽略重复流水: !!忽略风控 } });
  if (r && r.错误) {
    打行('err', `✕ 固化失败（未切月）：${转义(r.错误)}`);
    if (底栏) 底栏.innerHTML = `<button type="button" class="btn 次" onclick="关闭模态()">关闭</button><button type="button" class="btn" onclick="核算月('${转义(当前月)}')">去核算检查</button>`;
    return;
  }
  if (r.自检 && !r.自检.通过) {
    打行('err', `✕ 自检发现差异（已拦截切月）：${r.自检.差异列表.map(转义).join('；')}`);
    if (底栏) 底栏.innerHTML = `<button type="button" class="btn 次" onclick="关闭模态()">关闭</button><button type="button" class="btn" onclick="核算月('${转义(当前月)}')">去核算检查</button>`;
    return;
  }
  const sr = await api('/api/settings', { method: 'POST', body: { 当前月份: 下月 } });
  if (sr && sr.错误) {
    打行('err', `✕ 切换当前月份失败：${转义(sr.错误)}`);
    if (底栏) 底栏.innerHTML = `<button type="button" class="btn 次" onclick="关闭模态()">关闭</button>`;
    return;
  }
  全局 = await api('/api/all');
  打行('ok', `✓ [6/6] 固化完成，数据自检 100% 一致！`);
  打行('ok', `★ 已成功切换至 ${转义(下月)}，${转义(当前月)} 已锁定。`);
  if (底栏) 底栏.innerHTML = `<button type="button" class="btn" onclick="关闭模态();渲染()">完成</button>`;
};
// 解锁某月：只删掉快照，不重算历史总账单；改完后需先「核算」再「锁定」
window.解锁月 = async function(月份) {
  if (!(await 询问确认('解锁这个月？', `解锁 ${月份} 后，仅解除锁定（不会立即重算历史总账单）。<br>可在下方快捷入口修改该月数据，改完点「核算」确认差异后再「锁定」。`))) return;
  const r = await api('/api/unlock', { method: 'POST', body: { 月份 } });
  if (r && r.错误) { 提示(r.错误); return; }
  全局 = await api('/api/all'); 提示(`已解锁 ${月份}`); 刷新设置详情();
};
// 快捷跳转到对应页面并自动定位到目标月份
window.前往修改月份 = async function(目标页, 月份) {
  if (目标页 === '月租') {
    写状态('汇总月份', 月份);
    if (typeof 汇总月份 !== 'undefined') 汇总月份 = 月份;
  } else if (目标页 === '账单') {
    写状态('账单搜索范围', '整月');
    写状态('账单指定月', 月份);
    写状态('账单搜索房号', '');
    if (typeof 账单搜索范围 !== 'undefined') 账单搜索范围 = '整月';
    if (typeof 账单指定月 !== 'undefined') 账单指定月 = 月份;
    if (typeof 账单搜索房号 !== 'undefined') 账单搜索房号 = '';
  } else if (目标页 === '抄表') {
    写状态('抄表月筛选', 月份);
    写状态('抄表页', 1);
    if (typeof 抄表月筛选 !== 'undefined') 抄表月筛选 = 月份;
    if (typeof 抄表页 !== 'undefined') 抄表页 = 1;
  } else if (目标页 === '日租') {
    写状态('日租趋势月', 月份);
    if (typeof 日租趋势月 !== 'undefined') 日租趋势月 = 月份;
  } else if (目标页 === '收支') {
    写状态('支出月份', 月份);
    if (typeof 支出月份 !== 'undefined') 支出月份 = 月份;
  }
  当前页 = 目标页;
  if (typeof 写入当前路由 === 'function') 写入当前路由();
  if (typeof 同步导航高亮 === 'function') 同步导航高亮();
  if (typeof 更新当前页标题 === 'function') 更新当前页标题();
  await 渲染();
  window.scrollTo(0, 0);
};

// 核算某月（只读试算）：差异只看财务金额；状态变化（在住→退房等）是正常的，不展示。
// 修正区：月租（含押金、房卡押金、水电读数）、日租、支出。金额改为 0 即删除（日租/支出）。
let 核算当前页签 = '月租';
let 核算只看差异 = true;
let 核算滚动位置 = 0;
let _当前核算会话 = null;
let _核算写队列 = Promise.resolve();
if (typeof window !== 'undefined') window._核算正在取消 = false;
function 排队核算写(任务) {
  const 下个 = _核算写队列.then(任务, 任务);
  _核算写队列 = 下个.catch(() => {});
  return 下个;
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !window._已绑核算离开回滚) {
  window._已绑核算离开回滚 = true;
  window.addEventListener('pagehide', () => {
    if (_当前核算会话 && _当前核算会话.token && typeof fetch === 'function') {
      try {
        fetch('/api/audit-month/session/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: _当前核算会话.token }),
          keepalive: true,
        }).catch(() => {});
      } catch (e) {}
    }
  });
}

const 核算数 = n => Math.round((Number(n) || 0) * 100) / 100;
const 核算元 = n => '¥' + 核算数(n);
const 核算符号 = n => (核算数(n) > 0 ? '+' : '') + 核算数(n);
const 核算天数 = 月份 => { const [y, m] = 月份.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const 核算排序 = (a, b) => String(a.日期 || '').localeCompare(String(b.日期 || '')) || String(a.房号 || '').localeCompare(String(b.房号 || ''), 'zh-Hans-CN', { numeric: true });
const 核算刷新 = 月份 => {
  if (window._核算正在取消) return Promise.resolve();
  核算滚动位置 = document.querySelector('.核算内容')?.scrollTop || 0;
  return 核算月(月份);
};

window.核算切换页签 = function(月份, 页签) { 核算当前页签 = 页签; 核算滚动位置 = 0; return 核算月(月份); };
window.核算切只看差异 = function(月份) { 核算只看差异 = !核算只看差异; 核算滚动位置 = 0; return 核算月(月份); };

// 格子输入：金额类输入框
const 核算输 = (值, 事件) => `<input class="核算输" type="number" step="0.01" value="${值 ?? ''}" onchange="${事件}">`;
const 核算只 = (文字, 标题 = '') => `<span class="核算只读"${标题 ? ` title="${转义(标题)}"` : ''}>${文字}</span>`;
const 核算格 = 内容 => `<span class="核算格">${内容}</span>`;
const 核算用量 = (本, 上) => (上 === '' || 上 == null ? '—' : 核算数((Number(本) || 0) - (Number(上) || 0)));

// 分项说明：「变了什么」+「怎么办」。系统只能对比解锁前后两个数字，不记录是哪次操作改的。
const 核算分项说明 = {
  实收: { 办: '若是录错，在下方「月租」把实收改回解锁前的数字；若数字正确，点「确定核算结果」' },
  补缴: { 办: '补缴不在本页修改。若是录错，去录入补缴的地方改回；若正确，点「确定核算结果」' },
  新收押金: { 办: '若是录错，在下方「月租」改押金或房卡押金；若正确，点「确定核算结果」' },
  预缴: { 办: '去「房间」页核对预缴记录。若是正确的，点「确定核算结果」' },
};
const 核算分项名 = { 实收: '实收', 补缴: '追缴补缴', 新收押金: '新收押金', 预缴: '预缴' };

// 返回 { 文: 变了什么, 办: 怎么办 }
function 核算原因(f) {
  if (f.无快照) return { 文: '解锁前快照里没有这间房（之后新增的房间）', 办: '点「确定核算结果」即可纳入' };
  if (f.无现算) return { 文: '现在这间房已经没有账单（可能已退房或被删）', 办: '若是误删，需到对应页面恢复；若确认无误，点「确定核算结果」' };
  if (!f.分项差 || !f.分项差.length) return { 文: '收款各项前后相同，但合计不同', 办: '需要核对数据；如确认无误，点「确定核算结果」' };
  const 文 = f.分项差.map(x => `${核算分项名[x.项] || x.项} ${核算元(x.旧)} → ${核算元(x.新)}（${核算符号(核算数(x.新) -核算数(x.旧))}）`).join('；');
  const 办 = [...new Set(f.分项差.map(x => (核算分项说明[x.项] || {}).办).filter(Boolean))].join('；');
  return { 文, 办 };
}

function 核算差异区(核, 金额差) {
  if (!核.有参考快照) return '<div class="核算空">没有解锁前快照，无法逐房对比。</div>';
  if (!金额差.length) return '<div class="核算空">各房金额与解锁前快照一致。</div>';
  if (核.快照不一致 || 核算数(核.新汇总.月租 - 核.旧汇总.月租) !== 0) {
    const 简 = 金额差.map(f => `<div class="核算差简"><b>${转义(f.房号)}</b><span>月租账单 ${核算元(f.旧合计)} → 现算 ${核算元(f.新合计)}</span><span class="核算差额 ${核算数(f.差额) > 0 ? '正' : '负'}">${核算符号(f.差额)}</span></div>`).join('');
    return `<div class="核算解释">三个数字不同，差在下面这些房间（月租账单 vs 现算）。若月租账单是对的，点「以月租账单为准」；若现算是对的，点「确定核算结果」。</div>${简}`;
  }
  const 合计 = 金额差.reduce((s, f) => s + (Number(f.差额) || 0), 0);
  const 汇总差 = 核算数(核.新汇总.月租 - 核.旧汇总.月租);
  const 余 = 核算数(汇总差 - 合计);
  const 项 = 金额差.map(f => {
    const 原因 = 核算原因(f);
    return `<div class="核算差项">
      <div class="核算差头">
        <b>${转义(f.房号)}</b>
        <span class="核算差额 ${核算数(f.差额) > 0 ? '正' : '负'}">差额 ${核算符号(f.差额)}</span>
        <span class="核算小">解锁前 ${核算元(f.旧合计)} → 现在 ${核算元(f.新合计)}</span>
      </div>
      <div class="核算原因">变了什么：${原因.文}</div>
      <div class="核算建议">怎么办：${原因.办}</div>
    </div>`;
  }).join('');
  const 余提示 = Math.abs(余) > 0.01
    ? `<div class="核算余"><b>还有 ${核算符号(余)} 没有对应到具体房间</b><br>月租汇总相对历史总账单变了 ${核算符号(汇总差)}，其中 ${核算符号(合计)} 对应到上面的房间。剩下的常见原因：已退房房间的收款不在逐房列表里，或历史总账单本身和解锁前快照不一致。<br>怎么办：金额合理就点「确定核算结果」；不合理就去「退房」或「月租」页核对该月已退房房间的收款。</div>`
    : '';
  return `<div class="核算解释">「解锁前」是上次锁定时这间房的收款合计（实收 + 追缴补缴 + 新收押金 + 预缴）；「现在」是按当前数据重新算出的合计。系统只能对比这两个数字，不记录是哪次操作改的。</div>${项}${余提示}`;
}

function 核算月租区(月份, 逐房行, 差异map, 第一条异常Map, 只看, 房间表, 抄表表) {
  const 异常优先 = b => 第一条异常Map.has(b.房号) || 差异map.has(b.房号);
  const 行 = 逐房行.filter(b => !只看 || 异常优先(b));
  if (!行.length) return '<div class="核算空">没有需要修改的房间</div>';
  const 月 = 转义(月份);
  // 异常房间排在最前面，方便一眼定位
  行.sort((a, b) => (第一条异常Map.has(b.房号) ? 1 : 0) - (第一条异常Map.has(a.房号) ? 1 : 0));
  const 字段 = (名, 内容) => `<label class="核算字段"><span>${名}</span>${内容}</label>`;
  const 体 = 行.map((b, idx) => {
    const 错 = 第一条异常Map.get(b.房号);
    const 差 = 差异map.get(b.房号);
    const 已发 = b.已发送 ? 'true' : 'false';
    const 房号 = 转义(b.房号);
    const 房 = 房间表.get(b.房号);
    const 可改押金 = !!(房 && (房.租客姓名 || (房.月租金 !== '' && 房.月租金 != null)) && String(房.入住日 || '').slice(0, 7) === 月份 && (!房.换入日 || String(房.换入日).slice(0, 7) <= 月份));
    const 押金 = 可改押金
      ? `<input class="核算输" type="number" step="0.01" value="${房.押金 ?? ''}" data-room="${房号}" onchange="核算改押金(this.dataset.room,'${月}','押金',this.value,${已发})">`
      : '';
    const 表 = 抄表表.get(b.房号);
    const 水读 = 表 ? 核算输(表.水表 ?? '', `核算改记录('meters',${Number(表.id)},'水表',this.value,'${月}')`) : 核算只('未抄表');
    const 电读 = 表 ? 核算输(表.电表 ?? '', `核算改记录('meters',${Number(表.id)},'电表',this.value,'${月}')`) : 核算只('未抄表');
    const 原因 = 差 ? 核算原因(差) : null;
    const 结转 = Number(b.结转) || 0;
    const 补缴 = Number(b.补缴) || 0;
    const 欠款 = Number(b.转下月 || b.欠款) || 0;
    const 需诊断 = Boolean(错 || 差);
    return `<div class="核算房卡${错 ? ' 异常' : (差 ? ' 有差' : '')}">
      <div class="核算房头">
        <b>${房号}</b>
        <span class="核算小">${转义(b.状态 || '')}</span>
        ${错 ? `<span class="核算错标">实收与应付不符</span>` : ''}
        <span class="核算应付">应付 ${b.应付租金 == null ? '—' : 核算元(b.应付租金)}</span>
        ${需诊断 ? `<button type="button" class="核算详情钮 ai轻钮" data-ai诊键="${转义(构造AI诊断Key(月份, b.房号))}" data-room="${房号}" onclick="触发AI核算诊断('${月}',this.dataset.room)">${有AI诊断缓存(月份, b.房号) ? '✨ 查看诊断' : '✨ 智能诊断'}</button>` : ''}
        <button type="button" class="核算详情钮" data-room="${房号}" onclick="核算房详情(this.dataset.room,'${月}')">详情 / 修改</button>
      </div>
      <div class="核算明细条">
        <span>房租 <b>${核算元(b.房租 || 0)}</b></span>
        <span>管理费 <b>${核算元(b.管理费 || 0)}</b></span>
        <span>水费 <b>${核算元(b.水费 || 0)}</b></span>
        <span>电费 <b>${核算元(b.电费 || 0)}</b></span>
        ${结转 > 0 ? `<span>结转 <b>${核算元(结转)}</b></span>` : ''}
        <span>实收 <b>${核算元(b.实收 || 0)}</b></span>
        ${补缴 > 0 ? `<span>补缴 <b>${核算元(补缴)}</b></span>` : ''}
        ${欠款 > 0 ? `<span>欠款 <b>${核算元(欠款)}</b></span>` : ''}
      </div>
      ${错 ? `<div class="核算错条"><div class="核算段落">✕ <b>第1条核验未通过：</b>${转义(错.问题)}</div>${错.解析 ? `<div class="核算解析"><div class="核算段落"><b>💡 原因解析</b></div>${转义(错.解析).split('\n').filter(x => x.trim()).map(x => `<div class="核算段落">${x}</div>`).join('')}</div>` : ''}</div>` : ''}
      ${!错 && 原因 ? `<div class="核算月差"><div class="核算原因">变动：${原因.文}</div><div class="核算建议">建议：${原因.办}</div></div>` : ''}
    </div>`;
  }).join('');
  return `<div class="核算房卡列">${体}</div>`;
}

// 下一级弹窗：上下两份对比 —— 上：原样灰色只读租客账单（优先取发送快照/解锁前快照）；下：全部参数可改的新账单
window.核算房详情 = async function(房号, 月份) {
  const [全, 逐房原始] = await Promise.all([
    api('/api/all'),
    api(`/api/bills?month=${encodeURIComponent(月份)}`)
  ]);
  const b = (Array.isArray(逐房原始) ? 逐房原始 : []).find(x => x.房号 === 房号);
  if (!b) { 提示(`未找到 ${房号} 在 ${月份} 的账单`); return; }
  const 房间 = (全.rooms || []).find(r => r.房号 === 房号);
  const 账单记 = (全.bills || []).find(x => x.房号 === 房号 && x.月份 === 月份) || {};
  const 表 = (全.meters || []).filter(m => m.房号 === 房号 && String(m.日期 || '').startsWith(月份)).sort(核算排序).pop();
  const 解锁前 = 全.解锁前快照 && 全.解锁前快照[月份] && Array.isArray(全.解锁前快照[月份].账单)
    ? 全.解锁前快照[月份].账单.find(x => x.房号 === 房号) : null;
  // 原样只读账单：优先取「已发送给租客的发送快照」，其次「解锁前快照」，再其次当前实时账单
  const 原 = (b.已发送 && b.发送快照) ? b.发送快照 : (解锁前 || b);
  const 原来源 = (b.已发送 && b.发送快照) ? '发送给租客的原账单快照（只读）' : (解锁前 ? '解锁前原账单快照（只读）' : '当前账单只读参考');

  const 月 = 转义(月份), 房 = 转义(房号);
  const 已发 = b.已发送 ? 'true' : 'false';
  const 可改押金 = !!(房间 && (房间.租客姓名 || (房间.月租金 !== '' && 房间.月租金 != null)) && String(房间.入住日 || '').slice(0, 7) === 月份 && (!房间.换入日 || String(房间.换入日).slice(0, 7) <= 月份));
  const 水上 = b.上月水底 ?? (表 ? 表.上月水表 : '—');
  const 电上 = b.上月电底 ?? (表 ? 表.上月电表 : '—');

  const 水上文 = 水上 ?? '—', 电上文 = 电上 ?? '—';
  const 水本 = b.本月水底 ?? (表 ? 表.水表 : null);
  const 电本 = b.本月电底 ?? (表 ? 表.电表 : null);
  const 核 = await api('/api/audit-month', { method: 'POST', body: { 月份 } }).catch(() => null);
  const 错 = ((核 && 核.第一条异常) || []).find(x => x.房号 === 房号) || null;
  const 偏移月 = (m, d) => {
    const [y, mm] = String(m).split('-').map(Number);
    const dt = new Date(Date.UTC(y, mm - 1 + d, 1));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const 上月 = 偏移月(月份, -1), 下月 = 偏移月(月份, 1);
  const 联动下月 = window._核算联动下月 !== false;

  const 初始草稿 = {
    房号, 月份, 已发送: !!b.已发送, 可改押金,
    表id: 表 ? Number(表.id) : null,
    上月水表: 表 ? (表.上月水表 ?? '') : '',
    水表: 表 ? (表.水表 ?? '') : '',
    水费单价: b.水费单价 ?? '',
    上月电表: 表 ? (表.上月电表 ?? '') : '',
    电表: 表 ? (表.电表 ?? '') : '',
    电费单价: b.电费单价 ?? '',
    月租覆盖: 账单记.月租覆盖 != null ? 账单记.月租覆盖 : (b.房租 ?? ''),
    管理费覆盖: 账单记.管理费覆盖 != null ? 账单记.管理费覆盖 : (b.管理费 ?? ''),
    结转: 账单记.结转 ?? b.结转 ?? 0,
    转下月: 账单记.转下月 || '',
    损耗说明: b.损耗说明 || '',
    房间损耗: b.房间损耗 || '',
    押金: 可改押金 ? (房间.押金 ?? '') : '',
    房卡押金: 可改押金 ? (房间.房卡押金 ?? '') : '',
    交租日: b.交租日 || (b.交租日期 ? Number(String(b.交租日期).slice(8, 10)) : ''),
    实收: b.实收 || '',
    补缴: 账单记.补缴 || '',
    强制: !!账单记.强制,
    平账: !!账单记.平账,
    同步下月结转: 联动下月,
    原始房租值: b.房租 ?? '',
    原始管理费值: b.管理费 ?? '',
    有月租覆盖: 账单记.月租覆盖 != null,
    有管理费覆盖: 账单记.管理费覆盖 != null,
  };
  window._房详原值 = { ...初始草稿 };
  window._房详草稿 = { ...初始草稿 };

  const 图标水 = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/></svg>`;
  const 图标电 = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
  const 图标房 = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9 21v-6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v6"/></svg>`;
  const 图标表 = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="20" x="4" y="2" rx="2"/><line x1="8" x2="16" y1="6" y2="6"/><line x1="8" x2="16" y1="10" y2="10"/><path d="M8 14h2"/><path d="M14 14h2"/><path d="M8 18h2"/><path d="M14 18h2"/></svg>`;
  const 图标钱 = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></svg>`;

  // 顶部原账单快照卡片：浅灰底色区隔，左侧原应付（下附抄表后实收/抄表前追缴），右侧三卡 + 结转/滚存/其它小字
  const 原卡 = `
    <div class="房详原卡">
      <div class="房详原主">
        <div class="房详原左">
          <span class="房详原标">原应付金额</span>
          <b class="房详原额">${原.应付租金 == null ? '—' : 核算元(原.应付租金)}</b>
          <div class="房详原副">发送后实收 <b>${核算元(原.实收 || 0)}</b> · 发送前追缴 <b>${核算元(原.补缴 || 0)}</b></div>
        </div>
        <div class="房详原右">
          <div class="房详原格">
            <div class="房详原项卡">
              <div class="房详项头"><span class="房详图">${图标水}</span><span>水费</span></div>
              <b>${核算元(原.水费 || 0)}</b>
              <em>${原.本月水底 != null ? `${原.上月水底 ?? '—'}→${原.本月水底}（${原.用水量 ?? 0}方×${原.水费单价 ?? '—'}）` : '未抄/免算'}</em>
            </div>
            <div class="房详原项卡">
              <div class="房详项头"><span class="房详图">${图标电}</span><span>电费</span></div>
              <b>${核算元(原.电费 || 0)}</b>
              <em>${原.本月电底 != null ? `${原.上月电底 ?? '—'}→${原.本月电底}（${原.用电量 ?? 0}度×${原.电费单价 ?? '—'}）` : '未抄/免算'}</em>
            </div>
            <div class="房详原项卡">
              <div class="房详项头"><span class="房详图">${图标房}</span><span>房租 / 管理费</span></div>
              <b>${核算元(原.房租 || 0)} / ${核算元(原.管理费 || 0)}</b>
            </div>
          </div>
          <div class="房详原总">结转 <b>${核算元(原.结转 || 0)}</b> · 滚存 <b>${核算元(原.转下月 || 0)}</b> · 其它 <b>${核算元(原.房间损耗 || 0)}</b>${原.损耗说明 ? `（${转义(原.损耗说明)}）` : ''}</div>
        </div>
      </div>
    </div>`;

  // 中部：三张独立卡片（1. 水电抄表与单价；2. 租金、结转与其它费用；3. 收款与状态）—— 仅修改内存草稿，点「保存修改」才落盘
  const 水上格 = 表 ? `<input class="房详表输" type="number" step="0.01" value="${水上 ?? ''}" oninput="核算草稿改('上月水表',this.value);核算刷新水电预览()">` : `<div class="房详表静">${水上文}</div>`;
  const 水本格 = 表 ? `<input class="房详表输" type="number" step="0.01" value="${水本 ?? ''}" oninput="核算草稿改('水表',this.value);核算刷新水电预览()">` : `<div class="房详表静">${水本 ?? '未抄'}</div>`;
  const 水价格 = `<input class="房详表输" type="number" step="0.01" value="${b.水费单价 ?? ''}" oninput="核算草稿改('水费单价',this.value);核算刷新水电预览()">`;
  const 电上格 = 表 ? `<input class="房详表输" type="number" step="0.01" value="${电上 ?? ''}" oninput="核算草稿改('上月电表',this.value);核算刷新水电预览()">` : `<div class="房详表静">${电上文}</div>`;
  const 电本格 = 表 ? `<input class="房详表输" type="number" step="0.01" value="${电本 ?? ''}" oninput="核算草稿改('电表',this.value);核算刷新水电预览()">` : `<div class="房详表静">${电本 ?? '未抄'}</div>`;
  const 电价格 = `<input class="房详表输" type="number" step="0.01" value="${b.电费单价 ?? ''}" oninput="核算草稿改('电费单价',this.value);核算刷新水电预览()">`;

  const 新卡 = `
    <div class="房详分卡列">
      <div class="房详分卡">
        <div class="房详区头">
          <div class="房详区题"><span class="房详区徽">${图标表}</span><b>水电抄表与单价</b></div>
          <span class="房详小" id="房详水电总览">水 ${b.用水量 ?? 核算用量(表?.水表, 水上)} 方 = <b>${核算元(b.水费 || 0)}</b> ｜ 电 ${b.用电量 ?? 核算用量(表?.电表, 电上)} 度 = <b>${核算元(b.电费 || 0)}</b></span>
        </div>
        <div class="房详表双卡">
          <div class="房详表子卡">
            <div class="房详表子头"><span class="房详图">${图标水}</span><b>水表</b><span class="房详表小计" id="房详水小计">${b.用水量 ?? 核算用量(表?.水表, 水上)} 方 · <b>${核算元(b.水费 || 0)}</b></span></div>
            <div class="房详表三格">
              <label class="房详项"><span>上期</span>${水上格}</label>
              <label class="房详项"><span>本期</span>${水本格}</label>
              <label class="房详项"><span>单价</span>${水价格}</label>
            </div>
          </div>
          <div class="房详表子卡">
            <div class="房详表子头"><span class="房详图">${图标电}</span><b>电表</b><span class="房详表小计" id="房详电小计">${b.用电量 ?? 核算用量(表?.电表, 电上)} 度 · <b>${核算元(b.电费 || 0)}</b></span></div>
            <div class="房详表三格">
              <label class="房详项"><span>上期</span>${电上格}</label>
              <label class="房详项"><span>本期</span>${电本格}</label>
              <label class="房详项"><span>单价</span>${电价格}</label>
            </div>
          </div>
        </div>
      </div>

      <div class="房详分卡">
        <div class="房详区头">
          <div class="房详区题"><span class="房详区徽">${图标房}</span><b>租金、结转与其它费用</b></div>
          <label class="房详滑开关 ${联动下月 ? '开' : ''}">
            <input type="checkbox" ${联动下月 ? 'checked' : ''} onchange="window._核算联动下月=this.checked;核算草稿改('同步下月结转',this.checked);this.closest('.房详滑开关').classList.toggle('开',this.checked)">
            <span class="房详滑轨"><i></i></span>
            <span class="房详滑字">改滚存时自动同步 ${下月} 结转</span>
          </label>
        </div>
        <div class="房详网格4">
          <label class="房详项"><span>本月租金${账单记.月租覆盖 != null ? ' *' : ''}</span><input class="房详框" type="number" step="0.01" value="${b.房租 ?? ''}" oninput="核算草稿改('月租覆盖',this.value)"></label>
          <label class="房详项"><span>管理费${账单记.管理费覆盖 != null ? ' *' : ''}</span><input class="房详框" type="number" step="0.01" value="${b.管理费 ?? ''}" oninput="核算草稿改('管理费覆盖',this.value)"></label>
          <label class="房详项"><span>上月结转</span><input class="房详框" type="number" step="0.01" value="${账单记.结转 ?? b.结转 ?? 0}" oninput="核算草稿改('结转',this.value)"></label>
          <label class="房详项"><span>欠费滚存（转下月）</span><input class="房详框 强" type="number" step="0.01" value="${账单记.转下月 || ''}" placeholder="0" oninput="核算草稿改('转下月',this.value)"></label>
        </div>
        <div class="${可改押金 ? '房详网格4' : '房详网格次行'}">
          <label class="房详项"><span>其它说明</span><input class="房详框" type="text" value="${转义(b.损耗说明 || '')}" placeholder="备注（如退减/维修/损耗说明）" oninput="核算草稿改('损耗说明',this.value)"></label>
          <label class="房详项"><span>其它金额</span><input class="房详框" type="number" step="0.01" value="${b.房间损耗 || ''}" placeholder="0" oninput="核算草稿改('房间损耗',this.value)"></label>
          ${可改押金 ? `<label class="房详项"><span>押金（入住月应付）</span><input class="房详框" type="number" step="0.01" value="${房间.押金 ?? ''}" oninput="核算草稿改('押金',this.value)"></label>
          <label class="房详项"><span>房卡押金</span><input class="房详框" type="number" step="0.01" value="${房间.房卡押金 ?? ''}" oninput="核算草稿改('房卡押金',this.value)"></label>` : ''}
        </div>
      </div>

      <div class="房详分卡">
        <div class="房详区头">
          <div class="房详区题"><span class="房详区徽">${图标钱}</span><b>收款与状态</b></div>
          <span class="房详小">改单月房租/管理费不影响房间档案</span>
        </div>
        <div class="房详网格3">
          <label class="房详项"><span>本月交租日（1–31号）${账单记.交租日覆盖 ? ' *' : ''}</span><input class="房详框" type="number" min="1" max="31" value="${b.交租日 || (b.交租日期 ? Number(String(b.交租日期).slice(8, 10)) : '')}" placeholder="如 15" oninput="核算草稿改('交租日',this.value)"></label>
          <label class="房详项"><span>本月实收（发送后）</span><input class="房详框 强" type="number" step="0.01" value="${b.实收 || ''}" placeholder="0" oninput="核算草稿改('实收',this.value)"></label>
          <label class="房详项"><span>结转补缴（发送前/追缴）</span><input class="房详框 强" type="number" step="0.01" value="${账单记.补缴 || ''}" placeholder="0" oninput="核算草稿改('补缴',this.value)"></label>
        </div>
        <div class="房详开关行">
          ${Number(b.补收押金) > 0 ? `<button type="button" class="btn 次 小" style="margin-right:auto" data-room="${房}" data-month="${月}" onclick="撤销划转押金(this.dataset.room,this.dataset.month,()=>核算房详情(this.dataset.room,this.dataset.month))">撤销划入押金（¥${数字(b.补收押金)}）</button>` : ''}
          <label class="房详胶囊开关 ${账单记.强制 ? '开' : ''}"><input type="checkbox" ${账单记.强制 ? 'checked' : ''} onchange="核算草稿改('强制',this.checked);this.closest('.房详胶囊开关').classList.toggle('开',this.checked)"><span>强制核收（已结清）</span></label>
          <label class="房详胶囊开关 ${账单记.平账 ? '开' : ''}"><input type="checkbox" ${账单记.平账 ? 'checked' : ''} onchange="核算草稿改('平账',this.checked);this.closest('.房详胶囊开关').classList.toggle('开',this.checked)"><span>平账（抹平差额）</span></label>
        </div>
      </div>
    </div>`;

  const 核验 = 错
    ? `<div class="房详核条 错">
         <div class="房详核头"><b>✕ 未通过</b><span>本月应付 ${b.应付租金 == null ? '—' : 核算元(b.应付租金)} ｜ 已收 ${核算元(b.已收 || 0)} ｜ 滚存 ${核算元(b.转下月 || 0)}</span><button type="button" class="btn 次 小" style="margin-left:auto" data-ai诊键="${转义(构造AI诊断Key(月份, 房号))}" data-month="${月}" data-room="${房}" onclick="触发AI核算诊断(this.dataset.month,this.dataset.room)">${有AI诊断缓存(月份, 房号) ? '✨ 查看诊断' : '✨ 智能归因诊断'}</button></div>
         <div class="房详核文">${转义(错.问题)}</div>
         ${错.解析 ? `<div class="房详核解">${转义(错.解析)}</div>` : ''}
       </div>`
    : `<div class="房详核条 对">
         <div class="房详核头"><b>✓ 第 1 条核验通过</b><span>本月应付 ${b.应付租金 == null ? '—' : 核算元(b.应付租金)} ｜ 已收 ${核算元(b.已收 || 0)} ｜ 滚存 ${核算元(b.转下月 || 0)}</span>${解锁前 ? `<button type="button" class="btn 次 小" style="margin-left:auto" data-ai诊键="${转义(构造AI诊断Key(月份, 房号))}" data-month="${月}" data-room="${房}" onclick="触发AI核算诊断(this.dataset.month,this.dataset.room)">${有AI诊断缓存(月份, 房号) ? '✨ 查看解读' : '✨ 智能解读改动'}</button>` : ''}</div>
       </div>`;

  打开模态(`
    <div class="房详新壳">
      <div class="房详顶栏">
        <div class="房详标组">
          <div class="房详标行">
            <h2 style="margin:0">${房}</h2>
            <span class="房详状态标">${转义(b.状态 || '')}</span>
            ${b.租客 ? `<span class="房详小">${转义(b.租客)}</span>` : ''}
          </div>
          <div class="房详副题">账单结算与收款管理</div>
        </div>
        <div class="房详切月">
          <button type="button" class="房详月钮" data-room="${房}" data-month="${上月}" onclick="核算房详情(this.dataset.room,this.dataset.month)">← ${上月}</button>
          <span class="房详当前月">${月}</span>
          <button type="button" class="房详月钮" data-room="${房}" data-month="${下月}" onclick="核算房详情(this.dataset.room,this.dataset.month)">${下月} →</button>
        </div>
      </div>
      ${原卡}
      ${新卡}
      ${核验}
      <div class="房详底栏">
        <button type="button" class="btn 次" data-room="${房}" data-month="${下月}" onclick="核算房详情(this.dataset.room,this.dataset.month)">改下月（${下月}）</button>
        <button type="button" class="btn 次" data-month="${月}" onclick="核算月(this.dataset.month)">返回</button>
        <button type="button" class="btn" data-room="${房}" data-month="${月}" onclick="核算保存房详(this.dataset.room,this.dataset.month)">保存修改</button>
      </div>
    </div>`);

};
window.核算草稿改 = function(字段, 值) {
  if (!window._房详草稿) return;
  window._房详草稿[字段] = 值;
};
window.核算刷新水电预览 = function() {
  const g = window._房详草稿;
  if (!g) return;
  const 水用 = Math.max(0, Math.round(((Number(g.水表) || 0) - (Number(g.上月水表) || 0)) * 100) / 100);
  const 电用 = Math.max(0, Math.round(((Number(g.电表) || 0) - (Number(g.上月电表) || 0)) * 100) / 100);
  const 水费 = Math.round(水用 * (Number(g.水费单价) || 0) * 100) / 100;
  const 电费 = Math.round(电用 * (Number(g.电费单价) || 0) * 100) / 100;
  const s1 = document.getElementById('房详水小计');
  const s2 = document.getElementById('房详电小计');
  const s0 = document.getElementById('房详水电总览');
  if (s1 && g.表id) s1.innerHTML = `${水用} 方 · <b>${核算元(水费)}</b>`;
  if (s2 && g.表id) s2.innerHTML = `${电用} 度 · <b>${核算元(电费)}</b>`;
  if (s0 && g.表id) s0.innerHTML = `水 ${水用} 方 = <b>${核算元(水费)}</b> ｜ 电 ${电用} 度 = <b>${核算元(电费)}</b>`;
};
window.核算保存房详 = function(房号, 月份) {
  return 排队核算写(async () => {
    const 原 = window._房详原值 || {};
    const 草 = window._房详草稿 || {};
    const 等 = (a, b) => String(a ?? '') === String(b ?? '');

    const 改抄表 = 草.表id && (!等(草.上月水表, 原.上月水表) || !等(草.水表, 原.水表) || !等(草.上月电表, 原.上月电表) || !等(草.电表, 原.电表));
    const 改房租 = !等(草.月租覆盖, 原.月租覆盖);
    const 改管理 = !等(草.管理费覆盖, 原.管理费覆盖);
    const 改水价 = !等(草.水费单价, 原.水费单价);
    const 改电价 = !等(草.电费单价, 原.电费单价);
    const 改损耗 = !等(草.房间损耗, 原.房间损耗);
    const 改说明 = !等(草.损耗说明, 原.损耗说明);
    const 改实收 = !等(草.实收, 原.实收);
    const 改强制 = !!草.强制 !== !!原.强制;
    const 改平账 = !!草.平账 !== !!原.平账;
    const 改结转 = !等(草.结转, 原.结转);
    const 改补缴 = !等(草.补缴, 原.补缴);
    const 改滚存 = !等(草.转下月, 原.转下月);
    const 改押金 = 草.可改押金 && (!等(草.押金, 原.押金) || !等(草.房卡押金, 原.房卡押金));
    const 改交租 = !等(草.交租日, 原.交租日);

    const 有变动 = 改抄表 || 改房租 || 改管理 || 改水价 || 改电价 || 改损耗 || 改说明 || 改实收 || 改强制 || 改平账 || 改结转 || 改补缴 || 改滚存 || 改押金 || 改交租;
    if (!有变动) return 核算月(月份);

    if (改交租) {
      const 日 = Math.round(Number(草.交租日));
      if (!(日 >= 1 && 日 <= 31)) { 提示('交租日须为 1–31 号'); return; }
    }
    if (改抄表 && [草.上月水表, 草.水表, 草.上月电表, 草.电表].some(v => v === '' || v == null)) {
      提示('水电度数不能为空'); return;
    }
    if (改押金 && (草.押金 === '' || 草.房卡押金 === '')) {
      提示('押金不能为空，请输入数字'); return;
    }

    const 需撤 = 草.已发送 && 全局.settings && 月份 === 全局.settings.当前月份 &&
      (改抄表 || 改房租 || 改管理 || 改水价 || 改电价 || 改损耗 || 改说明 || 改实收 || 改结转 || 改补缴 || 改滚存 || 改押金);
    if (需撤) {
      if (!(await 询问确认('修改后需重新发送', `${转义(房号)}　${月份} 账单已发送给租客。保存修改后账单会回到「待发送」。`))) return;
      const u = await api('/api/bills/unsent', { method: 'POST', body: { 房号, 月份 } });
      if (u && u.错误) { 提示(u.错误); return; }
    }

    if (改抄表) {
      const 体 = { 核算修正: true };
      if (!等(草.上月水表, 原.上月水表)) 体.上月水表 = Number(草.上月水表);
      if (!等(草.水表, 原.水表)) 体.水表 = Number(草.水表);
      if (!等(草.上月电表, 原.上月电表)) 体.上月电表 = Number(草.上月电表);
      if (!等(草.电表, 原.电表)) 体.电表 = Number(草.电表);
      const r = await api(`/api/meters/${草.表id}`, { method: 'PUT', body: 体 });
      if (r && r.错误) { 提示(r.错误); return; }
    }
    if (改押金) {
      const 体 = { 月份, 核算修正: true };
      if (!等(草.押金, 原.押金)) 体.押金 = Number(草.押金) || 0;
      if (!等(草.房卡押金, 原.房卡押金)) 体.房卡押金 = Number(草.房卡押金) || 0;
      const r = await api(`/api/audit/deposit/${encodeURIComponent(房号)}`, { method: 'PUT', body: 体 });
      if (r && r.错误) { 提示(r.错误); return; }
    }
    if (改交租) {
      const r = await api('/api/audit/fix-rentday', { method: 'POST', body: { 月份, 房号, 日: Math.round(Number(草.交租日)) } });
      if (r && r.错误) { 提示(r.错误); return; }
    }
    if (改房租 || 改管理 || 改水价 || 改电价 || 改损耗 || 改说明 || 改实收 || 改强制 || 改平账) {
      const 体 = { 房号, 月份 };
      if (改房租) 体.月租覆盖 = 草.月租覆盖 === '' ? '' : Number(草.月租覆盖);
      if (改管理) 体.管理费覆盖 = 草.管理费覆盖 === '' ? '' : Number(草.管理费覆盖);
      if (改水价) 体.水费单价 = 草.水费单价 === '' ? '' : Number(草.水费单价);
      if (改电价) 体.电费单价 = 草.电费单价 === '' ? '' : Number(草.电费单价);
      if (改损耗) 体.房间损耗 = Number(草.房间损耗) || 0;
      if (改说明) 体.损耗说明 = String(草.损耗说明 || '');
      if (改实收) 体.实收 = Number(草.实收) || 0;
      if (改强制) 体.强制 = !!草.强制;
      if (改平账) 体.平账 = !!草.平账;
      const r = await api('/api/bills/collect', { method: 'POST', body: 体 });
      if (r && r.错误) { 提示(r.错误); return; }
    }
    if (改结转) {
      const r = await api('/api/bills/adjust', { method: 'POST', body: { 房号, 月份, 结转: 草.结转 } });
      if (r && r.错误) { 提示(r.错误); return; }
    }
    if (改补缴) {
      const r = await api('/api/bills/adjust', { method: 'POST', body: { 房号, 月份, 补缴: 草.补缴, 抄表前: true } });
      if (r && r.错误) { 提示(r.错误); return; }
    }
    if (改滚存) {
      const r = await api('/api/bills/adjust', { method: 'POST', body: { 房号, 月份, 转下月: 草.转下月, 同步下月结转: !!草.同步下月结转 } });
      if (r && r.错误) { 提示(r.错误); return; }
    }

    全局 = await api('/api/all');
    提示('已更新试算（点「确认修改并核验」后正式生效）');
    return 核算月(月份);
  });
};
window.核算详改布尔 = async function(房号, 月份, 字段, 值) {
  const r = await api('/api/bills/collect', { method: 'POST', body: { 房号, 月份, [字段]: !!值 } });
  if (r && r.错误) 提示(r.错误);
  return 核算房详情(房号, 月份);
};
window.核算标记倒补已结清 = async function(id, 月份) {
  if (typeof window.打开退房补缴弹窗 === 'function') {
    return window.打开退房补缴弹窗(id, 月份, () => 核算月(月份));
  }
  const r = await api(`/api/checkouts/${id}/settled`, { method: 'POST', body: { 方式: '平账', 月份 } });
  if (r && r.错误) { 提示(r.错误); return; }
  提示('已标记结清，不再提示');
  return 核算月(月份);
};
window.核算详改单月字段 = async function(房号, 月份, 字段, 值, 已发送) {
  const 需撤 = 已发送 && 全局.settings && 月份 === 全局.settings.当前月份;
  if (需撤 && !(await 询问确认('修改后需重新发送', `${转义(房号)}　${月份} 账单已发送给租客。修改本月单价或费用后账单会回到「待发送」。`))) return 核算房详情(房号, 月份);
  if (需撤) {
    const ur = await api('/api/bills/unsent', { method: 'POST', body: { 房号, 月份 } });
    if (ur && ur.错误) { 提示(ur.错误); return 核算房详情(房号, 月份); }
  }
  const cr = await api('/api/bills/collect', { method: 'POST', body: { 房号, 月份, [字段]: 值 === '' ? '' : Number(值) } });
  if (cr && cr.错误) { 提示(cr.错误); return 核算房详情(房号, 月份); }
  return 核算房详情(房号, 月份);
};
window.核算详改记录 = async function(类型, id, 字段, 值, 房号, 月份) {
  await 核算改记录(类型, id, 字段, 值, 月份);
  return 核算房详情(房号, 月份);
};
window.核算详改逐房 = async function(房号, 月份, 字段, 值, 已发送) {
  await 核算改逐房(房号, 月份, 字段, 值, 已发送);
  return 核算房详情(房号, 月份);
};
window.核算详改逐房文本 = async function(房号, 月份, 字段, 值, 已发送) {
  const 需撤 = 已发送 && 全局.settings && 月份 === 全局.settings.当前月份;
  if (需撤 && !(await 询问确认('修改后需重新发送', `${转义(房号)}　${月份} 账单已发送给租客。修改后账单会回到「待发送」。`))) return 核算房详情(房号, 月份);
  if (需撤) {
    const ur = await api('/api/bills/unsent', { method: 'POST', body: { 房号, 月份 } });
    if (ur && ur.错误) { 提示(ur.错误); return 核算房详情(房号, 月份); }
  }
  const cr = await api('/api/bills/collect', { method: 'POST', body: { 房号, 月份, [字段]: 值 } });
  if (cr && cr.错误) { 提示(cr.错误); return 核算房详情(房号, 月份); }
  return 核算房详情(房号, 月份);
};
// 核算修正：追缴（补缴）与欠费滚存（转下月）。设置的是绝对值；滚存会同步到下月结转
window.核算确认交租日 = async function(房号, 月份) {
  const 日 = document.getElementById('交租_' + 房号)?.value;
  if (!日) { 提示('请填写正确的交租日'); return; }
  const r = await api('/api/audit/fix-rentday', { method: 'POST', body: { 月份, 房号, 日 } });
  if (r && r.错误) 提示(r.错误); else 提示(`${房号} 交租日已改为 ${r.交租日} 号`);
  return 核算月(月份);
};
window.核算详改交租日 = async function(房号, 月份, 值) {
  const 日 = Math.round(Number(值));
  if (!(日 >= 1 && 日 <= 31)) { 提示('交租日须为 1–31 号'); return 核算房详情(房号, 月份); }
  const r = await api('/api/audit/fix-rentday', { method: 'POST', body: { 月份, 房号, 日 } });
  if (r && r.错误) 提示(r.错误); else 提示(`${房号}（${月份}）交租日已改为 ${r.交租日} 号`);
  全局 = await api('/api/all');
  return 核算房详情(房号, 月份);
};
// 安全设置 / 模态：实时运行全量回归测试 SSE 流（不写盘日志文件）
function 启动回归测试流({ 终端, 状态, 结束回调 }) {
  if (window._回归测试SSE) { try { window._回归测试SSE.close(); } catch {} window._回归测试SSE = null; }
  const 打行 = (级别, 文) => {
    if (!终端) return;
    const t = new Date().toTimeString().slice(0, 8);
    终端.insertAdjacentHTML('beforeend', `<div class="行"><span class="时">[${t}]</span><span class="${级别}">${转义(文)}</span></div>`);
    终端.scrollTop = 终端.scrollHeight;
  };
  if (终端) 终端.innerHTML = '';
  打行('info', '> 正在拉起全量回归测试（独立隔离沙箱，不写磁盘日志）...');
  if (状态) 状态.textContent = '正在执行全量回归测试…';
  const ac = new AbortController();
  window._回归测试SSE = { close: () => ac.abort() };
  const 处理SSE事件 = (ev, dataStr) => {
    if (ev === 'log') {
      try {
        const { stream, line } = JSON.parse(dataStr);
        if (!line && line !== '') return;
        let cls = stream === 'err' ? 'err' : 'info';
        if (/\[PASS\]|\[OK\]|全部通过|通过/.test(line)) cls = 'ok';
        else if (/\[FAIL\]|Error:|AssertionError|失败/.test(line)) cls = 'err';
        else if (/^===|^---/.test(line.trim())) cls = 'warn';
        打行(cls, line);
      } catch {}
    } else if (ev === 'done') {
      window._回归测试SSE = null;
      let info = { code: 1, elapsedSec: 0 };
      try { info = JSON.parse(dataStr); } catch {}
      const 成功 = info.code === 0;
      打行(成功 ? 'ok' : 'err', 成功 ? `★ 全部回归测试通过！总耗时 ${info.elapsedSec}s` : `✕ 回归测试未通过（exit=${info.code}，耗时 ${info.elapsedSec}s）`);
      if (状态) 状态.textContent = 成功 ? `全部通过 · 耗时 ${info.elapsedSec}s` : `发现异常（exit=${info.code}）· ${info.elapsedSec}s`;
      if (typeof 结束回调 === 'function') 结束回调(成功, info);
    }
  };
  fetch('/api/system/regression-test', { method: 'POST', signal: ac.signal }).then(async resp => {
    if (!resp.ok || !resp.body) throw new Error('HTTP ' + resp.status);
    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const blocks = buf.split(/\r?\n\r?\n/);
      buf = blocks.pop() || '';
      for (const blk of blocks) {
        let ev = 'message', data = '';
        for (const l of blk.split(/\r?\n/)) {
          if (l.startsWith('event:')) ev = l.slice(6).trim();
          else if (l.startsWith('data:')) data += (data ? '\n' : '') + l.slice(5).trim();
        }
        if (data) 处理SSE事件(ev, data);
      }
    }
  }).catch(err => {
    if (!window._回归测试SSE) return;
    window._回归测试SSE = null;
    if (err && err.name === 'AbortError') return;
    打行('err', '✕ 连接中断或测试服务不可用（请确认登录状态或稍后重试）');
    if (状态) 状态.textContent = '连接已中断';
    if (typeof 结束回调 === 'function') 结束回调(false, { code: 1, elapsedSec: 0 });
  });
}

window.运行安全页回归测试 = function() {
  const 终端 = document.getElementById('安全回归终端');
  const 状态 = document.getElementById('安全回归状态');
  const 跑钮 = document.getElementById('安全回归运行钮');
  const 停钮 = document.getElementById('安全回归停止钮');
  if (!终端) return;
  if (跑钮) { 跑钮.disabled = true; 跑钮.textContent = '测试运行中…'; }
  if (停钮) 停钮.hidden = false;
  启动回归测试流({
    终端,
    状态,
    结束回调: (成功) => {
      const 跑 = document.getElementById('安全回归运行钮');
      const 停 = document.getElementById('安全回归停止钮');
      if (跑) { 跑.disabled = false; 跑.textContent = 成功 ? '再次全量测试' : '重新运行测试'; }
      if (停) 停.hidden = true;
    },
  });
};

window.停止安全页回归测试 = function() {
  if (window._回归测试SSE) {
    try { window._回归测试SSE.close(); } catch {}
    window._回归测试SSE = null;
  }
  const 终端 = document.getElementById('安全回归终端');
  const 状态 = document.getElementById('安全回归状态');
  const 跑钮 = document.getElementById('安全回归运行钮');
  const 停钮 = document.getElementById('安全回归停止钮');
  if (终端) {
    const t = new Date().toTimeString().slice(0, 8);
    终端.insertAdjacentHTML('beforeend', `<div class="行"><span class="时">[${t}]</span><span class="warn">⚠ 已手动中止回归测试</span></div>`);
    终端.scrollTop = 终端.scrollHeight;
  }
  if (状态) 状态.textContent = '已手动停止';
  if (跑钮) { 跑钮.disabled = false; 跑钮.textContent = '开始全量回归测试'; }
  if (停钮) 停钮.hidden = true;
};

window.打开回归测试终端 = function() {
  打开模态(`
    <h2>系统全量回归测试（实时详细日志）</h2>
    <div id="回归终端" class="核验终端" style="max-height:58vh"></div>
    <div id="回归终端底栏" class="核算底栏">
      <span id="回归终端状态" style="font-size:12.5px;color:var(--ink-3);margin-right:auto">正在启动隔离测试环境…</span>
      <button type="button" class="btn 次" onclick="关闭回归测试终端()">停止并关闭</button>
    </div>`);
  启动回归测试流({
    终端: document.getElementById('回归终端'),
    状态: document.getElementById('回归终端状态'),
    结束回调: (成功, info) => {
      const 底栏 = document.getElementById('回归终端底栏');
      if (底栏) 底栏.innerHTML = `<span style="font-size:12.5px;color:${成功 ? 'var(--绿)' : 'var(--红)'};font-weight:600;margin-right:auto">${成功 ? `✓ 全部通过（${info.elapsedSec}s）` : `✕ 测试失败（exit=${info.code}）`}</span>
        <button type="button" class="btn 次" onclick="打开回归测试终端()">重新测试</button>
        <button type="button" class="btn" onclick="关闭回归测试终端()">关闭</button>`;
    },
  });
};
window.关闭回归测试终端 = function() {
  if (window._回归测试SSE) { try { window._回归测试SSE.close(); } catch {} window._回归测试SSE = null; }
  关闭模态();
};
// 核算终端核验：逐行打印每一项检查结果，问题行可点击跳到对应房间
window.核算终端核验 = async function(月份) {
  打开模态(`
    <h2>${转义(月份)} 核验终端</h2>
    <div id="核终端" class="核验终端"></div>
    <div id="核终端底栏" class="核算底栏"><button type="button" class="btn 次" onclick="取消核算月('${转义(月份)}')">关闭</button></div>`);
  const 终端 = document.getElementById('核终端');
  const 底栏 = document.getElementById('核终端底栏');
  const 打行 = (级别, 文) => {
    if (!终端) return;
    const t = new Date().toTimeString().slice(0, 8);
    终端.insertAdjacentHTML('beforeend', `<div class="行"><span class="时">[${t}]</span><span class="${级别}">${文}</span></div>`);
    终端.scrollTop = 终端.scrollHeight;
  };
  const 跳 = (房, 文) => `<span class="文字链" data-room="${转义(房)}" data-month="${转义(月份)}" onclick="核算房详情(this.dataset.room,this.dataset.month)">${文}</span>`;
  打行('info', `> 开始核验 ${转义(月份)} ...`);
  const 核 = await api('/api/audit-month', { method: 'POST', body: { 月份 } });
  if (核 && 核.错误) { 打行('err', `✕ 核验接口报错：${转义(核.错误)}`); return; }

  打行('info', `[1] 逐房应付 vs 实收+欠款`);
  if (核.第一条通过) 打行('ok', `✓ 全部房间一致`);
  else for (const f of (核.第一条异常 || [])) 打行('err', `✕ ${跳(f.房号, '房 ' + 转义(f.房号))}：${转义(f.问题)}`);

  打行('info', `[2] 上月结转核对`);
  const 结转 = 核.结转核对 || { 跳过: null, 行: [] };
  if (结转.跳过) 打行('warn', `· ${转义(结转.跳过)}`);
  else if (!结转.行.length) 打行('ok', `✓ 结转与上月转下月一致`);
  else for (const r of 结转.行) 打行(r.应为 === null ? 'warn' : 'err', `✕ ${跳(r.房号, '房 ' + 转义(r.房号))} ${转义(r.类型)}：上月转下月 ${核算元(r.上月转下月)}，本月结转 ${核算元(r.本月结转)}${r.应为 !== null ? `，应为 ${核算元(r.应为)}` : ''}（${转义(r.说明)}）`);

  打行('info', `[3] 交租日`);
  if (!(核.交租日异常 || []).length) 打行('ok', `✓ 无串号`);
  else for (const x of 核.交租日异常) 打行('warn', `! ${跳(x.房号, '房 ' + 转义(x.房号))}：${转义(x.说明)}`);

  打行('info', `[4] 退租单金额（旧记录按原始输入重算）`);
  const 退差 = 核.退房结算差异 || [];
  if (!退差.length) 打行('ok', `✓ 退租单金额与重算一致`);
  else for (const x of 退差) 打行('warn', `! ${转义(x.房号)} ${转义(x.日期)} 退入 ¥${x.旧} → 重算 ¥${x.新}`);

  打行('info', `[5] 总账单与历史总账单汇总`);
  打行(核.汇总差异 && 核.汇总差异.length ? 'warn' : 'ok',
    `${核.汇总差异 && 核.汇总差异.length ? '!' : '✓'} 月租 ¥${核.新汇总.月租}（历史 ¥${核.旧汇总.月租}） / 日租 ¥${核.新汇总.日租}（历史 ¥${核.旧汇总.日租}） / 支出 ¥${核.新汇总.支出}（历史 ¥${核.旧汇总.支出}）`);

  打行('info', `[6] 独立整数分影子审计（S1~S8）`);
  const 影 = 核.影子审计 || { ok: true, 通过数: 0, 检查明细: [], 异常: [] };
  for (const item of (影.检查明细 || [])) {
    打行(item.ok ? 'ok' : 'err', item.ok ? `  ✓ ${转义(item.名称)}` : `  ✕ ${转义(item.名称)}：${转义(item.错误 || '')}`);
  }
  if (影.ok) 打行('ok', `✓ 影子审计 ${影.通过数 || 8} 项全部通过`);

  if ((核.疑似重复流水 || []).length) {
    打行('warn', `[提示] 检测到 ${核.疑似重复流水.length} 处疑似重复流水（请核实是否误操作重录）：`);
    for (const dup of 核.疑似重复流水) 打行('warn', `· [${转义(dup.类型)}] ${转义(dup.摘要)}`);
  }

  if (核.当月换房 && 核.当月换房.length) {
    打行('info', `[提示] 本月换房联动记录：${核.当月换房.map(x => `${转义(x.原房号)}→${转义(x.新房号)}（${转义(x.日期)}）`).join('、')}`);
  }
  if ((核.未抄表房 || []).length) {
    打行('warn', `[提示] 本月仍有 ${核.未抄表房.length} 间在租房未抄表：${核.未抄表房.map(x => 转义(x.房号)).join('、')}`);
  }
  if ((核.待划押金房 || []).length) {
    打行('info', `[提示] 待划转押金提醒（${核.待划押金房.length} 户可划额度充足）`);
    for (const d of 核.待划押金房) 打行('warn', `· ${跳(d.房号, '房 ' + 转义(d.房号))}：待补押金 ¥${核算数((Number(d.待补押金) || 0) + (Number(d.待补房卡押金) || 0))}，本月可划 ¥${d.可划}`);
  }
  if ((核.平账明细 || []).length) {
    打行('info', `[提示] 平账抹平明细（不阻断，供财务复核）`);
    for (const p of 核.平账明细) 打行('warn', `· ${跳(p.房号, '房 ' + 转义(p.房号))}：应付 ¥${p.应付} / 已收 ¥${p.已收}（${转义(p.说明)}）`);
  }
  if ((核.退房倒补 || []).length) {
    打行('info', `[提示] 本月退房需租客倒补款项（实退 < 0，供核对是否已追回）`);
    for (const t of 核.退房倒补) 打行('warn', `· 房 ${转义(t.房号)}（${转义(t.日期)}）：租客应补 ¥${t.应补}`);
  }

  const 全部通过 = 核.第一条通过 && 核.第二条通过 && (!核.影子审计 || 核.影子审计.ok);
  const 有试算改动 = Boolean(核.会话已修改);
  打行(全部通过 ? 'ok' : 'err', 全部通过 ? `★ 核验与影子审计全部通过，可点击「确认保存」或「同步并锁定该月」。` : `✕ 存在未通过项，请返回修改后重新核验，或点「取消并还原」放弃修改。`);

  const 可同步 = (结转.行 || []).filter(r => r.应为 !== null && r.差异 !== null).length;
  const 左按钮 = 全部通过
    ? (有试算改动
      ? `<button type="button" class="btn 次" onclick="取消核算月('${转义(月份)}')">取消并还原</button><button type="button" class="btn 次" onclick="确认保存核算修改('${转义(月份)}')">确认保存(暂不锁定)</button>`
      : `<button type="button" class="btn 次" onclick="确认保存核算修改('${转义(月份)}')">关闭</button>`)
    : `<button type="button" class="btn 次" onclick="取消核算月('${转义(月份)}')">${有试算改动 ? '取消并还原' : '关闭'}</button>`;
  底栏.innerHTML = `${左按钮}
    ${可同步 ? `<button type="button" class="btn 次" onclick="核算同步结转('${转义(月份)}')">同步 ${可同步} 户结转</button>` : ''}
    ${退差.length ? `<button type="button" class="btn 次" onclick="核算更新结算单('${转义(月份)}')">更新 ${退差.length} 张退租单</button>` : ''}
    ${!全部通过 || 退差.length || (核.汇总差异 && 核.汇总差异.length) ? `<button type="button" class="btn 次" data-ai诊键="${转义(构造AI诊断Key(月份, ''))}" onclick="触发AI核算诊断('${转义(月份)}','')">${有AI诊断缓存(月份, '') ? '✨ 查看诊断' : '✨ 智能归因'}</button>` : ''}
    ${全部通过
      ? `<button type="button" class="btn" onclick="应用核算结果('${转义(月份)}',false,true)">同步并锁定该月</button>`
      : `<button type="button" class="btn" onclick="核算月('${转义(月份)}')">← 返回修改</button>`}`;
};
window.核算更新结算单 = function(月份) {
  return 排队核算写(async () => {
    if (!(await 询问确认('用新版本更新退租单？', '只按旧记录的原始输入重算金额，不改动任何读数、押金和损耗。'))) return;
    const r = await api('/api/audit/refresh-checkouts', { method: 'POST', body: { 月份 } });
    if (r && r.错误) 提示(r.错误); else 提示(`已更新 ${r.同步} 张退租单`);
    return 核算终端核验(月份);
  });
};
window.核算同步结转 = function(月份) {
  return 排队核算写(async () => {
    if (!(await 询问确认('同步上月结转？', `将 ${月份} 的结转改为上月转下月的应为值，只改本月；已发送的账单会撤回为未发送。`))) return;
    const r = await api('/api/bills/sync-carry', { method: 'POST', body: { 月份 } });
    if (r && r.错误) 提示(r.错误); else 提示(`已同步 ${r.同步} 户`);
    return 核算月(月份);
  });
};
window.核算详调整 = async function(房号, 月份, 体, 已发送) {
  const 需撤 = 已发送 && 全局.settings && 月份 === 全局.settings.当前月份;
  if (需撤 && !(await 询问确认('修改后需重新发送', `${转义(房号)}　${月份} 账单已发送给租客。修改追缴或滚存后账单会回到「待发送」，下月账单也会按新的结转重算。`))) return 核算房详情(房号, 月份);
  if (需撤) await api('/api/bills/unsent', { method: 'POST', body: { 房号, 月份 } });
  const r = await api('/api/bills/adjust', { method: 'POST', body: { 房号, 月份, ...体 } });
  if (r && r.错误) 提示(r.错误);
  return 核算房详情(房号, 月份);
};
window.核算详改押金 = async function(房号, 月份, 字段, 值, 已发送) {
  await 核算改押金(房号, 月份, 字段, 值, 已发送);
  return 核算房详情(房号, 月份);
};

function 核算日租区(月份, 列, 日租房号) {
  const 合计 = 列.reduce((s, d) => s + (Number(d.金额) || 0), 0);
  const 月 = 转义(月份);
  const 房选项 = 日租房号.length
    ? `<option value="">选择日租房</option>${日租房号.map(f => `<option value="${转义(f)}">${转义(f)}</option>`).join('')}`
    : '<option value="">还没有日租房（设置 → 房源信息里改成日租）</option>';
  const 块 = [];
  for (let d = 1; d <= 核算天数(月份); d++) {
    const 日 = `${月份}-${String(d).padStart(2, '0')}`;
    const 当日 = 列.filter(x => String(x.日期) === 日).sort((a, b) => String(a.房号 || '').localeCompare(String(b.房号 || ''), 'zh-Hans-CN', { numeric: true }));
    const 小计 = 当日.reduce((s, x) => s + (Number(x.金额) || 0), 0);
    块.push(`<div class="核算日块">
      <div class="核算日行${当日.length ? '' : ' 空'}">
        <div class="核算日期">${d} 日</div>
        <div class="核算芯组">${当日.map(x => `<span class="核算芯"><small>${转义(x.房号 || x.房间 || '未填')}</small><input type="number" step="0.01" value="${x.金额 ?? ''}" onchange="核算改记录('daily',${Number(x.id)},'金额',this.value,'${月}')"><button type="button" class="核算芯删" title="删除这笔" onclick="核算改记录('daily',${Number(x.id)},'金额','0','${月}')">×</button></span>`).join('')}</div>
        <div class="核算日合计">${当日.length ? 核算元(小计) : ''}</div>
        <button type="button" class="核算加" title="新增一笔" onclick="核算展开新增('${日}')">+</button>
      </div>
      <div class="核算新增" id="核算新_${日}" style="display:none">
        <select id="核算新房_${日}">${房选项}</select>
        <input id="核算新额_${日}" type="number" step="0.01" placeholder="金额">
        <button type="button" class="btn" onclick="核算加日租('${日}','${月}')">确定</button>
        <button type="button" class="btn 次" onclick="核算展开新增('${日}')">取消</button>
      </div>
    </div>`);
  }
  return `<div class="核算汇总条"><span>日租合计</span><b>${核算元(合计)}</b><span>共 ${列.length} 笔</span></div>
    <div class="核算日列">${块.join('')}</div>`;
}

function 核算支出区(月份, 列) {
  const 合计 = 列.reduce((s, t) => s + (Number(t.金额) || 0), 0);
  const 月 = 转义(月份);
  const 天数 = 核算天数(月份);
  const 默认日期 = (() => { const 今 = 今天(); return 今.slice(0, 7) === 月份 ? 今 : `${月份}-01`; })();
  const 行 = [...列].sort(核算排序).map(t => `<div class="核算流行">
      <span class="核算流日期">${转义(t.日期 || '')}</span>
      <span class="核算流事项" title="${转义(t.事项 || t.项目 || '')}">${转义(t.事项 || t.项目 || t.类别 || t.备注 || '（未填事项）')}</span>
      <input type="number" step="0.01" class="核算流额" value="${t.金额 ?? ''}" onchange="核算改记录('transactions',${Number(t.id)},'金额',this.value,'${月}')">
      <button type="button" class="核算删" title="删除这笔（金额改为 0 也可删除）" onclick="核算改记录('transactions',${Number(t.id)},'金额','0','${月}')">×</button>
    </div>`).join('');
  return `<div class="核算汇总条"><span>支出合计</span><b>${核算元(合计)}</b><span>共 ${列.length} 笔</span></div>
    <div class="核算流列">${行 || '<div class="核算空">该月没有支出记录</div>'}
      <div class="核算流行 新增">
        <div class="日期微调">
          <button type="button" onclick="核算步进日期('${月}',-1)" title="前一天">‹</button>
          <span class="日期微调字"><span id="核算新日期字">${默认日期}</span><input id="核算新日期" type="date" value="${默认日期}" min="${月}-01" max="${月}-${String(天数).padStart(2, '0')}" onchange="核算同步日期字(this.value)"></span>
          <button type="button" onclick="核算步进日期('${月}',1)" title="后一天">›</button>
        </div>
        <input id="核算新事项" placeholder="支出事项（如：维修水龙头）">
        <input id="核算新金额" type="number" step="0.01" placeholder="金额">
        <button type="button" class="核算加" title="记一笔" onclick="核算加支出('${月}')">+</button>
      </div>
    </div>`;
}

window.核算月 = async function(月份, 预设结果) {
  window._核算正在取消 = false;
  let 核;
  if (!_当前核算会话 || _当前核算会话.月份 !== 月份) {
    const beg = await api('/api/audit-month/session/begin', { method: 'POST', body: { 月份 } });
    if (beg && beg.错误) { 提示(beg.错误); return; }
    _当前核算会话 = { token: beg.token, 月份 };
    核 = beg.核算;
  } else {
    核 = 预设结果 || await api('/api/audit-month', { method: 'POST', body: { 月份 } });
    if (核 && 核.错误) { 提示(核.错误); return; }
  }
  const [全, 逐房原始, 房态] = await Promise.all([
    api('/api/all').catch(() => ({})),
    api(`/api/bills?month=${encodeURIComponent(月份)}`).catch(() => []),
    api('/api/roomstatus').catch(() => ({ 房间: [] })),
  ]);
  const 日租房号 = ((房态 && 房态.房间) || []).map(r => r.房号);
  const 逐房行 = (Array.isArray(逐房原始) ? 逐房原始 : []).filter(b => b.状态 !== '未出租');
  const 金额差 = (核.房间差异 || []).filter(f => Math.abs(Number(f.差额) || 0) > 0.005);
  const 差异map = new Map(核.快照不一致 ? [] : 金额差.map(f => [f.房号, f]));
  const 第一条异常Map = new Map((核.第一条异常 || []).map(f => [f.房号, f]));
  // 若第 1 条核算有错，默认强制切到「月租」并只看有问题/有差异的房间，一眼定位
  const 页签 = 第一条异常Map.size ? '月租' : 核算当前页签;
  const 有焦点房 = 第一条异常Map.size > 0 || 差异map.size > 0;
  const 只看 = 有焦点房 && (第一条异常Map.size > 0 ? (核算只看差异 !== false) : 核算只看差异);
  const 房间表 = new Map((全.rooms || []).map(r => [r.房号, r]));
  const 抄表表 = new Map();
  for (const m of (全.meters || []).filter(x => String(x.日期 || '').startsWith(月份)).sort(核算排序)) 抄表表.set(m.房号, m);
  const 列 = {
    日租: (全.daily || []).filter(d => String(d.日期 || '').startsWith(月份)),
    支出: (全.transactions || []).filter(t => String(t.日期 || '').startsWith(月份)),
  };
  const 月 = 转义(月份);
  const 页签栏 = ['月租', '日租', '支出'].map(t =>
    `<button type="button" class="核算页签${页签 === t ? ' 激活' : ''}" onclick="核算切换页签('${月}','${t}')">${t}</button>`).join('');
  const 切换只看 = 页签 === '月租' && 有焦点房
    ? `<button type="button" class="核算页签" onclick="核算切只看差异('${月}')">${只看 ? '显示全部房间' : '只看问题/差异房'}</button>` : '';
  const 内容 = 页签 === '月租' ? 核算月租区(月份, 逐房行, 差异map, 第一条异常Map, 只看, 房间表, 抄表表)
    : 页签 === '日租' ? 核算日租区(月份, 列.日租, 日租房号)
    : 核算支出区(月份, 列.支出);

  const 三步条 = `
    <div class="核算三步条">
      <div class="核算步 ${核.第一条通过 ? '过' : '错'}"><b>① 逐房应付核验</b><span>${核.第一条通过 ? '✓ 全部对上' : `✕ ${第一条异常Map.size} 间房实收与应付不符`}</span></div>
      <div class="核算步 ${核.第二条通过 ? '过' : '错'}"><b>② 总账单引用</b><span>${核.第二条通过 ? '✓ 与明细一致' : '✕ 明细未通过'}</span></div>
      <div class="核算步 ${核.第三条通过 ? '过' : '警'}"><b>③ 全部账单(历史)</b><span>${核.第三条通过 ? '✓ 与固化一致' : `⚠ 有 ${核.汇总差异.length} 项待同步`}</span></div>
    </div>`;

  const 统计 = ['月租', '日租', '支出'].map(项 => {
    const 旧 = 核.旧汇总[项], 新 = 核.新汇总[项], 差 = 核算数(新 - 旧);
    return `<div class="核算统计项"><b>${项}</b><span class="核算小">历史总账单 ${核算元(旧)}</span><span class="核算小">当前实时 ${核算元(新)}</span><span class="核算差额 ${差 > 0 ? '正' : (差 < 0 ? '负' : '零')}">${差 === 0 ? '一致 ✓' : `差 ${核算符号(差)}`}</span></div>`;
  }).join('');

  const 结转核 = 核.结转核对 || { 跳过: null, 行: [] };
  const 结转可同步 = 结转核.行.filter(r => r.应为 !== null && r.差异 !== null);
  const 结转段 = 结转核.跳过
    ? `<div class="核算段"><div class="核算段题">上月结转核对</div><div class="核算小">${转义(结转核.跳过)}</div></div>`
    : (结转核.行.length ? `<div class="核算段"><div class="核算段题">上月结转核对（${结转核.行.length} 户需处理）</div>${结转核.行.map(r => `<div class="核算差项 可点" data-room="${转义(r.房号)}" onclick="核算房详情(this.dataset.room,'${月}')"><b>${转义(r.房号)}</b> ${转义(r.类型)}：上月转下月 ${核算元(r.上月转下月)}，本月结转 ${核算元(r.本月结转)}${r.应为 !== null ? `，应为 ${核算元(r.应为)}` : ''}<span class="核算小">${转义(r.说明)}</span></div>`).join('')}${结转可同步.length ? `<div class="核算底栏"><button type="button" class="btn 主" onclick="核算同步结转('${月}')">同步 ${结转可同步.length} 户结转（只改本月）</button></div>` : ''}</div>` : '');

  const 交租异 = 核.交租日异常 || [];
  const 交租段 = 交租异.length ? `<div class="核算段"><div class="核算段题">交租日需确认（${交租异.length} 户）</div>${交租异.map(x => `<div class="核算差项"><b>${转义(x.房号)}</b> ${转义(x.说明)}<span class="核算小">快照交租日期 ${转义(x.快照交租日期)}，当前入住 ${转义(x.当前入住日)}</span><div class="行"><input id="交租_${转义(x.房号)}" type="number" min="1" max="31" placeholder="正确交租日" style="width:120px"><button type="button" class="btn 次" data-room="${转义(x.房号)}" onclick="核算确认交租日(this.dataset.room,'${月}')">确认</button></div></div>`).join('')}</div>` : '';

  const 平账列表 = 核.平账明细 || [];
  const 平账段 = 平账列表.length ? `<div class="核算段"><div class="核算段题">平账抹平提示（${平账列表.length} 户，仅供财务复核）</div>${平账列表.map(p => `<div class="核算差项 可点" data-room="${转义(p.房号)}" onclick="核算房详情(this.dataset.room,'${月}')"><b>${转义(p.房号)}</b> ${转义(p.说明)}<span class="核算小">应付 ${核算元(p.应付)} / 已收 ${核算元(p.已收)}</span></div>`).join('')}</div>` : '';

  const 倒补列表 = 核.退房倒补 || [];
  const 倒补段 = 倒补列表.length ? `<div class="核算段"><div class="核算段题">退房待补缴（${倒补列表.length} 户 · 未处理将持续在总览「待处理」提醒）</div>${倒补列表.map(t => `<div class="核算差项"><div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap"><span><b>${转义(t.房号)}</b>${t.租客 ? `（前任 ${转义(t.租客)}）` : ''} 退房日 ${转义(t.日期)}，租客应补 <b>${核算元(t.应补)}</b></span><button type="button" class="btn 次 小" onclick="打开退房补缴弹窗(${Number(t.id)},'${月}',()=>核算月('${月}'))">核收 / 平账</button></div></div>`).join('')}</div>` : '';

  const 状态差 = (核.房间差异 || []).filter(f => Math.abs(Number(f.差额) || 0) <= 0.005 && f.旧状态 !== f.新状态);
  const 状态段 = 状态差.length ? `<div class="核算段"><div class="核算段题">解锁后状态变动房间（${状态差.length} 间 · 金额未变化）</div>${状态差.map(f => `<div class="核算差简"><b>${转义(f.房号)}</b><span>${转义(f.旧状态)} → ${转义(f.新状态)}</span><span class="核算小">收款合计保持 ${核算元(f.新合计)}</span></div>`).join('')}</div>` : '';

  const 影子异常 = (核.影子审计 && !核.影子审计.ok) ? (核.影子审计.异常 || []) : [];
  const 影子段 = 影子异常.length ? `<div class="核算段"><div class="核算段题" style="color:var(--danger-text)">独立整数分影子审计未通过（${影子异常.length} 项）</div>${影子异常.map(x => `<div class="核算错条" style="margin-bottom:6px">✕ ${转义(x)}</div>`).join('')}</div>` : '';

  const 重复列表 = 核.疑似重复流水 || [];
  const 重复段 = 重复列表.length ? `<div class="核算段"><div class="核算段题" style="color:var(--warn-text, #8a5a00)">疑似重复流水提醒（${重复列表.length} 处 · 请核对是否误操作重录）</div>${重复列表.map(dup => `<div class="核算差项"><b>[${转义(dup.类型)}]</b> ${转义(dup.摘要)}</div>`).join('')}</div>` : '';

  const 需AI解释 = Boolean(
    核.有差异 ||
    (结转核.行 && 结转核.行.length) ||
    交租异.length ||
    (核.退房结算差异 && 核.退房结算差异.length) ||
    重复列表.length ||
    (核.影子审计 && !核.影子审计.ok)
  );
  const ai条HTML = 需AI解释 ? `<div class="ai核算导条">
    <span class="ai核算导字">存在账目核验差异，可调用智能引擎推演差异成因与修正路径</span>
    <div class="ai核算导控">
      <select id="ai核算渠道选" class="ai渠道小选" title="选择使用的 API 节点"></select>
      <button type="button" class="btn 次 小" data-ai诊键="${转义(构造AI诊断Key(月份, ''))}" onclick="触发AI核算诊断('${月}','','','ai核算渠道选')">${有AI诊断缓存(月份, '') ? '✨ 查看诊断' : '✨ 智能归因诊断'}</button>
    </div>
  </div>` : '';

  打开模态(`
    <h2>${月} 自动化核算</h2>
    ${三步条}
    <div class="核算统计">${统计}</div>
    ${ai条HTML}
    ${!核.第一条通过 ? `<div class="核算错条" style="margin-bottom:10px"><b>⚠ 发现 ${第一条异常Map.size} 间房存在账目异常</b>：下方已自动筛选并排在最前，请核对「房租 / 水电 / 管理费 / 实收」并修正后再点「确认修改并核验」。</div>` : ''}
    ${影子段}
    ${重复段}
    ${(金额差.length > 0 && 核.第一条通过) ? `<div class="核算段"><div class="核算段题">解锁后变动的房间（${金额差.length} 间）</div>${核算差异区(核, 金额差)}</div>` : ''}
    ${状态段}
    ${结转段}
    ${交租段}
    ${平账段}
    ${倒补段}
    <div class="核算段">
      <div class="核算段题">修正数据（改完自动试算 · 点「取消」不生效）</div>
      <div class="核算页签栏" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        ${页签栏}${切换只看}
        ${页签 === '月租' ? `<div style="margin-left:auto;display:inline-flex;align-items:center">
          <input id="核算直达房号" type="text" placeholder="输入房号直达（回车打开详情）" style="width:200px;padding:5px 12px;border-radius:999px;border:1px solid var(--border);background:var(--surface);color:var(--ink);font-size:12.5px;outline:none" oninput="核算筛选房卡(this.value)" onkeydown="if(event.key==='Enter'&&!event.isComposing)核算直达打开('${月}')">
        </div>` : ''}
      </div>
      <div class="核算内容">${内容}</div>
    </div>
    <div class="核算底栏">
      <button type="button" class="btn 次" onpointerdown="window._核算正在取消=true" onmousedown="window._核算正在取消=true" onclick="取消核算月('${月}')">取消</button>
      ${核.有参考快照 ? `<button type="button" class="btn 次" title="不理会本次修改，按解锁前快照原样锁定" onclick="原样锁定月('${月}')">直接锁定(原样)</button>` : `<button type="button" class="btn 次" onclick="强制锁定月('${月}')">直接锁定</button>`}
      <button type="button" class="btn" onclick="确认修改并核验('${月}')">确认修改并核验 →</button>
    </div>`);
  setTimeout(() => {
    const el = document.querySelector('.核算内容'); if (el) el.scrollTop = 核算滚动位置; 核算滚动位置 = 0;
    if (需AI解释 && typeof window.填充AI渠道下拉 === 'function') window.填充AI渠道下拉('ai核算渠道选');
  }, 0);
};

window.核算筛选房卡 = function(关键词) {
  const q = String(关键词 || '').trim().toLowerCase();
  document.querySelectorAll('.核算内容 .核算房卡').forEach(el => {
    const 房 = (el.querySelector('b')?.textContent || '').trim().toLowerCase();
    el.style.display = (!q || 房.includes(q)) ? '' : 'none';
  });
};
window.核算直达打开 = function(月份) {
  const inp = document.getElementById('核算直达房号');
  const q = String(inp ? inp.value : '').trim();
  if (!q) { inp?.focus(); return; }
  const 卡片们 = [...document.querySelectorAll('.核算内容 .核算房卡')];
  const 精确 = 卡片们.find(el => (el.querySelector('b')?.textContent || '').trim().toLowerCase() === q.toLowerCase());
  const 可见 = 卡片们.filter(el => el.style.display !== 'none');
  const 目标 = 精确 ? (精确.querySelector('b')?.textContent || '').trim()
    : (可见.length === 1 ? (可见[0].querySelector('b')?.textContent || '').trim() : q);
  核算房详情(目标, 月份);
};
window.核算展开新增 = function(日) {
  const el = document.getElementById(`核算新_${日}`);
  if (el) el.style.display = el.style.display === 'none' ? 'flex' : 'none';
};

window.核算步进日期 = function(月份, 差) {
  const inp = document.getElementById('核算新日期');
  if (!inp) return;
  const 基 = /^\d{4}-\d{2}-\d{2}$/.test(inp.value) ? inp.value : `${月份}-01`;
  const [y, m, d] = 基.split('-').map(Number);
  const 新 = new Date(Date.UTC(y, m - 1, d + 差)).toISOString().slice(0, 10);
  if (!新.startsWith(月份)) return;   // 不跨出本月
  inp.value = 新;
  核算同步日期字(新);
};
window.核算同步日期字 = function(值) {
  const el = document.getElementById('核算新日期字');
  if (el && 值) el.textContent = 值;
};

// 月租逐房：实收 / 房间损耗。仅当月已发送时提示撤销发送，历史月直接保存
window.核算改逐房 = function(房号, 月份, 字段, 值, 已发送) {
  if (window._核算正在取消) return Promise.resolve();
  return 排队核算写(async () => {
    if (window._核算正在取消) return;
    const 需撤 = 已发送 && 全局.settings && 月份 === 全局.settings.当前月份;
    if (需撤) {
      if (!(await 询问确认('修改后需重新发送', `${转义(房号)}　${月份} 账单已发送给租客。修改后账单会回到「待发送」，需要重新发送。`))) return 核算刷新(月份);
      const u = await api('/api/bills/unsent', { method: 'POST', body: { 房号, 月份 } });
      if (u && u.错误) { 提示(u.错误); return; }
    }
    const 体 = { 房号, 月份 };
    体[字段] = Number(值) || 0;
    const r = await api('/api/bills/collect', { method: 'POST', body: 体 });
    if (r && r.错误) 提示(r.错误);
    return 核算刷新(月份);
  });
};

// 押金 / 房卡押金：仅当月入住、仅在租房间（服务端再校验）
window.核算改押金收款 = function(房号, 月份, 日期, 已发送) {
  if (window._核算正在取消) return Promise.resolve();
  return 排队核算写(async () => {
    if (window._核算正在取消) return;
    const 需撤 = 已发送 && 全局.settings && 月份 === 全局.settings.当前月份;
    if (需撤 && !(await 询问确认('修改后需重新发送', `${转义(房号)}　${月份} 账单已发送给租客。押金收款日期变化后账单会回到「待发送」。`))) return 核算刷新(月份);
    const r = await api(`/api/audit/deposit/${encodeURIComponent(房号)}`, { method: 'PUT', body: { 月份, 核算修正: true, 押金收款日期: 日期 || '' } });
    if (r && r.错误) 提示(r.错误);
    return 核算刷新(月份);
  });
};
window.核算改押金 = function(房号, 月份, 字段, 值, 已发送) {
  if (window._核算正在取消) return Promise.resolve();
  return 排队核算写(async () => {
    if (window._核算正在取消) return;
    if (值 === '') { 提示('不能为空，请输入数字'); return 核算刷新(月份); }
    const 需撤 = 已发送 && 全局.settings && 月份 === 全局.settings.当前月份;
    if (需撤 && !(await 询问确认('修改后需重新发送', `${转义(房号)}　${月份} 账单已发送给租客。新收押金变化后账单会回到「待发送」。`))) return 核算刷新(月份);
    const 体 = { 月份, 核算修正: true };
    体[字段 === '押金' ? '押金' : '房卡押金'] = Number(值) || 0;
    const r = await api(`/api/audit/deposit/${encodeURIComponent(房号)}`, { method: 'PUT', body: 体 });
    if (r && r.错误) 提示(r.错误);
    return 核算刷新(月份);
  });
};

// 日租 / 支出 / 水电读数：原地试算；日租、支出金额改为 0 即删除（也可点 × ）
window.核算改记录 = function(类型, id, 字段, 值, 月份) {
  if (window._核算正在取消) return Promise.resolve();
  return 排队核算写(async () => {
    if (window._核算正在取消) return;
    if (值 === '' || 值 == null) { 提示('不能为空，要删除请输入 0'); return 核算刷新(月份); }
    const 地址 = { daily: '/api/daily', transactions: '/api/transactions', meters: '/api/meters' }[类型];
    if (类型 !== 'meters' && Number(值) === 0) {
      const 名 = 类型 === 'daily' ? '日租' : '支出';
      if (!(await 询问确认(`删除这条${名}记录？`, `试算删除后，点击底部「取消」仍可还原。`))) return 核算刷新(月份);
      const d = await api(`${地址}/${id}`, { method: 'DELETE' });
      if (d && d.错误) 提示(d.错误);
      return 核算刷新(月份);
    }
    if (类型 === 'meters' && 全局.settings && 月份 === 全局.settings.当前月份) {
      const 全 = await api('/api/all');
      const m = (全.meters || []).find(x => String(x.id) === String(id));
      const 已发 = m && (全.bills || []).some(b => b.房号 === m.房号 && b.月份 === String(m.日期 || '').slice(0, 7) && b.已发送);
      if (已发 && !(await 询问确认('修改后需重新发送', `${转义(m.房号)}　该月账单已发送给租客。修改读数后账单会回到「待发送」。`))) return 核算刷新(月份);
    }
    const r = await api(`${地址}/${id}`, { method: 'PUT', body: { [字段]: Number(值), 核算修正: true } });
    if (r && r.错误) 提示(r.错误);
    return 核算刷新(月份);
  });
};

window.核算加日租 = function(日, 月份) {
  return 排队核算写(async () => {
    if (window._核算正在取消) return;
    const 房 = document.getElementById(`核算新房_${日}`).value;
    const 额 = Number(document.getElementById(`核算新额_${日}`).value);
    if (!房) { 提示('请选择日租房'); return; }
    if (!(额 > 0)) { 提示('金额要大于 0'); return; }
    const r = await api('/api/daily', { method: 'POST', body: { 日期: 日, 房号: 房, 金额: 额, 入住天数: 1, 房型: '全天', 客人: '' } });
    if (r && r.错误) { 提示(r.错误); return; }
    return 核算刷新(月份);
  });
};

window.核算加支出 = function(月份) {
  return 排队核算写(async () => {
    if (window._核算正在取消) return;
    const 日期 = document.getElementById('核算新日期').value;
    const 事项 = document.getElementById('核算新事项').value.trim();
    const 额 = Number(document.getElementById('核算新金额').value);
    if (!日期 || !日期.startsWith(月份)) { 提示('日期要在本月内'); return; }
    if (!事项) { 提示('请填写支出事项'); return; }
    if (!(额 > 0)) { 提示('金额要大于 0'); return; }
    // 与「收支」页保持一致：事项字段名为 事项
    const r = await api('/api/transactions', { method: 'POST', body: { 日期, 事项, 金额: 额 } });
    if (r && r.错误) { 提示(r.错误); return; }
    return 核算刷新(月份);
  });
};

// 取消核算：等待排队中的试算请求完成后全量回滚至进入核算前状态，保证取消零残留
window.取消核算月 = async function(月份) {
  window._核算正在取消 = true;
  try { await _核算写队列; } catch (e) {}
  const token = (_当前核算会话 && _当前核算会话.token) || '';
  const r = await api('/api/audit-month/session/cancel', { method: 'POST', body: { token, 清理残留: !token } }).catch(() => null);
  _当前核算会话 = null;
  window._核算正在取消 = false;
  关闭模态();
  try {
    const 全 = await api('/api/all');
    if (全 && 全.settings) 全局 = 全;
  } catch (e) {}
  if (typeof 刷新设置详情 === 'function' && 当前页 === '设置') 刷新设置详情();
  else if (typeof 渲染 === 'function') await 渲染();
  if (r && r.已还原) 提示('已取消，未确认的修改已还原');
};

// 确认保存试算结果（暂不锁定月份）：显式清理事务基线使修改正式生效
window.确认保存核算修改 = async function(月份) {
  try { await _核算写队列; } catch (e) {}
  const token = (_当前核算会话 && _当前核算会话.token) || '';
  const r = await api('/api/audit-month/session/commit', { method: 'POST', body: { token } }).catch(() => null);
  _当前核算会话 = null;
  window._核算正在取消 = false;
  关闭模态();
  try {
    const 全 = await api('/api/all');
    if (全 && 全.settings) 全局 = 全;
  } catch (e) {}
  if (typeof 刷新设置详情 === 'function' && 当前页 === '设置') 刷新设置详情();
  else if (typeof 渲染 === 'function') await 渲染();
  if (r && r.已保存) 提示('已确认保存核算修改');
};

// 确认修改并核验：等待排队请求落入试算态，再自动弹出逐行核验终端
window.确认修改并核验 = async function(月份) {
  try { await _核算写队列; } catch (e) {}
  return 核算终端核验(月份);
};

// 最终核验与历史总账单确认弹窗（从核验终端通过后点「确认并锁定」进入）
window.进入最终锁定确认 = async function(月份) {
  const 核 = await api('/api/audit-month', { method: 'POST', body: { 月份 } });
  if (核 && 核.错误) { 提示(核.错误); return; }
  if (!核.第一条通过 || !核.第二条通过) {
    提示(`还有 ${核.第一条异常 ? 核.第一条异常.length : 0} 间房实收与应付不符，请先修正`);
    return 核算月(月份, 核);
  }
  if (核.影子审计 && !核.影子审计.ok) {
    提示(`独立影子审计发现 ${(核.影子审计.异常 || []).length} 项异常，请先检查`);
    return 核算月(月份, 核);
  }
  const 月 = 转义(月份);
  const 变动行 = (核.房间差异 || []).filter(f => Math.abs(Number(f.差额) || 0) > 0.005);
  const 变动摘要 = 变动行.length
    ? 变动行.map(f => `<div class="核算差简"><b>${转义(f.房号)}</b><span>${核算元(f.旧合计)} → ${核算元(f.新合计)}</span><span class="核算差额 ${核算数(f.差额) > 0 ? '正' : '负'}">${核算符号(f.差额)}</span></div>`).join('')
    : '<div class="核算空">明细与解锁前无变动</div>';
  打开模态(`
    <h2>${月} 最终核验与历史总账单确认</h2>
    <div class="核算三步条">
      <div class="核算步 过"><b>① 逐房应付核验</b><span>✓ 全部通过</span></div>
      <div class="核算步 过"><b>② 总账单引用</b><span>✓ 与明细一致</span></div>
      <div class="核算步 ${核.第三条通过 ? '过' : '警'}"><b>③ 全部账单(历史)</b><span>${核.第三条通过 ? '✓ 一致' : '需同步至历史总账单'}</span></div>
    </div>
    <p class="核算说明">第 1、2 条核验已全部通过。请确认下方写入<b>「历史总账单」（全部账单引用）</b>的最终三个数字，点击「确定核算结果并锁定」即完成全部同步与锁定：</p>
    <div class="表单 三列" style="margin:10px 0 12px">
      <div class="字段"><label>月租（原 ${核算元(核.旧汇总.月租)}）</label><input id="终核月租" type="number" step="0.01" value="${核.新汇总.月租}" data-orig="${核.新汇总.月租}"></div>
      <div class="字段"><label>日租（原 ${核算元(核.旧汇总.日租)}）</label><input id="终核日租" type="number" step="0.01" value="${核.新汇总.日租}" data-orig="${核.新汇总.日租}"></div>
      <div class="字段"><label>支出（原 ${核算元(核.旧汇总.支出)}）</label><input id="终核支出" type="number" step="0.01" value="${核.新汇总.支出}" data-orig="${核.新汇总.支出}"></div>
    </div>
    <div class="核算段"><div class="核算段题">本次修改详情（${变动行.length} 间房有变动）</div>${变动摘要}</div>
    <div class="核算底栏">
      <button type="button" class="btn 次" onclick="核算月('${月}')">← 返回继续修改</button>
      <button type="button" class="btn" onclick="应用核算结果('${月}',false,true)">确定核算结果并锁定</button>
    </div>`);
};

// 不理会此次试算，按解锁前快照原样恢复锁定（不做任何数据修改）
window.原样锁定月 = async function(月份) {
  if (!(await 询问确认('直接锁定（原样恢复）？', `不理会本次试算结果，直接按解锁前的快照原样重新锁定 ${转义(月份)}，不做任何修改。`))) return;
  try { await _核算写队列; } catch (e) {}
  const r = await api('/api/audit-month/restore-lock', { method: 'POST', body: { 月份 } });
  if (r && r.错误) { 提示(r.错误); return; }
  _当前核算会话 = null;
  window._核算正在取消 = false;
  关闭模态();
  全局 = await api('/api/all');
  提示(`已按解锁前原样锁定 ${月份}`);
  刷新设置详情();
};

// 不确定核算结果时，允许直接锁定（当前账目覆盖历史总账单，操作日志记为「未确认核算」）
window.强制锁定月 = async function(月份) {
  if (!(await 询问确认('直接锁定？', `不管核算结果，直接锁定 ${转义(月份)}。锁定会<b>用当前账目覆盖历史总账单</b>，并在操作日志中记为「未确认核算」。`))) return;
  try { await _核算写队列; } catch (e) {}
  const r = await api('/api/settle', { method: 'POST', body: { 月份, 强制覆盖: true } });
  if (r && r.错误) { 提示(r.错误); return; }
  _当前核算会话 = null;
  window._核算正在取消 = false;
  关闭模态();
  全局 = await api('/api/all');
  提示(`已锁定 ${月份}（未确认核算差异）`);
  刷新设置详情();
};
window.应用核算结果 = async function(月份, 以快照为准, 同时锁定) {
  try { await _核算写队列; } catch (e) {}
  const 体 = { 月份, 以快照为准: !!以快照为准, 同时锁定: !!同时锁定 };
  const el月 = document.getElementById('终核月租');
  const el日 = document.getElementById('终核日租');
  const el支 = document.getElementById('终核支出');
  if (el月 && el日 && el支) {
    体.月租 = el月.value;
    体.日租 = el日.value;
    体.支出 = el支.value;
    const 有改 = [
      ['月租', el月.value, el月.dataset?.orig],
      ['日租', el日.value, el日.dataset?.orig],
      ['支出', el支.value, el支.dataset?.orig],
    ].filter(([, v, o]) => o != null && o !== '' && Math.abs((Number(v) || 0) - (Number(o) || 0)) > 0.01);
    if (有改.length) {
      const 确认 = await 询问确认('确认手动覆盖汇总？', `你手工修改了汇总数字（${有改.map(([k, v, o]) => `${k} ¥${o} → ¥${v}`).join('、')}），将与系统明细核算值不一致并记录操作日志，确定继续？`);
      if (!确认) return;
      体.允许覆盖汇总 = true;
    }
  }
  const r = await api('/api/audit-month/apply', { method: 'POST', body: 体 });
  if (r && r.错误) { 提示(r.错误); return; }
  _当前核算会话 = null;
  window._核算正在取消 = false;
  关闭模态();
  全局 = await api('/api/all');
  提示(同时锁定 ? `已完成 ${月份} 核算并锁定` : `已应用 ${月份} 的核算结果`);
  刷新设置详情();
};
// 锁定某月：若账目与历史总账单有未确认的差异，不覆盖，直接弹出核算对比框
window.锁定月 = async function(月份) {
  if (!(await 询问确认('锁定这个月？', `将 ${月份} 的当前账单固化为历史快照并锁定（锁定后不可再直接编辑）。`))) return;
  const r = await api('/api/settle', { method: 'POST', body: { 月份 } });
  if (r && r.需要核算 && r.核算) {
    核算月(月份, r.核算);
    return;
  }
  if (r && r.错误) { 提示(r.错误); return; }
  全局 = await api('/api/all');
  if (r.自检 && !r.自检.通过) {
    打开模态(`<h2>已锁定 ${月份}，但自检发现差异</h2>
      <div style="background:var(--warn-bg);color:var(--warn-text);padding:12px 16px;border-radius:10px;font-size:14px;line-height:1.8;margin:10px 0">${r.自检.差异列表.map(x => 转义(x)).join('<br>')}</div>
      <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px"><button class="btn" onclick="关闭模态()">知道了</button></div>`);
  } else {
    提示(`已锁定 ${月份}（数据自检一致）`);
  }
  刷新设置详情();
};
window.添加房源 = async function() {
  const 房号 = document.getElementById('新房号').value.trim();
  const 房型 = document.getElementById('新房型').value;
  if (!房号) { 提示('请填房号'); return; }
  const r = await api('/api/houses', { method: 'POST', body: { 房号, 房型 } });
  if (r.错误) { 提示(r.错误); return; }
  提示('已添加'); 刷新设置详情();
};
window.切换房型 = async function(id, 当前, 房号) {
  const 顺序 = ['月租', '日租', '自住房'];
  const i = 顺序.indexOf(当前 || '月租');
  const 新 = 顺序[(i + 1) % 顺序.length];
  if (房号) {
    const [rooms, 房态包] = await Promise.all([api('/api/rooms'), api('/api/roomstatus').catch(() => ({ 房间: [] }))]);
    const 月租房 = rooms.find(r => r.房号 === 房号 && r.月租金 !== '' && r.月租金 != null);
    const 日租房 = ((房态包 && 房态包.房间) || []).find(x => x.房号 === 房号 && x.状态 && x.状态 !== '空闲');
    if (月租房) {
      const 客 = 月租房.租客姓名 ? `（租客：${转义(月租房.租客姓名)}）` : '';
      if (!await 询问确认('确认切换房型？', `房号「<b>${转义(房号)}</b>」当前正在<b>月租出租</b>${客}，切换为「${新}」可能影响账单与房态，确定继续？`)) return;
    } else if (日租房) {
      const 态文 = 日租房.状态 === '在住' ? `<b>日租未退房</b>${日租房.客人 ? `（客人：${转义(日租房.客人)}）` : ''}` : `<b>日租${转义(日租房.状态)}</b>`;
      if (!await 询问确认('确认切换房型？', `房号「<b>${转义(房号)}</b>」当前${态文}，切换为「${新}」后将不再显示在日租房态，确定继续？`)) return;
    }
  }
  const r = await api(`/api/houses/${id}`, { method: 'PUT', body: { 房型: 新 } });
  if (!r || r.错误) { 提示((r && r.错误) || '切换房型失败'); return; }
  提示('已切换为' + 新); 刷新设置详情();
};


// 已锁定月份：极简单行时间线（中性小锁图标 + 轻量行内操作，告别方框按钮）
function 锁月卡HTML(k) {
  const 已锁 = Boolean(k.快照);
  const 月 = 转义(k.月份);
  const 锁图标 = 已锁
    ? `<span class="锁月图标 已锁" title="已锁定">${线性锁SVG}</span>`
    : `<span class="锁月图标 待锁" title="未锁定">${线性开锁SVG}</span>`;
  const 时 = 已锁 ? `锁定于 ${转义((k.快照.锁定时间 || '').slice(0, 10))}` : '未锁定 · 改完核算后锁定';
  const 操 = 已锁
    ? `<button type="button" class="锁月轻操 解" onclick="解锁月('${月}')">${线性开锁SVG}<span>解锁</span></button>`
    : `<button type="button" class="锁月轻操" onclick="核算月('${月}')">核算</button><span class="锁月隔">·</span><button type="button" class="锁月轻操 主" onclick="锁定月('${月}')">${线性锁SVG}<span>锁定</span></button>`;
  return `<div class="锁月行项${已锁 ? ' 已锁' : ' 待锁'}">
    <div class="锁月行左">${锁图标}<span class="锁月卡月">${月}</span></div>
    <div class="锁月卡时">${时}</div>
    <div class="锁月卡操">${操}</div>
  </div>`;
}

// ============ 安全设置：模型服务与 API 网关配置 ============
const AI服务预设表 = {
  deepseek: { 名: 'DeepSeek 官方', 协议: 'openai', 地址: 'https://api.deepseek.com', 默认模型: 'deepseek-chat' },
  openai: { 名: 'OpenAI 兼容网关', 协议: 'openai', 地址: 'https://api.openai.com/v1', 默认模型: 'gpt-4o-mini' },
  siliconflow: { 名: 'SiliconFlow（硅基流动）', 协议: 'openai', 地址: 'https://api.siliconflow.cn/v1', 默认模型: 'deepseek-ai/DeepSeek-V3' },
  dashscope: { 名: '阿里云百炼（通义千问）', 协议: 'openai', 地址: 'https://dashscope.aliyuncs.com/compatible-mode/v1', 默认模型: 'qwen-plus' },
  gemini: { 名: 'Google AI Studio', 协议: 'gemini', 地址: 'https://generativelanguage.googleapis.com', 默认模型: 'gemini-flash-latest' },
  claude: { 名: 'Anthropic Claude', 协议: 'anthropic', 地址: 'https://api.anthropic.com', 默认模型: 'claude-sonnet-4-5' },
};

function AI协议标签名(proto) {
  return proto === 'gemini' ? 'Google AI Studio' : (proto === 'anthropic' ? 'Claude 原生协议' : 'OpenAI 兼容协议');
}

function 推断AI端点预览(proto, baseUrl, model) {
  const s = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!s) return '填写服务端点后将在此显示实际请求路径';
  try {
    const u = new URL(s);
    let p = u.pathname.replace(/\/+$/, '');
    if (proto === 'gemini') {
      if (p.endsWith('/v1beta/models')) p = p.slice(0, -'/v1beta/models'.length);
      else if (p.endsWith('/v1beta')) p = p.slice(0, -'/v1beta'.length);
      const m = String(model || 'gemini-flash-latest').trim().replace(/^models\//, '') || 'gemini-flash-latest';
      return `请求端点：${u.origin}${p}/v1beta/models/${m}:generateContent`;
    }
    if (proto === 'anthropic') {
      if (p.endsWith('/v1/messages')) p = p.slice(0, -'/v1/messages'.length);
      else if (p.endsWith('/v1')) p = p.slice(0, -'/v1'.length);
      return `请求端点：${u.origin}${p}/v1/messages`;
    }
    if (p.endsWith('/chat/completions')) p = p.slice(0, -'/chat/completions'.length);
    if (!p || p === '/') p = '/v1';
    return `请求端点：${u.origin}${p}/chat/completions`;
  } catch (e) {
    return '端点格式待完善（请以 http:// 或 https:// 开头）';
  }
}

function 是AI主力模型(name) {
  const s = String(name || '').trim();
  if (!s) return false;
  if (/computer-use|robotics|deep-research|banana|antigravity|-tts|-image|transcribe|lyria|imagen|embedding|whisper|audio|realtime/i.test(s)) return false;
  if (/-\d{2}-\d{4}$/.test(s) || /^gemma-\d+-\d+b/i.test(s) && /a\d+b/.test(s)) return false;
  return true;
}

function 提取AI模型代际(name) {
  const s = String(name || '').trim().toLowerCase();
  if (!s) return null;
  const patterns = [
    /^gemini-(\d+)(?:[.-]|$)/,
    /^gpt-(\d+)(?:[.-]|$)/,
    /^claude-(?:(?:sonnet|opus|haiku)-)?(\d+)(?:[.-]|$)/,
    /^qwen-?(\d+)(?:[.-]|$)/,
    /^deepseek-(?:v|r)(\d+)(?:[.-]|$)/,
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 1) return n;
    }
  }
  return null;
}

function 是AI推荐模型(name, highestGen = null) {
  const s = String(name || '').trim().toLowerCase();
  if (!s || !是AI主力模型(s)) return false;
  if (/(^|-)latest$/.test(s)) return true;
  if (/^(deepseek-(chat|reasoner)|qwen-max)$/.test(s)) return true;
  const gen = 提取AI模型代际(s);
  if (highestGen != null && gen === highestGen && !/(?:^|[-_.])(preview|exp|customtools|nano|mini)(?:$|[-_.])/i.test(s)) {
    return true;
  }
  return /^(gemini-4-neon|claude-(sonnet|opus)-\d+[-0-9]*|gpt-(4o|4\.1|[5-9]))$/.test(s);
}

function 计算AI模型权重(name, highestGen = null) {
  const s = String(name || '').toLowerCase();
  if (/^gemini-4-neon$/.test(s) && (!highestGen || highestGen <= 4)) return 0;
  if (/(^|-)latest$/.test(s)) return 1;
  const gen = 提取AI模型代际(s);
  if (gen != null) {
    const base = highestGen != null ? Math.max(0, highestGen - gen) * 10 : Math.max(0, 10 - gen) * 10;
    const isExp = /(?:^|[-_.])(preview|exp|argon|carbon|hydrogen|customtools)(?:$|[-_.])/i.test(s);
    return 10 + base + (isExp ? 4 : 0);
  }
  if (/^(deepseek-(chat|reasoner)|qwen-(max|plus|turbo))/.test(s)) return 15;
  if (/preview|exp|argon|carbon|hydrogen|customtools/i.test(s)) return 90;
  return 95;
}

function 构建AI模型分类数据(pool) {
  const raw = (Array.isArray(pool) ? pool : [])
    .map((name, idx) => ({ idx, name: String(name || '') }))
    .filter(x => x.name);

  const gens = new Set();
  for (const x of raw) {
    if (!是AI主力模型(x.name)) continue;
    const g = 提取AI模型代际(x.name);
    if (g != null) gens.add(g);
  }
  const genList = [...gens].sort((a, b) => b - a);
  const highestGen = genList.length ? genList[0] : null;

  const sorted = [...raw].sort((a, b) => {
    const wa = 计算AI模型权重(a.name, highestGen);
    const wb = 计算AI模型权重(b.name, highestGen);
    if (wa !== wb) return wa - wb;
    return b.name.localeCompare(a.name, undefined, { numeric: true });
  });

  const featured = sorted.filter(x => 是AI主力模型(x.name));
  const core = (featured.length ? featured : sorted).slice(0, 8);
  const tabs = [{ key: 'core', label: `主力推荐 (${core.length})`, items: core }];

  if (genList.length >= 2) {
    const topTwo = genList.slice(0, 2);
    for (const g of topTwo) {
      const items = sorted.filter(x => {
        const xg = 提取AI模型代际(x.name);
        if (xg === g) return true;
        if (g === highestGen && (/^gemini-omni/i.test(x.name) || /-(pro|flash)(-lite)?-latest$/i.test(x.name))) return true;
        return false;
      });
      if (items.length) tabs.push({ key: `${g}.x`, label: `${g}.x 系列`, items });
    }
  } else {
    const reasoning = sorted.filter(x => /reasoner|r1|o1|o3|o4|qwq|thinking/i.test(x.name));
    const chat = sorted.filter(x => 是AI主力模型(x.name) && !/reasoner|r1|o1|o3|o4|qwq|thinking/i.test(x.name));
    if (reasoning.length && chat.length) {
      tabs.push({ key: 'chat', label: '对话系列', items: chat });
      tabs.push({ key: 'reasoning', label: '推理思考', items: reasoning });
    }
  }
  tabs.push({ key: 'all', label: `历史/全部 (${sorted.length})`, items: sorted });
  return { sorted, core, tabs, highestGen };
}

function 渲染AI模型选择区HTML() {
  const pool = Array.isArray(window._ai编辑器模型池) ? window._ai编辑器模型池 : [];
  if (!pool.length) {
    return `<div class="ai模型面板 空"><div class="ai模空提示">填入服务端点与访问密钥后，点击右上角「同步模型列表」即可加载分组模型卡片；亦支持直接在上方输入模型 ID。</div></div>`;
  }
  const kw = String(window._ai模型筛选词 || '').trim().toLowerCase();
  const curModel = String(document.getElementById('ai编_模型')?.value || (window._ai编辑态 && window._ai编辑态.model) || '').trim();
  const { sorted, tabs, highestGen } = 构建AI模型分类数据(pool);

  let activeTab = window._ai模型当前分类 || 'core';
  if (!tabs.some(t => t.key === activeTab)) activeTab = 'core';
  window._ai模型当前分类 = activeTab;

  const activeObj = tabs.find(t => t.key === activeTab) || tabs[0];
  const matched = kw ? sorted.filter(x => x.name.toLowerCase().includes(kw)) : activeObj.items;
  const shown = matched.slice(0, 120);
  const 需限高 = !kw && activeTab !== 'core' && shown.length > 8 || (kw && shown.length > 10);

  let 提示文 = '';
  if (kw) {
    提示文 = `全库匹配到 ${matched.length} 个包含 “${转义(window._ai模型筛选词)}” 的模型`;
  } else if (activeTab === 'core') {
    提示文 = `默认仅展示 ${activeObj.items.length} 个高频主力模型，点击分类标签可查看完整列表`;
  } else if (activeTab === 'all') {
    提示文 = `全部可用模型（含历史与多模态实验模型，共 ${matched.length} 个）`;
  } else {
    提示文 = `${转义(activeObj.label)} 共 ${matched.length} 个模型`;
  }

  return `<div class="ai模型面板">
    <div class="ai模工栏">
      <div class="ai模分签" role="tablist">
        ${tabs.map(t => {
          const isAct = !kw && activeTab === t.key;
          return `<button type="button" class="ai模签钮${isAct ? ' 激活' : ''}" data-tab="${转义(t.key)}" onclick="切AI模型分类(this.dataset.tab)">${转义(t.label)}</button>`;
        }).join('')}
      </div>
      <div class="ai模搜盒">
        <svg class="ai模搜镜" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input type="text" id="ai模型筛选框" class="ai模型筛输" placeholder="按模型 ID 筛选..." value="${转义(window._ai模型筛选词 || '')}" oninput="筛选AI模型列表(this.value)">
        ${kw ? `<button type="button" class="ai模清筛钮" title="清除筛选" onclick="清除AI模型筛选()">×</button>` : ''}
      </div>
    </div>
    <div class="ai模状态行">
      <span class="ai模状态字">${提示文}</span>
      <span class="ai当前模标" id="ai当前模标">当前: ${转义(curModel || '未选择')}</span>
    </div>
    ${shown.length ? `<div class="ai模型新格${需限高 ? ' 限高' : ''}">
      ${shown.map(item => {
        const 是选中 = item.name === curModel;
        const 是推荐 = 是AI推荐模型(item.name, highestGen);
        return `<button type="button" class="ai模型胶囊${是选中 ? ' 选中' : ''}" data-model="${转义(item.name)}" title="${转义(item.name)}" onclick="选AI模型ID(this.dataset.model)">
          <span class="ai模囊左">
            ${是选中
              ? `<svg class="ai模对勾" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`
              : '<span class="ai模型点"></span>'}
            <span class="ai模型名">${转义(item.name)}</span>
          </span>
          ${是推荐 ? '<em class="ai荐标">推荐</em>' : ''}
        </button>`;
      }).join('')}
    </div>` : `<div class="ai模空态">
      <p>未找到匹配的模型 ID</p>
      <button type="button" class="ai模重置链" onclick="重置AI模型筛选()">重置筛选条件</button>
    </div>`}
    ${matched.length > 120 ? `<div style="font-size:11.5px;color:var(--次文字);margin-top:8px">仅展示前 120 项，可输入关键词进一步缩小范围</div>` : ''}
  </div>`;
}

function 渲染AI代理状态条HTML(编辑) {
  const 已有 = Boolean(编辑 && 编辑.id);
  if (!已有 || !编辑.hasProxy) return '';
  if (编辑.clearProxy) {
    return `<div class="ai代理态条 待清" id="ai代理态条"><span>保存后将清除原代理并恢复服务器直连</span><button type="button" class="ai微链钮" onclick="撤销清除AI代理()">撤销</button></div>`;
  }
  return `<div class="ai代理态条" id="ai代理态条"><span>当前已启用代理：<code>${转义(编辑.proxyUrlMasked)}</code></span><button type="button" class="ai微链钮" onclick="标记清除AI代理()">改回直连</button></div>`;
}

function 渲染AI设置面板HTML() {
  const cfg = window._ai设置缓存 || { autoFallback: true, providers: [] };
  const list = Array.isArray(cfg.providers) ? cfg.providers : [];
  const 可用数 = list.filter(p => p.enabled && p.hasKey && p.model).length;
  const 编辑 = window._ai编辑态 || null;

  const 列表HTML = list.length
    ? `<div class="ai渠道列">
        ${list.map(p => {
          const lt = p.lastTest;
          const 测试标 = lt
            ? `<span class="ai测标 ${lt.ok ? '对' : '错'}" title="${转义(lt.message || '')}">${lt.ok ? `✓ ${lt.latencyMs || 0}ms` : '✕ 连接失败'}${lt.time ? ' · ' + 转义(lt.time) : ''}</span>`
            : '<span class="ai测标 空">未测试</span>';
          return `<div class="ai渠道卡${p.enabled ? '' : ' 停用'}${p.isPrimary ? ' 主用' : ''}">
            <div class="ai渠道卡左">
              <div class="ai渠道顶">
                <b>${转义(p.name)}</b>
                ${p.isPrimary ? '<span class="徽章 已核收">首选</span>' : ''}
                <span class="ai协议标">${转义(AI协议标签名(p.protocol))}</span>
                ${!p.enabled ? '<span class="徽章">已停用</span>' : ''}
                ${测试标}
              </div>
              <div class="ai渠道元">
                <span>模型：<code>${转义(p.model || '未选择')}</code></span>
                <span>端点：<code>${转义(p.baseUrl || '')}</code></span>
                <span>密钥：<code>${转义(p.apiKeyMasked || (p.hasKey ? '已配置' : '未配置'))}</code></span>
                ${p.hasProxy ? `<span>代理：<code>${转义(p.proxyUrlMasked || '已配置')}</code></span>` : ''}
              </div>
            </div>
            <div class="ai渠道操">
              <label class="ai小开关" title="${p.enabled ? '已启用，点击停用' : '已停用，点击启用'}"><input type="checkbox" ${p.enabled ? 'checked' : ''} onchange="切换AI渠道启用('${转义(p.id)}',this.checked)"><span class="ai拨杆轨"></span><span>${p.enabled ? '已启用' : '已停用'}</span></label>
              <span class="ai操隔"></span>
              ${!p.isPrimary ? `<button type="button" class="ai轻操钮" onclick="设为AI主渠道('${转义(p.id)}')">设为首选</button>` : ''}
              <button type="button" class="ai轻操钮" id="ai测钮_${转义(p.id)}" onclick="测试已存AI渠道('${转义(p.id)}')">连通测试</button>
              <button type="button" class="ai轻操钮" onclick="打开AI渠道编辑('${转义(p.id)}')">编辑</button>
              <button type="button" class="ai轻操钮 危" onclick="删除AI渠道('${转义(p.id)}')">移除</button>
            </div>
          </div>`;
        }).join('')}
      </div>`
    : `<div class="ai空引导">尚未配置模型服务端点。点击右上角「+ 新增服务端点」接入 DeepSeek、Google AI Studio、Claude 或兼容网关；国内环境可直连国产模型，境外官方接口可配置 HTTP / SOCKS5 代理转发。</div>`;

  let 表单HTML = '';
  if (编辑) {
    window._ai编辑器模型池 = Array.isArray(编辑.models) ? 编辑.models : [];
    const 已有 = Boolean(编辑.id);
    const 代理占位 = (已有 && 编辑.hasProxy)
      ? (编辑.clearProxy ? '如需重新启用代理，直接在此输入新代理地址即可' : '留空继续使用当前代理；输入新代理地址则直接覆盖')
      : '国内模型留空直连；境外接口可填 http:// 或 socks5://user:pass@host:port';

    表单HTML = `<div class="ai编辑盒" id="ai编辑盒">
      <div class="ai编辑头">
        <h3>${已有 ? `编辑端点：${转义(编辑.name)}` : '新增服务端点'}</h3>
        <button type="button" class="ai轻操钮" onclick="取消AI渠道编辑()">收起</button>
      </div>
      <div class="ai预设条">
        <span style="font-size:12px;color:var(--次文字)">预设模板：</span>
        <button type="button" class="ai预设钮" onclick="套用AI预设('deepseek')">DeepSeek</button>
        <button type="button" class="ai预设钮" onclick="套用AI预设('openai')">OpenAI 兼容</button>
        <button type="button" class="ai预设钮" onclick="套用AI预设('siliconflow')">SiliconFlow</button>
        <button type="button" class="ai预设钮" onclick="套用AI预设('dashscope')">阿里云百炼</button>
        <button type="button" class="ai预设钮" onclick="套用AI预设('gemini')">Google AI Studio</button>
        <button type="button" class="ai预设钮" onclick="套用AI预设('claude')">Anthropic Claude</button>
      </div>
      <div class="表单" style="margin-top:10px">
        <div class="字段">
          <label>节点名称</label>
          <input id="ai编_名" value="${转义(编辑.name || '')}" placeholder="如：DeepSeek 主节点 / Google AI Studio">
        </div>
        <div class="字段">
          <label>协议规范</label>
          <select id="ai编_协议" onchange="预览AI端点()">
            <option value="openai" ${编辑.protocol === 'openai' ? 'selected' : ''}>OpenAI 兼容协议</option>
            <option value="gemini" ${编辑.protocol === 'gemini' ? 'selected' : ''}>Google AI Studio（Gemini 官方协议）</option>
            <option value="anthropic" ${编辑.protocol === 'anthropic' ? 'selected' : ''}>Anthropic Claude 原生协议</option>
          </select>
        </div>
        <div class="字段" style="grid-column:1 / -1">
          <label>服务端点（Base URL）</label>
          <input id="ai编_地址" value="${转义(编辑.baseUrl || '')}" placeholder="https://api.deepseek.com" oninput="预览AI端点()" autocomplete="off">
          <div id="ai端点预览" style="font-size:12px;color:var(--次文字);margin-top:4px">${转义(推断AI端点预览(编辑.protocol, 编辑.baseUrl, 编辑.model))}</div>
        </div>
        <div class="字段" style="grid-column:1 / -1">
          <label>访问密钥（API Key）${已有 && 编辑.hasKey ? `（已存 ${转义(编辑.apiKeyMasked)}，留空保持不变）` : ''}</label>
          <div style="position:relative;display:flex;align-items:center">
            <input id="ai编_密钥" type="password" value="" placeholder="${已有 && 编辑.hasKey ? '已配置，留空保持不变；输入新密钥则覆盖' : 'sk-...'}" autocomplete="new-password" data-lpignore="true" style="width:100%;padding-right:38px">
            <button type="button" onclick="切换密码框显隐('ai编_密钥', this)" aria-label="显示或隐藏 API Key" title="显示或隐藏 API Key" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;padding:4px;cursor:pointer;color:var(--次文字);display:flex;align-items:center;justify-content:center">${TS眼睛图标.闭}</button>
          </div>
        </div>
        <div class="字段" style="grid-column:1 / -1">
          <label>网络代理（Proxy，可选）</label>
          <div id="ai代理态容器">${渲染AI代理状态条HTML(编辑)}</div>
          <input id="ai编_代理" value="" placeholder="${代理占位}" oninput="输入AI代理框()" autocomplete="off">
        </div>
        <div class="字段" style="grid-column:1 / -1">
          <div class="ai模标头行">
            <label for="ai编_模型" style="margin:0">默认模型</label>
            <span id="ai模型同步提示" class="ai同步提示"></span>
          </div>
          <div class="ai模输行">
            <div class="ai模输包">
              <input id="ai编_模型" class="ai模主输" value="${转义(编辑.model || '')}" placeholder="输入或从下方选择模型 ID..." oninput="输入AI模型框(this.value)">
              <button type="button" class="ai清模钮" onclick="清空AI模型输入()" title="清空模型输入" aria-label="清空模型输入">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
            <button type="button" class="ai同步模钮" id="ai拉模型钮" onclick="拉取AI表单模型()">
              <svg class="ai同步标" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
              <span id="ai拉模型字">同步模型列表</span>
            </button>
          </div>
          <div id="ai模型选择容器">${渲染AI模型选择区HTML()}</div>
        </div>
      </div>
      <div class="ai编底栏">
        <label class="ai小开关">
          <input type="checkbox" id="ai编_主用" ${编辑.isPrimary ? 'checked' : ''}>
          <span class="ai拨杆轨"></span>
          <span>设为首选主节点</span>
        </label>
        <div class="ai编底钮组">
          <button type="button" class="ai精次钮" id="ai表单测试钮" onclick="测试AI表单连接()">连通测试</button>
          <button type="button" class="ai精次钮 淡" onclick="取消AI渠道编辑()">取消</button>
          <button type="button" class="ai精主钮" onclick="保存AI渠道表单()">保存配置</button>
        </div>
      </div>
      <div id="ai表单测试结果" style="margin-top:10px"></div>
    </div>`;
  }

  return `
    <div class="ai面板头">
      <div>
        <h2 style="margin:0 0 4px">模型服务与 API 网关 ${可用数 ? `<span class="徽章 已核收">${可用数} 路就绪</span>` : '<span class="徽章">未启用</span>'}</h2>
        <p style="color:var(--次文字);font-size:13px;margin:0">支持配置多路模型服务端点与主备自动容灾。访问密钥与代理凭据独立隔离存储于服务端，业务数据出站前自动完成身份脱敏。</p>
      </div>
      <div class="ai面板顶操">
        <label class="ai容灾胶囊" title="首选节点超时、限流或异常时，自动切换至下一个已启用节点">
          <input type="checkbox" ${cfg.autoFallback ? 'checked' : ''} onchange="切换AI自动切换(this.checked)">
          <span class="ai拨杆轨"></span>
          <span>自动容灾</span>
        </label>
        <button type="button" class="btn" onclick="打开AI渠道编辑('')">+ 新增服务端点</button>
      </div>
    </div>
    ${列表HTML}
    ${表单HTML}
    <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
      <div class="高设卡头" style="margin-bottom:8px">
        <div>
          <h3 style="margin:0 0 4px">外部自动化待办摘要接口（n8n / Webhook · 可选）${(window._摘要配置缓存 && window._摘要配置缓存.enabled) ? ' <span class="徽章 已核收">已启用</span>' : ' <span class="徽章">未启用</span>'}</h3>
          <p style="margin:0;color:var(--次文字);font-size:12.5px">供 n8n 等自动化工具每日定时拉取今日交租/抄表/日租/到期脱敏待办文本，推送至企业微信或个人微信。需通过请求头 <code>Authorization: Bearer 令牌</code> 访问 <code>GET /api/digest</code>。</p>
        </div>
        <div class="工具栏" style="margin:0">
          <button type="button" class="btn 次 行内" onclick="生成摘要令牌()">${(window._摘要配置缓存 && window._摘要配置缓存.hasToken) ? '重置访问令牌' : '生成访问令牌'}</button>
          ${(window._摘要配置缓存 && window._摘要配置缓存.enabled) ? `<button type="button" class="btn 次 行内" onclick="停用摘要令牌()">停用</button>` : ''}
        </div>
      </div>
      ${(window._摘要配置缓存 && window._摘要配置缓存.tokenMask) ? `<div style="font-size:12.5px;color:var(--次文字)">当前令牌掩码：<code>${转义(window._摘要配置缓存.tokenMask)}</code>${window._摘要配置缓存.updatedAt ? ` · 更新于 ${转义(window._摘要配置缓存.updatedAt)}` : ''}</div>` : ''}
    </div>`;
}

function 刷新AI设置区DOM() {
  const panel = document.querySelector('[data-安全面板="ai"]');
  if (panel) panel.innerHTML = 渲染AI设置面板HTML();
  const tabBtn = document.querySelector('[data-安全页签="ai"]');
  if (tabBtn) tabBtn.textContent = 'API 与外部连接';
}

window.套用AI预设 = function(键) {
  const p = AI服务预设表[键];
  if (!p) return;
  const 名 = document.getElementById('ai编_名');
  const 协 = document.getElementById('ai编_协议');
  const 地 = document.getElementById('ai编_地址');
  const 模 = document.getElementById('ai编_模型');
  if (名 && !名.value.trim()) 名.value = p.名;
  if (协) 协.value = p.协议;
  if (地) 地.value = p.地址;
  if (模 && !模.value.trim()) 模.value = p.默认模型;
  window.预览AI端点();
};

window.预览AI端点 = function() {
  const proto = document.getElementById('ai编_协议')?.value || 'openai';
  const addr = document.getElementById('ai编_地址')?.value || '';
  const model = document.getElementById('ai编_模型')?.value || '';
  const el = document.getElementById('ai端点预览');
  if (el) el.textContent = 推断AI端点预览(proto, addr, model);
};

window.打开AI渠道编辑 = function(id) {
  const list = (window._ai设置缓存 && window._ai设置缓存.providers) || [];
  window._ai模型筛选词 = '';
  window._ai模型当前分类 = 'core';
  if (id) {
    const item = list.find(x => x.id === id);
    if (!item) return;
    window._ai编辑态 = { ...item, clearProxy: false, models: [...(item.models || [])] };
  } else {
    window._ai编辑态 = {
      id: '',
      name: '',
      protocol: 'openai',
      baseUrl: '',
      model: '',
      models: [],
      hasKey: false,
      apiKeyMasked: '',
      hasProxy: false,
      proxyUrlMasked: '',
      clearProxy: false,
      enabled: true,
      isPrimary: list.length === 0,
    };
  }
  刷新AI设置区DOM();
  setTimeout(() => document.getElementById('ai编辑盒')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
};

window.取消AI渠道编辑 = function() {
  window._ai编辑态 = null;
  window._ai编辑器模型池 = [];
  window._ai模型筛选词 = '';
  window._ai模型当前分类 = 'core';
  刷新AI设置区DOM();
};

function 刷新AI代理态容器() {
  const box = document.getElementById('ai代理态容器');
  const inp = document.getElementById('ai编_代理');
  const cur = window._ai编辑态;
  if (box && cur) box.innerHTML = 渲染AI代理状态条HTML(cur);
  if (inp && cur && cur.id && cur.hasProxy) {
    inp.placeholder = cur.clearProxy
      ? '如需重新启用代理，直接在此输入新代理地址即可'
      : '留空继续使用当前代理；输入新代理地址则直接覆盖';
  }
}

window.标记清除AI代理 = function() {
  if (!window._ai编辑态) return;
  window._ai编辑态.clearProxy = true;
  const p = document.getElementById('ai编_代理');
  if (p) p.value = '';
  刷新AI代理态容器();
};

window.撤销清除AI代理 = function() {
  if (!window._ai编辑态) return;
  window._ai编辑态.clearProxy = false;
  刷新AI代理态容器();
};

window.输入AI代理框 = function() {
  const cur = window._ai编辑态;
  const val = (document.getElementById('ai编_代理')?.value || '').trim();
  if (cur && cur.clearProxy && val) {
    cur.clearProxy = false;
    刷新AI代理态容器();
  }
};

function 读取AI编辑表单数据() {
  const cur = window._ai编辑态 || {};
  const proxyUrl = (document.getElementById('ai编_代理')?.value || '').trim();
  return {
    id: cur.id || '',
    name: (document.getElementById('ai编_名')?.value || '').trim(),
    protocol: document.getElementById('ai编_协议')?.value || 'openai',
    baseUrl: (document.getElementById('ai编_地址')?.value || '').trim(),
    apiKey: (document.getElementById('ai编_密钥')?.value || '').trim(),
    proxyUrl,
    clearProxy: Boolean(!proxyUrl && cur.clearProxy),
    model: (document.getElementById('ai编_模型')?.value || '').trim(),
    isPrimary: Boolean(document.getElementById('ai编_主用')?.checked),
    models: Array.isArray(window._ai编辑器模型池) ? window._ai编辑器模型池 : [],
  };
}

window.切AI模型分类 = function(tab) {
  window._ai模型当前分类 = tab || 'core';
  window._ai模型筛选词 = '';
  const box = document.getElementById('ai模型选择容器');
  if (box) box.innerHTML = 渲染AI模型选择区HTML();
};

window.输入AI模型框 = function(val) {
  if (window._ai编辑态) window._ai编辑态.model = String(val || '').trim();
  window.预览AI端点();
  const box = document.getElementById('ai模型选择容器');
  if (box && Array.isArray(window._ai编辑器模型池) && window._ai编辑器模型池.length) {
    box.innerHTML = 渲染AI模型选择区HTML();
  }
};

window.清空AI模型输入 = function() {
  const 模框 = document.getElementById('ai编_模型');
  if (模框) { 模框.value = ''; 模框.focus(); }
  window.输入AI模型框('');
};

window.清除AI模型筛选 = function() {
  window._ai模型筛选词 = '';
  const box = document.getElementById('ai模型选择容器');
  if (box) box.innerHTML = 渲染AI模型选择区HTML();
  document.getElementById('ai模型筛选框')?.focus();
};

window.重置AI模型筛选 = function() {
  window._ai模型筛选词 = '';
  window._ai模型当前分类 = 'core';
  const box = document.getElementById('ai模型选择容器');
  if (box) box.innerHTML = 渲染AI模型选择区HTML();
};

window.拉取AI表单模型 = async function() {
  const btn = document.getElementById('ai拉模型钮');
  const txt = document.getElementById('ai拉模型字');
  const tip = document.getElementById('ai模型同步提示');
  const form = 读取AI编辑表单数据();
  if (!form.baseUrl) { 提示('请先填写服务端点（Base URL）'); return; }
  if (!form.apiKey && !form.id) { 提示('请先填写访问密钥（API Key）'); return; }
  if (btn) { btn.disabled = true; btn.classList.add('同步中'); }
  if (txt) txt.textContent = '同步中...';
  try {
    const r = await api('/api/ai/models', {
      method: 'POST',
      timeout: 60000,
      body: { id: form.id, protocol: form.protocol, baseUrl: form.baseUrl, apiKey: form.apiKey, proxyUrl: form.proxyUrl, clearProxy: form.clearProxy },
    });
    if (!r || !r.ok) {
      提示((r && r.错误) || '同步模型列表失败');
      return;
    }
    window._ai编辑器模型池 = Array.isArray(r.models) ? r.models : [];
    if (window._ai编辑态) window._ai编辑态.models = [...window._ai编辑器模型池];
    window._ai模型筛选词 = '';
    if (!window._ai模型当前分类) window._ai模型当前分类 = 'core';
    const box = document.getElementById('ai模型选择容器');
    if (box) box.innerHTML = 渲染AI模型选择区HTML();
    const 模框 = document.getElementById('ai编_模型');
    if (模框 && !模框.value.trim() && window._ai编辑器模型池.length) {
      模框.value = window._ai编辑器模型池[0];
      if (window._ai编辑态) window._ai编辑态.model = 模框.value;
      window.预览AI端点();
      if (box) box.innerHTML = 渲染AI模型选择区HTML();
    }
    if (tip) {
      tip.textContent = `已刷新 · 共 ${window._ai编辑器模型池.length} 个模型`;
      tip.classList.add('显');
      clearTimeout(tip._t);
      tip._t = setTimeout(() => tip.classList.remove('显'), 3200);
    }
    提示(r.提示 || `已同步 ${window._ai编辑器模型池.length} 个模型`);
  } catch (e) {
    提示('同步模型失败：' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove('同步中'); }
    if (txt) txt.textContent = '同步模型列表';
  }
};

window.筛选AI模型列表 = function(val) {
  window._ai模型筛选词 = String(val || '');
  const box = document.getElementById('ai模型选择容器');
  if (!box) return;
  const caret = document.activeElement && document.activeElement.id === 'ai模型筛选框' ? document.activeElement.selectionStart : null;
  box.innerHTML = 渲染AI模型选择区HTML();
  const inp = document.getElementById('ai模型筛选框');
  if (inp && caret !== null) {
    inp.focus();
    try { inp.setSelectionRange(caret, caret); } catch (e) {}
  }
};

window.选AI模型ID = function(model) {
  if (!model) return;
  const 模框 = document.getElementById('ai编_模型');
  if (模框) 模框.value = model;
  if (window._ai编辑态) window._ai编辑态.model = model;
  window.预览AI端点();
  const box = document.getElementById('ai模型选择容器');
  if (box) box.innerHTML = 渲染AI模型选择区HTML();
};

window.测试AI表单连接 = async function() {
  const btn = document.getElementById('ai表单测试钮');
  const resBox = document.getElementById('ai表单测试结果');
  const form = 读取AI编辑表单数据();
  if (!form.baseUrl) { 提示('请先填写服务端点（Base URL）'); return; }
  if (!form.apiKey && !form.id) { 提示('请先填写访问密钥（API Key）'); return; }
  if (!form.model) { 提示('请先填写或选择一个模型'); return; }
  if (btn) { btn.disabled = true; btn.textContent = '测试中...'; }
  if (resBox) resBox.innerHTML = '<div class="ai测果 测中">正在发送连通性探针请求，请稍候…</div>';
  try {
    const r = await api('/api/ai/test', {
      method: 'POST',
      timeout: 60000,
      body: { id: form.id, protocol: form.protocol, baseUrl: form.baseUrl, apiKey: form.apiKey, proxyUrl: form.proxyUrl, clearProxy: form.clearProxy, model: form.model },
    });
    if (r && r.ok) {
      const 附 = (r.reply && r.reply !== '连接正常') ? `（${转义(r.reply)}）` : '';
      if (resBox) resBox.innerHTML = `<div class="ai测果 对">✓ 连通正常（耗时 ${r.latencyMs}ms · 模型 <code>${转义(r.model)}</code>）${附}</div>`;
      if (form.id) {
        const latest = await api('/api/ai/providers').catch(() => null);
        if (latest && latest.providers) window._ai设置缓存 = latest;
      }
    } else {
      if (resBox) resBox.innerHTML = `<div class="ai测果 错">✕ 连接失败：${转义((r && r.错误) || '未知错误')}</div>`;
    }
  } catch (e) {
    if (resBox) resBox.innerHTML = `<div class="ai测果 错">✕ 请求失败：${转义(e.message)}</div>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '连通测试'; }
  }
};

window.保存AI渠道表单 = async function() {
  const form = 读取AI编辑表单数据();
  if (!form.name) { 提示('请填写节点名称'); return; }
  if (!form.baseUrl) { 提示('请填写服务端点（Base URL）'); return; }
  if (!form.id && !form.apiKey) { 提示('请填写访问密钥（API Key）'); return; }
  const r = await api('/api/ai/providers', { method: 'POST', body: form });
  if (!r || r.错误) { 提示((r && r.错误) || '保存失败'); return; }
  window._ai设置缓存 = r;
  window._ai编辑态 = null;
  window._ai编辑器模型池 = [];
  window._ai模型筛选词 = '';
  window._ai显示全部模型 = false;
  const allRes = await api('/api/all').catch(() => null);
  if (allRes && allRes.settings) 全局.settings = allRes.settings;
  提示('端点配置已保存');
  刷新AI设置区DOM();
};

window.测试已存AI渠道 = async function(id) {
  const btn = document.getElementById('ai测钮_' + id);
  if (btn) { btn.disabled = true; btn.textContent = '测试中...'; }
  try {
    const r = await api('/api/ai/test', { method: 'POST', body: { id }, timeout: 60000 });
    const latest = await api('/api/ai/providers').catch(() => null);
    if (latest && latest.providers) window._ai设置缓存 = latest;
    刷新AI设置区DOM();
    if (r && r.ok) {
      const 附 = (r.reply && r.reply !== '连接正常') ? `（${r.reply}）` : '';
      提示(`连通正常（${r.latencyMs}ms）${附}`);
    }
    else 提示('连通测试失败：' + ((r && r.错误) || '未知错误'));
  } catch (e) {
    提示('测试失败：' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '连通测试'; }
  }
};

window.设为AI主渠道 = async function(id) {
  const r = await api('/api/ai/providers/settings', { method: 'PUT', body: { primaryId: id } });
  if (!r || r.错误) { 提示((r && r.错误) || '设置失败'); return; }
  window._ai设置缓存 = r;
  提示('已切换默认主用接口');
  刷新AI设置区DOM();
};

window.切换AI渠道启用 = async function(id, enabled) {
  const r = await api('/api/ai/providers/settings', { method: 'PUT', body: { toggleId: id, enabled: Boolean(enabled) } });
  if (!r || r.错误) { 提示((r && r.错误) || '操作失败'); return; }
  window._ai设置缓存 = r;
  const allRes = await api('/api/all').catch(() => null);
  if (allRes && allRes.settings) 全局.settings = allRes.settings;
  刷新AI设置区DOM();
};

window.切换AI自动切换 = async function(autoFallback) {
  const r = await api('/api/ai/providers/settings', { method: 'PUT', body: { autoFallback: Boolean(autoFallback) } });
  if (!r || r.错误) { 提示((r && r.错误) || '设置失败'); return; }
  window._ai设置缓存 = r;
  提示(r.autoFallback ? '已开启主接口失败自动切换备用' : '已关闭自动切换备用');
};

window.删除AI渠道 = async function(id) {
  if (!(await 询问确认('删除 AI 接口', '确定删除这个 AI 接口配置吗？'))) return;
  const r = await api(`/api/ai/providers/${id}`, { method: 'DELETE' });
  if (!r || r.错误) { 提示((r && r.错误) || '删除失败'); return; }
  window._ai设置缓存 = r;
  if (window._ai编辑态 && window._ai编辑态.id === id) window._ai编辑态 = null;
  const allRes = await api('/api/all').catch(() => null);
  if (allRes && allRes.settings) 全局.settings = allRes.settings;
  提示('已删除 AI 接口');
  刷新AI设置区DOM();
};

window.填充AI渠道下拉 = async function(selectId) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const cfg = await api('/api/ai/providers').catch(() => ({ providers: [] }));
  window._ai设置缓存 = cfg;
  const 可用 = (cfg.providers || []).filter(p => p.enabled && p.hasKey && p.model);
  if (可用.length <= 1) {
    sel.style.display = 'none';
    sel.innerHTML = '<option value="">默认主用</option>';
    return;
  }
  sel.style.display = '';
  sel.innerHTML = `<option value="">自动（主用优先容灾）</option>` +
    可用.map(p => `<option value="${转义(p.id)}">${转义(p.name)}${p.isPrimary ? ' [主用]' : ''} · ${转义(p.model)}</option>`).join('');
};

const AI诊断缓存存储键 = 'ai诊断结果缓存_v1';
const AI诊断窗几何键 = 'ai诊窗几何_v1';
window._ai诊缓存列表 = null;
window._ai诊窗状态 = (() => {
  let saved = {};
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(AI诊断窗几何键);
      if (raw) saved = JSON.parse(raw) || {};
    }
  } catch (e) {}
  return {
    visible: false,
    minimized: false,
    activeKey: '',
    providerId: '',
    left: typeof saved.left === 'number' ? saved.left : null,
    top: typeof saved.top === 'number' ? saved.top : null,
    width: typeof saved.width === 'number' ? Math.max(360, saved.width) : 640,
    height: typeof saved.height === 'number' ? Math.max(260, saved.height) : 560,
    maximized: false,
    prevBox: null,
  };
})();
window._ai诊请求池 = new Map();

function 保存AI诊窗几何() {
  try {
    if (typeof localStorage === 'undefined' || window._ai诊窗状态.maximized) return;
    const st = window._ai诊窗状态;
    localStorage.setItem(AI诊断窗几何键, JSON.stringify({
      left: st.left,
      top: st.top,
      width: st.width,
      height: st.height,
    }));
  } catch (e) {}
}

function 构造AI诊断Key(月份, 房号) {
  const m = String(月份 || '').trim().slice(0, 7);
  const r = String(房号 || '').trim();
  return `${m}|${r || 'ALL'}`;
}

function 取AI诊断缓存列表() {
  if (Array.isArray(window._ai诊缓存列表)) return window._ai诊缓存列表;
  let arr = [];
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(AI诊断缓存存储键);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) arr = parsed.filter(x => x && x.key && x.status !== 'loading');
      }
    }
  } catch (e) {}
  window._ai诊缓存列表 = arr.slice(0, 20);
  return window._ai诊缓存列表;
}

function 写AI诊断缓存列表(arr) {
  const list = Array.isArray(arr) ? arr.slice(0, 20) : [];
  window._ai诊缓存列表 = list;
  try {
    if (typeof sessionStorage !== 'undefined') {
      const persist = list.filter(x => x && x.status === 'ok').slice(0, 20);
      sessionStorage.setItem(AI诊断缓存存储键, JSON.stringify(persist));
    }
  } catch (e) {}
}

function 有AI诊断缓存(月份, 房号) {
  const key = 构造AI诊断Key(月份, 房号);
  return 取AI诊断缓存列表().some(x => x.key === key && x.status === 'ok');
}

function 同步页面AI诊断按钮文案(key) {
  if (typeof document === 'undefined') return;
  const cached = 取AI诊断缓存列表().some(x => x.key === key && x.status === 'ok');
  document.querySelectorAll('[data-ai诊键]').forEach(btn => {
    if (btn.getAttribute('data-ai诊键') !== key) return;
    if (cached) {
      btn.textContent = btn.textContent.includes('解读') ? '✨ 查看解读' : '✨ 查看诊断';
    }
  });
}

function 绑定AI诊断窗拖拽(winEl) {
  if (!winEl || winEl.dataset.dragBound === '1') return;
  winEl.dataset.dragBound = '1';
  let mode = ''; // 'move' | 'resize'
  let dir = '';
  let startX = 0, startY = 0, startLeft = 0, startTop = 0, startW = 640, startH = 560;

  winEl.addEventListener('mousedown', e => {
    if (typeof window !== 'undefined' && window.innerWidth <= 640) return;
    const handle = e.target && e.target.closest ? e.target.closest('.ai缩柄') : null;
    const head = !handle && e.target && e.target.closest ? e.target.closest('.ai诊头') : null;
    if (!handle && !head) return;
    if (head && e.target.closest('button, select, input, option')) return;
    const rect = winEl.getBoundingClientRect();
    startX = e.clientX;
    startY = e.clientY;
    startLeft = rect.left;
    startTop = rect.top;
    startW = rect.width;
    startH = rect.height;
    winEl.style.right = 'auto';
    winEl.style.bottom = 'auto';
    winEl.style.left = startLeft + 'px';
    winEl.style.top = startTop + 'px';
    winEl.style.width = startW + 'px';
    winEl.style.height = startH + 'px';
    window._ai诊窗状态.maximized = false;
    window._ai诊窗状态.left = Math.round(startLeft);
    window._ai诊窗状态.top = Math.round(startTop);
    window._ai诊窗状态.width = Math.round(startW);
    window._ai诊窗状态.height = Math.round(startH);
    if (handle) {
      mode = 'resize';
      dir = handle.dataset.dir || '';
    } else {
      mode = 'move';
      dir = '';
    }
    winEl.classList.add('调整中');
    e.preventDefault();
  });

  window.addEventListener('mousemove', e => {
    if (!mode) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const minW = 360;
    const minH = 260;

    if (mode === 'move') {
      const maxL = Math.max(8, vw - Math.min(startW, vw - 16) - 8);
      const maxT = Math.max(8, vh - Math.min(startH, vh - 16) - 8);
      const left = Math.max(8, Math.min(maxL, Math.round(startLeft + dx)));
      const top = Math.max(8, Math.min(maxT, Math.round(startTop + dy)));
      window._ai诊窗状态.left = left;
      window._ai诊窗状态.top = top;
      winEl.style.left = left + 'px';
      winEl.style.top = top + 'px';
      return;
    }

    let left = startLeft;
    let top = startTop;
    let width = startW;
    let height = startH;

    if (dir.includes('e')) {
      width = Math.max(minW, Math.min(vw - startLeft - 8, startW + dx));
    }
    if (dir.includes('s')) {
      height = Math.max(minH, Math.min(vh - startTop - 8, startH + dy));
    }
    if (dir.includes('w')) {
      const maxDelta = startW - minW;
      const minDelta = -(startLeft - 8);
      const clampedDx = Math.max(minDelta, Math.min(maxDelta, dx));
      left = startLeft + clampedDx;
      width = startW - clampedDx;
    }
    if (dir.includes('n')) {
      const maxDelta = startH - minH;
      const minDelta = -(startTop - 8);
      const clampedDy = Math.max(minDelta, Math.min(maxDelta, dy));
      top = startTop + clampedDy;
      height = startH - clampedDy;
    }

    window._ai诊窗状态.left = Math.round(left);
    window._ai诊窗状态.top = Math.round(top);
    window._ai诊窗状态.width = Math.round(width);
    window._ai诊窗状态.height = Math.round(height);
    winEl.style.left = window._ai诊窗状态.left + 'px';
    winEl.style.top = window._ai诊窗状态.top + 'px';
    winEl.style.width = window._ai诊窗状态.width + 'px';
    winEl.style.height = window._ai诊窗状态.height + 'px';
  });

  window.addEventListener('mouseup', () => {
    if (!mode) return;
    mode = '';
    dir = '';
    winEl.classList.remove('调整中');
    保存AI诊窗几何();
  });
}

function 渲染AI诊断悬浮窗() {
  if (typeof document === 'undefined' || !document.body) return;
  let root = document.getElementById('ai诊断悬浮根');
  if (!root) {
    root = document.createElement('div');
    root.id = 'ai诊断悬浮根';
    root.innerHTML = `
      <div class="ai诊窗 隐" id="ai诊窗">
        <div class="ai缩柄 ai缩-n" data-dir="n"></div>
        <div class="ai缩柄 ai缩-s" data-dir="s"></div>
        <div class="ai缩柄 ai缩-w" data-dir="w"></div>
        <div class="ai缩柄 ai缩-e" data-dir="e"></div>
        <div class="ai缩柄 ai缩-nw" data-dir="nw"></div>
        <div class="ai缩柄 ai缩-ne" data-dir="ne"></div>
        <div class="ai缩柄 ai缩-sw" data-dir="sw"></div>
        <div class="ai缩柄 ai缩-se" data-dir="se" title="拖拽右下角调整大小"></div>
        <div class="ai诊内壳" id="ai诊内壳"></div>
      </div>`;
    document.body.appendChild(root);
    绑定AI诊断窗拖拽(document.getElementById('ai诊窗'));
  }
  let pill = document.getElementById('ai诊胶囊');
  if (!pill) {
    pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'ai诊胶囊 隐';
    pill.id = 'ai诊胶囊';
    pill.onclick = () => 展开AI诊断窗();
    const 挂 = typeof window.确保右下悬浮坞 === 'function' ? window.确保右下悬浮坞() : null;
    (挂 && 挂.胶囊排 ? 挂.胶囊排 : document.body).appendChild(pill);
  }

  const win = document.getElementById('ai诊窗');
  const shell = document.getElementById('ai诊内壳');
  const list = 取AI诊断缓存列表();
  const st = window._ai诊窗状态;
  if (!list.length || !st.visible || !shell) {
    win.classList.add('隐');
    pill.classList.add('隐');
    return;
  }

  let cur = list.find(x => x.key === st.activeKey) || list[0];
  st.activeKey = cur.key;

  const 点类 = cur.status === 'loading' ? '忙' : (cur.status === 'err' ? '错' : '');
  const 胶囊标 = cur.status === 'loading' ? `诊断中 · ${cur.标题}…` : `智能诊断 · ${cur.标题}`;
  pill.innerHTML = `<span class="ai诊态点 ${点类}"></span><span>${转义(胶囊标)}</span>`;

  if (st.minimized) {
    win.classList.add('隐');
    pill.classList.remove('隐');
    return;
  }

  pill.classList.add('隐');
  win.classList.remove('隐');
  if (typeof window !== 'undefined' && window.innerWidth > 640) {
    const w = Math.max(360, Math.min(window.innerWidth - 24, st.width || 640));
    const h = Math.max(260, Math.min(window.innerHeight - 24, st.height || 560));
    win.style.width = w + 'px';
    win.style.height = h + 'px';
    if (st.left != null && st.top != null) {
      const clampedL = Math.max(8, Math.min(Math.max(8, window.innerWidth - w - 8), st.left));
      const clampedT = Math.max(8, Math.min(Math.max(8, window.innerHeight - h - 8), st.top));
      win.style.right = 'auto';
      win.style.left = clampedL + 'px';
      win.style.top = clampedT + 'px';
    } else {
      win.style.left = '';
      win.style.right = '28px';
      win.style.top = '72px';
    }
  }

  const 可用渠道 = ((window._ai设置缓存 && window._ai设置缓存.providers) || []).filter(p => p.enabled && p.hasKey && p.model);
  const 渠道选HTML = 可用渠道.length > 1
    ? `<select class="ai诊渠选" title="切换使用的 API 节点" onchange="选择AI诊断窗渠道(this.value)">
        <option value="" ${!st.providerId ? 'selected' : ''}>自动容灾</option>
        ${可用渠道.map(p => `<option value="${转义(p.id)}" ${st.providerId === p.id ? 'selected' : ''}>${转义(p.name)}</option>`).join('')}
      </select>`
    : '';

  const 标签栏HTML = list.length > 1
    ? `<div class="ai诊签栏">${list.map((it, idx) => `
        <div class="ai诊签项${it.key === cur.key ? ' 激活' : ''}">
          <button type="button" class="ai诊签切" onclick="切换AI诊断标签(${idx})">${it.status === 'loading' ? '⏳ ' : (it.status === 'err' ? '✕ ' : '')}${转义(it.标题)}</button>
          <button type="button" class="ai诊签删" title="关闭此条缓存" onclick="移除AI诊断标签(${idx})">×</button>
        </div>`).join('')}
      </div>`
    : '';

  let 正文HTML = '';
  if (cur.status === 'loading') {
    正文HTML = `<div class="ai诊加载">⏳ 正在为 <b>${转义(cur.标题)}</b> 打包脱敏账务证据并推理中…<br><span style="font-size:12px;color:var(--次文字)">可点右上角「—」最小化或直接点进详情页，结果自动保留不丢失</span></div>`;
  } else if (cur.status === 'err') {
    const 缺配 = String(cur.错误 || '').includes('尚未配置');
    正文HTML = `<div class="ai诊错框">
      <div><b>✕ 智能归因失败</b></div>
      <div style="margin-top:6px">${转义(cur.错误 || '未知错误')}</div>
      ${缺配 ? `<div style="margin-top:10px"><button type="button" class="btn 次 小" onclick="关闭AI诊断窗();关闭模态();跳转AI接口设置()">前往配置 API 设置</button></div>` : ''}
    </div>`;
  } else {
    const 切标 = cur.switchedFrom ? `（主用 ${转义(cur.switchedFrom)} 异常，已自动切换）` : '';
    正文HTML = `<div class="ai诊元条">
      <span>${转义(cur.providerName || '')} · <code>${转义(cur.model || '')}</code> · ${cur.latencyMs || 0}ms${切标}</span>
      <span>${cur.time ? '缓存于 ' + 转义(cur.time) : '已缓存（重进不重复扣费）'}</span>
    </div>
    <div class="ai诊断正文">${渲染AI文本HTML(cur.分析 || '')}</div>`;
  }

  shell.innerHTML = `
    <div class="ai诊头" title="按住标题栏拖动位置，拖拽四边或右下角可缩放大小">
      <div class="ai诊头左">
        <span class="ai诊拽点">⋮⋮</span>
        <b>✨ ${转义(cur.标题)}</b>
      </div>
      <div class="ai诊头右">
        ${渠道选HTML}
        <button type="button" class="ai诊头钮" ${cur.status === 'loading' ? 'disabled' : ''} onclick="重跑AI当前诊断()" title="重新调用大模型分析（如刚改完账单）">重测</button>
        ${cur.status === 'ok' ? `<button type="button" class="ai诊头钮" onclick="复制当前AI诊断()">复制</button>` : ''}
        <button type="button" class="ai诊头钮" onclick="切换AI诊断窗最大化()" title="${st.maximized ? '还原上次大小' : '放大到舒适对照视图'}">${st.maximized ? '还原' : '放大'}</button>
        <button type="button" class="ai诊头钮" onclick="最小化AI诊断窗()" title="最小化到右下角">最小化</button>
        <button type="button" class="ai诊头钮" onclick="关闭AI诊断窗()" title="隐藏窗口（结果仍保留，再点直接查看）">✕</button>
      </div>
    </div>
    ${标签栏HTML}
    <div class="ai诊体">${正文HTML}</div>`;
}

async function 执行AI诊断请求(月份, 房号) {
  const key = 构造AI诊断Key(月份, 房号);
  const 标题 = 房号 ? `${房号} (${月份})` : `${月份} 整月`;
  const providerId = window._ai诊窗状态.providerId || '';

  const curList = 取AI诊断缓存列表().filter(x => x.key !== key);
  curList.unshift({ key, 月份, 房号: 房号 || '', 标题, status: 'loading', 分析: '', 错误: '', providerName: '', model: '', latencyMs: 0, switchedFrom: '', time: '' });
  写AI诊断缓存列表(curList);
  window._ai诊窗状态.activeKey = key;
  window._ai诊窗状态.visible = true;
  渲染AI诊断悬浮窗();

  const p = (async () => {
    try {
      const r = await api('/api/ai/diagnose-audit', {
        method: 'POST',
        timeout: 0,
        body: { 月份, 房号: 房号 || '', providerId },
      });
      const nowT = new Date().toTimeString().slice(0, 5);
      const listNow = 取AI诊断缓存列表();
      const idx = listNow.findIndex(x => x.key === key);
      if (idx >= 0) {
        if (r && r.ok) {
          listNow[idx] = {
            key, 月份, 房号: 房号 || '', 标题, status: 'ok',
            分析: r.分析 || '', 错误: '',
            providerName: r.providerName || '', model: r.model || '',
            latencyMs: r.latencyMs || 0, switchedFrom: r.switchedFrom || '', time: nowT,
          };
        } else {
          listNow[idx] = {
            key, 月份, 房号: 房号 || '', 标题, status: 'err',
            分析: '', 错误: (r && r.错误) || '未知错误',
            providerName: '', model: '', latencyMs: 0, switchedFrom: '', time: nowT,
          };
        }
        写AI诊断缓存列表(listNow);
      }
      同步页面AI诊断按钮文案(key);
    } catch (e) {
      const listNow = 取AI诊断缓存列表();
      const idx = listNow.findIndex(x => x.key === key);
      if (idx >= 0) {
        listNow[idx] = {
          key, 月份, 房号: 房号 || '', 标题, status: 'err',
          分析: '', 错误: e && e.message ? e.message : '网络异常',
          providerName: '', model: '', latencyMs: 0, switchedFrom: '', time: '',
        };
        写AI诊断缓存列表(listNow);
      }
    } finally {
      window._ai诊请求池.delete(key);
      渲染AI诊断悬浮窗();
    }
  })();

  window._ai诊请求池.set(key, p);
  return p;
}

window.触发AI核算诊断 = async function(月份, 房号, _容器id, 渠道下拉id) {
  const key = 构造AI诊断Key(月份, 房号);
  if (渠道下拉id) {
    const extSel = document.getElementById(渠道下拉id);
    if (extSel) window._ai诊窗状态.providerId = extSel.value || '';
  }
  window._ai诊窗状态.activeKey = key;
  window._ai诊窗状态.visible = true;
  window._ai诊窗状态.minimized = false;

  if (!window._ai设置缓存 && typeof api === 'function') {
    api('/api/ai/providers').then(cfg => {
      if (cfg && cfg.providers) {
        window._ai设置缓存 = cfg;
        if (window._ai诊窗状态.visible) 渲染AI诊断悬浮窗();
      }
    }).catch(() => {});
  }

  // 已有缓存结果或正在请求中：直接秒开悬浮窗展示，绝不重复扣 Token
  const hit = 取AI诊断缓存列表().find(x => x.key === key);
  if ((hit && hit.status === 'ok') || window._ai诊请求池.has(key)) {
    渲染AI诊断悬浮窗();
    return;
  }
  await 执行AI诊断请求(月份, 房号);
};

window.重跑AI当前诊断 = function() {
  const cur = 取AI诊断缓存列表().find(x => x.key === window._ai诊窗状态.activeKey);
  if (!cur || window._ai诊请求池.has(cur.key)) return;
  执行AI诊断请求(cur.月份, cur.房号);
};

window.切换AI诊断标签 = function(idx) {
  const list = 取AI诊断缓存列表();
  const it = list[idx];
  if (!it) return;
  window._ai诊窗状态.activeKey = it.key;
  window._ai诊窗状态.minimized = false;
  渲染AI诊断悬浮窗();
};

window.移除AI诊断标签 = function(idx) {
  const list = 取AI诊断缓存列表();
  const removed = list[idx];
  if (!removed) return;
  const next = list.filter((_, i) => i !== idx);
  写AI诊断缓存列表(next);
  if (!next.length) {
    window._ai诊窗状态.visible = false;
    window._ai诊窗状态.activeKey = '';
  } else if (window._ai诊窗状态.activeKey === removed.key) {
    window._ai诊窗状态.activeKey = next[0].key;
  }
  渲染AI诊断悬浮窗();
};

window.切换AI诊断窗最大化 = function() {
  const st = window._ai诊窗状态;
  if (typeof window === 'undefined') return;
  if (!st.maximized) {
    st.prevBox = { left: st.left, top: st.top, width: st.width, height: st.height };
    st.width = Math.min(920, window.innerWidth - 36);
    st.height = Math.min(760, window.innerHeight - 48);
    st.left = Math.max(16, Math.round((window.innerWidth - st.width) / 2));
    st.top = Math.max(16, Math.round((window.innerHeight - st.height) / 2));
    st.maximized = true;
  } else {
    const p = st.prevBox || { left: null, top: null, width: 640, height: 560 };
    st.left = p.left;
    st.top = p.top;
    st.width = p.width || 640;
    st.height = p.height || 560;
    st.maximized = false;
  }
  渲染AI诊断悬浮窗();
};

window.最小化AI诊断窗 = function() {
  window._ai诊窗状态.minimized = true;
  渲染AI诊断悬浮窗();
};

window.展开AI诊断窗 = function() {
  window._ai诊窗状态.visible = true;
  window._ai诊窗状态.minimized = false;
  渲染AI诊断悬浮窗();
};

window.关闭AI诊断窗 = function() {
  window._ai诊窗状态.visible = false;
  window._ai诊窗状态.minimized = false;
  渲染AI诊断悬浮窗();
};

window.选择AI诊断窗渠道 = function(val) {
  window._ai诊窗状态.providerId = String(val || '');
};

window.复制当前AI诊断 = async function() {
  const cur = 取AI诊断缓存列表().find(x => x.key === window._ai诊窗状态.activeKey);
  const txt = cur && cur.分析 ? cur.分析 : '';
  if (!txt) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(txt);
    } else {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    提示('已复制诊断建议');
  } catch (e) {
    提示('复制失败，请手动选中复制');
  }
};

window.关闭AI诊断面板 = function() { window.关闭AI诊断窗(); };

window.复制AI诊断文本 = async function() { return window.复制当前AI诊断(); };

window.跳转AI接口设置 = async function() {
  安全设置页签 = 'ai';
  写状态('安全设置页签', 'ai');
  设置节点 = '安全';
  当前页 = '设置';
  if (typeof 写入当前路由 === 'function') 写入当前路由();
  if (typeof 同步导航高亮 === 'function') 同步导航高亮();
  if (typeof 更新当前页标题 === 'function') 更新当前页标题();
  await 渲染();
  window.scrollTo(0, 0);
};

// ============ v2.2.0 设置交互（底租分段 / TOTP / 会话管理 / 异地备份 / 恢复演练 / 回收站 / 回退 / n8n 摘要） ============
window.复制文本值 = async function(text) {
  const s = String(text || '');
  if (!s) return;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(s);
      提示('已复制到剪贴板');
      return;
    }
  } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = s;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    提示('已复制到剪贴板');
  } catch (e) {
    提示('请手动选中复制');
  }
};

window.添加房租分段 = async function() {
  const 起始 = (document.getElementById('新底租起始')?.value || '').trim();
  const 周期 = Math.trunc(Number(document.getElementById('新底租周期')?.value || 0));
  const 总额 = Number(document.getElementById('新底租总额')?.value);
  if (!起始) { 提示('请选起始月份'); return; }
  if (!(周期 >= 1 && 周期 <= 24)) { 提示('分摊周期请填 1~24 之间的整数'); return; }
  if (!Number.isFinite(总额) || 总额 < 0) { 提示('请输入有效的周期总额'); return; }
  const 默认 = [{ 起始月份: '2023-03', 周期月数: 6, 总额: 150000 }, { 起始月份: '2026-09', 周期月数: 6, 总额: 110000 }];
  const 现有 = Array.isArray(全局.settings.房租成本分段) && 全局.settings.房租成本分段.length ? 全局.settings.房租成本分段 : 默认;
  const 已有 = 现有.find(x => x.起始月份 === 起始);
  const 新分段 = 已有
    ? 现有.map(x => x.起始月份 === 起始 ? { 起始月份: 起始, 周期月数: 周期, 总额 } : x)
    : [...现有, { 起始月份: 起始, 周期月数: 周期, 总额 }];
  const s = await api('/api/settings', { method: 'POST', body: { 房租成本分段: 新分段 } });
  if (s.错误) { 提示(s.错误); return; }
  全局.settings = s;
  提示('大房东底租分段已保存');
  刷新设置详情();
};

window.删除房租分段 = async function(起始) {
  const 现有 = Array.isArray(全局.settings.房租成本分段) ? 全局.settings.房租成本分段 : [];
  if (现有.length <= 1) { 提示('至少保留一条底租成本分段'); return; }
  if (!await 询问确认('删除底租分段', `确定删除「${转义(起始)}」这条底租成本分段？`)) return;
  const 新分段 = 现有.filter(x => x.起始月份 !== 起始);
  const s = await api('/api/settings', { method: 'POST', body: { 房租成本分段: 新分段 } });
  if (s.错误) { 提示(s.错误); return; }
  全局.settings = s;
  提示('已删除');
  刷新设置详情();
};

window.打开绑定TOTP弹窗 = async function() {
  const r = await api('/api/totp/setup', { method: 'POST' });
  if (!r || !r.ok) { 提示((r && r.错误) || '初始化两步验证失败'); return; }
  window._待绑定TotpSecret = r.secret;
  打开模态(`
    <h2>启用两步验证（TOTP 动态口令）</h2>
    <p style="color:var(--次文字);font-size:13px;margin-bottom:12px">请用手机认证器 App（Google Authenticator / 微软 Authenticator / Apple 密码）扫描下方二维码，或手动添加密钥：</p>
    <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin-bottom:14px">
      ${r.qrSvg ? `<div style="padding:8px;background:#fff;border:1px solid var(--border);border-radius:10px;line-height:0">${r.qrSvg}</div>` : ''}
      <div style="flex:1;min-width:200px">
        <div style="font-size:12px;color:var(--次文字);margin-bottom:4px">手动录入密钥（Time-based / 30秒）</div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <code style="padding:6px 10px;background:var(--bg);border:1px solid var(--border);border-radius:8px;font-size:13px;letter-spacing:.06em">${转义(r.secret分组 || r.secret)}</code>
          <button type="button" class="btn 次 行内" data-text="${转义(r.secret)}" onclick="复制文本值(this.dataset.text)">复制密钥</button>
        </div>
      </div>
    </div>
    <div class="表单 两列">
      <div class="字段"><label>当前登录密码</label>${密码框HTML('二步当前密', 'current-password')}</div>
      <div class="字段"><label>认证器 6 位动态验证码</label><input id="二步绑定码" inputmode="numeric" maxlength="8" placeholder="例如 123456"></div>
    </div>
    <div class="模态底部">
      <button type="button" class="btn 次" onclick="关闭模态()">取消</button>
      <button type="button" class="btn" onclick="提交绑定TOTP()">确认开启并生成恢复码</button>
    </div>`);
};

window.提交绑定TOTP = async function() {
  const 当前密码 = (document.getElementById('二步当前密')?.value || '');
  const code = (document.getElementById('二步绑定码')?.value || '').trim();
  const secret = window._待绑定TotpSecret || '';
  if (!当前密码) { 提示('请输入当前登录密码'); return; }
  if (!/^\d{6}$/.test(code)) { 提示('请输入认证器显示的 6 位数字验证码'); return; }
  const r = await api('/api/totp/enable', { method: 'POST', body: { 当前密码, secret, code } });
  if (!r || !r.ok) { 提示((r && r.错误) || '绑定失败'); return; }
  window._待绑定TotpSecret = '';
  const codes = Array.isArray(r.恢复码) ? r.恢复码 : [];
  打开模态(`
    <h2>两步验证已开启 · 请保存一次性恢复码</h2>
    <p style="color:var(--次文字);font-size:13px;margin-bottom:12px">当手机丢失或更换设备时，可用以下任意一组恢复码代替动态密码登录（每组仅限使用一次，请立即妥善保存）：</p>
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:14px">
      ${codes.map(c => `<code style="padding:8px 10px;text-align:center;background:var(--bg);border:1px solid var(--border);border-radius:8px;font-size:13.5px;letter-spacing:.08em">${转义(c)}</code>`).join('')}
    </div>
    <div class="模态底部">
      <button type="button" class="btn 次" data-text="${转义(codes.join('\n'))}" onclick="复制文本值(this.dataset.text)">复制全部恢复码</button>
      <button type="button" class="btn" onclick="关闭模态()">我已保存</button>
    </div>`);
  刷新设置详情();
};

window.打开停用TOTP弹窗 = function() {
  打开模态(`
    <h2>停用两步验证</h2>
    <p style="color:var(--次文字);font-size:13px;margin-bottom:12px">停用后登录仅校验账号密码与人机验证，原有恢复码与信任设备凭据将一并失效。</p>
    <div class="表单">
      <div class="字段"><label>请输入当前登录密码确认</label>${密码框HTML('停用二步密', 'current-password')}</div>
    </div>
    <div class="模态底部">
      <button type="button" class="btn 次" onclick="关闭模态()">取消</button>
      <button type="button" class="btn 危险" onclick="提交停用TOTP()">确认停用</button>
    </div>`);
};

window.提交停用TOTP = async function() {
  const 当前密码 = (document.getElementById('停用二步密')?.value || '');
  if (!当前密码) { 提示('请输入当前登录密码'); return; }
  const r = await api('/api/totp/disable', { method: 'POST', body: { 当前密码 } });
  if (!r || !r.ok) { 提示((r && r.错误) || '停用失败'); return; }
  关闭模态();
  提示('已关闭两步验证');
  刷新设置详情();
};

window.切换敏感二次验密 = async function(checked) {
  const r = await api('/api/settings', { method: 'POST', body: { 敏感操作二次验密: Boolean(checked) } });
  if (!r || r.错误) {
    提示((r && r.错误) || '设置失败');
    刷新设置详情();
    return;
  }
  全局.settings = r;
  提示(r.敏感操作二次验密 ? '已开启高危操作二次验证密码' : '已关闭高危操作二次验证密码');
  刷新设置详情();
};

window.踢出登录设备 = async function(sid, 是当前) {
  const 确认文 = 是当前 ? '确定退出当前设备的登录状态吗？' : '确定立即强制该设备下线吗？下线后对方必须重新登录。';
  if (!await 询问确认(是当前 ? '退出当前设备' : '强制设备下线', 确认文)) return;
  const r = await api('/api/sessions/revoke', { method: 'POST', body: { sid } });
  if (!r || !r.ok) { 提示((r && r.错误) || '操作失败'); return; }
  if (r.已退出当前) { location.replace('/login'); return; }
  提示('该设备已踢下线');
  刷新设置详情();
};

window.踢出其它设备 = async function() {
  if (!await 询问确认('踢出其它全部设备', '确定将除当前设备以外的所有在线会话全部作废下线吗？')) return;
  const r = await api('/api/sessions/revoke', { method: 'POST', body: { 全部其它: true } });
  if (!r || !r.ok) { 提示((r && r.错误) || '操作失败'); return; }
  提示(`已踢出 ${Number(r.踢出数) || 0} 台其它设备`);
  刷新设置详情();
};

window.保存异地备份 = async function() {
  const enabled = Boolean(document.getElementById('异地启用')?.checked);
  const url = (document.getElementById('异地地址')?.value || '').trim();
  const username = (document.getElementById('异地用户')?.value || '').trim();
  const password = (document.getElementById('异地密码')?.value || '');
  const r = await api('/api/backup/offsite', { method: 'POST', body: { enabled, url, username, password } });
  if (!r || !r.ok) { 提示((r && r.错误) || '保存失败'); return; }
  if (全局 && 全局.settings) 全局.settings.异地备份 = r.配置;
  提示('异地加密备份配置已保存');
  刷新设置详情();
};

window.测试异地备份 = async function() {
  const enabled = Boolean(document.getElementById('异地启用')?.checked);
  const url = (document.getElementById('异地地址')?.value || '').trim();
  const username = (document.getElementById('异地用户')?.value || '').trim();
  const password = (document.getElementById('异地密码')?.value || '');
  提示('正在生成加密密文包并测试推送至 WebDAV…');
  const r = await api('/api/backup/offsite/test', { method: 'POST', body: { enabled, url, username, password }, timeout: 60000 });
  if (!r || !r.ok) { 提示((r && r.错误) || '测试同步失败'); return; }
  if (全局 && 全局.settings && r.配置) 全局.settings.异地备份 = r.配置;
  提示(r.消息 || '测试同步成功');
  刷新设置详情();
};

window.运行备份恢复演练 = async function() {
  提示('正在解密最新每日备份并运行独立影子审计校验…');
  const r = await api('/api/backup/drill', { method: 'POST', timeout: 0 });
  if (!r || r.错误) { 提示((r && r.错误) || '恢复演练未通过'); return; }
  const 报 = r.报告 || {};
  if (全局 && 全局.settings) 全局.settings.最近备份演练 = 报;
  提示(报.通过 ? `恢复演练通过（${报.审计通过数}/${报.审计总数} 项全绿）` : `演练异常：${报.错误 || '请查看详情'}`);
  刷新设置详情();
};

window.恢复回收站项 = async function(回收id) {
  if (!await 询问确认('确认从回收站恢复？', '将把该条记录还原回原业务表，并在保存前自动校验财务不变量与影子审计。')) return;
  const r = await api('/api/recycle-bin/restore', { method: 'POST', body: { 回收id } });
  if (!r || !r.ok) { 提示((r && r.错误) || '恢复失败'); return; }
  全局 = await api('/api/all');
  提示('已成功恢复记录');
  刷新设置详情();
};

window.清空回收站 = async function() {
  if (!await 询问确认('确认清空回收站？', '清空后回收站暂存的历史删除项将不可再一键还原，确定继续？')) return;
  const r = await api('/api/recycle-bin/clear', { method: 'POST' });
  if (!r || !r.ok) { 提示((r && r.错误) || '清空失败'); return; }
  全局 = await api('/api/all');
  提示('回收站已清空');
  刷新设置详情();
};

window.回退上一版本 = async function() {
  if (!更新历史缓存 || !更新历史缓存.可回退提交) { 提示('暂无可回退的历史版本'); return; }
  if (!await 询问确认('确认回退上一版本？', `将自动加密备份当前数据并把代码回退到 <code>${转义(更新历史缓存.可回退提交)}</code>（${转义(更新历史缓存.可回退版本 || '')}），随后自动重启服务。`)) return;
  const 当前提交 = (当前版本信息 && 当前版本信息.提交) || '';
  更新执行中 = true; 更新日志缓存 = ['⏳ 正在执行版本回退…'];
  刷新设置详情();
  const r = await api('/api/update/rollback', { method: 'POST', body: { 目标提交: 更新历史缓存.可回退提交 }, timeout: 0 });
  if (!r || r.错误) {
    更新执行中 = false; 更新日志缓存 = (r && r.日志) || [];
    提示('回退失败：' + ((r && r.错误) || '未知错误'));
    刷新设置详情();
    return;
  }
  更新日志缓存 = r.日志 || [];
  刷新设置详情();
  await 等服务重启(当前提交);
};

window.生成摘要令牌 = async function() {
  const 已有 = Boolean(window._摘要配置缓存 && window._摘要配置缓存.hasToken);
  if (已有 && !await 询问确认('重置自动化访问令牌', '重置后旧令牌将立即失效，n8n 等外部工具需要同步更换新令牌，确定继续？')) return;
  const r = await api('/api/digest/config', { method: 'POST', body: { action: 'generate' } });
  if (!r || !r.ok) { 提示((r && r.错误) || '生成失败'); return; }
  window._摘要配置缓存 = r;
  const url = `${typeof location !== 'undefined' && location.origin ? location.origin : ''}/api/digest`;
  打开模态(`
    <h2>自动化待办摘要访问令牌已就绪</h2>
    <p style="color:var(--次文字);font-size:13px;margin-bottom:10px">令牌仅展示这一次，请立即复制到你的 <b>n8n HTTP Request</b> 节点中：</p>
    <div class="字段" style="margin-bottom:10px">
      <label>GET 请求地址</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input readonly value="${转义(url)}">
        <button type="button" class="btn 次 行内" data-text="${转义(url)}" onclick="复制文本值(this.dataset.text)">复制</button>
      </div>
    </div>
    <div class="字段" style="margin-bottom:12px">
      <label>请求头 Authorization 值</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input readonly value="Bearer ${转义(r.token)}">
        <button type="button" class="btn 次 行内" data-text="Bearer ${转义(r.token)}" onclick="复制文本值(this.dataset.text)">复制</button>
      </div>
    </div>
    <div class="模态底部">
      <button type="button" class="btn" onclick="关闭模态()">我已复制</button>
    </div>`);
  刷新AI设置区DOM();
};

window.停用摘要令牌 = async function() {
  if (!await 询问确认('停用自动化摘要接口', '停用后所有外部调用 GET /api/digest 的请求都会被拒绝，确定停用？')) return;
  const r = await api('/api/digest/config', { method: 'POST', body: { action: 'disable' } });
  if (!r || !r.ok) { 提示((r && r.错误) || '停用失败'); return; }
  window._摘要配置缓存 = r;
  提示('已停用自动化摘要接口');
  刷新AI设置区DOM();
};


