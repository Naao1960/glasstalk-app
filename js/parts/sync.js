// 共通部品：パソコンとの同期。
// 相手は、利用者のパソコンで動く GlassTalk のプログラムだけ。インターネットは通らない。
//   - 最初に1回、パソコンに出る QR コードか、6 けたの番号で「組」にする。2台だけが知る合い鍵ができる。
//   - 以後のやり取りは、合い鍵で暗号をかける。
//   - そろえるもの：原稿、アドバイスのひな形（両方向）。写真と訳、同時通訳の履歴（スマホ → パソコン）。
import { scripts, templates, photos, talks, gone, pairing, replaceAll } from '../store.js?v=20261217161915';

const te = new TextEncoder(), td = new TextDecoder();
const b64 = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
// パソコンへは https でつなぐ。スマホの画面が https なので、http だとブラウザに止められる。
const baseOf = addr => { addr = String(addr).trim().replace(/\/+$/, ''); return /^https?:\/\//.test(addr) ? addr : 'https://' + addr; };

async function post(base, path, body) {
  let res;
  try { res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch (e) { throw new Error('パソコンが見つかりません。パソコンで GlassTalk が動いているか、同じ Wi-Fi にいるかを確かめてください。'); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || 'パソコンと話せませんでした。');
  return j;
}
async function proof(k, label) {
  const key = await crypto.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', key, te.encode(label)));
}
async function seal(k, obj) {
  const key = await crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: b64(iv), data: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj)))) };
}
async function unseal(k, env) {
  const key = await crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['decrypt']);
  return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.data))));
}

// QR コードの中身（#pair/アドレス/合言葉）を読む。形が合わなければ null。
export function readPairLink(hash) {
  // 「#pair/……」だけでも、アドレス全体でもよい（カメラで読んだ文字を、そのまま渡せるように）
  const m = /#pair\/([^/]+)\/([A-Za-z0-9_-]{16,64})$/.exec(String(hash).trim())
    || /^GLASSTALK:PAIR:([^:]+):([A-Za-z0-9_-]{16,64})$/.exec(String(hash).trim());
  if (!m) return null;
  let addr;
  try { addr = decodeURIComponent(m[1]); } catch (e) { return null; }
  if (!/^[A-Za-z0-9.-]{1,100}(:\d{1,5})?$/.test(addr)) return null;
  return { addr, secret: m[2] };
}

// 組にする。addr＝パソコンの画面に出るアドレス、code＝6 けたの番号。QR コードのときは、code に長い合言葉を入れて qr を true にする。
export async function pair(addr, code, qr = false) {
  if (!crypto.subtle) throw new Error('このブラウザの開き方では、暗号が使えません。');
  const base = baseOf(addr);
  if (!qr) {
    code = String(code).replace(/\D/g, '');
    if (code.length !== 6) throw new Error('番号は 6 けたです。');
  }
  const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const r = await post(base, '/pair/start', { pub: b64(await crypto.subtle.exportKey('raw', mine.publicKey)), qr: !!qr });
  const pcPub = await crypto.subtle.importKey('raw', unb64(r.pub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: pcPub }, mine.privateKey, 256);
  const hk = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const k = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode(code), info: te.encode('glasstalk-pair-v1') }, hk, 256));
  if (await proof(k, 'pc') !== r.proof) throw new Error(qr ? 'この QR コードは、もう使えません。パソコンで出し直して、もう一度読み取ってください。' : '番号が違います。パソコンの画面の番号を、もう一度確かめてください。');
  const name = /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android のスマホ' : 'パソコンのブラウザ';
  await post(base, '/pair/finish', { id: r.id, proof: await proof(k, 'phone'), name, app: location.origin + location.pathname });
  pairing.set({ addr: base, id: r.id, k: b64(k), lastSync: 0 });
}
export function unpair() { pairing.clear(); }

// 同期のようす。画面が見る。
export const syncState = { busy: false, error: '', onChange: null };
const changed = () => { if (syncState.onChange) syncState.onChange(); };

// いますぐ同期する。組になっていなければ、何もしない。
export async function syncNow() {
  const p = pairing.get();
  if (!p || syncState.busy) return false;
  syncState.busy = true; syncState.error = ''; changed();
  try {
    const k = unb64(p.k);
    const call = async (path, obj) => unseal(k, await post(p.addr, path, { id: p.id, ...(await seal(k, { ts: Date.now(), ...obj })) }));
    let mine = [];
    try { mine = await photos.list(); } catch (e) { /* 写真の置き場が開けないときは、写真だけ飛ばす */ }
    let kept = [];
    try { kept = await talks.list(); } catch (e) { /* 同じく、履歴だけ飛ばす */ }
    const r = await call('/sync', {
      lastSync: p.lastSync || 0, scripts: scripts.list(), templates: templates.list(), gone: gone.all(), photos: mine.map(x => x.id), talks: kept.map(x => x.id),
    });
    replaceAll('scripts', r.scripts);
    replaceAll('templates', r.templates);
    gone.set(r.gone);
    for (const id of r.wantPhotos || []) {
      const ph = mine.find(x => x.id === id);
      if (!ph) continue;
      await call('/photo', { photo: { id: ph.id, at: ph.at, lang: ph.lang, main: ph.main, more: ph.more, jpeg: b64(await ph.blob.arrayBuffer()) } });
    }
    for (const id of r.wantTalks || []) {
      const t = kept.find(x => x.id === id);
      if (!t) continue;
      await call('/talk', { talk: { id: t.id, at: t.at, partner: t.partner, mode: t.mode, secs: t.secs, turns: t.turns, wav: t.wav ? b64(await t.wav.arrayBuffer()) : '' } });
    }
    pairing.set({ ...p, lastSync: r.now, lastOk: Date.now() });
    return true;
  } catch (e) {
    syncState.error = (e && e.message) || '同期できませんでした。';
    return false;
  } finally { syncState.busy = false; changed(); }
}
