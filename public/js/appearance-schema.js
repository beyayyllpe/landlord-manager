/* 前后端共享的外观配置 Schema（单一数据源，零构建兼容 Node 与浏览器） */
(function (root) {
  'use strict';

  const 外观配置Schema = {
    // ===== 工作台外观 (group: 'app') =====
    theme:         { group: 'app', type: 'string',  default: '跟随系统' },
    compact:       { group: 'app', type: 'boolean', default: false },
    reduceMotion:  { group: 'app', type: 'boolean', default: false },
    cardRadius:    { group: 'app', type: 'number',  default: 12,  min: 0,  max: 32,  hint: '推荐 8–16px' },
    fontScale:     { group: 'app', type: 'number',  default: 100, min: 75, max: 150, hint: '推荐 95%–110%' },
    appBrightness: { group: 'app', type: 'number',  default: 100, min: 0,  max: 200, hint: '推荐 85%–115%' },
    appBlur:       { group: 'app', type: 'number',  default: 0,   min: 0,  max: 30,  hint: '推荐 0–8px' },
    appGlass:      { group: 'app', type: 'number',  default: 72,  min: 0,  max: 100, hint: '推荐 65%–85%' },
    appTextMode:   { group: 'app', type: 'enum',    default: 'auto',   values: ['auto', 'dark', 'light'] },
    appBgPos:      { group: 'app', type: 'enum',    default: 'center', values: ['top', 'center', 'bottom'] },

    // ===== 登录页外观 (group: 'login') =====
    bgFit:           { group: 'login', type: 'enum',    default: 'fill', values: ['fill', 'fit'] },
    overlay:         { group: 'login', type: 'number',  default: 35,  min: 0,  max: 100, hint: '推荐 20%–45%' },
    bgBlur:          { group: 'login', type: 'number',  default: 0,   min: 0,  max: 30,  hint: '推荐 0–12px' },
    blur:            { group: 'login', type: 'number',  default: 10,  min: 0,  max: 40,  hint: '推荐 8–16px' },
    autoContrast:    { group: 'login', type: 'boolean', default: true },
    logoSize:        { group: 'login', type: 'number',  default: 100, min: 10, max: 400, hint: '推荐 80%–140%' },
    logoTint:        { group: 'login', type: 'string',  default: '' },
    logoStroke:      { group: 'login', type: 'number',  default: 0,   min: 0,  max: 20,  optional: true },
    logoShadow:      { group: 'login', type: 'number',  default: 0,   min: 0,  max: 40,  optional: true },
    titleY:          { group: 'login', type: 'number',  default: 24,  min: 0,  max: 100, hint: '推荐 18%–32%' },
    formY:           { group: 'login', type: 'number',  default: 62,  min: 0,  max: 100, hint: '推荐 48%–62%' },
    formStyle:       { group: 'login', type: 'enum',    default: 'glass', values: ['glass', 'solid', 'outline', 'minimal'] },
    formWidth:       { group: 'login', type: 'number',  default: 320, min: 180, max: 600, hint: '推荐 300–380px' },
    inputRadius:     { group: 'login', type: 'number',  default: 23,  min: 0,  max: 40,  hint: '推荐 10–24px' },
    btnText:         { group: 'login', type: 'string',  default: '登 录' },
    textColor:       { group: 'login', type: 'string',  default: '#ffffff' },
    textWeight:      { group: 'login', type: 'string',  default: '500' },
    textShadow:      { group: 'login', type: 'number',  default: 8,   min: 0,  max: 40 },
    textStroke:      { group: 'login', type: 'number',  default: 0,   min: 0,  max: 20,  optional: true },
    textStrokeColor: { group: 'login', type: 'string',  default: '#000000', optional: true },
    subSize:         { group: 'login', type: 'number',  default: 13,  min: 8,  max: 48,  optional: true },
    subTracking:     { group: 'login', type: 'number',  default: 18,  min: -20, max: 200, optional: true },
    texts: {
      group: 'login',
      type: 'array',
      maxItems: 10,
      default: [
        { text: 'Rental Keeper', line: true, color: '#ffffff', y: 34, x: 50, size: 13, tracking: 42 },
        { text: 'Property · Billing · Occupancy', line: false, color: '#ffffff', y: 39, x: 50, size: 12, tracking: 18 }
      ]
    },
    dividers: { group: 'login', type: 'array', maxItems: 10, default: [] },
    widgets: {
      group: 'login',
      type: 'object',
      default: {
        clock: { on: false, style: 'dial', color: '#ffffff', y: 14, x: 50, size: 100 },
        lunar: { mode: 'hide', solarTerm: true, color: '#ffffff', y: 26, x: 50, size: 100 }
      }
    },
    customCss: { group: 'login', type: 'string', default: '' }
  };

  function 深拷贝值(v) {
    if (v === null || typeof v !== 'object') return v;
    return JSON.parse(JSON.stringify(v));
  }

  function 创建默认外观配置(当前主题) {
    const out = {};
    for (const [k, def] of Object.entries(外观配置Schema)) {
      if (def.optional) continue;
      out[k] = 深拷贝值(def.default);
    }
    if (当前主题) out.theme = 当前主题;
    return out;
  }

  function 获取外观分组键(分组) {
    const keys = Object.keys(外观配置Schema);
    if (分组 === 'app' || 分组 === 'login') {
      return keys.filter(k => 外观配置Schema[k].group === 分组);
    }
    return keys;
  }

  function 获取外观推荐提示表() {
    const hints = {};
    for (const [k, def] of Object.entries(外观配置Schema)) {
      if (def.hint) hints[k] = def.hint;
    }
    return hints;
  }

  function 安全色值(v, 默认值 = '#ffffff') {
    const s = String(v == null ? '' : v).trim();
    if (!s) return 默认值;
    if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
    if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/.test(s)) return s;
    return 默认值;
  }
  function 夹数(v, min, max, def) {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.min(max, Math.max(min, n));
  }
  function 清洗自定义CSS(s) {
    return String(s == null ? '' : s)
      .slice(0, 4000)
      .replace(/<\s*\/?\s*style[^>]*>/gi, '')
      .replace(/<\s*\/?\s*script[^>]*>/gi, '')
      .replace(/@import\b[^;{}]*;?/gi, '')
      .replace(/url\(\s*['"]?\s*(?:https?:|\/\/)[^)]*\)/gi, 'none')
      .replace(/expression\s*\(/gi, '')
      .replace(/javascript\s*:/gi, '');
  }

  function 规范化外观配置(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const 净 = {};
    const 色值键 = new Set(['logoTint', 'textColor', 'textStrokeColor']);
    const 字重白名单 = new Set(['300', '400', '500', '600', '700', 'normal', 'bold']);
    const 时钟样式白名单 = new Set(['dial', 'digital', 'minimal', 'flip', 'classic']);
    const 农历模式白名单 = new Set(['hide', 'full', 'date']);
    for (const [k, def] of Object.entries(外观配置Schema)) {
      if (!(k in raw)) continue;
      const val = raw[k];
      if (def.type === 'number') {
        const n = Number(val);
        if (!Number.isFinite(n)) continue;
        let clamped = n;
        if (typeof def.min === 'number') clamped = Math.max(def.min, clamped);
        if (typeof def.max === 'number') clamped = Math.min(def.max, clamped);
        净[k] = clamped;
      } else if (def.type === 'enum') {
        净[k] = def.values.includes(val) ? val : def.default;
      } else if (def.type === 'boolean') {
        净[k] = Boolean(val);
      } else if (k === 'texts' && Array.isArray(val)) {
        净[k] = val.slice(0, def.maxItems || 10).filter(t => t && typeof t === 'object').map(t => ({
          text: String(t.text == null ? '' : t.text).slice(0, 120),
          line: Boolean(t.line),
          color: 安全色值(t.color, '#ffffff'),
          x: 夹数(t.x, 0, 100, 50),
          y: 夹数(t.y, 0, 100, 36),
          size: 夹数(t.size, 8, 72, 13),
          tracking: 夹数(t.tracking, -20, 200, 18),
        }));
      } else if (k === 'dividers' && Array.isArray(val)) {
        净[k] = val.slice(0, def.maxItems || 10).filter(d => d && typeof d === 'object').map(d => ({
          ...d,
          color: 安全色值(d.color, '#ffffff'),
          x: 夹数(d.x, 0, 100, 50),
          y: 夹数(d.y, 0, 100, 50),
          width: 夹数(d.width, 10, 100, 60),
          opacity: 夹数(d.opacity, 0, 100, 45),
        }));
      } else if (k === 'widgets' && val && typeof val === 'object' && !Array.isArray(val)) {
        const c = (val.clock && typeof val.clock === 'object') ? val.clock : {};
        const l = (val.lunar && typeof val.lunar === 'object') ? val.lunar : {};
        净[k] = {
          clock: {
            on: Boolean(c.on),
            style: 时钟样式白名单.has(String(c.style || '')) ? String(c.style) : 'dial',
            color: 安全色值(c.color, '#ffffff'),
            x: 夹数(c.x, 0, 100, 50),
            y: 夹数(c.y, 0, 100, 14),
            size: 夹数(c.size, 40, 250, 100),
          },
          lunar: {
            mode: 农历模式白名单.has(String(l.mode || '')) ? String(l.mode) : 'hide',
            solarTerm: l.solarTerm !== false,
            color: 安全色值(l.color, '#ffffff'),
            x: 夹数(l.x, 0, 100, 50),
            y: 夹数(l.y, 0, 100, 26),
            size: 夹数(l.size, 40, 250, 100),
          }
        };
      } else if (k === 'textWeight') {
        净[k] = 字重白名单.has(String(val)) ? String(val) : def.default;
      } else if (色值键.has(k)) {
        净[k] = val ? 安全色值(val, def.default || '') : '';
      } else if (k === 'customCss') {
        净[k] = 清洗自定义CSS(val);
      } else {
        净[k] = val == null ? '' : String(val).slice(0, 200);
      }
    }
    return 净;
  }

  const exported = {
    外观配置Schema,
    创建默认外观配置,
    获取外观分组键,
    获取外观推荐提示表,
    规范化外观配置,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
  if (root && typeof root === 'object') {
    Object.assign(root, exported);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
