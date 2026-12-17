// 土台：このブラウザの中の保存場所。外へは何も送らない。
const P = 'gt.';

function read(name, fallback) {
  try { const v = localStorage.getItem(P + name); return v == null ? fallback : JSON.parse(v); }
  catch (e) { return fallback; }
}
function write(name, value) { localStorage.setItem(P + name, JSON.stringify(value)); }

// ---- 設定 ----
const DEFAULTS = {
  micId: '',            // 使うマイク（空＝ブラウザに任せる）
  outId: '',            // 声を出す先（空＝ブラウザに任せる）。自分の耳（グラス）
  outId2: '',           // 相手への声を出す先（空＝ブラウザに任せる）。同時通訳で使う
  partner: 'en',        // 同時通訳の相手の言語
  mode: 'A',            // 同時通訳のやり方。A＝区切りごと、B＝話しながら
  keep: false,          // 同時通訳で、会話の録音と文字起こしを残すか
  advFreq: 2,           // アドバイスの多さ 1=少なめ 2=ふつう 3=多め
  advTpl: '',           // アドバイスで選んである「見ていてほしい点」のひな形
  glossary: '',         // 用語集（人名・社名・専門の言葉）。同時通訳で毎回 Claude に渡す
  voice: 'Kore',        // Chirp 3 HD の声の名前
  rate: 1.0,            // 読む速さ
  gap: 1.2,             // 「話し終えた」とみなす間（秒）
  sens: 2,              // マイクの感度 1=にぶい 2=ふつう 3=するどい
  meRight: true,       // 同時通訳の画面で、自分が右側（false なら左側）
  theme: 'light',       // 画面の色。light＝ライト、dark＝ダーク（OSIRU と同じ色）、auto＝端末の設定に合わせる
};
export const settings = {
  all() { return { ...DEFAULTS, ...read('settings', {}) }; },
  get(k) { return this.all()[k]; },
  set(k, v) { const s = read('settings', {}); s[k] = v; write('settings', s); },
};

// ---- APIキー ----
// 登録したあとは、画面に出さない。読み出すのは、3社へつなぐ部品だけ。
export const KEY_NAMES = ['openai', 'anthropic', 'google'];
export const keys = {
  has(name) { return !!read('keys', {})[name]; },
  get(name) { return read('keys', {})[name] || ''; },
  set(name, value) { const k = read('keys', {}); k[name] = String(value).trim(); write('keys', k); },
  remove(name) { const k = read('keys', {}); delete k[name]; write('keys', k); },
};

// ---- パソコンとの同期のための控え ----
// gone＝消したものの記録（消したことを、パソコンにも伝えるため）。 pairing＝組にしたパソコン（アドレスと合い鍵）。
export const gone = {
  all() { return { scripts: {}, templates: {}, ...read('gone', {}) }; },
  add(kind, id) { const g = this.all(); g[kind][id] = Date.now(); write('gone', g); },
  set(g) { write('gone', g); },
};
export const pairing = {
  get() { return read('pair', null); },
  set(v) { write('pair', v); },
  clear() { localStorage.removeItem(P + 'pair'); },
};
// 同期でそろえた結果に、まるごと入れ替える。
export function replaceAll(kind, items) { if (Array.isArray(items)) write(kind, items); }

// ---- テレプロンプターの原稿 ----
// 原稿＝ { id, title, text, updated }。text の 1 行が 1 フレーズ。
export const scripts = {
  list() { return read('scripts', []).sort((a, b) => b.updated - a.updated); },
  get(id) { return read('scripts', []).find(s => s.id === id) || null; },
  save(s) {
    const all = read('scripts', []);
    const now = Date.now();
    if (!s.id) { s = { ...s, id: 's' + now.toString(36) + Math.random().toString(36).slice(2, 6) }; }
    s = { ...s, updated: now };
    const i = all.findIndex(x => x.id === s.id);
    if (i >= 0) all[i] = s; else all.push(s);
    write('scripts', all);
    return s;
  },
  remove(id) { write('scripts', read('scripts', []).filter(s => s.id !== id)); gone.add('scripts', id); },
};

// ---- アドバイスの「見ていてほしい点」のひな形 ----
// ひな形＝ { id, title, prompt, updated }。prompt は AI への指示で、自由に書ける。
// いずれパソコンで登録して同期する。それまでは、ここ（スマホ側）でも書ける。
const FIRST_TEMPLATES = [
  { id: 't-shodan', title: '商談用', prompt: '私が早口になっていたら教えてください。相手の質問に、私が答えそびれていたら教えてください。価格と納期の話が出たのに、はっきり決まらないまま次の話に移りそうなときも教えてください。' },
  { id: 't-mendan', title: '面談用', prompt: '私ばかりが長く話していたら教えてください。相手が言いかけてやめた話があったら、聞き直すよう教えてください。' },
  { id: 't-koza', title: '講座用', prompt: '私が早口になっていたら教えてください。専門の言葉を説明なしで使っていたら教えてください。同じ話をくり返していたら教えてください。' },
];
export const templates = {
  list() {
    let all = read('templates', null);
    if (!all) { all = FIRST_TEMPLATES.map((t, i) => ({ ...t, updated: Date.now() - i })); write('templates', all); }
    return all.sort((a, b) => b.updated - a.updated);
  },
  get(id) { return this.list().find(t => t.id === id) || null; },
  save(t) {
    const all = this.list();
    const now = Date.now();
    if (!t.id) t = { ...t, id: 't' + now.toString(36) + Math.random().toString(36).slice(2, 6) };
    t = { ...t, updated: now };
    const i = all.findIndex(x => x.id === t.id);
    if (i >= 0) all[i] = t; else all.push(t);
    write('templates', all);
    return t;
  },
  remove(id) { write('templates', this.list().filter(t => t.id !== id)); gone.add('templates', id); },
};

// 原稿の文字を、フレーズの並びにする。空の行は捨てる。
export function toPhrases(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
}
// 「。」「！」「？」のあとで改行する（原稿を書くときの手助け）。
export function splitBySentence(text) {
  return String(text || '')
    .replace(/([。！？!?]+)(?!\n)/g, '$1\n')
    .split(/\r?\n/).map(l => l.trim()).filter(Boolean).join('\n');
}

// ---- 写真の翻訳の履歴 ----
// 写真は大きいので、ブラウザの中の入れ物（IndexedDB）に置く。外へは送らない。
// 1件＝ { id, at, lang, main, more, blob }
function photoDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('glasstalk', 2);
    req.onupgradeneeded = () => {
      for (const name of ['photos', 'talks']) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error('この端末の保存場所を開けませんでした。'));
  });
}
const photoTx = (mode, fn) => dbTx('photos', mode, fn);
async function dbTx(name, mode, fn) {
  const db = await photoDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(name, mode);
      const req = fn(tx.objectStore(name));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => reject(new Error('この端末に保存できませんでした。'));
    });
  } finally { db.close(); }
}
export const photos = {
  async list() { const all = await photoTx('readonly', s => s.getAll()); return (all || []).sort((a, b) => b.at - a.at); },
  get(id) { return photoTx('readonly', s => s.get(id)); },
  async save(p) { const item = { ...p, id: p.id || 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: p.at || Date.now() }; await photoTx('readwrite', s => s.put(item)); return item; },
  remove(id) { return photoTx('readwrite', s => s.delete(id)); },
};

// ---- 同時通訳の履歴（「残す」を選んだ会話だけ） ----
// 1件＝ { id, at, partner, mode, secs, turns:[{who,src,dst}], wav（録音。無いこともある） }
export const talks = {
  async list() { const all = await dbTx('talks', 'readonly', s => s.getAll()); return (all || []).sort((a, b) => b.at - a.at); },
  get(id) { return dbTx('talks', 'readonly', s => s.get(id)); },
  async save(t) { const item = { ...t, id: t.id || 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: t.at || Date.now() }; await dbTx('talks', 'readwrite', s => s.put(item)); return item; },
  remove(id) { return dbTx('talks', 'readwrite', s => s.delete(id)); },
};
