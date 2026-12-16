// 共通部品：会話の録音をためる（同時通訳で「残す」を選んだときだけ使う）。
//   - 声がしている間と、その前後の少しだけをためる。だまっている間は、ためない。
//   - 16kHz・モノラルに落としながらためる（長い会話でも、スマホの記憶を使いすぎないため）。
//   - ためた音は、この端末の中に置く。外へ送るのは、組にしたパソコンとの同期のときだけ。
const RATE = 16000;
const MAX_SEC = 30 * 60;     // 録音の上限（声のある部分の合計）。超えた分は、文字だけ残る
const PRE_SEC = 0.5;         // 話し始めの頭が切れないよう、直前の音も入れる
const TAIL_SEC = 0.7;        // 話し終えたあとも、少しだけ入れる

export class Keeper {
  constructor() { this.chunks = []; this.len = 0; this.pre = []; this.preLen = 0; this.tail = 0; this.pos = 0; this.full = false; }
  get secs() { return this.len / RATE; }

  // frame＝マイクの音、active＝いま声がしているか、rate＝マイクの細かさ
  push(frame, active, rate) {
    if (active) this.tail = rate * TAIL_SEC;
    if (active || this.tail > 0) {
      if (!active) this.tail -= frame.length;
      for (const f of this.pre) this._add(f, rate);
      this.pre = []; this.preLen = 0;
      this._add(frame, rate);
    } else {
      this.pre.push(frame); this.preLen += frame.length;
      while (this.preLen - this.pre[0].length >= rate * PRE_SEC) this.preLen -= this.pre.shift().length;
    }
  }
  _add(f, rate) {
    if (this.len >= RATE * MAX_SEC) { this.full = true; return; }
    const ratio = rate / RATE;
    const out = new Int16Array(Math.ceil(f.length / ratio) + 1);
    let o = 0;
    while (this.pos < f.length) {
      const a = Math.floor(this.pos), b = Math.min(f.length, Math.max(a + 1, Math.floor(this.pos + ratio)));
      let s = 0;
      for (let j = a; j < b; j++) s += f[j];
      s = Math.max(-1, Math.min(1, s / (b - a)));
      out[o++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      this.pos += ratio;
    }
    this.pos -= f.length;
    this.chunks.push(out.subarray(0, o)); this.len += o;
  }
  // ためた音を、WAV のファイルの形にして返す。何も無ければ null。
  wav() {
    if (!this.len) return null;
    const head = new DataView(new ArrayBuffer(44));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) head.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); head.setUint32(4, 36 + this.len * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
    head.setUint32(24, RATE, true); head.setUint32(28, RATE * 2, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true);
    str(36, 'data'); head.setUint32(40, this.len * 2, true);
    return new Blob([head.buffer, ...this.chunks.map(c => c.slice().buffer)], { type: 'audio/wav' });
  }
}
