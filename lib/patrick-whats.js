/**
 * Pedidos de vídeo do Patrick pelo grupo do WhatsApp (15/12/2026).
 *
 * O Mateus e o Patrick mandam num grupo (com o número do Jarvis) o link da referência e o bruto do Patrick.
 * O PC do Mateus pega o pedido (routes/patrick.js, token de aparelho), monta e devolve a prévia no grupo.
 * O Mateus reage à prévia com ✅ ou responde "aprovado" (o PC manda o arquivo final), ou responde com o ajuste (o PC refaz).
 * Tirar o ✅ antes de a exportação começar desfaz a aprovação.
 * Descartar = o Mateus reage ❌ na prévia, na mensagem da ref ou na do bruto. Tirar o ❌ desfaz.
 *
 * Só um grupo e só duas pessoas: config em patrick_config ('whats') = { grupo, mateus: [ids], patrick: [ids] },
 * ids = número (55DD9XXXXXXXX) ou id anônimo do WhatsApp (…@lid). Mensagem de fora disso é ignorada em silêncio.
 *
 * Status: coletando → novo → montando → previa → (ajustar → montando → previa)* → aprovado → exportando → entregue
 *         (+ erro, cancelado). Só o Mateus aprova, ajusta ou cancela.
 * O Patrick manda os brutos "na bagunça", sem responder a ref (Mateus, 15/12/2026): bruto sem citar nada vira
 * 'solto' (o Jarvis reage com ✅); quando param de chegar, o PC pega a tarefa 'casar' (soltos → 'casando'), o Claude
 * descobre de qual ref é cada um (ele costuma mostrar a ref no próprio vídeo) e o bruto vai pro pedido ('juntado').
 * Sem certeza, fica solto e o grupo é perguntado; nova tentativa quando chegar ref nova.
 *
 * Formato 'lance' (19/12/2026): sem ref. Chegam o lance de futebol e o Patrick falando (ou uma foto dele reagindo); o 'casar'
 * reconhece o par e cria um pedido com formato = 'lance' e midias com lado 'lance' / 'patrick'. O PC sugere a headline e a
 * prévia pergunta se vale: "aprovado" entrega, outro texto vira ajuste (headline nova).
 *
 * A mídia NÃO passa pelo servidor: guardamos só a mensagem (url + mediaKey) e o PC baixa direto do WhatsApp.
 * GET .../midia/:n (Evolution) fica de reserva para arquivo pequeno.
 */
const db = require('./db');
const evo = require('./evolution');

const ESPERA_NOVO_S = 120; // pedido completo espera 2 min parado (pode chegar outro bruto) antes de o PC pegar
const ESPERA_AJUSTE_S = 60; // ajuste espera 1 min (ele costuma mandar em 2 ou 3 mensagens)
const ESPERA_PAR_S = 15; // exatamente 2 brutos novos podem ser um par de lance, que tem que sair rápido (Mateus, 19/12/2026)
const ESPERA_AJUSTE_LANCE_S = 10;
const REACAO_VELHA_S = 12 * 3600;
const PC_SUMIU_MIN = 20; // sem sinal do PC por 20 min no meio de uma montagem → volta pra fila
const ABERTO_MIN = 15; // texto solto até 15 min depois do link vira observação do pedido

const APROVA = /^\s*(✅|👍|aprovad[oa]s?|aprovo|aprova|pode mandar|manda (o )?final|t[aá] aprovad[oa]|ok,? pode mandar)(?=$|[\s!.,])/iu;
const MAS = /\b(mas|s[oó]|tira|muda|troca|ajusta|corrige|menos|mais|coloca|p[oõ]e)\b/i; // "aprovado, mas tira o emoji" é ajuste
const CHECK = /^(✅|☑|✔)\uFE0F?$/u; // reação do Mateus na prévia = aprovado
const XIS = /^(❌|✖|❎)\uFE0F?$/u; // reação do Mateus na prévia, na ref ou no bruto = descartar (23/12/2026)
// "descarta" sozinho ou "descarta esse vídeo" (Mateus, 23/12/2026); "descarta esse take" é ajuste e quem lê é a IA
const CANCELA = /^\s*(?:(?:cancela|cancelar|cancelad[oa])(?=$|[\s!.,])|(?:pode )?(?:descarta|descartar|descartad[oa])(?: (?:esse|este|isso|o))?(?: v[ií]deo)?(?: a[ií])?[\s!.,]*$)/iu;
const aprova = (t) => APROVA.test(t) && !MAS.test(t);
// "quantos vídeos faltam pra terminar?" (Mateus, 23/12/2026). Tem que ser pergunta: "ainda tá faltando vídeo" não conta.
const PERGUNTA_FALTA = /(?:^|[^\p{L}])(?:(?:quant[oa]s?|quais|qual|o que|oq|q)(?=[^\p{L}])[^.!\n]{0,50}?[^\p{L}]falt(?:a|am|ando|ou|aram)|falt(?:a|am|ando)(?=[^\p{L}])[^.!\n]{0,30}?[^\p{L}]quant[oa]s?)(?!\p{L})|^\s*(?:status|fila)\s*\??\s*$/iu;
const perguntaFalta = (t) => PERGUNTA_FALTA.test(String(t || ''));
// "responde o bruto desse vídeo pra eu analisar", "manda a ref desse" (Mateus, 23/12/2026): quer achar a mensagem no grupo, não mudar o vídeo.
const pedeCoisa = (nome) =>
  new RegExp(`(?:^|[^\\p{L}])(?:responde|responder|manda|mandar|envia|enviar|mostra|mostrar|marca|marcar|acha|cad[eê]|qual|passa|quero ver|deixa eu ver)(?=[^\\p{L}])[^.!?\\n]{0,40}?[^\\p{L}](?:${nome})(?!\\p{L})`, 'iu');
const PEDE_BRUTO = pedeCoisa('brutos?');
const PEDE_REF = pedeCoisa('refs?|refer[eê]ncias?');
// falou em mexer no vídeo: é ajuste, mesmo citando o bruto ou a ref ("manda com outro trecho do bruto", "manda igual a ref")
const MEXE = /(?:^|[^\p{L}])(tira|tirar|muda|mudar|troca|trocar|ajusta|ajustar|corta|cortar|corrige|corrigir|cortes?|refaz|refazer|faz|fazer|monta|montar|com o bruto|com a ref|sem|coloca|colocar|p[oõ]e|usa|usar|usando|aumenta|diminui|igual|igualzinh[oa]|que nem|como|parecid[oa]|mais|menos|no (?:final|fim|come[cç]o|in[ií]cio)|outr[oa]|nov[oa]|trecho|parte|peda[cç]o|take|zoom|texto|headline|legenda|m[uú]sica|som)(?!\p{L})/iu;
// "manda" = enviar de novo; "responde", "marca", "cadê" = responder a mensagem original com um ponto (Mateus, 23/12/2026)
const ENVIAR = /(?:^|[^\p{L}])(manda|mandar|envia|enviar|passa)(?!\p{L})/iu;
/** { bruto, ref, enviar } que a frase pede, ou null se não é um pedido desses. */
const pedeOriginal = (t) => {
  const x = String(t || '').replace(/p[oõ]e (um |o )?pont(o|inho)/giu, ' '); // "põe um pontinho no bruto" = responder a mensagem
  if (MEXE.test(x)) return null;
  const q = { bruto: PEDE_BRUTO.test(x), ref: PEDE_REF.test(x), enviar: ENVIAR.test(x) && !/(?:^|[^\p{L}])respond/iu.test(x) };
  return q.bruto || q.ref ? q : null;
};
const VIDEO_EXT = /\.(mov|mp4|m4v|hevc|mkv|avi|webm)$/i;
const CAMPOS_MIDIA = [
  'url', 'directPath', 'mediaKey', 'mimetype', 'fileName', 'fileLength', 'fileSha256', 'fileEncSha256',
  'mediaKeyTimestamp', 'seconds', 'width', 'height'
];

let tabelasOk = false;
async function garantirTabelas() {
  if (tabelasOk) return;
  await db.run(`
    CREATE TABLE IF NOT EXISTS patrick_pedidos (
      id SERIAL PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'coletando',
      remetente TEXT,
      ref_url TEXT,
      midias JSONB NOT NULL DEFAULT '[]'::jsonb,
      textos JSONB NOT NULL DEFAULT '[]'::jsonb,
      ajustes JSONB NOT NULL DEFAULT '[]'::jsonb,
      msg_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      avisos JSONB NOT NULL DEFAULT '{}'::jsonb,
      ajustes_base INTEGER NOT NULL DEFAULT 0,
      ajustes_vistos INTEGER NOT NULL DEFAULT 0,
      versao INTEGER NOT NULL DEFAULT 0,
      previa_msg_id TEXT,
      sessao TEXT,
      trabalhador TEXT,
      heartbeat_em TIMESTAMP,
      nota TEXT,
      criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await db.run(`CREATE INDEX IF NOT EXISTS idx_patrick_pedidos_status ON patrick_pedidos (status)`);
  await db.run(`ALTER TABLE patrick_pedidos ADD COLUMN IF NOT EXISTS casar_tentado_em TIMESTAMP`);
  // previas: { msgId da prévia: versão } → "aprovado" respondendo uma prévia antiga exporta aquela versão (versao_final)
  await db.run(`ALTER TABLE patrick_pedidos ADD COLUMN IF NOT EXISTS previas JSONB NOT NULL DEFAULT '{}'::jsonb`);
  await db.run(`ALTER TABLE patrick_pedidos ADD COLUMN IF NOT EXISTS versao_final INTEGER`);
  await db.run(`ALTER TABLE patrick_pedidos ADD COLUMN IF NOT EXISTS formato TEXT`); // null = com ref; 'lance' = lance em cima, Patrick embaixo
  // para o assistente responder pelo assunto ("o do Natal já saiu?"): nome curto e resumo da montagem, mandados pelo PC
  await db.run(`ALTER TABLE patrick_pedidos ADD COLUMN IF NOT EXISTS nome TEXT`);
  await db.run(`ALTER TABLE patrick_pedidos ADD COLUMN IF NOT EXISTS resumo TEXT`);
  await db.run(`ALTER TABLE patrick_pedidos ADD COLUMN IF NOT EXISTS entregue_em TIMESTAMP`);
  await db.run(`
    CREATE TABLE IF NOT EXISTS patrick_config (
      chave TEXT PRIMARY KEY,
      valor JSONB NOT NULL,
      atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  tabelasOk = true;
}

// ---------------------------------------------------------------- config

function normId(x) {
  const s = String(x || '').trim().toLowerCase();
  if (!s) return '';
  if (s.endsWith('@lid')) return s;
  const d = s.replace(/@.*/, '').replace(/\D/g, '');
  return d ? evo.normalizeWaId(d) || '' : '';
}

function listaIds(v) {
  const arr = Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/);
  return [...new Set(arr.map(normId).filter(Boolean))];
}

let cfgCache = null;
let cfgEm = 0;
const jidGrupo = (x) => (/@g\.us$/i.test(String(x || '')) ? String(x) : '');
async function lerConfig(forcar = false) {
  if (!forcar && cfgCache && Date.now() - cfgEm < 60 * 1000) return cfgCache;
  await garantirTabelas();
  const row = await db.get(`SELECT valor FROM patrick_config WHERE chave = 'whats'`);
  const v = row?.valor || {};
  cfgCache = {
    grupo: jidGrupo(v.grupo), // refs e brutos
    revisao: jidGrupo(v.revisao), // prévias, ajustes e perguntas (vazio = tudo no grupo principal)
    prontos: jidGrupo(v.prontos), // só os finais (vazio = grupo principal)
    mateus: listaIds(v.mateus),
    patrick: listaIds(v.patrick)
  };
  cfgEm = Date.now();
  return cfgCache;
}

async function salvarConfig({ grupo, revisao, prontos, mateus, patrick }) {
  const g = String(grupo || '').trim();
  if (g && !/@g\.us$/i.test(g)) throw Object.assign(new Error('grupo precisa terminar em @g.us'), { status: 400 });
  const atual = await lerConfig(true);
  const novo = {
    grupo: g || atual.grupo,
    revisao: revisao !== undefined ? jidGrupo(revisao) : atual.revisao,
    prontos: prontos !== undefined ? jidGrupo(prontos) : atual.prontos,
    mateus: mateus !== undefined ? listaIds(mateus) : atual.mateus,
    patrick: patrick !== undefined ? listaIds(patrick) : atual.patrick
  };
  await db.run(
    `INSERT INTO patrick_config (chave, valor, atualizado_em) VALUES ('whats', $1::jsonb, CURRENT_TIMESTAMP)
     ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_em = CURRENT_TIMESTAMP`,
    [JSON.stringify(novo)]
  );
  return lerConfig(true);
}

function casa(candidatos, lista) {
  for (const c of candidatos) {
    if (!c) continue;
    if (c.endsWith('@lid')) {
      if (lista.includes(c)) return true;
      continue;
    }
    const vs = evo.phoneVariants(c);
    if (lista.some((a) => !a.endsWith('@lid') && evo.phoneVariants(a).some((x) => vs.includes(x)))) return true;
  }
  return false;
}

// Quem mandou mensagem no grupo e não está na lista: guardado só na memória (últimos 4 dígitos + lid), pra montar a config.
const desconhecidos = [];
function lembrarDesconhecido(cands) {
  const resumo = cands.map((c) => (c.endsWith('@lid') ? c : `…${c.slice(-4)}`)).join(' / ');
  if (!resumo) return;
  if (!desconhecidos.includes(resumo)) desconhecidos.push(resumo);
  if (desconhecidos.length > 10) desconhecidos.shift();
}

// ---------------------------------------------------------------- leitura da mensagem (puro, testável)

function itensDoWebhook(body) {
  const ev = String(body?.event || body?.type || '').toLowerCase();
  if (ev && !ev.includes('messages.upsert') && !ev.includes('messages_upsert')) return [];
  let d = body?.data;
  if (!d) return [];
  if (!Array.isArray(d)) d = Array.isArray(d.messages) ? d.messages : [d];
  return d.filter((x) => x && typeof x === 'object');
}

function desembrulha(m) {
  let msg = m && typeof m === 'object' ? m : {};
  for (let i = 0; i < 5; i++) {
    const dentro =
      msg.ephemeralMessage?.message ||
      msg.viewOnceMessage?.message ||
      msg.viewOnceMessageV2?.message ||
      msg.documentWithCaptionMessage?.message ||
      null;
    if (!dentro) break;
    msg = dentro;
  }
  return msg;
}

function candidatosRemetente(item) {
  const k = item?.key || {};
  const vals = [k.participant, k.participantAlt, k.participantPn, k.participantLid, k.senderPn, k.senderLid, item?.participant];
  return [...new Set(vals.map(normId).filter(Boolean))];
}

function textoDe(msg) {
  return String(
    msg.conversation ||
      msg.extendedTextMessage?.text ||
      msg.documentMessage?.caption ||
      msg.videoMessage?.caption ||
      msg.imageMessage?.caption ||
      ''
  ).trim();
}

function citadoDe(msg, item) {
  const ctx =
    msg.extendedTextMessage?.contextInfo ||
    msg.documentMessage?.contextInfo ||
    msg.videoMessage?.contextInfo ||
    msg.imageMessage?.contextInfo ||
    msg.audioMessage?.contextInfo ||
    item?.contextInfo ||
    null;
  return ctx?.stanzaId ? String(ctx.stanzaId) : null;
}

function numero(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v) || null;
  if (typeof v === 'object' && 'low' in v) return (v.high >>> 0) * 4294967296 + (v.low >>> 0);
  return null;
}

/** Só vídeo: documento de vídeo (o bom, sem compressão) ou vídeo comum (comprimido pelo WhatsApp). */
function midiaDe(msg) {
  const doc = msg.documentMessage || null;
  const vid = msg.videoMessage || null;
  const m = doc || vid;
  if (!m) return null;
  const mime = String(m.mimetype || '');
  const nome = String(m.fileName || '');
  if (doc && !/^video\//i.test(mime) && !VIDEO_EXT.test(nome)) return null;
  const meta = {};
  for (const c of CAMPOS_MIDIA) if (m[c] != null) meta[c] = m[c];
  return { tipo: doc ? 'document' : 'video', mime, fileName: nome || null, bytes: numero(m.fileLength), meta };
}

/** Foto mandada sozinha (sem legenda e sem responder nada): pode ser o Patrick reagindo a um lance. */
function imagemDe(msg) {
  const doc = /^image\//i.test(String(msg.documentMessage?.mimetype || '')) ? msg.documentMessage : null;
  const m = msg.imageMessage || doc;
  if (!m) return null;
  const meta = {};
  for (const c of CAMPOS_MIDIA) if (m[c] != null) meta[c] = m[c];
  return { tipo: 'image', via: doc ? 'document' : 'image', mime: String(m.mimetype || 'image/jpeg'), fileName: String(m.fileName || '') || null, bytes: numero(m.fileLength), meta };
}

function linksDe(t) {
  return (String(t || '').match(/https?:\/\/[^\s<>"']+/gi) || []).map((u) => u.replace(/[),.;!?]+$/, ''));
}

/** Mensagem do grupo → o que importa pro pedido (sem banco). null = não é do grupo / é nossa / vazia. */
function lerMensagem(item, cfg) {
  const k = item?.key || {};
  const grupo = String(k.remoteJid || '');
  if (!cfg?.grupo || ![cfg.grupo, cfg.revisao, cfg.prontos].includes(grupo)) return null;
  if (k.fromMe) return null;
  const cands = candidatosRemetente(item);
  const quem = casa(cands, cfg.mateus) ? 'mateus' : casa(cands, cfg.patrick) ? 'patrick' : null;
  const msg = desembrulha(item.message);
  if (msg.reactionMessage) {
    const alvo = String(msg.reactionMessage.key?.id || '');
    // reação velha reenviada numa reconexão não pode aprovar nada
    const em = numero(item.messageTimestamp);
    if (em && Date.now() / 1000 - em > REACAO_VELHA_S) return null;
    // sem text (ou vazio) = tirou a reação
    return alvo ? { grupo, quem, candidatos: cands, msgId: String(k.id || ''), reacao: { alvo, emoji: String(msg.reactionMessage.text || '').trim() } } : null;
  }
  const texto = textoDe(msg);
  const midia = midiaDe(msg) || (!texto && !citadoDe(msg, item) ? imagemDe(msg) : null);
  const audio = !texto && !midia && msg.audioMessage ? { mime: String(msg.audioMessage.mimetype || 'audio/ogg'), meta: msg.audioMessage } : null;
  if (!texto && !midia && !audio) return null;
  return {
    grupo,
    audio,
    quem,
    candidatos: cands,
    msgId: String(k.id || ''),
    chave: { remoteJid: k.remoteJid, id: k.id, participant: k.participant || null },
    texto,
    links: linksDe(texto),
    midia,
    citado: citadoDe(msg, item)
  };
}

// ---------------------------------------------------------------- banco

const J = (x) => JSON.stringify(x);
const agoraIso = () => new Date().toISOString();

async function porId(id) {
  return db.get(`SELECT * FROM patrick_pedidos WHERE id = $1`, [Number(id)]);
}

async function porMsg(msgId) {
  if (!msgId) return null;
  return db.get(`SELECT * FROM patrick_pedidos WHERE msg_ids ? $1 AND status <> 'juntado' ORDER BY id DESC LIMIT 1`, [msgId]);
}

async function anotarMsg(id, msgId) {
  if (!msgId) return;
  await db.run(
    `UPDATE patrick_pedidos SET msg_ids = msg_ids || $2::jsonb WHERE id = $1 AND NOT (msg_ids ? $3)`,
    [id, J([msgId]), msgId]
  );
}

async function addTexto(id, quem, texto, msgId) {
  if (!texto) return;
  await db.run(
    `UPDATE patrick_pedidos SET textos = textos || $2::jsonb, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
    [id, J([{ de: quem, texto: texto.slice(0, 2000), em: agoraIso() }])]
  );
  await anotarMsg(id, msgId);
}

async function addAjuste(id, quem, texto, msgId) {
  await db.run(
    `UPDATE patrick_pedidos SET ajustes = ajustes || $2::jsonb, atualizado_em = CURRENT_TIMESTAMP,
       status = CASE WHEN status IN ('montando', 'exportando') THEN status ELSE 'ajustar' END
     WHERE id = $1`,
    [id, J([{ de: quem, texto: texto.slice(0, 2000), em: agoraIso() }])]
  );
  await anotarMsg(id, msgId);
}

async function setStatus(id, status, extra = '', params = []) {
  await db.run(`UPDATE patrick_pedidos SET status = $2, atualizado_em = CURRENT_TIMESTAMP ${extra} WHERE id = $1`, [id, status, ...params]);
}

async function marcarAviso(id, chave) {
  const r = await db.get(
    `UPDATE patrick_pedidos SET avisos = avisos || $2::jsonb WHERE id = $1 AND NOT (avisos ? $3) RETURNING id`,
    [id, J({ [chave]: true }), chave]
  );
  return !!r; // true = primeira vez
}

/** Pedido coletando/novo do mesmo remetente, mexido há pouco. */
async function aberto(quem) {
  return db.get(
    `SELECT * FROM patrick_pedidos WHERE remetente = $1 AND status IN ('coletando', 'novo')
       AND atualizado_em > CURRENT_TIMESTAMP - $2::int * interval '1 minute'
     ORDER BY id DESC LIMIT 1`,
    [quem, ABERTO_MIN]
  );
}

async function criar(quem, status = 'coletando') {
  return db.get(`INSERT INTO patrick_pedidos (remetente, status) VALUES ($1, $2) RETURNING *`, [quem, status]);
}

const temRefP = (p) => !!p?.ref_url || (p?.midias || []).some((x) => x.papel === 'ref');
const nomeBruto = (p) => (p?.midias || []).find((x) => x.papel === 'bruto')?.fileName || `bruto ${p?.id}`;
const VIVOS = `status NOT IN ('cancelado', 'juntado', 'solto', 'casando')`;

// ---------------------------------------------------------------- grupo

/**
 * Três grupos (Mateus, 23/12/2026): refs e brutos, revisão e prontos. A resposta sai no grupo em que ele falou (cfg.aqui);
 * o que o robô manda por conta própria vai para a revisão. Sem os grupos novos configurados, tudo segue no principal.
 */
const daRevisao = (cfg) => cfg.aqui || cfg.revisao || cfg.grupo;
const nosBrutos = (cfg) => ({ ...cfg, aqui: cfg.grupo });

async function falar(cfg, texto, pedidoId) {
  try {
    const r = await evo.sendText(daRevisao(cfg), texto);
    const id = r?.key?.id ? String(r.key.id) : null;
    if (id && pedidoId) await anotarMsg(pedidoId, id);
    return id;
  } catch (e) {
    console.error('[patrick] falar no grupo:', e.message);
    return null;
  }
}

/** Reação na mensagem (✅ = bruto recebido): avisa sem encher o grupo de texto. */
// Confirmações viram reação na mensagem dele (17/12: texto poluía o grupo). Texto só para prévia, final, aviso e pergunta.
const EMOJI = { ajuste: '✍️', recebido: '🎬', ligado: '🔗', repetido: '♻️', aprovado: '✅', cancelado: '❌', ouvido: '👂' };
async function reagir(chave, emoji) {
  if (!chave?.id) return;
  try {
    await evoCall(`/message/sendReaction/${process.env.EVOLUTION_INSTANCE}`, {
      method: 'POST',
      body: { key: { remoteJid: chave.remoteJid, fromMe: !!chave.fromMe, id: chave.id, ...(chave.participant ? { participant: chave.participant } : {}) }, reaction: emoji }
    });
  } catch (e) {
    console.error('[patrick] reação:', e.message);
  }
}

/** Bruto solto → pedido com a ref. Devolve o que aconteceu com o pedido ('novo', 'ajuste' ou o status dele). */
async function juntar(s, alvo) {
  const brutos = (s.midias || []).filter((x) => x.papel === 'bruto');
  await db.run(
    `UPDATE patrick_pedidos SET midias = midias || $2::jsonb, msg_ids = msg_ids || $3::jsonb, textos = textos || $4::jsonb,
       atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
    [alvo.id, J(brutos), J(s.msg_ids || []), J(s.textos || [])]
  );
  await db.run(
    `UPDATE patrick_pedidos SET status = 'juntado', trabalhador = NULL, nota = $2, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
    [s.id, `bruto foi para o #${alvo.id}`]
  );
  if (alvo.status === 'coletando') {
    await setStatus(alvo.id, 'novo');
    return 'novo';
  }
  if (['previa', 'ajustar', 'erro', 'entregue', 'montando', 'aprovado'].includes(alvo.status)) {
    await addAjuste(alvo.id, s.remetente, `Bruto novo (${nomeBruto(s)}): usar este no lugar do anterior.`, null);
    return 'ajuste';
  }
  return alvo.status;
}

// ---------------------------------------------------------------- mensagem do grupo → pedido

async function anexar(cfg, p, m) {
  const id = p.id;
  await anotarMsg(id, m.msgId);
  const soLink = m.links.length && m.texto.replace(/https?:\/\/[^\s<>"']+/gi, '').trim() === '';
  if (m.texto && !soLink) await addTexto(id, m.quem, m.texto, null);

  if (m.links.length) {
    if (!p.ref_url) {
      await db.run(`UPDATE patrick_pedidos SET ref_url = $2, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`, [id, m.links[0]]);
    } else if (m.links[0] !== p.ref_url && soLink) {
      await addTexto(id, m.quem, `Outro link: ${m.links[0]}`, null);
    }
  }

  let papel = null;
  if (m.midia) {
    papel = m.quem === 'mateus' && /\bref/i.test(m.texto) ? 'ref' : 'bruto';
    const item = {
      msgId: m.msgId,
      papel,
      tipo: m.midia.tipo,
      ...(m.midia.via ? { via: m.midia.via } : {}),
      mime: m.midia.mime,
      fileName: m.midia.fileName,
      bytes: m.midia.bytes,
      de: m.quem,
      grupo: m.grupo,
      participante: m.chave?.participant || null,
      em: agoraIso(),
      meta: m.midia.meta
    };
    await db.run(
      `UPDATE patrick_pedidos SET midias = midias || $2::jsonb, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
      [id, J([item])]
    );
    if (m.midia.tipo === 'video' && papel === 'bruto' && (await marcarAviso(id, 'comprimido'))) {
      await falar(
        cfg,
        `⚠️ Esse bruto veio como *vídeo*, e o WhatsApp comprime e tira o HDR. Se der, manda de novo como *arquivo* (📎 → Documento). Se não mandar, eu uso esse mesmo.`,
        id
      );
    }
  }

  const atual = await porId(id);
  const midias = atual.midias || [];
  const temRef = !!atual.ref_url || midias.some((x) => x.papel === 'ref');
  const temBruto = midias.some((x) => x.papel === 'bruto');

  // Pedido que já virou prévia: bruto novo é ajuste ("grava de novo").
  if (['previa', 'ajustar', 'erro', 'entregue', 'montando', 'aprovado'].includes(atual.status)) {
    if (!papel && m.links.length) {
      await addAjuste(id, m.quem, `Outra referência: ${m.links[0]}${soLink ? '' : ` (${m.texto})`}`, null);
      await reagir(m.chave, EMOJI.recebido);
    }
    if (papel === 'bruto') {
      const nome = m.midia.fileName || 'vídeo';
      await addAjuste(id, m.quem, `Bruto novo (${nome}): usar este no lugar do anterior.${m.texto ? ` Obs.: ${m.texto}` : ''}`, null);
      await reagir(m.chave, EMOJI.recebido);
    }
    return;
  }

  if (atual.status === 'coletando' || atual.status === 'solto') {
    if (temRef && temBruto) {
      await setStatus(id, 'novo');
      await reagir(m.chave, EMOJI.recebido);
    } else if (temRef && !temBruto) {
      await reagir(m.chave, EMOJI.recebido);
    }
  }
}

/**
 * Aprova a versão da prévia `msgPrevia` (sem ela, a última). false = não era hora (já aprovado, entregue, com ajuste na fila).
 * porReacao: guarda de onde veio, para tirar o ✅ poder desfazer.
 */
async function aprovar(p, msgPrevia, porReacao = false) {
  const v = (msgPrevia && p.previas && Number(p.previas[msgPrevia])) || null;
  // Versão alternativa pedida pelo PC ainda na fila ou montando: aprovar uma prévia que já existe vale e cancela a alternativa
  // (o PC que estava montando recebe 409 no sinal e para).
  const pend = (p.ajustes || []).slice(p.status === 'montando' ? p.ajustes_base || 0 : p.ajustes_vistos || 0);
  const soAlternativa = ['ajustar', 'montando'].includes(p.status) && v && pend.length && pend.every((a) => a.alternativa);
  if (p.status !== 'previa' && !soAlternativa) return false;
  // prévia antiga: vai aquela versão. Com alternativa no meio, sempre a versão explícita
  // (o final.mp4 da pasta pode já estar sendo reescrito pela alternativa; o final vN.mp4 não)
  const antiga = soAlternativa ? v : v && v < (p.versao || 0) ? v : null;
  await setStatus(p.id, 'aprovado', `, versao_final = $3, trabalhador = NULL, avisos = (avisos - 'aprovacao') || $4::jsonb`, [
    antiga,
    J(porReacao ? { aprovacao: { msg: msgPrevia, era: p.status } } : {})
  ]);
  return true;
}

/** Texto de "quantos vídeos faltam". Curto e sem lista de números (Mateus, 23/12/2026): fila, prévias esperando e ref sem bruto. */
function textoFalta(ps) {
  const conta = (...st) => ps.filter((p) => st.includes(p.status)).length;
  const n = conta('montando', 'exportando', 'novo', 'ajustar', 'aprovado');
  const linhas = [n ? `🎬 ${n} na fila` : '🎬 Fila vazia'];
  const linha = (q, um, varios) => { if (q) linhas.push(q === 1 ? um : varios); };
  const v = conta('previa');
  linha(v, '👀 1 prévia esperando ✅', `👀 ${v} prévias esperando ✅`);
  const r = conta('coletando');
  linha(r, '🎥 1 ref sem bruto', `🎥 ${r} refs sem bruto`);
  const b = conta('solto', 'casando');
  linha(b, '❓ 1 bruto sem ref', `❓ ${b} brutos sem ref`);
  const e = conta('erro');
  linha(e, '⚠️ 1 com erro', `⚠️ ${e} com erro`);
  return linhas.join('\n');
}

async function responderFalta(cfg) {
  const ps = await db.all(`SELECT id, status FROM patrick_pedidos WHERE status NOT IN ('entregue', 'cancelado', 'juntado') ORDER BY id`);
  await falar(cfg, textoFalta(ps));
}

/** Mensagem guardada na Evolution, pelo id. null = não achou (ou não deu para procurar). */
async function buscarMsg(id) {
  try {
    const j = await evoCall(`/chat/findMessages/${process.env.EVOLUTION_INSTANCE}`, { method: 'POST', body: { where: { key: { id } } } });
    return (j?.messages?.records || j?.records || (Array.isArray(j) ? j : [])).find((x) => String(x?.key?.id) === id) || null;
  } catch (_) {
    return null;
  }
}

/** Responde uma mensagem do grupo. `montada` = citação feita à mão, para quando a Evolution não tem mais a original. */
async function responderMsg(cfg, p, guardada, montada, texto = '.') {
  // a citação só leva até a mensagem dentro do grupo dela
  const onde = guardada?.key?.remoteJid || montada?.key?.remoteJid || cfg.grupo;
  const manda = (quoted) =>
    evoCall(`/message/sendText/${process.env.EVOLUTION_INSTANCE}`, { method: 'POST', body: { number: onde, text: texto, linkPreview: false, quoted } });
  let r;
  try {
    r = await manda(guardada ? { key: guardada.key } : montada);
  } catch (e) {
    if (!guardada || !montada || e.status !== 502) throw e;
    r = await manda(montada);
  }
  await anotarMsg(p.id, r?.key?.id ? String(r.key.id) : null);
}

/** Mídia do pedido (bruto, ou ref mandada como arquivo): responde com um ponto a mensagem em que ela chegou. */
async function marcarMidia(cfg, p, x) {
  const key = { remoteJid: x.grupo || cfg.grupo, fromMe: false, id: x.msgId, ...(x.participante ? { participant: x.participante } : {}) };
  // sem a original, a citação leva só o nome do arquivo (o toque vai para a mensagem pelo id)
  await responderMsg(cfg, p, await buscarMsg(x.msgId), { key, message: { documentMessage: { fileName: x.fileName || x.papel, mimetype: x.mime || 'video/quicktime' } } });
  console.log(`[patrick] #${p.id} ${x.papel} marcado no grupo: ${x.fileName || x.msgId}`);
}

/** Ref: marca a mensagem do link. Mensagem com vários links leva o link certo escrito; sem achar a mensagem, manda o link. */
async function marcarRef(cfg, p, enviar) {
  const arquivos = (p.midias || []).filter((x) => x.papel === 'ref' && x.msgId).slice(-2);
  if (!p.ref_url && !arquivos.length) {
    await falar(cfg, `O #${p.id} não tem ref.`, p.id);
    return;
  }
  for (const x of arquivos) await marcarMidia(cfg, p, x);
  if (!p.ref_url) return;
  for (const id of (p.msg_ids || []).slice(0, 8)) {
    const g = await buscarMsg(id);
    if (!g || (g.key?.fromMe && p.avisos?.ref_msg !== id)) continue; // nossa, só a que trouxe a ref minerada
    const links = linksDe(textoDe(desembrulha(g.message)));
    if (!links.some((l) => chaveRef(l) === chaveRef(p.ref_url))) continue;
    if (enviar && cfg.aqui && g.key.remoteJid !== cfg.aqui) break; // pediu para mandar em outro grupo: vai o link, lá
    await responderMsg(cfg, p, g, null, enviar || links.length > 1 ? p.ref_url : '.');
    console.log(`[patrick] #${p.id} ref marcada no grupo`);
    return;
  }
  await falar(cfg, enviar ? p.ref_url : `Ref do #${p.id}: ${p.ref_url}`, p.id);
  console.log(`[patrick] #${p.id} ref mandada como link`);
}

/** Bytes de uma mídia que já passou no grupo. */
async function baixarMsg(id) {
  const base = String(process.env.EVOLUTION_URL || '').replace(/\/+$/, '');
  const res = await fetch(`${base}/chat/getBase64FromMediaMessage/${process.env.EVOLUTION_INSTANCE}`, {
    method: 'POST',
    headers: { apikey: process.env.EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
    body: J({ message: { key: { id } }, convertToMp4: false }),
    signal: AbortSignal.timeout(120000)
  });
  const j = await res.json().catch(() => ({}));
  const b64 = j?.base64 || j?.data?.base64;
  if (!res.ok || !b64) throw Object.assign(new Error(j?.message || `Evolution ${res.status}`), { status: 502 });
  return String(b64).replace(/^data:[^;]+;base64,/, '');
}

const legendaPrevia = (p, versao) => `🎬 Prévia #${p.id}${versao > 1 ? ` (versão ${versao})` : ''} · ✅ aprova · responde com o ajuste`;

/** Manda a última prévia de novo. A nova vale igual à antiga: ✅ e resposta nela contam para o mesmo vídeo e a mesma versão. */
async function reenviarPrevia(cfg, p) {
  if (!p.previa_msg_id) {
    await falar(cfg, `O #${p.id} ainda não tem prévia.`, p.id);
    return;
  }
  const versao = Number(p.previas?.[p.previa_msg_id]) || p.versao || 1;
  const r = await evo.sendWhatsAppMedia(daRevisao(cfg), await baixarMsg(p.previa_msg_id), {
    mediatype: 'video',
    mime: 'video/mp4',
    fileName: `previa ${p.id} v${versao}.mp4`,
    caption: legendaPrevia(p, versao)
  });
  const id = r?.key?.id ? String(r.key.id) : null;
  if (id) await db.run(`UPDATE patrick_pedidos SET previas = previas || jsonb_build_object($2::text, $3::int) WHERE id = $1`, [p.id, id, versao]);
  await anotarMsg(p.id, id);
  console.log(`[patrick] #${p.id} prévia v${versao} reenviada`);
}

/** Manda o final de novo, como arquivo e sem texto. */
async function reenviarFinal(cfg, p) {
  if (p.status === 'entregue') {
    for (const id of [...(p.msg_ids || [])].reverse().slice(0, 15)) {
      const g = await buscarMsg(id);
      const doc = g?.key?.fromMe ? desembrulha(g.message)?.documentMessage : null;
      if (!doc) continue;
      const r = await evo.sendWhatsAppMedia(daRevisao(cfg), await baixarMsg(id), {
        mediatype: 'document',
        mime: 'video/mp4',
        fileName: nomeFinal(doc.fileName, p.id),
        caption: ''
      });
      await anotarMsg(p.id, r?.key?.id ? String(r.key.id) : null);
      console.log(`[patrick] #${p.id} final reenviado`);
      return;
    }
  }
  await falar(cfg, p.status === 'entregue' ? `Não achei mais o arquivo final do #${p.id} aqui.` : `O #${p.id} ainda não tem final.`, p.id);
}

/** Bruto de novo, como arquivo. Grande demais para passar pelo servidor: marca a mensagem original. */
async function reenviarBruto(cfg, p, x) {
  if (x.bytes && x.bytes > MIDIA_MAX) return marcarMidia(cfg, p, x);
  const { buf, mime, fileName } = await midiaPelaEvolution(p.id, p.midias.indexOf(x));
  const r = await evo.sendWhatsAppMedia(daRevisao(cfg), buf.toString('base64'), { mediatype: 'document', mime: mime || 'video/quicktime', fileName: fileName || `bruto ${p.id}.mov`, caption: '' });
  await anotarMsg(p.id, r?.key?.id ? String(r.key.id) : null);
  console.log(`[patrick] #${p.id} bruto reenviado: ${fileName}`);
}

/** O pedido do bruto ou da ref que já tinha entrado como ajuste (reprocessar) sai da lista; sem outro ajuste novo, volta a 'previa'. */
async function tirarAjuste(p, texto) {
  if (p.status !== 'ajustar' || !p.versao) return;
  const vistos = p.ajustes_vistos || 0;
  const todos = p.ajustes || [];
  const fica = todos.filter((a, i) => i < vistos || a.texto !== texto.slice(0, 2000));
  if (fica.length === todos.length) return;
  await db.run(
    `UPDATE patrick_pedidos SET ajustes = $2::jsonb, status = $3, atualizado_em = CURRENT_TIMESTAMP
      WHERE id = $1 AND status = 'ajustar' AND jsonb_array_length(ajustes) = $4`,
    [p.id, J(fica), fica.length > vistos ? 'ajustar' : 'previa', todos.length]
  );
}

/**
 * O Mateus pediu a prévia, o final, o bruto ou a ref de um vídeo. "Manda" = envia de novo; "responde", "marca", "cadê" = responde
 * (só um ponto) a mensagem original do bruto ou da ref, para ele tocar e cair nela. Não mexe no vídeo.
 */
async function marcarOriginal(cfg, p, m, quer) {
  await anotarMsg(p.id, m.msgId);
  await tirarAjuste(p, m.texto);
  try {
    if (quer.bruto) {
      const brutos = (p.midias || []).filter((x) => x.papel === 'bruto' && x.msgId).slice(-4);
      if (!brutos.length) await falar(cfg, `O #${p.id} ainda não tem bruto no grupo.`, p.id);
      for (const b of brutos) await (quer.enviar ? reenviarBruto : marcarMidia)(cfg, p, b);
    }
    if (quer.ref) await marcarRef(cfg, p, quer.enviar);
    if (quer.previa) await reenviarPrevia(cfg, p);
    if (quer.final) await reenviarFinal(cfg, p);
  } catch (e) {
    console.error('[patrick] marcar original:', e.message);
    await falar(cfg, `Não consegui mandar o que você pediu do #${p.id}. Pede de novo daqui a pouco.`, p.id);
  }
}

// ---------------------------------------------------------------- assistente

/** Trocável nos testes. */
let entender = (o) => require('./patrick-assistente').entender({ ...o, chamarIA: require('./jarvis/ai-gateway').chamarIA });
let conversa = []; // últimas perguntas e respostas, para "e ontem?" (some no deploy, sem problema)
const CONVERSA_MIN = 30;

/**
 * A IA lê a mensagem do Mateus e o Jarvis age. true = resolvido aqui; false = vale o caminho das regras fixas
 * (IA fora do ar, conversa entre pessoas, ou ajuste no vídeo que ele está respondendo).
 */
async function assistente(cfg, p, m) {
  let r = null;
  try {
    const pedidos = await db.all(`SELECT * FROM (SELECT * FROM patrick_pedidos WHERE status <> 'juntado' ORDER BY id DESC LIMIT 200) x ORDER BY id`);
    conversa = conversa.filter((c) => Date.now() - c.em < CONVERSA_MIN * 60e3).slice(-4);
    r = await entender({ texto: m.texto, citado: p, pedidos, conversa: [...conversa] });
  } catch (e) {
    console.error('[patrick] assistente:', e.message);
  }
  if (!r) return false;
  console.log(`[patrick] assistente: ${r.acao}${r.pedidos.length ? ` ${r.pedidos.map((x) => `#${x}`).join(' ')}` : ''}`);
  if (r.acao === 'status') {
    await responderFalta(cfg);
    return true;
  }
  if (r.acao === 'pergunta') {
    await falar(cfg, r.resposta);
    conversa.push({ eu: m.texto, voce: r.resposta, em: Date.now() });
    return true;
  }
  if (['bruto', 'ref', 'previa', 'final'].includes(r.acao)) {
    const alvos = (r.pedidos.length ? await Promise.all(r.pedidos.slice(0, 12).map(porId)) : [p]).filter(Boolean);
    if (!alvos.length) return false;
    for (const a of alvos) await marcarOriginal(cfg, a, m, { [r.acao]: true, enviar: r.enviar });
    return true;
  }
  // Comentário respondendo um vídeo que já teve prévia: não é ajuste (antes "kkk ficou bom" remontava o vídeo)
  if (r.acao === 'nada' && p?.versao) {
    await anotarMsg(p.id, m.msgId);
    return true;
  }
  // "não precisa mais fazer esse": só no vídeo que ele está respondendo, ou com o número escrito (não no palpite da IA)
  if (r.acao === 'cancelar') {
    const escritos = r.pedidos.filter((n) => new RegExp(`(?:^|\\D)${n}(?:\\D|$)`).test(m.texto));
    const alvos = p && !escritos.length ? [p] : (await Promise.all(escritos.map(porId))).filter(Boolean);
    if (!alvos.length) await falar(cfg, 'Qual vídeo? Responde a prévia dele com "descarta".');
    for (const a of alvos) await cancelar(a, m);
    return true;
  }
  // Sem responder um vídeo, só vira ajuste se o número estiver escrito na mensagem (não no palpite da IA)
  if (r.acao === 'ajuste' && !p) {
    const escritos = r.pedidos.filter((n) => new RegExp(`(?:^|\\D)${n}(?:\\D|$)`).test(m.texto));
    const a = escritos.length === 1 ? await porId(escritos[0]) : null;
    if (!a || !a.versao || a.status === 'cancelado') return false;
    await addAjuste(a.id, m.quem, m.texto, m.msgId);
    await reagir(m.chave, EMOJI.ajuste);
    return true;
  }
  return false;
}

/** ❌ do Mateus na prévia, na mensagem da ref ou na do bruto: descarta o vídeo, sem mensagem nenhuma. Guarda o que era, para tirar o ❌ desfazer. */
async function descartarPorReacao(alvo, grupo) {
  let ps = await db.all(
    `SELECT *, (previas ? $1 OR previa_msg_id = $1 OR msg_ids->>0 = $1 OR midias @> $2::jsonb) AS certo FROM patrick_pedidos
      WHERE status NOT IN ('juntado', 'entregue', 'cancelado')
        AND (previas ? $1 OR previa_msg_id = $1 OR msg_ids ? $1 OR midias @> $2::jsonb) ORDER BY id`,
    [alvo, J([{ msgId: alvo }])]
  );
  // Outra mensagem do pedido: só vale se for a do link da ref (ele pode ter vindo depois do bruto); num ajuste ou conversa, não
  if (ps.some((p) => !p.certo)) {
    const links = linksDe(textoDe(desembrulha((await buscarMsg(alvo))?.message))).map(chaveRef);
    ps = ps.filter((p) => p.certo || (p.ref_url && links.includes(chaveRef(p.ref_url))));
  }
  if (ps.length > 1) {
    // o mesmo bruto em mais de um vídeo: não dá para saber qual
    const cfg = { ...(await lerConfig()), aqui: grupo };
    await falar(cfg, `Esse bruto está em ${ps.length} vídeos. Reage com ❌ na ref ou na prévia do certo.`);
    return;
  }
  const p = ps[0];
  if (!p) return;
  await setStatus(p.id, 'cancelado', `, trabalhador = NULL, avisos = avisos || $3::jsonb`, [J({ descarte: { msg: alvo, era: p.status } })]);
  console.log(`[patrick] #${p.id} descartado por reação (era ${p.status})`);
}

/** Tirou o ❌ (ou trocou por outro emoji): o vídeo volta para onde estava. O que já estava aprovado volta como prévia, para aprovar de novo. */
async function desfazerDescarte(alvo) {
  const r = await db.get(
    `UPDATE patrick_pedidos SET
       status = CASE avisos->'descarte'->>'era'
         WHEN 'montando' THEN CASE WHEN COALESCE(versao, 0) > 0 THEN 'ajustar' ELSE 'novo' END
         WHEN 'casando' THEN 'solto'
         WHEN 'aprovado' THEN 'previa'
         WHEN 'exportando' THEN 'previa'
         ELSE avisos->'descarte'->>'era' END,
       ajustes_vistos = CASE WHEN avisos->'descarte'->>'era' = 'montando' THEN ajustes_base ELSE ajustes_vistos END,
       versao_final = NULL, avisos = avisos - 'descarte' - 'aprovacao', atualizado_em = CURRENT_TIMESTAMP
     WHERE status = 'cancelado' AND avisos->'descarte'->>'msg' = $1 RETURNING id, status`,
    [alvo]
  );
  if (r) console.log(`[patrick] #${r.id} descarte desfeito → ${r.status}`);
}

/** Reações do Mateus: ✅ numa prévia = aprovado (tirar antes de o PC começar a exportar desfaz); ❌ = descartar. O resto não faz nada. */
async function tratarReacao(m) {
  if (m.quem !== 'mateus') return;
  const { alvo, emoji } = m.reacao;
  if (XIS.test(emoji)) {
    await descartarPorReacao(alvo, m.grupo);
    return;
  }
  await desfazerDescarte(alvo);
  const p = await db.get(
    `SELECT * FROM patrick_pedidos WHERE (previas ? $1 OR previa_msg_id = $1) AND status <> 'juntado' ORDER BY id DESC LIMIT 1`,
    [alvo]
  );
  if (!p) return;
  if (CHECK.test(emoji)) {
    if (await aprovar(p, alvo, true)) console.log(`[patrick] #${p.id} aprovado por reação`);
    return;
  }
  if (emoji) return;
  // 'aprovado' no WHERE: se o PC já pegou (exportando), não desfaz
  const r = await db.get(
    `UPDATE patrick_pedidos SET
       status = CASE WHEN avisos->'aprovacao'->>'era' = 'previa' THEN 'previa' ELSE 'ajustar' END,
       ajustes_vistos = CASE WHEN avisos->'aprovacao'->>'era' = 'montando' THEN ajustes_base ELSE ajustes_vistos END,
       versao_final = NULL, avisos = avisos - 'aprovacao', atualizado_em = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'aprovado' AND avisos->'aprovacao'->>'msg' = $2 RETURNING status`,
    [p.id, alvo]
  );
  if (r) console.log(`[patrick] #${p.id} aprovação desfeita (tirou a reação) → ${r.status}`);
}

/** O Mateus não quer mais o vídeo: sai da fila (o PC que estiver montando para sozinho). Já entregue não muda. */
async function cancelar(p, m) {
  await anotarMsg(p.id, m.msgId);
  if (['entregue', 'cancelado'].includes(p.status)) return;
  await setStatus(p.id, 'cancelado');
  await reagir(m.chave, EMOJI.cancelado);
  console.log(`[patrick] #${p.id} cancelado pelo Mateus`);
}

async function comando(cfg, p, m) {
  const id = p.id;
  if (m.quem === 'mateus' && CANCELA.test(m.texto)) {
    await cancelar(p, m);
    return;
  }
  const quer = m.quem === 'mateus' ? pedeOriginal(m.texto) : null;
  if (quer) {
    await marcarOriginal(cfg, p, m, quer);
    return;
  }
  if (['coletando', 'novo', 'solto', 'casando'].includes(p.status) || m.quem !== 'mateus') {
    await addTexto(id, m.quem, m.texto, m.msgId); // observação (ou comentário do Patrick)
    return;
  }
  if (aprova(m.texto)) {
    await anotarMsg(id, m.msgId);
    if (await aprovar(p, m.citado)) await reagir(m.chave, EMOJI.aprovado);
    return; // aprovado/exportando/entregue: nada a fazer
  }
  if (p.status === 'cancelado') return;
  await addAjuste(id, m.quem, m.texto, m.msgId);
  await reagir(m.chave, EMOJI.ajuste);
}

/**
 * O mesmo arquivo já chegou antes? Pelo fileSha256 (o WhatsApp mantém no reenvio, mesmo com outro nome) ou, sem ele, nome + tamanho.
 * Pedido cancelado não conta: mandar de novo depois de cancelar é querer fazer.
 */
async function brutoRepetido(midia) {
  const sha = typeof midia.meta?.fileSha256 === 'string' ? midia.meta.fileSha256 : null;
  if (!sha && !(midia.fileName && midia.bytes)) return null;
  return db.get(
    `SELECT p.id, p.status FROM patrick_pedidos p, jsonb_array_elements(p.midias) m
      WHERE p.status NOT IN ('cancelado', 'juntado') AND m->>'papel' = 'bruto'
        AND CASE WHEN $1::text IS NOT NULL AND m->'meta'->>'fileSha256' IS NOT NULL THEN m->'meta'->>'fileSha256' = $1::text
                 ELSE m->>'fileName' = $2::text AND (m->>'bytes')::bigint = $3::bigint END
      ORDER BY p.id DESC LIMIT 1`,
    [sha, midia.fileName || null, midia.bytes || null]
  );
}

async function tratar(cfg, m) {
  cfg = { ...cfg, aqui: m.grupo };
  let p = m.citado ? await porMsg(m.citado) : null;

  if (m.links.length || m.midia) {
    if (p && m.links.length && ['entregue', 'cancelado', 'erro'].includes(p.status)) p = null; // ref nova = pedido novo
    // Bruto respondendo uma ref encerrada: vai pro pedido aberto do mesmo link; sem outro, reabre (senão o bruto sumiria)
    if (p && m.midia && p.status === 'cancelado') {
      const abertos = p.ref_url ? await db.all(`SELECT * FROM patrick_pedidos WHERE ${VIVOS} AND ref_url IS NOT NULL AND id <> $1 ORDER BY id DESC`, [p.id]) : [];
      const outro = abertos.find((x) => chaveRef(x.ref_url) === chaveRef(p.ref_url));
      if (outro) p = outro;
      else if (p.ref_url && !p.versao) {
        await setStatus(p.id, 'coletando', ', nota = NULL');
        p = await porId(p.id);
      } else p = null;
    }
    // Respondendo um pedido, o repetido só é barrado se já estiver nele (mandar o mesmo bruto para outra ref é pedido de verdade)
    if (p && m.midia && !m.links.length) {
      const r = await brutoRepetido(m.midia);
      if (r && r.id === p.id) {
        await anotarMsg(p.id, m.msgId);
        await reagir(m.chave, EMOJI.repetido);
        return;
      }
    }
    // Link respondendo um bruto solto: se essa ref já tem pedido, o bruto vai pra ele
    if (p && p.status === 'solto' && m.links.length && !m.midia) {
      const igual = await db.get(`SELECT * FROM patrick_pedidos WHERE ref_url = $1 AND ${VIVOS} ORDER BY id DESC LIMIT 1`, [m.links[0]]);
      if (igual) {
        await anotarMsg(igual.id, m.msgId);
        const r = await juntar(p, igual);
        await reagir(m.chave, EMOJI.ligado);
        return;
      }
    }
    if (p) {
      await anexar(cfg, p, m);
      return;
    }
    // Sem citar nada: cada link é um pedido; bruto sozinho fica solto até o PC descobrir de qual ref ele é.
    const ehRef = m.midia && m.quem === 'mateus' && /\bref/i.test(m.texto);
    if (m.midia && !m.links.length && !ehRef) {
      const r = await brutoRepetido(m.midia);
      if (r) {
        console.log(`[patrick] bruto repetido: ${m.midia.fileName || m.msgId} = #${r.id} (${r.status})`);
        if (m.midia.tipo !== 'image') await reagir(m.chave, EMOJI.repetido);
        return;
      }
      const s = await criar(m.quem, 'solto');
      await anexar(cfg, s, m);
      if (m.midia.tipo !== 'image') await reagir(m.chave, EMOJI.recebido); // foto pode ser só conversa: reage se virar vídeo
      return;
    }
    // Link repetido de um pedido que ainda espera bruto: não abre outro
    if (m.links.length === 1 && !m.midia) {
      const abertos = await db.all(`SELECT id, ref_url FROM patrick_pedidos WHERE status = 'coletando' AND ref_url IS NOT NULL ORDER BY id DESC`);
      const igual = abertos.find((x) => chaveRef(x.ref_url) === chaveRef(m.links[0]));
      if (igual) {
        await anotarMsg(igual.id, m.msgId);
        await reagir(m.chave, EMOJI.repetido);
        return;
      }
    }
    p = await criar(m.quem);
    await anexar(cfg, p, m);
    if (m.midia || m.links.length) await reagir(m.chave, EMOJI.recebido);
    return;
  }

  // Frases exatas (aprovado, cancela, "manda o bruto") não dependem da IA; o resto do que o Mateus fala passa por ela.
  // "manda o final" aprova uma prévia; num vídeo já entregue, ou com o número escrito, é para mandar o arquivo de novo.
  const reenvio = p ? p.status === 'entregue' : /final.*\d/i.test(m.texto);
  if (m.quem === 'mateus' && !CANCELA.test(m.texto) && (reenvio || !aprova(m.texto)) && !pedeOriginal(m.texto) && (await assistente(cfg, p, m))) return;

  // Regras fixas: a IA não respondeu, ou não era com ela.
  // respondendo um vídeo, só vale se falar em vídeo ("quantos segundos faltam aqui?" é sobre aquele)
  if (perguntaFalta(m.texto) && (!m.citado || /v[ií]deo/i.test(m.texto))) {
    await responderFalta(cfg);
    return;
  }

  // "manda o bruto do 134", sem responder nada
  if (!p && m.quem === 'mateus' && pedeOriginal(m.texto)) {
    const n = m.texto.match(/#?\b(\d{1,5})\b/);
    p = n ? await porId(n[1]) : null;
    if (!p) {
      await falar(cfg, 'De qual vídeo? Responde a prévia dele ou diz o número.');
      return;
    }
  }

  if (!p) {
    if (m.quem === 'mateus' && aprova(m.texto)) {
      const ps = await db.all(`SELECT * FROM patrick_pedidos WHERE status = 'previa' ORDER BY id`);
      if (ps.length > 1) {
        await falar(cfg, `Tem ${ps.length} prévias esperando. Reage com ✅ na certa.`);
        return;
      }
      p = ps[0] || null;
    }
    if (!p) {
      // na revisão e nos prontos, texto solto é conversa
      const a = m.grupo === cfg.grupo ? await aberto(m.quem) : null; // texto solto logo depois do link: observação do pedido
      if (a) await addTexto(a.id, m.quem, m.texto, m.msgId);
      return;
    }
  }
  await comando(cfg, p, m);
}

let cadeia = Promise.resolve();
function emSerie(fn) {
  const prox = cadeia.then(fn, fn).catch((e) => console.error('[patrick]', e.message));
  cadeia = prox;
  return prox;
}

/** Chamado pelo webhook da Evolution com o corpo inteiro. Nunca lança. */
/** Áudio do grupo (mensagem de voz) → base64 pela Evolution. */
async function audioPelaEvolution(cfg, m) {
  const base = String(process.env.EVOLUTION_URL || '').replace(/\/+$/, '');
  const res = await fetch(`${base}/chat/getBase64FromMediaMessage/${process.env.EVOLUTION_INSTANCE}`, {
    method: 'POST',
    headers: { apikey: process.env.EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
    body: J({ message: { key: { id: m.msgId, remoteJid: m.grupo || cfg.grupo, fromMe: false }, message: { audioMessage: m.audio.meta } }, convertToMp4: false }),
    signal: AbortSignal.timeout(60000)
  });
  const j = await res.json().catch(() => ({}));
  const b64 = j?.base64 || j?.data?.base64;
  if (!res.ok || !b64) throw new Error(j?.message || `Evolution ${res.status}`);
  return String(b64).replace(/^data:[^;]+;base64,/, '');
}

/** Transcrição da voz: a mesma do Jarvis no privado (Gemini, depois Whisper). Trocável nos testes. */
let transcrever = async (base64, mime) => {
  const ingress = require('./jarvis/multimodal/ingress');
  try {
    const t = await ingress.geminiUnderstand({ kind: 'audio', base64, mime });
    if (t && String(t).trim()) return String(t).trim();
  } catch (_) {
    /* tenta o Whisper */
  }
  try {
    const t = await ingress.whisperTranscribe(base64, mime);
    if (t && String(t).trim()) return String(t).trim();
  } catch (_) {
    /* sem transcrição */
  }
  return null;
};

/** Mensagem de voz vira texto (e segue o caminho do texto escrito). false = não deu pra ouvir (já avisou no grupo). */
async function ouvir(cfg, m) {
  cfg = { ...cfg, aqui: m.grupo };
  let t = null;
  try {
    t = await transcrever(await audioPelaEvolution(cfg, m), m.audio.mime);
  } catch (e) {
    console.error('[patrick] áudio:', e.message);
  }
  t = String(t || '').replace(/\s+/g, ' ').trim();
  const p = m.citado ? await porMsg(m.citado) : null;
  if (!t) {
    await falar(cfg, '🎤 Não consegui ouvir esse áudio. Manda de novo ou escreve, por favor.', p?.id);
    return false;
  }
  m.texto = t;
  m.links = linksDe(t);
  m.deAudio = true;
  console.log(`[patrick] ouvi${p ? ` (#${p.id})` : ''}: ${t.slice(0, 200)}`);
  await reagir(m.chave, EMOJI.ouvido); // a reação da ação (✍️, ✅…) troca esta depois
  return true;
}

async function onWebhook(body) {
  try {
    const itens = itensDoWebhook(body);
    if (!itens.length) return;
    if (!itens.some((it) => String(it?.key?.remoteJid || '').endsWith('@g.us'))) return;
    const cfg = await lerConfig();
    if (!cfg.grupo) return;
    for (const it of itens) {
      const m = lerMensagem(it, cfg);
      if (!m) continue;
      if (!m.quem) {
        lembrarDesconhecido(m.candidatos);
        console.log('[patrick] ignorado: remetente fora da lista');
        continue;
      }
      if (m.reacao) {
        await emSerie(() => tratarReacao(m));
        continue;
      }
      if (m.audio && !(await ouvir(cfg, m))) continue;
      await emSerie(() => tratar(cfg, m));
    }
  } catch (e) {
    console.error('[patrick] webhook:', e.message);
  }
}

/** Reprocessa mensagens do grupo que já passaram (ex.: áudios de antes de o grupo entender voz). */
async function reprocessar(ids) {
  await garantirTabelas();
  const cfg = await lerConfig();
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const lista = (Array.isArray(ids) ? ids : []).map(String).filter(Boolean).slice(0, 20);
  if (!lista.length) throw Object.assign(new Error('faltam os ids'), { status: 400 });
  const base = String(process.env.EVOLUTION_URL || '').replace(/\/+$/, '');
  const out = [];
  for (const id of lista) {
    const res = await fetch(`${base}/chat/findMessages/${process.env.EVOLUTION_INSTANCE}`, {
      method: 'POST',
      headers: { apikey: process.env.EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
      body: J({ where: { key: { id } } }),
      signal: AbortSignal.timeout(30000)
    });
    const j = await res.json().catch(() => ({}));
    const it = (j?.messages?.records || j?.records || (Array.isArray(j) ? j : [])).find((x) => String(x?.key?.id) === id);
    const m = it ? lerMensagem(it, cfg) : null;
    if (!m || !m.quem || m.reacao) {
      out.push({ id, ok: false, motivo: it ? 'não é do Mateus/Patrick ou está vazia' : 'não achei' });
      continue;
    }
    if (m.audio && !(await ouvir(cfg, m))) {
      out.push({ id, ok: false, motivo: 'não consegui ouvir' });
      continue;
    }
    await emSerie(() => tratar(cfg, m));
    out.push({ id, ok: true, texto: m.texto });
  }
  return { resultados: out };
}

// ---------------------------------------------------------------- lado do PC

function vista(p, tarefa) {
  if (!p) return null;
  return {
    id: p.id,
    tarefa,
    status: p.status,
    remetente: p.remetente,
    formato: p.formato || null,
    ref_url: p.ref_url,
    midias: (p.midias || []).map((x, n) => ({ n, ...x })),
    textos: p.textos || [],
    ajustes: p.ajustes || [],
    ajustes_novos_desde: p.ajustes_base || 0,
    versao: p.versao || 0,
    versao_final: p.versao_final || null,
    sessao: p.sessao || null,
    criado_em: p.criado_em
  };
}

/** O mesmo link, com outro rastreio no fim ou /reels/ no lugar de /reel/. */
const chaveRef = (u) => String(u || '').split(/[?#]/)[0].replace(/\/+$/, '').replace('/reels/', '/reel/');

/** Pedidos com ref que podem receber bruto: os que esperam bruto e os recentes ainda não aprovados (viram "bruto novo"). */
async function refsCandidatas() {
  const todas = await db.all(
    `SELECT * FROM patrick_pedidos
      WHERE ${VIVOS}
        AND (ref_url IS NOT NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(midias) m WHERE m->>'papel' = 'ref'))
        AND ((status = 'coletando' AND criado_em > CURRENT_TIMESTAMP - interval '14 days')
          OR (status IN ('novo', 'montando', 'previa', 'ajustar', 'erro') AND criado_em > CURRENT_TIMESTAMP - interval '3 days'))
      ORDER BY id DESC LIMIT 100`
  );
  // o mesmo link mandado de novo conta uma vez (vale o mais novo); eram só as 12 mais novas, e ref antiga ficava de fora
  const vistos = new Set();
  return todas
    .filter((r) => {
      const k = chaveRef(r.ref_url) || `#${r.id}`;
      return vistos.has(k) ? false : vistos.add(k);
    })
    .slice(0, 25);
}

/**
 * Soltos parados há 2 min → tarefa 'casar'. Só roda se algum ainda não foi tentado com a ref mais nova; aí vão junto os outros
 * soltos das últimas 24 h (o lance pode ter chegado antes do vídeo do Patrick). Sem ref nenhuma, precisa de 2 para formar um par.
 */
async function pegarCasar(deviceId) {
  const refs = await refsCandidatas();
  const ultimaRef = refs.reduce((a, r) => (new Date(r.criado_em) > a ? new Date(r.criado_em) : a), new Date(0));
  const ehVideo = `EXISTS (SELECT 1 FROM jsonb_array_elements(midias) m WHERE m->>'papel' = 'bruto' AND m->>'tipo' <> 'image')`;
  const recente = `criado_em > CURRENT_TIMESTAMP - interval '24 hours'`;
  const nova = `(casar_tentado_em IS NULL OR casar_tentado_em < $1)`;
  const vao = `status = 'solto' AND (${recente} OR (${nova} AND ${ehVideo}))`;
  const q = await db.get(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE ${nova})::int AS novos, count(*) FILTER (WHERE ${ehVideo})::int AS videos,
            bool_and(atualizado_em < CURRENT_TIMESTAMP - $2::int * interval '1 second') AS quietos,
            bool_and(atualizado_em < CURRENT_TIMESTAMP - $3::int * interval '1 second') AS quase
       FROM patrick_pedidos WHERE ${vao}`,
    [ultimaRef, ESPERA_NOVO_S, ESPERA_PAR_S]
  );
  if (!q?.novos || !q.videos || !(q.novos === 2 ? q.quase : q.quietos) || (!refs.length && q.n < 2)) return null;
  const soltos = await db.all(
    `UPDATE patrick_pedidos SET status = 'casando', trabalhador = $2, heartbeat_em = CURRENT_TIMESTAMP, nota = NULL
      WHERE ${vao} RETURNING *`,
    [ultimaRef, String(deviceId || '')]
  );
  if (!soltos.length) return null;
  soltos.sort((a, b) => a.id - b.id); // o RETURNING não garante ordem
  return {
    id: soltos[0].id,
    tarefa: 'casar',
    soltos: soltos.map((s) => vista(s, 'casar')),
    // pastas que não servem para dizer "repetido" (mandar de novo depois de cancelar é querer fazer)
    cancelados: (await db.all(`SELECT id FROM patrick_pedidos WHERE status = 'cancelado'`)).map((x) => x.id),
    refs: refs.map((r) => ({ ...vista(r, 'ref'), tem_bruto: (r.midias || []).some((x) => x.papel === 'bruto') }))
  };
}

/** O PC pede trabalho: aprovado (exportar) > casar > ajustar > novo. Montagem sem sinal há 20 min volta pra fila. */
async function proximo(deviceId) {
  await garantirTabelas();
  await db.run(
    `UPDATE patrick_pedidos SET status = 'solto', trabalhador = NULL
      WHERE status = 'casando' AND (heartbeat_em IS NULL OR heartbeat_em < CURRENT_TIMESTAMP - $1::int * interval '1 minute')`,
    [PC_SUMIU_MIN]
  );
  const temAprovado = await db.get(`SELECT 1 AS x FROM patrick_pedidos WHERE status = 'aprovado' LIMIT 1`);
  if (!temAprovado) {
    const c = await pegarCasar(deviceId);
    if (c) return c;
  }
  await db.run(
    `UPDATE patrick_pedidos SET
       status = CASE WHEN status = 'exportando' THEN 'aprovado' WHEN versao > 0 THEN 'ajustar' ELSE 'novo' END,
       ajustes_vistos = ajustes_base,
       atualizado_em = CURRENT_TIMESTAMP - interval '1 hour',
       nota = 'o PC parou no meio; recomeçando'
     WHERE status IN ('montando', 'exportando')
       AND (heartbeat_em IS NULL OR heartbeat_em < CURRENT_TIMESTAMP - $1::int * interval '1 minute')`,
    [PC_SUMIU_MIN]
  );
  const p = await db.get(
    `UPDATE patrick_pedidos SET
       status = CASE WHEN status = 'aprovado' THEN 'exportando' ELSE 'montando' END,
       ajustes_base = CASE WHEN status = 'aprovado' THEN ajustes_base ELSE ajustes_vistos END,
       ajustes_vistos = CASE WHEN status = 'aprovado' THEN ajustes_vistos ELSE jsonb_array_length(ajustes) END,
       trabalhador = $1, heartbeat_em = CURRENT_TIMESTAMP, nota = NULL, atualizado_em = CURRENT_TIMESTAMP
     WHERE id = (
       SELECT id FROM patrick_pedidos
        WHERE status = 'aprovado'
           OR (status = 'ajustar' AND atualizado_em < CURRENT_TIMESTAMP - (CASE WHEN formato = 'lance' THEN $4::int ELSE $2::int END) * interval '1 second')
           OR (status = 'novo' AND (formato = 'lance' OR atualizado_em < CURRENT_TIMESTAMP - $3::int * interval '1 second'))
        ORDER BY CASE WHEN status = 'aprovado' THEN 0 WHEN formato = 'lance' THEN 1 WHEN status = 'ajustar' THEN 2 ELSE 3 END, id
        LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [String(deviceId || ''), ESPERA_AJUSTE_S, ESPERA_NOVO_S, ESPERA_AJUSTE_LANCE_S]
  );
  if (!p) return null;
  return vista(p, p.status === 'exportando' ? 'exportar' : 'montar');
}

/** O PC religou (reinício de propósito ou depois de cair): o que estava com ele volta pra fila na hora, sem esperar os 20 min. */
async function liberar(deviceId) {
  await garantirTabelas();
  const dev = String(deviceId || '');
  const soltos = await db.all(
    `UPDATE patrick_pedidos SET status = 'solto', trabalhador = NULL WHERE status = 'casando' AND trabalhador = $1 RETURNING id`,
    [dev]
  );
  const pedidos = await db.all(
    `UPDATE patrick_pedidos SET
       status = CASE WHEN status = 'exportando' THEN 'aprovado' WHEN versao > 0 THEN 'ajustar' ELSE 'novo' END,
       ajustes_vistos = ajustes_base,
       atualizado_em = CURRENT_TIMESTAMP - interval '1 hour',
       nota = 'o PC reiniciou; recomeçando'
     WHERE status IN ('montando', 'exportando') AND trabalhador = $1
     RETURNING id`,
    [dev]
  );
  return { pedidos: pedidos.map((x) => x.id), soltos: soltos.map((x) => x.id) };
}

/**
 * Versão alternativa pedida pelo PC (ex.: outro enquadramento para o Mateus escolher). Entra como ajuste "do PC":
 * a prévia nova sai com a legenda explicando e a anterior continua aprovável (previas/versao_final).
 */
async function alternativa(id, { texto, legenda } = {}) {
  await garantirTabelas();
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  if (p.status !== 'previa') throw Object.assign(new Error(`#${id} está ${p.status}; alternativa só depois da prévia`), { status: 409 });
  if (!String(texto || '').trim()) throw Object.assign(new Error('falta o texto'), { status: 400 });
  await db.run(
    `UPDATE patrick_pedidos SET ajustes = ajustes || $2::jsonb, status = 'ajustar', atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
    [id, J([{ de: 'pc', texto: String(texto).slice(0, 2000), legenda: String(legenda || '').slice(0, 300) || null, alternativa: true, em: agoraIso() }])]
  );
  return { ok: true };
}

/**
 * Bruto de outro pedido reaproveitado (o Mateus pede fora do grupo: "usa aquele vídeo do shopping nesta ref").
 * Copia os brutos do pedido `de` (todos, ou só os de `arquivos`, pelo nome) para o pedido `id`, que tem a ref
 * e ainda espera bruto ('coletando' vira 'novo'). Origem 'solto' vira 'juntado'.
 */
async function reusar(id, { de, arquivos } = {}) {
  await garantirTabelas();
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  if (!['coletando', 'novo'].includes(p.status)) throw Object.assign(new Error(`#${id} está ${p.status}; só pedido esperando bruto`), { status: 409 });
  if (!p.ref_url && !(p.midias || []).some((x) => x.papel === 'ref')) throw Object.assign(new Error(`#${id} não tem ref`), { status: 409 });
  const o = await porId(de);
  if (!o) throw Object.assign(new Error(`pedido de origem #${de} não existe`), { status: 404 });
  const nomes = Array.isArray(arquivos) && arquivos.length ? arquivos.map(String) : null;
  const ja = new Set((p.midias || []).map((x) => x.msgId));
  const brutos = (o.midias || []).filter((x) => x.papel === 'bruto' && !ja.has(x.msgId) && (!nomes || nomes.includes(x.fileName)));
  if (!brutos.length) throw Object.assign(new Error(`nenhum bruto do #${de} para copiar`), { status: 400 });
  await db.run(`UPDATE patrick_pedidos SET midias = midias || $2::jsonb, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`, [p.id, J(brutos)]);
  if (p.status === 'coletando') await setStatus(p.id, 'novo');
  // bruto solto reaproveitado sai da fila do 'casar' (senão vira "bruto novo" de outro pedido)
  if (o.status === 'solto') await setStatus(o.id, 'juntado', ', trabalhador = NULL, nota = $3', [`bruto foi para o #${p.id}`]);
  return { ok: true, brutos: brutos.map((x) => x.fileName || x.msgId), status: 'novo' };
}

/**
 * Aprovação que o Mateus deu fora do grupo (no chat com o Claude, ou "aprovado" no grupo sem responder a prévia):
 * o PC marca a versão escolhida e o trabalhador exporta e manda o arquivo como sempre. Só pedido em 'previa'.
 */
async function aprovarPc(id, { versao } = {}) {
  await garantirTabelas();
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  if (p.status !== 'previa') throw Object.assign(new Error(`#${id} está ${p.status}; só prévia`), { status: 409 });
  const v = versao == null ? p.versao : Number(versao);
  if (!Number.isInteger(v) || v < 1 || v > (p.versao || 0)) throw Object.assign(new Error(`versão ${versao} não existe (última: ${p.versao})`), { status: 400 });
  const antiga = v < p.versao ? v : null;
  await setStatus(p.id, 'aprovado', ', versao_final = $3, trabalhador = NULL', [antiga]);
  const cfg = await lerConfig();
  if (cfg.grupo) await falar(cfg, `✅ #${p.id} aprovado${antiga ? ` (versão ${antiga})` : ''}. O arquivo final já sai.`, p.id);
  return { ok: true, versao: v };
}

/** Dois brutos (lance + Patrick) → pedido novo de formato 'lance'. As origens viram 'juntado'. */
async function criarLance(l, pat, status = 'novo', nota = null) {
  const brutos = (p, lado) => (p.midias || []).filter((x) => x.papel === 'bruto').map((x) => ({ ...x, lado }));
  const novo = await db.get(
    `INSERT INTO patrick_pedidos (remetente, status, formato, midias, textos, msg_ids, nota)
     VALUES ($1, $2, 'lance', $3::jsonb, $4::jsonb, $5::jsonb, $6) RETURNING *`,
    [pat.remetente || l.remetente, status, J([...brutos(l, 'lance'), ...brutos(pat, 'patrick')]), J([...(l.textos || []), ...(pat.textos || [])]),
      J([...(l.msg_ids || []), ...(pat.msg_ids || [])]), nota]
  );
  for (const o of [l, pat]) await setStatus(o.id, 'juntado', ', trabalhador = NULL, nota = $3', [`foi para o #${novo.id} (lance)`]);
  return novo;
}

/**
 * O PC forma o par de lance à mão (o casar errou ou não achou). { lance, patrick } = ids dos brutos ('solto' ou 'juntado').
 * Se já tinham ido para um pedido que ainda não foi montado, saem dele (que volta a esperar bruto).
 * fora = true: a montagem é feita fora da fila; o pedido espera o POST /pedidos/:id/pronto.
 */
async function lancePc({ lance, patrick, fora } = {}) {
  await garantirTabelas();
  const inteiro = (x) => (Number.isInteger(Number(x)) ? Number(x) : 0);
  const l = await porId(inteiro(lance));
  const pat = await porId(inteiro(patrick));
  if (!l || !pat || l.id === pat.id) throw Object.assign(new Error('preciso dos ids do lance e do vídeo do Patrick'), { status: 400 });
  for (const o of [l, pat]) {
    if (!['solto', 'juntado'].includes(o.status)) throw Object.assign(new Error(`#${o.id} está ${o.status}; só bruto solto ou juntado`), { status: 409 });
    if (!(o.midias || []).some((x) => x.papel === 'bruto')) throw Object.assign(new Error(`#${o.id} não tem bruto`), { status: 400 });
  }
  const ids = [...(l.msg_ids || []), ...(pat.msg_ids || [])];
  const donos = await db.all(
    `SELECT * FROM patrick_pedidos WHERE msg_ids ?| $1::text[] AND id <> ALL($2::int[]) AND status NOT IN ('juntado', 'cancelado') ORDER BY id`,
    [ids, [l.id, pat.id]]
  );
  const preso = donos.find((d) => d.versao > 0 || !['novo', 'coletando'].includes(d.status));
  if (preso) throw Object.assign(new Error(`os brutos já estão no #${preso.id} (${preso.status})`), { status: 409 });
  for (const d of donos) {
    const midias = (d.midias || []).filter((x) => !ids.includes(x.msgId));
    const doBruto = new Set([...(l.textos || []), ...(pat.textos || [])].map((t) => J(t)));
    await db.run(
      `UPDATE patrick_pedidos SET midias = $2::jsonb, msg_ids = $3::jsonb, textos = $4::jsonb, status = $5 WHERE id = $1`,
      [d.id, J(midias), J((d.msg_ids || []).filter((x) => !ids.includes(x))), J((d.textos || []).filter((t) => !doBruto.has(J(t)))),
        midias.some((x) => x.papel === 'bruto') ? d.status : 'coletando']
    );
  }
  const novo = await criarLance(l, pat, fora ? 'coletando' : 'novo', fora ? 'montagem feita fora da fila' : null);
  return { id: novo.id, status: novo.status, saiu_de: donos.map((d) => d.id) };
}

/** Montagem feita fora da fila está na pasta do pedido: o PC pega na hora e manda a prévia. */
async function pronto(id) {
  await garantirTabelas();
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  if (!['coletando', 'novo'].includes(p.status) || !(p.midias || []).some((x) => x.papel === 'bruto')) {
    throw Object.assign(new Error(`#${id} está ${p.status}; só pedido com bruto e ainda sem prévia`), { status: 409 });
  }
  await db.run(`UPDATE patrick_pedidos SET status = 'novo', nota = NULL, atualizado_em = CURRENT_TIMESTAMP - interval '1 hour' WHERE id = $1`, [p.id]);
  return { ok: true };
}

/** Encerra um pedido sem falar nada no grupo (ex.: o Mateus fez à mão). Se estava montando, o PC recebe 409 no sinal e para. */
async function cancelarPc(id, { motivo } = {}) {
  await garantirTabelas();
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  if (['entregue', 'exportando', 'juntado', 'casando'].includes(p.status)) throw Object.assign(new Error(`#${id} está ${p.status}; não dá para cancelar`), { status: 409 });
  await setStatus(p.id, 'cancelado', ', trabalhador = NULL, nota = $3', [String(motivo || 'cancelado pelo PC').slice(0, 300)]);
  return { ok: true, era: p.status };
}

/** A montagem viu que um bruto do pedido é de OUTRO vídeo: ele volta a ficar solto (tentado de novo com ref nova) e o grupo é perguntado. */
async function soltarBruto(id, deviceId, { arquivos, motivo } = {}) {
  const p = await doTrabalhador(id, deviceId, ['montando']);
  const nomes = (Array.isArray(arquivos) ? arquivos : []).map(String);
  const brutos = (p.midias || []).filter((x) => x.papel === 'bruto');
  const sai = brutos.filter((x) => nomes.includes(x.fileName));
  if (!sai.length) throw Object.assign(new Error('nenhum bruto com esse nome'), { status: 400 });
  if (sai.length === brutos.length) throw Object.assign(new Error('o pedido não pode ficar sem bruto'), { status: 409 });
  const ids = sai.map((x) => x.msgId);
  await db.run(`UPDATE patrick_pedidos SET midias = $2::jsonb, msg_ids = $3::jsonb WHERE id = $1`, [
    p.id, J((p.midias || []).filter((x) => !ids.includes(x.msgId))), J((p.msg_ids || []).filter((x) => !ids.includes(x)))
  ]);
  const nota = `não é do #${p.id}${motivo ? `: ${motivo}` : ''}`.slice(0, 300);
  const perguntar = [];
  for (const m of sai) {
    let o = await db.get(`SELECT * FROM patrick_pedidos WHERE status = 'juntado' AND msg_ids ? $1 ORDER BY id LIMIT 1`, [m.msgId]);
    if (!o) o = await db.get(`INSERT INTO patrick_pedidos (remetente, status, midias, msg_ids) VALUES ($1, 'solto', $2::jsonb, $3::jsonb) RETURNING *`, [m.de || p.remetente, J([m]), J([m.msgId])]);
    await setStatus(o.id, 'solto', ', trabalhador = NULL, casar_tentado_em = CURRENT_TIMESTAMP, nota = $3', [nota]);
    if (await marcarAviso(o.id, 'semref')) perguntar.push(m.fileName);
  }
  if (perguntar.length) await falar(nosBrutos(await lerConfig()), `❓ ${perguntar.join(', ')} não é do #${p.id}, e não achei a ref. Responde o bruto com o link da ref.`);
  return { soltos: sai.map((x) => x.fileName) };
}

async function doTrabalhador(id, deviceId, statuses) {
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  if (p.trabalhador !== String(deviceId) || !statuses.includes(p.status)) {
    throw Object.assign(new Error(`pedido #${id} não está com este PC (status ${p.status})`), { status: 409 });
  }
  return p;
}

async function sinal(id, deviceId, { nota, sessao } = {}) {
  const p = await doTrabalhador(id, deviceId, ['montando', 'exportando', 'casando']);
  if (p.status === 'casando') {
    await db.run(`UPDATE patrick_pedidos SET heartbeat_em = CURRENT_TIMESTAMP WHERE status = 'casando' AND trabalhador = $1`, [String(deviceId)]);
    return;
  }
  await db.run(
    `UPDATE patrick_pedidos SET heartbeat_em = CURRENT_TIMESTAMP, nota = COALESCE($2, nota), sessao = COALESCE($3, sessao)
     WHERE id = $1`,
    [Number(id), nota ? String(nota).slice(0, 500) : null, sessao ? String(sessao).slice(0, 100) : null]
  );
}

/** Nome curto e resumo do vídeo, para o assistente saber do que cada um trata. Não mexe no andamento do pedido. */
async function dados(id, { nome, resumo } = {}) {
  await garantirTabelas();
  const t = (x, n) => (x == null ? null : String(x).replace(/^\uFEFF/, '').replace(/\s+/g, ' ').trim().slice(0, n) || null);
  const r = await db.get(`UPDATE patrick_pedidos SET nome = COALESCE($2, nome), resumo = COALESCE($3, resumo) WHERE id = $1 RETURNING id`, [Number(id), t(nome, 60), t(resumo, 600)]);
  if (!r) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  return { ok: true };
}

async function erro(id, deviceId, nota) {
  const p = await doTrabalhador(id, deviceId, ['montando', 'exportando']);
  const cfg = await lerConfig();
  const n = String(nota || 'erro sem detalhe').slice(0, 300);
  await db.run(`UPDATE patrick_pedidos SET status = 'erro', nota = $2, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`, [p.id, n]);
  await falar(cfg, `⚠️ #${p.id}: não consegui ${p.status === 'exportando' ? 'mandar o final' : 'montar'} (${n}). Responde esta mensagem com *tenta de novo* ou com o ajuste.`, p.id);
}

async function previa(id, deviceId, buf, fileName, headline) {
  const p = await doTrabalhador(id, deviceId, ['montando']);
  const cfg = await lerConfig();
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const versao = (p.versao || 0) + 1;
  const pendente = (p.ajustes || []).length > (p.ajustes_vistos || 0);
  const alt = (p.ajustes || []).slice(p.ajustes_base || 0, p.ajustes_vistos || 0).find((a) => a.alternativa);
  const hl = p.formato === 'lance' ? String(headline || '').replace(/[*\s]+/g, ' ').trim().slice(0, 200) : '';
  const ver = versao > 1 ? ` (versão ${versao}${alt ? ', alternativa' : ''})` : '';
  const legenda =
    (alt
      ? `🎬 Prévia #${p.id}${ver}: ${alt.legenda || alt.texto}\n✅ na que preferir (a anterior continua valendo) · responde com o ajuste`
      : hl
        ? `🎬 Prévia #${p.id}${ver} · Headline: *${hl}*. Vale ou quer outra? ✅ aprova · responde com a headline nova`
        : `🎬 Prévia #${p.id}${ver} · ✅ aprova · responde com o ajuste`) +
    (pendente ? '\nJá tem ajuste anotado depois desta montagem: refaço em seguida.' : '');
  const r = await evo.sendWhatsAppMedia(daRevisao(cfg), buf.toString('base64'), {
    mediatype: 'video',
    mime: 'video/mp4',
    fileName: fileName || `previa ${p.id}.mp4`,
    caption: legenda
  });
  const msgId = r?.key?.id ? String(r.key.id) : null;
  await db.run(
    `UPDATE patrick_pedidos SET status = $2, versao = $3, previa_msg_id = COALESCE($4, previa_msg_id),
       previas = CASE WHEN $4::text IS NULL THEN previas ELSE previas || jsonb_build_object($4::text, $3::int) END,
       versao_final = NULL, nota = NULL, avisos = avisos - 'aprovacao', atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
    [p.id, pendente ? 'ajustar' : 'previa', versao, msgId]
  );
  await anotarMsg(p.id, msgId);
  return { status: pendente ? 'ajustar' : 'previa', versao };
}

/** ✅ na mensagem da ref quando o final sai: no grupo de refs e brutos, o que está sem ✅ é o que falta. */
async function carimbarRef(p) {
  if (!p.ref_url) return;
  for (const id of (p.msg_ids || []).slice(0, 8)) {
    const g = await buscarMsg(id);
    if (!g || (g.key?.fromMe && p.avisos?.ref_msg !== id) || !linksDe(textoDe(desembrulha(g.message))).some((l) => chaveRef(l) === chaveRef(p.ref_url))) continue;
    await reagir(g.key, EMOJI.aprovado);
    return;
  }
}

/** Nome do arquivo final vindo do PC ("23-12 Natal.mp4"), sem nada que o WhatsApp ou o Windows estranhem. */
const nomeFinal = (nome, id) => {
  const n = String(nome || '').replace(/\.mp4$/i, '').replace(/[^\p{L}\p{N} _-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return `${n || `${id} ptk`}.mp4`;
};

async function final(id, deviceId, buf, nome) {
  const p = await doTrabalhador(id, deviceId, ['exportando']);
  const cfg = await lerConfig();
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  // Pedido dele (15/12/2026): só o arquivo, sem nada escrito.
  const r = await evo.sendWhatsAppMedia(cfg.prontos || cfg.grupo, buf.toString('base64'), {
    mediatype: 'document',
    mime: 'video/mp4',
    fileName: nomeFinal(nome, p.id),
    caption: ''
  });
  await setStatus(p.id, 'entregue', ', nota = NULL, entregue_em = CURRENT_TIMESTAMP');
  await anotarMsg(p.id, r?.key?.id ? String(r.key.id) : null);
  if (cfg.prontos) await carimbarRef(p);
  return { status: 'entregue' };
}

/**
 * Resultado do 'casar': [{ solto, pedido | null, motivo }]. Junta os que deram certo, devolve o resto pra 'solto'
 * (nova tentativa só quando chegar ref ou bruto novo) e manda UMA mensagem no grupo com o resumo.
 * lances: [{ lance, patrick }] (ids dos soltos) = pares sem ref, cada um vira um pedido de formato 'lance'.
 */
async function casar(deviceId, resultados, erroMsg, lances) {
  const soltos = await db.all(`SELECT * FROM patrick_pedidos WHERE status = 'casando' AND trabalhador = $1 ORDER BY id`, [String(deviceId)]);
  if (!soltos.length) throw Object.assign(new Error('nenhum bruto com este PC'), { status: 409 });
  const cfg = await lerConfig();
  let juntados = 0;
  let repetidos = 0;
  const achados = [];
  const perguntar = [];
  const ligar = async (s) => {
    const bs = (s.midias || []).filter((x) => x.papel === 'bruto');
    if (!bs.length || !bs.every((x) => x.participante)) return false;
    for (const b of bs) await reagir({ remoteJid: b.grupo || cfg.grupo, id: b.msgId, participant: b.participante }, EMOJI.ligado);
    return true;
  };
  const feitos = [];
  const usados = new Set();
  for (const x of Array.isArray(lances) ? lances : []) {
    const [l, pat] = [x?.lance, x?.patrick].map((id) => soltos.find((s) => s.id === Number(id) && !usados.has(s.id) && !temRefP(s)));
    if (!l || !pat || l.id === pat.id) continue;
    const novo = await criarLance(l, pat);
    for (const s of [l, pat]) {
      usados.add(s.id);
      juntados++;
      await ligar(s);
    }
    feitos.push({ id: novo.id, lance: l.id, patrick: pat.id, criado_em: novo.criado_em });
  }
  for (const s of soltos) {
    if (usados.has(s.id)) continue;
    if (temRefP(s)) {
      // responderam o bruto com o link enquanto o PC olhava
      await db.run(`UPDATE patrick_pedidos SET status = 'novo', trabalhador = NULL, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`, [s.id]);
      continue;
    }
    const r = (Array.isArray(resultados) ? resultados : []).find((x) => Number(x?.solto) === s.id);
    // o PC comparou duração e quadros: é um bruto que já chegou (comprimido ou com outro nome)
    if (r?.repetido) {
      await setStatus(s.id, 'cancelado', ', trabalhador = NULL, nota = $3', [`repetido do ${String(r.repetido).slice(0, 60)}`]);
      for (const b of (s.midias || []).filter((x) => x.papel === 'bruto' && x.participante)) {
        await reagir({ remoteJid: b.grupo || cfg.grupo, id: b.msgId, participant: b.participante }, EMOJI.repetido);
      }
      repetidos++;
      continue;
    }
    const alvo = r?.pedido ? await porId(r.pedido) : null;
    if (alvo && temRefP(alvo) && !['cancelado', 'juntado', 'solto', 'casando'].includes(alvo.status)) {
      const fim = await juntar(s, alvo);
      juntados++;
      if (!(await ligar(s))) achados.push(`• ${nomeBruto(s)} → #${alvo.id}${fim === 'ajuste' ? ' (bruto novo: refaço a prévia)' : ''}`);
    } else {
      await db.run(
        `UPDATE patrick_pedidos SET status = 'solto', trabalhador = NULL, casar_tentado_em = CURRENT_TIMESTAMP, nota = $2 WHERE id = $1`,
        [s.id, String(r?.motivo || erroMsg || 'não achei a ref').slice(0, 300)]
      );
      const soFoto = (s.midias || []).every((x) => x.tipo === 'image'); // foto solta pode ser só conversa: não pergunta
      if (!soFoto && (await marcarAviso(s.id, 'semref'))) perguntar.push(nomeBruto(s));
    }
  }
  const partes = [];
  if (achados.length) partes.push(`🔗 Achei a ref:\n${achados.join('\n')}`);
  if (perguntar.length) {
    partes.push(
      erroMsg
        ? `⚠️ Não consegui ver de qual ref é: ${perguntar.join(', ')} (${String(erroMsg).slice(0, 120)}). Responde o bruto com o link da ref.`
        : `❓ Não achei a ref de: ${perguntar.join(', ')}. Responde o bruto com o link da ref.`
    );
  }
  if (partes.length) await falar(nosBrutos(cfg), partes.join('\n\n'));
  return { juntados, sem_ref: soltos.length - juntados - repetidos, ...(repetidos ? { repetidos } : {}), lances: feitos };
}

/** Reserva: baixa a mídia pela Evolution (base64 inteiro na memória, então só até 60 MB). */
const MIDIA_MAX = 60 * 1024 * 1024;
async function midiaPelaEvolution(id, n) {
  const p = await porId(id);
  const m = p?.midias?.[Number(n)];
  if (!m) throw Object.assign(new Error('mídia não existe'), { status: 404 });
  if (m.bytes && m.bytes > MIDIA_MAX) {
    throw Object.assign(new Error('arquivo grande demais pra passar pelo servidor; o PC baixa direto'), { status: 413 });
  }
  const cfg = await lerConfig();
  const chave = { document: 'documentMessage', image: 'imageMessage' }[m.via || m.tipo] || 'videoMessage';
  const base = String(process.env.EVOLUTION_URL || '').replace(/\/+$/, '');
  const res = await fetch(`${base}/chat/getBase64FromMediaMessage/${process.env.EVOLUTION_INSTANCE}`, {
    method: 'POST',
    headers: { apikey: process.env.EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
    body: J({ message: { key: { id: m.msgId, remoteJid: m.grupo || cfg.grupo, fromMe: false }, message: { [chave]: m.meta } }, convertToMp4: false }),
    signal: AbortSignal.timeout(180000)
  });
  const j = await res.json().catch(() => ({}));
  const b64 = j?.base64 || j?.data?.base64;
  if (!res.ok || !b64) throw Object.assign(new Error(j?.message || `Evolution ${res.status}`), { status: 502 });
  return { buf: Buffer.from(String(b64).replace(/^data:[^;]+;base64,/, ''), 'base64'), mime: m.mime, fileName: m.fileName };
}

async function listar(limite = 20) {
  await garantirTabelas();
  const rows = await db.all(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT $1`, [Math.min(Number(limite) || 20, 100)]);
  return rows.map((p) => ({
    id: p.id,
    status: p.status,
    arquivo: p.status === 'solto' || p.status === 'juntado' ? nomeBruto(p) : undefined,
    remetente: p.remetente,
    ref_url: p.ref_url,
    formato: p.formato || undefined,
    brutos: (p.midias || []).filter((x) => x.papel === 'bruto').length,
    ajustes: (p.ajustes || []).length,
    versao: p.versao,
    nota: p.nota,
    criado_em: p.criado_em,
    atualizado_em: p.atualizado_em
  }));
}

// ---------------------------------------------------------------- grupo: montar, achar e avisar (feito pelo PC, com ok do Mateus)

async function evoCall(caminho, { method = 'GET', body } = {}) {
  if (!evo.evolutionReady()) throw Object.assign(new Error('WhatsApp fora do ar'), { status: 503 });
  const base = String(process.env.EVOLUTION_URL || '').replace(/\/+$/, '');
  const res = await fetch(`${base}${caminho}`, {
    method,
    headers: { apikey: process.env.EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
    body: body ? J(body) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j?.response?.message?.[0] || j?.message || `Evolution ${res.status}`), { status: 502 });
  return j;
}

async function grupos(filtro) {
  const inst = process.env.EVOLUTION_INSTANCE;
  const j = await evoCall(`/group/fetchAllGroups/${inst}?getParticipants=true`);
  const f = String(filtro || '').toLowerCase();
  return (Array.isArray(j) ? j : [])
    .filter((g) => !f || String(g.subject || '').toLowerCase().includes(f))
    .map((g) => ({
      id: g.id,
      assunto: g.subject,
      membros: (g.participants || []).map((x) => ({
        id: x.id,
        numero: x.phoneNumber || x.jid || null,
        admin: x.admin || null
      }))
    }));
}

/**
 * Liga o grupo sem ninguém digitar número: Mateus = 1º de WHATSAPP_ALLOWED_PHONES, o Jarvis é o dono da instância,
 * Patrick = a única pessoa que sobra (nenhuma = grupo de teste). Guarda o id do WhatsApp (…@lid) e o número de cada um.
 */
async function configAuto(grupo) {
  const g = String(grupo || '').trim();
  if (!/@g\.us$/i.test(g)) throw Object.assign(new Error('grupo precisa terminar em @g.us'), { status: 400 });
  const inst = process.env.EVOLUTION_INSTANCE;
  const info = await evoCall(`/group/findGroupInfos/${inst}?groupJid=${encodeURIComponent(g)}`);
  const insts = await evoCall(`/instance/fetchInstances?instanceName=${encodeURIComponent(inst)}`);
  const dono = normId((Array.isArray(insts) ? insts[0] : insts)?.ownerJid);
  const mateusNum = evo.phonesAllowed()[0];
  if (!mateusNum) throw Object.assign(new Error('WHATSAPP_ALLOWED_PHONES vazio'), { status: 503 });
  const mateus = [];
  const patrick = [];
  let outros = 0;
  for (const x of info?.participants || []) {
    const ids = listaIds([x.id, x.phoneNumber, x.jid, x.lid].filter(Boolean));
    if (dono && casa(ids, [dono])) continue;
    if (casa(ids, [mateusNum])) mateus.push(...ids);
    else {
      patrick.push(...ids);
      outros++;
    }
  }
  if (!mateus.length) throw Object.assign(new Error('o número do Mateus não está no grupo'), { status: 409 });
  // 0 = grupo de teste só com o Mateus (ele faz os dois papéis); rodar de novo quando o Patrick entrar
  if (outros > 1) throw Object.assign(new Error(`o grupo tem ${outros} pessoas além do Mateus e do Jarvis; precisa ser só o Patrick`), { status: 409 });
  return salvarConfig({ grupo: g, mateus, patrick });
}

async function avisarGrupo(texto) {
  const cfg = await lerConfig(true);
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const id = await falar(cfg, String(texto || '').slice(0, 3000));
  if (!id) throw Object.assign(new Error('falha ao mandar no grupo'), { status: 502 });
  return { ok: true, msgId: id };
}

/** Refs mineradas que o Mateus aprovou: cada link vai sozinho no grupo de refs e já fica esperando o bruto. Ref que já tem pedido não repete. */
async function mandarRefs(urls) {
  await garantirTabelas();
  const cfg = await lerConfig(true);
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const links = [...new Set((Array.isArray(urls) ? urls : []).map((u) => linksDe(u)[0]).filter(Boolean).map((u) => `${chaveRef(u)}/`))].slice(0, 20);
  if (!links.length) throw Object.assign(new Error('sem link'), { status: 400 });
  const vivas = await db.all(`SELECT id, ref_url FROM patrick_pedidos WHERE ${VIVOS} AND ref_url IS NOT NULL ORDER BY id DESC`);
  const refs = [];
  for (const url of links) {
    const igual = vivas.find((x) => chaveRef(x.ref_url) === chaveRef(url));
    if (igual) {
      refs.push({ url, id: igual.id, repetida: true });
      continue;
    }
    const msgId = await falar(nosBrutos(cfg), url);
    if (!msgId) {
      refs.push({ url, erro: 'não saiu no grupo' });
      continue;
    }
    const p = await criar('mateus');
    await db.run(`UPDATE patrick_pedidos SET ref_url = $2, msg_ids = $3::jsonb, avisos = avisos || $4::jsonb WHERE id = $1`, [p.id, url, J([msgId]), J({ ref_msg: msgId })]);
    console.log(`[patrick] #${p.id} ref minerada no grupo`);
    refs.push({ url, id: p.id });
  }
  return { refs };
}

async function descricaoGrupo(texto) {
  const cfg = await lerConfig(true);
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const inst = process.env.EVOLUTION_INSTANCE;
  await evoCall(`/group/updateGroupDescription/${inst}?groupJid=${encodeURIComponent(cfg.grupo)}`, {
    method: 'POST',
    body: { description: String(texto || '').slice(0, 2000) }
  });
  return { ok: true };
}

async function criarGrupo(assunto, participantes) {
  const inst = process.env.EVOLUTION_INSTANCE;
  const nums = listaIds(participantes).filter((x) => !x.endsWith('@lid'));
  if (!nums.length) throw Object.assign(new Error('sem participantes'), { status: 400 });
  const j = await evoCall(`/group/create/${inst}`, { method: 'POST', body: { subject: String(assunto || 'Vídeos do Patrick').slice(0, 100), participants: nums } });
  return { id: j?.id || j?.groupJid || null, assunto: j?.subject || assunto };
}

const NOMES_GRUPOS = { grupo: 'Patrick 1 · Refs e brutos', revisao: 'Patrick 2 · Revisão', prontos: 'Patrick 3 · Prontos' };

/**
 * Separa o processo em três grupos: cria revisão e prontos só com o Mateus, liga na config e renomeia o principal.
 * Pode rodar de novo: o que já existe não é recriado.
 */
async function separarGrupos() {
  const cfg = await lerConfig(true);
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const mateus = evo.phonesAllowed()[0];
  if (!mateus) throw Object.assign(new Error('WHATSAPP_ALLOWED_PHONES vazio'), { status: 503 });
  const inst = process.env.EVOLUTION_INSTANCE;
  const criados = [];
  for (const k of ['revisao', 'prontos']) {
    if (cfg[k]) continue;
    const { id } = await criarGrupo(NOMES_GRUPOS[k], [mateus]);
    if (!jidGrupo(id)) throw Object.assign(new Error(`o WhatsApp não devolveu o id do grupo ${NOMES_GRUPOS[k]}`), { status: 502 });
    await salvarConfig({ [k]: id });
    criados.push(NOMES_GRUPOS[k]);
  }
  let renomeado = true;
  try {
    await evoCall(`/group/updateGroupSubject/${inst}?groupJid=${encodeURIComponent(cfg.grupo)}`, { method: 'POST', body: { subject: NOMES_GRUPOS.grupo } });
  } catch (e) {
    renomeado = false;
    console.error('[patrick] renomear grupo:', e.message);
  }
  return { criados, renomeado };
}

module.exports = {
  separarGrupos,
  onWebhook,
  lerConfig,
  salvarConfig,
  configAuto,
  desconhecidos: () => [...desconhecidos],
  proximo,
  liberar,
  alternativa,
  reusar,
  aprovarPc,
  lancePc,
  pronto,
  cancelarPc,
  soltarBruto,
  reprocessar,
  mandarRefs,
  _setTranscrever: (f) => {
    transcrever = f;
  },
  sinal,
  dados,
  _setEntender: (f) => {
    entender = f;
  },
  erro,
  previa,
  final,
  casar,
  midiaPelaEvolution,
  listar,
  grupos,
  avisarGrupo,
  descricaoGrupo,
  criarGrupo,
  garantirTabelas,
  // puros (testes)
  _puro: { lerMensagem, itensDoWebhook, desembrulha, midiaDe, linksDe, candidatosRemetente, casa, normId, aprova, CANCELA, pedeOriginal, nomeFinal, perguntaFalta, textoFalta },
  _reset: () => {
    tabelasOk = false;
    cfgCache = null;
    cadeia = Promise.resolve();
  }
};
