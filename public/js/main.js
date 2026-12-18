let _抽屉关闭时刻 = 0;
function 关闭抽屉() {
  const 身体 = document.body;
  const 开着 = Boolean(身体 && 身体.classList && typeof 身体.classList.contains === 'function' && 身体.classList.contains('抽屉开'));
  if (身体 && 身体.classList) 身体.classList.remove('抽屉开');
  if (开着) _抽屉关闭时刻 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  return 开着;
}
function 是窄屏视口() {
  return typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 860;
}
function 同步导航高亮() {
  document.querySelectorAll('.侧边栏 button[data-page]').forEach(b => {
    const 匹配 = b.dataset.page === 当前页 && (当前页 !== '设置' || b.dataset.setting === 设置节点);
    b.classList.toggle('激活', 匹配);
  });
  const 组 = document.getElementById('设置菜单组');
  if (组 && 当前页 === '设置') 组.classList.add('展开');
}
function 更新当前页标题() {
  const 激活 = document.querySelector('.侧边栏 button[data-page].激活 .菜单字');
  const 标题 = document.getElementById('当前页标题');
  if (标题 && 激活) 标题.textContent = 当前页 === '设置' ? `设置 · ${激活.textContent}` : 激活.textContent;
}

const 页面渲染 = { '总览': 渲染总览, '房间': 渲染房间, '抄表': 渲染抄表, '账单': 渲染租客账单, '月租': 渲染月租, '月度账单': 渲染账单, '日租': 渲染日租, '退房': 渲染退房, '收支': 渲染收支, '设置': 渲染设置 };
let _导航序号 = 0;
let _渲染序号 = 0;
let _渲染进行中 = false;
let _渲染开始时刻 = 0;
let _渲染目标页 = null;
let _渲染目标设置 = null;
let _已渲染页 = null;
let _已渲染设置节点 = null;
let _渲染中止器 = null;
let _加载条定时器 = null;
let _加载条节点 = null;
let _初始化状态 = 'pending';
let _初始化Promise = null;
let _用户已导航 = false;
let _已启定时任务 = false;

function 是中止错误(err) {
  return Boolean(err && err.name === 'AbortError');
}

function 设置加载态(开启, 立即 = false) {
  if (_加载条定时器 !== null) {
    clearTimeout(_加载条定时器);
    _加载条定时器 = null;
  }
  if (typeof document === 'undefined') return;
  const 获取条 = () => {
    if (_加载条节点) return _加载条节点;
    if (!document.body || typeof document.createElement !== 'function' || typeof document.body.appendChild !== 'function') {
      return null;
    }
    const div = document.createElement('div');
    div.id = '页加载条';
    div.className = '页加载条';
    if (typeof div.setAttribute === 'function') div.setAttribute('aria-hidden', 'true');
    document.body.appendChild(div);
    _加载条节点 = div;
    return _加载条节点;
  };
  if (!开启) {
    if (_加载条节点 && _加载条节点.classList) _加载条节点.classList.remove('显');
    return;
  }
  const 展示 = () => {
    _加载条定时器 = null;
    const 条 = 获取条();
    if (条 && 条.classList) 条.classList.add('显');
  };
  if (立即) 展示();
  else _加载条定时器 = setTimeout(展示, 180);
}

async function 等待抽屉收起(刚关抽屉, navSeq) {
  if (刚关抽屉 && 是窄屏视口()) {
    await new Promise(r => setTimeout(r, 185));
  }
  return navSeq === _导航序号;
}

function 渲染加载失败占位(容器, 文案) {
  if (!容器) return;
  const 词 = typeof 转义 === 'function' ? 转义(文案 || '页面加载失败，请重试') : String(文案 || '页面加载失败，请重试');
  容器.innerHTML = `<div class="页加载失败卡">
    <p class="页加载失败字">${词}</p>
    <button type="button" class="btn" onclick="重新渲染当前页()">重新加载</button>
  </div>`;
}

function 取页面显示名(页) {
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    const 列表 = document.querySelectorAll('.侧边栏 button[data-page]');
    if (列表 && typeof 列表.forEach === 'function') {
      let 找到 = '';
      列表.forEach(b => {
        if (找到 || !b || !b.dataset || b.dataset.page !== 页) return;
        const 字 = typeof b.querySelector === 'function' ? b.querySelector('.菜单字') : null;
        if (字 && 字.textContent) 找到 = 字.textContent;
      });
      if (找到) return 找到;
    }
  }
  return 页;
}
function 构建路由状态() {
  return {
    页: 当前页,
    设置节点: typeof 设置节点 !== 'undefined' ? 设置节点 : undefined,
    外设当前标签: typeof 外设当前标签 !== 'undefined' ? 外设当前标签 : undefined,
    高级设置页签: typeof 高级设置页签 !== 'undefined' ? 高级设置页签 : undefined,
    安全设置页签: typeof 安全设置页签 !== 'undefined' ? 安全设置页签 : undefined,
    关于页签: typeof 关于页签 !== 'undefined' ? 关于页签 : undefined,
    汇总类型: typeof 汇总类型 !== 'undefined' ? 汇总类型 : undefined,
    汇总月份: typeof 汇总月份 !== 'undefined' ? 汇总月份 : undefined,
    账单状态筛选: typeof 账单状态筛选 !== 'undefined' ? 账单状态筛选 : undefined,
    日租视图: typeof 日租视图 !== 'undefined' ? 日租视图 : undefined,
    支出视图: typeof 支出视图 !== 'undefined' ? 支出视图 : undefined,
    账单搜索房号: typeof 账单搜索房号 !== 'undefined' ? 账单搜索房号 : undefined,
    账单搜索范围: typeof 账单搜索范围 !== 'undefined' ? 账单搜索范围 : undefined,
    账单日期: typeof 账单日期 !== 'undefined' ? 账单日期 : undefined,
    抄表房号筛选: typeof 抄表房号筛选 !== 'undefined' ? 抄表房号筛选 : undefined,
    退房搜索词: typeof 退房搜索词 !== 'undefined' ? 退房搜索词 : undefined,
  };
}
function 应用路由状态(st) {
  if (!st || typeof st !== 'object') return;
  if (st.页 && 页面渲染[st.页]) 当前页 = st.页;
  if (st.设置节点 !== undefined && typeof 设置节点 !== 'undefined') {
    设置节点 = typeof 归一化设置节点 === 'function' ? 归一化设置节点(st.设置节点) : st.设置节点;
  }
  if (st.外设当前标签 !== undefined && typeof 外设当前标签 !== 'undefined') {
    外设当前标签 = typeof 归一化外设页签 === 'function' ? 归一化外设页签(st.外设当前标签) : st.外设当前标签;
  }
  if (st.高级设置页签 !== undefined && typeof 高级设置页签 !== 'undefined') {
    高级设置页签 = typeof 归一化运营页签 === 'function' ? 归一化运营页签(st.高级设置页签) : st.高级设置页签;
  }
  if (st.安全设置页签 !== undefined && typeof 安全设置页签 !== 'undefined') {
    安全设置页签 = typeof 归一化安全页签 === 'function' ? 归一化安全页签(st.安全设置页签) : st.安全设置页签;
  }
  if (st.关于页签 !== undefined && typeof 关于页签 !== 'undefined') {
    关于页签 = typeof 归一化维护页签 === 'function' ? 归一化维护页签(st.关于页签) : st.关于页签;
  }
  if (st.汇总类型 !== undefined && typeof 汇总类型 !== 'undefined') 汇总类型 = st.汇总类型;
  if (st.汇总月份 !== undefined && typeof 汇总月份 !== 'undefined') 汇总月份 = st.汇总月份;
  if (st.账单状态筛选 !== undefined && typeof 账单状态筛选 !== 'undefined') {
    账单状态筛选 = st.账单状态筛选;
    if (typeof 写状态 === 'function') 写状态('账单状态筛选', 账单状态筛选);
  }
  if (st.日租视图 !== undefined && typeof 日租视图 !== 'undefined') 日租视图 = st.日租视图;
  if (st.支出视图 !== undefined && typeof 支出视图 !== 'undefined') 支出视图 = st.支出视图;
  if (st.账单搜索房号 !== undefined && typeof 账单搜索房号 !== 'undefined') {
    账单搜索房号 = st.账单搜索房号;
    if (typeof 写状态 === 'function') 写状态('账单搜索房号', 账单搜索房号);
  }
  if (st.账单搜索范围 !== undefined && typeof 账单搜索范围 !== 'undefined') {
    账单搜索范围 = st.账单搜索范围;
    if (typeof 写状态 === 'function') 写状态('账单搜索范围', 账单搜索范围);
  }
  if (st.账单日期 !== undefined && typeof 账单日期 !== 'undefined') {
    账单日期 = st.账单日期;
    if (typeof 写状态 === 'function') 写状态('账单日期', 账单日期);
  }
  if (st.抄表房号筛选 !== undefined && typeof 抄表房号筛选 !== 'undefined') {
    抄表房号筛选 = st.抄表房号筛选;
    if (typeof 写状态 === 'function') 写状态('抄表房号筛选', 抄表房号筛选);
  }
  if (st.退房搜索词 !== undefined && typeof 退房搜索词 !== 'undefined') {
    退房搜索词 = st.退房搜索词;
    if (typeof 写状态 === 'function') 写状态('退房搜索词', 退房搜索词);
  }
  if (typeof 保存汇总状态 === 'function') 保存汇总状态();
}
function 生成路由片段() {
  if (当前页 === '设置') {
    if (设置节点 === '主题' && typeof 外设当前标签 !== 'undefined') return `设置/主题/${外设当前标签}`;
    if (设置节点 === '参数' && typeof 高级设置页签 !== 'undefined') return `设置/参数/${高级设置页签}`;
    if (设置节点 === '安全' && typeof 安全设置页签 !== 'undefined') return `设置/安全/${安全设置页签}`;
    if (设置节点 === '关于' && typeof 关于页签 !== 'undefined') return `设置/关于/${关于页签}`;
    return `设置/${设置节点}`;
  }
  if (当前页 === '月度账单') {
    const 类 = typeof 汇总类型 !== 'undefined' ? 汇总类型 : '月租';
    const 月 = (typeof 汇总月份 !== 'undefined' && 汇总月份) ? 汇总月份 : '';
    const 日视 = typeof 日租视图 !== 'undefined' ? 日租视图 : '';
    const 支视 = typeof 支出视图 !== 'undefined' ? 支出视图 : '';
    return `月度账单/${类}/${月}/${日视}/${支视}`;
  }
  if (当前页 === '月租') {
    const 筛 = typeof 账单状态筛选 !== 'undefined' ? 账单状态筛选 : '全部';
    return `月租/${筛}`;
  }
  return 当前页;
}
function 写入当前路由(推入 = false) {
  try {
    const 片段 = 生成路由片段();
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('当前路由', 片段);
    if (typeof location !== 'undefined') {
      const 目标 = '#' + encodeURIComponent(片段);
      const st = 构建路由状态();
      if (typeof history !== 'undefined') {
        if (推入 && location.hash !== 目标 && history.pushState) {
          history.pushState(st, '', 目标);
        } else if (history.replaceState) {
          history.replaceState(st, '', 目标);
        }
      }
    }
  } catch (e) {}
}
function 恢复当前路由() {
  try {
    const rawHash = (typeof location !== 'undefined' && location.hash) ? decodeURIComponent(location.hash.slice(1)) : '';
    const saved = rawHash || (typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem('当前路由') || '') : '');
    if (!saved) return;
    const [页, p1, p2, p3, p4] = saved.split('/');
    if (页 && 页面渲染[页]) {
      当前页 = 页;
      if (页 === '设置' && p1) {
        if (p1 === '参数' && p2 === '日志') {
          设置节点 = '关于';
          if (typeof 关于页签 !== 'undefined') 关于页签 = 'logs';
        } else if (p1 === '参数' && p2 === '备案信息') {
          设置节点 = '关于';
          if (typeof 关于页签 !== 'undefined') 关于页签 = 'about';
        } else if (p1 === '安全' && p2 === 'test') {
          设置节点 = '关于';
          if (typeof 关于页签 !== 'undefined') 关于页签 = 'test';
        } else if (p1 === '关于' && p2 === 'backup') {
          设置节点 = '安全';
          if (typeof 安全设置页签 !== 'undefined') 安全设置页签 = 'backup';
        } else {
          设置节点 = typeof 归一化设置节点 === 'function' ? 归一化设置节点(p1) : p1;
          if (设置节点 === '主题' && p2 && typeof 外设当前标签 !== 'undefined') {
            外设当前标签 = typeof 归一化外设页签 === 'function' ? 归一化外设页签(p2) : p2;
          } else if (设置节点 === '参数' && p2 && typeof 高级设置页签 !== 'undefined') {
            高级设置页签 = typeof 归一化运营页签 === 'function' ? 归一化运营页签(p2) : p2;
          } else if (设置节点 === '安全' && p2 && typeof 安全设置页签 !== 'undefined') {
            安全设置页签 = typeof 归一化安全页签 === 'function' ? 归一化安全页签(p2) : p2;
          } else if (设置节点 === '关于' && p2 && typeof 关于页签 !== 'undefined') {
            关于页签 = typeof 归一化维护页签 === 'function' ? 归一化维护页签(p2) : p2;
          }
        }
      }
      if (页 === '月度账单') {
        if (p1 && typeof 汇总类型 !== 'undefined') 汇总类型 = p1;
        if (p2 !== undefined && typeof 汇总月份 !== 'undefined') 汇总月份 = p2 || null;
        if (p3 && typeof 日租视图 !== 'undefined') 日租视图 = p3;
        if (p4 && typeof 支出视图 !== 'undefined') 支出视图 = p4;
        if (typeof 保存汇总状态 === 'function') 保存汇总状态();
      }
      if (页 === '月租' && p1 && typeof 账单状态筛选 !== 'undefined') {
        账单状态筛选 = p1;
        if (typeof 写状态 === 'function') 写状态('账单状态筛选', p1);
      }
    }
  } catch (e) {}
}
const 页面滚动位置 = {};
window.导航到 = async function(目标页, 预设fn) {
  if (!目标页 || !页面渲染[目标页]) return false;
  _用户已导航 = true;
  const navSeq = ++_导航序号;
  if (_已渲染页) {
    页面滚动位置[_已渲染页] = (typeof window !== 'undefined' ? window.scrollY : 0) || 0;
  }
  const 原页 = 当前页;
  const 原设置 = typeof 设置节点 !== 'undefined' ? 设置节点 : '';
  if (原页 === '设置' && 原设置 === '主题' && 目标页 !== '设置') {
    if (typeof window.离开个性设置还原未保存 === 'function') window.离开个性设置还原未保存();
  }
  if (typeof 预设fn === 'function') 预设fn();
  当前页 = 目标页;
  写入当前路由(true);
  同步导航高亮();
  更新当前页标题();
  const 刚关抽屉 = 关闭抽屉();
  if (typeof window.刷新汇总顶栏月切 === 'function') window.刷新汇总顶栏月切();
  if (!await 等待抽屉收起(刚关抽屉, navSeq)) return false;
  const ok = await 渲染();
  if (ok && navSeq === _导航序号 && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo(0, 0);
  }
  return ok;
};
const _侧边栏节点 = document.getElementById('侧边栏');
if (_侧边栏节点 && typeof _侧边栏节点.addEventListener === 'function') {
  _侧边栏节点.addEventListener('click', async e => {
    const 组头 = e && e.target && typeof e.target.closest === 'function' ? e.target.closest('#设置折叠钮') : null;
    if (组头) {
      document.getElementById('设置菜单组')?.classList?.toggle('展开');
      return;
    }
    const btn = e && e.target && typeof e.target.closest === 'function' ? e.target.closest('button[data-page]') : null;
    if (!btn) return;
    const 原页 = 当前页;
    const 原设置 = typeof 设置节点 !== 'undefined' ? 设置节点 : '';
    const 目标页 = btn.dataset.page;
    const 目标设置 = btn.dataset.setting || 原设置;
    const 同目标 = 原页 === 目标页 && (!btn.dataset.setting || 原设置 === 目标设置);
    const 目标渲染中 = _渲染进行中 && _渲染目标页 === 目标页 && (目标页 !== '设置' || _渲染目标设置 === 目标设置);
    const 目标已呈现 = _初始化状态 === 'ready' && _已渲染页 === 目标页 && (目标页 !== '设置' || _已渲染设置节点 === 目标设置);

    if (同目标 && 目标渲染中) {
      关闭抽屉();
      设置加载态(true, true);
      if (Date.now() - _渲染开始时刻 <= 10000) {
        if (Date.now() - _渲染开始时刻 > 1200 && typeof 提示 === 'function') {
          提示('正在加载中，请稍候…');
        }
        return;
      }
    } else if (同目标 && 目标已呈现) {
      关闭抽屉();
      return;
    }

    _用户已导航 = true;
    const navSeq = ++_导航序号;
    if (_已渲染页) {
      页面滚动位置[_已渲染页] = (typeof window !== 'undefined' ? window.scrollY : 0) || 0;
    }
    if (原页 === '设置' && 原设置 === '主题' && (目标页 !== '设置' || 目标设置 !== '主题')) {
      if (typeof window.离开个性设置还原未保存 === 'function') window.离开个性设置还原未保存();
    }
    当前页 = 目标页;
    if (btn.dataset.setting && typeof 设置节点 !== 'undefined') 设置节点 = btn.dataset.setting;
    写入当前路由(true);
    同步导航高亮(); 更新当前页标题();
    const 刚关抽屉 = 关闭抽屉();
    if (typeof window.刷新汇总顶栏月切 === 'function') window.刷新汇总顶栏月切();
    if (!await 等待抽屉收起(刚关抽屉, navSeq)) return;
    const ok = await 渲染();
    if (ok && navSeq === _导航序号 && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      const y = 页面滚动位置[目标页] || 0;
      window.scrollTo(0, y);
    }
  });
}
if (typeof window !== 'undefined') window.__导航已就绪 = true;

function 获取农历与节日(d) {
  let 农历 = '';
  try {
    const fmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).format(d);
    农历 = fmt;
  } catch (e) {}
  const mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const 公历节 = {
    '01-01': '元旦', '02-14': '情人节', '03-08': '妇女节', '03-12': '植树节',
    '05-01': '劳动节', '05-04': '青年节', '06-01': '儿童节', '07-01': '建党节',
    '08-01': '建军节', '09-10': '教师节', '10-01': '国庆节', '12-25': '圣诞节'
  };
  const 农历节 = {
    '正月初一': '春节', '正月十五': '元宵节', '五月初五': '端午节',
    '七月初七': '七夕', '八月十五': '中秋节', '九月初九': '重阳节', '腊月初八': '腊八节'
  };
  let 节 = 公历节[mmdd] || '';
  for (const [k, v] of Object.entries(农历节)) {
    if (农历.includes(k)) { 节 = 节 ? `${节}/${v}` : v; break; }
  }
  if (!节 && typeof 计算节气 === 'function') {
    const jq = 计算节气(d);
    if (jq) 节 = jq === '清明' ? '清明节' : jq;
  }
  // 除夕判断：明天是正月初一
  try {
    const 明日 = new Date(d.getTime() + 86400000);
    const 明农 = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).format(明日);
    if (明农.includes('正月初一')) 节 = '除夕';
  } catch (e) {}
  return { 农历, 节 };
}

// 顶栏时钟：北京时间到分 + 农历 + 节假日/节气；凌晨 0–6 点时额外标出当前营业日
function 更新顶栏时间() {
  const el = document.getElementById('月份显示');
  const 侧时 = document.getElementById('侧边时间条');
  if (!el && !侧时) return;
  const 业 = 营业日();
  const { 农历, 节 } = 获取农历与节日(new Date());
  const 附加 = [农历 ? `农历${农历}` : '', 节].filter(Boolean).join(' · ');
  const 文案 = `${北京日期()} ${北京时分()}` + (附加 ? ` · ${附加}` : '') + (业 === 今天() ? '' : `　营业日 ${业.slice(5)}`);
  if (el) el.textContent = 文案;
  if (侧时) 侧时.textContent = 文案;
}
function 确保初始化就绪(强制重试 = false) {
  if (!强制重试 && _初始化状态 === 'ready') return Promise.resolve(true);
  if (!强制重试 && _初始化Promise) return _初始化Promise;
  _初始化状态 = 'pending';
  const p = (async () => {
    try {
      const 校时 = typeof 校准时间 === 'function' ? 校准时间(3000).catch(() => false) : Promise.resolve(false);
      await api('/api/audit-month/session/cancel', { method: 'POST', body: { 清理残留: true }, timeout: 4000 }).catch(() => null);
      const [all] = await Promise.all([
        api('/api/all', { timeout: 20000 }),
        校时,
      ]);
      if (!all || typeof all !== 'object' || !all.settings || !all.settings.当前月份) {
        throw new Error((all && all.错误) || '初始化数据加载失败');
      }
      全局 = all;
      if (typeof window !== 'undefined') window._全局同步时刻 = Date.now();
      if (typeof window !== 'undefined' && typeof window.同步悬浮待办胶囊 === 'function') {
        window.同步悬浮待办胶囊(全局 && 全局.备忘录);
      }
      if (typeof 应用全局外观 === 'function') 应用全局外观();
      更新备案底栏();
      写入当前路由(false);
      _初始化状态 = 'ready';
      if (typeof window !== 'undefined' && !_已启定时任务) {
        _已启定时任务 = true;
        if (typeof setInterval === 'function') {
          setInterval(更新顶栏时间, 20000);                    // 顶栏时钟：20 秒刷一次，分钟跳变不会迟到
          if (typeof 校准时间 === 'function') setInterval(校准时间, 6 * 3600 * 1000); // 每 6 小时跟服务器校准一次时钟
        }
        (window.requestIdleCallback || (fn => setTimeout(fn, 150)))(() => {
          if (typeof window.预挂载AI助手抽屉 === 'function') window.预挂载AI助手抽屉();
        });
        if (全局 && 全局.settings && !全局.settings.自动备份已启用 && typeof 弹出备份密钥解锁 === 'function') {
          弹出备份密钥解锁(false);
        }
      }
      return true;
    } catch (e) {
      _初始化状态 = 'error';
      _初始化Promise = null;
      if (!是中止错误(e)) {
        if (typeof 上报前端错误 === 'function') {
          上报前端错误('frontend-init', '初始化', (e && e.message) || String(e), (e && e.stack) || '');
        }
        渲染加载失败占位(document.getElementById('内容'), '初始化数据加载失败，请检查网络后重试');
        if (typeof 提示 === 'function') 提示('加载失败，请点击重试', 3200);
      }
      return false;
    }
  })();
  _初始化Promise = p;
  return p;
}

let 上次渲染页 = null;
async function 渲染(选项 = {}) {
  const 目标页 = 当前页;
  const 目标设置 = typeof 设置节点 !== 'undefined' ? 设置节点 : '';
  if (!页面渲染[目标页]) return false;

  const seq = ++_渲染序号;
  if (_渲染中止器) {
    try { _渲染中止器.abort(); } catch (e) {}
  }
  const 控制器 = typeof AbortController === 'function' ? new AbortController() : null;
  _渲染中止器 = 控制器;

  const 容器 = document.getElementById('内容');
  const 同页重绘 = _已渲染页 === 目标页;
  const 原滚动 = 同页重绘
    ? ((typeof window !== 'undefined' ? window.scrollY : 0) || (document.documentElement && document.documentElement.scrollTop) || 0)
    : 0;
  if (同页重绘 && 容器 && typeof 容器.offsetHeight === 'number' && 容器.style) {
    容器.style.minHeight = 容器.offsetHeight + 'px';
  }
  if (!同页重绘 && 容器 && 容器.classList) 容器.classList.remove('页切入');

  _渲染进行中 = true;
  _渲染开始时刻 = Date.now();
  _渲染目标页 = 目标页;
  _渲染目标设置 = 目标设置;
  设置加载态(true, Boolean(选项 && (选项.立即显加载 || _已渲染页 === null)));
  更新顶栏时间();

  let 已写DOM = false;
  try {
    if (_初始化状态 !== 'ready') {
      const 就绪 = await 确保初始化就绪(_初始化状态 === 'error');
      if (seq !== _渲染序号) return false;
      if (!就绪) return false;
    }

    const ctx = {
      seq,
      signal: 控制器 ? 控制器.signal : undefined,
      复用刚拉取全局: Boolean(选项 && 选项.复用刚拉取全局),
      有效: () => seq === _渲染序号,
      标记已写入: () => {
        if (seq !== _渲染序号) return;
        已写DOM = true;
        if (容器 && 容器.dataset) 容器.dataset.page = 目标页;
      },
    };

    await 页面渲染[目标页](容器, ctx);
    if (seq !== _渲染序号) return false;

    上次渲染页 = 目标页;
    _已渲染页 = 目标页;
    _已渲染设置节点 = 目标设置;
    if (容器 && 容器.dataset) 容器.dataset.page = 目标页;

    if (!同页重绘 && 容器 && 容器.classList) {
      const 加动效 = () => {
        if (seq === _渲染序号 && 容器.classList) 容器.classList.add('页切入');
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(加动效);
      else 加动效();
    }
    if (同页重绘 && 原滚动 > 0 && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo(0, 原滚动);
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
      window.dispatchEvent(new Event('scroll'));
    }
    return true;
  } catch (err) {
    if (seq !== _渲染序号 || 是中止错误(err)) return false;
    if (typeof 上报前端错误 === 'function') {
      上报前端错误('frontend-render', `#${目标页}`, (err && err.message) || String(err), (err && err.stack) || '');
    }
    const errMsg = (err && err.message) ? String(err.message) : '';
    const 简因 = (errMsg.includes('超时') || errMsg.includes('HTTP') || errMsg.includes('未登录'))
      ? `（${errMsg}）`
      : '，请检查网络后重试';
    if (!已写DOM && _已渲染页 && (_已渲染页 !== 目标页 || (目标页 === '设置' && _已渲染设置节点 && _已渲染设置节点 !== 目标设置))) {
      当前页 = _已渲染页;
      if (typeof 设置节点 !== 'undefined' && _已渲染设置节点) 设置节点 = _已渲染设置节点;
      同步导航高亮();
      更新当前页标题();
      写入当前路由(false);
      if (typeof window !== 'undefined' && typeof window.刷新汇总顶栏月切 === 'function') window.刷新汇总顶栏月切();
      if (typeof 提示 === 'function') 提示(`切换「${取页面显示名(目标页)}」失败${简因}`, 3200);
    } else {
      if (!_已渲染页 || 已写DOM) {
        _已渲染页 = null;
        _已渲染设置节点 = null;
        渲染加载失败占位(容器, `「${取页面显示名(目标页)}」加载失败${简因}`);
      }
      if (typeof 提示 === 'function') 提示(`「${取页面显示名(目标页)}」加载失败${简因}`, 3200);
    }
    return false;
  } finally {
    if (seq === _渲染序号) {
      if (容器 && 容器.style) 容器.style.minHeight = '';
      _渲染进行中 = false;
      _渲染目标页 = null;
      _渲染目标设置 = null;
      if (_渲染中止器 === 控制器) _渲染中止器 = null;
      设置加载态(false);
    }
  }
}

window.重新渲染当前页 = function() {
  return 渲染({ 立即显加载: true });
};


(function 绑定壳层交互() {
  const 开关 = document.getElementById('菜单开关');
  const 关 = document.getElementById('抽屉关');
  const 遮罩 = document.getElementById('侧边遮罩');
  const 退出 = document.getElementById('退出登录');
  if (开关) 开关.addEventListener('click', () => document.body.classList.add('抽屉开'));
  if (关) 关.addEventListener('click', 关闭抽屉);
  if (遮罩) 遮罩.addEventListener('click', 关闭抽屉);
  if (退出) 退出.addEventListener('click', async () => {
    if (!await 询问确认('退出登录', '确定要退出当前登录状态吗？')) return;
    try { await fetch('/api/logout', { method: 'POST' }); } catch (e) {}
    location.replace('/login');
  });
})();

function 更新备案底栏() {
  const box = document.getElementById('主站备案底栏');
  if (!box) return;
  const s = (全局 && 全局.settings) || {};
  const icp = String(s.ICP备案 || '').trim();
  const ga = String(s.公安备案 || '').trim();
  if (!icp && !ga) { box.innerHTML = ''; box.style.display = 'none'; return; }
  const 项 = [];
  if (icp) 项.push(`<a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener">${转义(icp)}</a>`);
  if (ga) {
    const 码 = (ga.match(/\d+/) || [''])[0];
    const 址 = 码 ? `https://beian.mps.gov.cn/#/query/webSearch?code=${码}` : 'https://beian.mps.gov.cn/';
    项.push(`<a href="${址}" target="_blank" rel="noreferrer"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>${转义(ga)}</a>`);
  }
  box.innerHTML = 项.join('');
  box.style.display = 'flex';
}

(async function 初始化() {
  恢复当前路由();
  if (typeof window !== 'undefined' && window.__待切页 && 页面渲染[window.__待切页.页]) {
    当前页 = window.__待切页.页;
    if (当前页 === '设置' && window.__待切页.设置节点 && typeof 设置节点 !== 'undefined') {
      设置节点 = typeof 归一化设置节点 === 'function' ? 归一化设置节点(window.__待切页.设置节点) : window.__待切页.设置节点;
    }
    delete window.__待切页;
  }
  应用主题();
  同步导航高亮();
  更新当前页标题();
  const 容器 = document.getElementById('内容');
  if (容器 && !容器.innerHTML) 容器.innerHTML = '<div class="页加载占位">正在加载页面…</div>';
  设置加载态(true, true);
  const ok = await 确保初始化就绪();
  if (!ok) {
    设置加载态(false);
    return;
  }
  if (_导航序号 === 0 && _渲染序号 === 0) {
    await 渲染({ 复用刚拉取全局: true });
  }
})();

// 右下角「返回顶部」悬浮控件（全站页面向下滑动超过 220px 自动浮现，挂载在右下悬浮坞顶部，不遮挡胶囊）
if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof window.addEventListener === 'function') {
  let 顶钮 = null;
  const 确保顶钮 = () => {
    if (顶钮 || !document.body) return 顶钮;
    if (typeof document.createElement !== 'function') return null;
    顶钮 = document.createElement('button');
    顶钮.type = 'button';
    顶钮.id = '回顶悬浮钮';
    顶钮.className = '回顶悬浮钮';
    顶钮.title = '返回顶部';
    顶钮.setAttribute('aria-label', '返回顶部');
    顶钮.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
    顶钮.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
    const 挂 = typeof window.确保右下悬浮坞 === 'function' ? window.确保右下悬浮坞() : null;
    if (挂 && 挂.坞 && typeof 挂.坞.insertBefore === 'function') {
      挂.坞.insertBefore(顶钮, 挂.胶囊排 || null);
    } else if (typeof document.body.appendChild === 'function') {
      document.body.appendChild(顶钮);
    }
    return 顶钮;
  };
  const 刷新顶钮 = () => {
    const b = 确保顶钮();
    const y = window.scrollY || (document.documentElement && document.documentElement.scrollTop) || 0;
    const 有遮罩 = typeof document.querySelector === 'function' && Boolean(document.querySelector('.模态遮罩'));
    if (b) b.classList.toggle('显', !有遮罩 && y > 220);
    if (typeof window.刷新汇总顶栏月切 === 'function') window.刷新汇总顶栏月切();
  };
  window.刷新顶钮 = 刷新顶钮;
  window.addEventListener('scroll', 刷新顶钮, { passive: true });
  // 全局快捷键：Ctrl+K / ⌘K 开关智能助手，Esc 在抽屉打开且无更高层级确认框时仅收起 AI 抽屉
  window.addEventListener('keydown', e => {
    const key = String(e.key || '').toLowerCase();
    const tag = (e.target && e.target.tagName) ? String(e.target.tagName).toLowerCase() : '';
    const 在输入中 = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(e.target && e.target.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === 'k') {
      if (typeof window.切换AI数据分析 === 'function') {
        e.preventDefault();
        window.切换AI数据分析();
      }
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/' && !在输入中) {
      e.preventDefault();
      window.打开全局秒搜();
      return;
    }
    if (e.key === 'Escape') {
      const 搜层 = document.getElementById('全局秒搜层');
      if (搜层 && 搜层.classList.contains('开')) {
        e.preventDefault();
        e.stopPropagation();
        window.关闭全局秒搜();
        return;
      }
      const 抽 = document.getElementById('ai分析抽屉');
      const 有确认 = Boolean(document.querySelector('.确认遮罩'));
      if (抽 && 抽.classList.contains('开') && !有确认 && typeof window.关闭AI数据分析 === 'function') {
        e.preventDefault();
        e.stopPropagation();
        window.关闭AI数据分析();
      }
    }
  });
  window.addEventListener('popstate', async e => {
    _用户已导航 = true;
    const navSeq = ++_导航序号;
    if (typeof 关闭模态 === 'function' && typeof document.querySelector === 'function' && document.querySelector('.模态遮罩')) {
      关闭模态();
    }
    if (e && e.state && e.state.页 && 页面渲染[e.state.页]) {
      应用路由状态(e.state);
    } else {
      恢复当前路由();
    }
    同步导航高亮();
    更新当前页标题();
    关闭抽屉();
    if (typeof window.刷新汇总顶栏月切 === 'function') window.刷新汇总顶栏月切();
    const ok = await 渲染();
    if (ok && navSeq === _导航序号 && typeof window.scrollTo === 'function') {
      const y = 页面滚动位置[当前页] || 0;
      window.scrollTo(0, y);
    }
  });
}

// ============ 顶栏跨模块全局秒搜（本地 0ms 瞬时检索房号/姓名/手机尾号/日租/退房/备忘） ============
function 渲染全局秒搜结果HTML(词) {
  const q = String(词 || '').trim().toLowerCase();
  const d = (typeof 全局 !== 'undefined' && 全局) ? 全局 : {};
  const rooms = Array.isArray(d.rooms) ? d.rooms : [];
  const 日租态 = Array.isArray(d.日租房态) ? d.日租房态 : [];
  const 退房 = Array.isArray(d.退房记录) ? d.退房记录 : [];
  const 备忘 = Array.isArray(d.备忘录) ? d.备忘录 : [];
  const 项 = [];

  if (!q) {
    return `<div class="秒搜空示">输入<b>房号</b>（如 708）、<b>租客姓名</b>、<b>手机尾号</b>或<b>备忘关键词</b>即时定位直达；按 <code>Esc</code> 关闭</div>`;
  }

  for (const r of rooms) {
    if (r.月租金 === '' || r.月租金 == null) continue;
    const 随从 = Array.isArray(r.随从人员) ? r.随从人员 : [];
    const 文本 = [r.房号, r.租客姓名, r.电话, ...随从.map(p => `${p.姓名 || ''} ${p.电话 || ''}`)].join(' ').toLowerCase();
    if (!文本.includes(q)) continue;
    const 房号 = String(r.房号 || '');
    项.push(`<div class="秒搜行">
      <div class="秒搜左">
        <span class="秒搜徽 绿">在租</span>
        <b>${转义(房号)}</b>
        <span>${转义(r.租客姓名 || '—')}</span>
        ${r.电话 ? `<span class="秒搜副">${转义(r.电话)}</span>` : ''}
      </div>
      <div class="秒搜右">
        <button type="button" class="秒搜跳" data-room="${转义(房号)}" onclick="跳到全局搜索目标('房间',this.dataset.room,'详情')">档案详情</button>
        <button type="button" class="秒搜跳" data-room="${转义(房号)}" onclick="跳到全局搜索目标('抄表',this.dataset.room,'')">水电抄表</button>
        <button type="button" class="秒搜跳" data-room="${转义(房号)}" onclick="跳到全局搜索目标('账单',this.dataset.room,'')">租客账单</button>
      </div>
    </div>`);
    if (项.length >= 12) break;
  }

  if (项.length < 12) {
    for (const s of 日租态) {
      const 文本 = [s.房号, s.客人, s.电话, s.状态].join(' ').toLowerCase();
      if (!文本.includes(q)) continue;
      项.push(`<div class="秒搜行">
        <div class="秒搜左">
          <span class="秒搜徽 紫">日租·${转义(s.状态 || '空闲')}</span>
          <b>${转义(s.房号 || '—')}</b>
          <span>${转义(s.客人 || '空闲中')}</span>
          ${s.电话 ? `<span class="秒搜副">${转义(s.电话)}</span>` : ''}
        </div>
        <div class="秒搜右">
          <button type="button" class="秒搜跳" onclick="跳到全局搜索目标('日租','','')">前往日租房态</button>
        </div>
      </div>`);
      if (项.length >= 12) break;
    }
  }

  if (项.length < 12) {
    const 退房倒 = [...退房].sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')));
    for (const c of 退房倒) {
      const 文本 = [c.房号, c.租客, c.电话, c.日期].join(' ').toLowerCase();
      if (!文本.includes(q)) continue;
      const 房 = String(c.房号 || '');
      项.push(`<div class="秒搜行">
        <div class="秒搜左">
          <span class="秒搜徽">已退房</span>
          <b>${转义(房)}</b>
          <span>${转义(c.租客 || '—')}</span>
          <span class="秒搜副">${转义(c.日期 || '')}</span>
        </div>
        <div class="秒搜右">
          <button type="button" class="秒搜跳" data-room="${转义(房)}" onclick="跳到全局搜索目标('退房',this.dataset.room,'')">查看退房单</button>
        </div>
      </div>`);
      if (项.length >= 12) break;
    }
  }

  if (项.length < 12) {
    for (const m of 备忘) {
      if (!String(m.内容 || '').toLowerCase().includes(q)) continue;
      项.push(`<div class="秒搜行">
        <div class="秒搜左">
          <span class="秒搜徽 黄">${m.完成 ? '已办' : '待办'}</span>
          <span style="word-break:break-word">${转义(String(m.内容 || '').slice(0, 48))}</span>
        </div>
        <div class="秒搜右">
          <button type="button" class="秒搜跳" onclick="关闭全局秒搜();打开悬浮备忘写板(${Number(m.id)})">打开待办</button>
        </div>
      </div>`);
      if (项.length >= 12) break;
    }
  }

  return 项.length ? 项.join('') : `<div class="秒搜空示">未找到包含「${转义(词)}」的房号、租客或记录</div>`;
}

window.打开全局秒搜 = function() {
  if (typeof document === 'undefined' || !document.body) return;
  let 遮 = document.getElementById('全局秒搜层');
  if (!遮) {
    遮 = document.createElement('div');
    遮.id = '全局秒搜层';
    遮.className = '全局秒搜层';
    遮.innerHTML = `<div class="全局秒搜框" onclick="event.stopPropagation()">
      <div class="全局秒搜头">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="全局秒搜输入" placeholder="搜房号 / 租客姓名 / 手机尾号 / 备忘…" oninput="输入全局秒搜(this.value)">
        <button type="button" class="秒搜关" onclick="关闭全局秒搜()">✕</button>
      </div>
      <div class="全局秒搜结果" id="全局秒搜结果"></div>
    </div>`;
    遮.addEventListener('click', () => window.关闭全局秒搜());
    document.body.appendChild(遮);
  }
  const 输入 = document.getElementById('全局秒搜输入');
  const 结果 = document.getElementById('全局秒搜结果');
  if (结果) 结果.innerHTML = 渲染全局秒搜结果HTML(输入 ? 输入.value : '');
  遮.classList.add('开');
  setTimeout(() => { if (输入) { 输入.focus(); 输入.select(); } }, 20);
};
window.关闭全局秒搜 = function() {
  const 遮 = document.getElementById('全局秒搜层');
  if (遮) 遮.classList.remove('开');
};
window.输入全局秒搜 = function(val) {
  const 结果 = document.getElementById('全局秒搜结果');
  if (结果) 结果.innerHTML = 渲染全局秒搜结果HTML(val);
};
window.跳到全局搜索目标 = async function(页, 关键词, 动作) {
  _用户已导航 = true;
  const navSeq = ++_导航序号;
  window.关闭全局秒搜();
  const 词 = String(关键词 || '').trim();
  if (页 === '账单') {
    账单搜索房号 = 词;
    if (typeof 写状态 === 'function') 写状态('账单搜索房号', 词);
  } else if (页 === '抄表') {
    抄表房号筛选 = 词;
    if (typeof 写状态 === 'function') 写状态('抄表房号筛选', 词);
  } else if (页 === '退房') {
    退房搜索词 = 词;
    if (typeof 写状态 === 'function') 写状态('退房搜索词', 词);
  }
  当前页 = 页;
  写入当前路由(true);
  同步导航高亮();
  更新当前页标题();
  if (typeof window.刷新汇总顶栏月切 === 'function') window.刷新汇总顶栏月切();
  const ok = await 渲染();
  if (ok && navSeq === _导航序号 && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo(0, 0);
  }
  if (ok && navSeq === _导航序号 && 页 === '房间' && 动作 === '详情' && 词 && typeof window.打开详情 === 'function') {
    setTimeout(() => {
      if (navSeq === _导航序号) window.打开详情(词);
    }, 40);
  }
};

