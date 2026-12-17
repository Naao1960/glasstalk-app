// 画面。どの画面を出すかは、アドレスの # のうしろで決める。
import { settings, keys, scripts, templates, photos, talks, pairing, toPhrases, splitBySentence } from './store.js?v=20261217165518';
import { Keeper } from './parts/keep.js?v=20261217165518';
import { ICON } from './icons.js?v=20261217165518';
import { Teleprompter } from './features/teleprompter.js?v=20261217165518';
import { Mic, audioContext, play, stopPlaying, listDevices, canChooseOutput } from './parts/audio.js?v=20261217165518';
import { thresholdFor } from './parts/gate.js?v=20261217165518';
import { synthesize, VOICES, LANGS } from './parts/vendors.js?v=20261217165518';
import { Interpreter } from './features/interpreter.js?v=20261217165518';
import { LiveInterpreter } from './features/interpreter-live.js?v=20261217165518';
import { Advisor, FREQ } from './features/advisor.js?v=20261217165518';
import { prepareImage, translatePhoto, Speaker } from './features/photo.js?v=20261217165518';
import { pair, unpair, syncNow, syncState, readPairLink } from './parts/sync.js?v=20261217165518';
import { scanQR } from './parts/scan.js?v=20261217165518';

const app = document.getElementById('app');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const go = hash => { location.hash = hash; };
let cleanup = null;   // いまの画面を離れるときに呼ぶ片づけ

function bar(title, back, right = '') {
  return `<div class="bar">${back ? `<button class="back" data-go="${back}" aria-label="戻る">‹</button>` : ''}<h1>${esc(title)}</h1>${right}</div>`;
}
function show(html) {
  app.innerHTML = html;
  app.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
  window.scrollTo(0, 0);
}
const on = (sel, ev, fn) => app.querySelectorAll(sel).forEach(el => el.addEventListener(ev, fn));

// ================= ホーム =================
function home() {
  const missing = [];
  if (!keys.has('google')) missing.push('Google');
  if (!keys.has('openai')) missing.push('OpenAI');
  if (!keys.has('anthropic')) missing.push('Anthropic');
  show(`
    ${bar('GlassTalk', '', '<button class="ic" data-go="#settings">⚙ 設定</button>')}
    <div class="body">
      ${pairing.get() ? `<p class="dim" style="text-align:center;margin:-4px 0 10px">パソコン（${esc(pairing.get().addr.replace(/^https?:[/][/]/, ""))}）と組になっています</p>` : ""}
      ${missing.length ? `<div class="status warn"><i></i>鍵（APIキー）が未登録です：${missing.join('、')}</div>
      <button class="btn" data-go="#settings">カメラで QR コードを読み取って、鍵を入れる</button>` : ''}
      <button class="big" data-go="#tp"><div class="sym">${ICON.tp}</div><div><b>テレプロンプター</b><small>原稿を1フレーズずつ耳に届ける</small></div></button>
      <button class="big" data-go="#interp"><div class="sym">${ICON.interp}</div><div><b>同時通訳<span class="tag">A・B を聞き比べ</span></b><small>相手の言葉を日本語に、自分の言葉を相手の言語に</small></div></button>
      <button class="big" data-go="#adv"><div class="sym">${ICON.adv}</div><div><b>アドバイス</b><small>会話を聞いて、ときどき短く助言</small></div></button>
      <button class="big" data-go="#photo"><div class="sym">${ICON.photo}</div><div><b>写真の翻訳</b><small>撮った文字を日本語で説明</small></div></button>
      <p class="dim">声と文字は、この端末から OpenAI・Anthropic・Google へ直接送ります。こちらのサーバーは通りません。</p>
    </div>`);
}

// ================= テレプロンプター：原稿を選ぶ =================
function tpList() {
  const list = scripts.list();
  const s = settings.all();
  show(`
    ${bar('テレプロンプター', '#home', '<button class="ic" data-go="#tp/edit/new">＋ 新しく書く</button>')}
    <div class="body">
      ${list.length ? '' : '<p class="dim">原稿がまだありません。「＋ 新しく書く」で作ってください。</p>'}
      ${list.map(x => {
        const n = toPhrases(x.text).length;
        return `<div class="card"><b>${esc(x.title || '（題なし）')}</b><small>${n} フレーズ</small>
          <div class="row"><button class="btn main" data-go="#tp/run/${x.id}" ${n ? '' : 'disabled'}>▶ 始める</button>
          <button class="btn" style="flex:none" data-go="#tp/edit/${x.id}">直す</button></div></div>`;
      }).join('')}
      <p class="label">待つ長さ（話し終えてから次を読むまで）</p>
      <div class="seg" data-set="gap">${[[0.8, '短め'], [1.2, 'ふつう'], [2.0, '長め']].map(([v, l]) => `<button data-v="${v}" class="${s.gap === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="label">読む速さ</p>
      <div class="seg" data-set="rate">${[[0.85, 'ゆっくり'], [1.0, 'ふつう'], [1.15, '速め']].map(([v, l]) => `<button data-v="${v}" class="${s.rate === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div>`);
  bindSegs();
}
// 画面の色（テーマ）。変わるのは色だけで、画面の組み立ては同じ。
const darkWanted = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = settings.get('theme');
  const dark = t === 'dark' || (t === 'auto' && darkWanted.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = dark ? '#0c0c0c' : '#0b6e6e';
}
darkWanted.addEventListener('change', applyTheme);
applyTheme();

function bindSegs() {
  on('.seg[data-set] button', 'click', ev => {
    const seg = ev.currentTarget.parentElement;
    settings.set(seg.dataset.set, Number(ev.currentTarget.dataset.v));
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === ev.currentTarget));
  });
}

// ================= テレプロンプター：原稿を書く・直す =================
function tpEdit(id) {
  const cur = id === 'new' ? { title: '', text: '' } : scripts.get(id);
  if (!cur) return go('#tp');
  show(`
    ${bar(id === 'new' ? '新しい原稿' : '原稿を直す', '#tp')}
    <div class="body">
      <input class="text" id="title" placeholder="原稿の題" value="${esc(cur.title)}" maxlength="60">
      <p class="label">原稿（1 行が 1 フレーズ。改行で区切ります）</p>
      <textarea class="text" id="text" placeholder="例：&#10;みなさん、こんにちは。&#10;本日はお集まりいただき、ありがとうございます。">${esc(cur.text)}</textarea>
      <div class="row"><button class="btn small" id="split">「。」で区切る</button><span class="dim" id="count" style="text-align:right"></span></div>
      <ul class="lines" id="long"></ul>
      <button class="btn main" id="save">保存する</button>
      ${id === 'new' ? '' : '<button class="btn stop" id="del">この原稿を消す</button>'}
    </div>`);
  const text = app.querySelector('#text');
  const check = () => {
    const ph = toPhrases(text.value);
    app.querySelector('#count').textContent = ph.length + ' フレーズ';
    const long = ph.map((p, i) => [i + 1, p]).filter(([, p]) => p.length > 40);
    app.querySelector('#long').innerHTML = long.map(([n, p]) => `<li class="long">${n} 行目が長めです（${p.length} 字）。ひと息で言える長さ（40 字まで）をおすすめします。</li>`).join('');
  };
  text.addEventListener('input', check);
  check();
  on('#split', 'click', () => { text.value = splitBySentence(text.value); check(); });
  on('#save', 'click', () => {
    const title = app.querySelector('#title').value.trim();
    scripts.save({ ...(cur.id ? { id: cur.id } : {}), title: title || '（題なし）', text: toPhrases(text.value).join('\n') });
    go('#tp');
  });
  on('#del', 'click', () => {
    if (confirm('この原稿を消します。元には戻せません。よろしいですか？')) { scripts.remove(cur.id); go('#tp'); }
  });
}

// ================= テレプロンプター：実行中 =================
const STATE_TEXT = {
  preparing: '声を用意しています…', reading: '読んでいます…', waiting: 'どうぞ、話してください',
  hearing: 'あなたの声を聞いています…', paused: '一時停止中', done: '最後まで終わりました',
};
function tpRun(id) {
  const sc = scripts.get(id);
  if (!sc) return go('#tp');
  const phrases = toPhrases(sc.text);
  let tp = null;
  let timer = null;

  const draw = () => {
    if (!tp || tp.state === 'idle' || tp.state === 'error') {
      const noGoogle = !keys.has('google');
      show(`
        ${bar(sc.title, '#tp')}
        <div class="body">
          ${tp && tp.state === 'error' ? `<div class="status warn"><i></i>${esc(tp.error)}</div>` : ''}
          ${noGoogle ? '<div class="status warn"><i></i>Google の鍵が未登録です。読み上げの声を作れません。</div><button class="btn" data-go="#settings">設定を開く</button>' : ''}
          ${keys.has('openai') ? '' : '<div class="status warn"><i></i>OpenAI の鍵が未登録です。読み上げは動きますが、あなたが話した内容は文字で出ません。</div>'}
          <p class="dim">${phrases.length} フレーズ。イヤホンかグラスをつないでから、始めてください。</p>
          <div class="spacer"></div>
          <button class="btn main" id="begin" ${noGoogle ? 'disabled' : ''}>▶ 始める</button>
        </div>`);
      on('#begin', 'click', () => { tp = new Teleprompter(phrases, draw); tp.begin(); });
      return;
    }
    if (tp.state === 'preparing') {
      show(`
        ${bar(sc.title, '#tp')}
        <div class="body">
          <div class="status live"><i></i>${STATE_TEXT.preparing}（${tp.prepared} / ${phrases.length}）</div>
          <div class="prog"><i style="width:${(tp.prepared / phrases.length) * 100}%"></i></div>
          <p class="dim">本番で待ち時間が出ないように、先に全部の声を作っています。</p>
        </div>`);
      return;
    }
    const i = tp.index;
    const done = tp.state === 'done';
    const past = [];
    for (let k = i - 1; k >= 0 && past.length < 3; k--) past.push(k);
    show(`
      ${bar(sc.title, '#tp', `<span class="ic">${done ? phrases.length : i + 1} / ${phrases.length}</span>`)}
      <div class="body">
        <div class="prog"><i style="width:${((done ? phrases.length : i) / phrases.length) * 100}%"></i></div>
        <p class="label">${done ? '最後のフレーズ' : 'いま読んだフレーズ'}</p>
        <div class="now">${esc(phrases[i])}</div>
        <p class="label">あなたが話した内容</p>
        <div class="said">${esc(tp.heard[i])}</div>
        <div class="status ${['reading', 'hearing'].includes(tp.state) ? 'live' : ''} ${tp.state === 'paused' ? 'warn' : ''}"><i></i>${STATE_TEXT[tp.state] || ''}</div>
        ${done ? '' : '<div class="meter" title="マイクの音の大きさ"><i id="lv"></i><u id="th"></u></div>'}
        ${!done && phrases[i + 1] ? `<p class="dim">次：${esc(phrases[i + 1])}</p>` : ''}
        ${past.length ? `<p class="label">ここまで</p><ul class="past">${past.map(k => `<li>${esc(phrases[k])}<span>${esc(tp.heard[k])}</span></li>`).join('')}</ul>` : ''}
        <div class="spacer"></div>
        ${done ? '<button class="btn main" data-go="#tp">原稿の一覧へ戻る</button>' : `
        <div class="row"><button class="btn" id="back">◀ 戻る</button><button class="btn" id="again">もう一度</button><button class="btn" id="next">次へ ▶</button></div>
        <button class="btn stop" id="pause">${tp.state === 'paused' ? '▶ 再開' : 'II 一時停止'}</button>`}
      </div>`);
    on('#back', 'click', () => tp.back());
    on('#again', 'click', () => tp.again());
    on('#next', 'click', () => tp.next());
    on('#pause', 'click', () => (tp.state === 'paused' ? tp.resume() : tp.pause()));
    const th = app.querySelector('#th');
    if (th) th.style.left = levelToPercent(thresholdFor(settings.get('sens'))) + '%';
  };

  timer = setInterval(() => {
    const lv = app.querySelector('#lv');
    if (lv && tp) lv.style.width = levelToPercent(tp.level) + '%';
  }, 80);
  cleanup = () => { clearInterval(timer); if (tp) { tp.onChange = () => {}; tp.stop(); } };
  draw();
}
// 音の大きさ（0〜1）を、目盛りの位置（0〜100）に直す。小さい音も見えるように平方根で広げる。
function levelToPercent(level) { return Math.min(100, Math.sqrt(Math.max(0, level)) * 250); }

// ================= 同時通訳 =================
function interpView() {
  let it = null;
  let timer = null;
  let keeper = null;        // 録音をためる係（「残す」のときだけ）
  let run = null;           // いまの回の控え { at, from, partner, mode }
  let keepMsg = '';
  // いまの回を、履歴に残す。止めたとき、画面を離れたとき、うまく動かなくなったときに呼ぶ。
  const finish = () => {
    if (!keeper || !it || !run) return;
    const k = keeper, r = run;
    keeper = null; run = null; it.mic.onTap = null;
    const turns = it.turns.slice(r.from).filter(t => t.who && t.src).map(t => ({ who: t.who, src: t.src, dst: t.dst || '' }));
    if (!turns.length) return;
    talks.save({ at: r.at, partner: r.partner, mode: r.mode, secs: Math.round(k.secs), turns, wav: k.wav() })
      .then(() => { keepMsg = '会話を履歴に残しました。' + (k.full ? '（録音は 30 分ぶんまで。文字は最後まで残っています）' : ''); })
      .catch(() => { keepMsg = '会話を、この端末に保存できませんでした。'; })
      .then(() => { if (location.hash === '#interp') draw(); });
  };
  const need = [['openai', 'OpenAI'], ['anthropic', 'Anthropic'], ['google', 'Google']].filter(([id]) => !keys.has(id)).map(([, n]) => n);

  // 片側の 1 行を作る。
  //   side 'me'   ＝ 日本語の側。自分が話した日本語と、相手の言葉の日本語訳。
  //   side 'them' ＝ 相手の言語の側。相手が話した言葉そのものと、自分の言葉の訳。
  const line = (t, side) => {
    const mine = t.who === 'me';
    const text = (side === 'me') === mine ? t.src : t.dst;
    if (!text) return '';
    return `<div class="ln ${mine ? 'me' : 'them'}">${esc(text)}${t.step ? ` <span class="tag">${t.step}</span>` : ''}</div>`;
  };

  const draw = () => {
    const s = settings.all();
    const on_ = it && ['connecting', 'listening', 'hearing'].includes(it.state);
    if (it && it.state === 'error') finish();
    const modeName = s.mode === 'B' ? 'B：話しながら' : 'A：区切りごと';
    const partner = LANGS.find(l => l.id === s.partner) || LANGS[0];
    let status = '', cls = '';
    if (on_) {
      if (it.state === 'connecting') { status = 'つないでいます…'; cls = 'live'; }
      else if (it.speaking) { status = '訳を話しています…'; cls = 'live'; }
      else if (it.state === 'hearing') { status = '聞いています…'; cls = 'live'; }
      else if (it.busy) { status = '訳しています…'; cls = 'live'; }
      else status = 'どうぞ、話してください';
    }
    show(`
      ${bar('同時通訳', '#home', on_ ? `<span class="ic">${modeName}</span>` : '<button class="ic" data-go="#interp/history">履歴</button>')}
      <div class="body">
        ${it && it.state === 'error' ? `<div class="status warn"><i></i>${esc(it.error)}</div>` : ''}
        ${need.length ? `<div class="status warn"><i></i>鍵が未登録です：${need.join('、')}。同時通訳には3つとも要ります。</div><button class="btn" data-go="#settings">設定を開く</button>` : ''}
        ${on_ ? `<div class="field"><span>日本語 ⇄ ${esc(partner.label)}</span><em>マイク1つ・言葉で向きを決めます</em></div>` : `
        <p class="label">やり方（聞き比べ用）</p>
        <div class="seg" id="mode"><button data-v="A" class="${s.mode === 'B' ? '' : 'on'}">A：区切りごと</button><button data-v="B" class="${s.mode === 'B' ? 'on' : ''}">B：話しながら</button></div>
        <p class="dim">${s.mode === 'B' ? 'B：話している最中から訳し始めます。訳の声が出ている間もマイクは聞き続けるので、必ずイヤホンかグラスで聞いてください。' : 'A：一区切り話し終えてから訳します。'}</p>
        <p class="label">相手の言語</p>
        <div class="seg" id="partner">${LANGS.map(l => `<button data-v="${l.id}" class="${l.id === partner.id ? 'on' : ''}">${esc(l.label)}</button>`).join('')}</div>
        <details class="box"><summary><b>用語集</b>　<small>人名・社名・専門の言葉（任意）</small></summary>
          <textarea class="text" id="glossary" style="min-height:110px" placeholder="例：&#10;山田 = Yamada&#10;さくら商事 = Sakura Trading">${esc(s.glossary)}</textarea>
          <small>ここに書いた内容は、訳すたびに Anthropic へ送ります。</small></details>
        <p class="label">会話の録音と文字起こし</p>
        <div class="seg" id="keep"><button data-v="0" class="${s.keep ? '' : 'on'}">残さない</button><button data-v="1" class="${s.keep ? 'on' : ''}">残す</button></div>
        ${s.keep ? '<p class="dim">この端末の中に残します。相手の声も入ります。残すことを、相手に伝えてから始めてください。</p>' : ''}
        <p class="dim">日本語で話すと${esc(partner.label)}に、${esc(partner.label)}で話すと日本語に訳します。訳の声が自分のマイクに入らないよう、イヤホンかグラスで聞いてください。</p>`}
        ${keepMsg && !on_ ? `<div class="status"><i></i>${esc(keepMsg)}</div>` : ''}
        ${on_ && keeper ? '<div class="status warn"><i></i>録音と文字起こしを残しています</div>' : ''}
        ${on_ ? `<div class="status ${cls}"><i></i>${status}</div><div class="meter"><i id="lv"></i><u id="th"></u></div>` : ''}
        ${on_ || (it && it.turns.length) ? `
        <div class="duo ${s.meRight ? '' : 'flip'}" id="duo">
          <div class="side"><h4>${esc(partner.label)}</h4><div class="roll" id="rollThem">${
            (it ? it.turns : []).map(t => line(t, 'them')).join('')}</div></div>
          <div class="side"><h4>日本語</h4><div class="roll" id="rollMe">${
            (it ? it.turns : []).map(t => line(t, 'me')).join('')}</div></div>
        </div>
        <button class="btn small" id="swap">左右を入れ替える</button>` : ''}
        ${on_ ? '<button class="btn stop" id="stop">■ 止める</button>' : `<button class="btn main" id="begin" ${need.length ? 'disabled' : ''}>▶ 始める</button>`}
      </div>`);
    on('#mode button', 'click', ev => { settings.set('mode', ev.currentTarget.dataset.v); it = null; draw(); });
    on('#partner button', 'click', ev => { settings.set('partner', ev.currentTarget.dataset.v); it = null; draw(); });
    on('#glossary', 'change', ev => settings.set('glossary', ev.target.value));
    on('#keep button', 'click', ev => { settings.set('keep', ev.currentTarget.dataset.v === '1'); draw(); });
    on('#begin', 'click', () => { const old = it ? it.turns : []; it = settings.get('mode') === 'B' ? new LiveInterpreter(draw) : new Interpreter(draw); it.turns = old;
      keepMsg = '';
      if (settings.get('keep')) {
        const me = it;
        keeper = new Keeper();
        run = { at: Date.now(), from: old.length, partner: partner.label, mode: settings.get('mode') === 'B' ? 'B' : 'A' };
        me.mic.onTap = frame => { if (keeper && it === me) keeper.push(frame, me.state === 'hearing', me.mic.sampleRate); };
      }
      it.begin(); });
    on('#swap', 'click', () => { settings.set('meRight', !settings.get('meRight')); draw(); });
    on('#stop', 'click', () => { it.stop(); finish(); });
    const th = app.querySelector('#th');
    if (th) th.style.left = levelToPercent(thresholdFor(s.sens)) + '%';
    ['#rollThem', '#rollMe'].forEach(q => { const el = app.querySelector(q); if (el) el.scrollTop = el.scrollHeight; });
  };
  timer = setInterval(() => { const lv = app.querySelector('#lv'); if (lv && it) lv.style.width = levelToPercent(it.level) + '%'; }, 80);
  cleanup = () => { clearInterval(timer); if (it) { it.onChange = () => {}; it.stop(); finish(); } };
  draw();
}

// ---- 同時通訳の履歴 ----
const talkTitle = t => `日本語 ⇄ ${t.partner}（${t.mode === 'B' ? 'B：話しながら' : 'A：区切りごと'}）`;
async function talkHistory() {
  show(`${bar('同時通訳の履歴', '#interp')}<div class="body"><p class="dim">読み込んでいます…</p></div>`);
  let list = [], error = '';
  try { list = await talks.list(); } catch (e) { error = e.message; }
  if (location.hash !== '#interp/history') return;
  show(`
    ${bar('同時通訳の履歴', '#interp')}
    <div class="body">
      ${error ? `<div class="status warn"><i></i>${esc(error)}</div>` : ''}
      ${list.length || error ? '' : '<p class="dim">まだありません。同時通訳で「残す」を選んだ会話が、ここに残ります。</p>'}
      ${list.map(t => `<button class="hist" data-go="#interp/item/${t.id}"><span><small>${dateTime(t.at)}　${esc(talkTitle(t))}${t.wav ? '　録音 ' + mmss(t.secs || 0) : ''}</small>${esc(t.turns.map(x => x.src).join(' '))}</span></button>`).join('')}
      <p class="dim">録音と文字起こしは、この端末の中に残します。組にしたパソコンがあれば、同期でパソコンにも届きます。</p>
    </div>`);
}
async function talkView(id) {
  let t = null;
  try { t = await talks.get(id); } catch (e) {}
  if (!t) return go('#interp/history');
  const url = t.wav ? URL.createObjectURL(t.wav) : '';
  cleanup = () => { if (url) URL.revokeObjectURL(url); };
  show(`
    ${bar('会話の記録', '#interp/history')}
    <div class="body">
      <p class="label">${dateTime(t.at)}　${esc(talkTitle(t))}</p>
      ${url ? `<audio controls src="${url}" style="width:100%"></audio>` : '<p class="dim">録音はありません（文字起こしだけ）。</p>'}
      <div class="talk">${t.turns.map(x => `<div class="bub ${x.who === 'me' ? 'me' : 'them'}"><small>${x.who === 'me' ? '自分' : '相手'}</small>${esc(x.src)}<div class="tr">${esc(x.dst)}</div></div>`).join('')}</div>
      <div class="spacer"></div>
      <button class="btn stop" id="del">この記録を消す</button>
    </div>`);
  on('#del', 'click', async () => { if (confirm('この録音と文字起こしを、この端末から消します。元には戻せません。よろしいですか？')) { await talks.remove(id); go('#interp/history'); } });
}

// ================= アドバイス =================
const mmss = sec => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
function advView() {
  let ad = null;
  let timer = null;
  const need = [['openai', 'OpenAI'], ['anthropic', 'Anthropic'], ['google', 'Google']].filter(([id]) => !keys.has(id)).map(([, n]) => n);

  const draw = () => {
    const s = settings.all();
    const list = templates.list();
    const chosen = list.find(t => t.id === s.advTpl) || list[0] || null;
    const on_ = ad && (ad.state === 'listening' || ad.state === 'hearing');
    let status = '聞いています';
    if (on_ && ad.speaking) status = '助言を伝えています…';
    else if (on_ && ad.thinking) status = '聞いています（考え中）';
    show(`
      ${bar('アドバイス', '#home', on_ ? `<span class="ic" id="clock">${mmss(ad.elapsed)} 経過</span>` : '<button class="ic" data-go="#adv/edit/new">＋ ひな形を書く</button>')}
      <div class="body">
        ${ad && ad.state === 'error' ? `<div class="status warn"><i></i>${esc(ad.error)}</div>` : ''}
        ${need.length ? `<div class="status warn"><i></i>鍵が未登録です：${need.join('、')}。アドバイスには3つとも要ります。</div><button class="btn" data-go="#settings">設定を開く</button>` : ''}
        ${on_ ? `
          <div class="field"><span>見ていてほしい点</span><em>${esc(chosen ? chosen.title : '')}</em></div>
          <div class="status live"><i></i>${status}</div>
          <div class="meter"><i id="lv"></i><u id="th"></u></div>` : `
          <p class="label">見ていてほしい点（ひな形から1つ選ぶ）</p>
          ${list.map(t => `<div class="card pick ${chosen && t.id === chosen.id ? 'on' : ''}" data-pick="${t.id}">
            <b>${chosen && t.id === chosen.id ? '●' : '○'} ${esc(t.title)}</b><small>${esc(t.prompt)}</small>
            <div><button class="btn small" data-go="#adv/edit/${t.id}">直す</button></div></div>`).join('')}
          ${list.length ? '' : '<p class="dim">ひな形がありません。「＋ ひな形を書く」で作ってください。</p>'}
          <p class="label">助言の多さ</p>
          <div class="seg" data-set="advFreq">${[1, 2, 3].map(v => `<button data-v="${v}" class="${s.advFreq === v ? 'on' : ''}">${FREQ[v].label}</button>`).join('')}</div>`}
        <p class="label">出した助言</p>
        <div class="tips">${(ad ? ad.advice : []).map(a => `<div class="tip"><small>${mmss(a.at)}</small>${esc(a.text)}</div>`).join('') || '<p class="dim">まだありません。言う価値があるときだけ、短く伝えます。</p>'}</div>
        <p class="dim">会話の中身は保存しません。画面にも出しません。止めると消えます。</p>
        <div class="spacer"></div>
        ${on_ ? '<button class="btn stop" id="stop">■ 止める</button>' : `<button class="btn main" id="begin" ${need.length || !chosen ? 'disabled' : ''}>▶ 始める</button>`}
      </div>`);
    bindSegs();
    on('[data-pick]', 'click', ev => { if (ev.target.closest('button')) return; settings.set('advTpl', ev.currentTarget.dataset.pick); ad = null; draw(); });
    on('#begin', 'click', () => { ad = new Advisor(chosen, draw); ad.begin(); });
    on('#stop', 'click', () => ad.stop());
    const th = app.querySelector('#th');
    if (th) th.style.left = levelToPercent(thresholdFor(s.sens)) + '%';
  };
  timer = setInterval(() => {
    const lv = app.querySelector('#lv'); if (lv && ad) lv.style.width = levelToPercent(ad.level) + '%';
    const ck = app.querySelector('#clock'); if (ck && ad) ck.textContent = mmss(ad.elapsed) + ' 経過';
  }, 200);
  cleanup = () => { clearInterval(timer); if (ad) { ad.onChange = () => {}; ad.stop(); } };
  draw();
}

function advEdit(id) {
  const cur = id === 'new' ? { title: '', prompt: '' } : templates.get(id);
  if (!cur) return go('#adv');
  show(`
    ${bar(id === 'new' ? '新しいひな形' : 'ひな形を直す', '#adv')}
    <div class="body">
      <input class="text" id="title" placeholder="ひな形の名前（例：商談用）" value="${esc(cur.title)}" maxlength="40">
      <p class="label">見ていてほしい点（AI への頼み。自由に書けます）</p>
      <textarea class="text" id="prompt" style="min-height:32vh" placeholder="例：&#10;私が早口になっていたら教えてください。&#10;相手の質問に答えそびれていたら教えてください。">${esc(cur.prompt)}</textarea>
      <p class="dim">「どんなときに教えてほしいか」を書くと、うまく働きます。ここに書いた内容は、Anthropic へ送ります。</p>
      <button class="btn main" id="save">保存する</button>
      ${id === 'new' ? '' : '<button class="btn stop" id="del">このひな形を消す</button>'}
    </div>`);
  on('#save', 'click', () => {
    const prompt = app.querySelector('#prompt').value.trim();
    if (!prompt) return;
    const t = templates.save({ ...(cur.id ? { id: cur.id } : {}), title: app.querySelector('#title').value.trim() || '（名前なし）', prompt });
    settings.set('advTpl', t.id);
    go('#adv');
  });
  on('#del', 'click', () => { if (confirm('このひな形を消します。元には戻せません。よろしいですか？')) { templates.remove(cur.id); go('#adv'); } });
}

// ================= 写真の翻訳 =================
const dateTime = ms => { const d = new Date(ms); return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); };

// 「撮る」の部品。当面は、スマホのカメラ（パソコンでは写真のファイルを選ぶ）。
// あとでグラスのカメラに替えるときは、ここだけを差し替える。写真（Blob など）を1枚返せばよい。
function takePhoto() {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.capture = 'environment';
    input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null);
    input.click();
  });
}

// id があれば履歴の1件を開く。無ければ、撮るところから。
function photoView(id) {
  const need = [['anthropic', 'Anthropic'], ['google', 'Google']].filter(([k]) => !keys.has(k)).map(([, n]) => n);
  let item = null;          // いま出している1件 { lang, main, more, blob }
  let url = '';
  let busy = false;
  let error = '';
  let saved = true;
  const speaker = new Speaker(() => draw());

  const draw = () => {
    if (!location.hash.startsWith('#photo') || location.hash.startsWith('#photo/history')) return;
    const err = error || speaker.error;
    show(`
      ${bar('写真の翻訳', id ? '#photo/history' : '#home', id ? '' : '<button class="ic" data-go="#photo/history">履歴</button>')}
      <div class="body">
        ${err ? `<div class="status warn"><i></i>${esc(err)}</div>` : ''}
        ${need.length ? `<div class="status warn"><i></i>鍵が未登録です：${need.join('、')}。写真の翻訳には、この2つが要ります。</div><button class="btn" data-go="#settings">設定を開く</button>` : ''}
        ${url ? `<img class="shot" src="${url}" alt="撮った写真">` : '<div class="shot empty">外国語の文字（メニュー、看板、書類など）を撮ってください</div>'}
        ${item ? `
          ${item.lang && item.lang !== 'なし' ? `<p class="label">見つけた言語：${esc(item.lang)}${item.at ? '　' + dateTime(item.at) : ''}</p>` : ''}
          <div class="said big-text">${esc(item.main) || '…'}</div>
          ${item.more ? `<details class="box"><summary><b>続き</b></summary><div class="more">${esc(item.more)}</div></details>` : ''}` : ''}
        ${busy ? '<div class="status live"><i></i>写真を読んでいます…</div>' : speaker.speaking ? '<div class="status live"><i></i>読み上げています…</div>' : ''}
        ${!saved ? '<div class="status warn"><i></i>この端末に保存できませんでした。訳は、この画面を閉じると消えます。</div>' : ''}
        ${item && !busy ? `<div class="row"><button class="btn" id="again">もう一度聞く</button>${item.more ? '<button class="btn" id="more">続きを聞く</button>' : ''}${speaker.speaking ? '<button class="btn" id="quiet">止める</button>' : ''}</div>` : ''}
        <div class="spacer"></div>
        ${id ? '<button class="btn stop" id="del">この履歴を消す</button>' : `<button class="btn main" id="shoot" ${need.length || busy ? 'disabled' : ''}>${ICON.photo} ${item ? '撮り直す' : '撮る'}</button>`}
      </div>`);
    on('#again', 'click', () => { error = ''; speaker.say(item.main); });
    on('#more', 'click', () => { error = ''; speaker.say(item.more); });
    on('#quiet', 'click', () => speaker.stop());
    on('#shoot', 'click', shoot);
    on('#del', 'click', async () => { if (confirm('この写真と訳を消します。元には戻せません。よろしいですか？')) { await photos.remove(id); go('#photo/history'); } });
  };

  const shoot = async () => {
    await audioContext();              // 声を出せるように、ボタンを押した流れの中で用意しておく
    const file = await takePhoto();
    if (!file) return;
    speaker.stop();
    error = ''; saved = true; busy = true; item = { lang: '', main: '', more: '' };
    try {
      const blob = await prepareImage(file);
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      draw();
      const r = await translatePhoto(blob, speaker, part => { item = { ...item, ...part }; draw(); });
      item = { ...r, blob, at: Date.now() };
      try { await photos.save(item); } catch (e) { saved = false; }
    } catch (e) { error = (e && e.message) || '写真を訳せませんでした。'; if (!item.main) item = null; }
    busy = false;
    draw();
  };

  cleanup = () => { speaker.onChange = () => {}; speaker.stop(); if (url) URL.revokeObjectURL(url); };
  if (id) {
    photos.get(id).then(p => {
      if (!p) return go('#photo/history');
      item = p; url = URL.createObjectURL(p.blob); draw();
    }).catch(e => { error = e.message; draw(); });
  }
  draw();
}

async function photoHistory() {
  show(`${bar('写真の履歴', '#photo')}<div class="body"><p class="dim">読み込んでいます…</p></div>`);
  let list = [], error = '';
  try { list = await photos.list(); } catch (e) { error = e.message; }
  if (location.hash !== '#photo/history') return;
  const urls = list.map(p => URL.createObjectURL(p.blob));
  cleanup = () => urls.forEach(u => URL.revokeObjectURL(u));
  show(`
    ${bar('写真の履歴', '#photo')}
    <div class="body">
      ${error ? `<div class="status warn"><i></i>${esc(error)}</div>` : ''}
      ${list.length || error ? '' : '<p class="dim">まだありません。撮った写真と訳が、ここに残ります。</p>'}
      ${list.map((p, i) => `<button class="hist" data-go="#photo/item/${p.id}"><img src="${urls[i]}" alt=""><span><small>${dateTime(p.at)}${p.lang && p.lang !== 'なし' ? '　' + esc(p.lang) : ''}</small>${esc(p.main)}</span></button>`).join('')}
      <p class="dim">写真と訳は、この端末の中にだけ残します。</p>
    </div>`);
}

// ================= 設定 =================
const KEY_INFO = [
  ['google', 'Google', '文字を声にする（Chirp 3 HD）'],
  ['openai', 'OpenAI', '声を文字にする'],
  ['anthropic', 'Anthropic', '訳す・助言する・写真を読む（Claude）'],
];
let pendingText = null;   // QR コードで受け取った原稿・ひな形（まだ保存していない）
let textParts = null;     // 何枚かに分かれた QR コードを、集めている途中のもの
// 「GLASSTALK:TEXT:<合い印>:<何枚目>/<ぜんぶで何枚>:<中身>」を集める。
// ぜんぶそろったら、原稿（またはひな形）にして返す。
function readTextPart(s) {
  const m = /^GLASSTALK:TEXT:([a-z0-9]{2,8}):(\d{1,3})\/(\d{1,3}):([A-Za-z0-9_-]{1,900})$/.exec(String(s).trim());
  if (!m) return null;
  const id = m[1], i = Number(m[2]), n = Number(m[3]);
  if (i < 1 || i > n || n > 200) return null;
  if (!textParts || textParts.id !== id || textParts.n !== n) textParts = { id, n, got: new Map() };
  textParts.got.set(i, m[4]);
  if (textParts.got.size < n) return { done: false, have: textParts.got.size, n };
  let all = '';
  for (let k = 1; k <= n; k++) all += textParts.got.get(k);
  textParts = null;
  try {
    const bin = atob(all.replace(/-/g, '+').replace(/_/g, '/'));
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
    if ((o.k !== 'scripts' && o.k !== 'templates') || typeof o.b !== 'string') return null;
    return { done: true, kind: o.k, title: String(o.t || '名前なし').slice(0, 60), body: o.b.slice(0, 20000) };
  } catch (e) { return null; }
}
let pendingKeysLink = '';   // 読み取った鍵のリンク。ほかのブラウザで開いてしまったとき、コピーして渡すため
let justPaired = false;   // いま組になったばかり（はっきり知らせるため）
let pendingPair = null;   // QR コードで読み取った、組にする相手（まだ確かめていない）
let pendingKeys = null;   // QR コードで読み取った鍵（まだ登録していない）。画面には出さない。
// QR コードの中身（#keys/…）を読む。形が合わなければ null。
// QR コードのアドレスから、鍵を取り出す。「#keys/……」だけでも、アドレス全体でもよい。
// （カメラが GlassTalk とは別のブラウザで開いてしまったとき、アドレスを貼り付けて入れるため）
// この画面に、これまで使ってきた跡があるか。無ければ、いつもの GlassTalk ではない（別のブラウザで開いた）。
function looksEmpty() {
  try { return !localStorage.getItem('gt.settings') && !localStorage.getItem('gt.scripts') && !localStorage.getItem('gt.keys') && !localStorage.getItem('gt.pairing'); }
  catch (e) { return false; }
}
function readKeysLink(hash) {
  const m = /(?:#keys\/|^GLASSTALK:KEYS:)([A-Za-z0-9_-]{10,2000})$/.exec(String(hash).trim());
  if (!m) return null;
  try {
    const bin = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
    const obj = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
    const out = {};
    for (const [id] of KEY_INFO) if (typeof obj[id] === 'string' && /^[\x21-\x7e]{10,300}$/.test(obj[id])) out[id] = obj[id];
    return Object.keys(out).length ? out : null;
  } catch (e) { return null; }
}
function settingsView() {
  let mic = null;
  let stopScan = null;   // カメラを出している間だけ、止める関数が入る
  let timer = null;
  const draw = async () => {
    const s = settings.all();
    const dev = await listDevices();
    const named = d => d.label || '（名前は、マイクを許可すると出ます）';
    show(`
      ${bar('設定', '#home')}
      <div class="body">
        ${pendingKeys && looksEmpty() ? `<div class="card" id="keyask">
          <b>ここは、いつもの GlassTalk ではありません</b>
          <p class="dim">この画面には、これまでの設定も原稿も入っていません。iPhone のカメラが、別のブラウザで開いたためです。ここで登録しても、いつもの GlassTalk には入りません。<br><b>下のボタンを押して、いつもの GlassTalk に移してください。</b>
          <button class="btn main" id="keycopy">リンクをコピーする</button>
          <div id="copymsg"></div>
          <small>このあと、ホーム画面の GlassTalk のアイコン（黒い画面）を開いて、「⚙ 設定」→「QR コードが、別のところで開いてしまったとき」に貼り付けてください。</small>
          <details><summary>それでも、ここに登録する</summary><button class="btn small" id="keygo">登録する</button></details></div>`
        : pendingKeys ? `<div class="card" id="keyask">
          <b>QR コードから、鍵を読み取りました</b>
          <p class="dim">入っている鍵：${KEY_INFO.filter(([id]) => pendingKeys[id]).map(([, name]) => name).join('・')}。自分のパソコンの画面に出した QR コードのときだけ、登録してください。同じ会社の鍵がすでにあれば、入れ替わります。</p>
          <div class="row"><button class="btn small main" id="keygo">登録する</button><button class="btn small" id="keyno">やめる</button></div>
          <small>ここが、いつも使っている GlassTalk でなければ（色がちがう、原稿が無いなど）、下を押してリンクをコピーし、いつもの GlassTalk の「設定」→「QR コードが、別のところで開いてしまったとき」に貼り付けてください。</small>
          <button class="btn small ghost" id="keycopy">リンクをコピーする</button>
          <div id="copymsg"></div></div>` : ''}
        ${justPaired && pairing.get() ? `<div class="card ok">
          <b>パソコンと組になりました</b>
          <p class="dim">${esc(pairing.get().addr.replace(/^https?:\/\//, ''))}　パソコンで書いた原稿とひな形が、ここに届きます。</p>
          <div class="row"><button class="btn small" id="paidok">わかった</button></div></div>` : ''}
        ${pendingText ? `<div class="card" id="textask">
          <b>${pendingText.kind === 'scripts' ? '原稿' : 'ひな形'}を読み取りました</b>
          <p class="dim">「${esc(pendingText.title)}」　${pendingText.body.split('\n').filter(l => l.trim()).length} 行</p>
          <div class="row"><button class="btn small main" id="textgo">保存する</button><button class="btn small" id="textno">やめる</button></div></div>` : ''}
        ${pendingPair ? `<div class="card" id="qrask">
          <b>QR コードを読み取りました</b>
          <p class="dim">パソコン（${esc(pendingPair.addr)}）と組にします。自分のパソコンの画面に出した QR コードのときだけ、進めてください。${pairing.get() ? 'いまの組は、解かれます。' : ''}</p>
          <div class="row"><button class="btn small main" id="qrgo">組にする</button><button class="btn small" id="qrno">やめる</button></div>
          <div id="qrmsg"></div></div>` : ''}
        <h2 class="sec">QR コードを読み取る</h2>
        <p class="dim">パソコンの GlassTalk に出した QR コードを、ここから読み取ります。鍵も、パソコンと組にするのも、これ1つでできます。iPhone の「カメラ」アプリではなく、<b>この画面から</b>読み取ってください。</p>
        <button class="btn main" id="scango">カメラで読み取る</button>
        <div id="scanmsg"></div>

        <h2 class="sec">鍵（APIキー）</h2>
        <p class="dim">パソコンの GlassTalk の「鍵（APIキー）」で QR コードを出して、カメラで読み取ると、ここに入ります（下の欄に、じかに貼り付けてもかまいません）。鍵は、このブラウザの中にだけ保存します。登録したあとは、画面に出しません。送り先は、その鍵の会社だけです。</p>
        ${KEY_INFO.map(([id, name, use]) => `<div class="box"><b>${name}</b><small>${use}</small>${keys.has(id)
          ? `<div class="field"><span>●●●●●●●●</span><em>登録済み</em></div><div class="row"><button class="btn small" data-rekey="${id}">入れ直す</button><button class="btn small stop" data-delkey="${id}">消す</button></div>`
          : `<input class="text" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${name} の鍵を貼り付ける" data-key="${id}"><button class="btn small" data-savekey="${id}">登録する</button>`}</div>`).join('')}

        <details class="box"><summary>QR コードが、別のところで開いてしまったとき</summary>
          <small>iPhone のカメラは、QR コードを GlassTalk ではないブラウザで開くことがあります。そのときは、開いた画面の<b>アドレスをコピー</b>して、ここに貼り付けてください。鍵が、この GlassTalk に入ります。</small>
          <textarea class="text" id="keypaste" rows="3" autocapitalize="off" spellcheck="false" placeholder="https://naao1960.github.io/glasstalk-app/#keys/……"></textarea>
          <button class="btn small" id="keypastego">貼り付けた鍵を読み取る</button>
          <div id="pastemsg"></div>
        </details>

        <h2 class="sec">パソコンと同期</h2>
        ${pairing.get() ? `
          <div class="field"><span>組にしたパソコン</span><em>${esc(pairing.get().addr.replace(/^https?:\/\//, ''))}</em></div>
          <p class="dim">${pairing.get().lastOk ? '最後の同期：' + dateTime(pairing.get().lastOk) : 'まだ同期していません。'}　原稿とひな形をそろえ、写真と訳をパソコンへ送ります。</p>
          ${syncState.busy ? '<div class="status live"><i></i>同期しています…</div>' : ''}
          ${syncState.error ? `<div class="status warn"><i></i>${esc(syncState.error)}</div>` : ''}
          <div class="row"><button class="btn small" id="syncnow" ${syncState.busy ? 'disabled' : ''}>いますぐ同期する</button><button class="btn small stop" id="unpair">組を解く</button></div>` : `
          <p class="dim">パソコンの GlassTalk で「スマホと組にする」を開くと、アドレスと 6 けたの番号が出ます。それを入れてください。</p>
          <input class="text" id="pcaddr" autocapitalize="off" spellcheck="false" placeholder="パソコンのアドレス（例：192.168.1.10:5630）">
          <input class="text" id="pccode" inputmode="numeric" autocomplete="off" maxlength="7" placeholder="6 けたの番号">
          <button class="btn small" id="pairgo">組にする</button>
          <div id="pairmsg"></div>`}

        <h2 class="sec">画面の色</h2>
        <div class="seg" id="theme">${[['light', 'ライト'], ['dark', 'ダーク'], ['auto', '端末に合わせる']].map(([v, l]) => `<button data-v="${v}" class="${s.theme === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        <p class="dim">ダークは、黒い地に黄色の、OSIRU と同じ色です。変わるのは色だけです。</p>

        <h2 class="sec">音</h2>
        <div class="field"><span>マイク</span><select id="micId"><option value="">ブラウザに任せる</option>${dev.mics.map(d => `<option value="${esc(d.deviceId)}" ${d.deviceId === s.micId ? 'selected' : ''}>${esc(named(d))}</option>`).join('')}</select></div>
        ${canChooseOutput() ? `<div class="field"><span>声を出す先</span><select id="outId"><option value="">ブラウザに任せる</option>${dev.outs.map(d => `<option value="${esc(d.deviceId)}" ${d.deviceId === s.outId ? 'selected' : ''}>${esc(named(d))}</option>`).join('')}</select></div>`
          : '<p class="dim">このブラウザでは、声を出す先を選べません。端末の設定（Bluetooth）で選んでください。</p>'}
        ${canChooseOutput() ? `<div class="field"><span>相手への声を出す先</span><select id="outId2"><option value="">ブラウザに任せる</option>${dev.outs.map(d => `<option value="${esc(d.deviceId)}" ${d.deviceId === s.outId2 ? 'selected' : ''}>${esc(named(d))}</option>`).join('')}</select></div><p class="dim">「声を出す先」は自分の耳（グラス）。「相手への声を出す先」は、同時通訳で相手に聞かせるスピーカーです。</p>` : ''}
        <p class="label">マイクの感度（周りがうるさい所では「にぶい」に）</p>
        <div class="seg" data-set="sens">${[[1, 'にぶい'], [2, 'ふつう'], [3, 'するどい']].map(([v, l]) => `<button data-v="${v}" class="${s.sens === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        <button class="btn" id="mictest">${mic ? 'マイクを試すのをやめる' : 'マイクを試す'}</button>
        ${mic ? '<div class="meter"><i id="lv"></i><u id="th"></u></div><p class="dim">話すと、緑の帯が伸びます。赤い線を越えた音を「声」とみなします。</p>' : ''}
        <div id="micmsg"></div>

        <h2 class="sec">声</h2>
        <div class="field"><span>読み上げの声</span><select id="voice">${VOICES.map(v => `<option value="${v.id}" ${v.id === s.voice ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></div>
        <button class="btn" id="voicetest">声を試す</button>
        <div id="voicemsg"></div>
      </div>`);
    bindSegs();
    on('#theme button', 'click', ev => { settings.set('theme', ev.currentTarget.dataset.v); applyTheme(); draw(); });
    on('.seg[data-set="sens"] button', 'click', () => { const th = app.querySelector('#th'); if (th) th.style.left = levelToPercent(thresholdFor(settings.get('sens'))) + '%'; });
    on('#scango', 'click', () => {
      const msg = app.querySelector('#scanmsg');
      msg.innerHTML = '';
      textParts = null;
      stopScan = scanQR((text, more) => {
        const k = readKeysLink(text), q = readPairLink(text), t = readTextPart(text);
        if (t && !t.done) return `${t.have} / ${t.n} 枚まで読み取りました。向けたままにしてください。`;
        if (more) {
          // ここから先は、読み終わり
          stopScan = null;
          if (k) { pendingKeys = k; pendingKeysLink = text; }
          else if (q) { pendingPair = q; }
          else if (t && t.done) { pendingText = { kind: t.kind, title: t.title, body: t.body }; }
          else return 'GlassTalk の QR コードではありません。別のものに向けてください。';
          return;
        }
        draw();
      });
    });
    on('#textgo', 'click', () => {
      const t = pendingText;
      pendingText = null;
      if (t.kind === 'scripts') scripts.save({ title: t.title, text: toPhrases(t.body).join('\n') });
      else templates.save({ title: t.title, prompt: t.body });
      go(t.kind === 'scripts' ? '#tp' : '#adv');
    });
    on('#textno', 'click', () => { pendingText = null; draw(); });
    on('#paidok', 'click', () => { justPaired = false; draw(); });
    on('#keycopy', 'click', async () => {
      const msg = app.querySelector('#copymsg');
      try { await navigator.clipboard.writeText(pendingKeysLink); msg.innerHTML = '<div class="status"><i></i>コピーしました。いつもの GlassTalk を開いて、貼り付けてください。</div>'; }
      catch (e) { msg.innerHTML = '<div class="status warn"><i></i>コピーできませんでした。もう一度押してみてください。</div>'; }
    });
    on('#keypastego', 'click', () => {
      const el = app.querySelector('#keypaste'), msg = app.querySelector('#pastemsg');
      const got = readKeysLink(el.value);
      if (!got) { msg.innerHTML = '<div class="status warn"><i></i>鍵が見つかりませんでした。アドレス全体（https:// から最後まで）を貼り付けてください。</div>'; return; }
      el.value = '';
      pendingKeys = got;
      draw();
    });
    on('[data-savekey]', 'click', ev => {
      const id = ev.currentTarget.dataset.savekey;
      const v = app.querySelector(`[data-key="${id}"]`).value.trim();
      if (!v) return;
      keys.set(id, v); draw();
    });
    on('#pairgo', 'click', async () => {
      const msg = app.querySelector('#pairmsg');
      msg.innerHTML = '<div class="status live"><i></i>パソコンとつないでいます…</div>';
      try { await pair(app.querySelector('#pcaddr').value, app.querySelector('#pccode').value); await syncNow(); draw(); }
      catch (e) { msg.innerHTML = `<div class="status warn"><i></i>${esc(e.message)}</div>`; }
    });
    on('#keyno', 'click', () => { pendingKeys = null; draw(); });
    on('#keygo', 'click', () => { for (const [id, v] of Object.entries(pendingKeys)) keys.set(id, v); pendingKeys = null; draw(); });
    on('#qrno', 'click', () => { pendingPair = null; draw(); });
    on('#qrgo', 'click', async () => {
      const msg = app.querySelector('#qrmsg'), p = pendingPair;
      msg.innerHTML = '<div class="status live"><i></i>パソコンとつないでいます…</div>';
      try { await pair(p.addr, p.secret, true); pendingPair = null; justPaired = true; await syncNow(); draw(); }
      catch (e) { msg.innerHTML = `<div class="status warn"><i></i>${esc(e.message)}</div>`; }
    });
    on('#syncnow', 'click', () => syncNow());
    on('#unpair', 'click', () => { if (confirm('このパソコンとの組を解きます。原稿などは、どちらにも残ります。よろしいですか？')) { unpair(); draw(); } });
    on('[data-rekey]', 'click', ev => { keys.remove(ev.currentTarget.dataset.rekey); draw(); });
    on('[data-delkey]', 'click', ev => { if (confirm('この鍵を、このブラウザから消します。よろしいですか？')) { keys.remove(ev.currentTarget.dataset.delkey); draw(); } });
    on('#micId', 'change', ev => { settings.set('micId', ev.target.value); if (mic) { mic.close(); mic = null; draw(); } });
    on('#outId', 'change', ev => settings.set('outId', ev.target.value));
    on('#outId2', 'change', ev => settings.set('outId2', ev.target.value));
    on('#voice', 'change', ev => settings.set('voice', ev.target.value));
    on('#mictest', 'click', async () => {
      if (mic) { mic.close(); mic = null; return draw(); }
      const m = new Mic();
      try { await m.open(); mic = m; mic.level = 0; mic.onFrame = (f, level) => { mic.level = level; }; draw(); }
      catch (e) { app.querySelector('#micmsg').innerHTML = `<div class="status warn"><i></i>${esc(e.message)}</div>`; }
    });
    on('#voicetest', 'click', async () => {
      const msg = app.querySelector('#voicemsg');
      msg.innerHTML = '<div class="status live"><i></i>声を作っています…</div>';
      try {
        await audioContext();
        const buf = await synthesize('こんにちは。グラストークです。この声で読み上げます。');
        msg.innerHTML = '';
        play(buf);
      } catch (e) { msg.innerHTML = `<div class="status warn"><i></i>${esc(e.message)}</div>`; }
    });
    const th = app.querySelector('#th');
    if (th) th.style.left = levelToPercent(thresholdFor(s.sens)) + '%';
  };
  timer = setInterval(() => { const lv = app.querySelector('#lv'); if (lv && mic) lv.style.width = levelToPercent(mic.level) + '%'; }, 80);
  syncState.onChange = () => draw();
  cleanup = () => { syncState.onChange = null; clearInterval(timer); if (mic) mic.close(); if (stopScan) stopScan(); stopPlaying(); };
  draw();
}

// ================= 画面の切り替え =================
function route() {
  // QR コードから開かれたとき。合言葉をアドレスの欄に残さないよう、すぐ設定の画面のアドレスに差し替える。
  if (location.hash.startsWith('#keys/')) {
    pendingKeys = readKeysLink(location.hash);
    pendingKeysLink = pendingKeys ? location.href : '';
    history.replaceState(null, '', location.pathname + location.search + '#settings');
  }
  if (location.hash.startsWith('#pair/')) {
    pendingPair = readPairLink(location.hash);
    history.replaceState(null, '', location.pathname + location.search + '#settings');
  }
  if (cleanup) { try { cleanup(); } catch (e) {} cleanup = null; }
  const h = location.hash.replace(/^#/, '') || 'home';
  const [a, b, c] = h.split('/');
  if (a === 'tp' && b === 'edit' && c) return tpEdit(c);
  if (a === 'tp' && b === 'run' && c) return tpRun(c);
  if (a === 'tp') return tpList();
  if (a === 'interp' && b === 'history') return talkHistory();
  if (a === 'interp' && b === 'item' && c) return talkView(c);
  if (a === 'interp') return interpView();
  if (a === 'photo' && b === 'history') return photoHistory();
  if (a === 'photo' && b === 'item' && c) return photoView(c);
  if (a === 'photo') return photoView('');
  if (a === 'adv' && b === 'edit' && c) return advEdit(c);
  if (a === 'adv') return advView();
  if (a === 'settings') return settingsView();
  return home();
}
window.addEventListener('hashchange', route);
route();

// 組にしたパソコンがあれば、開いたときと、その後は 1 分ごとに、そっと同期する。
// 見つからないとき（外出先など）は、何も言わない。機能を動かしている最中は、じゃまをしない。
const quietSync = async () => {
  if (!pairing.get() || /^#(tp\/run|interp|adv$|photo)/.test(location.hash) || document.hidden) return;
  const before = JSON.stringify([scripts.list(), templates.list()]);
  await syncNow();
  if (location.hash !== '#settings') syncState.error = '';
  if (before !== JSON.stringify([scripts.list(), templates.list()]) && /^#(tp|home)?$/.test(location.hash)) route();
};
quietSync();
setInterval(quietSync, 60000);
// 画面に戻ってきたときも、すぐ同期する。
// パソコンで書いた原稿が「出てこない」のは、たいてい同期がまだのため。
document.addEventListener("visibilitychange", () => { if (!document.hidden) quietSync(); });
window.addEventListener("focus", () => quietSync());
