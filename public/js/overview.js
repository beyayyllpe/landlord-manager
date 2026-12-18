// ============ 总览（左侧楼层房态工作台 + 右侧总收支与备忘录） ============
let 总览筛选集 = new Set(读状态('总览筛选集', []));
let 总览折叠态 = 读状态('总览折叠态', { 杂支: true });
let 总览待办缓存 = { 房源列表: [], 账单Map: new Map(), 日租Map: new Map(), 空置Map: new Map() };

function 组已折叠(键) {
  return Boolean(总览折叠态 && typeof 总览折叠态 === 'object' && 总览折叠态[键]);
}
window.切换总览折叠 = function(键) {
  if (!总览折叠态 || typeof 总览折叠态 !== 'object') 总览折叠态 = { 杂支: true };
  总览折叠态[键] = !Boolean(总览折叠态[键]);
  写状态('总览折叠态', 总览折叠态);
  const 收 = Boolean(总览折叠态[键]);
  document.querySelectorAll(`[data-fold-body="${键}"]`).forEach(el => el.classList.toggle('已折叠', 收));
  document.querySelectorAll(`[data-fold-head="${键}"]`).forEach(el => el.classList.toggle('已收起', 收));
};

function 房号归层(房号) {
  const n = parseInt(房号);
  return 房号 === '阁楼' ? '阁楼' : (isNaN(n) ? '其他' : Math.floor(n / 100) + ' 层');
}
function 房号层序(层) {
  const 序 = { '阁楼': 99, '其他': 98 };
  return 序[层] ?? parseInt(层);
}
function 构建总览房源卡片数据(dAll, 账单列表, 日租态, s) {
  const 账单Map = new Map((账单列表 || []).map(b => [b.房号, b]));
  const 房间Map = new Map((dAll.rooms || []).map(r => [r.房号, r]));
  const 日租Map = new Map(((日租态 && 日租态.房间) || []).map(r => [r.房号, r]));
  const 空置Map = new Map((s.空置 || []).map(x => [typeof x === 'object' ? x.房号 : x, typeof x === 'object' ? !!x.脏 : false]));
  const 房源表 = (dAll.房源 && dAll.房源.length) ? dAll.房源 : [];
  const 已见 = new Set();
  const 卡片列表 = [];

  for (const 源 of 房源表) {
    const 房号 = 源.房号;
    已见.add(房号);
    if (源.房型 === '自住房') {
      卡片列表.push({ 房号, 分类: '自住', 状态标签: '自住', 样式类: '自住', 金额文: '', 左侧文: '' });
      continue;
    }
    if (源.房型 === '日租') {
      const dr = 日租Map.get(房号);
      if (dr) {
        const 状态类 = dr.状态 === '在住' ? '日租在住' : (dr.状态 === '脏房' ? '日租脏房' : '日租空闲');
        const 金额文 = dr.状态 === '在住' ? `¥${千分位(dr.金额)}` : '';
        const 左侧文 = dr.状态 === '在住' ? [dr.入住日 ? 短日期(dr.入住日) : '', dr.客人 || ''].filter(Boolean).join(' · ') : '';
        卡片列表.push({ 房号, 分类: '日租', 状态标签: dr.状态, 样式类: 状态类, 金额文, 左侧文, 日租: dr });
      } else {
        卡片列表.push({ 房号, 分类: '日租', 状态标签: '空闲', 样式类: '日租空闲', 金额文: '', 左侧文: '' });
      }
      continue;
    }
    const 房 = 房间Map.get(房号);
    const b = 账单Map.get(房号);
    const 交租日文 = 房 && 房.入住日 ? `每月${Number(String(房.入住日).split('-')[2])}号` : '';
    const 租客名 = (房 && 房.租客姓名) ? String(房.租客姓名).trim() : '';
    const 左侧文 = [交租日文, 租客名].filter(Boolean).join(' · ');
    if (房 && b) {
      let 样式类 = '未抄';
      let 状态标签 = '待抄表';
      let 金额文 = '';
      if (b.状态 === '欠款') {
        样式类 = '欠费';
        状态标签 = '欠款';
        金额文 = `¥${千分位(b.欠款)}`;
      } else if (b.状态 === '未交' && (b.可计算 || (b.结转 || 0) > 0)) {
        样式类 = '未交';
        状态标签 = b.当月新租 ? '新租' : '未交';
        const 金额 = b.可计算 ? b.应付租金 : b.结转;
        金额文 = `¥${千分位(金额)}`;
      } else if (b.待发送) {
        样式类 = '待发';
        状态标签 = '待发单';
        金额文 = b.应付租金 != null ? `¥${千分位(b.应付租金)}` : '';
      } else if (b.状态 === '已核收') {
        const 全预缴 = Boolean(b.房租已预缴 && b.管理费已预缴);
        样式类 = '已核收';
        状态标签 = 全预缴 ? '已预缴' : '已核收';
        金额文 = b.实收 > 0 ? `¥${千分位(b.实收)}` : (全预缴 ? '已预缴' : '');
      }
      卡片列表.push({ 房号, 分类: '月租', 状态标签, 样式类, 金额文, 左侧文, 房, 账单: b });
    } else {
      const 脏 = 空置Map.get(房号) || false;
      卡片列表.push({
        房号, 分类: '空置', 状态标签: 脏 ? '脏房' : '空房',
        样式类: 脏 ? '空置脏' : '空置净',
        金额文: '',
        左侧文: '', 脏
      });
    }
  }
  // 兜底：若存在不在房源表里的在租房间也一并展示
  for (const [房号, 房] of 房间Map.entries()) {
    if (已见.has(房号)) continue;
    const b = 账单Map.get(房号);
    const 交租日文 = 房.入住日 ? `每月${Number(String(房.入住日).split('-')[2])}号` : '';
    const 左侧文 = [交租日文, (房.租客姓名 || '').trim()].filter(Boolean).join(' · ');
    卡片列表.push({
      房号, 分类: '月租',
      状态标签: b ? b.状态 : '在租',
      样式类: b && b.状态 === '已核收' ? '已核收' : (b && b.状态 === '欠款' ? '欠费' : (b && b.可计算 ? '未交' : '未抄')),
      金额文: b && b.应付租金 != null ? `¥${千分位(b.应付租金)}` : '',
      左侧文,
      房, 账单: b
    });
  }
  总览待办缓存 = { 房源列表: 卡片列表, 账单Map, 日租Map, 空置Map };
  return 卡片列表;
}

function 楼层短标(层) {
  if (层 === '阁楼' || 层 === '其他') return 层;
  const n = parseInt(层);
  return isNaN(n) ? 层 : `${n}F`;
}

function 取房卡金额数(c) {
  if (!c) return 0;
  if (c.样式类 === '欠费') return Number(c.账单?.欠款) || 0;
  if (c.样式类 === '未交') return Number(c.账单?.可计算 ? c.账单?.应付租金 : c.账单?.结转) || 0;
  if (c.样式类 === '待发') return Number(c.账单?.应付租金) || 0;
  return 0;
}

function 取房卡日期数(c) {
  const 日串 = c?.房?.入住日 || c?.账单?.交租日期 || '';
  const d = Number(String(日串).split('-')[2]);
  return Number.isFinite(d) && d > 0 ? d : 99;
}

function 按日期排房卡(a, b) {
  return 取房卡日期数(a) - 取房卡日期数(b) || String(a.房号).localeCompare(String(b.房号), 'zh-CN', { numeric: true });
}

function 取全景副标(c) {
  if (c.样式类 === '欠费' || c.样式类 === '未交') return c.金额文 || (c.样式类 === '欠费' ? '欠款' : '未交');
  if (c.样式类 === '空置脏' || c.样式类 === '日租脏房') return '待保洁';
  if (c.样式类 === '已核收') return '在住';
  if (c.样式类 === '空置净') return '空房';
  if (c.样式类 === '自住') return '自住';
  if (c.样式类 === '日租空闲') return '日租';
  if (c.样式类 === '日租在住') return (c.日租 && c.日租.客人) ? String(c.日租.客人).trim() : '在住';
  return c.状态标签 || '—';
}

function 算总览待收汇总(卡片列表) {
  const 欠款们 = 卡片列表.filter(x => x.样式类 === '欠费').sort(按日期排房卡);
  const 未交们 = 卡片列表.filter(x => x.样式类 === '未交').sort(按日期排房卡);
  const 欠款分 = 欠款们.reduce((s, c) => s + Math.round(取房卡金额数(c) * 100), 0);
  const 未交分 = 未交们.reduce((s, c) => s + Math.round(取房卡金额数(c) * 100), 0);
  const 待补退房们 = ((typeof 全局 !== 'undefined' && 全局 && Array.isArray(全局.退房记录)) ? 全局.退房记录 : [])
    .filter(r => (Number(r.退入金额) || 0) < 0 && !r.倒补已结清)
    .sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || '')) || (Number(b.id) || 0) - (Number(a.id) || 0));
  const 退房待补分 = 待补退房们.reduce((s, r) => s + Math.abs(Math.round((Number(r.退入金额) || 0) * 100)), 0);
  const 欠款总额 = Math.round(欠款分) / 100;
  const 未交总额 = Math.round(未交分) / 100;
  const 退房待补总额 = Math.round(退房待补分) / 100;
  const 待收合计 = Math.round(欠款分 + 未交分 + 退房待补分) / 100;
  return { 欠款们, 未交们, 待补退房们, 欠款总额, 未交总额, 退房待补总额, 待收合计 };
}

function 取房卡交租日串(c, 查看月) {
  if (c && c.账单 && c.账单.交租日期) return String(c.账单.交租日期).slice(0, 10);
  if (c && c.房 && c.房.入住日 && 查看月) {
    const 号 = Number(String(c.房.入住日).split('-')[2]);
    const [y, m] = String(查看月).split('-').map(Number);
    if (号 > 0 && y > 0 && m > 0) {
      const 末日 = new Date(y, m, 0).getDate();
      return `${查看月}-${String(Math.min(号, 末日)).padStart(2, '0')}`;
    }
  }
  return '';
}

function 房卡是否已到交租日(c, 今日串, 查看月) {
  const 日串 = 取房卡交租日串(c, 查看月);
  if (!日串 || !今日串) return false;
  const 今日月 = 今日串.slice(0, 7);
  if (查看月 < 今日月) return true;
  if (查看月 > 今日月) return false;
  return 日串 <= 今日串;
}

function 渲染楼层工作台HTML(卡片列表) {
  const { 欠款们, 未交们, 待补退房们, 欠款总额, 未交总额, 退房待补总额, 待收合计 } = 算总览待收汇总(卡片列表);
  const 待发们 = 卡片列表.filter(x => x.样式类 === '待发').sort(按日期排房卡);
  const 空房们 = 卡片列表.filter(x => x.分类 === '空置');
  const 脏房们 = 卡片列表.filter(x => x.样式类 === '空置脏' || x.样式类 === '日租脏房');
  const 月租们 = 卡片列表.filter(x => x.分类 === '月租');
  const 日租们 = 卡片列表.filter(x => x.分类 === '日租');

  const 组 = {};
  for (const c of 卡片列表) {
    const 层 = 房号归层(c.房号);
    (组[层] = 组[层] || []).push(c);
  }
  // 阁楼置顶，其余按 2F -> 10F 升序排列
  const 全景层序 = 层 => 层 === '阁楼' ? 0 : 房号层序(层);
  const 排序层 = Object.entries(组).sort((a, b) => 全景层序(a[0]) - 全景层序(b[0]));

  const 命中筛选 = c => {
    if (总览筛选集.size === 0) return true;
    if (总览筛选集.has('欠款') && c.样式类 === '欠费') return true;
    if (总览筛选集.has('未交') && c.样式类 === '未交') return true;
    if (总览筛选集.has('空房') && c.分类 === '空置') return true;
    if (总览筛选集.has('脏房') && (c.样式类 === '空置脏' || c.样式类 === '日租脏房')) return true;
    if (总览筛选集.has('月租') && c.分类 === '月租') return true;
    if (总览筛选集.has('日租') && c.分类 === '日租') return true;
    return false;
  };

  const 简左 = c => {
    const 房 = c.房;
    const 日 = 房 && 房.入住日 ? `${Number(String(房.入住日).split('-')[2])}号` : '';
    return 日 || '—';
  };

  const 渲染发送状态 = c => {
    const b = c.账单;
    if (!b || !b.可计算) return '<span class="待办未抄">未抄表</span>';
    const 房 = 转义(c.房号);
    const 日 = 转义(b.交租日期 || '');
    if (b.待发送) {
      return `<button type="button" class="待办钮 待发送钮" data-room="${房}" data-date="${日}" onclick="event.stopPropagation();发送跳转(this.dataset.room,this.dataset.date)">发送</button>`;
    }
    return `<button type="button" class="待办钮 已发送钮" data-room="${房}" data-date="${日}" onclick="event.stopPropagation();发送跳转(this.dataset.room,this.dataset.date)" title="点击查看租客账单">已发送 ✓</button>`;
  };

  const 包装待办折叠组 = (折叠键, 点色类, 标题, 右侧统计, 行列表HTML) => {
    const 收 = 组已折叠(折叠键);
    return `
      <div class="待办组">
        <div class="待办组头 可折${收 ? ' 已收起' : ''}" data-fold-head="${折叠键}" onclick="切换总览折叠('${折叠键}')">
          <span class="待办组名"><i class="${点色类}"></i>${标题}</span>
          <span class="待办组数">${右侧统计}</span>
        </div>
        <div class="待办组体${收 ? ' 已折叠' : ''}" data-fold-body="${折叠键}">${行列表HTML}</div>
      </div>`;
  };

  const 渲染待处理组 = (折叠键, 标题, 点色类, 列表, 总额) => {
    if (!列表.length) return '';
    const 行HTML = 列表.map(c => {
      const 额 = 取房卡金额数(c);
      const 是欠款 = c.样式类 === '欠费';
      const 欠押额 = Math.round((Number(c.房 && c.房.待补押金) || 0) + (Number(c.房 && c.房.待补房卡押金) || 0));
      return `<div class="待办行" data-room="${转义(c.房号)}" onclick="点工作台房间(this.dataset.room)" onmouseenter="高亮全景房(this.dataset.room)" onmouseleave="高亮全景房('')">
        <b class="待办房">${转义(c.房号)}</b>
        <span class="待办副">${转义(简左(c))}${欠押额 > 0 ? ` <em style="font-style:normal;color:var(--warn-text,#b45309);font-weight:600">· 欠押金 ¥${千分位(欠押额)}</em>` : ''}</span>
        <span class="待办钱 ${是欠款 ? '红' : ''}">${额 > 0 ? '¥' + 千分位(额) : ''}${欠押额 > 0 && 额 <= 0 ? `<small style="color:var(--warn-text,#b45309)">押¥${千分位(欠押额)}</small>` : ''}</span>
        ${渲染发送状态(c)}
      </div>`;
    }).join('');
    return 包装待办折叠组(折叠键, 点色类, 标题, `${列表.length} 间${总额 > 0 ? ` · ¥${千分位(总额)}` : ''}`, 行HTML);
  };

  const 待收间数 = 欠款们.length + 未交们.length + 待补退房们.length;
  const 欠款比 = 待收合计 > 0 ? Math.round((欠款总额 / 待收合计) * 100) : 0;
  const 未交比 = 待收合计 > 0 ? Math.round((未交总额 / 待收合计) * 100) : 0;
  const 倒补比 = 待收合计 > 0 ? Math.max(0, 100 - 欠款比 - 未交比) : 0;

  // 仅欠押金（房租已核收、不在欠款/未交里，但仍有押金未结清）也在待处理清单标注，不遗漏
  const 仅欠押们 = 卡片列表.filter(c => {
    const f = c.房;
    if (!f) return false;
    const 待 = (Number(f.待补押金) || 0) + (Number(f.待补房卡押金) || 0);
    if (!(待 > 0)) return false;
    if (欠款们.some(x => x.房号 === c.房号) || 未交们.some(x => x.房号 === c.房号)) return false;
    return true;
  });
  // 1. 日租待办：包含日租到期（超期/今日到期/钟点房）与日租退房脏房待保洁（剔除月租空置脏房）
  const 日租待办们 = 卡片列表
    .filter(c => {
      if (c.分类 !== '日租') return false;
      if (c.样式类 === '日租脏房') return true;
      const dr = c.日租;
      return Boolean(dr && dr.状态 === '在住' && (dr.已超期 || dr.今日到期 || dr.房型 === '钟点'));
    })
    .sort((a, b) => {
      const 权重 = c => {
        if (c.样式类 === '日租脏房') return 2;
        const d = c.日租;
        if (d.已超期 || (d.房型 === '钟点' && d.剩余分钟 != null && d.剩余分钟 <= 0)) return 0;
        return 1;
      };
      return 权重(a) - 权重(b) || String(a.房号).localeCompare(String(b.房号), 'zh-CN', { numeric: true });
    });
  const 渲染日租待办组 = () => {
    if (!日租待办们.length) return '';
    const 行HTML = 日租待办们.map(c => {
      if (c.样式类 === '日租脏房') {
        const 退时 = (c.日租 && c.日租.退房时间 && typeof 时刻 === 'function') ? 时刻(c.日租.退房时间) : '';
        const 副文 = 退时 ? `退房 · ${退时}` : '日租退房 · 待搞卫生';
        return `<div class="待办行" data-room="${转义(c.房号)}" onclick="点工作台房间(this.dataset.room)" onmouseenter="高亮全景房(this.dataset.room)" onmouseleave="高亮全景房('')">
          <b class="待办房">${转义(c.房号)}</b>
          <span class="待办副">${转义(副文)}</span>
          <span class="待办未抄" style="color:var(--warn-text,#b45309)">待保洁</span>
          <button type="button" class="待办钮 已发送钮" data-room="${转义(c.房号)}" onclick="event.stopPropagation();完成待办保洁(this.dataset.room,'日租')" title="卫生搞完后点击恢复为净房">设为净房</button>
        </div>`;
      }
      const dr = c.日租;
      const 钟点 = dr.房型 === '钟点';
      const 副文 = 钟点
        ? `钟点 ${dr.时长小时 || 3}h`
        : (dr.已超期 && dr.到期日 ? `${短日期(dr.到期日)} 到期` : `住 ${dr.天数 || 1} 天`);
      let 态HTML = `<span class="待办钱" style="color:var(--warn-text,#b45309)">今天到期</span>`;
      if (dr.已超期) {
        态HTML = '<span class="待办钱 红">已超期</span>';
      } else if (钟点) {
        if (dr.剩余分钟 != null && dr.剩余分钟 <= 0) {
          态HTML = '<span class="待办钱 红">已到点</span>';
        } else {
          const 到点 = typeof 时刻到点 === 'function' ? 时刻到点(dr.预计退房) : '';
          态HTML = `<span class="待办钱" style="color:var(--warn-text,#b45309)">${转义(到点 || '待退')} 到点</span>`;
        }
      }
      return `<div class="待办行" data-room="${转义(c.房号)}" onclick="点工作台房间(this.dataset.room)" onmouseenter="高亮全景房(this.dataset.room)" onmouseleave="高亮全景房('')">
        <b class="待办房">${转义(c.房号)}</b>
        <span class="待办副">${转义(副文)}</span>
        ${态HTML}
        <button type="button" class="待办钮 待发送钮" data-room="${转义(c.房号)}" onclick="event.stopPropagation();房间退房(this.dataset.room)" title="直接办理退房转待保洁（如需续住请点此行）">退房</button>
      </div>`;
    }).join('');
    return 包装待办折叠组('待办_日租', '紫', '日租待办', `${日租待办们.length} 间`, 行HTML);
  };

  // 判断月租房本月交租日是否已到（今天 5 号则 1~5 号为已到）
  const 今日串 = typeof 今天 === 'function' ? 今天() : '';
  const 当前查看月 = (typeof 全局 !== 'undefined' && 全局 && 全局.settings && 全局.settings.当前月份) || 今日串.slice(0, 7);
  const 是否已到交租日 = c => 房卡是否已到交租日(c, 今日串, 当前查看月);

  // 2. 未发送：到了本月交租日但还没抄表或还没发送的账单（不含下方「欠款」里的旧欠款房）
  const 未发送们 = 月租们
    .filter(c => {
      const b = c.账单;
      return Boolean(b && b.状态 !== '已核收' && b.状态 !== '欠款' && 是否已到交租日(c) && (!b.可计算 || b.待发送));
    })
    .sort(按日期排房卡);
  const 未发送房号集 = new Set(未发送们.map(c => c.房号));
  const 渲染未发送组 = () => {
    if (!未发送们.length) return '';
    const 总额 = 未发送们.reduce((s, c) => s + (c.账单 && c.账单.可计算 ? (Number(c.账单.应付租金) || 0) : 0), 0);
    const 行HTML = 未发送们.map(c => {
      const b = c.账单 || {};
      const 额 = b.可计算 ? (Number(b.应付租金) || 0) : 0;
      const 欠押额 = Math.round((Number(c.房 && c.房.待补押金) || 0) + (Number(c.房 && c.房.待补房卡押金) || 0));
      const 钮HTML = !b.可计算
        ? `<button type="button" class="待办钮 待抄表钮" data-room="${转义(c.房号)}" onclick="event.stopPropagation();跳去抄表(this.dataset.room)" title="点击去录入本月水电读数">未抄表</button>`
        : `<button type="button" class="待办钮 待发送钮" data-room="${转义(c.房号)}" data-date="${转义(b.交租日期 || '')}" onclick="event.stopPropagation();发送跳转(this.dataset.room,this.dataset.date)" title="点击去发送账单">发送</button>`;
      return `<div class="待办行" data-room="${转义(c.房号)}" onclick="点工作台房间(this.dataset.room)" onmouseenter="高亮全景房(this.dataset.room)" onmouseleave="高亮全景房('')">
        <b class="待办房">${转义(c.房号)}</b>
        <span class="待办副">${转义(简左(c))}${欠押额 > 0 ? ` <em style="font-style:normal;color:var(--warn-text,#b45309);font-weight:600">· 欠押金 ¥${千分位(欠押额)}</em>` : ''}</span>
        <span class="待办钱">${额 > 0 ? '¥' + 千分位(额) : ''}</span>
        ${钮HTML}
      </div>`;
    }).join('');
    return 包装待办折叠组('待办_未发', '蓝', '未发送', `${未发送们.length} 间${总额 > 0 ? ` · ¥${千分位(总额)}` : ''}`, 行HTML);
  };

  // 3. 欠款：合并欠款与未交（已发单或未进未发送组）；上月欠款房如到本月交租期仍未抄表/未发单直接标红警示
  const 欠款组房们 = [...欠款们, ...未交们.filter(c => !未发送房号集.has(c.房号))].sort(按日期排房卡);
  const 渲染欠款合并组 = () => {
    const 组总笔数 = 欠款组房们.length + 待补退房们.length + 仅欠押们.length;
    if (!组总笔数) return '';
    const 押总 = 仅欠押们.reduce((s, c) => s + (Number(c.房.待补押金) || 0) + (Number(c.房.待补房卡押金) || 0), 0);
    const 组未收分 = 欠款组房们.reduce((s, c) => s + Math.round(取房卡金额数(c) * 100), 0)
      + Math.round(退房待补总额 * 100) + Math.round(押总 * 100);
    const 组总额 = Math.round(组未收分) / 100;

    const 退补行们 = 待补退房们.map(r => {
      const 应补 = Math.round(Math.abs(Number(r.退入金额) || 0) + 1e-9);
      const 已重租 = 卡片列表.some(c => c.房号 === r.房号 && c.分类 === '月租');
      return `<div class="待办行" data-room="${转义(r.房号)}" onclick="打开退房补缴弹窗(${Number(r.id)})" onmouseenter="高亮全景房(this.dataset.room)" onmouseleave="高亮全景房('')">
        <b class="待办房">${转义(r.房号)}</b>
        <span class="待办副">${转义(r.日期 || '')} 退房${已重租 ? ' (已重租)' : ''}</span>
        <span class="待办钱 红">¥${千分位(应补)}</span>
        <button type="button" class="待办钮 待发送钮" onclick="event.stopPropagation();打开退房补缴弹窗(${Number(r.id)})">退房补缴</button>
      </div>`;
    }).join('');

    const 房行们 = 欠款组房们.map(c => {
      const b = c.账单 || {};
      const 额 = 取房卡金额数(c);
      const 是欠款 = c.样式类 === '欠费';
      const 欠押额 = Math.round((Number(c.房 && c.房.待补押金) || 0) + (Number(c.房 && c.房.待补房卡押金) || 0));
      const 欠款到期未办 = 是欠款 && 是否已到交租日(c) && (!b.可计算 || b.待发送);
      let 右签HTML = '';
      if (欠款到期未办) {
        右签HTML = !b.可计算
          ? `<button type="button" class="待办钮 标红警钮" data-room="${转义(c.房号)}" onclick="event.stopPropagation();跳去抄表(this.dataset.room)" title="该欠款房已到本月交租期但未抄水电表，点此去抄表">未抄表</button>`
          : `<button type="button" class="待办钮 标红警钮" data-room="${转义(c.房号)}" data-date="${转义(b.交租日期 || '')}" onclick="event.stopPropagation();发送跳转(this.dataset.room,this.dataset.date)" title="该欠款房已到本月交租期但未发送账单，点此去发送">未发送</button>`;
      } else if ((Number(b.转下月) || 0) > 0) {
        右签HTML = '<span class="待办态签 滚存">已滚存</span>';
      } else if (c.样式类 === '未交' || b.状态 === '未交') {
        右签HTML = '<span class="待办态签 未交">未交</span>';
      } else {
        右签HTML = '<span class="待办态签 欠款">欠款</span>';
      }
      const 到期提醒 = 欠款到期未办 ? ` · 已到期${!b.可计算 ? '未抄表' : '未发单'}` : '';
      return `<div class="待办行${欠款到期未办 ? ' 逾期标红' : ''}" data-room="${转义(c.房号)}" onclick="点工作台房间(this.dataset.room)" onmouseenter="高亮全景房(this.dataset.room)" onmouseleave="高亮全景房('')">
        <b class="待办房">${转义(c.房号)}</b>
        <span class="待办副">${转义(简左(c))}${到期提醒}${欠押额 > 0 ? ` <em style="font-style:normal;color:var(--warn-text,#b45309);font-weight:600">· 欠押金 ¥${千分位(欠押额)}</em>` : ''}</span>
        <span class="待办钱 ${是欠款 ? '红' : ''}">${额 > 0 ? '¥' + 千分位(额) : ''}${欠押额 > 0 && 额 <= 0 ? `<small style="color:var(--warn-text,#b45309)">押¥${千分位(欠押额)}</small>` : ''}</span>
        ${右签HTML}
      </div>`;
    }).join('');

    const 仅押行们 = 仅欠押们.map(c => {
      const 待 = Math.round((Number(c.房.待补押金) || 0) + (Number(c.房.待补房卡押金) || 0));
      return `<div class="待办行" data-room="${转义(c.房号)}" onclick="点工作台房间(this.dataset.room)" onmouseenter="高亮全景房(this.dataset.room)" onmouseleave="高亮全景房('')">
        <b class="待办房">${转义(c.房号)}</b>
        <span class="待办副">${转义(简左(c))} · 押金未结清</span>
        <span class="待办钱" style="color:var(--warn-text,#b45309)">¥${千分位(待)}</span>
        <span class="待办态签 欠押">欠押金</span>
      </div>`;
    }).join('');

    return 包装待办折叠组('待办_欠款', '红', '欠款', `${组总笔数} 项${组总额 > 0 ? ` · ¥${千分位(组总额)}` : ''}`, 退补行们 + 房行们 + 仅押行们);
  };

  // 4. 月租清洁：空置月租脏房待搞卫生（放在欠款下方）
  const 月租脏房们 = 卡片列表
    .filter(c => c.分类 === '空置' && c.样式类 === '空置脏')
    .sort((a, b) => String(a.房号).localeCompare(String(b.房号), 'zh-CN', { numeric: true }));
  const 渲染月租清洁组 = () => {
    if (!月租脏房们.length) return '';
    const 行HTML = 月租脏房们.map(c => `<div class="待办行" data-room="${转义(c.房号)}" onclick="点工作台房间(this.dataset.room)" onmouseenter="高亮全景房(this.dataset.room)" onmouseleave="高亮全景房('')">
      <b class="待办房">${转义(c.房号)}</b>
      <span class="待办副">脏房</span>
      <span class="待办钱"></span>
      <button type="button" class="待办钮 已发送钮" data-room="${转义(c.房号)}" onclick="event.stopPropagation();完成待办保洁(this.dataset.room,'空置')" title="卫生搞完后点击恢复为空置净房">设为净房</button>
    </div>`).join('');
    return 包装待办折叠组('待办_月清', '黄', '月租清洁', `${月租脏房们.length} 间`, 行HTML);
  };

  const 待处理头标 = [
    待收间数 > 0 ? `${待收间数} 待收` : '',
    未发送们.length > 0 ? `${未发送们.length} 未发` : '',
    日租待办们.length > 0 ? `${日租待办们.length} 日租` : '',
    月租脏房们.length > 0 ? `${月租脏房们.length} 清洁` : '',
  ].filter(Boolean).join(' · ') || '0 项待办';

  const 待处理内容 =
    渲染日租待办组() +
    渲染未发送组() +
    渲染欠款合并组() +
    渲染月租清洁组();

  return `
    <div class="总览全景双栏">
      <div class="卡片 全景卡">
        <div class="全景卡头">
          <h3>实时房态</h3>
          ${总览筛选集.size === 0 ? '' : `<span><button type="button" class="淡操作链" onclick="切换总览筛选('全部')">清除筛选</button></span>`}
        </div>
        <div class="总览指标六格">
          <button type="button" class="指标小卡 红${总览筛选集.has('欠款') ? ' 选中' : ''}" onclick="切换总览筛选('欠款')">
            <div class="指标主"><b class="红"><span class="币">¥</span>${千分位(欠款总额)}</b><span>${欠款们.length}间</span></div>
            <div class="指标标"><i class="红"></i>欠款</div>
          </button>
          <button type="button" class="指标小卡 浅红${总览筛选集.has('未交') ? ' 选中' : ''}" onclick="切换总览筛选('未交')">
            <div class="指标主"><b><span class="币">¥</span>${千分位(未交总额)}</b><span>${未交们.length}间</span></div>
            <div class="指标标"><i class="浅红"></i>未交</div>
          </button>
          <button type="button" class="指标小卡 灰${总览筛选集.has('空房') ? ' 选中' : ''}" onclick="切换总览筛选('空房')">
            <div class="指标主"><b>${空房们.length}</b><span>间</span></div>
            <div class="指标标"><i class="灰"></i>空房</div>
          </button>
          <button type="button" class="指标小卡 黄${总览筛选集.has('脏房') ? ' 选中' : ''}" onclick="切换总览筛选('脏房')">
            <div class="指标主"><b>${脏房们.length}</b><span>间</span></div>
            <div class="指标标"><i class="黄"></i>待保洁</div>
          </button>
          <button type="button" class="指标小卡 绿${总览筛选集.has('月租') ? ' 选中' : ''}" onclick="切换总览筛选('月租')">
            <div class="指标主"><b>${月租们.length}</b><span>间</span></div>
            <div class="指标标"><i class="绿"></i>月租</div>
          </button>
          <button type="button" class="指标小卡 蓝${总览筛选集.has('日租') ? ' 选中' : ''}" onclick="切换总览筛选('日租')">
            <div class="指标主"><b>${日租们.length}</b><span>间</span></div>
            <div class="指标标"><i class="蓝"></i>日租</div>
          </button>
        </div>
        <div class="全景楼层表">
          ${排序层.map(([层, 房们]) => `
            <div class="全景楼层行">
              <span class="全景层标">${转义(楼层短标(层))}</span>
              <div class="全景房格行">
                ${房们.map(c => {
                  const 淡化 = !命中筛选(c);
                  const 副 = 取全景副标(c);
                  return `<button type="button" class="全景房格 ${c.样式类}${淡化 ? ' 淡化' : ''}" data-room="${转义(c.房号)}" onclick="点工作台房间(this.dataset.room)" title="${转义(c.房号)} · ${转义(c.状态标签 || '空闲')}${c.金额文 ? ' ' + c.金额文 : ''}">
                    <span class="格号">${转义(c.房号)}</span>
                    <span class="格副">${转义(副)}</span>
                  </button>`;
                }).join('')}
              </div>
            </div>`).join('')}
        </div>
      </div>

      <div class="卡片 待处理卡">
        <div class="全景卡头">
          <h3>待办提醒</h3>
          <span>${待处理头标}</span>
        </div>
        <div class="待收汇总">
          <div class="待收汇总标">待收合计</div>
          <div class="待收汇总数"><span class="币">¥</span><b>${千分位(待收合计)}</b></div>
          <div class="待收比例条"><span class="段红" style="width:${欠款比}%"></span><span class="段浅红" style="width:${未交比}%"></span>${倒补比 > 0 ? `<span class="段橙" style="width:${倒补比}%"></span>` : ''}</div>
          <div class="待收比例注">
            <span><i class="红"></i>欠款 ¥${千分位(欠款总额)}</span>
            <span><i class="浅红"></i>未交 ¥${千分位(未交总额)}</span>
            ${退房待补总额 > 0 ? `<span><i class="橙"></i>退房补缴 ¥${千分位(退房待补总额)}</span>` : ''}
          </div>
        </div>
        <div class="待处理表">
          ${待处理内容 || '<div class="空" style="padding:36px 0">当前账单与房务已全部处理完毕</div>'}
        </div>
      </div>
    </div>`;
}

window.高亮全景房 = function(房号) {
  document.querySelectorAll('.全景房格.联动高亮').forEach(el => el.classList.remove('联动高亮'));
  if (!房号) return;
  const 目标 = document.querySelector(`.全景房格[data-room="${CSS.escape(房号)}"]`);
  if (目标) 目标.classList.add('联动高亮');
};

window.切换总览筛选 = function(筛选) {
  if (筛选 === '全部') {
    总览筛选集.clear();
  } else if (总览筛选集.has(筛选)) {
    总览筛选集.delete(筛选);
  } else {
    总览筛选集.add(筛选);
  }
  写状态('总览筛选集', [...总览筛选集]);
  const 区 = document.getElementById('总览工作台容器');
  if (区) 区.innerHTML = 渲染楼层工作台HTML(总览待办缓存.房源列表);
};

window.点工作台房间 = async function(房号) {
  const 项 = 总览待办缓存.房源列表.find(x => x.房号 === 房号);
  if (!项) return;
  if (项.分类 === '自住') { 提示(`${房号} 为自住房`); return; }
  if (项.分类 === '日租') { 点房间(房号); return; }
  if (项.分类 === '空置') {
    打开模态(`
      <div class="模态头">
        <h2>空置房间 · ${转义(房号)}</h2>
        <button type="button" class="btn 小" onclick="请求关闭模态()">关闭</button>
      </div>
      <p style="color:var(--次文字);margin-bottom:16px">当前状态：<b style="color:var(--文字)">${项.脏 ? '空置脏房（待清洁）' : '空置净房（可出租）'}</b></p>
      <div class="分段操作栏">
        <button type="button" class="分段钮 ${项.脏 ? '绿' : '黄'}" onclick="关闭模态();切换空置脏净('${转义(房号)}')">${项.脏 ? '标记净房' : '标记脏房'}</button>
        ${项.脏 ? '' : `<button type="button" class="分段钮 绿" onclick="打开房间模态(undefined,'${转义(房号)}')">添加租客</button>`}
      </div>`);
    return;
  }
  // 月租房：三段式详情（档案 + 本月账单与快捷操作 + 租客全面历史累计）
  const 房 = 项.房 || {};
  const b = 项.账单 || {};
  const 月份 = 全局.settings.当前月份;
  const 入住月 = 房.入住日 ? String(房.入住日).slice(0, 7) : '';
  // 纯只读汇总该租客自入住以来的全部历史账单（优先读服务端 /api/bills?全部=1 实时/快照完整口径，确保解锁月也有完整房租/水电/应付明细）
  const 历史map = new Map();
  const 全量账单 = await api(`/api/bills?全部=1&房号=${encodeURIComponent(房号)}`).catch(() => []);
  const 入账条 = (hit) => {
    if (!hit || !hit.月份 || hit.状态 === '未出租') return;
    if (入住月 && hit.月份 < 入住月) return;
    const 房租额 = (hit.房租已预缴 || hit.房租免) ? 0 : (Number(hit.房租) || 0);
    const 管理额 = (hit.管理费已预缴 || hit.管理免) ? 0 : (Number(hit.管理费) || 0);
    const 已计押 = hit.状态 === '未交' ? (Number(hit.补收押金) || 0) : (Number(hit.新收押金) || Number(hit.补收押金) || 0);
    const 实收合 = Math.round(((Number(hit.实收) || 0) + (Number(hit.补缴) || 0) + 已计押) * 100) / 100;
    const 未抄单 = !hit.可计算;
    历史map.set(hit.月份, {
      月份: hit.月份,
      房租管理: 房租额 + 管理额,
      水电: 未抄单 ? null : Math.round(((Number(hit.水费) || 0) + (Number(hit.电费) || 0)) * 100) / 100,
      应收: 未抄单 ? null : hit.应付租金,
      其它: Number(hit.房间损耗) || 0,
      实收: 实收合,
      新收押金: Number(hit.新收押金) || 0,
      当月新租: Boolean(hit.当月新租),
      欠款: Number(hit.欠款) || 0,
      状态: hit.状态
    });
  };
  for (const hit of (Array.isArray(全量账单) ? 全量账单 : [])) {
    if (hit.房号 === 房号) 入账条(hit);
  }
  for (const 快照 of (全局.月度快照 || [])) {
    if (入住月 && 快照.月份 < 入住月) continue;
    if (历史map.has(快照.月份)) continue;
    const hit = (快照.账单 || []).find(x => x.房号 === 房号);
    if (hit) 入账条({ ...hit, 月份: 快照.月份 });
  }
  if (b.月份) 入账条(b);
  const 历史列表 = [...历史map.values()].sort((a, b2) => b2.月份.localeCompare(a.月份));
  const 总月数 = 历史列表.length;
  const 已交月数 = 历史列表.filter(x => x.实收 > 0 || x.状态 === '已核收').length;
  const 累计实收 = 历史列表.reduce((s, x) => s + (Number(x.实收) || 0), 0);
  const 累计水电 = 历史列表.reduce((s, x) => s + (Number(x.水电) || 0), 0);
  const 累计房租 = 历史列表.reduce((s, x) => s + (Number(x.房租管理) || 0), 0);

  const 未抄 = !b.可计算;
  const 有结转 = (b.结转 || 0) > 0;
  const 押金未付 = Math.max(0, Number(b.押金未付) || 0);
  const 早补押金 = Math.max(0, Number(b.早补押金) || 0);
  const 早补结转 = Math.min(Number(b.结转) || 0, Number(b.早补结转) || 0);
  const 结转剩余 = Math.max(0, (Number(b.结转) || 0) - 早补结转);
  const 可操作 = b.可计算 || 有结转;
  const 可追缴 = !月份锁定(月份);
  const 水价 = (房.水费单价 !== '' && 房.水费单价 != null) ? 房.水费单价 : 全局.settings.水价;
  const 电价 = (房.电费单价 !== '' && 房.电费单价 != null) ? 房.电费单价 : 全局.settings.电价;
  const 交租号 = 房.入住日 ? `每月 ${Number(String(房.入住日).split('-')[2])} 号交租` : '';

  const 房租实额 = b.房租免 ? 0 : (Number(b.房租) || 0);
  const 管理实额 = b.管理免 ? 0 : (Number(b.管理费) || 0);
  const 房租管理合计 = 房租实额 + 管理实额;
  const 水费额 = 未抄 ? 0 : (Number(b.水费) || 0);
  const 电费额 = 未抄 ? 0 : (Number(b.电费) || 0);
  const 水电合计 = 水费额 + 电费额;
  const 新押额 = Math.max(0, Number(b.新收押金) || 0);
  const 构成总额 = 房租管理合计 + 水电合计 + 新押额;
  const 房租比 = 构成总额 > 0 ? Math.round((房租管理合计 / 构成总额) * 100) : 100;
  const 水电比 = 构成总额 > 0 ? Math.round((水电合计 / 构成总额) * 100) : 0;
  const 押金比 = 构成总额 > 0 ? Math.max(0, 100 - 房租比 - 水电比) : 0;

  const 实收额 = Number(b.实收) || 0;
  const 补缴额 = Number(b.补缴) || 0;
  const 已计押金 = b.状态 === '未交' ? (Number(b.补收押金) || 0) : (Number(b.新收押金) || Number(b.补收押金) || 0);
  const 可划实收 = Math.round((实收额 + 补缴额) * 100) / 100;
  const 实收总 = Math.round((实收额 + 补缴额 + 已计押金) * 100) / 100;
  const 应付额 = 未抄
    ? ((结转剩余 + 押金未付) > 0 ? Math.round((结转剩余 + 押金未付) * 100) / 100 : null)
    : Math.round((Math.max(0, (Number(b.应付租金) || 0) - 早补押金) + 结转剩余 + 押金未付) * 100) / 100;
  const 欠款额 = b.状态 === '已核收' ? 0 : (Number(b.欠款) > 0 ? Number(b.欠款) : (未抄 ? Math.max(0, (Number(b.结转) || 0) - 补缴额) : Math.max(0, (Number(b.应付租金) || 0) - 实收总)));
  const 待收合计 = Math.round((欠款额 + 押金未付) * 100) / 100;
  const 押金未付明 = b.押金未付说明 || [Number(房.待补押金) > 0 ? `房屋押金 ¥${数字(房.待补押金)}` : '', Number(房.待补房卡押金) > 0 ? `房卡押金 ¥${数字(房.待补房卡押金)}` : ''].filter(Boolean).join(' + ');

  const 档案格 = (键, 值Html, 无值 = false) =>
    `<div class="总详档项"><span class="k">${键}</span><span class="v${无值 ? ' 淡' : ''}">${值Html}</span></div>`;

  打开模态(`
    <div class="总详盒">
      <div class="总详头">
        <div class="总详头左">
          <h2>房间详情 <span class="房号淡">${转义(房号)}</span></h2>
          ${b.当月新租 ? 状态徽章('新租') : ''}
          ${状态徽章(b.状态 || '未交')}
        </div>
        <button type="button" class="btn 小" onclick="请求关闭模态()">关闭</button>
      </div>

      <div class="总详档案">
        ${档案格('租客姓名', 房.租客姓名 ? 转义(房.租客姓名) : '暂无', !房.租客姓名)}
        ${档案格('联系电话', 房.电话 ? `<a href="tel:${转义(房.电话)}" style="color:inherit;text-decoration:none">${转义(房.电话)}</a>` : '暂无', !房.电话)}
        ${档案格('入住日期', 房.入住日 ? `${转义(房.入住日)}${交租号 ? `<small>${交租号}</small>` : ''}` : '暂无', !房.入住日)}
        ${档案格('月租 / 管理费', `¥${数字(房.月租金)} <small>/</small> ¥${数字(房.管理费)}`)}
        ${档案格('押金 / 房卡押金', `¥${数字(房.押金)} <small>/</small> ¥${数字(房.房卡押金)}${押金未付 > 0 ? `<small style="color:var(--红);margin-left:6px">未结清 ¥${数字(押金未付)}</small>` : ''}`)}
        ${档案格('水电单价', `水 ¥${水价} <small>·</small> 电 ¥${电价}`)}
      </div>

      <div class="总详节头">
        <span class="条"></span><h3>本月账单</h3><span class="副">${月份}</span>
        ${b.待发送 ? `<button type="button" class="btn 成功 小" style="margin-left:auto" onclick="关闭模态();发送跳转('${转义(房号)}','${转义(b.交租日期 || '')}')">去发送账单</button>` : ''}
      </div>

      <div class="总详账单卡">
        <div class="总详账顶">
          <div>
            <div class="总详账标">${未抄 ? (有结转 && 押金未付 > 0 ? '结转 + 押金未结清' : (有结转 ? '上月结转' : (押金未付 > 0 ? '押金未结清' : '本月应付'))) : '本月应付'}</div>
            <div class="总详应付数">${应付额 != null ? `<em>¥</em>${数字(应付额)}` : '<span style="font-size:20px;color:var(--ink-3)">未抄表</span>'}</div>
          </div>
          ${待收合计 > 0
            ? `<div class="总详右卡 红"><div class="小标">${欠款额 > 0 && 押金未付 > 0 ? `欠 ¥${数字(欠款额)} + 押金 ¥${数字(押金未付)}` : (欠款额 > 0 ? (b.状态 === '欠款' ? '当前欠款' : '未收欠款') : '押金未结清')}</div><div class="大数">¥${数字(待收合计)}</div></div>`
            : (b.状态 === '已核收' ? `<div class="总详右卡 绿"><div class="小标">本月状态</div><div class="大数">${b.全免 ? '已预缴' : '已结清'}</div></div>` : '')}
        </div>

        <div class="总详构成条">
          <span class="段黄" style="width:${房租比}%"></span>
          <span class="段绿" style="width:${水电比}%"></span>
          ${押金比 > 0 ? `<span style="width:${押金比}%;background:var(--daily-text, #6B4FA2)"></span>` : ''}
        </div>
        <div class="总详图例">
          <span><i class="黄"></i>房租 + 管理费 ¥${数字(房租管理合计)}</span>
          <span><i class="绿"></i>水电费 ${未抄 ? '未抄表' : '¥' + 精金额(水电合计)}</span>
          ${新押额 > 0 ? `<span><i style="background:var(--daily-text, #6B4FA2)"></i>新收押金 ¥${数字(新押额)}</span>` : ''}
          ${有结转 ? `<span><i class="红"></i>上月结转 ¥${数字(b.结转)}</span>` : ''}
          ${押金未付 > 0 ? `<span><i class="红"></i>押金未结清 ¥${数字(押金未付)}${押金未付明 ? `（${转义(押金未付明)}）` : ''}</span>` : ''}
        </div>

        <div class="总详账四格">
          <div class="总详小盒">
            <div class="标">房租 + 管理费</div>
            <div class="值">${b.房租免 ? '<span class="已预缴">已预缴</span>' : '¥' + 数字(b.房租)} <small>+</small> ${b.管理免 ? '<span class="已预缴">已预缴</span>' : '¥' + 数字(b.管理费)}</div>
          </div>
          <div class="总详小盒">
            <div class="标">水电费</div>
            <div class="值">${未抄 ? '<span style="color:var(--ink-3);font-weight:400">未抄表</span>' : `水 ¥${精金额(b.水费)} <small>+</small> 电 ¥${精金额(b.电费)}`}</div>
          </div>
          <div class="总详小盒">
            <div class="标">本月应付</div>
            <div class="值">${应付额 != null ? `¥${数字(应付额)}${未抄 ? `<small>（${[结转剩余 > 0 ? `结转 ¥${数字(结转剩余)}` : '', 押金未付 > 0 ? `押金 ¥${数字(押金未付)}` : ''].filter(Boolean).join(' + ')}）</small>` : ''}` : '<span style="color:var(--ink-3);font-weight:400">未抄表</span>'}</div>
          </div>
          <div class="总详小盒">
            <div class="标">实收</div>
            <div class="值">¥${数字(实收总)}${补缴额 > 0 ? `<small>（含追缴 ¥${数字(补缴额)}）</small>` : ''}</div>
          </div>
        </div>

        ${可追缴 || b.可计算 ? `
        <div class="总详处理行">
          <div class="分段操作栏">
            ${可追缴 ? `<button type="button" class="分段钮 绿" onclick="追缴('${转义(房号)}',true)">追缴</button>` : ''}
            ${b.可计算 ? `<button type="button" class="分段钮 黄" onclick="欠费滚存('${转义(房号)}',true)">欠费滚存</button>` : ''}
            ${可操作 ? `<button type="button" class="分段钮" onclick="核收('${转义(房号)}',true)">核收</button>` : ''}
            ${可操作 ? `<button type="button" class="分段钮 红" onclick="平账('${转义(房号)}',true)">平账</button>` : ''}
          </div>
        </div>` : ''}
        ${(Number(b.补收押金) > 0 || ((Number(房.待补押金) || 0) + (Number(房.待补房卡押金) || 0) > 0 && 可划实收 > 0)) ? `
        <div class="总详处理行" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:8px;border-top:1px dashed var(--border)">
          ${Number(b.补收押金) > 0
            ? `<span style="font-size:12.5px;color:var(--ink-2)">本月已划入「新收押金」<b>¥${数字(b.补收押金)}</b>（输错可撤销退回实收并重划）</span>
               <button type="button" class="btn 次 小" onclick="撤销划转押金('${转义(房号)}','${转义(月份)}')">撤销划入押金</button>`
            : `<span style="font-size:12.5px;color:var(--ink-2)">尚待补押金 <b>¥${数字((Number(房.待补押金) || 0) + (Number(房.待补房卡押金) || 0))}</b>（本月可划 ¥${数字(可划实收)}）</span>
               <button type="button" class="btn 次 小" onclick="打开划转押金弹窗('${转义(房号)}',${Number(房.待补押金) || 0},${Number(房.待补房卡押金) || 0},'将从 ${转义(月份)} 实收（可划 ¥${数字(可划实收)}）中划出押金/房卡记入本月「新收押金」列，总实收不变：','${转义(月份)}')">划入押金</button>`}
        </div>` : ''}
      </div>

      <div class="总详节头" style="margin-top:18px">
        <span class="条"></span><h3>租客历史累计</h3><span class="副">${入住月 ? 入住月 + ' 至今' : '全部记录'} · 共 ${总月数} 期</span>
      </div>

      <div class="总详四卡">
        <div class="总详计卡"><div class="标">已交 / 结清月数</div><div class="数">${已交月数}<small> / ${总月数} 个月</small></div></div>
        <div class="总详计卡"><div class="标">累计实收</div><div class="数 绿">¥${数字(累计实收)}</div></div>
        <div class="总详计卡"><div class="标">累计房租 + 管理费</div><div class="数">¥${数字(累计房租)}</div></div>
        <div class="总详计卡"><div class="标">累计水电费</div><div class="数">¥${精金额(累计水电)}</div></div>
      </div>

      ${历史列表.length ? `<div class="表格容器" style="max-height:220px;overflow-y:auto"><table class="斑马 居中表">
        <tr><th>月份</th><th>房租/管理费</th><th>水电</th><th>应付</th><th>其它</th><th>实收</th><th>状态</th></tr>
        ${历史列表.map(h => `<tr>
          <td>${h.月份}</td>
          <td>${h.房租管理 != null ? '¥' + 数字(h.房租管理) : '—'}</td>
          <td>${h.水电 != null ? '¥' + 精金额(h.水电) : '—'}</td>
          <td>${h.应收 != null ? `¥${数字(h.应收)}${h.新收押金 > 0 ? `<small style="color:var(--次文字);margin-left:4px">(含押¥${数字(h.新收押金)})</small>` : ''}` : '—'}</td>
          <td>${h.其它 ? '¥' + 数字(h.其它) : '¥0'}</td>
          <td>¥${数字(h.实收)}</td>
          <td>${h.当月新租 ? `${状态徽章('新租')} ` : ''}${h.状态 === '欠款' && h.欠款 > 0 ? `<span class="徽章 欠款">欠 ¥${数字(h.欠款)}</span>` : 状态徽章(h.状态)}</td>
        </tr>`).join('')}
      </table></div>` : '<p class="空" style="padding:10px 0">暂无历史账单记录</p>'}
    </div>`);
};

window.跳转去房间档案 = function() {
  if (typeof window.导航到 === 'function') { window.导航到('房间'); return; }
  const btn = document.querySelector('.导航 button[data-page="房间"]');
  if (btn) btn.click();
};

window.总览跳页 = function(页, 月份) {
  if (typeof window.导航到 === 'function') {
    window.导航到(页, () => {
      if (页 === '月度账单' && 月份 && typeof 汇总月份 !== 'undefined') 汇总月份 = 月份;
    });
    return;
  }
  if (页 === '月度账单' && 月份 && typeof 汇总月份 !== 'undefined') {
    汇总月份 = 月份;
  }
  const btn = document.querySelector(`.侧边栏 button[data-page="${页}"]`);
  if (btn) btn.click();
};

window.总览跳月租实收 = function() {
  if (typeof window.导航到 === 'function') {
    window.导航到('月租', () => {
      if (typeof 账单状态筛选 !== 'undefined') {
        账单状态筛选 = '实收';
        if (typeof 写状态 === 'function') 写状态('账单状态筛选', '实收');
      }
    });
    return;
  }
  if (typeof 账单状态筛选 !== 'undefined') 账单状态筛选 = '实收';
  总览跳页('月租');
};

window.总览跳汇总明细 = function(类型, 月份) {
  const 预设 = () => {
    if (月份 && typeof 汇总月份 !== 'undefined') 汇总月份 = 月份;
    if (typeof 汇总类型 !== 'undefined') 汇总类型 = 类型;
    if (类型 === '日租') {
      if (typeof 日租搜索日 !== 'undefined') 日租搜索日 = '';
      if (typeof 日租姓名筛选 !== 'undefined') 日租姓名筛选 = '';
      if (typeof 日租房号筛选 !== 'undefined') 日租房号筛选 = '';
      if (typeof 日租视图 !== 'undefined') 日租视图 = '图表';
    } else if (类型 === '支出') {
      if (typeof 支出视图 !== 'undefined') 支出视图 = '图表';
    }
    if (typeof 保存汇总状态 === 'function') 保存汇总状态();
  };
  if (typeof window.导航到 === 'function') {
    window.导航到('月度账单', 预设);
    return;
  }
  预设();
  总览跳页('月度账单', 月份);
};

window.跳去抄表 = function(房号) {
  const 预设 = () => {
    if (typeof 抄表房号筛选 !== 'undefined') {
      抄表房号筛选 = 房号 || '';
      if (typeof 写状态 === 'function') 写状态('抄表房号筛选', 抄表房号筛选);
    }
  };
  if (typeof window.导航到 === 'function') {
    window.导航到('抄表', 预设);
    return;
  }
  预设();
  总览跳页('抄表');
};

window.完成待办保洁 = async function(房号, 分类) {
  if (分类 === '日租') {
    if (typeof window.确认清洁 === 'function') await window.确认清洁(房号);
    return;
  }
  if (!(await 询问确认('确认已搞好卫生？', `${转义(房号)} 将标记为「空置净房」（可正常出租）。`))) return;
  await window.切换空置脏净(房号);
};

async function 渲染总览(容器, ctx) {
  const 月份 = 全局.settings.当前月份;
  const reqOpt = ctx && ctx.signal ? { signal: ctx.signal } : undefined;
  const 可复用全局 = Boolean(
    ctx && ctx.复用刚拉取全局 &&
    全局 && Array.isArray(全局.房源) &&
    typeof window !== 'undefined' && window._全局同步时刻 &&
    (Date.now() - window._全局同步时刻) < 5000
  );
  const [s, 账单列表, 日租态, 历史汇总, dAll] = await Promise.all([
    api(`/api/summary?month=${月份}`, reqOpt),
    api(`/api/bills?month=${月份}`, reqOpt),
    api('/api/roomstatus', reqOpt).catch(e => { if (e && e.name === 'AbortError') throw e; return null; }),
    api('/api/history', reqOpt).catch(e => { if (e && e.name === 'AbortError') throw e; return []; }),
    可复用全局 ? Promise.resolve(全局) : api('/api/all', reqOpt).catch(e => { if (e && e.name === 'AbortError') throw e; return 全局; })
  ]);
  if (ctx && !ctx.有效()) return;
  if (!可复用全局 && dAll && dAll.房源) {
    全局 = dAll;
    if (typeof window !== 'undefined') window._全局同步时刻 = Date.now();
  }
  if (ctx && ctx.标记已写入) ctx.标记已写入();
  if (日租态) 房态数据 = 日租态;
  if (dAll && Array.isArray(dAll.备忘录) && typeof window.同步悬浮待办胶囊 === 'function') {
    window.同步悬浮待办胶囊(dAll.备忘录);
  }

  const 卡片列表 = 构建总览房源卡片数据(全局, 账单列表, 日租态, s);

  const 不齐条 = s.数据不齐.length ? 折叠卡片('数据不齐', `<h3 style="margin:0;font-size:var(--fs-base);color:var(--红)">数据不齐（${s.数据不齐.length} 间）</h3>`, `
    <div class="表格容器" style="margin-top:10px"><table><tr><th>房号</th><th>缺失项</th></tr>${s.数据不齐.map(x => `<tr><td><b>${转义(x.房号)}</b></td><td style="color:var(--红)">缺：${x.缺失.join('、')}</td></tr>`).join('')}</table></div>`, true) : '';

  const 到分 = v => Math.round((Number(v) || 0) * 100);
  const 分转元 = f => Math.round(f) / 100;
  const 格元 = (额, 带正 = false) => {
    const 值 = Number(额) || 0;
    const abs = 千分位(Math.abs(值));
    if (值 < 0) return `-¥${abs}`;
    return 带正 && 值 > 0 ? `+¥${abs}` : `¥${abs}`;
  };
  const 简柱值 = 额 => {
    const v = Number(额) || 0;
    const abs = Math.abs(v);
    const sign = v < 0 ? '-' : '';
    if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(1)}w`;
    if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
    return `${sign}${Math.round(abs)}`;
  };

  const 月租收分 = 到分(s.月租已收);
  const 日租收分 = 到分(s.日租已收);
  const 杂项支分 = 到分(s.支出);
  const 工资支分 = 到分(s.工资);
  const 总收入分 = 月租收分 + 日租收分;
  const 总支出分 = 杂项支分 + 工资支分;
  const 账面净分 = s.合计 != null ? 到分(s.合计) : (总收入分 - 总支出分);

  const 月租收 = 分转元(月租收分);
  const 日租收 = 分转元(日租收分);
  const 杂项支 = 分转元(杂项支分);
  const 工资支 = 分转元(工资支分);
  const 总收入 = 分转元(总收入分);
  const 总支出 = 分转元(总支出分);
  const 账面净收支 = 分转元(账面净分);

  const 支出比 = 总收入分 > 0 ? Math.min(100, Math.round(总支出分 / 总收入分 * 100)) : (总支出分 > 0 ? 100 : 0);
  const 结余比 = 账面净分 < 0 ? 0 : Math.max(0, 100 - 支出比);
  const 月租占比 = 总收入分 > 0 ? Math.round(月租收分 / 总收入分 * 100) : 0;
  const 日租占比 = 总收入分 > 0 ? Math.max(0, 100 - 月租占比) : 0;
  const 杂支占比 = 总支出分 > 0 ? Math.round(杂项支分 / 总支出分 * 100) : 0;
  const 工资占比 = 总支出分 > 0 ? Math.max(0, 100 - 杂支占比) : 0;
  const 周长 = 314.16;
  const 隙 = (结余比 > 0 && 支出比 > 0) ? 4 : 0;
  const 绿弧 = 结余比 > 0 ? Math.max(0, (结余比 / 100) * 周长 - 隙) : 0;
  const 红弧 = 支出比 > 0 ? Math.max(0, (支出比 / 100) * 周长 - 隙) : 0;
  const 红偏 = -(绿弧 + 隙);

  // 上月环比
  const 上月 = typeof 加月 === 'function' ? 加月(月份, -1) : '';
  const 历史数组 = Array.isArray(历史汇总) ? 历史汇总 : [];
  const 上月条 = 上月 ? 历史数组.find(r => r && r.月份 === 上月) : null;
  let 上月净值 = null;
  let 环比HTML = '';
  if (上月条) {
    const 上月净分 = 到分(上月条.月租总收) + 到分(上月条.日租总收) - 到分(上月条.支出原始) - 到分(上月条.工资);
    上月净值 = 分转元(上月净分);
    const 差值 = 分转元(账面净分 - 上月净分);
    const 环类 = 差值 > 0 ? '涨' : (差值 < 0 ? '跌' : '平');
    const 环箭 = 差值 > 0 ? '↑' : (差值 < 0 ? '↓' : '—');
    环比HTML = `<span class="收支环比 ${环类}" title="对比 ${转义(上月)} 本月净收支 ${格元(上月净值)}">较上月 ${环箭} ¥${千分位(Math.abs(差值))}</span>`;
  }

  // 本月收租进度（已收 + 已出待收 + 未抄表保底房租管理费；4类房间分布严格互斥求和=在租总间数）
  const 待收汇总 = 算总览待收汇总(卡片列表);
  const 月租待收分 = 到分(待收汇总.待收合计);
  const 月租待收 = 分转元(月租待收分);
  const 月租们 = 卡片列表.filter(x => x.分类 === '月租');
  const 今日串基准 = typeof 今天 === 'function' ? 今天() : '';
  let 未抄保底分 = 0;
  let 总未抄间数 = 0;
  let 已清间数 = 0, 欠未间数 = 0, 到期待发间数 = 0, 未到期未抄间数 = 0;
  for (const c of 月租们) {
    const b = c.账单 || {};
    const f = c.房 || {};
    if (!b.可计算 && b.状态 !== '已核收') {
      总未抄间数++;
      const 房租额 = b.房租已预缴 ? 0 : (b.房租 != null ? Number(b.房租) : (Number(f.月租金) || 0));
      const 管理额 = b.管理费已预缴 ? 0 : (b.管理费 != null ? Number(b.管理费) : (Number(f.管理费) || 0));
      未抄保底分 += Math.max(0, 到分(房租额)) + Math.max(0, 到分(管理额));
    }
    if (c.样式类 === '已核收') {
      已清间数++;
    } else if (c.样式类 === '欠费') {
      欠未间数++;
    } else if (房卡是否已到交租日(c, 今日串基准, 月份) && (!b.可计算 || b.待发送)) {
      到期待发间数++;
    } else if (c.样式类 === '未交' || (b.可计算 && !b.待发送)) {
      欠未间数++;
    } else {
      未到期未抄间数++;
    }
  }
  const 未抄保底 = 分转元(未抄保底分);
  const 全月预计总盘分 = 月租收分 + 月租待收分 + 未抄保底分;
  const 全月预计总盘 = 分转元(全月预计总盘分);
  const 收租进度 = 全月预计总盘分 > 0 ? Math.min(100, Math.round(月租收分 / 全月预计总盘分 * 100)) : (月租们.length > 0 && 月租待收分 === 0 ? 100 : 0);
  const 待收构成明 = [
    待收汇总.欠款总额 > 0 ? `欠款 ¥${千分位(待收汇总.欠款总额)}` : '',
    待收汇总.未交总额 > 0 ? `未交 ¥${千分位(待收汇总.未交总额)}` : '',
    待收汇总.退房待补总额 > 0 ? `退房待补 ¥${千分位(待收汇总.退房待补总额)}` : ''
  ].filter(Boolean).join(' + ') || '已无待收';

  // 收入内部拆解：月租（房租/管理、水电、押金、结转、其它）、日租（笔数/日均/在住）
  const 有效账单 = (Array.isArray(账单列表) ? 账单列表 : []).filter(b => b && b.状态 !== '未出租');
  const 已计月租房 = new Set();
  let 房管分 = 0, 水电分 = 0, 押金分 = 0, 结转分 = 0, 其它分 = 0;
  const 分摊账单行 = item => {
    if (!item) return;
    let 剩 = 到分(item.实收) + 到分(item.补缴) + 到分(item.新收押金) + 到分(item.预缴);
    if (剩 <= 0) return;
    const take押 = Math.min(剩, Math.max(0, 到分(item.新收押金)));
    押金分 += take押;
    剩 -= take押;
    const 冲分 = item.冲结转 != null
      ? Math.max(0, 到分(item.冲结转))
      : Math.min(
          Math.max(0, 到分(item.结转)),
          Math.max(0, 到分(item.补缴)) + Math.max(0, 到分(item.实收) - Math.max(0, 到分(item.应付租金) - 到分(item.新收押金)))
        );
    const take结 = Math.min(剩, 冲分);
    结转分 += take结;
    剩 -= take结;
    const take补 = Math.min(剩, Math.max(0, 到分(item.倒补实收)));
    其它分 += take补;
    剩 -= take补;
    const 房管额 = (item.房租 != null || item.管理费 != null)
      ? Math.max(0, 到分(item.房租) + 到分(item.管理费))
      : Math.max(0, 到分(item.预缴));
    const 水电额 = item.可计算 ? Math.max(0, 到分(item.水费) + 到分(item.电费)) : 0;
    const take房管 = Math.min(剩, 房管额);
    房管分 += take房管;
    剩 -= take房管;
    const take水电 = Math.min(剩, 水电额);
    水电分 += take水电;
    剩 -= take水电;
    其它分 += 剩;
  };
  for (const b of 有效账单) {
    if (b.房号) 已计月租房.add(b.房号);
    分摊账单行(b);
    if (Array.isArray(b.前任退房)) {
      for (const p of b.前任退房) 分摊账单行(p);
    }
  }
  const 五项和分 = 房管分 + 水电分 + 押金分 + 结转分 + 其它分;
  let 余差 = 月租收分 - 五项和分;
  if (余差 > 0) {
    let 独立预缴分 = 0;
    for (const p of (Array.isArray(全局.预缴记录) ? 全局.预缴记录 : [])) {
      if (p && p.月份 === 月份 && p.房号 && !已计月租房.has(p.房号)) {
        独立预缴分 += Math.max(0, 到分(p.金额));
      }
    }
    const 归房管 = Math.min(余差, 独立预缴分);
    房管分 += 归房管;
    余差 -= 归房管;
    if (余差 > 0) 押金分 += 余差;
  } else if (余差 < 0) {
    let 需扣 = -余差;
    const 扣其它 = Math.min(需扣, 其它分);
    其它分 -= 扣其它;
    需扣 -= 扣其它;
    if (需扣 > 0) {
      const 扣房管 = Math.min(需扣, 房管分);
      房管分 -= 扣房管;
      需扣 -= 扣房管;
    }
    if (需扣 > 0) {
      const 扣押金 = Math.min(需扣, 押金分);
      押金分 -= 扣押金;
      需扣 -= 扣押金;
    }
    if (需扣 > 0) {
      const 扣水电 = Math.min(需扣, 水电分);
      水电分 -= 扣水电;
      需扣 -= 扣水电;
    }
    if (需扣 > 0) 结转分 = Math.max(0, 结转分 - 需扣);
  }
  const 房管实收 = 分转元(房管分);
  const 水电实收 = 分转元(水电分);
  const 押金实收 = 分转元(押金分);
  const 结转实收 = 分转元(结转分);
  const 其它实收 = 分转元(其它分);

  const 当月日租列表 = (Array.isArray(全局.daily) ? 全局.daily : []).filter(d => String(d.日期 || '').startsWith(月份));
  const 日租笔数 = 当月日租列表.length;
  const [年数, 月数] = String(月份).split('-').map(Number);
  const 该月天数 = (年数 && 月数) ? new Date(年数, 月数, 0).getDate() : 30;
  const 当日串 = typeof 今天 === 'function' ? 今天() : '';
  const 日均天数 = (当日串 && 当日串.slice(0, 7) === 月份) ? Math.max(1, Number(当日串.slice(8, 10)) || 1) : 该月天数;
  const 日租日均 = 日租收 > 0 ? Math.round(日租收 / 日均天数) : 0;
  const 日租们 = 卡片列表.filter(x => x.分类 === '日租');
  const 日租在住数 = 日租们.filter(x => x.样式类 === '日租在住').length;

  // 支出构成与当月杂支全量（用于悬浮层内滚动查看，避免页面撑爆）
  const 当月杂支 = (Array.isArray(全局.transactions) ? 全局.transactions : [])
    .filter(t => String(t.日期 || '').startsWith(月份))
    .sort((a, b) => (Number(b.金额) || 0) - (Number(a.金额) || 0) || String(b.日期 || '').localeCompare(String(a.日期 || '')));

  // 近 6 个月账面净收支迷你趋势
  const 趋势Map = new Map();
  for (const r of 历史数组) {
    if (!r || !r.月份) continue;
    const 收分 = 到分(r.月租总收) + 到分(r.日租总收);
    const 支分 = 到分(r.支出原始) + 到分(r.工资);
    趋势Map.set(r.月份, { 月份: r.月份, 收: 分转元(收分), 支: 分转元(支分), 净: 分转元(收分 - 支分) });
  }
  趋势Map.set(月份, { 月份, 收: 总收入, 支: 总支出, 净: 账面净收支 });
  const 近六月 = [...趋势Map.values()]
    .filter(r => r.月份 <= 月份)
    .sort((a, b) => String(a.月份).localeCompare(String(b.月份)))
    .slice(-6);
  const 趋势极值 = Math.max(1, ...近六月.map(r => Math.abs(Number(r.净) || 0)));

  const 上次备份 = String((全局.settings && 全局.settings.上次手动备份) || '').slice(0, 10);
  const 距今 = 上次备份 ? 距今天数(上次备份) : 999;
  const 暂隐 = typeof sessionStorage !== 'undefined' && sessionStorage.getItem('备份提醒暂隐') === '1';
  const 备份提醒条 = (!暂隐 && 距今 >= 7) ? `
    <div id="备份提醒条" class="卡片 备份提醒条">
      <span class="备份提醒字">${上次备份 ? `已 ${距今} 天未手动下载完整备份（上次：${转义(上次备份)}），建议定期异地保存` : '尚未手动下载过完整备份，建议下载一份存到本机或网盘以防设备故障'}</span>
      <div style="display:flex;gap:8px;align-items:center">
        <button type="button" class="btn 行内 备份主钮" onclick="if(typeof 导出加密备份弹窗==='function')导出加密备份弹窗()">一键下载完整备份</button>
        <button type="button" class="btn 行内 次 备份次钮" onclick="稍后备份提醒()">稍后提醒</button>
      </div>
    </div>` : '';

  容器.innerHTML = `
    <div class="总览双栏">
      <div class="总览左栏">
        ${备份提醒条}
        ${不齐条}
        <div id="总览工作台容器">${渲染楼层工作台HTML(卡片列表)}</div>
      </div>
      <div class="总览右栏">
        <div class="卡片 收支新卡">
          <div class="收支卡头">
            <div style="display:flex;align-items:center;gap:6px">
              <h2>财务简报</h2>
              <span>${转义(月份)}</span>
              ${锁定徽章(月份)}
            </div>
            <button type="button" class="淡操作链" onclick="总览跳页('月度账单','${转义(月份)}')">收支汇总 ↗</button>
          </div>

          ${近六月.length ? `
          <div class="收支趋势顶节">
            <div class="构成头">
              <span class="t">趋势</span>
            </div>
            <div class="迷你趋势栅格">
              ${近六月.map(r => {
                const 净 = Number(r.净) || 0;
                const 高 = Math.abs(净) > 0 ? Math.max(10, Math.round(Math.abs(净) / 趋势极值 * 100)) : 5;
                const 当月 = r.月份 === 月份;
                return `<div class="迷你柱列${当月 ? ' 当前' : ''}" title="${转义(r.月份)}：收入 ¥${千分位(r.收)} / 支出 ¥${千分位(r.支)} / 净 ${格元(净)}">
                  <span class="迷你柱值${净 < 0 ? ' 负' : ''}">${简柱值(净)}</span>
                  <div class="迷你柱轨"><i class="${净 < 0 ? '负' : (净 === 0 ? '零' : '正')}" style="height:${高}%"></i></div>
                  <span class="迷你柱月">${Number(String(r.月份).slice(5, 7))}月</span>
                </div>`;
              }).join('')}
            </div>
          </div>` : ''}

          <div class="收支构成节" style="${近六月.length ? '' : 'margin-top:4px;padding-top:0;border-top:none'}">
            <div class="收支环区 环区浮层宿主" style="margin-top:0">
              <div class="收支圆环" role="img" tabindex="0" aria-label="净结余 ${结余比}%，支出占收入 ${支出比}%">
                <svg viewBox="0 0 120 120">
                  <circle cx="60" cy="60" r="50" fill="none" stroke="var(--surface-subtle)" stroke-width="12"/>
                  ${绿弧 > 0 ? `<circle cx="60" cy="60" r="50" fill="none" stroke="var(--收支绿)" stroke-width="12" stroke-linecap="round" stroke-dasharray="${绿弧.toFixed(1)} ${周长}"/>` : ''}
                  ${红弧 > 0 ? `<circle cx="60" cy="60" r="50" fill="none" stroke="var(--收支红)" stroke-width="12" stroke-linecap="round" stroke-dasharray="${红弧.toFixed(1)} ${周长}" stroke-dashoffset="${红偏.toFixed(1)}"/>` : ''}
                </svg>
                <div class="环心"><div><b style="color:${账面净收支 < 0 ? 'var(--收支红)' : 'var(--收支绿字)'}">${账面净收支 < 0 ? '超支' : `${结余比}%`}</b><small>${账面净收支 < 0 ? '收不抵支' : '净结余'}</small></div></div>
              </div>
              <div class="收支净区">
                <div class="净标行"><span class="净标">本月净收支</span>${环比HTML}</div>
                <div class="净数${账面净收支 < 0 ? ' 负' : ''}">${账面净收支 < 0 ? '<small>-¥</small>' : '<small>¥</small>'}${千分位(Math.abs(账面净收支))}</div>
                <div class="净比">
                  <span><i style="background:var(--收支绿)"></i>净结余 ${结余比}%</span>
                  <span><i style="background:var(--收支红)"></i>日常支出 ${支出比}%</span>
                </div>
              </div>
              <div class="收支悬浮层 净收支浮层">
                <div class="浮层头"><b>${转义(月份)} 收支统计</b><span>${账面净收支 < 0 ? '收不抵支' : `净结余 ${结余比}%`}</span></div>
                <div class="净收支浮层体">
                  <div class="净浮行">
                    <span class="净浮主"><i style="background:var(--收支绿)"></i><b>总收入</b></span>
                    <span class="净浮副">月租 ¥${千分位(月租收)} (${月租占比}%) · 日租 ¥${千分位(日租收)} (${日租占比}%)</span>
                    <b class="净浮额 绿">¥${千分位(总收入)}</b>
                  </div>
                  <div class="净浮行">
                    <span class="净浮主"><i style="background:var(--收支红)"></i><b>总支出</b></span>
                    <span class="净浮副">杂支 ¥${千分位(杂项支)} (${杂支占比}%) · 工资 ¥${千分位(工资支)} (${工资占比}%)</span>
                    <b class="净浮额 红">¥${千分位(总支出)}</b>
                  </div>
                  <div class="净浮底行">
                    <span>本月净收支${上月净值 != null ? `（上月 ${格元(上月净值)}）` : ''}</span>
                    <b class="${账面净收支 < 0 ? '红' : '绿'}">${格元(账面净收支)}</b>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="收支构成节">
            <div class="构成头"><span class="t">收入来源</span><span class="s">¥${千分位(总收入)}</span></div>
            <div class="堆叠条" aria-hidden="true">
              ${总收入 > 0
                ? `${月租收 > 0 ? `<i style="width:${(月租收 / 总收入 * 100).toFixed(1)}%;background:var(--收支绿)"></i>` : ''}${日租收 > 0 ? `<i style="width:${(日租收 / 总收入 * 100).toFixed(1)}%;background:var(--收支绿淡)"></i>` : ''}`
                : `<i style="width:100%;background:var(--surface-subtle)"></i>`}
            </div>
            <div class="构成项组">
              <div class="构成项块 可点" onclick="总览跳月租实收()" title="点击查看本月实收房间明细">
                <div class="构成项"><span class="色块" style="background:var(--收支绿)"></span><span class="名">月租已收 ↗</span><span class="比">${月租占比}%</span><span class="值">¥${千分位(月租收)}</span></div>
                <div class="构成副行">房租/管理 ¥${千分位(房管实收)} · 水电 ¥${千分位(水电实收)} · 押金 ¥${千分位(押金实收)}</div>
                <div class="构成副行">结转 ¥${千分位(结转实收)} · 其它 ¥${千分位(其它实收)}</div>
              </div>
              <div class="构成项块 可点" onclick="总览跳汇总明细('日租','${转义(月份)}')" title="点击查看本月日租图表汇总">
                <div class="构成项"><span class="色块" style="background:var(--收支绿淡)"></span><span class="名">日租已收 ↗</span><span class="比">${日租占比}%</span><span class="值">¥${千分位(日租收)}</span></div>
                <div class="构成副行">本月 ${日租笔数} 笔 · 日均 ¥${千分位(日租日均)} · 在住 ${日租在住数}/${日租们.length} 间</div>
              </div>
            </div>
          </div>

          <div class="收支构成节">
            <div class="构成头">
              <span class="t 构成头左"><span>支出构成</span><button type="button" class="淡操作链" onclick="总览跳页('收支')">去记账 ↗</button></span>
              <span class="s">¥${千分位(总支出)}</span>
            </div>
            <div class="堆叠条" aria-hidden="true">
              ${总支出 > 0
                ? `${杂项支 > 0 ? `<i style="width:${(杂项支 / 总支出 * 100).toFixed(1)}%;background:var(--收支红)"></i>` : ''}${工资支 > 0 ? `<i style="width:${(工资支 / 总支出 * 100).toFixed(1)}%;background:var(--收支红淡)"></i>` : ''}`
                : `<i style="width:100%;background:var(--surface-subtle)"></i>`}
            </div>
            <div class="构成项组">
              <div class="构成项块 可点 杂支浮层宿主" onclick="总览跳汇总明细('支出','${转义(月份)}')" title="点击查看本月支出汇总">
                <div class="构成项"><span class="色块" style="background:var(--收支红)"></span><span class="名"><span class="杂支标题触发">日常杂支（${当月杂支.length} 笔）↗</span></span><span class="比">${杂支占比}%</span><span class="值">¥${千分位(杂项支)}</span></div>
                ${当月杂支.length ? `
                <div class="收支悬浮层 杂支浮层" onclick="event.stopPropagation()">
                  <div class="浮层头"><b>当月日常杂支明细</b><span>共 ${当月杂支.length} 笔 · ¥${千分位(杂项支)}</span></div>
                  <div class="杂支浮层列表">
                    ${当月杂支.map(t => `<div class="浮层杂支行">
                      <span class="杂日">${转义(String(t.日期 || '').slice(5) || '—')}</span>
                      <span class="杂事" title="${转义([t.事项, t.备注].filter(Boolean).join(' · '))}">${转义(t.事项 || '未命名支出')}${t.备注 ? `<small> · ${转义(t.备注)}</small>` : ''}</span>
                      <span class="杂额">¥${千分位(t.金额)}</span>
                    </div>`).join('')}
                  </div>
                </div>` : ''}
              </div>
              <div class="构成项块">
                <div class="构成项"><span class="色块" style="background:var(--收支红淡)"></span><span class="名">人员工资</span><span class="比">${工资占比}%</span><span class="值">¥${千分位(工资支)}</span></div>
              </div>
            </div>
          </div>

          <div class="收支构成节 回款浮层宿主">
            <div class="构成头">
              <span class="t"><span class="回款标题触发" tabindex="0">本月收租进度<span class="回款问号" aria-hidden="true">?</span></span></span>
              <span class="s">已清 ${已清间数}/${月租们.length} 间 · ${收租进度}%</span>
            </div>
            <div class="收支回款轨"><i style="width:${收租进度}%"></i></div>
            <div class="收支回款注">
              <span>已收 <b>¥${千分位(月租收)}</b></span>
              <span>已出待收 <b class="${月租待收 > 0 ? '红' : ''}">¥${千分位(月租待收)}</b></span>
              <span>${未抄保底 > 0 ? `未抄保底 <b>¥${千分位(未抄保底)}</b>` : '已全部抄表'}</span>
            </div>
            <div class="收支悬浮层 回款说明层">
              <div class="浮层头"><b>本月收租进度说明</b><span>总盘 ¥${千分位(全月预计总盘)} · ${收租进度}%</span></div>
              <div class="回款说明体">
                <div>计算方式：<b>月租已收 ÷ 全月预计总盘（已收 + 已出待收 + 未抄保底）</b></div>
                <div>· 已收实落：<b>¥${千分位(月租收)}</b>（含已结清 ${已清间数} 间及押金/追缴）</div>
                <div>· 已出待收：<b>¥${千分位(月租待收)}</b>（${转义(待收构成明)}）</div>
                <div>· 未抄保底：<b>¥${千分位(未抄保底)}</b>（${总未抄间数 > 0 ? `${总未抄间数} 间未抄表房的保底房租+管理费，不含待抄水电` : '本月已全部抄表出账'}）</div>
                <div>· 在租 ${月租们.length} 间分布：已结清 ${已清间数} 间 · 欠款/未交 ${欠未间数} 间 · 到期待发 ${到期待发间数} 间 · 未到交租日 ${未到期未抄间数} 间</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}
window.切换空置脏净 = async function(房号) {
  const r = await api('/api/vacant/toggle', { method: 'POST', body: { 房号 } });
  if (r && r.错误) { 提示(r.错误); return; }
  渲染();
};
// 核收：弹窗输入实收金额，默认=当前欠款（有欠款用欠款，没欠款用本月应付）
window.核收 = async function(房号, 来自详情 = false) {
  const 月份 = 全局.settings.当前月份;
  const 账单 = await api(`/api/bills?month=${月份}`);
  const b = 账单.find(x => x.房号 === 房号);
  if (!b) return;
  const 默认 = b.欠款 > 0 ? b.欠款 : (b.可计算 ? (b.本月欠款 != null ? b.本月欠款 : Math.max(0, (b.应付租金 || 0) - (b.押金应付 || 0) - (b.补收押金 || 0))) : (b.结转 || 0));
  const 开窗 = 来自详情 ? 打开子模态 : 打开模态;
  开窗(`
    <div class="划押壳">
      <div class="划押头">
        <div>
          <div class="划押眉">BILL COLLECTION</div>
          <h2 class="划押题">核收</h2>
        </div>
        <span class="划押徽">${转义(房号)} · ${转义(月份)}</span>
      </div>
      <div class="追缴摘卡">
        <div class="追缴摘行"><span>${b.欠款 > 0 ? '当前账单欠款' : '本月待核收金额'}</span><b class="${默认 > 0 ? '红' : ''}">¥${数字(默认)}</b></div>
        <div class="追缴摘行" style="font-size:12px;color:var(--ink-3)"><span>${b.欠款 > 0 ? '当前存在未清欠款 · 默认按欠款核收' : '默认按待核收金额计入'}（已自动扣除已计押金，确认后标记为已核收）</span></div>
      </div>
      <label class="划押卡" for="核收金额">
        <div class="划押卡头"><b>本次核收金额</b><span>可手动修改</span></div>
        <div class="划押输行">
          <span class="划押币">¥</span>
          <input type="number" id="核收金额" class="划押输" value="${数字(默认)}" placeholder="0" step="any" autofocus>
        </div>
      </label>
      <div class="划押底栏">
        <button type="button" class="btn 次" onclick="请求关闭模态()">取消</button>
        <button type="button" class="btn" onclick="确认核收('${转义(房号)}')">确认核收</button>
      </div>
    </div>`, '窄');
};
window.确认核收 = async function(房号) {
  const 金额 = document.getElementById('核收金额').value;
  if (!(await 询问确认('确认核收？', `${转义(房号)}　实收 ¥${数字(金额 || 0)}`))) return;
  const 月份 = 全局.settings.当前月份;
  const r = await api('/api/bills/collect', { method: 'POST', body: { 房号, 月份, 实收: 金额, 强制: true, 收款日期: 今天() } });
  if (r.错误) { 提示(r.错误); return; }
  提示('已核收'); 关闭模态(); await 渲染();
  await 检查并询问补押金(房号, Number(金额) || 0, 月份);
};
window.平账 = async function(房号, 来自详情 = false) {
  const 月份 = 全局.settings.当前月份;
  const 账单 = await api(`/api/bills?month=${encodeURIComponent(月份)}&房号=${encodeURIComponent(房号)}`).catch(() => []);
  const b = (Array.isArray(账单) ? 账单.find(x => x.房号 === 房号) : null) || {};
  const 应付 = Number(b.应付租金) || 0;
  const 实收和 = (Number(b.实收) || 0) + (Number(b.补缴) || 0) + (Number(b.新收押金) || 0);
  const 欠款数 = Number(b.欠款) || 0;
  const 已有注 = String(b.账务备注 || '').trim();
  const 开窗 = 来自详情 ? 打开子模态 : 打开模态;
  开窗(`
    <div class="划押壳">
      <div class="划押头">
        <div>
          <div class="划押眉">WRITE-OFF / SETTLE</div>
          <h2 class="划押题">平账确认</h2>
        </div>
        <span class="划押徽">${转义(房号)} · ${转义(月份)}</span>
      </div>
      <div class="追缴摘卡">
        ${b.可计算 ? `<div class="追缴摘行"><span>本月应付合计</span><b>¥${数字(应付)}</b></div>` : '<div class="追缴摘行"><span>抄表状态</span><b>尚未抄表</b></div>'}
        <div class="追缴摘行"><span>当前累计实收</span><b>¥${数字(实收和)}</b></div>
        ${欠款数 > 0 ? `<div class="追缴摘行"><span>当前未收差额</span><b class="红">¥${数字(欠款数)}</b></div>` : ''}
        <div class="追缴摘行" style="font-size:12px;color:var(--ink-3)"><span>平账后将直接标记为「已核收」，实收金额保持不变</span></div>
      </div>
      <label class="划押卡" for="平账说明输入">
        <div class="划押卡头"><b>平账原因 / 账务备注（选填）</b><span>仅自己可见</span></div>
        <textarea id="平账说明输入" class="账注文本域" rows="3" maxlength="500" placeholder="例：客人少付 1 元免收抹零 / 线下已协商结清（悬浮月租账单可查看）">${转义(已有注)}</textarea>
        <div class="平账快捷栏">
          <button type="button" class="追缴快键" onclick="填入平账说明('客人少付尾差，房东免收抹零平账')">抹零免收</button>
          <button type="button" class="追缴快键" onclick="填入平账说明('已线下沟通结清，不改账面实收')">线下已结</button>
          <button type="button" class="追缴快键" onclick="填入平账说明('房东协商减免结清')">协商减免</button>
        </div>
      </label>
      <div class="划押底栏">
        <button type="button" class="btn 次" onclick="请求关闭模态()">取消</button>
        <button type="button" class="btn" data-room="${转义(房号)}" data-from-detail="${来自详情 ? '1' : '0'}" onclick="确认平账提交(this)">确认平账</button>
      </div>
    </div>`, '窄');
};
window.填入平账说明 = function(文案) {
  const ta = document.getElementById('平账说明输入');
  if (!ta) return;
  ta.value = 文案;
  ta.focus();
};
window.确认平账提交 = async function(btn) {
  const 房号 = btn && btn.dataset ? btn.dataset.room : '';
  const 来自详情 = Boolean(btn && btn.dataset && btn.dataset.fromDetail === '1');
  if (!房号) return;
  const 备注 = String(document.getElementById('平账说明输入')?.value || '').trim().slice(0, 500);
  const 月份 = 全局.settings.当前月份;
  const r = await api('/api/bills/collect', { method: 'POST', body: { 房号, 月份, 平账: true, 账务备注: 备注 } });
  if (r && r.错误) { 提示(r.错误); return; }
  提示('已平账');
  const 子窗 = document.querySelector('.子模态遮罩');
  if (子窗) 子窗.remove();
  else if (来自详情 || document.querySelector('.模态遮罩')) 关闭模态();
  await 渲染();
};
// 追缴：精致现代弹窗，自动录入今天日期（支持点「修改」补录历史日），并全面适配欠款 + 押金未结清逻辑
window.追缴 = async function(房号, 来自详情 = false) {
  const 月份 = 全局.settings.当前月份;
  const 账单 = await api(`/api/bills?month=${encodeURIComponent(月份)}&房号=${encodeURIComponent(房号)}`).catch(() => []);
  const b = (Array.isArray(账单) ? 账单.find(x => x.房号 === 房号) : null) || {};
  const 今 = 今天();
  const 未抄 = !b.可计算;
  const 结转剩 = Math.max(0, (Number(b.结转) || 0) - Math.min(Number(b.结转) || 0, Number(b.补缴) || 0));
  const 账单欠 = b.状态 === '已核收' ? 0 : Math.max(0, Number(b.欠款) || (未抄 ? 结转剩 : 0));
  const 押金欠 = Math.max(0, Number(b.押金未付) || 0);
  const 押金明 = b.押金未付说明 || [Number(b.待补押金) > 0 ? `房屋押金 ¥${数字(b.待补押金)}` : '', Number(b.待补房卡押金) > 0 ? `房卡押金 ¥${数字(b.待补房卡押金)}` : ''].filter(Boolean).join(' + ');
  const 合计欠 = Math.round((账单欠 + 押金欠) * 100) / 100;
  const 默认额 = 账单欠 > 0 ? 账单欠 : (押金欠 > 0 ? 押金欠 : '');
  const 快捷们 = [];
  if (账单欠 > 0) 快捷们.push({ 标: `${未抄 ? '清结转' : '清欠款'} ¥${数字(账单欠)}`, 值: 账单欠 });
  if (押金欠 > 0) 快捷们.push({ 标: `补押金 ¥${数字(押金欠)}`, 值: 押金欠 });
  if (账单欠 > 0 && 押金欠 > 0) 快捷们.push({ 标: `全部结清 ¥${数字(合计欠)}`, 值: 合计欠 });
  const 已发 = !未抄 && b.已发送 !== false;
  const 口径提示 = 已发
    ? '当前账单已发送 · 自动按发送后收款计入（冲减当前欠款，有押金未结清可顺带划入）'
    : '当前账单未发送 · 自动按发送前计入（清结转/押金后将从账单应付中扣除）';
  const 开窗 = 来自详情 ? 打开子模态 : 打开模态;
  开窗(`
    <div class="划押壳">
      <div class="划押头">
        <div>
          <div class="划押眉">ARREARS COLLECTION</div>
          <h2 class="划押题">追缴收款</h2>
        </div>
        <span class="划押徽">${转义(房号)} · ${转义(月份)}</span>
      </div>
      <div class="追缴摘卡">
        ${账单欠 > 0 ? `<div class="追缴摘行"><span>${未抄 ? '上月结转待清' : '当前账单欠款'}</span><b class="红">¥${数字(账单欠)}</b></div>` : ''}
        ${押金欠 > 0 ? `<div class="追缴摘行"><span>押金未结清${押金明 ? `（${转义(押金明)}）` : ''}</span><b class="红">¥${数字(押金欠)}</b></div>` : ''}
        ${(结转剩 <= 0 && 押金欠 <= 0) ? `<div class="追缴摘行" style="font-size:12px;color:var(--ink-3)"><span>当前无上月结转与待补押金，本次收款将记入「补缴」；如为当月首期/整月房租请优先点「核收」录入</span></div>` : ''}
        <div class="追缴摘行" style="font-size:12px;color:var(--ink-3)"><span>${口径提示}</span></div>
      </div>
      <label class="划押卡" for="追缴金额">
        <div class="划押卡头"><b>本次收款金额</b><span>可手动修改</span></div>
        <div class="划押输行">
          <span class="划押币">¥</span>
          <input type="number" id="追缴金额" class="划押输" value="${默认额}" placeholder="0" step="any" autofocus>
        </div>
      </label>
      ${快捷们.length ? `<div class="追缴快捷">${快捷们.map(k => `<button type="button" onclick="const i=document.getElementById('追缴金额');if(i){i.value='${k.值}';i.focus();}">${k.标}</button>`).join('')}</div>` : ''}
      <div class="追缴日期条">
        <span id="追缴日期显">付款日期：${今}（自动录入）</span>
        <button type="button" id="追缴改日钮" onclick="const r=document.getElementById('追缴日期');const s=document.getElementById('追缴日期显');if(r){r.style.display=r.style.display==='none'?'inline-block':'none';if(s)s.style.display=r.style.display==='none'?'':'none';this.textContent=r.style.display==='none'?'修改日期':'用今天';if(r.style.display==='none')r.value='${今}';}">修改日期</button>
        <input type="date" id="追缴日期" value="${今}" style="display:none">
      </div>
      <div class="划押底栏">
        <button type="button" class="btn 次" onclick="请求关闭模态()">取消</button>
        <button type="button" class="btn" onclick="确认追缴('${转义(房号)}')">确认追缴</button>
      </div>
    </div>`, '窄');
};
window.确认追缴 = async function(房号) {
  const 金额 = Number(document.getElementById('追缴金额')?.value);
  if (!(金额 > 0)) { 提示('请输入大于 0 的追缴金额'); return; }
  if (window._追缴提交中) return;
  const 日期 = document.getElementById('追缴日期')?.value || 今天();
  if (!(await 询问确认('确认追缴？', `${转义(房号)}　追缴 ¥${数字(金额)}（${日期}）`))) return;
  const 月份 = 全局.settings.当前月份;
  const requestId = `arr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  window._追缴提交中 = true;
  try {
    const r = await api('/api/bills/arrears', { method: 'POST', body: { 房号, 月份, 金额, 日期, requestId } });
    if (r.错误) { 提示(r.错误); return; }
    提示('已追缴'); 关闭模态(); await 渲染();
    await 检查并询问补押金(房号, 金额, 月份);
  } finally { window._追缴提交中 = false; }
};
// 缴费后检测待补押金/房卡押金：若押金未交齐，询问是否从本次收款划入「新收押金」列
window.检查并询问补押金 = async function(房号, 本次收款, 月份) {
  const 账单列表 = await api(`/api/bills?month=${encodeURIComponent(月份)}&房号=${encodeURIComponent(房号)}`).catch(() => null);
  const b = Array.isArray(账单列表) ? 账单列表.find(x => x.房号 === 房号) : null;
  const 待补押 = Number(b && b.待补押金) || 0;
  const 待补卡 = Number(b && b.待补房卡押金) || 0;
  if (!(待补押 > 0 || 待补卡 > 0)) return;
  const 账单全清 = b.状态 === '已核收' || (Number(b.欠款) || 0) <= 0.5;
  const 说明 = 账单全清
    ? `<b>${转义(房号)}</b>（${月份}）本月账单及待补押金已覆盖！是否从本月实收中划出押金记入本月「新收押金」列？（总实收不变，金额可手改）`
    : `<b>${转义(房号)}</b>（${月份}）押金尚未交齐，是否从本月实收中划出一部分记入本月「新收押金」列？（总实收不变，金额可手改）`;
  打开划转押金弹窗(房号, 待补押, 待补卡, 说明, 月份);
};
window.打开划转押金弹窗 = function(房号, 默认押金, 默认房卡, 说明, 月份) {
  const 目标月 = 月份 || (全局.settings && 全局.settings.当前月份) || '';
  const 押值 = Number(默认押金) || 0;
  const 卡值 = 默认房卡 != null ? (Number(默认房卡) || 0) : 50;
  const 初始合 = Math.round((押值 + 卡值) * 100) / 100;
  打开模态(`
    <div class="划押壳">
      <div class="划押头">
        <div>
          <div class="划押眉">DEPOSIT ALLOCATION</div>
          <h2 class="划押题">划入新收押金</h2>
        </div>
        <span class="划押徽">${转义(房号)} · ${转义(目标月)}</span>
      </div>
      <p class="划押说明">${说明}</p>
      <div class="划押双卡">
        <label class="划押卡">
          <div class="划押卡头"><b>押金</b><span>默认 1 个月租金</span></div>
          <div class="划押输行"><span class="划押币">¥</span><input type="number" id="划转押金额" class="划押输" value="${数字(押值)}" step="0.01" placeholder="0" oninput="更新划转合计()"></div>
        </label>
        <label class="划押卡">
          <div class="划押卡头"><b>房卡押金</b><span>不划填 0</span></div>
          <div class="划押输行"><span class="划押币">¥</span><input type="number" id="划转卡金额" class="划押输" value="${数字(卡值)}" step="0.01" placeholder="0" oninput="更新划转合计()"></div>
        </label>
      </div>
      <div class="划押合计">
        <span>本次划入「新收押金」合计</span>
        <b id="划转合计值">¥${数字(初始合)}</b>
      </div>
      <div class="划押底栏">
        <button type="button" class="btn 次" onclick="关闭模态()">暂不划入</button>
        <button type="button" class="btn" onclick="确认划转押金('${转义(房号)}','${转义(目标月)}')">确认划入押金</button>
      </div>
    </div>`);
};
window.更新划转合计 = function() {
  const a = Number(document.getElementById('划转押金额')?.value) || 0;
  const b = Number(document.getElementById('划转卡金额')?.value) || 0;
  const el = document.getElementById('划转合计值');
  if (el) el.textContent = '¥' + 数字(Math.round((Math.max(0, a) + Math.max(0, b)) * 100) / 100);
};
window.确认划转押金 = async function(房号, 月份) {
  const 押金金额 = Number(document.getElementById('划转押金额')?.value) || 0;
  const 房卡金额 = Number(document.getElementById('划转卡金额')?.value) || 0;
  if (!(押金金额 + 房卡金额 > 0)) { 提示('请输入大于 0 的划转金额'); return; }
  const r = await api('/api/rooms/apply-deposit', { method: 'POST', body: { 房号, 押金金额, 房卡金额, 月份 } });
  if (r && r.错误) { 提示(r.错误); return; }
  const 余 = (Number(r.待补押金) || 0) + (Number(r.待补房卡押金) || 0);
  提示(余 > 0 ? `已划入 ¥${数字(押金金额 + 房卡金额)} 到 ${r.月份} 新收押金，尚待补 ¥${数字(余)}` : `已划入 ${r.月份} 新收押金，押金已全部补齐！`);
  关闭模态();
  全局 = await api('/api/all');
  渲染();
};
window.撤销划转押金 = async function(房号, 月份, 回调刷新) {
  const 目标月 = 月份 || (全局.settings && 全局.settings.当前月份) || '';
  if (!(await 询问确认('撤销划入押金？', `将把 ${转义(房号)}（${转义(目标月)}）已划入「新收押金」的金额原路退回本月实收/补缴，并恢复待补押金，方便重新划入。`))) return;
  const r = await api('/api/rooms/revert-deposit', { method: 'POST', body: { 房号, 月份: 目标月 } });
  if (r && r.错误) { 提示(r.错误); return; }
  提示(`已撤销划入 ¥${数字(r.退回金额)}，现可重新划入押金`);
  全局 = await api('/api/all');
  if (typeof 回调刷新 === 'function') { 回调刷新(); return; }
  关闭模态();
  await 渲染();
  if (await 询问确认('是否立即重新划入押金？', `${转义(房号)} 已恢复待补押金 ¥${数字((r.待补押金 || 0) + (r.待补房卡押金 || 0))}，现在打开划转窗口重填吗？`)) {
    打开划转押金弹窗(房号, r.待补押金 || 0, r.待补房卡押金 || 0, '', 目标月);
  }
};
// 欠费滚存：把本月拖欠金额结转到下月账单
window.欠费滚存 = async function(房号, 来自详情 = false) {
  const 月份 = 全局.settings.当前月份;
  const 账单 = await api(`/api/bills?month=${月份}`);
  const b = 账单.find(x => x.房号 === 房号);
  const 未抄 = !b || b.应付租金 == null;
  // 对齐后端口径：拖欠 = 上月结转未付 + 本月欠款 − 已转下月（避免漏滚结转或误把新租押金当欠款）
  const 拖欠 = 未抄 ? 0 : Math.max(0, Math.round(((Number(b.结转未付) || 0) + (Number(b.本月欠款) || 0) - (Number(b.转下月) || 0)) * 100) / 100);
  const 开窗 = 来自详情 ? 打开子模态 : 打开模态;
  开窗(`
    <div class="划押壳">
      <div class="划押头">
        <div>
          <div class="划押眉">ARREARS CARRYOVER</div>
          <h2 class="划押题">欠费滚存</h2>
        </div>
        <span class="划押徽">${转义(房号)} · ${转义(月份)}</span>
      </div>
      <div class="追缴摘卡">
        <div class="追缴摘行"><span>${未抄 ? '本月抄表状态' : '当前账单欠款'}</span><b class="红">${未抄 ? '本月未抄表' : '¥' + 数字(拖欠)}</b></div>
        <div class="追缴摘行" style="font-size:12px;color:var(--ink-3)"><span>将结转至 ${加月(月份, 1)} 账单（本月仍显示欠款，下月自动计入上月结转）</span></div>
      </div>
      <label class="划押卡" for="滚存金额">
        <div class="划押卡头"><b>本次滚存金额</b><span>可手动修改</span></div>
        <div class="划押输行">
          <span class="划押币">¥</span>
          <input type="number" id="滚存金额" class="划押输" value="${数字(拖欠)}" placeholder="0" step="any" autofocus>
        </div>
      </label>
      <div class="划押底栏">
        <button type="button" class="btn 次" onclick="请求关闭模态()">取消</button>
        <button type="button" class="btn" onclick="确认欠费滚存('${转义(房号)}')">确认滚存</button>
      </div>
    </div>`, '窄');
};
window.确认欠费滚存 = async function(房号) {
  const 金额 = document.getElementById('滚存金额').value;
  if (!(await 询问确认('确认欠费滚存？', `${转义(房号)}　结转 ¥${数字(金额 || 0)} 到下月`))) return;
  const 月份 = 全局.settings.当前月份;
  const requestId = `carry-${房号}-${月份}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const r = await api('/api/bills/carry', { method: 'POST', body: { 房号, 月份, 金额, requestId } });
  if (!r || r.错误) { 提示((r && r.错误) || '欠费滚存失败'); return; }
  提示('已欠费滚存'); 关闭模态(); 渲染();
};
// 待发送账单：点「发送」跳到租客账单这间房、这个交租日的账单（方便截图发租客）
window.发送跳转 = function(房号, 交租日期) {
  const 预设 = () => {
    账单搜索房号 = 房号;
    账单搜索范围 = '本月';
    账单日期 = 交租日期 || 今天();
    if (typeof 写状态 === 'function') {
      写状态('账单搜索房号', 账单搜索房号);
      写状态('账单搜索范围', 账单搜索范围);
      写状态('账单日期', 账单日期);
    }
  };
  if (typeof window.导航到 === 'function') {
    window.导航到('账单', 预设);
    return;
  }
  预设();
  当前页 = '账单';
  document.querySelectorAll('.导航 button').forEach(b => b.classList.toggle('激活', b.dataset.page === '账单'));
  渲染();
};
window.稍后备份提醒 = function() {
  try { if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('备份提醒暂隐', '1'); } catch (e) {}
  document.getElementById('备份提醒条')?.remove();
};
window.触发手动备份下载 = function() {
  if (全局 && 全局.settings) 全局.settings.上次手动备份 = `${北京日期()} ${北京时分()}`;
  document.getElementById('备份提醒条')?.remove();
  提示('正在下载完整备份，请妥善保存');
};
// 标记账单已发送给租客（电脑端自动复制账单图片到剪贴板，手机端自动调起分享图片）
window.标记已发送 = async function(房号, 月份, idx) {
  const 原始快照 = (idx != null && Array.isArray(window._当前账单列表)) ? window._当前账单列表[idx] : null;
  if (!(await 询问确认('确认发送账单？', `${转义(房号)}　${月份} 账单标记为已发送给租客`))) return;
  const r = await api('/api/bills/sent', { method: 'POST', body: { 房号, 月份 } });
  if (r.错误) { 提示(r.错误); return; }
  const 是手机 = Boolean(window.matchMedia && window.matchMedia('(max-width: 720px)').matches);
  if (是手机 && (原始快照 || idx != null) && typeof 分享账单图片 === 'function') {
    const 分享Promise = 分享账单图片(idx, { 不重复询问发送: true, 账单对象: 原始快照 });
    渲染();
    await 分享Promise;
    return;
  }
  let 已复制图 = false;
  if ((原始快照 || idx != null) && typeof 复制账单图片 === 'function') {
    已复制图 = await 复制账单图片(idx, { 静默成功: true, 不下载: true, 账单对象: 原始快照 });
  }
  提示(已复制图 ? `已标记发送，${房号} 账单图片已复制到剪贴板` : '已标记发送（可点「复制图片」粘贴给租客）');
  渲染();
};
// 撤销发送：回到待发送（账单内容恢复实时计算），改错后重新发送再定格
window.撤销发送 = async function(房号, 月份) {
  if (!(await 询问确认('撤销发送？', `${转义(房号)}　${月份} 账单撤销发送，回到待发送（可重新改账单再发送）`))) return;
  const r = await api('/api/bills/unsent', { method: 'POST', body: { 房号, 月份 } });
  if (r.错误) { 提示(r.错误); return; }
  提示('已撤销发送'); 渲染();
};
// 身份证校验：18 位 + 前 17 位数字 + 末位数字/X + 出生日期合法 + 末位校验码（GB 11643-1999）
function 校验身份证(号) {
  const s = String(号 || '').trim().toUpperCase();
  if (!s) return { 有效: true }; // 空值不拦（可选字段）
  if (!/^\d{17}[\dX]$/.test(s)) return { 有效: false, 原因: '应为 18 位，前 17 位数字、末位数字或 X' };
  const 年 = Number(s.slice(6, 10)), 月 = Number(s.slice(10, 12)), 日 = Number(s.slice(12, 14));
  if (年 < 1900 || 年 > 2100) return { 有效: false, 原因: '出生年份不合理' };
  const 生日 = new Date(Date.UTC(年, 月 - 1, 日));
  if (生日.getUTCFullYear() !== 年 || 生日.getUTCMonth() !== 月 - 1 || 生日.getUTCDate() !== 日) return { 有效: false, 原因: '出生日期不合法' };
  const 权重 = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const 码表 = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let 和 = 0;
  for (let i = 0; i < 17; i++) 和 += Number(s[i]) * 权重[i];
  if (码表[和 % 11] !== s[17]) return { 有效: false, 原因: '校验码不正确' };
  return { 有效: true };
}

// 手机号防呆校验：空值不拦（可选字段），非空须为 11 位 1 开头大陆手机号
function 校验手机号(号) {
  const s = String(号 || '').replace(/[\s-]/g, '');
  if (!s) return { 有效: true };
  if (!/^1[3-9]\d{9}$/.test(s)) return { 有效: false, 原因: '应为 11 位有效手机号（1 开头）' };
  return { 有效: true };
}

// 退房需补缴（倒补）通用处理弹窗：核收计入指定/当前月份月租实收，或平账核销不计实收（与新租客账单完全隔离）
let _退房补缴回调 = null;
window.打开退房补缴弹窗 = async function(退房id, 指定月份 = '', 完成后回调 = null) {
  let 列表 = (typeof 全局 !== 'undefined' && 全局 && Array.isArray(全局.退房记录)) ? 全局.退房记录 : [];
  let r = 列表.find(x => Number(x.id) === Number(退房id));
  if (!r && Array.isArray(window.退房数据)) r = window.退房数据.find(x => Number(x.id) === Number(退房id));
  if (!r) {
    const 远程 = await api('/api/checkouts').catch(() => []);
    if (Array.isArray(远程)) r = 远程.find(x => Number(x.id) === Number(退房id));
  }
  if (!r) { 提示('未找到对应退房记录'); return; }
  const 应补 = Math.abs(Math.round(Number(r.退入金额) || 0));
  const 退月 = String(r.日期 || '').slice(0, 7);
  const 当前月 = (typeof 全局 !== 'undefined' && 全局.settings && 全局.settings.当前月份) || 今天().slice(0, 7);
  let 入账月 = String(指定月份 || '').slice(0, 7) || 当前月;
  if (月份锁定(入账月) || (退月 && 入账月 < 退月)) 入账月 = 当前月;
  const 锁了 = 月份锁定(入账月);
  const 已重租房 = (typeof 全局 !== 'undefined' && Array.isArray(全局.rooms))
    ? 全局.rooms.find(rm => rm.房号 === r.房号 && ((rm.租客姓名 && String(rm.租客姓名).trim()) || rm.入住日 || Number(rm.月租金) > 0))
    : null;
  const 押金和 = (Number(r.押金) || 0) + (Number(r.房卡押金) || 0) + (Number(r.留存金额) || 0);
  const 扣除和 = (Number(r.水电总额) || 0) + (Number(r.退房卫生费) || 0) + (Number(r.房间损耗) || 0) + (Number(r.欠款对冲) || 0);
  const 客名 = (r.租客 || (r.房间快照 && r.房间快照.租客姓名) || '').trim() || '前任租客';
  _退房补缴回调 = typeof 完成后回调 === 'function' ? 完成后回调 : null;
  const 有父窗 = Boolean(document.querySelector('.模态遮罩:not(.子模态遮罩)'));
  const 开窗 = 有父窗 ? 打开子模态 : 打开模态;
  开窗(`
    <div class="划押壳">
      <div class="划押头">
        <div>
          <div class="划押眉">CHECKOUT ARREARS</div>
          <h2 class="划押题">退房补缴处理</h2>
        </div>
        <span class="划押徽">${转义(r.房号)} · 入账 ${转义(入账月)}</span>
      </div>
      <div class="追缴摘卡">
        <div class="追缴摘行"><span>前任租客（${转义(r.日期 || '—')} 退房）</span><b>${转义(客名)}</b></div>
        <div class="追缴摘行"><span>退租结算净差额</span><b class="红">需补缴 ¥${数字(应补)}</b></div>
        <div class="追缴摘行" style="font-size:12px;color:var(--ink-3)"><span>押金等 ¥${数字(押金和)} − 水电卫生损耗对冲 ¥${数字(扣除和)} = −¥${数字(应补)}</span></div>
      </div>
      ${已重租房 ? `<div style="margin-bottom:12px;padding:9px 12px;border-radius:10px;background:var(--surface-subtle);color:var(--ink-2);font-size:12.5px;line-height:1.5">该房目前已由新租客「<b>${转义(已重租房.租客姓名 || '在租')}</b>」租住；本笔核收或平账仅记在<b>前任退房单</b>与「前任」子行，与现任租客账单互不冲突。</div>` : ''}
      ${锁了 ? `<div style="margin-bottom:12px;padding:9px 12px;border-radius:10px;background:var(--danger-bg,rgba(220,38,38,.1));color:var(--danger-text);font-size:12.5px">入账月份 ${转义(入账月)} 已锁定，请先解锁或切换到未锁定的当前月份。</div>` : ''}
      <label class="划押卡" for="退房补缴金额">
        <div class="划押卡头"><b>实际收回金额（核收时生效）</b><span>计入 ${转义(入账月)} 月租实收</span></div>
        <div class="划押输行">
          <span class="划押币">¥</span>
          <input type="number" id="退房补缴金额" class="划押输" value="${数字(应补)}" placeholder="0" step="any" autofocus>
        </div>
      </label>
      <label class="划押卡" for="退房补缴备注">
        <div class="划押卡头"><b>处理说明 / 账务备注（选填）</b><span>仅自己可见</span></div>
        <textarea id="退房补缴备注" class="账注文本域" rows="2" maxlength="500" placeholder="例：已微信转账收回 / 联系不上免收平账">${转义(r.账务备注 || r.倒补备注 || '')}</textarea>
      </label>
      <div class="划押底栏" style="flex-wrap:wrap;gap:8px">
        <button type="button" class="btn 次" onclick="请求关闭模态()">取消</button>
        <button type="button" class="btn 危险 次" ${锁了 ? 'disabled' : ''} onclick="确认平账退房补缴(${Number(r.id)},'${转义(入账月)}')">平账（不计实收）</button>
        <button type="button" class="btn" ${锁了 ? 'disabled' : ''} onclick="确认核收退房补缴(${Number(r.id)},'${转义(入账月)}')">确认核收</button>
      </div>
    </div>`, '窄');
};

async function 完成退房补缴后收尾(结果) {
  try {
    const 全 = await api('/api/all');
    if (全 && 全.房源) 全局 = 全;
  } catch (e) {}
  if (Array.isArray(window.退房数据) && 结果 && 结果.记录) {
    const idx = window.退房数据.findIndex(x => Number(x.id) === Number(结果.记录.id));
    if (idx >= 0) window.退房数据[idx] = 结果.记录;
  }
  const cb = _退房补缴回调;
  _退房补缴回调 = null;
  const 子窗 = document.querySelector('.子模态遮罩');
  if (子窗) 子窗.remove();
  else 关闭模态();
  if (typeof cb === 'function') await cb(结果);
  else await 渲染();
}

window.确认核收退房补缴 = async function(退房id, 月份) {
  const 额 = Number(document.getElementById('退房补缴金额')?.value);
  if (!(额 > 0) || !Number.isFinite(额)) { 提示('核收金额必须大于 0'); return; }
  const 备注 = String(document.getElementById('退房补缴备注')?.value || '').trim().slice(0, 500);
  if (!(await 询问确认('确认核收退房补缴？', `收回金额 ¥${数字(额)}，将计入「${转义(月份)}」月租实收并在「月租」表保持已退房状态。`))) return;
  const r = await api(`/api/checkouts/${退房id}/settled`, { method: 'POST', body: { 方式: '核收', 金额: 额, 月份, 备注 } });
  if (r && r.错误) { 提示(r.错误); return; }
  提示(`已核收 ¥${数字(额)} 到 ${月份}`);
  await 完成退房补缴后收尾(r);
};

window.确认平账退房补缴 = async function(退房id, 月份) {
  const 备注 = String(document.getElementById('退房补缴备注')?.value || '').trim().slice(0, 500);
  if (!(await 询问确认('确认平账核销？', `将这笔退房补缴标记为已平账（要不回来了），实收记 ¥0，不再在待处理提示。`))) return;
  const r = await api(`/api/checkouts/${退房id}/settled`, { method: 'POST', body: { 方式: '平账', 月份, 备注 } });
  if (r && r.错误) { 提示(r.错误); return; }
  提示('已平账核销（不计实收）');
  await 完成退房补缴后收尾(r);
};

window.撤销退房补缴处理 = async function(退房id, 完成后回调 = null) {
  if (!(await 询问确认('撤销退房补缴处理？', '撤销后将恢复为「待补缴」状态，原核收计入的月租实收也会一并扣回。'))) return;
  const r = await api(`/api/checkouts/${退房id}/unsettle`, { method: 'POST' });
  if (r && r.错误) { 提示(r.错误); return; }
  提示('已撤销处理，恢复为待补缴');
  _退房补缴回调 = typeof 完成后回调 === 'function' ? 完成后回调 : null;
  await 完成退房补缴后收尾(r);
};

