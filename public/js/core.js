// 租房管家 —— 前端逻辑
'use strict';

function 上报前端错误(来源, 路由, 信息, 堆栈) {
  try {
    if (typeof fetch !== 'function' || String(路由 || '').includes('/api/logs/client-error')) return;
    fetch('/api/logs/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        来源: String(来源 || 'frontend'),
        路由: String(路由 || ''),
        信息: String(信息 || '未知错误'),
        堆栈: String(堆栈 || '')
      })
    }).catch(() => {});
  } catch (e) {}
}
function 构造中止错误() {
  const e = new Error('请求已取消');
  e.name = 'AbortError';
  return e;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('error', (ev) => {
    const 位置 = ev && ev.filename ? `${ev.filename}:${ev.lineno || 0}` : 'window';
    上报前端错误('frontend-js', 位置, (ev && ev.message) || '脚本运行错误', ev && ev.error && ev.error.stack || '');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev && ev.reason;
    if (r && r.name === 'AbortError') {
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      return;
    }
    const msg = r && r.message ? r.message : String(r || '未处理的异步异常');
    上报前端错误('frontend-promise', location.hash || location.pathname, msg, r && r.stack || '');
  });
}

function 询问二次验证密码(说明 = '已开启高危操作保护，请输入当前登录密码确认') {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    const 窗 = document.createElement('div');
    窗.className = '确认遮罩';
    窗.innerHTML = `<div class="确认框" style="max-width:400px;text-align:left">
      <h3 style="margin-bottom:6px">安全密码确认</h3>
      <p style="margin-bottom:12px;color:var(--次文字);font-size:13px">${转义(说明)}</p>
      <div class="字段" style="margin-bottom:14px">
        <input id="全局二次验密框" type="password" autocomplete="current-password" placeholder="请输入当前登录密码">
      </div>
      <div class="确认按钮组" style="justify-content:flex-end">
        <button type="button" class="btn 次" data-act="cancel">取消</button>
        <button type="button" class="btn" data-act="ok">确认执行</button>
      </div>
    </div>`;
    document.body.appendChild(窗);
    const inp = 窗.querySelector('#全局二次验密框');
    const 完成 = val => { 窗.remove(); resolve(val); };
    窗.querySelector('[data-act="cancel"]').addEventListener('click', () => 完成(null));
    窗.querySelector('[data-act="ok"]').addEventListener('click', () => 完成(inp ? inp.value : ''));
    if (inp) {
      setTimeout(() => inp.focus(), 20);
      inp.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') { ev.preventDefault(); 完成(inp.value); }
        else if (ev.key === 'Escape') { ev.preventDefault(); 完成(null); }
      });
    }
  });
}

async function api(地址, 参数) {
  const 原始 = 参数 || {};
  const 选项 = { ...原始 };
  delete 选项.timeout;
  delete 选项._已验密;
  const 方法 = String(选项.method || 'GET').toUpperCase();
  const 默认超时 = (方法 === 'GET' || 方法 === 'HEAD') ? 20000 : 60000;
  const 超时毫秒 = 原始.timeout === undefined ? 默认超时 : Number(原始.timeout);
  const 外部信号 = 原始.signal;
  if (外部信号 && 外部信号.aborted) throw 构造中止错误();

  const headers = { ...(原始.headers || {}) };
  if (原始.body !== undefined) {
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    选项.body = typeof 原始.body === 'string' ? 原始.body : JSON.stringify(原始.body);
  }
  if (Object.keys(headers).length) 选项.headers = headers;

  let 控制器 = null;
  let 定时器 = null;
  let 外部中止监听 = null;
  let 已超时 = false;
  if (typeof AbortController === 'function' && (外部信号 || 超时毫秒 > 0)) {
    控制器 = new AbortController();
    选项.signal = 控制器.signal;
    if (外部信号 && typeof 外部信号.addEventListener === 'function') {
      外部中止监听 = () => 控制器.abort();
      外部信号.addEventListener('abort', 外部中止监听, { once: true });
    }
    if (超时毫秒 > 0) {
      定时器 = setTimeout(() => {
        已超时 = true;
        控制器.abort();
      }, 超时毫秒);
    }
  }

  let r;
  let data;
  try {
    r = await fetch(地址, 选项);
    if (r.status === 401) { location.replace('/login'); throw new Error('未登录或登录已过期'); }
    if (typeof r.text !== 'function') {
      data = await r.json();
    } else {
      const text = await r.text();
      try {
        data = text ? JSON.parse(text) : {};
      } catch (e) {
        const msg = `接口返回非 JSON（HTTP ${r.status}）`;
        上报前端错误('frontend-api', 地址, `${msg}: ${text.slice(0, 120)}`, e.stack || '');
        throw new Error(msg);
      }
    }
  } catch (err) {
    if (已超时) throw new Error('请求超时，请检查网络后重试');
    if ((外部信号 && 外部信号.aborted) || (err && err.name === 'AbortError')) throw 构造中止错误();
    throw err;
  } finally {
    if (定时器 !== null) clearTimeout(定时器);
    if (外部信号 && 外部中止监听 && typeof 外部信号.removeEventListener === 'function') {
      外部信号.removeEventListener('abort', 外部中止监听);
    }
  }

  if (r.status === 403 && data && data.需验证密码 === true && !原始._已验密) {
    const pwd = await 询问二次验证密码(data.错误 || '请输入当前登录密码确认');
    if (!pwd) return { 错误: '已取消操作' };
    if (外部信号 && 外部信号.aborted) throw 构造中止错误();
    return api(地址, {
      ...原始,
      _已验密: true,
      headers: { ...(原始.headers || {}), 'X-Confirm-Password': encodeURIComponent(pwd) },
    });
  }
  if (r.status >= 500) {
    上报前端错误('frontend-api', 地址, (data && data.错误) || `HTTP ${r.status}`, '');
  }
  if (方法 !== 'GET' && 方法 !== 'HEAD' && (!data || !data.错误) && typeof window !== 'undefined') {
    window._全局同步时刻 = 0;
  }
  return data;
}
let _提示定时器 = null;
function 提示(msg, 时长 = 1800) {
  const el = document.getElementById('提示');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('显示');
  if (_提示定时器 !== null) clearTimeout(_提示定时器);
  _提示定时器 = setTimeout(() => {
    el.classList.remove('显示');
    _提示定时器 = null;
  }, 时长);
}
function 数字(n) {
  const x = Number(n) || 0;
  if (!Number.isFinite(x) || x === 0) return '0';
  const r = Math.sign(x) * Math.round(Math.abs(x) + 1e-9);
  return String(r === 0 ? 0 : r);
}
function 金额HTML(n) { return `<span class="币">¥</span>${数字(n)}`; }
// 精金额：保留最多两位小数、去掉末尾的 0（水电金额 358.8 要保留小数，不能用 数字() 取整）
function 精金额(n) {
  const x = Number(n) || 0;
  if (!Number.isFinite(x) || x === 0) return '0';
  const r = Math.sign(x) * Math.round((Math.abs(x) + 1e-9) * 100) / 100;
  return String(r === 0 ? 0 : r);
}
// 短日期："2026-08-24" → "8月24日"（房租单日期列用）
function 短日期(日期) { if (!日期) return '—'; const [, m, d] = String(日期).split('-'); return `${Number(m)}月${Number(d)}日`; }
// ============ 北京时间（全局时间基准） ============
// 两层保障：① 固定 UTC+8，不看设备时区；② 每 6 小时跟服务器校准一次时钟。
// 这样手机/电脑的时间设歪了也不会把账记到别的日子，前后端算出的营业日始终一致。
let 时间偏移 = 0;   // 服务器时间 − 本机时间（毫秒），校准失败就保持 0、退回本机时间
function 现在() { return new Date(Date.now() + 时间偏移); }
function 补零(n) { return String(n).padStart(2, '0'); }
// 加 8 小时后用 getUTC* 读，读出来就是北京的年月日时分
function 北京(时刻) { const d = 时刻 ? new Date(时刻) : 现在(); return new Date(d.getTime() + 8 * 3600 * 1000); }
function 北京日期(时刻) { const b = 北京(时刻); return `${b.getUTCFullYear()}-${补零(b.getUTCMonth() + 1)}-${补零(b.getUTCDate())}`; }
function 北京时分(时刻) { const b = 北京(时刻); return `${补零(b.getUTCHours())}:${补零(b.getUTCMinutes())}`; }
function 今天() { return 北京日期(); }
// 日租营业日：早 6 点换日（26 日 6:00 ~ 27 日 5:59 都算 26 日）
function 营业日(时刻) {
  const b = 北京(时刻);
  if (b.getUTCHours() < 6) b.setUTCDate(b.getUTCDate() - 1);
  return `${b.getUTCFullYear()}-${补零(b.getUTCMonth() + 1)}-${补零(b.getUTCDate())}`;
}
async function 校准时间(超时 = 4000) {
  const 发出 = Date.now();
  const r = await api('/api/now', { timeout: 超时 }).catch(() => null);
  if (!r || !r.时间戳) return false;          // 拿不到就继续用本机时间，不影响使用
  const 收到 = Date.now();
  // 减掉一半往返耗时，粗略补偿网络延迟
  时间偏移 = r.时间戳 + (收到 - 发出) / 2 - 收到;
  return true;
}
// 某日期距今天多少天（今天=0，昨天=1，前天=2…）。按日期字符串拆年月日算，避免时区偏移把结果带偏
function 距今天数(日期) {
  const [y, m, d] = String(日期 || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return 0;
  const 目标 = Date.UTC(y, m - 1, d);
  const b = 北京();
  const 今天零点 = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  return Math.round((今天零点 - 目标) / 86400000);
}
function 转义(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function 转CSV安全(v) {
  let s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
  if (/^[\s]*[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
function 加月(月份, 偏移) {
  const [y, m] = String(月份).trim().split('-').map(Number);
  const 总 = y * 12 + (m - 1) + Number(偏移 || 0);
  const ny = Math.floor(总 / 12);
  const nm = ((总 % 12) + 12) % 12 + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}
function 中文日期(日期) { if (!日期) return ''; const [y, m, d] = String(日期).split('-'); return `${y}年${Number(m)}月${Number(d)}日`; }
function 中文年月(月份) { if (!月份) return ''; const [y, m] = String(月份).split('-'); return `${y}年${Number(m)}月`; }
function 状态徽章(状态) {
  const map = { '已核收': '<span class="徽章 已核收">已核收</span>', '新租': '<span class="徽章 新租">新租</span>', '未交': '<span class="徽章 未交">未交</span>', '欠款': '<span class="徽章 欠款">欠款</span>', '未出租': '<span class="徽章 未出租">未出租</span>', '已退房': '<span class="徽章 已退房">已退房</span>' };
  return map[状态] || 转义(状态);
}

// ============ 模态框 ============
// 关闭规则：点外面 / 按 Esc **全局无效**（编辑态、预览态都一样），只能点「取消/关闭」按钮退出。
// 防误触的「确认」改到两个时机：
//   1) 提交动作（核收/平账/追缴/滚存/保存/退房/换房）→ 点下去先弹 询问确认() 核对输入；
//   2) 取消/关闭按钮 → 表单动过先弹 询问退出()，没动过直接关。
// 保存/提交成功后由业务代码调 关闭模态() 强制关。
let 模态初始值 = '';       // 打开那一刻的表单快照，用来判断有没有动过

// 把模态里所有输入控件的值拼成一个串，用于「有没有改动」的比对
function 表单快照(根) {
  return [...根.querySelectorAll('input, select, textarea')]
    .map(el => (el.type === 'checkbox' || el.type === 'radio') ? (el.checked ? '1' : '0') : el.value)
    .join('');
}

// 过滤仅属于当次预订的临时备注（如「携程预订 ¥126」「预订已收定金 ¥126」），避免自动引用到下次入住
function 过滤预订类备注(备注) {
  const 原始 = String(备注 || '').trim();
  if (!原始) return '';
  return 原始.split(/[；;]+/).map(s => s.trim()).filter(s =>
    s && !/^(?:(?:微信|美团|携程|电话|到店|平台)?预订(?:已收定金)?|预订已收定金)(?:\s*[¥￥]?\s*\d+(?:\.\d+)?)?$/.test(s)
  ).join('；');
}
window.过滤预订类备注 = 过滤预订类备注;

// ============ 客人档案：按姓名带出身份证 / 电话 ============
// 用在「日租办入住」和「月租添加/编辑租客」两处。姓名框失焦就查，只填空着的框，不覆盖已输入的内容。
window.带出客人 = function(名框id, 证框id, 话框id, 备注框id) {
  return 带出客人到(document.getElementById(名框id), document.getElementById(证框id),
    document.getElementById(话框id), 备注框id ? document.getElementById(备注框id) : null);
};
async function 带出客人到(名框, 证框, 话框, 备注框) {
  if (!名框) return;
  const 名 = 名框.value.trim();
  if (!名) return;
  // 该填的框都已经填了就别打扰用户
  const 空着 = [证框, 话框, 备注框].some(框 => 框 && !框.value.trim());
  if (!空着) return;
  const r = await api('/api/guests?name=' + encodeURIComponent(名)).catch(() => null);
  const 候选 = (r && r.候选) || [];
  // 没带出档案就把旧标记清掉，否则换了个新名字还挂着上一位的 档案id，保存时会覆盖错人
  if (!候选.length) { delete 名框.dataset.档案id; return; }
  let 选中 = 候选[0];
  if (候选.length > 1) {                           // 同名多人 → 让用户挑，也可以按新人录入
    选中 = await 选客人档案(名, 候选);
    if (!选中) { delete 名框.dataset.档案id; return; }   // 选「都不是」= 按新客人录
  }
  // 记住这条是从哪份档案带出来的：保存时带回后端，改了字段就覆盖那条，不新增
  名框.dataset.档案id = 选中.id;
  const 填了 = [];
  if (证框 && !证框.value.trim() && 选中.身份证) { 证框.value = 选中.身份证; 填了.push('身份证'); }
  if (话框 && !话框.value.trim() && 选中.电话) { 话框.value = 选中.电话; 填了.push('电话'); }
  const 可带备注 = 过滤预订类备注(选中.备注);
  if (备注框 && !备注框.value.trim() && 可带备注) { 备注框.value = 可带备注; 填了.push('备注'); }
  if (填了.length) 提示(`已带出${名}的${填了.join('、')}`);
}
// 重名时的选择框：独立一层（.确认遮罩），不能用 打开模态——那会把底下的入住/租客表单一起清掉
function 选客人档案(姓名, 候选) {
  return new Promise(resolve => {
    const 窗 = document.createElement('div');
    窗.className = '确认遮罩';
    窗.innerHTML = `<div class="确认框" style="max-width:520px;text-align:left">
      <h3>「${转义(姓名)}」有 ${候选.length} 条登记记录</h3>
      <p style="margin-bottom:10px">选一位带出他的身份证和电话；如果都不是同一个人，就按新客人录入。</p>
      <div class="客人候选区">
        ${候选.map((c, i) => `<button class="客人候选" data-选择="${i}">
          <div class="客人候选行"><b>${转义(c.姓名)}</b><i>${转义(时刻(c.更新时间) || '')}</i></div>
          <div class="客人候选行"><span>身份证 ${转义(c.身份证 || '—')}</span></div>
          <div class="客人候选行"><span>电话 ${转义(c.电话 || '—')}</span></div>
          ${过滤预订类备注(c.备注) ? `<div class="客人候选行"><span>备注 ${转义(过滤预订类备注(c.备注))}</span></div>` : ''}
        </button>`).join('')}
      </div>
      <div class="确认按钮组">
        <button class="btn 次" data-选择="新">都不是，按新客人录入</button>
      </div>
    </div>`;
    document.body.appendChild(窗);
    窗.addEventListener('click', e => {
      const 钮 = e.target.closest('[data-选择]');
      if (!钮) return;
      窗.remove();
      const 值 = 钮.dataset.选择;
      resolve(值 === '新' ? null : 候选[Number(值)]);
    });
  });
}

let 子模态初始值 = '';
function 打开模态(html, 尺寸) {
  document.querySelectorAll('.模态遮罩').forEach(el => el.remove()); // 清除已有模态，避免叠加导致取消失效
  const 遮罩 = document.createElement('div');
  遮罩.className = '模态遮罩';
  遮罩.innerHTML = `<div class="模态框${尺寸 === '窄' ? ' 窄' : ''}">${html}</div>`;
  document.body.appendChild(遮罩);
  模态初始值 = 表单快照(遮罩);
  子模态初始值 = '';
  // 点外面：全局无效（不做任何事），只能点按钮退出
  遮罩.addEventListener('click', e => { if (e.target === 遮罩) e.stopPropagation(); });
}

// 叠在当前模态框之上的子模态（保留底层弹窗作为模糊背景，点取消仅关闭本层回到上一级）
function 打开子模态(html, 尺寸) {
  document.querySelectorAll('.子模态遮罩').forEach(el => el.remove());
  const 遮罩 = document.createElement('div');
  遮罩.className = '模态遮罩 子模态遮罩';
  遮罩.innerHTML = `<div class="模态框${尺寸 === '窄' ? ' 窄' : ''}">${html}</div>`;
  document.body.appendChild(遮罩);
  子模态初始值 = 表单快照(遮罩);
  遮罩.addEventListener('click', e => { if (e.target === 遮罩) e.stopPropagation(); });
}

// 强制关闭：关闭全部模态层。供保存成功后使用
window.关闭模态 = () => {
  document.querySelectorAll('.模态遮罩').forEach(el => el.remove());
  模态初始值 = '';
  子模态初始值 = '';
};

// 「取消/关闭」按钮的关闭：优先只关最顶层子模态回到上一级；只有「改动过」才提示
window.请求关闭模态 = async function() {
  const 子遮罩 = document.querySelector('.子模态遮罩');
  if (子遮罩) {
    if (表单快照(子遮罩) !== 子模态初始值 && !(await 询问退出())) return;
    子遮罩.remove();
    子模态初始值 = '';
    return;
  }
  const 遮罩 = document.querySelector('.模态遮罩');
  if (!遮罩) return;
  if (表单快照(遮罩) === 模态初始值) { 关闭模态(); return; }
  if (await 询问退出()) 关闭模态();
};

// 「还没保存就退出」二选确认：取消/关闭按钮在表单动过时弹出
function 询问退出() {
  return new Promise(resolve => {
    const 窗 = document.createElement('div');
    窗.className = '确认遮罩';
    窗.innerHTML = `<div class="确认框">
      <h3>内容还没保存</h3>
      <p>退出后这些改动会丢失。</p>
      <div class="确认按钮组">
        <button class="btn 次" data-选择="留">继续编辑</button>
        <button class="btn" data-选择="退出">确定退出</button>
      </div>
    </div>`;
    document.body.appendChild(窗);
    const 留钮 = 窗.querySelector('[data-选择="留"]');
    const 退钮 = 窗.querySelector('[data-选择="退出"]');
    留钮?.focus();
    const 结束 = (结果) => { document.removeEventListener('keydown', 键处理, true); 窗.remove(); resolve(结果); };
    const 键处理 = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        结束(document.activeElement === 退钮);
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
      }
    };
    document.addEventListener('keydown', 键处理, true);
    // 只认按钮，点小窗周围不做任何反应——避免在「防误触」的弹窗上再踩一次误触
    窗.addEventListener('click', e => {
      const 选择 = e.target.dataset && e.target.dataset.选择;
      if (!选择) return;
      结束(选择 === '退出');
    });
  });
}

// 通用「确认执行」二选框：提交类按钮（核收/平账/追缴/滚存/保存/退房/换房）点下去先确认，防误触。
// 返回 true = 用户确认，false = 取消。标题/内容传纯文本。
function 询问确认(标题, 内容 = '') {
  return new Promise(resolve => {
    const 窗 = document.createElement('div');
    窗.className = '确认遮罩';
    窗.innerHTML = `<div class="确认框">
      <h3>${标题}</h3>
      ${内容 ? `<p>${内容}</p>` : ''}
      <div class="确认按钮组">
        <button class="btn 次" data-选择="否">取消</button>
        <button class="btn" data-选择="是">确认</button>
      </div>
    </div>`;
    document.body.appendChild(窗);
    const 否钮 = 窗.querySelector('[data-选择="否"]');
    const 是钮 = 窗.querySelector('[data-选择="是"]');
    是钮?.focus();
    const 结束 = (结果) => { document.removeEventListener('keydown', 键处理, true); 窗.remove(); resolve(结果); };
    const 键处理 = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        结束(document.activeElement !== 否钮);
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
      }
    };
    document.addEventListener('keydown', 键处理, true);
    窗.addEventListener('click', e => {
      const 选择 = e.target.dataset && e.target.dataset.选择;
      if (!选择) return;
      结束(选择 === '是');
    });
  });
}

// 通用可折叠卡片：备忘录/空置房间/房源信息共用。收起状态只在本次会话内保留，刷新页面回到默认展开
let 折叠状态 = { 房源: true, 已锁定月: true };   // 房源信息/已锁定月份默认收起
function 折叠卡片(键, 标题HTML, 内容HTML, 默认收起) {
  if (!(键 in 折叠状态) && 默认收起) 折叠状态[键] = true;
  const 收起 = !!折叠状态[键];
  return `<div class="卡片">
    <div class="折叠头" onclick="切换折叠('${键}')">
      ${标题HTML}
      <span class="折叠标 ${收起 ? '' : '展开中'}" id="折叠标-${键}"><span class="折叠字">${收起 ? '展开' : '收起'}</span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg></span>
    </div>
    <div id="折叠体-${键}" style="${收起 ? 'display:none' : ''}">${内容HTML}</div>
  </div>`;
}
window.切换折叠 = function(键) {
  折叠状态[键] = !折叠状态[键];
  const 体 = document.getElementById('折叠体-' + 键), 标 = document.getElementById('折叠标-' + 键);
  if (体) 体.style.display = 折叠状态[键] ? 'none' : '';
  if (标) {
    标.classList.toggle('展开中', !折叠状态[键]);
    const 字 = 标.querySelector('.折叠字');
    if (字) 字.textContent = 折叠状态[键] ? '展开' : '收起';
  }
};

let 全局 = { settings: { 当前月份: '' } };
let 当前页 = '总览';
let 启用删除 = false; // 删除模式开关：开启后各页面的删除/撤销按钮才显示
function 读状态(键, 默认) {
  try { const v = sessionStorage.getItem('ui_' + 键); return v === null ? 默认 : JSON.parse(v); } catch (e) { return 默认; }
}
function 写状态(键, 值) {
  try { sessionStorage.setItem('ui_' + 键, JSON.stringify(值)); } catch (e) {}
}
window.切换删除模式 = function() { 启用删除 = !启用删除; 渲染(); };
function 删除模式开关HTML(点击事件 = '切换删除模式()', 开 = 启用删除) {
  return `<button type="button" class="删模胶囊${开 ? ' 开' : ''}" onclick="${点击事件}" aria-label="删除模式" title="${开 ? '点击退出删除模式' : '开启删除模式'}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg></button>`;
}
function 行删钮HTML(点击事件, 文案 = '删除') {
  return `<button type="button" class="行删钮" onclick="${点击事件}" title="${转义(文案)}" aria-label="${转义(文案)}"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>`;
}

// ============ 切月锁死（前端） ============
// 后端已锁定月：读快照、写接口一律拒绝。前端这里负责：显示「🔒 已锁定」标识、隐藏编辑/删除按钮、禁用输入框。
function 锁定月集合() { return new Set((全局.月度快照 || []).map(k => k.月份)); }
function 月份锁定(月) { const m = String(月 || '').slice(0, 7); return !!m && 锁定月集合().has(m); }
const 线性锁SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
const 线性开锁SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>';
function 锁定徽章(月) { return 月份锁定(月) ? `<span class="锁徽" title="该月已月结锁定，不可直接修改">${线性锁SVG}<span>已锁定</span></span>` : ''; }

// ============ 在线更新 ============
let 当前版本信息 = null;   // 当前运行版本，每次进「设置 → 关于」时刷新（{版本,提交,日期}）
let 更新检查结果 = null;   // /api/update/check 的结果缓存，null=还没检查过
let 更新检查中 = false;
let 更新执行中 = false;    // apply/rollback 进行中：禁用按钮、展示滚动日志
let 更新日志缓存 = [];     // apply/rollback 返回的 日志[]
let 版本日志缓存 = null;    // /api/update/changelog 返回的各版本日志（拉过一次就缓存）

function 千分位(n) {
  const x = Number(n) || 0;
  if (!Number.isFinite(x) || x === 0) return '0';
  const r = Math.sign(x) * Math.round(Math.abs(x) + 1e-9);
  return (r === 0 ? 0 : r).toLocaleString('en-US');
}
function 紧凑金额(v) {
  const n = Number(v) || 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1000000) return `${sign}¥${(abs / 1000000).toFixed(abs >= 10000000 ? 0 : 1)}M`;
  if (abs >= 10000) return `${sign}¥${(abs / 10000).toFixed(abs >= 100000 ? 0 : 1)}万`;
  return `${sign}¥${Math.round(abs)}`;
}

// 通用极简 SVG 渐变面积趋势图（支持 1~3 条序列 + 悬停准星读数）
let _趋势图计数 = 0;
function 绘制趋势图(区, 配置) {
  if (!区) return;
  const { 标题, 副标题 = '', 开关HTML = '', 标签列表 = [], 序列们 = [], 空提示 = '至少需要 2 个点才能绘制趋势曲线', 浮窗后缀 } = 配置;
  const n = 标签列表.length;
  if (n < 2 || !序列们.length) {
    区.innerHTML = `<div class="趋势头"><div class="趋势标题"><h3>${标题}</h3>${副标题 ? `<span style="font-size:var(--fs-xs);color:var(--ink-3)">${副标题}</span>` : ''}</div>${开关HTML}</div><div class="空" style="padding:18px 0">${空提示}</div>`;
    return;
  }
  const gid = ++_趋势图计数;
  const W = Math.max(360, (区.clientWidth || 1008) - 48), H = 210, PL = 58, PR = 20, PT = 14, PB = 28;
  const CW = W - PL - PR, CH = H - PT - PB;
  const 所有值 = 序列们.flatMap(s => s.数据);
  let minV = Math.min(0, ...所有值);
  let maxV = Math.max(...所有值);
  if (maxV <= minV) maxV = minV + 1000;
  const pad = (maxV - minV) * 0.1;
  maxV += pad;
  if (minV < 0) minV -= pad * 0.5;

  const xAt = i => PL + (n === 1 ? CW / 2 : (i / (n - 1)) * CW);
  const yAt = v => PT + ((maxV - v) / (maxV - minV)) * CH;
  const linePath = pts => pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const areaPath = pts => `${linePath(pts)} L${pts[pts.length - 1][0].toFixed(1)},${(PT + CH).toFixed(1)} L${pts[0][0].toFixed(1)},${(PT + CH).toFixed(1)} Z`;

  const 序列坐标 = 序列们.map(s => s.数据.map((v, i) => [xAt(i), yAt(v)]));
  const yTicks = [minV, (minV + maxV) / 2, maxV];
  const xStep = Math.max(1, Math.ceil((n - 1) / 5));
  const xIndices = [];
  for (let i = 0; i < n; i += xStep) xIndices.push(i);
  if (xIndices[xIndices.length - 1] !== n - 1) xIndices.push(n - 1);
  const 面积透明 = 序列们.length >= 3 ? '0.11' : '0.18';

  区.innerHTML = `
    <div class="趋势头">
      <div class="趋势标题">
        <h3>${标题}</h3>
        <div class="趋势图例">
          ${序列们.map(s => `<span><i style="background:${s.颜色}"></i>${s.名称}</span>`).join('')}
        </div>
        ${副标题 ? `<span style="font-size:var(--fs-xs);color:var(--ink-3);font-variant-numeric:tabular-nums">${副标题}</span>` : ''}
      </div>
      ${开关HTML}
    </div>
    <div class="趋势画布盒" id="趋势盒-${gid}">
      <div class="趋势浮窗" id="趋势浮-${gid}"></div>
      <svg viewBox="0 0 ${W} ${H}">
        <defs>
          ${序列们.map((s, idx) => `<linearGradient id="tg-${gid}-${idx}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${s.颜色}" stop-opacity="${面积透明}"/>
            <stop offset="100%" stop-color="${s.颜色}" stop-opacity="0.01"/>
          </linearGradient>`).join('')}
        </defs>
        ${yTicks.map(v => {
          const y = yAt(v).toFixed(1);
          return `<line x1="${PL}" y1="${y}" x2="${W - PR}" y2="${y}" stroke="var(--border)" stroke-width="1" opacity="0.65"/>
            <text x="${PL - 8}" y="${Number(y) + 4}" text-anchor="end" fill="var(--ink-3)" font-size="11">${紧凑金额(v)}</text>`;
        }).join('')}
        ${xIndices.map(i => {
          const x = xAt(i).toFixed(1);
          return `<line x1="${x}" y1="${PT}" x2="${x}" y2="${PT + CH}" stroke="var(--border)" stroke-width="1" opacity="0.45"/>
            <text x="${x}" y="${H - 6}" text-anchor="middle" fill="var(--ink-3)" font-size="11">${标签列表[i]}</text>`;
        }).join('')}
        ${序列坐标.map((pts, idx) => `<path d="${areaPath(pts)}" fill="url(#tg-${gid}-${idx})"/>`).join('')}
        ${序列坐标.map((pts, idx) => `<path d="${linePath(pts)}" fill="none" stroke="${序列们[idx].颜色}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
        ${序列坐标.map((pts, idx) => {
          const p = pts[n - 1], c = 序列们[idx].颜色;
          return `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="6" fill="${c}" opacity="0.18"/>
            <circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" fill="${c}" stroke="var(--surface)" stroke-width="1.5"/>`;
        }).join('')}
        <line id="趋势准-${gid}" x1="0" y1="${PT}" x2="0" y2="${PT + CH}" stroke="var(--ink-3)" stroke-width="1" stroke-dasharray="3 3" opacity="0"/>
        ${序列们.map((s, idx) => `<circle id="趋势点-${gid}-${idx}" cx="0" cy="0" r="4" fill="${s.颜色}" stroke="var(--surface)" stroke-width="1.5" opacity="0"/>`).join('')}
      </svg>
    </div>`;

  const 盒 = document.getElementById(`趋势盒-${gid}`);
  const 浮窗 = document.getElementById(`趋势浮-${gid}`);
  const 准星 = document.getElementById(`趋势准-${gid}`);
  if (盒 && 浮窗) {
    const 定位 = clientX => {
      const rect = 盒.getBoundingClientRect();
      if (!rect.width) return;
      const relX = ((clientX - rect.left) / rect.width) * W;
      const ratio = Math.max(0, Math.min(1, (relX - PL) / CW));
      const idx = Math.round(ratio * (n - 1));
      const x = xAt(idx);
      准星.setAttribute('x1', x); 准星.setAttribute('x2', x); 准星.setAttribute('opacity', '0.7');
      序列们.forEach((s, si) => {
        const pt = document.getElementById(`趋势点-${gid}-${si}`);
        if (pt) { pt.setAttribute('cx', x); pt.setAttribute('cy', yAt(s.数据[idx])); pt.setAttribute('opacity', '1'); }
      });
      const 额外 = typeof 浮窗后缀 === 'function' ? 浮窗后缀(idx) : '';
      浮窗.innerHTML = `<b>${标签列表[idx]}${额外 ? ` <span style="font-weight:400;color:var(--ink-3)">${额外}</span>` : ''}</b>
        ${序列们.map(s => `<div class="趋势浮行"><span>${s.名称}</span><span>¥${千分位(s.数据[idx])}</span></div>`).join('')}`;
      const leftPx = (x / W) * rect.width;
      const 靠右 = leftPx > rect.width * 0.68;
      浮窗.style.left = 靠右 ? 'auto' : `${Math.min(rect.width - 175, leftPx + 12)}px`;
      浮窗.style.right = 靠右 ? `${Math.max(10, rect.width - leftPx + 12)}px` : 'auto';
      浮窗.classList.add('显示');
    };
    const 隐藏 = () => {
      准星.setAttribute('opacity', '0');
      序列们.forEach((_, si) => {
        const pt = document.getElementById(`趋势点-${gid}-${si}`);
        if (pt) pt.setAttribute('opacity', '0');
      });
      浮窗.classList.remove('显示');
    };
    盒.onmousemove = e => 定位(e.clientX);
    盒.onmouseleave = 隐藏;
    盒.ontouchstart = e => { if (e.touches && e.touches[0]) 定位(e.touches[0].clientX); };
    盒.ontouchmove = e => { if (e.touches && e.touches[0]) 定位(e.touches[0].clientX); };
    盒.ontouchend = 隐藏;
  }
  // 窗口缩放或手机横竖屏切换时自适应重绘
  区._趋势配置 = 配置;
  if (!window._趋势缩放监听) {
    window._趋势缩放监听 = true;
    window.addEventListener('resize', () => {
      clearTimeout(window._趋势缩放定时器);
      window._趋势缩放定时器 = setTimeout(() => {
        document.querySelectorAll('.趋势卡').forEach(el => { if (el._趋势配置) 绘制趋势图(el, el._趋势配置); });
      }, 180);
    });
  }
}

// ============ 全局自定义月份 / 日期弹出选择器 ============
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  let 当前浮层 = null;
  let 当前目标 = null;
  let 视图年 = 2026;
  let 视图月 = 1;

  const 关日历浮层 = () => {
    if (当前浮层) { 当前浮层.remove(); 当前浮层 = null; }
    当前目标 = null;
  };

  const 保持滚动 = (fn) => {
    const y = typeof window !== 'undefined' ? (window.scrollY || document.documentElement.scrollTop || 0) : 0;
    const 内容 = document.getElementById('内容');
    if (内容 && y > 0) 内容.style.minHeight = 内容.offsetHeight + 'px';
    try { fn(); } finally {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (内容) 内容.style.minHeight = '';
          if (y > 0 && typeof window.scrollTo === 'function') window.scrollTo(0, y);
        });
      } else {
        if (内容) 内容.style.minHeight = '';
      }
    }
  };

  const 触发输入变更 = (inp, 新值) => {
    关日历浮层();
    保持滚动(() => {
      inp.value = 新值;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  const 定位浮层 = (pop, anchor) => {
    const r = anchor.getBoundingClientRect();
    const pw = 268;
    const ph = pop.offsetHeight || 280;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = Math.min(Math.max(8, r.left), vw - pw - 8);
    let top = r.bottom + 6;
    if (top + ph > vh - 8 && r.top - ph - 6 >= 8) top = r.top - ph - 6;
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  };

  const 渲染浮层内容 = () => {
    if (!当前浮层 || !当前目标) return;
    const 是月 = 当前目标.type === 'month';
    const 今日 = typeof 今天 === 'function' ? 今天() : new Date().toISOString().slice(0, 10);
    const 今月 = 今日.slice(0, 7);
    const 选中值 = 当前目标.value || '';

    if (是月) {
      const 月网格 = Array.from({ length: 12 }, (_, idx) => {
        const m = idx + 1;
        const ym = `${视图年}-${String(m).padStart(2, '0')}`;
        const 选中 = 选中值 === ym ? ' 选中' : '';
        const 今天标 = ym === 今月 ? ' 今天' : '';
        const 未来 = ym > 今月 ? ' 未来' : '';
        return `<button type="button" class="日历浮层格${选中}${今天标}${未来}" data-pick="${ym}">${m}月</button>`;
      }).join('');
      当前浮层.innerHTML = `
        <div class="日历浮层头">
          <button type="button" class="日历浮层箭" data-nav="-1" aria-label="上一年">‹</button>
          <span class="日历浮层标">${视图年}</span>
          <button type="button" class="日历浮层箭" data-nav="1" aria-label="下一年">›</button>
        </div>
        <div class="日历浮层月格">${月网格}</div>
        <div class="日历浮层底">
          ${当前目标.dataset && 当前目标.dataset.allowEmpty === '1' && 选中值 ? `<button type="button" class="日历浮层今钮" data-pick="">全部</button>` : '<span></span>'}
          <button type="button" class="日历浮层今钮" data-pick="${今月}">本月</button>
        </div>`;
    } else {
      const 月首周 = (new Date(视图年, 视图月 - 1, 1).getDay() + 6) % 7;
      const 本月天数 = new Date(视图年, 视图月, 0).getDate();
      const 上月天数 = new Date(视图年, 视图月 - 1, 0).getDate();
      const 格们 = [];
      for (let i = 月首周 - 1; i >= 0; i--) {
        const d = 上月天数 - i;
        const pm = 视图月 === 1 ? 12 : 视图月 - 1;
        const py = 视图月 === 1 ? 视图年 - 1 : 视图年;
        const ymd = `${py}-${String(pm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        格们.push(`<button type="button" class="日历浮层格 跨月" data-pick="${ymd}">${d}</button>`);
      }
      for (let d = 1; d <= 本月天数; d++) {
        const ymd = `${视图年}-${String(视图月).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const 选中 = 选中值 === ymd ? ' 选中' : '';
        const 今天标 = ymd === 今日 ? ' 今天' : '';
        const 未来 = ymd > 今日 ? ' 未来' : '';
        格们.push(`<button type="button" class="日历浮层格${选中}${今天标}${未来}" data-pick="${ymd}">${d}</button>`);
      }
      const 补尾 = (7 - (格们.length % 7)) % 7;
      for (let d = 1; d <= 补尾; d++) {
        const nm = 视图月 === 12 ? 1 : 视图月 + 1;
        const ny = 视图月 === 12 ? 视图年 + 1 : 视图年;
        const ymd = `${ny}-${String(nm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        格们.push(`<button type="button" class="日历浮层格 跨月" data-pick="${ymd}">${d}</button>`);
      }
      当前浮层.innerHTML = `
        <div class="日历浮层头">
          <button type="button" class="日历浮层箭" data-nav="-1" aria-label="上一月">‹</button>
          <span class="日历浮层标">${视图年}年${视图月}月</span>
          <button type="button" class="日历浮层箭" data-nav="1" aria-label="下一月">›</button>
        </div>
        <div class="日历浮层周头"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
        <div class="日历浮层日格">${格们.join('')}</div>
        <div class="日历浮层底">
          ${当前目标.dataset && 当前目标.dataset.allowEmpty === '1' && 选中值 ? `<button type="button" class="日历浮层今钮" data-pick="">全部</button>` : '<span></span>'}
          <button type="button" class="日历浮层今钮" data-pick="${今日}">今天</button>
        </div>`;
    }

    当前浮层.querySelectorAll('[data-nav]').forEach(btn => {
      btn.onclick = ev => {
        ev.stopPropagation();
        const delta = Number(btn.getAttribute('data-nav'));
        if (当前目标.type === 'month') {
          视图年 += delta;
        } else {
          视图月 += delta;
          if (视图月 < 1) { 视图月 = 12; 视图年--; }
          else if (视图月 > 12) { 视图月 = 1; 视图年++; }
        }
        渲染浮层内容();
      };
    });
    当前浮层.querySelectorAll('[data-pick]').forEach(btn => {
      btn.onclick = ev => {
        ev.stopPropagation();
        触发输入变更(当前目标, btn.getAttribute('data-pick'));
      };
    });
  };

  const 开日历浮层 = (inp) => {
    if (当前目标 === inp && 当前浮层) { 关日历浮层(); return; }
    关日历浮层();
    当前目标 = inp;
    const 今日 = typeof 今天 === 'function' ? 今天() : new Date().toISOString().slice(0, 10);
    const 基准 = inp.value || 今日;
    const m = 基准.match(/^(\d{4})-(\d{2})/);
    视图年 = m ? Number(m[1]) : Number(今日.slice(0, 4));
    视图月 = m ? Number(m[2]) : Number(今日.slice(5, 7));

    当前浮层 = document.createElement('div');
    当前浮层.className = '日历浮层';
    当前浮层.onclick = ev => ev.stopPropagation();
    document.body.appendChild(当前浮层);
    渲染浮层内容();
    const 锚点 = inp.closest('.日期微调字, .深色月字') || inp;
    定位浮层(当前浮层, 锚点);
  };

  document.addEventListener('mousedown', e => {
    const inp = e.target && e.target.closest ? e.target.closest('input[type="month"], input[type="date"], select:not([multiple])') : null;
    if (inp && !inp.disabled) e.preventDefault();
  }, true);

  let 当前选框浮层 = null;
  let 当前选框目标 = null;
  const 关选框浮层 = () => {
    if (当前选框浮层) { 当前选框浮层.remove(); 当前选框浮层 = null; }
    当前选框目标 = null;
  };
  const 开选框浮层 = (sel) => {
    if (当前选框目标 === sel && 当前选框浮层) { 关选框浮层(); return; }
    关日历浮层();
    关选框浮层();
    当前选框目标 = sel;
    const pop = document.createElement('div');
    pop.className = '选框浮层';
    pop.onclick = ev => ev.stopPropagation();
    const opts = Array.from(sel.options || []);
    pop.innerHTML = opts.map((o, idx) => {
      const 选中 = o.selected ? ' 选中' : '';
      return `<button type="button" class="选框项${选中}" data-idx="${idx}" ${o.disabled ? 'disabled' : ''}><span>${转义(o.textContent)}</span>${o.selected ? '<span style="font-size:12px">✓</span>' : ''}</button>`;
    }).join('');
    pop.querySelectorAll('.选框项').forEach(btn => {
      btn.onclick = ev => {
        ev.stopPropagation();
        const opt = opts[Number(btn.getAttribute('data-idx'))];
        if (!opt || opt.disabled) return;
        关选框浮层();
        保持滚动(() => {
          sel.value = opt.value;
          sel.dispatchEvent(new Event('input', { bubbles: true }));
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        });
      };
    });
    document.body.appendChild(pop);
    当前选框浮层 = pop;
    const r = sel.getBoundingClientRect();
    pop.style.minWidth = Math.max(120, Math.round(r.width)) + 'px';
    const pw = pop.offsetWidth || 140;
    const ph = pop.offsetHeight || 200;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = Math.min(Math.max(8, r.left), vw - pw - 8);
    let top = r.bottom + 6;
    if (top + ph > vh - 8 && r.top - ph - 6 >= 8) top = r.top - ph - 6;
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  };

  document.addEventListener('click', e => {
    const sel = e.target && e.target.closest ? e.target.closest('select:not([multiple])') : null;
    if (sel && !sel.disabled) {
      e.preventDefault();
      e.stopPropagation();
      开选框浮层(sel);
      return;
    }
    const inp = e.target && e.target.closest ? e.target.closest('input[type="month"], input[type="date"]') : null;
    if (inp) {
      e.preventDefault();
      e.stopPropagation();
      关选框浮层();
      开日历浮层(inp);
      return;
    }
    if (当前浮层 && !当前浮层.contains(e.target)) 关日历浮层();
    if (当前选框浮层 && !当前选框浮层.contains(e.target)) 关选框浮层();
  }, true);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (当前浮层) 关日历浮层();
      if (当前选框浮层) 关选框浮层();
    }
  });
}

// ============ 全站 PS 风格数字输入框：禁用滚轮误改 + 按住左右滑动调参（慢划高精度、快划高步进） ============
(function 启用数字左右滑调() {
  if (typeof document === 'undefined') return;
  // 禁止鼠标滚轮误改聚焦中的数字框
  document.addEventListener('wheel', e => {
    const el = document.activeElement;
    if (el && el.tagName === 'INPUT' && el.type === 'number') e.preventDefault();
  }, { passive: false });

  document.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    let inp = null;
    if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'number') {
      // 已聚焦的输入框允许正常拖选文本（按住 Alt 仍可滑调）；未聚焦时直接按住左右滑即可调参
      if (document.activeElement === e.target && !e.altKey) return;
      inp = e.target;
    } else if (e.target && e.target.closest) {
      const lbl = e.target.closest('label');
      if (lbl) {
        const cand = lbl.querySelector('input[type="number"]');
        if (cand && e.target !== cand) inp = cand;
      }
    }
    if (!inp || inp.disabled || inp.readOnly) return;

    const 起点X = e.clientX;
    let 上次X = 起点X;
    let 已进入滑调 = false;
    let 当前值 = Number(inp.value);
    if (!Number.isFinite(当前值)) 当前值 = 0;

    const stepAttr = Number(inp.step);
    const 允许小数 = Number.isFinite(stepAttr) && stepAttr > 0 && stepAttr < 1;
    const minVal = inp.min !== '' && Number.isFinite(Number(inp.min)) ? Number(inp.min) : 0;
    const maxVal = inp.max !== '' && Number.isFinite(Number(inp.max)) ? Number(inp.max) : Infinity;

    const 移动 = ev => {
      const dx = ev.clientX - 上次X;
      上次X = ev.clientX;
      if (!已进入滑调) {
        if (Math.abs(ev.clientX - 起点X) < 5) return;
        已进入滑调 = true;
        document.body.classList.add('数字滑调中');
        inp.classList.add('滑调中');
        if (document.activeElement === inp) inp.blur();
      }
      if (dx === 0) return;
      const 速 = Math.abs(dx);
      // 整数高精度速度感应：慢滑极细（约 8px 变 ±1，好控制），快滑自动加速；永远不产生小数点
      let 步进 = 0.125;
      if (ev.altKey) { 步进 = 0.08; }
      else if (ev.shiftKey) { 步进 = 5; }
      else if (速 <= 2) { 步进 = 0.125; }
      else if (速 <= 5) { 步进 = 0.35; }
      else if (速 <= 12) { 步进 = 1; }
      else if (速 <= 24) { 步进 = 3; }
      else { 步进 = 8; }

      当前值 = Math.min(maxVal, Math.max(minVal, 当前值 + dx * 步进));
      const 显示值 = Math.round(当前值);
      if (String(显示值) !== inp.value) {
        inp.value = String(显示值);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
    };

    const 松开 = () => {
      window.removeEventListener('mousemove', 移动);
      window.removeEventListener('mouseup', 松开);
      if (已进入滑调) {
        document.body.classList.remove('数字滑调中');
        inp.classList.remove('滑调中');
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        // 阻止松手瞬间误触发 label 点击聚焦
        const 拦点 = ce => { ce.preventDefault(); ce.stopPropagation(); };
        window.addEventListener('click', 拦点, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', 拦点, { capture: true }), 80);
      }
    };

    window.addEventListener('mousemove', 移动);
    window.addEventListener('mouseup', 松开);
  });
})();

function 渲染AI文本HTML(raw) {
  const 文本 = String(raw == null ? '' : raw).replace(/\r\n/g, '\n');
  if (!文本.trim()) return '';
  const 行内 = s => 转义(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');

  const 是表格行 = s => {
    const t = String(s || '').trim();
    if (!t.startsWith('|')) return false;
    const 竖线数 = (t.match(/\|/g) || []).length;
    return 竖线数 >= 2;
  };
  const 是分隔行 = s => /^\|?\s*:?-{2,}:?(?:\s*\|\s*:?-{2,}:?)+\s*\|?$/.test(String(s || '').trim());
  const 切列 = s => {
    let t = String(s || '').trim();
    if (t.startsWith('|')) t = t.slice(1);
    if (t.endsWith('|')) t = t.slice(0, -1);
    return t.split('|').map(c => c.trim());
  };
  const 析对齐 = seg => {
    const t = seg.trim();
    if (t.startsWith(':') && t.endsWith(':')) return 'center';
    if (t.endsWith(':')) return 'right';
    return 'left';
  };
  const 像数值 = s => /^[+-]?¥?\s*\d+(?:,\d{3})*(?:\.\d+)?%?$/.test(String(s || '').replace(/\*\*/g, '').trim());

  const lines = 文本.split('\n');
  const out = [];
  let inCode = false;
  let codeLines = [];
  let listType = ''; // 'ul' | 'ol' | ''

  const flushList = () => {
    if (listType) { out.push(`</${listType}>`); listType = ''; }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      flushList();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        out.push(`<pre class="ai代码块"><code>${转义(codeLines.join('\n'))}</code></pre>`);
        inCode = false;
        codeLines = [];
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (!trimmed) {
      flushList();
      out.push('<div class="ai空行"></div>');
      continue;
    }
    // GFM 管道表格解析（兼容行间夹杂单个空行）
    if (是表格行(trimmed)) {
      let sepIdx = i + 1;
      while (sepIdx < lines.length && !lines[sepIdx].trim()) sepIdx++;
      if (sepIdx < lines.length && 是分隔行(lines[sepIdx])) {
        flushList();
        const headers = 切列(trimmed);
        const aligns = 切列(lines[sepIdx]).map(析对齐);
        const rows = [];
        let k = sepIdx + 1;
        while (k < lines.length) {
          const cur = lines[k].trim();
          if (!cur) {
            let nxt = k + 1;
            while (nxt < lines.length && !lines[nxt].trim()) nxt++;
            if (nxt < lines.length && 是表格行(lines[nxt]) && !是分隔行(lines[nxt])) {
              k = nxt;
              continue;
            }
            break;
          }
          if (!是表格行(cur) || 是分隔行(cur)) break;
          rows.push(切列(cur));
          k++;
        }
        const thead = `<tr>${headers.map((h, ci) => {
          const al = aligns[ci] || 'left';
          const cls = al === 'right' ? ' class="右"' : (al === 'center' ? ' class="中"' : '');
          return `<th${cls}>${行内(h)}</th>`;
        }).join('')}</tr>`;
        const tbody = rows.map(r => `<tr>${headers.map((_, ci) => {
          const val = r[ci] ?? '';
          const al = aligns[ci] || (像数值(val) ? 'right' : 'left');
          const cls = al === 'right' ? ' class="右"' : (al === 'center' ? ' class="中"' : '');
          return `<td${cls}>${行内(val)}</td>`;
        }).join('')}</tr>`).join('');
        out.push(`<div class="ai表框"><table class="ai表"><thead>${thead}</thead><tbody>${tbody}</tbody></table></div>`);
        i = k - 1;
        continue;
      }
    }
    if (/^[-*_]{3,}$/.test(trimmed)) {
      flushList();
      out.push('<hr class="ai分割线">');
      continue;
    }
    const hm = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (hm) {
      flushList();
      const lvl = Math.min(4, Math.max(2, hm[1].length + 1));
      out.push(`<h${lvl} class="ai标题">${行内(hm[2])}</h${lvl}>`);
      continue;
    }
    const ulm = trimmed.match(/^[-*•]\s+(.*)$/);
    if (ulm) {
      if (listType !== 'ul') { flushList(); listType = 'ul'; out.push('<ul class="ai列表">'); }
      out.push(`<li>${行内(ulm[1])}</li>`);
      continue;
    }
    const olm = trimmed.match(/^(\d+)[.)、]\s+(.*)$/);
    if (olm) {
      if (listType !== 'ol') { flushList(); listType = 'ol'; out.push('<ol class="ai列表">'); }
      out.push(`<li value="${Number(olm[1]) || 1}">${行内(olm[2])}</li>`);
      continue;
    }
    flushList();
    out.push(`<p class="ai段">${行内(trimmed)}</p>`);
  }
  flushList();
  if (inCode && codeLines.length) {
    out.push(`<pre class="ai代码块"><code>${转义(codeLines.join('\n'))}</code></pre>`);
  }
  return out.join('');
}
if (typeof window !== 'undefined') window.渲染AI文本HTML = 渲染AI文本HTML;

// 大房东固定房租成本分段计算（默认兼容 2023-03 起每半年 15 万、2026-09 起每半年 11 万）
function 算月房租成本(月份, settings) {
  const mmStr = String(月份 || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(mmStr)) return 0;
  const 分段 = (settings && Array.isArray(settings.房租成本分段) && settings.房租成本分段.length)
    ? settings.房租成本分段
    : [
        { 起始月份: '2023-03', 周期月数: 6, 总额: 150000 },
        { 起始月份: '2026-09', 周期月数: 6, 总额: 110000 },
      ];
  const 匹配 = 分段
    .filter(x => x && x.起始月份 && String(x.起始月份) <= mmStr)
    .sort((a, b) => String(a.起始月份).localeCompare(String(b.起始月份)));
  if (!匹配.length) return 0;
  const 档 = 匹配[匹配.length - 1];
  const [sy, sm] = String(档.起始月份).split('-').map(Number);
  const [ty, tm] = mmStr.split('-').map(Number);
  const 差月 = (ty - sy) * 12 + (tm - sm);
  const 周期 = Math.max(1, Math.trunc(Number(档.周期月数) || 1));
  const 总额 = Math.max(0, Number(档.总额) || 0);
  const base = Math.floor(总额 / 周期);
  const 位置 = ((差月 % 周期) + 周期) % 周期;
  return 位置 === 周期 - 1 ? Math.round((总额 - base * (周期 - 1)) * 100) / 100 : base;
}

window.确保右下悬浮坞 = function() {
  if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function' || typeof document.body.appendChild !== 'function') {
    return null;
  }
  let 坞 = document.getElementById('右下悬浮坞');
  if (!坞) {
    坞 = document.createElement('div');
    坞.id = '右下悬浮坞';
    坞.className = '右下悬浮坞';
    const 胶囊排 = document.createElement('div');
    胶囊排.id = '右下胶囊排';
    胶囊排.className = '右下胶囊排';
    坞.appendChild(胶囊排);
    document.body.appendChild(坞);
  }
  let 胶囊排 = document.getElementById('右下胶囊排');
  if (!胶囊排) {
    胶囊排 = document.createElement('div');
    胶囊排.id = '右下胶囊排';
    胶囊排.className = '右下胶囊排';
    坞.appendChild(胶囊排);
  }
  return { 坞, 胶囊排 };
};

// ============ 内部账务备注：慢悬浮提示浮层 + 批注编辑弹窗 ============
let _账注当前目标 = null;
let _账注延时器 = null;
let _账注关延时器 = null;
let _账注编辑上下文 = null;

function 收起账务备注浮层(立即 = false) {
  clearTimeout(_账注延时器);
  _账注延时器 = null;
  const 关闭动作 = () => {
    const 浮层 = document.getElementById('账务备注浮层');
    if (浮层) {
      浮层.classList.remove('显示');
      浮层.setAttribute('aria-hidden', 'true');
    }
    _账注当前目标 = null;
  };
  clearTimeout(_账注关延时器);
  if (立即) 关闭动作();
  else _账注关延时器 = setTimeout(关闭动作, 140);
}

function 展示账务备注浮层(tr, 指针X) {
  if (!tr || !document.body || typeof document.createElement !== 'function') return;
  const 注 = String(tr.dataset && tr.dataset.acctNote || '').trim();
  if (!注) return;
  let 浮层 = document.getElementById('账务备注浮层');
  if (!浮层) {
    浮层 = document.createElement('div');
    浮层.id = '账务备注浮层';
    浮层.className = '账务备注浮层';
    浮层.setAttribute('role', 'tooltip');
    浮层.setAttribute('aria-hidden', 'true');
    浮层.addEventListener('mouseenter', () => { clearTimeout(_账注关延时器); });
    浮层.addEventListener('mouseleave', () => { 收起账务备注浮层(false); });
    document.body.appendChild(浮层);
  }
  const 标题 = String(tr.dataset.acctNoteTitle || '账务备注');
  const 种类 = String(tr.dataset.noteKind || 'bill');
  const 房号 = String(tr.dataset.room || '');
  const 月份 = String(tr.dataset.month || '');
  const 退房id = String(tr.dataset.checkoutId || '');
  浮层.innerHTML = `
    <div class="账注浮头">
      <span class="账注浮标">${转义(标题)}</span>
      <button type="button" class="账注浮改钮" id="账注浮层改钮">编辑</button>
    </div>
    <div class="账注浮文">${转义(注).replace(/\r?\n/g, '<br>')}</div>`;
  const 改钮 = 浮层.querySelector('#账注浮层改钮');
  if (改钮) {
    改钮.addEventListener('click', (ev) => {
      ev.stopPropagation();
      收起账务备注浮层(true);
      打开账务备注弹窗({ 类型: 种类, 房号, 月份, 退房id: 退房id ? Number(退房id) : 0, 当前备注: 注 });
    });
  }
  const rect = tr.getBoundingClientRect();
  const 宽 = Math.min(360, Math.max(240, window.innerWidth - 24));
  const 目标左 = Number.isFinite(指针X) ? Math.min(指针X - 36, rect.left + 120) : rect.left + 20;
  const 左 = Math.max(12, Math.min(window.innerWidth - 宽 - 12, Math.max(rect.left, 目标左)));
  const 翻下 = rect.top < 110;
  浮层.style.width = `${宽}px`;
  浮层.style.left = `${Math.round(左)}px`;
  if (翻下) {
    浮层.classList.add('翻下');
    浮层.style.top = `${Math.round(rect.bottom + 8)}px`;
  } else {
    浮层.classList.remove('翻下');
    浮层.style.top = `${Math.round(rect.top - 8)}px`;
  }
  浮层.setAttribute('aria-hidden', 'false');
  浮层.classList.add('显示');
}

function 初始化账务备注浮层() {
  if (typeof document === 'undefined' || !document.addEventListener || window._已绑账注浮层) return;
  window._已绑账注浮层 = true;
  document.addEventListener('mouseover', (ev) => {
    const t = ev.target;
    if (!t || typeof t.closest !== 'function') return;
    if (t.closest('#账务备注浮层')) { clearTimeout(_账注关延时器); return; }
    const tr = t.closest('tr[data-acct-note]');
    if (!tr || !String(tr.dataset.acctNote || '').trim()) {
      if (_账注当前目标) 收起账务备注浮层(false);
      return;
    }
    if (_账注当前目标 === tr) { clearTimeout(_账注关延时器); return; }
    clearTimeout(_账注延时器);
    clearTimeout(_账注关延时器);
    _账注当前目标 = tr;
    const x = ev.clientX;
    _账注延时器 = setTimeout(() => {
      if (_账注当前目标 === tr && tr.isConnected) 展示账务备注浮层(tr, x);
    }, 420);
  });
  document.addEventListener('mouseout', (ev) => {
    const t = ev.target;
    if (!t || typeof t.closest !== 'function') return;
    const tr = t.closest('tr[data-acct-note]');
    if (!tr || tr !== _账注当前目标) return;
    const 去向 = ev.relatedTarget;
    if (去向 && typeof 去向.closest === 'function' && (tr.contains(去向) || 去向.closest('#账务备注浮层'))) return;
    收起账务备注浮层(false);
  });
  document.addEventListener('scroll', () => { if (_账注当前目标) 收起账务备注浮层(true); }, true);
  document.addEventListener('mousedown', (ev) => {
    const t = ev.target;
    if (t && typeof t.closest === 'function' && t.closest('#账务备注浮层')) return;
    if (_账注当前目标) 收起账务备注浮层(true);
  });
}
初始化账务备注浮层();

window.点击行账务备注 = function(btn, ev) {
  if (ev) ev.stopPropagation();
  收起账务备注浮层(true);
  if (!btn || !btn.dataset) return;
  const ds = btn.dataset;
  打开账务备注弹窗({
    类型: ds.noteKind || 'bill',
    房号: ds.room || '',
    月份: ds.month || '',
    退房id: ds.checkoutId ? Number(ds.checkoutId) : 0,
    当前备注: ds.note || '',
    来自详情: ds.fromDetail === '1',
  });
};

window.打开账务备注弹窗 = function(opts = {}) {
  const { 类型 = 'bill', 房号 = '', 月份 = '', 退房id = 0, 当前备注 = '', 来自详情 = false } = opts;
  _账注编辑上下文 = { 类型, 房号, 月份, 退房id, 来自详情 };
  const 有父窗 = Boolean(document.querySelector('.模态遮罩:not(.子模态遮罩)'));
  const 开窗 = 有父窗 ? 打开子模态 : 打开模态;
  const 徽章 = 类型 === 'checkout'
    ? `${转义(房号)} · 退房记录`
    : `${转义(房号)} · ${转义(月份)}`;
  开窗(`
    <div class="划押壳">
      <div class="划押头">
        <div>
          <div class="划押眉">INTERNAL ACCOUNTING NOTE</div>
          <h2 class="划押题">账务批注</h2>
        </div>
        <span class="划押徽">${徽章}</span>
      </div>
      <div class="追缴摘卡" style="font-size:12.5px;color:var(--ink-2);line-height:1.55">
        仅房东自己可见（鼠标悬浮月租或退房账单行时显示），<b>不会出现在租客账单与分享链接中</b>；已锁定历史月也可直接补充说明，不影响任何金额与总账。
      </div>
      <label class="划押卡" for="账务备注输入">
        <div class="划押卡头"><b>说明内容</b><span>最多 500 字，可留空清空</span></div>
        <textarea id="账务备注输入" class="账注文本域" rows="4" maxlength="500" placeholder="例：抄表多抄5方已在下月减免25元 / 客人少付1元免收抹零 / 换新电表从0起计">${转义(当前备注)}</textarea>
      </label>
      <div class="划押底栏" style="flex-wrap:wrap;gap:8px">
        <button type="button" class="btn 次" style="margin-right:auto" onclick="document.getElementById('账务备注输入').value=''">清空</button>
        <button type="button" class="btn 次" onclick="请求关闭模态()">取消</button>
        <button type="button" class="btn" onclick="提交账务备注()">保存备注</button>
      </div>
    </div>`, '窄');
  setTimeout(() => {
    const ta = document.getElementById('账务备注输入');
    if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }, 30);
};

window.提交账务备注 = async function() {
  const 上下文 = _账注编辑上下文;
  if (!上下文) return;
  const 文本 = String(document.getElementById('账务备注输入')?.value || '').trim().slice(0, 500);
  let r;
  if (上下文.类型 === 'checkout' && 上下文.退房id) {
    r = await api(`/api/checkouts/${Number(上下文.退房id)}/note`, { method: 'POST', body: { 账务备注: 文本 } });
  } else {
    r = await api('/api/bills/note', { method: 'POST', body: { 房号: 上下文.房号, 月份: 上下文.月份, 账务备注: 文本 } });
  }
  if (r && r.错误) { 提示(r.错误); return; }
  if (上下文.类型 === 'checkout' && 上下文.退房id && Array.isArray(window.退房数据)) {
    const 记 = window.退房数据.find(x => Number(x.id) === Number(上下文.退房id));
    if (记) {
      if (文本) 记.账务备注 = 文本;
      else delete 记.账务备注;
    }
  }
  提示(文本 ? '账务备注已保存' : '账务备注已清空');
  const 子窗 = document.querySelector('.子模态遮罩');
  if (子窗) {
    子窗.remove();
    子模态初始值 = '';
    if (上下文.来自详情 && 上下文.退房id && typeof window.打开退房详情 === 'function') {
      if (typeof window.过滤退房 === 'function' && document.getElementById('退房记录表')) window.过滤退房();
      window.打开退房详情(Number(上下文.退房id));
      return;
    }
  } else {
    关闭模态();
  }
  if (typeof 渲染 === 'function') await 渲染();
};



