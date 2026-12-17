// 機能：音声テレプロンプター。
// 決まり：余計なことは一切言わない。声に出すのは原稿の文字だけ。
//   - この機能は Claude を使わない（考える部品が入っていないので、余計なことを言いようがない）。
//   - 「話し終えた」は、音の大きさと間だけで見分ける。話の中身は見ない。
//   - 自分の声を文字にするのは、画面に見せるためだけ。進み方には使わない。
import { Mic, Recorder, play, stopPlaying, toWav, audioContext } from '../parts/audio.js?v=20261217165322';
import { SpeechGate, thresholdFor } from '../parts/gate.js?v=20261217165322';
import { synthesize, transcribe } from '../parts/vendors.js?v=20261217165322';
import { settings, keys } from '../store.js?v=20261217165322';

// 一度作った声は、アプリを開いている間は取っておく（同じ文を作り直さない）。
const voiceCache = new Map();
async function voiceFor(text) {
  const s = settings.all();
  const k = [s.voice, s.rate, text].join('|');
  if (!voiceCache.has(k)) {
    const p = synthesize(text).catch(e => { voiceCache.delete(k); throw e; });
    voiceCache.set(k, p);
  }
  return voiceCache.get(k);
}

// 状態： idle（始める前）／preparing（声を用意している）／reading（読んでいる）／
//        waiting（話し始めを待っている）／hearing（聞いている）／paused（一時停止）／done（終わり）／error
export class Teleprompter {
  constructor(phrases, onChange) {
    this.phrases = phrases;
    this.onChange = onChange || (() => {});
    this.state = 'idle';
    this.index = 0;
    this.heard = phrases.map(() => '');   // 自分が話した内容（文字）。フレーズごと
    this.prepared = 0;
    this.error = '';
    this.level = 0;                        // いまのマイクの音の大きさ（画面の目盛り用）
    this.canShowText = keys.has('openai');
    this.token = 0;                        // 古い続きの処理を捨てるための番号
    this.mic = new Mic();
    this.rec = null;
    this.gate = new SpeechGate({
      gapMs: settings.get('gap') * 1000,
      threshold: thresholdFor(settings.get('sens')),
      onStart: () => this._speechStarted(),
      onEnd: () => this._speechEnded(),
    });
  }

  _set(state) { this.state = state; this.onChange(); }
  _fail(e) {
    this.token++;
    stopPlaying();
    this.mic.close();
    this.error = (e && e.message) || '動かせませんでした。';
    this._set('error');
  }

  // 「始める」を押したとき。ボタンを押した流れの中で呼ぶこと。
  async begin() {
    if (this.state !== 'idle' && this.state !== 'error') return;
    const my = ++this.token;
    this.error = '';
    try {
      await audioContext();
      this._set('preparing');
      await this.mic.open();
      this.rec = new Recorder(this.mic.sampleRate);
      this.mic.onFrame = (frame, level, t) => this._frame(frame, level, t);
      // 全フレーズの声を先に作る。本番で待ち時間を出さないため。
      this.prepared = 0;
      let next = 0;
      const worker = async () => {
        while (next < this.phrases.length) {
          const i = next++;
          await voiceFor(this.phrases[i]);
          if (my !== this.token) return;
          this.prepared++;
          this.onChange();
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (my !== this.token) return;
      this.index = 0;
      this._read();
    } catch (e) { if (my === this.token) this._fail(e); }
  }

  // いまのフレーズを読む。読み終えたら、話し始めを待つ。
  async _read() {
    const my = ++this.token;
    stopPlaying();
    if (this.rec) this.rec.clear();
    this.gate.reset();
    this._set('reading');
    try {
      const buf = await voiceFor(this.phrases[this.index]);
      if (my !== this.token) return;
      const finished = await play(buf);
      if (my !== this.token || !finished) return;
      await new Promise(r => setTimeout(r, 200));   // 読み上げの余韻を、自分の声と取り違えないため
      if (my !== this.token) return;
      this.rec.clear();
      this.gate.reset();
      this._set('waiting');
    } catch (e) { if (my === this.token) this._fail(e); }
  }

  _frame(frame, level, t) {
    this.level = level;
    if (this.state !== 'waiting' && this.state !== 'hearing') return;
    this.rec.push(frame);
    this.gate.feed(level, t);
  }
  _speechStarted() {
    if (this.state !== 'waiting') return;
    this.rec.begin();
    this._set('hearing');
  }
  _speechEnded() {
    if (this.state !== 'hearing') return;
    this._keepWhatWasSaid();
    this._advance();
  }

  // 録った声を文字にして、画面に出す。見せるだけで、進み方には関わらない。
  _keepWhatWasSaid() {
    const samples = this.rec.end();
    const i = this.index;
    if (!samples || !this.canShowText) return;
    this.heard[i] = '…';
    this.onChange();
    transcribe(toWav(samples, this.mic.sampleRate))
      .then(text => { this.heard[i] = text || '（聞き取れませんでした）'; })
      .catch(e => { this.heard[i] = '（文字にできませんでした：' + e.message + '）'; })
      .then(() => this.onChange());
  }

  _advance() {
    if (this.index + 1 >= this.phrases.length) {
      this.token++;
      this.mic.close();
      this._set('done');
      return;
    }
    this.index++;
    this._read();
  }

  // ---- 手で動かす操作（画面のボタン） ----
  get running() { return ['reading', 'waiting', 'hearing', 'paused'].includes(this.state); }
  again() { if (this.running) this._read(); }
  back() { if (this.running) { this.index = Math.max(0, this.index - 1); this._read(); } }
  next() {
    if (!this.running) return;
    if (this.state === 'hearing') this._keepWhatWasSaid();
    this._advance();
  }
  pause() {
    if (!['reading', 'waiting', 'hearing'].includes(this.state)) return;
    this.token++;
    stopPlaying();
    this.rec.clear();
    this.gate.reset();
    this._set('paused');
  }
  resume() { if (this.state === 'paused') this._read(); }
  stop() {
    this.token++;
    stopPlaying();
    this.mic.onFrame = null;
    this.mic.close();
    this.state = 'idle';
  }
}
