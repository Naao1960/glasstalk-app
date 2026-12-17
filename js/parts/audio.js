// 共通の部品「聞く」と「話す」。音の出入口。
// いまはブラウザが選んだマイクとスピーカーを使う。グラスは Bluetooth のヘッドセットとしてつなぐ。
import { settings } from '../store.js?v=20261217165322';

let ctx = null;
let lastTime = -1, lastWall = 0;   // 前に使ったときの時計。外の時間が進んだのに進んでいなければ、音は死んでいる。

// iPhone では、電話・通話アプリ・ほかの音が割り込むと、音の土台が止まる。
// 止まったまま「動いている」ふりをすることもあり、そのときは音が出ないのに文字だけ進む。
// そこで、使うたびに生きているか確かめ、死んでいれば作り直す。
function newCtx() { return new (window.AudioContext || window.webkitAudioContext)(); }

// 音を扱う土台。必ず、ボタンを押した流れの中で最初の1回を呼ぶ（ブラウザの決まり）。
export async function audioContext(sink) {
  if (!ctx) { ctx = newCtx(); lastTime = -1; }
  if (ctx.state !== 'running') { try { await ctx.resume(); } catch (e) { /* あとで作り直す */ } }
  // まだ動かない、または時計が進んでいない（＝鳴らない）なら、作り直す。
  const waited = Date.now() - lastWall;
  const stuck = ctx.state !== 'running' || (lastTime >= 0 && waited > 300 && ctx.currentTime <= lastTime);
  if (stuck) {
    try { await ctx.close(); } catch (e) { /* もう閉じている */ }
    ctx = newCtx(); lastTime = -1;
    try { await ctx.resume(); } catch (e) { /* 押した流れの外だと、ここで止まる */ }
  }
  lastTime = ctx.currentTime; lastWall = Date.now();
  // Bluetooth のグラスにつなぎ替わる間、はじめの声が切れてしまう。
  // そこで土台を作ったあと一度だけ、聞こえない音を 0.4 秒流して、道を開けておく。
  if (!ctx.__warm) {
    ctx.__warm = true;
    try {
      const q = ctx.createBufferSource();
      q.buffer = ctx.createBuffer(1, Math.max(1, Math.round(ctx.sampleRate * 0.4)), ctx.sampleRate);
      q.connect(ctx.destination); q.start();
      await new Promise(r => setTimeout(r, 450));
    } catch (e) { /* 鳴らせなくても先へ */ }
  }
  // 声を出す先。sink を渡さなければ、設定の「声を出す先」（自分の耳＝グラス）。
  const out = sink === undefined ? settings.get('outId') : sink;
  if (typeof ctx.setSinkId === 'function' && (ctx.sinkId || '') !== (out || '')) {
    try { await ctx.setSinkId(out || ''); } catch (e) { /* 選べない機種では任せる */ }
  }
  return ctx;
}

// ---- 話す ----
let playing = null;

// 声のデータ（AudioBuffer）を鳴らす。鳴り終えたら resolve(true)。止められたら resolve(false)。
export async function play(buffer, sink) {
  stopPlaying();
  let c = await audioContext(sink);
  return new Promise(resolve => {
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.connect(c.destination);
    const me = { src, done: false, resolve };
    src.onended = () => { if (me.done) return; me.done = true; if (playing === me) playing = null; resolve(true); };
    playing = me;
    src.start();
  });
}
export function stopPlaying() {
  if (!playing) return;
  const me = playing; playing = null;
  me.done = true;
  try { me.src.stop(); } catch (e) { /* もう止まっている */ }
  me.resolve(false);
}

// ---- 聞く ----
// マイクを開き、音の大きさと、音そのものを渡す。
//   onFrame(音のかたまり Float32Array, 大きさ, 時刻ミリ秒)
export class Mic {
  constructor() { this.stream = null; this.node = null; this.source = null; this.hold = null; this.onFrame = null; this.sampleRate = 48000; }

  async open() {
    if (this.stream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('このブラウザでは、マイクを使えません。');
    }
    const id = settings.get('micId');
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
    if (id) audio.deviceId = { exact: id };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    } catch (e) {
      if (id && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
        delete audio.deviceId;   // 選んであったマイクが見つからない。任せて開き直す。
        this.stream = await navigator.mediaDevices.getUserMedia({ audio });
      } else if (e.name === 'NotAllowedError') {
        throw new Error('マイクの使用が許可されていません。ブラウザの設定で、マイクを許可してください。');
      } else if (e.name === 'NotFoundError') {
        throw new Error('マイクが見つかりません。');
      } else { throw e; }
    }
    const c = await audioContext();
    this.sampleRate = c.sampleRate;
    await c.audioWorklet.addModule(new URL('./mic-worklet.js', import.meta.url));
    this.source = c.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(c, 'mic-tap', { numberOfInputs: 1, numberOfOutputs: 0 });
    this.node.port.onmessage = ev => {
      const frame = ev.data;
      if (this.onFrame) this.onFrame(frame, rms(frame), performance.now());
      if (this.onTap) this.onTap(frame);   // 録音をためる係へ（同時通訳で「残す」のときだけ）
    };
    this.source.connect(this.node);
    // Bluetooth のマイクは、音の「道」が開いていないと無音しか返さないことがある。
    // （テレプロンプターは先に声を出すので動き、同時通訳は何も鳴らさないので動かなかった）
    // そこで、聞いている間ずっと、聞こえない音を流し続けて道を開けておく。
    try {
      const q = c.createBufferSource();
      q.buffer = c.createBuffer(1, Math.max(1, Math.round(c.sampleRate * 0.5)), c.sampleRate);
      q.loop = true;
      const g = c.createGain();
      g.gain.value = 0;
      q.connect(g); g.connect(c.destination);
      q.start();
      this.hold = q;
    } catch (e) { /* 鳴らせなくても、聞くことはできる */ }
  }

  close() {
    if (this.hold) { try { this.hold.stop(); this.hold.disconnect(); } catch (e) {} this.hold = null; }
    if (this.node) { this.node.port.onmessage = null; try { this.node.disconnect(); } catch (e) {} }
    if (this.source) { try { this.source.disconnect(); } catch (e) {} }
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = this.node = this.source = null;
  }
}

export function rms(frame) {
  let s = 0;
  for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
  return Math.sqrt(s / frame.length);
}

// ---- 録った音をまとめる ----
// 直前の少し（話し始めの頭が切れないように）を取っておき、話している間の音をつなげる。
export class Recorder {
  constructor(sampleRate, preRollSec = 0.5, maxSec = 60) {
    this.sampleRate = sampleRate;
    this.preMax = Math.ceil(sampleRate * preRollSec);
    this.max = Math.ceil(sampleRate * maxSec);
    this.pre = [];      // 直前の音
    this.preLen = 0;
    this.chunks = null; // 録っている間の音
    this.len = 0;
  }
  push(frame) {
    if (this.chunks) {
      if (this.len < this.max) { this.chunks.push(frame); this.len += frame.length; }
      return;
    }
    this.pre.push(frame); this.preLen += frame.length;
    while (this.preLen - this.pre[0].length >= this.preMax) { this.preLen -= this.pre.shift().length; }
  }
  begin() { this.chunks = this.pre.slice(); this.len = this.preLen; }
  get recording() { return !!this.chunks; }
  // 録った音を1本にして返す。録っていなければ null。
  end() {
    if (!this.chunks) return null;
    const out = new Float32Array(this.len);
    let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.length; }
    this.chunks = null; this.len = 0; this.pre = []; this.preLen = 0;
    return out;
  }
  clear() { this.chunks = null; this.len = 0; this.pre = []; this.preLen = 0; }
}

// 音を 16kHz・モノラルの WAV にする（声を文字にする相手へ送る形）。
export function toWav(samples, fromRate, toRate = 16000) {
  const ratio = fromRate / toRate;
  const n = Math.floor(samples.length / ratio);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, toRate, true); v.setUint32(28, toRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += samples[j];
    s = b > a ? s / (b - a) : 0;
    s = Math.max(-1, Math.min(1, s));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// 使えるマイクとスピーカーの一覧。名前は、マイクを一度許可したあとでないと出ない。
export async function listDevices() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return { mics: [], outs: [] };
  const all = await navigator.mediaDevices.enumerateDevices();
  return {
    mics: all.filter(d => d.kind === 'audioinput' && d.deviceId),
    outs: all.filter(d => d.kind === 'audiooutput' && d.deviceId),
  };
}
export function canChooseOutput() {
  const C = window.AudioContext || window.webkitAudioContext;
  return !!(C && C.prototype && typeof C.prototype.setSinkId === 'function');
}
