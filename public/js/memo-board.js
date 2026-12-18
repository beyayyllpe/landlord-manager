// ============ 跨页面高级悬浮备忘写板（暖白纸张质感 · 零外部依赖 · 实时对接 /api/memos） ============
(function() {
  const 纸张列表 = [
    { 键: 'pure', 名: '纯白纸' },
    { 键: 'rice', 名: '宣纸' },
    { 键: 'linen', 名: '亚麻格' },
    { 键: 'dot', 名: '暖点阵' },
    { 键: 'cream', 名: '奶油纸' },
  ];
  const 默认收藏色 = [
    { hex: 'DC2626', alpha: 100 }, { hex: '16A34A', alpha: 100 }, { hex: '2563EB', alpha: 100 },
    { hex: 'D97706', alpha: 100 }, { hex: '7C3AED', alpha: 100 }, { hex: 'FEF08A', alpha: 70 },
    { hex: 'BBF7D0', alpha: 70 }, { hex: 'FECACA', alpha: 70 }, { hex: 'BFDBFE', alpha: 70 },
  ];
  const 色相列 = [0, 20, 40, 55, 90, 140, 175, 200, 220, 255, 290, 330];
  const 亮度行 = [92, 80, 65, 50, 38, 25];

  const ICO = {
    sidebar: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg>',
    grip: '<svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor"><circle cx="3.5" cy="3.5" r="1.2"/><circle cx="8.5" cy="3.5" r="1.2"/><circle cx="3.5" cy="8" r="1.2"/><circle cx="8.5" cy="8" r="1.2"/><circle cx="3.5" cy="12.5" r="1.2"/><circle cx="8.5" cy="12.5" r="1.2"/></svg>',
    undo: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
    redo: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14l5-5-5-5"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>',
    hl: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>',
    table: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="4" x2="9" y2="20"/><line x1="15" y1="4" x2="15" y2="20"/></svg>',
    todo: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><polyline points="8.5 12.5 11 15 16 9.5"/></svg>',
    link: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
    alignL: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="15" y2="12"/><line x1="4" y1="18" x2="18" y2="18"/></svg>',
    alignC: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="5" y1="18" x2="19" y2="18"/></svg>',
    alignR: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="9" y1="12" x2="20" y2="12"/><line x1="6" y1="18" x2="20" y2="18"/></svg>',
    ul: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="9" y1="6" x2="20" y2="6"/><line x1="9" y1="12" x2="20" y2="12"/><line x1="9" y1="18" x2="20" y2="18"/><circle cx="4.5" cy="6" r="1.2" fill="currentColor"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor"/><circle cx="4.5" cy="18" r="1.2" fill="currentColor"/></svg>',
    ol: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="10" y1="6" x2="20" y2="6"/><line x1="10" y1="12" x2="20" y2="12"/><line x1="10" y1="18" x2="20" y2="18"/><path d="M4 6h1.5v4"/><path d="M4 10h3"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/></svg>',
    outdent: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="7 8 3 12 7 16"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="6" x2="11" y2="6"/><line x1="21" y1="18" x2="11" y2="18"/></svg>',
    indent: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 8 7 12 3 16"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="6" x2="11" y2="6"/><line x1="21" y1="18" x2="11" y2="18"/></svg>',
    max: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    restore: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    close: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>',
  };

  const 态 = {
    列表: [],
    当前id: null,
    原内容: '',
    搜索: '',
    筛选: 'all', // all | pending | completed
    视图: 'split', // edit | split | preview
    分栏比: (() => {
      try {
        const v = parseFloat(localStorage.getItem('memo_split_ratio_v1'));
        return Number.isFinite(v) && v >= 18 && v <= 82 ? v : 50;
      } catch { return 50; }
    })(),
    分栏拖中: false,
    侧栏收起: false,
    已最大化: false,
    还原框: null,
    历史: [''],
    历史位: 0,
    当前纸张: 'pure',
    当前字号: 15,
    色类型: 'text', // text | bg
    文字色: { hex: 'DC2626', alpha: 100 },
    背景色: { hex: 'FEF08A', alpha: 75 },
    选区: { start: 0, end: 0 },
    收藏色: (() => {
      try {
        const s = JSON.parse(localStorage.getItem('memo_fav_colors_v1') || 'null');
        return Array.isArray(s) && s.length ? s : 默认收藏色.slice();
      } catch { return 默认收藏色.slice(); }
    })(),
    已绑定全局: false,
  };

  function 转义全(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  function 合法色值(c) {
    const s = String(c || '').trim();
    if (/^#[0-9a-fA-F]{3,6}$/.test(s)) return s;
    if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(s)) return s;
    if (/^(red|green|blue|orange|purple|gray|black|brown|teal|indigo|crimson|amber)$/i.test(s)) return s;
    return '';
  }
  function 规范网址(url) {
    const u = String(url || '').trim();
    if (/^https?:\/\//i.test(u)) return u;
    if (/^www\./i.test(u)) return 'https://' + u;
    return '';
  }
  function hsl转hex(h, s, l) {
    l /= 100;
    const a = s * Math.min(l, 1 - l) / 100;
    const f = n => {
      const k = (n + h / 30) % 12;
      const col = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
      return Math.round(255 * col).toString(16).padStart(2, '0');
    };
    return `${f(0)}${f(8)}${f(4)}`.toUpperCase();
  }
  function hex转rgba(hex, alpha) {
    const clean = String(hex || '1C1917').replace(/[^0-9a-fA-F]/g, '').padEnd(6, '0').slice(0, 6);
    const r = parseInt(clean.slice(0, 2), 16), g = parseInt(clean.slice(2, 4), 16), b = parseInt(clean.slice(4, 6), 16);
    const a = Math.max(0, Math.min(100, Number(alpha) || 100)) / 100;
    return a >= 1 ? `#${clean}` : `rgba(${r},${g},${b},${Number(a.toFixed(2))})`;
  }

  // 安全内联 Markdown + 白名单颜色/字号/高亮/链接解析（全局共享给角落备忘卡片）
  function 写板内联解析(text) {
    let s = 转义全(text);
    // 兼容历史手敲 <span style="color:red">...</span> 与 [红]/[绿]/[蓝] 与 ==高亮==
    s = s.replace(/&lt;span\s+style=(?:&quot;|&#39;)color\s*:\s*([^;&"'<>]+)\s*;?(?:&quot;|&#39;)&gt;([\s\S]*?)&lt;\/span&gt;/gi, (_, col, body) => {
      const ok = 合法色值(col);
      return ok ? `<span style="color:${ok}">${body}</span>` : body;
    });
    s = s.replace(/\[红\]([\s\S]*?)\[\/红\]/g, '<span style="color:var(--danger-text);font-weight:600">$1</span>');
    s = s.replace(/\[绿\]([\s\S]*?)\[\/绿\]/g, '<span style="color:var(--ok-text);font-weight:600">$1</span>');
    s = s.replace(/\[蓝\]([\s\S]*?)\[\/蓝\]/g, '<span style="color:var(--info-text);font-weight:600">$1</span>');
    s = s.replace(/==([^=]+)==/g, '<mark class="mb-hl">$1</mark>');
    s = s.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/gi, '<u>$1</u>');
    s = s.replace(/&lt;small&gt;([\s\S]*?)&lt;\/small&gt;/gi, '<small>$1</small>');
    // 循环替换支持多层嵌套 [size]/[color]/[bg]
    for (let pass = 0; pass < 3; pass++) {
      const prev = s;
      s = s.replace(/\[size=(1[0-9]|2[0-9]|3[0-6])\]([\s\S]*?)\[\/size\]/g, '<span style="font-size:$1px">$2</span>');
      s = s.replace(/\[color=([^\]]+)\]([\s\S]*?)\[\/color\]/g, (_, col, body) => {
        const ok = 合法色值(col);
        return ok ? `<span style="color:${ok}">${body}</span>` : body;
      });
      s = s.replace(/\[bg=([^\]]+)\]([\s\S]*?)\[\/bg\]/g, (_, col, body) => {
        const ok = 合法色值(col);
        return ok ? `<span style="background-color:${ok};padding:1px 5px;border-radius:4px">${body}</span>` : body;
      });
      if (s === prev) break;
    }

    const 链接池 = [];
    const 链标 = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="display:inline;vertical-align:middle"><path d="M6.5 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3"/><polyline points="9.5 2.5 13.5 2.5 13.5 6.5"/><line x1="7" y1="9" x2="13.5" y2="2.5"/></svg>`;
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (原, 文, 址) => {
      const href = 规范网址(址.replace(/&amp;/g, '&'));
      if (!href) return 文;
      const idx = 链接池.length;
      链接池.push(`<a href="${转义全(href)}" target="_blank" rel="noopener noreferrer" class="mb-link">${文}${链标}</a>`);
      return `@@MBLINK_${idx}@@`;
    });
    s = s.replace(/(https?:\/\/[^\s<>"'）)]+|www\.[^\s<>"'）)]+)/gi, match => {
      const href = 规范网址(match.replace(/&amp;/g, '&'));
      if (!href) return match;
      const idx = 链接池.length;
      链接池.push(`<a href="${转义全(href)}" target="_blank" rel="noopener noreferrer" class="mb-link">${match}${链标}</a>`);
      return `@@MBLINK_${idx}@@`;
    });

    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/@@MBLINK_(\d+)@@/g, (_, idx) => 链接池[Number(idx)] || '');
    return s;
  }

  function 是表格分隔行(line) {
    const t = line.trim();
    if (!t.includes('|')) return false;
    const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|');
    return cells.length >= 1 && cells.every(c => /^\s*:?-{2,}:?\s*$/.test(c));
  }
  function 拆表格行(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  }

  // 把跨行的 [color=...]/[bg=...]/[size=...] 拆成逐行闭合，避免逐行 Markdown 渲染时失效
  function 展开跨行标签(raw) {
    return String(raw).replace(/\[(color|bg|size)=([^\]]+)\]([\s\S]*?)\[\/\1\]/gi, (all, tag, val, body) => {
      if (!body.includes('\n')) return all;
      return body.split('\n').map(l => (l.trim() ? `[${tag}=${val}]${l}[/${tag}]` : '')).join('\n');
    });
  }

  function 写板渲染MD(raw) {
    if (!raw || !raw.trim()) return '<div class="mb-empty-pre">输入内容后在此实时预览排版效果…</div>';
    const normalized = 展开跨行标签(raw);
    const lines = normalized.split(/\r?\n/);
    let html = '', i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (line.includes('|') && i + 1 < lines.length && 是表格分隔行(lines[i + 1])) {
        const heads = 拆表格行(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) { rows.push(拆表格行(lines[i])); i++; }
        html += `<div class="mb-tbl-wrap"><table><thead><tr>${heads.map(h => `<th>${写板内联解析(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${heads.map((_, ci) => `<td>${写板内联解析(r[ci] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        continue;
      }
      const alignM = line.match(/^\[align=(left|center|right)\]([\s\S]*?)\[\/align\]$/i);
      if (alignM) { html += `<div style="text-align:${alignM[1].toLowerCase()}">${写板内联解析(alignM[2])}</div>`; i++; continue; }
      if (/^###\s+/.test(line)) { html += `<h3>${写板内联解析(line.replace(/^###\s+/, ''))}</h3>`; i++; continue; }
      if (/^##\s+/.test(line)) { html += `<h2>${写板内联解析(line.replace(/^##\s+/, ''))}</h2>`; i++; continue; }
      if (/^#\s+/.test(line)) { html += `<h1>${写板内联解析(line.replace(/^#\s+/, ''))}</h1>`; i++; continue; }
      const todoM = line.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/);
      if (todoM) {
        const pad = Math.floor(todoM[1].length / 2) * 16;
        const done = todoM[2].toLowerCase() === 'x';
        html += `<div class="mb-todo-row${done ? ' is-done' : ''}" style="padding-left:${pad}px"><button type="button" class="mb-chk${done ? ' checked' : ''}" data-todo-line="${i}"><svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.5 6.5 5 9 9.5 3.5"/></svg></button><span class="mb-todo-lbl">${写板内联解析(todoM[3])}</span></div>`;
        i++; continue;
      }
      if (/^\s*[-•*]\s+/.test(line)) {
        html += '<ul>';
        while (i < lines.length && /^\s*[-•*]\s+/.test(lines[i]) && !/^\s*[-*]\s+\[([ xX])\]\s+/.test(lines[i])) {
          const m = lines[i].match(/^(\s*)[-•*]\s+(.*)$/);
          html += `<li style="margin-left:${Math.floor(m[1].length / 2) * 14}px">${写板内联解析(m[2])}</li>`;
          i++;
        }
        html += '</ul>';
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        html += '<ol>';
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const m = lines[i].match(/^(\s*)\d+\.\s+(.*)$/);
          html += `<li style="margin-left:${Math.floor(m[1].length / 2) * 14}px">${写板内联解析(m[2])}</li>`;
          i++;
        }
        html += '</ol>';
        continue;
      }
      if (line.trim() === '') html += '<div class="mb-spacer"></div>';
      else {
        const sp = line.match(/^(\s+)/);
        const pad = sp ? Math.floor(sp[1].length / 2) * 14 : 0;
        html += `<div style="padding-left:${pad}px">${写板内联解析(line.trimStart())}</div>`;
      }
      i++;
    }
    return html;
  }

  function 提取纯标题(raw) {
    const first = String(raw || '').split(/\r?\n/).find(l => l.trim().length > 0) || '未命名备忘';
    return first
      .replace(/^#{1,3}\s+/, '')
      .replace(/^[-*]\s+\[[ xX]\]\s+/, '')
      .replace(/^[-•*]\s+/, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/\[(?:color|bg|size|align)=[^\]]+\]([\s\S]*?)\[\/(?:color|bg|size|align)\]/g, '$1')
      .replace(/\[\/?(红|绿|蓝)\]/g, '')
      .replace(/==/g, '')
      .replace(/<[^>]+>/g, '')
      .trim() || '未命名备忘';
  }

  function 提取链接(raw) {
    const urls = new Set();
    let m;
    const r1 = /\[[^\]]+\]\(([^)\s]+)\)/g;
    while ((m = r1.exec(raw)) !== null) { const u = 规范网址(m[1]); if (u) urls.add(u); }
    const r2 = /(https?:\/\/[^\s<>"'）)]+|www\.[^\s<>"'）)]+)/gi;
    while ((m = r2.exec(raw)) !== null) { const u = 规范网址(m[1]); if (u) urls.add(u); }
    return Array.from(urls);
  }

  // 暴露安全渲染函数，供角落「待办事项」卡片复用
  window.写板内联解析 = 写板内联解析;
  window.写板渲染MD = 写板渲染MD;

  function 找元素(id) { return document.getElementById(id); }
  const 是窄屏写板 = () => typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 720;

  function 构建窗口DOM() {
    const 壳 = document.createElement('div');
    壳.id = '悬浮备忘写板';
    壳.className = 'mb-win';
    const w = Math.min(940, window.innerWidth - 36);
    const h = Math.min(640, window.innerHeight - 48);
    壳.style.width = w + 'px';
    壳.style.height = h + 'px';
    壳.style.left = Math.max(16, Math.round((window.innerWidth - w) / 2)) + 'px';
    壳.style.top = Math.max(16, Math.round((window.innerHeight - h) / 2)) + 'px';

    壳.innerHTML = `
      <div class="mb-head" id="mbDragHead">
        <div class="mb-head-l">
          <button type="button" class="mb-ico-btn" id="mbBtnSidebar" title="展开/收起侧栏 (Ctrl+\\)">${ICO.sidebar}</button>
          <span class="mb-dot-grid">${ICO.grip}</span>
          <b class="mb-title">事项便签</b>
          <span class="mb-badge" id="mbPendingBadge">0 项未完成</span>
        </div>
        <div class="mb-head-r" onmousedown="event.stopPropagation()">
          <button type="button" class="mb-ico-btn" id="mbUndo" title="撤销">${ICO.undo}</button>
          <button type="button" class="mb-ico-btn" id="mbRedo" title="重做">${ICO.redo}</button>
          <span class="mb-sep"></span>
          <button type="button" class="mb-head-new" id="mbBtnNew" title="新建备忘">+ 新建</button>
          <button type="button" class="mb-ico-btn" id="mbBtnMax" title="放大窗口（双击标题栏）">${ICO.max}</button>
          <button type="button" class="mb-ico-btn mb-close" id="mbBtnClose" title="关闭">${ICO.close}</button>
        </div>
      </div>

      <div class="mb-body">
        <aside class="mb-side" id="mbSidebar">
          <div class="mb-side-top">
            <input type="text" id="mbSearch" class="mb-search" placeholder="搜索备忘…">
            <div class="mb-filter-bar" id="mbFilterBar">
              <button type="button" data-filter="all" class="active">全部</button>
              <button type="button" data-filter="pending">未完成</button>
              <button type="button" data-filter="completed">已完成</button>
            </div>
          </div>
          <div class="mb-list" id="mbMemoList"></div>
        </aside>

        <section class="mb-main paper-pure" id="mbEditorMain">
          <div class="mb-toolbar" id="mbToolbar">
            <div class="mb-tb-l">
              <button type="button" class="mb-tb mb-tb-aa" id="mbBtnStylePop" title="样式与纸张底纹">Aa <span class="mb-caret">▾</span></button>
              <span class="mb-sep"></span>
              <button type="button" class="mb-tb" data-fmt="bold" title="加粗"><b>B</b></button>
              <button type="button" class="mb-tb" data-fmt="italic" title="斜体"><i style="font-family:Georgia,serif">I</i></button>
              <button type="button" class="mb-tb" data-fmt="underline" title="下划线"><u>U</u></button>
              <button type="button" class="mb-tb" data-fmt="strike" title="删除线"><s>S</s></button>
              <span class="mb-sep"></span>
              <button type="button" class="mb-tb mb-col-btn" id="mbBtnTextColor" title="文字颜色"><span class="mb-a">A</span><i id="mbTextColorBar" style="background:#DC2626"></i></button>
              <button type="button" class="mb-tb mb-col-btn" id="mbBtnBgColor" title="背景高亮">${ICO.hl}<i id="mbBgColorBar" style="background:#FEF08A"></i></button>
              <span class="mb-sep"></span>
              <button type="button" class="mb-tb" data-fmt="table" title="插入表格">${ICO.table}</button>
              <button type="button" class="mb-tb" data-fmt="todo" title="待办清单">${ICO.todo}</button>
              <button type="button" class="mb-tb" data-fmt="link" title="插入链接">${ICO.link}</button>
            </div>
            <div class="mb-seg" id="mbViewSeg">
              <button type="button" data-view="edit">编辑</button>
              <button type="button" data-view="split" class="active">分栏</button>
              <button type="button" data-view="preview">预览</button>
            </div>
          </div>

          <div class="mb-pop mb-style-pop hidden" id="mbStylePop">
            <div class="mb-pop-head"><span>样式</span><button type="button" id="mbCloseStylePop">×</button></div>
            <div class="mb-preset-row">
              <button type="button" class="mb-preset-h1" data-fmt="h1">标题</button>
              <button type="button" class="mb-preset-h2" data-fmt="h2">小标题</button>
              <button type="button" class="mb-preset-h3" data-fmt="h3">副标题</button>
              <button type="button" class="mb-preset-body active" data-fmt="body">正文</button>
              <button type="button" class="mb-preset-sm" data-fmt="small">小字</button>
            </div>
            <div class="mb-pop-grp-row">
              <div class="mb-pill-grp mb-grp-grow">
                <button type="button" data-fmt="bold" title="加粗"><b>B</b></button>
                <button type="button" data-fmt="italic" title="斜体"><i style="font-family:Georgia,serif">I</i></button>
                <button type="button" data-fmt="underline" title="下划线"><u>U</u></button>
                <button type="button" data-fmt="strike" title="删除线"><s>S</s></button>
              </div>
              <div class="mb-size-drop" id="mbSizeDrop">
                <button type="button" class="mb-size-btn" id="mbSizeBtn" title="字号"><span id="mbSizeLabel">15</span><span class="mb-caret">▾</span></button>
                <div class="mb-size-menu hidden" id="mbSizeMenu">
                  ${[12, 14, 15, 16, 18, 20, 24].map(n => `<button type="button" data-size="${n}">${n}px</button>`).join('')}
                </div>
              </div>
            </div>
            <div class="mb-pop-grp-row">
              <div class="mb-pill-grp">
                <button type="button" class="mb-col-mini" id="mbStylePopTextCol" title="文字颜色"><span>A</span><i id="mbStyleTextBar" style="background:#DC2626"></i></button>
                <button type="button" class="mb-col-mini" id="mbStylePopBgCol" title="背景高亮">${ICO.hl}<i id="mbStyleBgBar" style="background:#FEF08A"></i></button>
              </div>
              <div class="mb-pill-grp mb-grp-grow">
                <button type="button" data-fmt="align-left" title="左对齐">${ICO.alignL}</button>
                <button type="button" data-fmt="align-center" title="居中对齐">${ICO.alignC}</button>
                <button type="button" data-fmt="align-right" title="右对齐">${ICO.alignR}</button>
              </div>
            </div>
            <div class="mb-pop-grp-row">
              <div class="mb-pill-grp mb-grp-full">
                <button type="button" data-fmt="todo" title="待办清单">${ICO.todo}</button>
                <button type="button" data-fmt="ul" title="无序列表">${ICO.ul}</button>
                <button type="button" data-fmt="ol" title="有序列表">${ICO.ol}</button>
                <button type="button" data-fmt="outdent" title="减少缩进">${ICO.outdent}</button>
                <button type="button" data-fmt="indent" title="增加缩进">${ICO.indent}</button>
              </div>
            </div>
            <div class="mb-pop-div"></div>
            <div class="mb-pop-lbl">纸张底纹</div>
            <div class="mb-papers" id="mbPaperBar">
              ${纸张列表.map(p => `<button type="button" class="mb-paper-sw paper-${p.键}" data-paper="${p.键}" title="${p.名}"></button>`).join('')}
            </div>
          </div>

          <div class="mb-pop mb-color-pop hidden" id="mbColorPop">
            <div class="mb-pop-head">
              <div class="mb-cmode-tabs">
                <button type="button" data-cmode="text" class="active">文字色</button>
                <button type="button" data-cmode="bg">背景高亮</button>
              </div>
              <button type="button" id="mbCloseColorPop">×</button>
            </div>
            <div class="mb-cmatrix" id="mbColorMatrix"></div>
            <div class="mb-pop-row" style="margin-top:10px">
              <span>不透明度</span>
              <input type="range" id="mbAlphaRange" min="15" max="100" value="100" style="flex:1">
              <span id="mbAlphaVal" style="width:36px;text-align:right;font-variant-numeric:tabular-nums">100%</span>
            </div>
            <div class="mb-pop-row" style="margin-top:8px">
              <span>色号 #</span>
              <input type="text" id="mbHexInput" maxlength="6" class="mb-hex" value="DC2626">
              <button type="button" class="mb-apply-col" id="mbBtnApplyColor">应用到选中文字</button>
            </div>
            <div class="mb-pop-sec" style="margin-top:10px">
              <div class="mb-pop-lbl">收藏色（左键应用，右键删除）</div>
              <div class="mb-favs" id="mbFavSwatches"></div>
            </div>
          </div>

          <div class="mb-float-bar hidden" id="mbFloatBar">
            <button type="button" data-fmt="bold" title="加粗"><b>B</b></button>
            <button type="button" data-fmt="italic" title="斜体"><i style="font-family:Georgia,serif">I</i></button>
            <button type="button" data-fmt="underline" title="下划线"><u>U</u></button>
            <button type="button" data-fmt="strike" title="删除线"><s>S</s></button>
            <span class="mb-fsep"></span>
            <button type="button" class="mb-fcol" id="mbFloatTextCol" title="文字颜色"><span>A</span><i id="mbFloatTextBar" style="background:#DC2626"></i></button>
            <button type="button" class="mb-fcol" id="mbFloatBgCol" title="填充底色">${ICO.hl}<i id="mbFloatBgBar" style="background:#FEF08A"></i></button>
            <span class="mb-fsep"></span>
            <div class="mb-fsize-wrap">
              <button type="button" class="mb-fsize-btn" id="mbFloatSizeBtn" title="字号"><span id="mbFloatSizeLabel">15</span><span class="mb-caret">▾</span></button>
              <div class="mb-size-menu hidden" id="mbFloatSizeMenu">
                ${[12, 14, 15, 16, 18, 20, 24].map(n => `<button type="button" data-size="${n}">${n}px</button>`).join('')}
              </div>
            </div>
          </div>

          <div class="mb-workspace mode-split" id="mbWorkspace">
            <div class="mb-edit-pane" id="mbEditPane">
              <textarea id="mbInput" class="mb-textarea" placeholder="在此记录事项便签、表格或网址…&#10;支持 Markdown 表格、自动识别链接与上方样式面板（Ctrl+Enter 快速保存）"></textarea>
            </div>
            <div class="mb-split-divider" id="mbSplitDivider" title="左右拖动调节分栏大小（双击恢复均分）"></div>
            <div class="mb-prev-pane" id="mbPrevPane">
              <div class="mb-prose" id="mbPreview"></div>
            </div>
          </div>

          <div class="mb-links hidden" id="mbLinksBar">
            <span class="mb-links-lbl">链接</span>
            <div class="mb-links-list" id="mbLinksList"></div>
          </div>

          <div class="mb-foot">
            <div class="mb-foot-l">
              <span class="mb-kbd-tip"><kbd>Ctrl</kbd> + <kbd>Enter</kbd> 保存 · <kbd>Ctrl</kbd> + <kbd>\</kbd> 侧边栏</span>
              <span id="mbCharCount" class="mb-char-cnt">0 字</span>
              <span class="mb-toast" id="mbToast"></span>
            </div>
            <div class="mb-foot-r">
              <button type="button" class="mb-save-btn" id="mbBtnSave">添加到待办</button>
            </div>
          </div>
          <div class="mb-resize" id="mbResizeHandle" title="拖拽缩放窗口"></div>
        </section>
      </div>`;

    document.body.appendChild(壳);
    应用分栏比例(态.分栏比, false);
    绑定写板事件(壳);
    构建色板矩阵();
    渲染收藏色();
    return 壳;
  }

  function 应用分栏比例(pct, 持久化 = false) {
    const v = Math.max(18, Math.min(82, Math.round((Number(pct) || 50) * 10) / 10));
    态.分栏比 = v;
    const ws = 找元素('mbWorkspace');
    if (ws && ws.style && typeof ws.style.setProperty === 'function') {
      ws.style.setProperty('--mb-left', `${v}fr`);
      ws.style.setProperty('--mb-right', `${Math.round((100 - v) * 10) / 10}fr`);
    }
    if (持久化) {
      try { localStorage.setItem('memo_split_ratio_v1', String(v)); } catch {}
    }
  }

  function 当前色对象() { return 态.色类型 === 'bg' ? 态.背景色 : 态.文字色; }

  function 记住选区() {
    const inp = 找元素('mbInput');
    if (!inp) return;
    态.选区 = { start: inp.selectionStart ?? inp.value.length, end: inp.selectionEnd ?? inp.value.length };
  }

  function 定位浮窗(pop, anchorBtn) {
    const main = 找元素('mbEditorMain');
    if (!pop || !main) return;
    pop.classList.remove('hidden');
    const mr = main.getBoundingClientRect();
    let left = 12;
    if (anchorBtn) {
      const ar = anchorBtn.getBoundingClientRect();
      left = ar.left - mr.left;
    }
    const maxLeft = Math.max(12, mr.width - pop.offsetWidth - 12);
    pop.style.left = Math.max(12, Math.min(left, maxLeft)) + 'px';
  }

  function 构建色板矩阵() {
    const box = 找元素('mbColorMatrix');
    if (!box) return;
    let html = '';
    for (const l of 亮度行) {
      for (const h of 色相列) {
        const hex = hsl转hex(h, l > 85 ? 85 : 75, l);
        html += `<button type="button" class="mb-ccell" data-hex="${hex}" style="background:#${hex}" title="#${hex}"></button>`;
      }
    }
    for (const hex of ['1C1917', '44403C', '57534E', '78716C', 'A8A29E', 'D6D3D1', 'E7E5E4', 'F5F5F4', 'FEF2F2', 'FEFCE8', 'F0FDF4', 'EFF6FF']) {
      html += `<button type="button" class="mb-ccell" data-hex="${hex}" style="background:#${hex}" title="#${hex}"></button>`;
    }
    box.innerHTML = html;
  }

  function 同步色板UI() {
    const cur = 当前色对象();
    const r = 找元素('mbAlphaRange'), v = 找元素('mbAlphaVal'), h = 找元素('mbHexInput');
    if (r) r.value = String(cur.alpha);
    if (v) v.textContent = cur.alpha + '%';
    if (h) h.value = cur.hex;
    const tCol = hex转rgba(态.文字色.hex, 态.文字色.alpha);
    const bCol = hex转rgba(态.背景色.hex, 态.背景色.alpha);
    for (const id of ['mbTextColorBar', 'mbStyleTextBar', 'mbFloatTextBar']) { const el = 找元素(id); if (el) el.style.background = tCol; }
    for (const id of ['mbBgColorBar', 'mbStyleBgBar', 'mbFloatBgBar']) { const el = 找元素(id); if (el) el.style.background = bCol; }
    document.querySelectorAll('#mbColorPop .mb-cmode-tabs button').forEach(b => b.classList.toggle('active', b.dataset.cmode === 态.色类型));
  }

  function 渲染收藏色() {
    const box = 找元素('mbFavSwatches');
    if (!box) return;
    box.innerHTML = 态.收藏色.map((c, i) => `<button type="button" class="mb-fav" data-idx="${i}" style="background:${hex转rgba(c.hex, c.alpha)}" title="#${c.hex} (${c.alpha}%)"></button>`).join('') +
      `<button type="button" class="mb-fav-add" id="mbAddFavColor" title="收藏当前色">+</button>`;
  }

  function 关全部浮窗() {
    找元素('mbStylePop')?.classList.add('hidden');
    找元素('mbColorPop')?.classList.add('hidden');
    找元素('mbSizeMenu')?.classList.add('hidden');
    找元素('mbFloatSizeMenu')?.classList.add('hidden');
  }

  function 隐藏选区悬浮条() {
    找元素('mbFloatBar')?.classList.add('hidden');
    找元素('mbFloatSizeMenu')?.classList.add('hidden');
  }

  function 显示选区悬浮条(ev) {
    const inp = 找元素('mbInput'), bar = 找元素('mbFloatBar'), main = 找元素('mbEditorMain');
    if (!inp || !bar || !main || 态.视图 === 'preview') return;
    const s = inp.selectionStart ?? 0, e = inp.selectionEnd ?? 0;
    if (e <= s) { 隐藏选区悬浮条(); return; }
    记住选区();
    bar.classList.remove('hidden');
    const mr = main.getBoundingClientRect();
    const ir = inp.getBoundingClientRect();
    const cx = ev && typeof ev.clientX === 'number' ? ev.clientX : (ir.left + Math.min(ir.width / 2, 160));
    const cy = ev && typeof ev.clientY === 'number' ? ev.clientY : (ir.top + 48);
    const bw = bar.offsetWidth || 240, bh = bar.offsetHeight || 36;
    const left = Math.max(12, Math.min(cx - mr.left - bw / 2, mr.width - bw - 12));
    let top = cy - mr.top - bh - 12;
    if (top < 46) top = Math.min(mr.height - bh - 48, cy - mr.top + 18);
    bar.style.left = Math.round(left) + 'px';
    bar.style.top = Math.round(top) + 'px';
  }

  function 压历史(val) {
    if (态.历史[态.历史位] === val) return;
    态.历史 = 态.历史.slice(0, 态.历史位 + 1);
    态.历史.push(val);
    if (态.历史.length > 60) 态.历史.shift();
    态.历史位 = 态.历史.length - 1;
    同步历史按钮();
  }
  function 同步历史按钮() {
    const u = 找元素('mbUndo'), r = 找元素('mbRedo');
    if (u) u.disabled = 态.历史位 <= 0;
    if (r) r.disabled = 态.历史位 >= 态.历史.length - 1;
  }

  function 轻提示(msg) {
    const el = 找元素('mbToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(轻提示._t);
    轻提示._t = setTimeout(() => el.classList.remove('show'), 1600);
  }

  function 设纸张(paper, 持久化 = false) {
    const p = 纸张列表.some(x => x.键 === paper) ? paper : 'pure';
    态.当前纸张 = p;
    const main = 找元素('mbEditorMain');
    if (main) {
      纸张列表.forEach(x => main.classList.remove('paper-' + x.键));
      main.classList.add('paper-' + p);
    }
    document.querySelectorAll('#mbPaperBar .mb-paper-sw').forEach(b => b.classList.toggle('active', b.dataset.paper === p));
    if (持久化 && 态.当前id != null) {
      const m = 态.列表.find(x => x.id === 态.当前id);
      if (m) m.paper = p;
      api('/api/memos/' + 态.当前id, { method: 'PUT', body: { paper: p } }).catch(() => {});
    }
  }

  function 设视图(mode) {
    态.视图 = mode;
    const ws = 找元素('mbWorkspace');
    if (!ws) return;
    ws.classList.remove('mode-edit', 'mode-split', 'mode-preview');
    ws.classList.add('mode-' + mode);
    document.querySelectorAll('#mbViewSeg button').forEach(b => b.classList.toggle('active', b.dataset.view === mode));
    if (mode !== 'edit') 刷新实时预览();
  }

  function 刷新实时预览() {
    const inp = 找元素('mbInput'), pre = 找元素('mbPreview'), cnt = 找元素('mbCharCount');
    if (!inp) return;
    const val = inp.value;
    if (pre) pre.innerHTML = 写板渲染MD(val);
    if (cnt) cnt.textContent = `${val.length} 字`;
    const urls = 提取链接(val);
    const bar = 找元素('mbLinksBar'), list = 找元素('mbLinksList');
    if (bar && list) {
      if (!urls.length) bar.classList.add('hidden');
      else {
        bar.classList.remove('hidden');
        list.innerHTML = urls.map(u => {
          let host = u;
          try { host = new URL(u).hostname.replace(/^www\./, ''); } catch {}
          return `<a href="${转义全(u)}" target="_blank" rel="noopener noreferrer" class="mb-link-pill" title="${转义全(u)}">${转义全(host)} ↗</a>`;
        }).join('');
      }
    }
  }

  function 编辑器输入响应(记历史 = true) {
    const inp = 找元素('mbInput');
    if (!inp) return;
    记住选区();
    if (记历史) 压历史(inp.value);
    刷新实时预览();
  }

  function 取有效选区(inp) {
    const len = inp.value.length;
    const active = document.activeElement === inp;
    const s = Math.max(0, Math.min(len, active ? (inp.selectionStart ?? len) : 态.选区.start));
    const e = Math.max(s, Math.min(len, active ? (inp.selectionEnd ?? len) : 态.选区.end));
    return { s, e };
  }

  function 包裹选区(前, 后, 占位) {
    const inp = 找元素('mbInput');
    if (!inp) return;
    const { s, e } = 取有效选区(inp);
    const 选 = inp.value.slice(s, e) || 占位;
    inp.value = inp.value.slice(0, s) + 前 + 选 + 后 + inp.value.slice(e);
    const ns = s + 前.length, ne = ns + 选.length;
    态.选区 = { start: ns, end: ne };
    inp.focus();
    inp.setSelectionRange(ns, ne);
    编辑器输入响应(true);
  }

  // 智能套用带参数标签（color / bg / size）：支持缓存选区、原地换色不嵌套、跨行逐行包裹、保留 [align] 在外层
  function 应用参数标签(tag, val, 占位, 保持聚焦 = true) {
    const inp = 找元素('mbInput');
    if (!inp) return;
    const { s, e } = 取有效选区(inp);
    const full = inp.value;
    const openRe = new RegExp(`\\[${tag}=[^\\]]+\\]$`);
    const closeStr = `[/${tag}]`;
    const before = full.slice(0, s);
    const after = full.slice(e);

    // 若当前选区正好被同类标签紧贴包裹，直接原地替换色值/字号，方便连续点色块试色
    const bm = before.match(openRe);
    if (bm && after.startsWith(closeStr)) {
      const newOpen = `[${tag}=${val}]`;
      const cutStart = s - bm[0].length;
      inp.value = full.slice(0, cutStart) + newOpen + full.slice(s, e) + after;
      const ns = cutStart + newOpen.length, ne = ns + (e - s);
      态.选区 = { start: ns, end: ne };
      if (保持聚焦) { inp.focus(); inp.setSelectionRange(ns, ne); }
      编辑器输入响应(true);
      return;
    }

    const 选 = full.slice(s, e) || 占位;
    const 套单行 = line => {
      if (!line.trim()) return line;
      const am = line.match(/^(\[align=(?:left|center|right)\])([\s\S]*?)(\[\/align\])$/i);
      if (am) return `${am[1]}[${tag}=${val}]${am[2]}[/${tag}]${am[3]}`;
      return `[${tag}=${val}]${line}[/${tag}]`;
    };
    const 新段 = 选.includes('\n') ? 选.split('\n').map(套单行).join('\n') : 套单行(选);
    inp.value = before + 新段 + after;
    const ns = s + (选.includes('\n') ? 0 : `[${tag}=${val}]`.length);
    const ne = 选.includes('\n') ? (s + 新段.length) : (ns + (选.match(/^\[align=/) ? 选.length : 选.length));
    态.选区 = { start: ns, end: Math.min(inp.value.length, ne) };
    if (保持聚焦) { inp.focus(); inp.setSelectionRange(态.选区.start, 态.选区.end); }
    编辑器输入响应(true);
  }

  function 插行头(前缀) {
    const inp = 找元素('mbInput');
    if (!inp) return;
    const { s } = 取有效选区(inp);
    const 起 = inp.value.lastIndexOf('\n', s - 1) + 1;
    // 切换标题层级时先清理已有 # 前缀
    let 余 = inp.value.slice(起);
    let 偏移 = 前缀.length;
    if (/^#{1,3}\s$/.test(前缀) || 前缀 === '') {
      const m = 余.match(/^#{1,3}\s+/);
      if (m) { 余 = 余.slice(m[0].length); 偏移 -= m[0].length; }
    }
    inp.value = inp.value.slice(0, 起) + 前缀 + 余;
    const pos = Math.max(起, s + 偏移);
    态.选区 = { start: pos, end: pos };
    inp.focus();
    inp.setSelectionRange(pos, pos);
    编辑器输入响应(true);
  }

  function 设行对齐(dir) {
    const inp = 找元素('mbInput');
    if (!inp) return;
    const { s, e } = 取有效选区(inp);
    const 起 = inp.value.lastIndexOf('\n', s - 1) + 1;
    const 止Raw = inp.value.indexOf('\n', e);
    const 止 = 止Raw === -1 ? inp.value.length : 止Raw;
    const 行 = inp.value.slice(起, 止).replace(/^\[align=(?:left|center|right)\]([\s\S]*?)\[\/align\]$/i, '$1');
    const 新行 = dir === 'left' ? 行 : `[align=${dir}]${行 || '对齐文字'}[/align]`;
    inp.value = inp.value.slice(0, 起) + 新行 + inp.value.slice(止);
    态.选区 = { start: 起, end: 起 + 新行.length };
    inp.focus();
    inp.setSelectionRange(起, 起 + 新行.length);
    编辑器输入响应(true);
  }

  function 调缩进(增加) {
    const inp = 找元素('mbInput');
    if (!inp) return;
    const { s, e } = 取有效选区(inp);
    const 起 = inp.value.lastIndexOf('\n', s - 1) + 1;
    const 段 = inp.value.slice(起, e);
    const 新段 = 段.split('\n').map(l => 增加 ? ('  ' + l) : l.replace(/^ {1,2}/, '')).join('\n');
    inp.value = inp.value.slice(0, 起) + 新段 + inp.value.slice(e);
    态.选区 = { start: 起, end: 起 + 新段.length };
    inp.focus();
    inp.setSelectionRange(起, 起 + 新段.length);
    编辑器输入响应(true);
  }

  function 同步胶囊UI() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
      return;
    }
    const 旧胶囊 = 找元素('悬浮备忘胶囊');
    if (旧胶囊 && typeof 旧胶囊.remove === 'function') 旧胶囊.remove();
    const 未完 = 态.列表.filter(m => !m.完成).length;
    const 数标 = 找元素('顶栏待办数');
    if (数标) {
      数标.textContent = String(未完);
      if (数标.classList && typeof 数标.classList.toggle === 'function') {
        数标.classList.toggle('有待办', 未完 > 0);
      }
    }
    const 顶钮 = 找元素('顶栏待办钮');
    if (顶钮 && 顶钮.classList && typeof 顶钮.classList.toggle === 'function') {
      const 壳 = 找元素('悬浮备忘写板');
      const 打开中 = Boolean(壳 && 壳.style && 壳.style.display !== 'none');
      顶钮.classList.toggle('激活', 打开中);
    }
  }

  window.同步悬浮待办胶囊 = function(外部列表) {
    if (Array.isArray(外部列表)) 态.列表 = 外部列表;
    同步胶囊UI();
  };

  function 切换写板最大化() {
    const 壳 = 找元素('悬浮备忘写板');
    const btn = 找元素('mbBtnMax');
    if (!壳) return;
    if (!态.已最大化) {
      态.还原框 = {
        left: 壳.style.left,
        top: 壳.style.top,
        width: 壳.style.width,
        height: 壳.style.height,
      };
      态.已最大化 = true;
      壳.classList.add('is-maximized');
      if (btn) {
        btn.innerHTML = ICO.restore;
        btn.title = '还原窗口大小（双击标题栏）';
      }
    } else {
      态.已最大化 = false;
      壳.classList.remove('is-maximized');
      if (态.还原框) {
        const 原W = parseFloat(态.还原框.width) || 900;
        const 原H = parseFloat(态.还原框.height) || 600;
        const maxW = Math.max(320, window.innerWidth - 20);
        const maxH = Math.max(320, window.innerHeight - 20);
        const 宽 = Math.min(原W, maxW);
        const 高 = Math.min(原H, maxH);
        const 左 = Math.max(10, Math.min(parseFloat(态.还原框.left) || 16, window.innerWidth - 宽 - 10));
        const 顶 = Math.max(10, Math.min(parseFloat(态.还原框.top) || 16, window.innerHeight - 高 - 10));
        壳.style.width = Math.round(宽) + 'px';
        壳.style.height = Math.round(高) + 'px';
        壳.style.left = Math.round(左) + 'px';
        壳.style.top = Math.round(顶) + 'px';
      }
      if (btn) {
        btn.innerHTML = ICO.max;
        btn.title = '放大窗口（双击标题栏）';
      }
    }
  }

  function 渲染侧栏列表() {
    const 未完 = 态.列表.filter(m => !m.完成).length;
    const badge = 找元素('mbPendingBadge');
    if (badge) badge.textContent = `${未完} 项未完成`;
    同步胶囊UI();

    const box = 找元素('mbMemoList');
    if (!box) return;
    const q = 态.搜索.trim().toLowerCase();
    const 过滤 = 态.列表.filter(m => {
      if (态.筛选 === 'pending' && m.完成) return false;
      if (态.筛选 === 'completed' && !m.完成) return false;
      if (q && !String(m.内容 || '').toLowerCase().includes(q)) return false;
      return true;
    });
    if (!过滤.length) {
      box.innerHTML = '<div class="mb-list-empty">暂无匹配的备忘</div>';
      return;
    }
    box.innerHTML = 过滤.map(m => {
      const act = m.id === 态.当前id;
      return `<div class="mb-item${act ? ' active' : ''}${m.完成 ? ' done' : ''}" data-id="${m.id}">
        <button type="button" class="mb-chk${m.完成 ? ' checked' : ''}" data-act="toggle" data-id="${m.id}" title="标记完成">
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.5 6.5 5 9 9.5 3.5"/></svg>
        </button>
        <div class="mb-item-body">
          <div class="mb-item-title">${转义全(提取纯标题(m.内容))}</div>
          <div class="mb-item-date">${转义全((m.日期 || '').slice(5) || '—')}</div>
        </div>
        <button type="button" class="mb-item-del" data-act="del" data-id="${m.id}" title="删除">×</button>
      </div>`;
    }).join('');
  }

  async function 如有改动先自动保存() {
    const inp = 找元素('mbInput');
    if (!inp || 态.当前id == null) return;
    const val = inp.value.trim();
    if (val && val !== String(态.原内容 || '').trim()) {
      await api('/api/memos/' + 态.当前id, { method: 'PUT', body: { 内容: val, paper: 态.当前纸张 } }).catch(() => {});
      const m = 态.列表.find(x => x.id === 态.当前id);
      if (m) { m.内容 = val; m.paper = 态.当前纸张; }
      态.原内容 = val;
      if (typeof 全局 !== 'undefined' && 全局) 全局.备忘录 = 态.列表;
      同步胶囊UI();
    }
  }

  async function 选中备忘(id) {
    if (态.当前id !== id) await 如有改动先自动保存();
    const m = 态.列表.find(x => x.id === id);
    if (!m) return;
    态.当前id = m.id;
    态.原内容 = m.内容 || '';
    const inp = 找元素('mbInput');
    if (inp) inp.value = m.内容 || '';
    设纸张(m.paper || 'pure', false);
    态.历史 = [m.内容 || ''];
    态.历史位 = 0;
    同步历史按钮();
    const btn = 找元素('mbBtnSave');
    if (btn) btn.textContent = '保存修改';
    渲染侧栏列表();
    刷新实时预览();
    if (是窄屏写板()) {
      态.侧栏收起 = true;
      找元素('mbSidebar')?.classList.add('is-collapsed');
    }
  }

  async function 新建备忘模式() {
    await 如有改动先自动保存();
    态.当前id = null;
    态.原内容 = '';
    const inp = 找元素('mbInput');
    if (inp) inp.value = '';
    设纸张('pure', false);
    态.历史 = [''];
    态.历史位 = 0;
    同步历史按钮();
    const btn = 找元素('mbBtnSave');
    if (btn) btn.textContent = '添加到待办';
    if (态.视图 === 'preview' || (是窄屏写板() && 态.视图 === 'split')) 设视图(是窄屏写板() ? 'edit' : 'split');
    渲染侧栏列表();
    刷新实时预览();
    if (是窄屏写板()) {
      态.侧栏收起 = true;
      找元素('mbSidebar')?.classList.add('is-collapsed');
    }
    inp?.focus();
  }

  async function 保存当前备忘() {
    const inp = 找元素('mbInput');
    const 内容 = (inp ? inp.value : '').trim();
    if (!内容) { inp?.focus(); return; }
    if (态.当前id != null) {
      const r = await api('/api/memos/' + 态.当前id, { method: 'PUT', body: { 内容, paper: 态.当前纸张 } });
      if (r && r.错误) { 提示(r.错误); return; }
      态.原内容 = 内容;
      轻提示('已保存修改');
    } else {
      const r = await api('/api/memos', { method: 'POST', body: { 内容 } });
      if (r && r.错误) { 提示(r.错误); return; }
      if (态.当前纸张 !== 'pure' && r && r.id) {
        await api('/api/memos/' + r.id, { method: 'PUT', body: { paper: 态.当前纸张 } }).catch(() => {});
      }
      态.当前id = r.id;
      态.原内容 = 内容;
      const btn = 找元素('mbBtnSave');
      if (btn) btn.textContent = '保存修改';
      轻提示('已添加到待办');
    }
    await 拉取最新备忘();
  }

  async function 拉取最新备忘() {
    const 列表 = await api('/api/memos').catch(() => null);
    if (Array.isArray(列表)) {
      态.列表 = 列表;
      if (typeof 全局 !== 'undefined' && 全局) 全局.备忘录 = 列表;
    }
    渲染侧栏列表();
  }

  function 绑定写板事件(壳) {
    // 拖拽与缩放状态挂载在模块级「态」上，避免关闭重开后旧全局监听持有已销毁闭包
    态.拖中 = false; 态.缩中 = false; 态.分栏拖中 = false; 态.偏X = 0; 态.偏Y = 0; 态.始W = 0; 态.始H = 0; 态.始X = 0; 态.始Y = 0;
    找元素('mbDragHead').addEventListener('mousedown', e => {
      if (态.已最大化) return;
      if (e.button !== 0 || e.target.closest('button')) return;
      态.拖中 = true;
      const r = 壳.getBoundingClientRect();
      壳.style.left = r.left + 'px'; 壳.style.top = r.top + 'px';
      态.偏X = e.clientX - r.left; 态.偏Y = e.clientY - r.top;
      document.body.style.cursor = 'grabbing';
    });
    找元素('mbDragHead').addEventListener('dblclick', e => {
      if (e.target.closest('button')) return;
      切换写板最大化();
    });
    找元素('mbResizeHandle').addEventListener('mousedown', e => {
      if (态.已最大化) return;
      e.preventDefault(); e.stopPropagation();
      态.缩中 = true;
      const r = 壳.getBoundingClientRect();
      态.始W = r.width; 态.始H = r.height; 态.始X = e.clientX; 态.始Y = e.clientY;
      document.body.style.cursor = 'nwse-resize';
    });
    const divEl = 找元素('mbSplitDivider');
    if (divEl) {
      divEl.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        态.分栏拖中 = true;
        divEl.classList.add('is-dragging');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
      });
      divEl.addEventListener('dblclick', e => {
        e.stopPropagation();
        应用分栏比例(50, true);
      });
    }
    if (!态.已绑定全局) {
      态.已绑定全局 = true;
      window.addEventListener('mousemove', e => {
        const w = 找元素('悬浮备忘写板');
        if (!w) return;
        if (态.拖中) {
          w.style.left = Math.max(-w.offsetWidth + 120, Math.min(window.innerWidth - 120, e.clientX - 态.偏X)) + 'px';
          w.style.top = Math.max(8, Math.min(window.innerHeight - 52, e.clientY - 态.偏Y)) + 'px';
        } else if (态.缩中) {
          w.style.width = Math.max(560, Math.min(window.innerWidth - 20, 态.始W + (e.clientX - 态.始X))) + 'px';
          w.style.height = Math.max(420, Math.min(window.innerHeight - 20, 态.始H + (e.clientY - 态.始Y))) + 'px';
        } else if (态.分栏拖中) {
          const ws = 找元素('mbWorkspace');
          if (ws) {
            const rect = ws.getBoundingClientRect();
            if (rect.width > 80) {
              const minPx = Math.min(130, rect.width * 0.22);
              const x = Math.max(minPx, Math.min(rect.width - minPx, e.clientX - rect.left));
              const pct = Math.round((x / rect.width) * 1000) / 10;
              应用分栏比例(pct, false);
            }
          }
        }
      });
      window.addEventListener('mouseup', () => {
        if (态.拖中 || 态.缩中 || 态.分栏拖中) {
          const 刚分栏 = 态.分栏拖中;
          态.拖中 = false; 态.缩中 = false; 态.分栏拖中 = false;
          document.body.style.cursor = '';
          document.body.style.userSelect = '';
          找元素('mbSplitDivider')?.classList.remove('is-dragging');
          if (刚分栏) 应用分栏比例(态.分栏比, true);
        }
      });
      document.addEventListener('click', e => {
        if (!e.target.closest('#mbStylePop') && !e.target.closest('#mbColorPop') && !e.target.closest('#mbBtnStylePop') && !e.target.closest('#mbBtnTextColor') && !e.target.closest('#mbBtnBgColor') && !e.target.closest('#mbFloatBar')) {
          关全部浮窗();
        }
        if (!e.target.closest('#mbFloatBar') && !e.target.closest('#mbInput') && !e.target.closest('#mbColorPop')) {
          隐藏选区悬浮条();
        }
      });
      window.addEventListener('keydown', e => {
        if (e.key === 'Escape') { 关全部浮窗(); 隐藏选区悬浮条(); }
        if ((e.ctrlKey || e.metaKey) && e.key === '\\' && 找元素('悬浮备忘写板')?.style.display !== 'none') {
          e.preventDefault();
          态.侧栏收起 = !态.侧栏收起;
          找元素('mbSidebar')?.classList.toggle('is-collapsed', 态.侧栏收起);
        }
      });
    }

    // 防止点工具栏/浮窗/选区悬浮条按钮抢走 textarea 选区
    for (const id of ['mbToolbar', 'mbStylePop', 'mbColorPop', 'mbFloatBar']) {
      找元素(id).addEventListener('mousedown', e => {
        if (!e.target.closest('input')) {
          记住选区();
          e.preventDefault();
        }
      });
    }

    // 头部按钮
    找元素('mbBtnSidebar').onclick = () => { 态.侧栏收起 = !态.侧栏收起; 找元素('mbSidebar')?.classList.toggle('is-collapsed', 态.侧栏收起); };
    找元素('mbBtnNew').onclick = () => 新建备忘模式();
    找元素('mbViewSeg').onclick = e => { const b = e.target.closest('button[data-view]'); if (b) 设视图(b.dataset.view); };
    找元素('mbBtnMax').onclick = () => 切换写板最大化();
    找元素('mbBtnClose').onclick = async () => {
      await 如有改动先自动保存();
      关全部浮窗();
      隐藏选区悬浮条();
      壳.style.display = 'none';
      同步胶囊UI();
    };

    // 侧栏搜索/筛选/列表点击
    找元素('mbSearch').oninput = e => { 态.搜索 = e.target.value; 渲染侧栏列表(); };
    找元素('mbFilterBar').onclick = e => {
      const b = e.target.closest('button[data-filter]');
      if (!b) return;
      态.筛选 = b.dataset.filter;
      document.querySelectorAll('#mbFilterBar button').forEach(x => x.classList.toggle('active', x === b));
      渲染侧栏列表();
    };
    找元素('mbMemoList').onclick = async e => {
      const actBtn = e.target.closest('[data-act]');
      if (actBtn) {
        e.stopPropagation();
        const id = Number(actBtn.dataset.id);
        if (actBtn.dataset.act === 'toggle') {
          const m = 态.列表.find(x => x.id === id);
          if (!m) return;
          const r = await api('/api/memos/' + id, { method: 'PUT', body: { 完成: !m.完成 } });
          if (!r || r.错误) { 提示((r && r.错误) || '更新备忘失败'); return; }
          await 拉取最新备忘();
        } else if (actBtn.dataset.act === 'del') {
          const r = await api('/api/memos/' + id, { method: 'DELETE' });
          if (!r || r.错误) { 提示((r && r.错误) || '删除备忘失败'); return; }
          if (态.当前id === id) { 态.当前id = null; 态.原内容 = ''; }
          await 拉取最新备忘();
          if (态.当前id == null) {
            if (态.列表.length) 选中备忘(态.列表[0].id);
            else 新建备忘模式();
          }
        }
        return;
      }
      const item = e.target.closest('.mb-item[data-id]');
      if (item) 选中备忘(Number(item.dataset.id));
    };

    // 撤销 / 重做
    找元素('mbUndo').onclick = () => { if (态.历史位 > 0) { 态.历史位--; 找元素('mbInput').value = 态.历史[态.历史位]; 编辑器输入响应(false); 同步历史按钮(); } };
    找元素('mbRedo').onclick = () => { if (态.历史位 < 态.历史.length - 1) { 态.历史位++; 找元素('mbInput').value = 态.历史[态.历史位]; 编辑器输入响应(false); 同步历史按钮(); } };

    const 执行格式 = fmt => {
      if (fmt === 'bold') 包裹选区('**', '**', '加粗文字');
      else if (fmt === 'italic') 包裹选区('*', '*', '斜体文字');
      else if (fmt === 'underline') 包裹选区('<u>', '</u>', '下划线文字');
      else if (fmt === 'strike') 包裹选区('~~', '~~', '删除线文字');
      else if (fmt === 'h1') 插行头('# ');
      else if (fmt === 'h2') 插行头('## ');
      else if (fmt === 'h3') 插行头('### ');
      else if (fmt === 'body') 插行头('');
      else if (fmt === 'small') 包裹选区('<small>', '</small>', '小字说明');
      else if (fmt === 'todo') 插行头('- [ ] ');
      else if (fmt === 'ul') 插行头('- ');
      else if (fmt === 'ol') 插行头('1. ');
      else if (fmt === 'indent') 调缩进(true);
      else if (fmt === 'outdent') 调缩进(false);
      else if (fmt === 'table') 包裹选区('\n| 项目 | 金额 | 备注 |\n| --- | --- | --- |\n| ', ' | 0 | |\n', '示例');
      else if (fmt === 'link') 包裹选区('[', '](https://)', '链接文字');
      else if (fmt === 'align-left') 设行对齐('left');
      else if (fmt === 'align-center') 设行对齐('center');
      else if (fmt === 'align-right') 设行对齐('right');
    };

    const 应用字号 = sz => {
      const n = Number(sz);
      if (!n) return;
      态.当前字号 = n;
      for (const id of ['mbSizeLabel', 'mbFloatSizeLabel']) { const el = 找元素(id); if (el) el.textContent = String(n); }
      const inp = 找元素('mbInput');
      const { s, e: end } = 取有效选区(inp);
      if (end > s) {
        应用参数标签('size', String(n), '字号文字', true);
      } else {
        if (inp) inp.style.fontSize = n + 'px';
        const pre = 找元素('mbPreview');
        if (pre) pre.style.fontSize = n + 'px';
      }
      找元素('mbSizeMenu')?.classList.add('hidden');
      找元素('mbFloatSizeMenu')?.classList.add('hidden');
    };

    找元素('mbToolbar').onclick = e => { const b = e.target.closest('[data-fmt]'); if (b) 执行格式(b.dataset.fmt); };
    找元素('mbStylePop').onclick = e => {
      if (e.target.closest('#mbStylePopTextCol')) { e.stopPropagation(); 态.色类型 = 'text'; 同步色板UI(); 关全部浮窗(); 定位浮窗(找元素('mbColorPop'), 找元素('mbBtnTextColor')); return; }
      if (e.target.closest('#mbStylePopBgCol')) { e.stopPropagation(); 态.色类型 = 'bg'; 同步色板UI(); 关全部浮窗(); 定位浮窗(找元素('mbColorPop'), 找元素('mbBtnBgColor')); return; }
      if (e.target.closest('#mbSizeBtn')) { e.stopPropagation(); 找元素('mbSizeMenu')?.classList.toggle('hidden'); return; }
      const szBtn = e.target.closest('#mbSizeMenu [data-size]');
      if (szBtn) { e.stopPropagation(); 应用字号(szBtn.dataset.size); return; }
      const b = e.target.closest('[data-fmt]');
      if (b) {
        if (b.closest('.mb-preset-row')) {
          document.querySelectorAll('#mbStylePop .mb-preset-row button').forEach(x => x.classList.toggle('active', x === b));
        }
        执行格式(b.dataset.fmt);
        return;
      }
      const sw = e.target.closest('[data-paper]');
      if (sw) 设纸张(sw.dataset.paper, true);
    };

    // Word 风格选中文字悬浮迷你工具条
    找元素('mbFloatBar').onclick = e => {
      e.stopPropagation();
      if (e.target.closest('#mbFloatTextCol')) {
        态.色类型 = 'text'; 同步色板UI(); 关全部浮窗();
        定位浮窗(找元素('mbColorPop'), 找元素('mbFloatTextCol'));
        return;
      }
      if (e.target.closest('#mbFloatBgCol')) {
        态.色类型 = 'bg'; 同步色板UI(); 关全部浮窗();
        定位浮窗(找元素('mbColorPop'), 找元素('mbFloatBgCol'));
        return;
      }
      if (e.target.closest('#mbFloatSizeBtn')) {
        找元素('mbFloatSizeMenu')?.classList.toggle('hidden');
        return;
      }
      const szBtn = e.target.closest('#mbFloatSizeMenu [data-size]');
      if (szBtn) { 应用字号(szBtn.dataset.size); return; }
      const b = e.target.closest('[data-fmt]');
      if (b) { 执行格式(b.dataset.fmt); }
    };
    找元素('mbBtnStylePop').onclick = e => {
      e.stopPropagation();
      const pop = 找元素('mbStylePop');
      const open = pop.classList.contains('hidden');
      关全部浮窗();
      if (open) 定位浮窗(pop, 找元素('mbBtnStylePop'));
    };
    找元素('mbCloseStylePop').onclick = 关全部浮窗;
    找元素('mbBtnTextColor').onclick = e => {
      e.stopPropagation();
      const pop = 找元素('mbColorPop');
      const open = pop.classList.contains('hidden') || 态.色类型 !== 'text';
      态.色类型 = 'text';
      同步色板UI();
      关全部浮窗();
      if (open) 定位浮窗(pop, 找元素('mbBtnTextColor'));
    };
    找元素('mbBtnBgColor').onclick = e => {
      e.stopPropagation();
      const pop = 找元素('mbColorPop');
      const open = pop.classList.contains('hidden') || 态.色类型 !== 'bg';
      态.色类型 = 'bg';
      同步色板UI();
      关全部浮窗();
      if (open) 定位浮窗(pop, 找元素('mbBtnBgColor'));
    };
    找元素('mbCloseColorPop').onclick = 关全部浮窗;

    const 应用当前颜色 = (关闭弹窗 = false) => {
      const cur = 当前色对象();
      const val = hex转rgba(cur.hex, cur.alpha);
      if (态.色类型 === 'bg') 应用参数标签('bg', val, '高亮文字', true);
      else 应用参数标签('color', val, '彩色文字', true);
      if (关闭弹窗) 关全部浮窗();
    };

    找元素('mbColorPop').onclick = e => {
      const tab = e.target.closest('[data-cmode]');
      if (tab) { 态.色类型 = tab.dataset.cmode; 同步色板UI(); return; }
      const cell = e.target.closest('.mb-ccell');
      if (cell) {
        当前色对象().hex = cell.dataset.hex;
        同步色板UI();
        应用当前颜色(false); // 点击色块立即实时换色，方便连续试色
        return;
      }
      if (e.target.closest('#mbAddFavColor')) {
        const cur = 当前色对象();
        if (态.收藏色.length >= 14) 态.收藏色.pop();
        态.收藏色.unshift({ hex: cur.hex, alpha: cur.alpha });
        try { localStorage.setItem('memo_fav_colors_v1', JSON.stringify(态.收藏色)); } catch {}
        渲染收藏色();
        return;
      }
      const fav = e.target.closest('.mb-fav');
      if (fav) {
        const c = 态.收藏色[Number(fav.dataset.idx)];
        if (c) {
          当前色对象().hex = c.hex; 当前色对象().alpha = c.alpha;
          同步色板UI();
          应用当前颜色(true);
        }
      }
    };
    找元素('mbFavSwatches').oncontextmenu = e => {
      const fav = e.target.closest('.mb-fav');
      if (!fav) return;
      e.preventDefault();
      态.收藏色.splice(Number(fav.dataset.idx), 1);
      try { localStorage.setItem('memo_fav_colors_v1', JSON.stringify(态.收藏色)); } catch {}
      渲染收藏色();
    };
    找元素('mbAlphaRange').oninput = e => {
      当前色对象().alpha = Number(e.target.value);
      同步色板UI();
      // 若当前选区已在颜色标签内，拖动透明度直接实时预览
      const inp = 找元素('mbInput');
      if (inp && 态.选区.end > 态.选区.start) {
        const tag = 态.色类型 === 'bg' ? 'bg' : 'color';
        const before = inp.value.slice(0, 态.选区.start);
        const after = inp.value.slice(态.选区.end);
        if (new RegExp(`\\[${tag}=[^\\]]+\\]$`).test(before) && after.startsWith(`[/${tag}]`)) {
          应用当前颜色(false);
        }
      }
    };
    找元素('mbHexInput').oninput = e => {
      const clean = e.target.value.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
      if (clean.length === 6) { 当前色对象().hex = clean; 同步色板UI(); }
    };
    找元素('mbBtnApplyColor').onclick = () => 应用当前颜色(true);

    // 编辑器实时输入、选区记忆、滚动同步与预览勾选待办
    const inp = 找元素('mbInput');
    const prevPane = 找元素('mbPrevPane');
    inp.addEventListener('input', () => { 编辑器输入响应(true); 隐藏选区悬浮条(); });
    inp.addEventListener('compositionend', () => 编辑器输入响应(true));
    inp.addEventListener('keyup', e => { 记住选区(); if (e.shiftKey) 显示选区悬浮条(); else if (inp.selectionStart === inp.selectionEnd) 隐藏选区悬浮条(); });
    inp.addEventListener('mouseup', e => { 记住选区(); setTimeout(() => 显示选区悬浮条(e), 0); });
    inp.addEventListener('select', 记住选区);
    inp.addEventListener('scroll', () => {
      if (!prevPane || 态.视图 !== 'split') return;
      const maxE = inp.scrollHeight - inp.clientHeight;
      const maxP = prevPane.scrollHeight - prevPane.clientHeight;
      if (maxE > 0 && maxP > 0) prevPane.scrollTop = (inp.scrollTop / maxE) * maxP;
    });
    inp.onkeydown = e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); 保存当前备忘(); }
      else if (e.key === 'Tab') { e.preventDefault(); 调缩进(!e.shiftKey); }
    };
    找元素('mbPreview').onclick = e => {
      const chk = e.target.closest('[data-todo-line]');
      if (!chk) return;
      const idx = Number(chk.dataset.todoLine);
      const lines = inp.value.split('\n');
      if (lines[idx]) {
        lines[idx] = lines[idx].replace(/^(\s*[-*]\s+\[)([ xX])(\]\s+)/, (_, a, b, c) => a + (b.toLowerCase() === 'x' ? ' ' : 'x') + c);
        inp.value = lines.join('\n');
        编辑器输入响应(true);
      }
    };
    找元素('mbBtnSave').onclick = () => 保存当前备忘();
  }

  window.打开悬浮备忘写板 = async function(编辑id = null) {
    let 壳 = 找元素('悬浮备忘写板');
    if (!壳) 壳 = 构建窗口DOM();
    壳.style.display = 'flex';
    if (是窄屏写板()) {
      态.侧栏收起 = true;
      找元素('mbSidebar')?.classList.add('is-collapsed');
    }
    同步胶囊UI();
    await 拉取最新备忘();
    同步色板UI();
    if (是窄屏写板() && (!态.视图 || 态.视图 === 'split')) 态.视图 = 'edit';
    设视图(态.视图 || 'split');
    if (编辑id != null && 态.列表.some(m => m.id === 编辑id)) {
      await 选中备忘(编辑id);
    } else if (态.当前id != null && 态.列表.some(m => m.id === 态.当前id)) {
      await 选中备忘(态.当前id);
    } else if (态.列表.length > 0) {
      await 选中备忘(态.列表[0].id);
    } else {
      await 新建备忘模式();
    }
  };

  window.切换悬浮备忘写板 = async function() {
    const 壳 = 找元素('悬浮备忘写板');
    if (壳 && 壳.style && 壳.style.display !== 'none') {
      await 如有改动先自动保存();
      关全部浮窗();
      隐藏选区悬浮条();
      壳.style.display = 'none';
      同步胶囊UI();
      return;
    }
    await window.打开悬浮备忘写板();
  };
})();
