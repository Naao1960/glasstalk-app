// つなぎ口：このアプリから、OpenAI・Anthropic・Google へ直接つなぐ。こちらのサーバーは通らない。
// つなぐ先は OpenAI・Anthropic・Google の3社だけ。
import { keys, settings } from '../store.js?v=20261217172220';
import { audioContext } from './audio.js?v=20261217172220';

// 使うモデルの名前。入れ替えるときは、ここだけを直す。
export const MODELS = {
  stt: 'gpt-transcribe',            // 声を文字にする（whisper-1 は 2027-02-26 に止まる）
  sttLive: 'gpt-live-transcribe',   // 話しながら文字にする（同時通訳 B）
  // 訳す・助言する・写真を読む。「保存されない」取り決めの対象になるモデルを使う（Fable 5 系・Mythos 5 系は対象外）。
  claude: 'claude-opus-5-5',
};
// 同時通訳で選べる相手の言語。tts は Google の声の言語の名前。
export const LANGS = [
  { id: 'en', label: '英語', tts: 'en-US' },
  { id: 'zh', label: '中国語', tts: 'cmn-CN' },
  { id: 'ko', label: '韓国語', tts: 'ko-KR' },
];
export const JA = { id: 'ja', label: '日本語', tts: 'ja-JP' };
export const VOICES = [
  { id: 'Kore', label: 'Kore（女性の声）' },
  { id: 'Aoede', label: 'Aoede（女性の声）' },
  { id: 'Leda', label: 'Leda（女性の声）' },
  { id: 'Charon', label: 'Charon（男性の声）' },
  { id: 'Puck', label: 'Puck（男性の声）' },
  { id: 'Orus', label: 'Orus（男性の声）' },
];

export class VendorError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}
function explain(who, status) {
  if (status === 401 || status === 403) return new VendorError(`${who} の鍵が通りませんでした。設定で入れ直してください。`, 'key');
  if (status === 429) return new VendorError(`${who} の利用の上限に当たりました。少し待つか、上限を確かめてください。`, 'limit');
  if (status === 400 || status === 404) return new VendorError(`${who} が頼みを受け付けませんでした（番号 ${status}）。`, 'request');
  return new VendorError(`${who} につながりませんでした（番号 ${status}）。`, 'net');
}

// ---- 声にする（Google Cloud TTS・Chirp 3 HD） ----
// 文字を送り、鳴らせる形の声（AudioBuffer）を受け取る。
export async function synthesize(text, { voice, rate, lang = 'ja-JP' } = {}) {
  const key = keys.get('google');
  if (!key) throw new VendorError('Google の鍵が登録されていません。', 'nokey');
  const s = settings.all();
  let res;
  try {
    res = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: lang, name: lang + '-Chirp3-HD-' + (voice || s.voice) },
        audioConfig: { audioEncoding: 'MP3', speakingRate: rate || s.rate },
      }),
    });
  } catch (e) { throw new VendorError('Google につながりませんでした。電波を確かめてください。', 'net'); }
  if (!res.ok) throw explain('Google', res.status);
  const data = await res.json();
  const bin = atob(data.audioContent);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const c = await audioContext();
  return await c.decodeAudioData(bytes.buffer);
}

// ---- 文字にする（OpenAI） ----
// 録った音（WAV）を送り、文字を受け取る。
// language を渡さなければ、何語かは相手（OpenAI）が聞き分ける。
export async function transcribe(wavBlob, language) {
  const key = keys.get('openai');
  if (!key) throw new VendorError('OpenAI の鍵が登録されていません。', 'nokey');
  const form = new FormData();
  form.append('file', wavBlob, 'speech.wav');
  form.append('model', MODELS.stt);
  if (language) form.append('language', language);
  let res;
  try {
    res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form,
    });
  } catch (e) { throw new VendorError('OpenAI につながりませんでした。電波を確かめてください。', 'net'); }
  if (!res.ok) throw explain('OpenAI', res.status);
  const data = await res.json();
  return (data.text || '').trim();
}

// ---- 考える（Anthropic・Claude） ----
// 文字を送り、答えを少しずつ受け取る。 for await (const 文字 of askClaude(...)) の形で使う。
// SDK ではなく素の通信を使う：このアプリは組み立てなしの HTML で、外から部品を読み込まない決まりのため。
export async function* askClaude({ system, user, maxTokens = 4000, effort = 'low' }) {
  const key = keys.get('anthropic');
  if (!key) throw new VendorError('Anthropic の鍵が登録されていません。', 'nokey');
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',   // ブラウザから直接つなぐための印
      },
      body: JSON.stringify({
        model: MODELS.claude,
        max_tokens: maxTokens,
        stream: true,
        output_config: { effort },     // このモデルは「考える深さ」をここで決める。通訳は速さが大事なので浅め
        system,
        messages: [{ role: 'user', content: user }],
      }),
    });
  } catch (e) { throw new VendorError('Anthropic につながりませんでした。電波を確かめてください。', 'net'); }
  if (!res.ok) throw explain('Anthropic', res.status);

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let cut;
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, cut); buf = buf.slice(cut + 2);
      const line = block.split('\n').find(l => l.startsWith('data:'));
      if (!line) continue;
      let ev;
      try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; }
      if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') yield ev.delta.text;
      else if (ev.type === 'message_delta' && ev.delta && ev.delta.stop_reason === 'refusal') throw new VendorError('Claude がこの内容を扱えませんでした。', 'refusal');
      else if (ev.type === 'error') throw new VendorError('Anthropic 側で問題が起きました。少し待って、もう一度お試しください。', 'net');
    }
  }
}
