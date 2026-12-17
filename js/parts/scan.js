// カメラで QR コードを読む。GlassTalk の中で読むので、ほかのブラウザには行かない。
// 読んだ文字は、そのままこのアプリに渡る。写真は残さないし、どこにも送らない。
// 読み取る部品は、カメラを開くときに読み込む（この画面を使わない人には、読み込ませない）。

// 画面いっぱいにカメラを出して、QR コードが読めたら found(文字) を呼ぶ。
// 戻り値は、外から止めるための関数。
export function scanQR(found, failed) {
  const back = document.createElement('div');
  back.className = 'scan';
  back.innerHTML = `
    <video playsinline muted autoplay></video>
    <div class="scan-frame"></div>
    <p class="scan-say">パソコンの画面の QR コードに、カメラを向けてください。</p>
    <button class="btn scan-stop">やめる</button>`;
  document.body.appendChild(back);
  const video = back.querySelector('video');
  const say = back.querySelector('.scan-say');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  let stream = null, timer = null, done = false, readQR = null;
  let tries = 0, began = 0, last = '';
  const stop = () => {
    if (done) return;
    done = true;
    clearInterval(timer);
    if (stream) stream.getTracks().forEach(t => t.stop());
    back.remove();
  };
  back.querySelector('.scan-stop').addEventListener('click', () => { stop(); });

  const look = () => {
    if (done || video.readyState < 2 || !video.videoWidth) return;
    // 大きすぎると遅いので、長いほうを 640 までに縮めて読む
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.round(video.videoWidth * scale), h = Math.round(video.videoHeight * scale);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.drawImage(video, 0, 0, w, h);
    let px;
    try { px = ctx.getImageData(0, 0, w, h).data; } catch (e) { return; }
    const gray = new Uint8ClampedArray(w * h);
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
      gray[j] = (px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8;
    }
    // まん中だけを切り出したものでも試す（遠目のときに効く）
    let text = null;
    try { text = readQR(gray, w, h); } catch (e) { text = null; }
    if (!text) {
      const side = Math.round(Math.min(w, h) * 0.8), x0 = (w - side) >> 1, y0 = (h - side) >> 1;
      const cut = new Uint8ClampedArray(side * side);
      for (let y = 0; y < side; y++) cut.set(gray.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + side), y * side);
      try { text = readQR(cut, side, side); } catch (e) { text = null; }
    }
    tries++;
    if (!text) {
      const sec = Math.round((Date.now() - began) / 1000);
      say.textContent = sec < 8
        ? 'QR コードをさがしています…（' + sec + ' 秒）'
        : 'まだ読めません。少し離して、QR コードが画面の半分くらいの大きさに見えるようにしてください。';
      return;
    }
    // 同じ QR コードを続けて読んでも、数えないようにする
    if (text === last) return;
    last = text;
    // found が文字を返したら「まだ続きがある」。そのまま読み続ける。
    const more = found(text, true);
    if (typeof more === 'string') { say.textContent = more; return; }
    // 読めたことが、はっきり分かるようにする
    clearInterval(timer);
    timer = null;
    back.querySelector('.scan-frame').classList.add('ok');
    say.textContent = '読めました';
    say.classList.add('good');
    try { navigator.vibrate && navigator.vibrate(60); } catch (e) {}
    setTimeout(() => { stop(); found(text); }, 600);
  };

  Promise.all([
    import('./qrread.js?v=20261217165322').then(m => { readQR = m.readQR; }),
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false }),
  ])
    .then(([, s]) => {
      if (done) { s.getTracks().forEach(t => t.stop()); return; }
      stream = s;
      video.srcObject = s;
      return video.play().catch(() => {});
    })
    .then(() => { if (!done) { began = Date.now(); say.textContent = 'QR コードをさがしています…'; timer = setInterval(look, 250); } })
    .catch(e => {
      say.textContent = 'カメラを使えませんでした。「設定」アプリでカメラを許可してください。';
      say.classList.add('bad');
      if (failed) failed(e);
    });

  return stop;
}
