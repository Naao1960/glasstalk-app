// 共通の部品「区切る」：話し始めた・話し終えた、を見分ける。
// AI は使わない。音の大きさと、間の長さだけで見分ける。話の中身は見ない。
//
// 使い方： gate.feed(音の大きさ, 時刻ミリ秒) をくり返し呼ぶ。
//   話し始めたら onStart()、話し終えたら onEnd() が1回ずつ呼ばれる。
//   話し始める前の沈黙は、いくら長くても待つ（onEnd は呼ばない）。
export class SpeechGate {
  constructor({ gapMs = 1200, threshold = 0.02, minVoiceMs = 150, onStart, onEnd } = {}) {
    this.gapMs = gapMs;            // この長さだけ声が止んだら「話し終えた」
    this.threshold = threshold;    // これより大きい音を「声」とみなす
    this.minVoiceMs = minVoiceMs;  // これより短い音（物音）は声とみなさない
    this.onStart = onStart || (() => {});
    this.onEnd = onEnd || (() => {});
    this.reset();
  }
  reset() {
    this.speaking = false;
    this.voiceSince = null;   // 声が続き始めた時刻
    this.lastVoice = null;    // 最後に声があった時刻
  }
  feed(level, t) {
    const loud = level >= this.threshold;
    if (!this.speaking) {
      if (loud) {
        if (this.voiceSince == null) this.voiceSince = t;
        if (t - this.voiceSince >= this.minVoiceMs) {
          this.speaking = true;
          this.lastVoice = t;
          this.onStart();
        }
      } else {
        this.voiceSince = null;
      }
      return;
    }
    if (loud) { this.lastVoice = t; return; }
    if (t - this.lastVoice >= this.gapMs) {
      this.reset();
      this.onEnd();
    }
  }
}

// 感度（1〜3）を、音の大きさのしきい値に直す。
export function thresholdFor(sens) {
  return ({ 1: 0.04, 2: 0.02, 3: 0.01 })[sens] || 0.02;
}
