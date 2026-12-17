// 共通の部品「文字にする（話しながら）」：マイクの音を流しながら OpenAI へ送り、文字を少しずつ受け取る。
// 同時通訳 B で使う。つなぎ方は OpenAI の資料（Realtime の文字起こし）による。
//   1. 鍵を使って、短い時間だけ使える合い札（client secret）をもらう。
//   2. その合い札で、OpenAI と直接つなぐ（WebSocket）。こちらのサーバーは通らない。
//   3. 音は 24kHz・モノラルの PCM16 を送る。話し終えたら「ここまで」と知らせる（commit）。
// 2026-12-18、OpenAI の資料と照合した。送る形（client_secrets の中身・session.update の形・
//   wss://…?intent=transcription・できごとの名前・モデル名 gpt-live-transcribe）は、資料どおり。
//   ただし資料の「ブラウザから WebSocket」の例は model= のほうで、intent=transcription の例はない。
// 注意：このつなぎ方は、本物の鍵ではまだ確かめていない。資料に「ブラウザから文字起こしの合い札でつなげる」との明記は無い。
import { keys } from '../store.js?v=20261217172220';
import { VendorError, MODELS } from './vendors.js?v=20261217172220';

const WS_URL = 'wss://api.openai.com/v1/realtime?intent=transcription';
const SECRET_URL = 'https://api.openai.com/v1/realtime/client_secrets';

export class LiveTranscriber {
  // languages： 聞こえてくる言語の候補（例 ['ja','en']）
  constructor({ languages, onDelta, onDone, onError }) {
    this.languages = languages;
    this.onDelta = onDelta || (() => {});
    this.onDone = onDone || (() => {});
    this.onError = onError || (() => {});
    this.ws = null;
    this.turns = [];          // 話の区切り。{ id, text, done }
    this.byId = new Map();
    this.closing = false;
  }

  _sessionAudio() {
    return { input: { format: { type: 'audio/pcm', rate: 24000 }, transcription: { model: MODELS.sttLive, languages: this.languages, delay: 'low' }, turn_detection: null } };
  }

  async open() {
    const key = keys.get('openai');
    if (!key) throw new VendorError('OpenAI の鍵が登録されていません。', 'nokey');
    // 合い札をもらう。もらえないときは、鍵そのものでつなぐ（送り先は同じ OpenAI だけ）。
    let token = key;
    try {
      const res = await fetch(SECRET_URL, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: { type: 'transcription', audio: { input: { transcription: { model: MODELS.sttLive } } } } }),
      });
      if (res.status === 401 || res.status === 403) throw new VendorError('OpenAI の鍵が通りませんでした。設定で入れ直してください。', 'key');
      if (res.ok) { const data = await res.json(); if (data && data.value) token = data.value; }
    } catch (e) { if (e instanceof VendorError) throw e; /* つながらないときは、鍵そのもので試す */ }

    await new Promise((resolve, reject) => {
      let settled = false;
      const fail = msg => { if (!settled) { settled = true; reject(new VendorError(msg, 'net')); } };
      let ws;
      try { ws = new WebSocket(WS_URL, ['realtime', 'openai-insecure-api-key.' + token]); }
      catch (e) { return fail('OpenAI（話しながら文字にする）につなげませんでした。'); }
      this.ws = ws;
      const timer = setTimeout(() => fail('OpenAI（話しながら文字にする）につながりませんでした。'), 10000);
      ws.onopen = () => {
        clearTimeout(timer);
        ws.send(JSON.stringify({ type: 'session.update', session: { type: 'transcription', audio: this._sessionAudio() } }));
        if (!settled) { settled = true; resolve(); }
      };
      ws.onerror = () => { clearTimeout(timer); fail('OpenAI（話しながら文字にする）につながりませんでした。'); };
      ws.onclose = () => {
        clearTimeout(timer);
        fail('OpenAI（話しながら文字にする）につながりませんでした。');
        if (!this.closing) this.onError(new VendorError('OpenAI とのつながりが切れました。', 'net'));
      };
      ws.onmessage = ev => this._message(ev.data);
    });
  }

  _turnFor(id) {
    if (this.byId.has(id)) return this.byId.get(id);
    const t = this.turns.find(x => x.id == null);   // まだ番号の付いていない、いちばん古い区切り
    if (!t) return null;
    t.id = id; this.byId.set(id, t);
    return t;
  }
  _message(raw) {
    let ev;
    try { ev = JSON.parse(raw); } catch (e) { return; }
    if (ev.type === 'conversation.item.input_audio_transcription.delta') {
      const t = this._turnFor(ev.item_id);
      if (t && !t.done) { t.text += ev.delta || ''; this.onDelta(t); }
    } else if (ev.type === 'conversation.item.input_audio_transcription.completed') {
      const t = this._turnFor(ev.item_id);
      if (t && !t.done) { t.text = (ev.transcript || t.text || '').trim(); t.done = true; this.onDone(t); }
    } else if (ev.type === 'conversation.item.input_audio_transcription.failed') {
      const t = this._turnFor(ev.item_id);
      if (t && !t.done) { t.done = true; this.onDone(t); }
    } else if (ev.type === 'input_audio_buffer.committed') {
      this._turnFor(ev.item_id);
    } else if (ev.type === 'error') {
      this.onError(new VendorError('OpenAI（話しながら文字にする）が頼みを受け付けませんでした。' + (ev.error && ev.error.message ? '（' + ev.error.message + '）' : ''), 'request'));
    }
  }

  get ready() { return !!this.ws && this.ws.readyState === 1; }
  // 話し始め。返ってきた区切りに、文字が少しずつ入っていく。
  beginTurn() { const t = { id: null, text: '', done: false }; this.turns.push(t); return t; }
  // 音を送る。pcm は 24kHz の Int16Array。
  append(pcm) {
    if (!this.ready) return;
    const u8 = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    let bin = '';
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    this.ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: btoa(bin) }));
  }
  // 話し終え。「ここまで」と知らせる。
  commit() { if (this.ready) this.ws.send(JSON.stringify({ type: 'input_audio_buffer.commit' })); }
  close() {
    this.closing = true;
    if (this.ws) { try { this.ws.close(); } catch (e) {} }
    this.ws = null;
  }
}

// 音を、送る形（24kHz・PCM16）に直す。
export function toPcm16(samples, fromRate, toRate = 24000) {
  const ratio = fromRate / toRate;
  const n = Math.floor(samples.length / ratio);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.min(samples.length, Math.floor((i + 1) * ratio)));
    let s = 0;
    for (let j = a; j < b; j++) s += samples[j];
    s = Math.max(-1, Math.min(1, s / (b - a)));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}
