/**
 * Aprovação dos cortes da Isa pelo grupo do WhatsApp "Vídeos da Isa" (19/12/2026), no molde do grupo do Patrick.
 *
 * O PC do Mateus manda a prévia 9:16 de cada corte (routes/isa.js, token de aparelho). No grupo, só o Mateus decide:
 *   reação ✅ na prévia = aprovado · reação ❌ = recusado · tirar a reação = volta a esperar
 *   responder a prévia (texto ou voz) = ajuste; "aprovado"/"recusado" escrito também vale
 * O PC lê as decisões em GET /api/isa/cortes. Nada aqui gera vídeo nem gasta ponto do RunningHub.
 *
 * Config em isa_config ('whats') = { grupo, mateus: [ids] }; ids = número ou …@lid. O resto é ignorado em silêncio.
 * Status: previa → aprovado | recusado | ajustar (prévia nova da mesma pasta volta para 'previa', versão + 1).
 */
const db = require('./db');
const evo = require('./evolution');
const { itensDoWebhook, desembrulha, candidatosRemetente, casa, normId } = require('./patrick-whats')._puro;

const J = (x) => JSON.stringify(x);
const falha = (msg, status) => Object.assign(new Error(msg), { status });

const CHECK = /^[✅☑✔]$/u;
const XIS = /^[❌✖]$/u;
const APROVA = /^(aprovad[oa]|aprovo|aprova)[\s!.]*$/i; // só a palavra: "aprovado, mas tira o fim" é ajuste
const RECUSA = /^(recusad[oa]|reprovad[oa]|recusa|reprova)[\s!.]*$/i;

let tabelasOk = false;
async function garantirTabelas() {
  if (tabelasOk) return;
  await db.run(`
    CREATE TABLE IF NOT EXISTS isa_cortes (
      id SERIAL PRIMARY KEY,
      pasta TEXT NOT NULL UNIQUE,
      titulo TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'previa',
      versao INTEGER NOT NULL DEFAULT 1,
      msg_id TEXT,
      reacao TEXT,
      ajustes JSONB NOT NULL DEFAULT '[]'::jsonb,
      decidido_em TIMESTAMP,
      criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await db.run(`CREATE INDEX IF NOT EXISTS idx_isa_cortes_msg ON isa_cortes (msg_id)`);
  await db.run(`CREATE TABLE IF NOT EXISTS isa_config (chave TEXT PRIMARY KEY, valor JSONB NOT NULL)`);
  tabelasOk = true;
}

// ---------------------------------------------------------------- config

let cfgCache = null;
let cfgEm = 0;
async function lerConfig(forcar = false) {
  if (!forcar && cfgCache && Date.now() - cfgEm < 60e3) return cfgCache;
  await garantirTabelas();
  const v = (await db.get(`SELECT valor FROM isa_config WHERE chave = 'whats'`))?.valor || {};
  cfgCache = { grupo: String(v.grupo || ''), mateus: Array.isArray(v.mateus) ? v.mateus : [] };
  cfgEm = Date.now();
  return cfgCache;
}

async function salvarConfig({ grupo, mateus }) {
  if (!/@g\.us$/i.test(String(grupo || ''))) throw falha('grupo precisa terminar em @g.us', 400);
  const ids = [...new Set((mateus || []).map(normId).filter(Boolean))];
  if (!ids.length) throw falha('falta quem aprova', 400);
  await garantirTabelas();
  await db.run(
    `INSERT INTO isa_config (chave, valor) VALUES ('whats', $1::jsonb) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`,
    [J({ grupo: String(grupo), mateus: ids })]
  );
  return lerConfig(true);
}

async function evoCall(caminho, body, ms = 30e3) {
  if (!evo.evolutionReady()) throw falha('WhatsApp fora do ar', 503);
  const base = String(process.env.EVOLUTION_URL || '').replace(/\/+$/, '');
  const res = await fetch(`${base}${caminho}`, {
    method: body ? 'POST' : 'GET',
    headers: { apikey: process.env.EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
    body: body ? J(body) : undefined,
    signal: AbortSignal.timeout(ms)
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw falha(String(j?.response?.message?.[0] || j?.message || `Evolution ${res.status}`), 502);
  return j;
}

/** Liga o grupo; o Mateus (1º de WHATSAPP_ALLOWED_PHONES) é achado nos membros, com o número e o id …@lid. */
async function configAuto(grupo) {
  const g = String(grupo || '').trim();
  if (!/@g\.us$/i.test(g)) throw falha('grupo precisa terminar em @g.us', 400);
  const num = evo.phonesAllowed()[0];
  if (!num) throw falha('WHATSAPP_ALLOWED_PHONES vazio', 503);
  const info = await evoCall(`/group/findGroupInfos/${process.env.EVOLUTION_INSTANCE}?groupJid=${encodeURIComponent(g)}`);
  const mateus = [];
  for (const x of info?.participants || []) {
    const ids = [x.id, x.phoneNumber, x.jid, x.lid].map(normId).filter(Boolean);
    if (casa(ids, [num])) mateus.push(...ids);
  }
  if (!mateus.length) throw falha('o número do Mateus não está no grupo', 409);
  return salvarConfig({ grupo: g, mateus });
}

// ---------------------------------------------------------------- prévia

async function previa({ pasta, titulo, obs }, buf) {
  const cfg = await lerConfig(true);
  if (!cfg.grupo) throw falha('grupo não configurado', 503);
  const p = String(pasta || '').trim().slice(0, 300);
  const t = String(titulo || '').trim().slice(0, 120);
  if (!p || !t) throw falha('falta a pasta ou o título', 400);
  const antes = await db.get(`SELECT * FROM isa_cortes WHERE pasta = $1`, [p]);
  const versao = antes ? antes.versao + 1 : 1;
  const r = await evo.sendWhatsAppMedia(cfg.grupo, buf.toString('base64'), {
    mediatype: 'video',
    mime: 'video/mp4',
    fileName: `${t}.mp4`,
    caption: `🎬 *${t}*${versao > 1 ? ` (versão ${versao})` : ''}${obs ? `\n${String(obs).trim().slice(0, 300)}` : ''}\n✅ aprova · ❌ recusa · responde com o ajuste`
  });
  const msgId = r?.key?.id ? String(r.key.id) : null;
  if (!msgId) throw falha('a prévia foi, mas sem o id da mensagem: a reação não vai funcionar', 502);
  return db.get(
    `INSERT INTO isa_cortes (pasta, titulo, versao, msg_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (pasta) DO UPDATE SET titulo = EXCLUDED.titulo, versao = EXCLUDED.versao, msg_id = EXCLUDED.msg_id,
       status = 'previa', reacao = NULL, decidido_em = NULL, atualizado_em = CURRENT_TIMESTAMP
     RETURNING id, titulo, status, versao`,
    [p, t, versao, msgId]
  );
}

/** Vídeo pronto no grupo: só o arquivo, sem nada escrito (regra do Mateus). Não mexe no status do corte. */
async function final({ titulo }, buf) {
  const cfg = await lerConfig(true);
  if (!cfg.grupo) throw falha('grupo não configurado', 503);
  const t = String(titulo || '').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120);
  if (!t) throw falha('falta o título', 400);
  const r = await evo.sendWhatsAppMedia(cfg.grupo, buf.toString('base64'), { mediatype: 'document', mime: 'video/mp4', fileName: `${t}.mp4`, caption: '' });
  return { ok: true, msgId: r?.key?.id || null };
}

// ---------------------------------------------------------------- respostas do grupo

async function decidir(id, status, reacao = null) {
  await db.run(
    `UPDATE isa_cortes SET status = $2, reacao = $3, atualizado_em = CURRENT_TIMESTAMP,
       decidido_em = CASE WHEN $2 = 'previa' THEN NULL ELSE CURRENT_TIMESTAMP END WHERE id = $1`,
    [id, status, reacao]
  );
  console.log(`[isa] corte #${id}: ${status}`);
}

/** Confirma sem texto: o Jarvis reage na mesma mensagem (emoji vazio tira a reação dele). */
async function reagir(cfg, chave, emoji) {
  try {
    await evoCall(`/message/sendReaction/${process.env.EVOLUTION_INSTANCE}`, { key: { remoteJid: cfg.grupo, ...chave }, reaction: emoji });
  } catch (e) {
    console.error('[isa] reação:', e.message);
  }
}

/** A mesma transcrição do grupo do Patrick (Gemini, depois Whisper). Trocável nos testes. */
let transcrever = async (base64, mime) => {
  const ingress = require('./jarvis/multimodal/ingress');
  for (const f of [() => ingress.geminiUnderstand({ kind: 'audio', base64, mime }), () => ingress.whisperTranscribe(base64, mime)]) {
    const t = await f().catch(() => '');
    if (t && String(t).trim()) return String(t).trim();
  }
  return '';
};

async function ouvir(cfg, item, audio) {
  try {
    const j = await evoCall(
      `/chat/getBase64FromMediaMessage/${process.env.EVOLUTION_INSTANCE}`,
      { message: { key: { id: item.key.id, remoteJid: cfg.grupo, fromMe: false }, message: { audioMessage: audio } }, convertToMp4: false },
      60e3
    );
    const b64 = String(j?.base64 || j?.data?.base64 || '').replace(/^data:[^;]+;base64,/, '');
    return b64 ? String(await transcrever(b64, String(audio.mimetype || 'audio/ogg'))).trim() : '';
  } catch (e) {
    console.error('[isa] áudio:', e.message);
    return '';
  }
}

const porMsg = (msgId) => (msgId ? db.get(`SELECT * FROM isa_cortes WHERE msg_id = $1`, [String(msgId)]) : null);

async function tratar(cfg, item) {
  const msg = desembrulha(item.message);
  const daPrevia = (c) => ({ fromMe: true, id: c.msg_id });

  if (msg.reactionMessage) {
    const c = await porMsg(msg.reactionMessage.key?.id);
    if (!c) return;
    const emoji = String(msg.reactionMessage.text || '').replace(/\uFE0F/g, '').trim();
    const status = CHECK.test(emoji) ? 'aprovado' : XIS.test(emoji) ? 'recusado' : null;
    if (status) {
      await decidir(c.id, status, emoji);
      await reagir(cfg, daPrevia(c), status === 'aprovado' ? '✅' : '❌');
    } else if (c.reacao) {
      // tirou (ou trocou por outra) a reação que tinha decidido
      await decidir(c.id, 'previa');
      await reagir(cfg, daPrevia(c), '');
    }
    return;
  }

  const com = msg.extendedTextMessage || msg.audioMessage;
  const c = await porMsg((com?.contextInfo || item.contextInfo)?.stanzaId);
  if (!c) return; // conversa solta no grupo
  const texto = msg.audioMessage ? await ouvir(cfg, item, msg.audioMessage) : String(msg.extendedTextMessage?.text || msg.conversation || '').trim();
  const dele = { fromMe: false, id: item.key.id, ...(item.key.participant ? { participant: item.key.participant } : {}) };
  if (!texto) {
    if (msg.audioMessage) await reagir(cfg, dele, '❓'); // não deu para entender o áudio
    return;
  }
  if (APROVA.test(texto) || /^✅\uFE0F?$/u.test(texto)) {
    await decidir(c.id, 'aprovado');
    await reagir(cfg, dele, '✅');
  } else if (RECUSA.test(texto) || /^❌\uFE0F?$/u.test(texto)) {
    await decidir(c.id, 'recusado');
    await reagir(cfg, dele, '❌');
  } else {
    await db.run(`UPDATE isa_cortes SET ajustes = ajustes || $2::jsonb WHERE id = $1`, [
      c.id,
      J([{ texto: texto.slice(0, 2000), versao: c.versao, em: new Date().toISOString() }])
    ]);
    await decidir(c.id, 'ajustar');
    await reagir(cfg, dele, '✍️');
  }
}

let cadeia = Promise.resolve();
/** Chamado pelo webhook da Evolution com o corpo inteiro. Nunca lança. */
async function onWebhook(body) {
  try {
    const itens = itensDoWebhook(body).filter((x) => String(x?.key?.remoteJid || '').endsWith('@g.us') && !x.key.fromMe);
    if (!itens.length) return;
    const cfg = await lerConfig();
    for (const it of itens) {
      if (!cfg.grupo || it.key.remoteJid !== cfg.grupo || !casa(candidatosRemetente(it), cfg.mateus)) continue;
      cadeia = cadeia.then(() => tratar(cfg, it)).catch((e) => console.error('[isa]', e.message));
      await cadeia;
    }
  } catch (e) {
    console.error('[isa] webhook:', e.message);
  }
}

async function listar() {
  await garantirTabelas();
  return db.all(`SELECT id, pasta, titulo, status, versao, ajustes, decidido_em, criado_em FROM isa_cortes ORDER BY id DESC LIMIT 100`);
}

module.exports = {
  onWebhook,
  previa,
  final,
  listar,
  lerConfig,
  salvarConfig,
  configAuto,
  garantirTabelas,
  _setTranscrever: (f) => {
    transcrever = f;
  }
};
