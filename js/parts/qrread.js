// QR コードを「読む」部品。カメラの絵（明るさの並び）から、中の文字を取り出す。外の部品は使わない。
//
// 使い方：
//   import { readQR } from './parts/qrread.js?v=20261217172220';
//   const text = readQR(gray, width, height);   // 読めた文字列、読めなければ null
//
//   gray … 1 画素 1 バイトの明るさ（0＝黒、255＝白）の Uint8ClampedArray。長さは width*height。
//          カメラの映像を canvas に描いて取り出したものを、そのまま渡してよい。
//
// できること：1〜20 型、誤り訂正 M、バイトモード（この企画の作る側が出すもの）。
//            おまけとして、誤り訂正 L・Q・H と、数字・英数字モードも読める。
//            絵が傾いていても、上下左右どの向きでも、少し歪んでいても読める。
//            誤り訂正（リード・ソロモン）を必ずかけるので、少しの汚れやノイズは直る。
// しないこと：例外を投げない。読めないときは必ず null を返す。
//
// 表と式（BLOCKS の M、ALIGN、GF(256) の表、8 つのかぶせ模様、形式情報の作り方、模様の置き場所）は、
// この企画の作る側 pc/ui/qr.js から写した。中身は変えていない。

// ---- 型ごとの表：[誤り訂正の語数（1ブロックあたり）, [ブロックの数, データの語数], …] ----
// 誤り訂正 M は pc/ui/qr.js の BLOCKS をそのまま写したもの。
const BLOCKS_M = [null,
  [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]],
  [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]],
  [30, [1, 50], [4, 51]], [22, [6, 36], [2, 37]], [22, [8, 37], [1, 38]], [24, [4, 40], [5, 41]], [24, [5, 41], [5, 42]],
  [28, [7, 45], [3, 46]], [28, [10, 46], [1, 47]], [26, [9, 43], [4, 44]], [26, [3, 44], [11, 45]], [26, [3, 41], [13, 42]],
];
// おまけ：ほかの誤り訂正の強さ（規格の表より）。この企画の作る側は使わないので、確かめは軽め。
const BLOCKS_L = [null,
  [7, [1, 19]], [10, [1, 34]], [15, [1, 55]], [20, [1, 80]], [26, [1, 108]],
  [18, [2, 68]], [20, [2, 78]], [24, [2, 97]], [30, [2, 116]], [18, [2, 68], [2, 69]],
  [20, [4, 81]], [24, [2, 92], [2, 93]], [26, [4, 107]], [30, [3, 115], [1, 116]], [22, [5, 87], [1, 88]],
  [24, [5, 98], [1, 99]], [28, [1, 107], [5, 108]], [30, [5, 120], [1, 121]], [28, [3, 113], [4, 114]], [28, [3, 107], [5, 108]],
];
const BLOCKS_Q = [null,
  [13, [1, 13]], [22, [1, 22]], [18, [2, 17]], [26, [2, 24]], [18, [2, 15], [2, 16]],
  [24, [4, 19]], [18, [2, 14], [4, 15]], [22, [4, 18], [2, 19]], [20, [4, 16], [4, 17]], [24, [6, 19], [2, 20]],
  [28, [4, 22], [4, 23]], [26, [4, 20], [6, 21]], [24, [8, 20], [4, 21]], [20, [11, 16], [5, 17]], [30, [5, 24], [7, 25]],
  [24, [15, 19], [2, 20]], [28, [1, 22], [15, 23]], [28, [17, 22], [1, 23]], [26, [17, 21], [4, 22]], [30, [15, 24], [5, 25]],
];
const BLOCKS_H = [null,
  [17, [1, 9]], [28, [1, 16]], [22, [2, 13]], [16, [4, 9]], [22, [2, 11], [2, 12]],
  [28, [4, 15]], [26, [4, 13], [1, 14]], [26, [4, 14], [2, 15]], [24, [4, 12], [4, 13]], [28, [6, 15], [2, 16]],
  [24, [3, 12], [8, 13]], [28, [7, 14], [4, 15]], [22, [12, 11], [4, 12]], [24, [11, 12], [5, 13]], [24, [11, 12], [7, 13]],
  [30, [3, 15], [13, 16]], [28, [2, 14], [17, 15]], [28, [2, 14], [19, 15]], [26, [9, 13], [16, 14]], [28, [15, 15], [10, 16]],
];
// 形式情報の 2 ビット（01＝L、00＝M、11＝Q、10＝H）の順に並べた表
const BLOCKS_BY_EC = [BLOCKS_M, BLOCKS_L, BLOCKS_H, BLOCKS_Q];

// 位置合わせの小さな四角の中心（pc/ui/qr.js の ALIGN と同じ）
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]];

// 8 通りのかぶせ模様（pc/ui/qr.js の MASKS と同じ）
const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// ---- ガロア体 GF(256) の計算（pc/ui/qr.js と同じ作り方。元の多項式は 0x11d） ----
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const inv = a => EXP[255 - LOG[a]];

// 多項式を x で計算する。coefs は「先頭が一番大きい次数」の並び。
function polyEval(coefs, x) {
  let y = 0;
  for (let i = 0; i < coefs.length; i++) y = mul(y, x) ^ coefs[i];
  return y;
}

// ---- 誤り訂正（リード・ソロモン）の直し ----
// msg は「データ語＋誤り訂正語」をつなげたもの（先頭が一番大きい次数）。
// 直せたら msg をその場で直して true、直せなければ false。
function rsCorrect(msg, ecLen) {
  // 1. 症状（シンドローム）を出す。全部 0 なら、どこも壊れていない。
  const synd = new Uint8Array(ecLen);
  let bad = false;
  for (let i = 0; i < ecLen; i++) { synd[i] = polyEval(msg, EXP[i]); if (synd[i]) bad = true; }
  if (!bad) return true;

  // 2. 壊れた場所を表す式（誤り位置多項式）を、バーレカンプ・マッシー法でさがす。
  //    ここからの多項式は「先頭が一番小さい次数」の並び。
  let cur = [1], prev = [1], len = 0, shift = 1, lastD = 1;
  for (let n = 0; n < ecLen; n++) {
    let d = synd[n];
    for (let i = 1; i <= len; i++) d ^= mul(cur[i] || 0, synd[n - i]);
    if (d === 0) { shift++; continue; }
    const keep = cur.slice();
    const scale = mul(d, inv(lastD));
    for (let i = 0; i < prev.length; i++) {
      const at = i + shift;
      cur[at] = (cur[at] || 0) ^ mul(scale, prev[i]);
    }
    for (let i = 0; i < cur.length; i++) if (cur[i] === undefined) cur[i] = 0;
    if (2 * len <= n) { len = n + 1 - len; prev = keep; lastD = d; shift = 1; }
    else shift++;
  }
  for (let i = 0; i < cur.length; i++) if (cur[i] === undefined) cur[i] = 0;
  if (len <= 0 || len > ecLen / 2) return false;

  // 3. その式の根をさがして、壊れた場所を決める（チェン探索）。
  const places = [];
  for (let i = 0; i < msg.length; i++) {
    // x = α^(-i) を入れて 0 になれば、下から i 番目の語が壊れている
    const x = EXP[(255 - (i % 255)) % 255];
    let y = 0, p = 1;
    for (let k = 0; k < cur.length; k++) { y ^= mul(cur[k], p); p = mul(p, x); }
    if (y === 0) places.push(i);
  }
  if (places.length !== len) return false;

  // 4. それぞれどれだけずれたかを出す（フォーニーの式）。
  //    誤り評価多項式 omega = (症状の式 × 位置の式) の、次数 ecLen 未満の所だけ
  const omega = new Uint8Array(ecLen);
  for (let i = 0; i < ecLen; i++) {
    let s = 0;
    for (let k = 0; k <= i && k < cur.length; k++) s ^= mul(synd[i - k], cur[k]);
    omega[i] = s;
  }
  // 位置の式の微分（GF(2) では、奇数番目の項だけが残る）
  const dcur = [];
  for (let i = 1; i < cur.length; i += 2) dcur[i - 1] = cur[i];
  for (let i = 0; i < cur.length; i++) if (dcur[i] === undefined) dcur[i] = 0;

  for (const i of places) {
    const xi = EXP[i % 255];              // 壊れた場所を表す値
    const xinv = EXP[(255 - (i % 255)) % 255];
    let num = 0, p = 1;
    for (let k = 0; k < ecLen; k++) { num ^= mul(omega[k], p); p = mul(p, xinv); }
    let den = 0; p = 1;
    for (let k = 0; k < dcur.length; k++) { den ^= mul(dcur[k], p); p = mul(p, xinv); }
    if (den === 0) return false;
    const e = mul(mul(xi, num), inv(den));
    msg[msg.length - 1 - i] ^= e;
  }

  // 5. 念のため、直したあとで症状が消えたか見る。
  for (let i = 0; i < ecLen; i++) if (polyEval(msg, EXP[i]) !== 0) return false;
  return true;
}

// ---- 白黒に分ける（明るさの並び → 0/1 の並び。1 が黒） ----
// 場所ごとに明るさの平均を出して分けるので、光のむらがあっても大丈夫。
// B は「かたまり」の一辺の画素数。1 ます分より大きくないと、ます目の中にかたまりが
// すっぽり入ってしまい、中が真っ黒なのか真っ白なのか分からなくなる。
// カメラに近づけると 1 ますが 30 画素をこえることもあるので、B を変えて何度か試す。
function binarizeLocal(gray, w, h, B) {
  const bw = Math.ceil(w / B), bh = Math.ceil(h / B);
  // どの画素が どのかたまりに入るかを、先に表にしておく（割り算をくり返さないため）
  const bxOf = new Int32Array(w);
  for (let x = 0; x < w; x++) bxOf[x] = (x / B) | 0;

  // かたまりごとの 合計・いちばん暗い値・いちばん明るい値を、上の行から順に数える
  const sum = new Float64Array(bw * bh), cnt = new Int32Array(bw * bh);
  const mn = new Uint8Array(bw * bh).fill(255), mx = new Uint8Array(bw * bh);
  for (let y = 0; y < h; y++) {
    const base = ((y / B) | 0) * bw, row = y * w;
    for (let x = 0; x < w; x++) {
      const k = base + bxOf[x], v = gray[row + x];
      sum[k] += v; cnt[k]++;
      if (v < mn[k]) mn[k] = v;
      if (v > mx[k]) mx[k] = v;
    }
  }
  // かたまりごとの「白黒の境目」を決める
  const avg = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const k = by * bw + bx;
      let a = cnt[k] ? sum[k] / cnt[k] : 128;
      if (mx[k] - mn[k] <= 24) {
        // 中が真っ白か真っ黒のかたまり。まわりに合わせて決める。
        a = mn[k] / 2;
        if (by > 0 && bx > 0) {
          const near = (avg[k - bw] + 2 * avg[k - 1] + avg[k - bw - 1]) / 4;
          if (mn[k] < near) a = near;
        }
      }
      avg[k] = a;
    }
  }
  // となりのかたまりもまぜて、なめらかな境目にする
  const th = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let s = 0, c = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = by + dy;
        if (yy < 0 || yy >= bh) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = bx + dx;
          if (xx < 0 || xx >= bw) continue;
          s += avg[yy * bw + xx]; c++;
        }
      }
      th[by * bw + bx] = s / c;
    }
  }
  // 1 画素ずつ、白か黒かを決める
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const base = ((y / B) | 0) * bw, row = y * w;
    for (let x = 0; x < w; x++) out[row + x] = gray[row + x] < th[base + bxOf[x]] ? 1 : 0;
  }
  return out;
}

// 絵ぜんたいを 1 つの境目で分ける（大津の方法）。局所のやり方で読めなかったときの予備。
function binarizeGlobal(gray, w, h) {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let sumB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sumAll - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; th = t; }
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) out[i] = gray[i] < th ? 1 : 0;
  return out;
}

// ---- 三つの「目印（ファインダ）」をさがす ----
// 目印は 黒1:白1:黒3:白1:黒1 の幅でできている。行ごとにその並びをさがし、縦と横で確かめる。
function ratioOk(st) {
  let total = 0;
  for (let i = 0; i < 5; i++) { if (st[i] === 0) return false; total += st[i]; }
  if (total < 7) return false;
  const m = total / 7, v = m / 2;
  return Math.abs(m - st[0]) < v && Math.abs(m - st[1]) < v && Math.abs(3 * m - st[2]) < 3 * v
    && Math.abs(m - st[3]) < v && Math.abs(m - st[4]) < v;
}
const centerFromEnd = (st, end) => end - st[4] - st[3] - st[2] / 2;

function makeDark(bits, w, h) {
  return (x, y) => x >= 0 && x < w && y >= 0 && y < h && bits[y * w + x] === 1;
}

// たての向きで確かめて、中心の y を返す
function crossVertical(dark, h, cx, startY, maxCount, origTotal) {
  const st = [0, 0, 0, 0, 0];
  let y = startY;
  while (y >= 0 && dark(cx, y)) { st[2]++; y--; }
  if (y < 0) return null;
  while (y >= 0 && !dark(cx, y) && st[1] <= maxCount) { st[1]++; y--; }
  if (y < 0 || st[1] > maxCount) return null;
  while (y >= 0 && dark(cx, y) && st[0] <= maxCount) { st[0]++; y--; }
  if (st[0] > maxCount) return null;
  y = startY + 1;
  while (y < h && dark(cx, y)) { st[2]++; y++; }
  if (y >= h) return null;
  while (y < h && !dark(cx, y) && st[3] < maxCount) { st[3]++; y++; }
  if (y >= h || st[3] >= maxCount) return null;
  while (y < h && dark(cx, y) && st[4] < maxCount) { st[4]++; y++; }
  if (st[4] >= maxCount) return null;
  const total = st[0] + st[1] + st[2] + st[3] + st[4];
  if (5 * Math.abs(total - origTotal) >= 2 * origTotal) return null;
  return ratioOk(st) ? centerFromEnd(st, y) : null;
}

// よこの向きで確かめて、中心の x を返す
function crossHorizontal(dark, w, cy, startX, maxCount, origTotal) {
  const st = [0, 0, 0, 0, 0];
  let x = startX;
  while (x >= 0 && dark(x, cy)) { st[2]++; x--; }
  if (x < 0) return null;
  while (x >= 0 && !dark(x, cy) && st[1] <= maxCount) { st[1]++; x--; }
  if (x < 0 || st[1] > maxCount) return null;
  while (x >= 0 && dark(x, cy) && st[0] <= maxCount) { st[0]++; x--; }
  if (st[0] > maxCount) return null;
  x = startX + 1;
  while (x < w && dark(x, cy)) { st[2]++; x++; }
  if (x >= w) return null;
  while (x < w && !dark(x, cy) && st[3] < maxCount) { st[3]++; x++; }
  if (x >= w || st[3] >= maxCount) return null;
  while (x < w && dark(x, cy) && st[4] < maxCount) { st[4]++; x++; }
  if (st[4] >= maxCount) return null;
  const total = st[0] + st[1] + st[2] + st[3] + st[4];
  if (5 * Math.abs(total - origTotal) >= 2 * origTotal) return null;
  return ratioOk(st) ? centerFromEnd(st, x) : null;
}

function findFinders(bits, w, h) {
  const dark = makeDark(bits, w, h);
  const found = [];
  const add = (st, endX, y) => {
    const total = st[0] + st[1] + st[2] + st[3] + st[4];
    const cx0 = centerFromEnd(st, endX);
    const cy = crossVertical(dark, h, Math.floor(cx0), y, st[2], total);
    if (cy === null) return;
    const cx = crossHorizontal(dark, w, Math.floor(cy), Math.floor(cx0), st[2], total);
    if (cx === null) return;
    const m = total / 7;
    for (const f of found) {
      if (Math.abs(f.x - cx) <= m && Math.abs(f.y - cy) <= m
        && Math.abs(f.m - m) < Math.max(1, 0.5 * Math.max(f.m, m))) {
        const n = f.n + 1;
        f.x = (f.x * f.n + cx) / n; f.y = (f.y * f.n + cy) / n; f.m = (f.m * f.n + m) / n; f.n = n;
        return;
      }
    }
    found.push({ x: cx, y: cy, m, n: 1 });
  };

  // 目印は たて 7 ます分あるので、大きな絵では 1 行おきに見ても見落とさない（その分だけ速い）
  const step = Math.min(w, h) >= 600 ? 2 : 1;
  const st = [0, 0, 0, 0, 0];
  for (let y = 0; y < h; y += step) {
    st[0] = st[1] = st[2] = st[3] = st[4] = 0;
    let s = 0;
    for (let x = 0; x < w; x++) {
      if (bits[y * w + x] === 1) {
        if ((s & 1) === 1) s++;
        st[s]++;
      } else if ((s & 1) === 1) {
        st[s]++;
      } else if (s === 4) {
        if (ratioOk(st)) add(st, x, y);
        st[0] = st[2]; st[1] = st[3]; st[2] = st[4]; st[3] = 1; st[4] = 0; s = 3;
      } else {
        s++; st[s]++;
      }
    }
    if (s === 4 && ratioOk(st)) add(st, w, y);
  }
  return found;
}

// 三つの目印を、左上・右上・左下の順に並べる
function orderFinders(a, b, c) {
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  const ab = d(a, b), bc = d(b, c), ca = d(c, a);
  let tl, p, q;
  if (ab >= bc && ab >= ca) { tl = c; p = a; q = b; }        // a-b が一番長い＝斜めの辺
  else if (bc >= ab && bc >= ca) { tl = a; p = b; q = c; }
  else { tl = b; p = c; q = a; }
  // 左上から見て、時計まわりになる方が右上
  const cross = (p.x - tl.x) * (q.y - tl.y) - (p.y - tl.y) * (q.x - tl.x);
  return cross > 0 ? { tl, tr: p, bl: q } : { tl, tr: q, bl: p };
}

// 三つ組（左上・右上・左下の組み合わせ）を、よさそうな順に返す。
// 一番よいものが外れでも、次を試せるようにしておく。
function rankTriples(cands, max) {
  const list = cands.slice().sort((a, b) => b.n - a.n).slice(0, 9);
  const out = [];
  if (list.length < 3) return out;
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) for (let k = j + 1; k < list.length; k++) {
    const t = orderFinders(list[i], list[j], list[k]);
    const d1 = d(t.tl, t.tr), d2 = d(t.tl, t.bl), hyp = d(t.tr, t.bl);
    if (d1 < 1 || d2 < 1) continue;
    const ms = (t.tl.m + t.tr.m + t.bl.m) / 3;
    if (d1 < ms * 8 || d2 < ms * 8) continue;
    const sq = Math.abs(hyp - Math.hypot(d1, d2)) / hyp;
    const ev = Math.abs(d1 - d2) / Math.max(d1, d2);
    const mv = (Math.abs(t.tl.m - ms) + Math.abs(t.tr.m - ms) + Math.abs(t.bl.m - ms)) / (3 * ms);
    const nn = t.tl.n + t.tr.n + t.bl.n;
    const score = sq * 2 + ev * 2 + mv + 2 / nn;
    if (score < 0.8) out.push({ t, score });
  }
  out.sort((a, b) => a.score - b.score);
  return out.slice(0, max).map(o => o.t);
}

// ---- 位置合わせの小さな四角（アライメント）をさがす ----
// 見つかると、ゆがみ（遠近）をきちんと直せる。
function findAlignment(bits, w, h, cx0, cy0, win, m) {
  const dark = makeDark(bits, w, h);
  const x0 = Math.max(0, Math.round(cx0 - win)), x1 = Math.min(w, Math.round(cx0 + win));
  const y0 = Math.max(0, Math.round(cy0 - win)), y1 = Math.min(h, Math.round(cy0 + win));
  const lo = m * 0.5, hi = m * 2.2;
  let best = null, bestD = Infinity;
  const order = [];
  const midY = (y0 + y1) >> 1;
  for (let i = 0; y0 + i < y1 || midY - i >= y0; i++) {
    if (midY + i < y1) order.push(midY + i);
    if (i > 0 && midY - i >= y0) order.push(midY - i);
    if (order.length > (y1 - y0)) break;
  }
  for (const y of order) {
    // 行の中の「白・黒・白」が、どれも 1 ます分くらいの所（＝まん中の黒います）をさがす
    const runs = rowRuns(dark, x0, x1, y);
    for (let i = 0; i + 2 < runs.length; i++) {
      const a = runs[i], b = runs[i + 1], c = runs[i + 2];
      if (a.dark || !b.dark || c.dark) continue;
      if (b.len < lo || b.len > hi) continue;
      if (a.len < lo * 0.7 || c.len < lo * 0.7) continue;
      const cx = (b.x0 + b.x1) / 2;
      const cy = alignCenterY(dark, h, Math.round(cx), y, lo, hi);
      if (cy === null) continue;
      if (!looksLikeAlignment(dark, cx, cy, m)) continue;
      const dd = Math.hypot(cx - cx0, cy - cy0);
      if (dd < bestD) { bestD = dd; best = { x: cx, y: cy }; }
    }
  }
  return best;
}

// 1 行を、黒と白のつらなりに分ける
function rowRuns(dark, x0, x1, y) {
  const runs = [];
  let x = x0;
  while (x < x1) {
    const d = dark(x, y), s = x;
    while (x < x1 && dark(x, y) === d) x++;
    runs.push({ dark: d, x0: s, x1: x, len: x - s });
  }
  return runs;
}

// たての向きで、まん中の黒います（アライメントの中心）の y を確かめる
function alignCenterY(dark, h, cx, y, lo, hi) {
  if (!dark(cx, y)) return null;
  let top = y; while (top - 1 >= 0 && dark(cx, top - 1)) top--;
  let bot = y; while (bot + 1 < h && dark(cx, bot + 1)) bot++;
  const run = bot - top + 1;
  if (run < lo || run > hi) return null;
  let up = 0; let t = top - 1; while (t >= 0 && !dark(cx, t) && up <= hi) { up++; t--; }
  let dn = 0; let b = bot + 1; while (b < h && !dark(cx, b) && dn <= hi) { dn++; b++; }
  if (up < lo * 0.7 || dn < lo * 0.7) return null;
  return (top + bot + 1) / 2;
}

// 5×5 のアライメント模様らしいか（まん中が黒、その外が白、さらに外が黒）を見る
function looksLikeAlignment(dark, cx, cy, m) {
  const px = (dx, dy) => dark(Math.round(cx + dx * m), Math.round(cy + dy * m));
  if (!px(0, 0)) return false;
  let ok = 0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!px(dx, dy)) ok++;      // 内がわの白
  for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, -2], [2, -2], [-2, 2]]) if (px(dx, dy)) ok++;   // 外がわの黒
  return ok >= 10;
}

// ---- 遠近の変換（四角 → 四角） ----
function squareToQuad(x0, y0, x1, y1, x2, y2, x3, y3) {
  const dx3 = x0 - x1 + x2 - x3, dy3 = y0 - y1 + y2 - y3;
  if (dx3 === 0 && dy3 === 0) {
    return [x1 - x0, x2 - x1, x0, y1 - y0, y2 - y1, y0, 0, 0, 1];
  }
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const den = dx1 * dy2 - dx2 * dy1;
  if (den === 0) return null;
  const a13 = (dx3 * dy2 - dx2 * dy3) / den;
  const a23 = (dx1 * dy3 - dx3 * dy1) / den;
  return [x1 - x0 + a13 * x1, x3 - x0 + a23 * x3, x0,
    y1 - y0 + a13 * y1, y3 - y0 + a23 * y3, y0,
    a13, a23, 1];
}
// 行列（余因子）をひっくり返す
function adjoint(t) {
  const [a11, a21, a31, a12, a22, a32, a13, a23, a33] = t;
  return [a22 * a33 - a23 * a32, a23 * a31 - a21 * a33, a21 * a32 - a22 * a31,
    a13 * a32 - a12 * a33, a11 * a33 - a13 * a31, a12 * a31 - a11 * a32,
    a12 * a23 - a13 * a22, a13 * a21 - a11 * a23, a11 * a22 - a12 * a21];
}
function timesT(a, b) {
  const [a11, a21, a31, a12, a22, a32, a13, a23, a33] = a;
  const [b11, b21, b31, b12, b22, b32, b13, b23, b33] = b;
  return [
    a11 * b11 + a21 * b12 + a31 * b13, a11 * b21 + a21 * b22 + a31 * b23, a11 * b31 + a21 * b32 + a31 * b33,
    a12 * b11 + a22 * b12 + a32 * b13, a12 * b21 + a22 * b22 + a32 * b23, a12 * b31 + a22 * b32 + a32 * b33,
    a13 * b11 + a23 * b12 + a33 * b13, a13 * b21 + a23 * b22 + a33 * b23, a13 * b31 + a23 * b32 + a33 * b33];
}
function applyT(t, x, y) {
  const [a11, a21, a31, a12, a22, a32, a13, a23, a33] = t;
  const d = a13 * x + a23 * y + a33;
  if (!d) return null;
  return [(a11 * x + a21 * y + a31) / d, (a12 * x + a22 * y + a32) / d];
}
function quadToQuad(s, q) {
  const sq = squareToQuad(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]);
  const dq = squareToQuad(q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7]);
  if (!sq || !dq) return null;
  return timesT(dq, adjoint(sq));
}

// ---- ます目として取り出す ----
function sampleGrid(bits, w, h, t, size) {
  const m = [];
  for (let y = 0; y < size; y++) {
    const row = new Uint8Array(size);
    for (let x = 0; x < size; x++) {
      const p = applyT(t, x + 0.5, y + 0.5);
      if (!p) return null;
      const px = Math.round(p[0]), py = Math.round(p[1]);
      if (px < 0 || px >= w || py < 0 || py >= h) return null;
      row[x] = bits[py * w + px];
    }
    m.push(row);
  }
  return m;
}

// ---- ます目 → 文字 ----
// 模様の場所（データを置かない所）を作る。pc/ui/qr.js の作り方と同じ。
function functionMap(size, ver) {
  const fixed = Array.from({ length: size }, () => new Uint8Array(size));
  const set = (x, y) => { if (x >= 0 && x < size && y >= 0 && y < size) fixed[y][x] = 1; };
  for (let i = 0; i < size; i++) { set(6, i); set(i, 6); }
  const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) set(cx + dx, cy + dy); };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const al = ALIGN[ver], last = al.length - 1;
  for (let i = 0; i <= last; i++) for (let j = 0; j <= last; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy);
  }
  for (let i = 0; i <= 5; i++) set(8, i);
  set(8, 7); set(8, 8); set(7, 8);
  for (let i = 9; i < 15; i++) set(14 - i, 8);
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8);
  for (let i = 8; i < 15; i++) set(8, size - 15 + i);
  set(8, size - 8);
  if (ver >= 7) {
    for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), c = Math.floor(i / 3); set(a, c); set(c, a); }
  }
  return fixed;
}

// 正しい形式情報 32 通り（pc/ui/qr.js と同じ作り方）
const FORMATS = [];
for (let d = 0; d < 32; d++) {
  let rem = d;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  FORMATS.push({ data: d, bits: ((d << 10) | rem) ^ 0x5412 });
}
const popcount = v => { let c = 0; while (v) { c += v & 1; v >>>= 1; } return c; };
function bestFormat(raw) {
  let best = null, bestD = 4;
  for (const f of FORMATS) {
    const d = popcount(raw ^ f.bits);
    if (d < bestD) { bestD = d; best = f.data; }
  }
  return best;
}

// ます目から、形式情報（誤り訂正の強さ＋かぶせ模様の番号）を読む
function readFormats(m, size) {
  const bit = (x, y) => m[y][x] ? 1 : 0;
  let a = 0, b = 0;
  const put = (v, i, val) => v | (val << i);
  for (let i = 0; i <= 5; i++) a = put(a, i, bit(8, i));
  a = put(a, 6, bit(8, 7)); a = put(a, 7, bit(8, 8)); a = put(a, 8, bit(7, 8));
  for (let i = 9; i < 15; i++) a = put(a, i, bit(14 - i, 8));
  for (let i = 0; i < 8; i++) b = put(b, i, bit(size - 1 - i, 8));
  for (let i = 8; i < 15; i++) b = put(b, i, bit(8, size - 15 + i));
  const out = [];
  for (const raw of [a, b]) {
    const d = bestFormat(raw);
    if (d !== null && !out.some(o => o.data === d)) out.push({ data: d });
  }
  return out;
}

// ます目 → 語の並び（かぶせ模様をはがして、右下からジグザグに拾う）
function readCodewords(m, size, fixed, mask, total) {
  const words = new Uint8Array(total);
  const fn = MASKS[mask];
  let n = 0;
  const need = total * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
      if (fixed[y][x] || n >= need) continue;
      let b = m[y][x] === 1;
      if (fn(x, y)) b = !b;
      if (b) words[n >>> 3] |= 1 << (7 - (n & 7));
      n++;
    }
  }
  return n >= need ? words : null;
}

// 語の並び → データ語（ブロックをほどいて、誤り訂正をかける）
function correctWords(words, table) {
  const [ecLen, ...groups] = table;
  const blocks = [];
  for (const [count, len] of groups) for (let i = 0; i < count; i++) blocks.push({ len, d: new Uint8Array(len), e: new Uint8Array(ecLen) });
  const longest = Math.max(...blocks.map(b => b.len));
  let at = 0;
  for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.len) b.d[i] = words[at++];
  for (let i = 0; i < ecLen; i++) for (const b of blocks) b.e[i] = words[at++];
  if (at !== words.length) return null;
  const out = [];
  for (const b of blocks) {
    const msg = new Uint8Array(b.len + ecLen);
    msg.set(b.d, 0); msg.set(b.e, b.len);
    if (!rsCorrect(msg, ecLen)) return null;
    for (let i = 0; i < b.len; i++) out.push(msg[i]);
  }
  return Uint8Array.from(out);
}

// 英数字モードの文字の表
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

// データ語 → 文字列
function parseBits(data, ver) {
  let pos = 0;
  const total = data.length * 8;
  const read = n => {
    if (pos + n > total) return -1;
    let v = 0;
    for (let i = 0; i < n; i++) { v = (v << 1) | ((data[(pos + i) >>> 3] >>> (7 - ((pos + i) & 7))) & 1); }
    pos += n;
    return v;
  };
  const bytes = [];                 // バイトモードの中身は、まとめて UTF-8 にする
  let text = '';
  let got = false;
  const flush = () => {
    if (!bytes.length) return;
    text += new TextDecoder('utf-8').decode(Uint8Array.from(bytes));
    bytes.length = 0;
  };
  for (;;) {
    const mode = read(4);
    if (mode === -1 || mode === 0) break;          // おしまい
    if (mode === 7) { read(8); continue; }         // 文字の決まり（ECI）。ここでは読み飛ばす。
    if (mode === 3) { read(16); continue; }        // 分割の印。読み飛ばす。
    if (mode === 4) {                              // バイト
      const n = read(ver < 10 ? 8 : 16);
      if (n < 0) return null;
      for (let i = 0; i < n; i++) { const b = read(8); if (b < 0) return null; bytes.push(b); }
      got = true;
    } else if (mode === 1) {                       // 数字
      flush();
      const n = read(ver < 10 ? 10 : ver < 27 ? 12 : 14);
      if (n < 0) return null;
      let left = n;
      while (left >= 3) { const v = read(10); if (v < 0) return null; text += String(v).padStart(3, '0'); left -= 3; }
      if (left === 2) { const v = read(7); if (v < 0) return null; text += String(v).padStart(2, '0'); }
      else if (left === 1) { const v = read(4); if (v < 0) return null; text += String(v); }
      got = true;
    } else if (mode === 2) {                       // 英数字
      flush();
      const n = read(ver < 10 ? 9 : ver < 27 ? 11 : 13);
      if (n < 0) return null;
      let left = n;
      while (left >= 2) { const v = read(11); if (v < 0) return null; text += ALNUM[Math.floor(v / 45)] + ALNUM[v % 45]; left -= 2; }
      if (left === 1) { const v = read(6); if (v < 0) return null; text += ALNUM[v] || ''; }
      got = true;
    } else {
      break;                                       // 漢字モードなどは、ここでは読まない
    }
  }
  flush();
  return got ? text : null;
}

// 時計模様（6 行目と 6 列目）が、白黒 1 ますおきになっているか。
// 少しの汚れは見のがすが、ます目の取り方がずれていれば、ここで分かる。
function timingOk(m, size) {
  let ok = 0, all = 0;
  for (let i = 8; i < size - 8; i++) {
    const want = i % 2 === 0 ? 1 : 0;
    if (m[6][i] === want) ok++;
    if (m[i][6] === want) ok++;
    all += 2;
  }
  return all === 0 || ok / all >= 0.85;
}

// ます目（0/1 の二次元）から文字を取り出す。読めなければ null。
function decodeMatrix(m, size) {
  if (size < 21 || size > 97 || (size - 17) % 4 !== 0) return null;
  const ver = (size - 17) / 4;
  if (ver < 1 || ver > 20) return null;
  // 「時計模様」（白黒が 1 ますおきにならぶ列と行）を見て、ます目の取り方が合っているか先に確かめる。
  // ここで外れを落としておくと、むだな誤り訂正をしないですむ（とても速くなる）。
  if (!timingOk(m, size)) return null;
  const fixed = functionMap(size, ver);

  // 形式情報を読む。読めないときだけ、8 通りのかぶせ模様を総当たりする。
  const cands = readFormats(m, size).map(f => ({ ec: f.data >> 3, mask: f.data & 7 }));
  if (!cands.length) for (let k = 0; k < 8; k++) cands.push({ ec: 0, mask: k });

  for (const c of cands) {
    const table = BLOCKS_BY_EC[c.ec][ver];
    if (!table) continue;
    const [ecLen, ...groups] = table;
    let total = 0;
    for (const [count, len] of groups) total += count * (len + ecLen);
    const words = readCodewords(m, size, fixed, c.mask, total);
    if (!words) continue;
    const data = correctWords(words, table);
    if (!data) continue;
    const text = parseBits(data, ver);
    if (text !== null) return text;
  }
  return null;
}

// ---- 目印の「外わくの四すみ」を取り出す ----
// 外わく（7×7 の黒いわく）は、まわりが白で切れているので、つながりをたどれば取り出せる。
// 四すみが分かると、ゆがんだ絵でも、ます目の場所をきちんと決められる。
function finderCorners(bits, w, h, f) {
  const dark = makeDark(bits, w, h);
  const m = f.m;
  const cx = Math.round(f.x);
  let y = Math.round(f.y);
  if (!dark(cx, y)) return null;
  while (y >= 0 && dark(cx, y)) y--;          // まん中の黒い四角をぬける
  while (y >= 0 && !dark(cx, y)) y--;         // 白いわをぬける
  if (y < 0 || !dark(cx, y)) return null;     // ここが外わくの上の辺

  const x0 = Math.max(0, Math.floor(f.x - 8 * m)), x1 = Math.min(w, Math.ceil(f.x + 8 * m));
  const y0 = Math.max(0, Math.floor(f.y - 8 * m)), y1 = Math.min(h, Math.ceil(f.y + 8 * m));
  const limit = Math.ceil(80 * m * m);
  const gen = markGen(w * h);
  const stack = new Int32Array(Math.min(w * h, limit + 8));
  let top = 0;
  stack[top++] = y * w + cx;
  MARK[y * w + cx] = gen;
  const best = [null, null, null, null];
  const bv = [Infinity, -Infinity, -Infinity, Infinity];   // min(x+y), max(x-y), max(x+y), min(x-y)
  let count = 0;
  while (top > 0) {
    const k0 = stack[--top];
    const py = (k0 / w) | 0, px = k0 - py * w;
    count++;
    if (count > limit) return null;           // 大きすぎる＝ほかの黒とくっついている
    const s = px + py, d = px - py;
    if (s < bv[0]) { bv[0] = s; best[0] = [px, py]; }
    if (d > bv[1]) { bv[1] = d; best[1] = [px, py]; }
    if (s > bv[2]) { bv[2] = s; best[2] = [px, py]; }
    if (d < bv[3]) { bv[3] = d; best[3] = [px, py]; }
    for (let i = 0; i < 4; i++) {
      const nx = px + (i === 0 ? 1 : i === 1 ? -1 : 0), ny = py + (i === 2 ? 1 : i === 3 ? -1 : 0);
      if (nx < x0 || nx >= x1 || ny < y0 || ny >= y1) {
        if (dark(nx, ny)) return null;    // さがす はんい からはみ出す＝外わくではない
        continue;
      }
      const k = ny * w + nx;
      if (MARK[k] === gen || bits[k] !== 1) continue;
      MARK[k] = gen;
      if (top >= stack.length) return null;
      stack[top++] = k;
    }
  }
  if (count < 8 * m) return null;
  // 画素の中心より、ほんの少し外がわが本当のふち。半画素だけ外へずらす。
  return best.map(([px, py]) => {
    const vx = px - f.x, vy = py - f.y, len = Math.hypot(vx, vy) || 1;
    return [px + 0.5 * vx / len, py + 0.5 * vy / len];
  });
}

// つながりをたどるときの「もう見た印」。毎回 配列を作り直さずに、番号で分ける。
let MARK = null, MARK_GEN = 0;
function markGen(n) {
  if (!MARK || MARK.length < n) { MARK = new Int32Array(n); MARK_GEN = 0; }
  return ++MARK_GEN;
}

// 点の組から、ゆがみの式（ホモグラフィ）を最小二乗で出す
function fitHomography(pairs) {
  if (pairs.length < 4) return null;
  const M = Array.from({ length: 8 }, () => new Float64Array(9));
  const addRow = (row, rhs) => {
    for (let i = 0; i < 8; i++) { for (let j = 0; j < 8; j++) M[i][j] += row[i] * row[j]; M[i][8] += row[i] * rhs; }
  };
  for (const p of pairs) {
    addRow([p.X, p.Y, 1, 0, 0, 0, -p.X * p.u, -p.Y * p.u], p.u);
    addRow([0, 0, 0, p.X, p.Y, 1, -p.X * p.v, -p.Y * p.v], p.v);
  }
  for (let c = 0; c < 8; c++) {
    let piv = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    const t = M[c]; M[c] = M[piv]; M[piv] = t;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const fct = M[r][c] / M[c][c];
      for (let j = c; j < 9; j++) M[r][j] -= fct * M[c][j];
    }
  }
  const hs = [];
  for (let i = 0; i < 8; i++) { const v = M[i][8] / M[i][i]; if (!isFinite(v)) return null; hs.push(v); }
  return [hs[0], hs[1], hs[2], hs[3], hs[4], hs[5], hs[6], hs[7], 1];
}

// 三つの目印の中心から、ざっくり「絵の点 → ます目の場所」に直す式を作る
function roughToGrid(tl, tr, bl, dim) {
  const ax = (tr.x - tl.x) / (dim - 7), ay = (tr.y - tl.y) / (dim - 7);
  const bx = (bl.x - tl.x) / (dim - 7), by = (bl.y - tl.y) / (dim - 7);
  const det = ax * by - ay * bx;
  if (!det) return null;
  return (px, py) => {
    const dx = px - tl.x, dy = py - tl.y;
    return [3.5 + (dx * by - dy * bx) / det, 3.5 + (ax * dy - ay * dx) / det];
  };
}

// 目印の四すみを、ます目のどの角かに結びつける
function cornerPairs(corners, want, toGrid) {
  const used = new Set();
  const out = [];
  for (const [px, py] of corners) {
    const g = toGrid(px, py);
    let bi = -1, bd = Infinity;
    for (let i = 0; i < 4; i++) {
      if (used.has(i)) continue;
      const d = Math.hypot(g[0] - want[i][0], g[1] - want[i][1]);
      if (d < bd) { bd = d; bi = i; }
    }
    if (bi < 0 || bd > 4) return null;        // どの角か決められない
    used.add(bi);
    out.push({ X: want[bi][0], Y: want[bi][1], u: px, v: py });
  }
  return out.length === 4 ? out : null;
}

// 一つの白黒の絵から、読んでみる
function tryBits(bits, w, h) {
  let cands = findFinders(bits, w, h);
  if (cands.length < 3) return null;
  // 外わく（7×7 の黒いわく）の形になっているものだけを残す。まちがいの候補がへる。
  const solid = [];
  for (const f of cands.slice().sort((a, b) => b.n - a.n).slice(0, 20)) {
    const c = finderCorners(bits, w, h, f);
    if (!c) continue;
    let side = 0;
    for (let i = 0; i < 4; i++) side += Math.hypot(c[i][0] - c[(i + 1) % 4][0], c[i][1] - c[(i + 1) % 4][1]) / 4;
    const mm = side / 7;
    if (mm < f.m * 0.55 || mm > f.m * 1.7) continue;
    f.corners = c;
    solid.push(f);
  }
  if (solid.length >= 3) cands = solid;

  for (const t3 of rankTriples(cands, 4)) {
    const text = tryTriple(bits, w, h, t3);
    if (text !== null) return text;
  }
  return null;
}

function tryTriple(bits, w, h, t3) {
  const { tl, tr, bl } = t3;

  // 目印の外わくの四すみ（うまく取れないこともある）
  const blobs = [tl.corners || finderCorners(bits, w, h, tl), tr.corners || finderCorners(bits, w, h, tr),
    bl.corners || finderCorners(bits, w, h, bl)];

  // ます 1 つ分の大きさ。外わくの四すみが取れていれば、そちらが正しい
  //（行をなぞって測るやり方は、絵が 45 度ほど傾くと大きめに出てしまう）。
  let ms = (tl.m + tr.m + bl.m) / 3;
  const sides = [];
  for (const b of blobs) {
    if (!b) continue;
    for (let i = 0; i < 4; i++) sides.push(Math.hypot(b[i][0] - b[(i + 1) % 4][0], b[i][1] - b[(i + 1) % 4][1]) / 7);
  }
  if (sides.length >= 8) { sides.sort((a, b) => a - b); ms = sides[sides.length >> 1]; }
  if (ms <= 0) return null;

  const d1 = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const d2 = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const base = Math.round((d1 / ms + d2 / ms) / 2) + 7;

  // ます目の数は、ずれることがある。近い値も、近い順に試す。
  const dims = [];
  for (let d = 21; d <= 97; d += 4) if (Math.abs(d - base) <= 10) dims.push(d);
  dims.sort((a, b) => Math.abs(a - base) - Math.abs(b - base));
  if (!dims.length) return null;

  for (const d of dims) {
    const ver = (d - 17) / 4;
    if (ver < 1 || ver > 20) continue;
    const far = d - 3.5;
    const mod = (d1 / (d - 7) + d2 / (d - 7)) / 2;      // ます 1 つ分の大きさ（この d のとき）
    const forms = [];

    // ① 目印の四すみ（12 点）から、最小二乗でゆがみの式を出す
    const toGrid = roughToGrid(tl, tr, bl, d);
    let pairs = null;
    if (toGrid && blobs.every(b => b)) {
      const wants = [
        [[0, 0], [7, 0], [7, 7], [0, 7]],
        [[d - 7, 0], [d, 0], [d, 7], [d - 7, 7]],
        [[0, d - 7], [7, d - 7], [7, d], [0, d]],
      ];
      pairs = [];
      for (let i = 0; i < 3; i++) {
        const p = cornerPairs(blobs[i], wants[i], toGrid);
        if (!p) { pairs = null; break; }
        pairs.push(...p);
      }
    }
    if (pairs) {
      const t = fitHomography(pairs);
      if (t) {
        forms.push(t);
        // 位置合わせの小さな四角が見つかれば、それも入れて出し直す（遠近に強くなる）
        if (ver >= 2) {
          const al = ALIGN[ver], a = al[al.length - 1] + 0.5;
          const p = applyT(t, a, a);
          if (p) {
            const ap = findAlignment(bits, w, h, p[0], p[1], mod * 3, mod);
            if (ap) {
              const t2 = fitHomography(pairs.concat([{ X: a, Y: a, u: ap.x, v: ap.y }]));
              if (t2) forms.unshift(t2);
            }
          }
        }
      }
    }

    // ② 目印の中心と、位置合わせの四角（あれば）の 4 点から出す、昔ながらのやり方
    let ap2 = null;
    if (ver >= 2) {
      const corr = 1 - 3 / (d - 7);
      const brx = tr.x - tl.x + bl.x, bry = tr.y - tl.y + bl.y;
      const ex = tl.x + corr * (brx - tl.x), ey = tl.y + corr * (bry - tl.y);
      ap2 = findAlignment(bits, w, h, ex, ey, mod * 4, mod) || findAlignment(bits, w, h, ex, ey, mod * 8, mod);
    }
    if (ap2) {
      const t = quadToQuad([3.5, 3.5, far, 3.5, d - 6.5, d - 6.5, 3.5, far],
        [tl.x, tl.y, tr.x, tr.y, ap2.x, ap2.y, bl.x, bl.y]);
      if (t) forms.push(t);
    }
    const t3form = quadToQuad([3.5, 3.5, far, 3.5, far, far, 3.5, far],
      [tl.x, tl.y, tr.x, tr.y, tr.x - tl.x + bl.x, tr.y - tl.y + bl.y, bl.x, bl.y]);
    if (t3form) forms.push(t3form);

    for (const t of forms) {
      const m = sampleGrid(bits, w, h, t, d);
      if (!m) continue;
      const text = decodeMatrix(m, d);
      if (text !== null) return text;
    }
  }
  return null;
}

/**
 * QR コードを読む。
 * @param {Uint8ClampedArray|Uint8Array} gray 明るさの並び（0＝黒、255＝白）、長さ width*height
 * @param {number} width よこの画素数
 * @param {number} height たての画素数
 * @returns {string|null} 読めた文字列。読めなければ null。
 */
export function readQR(gray, width, height) {
  try {
    const w = width | 0, h = height | 0;
    if (!gray || w < 21 || h < 21 || gray.length < w * h) return null;
    // 白黒の分け方を、何通りか試す。
    //  ① 細かいかたまり（8 画素）… QR が小さく写っているとき、光のむらに強い
    //  ② 大きいかたまり … QR を大きく写したとき（カメラを近づけたとき）に要る
    //  ③ 絵ぜんたいで 1 つの境目（大津の方法）… 最後の予備
    const big = Math.max(16, Math.round(Math.min(w, h) / 20));
    const ways = [
      () => binarizeLocal(gray, w, h, 8),
      () => binarizeLocal(gray, w, h, big),
      () => binarizeGlobal(gray, w, h),
    ];
    for (const make of ways) {
      const text = tryBits(make(), w, h);
      if (text !== null) return text;
    }
    return null;
  } catch (e) {
    return null;
  }
}
