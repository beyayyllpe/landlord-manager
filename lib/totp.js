'use strict';

const crypto = require('crypto');

const BASE32_表 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32编码(buf) {
  let bits = 0;
  let val = 0;
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    val = (val << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_表[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_表[(val << (5 - bits)) & 31];
  }
  return out;
}

function base32解码(str) {
  const clean = String(str || '').toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let val = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_表.indexOf(clean[i]);
    if (idx === -1) continue;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function 生成TOTP密钥(字节数 = 20) {
  return base32编码(crypto.randomBytes(Math.max(10, Number(字节数) || 20)));
}

function 计算TOTP步长(时间戳ms = Date.now(), 步长秒 = 30) {
  return Math.floor(Math.floor(时间戳ms / 1000) / 步长秒);
}

function 计算TOTP码(base32Secret, 时间戳ms = Date.now(), 步长秒 = 30) {
  const key = base32解码(base32Secret);
  if (!key.length) return '';
  const step = 计算TOTP步长(时间戳ms, 步长秒);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[offset] & 0x7f) << 24)
    | ((hmac[offset + 1] & 0xff) << 16)
    | ((hmac[offset + 2] & 0xff) << 8)
    | (hmac[offset + 3] & 0xff);
  return String(bin % 1000000).padStart(6, '0');
}

function 定长比较(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function 校验TOTP码(base32Secret, 输入码, 容差窗口 = 1, 步长秒 = 30, 时间戳ms = Date.now()) {
  const code = String(输入码 || '').replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(code)) return { ok: false, step: 0 };
  const baseStep = 计算TOTP步长(时间戳ms, 步长秒);
  for (let d = -容差窗口; d <= 容差窗口; d++) {
    const tMs = (baseStep + d) * 步长秒 * 1000;
    const expected = 计算TOTP码(base32Secret, tMs, 步长秒);
    if (expected && 定长比较(code, expected)) {
      return { ok: true, step: baseStep + d };
    }
  }
  return { ok: false, step: 0 };
}

function 生成恢复码列表(数量 = 8) {
  const 字符 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const 明文们 = [];
  const 哈希们 = [];
  for (let i = 0; i < 数量; i++) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j++) raw += 字符[bytes[j] % 字符.length];
    const fmt = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    明文们.push(fmt);
    哈希们.push(哈希恢复码(fmt));
  }
  return { 明文们, 哈希们 };
}

function 规范恢复码(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function 哈希恢复码(code) {
  return crypto.createHash('sha256').update('totp-recovery:' + 规范恢复码(code)).digest('hex');
}

function 格式化密钥分组(secret) {
  const clean = String(secret || '').replace(/\s+/g, '');
  return (clean.match(/.{1,4}/g) || [clean]).join(' ');
}

function 生成OtpAuthUri({ secret, accountName = 'admin', issuer = '租房管家' }) {
  const acc = String(accountName || 'admin').trim();
  const iss = String(issuer || '租房管家').trim();
  const label = encodeURIComponent(`${iss}:${acc}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(iss)}&algorithm=SHA1&digits=6&period=30`;
}

// ============ 标准 QR Code (ISO/IEC 18004 Byte Mode, ECC Level L, Version 1~10) 零依赖 SVG 生成器 ============
const QR_GF_EXP = new Uint8Array(512);
const QR_GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    QR_GF_EXP[i] = x;
    QR_GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
})();

function qrGfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]];
}

function qrRsGenPoly(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = QR_GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= qrGfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function qrRsRemainder(data, ecLen) {
  const gen = qrRsGenPoly(ecLen);
  const res = new Array(ecLen).fill(0);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.shift();
    res.push(0);
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) res[j] ^= qrGfMul(gen[j + 1], factor);
    }
  }
  return res;
}

// ECC Level L 规格表：[版本, 总数据码字数, 每块EC码字数, 组1块数, 组1数据码字, 组2块数, 组2数据码字, 对齐中心坐标]
const QR_L_SPEC = [
  null,
  [1, 19, 7, 1, 19, 0, 0, []],
  [2, 34, 10, 1, 34, 0, 0, [6, 18]],
  [3, 55, 15, 1, 55, 0, 0, [6, 22]],
  [4, 80, 20, 1, 80, 0, 0, [6, 26]],
  [5, 108, 26, 1, 108, 0, 0, [6, 30]],
  [6, 136, 18, 2, 68, 0, 0, [6, 34]],
  [7, 156, 20, 2, 78, 0, 0, [6, 22, 38]],
  [8, 194, 24, 2, 97, 0, 0, [6, 24, 42]],
  [9, 232, 30, 2, 116, 0, 0, [6, 26, 46]],
  [10, 274, 18, 2, 68, 2, 69, [6, 28, 50]],
];

function qr编码数据(bytes, ver) {
  const spec = QR_L_SPEC[ver];
  const totalData = spec[1];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  const pad = [0xec, 0x11];
  let pi = 0;
  while (codewords.length < totalData) {
    codewords.push(pad[pi % 2]);
    pi++;
  }
  // 拆块并交织数据码字 + EC 码字
  const [, , ecLen, g1c, g1d, g2c, g2d] = spec;
  const dataBlocks = [];
  const ecBlocks = [];
  let off = 0;
  for (let i = 0; i < g1c; i++) {
    const blk = codewords.slice(off, off + g1d);
    dataBlocks.push(blk);
    ecBlocks.push(qrRsRemainder(blk, ecLen));
    off += g1d;
  }
  for (let i = 0; i < g2c; i++) {
    const blk = codewords.slice(off, off + g2d);
    dataBlocks.push(blk);
    ecBlocks.push(qrRsRemainder(blk, ecLen));
    off += g2d;
  }
  const out = [];
  const maxD = Math.max(g1d, g2d || 0);
  for (let col = 0; col < maxD; col++) {
    for (const blk of dataBlocks) if (col < blk.length) out.push(blk[col]);
  }
  for (let col = 0; col < ecLen; col++) {
    for (const blk of ecBlocks) out.push(blk[col]);
  }
  return out;
}

function qrBchFormat(mask) {
  // ECC Level L = 01, 2-bit EC + 3-bit mask = (0b01 << 3) | mask
  let data = ((0b01 << 3) | mask) << 10;
  let rem = data;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if (rem & (1 << i)) rem ^= poly << (i - 10);
  }
  return (data | rem) ^ 0b101010000010010;
}

function qrBchVersion(ver) {
  let d = ver << 12;
  let rem = d;
  const poly = 0b1111100100101;
  for (let i = 17; i >= 12; i--) {
    if (rem & (1 << i)) rem ^= poly << (i - 12);
  }
  return d | rem;
}

function 生成二维码矩阵(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  let ver = 0;
  for (let v = 1; v < QR_L_SPEC.length; v++) {
    const headerBytes = v <= 9 ? 2 : 3;
    if (bytes.length + headerBytes <= QR_L_SPEC[v][1]) {
      ver = v;
      break;
    }
  }
  if (!ver) return null;

  const size = ver * 4 + 17;
  const mod = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const func = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, v) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mod[r][c] = v ? 1 : 0;
      func[r][c] = 1;
    }
  };
  const placeFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r, cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const on = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (
          r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)
        );
        setFunc(rr, cc, on ? 1 : 0);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // 对齐图形
  const align = QR_L_SPEC[ver][7];
  for (const ar of align) {
    for (const ac of align) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const on = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(ar + dr, ac + dc, on ? 1 : 0);
        }
      }
    }
  }

  // 时序线 & 暗模块
  for (let i = 8; i < size - 8; i++) {
    if (!func[6][i]) setFunc(6, i, i % 2 === 0 ? 1 : 0);
    if (!func[i][6]) setFunc(i, 6, i % 2 === 0 ? 1 : 0);
  }
  setFunc(size - 8, 8, 1);

  // 预留格式区 & 版本区
  for (let i = 0; i < 9; i++) {
    if (i !== 6) { setFunc(8, i, 0); setFunc(i, 8, 0); }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, 0);
    if (i < 7) setFunc(size - 1 - i, 8, 0);
  }
  if (ver >= 7) {
    const vb = qrBchVersion(ver);
    for (let i = 0; i < 18; i++) {
      const bit = (vb >>> i) & 1;
      const a = Math.floor(i / 3), b = (i % 3) + size - 11;
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // 填充数据比特
  const stream = qr编码数据(bytes, ver);
  let bitIdx = 0;
  let dir = -1;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const r = dir === -1 ? (size - 1 - i) : i;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (func[r][c]) continue;
        let bit = 0;
        if (bitIdx < stream.length * 8) {
          bit = (stream[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        mod[r][c] = bit;
      }
    }
    dir = -dir;
  }

  // 评估 8 种掩模并取惩罚分最低者
  const maskFns = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid = null;

  for (let m = 0; m < 8; m++) {
    const g = mod.map((row, r) => row.map((v, c) => (func[r][c] ? v : (v ^ (maskFns[m](r, c) ? 1 : 0)))));
    const fmt = qrBchFormat(m);
    for (let i = 0; i < 6; i++) g[8][i] = (fmt >>> (14 - i)) & 1;
    g[8][7] = (fmt >>> 8) & 1;
    g[8][8] = (fmt >>> 7) & 1;
    g[7][8] = (fmt >>> 6) & 1;
    for (let i = 9; i < 15; i++) g[14 - i][8] = (fmt >>> (14 - i)) & 1;
    for (let i = 0; i < 7; i++) g[size - 1 - i][8] = (fmt >>> i) & 1;
    for (let i = 7; i < 15; i++) g[8][size - 15 + i] = (fmt >>> i) & 1;

    let score = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (g[r][c] === g[r][c - 1]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (g[r][c] === g[r - 1][c]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = g[r][c];
        if (v === g[r][c + 1] && v === g[r + 1][c] && v === g[r + 1][c + 1]) score += 3;
      }
    }
    if (score < bestScore) {
      bestScore = score;
      bestMask = m;
      bestGrid = g;
    }
  }
  return { size, grid: bestGrid, mask: bestMask, version: ver };
}

function 生成二维码SVG(text, 边距 = 3) {
  const res = 生成二维码矩阵(text);
  if (!res) return '';
  const { size, grid } = res;
  const total = size + 边距 * 2;
  const paths = [];
  for (let r = 0; r < size; r++) {
    let start = -1;
    for (let c = 0; c <= size; c++) {
      const dark = c < size && grid[r][c] === 1;
      if (dark && start === -1) start = c;
      else if (!dark && start !== -1) {
        paths.push(`M${start + 边距},${r + 边距}h${c - start}v1h-${c - start}z`);
        start = -1;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="180" height="180" shape-rendering="crispEdges" role="img" aria-label="两步验证二维码"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths.join('')}" fill="#18181b"/></svg>`;
}

module.exports = {
  base32编码,
  base32解码,
  生成TOTP密钥,
  计算TOTP步长,
  计算TOTP码,
  校验TOTP码,
  生成恢复码列表,
  规范恢复码,
  哈希恢复码,
  格式化密钥分组,
  生成OtpAuthUri,
  生成二维码矩阵,
  生成二维码SVG,
};
