/**
 * Ouve a voz do Mateus no grupo do Patrick (23/12/2026). O Whisper sozinho trocava "bruto" por "book inteiro", "Messi" por "Merce" e chegou a
 * inverter o pedido ("um que ele tá com a mão no rosto não ficou legal" virou "porque ele tá … mas ficou legal"): ele teve que repetir 3 vezes.
 * Três modelos ouvem ao mesmo tempo, cada um erra num lugar, e a IA junta sabendo de qual vídeo ele fala. Nos 20 áudios reais, a junção
 * acertou os 11 difíceis e levou de 1 a 2 s a mais.
 */
const DICA =
  'Mano, põe o segundo take do Patrick no drop da música. Tira o zoom, bota um escurecimento entre os takes, corta o finalzinho e deixa igual a ref. Bruto, prévia, headline, meme, Messi, Neymar, Cristiano Ronaldo, Vini Jr., Cláudio.';
const MODELOS = ['gpt-4o-transcribe', 'whisper-1', 'gpt-4o-mini-transcribe']; // do que mais acerta para o que menos acerta

const JUNTA = `Você recebe transcrições automáticas do MESMO áudio, feitas por programas diferentes. Cada uma erra em lugares diferentes: troca palavra, come um pedaço ou inverte o sentido. Quem fala é o Mateus, editor de vídeo, pedindo mudança num vídeo curto de futebol que um robô montou, ou perguntando alguma coisa ao robô.
Escreva o que ele disse de verdade, juntando as versões:
- Pedaço que só uma versão tem costuma ter sido dito: mantenha, a não ser que não faça sentido nenhum.
- Onde elas discordam, fique com a leitura que faz sentido com o resto da fala e com o vídeo. Cuidado com o que muda o sentido: "não ficou legal" × "mas ficou legal", "em que ele tá" × "porque ele tá", "chutar" × "fitar".
- Vocabulário dele: Patrick, take, bruto, ref, prévia, headline, meme, zoom, corte, transição, escurecimento, fade, flash, drop, Cláudio, põe, bota, tira.
- Não resuma, não explique, não responda ao pedido e não acrescente nada. Só a fala corrigida, em português.`;

async function umModelo(buf, mime, model) {
  const saude = require('./jarvis/multimodal/openai-health');
  const base = String(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const ext = /mpeg|mp3/.test(mime) ? 'mp3' : /wav/.test(mime) ? 'wav' : /mp4|m4a|aac/.test(mime) ? 'm4a' : 'ogg';
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: mime }), `audio.${ext}`);
  fd.append('model', model);
  fd.append('language', 'pt');
  fd.append('response_format', 'json');
  fd.append('prompt', DICA);
  const r = await fetch(`${base}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${saude.openaiKey()}` }, body: fd, signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    saude.noteHttpFailure(r.status, JSON.stringify(j));
    throw new Error(`${model}: ${j?.error?.message || `HTTP ${r.status}`}`);
  }
  const t = String(j.text || '').replace(/\s+/g, ' ').trim();
  return t && semEco(t) ? t : null;
}

const chave = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Áudio mudo: o modelo devolve a própria dica como se fosse a fala. */
const semEco = (t) => !(chave(t).length > 25 && chave(DICA).includes(chave(t)));

/** Junta as versões do mesmo áudio. Iguais, ou a IA fora do ar: fica a primeira. */
async function juntar(versoes, sobre, chamarIA) {
  const v = versoes.filter(Boolean);
  if (!v.length) return null;
  if (new Set(v.map(chave)).size === 1) return v[0];
  try {
    const { texto } = await chamarIA({
      system: JUNTA,
      user: `O VÍDEO: ${sobre || '(ele não está respondendo um vídeo)'}\n\n${v.map((t, i) => `VERSÃO ${i + 1}: ${t}`).join('\n')}`,
      maxTokens: 700,
      timeout: 15000,
      forte: true
    });
    const t = String(texto || '').replace(/^["“]|["”]$/g, '').trim();
    // resposta de tamanho estranho = a IA comentou ou resumiu em vez de juntar
    const maior = Math.max(...v.map((x) => x.length));
    if (t && t.length > maior * 0.4 && t.length < maior * 1.8 + 40) return t;
  } catch (e) {
    console.error('[patrick] juntar as transcrições:', e.message);
  }
  return v[0];
}

/** base64 do áudio → texto, ou null. `sobre` = nome e resumo do vídeo que ele está respondendo. */
async function transcrever(base64, mime, sobre = '') {
  const saude = require('./jarvis/multimodal/openai-health');
  const buf = Buffer.from(String(base64 || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (!buf.length) return null;
  const tipo = String(mime || 'audio/ogg').split(';')[0].trim();
  if (saude.available()) {
    const rs = await Promise.allSettled(MODELOS.map((x) => umModelo(buf, tipo, x)));
    for (const r of rs) if (r.status === 'rejected') console.error('[patrick] transcrição:', r.reason?.message);
    const t = await juntar(rs.map((r) => (r.status === 'fulfilled' ? r.value : null)), sobre, require('./jarvis/ai-gateway').chamarIA);
    if (t) return t;
  }
  // OpenAI fora: o caminho do Jarvis no privado (Gemini, depois Whisper)
  const ingress = require('./jarvis/multimodal/ingress');
  const g = await ingress.geminiUnderstand({ kind: 'audio', base64, mime: tipo }).catch(() => null);
  return String(g || '').trim() || (await ingress.whisperTranscribe(base64, tipo).catch(() => null)) || null;
}

module.exports = { transcrever, juntar, _puro: { chave, semEco } };
