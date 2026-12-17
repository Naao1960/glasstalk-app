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
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.round(video.videoWidth * scale), h = Math.round(video.videoHeight * scale);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.drawImage(video, 0, 0, w, h);
    let px;
    try { px = ctx.getImageData(0, 0, w, h).data; } catch (e) { return; }
    const gray = new Uint8ClampedArray(w * h);
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
      gray[j] = (px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8;
    }
    let text = null;
    try { text = readQR(gray, w, h); } catch (e) { text = null; }
    if (!text) return;
    stop();
    found(text);
  };

  Promise.all([
    import('./qrread.js').then(m => { readQR = m.readQR; }),
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }),
  ])
    .then(([, s]) => {
      if (done) { s.getTracks().forEach(t => t.stop()); return; }
      stream = s;
      video.srcObject = s;
      return video.play().catch(() => {});
    })
    .then(() => { if (!done) timer = setInterval(look, 200); })
    .catch(e => {
      say.textContent = 'カメラを使えませんでした。「設定」アプリでカメラを許可してください。';
      say.classList.add('bad');
      if (failed) failed(e);
    });

  return stop;
}
