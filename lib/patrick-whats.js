/**
 * Pedidos de vídeo do Patrick pelo grupo do WhatsApp (15/12/2026).
 *
 * O Mateus e o Patrick mandam num grupo (com o número do Jarvis) o link da referência e o bruto do Patrick.
 * O PC do Mateus pega o pedido (routes/patrick.js, token de aparelho), monta e devolve a prévia no grupo.
 * O Mateus reage à prévia com ✅ ou responde "aprovado" (o PC manda o arquivo final), ou responde com o ajuste (o PC refaz).
 * Tirar o ✅ antes de a exportação começar desfaz a aprovação. Vale sempre a última ordem: ✅ numa prévia com ajuste na fila
 * manda aquela versão e larga o ajuste; ajuste depois do ✅ refaz.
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
// Sem responder prévia nenhuma: só a frase inteira ("aprovado o do Natal" precisa saber qual é; 👍 solto é conversa)
const APROVA_SO = /^\s*(?:(?:ok|blz|beleza|boa|top|show|perfeito|isso|mano)[\s,.!]+)*(?:✅|aprovad[oa]s?|aprovo|aprova|pode mandar|manda (?:o )?final|t[aá] aprovad[oa])(?:[\s,.!]+(?:esse|este|a[ií]|mano|v[ií]deo|final|valeu|vlw|top|show|perfeito|ficou|muito|bom|massa|brabo))*[\s.,!✅👍🔥]*$/iu;
const MAS = /\b(mas|s[oó]|tira|muda|troca|ajusta|corrige|menos|mais|coloca|p[oõ]e)\b/i; // "aprovado, mas tira o emoji" é ajuste
const CHECK = /^(✅|☑|✔)\uFE0F?$/u; // reação do Mateus na prévia = aprovado
const XIS = /^(❌|✖|❎)\uFE0F?$/u; // reação do Mateus na prévia, na ref ou no bruto = descartar (23/12/2026)
// "descarta" sozinho ou "descarta esse vídeo" (Mateus, 23/12/2026); "descarta esse take" e "cancela esse último ajuste" quem lê é a IA
const CANCELA = /^\s*(?:pode )?(?:cancela|cancelar|cancelad[oa]|descarta|descartar|descartad[oa])(?: (?:esse|este|essa|esta|isso|o|a))?(?: (?:v[ií]deo|ref|refer[eê]ncia|pedido))?(?:,? (?:a[ií]|mano|pfv|por favor))*[\s!.,]*$/iu;
// resposta ao aviso de erro: faz de novo o que falhou, sem virar ajuste
const TENTA = /^\s*(?:pode )?(?:(?:tenta|tente|tentar|faz|fazer|refaz|refazer|manda|roda|rodar)(?: isso| esse| a[ií])?(?: (?:de novo|dnv|novamente|outra vez|mais uma vez))|refaz|tenta|de novo|dnv)(?:,? (?:a[ií]|mano|pfv|por favor))*[\s!.,]*$/iu;
// resposta num vídeo descartado: quer ele de volta
const VOLTA = /^\s*(?:pode )?(?:volta|voltar|traz de volta|sim|quero|refaz|refazer|reabre)(?: (?:com )?(?:esse|ele|isso))?(?:,? (?:a[ií]|mano|pfv|por favor))*[\s!.,]*$/iu;
// sem responder nada, só a palavra inteira reabre o último descartado ("sim", "quero" e "refaz" soltos são sobre outra coisa)
const VOLTA_SO = /^\s*(?:pode )?(?:volta|voltar|traz de volta|reabre)(?: (?:com )?(?:esse|ele|isso|o v[ií]deo))?(?:,? (?:a[ií]|mano|pfv|por favor))*[\s!.,]*$/iu;
// "pode mandar com outra música" e "pode mandar a prévia" não aprovam
const aprova = (t) => APROVA.test(t) && !MAS.test(t) && !MEXE.test(t) && !/pr[eé]via/iu.test(t);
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
const ENVIAR = /(?:^|[^\p{L}])(mand[ae]|mandar|envi[ae]|enviar|passa)(?!\p{L})/iu;
const dizManda = (t) => ENVIAR.test(String(t || '')) && !/(?:^|[^\p{L}])respond/iu.test(t);
/** { bruto, ref, enviar } que a frase pede, ou null se não é um pedido desses. */
const pedeOriginal = (t) => {
  const x = String(t || '').replace(/p[oõ]e (um |o )?pont(o|inho)/giu, ' '); // "põe um pontinho no bruto" = responder a mensagem
  if (MEXE.test(x)) return null;
  const q = { bruto: PEDE_BRUTO.test(x), ref: PEDE_REF.test(x), enviar: dizManda(x) };
  return q.bruto || q.ref ? q : null;
};
// "manda a ref do Natal", respondendo outro vídeo: o assunto é outro, e quem acha é a IA
const OUTRO_ASSUNTO = /(?:refs?|refer[eê]ncias?|brutos?)\s+(?:d[oa]s?|de)\s+(?!(?:v[ií]deo|patrick|cara|mano|ref|bruto|esse|este)(?!\p{L}))/iu;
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
  // Mensagens do grupo já lidas: a mesma não vale duas vezes, e o recuperar() acha as que não chegaram (servidor reiniciando)
  await db.run(`
    CREATE TABLE IF NOT EXISTS patrick_lidas (
      id TEXT PRIMARY KEY,
      em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      feita BOOLEAN NOT NULL DEFAULT false,
      vezes INTEGER NOT NULL DEFAULT 1
    )
  `);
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
  const t = String(
    msg.conversation ||
      msg.extendedTextMessage?.text ||
      msg.documentMessage?.caption ||
      msg.videoMessage?.caption ||
      msg.imageMessage?.caption ||
      ''
  ).trim();
  // o WhatsApp do computador põe o nome do arquivo como legenda: não é recado dele
  return t && msg.documentMessage && [msg.documentMessage.fileName, msg.documentMessage.title].some((n) => String(n || '').trim() === t) ? '' : t;
}

/** Contexto da resposta. O WhatsApp às vezes põe um contextInfo sem a citação na mensagem e a citação no item. */
const contextoDe = (msg, item) =>
  [msg.extendedTextMessage, msg.documentMessage, msg.videoMessage, msg.imageMessage, msg.audioMessage, item].map((x) => x?.contextInfo).find((c) => c?.stanzaId) || null;

function citadoDe(msg, item) {
  const ctx = contextoDe(msg, item);
  return ctx ? String(ctx.stanzaId) : null;
}

/** O que está escrito na mensagem que ele respondeu: a IA precisa ver, e serve para achar o vídeo quando o id não está no banco. */
function citacaoDe(msg, item) {
  const ctx = contextoDe(msg, item);
  if (!ctx) return null;
  const q = desembrulha(ctx.quotedMessage);
  const tipo = q.documentMessage ? 'arquivo' : q.videoMessage ? 'vídeo' : q.imageMessage ? 'foto' : q.audioMessage ? 'áudio' : 'texto';
  return { tipo, texto: (textoDe(q) || String(q.documentMessage?.fileName || '')).slice(0, 600) };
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

/** Print, foto ou música que vem com recado ou respondendo um vídeo: vai junto do ajuste, para o PC olhar (ou usar). */
function anexoDe(msg) {
  const foto = imagemDe(msg);
  if (foto) return { papel: 'print', ...foto };
  const doc = /^audio\//i.test(String(msg.documentMessage?.mimetype || '')) ? msg.documentMessage : null;
  const m = doc || (msg.audioMessage?.ptt === false ? msg.audioMessage : null); // ptt = gravado na hora; sem ele é música
  if (!m) return null;
  const meta = {};
  for (const c of CAMPOS_MIDIA) if (m[c] != null) meta[c] = m[c];
  return { papel: 'musica', tipo: 'audio', via: doc ? 'document' : 'audio', mime: String(m.mimetype || 'audio/mpeg'), fileName: String(m.fileName || '') || null, bytes: numero(m.fileLength), meta };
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
    return alvo ? { grupo, quem, candidatos: cands, msgId: String(k.id || ''), em: em ? em * 1000 : null, reacao: { alvo, emoji: String(msg.reactionMessage.text || '').trim() } } : null;
  }
  const texto = textoDe(msg);
  const citado = citadoDe(msg, item);
  // foto sozinha pode ser o Patrick reagindo a um lance; na revisão e nos prontos, é print
  const midia = midiaDe(msg) || (!texto && !citado && grupo === cfg.grupo ? imagemDe(msg) : null);
  const anexo = midia ? null : anexoDe(msg);
  const audio = !texto && !midia && !anexo && msg.audioMessage ? { mime: String(msg.audioMessage.mimetype || 'audio/ogg'), meta: msg.audioMessage } : null;
  if (!texto && !midia && !audio && !anexo) return null;
  return {
    grupo,
    audio,
    quem,
    candidatos: cands,
    msgId: String(k.id || ''),
    em: numero(item.messageTimestamp) ? numero(item.messageTimestamp) * 1000 : null,
    chave: { remoteJid: k.remoteJid, id: k.id, participant: k.participant || null },
    texto,
    links: linksDe(texto),
    midia,
    anexo,
    citado,
    citacao: citacaoDe(msg, item)
  };
}

// ---------------------------------------------------------------- banco

const J = (x) => JSON.stringify(x);
const agoraIso = () => new Date().toISOString();
/** Hora em que ele mandou (a voz e a mensagem atrasada são tratadas depois). */
const quando = (m) => m?.em || Date.now();
const horaDe = (m) => new Date(quando(m)).toISOString();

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

/** O print ou a música que veio com o recado entra nas mídias do pedido; o PC baixa pelo msgId. */
const midiaDoAnexo = (m) => ({
  msgId: m.msgId, papel: m.anexo.papel, tipo: m.anexo.tipo, ...(m.anexo.via ? { via: m.anexo.via } : {}), mime: m.anexo.mime, fileName: m.anexo.fileName,
  bytes: m.anexo.bytes, de: m.quem, grupo: m.grupo, participante: m.chave?.participant || null, em: agoraIso(), meta: m.anexo.meta
});

async function addTexto(id, quem, texto, msgId, m = null) {
  if (!texto) return;
  await db.run(
    `UPDATE patrick_pedidos SET textos = textos || $2::jsonb, midias = midias || $3::jsonb, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
    [id, J([{ de: quem, texto: texto.slice(0, 2000), em: horaDe(m), ...(m?.deAudio ? { audio: true } : {}), ...(m?.anexo ? { anexo: m.msgId } : {}), ...(msgId ? { msg: msgId } : {}) }]), J(m?.anexo ? [midiaDoAnexo(m)] : [])]
  );
  await anotarMsg(id, msgId);
}

/**
 * m = a mensagem do ajuste: guarda se veio por voz, com print, e se ele respondia uma versão antiga, o bruto ou a ref
 * (sem isso o PC lia "segundo 5" sem saber de qual vídeo).
 */
async function addAjuste(id, quem, texto, msgId, m = null, soGuarda = false) {
  const p = m ? await porId(id) : null;
  if (msgId && (p?.ajustes || []).some((a) => a.msg === msgId)) return;
  const vendo = Number(m?.citado && p?.previas?.[m.citado]) || null;
  const midia = m?.citado ? (p?.midias || []).find((x) => x.msgId === m.citado) : null;
  const sobre = midia ? `${midia.papel === 'ref' ? 'a ref' : `o bruto ${midia.fileName || ''}`.trim()}` : m?.citacao && linksDe(m.citacao.texto).some((l) => chaveRef(l) === chaveRef(p?.ref_url)) ? 'a ref' : null;
  const extra = {
    ...(msgId ? { msg: msgId } : {}),
    ...(m?.deAudio ? { audio: true } : {}),
    ...(m?.anexo ? { anexo: m.msgId } : {}),
    ...(vendo && vendo < (p.versao || 0) + (p.status === 'montando' ? 1 : 0) ? { vendo } : {}), // montando: quando o PC ler este ajuste, já haverá outra versão
    ...(sobre ? { sobre } : {})
  };
  await db.run(
    `UPDATE patrick_pedidos SET ajustes = ajustes || $2::jsonb, midias = midias || $3::jsonb, atualizado_em = CURRENT_TIMESTAMP,
       status = CASE WHEN $4::boolean OR status IN ('montando', 'exportando') THEN status ELSE 'ajustar' END
     WHERE id = $1`,
    [id, J([{ de: quem, texto: texto.slice(0, 2000), em: horaDe(m), ...extra }]), J(m?.anexo ? [midiaDoAnexo(m)] : []), soGuarda]
  );
  await anotarMsg(id, msgId);
  mexeuNaFila = mexeuNaFila || !soGuarda;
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

// Ajuste novo que ainda vale (o que ele largou ao aprovar fica guardado com "descartado")
const TEM_NOVO = `EXISTS (SELECT 1 FROM jsonb_array_elements(ajustes) WITH ORDINALITY AS x(a, o) WHERE o > ajustes_vistos AND NOT (a ? 'descartado'))`;
const temRefP = (p) => !!p?.ref_url || (p?.midias || []).some((x) => x.papel === 'ref');
const nomeBruto = (p) => (p?.midias || []).find((x) => x.papel === 'bruto')?.fileName || `bruto ${p?.id}`;
const VIVOS = `status NOT IN ('cancelado', 'juntado', 'solto', 'casando')`;
const soFoto = (p) => (p?.midias || []).length > 0 && p.midias.every((x) => x.tipo === 'image');
/** Como chamar o vídeo no grupo: pelo nome, porque ele não quer lista de números (23/12/2026). Sem nome ainda, o número. */
const nomeDe = (p) => (p?.nome ? `*${String(p.nome).slice(0, 40)}*` : `#${p?.id}`);
const rotulo = (p) => (p?.nome ? `*${String(p.nome).slice(0, 40)}* (#${p.id})` : `#${p?.id}`);

// ---------------------------------------------------------------- grupo

/**
 * Três grupos (Mateus, 23/12/2026): refs e brutos, revisão e prontos. A resposta sai no grupo em que ele falou (cfg.aqui);
 * o que o robô manda por conta própria vai para a revisão. Sem os grupos novos configurados, tudo segue no principal.
 */
const daRevisao = (cfg) => cfg.aqui || cfg.revisao || cfg.grupo;
const nosBrutos = (cfg) => ({ ...cfg, aqui: cfg.grupo });

const nomeGrupo = (cfg, id) => (id === cfg.grupo ? 'Refs e brutos' : id === cfg.revisao ? 'Revisão' : id === cfg.prontos ? 'Prontos' : 'grupo');
const idDe = (r) => (r?.key?.id ? String(r.key.id) : null);
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
let pausaEnvio = 3000; // trocável nos testes

/**
 * Manda; se der erro, tenta mais uma vez. O tempo esgotado pode ter saído mesmo assim: antes de repetir, procura entre as nossas do grupo
 * (`ehEla`), para ele não receber a mesma prévia duas vezes.
 */
async function mandar(onde, fn, ehEla) {
  for (let i = 0; ; i++) {
    const desde = Date.now() - 5000;
    try {
      return await fn();
    } catch (e) {
      await espera(pausaEnvio);
      const ja = await acharMsgs({ key: { remoteJid: onde }, messageTimestamp: { gte: new Date(desde).toISOString(), lte: new Date(Date.now() + 60e3).toISOString() } }, { page: 1, offset: 50 })
        .then(({ lista }) => lista.find((x) => x?.key?.fromMe && ehEla(desembrulha(x.message))))
        .catch(() => null);
      if (ja) return ja;
      if (i) throw e;
      console.error(`[patrick] envio falhou, mando de novo: ${e.message}`);
    }
  }
}

const letras = (x) => String(x || '').replace(/[^\p{L}\p{N}]+/gu, '');
const mandarMidia = (onde, base64, o) =>
  mandar(onde, () => evo.sendWhatsAppMedia(onde, base64, o), (x) => {
    const m = x.documentMessage || x.videoMessage;
    return !!m && (o.caption ? letras(m.caption) === letras(o.caption) : letras(m.fileName) === letras(o.fileName));
  });

async function falar(cfg, texto, pedidoId) {
  try {
    const onde = daRevisao(cfg);
    const id = idDe(await mandar(onde, () => evo.sendText(onde, texto), (x) => letras(textoDe(x)) === letras(texto)));
    if (id && pedidoId) await anotarMsg(pedidoId, id);
    return id;
  } catch (e) {
    console.error('[patrick] falar no grupo:', e.message);
    return null;
  }
}

/** Reação na mensagem (✅ = bruto recebido): avisa sem encher o grupo de texto. */
// Confirmações viram reação na mensagem dele (17/12: texto poluía o grupo). Texto só para prévia, final, aviso e pergunta.
const EMOJI = { ajuste: '✍️', recebido: '🎬', ligado: '🔗', repetido: '♻️', aprovado: '✅', cancelado: '❌', ouvido: '👂', denovo: '🔁', largado: '👌', voltou: '↩️', frente: '⏫' };
const reagi = new Map(); // msgId → última reação do robô: repetir não muda nada na tela
async function reagir(chave, emoji) {
  if (!chave?.id || reagi.get(chave.id) === emoji) return;
  try {
    await evoCall(`/message/sendReaction/${process.env.EVOLUTION_INSTANCE}`, {
      method: 'POST',
      body: { key: { remoteJid: chave.remoteJid, fromMe: !!chave.fromMe, id: chave.id, ...(chave.participant ? { participant: chave.participant } : {}) }, reaction: emoji }
    });
    reagi.set(chave.id, emoji);
    if (reagi.size > 500) reagi.delete(reagi.keys().next().value);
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
  mexeuNaFila = true;
  if (alvo.status === 'coletando') {
    await setStatus(alvo.id, 'novo');
    return 'novo';
  }
  if (JA_MONTOU.includes(alvo.status)) {
    await addAjuste(alvo.id, s.remetente, `Bruto novo (${nomeBruto(s)}): usar este no lugar do anterior.`, null);
    return 'ajuste';
  }
  return alvo.status;
}

// ---------------------------------------------------------------- mensagem do grupo → pedido

const JA_MONTOU = ['previa', 'ajustar', 'erro', 'entregue', 'montando', 'aprovado', 'exportando'];
const soLinks = (m) => !!m.links.length && m.texto.replace(/https?:\/\/[^\s<>"']+/gi, '').trim() === '';

async function anexar(cfg, p, m) {
  const id = p.id;
  await anotarMsg(id, m.msgId);
  const soLink = soLinks(m);
  if (m.texto && !soLink) await addTexto(id, m.quem, m.texto, null, m.anexo ? m : null);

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
  if (JA_MONTOU.includes(atual.status)) {
    const nome = m.midia?.fileName || 'vídeo';
    // com recado, vale o que ele escreveu ("esse é o segundo take"); sem nada, bruto novo troca o anterior
    if (papel === 'bruto') await addAjuste(id, m.quem, m.texto ? `Bruto novo (${nome}): ${m.texto}` : `Bruto novo (${nome}): usar este no lugar do anterior.`, null);
    else if (papel === 'ref') await addAjuste(id, m.quem, `Outra referência, em arquivo (${nome}): ${m.texto}`, null);
    else if (m.links.length) await addAjuste(id, m.quem, soLink ? `Outra referência: ${m.links.join(' ')}` : `Link novo: ${m.texto}`, null);
    await reagir(m.chave, EMOJI.recebido);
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

const marcaLargados = (desde, quais, marca) =>
  `(SELECT COALESCE(jsonb_agg(CASE WHEN o > ${desde} AND ${quais} THEN ${marca} ELSE a END ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(ajustes) WITH ORDINALITY AS x(a, o))`;

/**
 * Aprova a versão da prévia `msgPrevia` (sem ela, a última). Vale a última ordem dele: com ajuste esperando ou montando, depois de um
 * erro ou de um descarte, vai a versão em que ele reagiu e o ajuste que faltava é largado (o PC que montava recebe 409 no sinal e para).
 * null = nada a fazer (já aprovado ou entregue: ✅ em prévia velha é só marcação dele). porReacao: guarda de onde veio, para tirar o ✅ desfazer.
 * disse = ele escreveu o número da versão: vale mesmo sendo mais velha que a entregue. em = hora em que ele mandou.
 */
async function aprovar(p, msgPrevia, { porReacao, disse, em } = {}) {
  for (let i = 0; i < 2 && p; i++) {
    const v = (msgPrevia && Number(p.previas?.[msgPrevia])) || null;
    const ultima = p.versao || 0;
    let versaoFinal = v && v < ultima ? v : null; // o final vN.mp4 da pasta; null = final.mp4
    let desde = null; // larga os ajustes a partir daqui
    if (['aprovado', 'exportando', 'entregue'].includes(p.status)) {
      const saiu = p.versao_final || ultima;
      if (!v || v === saiu || (p.status === 'entregue' && v < saiu && !disse)) return null;
    } else if (['ajustar', 'montando', 'erro'].includes(p.status) || (p.status === 'cancelado' && !p.avisos?.pc)) {
      if (!v) return null;
      versaoFinal = v; // explícita: o final.mp4 pode estar sendo reescrito
      desde = (p.status === 'montando' || p.avisos?.descarte?.era === 'montando' ? p.ajustes_base : p.ajustes_vistos) || 0;
    } else if (p.status !== 'previa') return null;
    const largados = desde == null ? [] : (p.ajustes || []).slice(desde).filter((a) => !a.descartado && !a.alternativa);
    const r = await db.get(
      `UPDATE patrick_pedidos SET status = 'aprovado', versao_final = $3, trabalhador = NULL, atualizado_em = CURRENT_TIMESTAMP,
         ajustes = CASE WHEN $4::int IS NULL THEN ajustes ELSE ${marcaLargados('$4::int', `NOT (a ? 'descartado')`, `a || '{"descartado": "aprovacao"}'::jsonb`)} END,
         ajustes_vistos = CASE WHEN $4::int IS NULL THEN ajustes_vistos ELSE jsonb_array_length(ajustes) END,
         avisos = (avisos - 'aprovacao' - 'descarte' - 'erro') || $5::jsonb
       WHERE id = $1 AND status = $2 RETURNING id`,
      [p.id, p.status, versaoFinal, desde, J({ ordem: em || Date.now(), ...(porReacao ? { aprovacao: { msg: msgPrevia, era: p.status === 'exportando' ? 'aprovado' : p.status, desde, final: p.versao_final || null } } : {}) })]
    );
    if (r) {
      mexeuNaFila = true;
      return { versao: v || ultima, ultima, largou: largados.length, escolha: (p.ajustes || []).some((a) => a.alternativa) };
    }
    p = await porId(p.id); // o PC mudou o pedido neste instante: olha de novo
  }
  return null;
}

/** Só fala quando a aprovação não é a óbvia: ajuste que ficou para trás, ou versão que não é a última. */
async function contarAprovacao(cfg, p, r) {
  if (r.largou) await falar(cfg, `Vai a versão ${r.versao} de ${nomeDe(p)}, sem o ajuste que faltava.`, p.id);
  else if (r.versao < r.ultima && !r.escolha) await falar(cfg, `Vai a versão ${r.versao} de ${nomeDe(p)}, a que você marcou. Se era a ${r.ultima}, reage ✅ nela.`, p.id);
}

/** "tenta de novo" no aviso de erro: refaz só o que falhou (o final que não saiu não é montado outra vez). */
async function tentarDeNovo(p, m) {
  await anotarMsg(p.id, m.msgId);
  const r = await db.get(
    `UPDATE patrick_pedidos SET status = CASE WHEN avisos->'erro'->>'era' = 'exportando' THEN 'aprovado' WHEN versao > 0 THEN 'ajustar' ELSE 'novo' END,
       avisos = avisos - 'erro', nota = NULL, atualizado_em = CURRENT_TIMESTAMP - interval '1 hour'
     WHERE id = $1 AND status = 'erro' RETURNING status`,
    [p.id]
  );
  if (!r) return;
  mexeuNaFila = true;
  await reagir(m.chave, EMOJI.denovo);
  console.log(`[patrick] #${p.id} tenta de novo → ${r.status}`);
}

/** "cancela esse ajuste": larga o ajuste que ainda não virou versão (o que ele respondeu, o último ou todos) e a prévia volta a valer. */
async function largarAjuste(cfg, p, m) {
  await anotarMsg(p.id, m.msgId);
  const montando = p.status === 'montando';
  const desde = (montando ? p.ajustes_base : p.ajustes_vistos) || 0;
  const pend = (p.ajustes || []).map((a, i) => ({ a, i })).filter(({ a, i }) => i >= desde && !a.descartado);
  if (!p.versao || !pend.length || !['ajustar', 'montando', 'erro'].includes(p.status)) {
    await falar(cfg, `Não tem ajuste esperando em ${nomeDe(p)}.`, p.id);
    return;
  }
  const esse = pend.filter(({ a }) => a.msg && a.msg === m.citado);
  const sai = new Set((esse.length ? esse : /[uú]ltim/iu.test(m.texto) ? pend.slice(-1) : pend).map(({ i }) => i));
  const fica = pend.length - sai.size;
  const soDepois = montando && [...sai].every((i) => i >= (p.ajustes_vistos || 0)); // chegou depois de a montagem começar: ela segue
  const ajustes = p.ajustes.map((a, i) => (sai.has(i) ? { ...a, descartado: true } : a));
  const r = await db.get(
    `UPDATE patrick_pedidos SET ajustes = $2::jsonb, atualizado_em = CURRENT_TIMESTAMP, avisos = avisos - 'erro',
       status = $3, ajustes_vistos = $4, trabalhador = CASE WHEN $5::boolean THEN trabalhador ELSE NULL END
     WHERE id = $1 AND status = $6 AND jsonb_array_length(ajustes) = $7 RETURNING status`,
    [p.id, J(ajustes), soDepois ? 'montando' : fica ? 'ajustar' : 'previa', soDepois ? p.ajustes_vistos : fica ? desde : ajustes.length, soDepois, p.status, ajustes.length]
  );
  if (!r) {
    await falar(cfg, `Não deu para largar o ajuste de ${nomeDe(p)}. Pede de novo.`, p.id);
    return;
  }
  await reagir(m.chave, EMOJI.largado);
  console.log(`[patrick] #${p.id} largou ${sai.size} ajuste(s) → ${r.status}`);
}

/** "volta com esse": o vídeo descartado volta para onde dá para continuar. */
async function reabrir(p, m) {
  await anotarMsg(p.id, m.msgId);
  if (p.status !== 'cancelado') return;
  const tem = (papel) => (p.midias || []).some((x) => x.papel === papel);
  const feitos = (p.avisos?.descarte?.era === 'montando' ? p.ajustes_base : p.ajustes_vistos) || 0; // descartado no meio da montagem: o ajuste dela não saiu
  const novo = (p.ajustes || []).slice(feitos).some((a) => !a.descartado);
  const st = p.versao ? (novo ? 'ajustar' : 'previa') : !tem('bruto') ? 'coletando' : temRefP(p) || p.formato === 'lance' ? 'novo' : 'solto';
  await setStatus(p.id, st, `, trabalhador = NULL, versao_final = NULL, nota = NULL, ajustes_vistos = $3, avisos = (avisos - 'descarte' - 'aprovacao' - 'pc') || $4::jsonb`, [feitos, J({ ordem: quando(m) })]);
  mexeuNaFila = mexeuNaFila || st === 'ajustar' || st === 'novo';
  await reagir(m.chave, EMOJI.voltou);
  console.log(`[patrick] #${p.id} reaberto → ${st}`);
}

/** "faz esse primeiro": fura a fila e não espera os 2 minutos. */
async function priorizar(cfg, p, m) {
  await anotarMsg(p.id, m.msgId);
  if (!['coletando', 'solto', 'casando', 'novo', 'ajustar', 'aprovado', 'erro'].includes(p.status)) {
    await falar(cfg, p.status === 'montando' || p.status === 'exportando' ? `Já estou fazendo ${nomeDe(p)}.` : `${nomeDe(p)} não está na fila.`, p.id);
    return;
  }
  if (p.status === 'erro') await tentarDeNovo(p, m);
  await db.run(
    `UPDATE patrick_pedidos SET avisos = avisos || '{"primeiro": true}'::jsonb,
       atualizado_em = CASE WHEN status IN ('novo', 'ajustar') THEN CURRENT_TIMESTAMP - interval '1 hour' ELSE atualizado_em END WHERE id = $1`,
    [p.id]
  );
  await reagir(m.chave, EMOJI.frente);
}

/**
 * O bruto entrou na ref errada (22/12/2026, #126 e #128): sai deste pedido e vai para o certo. `msgs` = ids das mensagens dos brutos.
 * O pedido que fica sem bruto volta a esperar o dele.
 */
async function moverBruto(p, alvo, msgs, quem) {
  const vai = (p.midias || []).filter((x) => x.papel === 'bruto' && msgs.includes(x.msgId));
  if (!vai.length || p.id === alvo.id) return false;
  if (['solto', 'casando'].includes(p.status) && !temRefP(p)) {
    await juntar(p, alvo);
    return true;
  }
  const ids = vai.map((x) => x.msgId);
  if (['aprovado', 'exportando', 'entregue'].includes(p.status)) {
    await juntar({ id: null, midias: vai, msg_ids: [], textos: [], remetente: quem }, alvo);
    return true;
  }
  const fica = (p.midias || []).filter((x) => !ids.includes(x.msgId));
  const temOutro = fica.some((x) => x.papel === 'bruto');
  await db.run(
    `UPDATE patrick_pedidos SET midias = $2::jsonb, msg_ids = $3::jsonb, trabalhador = NULL, versao_final = NULL, atualizado_em = CURRENT_TIMESTAMP,
       status = $4, textos = textos || $5::jsonb WHERE id = $1`,
    [p.id, J(fica), J((p.msg_ids || []).filter((x) => !ids.includes(x))), temOutro ? 'novo' : 'coletando',
      J([{ de: quem, texto: `O bruto ${vai.map((x) => x.fileName || 'anterior').join(', ')} era de outro vídeo: não usar.`, em: agoraIso() }])]
  );
  await juntar({ id: null, midias: vai, msg_ids: ids, textos: [], remetente: quem }, alvo);
  console.log(`[patrick] bruto saiu do #${p.id} e foi para o #${alvo.id}`);
  return true;
}

/** Texto de "quantos vídeos faltam". Curto e sem lista de números (Mateus, 23/12/2026): fila, prévias esperando e ref sem bruto. */
function textoFalta(ps, pcFora = false) {
  const conta = (...st) => ps.filter((p) => st.includes(p.status) && !(p.status === 'solto' && p.foto)).length;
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
  if (pcFora && (n || b)) linhas.push('💤 PC desligado');
  return linhas.join('\n');
}

async function responderFalta(cfg) {
  const ps = await db.all(`SELECT id, status, midias FROM patrick_pedidos WHERE status NOT IN ('entregue', 'cancelado', 'juntado') ORDER BY id`);
  if (pcDesligado()) avisouPcFora = true; // a resposta já diz
  await falar(cfg, textoFalta(ps.map((p) => ({ id: p.id, status: p.status, foto: soFoto(p) })), pcDesligado()));
}

// ---------------------------------------------------------------- PC ligado?

const PC_FORA_MS = 6 * 60e3; // o PC pergunta a cada 10 s, mas um ffmpeg ou um download segura ele por alguns minutos
let pcEm = Date.now(); // servidor recém-ligado não sabe: conta como ligado
let avisouPcFora = false;
let mexeuNaFila = false;
const pcVivo = () => {
  pcEm = Date.now();
  avisouPcFora = false;
};
const pcDesligado = () => Date.now() - pcEm > PC_FORA_MS;

/** Ele mandou bruto, ajuste ou ✅ com o PC desligado: avisa uma vez, para não ficar esperando à toa. */
async function avisarPcFora(cfg) {
  if (!mexeuNaFila) return;
  mexeuNaFila = false;
  if (avisouPcFora || !pcDesligado()) return;
  avisouPcFora = true;
  await falar(cfg, '💤 O PC está desligado. Assim que ligar, eu faço.');
}

/** Mensagens guardadas na Evolution que batem com o filtro. */
async function acharMsgs(where, extra = {}) {
  const j = await evoCall(`/chat/findMessages/${process.env.EVOLUTION_INSTANCE}`, { method: 'POST', body: { where, ...extra } });
  return { lista: j?.messages?.records || j?.records || (Array.isArray(j) ? j : []), paginas: Number(j?.messages?.pages) || 1 };
}

/** Mensagem guardada na Evolution, pelo id. null = não achou (ou não deu para procurar). */
async function buscarMsg(id) {
  if (!id) return null;
  try {
    return (await acharMsgs({ key: { id } })).lista.find((x) => String(x?.key?.id) === String(id)) || null;
  } catch (_) {
    return null;
  }
}

/**
 * Responde uma mensagem do grupo, no grupo dela (a citação só leva até a mensagem lá dentro). `montada` = citação feita à mão, para
 * quando a Evolution não tem mais a original. Devolve { onde, id }.
 */
async function responderMsg(cfg, p, guardada, montada, texto = '.') {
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
  if (p) await anotarMsg(p.id, idDe(r));
  return { onde, id: idDe(r) };
}

/** Citação do bruto (ou da ref que veio como arquivo), com ou sem a original guardada. */
async function citarMidia(cfg, p, x, texto = '.') {
  const key = { remoteJid: x.grupo || cfg.grupo, fromMe: false, id: x.msgId, ...(x.participante ? { participant: x.participante } : {}) };
  // sem a original, a citação leva só o nome do arquivo (o toque vai para a mensagem pelo id)
  return responderMsg(cfg, p, await buscarMsg(x.msgId), { key, message: { documentMessage: { fileName: x.fileName || x.papel, mimetype: x.mime || 'video/quicktime' } } }, texto);
}

/** Mídia do pedido: responde com um ponto a mensagem em que ela chegou. Devolve o grupo. */
async function marcarMidia(cfg, p, x) {
  const { onde } = await citarMidia(cfg, p, x);
  console.log(`[patrick] #${p.id} ${x.papel} marcado no grupo: ${x.fileName || x.msgId}`);
  return onde;
}

const grandeDemais = (x) => !!x.bytes && x.bytes > MIDIA_MAX;

/** Bruto (ou ref que veio como arquivo) de novo, no grupo em que ele pediu. */
async function reenviarMidia(cfg, p, x) {
  const { buf, mime, fileName } = await midiaPelaEvolution(p.id, p.midias.indexOf(x));
  const r = await mandarMidia(daRevisao(cfg), buf.toString('base64'), { mediatype: 'document', mime: mime || 'video/quicktime', fileName: fileName || `${x.papel} ${p.id}.mov`, caption: '' });
  await anotarMsg(p.id, idDe(r));
  console.log(`[patrick] #${p.id} ${x.papel} reenviado: ${fileName}`);
}

/** Ref: marca a mensagem do link. Mensagem com vários links leva o link certo escrito; sem achar a mensagem, ou pedida em outro grupo, manda o link. */
async function marcarRef(cfg, p, enviar) {
  const temLink = async (id) => {
    const g = await buscarMsg(id);
    if (!g || (g.key?.fromMe && p.avisos?.ref_msg !== id)) return null; // nossa, só a que trouxe a ref minerada
    const links = linksDe(textoDe(desembrulha(g.message)));
    return links.some((l) => chaveRef(l) === chaveRef(p.ref_url)) ? { g, varios: links.length > 1 } : null;
  };
  for (const id of (p.msg_ids || []).slice(0, 8)) {
    const x = await temLink(id);
    if (!x) continue;
    if (enviar && cfg.aqui && x.g.key.remoteJid !== cfg.aqui) break;
    const { onde } = await responderMsg(cfg, p, x.g, null, enviar || x.varios ? p.ref_url : '.');
    console.log(`[patrick] #${p.id} ref marcada no grupo`);
    return onde;
  }
  await falar(cfg, enviar ? p.ref_url : `Ref de ${nomeDe(p)}: ${p.ref_url}`, p.id);
  console.log(`[patrick] #${p.id} ref mandada como link`);
  return null;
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

/**
 * Legenda da prévia. "Prévia #N" fica sempre: é por ela que uma resposta acha o vídeo se o id da mensagem se perder.
 * `mudei` = uma linha do que o ajuste mudou, para ele ver se o robô entendeu antes de abrir o vídeo.
 */
function legendaPrevia(p, versao, { alt, headline, mudei, pendente } = {}) {
  const topo = `🎬 Prévia #${p.id}${versao > 1 ? ` (versão ${versao}${alt ? ', alternativa' : ''})` : ''}`;
  const nome = p.nome ? ` · *${String(p.nome).slice(0, 40)}*` : '';
  const fim = pendente ? '\nJá tem ajuste anotado depois desta montagem: refaço em seguida.' : '';
  if (alt) return `${topo}: ${alt.legenda || alt.texto}\n✅ na que preferir (a anterior continua valendo) · responde com o ajuste${fim}`;
  if (headline) return `${topo} · Headline: *${headline}*. Vale ou quer outra? ✅ aprova · responde com a headline nova${fim}`;
  const junto = '✅ aprova · responde com o ajuste';
  return (nome || mudei ? [`${topo}${nome}`, mudei ? `Mudei: ${mudei}` : '', junto].filter(Boolean).join('\n') : `${topo} · ${junto}`) + fim;
}

/** Manda a última prévia de novo. A nova vale igual à antiga: ✅ e resposta nela contam para o mesmo vídeo e a mesma versão. */
async function reenviarPrevia(cfg, p, pedida) {
  if (!p.previa_msg_id) {
    await falar(cfg, `${nomeDe(p)} ainda não tem prévia.`, p.id);
    return;
  }
  // "manda a versão 1 de novo"
  const daVersao = pedida ? Object.entries(p.previas || {}).filter(([, v]) => Number(v) === pedida).map(([id]) => id) : [];
  if (pedida && !daVersao.length) {
    await falar(cfg, `${nomeDe(p)} não tem versão ${pedida}.`, p.id);
    return;
  }
  let msgId = daVersao[0] || p.previa_msg_id;
  for (const id of daVersao.length > 1 ? daVersao : []) {
    if (!desembrulha((await buscarMsg(id))?.message)?.videoMessage) continue; // a resposta "Reage com ✅" também vale como prévia, mas não é o vídeo
    msgId = id;
    break;
  }
  const versao = Number(p.previas?.[msgId]) || p.versao || 1;
  const r = await mandarMidia(daRevisao(cfg), await baixarMsg(msgId), {
    mediatype: 'video',
    mime: 'video/mp4',
    fileName: `previa ${p.id} v${versao}.mp4`,
    caption: legendaPrevia(p, versao)
  });
  await valeComoPrevia(p.id, idDe(r), versao);
  console.log(`[patrick] #${p.id} prévia v${versao} reenviada`);
}

/** ✅ e resposta nesta mensagem contam como se fossem na prévia da versão. */
async function valeComoPrevia(id, msgId, versao) {
  if (!msgId) return;
  await db.run(`UPDATE patrick_pedidos SET previas = previas || jsonb_build_object($2::text, $3::int) WHERE id = $1`, [id, msgId, versao]);
  await anotarMsg(id, msgId);
}

/** Aprovar no palpite, não: responde a prévia pedindo o ✅ (que vale na prévia ou nesta resposta). */
async function pedirCheck(cfg, p, versao = null) {
  const ids = Object.entries(p.previas || {});
  const id = (versao && ids.find(([, v]) => Number(v) === versao)?.[0]) || p.previa_msg_id;
  const v = Number(p.previas?.[id]) || p.versao;
  try {
    const key = { remoteJid: cfg.revisao || cfg.grupo, fromMe: true, id };
    const r = await responderMsg(cfg, p, await buscarMsg(id), { key, message: { conversation: `🎬 Prévia #${p.id}` } }, 'Reage com ✅ aqui que eu mando o final.');
    await valeComoPrevia(p.id, r.id, v);
  } catch (e) {
    console.error('[patrick] pedir o ✅:', e.message);
    await falar(cfg, `Reage com ✅ na prévia de ${nomeDe(p)} que eu mando o final.`, p.id);
  }
}

/** Por que ainda não há final (ou prévia para aprovar). */
const aindaNao = (p) =>
  ({
    aprovado: `O final de ${nomeDe(p)} já está saindo.`,
    exportando: `O final de ${nomeDe(p)} já está saindo.`,
    ajustar: `Ainda vou refazer ${nomeDe(p)}. A prévia chega quando terminar.`,
    montando: `Estou montando ${nomeDe(p)}. A prévia chega quando terminar.`,
    novo: `${nomeDe(p)} ainda está na fila.`,
    coletando: `${nomeDe(p)} ainda não tem bruto.`,
    cancelado: `${nomeDe(p)} está descartado. Se é pra voltar com ele, responde *volta*.`,
    erro: `${nomeDe(p)} deu erro. Responde *tenta de novo* no aviso.`
  })[p.status] || `${nomeDe(p)} ainda não tem final.`;

/** Manda o final de novo, como arquivo e sem texto. */
async function reenviarFinal(cfg, p) {
  if (p.status === 'previa' && !p.entregue_em) {
    await pedirCheck(cfg, p);
    return;
  }
  if (p.status === 'entregue' || p.entregue_em) {
    const brutos = new Set((p.midias || []).map((x) => x.fileName).filter(Boolean)); // o robô também reenvia bruto: não é o final
    for (const id of [...new Set([p.avisos?.final, ...[...(p.msg_ids || [])].reverse().slice(0, 15)])].filter(Boolean)) {
      const g = await buscarMsg(id);
      const doc = g?.key?.fromMe ? desembrulha(g.message)?.documentMessage : null;
      if (!doc || brutos.has(doc.fileName) || !/^video\/mp4/i.test(String(doc.mimetype || 'video/mp4'))) continue;
      const r = await mandarMidia(daRevisao(cfg), await baixarMsg(id), {
        mediatype: 'document',
        mime: 'video/mp4',
        fileName: nomeFinal(doc.fileName, p.id),
        caption: ''
      });
      await anotarMsg(p.id, idDe(r));
      console.log(`[patrick] #${p.id} final reenviado`);
      return;
    }
    await falar(cfg, `Não achei mais o arquivo final de ${nomeDe(p)} aqui.`, p.id);
    return;
  }
  await falar(cfg, aindaNao(p), p.id);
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

/** "manda no grupo de revisão": o destino que ele falou. Sem falar, é o grupo em que ele pediu. */
function destino(cfg, texto) {
  const g = semAcento(texto).match(/\b(?:n[oa]s?|pr[oa]s?|para [oa]s?)\s+(?:(?:grupo|gp)\s+)?(?:d[aeo]s?\s+)?(prontos|finais|revisao|refs|brutos)\b/)?.[1];
  const id = { prontos: cfg.prontos, finais: cfg.prontos, revisao: cfg.revisao, refs: cfg.grupo, brutos: cfg.grupo }[g];
  return id ? { ...cfg, aqui: id } : cfg;
}

/**
 * O Mateus pediu a prévia, o final, o bruto ou a ref de um vídeo. "Manda" = envia de novo, no grupo em que ele pediu; "responde", "marca",
 * "cadê" = responde (só um ponto) a mensagem original do bruto ou da ref, para ele tocar e cair nela. Não mexe no vídeo.
 */
async function marcarOriginal(cfg, p, m, quer) {
  await anotarMsg(p.id, m.msgId);
  await tirarAjuste(p, m.texto);
  let fora = null; // marcou em outro grupo: avisa onde
  let grande = false;
  const entregar = async (cx, x) => {
    if (quer.enviar && !grandeDemais(x)) return reenviarMidia(cx, p, x);
    grande = grande || !!quer.enviar;
    const onde = await marcarMidia(cx, p, x);
    if (onde !== cx.aqui) fora = onde;
  };
  try {
    const cx = quer.enviar || quer.previa || quer.final ? destino(cfg, m.texto) : cfg;
    if (quer.bruto) {
      const brutos = (p.midias || []).filter((x) => x.papel === 'bruto' && x.msgId).slice(-4);
      if (!brutos.length) await falar(cfg, `${nomeDe(p)} ainda não tem bruto no grupo.`, p.id);
      for (const b of brutos) await entregar(cx, b);
    }
    if (quer.ref) {
      const arquivos = (p.midias || []).filter((x) => x.papel === 'ref' && x.msgId).slice(-2);
      if (!p.ref_url && !arquivos.length) await falar(cfg, `${nomeDe(p)} não tem ref.`, p.id);
      for (const x of arquivos) await entregar(cx, x);
      const onde = p.ref_url ? await marcarRef(cx, p, quer.enviar) : null;
      if (onde && onde !== cx.aqui) fora = onde;
    }
    if (quer.previa) await reenviarPrevia(cx, p, versaoDita(m.texto));
    if (quer.final) await reenviarFinal(cx, p);
    if (fora && cfg.aqui) await falar(cfg, `${grande ? 'É grande demais para reenviar. ' : ''}Marquei no *${nomeGrupo(cfg, fora)}*.`, p.id);
  } catch (e) {
    console.error('[patrick] marcar original:', e.message);
    await falar(cfg, `Não consegui mandar o que você pediu de ${nomeDe(p)}. Pede de novo daqui a pouco.`, p.id);
  }
}

// ---------------------------------------------------------------- assistente

/** Trocável nos testes. */
let entender = (o) => require('./patrick-assistente').entender({ ...o, chamarIA: require('./jarvis/ai-gateway').chamarIA });
// Memória curta (some no deploy, sem problema)
let conversa = []; // últimas perguntas e respostas, para "e ontem?"
let ultimo = null; // { id, em, texto }: último vídeo em que ele mexeu ("e tira o texto também" é nele). outro = depois chegou a prévia de outro; saiu = já foi entregue
const CONTINUA = /^\W*(?:ah\W+)?e\s|(?<!\p{L})tamb[eé]m(?!\p{L})/iu;
let confirmar = null; // { ids, grupo, em }: "Descarto as 8 refs?" esperando o "sim" (só a mensagem seguinte, no mesmo grupo)
let duvida = null; // { ms, em, n }: ajustes sem vídeo ("De qual vídeo?"), esperando ele dizer qual. n = mensagens dele desde a pergunta
const CONVERSA_MIN = 30;
const ASSUNTO_MIN = 10;
const fresco = (x, min) => !!x && Date.now() - x.em < min * 60e3;

const numeroEscrito = (texto, n) => new RegExp(`(?:^|\\D)${n}(?:\\D|$)`).test(texto);
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// palavras que aparecem em qualquer pedido ou em qualquer resumo: não dizem de qual vídeo ele fala
const VAZIAS = new Set(
  `aprovado aprovada aprova aprovar pode poder manda mandar mande envia enviar responde responder marca marcar mostra esse essa esses essas este esta isso aquele aquela
   desse dessa deste desta nesse nessa neste nesta dele dela deles aqui mesmo mesma video videos bruto brutos previa previas final finais refs referencia referencias grupo
   patrick mateus jarvis claudio texto legenda headline musica audio take takes corte cortes corta cortar zoom camera comeco inicio meio parte cena cenas trecho segundo segundos
   tira tirar coloca colocar bota botar troca trocar muda mudar deixa deixar aumenta diminui ajuste ajustes ajusta versao primeiro primeira segunda ultimo ultima novo nova
   outro outra outros outras mais menos muito muita tambem ainda agora depois antes quando onde como qual quais para pelo pela sobre porque entao tipo fica ficar ficou
   faz fazer feito quer quero queria favor valeu mano beleza cancela descarta volta esquece cade tudo todo toda todos todas cada igual jogador jogadores futebol jogo time
   falando fala olhando olha aparece mostra depois enquanto dois duas tres quatro`.split(/\s+/)
);
/** Ele falou do assunto deste vídeo ("o do Natal")? Alguma palavra dele, sem as comuns, está no nome ou no resumo. */
function falouDo(texto, p) {
  const alvo = ` ${semAcento(`${p?.nome || ''} ${p?.resumo || ''}`).replace(/[^a-z0-9]+/g, ' ')} `;
  if (!alvo.trim()) return false;
  return semAcento(texto).split(/[^a-z0-9]+/).some((w) => (w.length >= 4 || /^(?:psg|cr7|r10|g10|ney|rei|pai|mae)$/.test(w)) && !VAZIAS.has(w) && alvo.includes(` ${w.length > 6 ? w.slice(0, -2) : w}`));
}

// aprovação dita com todas as letras; "ficou top" sozinho é elogio, e o robô pede o ✅
const DISSE_OK = /(?:^|[^\p{L}])(?:aprov\p{L}*|pode (?:mandar|enviar|soltar|postar|exportar)|manda (?:o )?final|fechou|liberad[oa]|libera)(?!\p{L})/iu;
const APONTA = new Set('e eh foi no na nos nas do da de dos das o a aquele aquela esse essa este esta nesse nessa neste nesta desse dessa deste desta aqui ai video previa mano isso'.split(' '));
/** "esse aqui", "o do Natal", "140": só diz qual é o vídeo (a resposta ao "De qual vídeo?"). comResumo = aceita também as palavras do assunto. */
const soAponta = (texto, p, comResumo = false) => {
  const ws = semAcento(texto).split(/[^a-z0-9]+/).filter(Boolean); // "🔥🔥" não tem palavra: não aponta nada
  return ws.length > 0 && ws.every((w) =>
    APONTA.has(w) || w === String(p.id) || (w.length > 2 && semAcento(p.nome).includes(w)) || (comResumo && w.length > 3 && !VAZIAS.has(w) && falouDo(w, p)));
};
/** "nesse aqui, e tira o texto também", "no do Natal, corta o fim": começa dizendo qual é o vídeo. */
const COMECA_APONTANDO = /^\W*(?:(?:e|eh|foi|sao)\s+)*(?:(?:n|d)?(?:ess|est)[ea]s?|n?aquel[ea]s?|aqui|(?:n|d)?[oa]s?\s+(?:d[oae]s?|video))\b/;
/** Ele repetiu inteiro o ajuste que estava sem vídeo: não precisa juntar. */
const repete = (texto, ms) => {
  const pal = (x) => semAcento(x).split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const tem = new Set(pal(texto));
  return ms.every((d) => {
    const ws = pal(d.texto);
    return ws.length > 0 && ws.filter((w) => tem.has(w)).length >= 0.6 * ws.length;
  });
};
const SIM = /^(?:sim|s|isso|isso mesmo|isso a[ií]|pode|pode sim|confirmo|confirma|confirmado|aham|uhum|exato|é esse|esse mesmo)(?:\s+(?:mano|por favor|pfv|todas|todos))?[\s.!👍✅]*$/iu;
const TODOS = /(?<!\p{L})(?:tod[ao]s|ambos|ambas|os dois|as duas|(?:os|as) (?:\d{1,2}|tr[eê]s|quatro|cinco|seis))(?!\p{L})/iu;
const versaoDita = (t) => Number(String(t || '').match(/(?:vers[aã]o|\bv)\s*(\d{1,2})\b/iu)?.[1]) || (/primeira vers[aã]o/iu.test(t) ? 1 : null);
/** A versão que ele aprova ("ficou melhor que a versão 1" é comparação). Respondendo "Se era a 3, reage ✅ nela", "era a 3" também diz. */
const versaoAprovada = (m) => {
  const t = String(m.texto || '').replace(/(?<!\p{L})(?:que|igual|como)\s+(?:(?:a|à|na|da)\s+)?(?:primeira\s+)?vers[aã]o(?:\s+\d{1,2})?/giu, ' ');
  const n = String(m.citacao?.texto || '').match(/^Vai a versão \d+ .*Se era a (\d+),/su)?.[1];
  return versaoDita(t) || (n && numeroEscrito(t, n) ? Number(n) : null);
};
const naRevisao = (cfg, m) => m.grupo === (cfg.revisao || cfg.grupo);

/** Pergunta de volta, e lembra que perguntou (a resposta dele chega sem citar nada). */
async function perguntar(cfg, m, texto) {
  await falar(cfg, texto);
  conversa.push({ eu: m.texto, voce: texto, em: Date.now() });
}

/** Ajuste sem dizer de qual vídeo: guarda e pergunta, uma vez só mesmo que ele mande em várias mensagens. */
async function semVideo(cfg, m, pergunta) {
  const acabou = fresco(duvida, 1);
  duvida = { ms: [...(fresco(duvida, 3) ? duvida.ms : []), { ...m }].slice(-6), em: Date.now(), n: 0 };
  if (!acabou) await perguntar(cfg, m, pergunta);
}

/** O que ele acabou de mandar diz de qual vídeo é o que esperava? Logo depois da pergunta, "nesse aqui, e…" diz; e print ou música sozinhos são do ajuste seguinte. */
const respondeDuvida = (texto) => !!duvida && duvida.n === 1 && (COMECA_APONTANDO.test(semAcento(texto)) || duvida.ms.every((d) => d.soAnexo));

/** Ele disse de qual vídeo era: o que esperava vai para ele, cada mensagem com o seu print. */
async function resolverDuvida(cfg, p, m) {
  const ms = duvida?.ms || [];
  duvida = null;
  for (const d of ms) await anotar(cfg, p, { ...d, citado: m.citado, citacao: m.citacao });
}

const descartarTudo = (cfg, m, ps) => {
  confirmar = { ids: ps.map((x) => x.id), grupo: m.grupo, em: Date.now() };
  const refs = ps.every((x) => x.status === 'coletando');
  return perguntar(cfg, m, `Descarto ${ps.length > 3 ? `${refs ? 'as' : 'os'} ${ps.length} ${refs ? 'refs' : 'vídeos'}` : ps.map(nomeDe).join(', ')}? Responde *sim*.`);
};

/**
 * A IA lê a mensagem do Mateus e o Jarvis age. true = resolvido aqui; 'nada' = conversa, fica quieto; false = valem as regras fixas
 * (IA fora do ar, ou ajuste no vídeo que ele está respondendo).
 */
async function assistente(cfg, p, m) {
  let r = null;
  let pedidos = [];
  conversa = conversa.filter((c) => fresco(c, CONVERSA_MIN)).slice(-4);
  if (!fresco(ultimo, ASSUNTO_MIN)) ultimo = null;
  // "aumenta a letra", sem dizer o vídeo: se depois do último assunto chegou outra prévia, ou ele já foi entregue, pode não ser dele
  const assunto = ultimo && !ultimo.saiu && (!ultimo.outro || CONTINUA.test(m.texto)) ? ultimo : null;
  for (let i = 0; i < 2 && !r; i++) {
    try {
      pedidos = await db.all(`SELECT * FROM (SELECT * FROM patrick_pedidos WHERE status <> 'juntado' ORDER BY id DESC LIMIT 200) x ORDER BY id`);
      r = await entender({
        texto: m.texto,
        citado: p,
        citacao: m.citado ? m.citacao : null,
        pedidos,
        conversa: [...conversa],
        grupo: cfg.revisao ? nomeGrupo(cfg, m.grupo) : null,
        ultimo: assunto?.id || null,
        ultimoTexto: assunto?.texto || null,
        junto: m.anexo?.papel || null,
        voz: !!m.deAudio,
        pcFora: pcDesligado(),
        patrick: cfg.patrick.length > 0
      });
      if (!r) console.error('[patrick] assistente: resposta fora do formato');
    } catch (e) {
      console.error('[patrick] assistente:', e.message);
      if ((e.status || e.response?.status) === 429) break;
    }
  }
  if (!r) return false;
  console.log(`[patrick] assistente: ${r.acao}${r.pedidos.length ? ` ${r.pedidos.map((x) => `#${x}`).join(' ')}` : ''}`);

  const picks = r.pedidos.map((n) => pedidos.find((x) => x.id === n)).filter(Boolean);
  // os que ele disse mesmo, pelo número ou pelo assunto. O resto é palpite da IA: não serve para mexer em vídeo sem confirmar
  const ditos = picks.filter((x) => x.id === p?.id || numeroEscrito(m.texto, x.id) || falouDo(m.texto, x));
  const porNome = (x) => x.id !== p?.id && !numeroEscrito(m.texto, x.id);
  const dele = () => (ditos.length ? ditos : p ? [p] : []);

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
    let alvos = (picks.length ? picks : p ? [p] : []).slice(0, 12);
    if (!alvos.length) {
      await perguntar(cfg, m, 'De qual vídeo? Responde a prévia dele ou fala o assunto.');
      return true;
    }
    const tem = {
      bruto: (a) => (a.midias || []).some((x) => x.papel === 'bruto' && x.msgId),
      ref: (a) => !!a.ref_url || (a.midias || []).some((x) => x.papel === 'ref' && x.msgId),
      previa: (a) => !!a.previa_msg_id,
      final: (a) => a.status === 'entregue' || !!a.entregue_em
    };
    // "manda as refs que tão sem bruto": a IA lê a palavra "bruto" e às vezes troca
    if (r.acao === 'bruto' && /(?<!\p{L})refs?(?!\p{L})/iu.test(m.texto) && !alvos.some(tem.bruto)) r.acao = 'ref';
    // a palavra dele vale mais que o MODO que a IA escreveu; e várias refs só são marcadas uma a uma se ele pedir para marcar
    r.enviar = r.enviar || dizManda(m.texto) || (r.acao === 'ref' && alvos.length > 1 && !/(?<!\p{L})(?:marc|respond)/iu.test(m.texto));
    // vários vídeos: o que não dá para mandar sai numa mensagem só
    const falta = alvos.length > 1 ? alvos.filter((a) => !tem[r.acao](a)) : [];
    if (falta.length) {
      alvos = alvos.filter((a) => !falta.includes(a));
      const o = { bruto: 'bruto', ref: 'ref', previa: 'prévia', final: 'final' }[r.acao];
      await falar(cfg, `${falta.length > 3 ? `${falta.length} deles` : falta.map(nomeDe).join(', ')} ainda ${falta.length > 1 ? 'não têm' : 'não tem'} ${o}.`);
    }
    // várias refs: uma mensagem só, um link por linha
    const links = r.acao === 'ref' && r.enviar && alvos.length > 1 ? alvos.filter((a) => a.ref_url) : [];
    if (links.length) await falar(destino(cfg, m.texto), links.map((a) => `${a.nome ? `*${a.nome}* ` : ''}${a.ref_url}`).join('\n'));
    for (const a of alvos) if (!links.includes(a)) await marcarOriginal(cfg, a, m, { [r.acao]: true, enviar: r.enviar });
    if (alvos.length === 1) ultimo = { id: alvos[0].id, em: Date.now() };
    conversa.push({ eu: m.texto, voce: `(mandei ${r.acao} de ${alvos.map((a) => `#${a.id}`).join(', ')})`, em: Date.now() });
    return true;
  }
  if (r.acao === 'nada') {
    if (p?.versao) await anotarMsg(p.id, m.msgId); // comentário num vídeo que já teve prévia não remonta nada
    return 'nada';
  }
  if (r.acao === 'cancelar') {
    const alvos = dele();
    const vivos = picks.filter((x) => !['entregue', 'cancelado'].includes(x.status));
    if (!alvos.length && vivos.length) await descartarTudo(cfg, m, vivos);
    else if (!alvos.length && picks.length && picks.every((x) => x.status === 'cancelado')) await reagir(m.chave, EMOJI.cancelado); // já estavam descartados
    else if (!alvos.length) await perguntar(cfg, m, 'Qual vídeo? Responde a prévia dele com "descarta".');
    for (const a of alvos) {
      const era = a.status;
      await cancelar(a, m);
      if (porNome(a) && !['entregue', 'cancelado'].includes(era)) await falar(cfg, `Descartei ${nomeDe(a)}. Se não era esse, responde *volta*.`, a.id);
    }
    return true;
  }
  if (r.acao === 'aprovar') {
    await aprovarDito(cfg, p, m, dele().length ? dele() : picks);
    return true;
  }
  if (r.acao === 'prioridade') {
    const alvos = dele().length ? dele() : picks.slice(0, 1);
    if (!alvos.length) await perguntar(cfg, m, 'Qual vídeo eu faço primeiro?');
    for (const a of alvos) await priorizar(cfg, a, m);
    return true;
  }
  if (r.acao === 'reabrir') {
    const a = [p, ...ditos, ...picks].find((x) => x?.status === 'cancelado');
    if (a) await reabrir(a, m);
    else await perguntar(cfg, m, 'Não achei esse vídeo nos descartados.');
    return true;
  }
  if (r.acao === 'juntar') {
    await ligarBruto(cfg, p, m, picks, ditos);
    return true;
  }
  if (r.acao === 'desfazer') {
    const a = p || ditos[0] || pedidos.find((x) => x.id === ultimo?.id);
    if (a && (temPendente(a) || !p)) {
      await largarAjuste(cfg, a, m);
      return true;
    }
    if (p) return false; // já virou versão: "volta como era" é ajuste
    await perguntar(cfg, m, 'De qual vídeo? Responde a prévia dele com "cancela o ajuste".');
    return true;
  }
  if (r.acao === 'ajuste') {
    if (p) return false;
    let alvos = ditos.filter((x) => x.status !== 'cancelado');
    // "e tira o emoji também", sem dizer de qual: é o que ele já estava falando, mesmo que a IA chute outro
    const palpite = assunto && CONTINUA.test(m.texto) ? pedidos.filter((x) => x.id === assunto.id) : picks;
    if (!alvos.length && palpite.length === 1) {
      // sem dizer qual: só o vídeo em que ele acabou de mexer, ou a única prévia esperando
      const a = palpite[0];
      const esperando = pedidos.filter((x) => x.status === 'previa');
      if (a.versao && a.status !== 'cancelado' && (a.id === assunto?.id || (naRevisao(cfg, m) && esperando.length === 1 && esperando[0].id === a.id))) alvos = [a];
    }
    if (!alvos.length && m.varios?.length) alvos = m.varios; // respondeu a mensagem com vários links: a observação é de todos
    if (alvos.length) {
      // logo depois do "De qual vídeo?", o que esperava é deste também; mais tarde, só se ele apenas apontar
      const soDiz = alvos.every((a) => soAponta(m.texto, a, true));
      const antes = duvida && (soDiz || respondeDuvida(m.texto)) ? duvida.ms : [];
      if (duvida && (antes.length || repete(m.texto, duvida.ms))) duvida = null;
      const diz = antes.length && (soDiz || repete(antes.map((d) => d.texto).join(' '), [m])) ? antes : [...antes, m];
      for (const a of alvos) for (const d of diz) await anotar(cfg, a, { ...d, citado: null, citacao: null });
      if (!diz.includes(m)) {
        await anotarMsg(alvos[0].id, m.msgId);
        await reagir(m.chave, EMOJI.ajuste);
      }
      const porPalpite = alvos.filter((a) => !numeroEscrito(m.texto, a.id));
      if (porPalpite.length) await falar(cfg, `✍️ Anotei em ${porPalpite.map(nomeDe).join(' e ')}.`, porPalpite.length === 1 ? porPalpite[0].id : null);
      return true;
    }
    const aberta = m.grupo === cfg.grupo ? await aberto(m.quem) : null; // logo depois do link: observação do pedido
    if (aberta) {
      await anotar(cfg, aberta, m);
      return true;
    }
    await semVideo(cfg, m, 'De qual vídeo? Responde a prévia dele, ou só me fala o assunto.');
    return true;
  }
  return false;
}

/** Ajustes que ainda não viraram versão. */
const pendentes = (p) => (p.ajustes || []).slice((p.status === 'montando' ? p.ajustes_base : p.ajustes_vistos) || 0).filter((a) => !a.descartado);
const temPendente = (p) => ['ajustar', 'montando', 'erro'].includes(p.status) && !!p.versao && pendentes(p).length > 0;

/** Aprovação em palavras. Com todas as letras e o vídeo certo, aprova; no resto, pede o ✅ respondendo a prévia. */
async function aprovarDito(cfg, p, m, alvos) {
  if (!alvos.length) {
    const ps = await db.all(`SELECT * FROM patrick_pedidos WHERE status = 'previa' ORDER BY id`);
    if (ps.length === 1) await pedirCheck(cfg, ps[0]);
    else await falar(cfg, ps.length ? `Tem ${ps.length} prévias esperando. Reage com ✅ na certa.` : 'Não tem prévia esperando.');
    return;
  }
  const versao = versaoAprovada(m);
  const claro = DISSE_OK.test(m.texto);
  let ok = false;
  // "aprovado os dois", "pode mandar todas": vale quando são exatamente as prévias que estão esperando
  let todas = false;
  if (claro && !p && alvos.length > 1 && TODOS.test(m.texto)) {
    const esperando = await db.all(`SELECT id FROM patrick_pedidos WHERE status = 'previa'`);
    const pedidas = new Set(alvos.filter((a) => a.status === 'previa').map((a) => a.id));
    todas = esperando.length === pedidas.size && esperando.every((x) => pedidas.has(x.id));
  }
  for (const a of alvos.slice(0, 12)) {
    const sabe = todas || a.id === p?.id || numeroEscrito(m.texto, a.id) || falouDo(m.texto, a);
    const saiu = ['aprovado', 'exportando', 'entregue'].includes(a.status) ? a.versao_final || a.versao : null;
    const marcou = (a.id === p?.id && Number(a.previas?.[m.citado])) || null; // a prévia que ele respondeu
    const outra = sabe && ((versao && versao !== saiu) || (claro && marcou && marcou !== saiu));
    if (saiu) ok = outra ? (await aprovarPorTexto(cfg, a, m, false)) || ok : true;
    else if (a.status === 'previa' && !(claro && sabe)) await pedirCheck(cfg, a, versao);
    else if (claro && sabe && (a.status === 'previa' || versao || marcou)) ok = (await aprovarPorTexto(cfg, a, m, false)) || ok;
    else await falar(cfg, aindaNao(a), a.id);
  }
  if (ok) await reagir(m.chave, EMOJI.aprovado);
}

async function aprovarPorTexto(cfg, p, m, reage = true) {
  await anotarMsg(p.id, m.msgId);
  if (passou(p, m)) return false;
  // "aprovado a versão 2" vale a 2, mesmo respondendo a 3
  const dita = versaoAprovada(m);
  const alvo = dita ? Object.entries(p.previas || {}).find(([, v]) => Number(v) === dita)?.[0] : m.citado;
  if (dita && !alvo) {
    await falar(cfg, `${nomeDe(p)} não tem versão ${dita}.`, p.id);
    return false;
  }
  const r = await aprovar(p, alvo, { disse: !!dita, em: m.em });
  const a = (await porId(p.id)) || p;
  const quer = Number(p.previas?.[alvo]) || null;
  const sai = a.versao_final || a.versao;
  const certo = !!r || (['aprovado', 'exportando', 'entregue'].includes(a.status) && (!quer || quer === sai));
  if (reage && certo) await reagir(m.chave, EMOJI.aprovado);
  else if (!certo && !a.avisos?.pc) await falar(cfg, a.status === 'entregue' ? `Já mandei a versão ${sai} de ${nomeDe(p)}. Se quer a ${quer}, escreve *aprovado a versão ${quer}*.` : aindaNao(a), p.id);
  if (r) await contarAprovacao(cfg, p, { ...r, escolha: r.escolha || !!dita });
  return !!r;
}

/** Mensagem que chegou atrasada (o webhook se perdeu num deploy): se depois dela ele já disse outra coisa deste vídeo, vale a mais nova. */
const passou = (p, m) => {
  const sim = !!m?.recuperada && !!m.em && [...(p.ajustes || []).filter((a) => a.de !== 'pc').map((a) => Date.parse(a.em)), Number(p.avisos?.ordem)].some((x) => x > m.em + 1000);
  if (sim) console.log(`[patrick] #${p.id}: ordem atrasada, já tem outra mais nova`);
  return sim;
};

/** "esse bruto é da ref do Natal": a IA diz de qual pedido ele sai e para qual vai. Só mexe quando os dois lados estão claros. */
async function ligarBruto(cfg, p, m, picks, ditos) {
  const brutosDe = (x) => (x?.midias || []).filter((y) => y.papel === 'bruto' && y.msgId);
  const citada = brutosDe(p).find((y) => y.msgId === m.citado);
  const outros = picks.filter((x) => x.id !== p?.id);
  const lados = (citada ? [p, ...outros] : picks.length > 1 ? picks : brutosDe(p).length ? [p, ...outros] : [...outros, p]).filter((x) => x && x.status !== 'cancelado');
  const de = lados.find((x) => brutosDe(x).length);
  const para = lados.find((x) => x !== de && temRefP(x));
  const claro = (x) => !!x && (x.id === p?.id || ditos.includes(x));
  if (!de || !para || !claro(para) || !(claro(de) || !temRefP(de))) {
    await perguntar(cfg, m, 'De qual ref é esse bruto? Responde o bruto com o link dela.');
    return;
  }
  const msgs = citada && de === p ? [citada.msgId] : brutosDe(de).map((y) => y.msgId);
  const nome = brutosDe(de).find((y) => y.msgId === msgs[0])?.fileName;
  if (!(await moverBruto(de, para, msgs, m.quem))) return;
  await anotarMsg(para.id, m.msgId);
  await reagir(m.chave, EMOJI.ligado);
  if (!citada) await falar(cfg, `🔗 ${nome || 'O bruto'} foi para ${nomeDe(para)}.`, para.id);
}

/** ❌ do Mateus na prévia, na mensagem da ref ou na do bruto: descarta o vídeo, sem mensagem nenhuma. Guarda o que era, para tirar o ❌ desfazer. */
async function descartarPorReacao(alvo, grupo, m) {
  let ps = await db.all(
    `SELECT *, (previas ? $1 OR previa_msg_id = $1 OR msg_ids->>0 = $1 OR midias @> $2::jsonb OR avisos->'erro'->>'msg' = $1) AS certo FROM patrick_pedidos
      WHERE status NOT IN ('juntado', 'entregue', 'cancelado')
        AND (previas ? $1 OR previa_msg_id = $1 OR msg_ids ? $1 OR midias @> $2::jsonb) ORDER BY id`,
    [alvo, J([{ msgId: alvo }])]
  );
  // Outra mensagem do pedido: só vale se for a do link da ref (ele pode ter vindo depois do bruto); num ajuste ou conversa, não
  if (ps.some((p) => !p.certo)) {
    const links = linksDe(textoDe(desembrulha((await buscarMsg(alvo))?.message))).map(chaveRef);
    ps = ps.filter((p) => p.certo || (p.ref_url && links.includes(chaveRef(p.ref_url))));
  }
  const varias = ps.length > 1 && ps.every((p) => p.msg_ids?.[0] === alvo && p.ref_url); // mensagem com vários links: o ❌ vale para todas as refs
  if (ps.length > 1 && !varias) {
    // o mesmo bruto em mais de um vídeo: não dá para saber qual
    const cfg = { ...(await lerConfig()), aqui: grupo };
    await falar(cfg, `Esse bruto está em ${ps.length} vídeos. Reage com ❌ na ref ou na prévia do certo.`);
    return;
  }
  for (const p of ps) {
    if (passou(p, m)) continue;
    await setStatus(p.id, 'cancelado', `, trabalhador = NULL, avisos = avisos || $3::jsonb`, [J({ descarte: { msg: alvo, era: p.status }, ordem: quando(m) })]);
    console.log(`[patrick] #${p.id} descartado por reação (era ${p.status})`);
  }
}

/** Tirou o ❌ (ou trocou por outro emoji): o vídeo volta para onde estava. O que já estava aprovado volta como prévia, para aprovar de novo. */
async function desfazerDescarte(alvo, m) {
  const ids = (await db.all(`SELECT * FROM patrick_pedidos WHERE status = 'cancelado' AND avisos->'descarte'->>'msg' = $1`, [alvo])).filter((p) => !passou(p, m)).map((p) => p.id);
  if (!ids.length) return;
  const rs = await db.all(
    `UPDATE patrick_pedidos SET
       status = CASE avisos->'descarte'->>'era'
         WHEN 'montando' THEN CASE WHEN COALESCE(versao, 0) > 0 THEN 'ajustar' ELSE 'novo' END
         WHEN 'casando' THEN 'solto'
         WHEN 'aprovado' THEN 'previa'
         WHEN 'exportando' THEN 'previa'
         ELSE avisos->'descarte'->>'era' END,
       ajustes_vistos = CASE WHEN avisos->'descarte'->>'era' = 'montando' THEN ajustes_base ELSE ajustes_vistos END,
       versao_final = NULL, avisos = (avisos - 'descarte' - 'aprovacao') || $2::jsonb, atualizado_em = CURRENT_TIMESTAMP
     WHERE status = 'cancelado' AND id = ANY($1::int[]) RETURNING id, status`,
    [ids, J({ ordem: quando(m) })]
  );
  for (const r of rs) {
    mexeuNaFila = mexeuNaFila || ['novo', 'ajustar'].includes(r.status);
    console.log(`[patrick] #${r.id} descarte desfeito → ${r.status}`);
  }
}

const daPrevia = (msgId) =>
  db.get(`SELECT * FROM patrick_pedidos WHERE (previas ? $1 OR previa_msg_id = $1) AND status <> 'juntado' ORDER BY id DESC LIMIT 1`, [msgId]);

/** A prévia saiu no grupo e o id dela não foi guardado (o envio estourou o tempo): a legenda diz de qual vídeo e versão ela é. */
async function previaPelaLegenda(msgId) {
  const g = await buscarMsg(msgId);
  const x = g?.key?.fromMe ? textoDe(desembrulha(g.message)).match(/^🎬 Prévia #(\d+)(?: \(versão (\d+))?/u) : null;
  const p = x ? await porId(x[1]) : null;
  const v = Number(x?.[2]) || 1;
  if (!p || p.status === 'juntado' || v > (p.versao || 0)) return null;
  await valeComoPrevia(p.id, msgId, v);
  return porId(p.id);
}

/** Reações do Mateus: ✅ numa prévia = aprovado (tirar antes de o PC começar a exportar desfaz); ❌ = descartar. O resto não faz nada. */
async function tratarReacao(m) {
  if (m.quem !== 'mateus') return;
  const { alvo, emoji } = m.reacao;
  const mexe = XIS.test(emoji) || CHECK.test(emoji);
  const p = (await daPrevia(alvo)) || (mexe ? await previaPelaLegenda(alvo) : null);
  if (XIS.test(emoji)) {
    await descartarPorReacao(alvo, m.grupo, m);
    return;
  }
  await desfazerDescarte(alvo, m);
  if (!p) return;
  if (CHECK.test(emoji)) {
    if (passou(p, m)) return;
    const r = await aprovar((await porId(p.id)) || p, alvo, { porReacao: true, em: m.em }); // relê: o ❌ que ele tirou agora mudou o status
    if (!r) return;
    console.log(`[patrick] #${p.id} aprovado por reação (versão ${r.versao}, era ${p.status}${r.largou ? `, largou ${r.largou} ajuste(s)` : ''})`);
    await contarAprovacao({ ...(await lerConfig()), aqui: m.grupo }, p, r);
    return;
  }
  if (emoji) return;
  // 'aprovado' no WHERE: se o PC já pegou (exportando), não desfaz. O ajuste largado na aprovação volta a valer.
  const desde = `(avisos->'aprovacao'->>'desde')::int`;
  const r = await db.get(
    `UPDATE patrick_pedidos SET
       status = CASE avisos->'aprovacao'->>'era' WHEN 'montando' THEN 'ajustar' ELSE avisos->'aprovacao'->>'era' END,
       ajustes = CASE WHEN ${desde} IS NULL THEN ajustes ELSE ${marcaLargados(desde, `a->>'descartado' = 'aprovacao'`, `a - 'descartado'`)} END,
       ajustes_vistos = COALESCE(${desde}, ajustes_vistos),
       versao_final = (avisos->'aprovacao'->>'final')::int, avisos = avisos - 'aprovacao', atualizado_em = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'aprovado' AND avisos->'aprovacao'->>'msg' = $2 RETURNING status`,
    [p.id, alvo]
  );
  if (r) console.log(`[patrick] #${p.id} aprovação desfeita (tirou a reação) → ${r.status}`);
}

/** O Mateus não quer mais o vídeo: sai da fila (o PC que estiver montando para sozinho). Já entregue não muda. */
async function cancelar(p, m) {
  await anotarMsg(p.id, m.msgId);
  if (['entregue', 'cancelado'].includes(p.status)) {
    await reagir(m.chave, p.status === 'cancelado' ? EMOJI.cancelado : EMOJI.largado); // já saiu: nada a tirar da fila
    return;
  }
  if (passou(p, m)) return;
  await setStatus(p.id, 'cancelado', `, trabalhador = NULL, avisos = avisos || $3::jsonb`, [J({ descarte: { msg: m.msgId, era: p.status }, ordem: quando(m) })]);
  await reagir(m.chave, EMOJI.cancelado);
  console.log(`[patrick] #${p.id} cancelado pelo Mateus`);
}

/** Recado dele num vídeo: observação antes da primeira prévia, ajuste depois. */
async function anotar(cfg, p, m) {
  p = (await porId(p.id)) || p; // o PC pode ter pego o vídeo enquanto a IA lia
  ultimo = { id: p.id, em: Date.now(), texto: m.texto };
  if (p.status === 'cancelado') {
    if (p.avisos?.pc) return; // encerrado pelo PC (ele fez à mão)
    await guardarNoDescartado(p, m);
    await falar(cfg, `${nomeDe(p)} está descartado. Se é pra voltar com ele, responde *volta*.`, p.id);
    return;
  }
  if (['coletando', 'novo', 'solto', 'casando'].includes(p.status)) await addTexto(p.id, m.quem, m.texto, m.msgId, m);
  else await addAjuste(p.id, m.quem, m.texto, m.msgId, m);
  await reagir(m.chave, EMOJI.ajuste);
}

/** Recado num vídeo descartado: fica guardado sem remontar nada (22/12/2026: "descartei e ele me mandou de volta"); vale se ele mandar voltar. */
async function guardarNoDescartado(p, m) {
  if (p.versao) await addAjuste(p.id, m.quem, m.texto, m.msgId, m, true);
  else await addTexto(p.id, m.quem, m.texto, m.msgId, m);
}

/** Frases exatas, respondendo um vídeo: não dependem da IA. */
const fraseExata = (p, t) =>
  CANCELA.test(t) ||
  (p.status === 'cancelado' && VOLTA.test(t)) ||
  (p.status === 'erro' && TENTA.test(t)) ||
  (!!p.versao && aprova(t) && !(p.status === 'entregue' && /final/iu.test(t))) ||
  (!!pedeOriginal(t) && !OUTRO_ASSUNTO.test(t));

async function comando(cfg, p, m) {
  if (m.quem !== 'mateus') {
    await addTexto(p.id, m.quem, m.texto, m.msgId, m); // comentário do Patrick
    return;
  }
  const quer = pedeOriginal(m.texto);
  const ehPedido = m.citado === p.msg_ids?.[0] || (p.midias || []).some((x) => x.msgId === m.citado && x.papel !== 'print' && x.papel !== 'musica') || linksDe(m.citacao?.texto).length > 0;
  const recado = CANCELA.test(m.texto) && m.citado && !ehPedido ? [...(p.ajustes || []), ...(p.textos || [])].find((a) => a.msg === m.citado) : null;
  if (recado) {
    // respondeu um recado dele mesmo: é o recado que sai, não o vídeo
    if (temPendente(p) && pendentes(p).some((a) => a.msg === m.citado)) await largarAjuste(cfg, p, m);
    else if (recado.descartado) await reagir(m.chave, EMOJI.largado);
    else await descartarTudo(cfg, m, [p]);
  } else if (CANCELA.test(m.texto)) await cancelar(p, m);
  else if (p.status === 'cancelado' && VOLTA.test(m.texto)) await reabrir(p, m);
  else if (p.status === 'erro' && TENTA.test(m.texto)) await tentarDeNovo(p, m);
  else if (quer) await marcarOriginal(cfg, p, m, quer);
  else if (p.status === 'entregue' && /final/iu.test(m.texto) && aprova(m.texto)) await marcarOriginal(cfg, p, m, { final: true });
  else if (aprova(m.texto) && p.versao) await aprovarPorTexto(cfg, p, m);
  else await anotar(cfg, p, m);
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

/** Link repetido de um pedido que ainda espera bruto: não abre outro. */
async function refRepetida(link) {
  const abertos = await db.all(`SELECT id, ref_url FROM patrick_pedidos WHERE status = 'coletando' AND ref_url IS NOT NULL ORDER BY id DESC`);
  return abertos.find((x) => chaveRef(x.ref_url) === chaveRef(link)) || null;
}

/** O vídeo da mensagem que ele respondeu: pelo id guardado ou, se o id se perdeu, pelo "Prévia #140" escrito nela. */
async function acharCitado(m) {
  if (!m.citado) return null;
  const p = await porMsg(m.citado);
  if (p) return p;
  const n = String(m.citacao?.texto || '').match(/^(?:🎬 Prévia|⚠️)[^#\n]{0,60}#(\d+)/u);
  const q = n ? await porId(n[1]) : null;
  return q && q.status !== 'juntado' ? q : null;
}

/** Respondeu uma mensagem com vários links: são vários vídeos, e a resposta não diz qual. */
async function variosDa(m) {
  if (!m.citado) return [];
  const ps = await db.all(`SELECT * FROM patrick_pedidos WHERE msg_ids->>0 = $1 AND ref_url IS NOT NULL AND ${VIVOS} AND status <> 'entregue' ORDER BY id`, [m.citado]);
  return ps.length > 1 ? ps : [];
}

/** Link ou vídeo. */
async function tratarMidia(cfg, p, m) {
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
    const vivos = await db.all(`SELECT * FROM patrick_pedidos WHERE ref_url IS NOT NULL AND ${VIVOS} ORDER BY id DESC`);
    const igual = vivos.find((x) => chaveRef(x.ref_url) === chaveRef(m.links[0]));
    if (igual) {
      await anotarMsg(igual.id, m.msgId);
      await juntar(p, igual);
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
    mexeuNaFila = mexeuNaFila || m.midia.tipo !== 'image';
    if (m.midia.tipo !== 'image') await reagir(m.chave, EMOJI.recebido); // foto pode ser só conversa: reage se virar vídeo
    return;
  }
  // Mensagem só com links: cada ref é um vídeo (antes ficava só a primeira)
  const refs = m.midia ? [] : [...new Map(m.links.map((l) => [chaveRef(l), l])).values()];
  const varias = refs.length > 1 && soLinks(m) ? refs : null;
  if (!m.midia && (varias || refs.length === 1)) {
    let novas = 0;
    for (const l of varias || refs) {
      const igual = await refRepetida(l);
      if (igual) await anotarMsg(igual.id, m.msgId);
      else {
        await anexar(cfg, await criar(m.quem), varias ? { ...m, links: [l], texto: l } : m);
        novas++;
      }
    }
    await reagir(m.chave, novas ? EMOJI.recebido : EMOJI.repetido);
    return;
  }
  await anexar(cfg, await criar(m.quem), m);
  await reagir(m.chave, EMOJI.recebido);
}

const textoDoAnexo = (m) => (m.anexo.papel === 'print' ? 'Olha o print que eu mandei.' : `Usa esta música${m.anexo.fileName ? ` (${m.anexo.fileName})` : ''}.`);

async function tratar(cfg, m) {
  cfg = { ...cfg, aqui: m.grupo };
  let p = await acharCitado(m);
  m.varios = p ? await variosDa(m) : [];
  if (m.varios.length) p = null; // o bruto fica solto e o PC vê de qual das refs ele é
  if (m.links.length || m.midia) {
    await tratarMidia(cfg, p, m);
    return;
  }
  // texto solto logo depois do link é observação daquele pedido; na revisão e nos prontos, é conversa
  const aberta = async () => (p || m.grupo !== cfg.grupo ? null : aberto(m.quem));
  const soAnexo = !!m.anexo && !m.texto;
  if (soAnexo) {
    m.texto = textoDoAnexo(m);
    m.soAnexo = true;
  }
  const t = m.texto;
  // respondendo um vídeo, só vale se falar em vídeo ("quantos segundos faltam aqui?" é sobre aquele)
  const faltam = perguntaFalta(t) && (!m.citado || /v[ií]deo/i.test(t));

  if (m.quem !== 'mateus') {
    const a = p || (await aberta());
    if (faltam) await responderFalta(cfg);
    else if (a) await addTexto(a.id, m.quem, t, m.msgId, m); // comentário do Patrick
    return;
  }

  const conf = fresco(confirmar, ASSUNTO_MIN) && confirmar.grupo === m.grupo ? confirmar : null;
  confirmar = null; // o "sim" só vale logo depois da pergunta
  if (!fresco(duvida, ASSUNTO_MIN)) duvida = null;
  if (duvida) duvida.n++;

  if (soAnexo) {
    let a = p || (await aberta());
    // o segundo print, logo depois do ajuste: é do mesmo vídeo
    const mesmo = !a && !m.citado && !duvida && fresco(ultimo, 0.75) && !ultimo.outro && !ultimo.saiu ? await porId(ultimo.id) : null;
    if (mesmo?.versao && mesmo.status !== 'cancelado') a = mesmo;
    if (a) {
      await anotar(cfg, a, m);
      if (a === mesmo) await falar(cfg, `✍️ Anotei em ${nomeDe(a)}.`, a.id);
    } else await semVideo(cfg, m, `De qual vídeo é ${m.anexo.papel === 'print' ? 'esse print' : 'essa música'}? Responde a prévia dele, ou só me fala o assunto.`);
    return;
  }
  if (m.varios.length && CANCELA.test(t)) {
    for (const a of m.varios) await cancelar(a, m);
    return;
  }
  if (p && fraseExata(p, t)) {
    await comando(cfg, p, m);
    return;
  }
  // depois do "De qual vídeo?", ele respondeu a prévia certa com "esse"
  if (p && duvida && soAponta(t, p)) {
    await anotarMsg(p.id, m.msgId);
    await resolverDuvida(cfg, p, m);
    await reagir(m.chave, EMOJI.ajuste);
    return;
  }
  // "Descarto as 8 refs?" → "sim", respondendo a pergunta ou solto
  if (!p && conf && SIM.test(t)) {
    for (const id of conf.ids) {
      const a = await porId(id);
      if (a && !['entregue', 'cancelado', 'juntado'].includes(a.status)) await cancelar(a, m);
    }
    return;
  }
  // "Descartei *Marmita*. Se não era esse, responde *volta*." → "volta" sem marcar a mensagem
  if (!p && !m.citado && VOLTA_SO.test(t)) {
    const a = await db.get(
      `SELECT * FROM patrick_pedidos WHERE status = 'cancelado' AND avisos ? 'descarte' AND atualizado_em > CURRENT_TIMESTAMP - interval '30 minutes' ORDER BY atualizado_em DESC, id DESC LIMIT 1`
    );
    if (a) {
      // descartou vários de uma vez ("Descarto as 8 refs?" → "sim"): voltam todos
      const todos = await db.all(`SELECT * FROM patrick_pedidos WHERE status = 'cancelado' AND avisos->'descarte'->>'msg' = $1 ORDER BY id`, [a.avisos.descarte.msg]);
      for (const x of todos) await reabrir(x, m);
      await falar(cfg, `↩️ Voltei com ${todos.length > 3 ? `os ${todos.length}` : todos.map(nomeDe).join(', ')}.`, todos.length === 1 ? a.id : null);
      return;
    }
  }
  if (!p && duvida) {
    // "De qual vídeo?" → "o do véu de noiva": vale o ajuste que ele já tinha dito
    const vivos = await db.all(`SELECT * FROM patrick_pedidos WHERE versao > 0 AND status NOT IN ('cancelado', 'juntado') ORDER BY id DESC LIMIT 60`);
    let ditos = vivos.filter((x) => (numeroEscrito(t, x.id) || falouDo(t, x)) && soAponta(t, x, true));
    if (ditos.length > 1 && ditos.some((x) => x.status === 'previa')) ditos = ditos.filter((x) => x.status === 'previa');
    if (ditos.length === 1) {
      await anotarMsg(ditos[0].id, m.msgId);
      await resolverDuvida(cfg, ditos[0], { citado: null, citacao: null });
      await falar(cfg, `✍️ Anotei em ${nomeDe(ditos[0])}.`, ditos[0].id);
      return;
    }
  }
  if (!p && !m.citado && APROVA_SO.test(t) && naRevisao(cfg, m)) {
    const ps = await db.all(`SELECT * FROM patrick_pedidos WHERE status = 'previa' ORDER BY id`);
    const acabou = await db.get(`SELECT id FROM patrick_pedidos WHERE status IN ('aprovado', 'exportando', 'entregue') AND (avisos->>'ordem')::bigint > $1 LIMIT 1`, [quando(m) - 2 * 60e3]);
    if (ps.length === 1 && acabou) await pedirCheck(cfg, ps[0]); // acabou de aprovar outro: o "aprovado" pode ser dele
    else if (ps.length === 1) await aprovarPorTexto(cfg, ps[0], m);
    else if (ps.length) await falar(cfg, `Tem ${ps.length} prévias esperando. Reage com ✅ na certa.`);
    else if (cfg.revisao) await falar(cfg, 'Não tem prévia esperando.');
    return;
  }
  if (!p && TENTA.test(t)) {
    const es = await db.all(`SELECT * FROM patrick_pedidos WHERE status = 'erro' ORDER BY id`);
    for (const e of es) await tentarDeNovo(e, m);
    if (es.length) return;
  }

  const fez = await assistente(cfg, p, m);
  if (fez === true) return;

  // Regras fixas: a IA não respondeu, ou era ajuste no vídeo que ele está respondendo.
  if (fez === false && faltam) {
    await responderFalta(cfg);
    return;
  }
  const n = t.match(/#(\d{1,5})\b/) || t.match(/(?:d[oa]|de|v[ií]deo|n[uú]mero)\s+(\d{1,5})\b/iu);
  const pede = fez === false && !!pedeOriginal(t); // "manda o bruto do 134"
  if (p) {
    if (fez === 'nada' && p.versao) return;
    if (duvida && fez === false && !pede) {
      // O robô pediu para responder a prévia, e ele respondeu com outro ajuste ("e tira o texto também"): o que esperava é deste.
      if (repete(t, duvida.ms)) duvida = null;
      else if (duvida.n === 1) {
        const claro = respondeDuvida(t);
        const antes = duvida.ms.map((d) => d.texto).join('; ').slice(0, 120);
        await resolverDuvida(cfg, p, m);
        if (!claro) await falar(cfg, `✍️ Anotei também em ${nomeDe(p)}: ${antes}`, p.id); // dá para ver e corrigir se era de outro
      }
    }
    await comando(cfg, (pede && n && (await porId(n[1]))) || p, m);
    return;
  }
  if (pede) {
    const a = n ? await porId(n[1]) : null;
    if (a) await comando(cfg, a, m);
    else await falar(cfg, 'De qual vídeo? Responde a prévia dele ou diz o número.');
    return;
  }
  const a = await aberta();
  if (a) {
    await addTexto(a.id, m.quem, t, m.msgId, m);
    if (fez === false) await reagir(m.chave, EMOJI.ajuste);
    return;
  }
  // IA fora do ar e nada citado: na revisão, calar deixaria ele achando que foi anotado
  if (fez === false && cfg.revisao && m.grupo === cfg.revisao) await falar(cfg, 'Não consegui entender agora. Responde a prévia do vídeo com o ajuste.');
}

let cadeia = Promise.resolve();
function emSerie(fn) {
  const prox = cadeia.then(fn, fn).catch((e) => console.error('[patrick]', e.message));
  cadeia = prox;
  return prox;
}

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

/** Transcrição da voz, com o assunto do vídeo para acertar nome e gíria (lib/patrick-voz.js). Trocável nos testes. */
let transcrever = (base64, mime, sobre) => require('./patrick-voz').transcrever(base64, mime, sobre);

/** Mensagem de voz vira texto (e segue o caminho do texto escrito). false = não deu pra ouvir (já avisou no grupo). */
async function ouvir(cfg, m) {
  cfg = { ...cfg, aqui: m.grupo };
  const p = await acharCitado(m).catch(() => null);
  let t = null;
  try {
    const sobre = p ? [p.nome, p.resumo, ...(p.ajustes || []).slice(-2).map((a) => `ele já pediu: ${a.texto}`)].filter(Boolean).join('. ') : '';
    const audio = await audioPelaEvolution(cfg, m).catch(() => audioPelaEvolution(cfg, m)); // a mídia às vezes demora a ficar pronta
    t = await transcrever(audio, m.audio.mime, sobre.slice(0, 900));
  } catch (e) {
    console.error('[patrick] áudio:', e.message);
  }
  t = String(t || '').replace(/\s+/g, ' ').trim();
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

/** true = esta chamada fica com a mensagem. Já lida, não vale de novo; a que parou no meio tem mais uma chance depois de 5 min. */
async function pegarMsg(id) {
  if (!id) return true;
  const r = await db.get(
    `INSERT INTO patrick_lidas (id) VALUES ($1)
     ON CONFLICT (id) DO UPDATE SET em = CURRENT_TIMESTAMP, vezes = patrick_lidas.vezes + 1
       WHERE NOT patrick_lidas.feita AND patrick_lidas.vezes < 2 AND patrick_lidas.em < CURRENT_TIMESTAMP - interval '5 minutes'
     RETURNING id`,
    [id]
  );
  return !!r;
}

/**
 * Uma mensagem do grupo, na ordem em que chegou: a voz começa a ser ouvida na hora, mas só é tratada depois das anteriores.
 * Devolve { m, ok } ou null (não é do grupo, não é deles ou já foi lida). `refazer` = reprocessar: não olha se já foi lida.
 */
const lendo = new Set(); // ids em andamento: a fila pode passar de 5 min (envio lento), e o recuperar() não pode repetir
function receber(cfg, item, { refazer = false, recuperada = false } = {}) {
  const m = lerMensagem(item, cfg);
  if (!m || (m.msgId && lendo.has(m.msgId))) return null;
  if (!m.quem) {
    lembrarDesconhecido(m.candidatos);
    if (!recuperada) console.log('[patrick] ignorado: remetente fora da lista');
    return null;
  }
  m.recuperada = recuperada;
  if (m.msgId) lendo.add(m.msgId);
  const minha = refazer
    ? Promise.resolve(true)
    : pegarMsg(m.msgId).catch((e) => {
        console.error('[patrick] marcar como lida:', e.message);
        return true;
      });
  const ouvindo = m.audio ? minha.then((sim) => sim && ouvir(cfg, m)) : null;
  const saida = { m, ok: false };
  return emSerie(async () => {
    if (!(await minha)) return;
    if (recuperada) console.log(`[patrick] mensagem que não tinha chegado: ${m.reacao ? `reação ${m.reacao.emoji}` : m.midia ? 'arquivo' : m.audio ? 'áudio' : m.texto.slice(0, 80)}`);
    mexeuNaFila = false; // o aviso de PC desligado é só do que esta mensagem mexeu
    if (!ouvindo || (await ouvindo)) {
      if (m.reacao) await tratarReacao(m);
      else await tratar(cfg, m);
      await avisarPcFora({ ...cfg, aqui: m.grupo });
      saida.ok = true;
    }
    if (m.msgId) await db.run(`UPDATE patrick_lidas SET feita = true WHERE id = $1`, [m.msgId]);
  }).then(() => {
    lendo.delete(m.msgId);
    return saida;
  });
}

/** Chamado pelo webhook da Evolution com o corpo inteiro. Nunca lança. */
async function onWebhook(body) {
  try {
    const itens = itensDoWebhook(body);
    if (!itens.length) return;
    if (!itens.some((it) => String(it?.key?.remoteJid || '').endsWith('@g.us'))) return;
    const cfg = await lerConfig();
    if (!cfg.grupo) return;
    await Promise.all(itens.map((it) => receber(cfg, it)));
  } catch (e) {
    console.error('[patrick] webhook:', e.message);
  }
}

const RECUPERA_H = 12;
const CONVERSA_VELHA_MS = 30 * 60e3;
/** Sem link, sem arquivo, sem voz, sem responder nada e sem ser reação: conversa. Respondida horas depois, só confunde. */
const soConversa = (cfg, x) => {
  const m = lerMensagem(x, cfg);
  return !!m && !m.reacao && !m.midia && !m.audio && !m.anexo && !m.citado && !m.links.length;
};
/**
 * Mensagem que não chegou pelo webhook (servidor reiniciando num deploy, queda): olha o que está guardado dos três grupos e trata, na ordem,
 * o que ninguém leu. Roda ao ligar e a cada 5 min (server.js). Nunca lança.
 */
async function recuperar() {
  try {
    if (!evo.evolutionReady()) return { achei: 0 };
    const cfg = await lerConfig();
    if (!cfg.grupo) return { achei: 0 };
    // Primeira vez: só vale o que chegar daqui para a frente (o servidor antigo ainda lê por alguns minutos, sem marcar)
    await db.run(`INSERT INTO patrick_config (chave, valor) VALUES ('leitura', $1::jsonb) ON CONFLICT (chave) DO NOTHING`, [J({ desde: Date.now() + 3 * 60e3 })]);
    const { valor } = await db.get(`SELECT valor FROM patrick_config WHERE chave = 'leitura'`);
    const de = Math.max(Number(valor?.desde) || 0, Date.now() - RECUPERA_H * 3600e3);
    const ate = Date.now() - 60e3; // a que acabou de chegar está com o webhook
    if (de >= ate) return { achei: 0 };
    const achadas = [];
    for (const remoteJid of new Set([cfg.grupo, cfg.revisao, cfg.prontos].filter(Boolean))) {
      const where = { key: { remoteJid }, messageTimestamp: { gte: new Date(de).toISOString(), lte: new Date(ate).toISOString() } };
      for (let page = 1; page <= 5; page++) {
        const { lista, paginas } = await acharMsgs(where, { page, offset: 100 });
        achadas.push(...lista);
        if (page >= paginas) break;
      }
    }
    const dele = achadas.filter((x) => x?.key?.id && !x.key.fromMe);
    const ids = dele.map((x) => String(x.key.id));
    const marcas = new Map((await db.all(`SELECT id, (feita OR vezes >= 2 OR em >= CURRENT_TIMESTAMP - interval '5 minutes') AS lida FROM patrick_lidas WHERE id = ANY($1::text[])`, [ids])).map((x) => [x.id, x.lida]));
    // Sem marca nenhuma, mas já num vídeo: quem leu foi uma versão antiga do robô (voltaram o código por um tempo). Não repete.
    const semMarca = ids.filter((id) => !marcas.has(id));
    const noVideo = new Set(!semMarca.length ? [] : (await db.all(`SELECT DISTINCT x.id FROM patrick_pedidos, jsonb_array_elements_text(msg_ids) AS x(id) WHERE x.id = ANY($1::text[])`, [semMarca])).map((x) => x.id));
    const velha = (x) => Date.now() - (numero(x.messageTimestamp) || 0) * 1000 > CONVERSA_VELHA_MS && soConversa(cfg, x);
    const faltam = dele.filter((x) => !marcas.get(String(x.key.id)) && !noVideo.has(String(x.key.id)) && !velha(x))
      .sort((a, b) => (numero(a.messageTimestamp) || 0) - (numero(b.messageTimestamp) || 0));
    const rs = await Promise.all(faltam.map((x) => receber(cfg, x, { recuperada: true })));
    await db.run(`DELETE FROM patrick_lidas WHERE em < CURRENT_TIMESTAMP - interval '30 days'`);
    return { achei: rs.filter((x) => x?.ok).length };
  } catch (e) {
    console.error('[patrick] recuperar:', e.message);
    return { achei: 0, erro: e.message };
  }
}

/** Reprocessa mensagens do grupo que já passaram (ex.: áudios de antes de o grupo entender voz). */
async function reprocessar(ids) {
  await garantirTabelas();
  const cfg = await lerConfig();
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const lista = (Array.isArray(ids) ? ids : []).map(String).filter(Boolean).slice(0, 20);
  if (!lista.length) throw Object.assign(new Error('faltam os ids'), { status: 400 });
  const out = [];
  for (const id of lista) {
    const it = await buscarMsg(id);
    const m = it ? lerMensagem(it, cfg) : null;
    if (!m || !m.quem || m.reacao) {
      out.push({ id, ok: false, motivo: it ? 'não é do Mateus/Patrick ou está vazia' : 'não achei' });
      continue;
    }
    const r = await receber(cfg, it, { refazer: true });
    out.push(r?.ok ? { id, ok: true, texto: r.m.texto } : { id, ok: false, motivo: 'não consegui ouvir' });
  }
  return { resultados: out };
}

// ---------------------------------------------------------------- lado do PC

function vista(p, tarefa) {
  if (!p) return null;
  const vale = (l) => (l || []).filter((a) => !a.descartado); // o que ele largou não chega ao PC
  return {
    id: p.id,
    tarefa,
    status: p.status,
    remetente: p.remetente,
    formato: p.formato || null,
    ref_url: p.ref_url,
    midias: (p.midias || []).map((x, n) => ({ n, ...x })),
    textos: p.textos || [],
    ajustes: vale(p.ajustes),
    ajustes_novos_desde: vale((p.ajustes || []).slice(0, p.ajustes_base || 0)).length,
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
    soltos: soltos.map((s) => ({ ...vista(s, 'casar'), nao_e: s.avisos?.nao_e || [], pista: s.avisos?.pista || '' })),
    // pastas que não servem para dizer "repetido" (mandar de novo depois de cancelar é querer fazer)
    cancelados: (await db.all(`SELECT id FROM patrick_pedidos WHERE status = 'cancelado'`)).map((x) => x.id),
    refs: refs.map((r) => ({ ...vista(r, 'ref'), tem_bruto: (r.midias || []).some((x) => x.papel === 'bruto') }))
  };
}

/**
 * O PC pede trabalho: aprovado (exportar) > casar > ajustar > novo. Montagem sem sinal há 20 min volta pra fila.
 * so = 'exportar': só o final aprovado, para ele sair enquanto outro vídeo está sendo montado.
 */
async function proximo(deviceId, { so } = {}) {
  await garantirTabelas();
  pcVivo();
  if (so === 'exportar') {
    const a = await db.get(
      `UPDATE patrick_pedidos SET status = 'exportando', trabalhador = $1, heartbeat_em = CURRENT_TIMESTAMP, nota = NULL, atualizado_em = CURRENT_TIMESTAMP
        WHERE id = (SELECT id FROM patrick_pedidos WHERE status = 'aprovado' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
      [String(deviceId || '')]
    );
    return vista(a, 'exportar');
  }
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
       ajustes_vistos = CASE WHEN status = 'exportando' THEN ajustes_vistos ELSE ajustes_base END,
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
        ORDER BY CASE WHEN status = 'aprovado' THEN 0 WHEN avisos ? 'primeiro' THEN 1 WHEN formato = 'lance' THEN 2 WHEN status = 'ajustar' THEN 3 ELSE 4 END, id
        LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [String(deviceId || ''), ESPERA_AJUSTE_S, ESPERA_NOVO_S, ESPERA_AJUSTE_LANCE_S]
  );
  if (!p) return null;
  const v = vista(p, p.status === 'exportando' ? 'exportar' : 'montar');
  // o que o Claude anotou da ref ao minerar ("é da virada passada: escreva 2027")
  v.recado_ref = await db.get(`SELECT info->>'recado' AS t FROM patrick_refs WHERE pedido = $1`, [p.id]).then((x) => x?.t || null, () => null);
  return v;
}

/** O PC religou (reinício de propósito ou depois de cair): o que estava com ele volta pra fila na hora, sem esperar os 20 min. */
async function liberar(deviceId) {
  await garantirTabelas();
  pcVivo();
  const dev = String(deviceId || '');
  const enviando = [...saindo.keys()].map((k) => Number(k.split(':')[1])); // já chegou inteiro aqui e está indo para o grupo: termina sozinho
  const soltos = await db.all(
    `UPDATE patrick_pedidos SET status = 'solto', trabalhador = NULL WHERE status = 'casando' AND trabalhador = $1 RETURNING id`,
    [dev]
  );
  const pedidos = await db.all(
    `UPDATE patrick_pedidos SET
       status = CASE WHEN status = 'exportando' THEN 'aprovado' WHEN versao > 0 THEN 'ajustar' ELSE 'novo' END,
       ajustes_vistos = CASE WHEN status = 'exportando' THEN ajustes_vistos ELSE ajustes_base END,
       atualizado_em = CURRENT_TIMESTAMP - interval '1 hour',
       nota = 'o PC reiniciou; recomeçando'
     WHERE status IN ('montando', 'exportando') AND trabalhador = $1 AND id <> ALL($2::int[])
     RETURNING id`,
    [dev, enviando]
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
 * o PC marca a versão escolhida e o trabalhador exporta e manda o arquivo como sempre. Só pedido em 'previa'
 * (ou 'entregue' com deNovo: manda outra vez o final que está na pasta do pedido).
 */
async function aprovarPc(id, { versao, deNovo } = {}) {
  await garantirTabelas();
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  if (p.status !== 'previa' && !(deNovo === true && p.status === 'entregue')) throw Object.assign(new Error(`#${id} está ${p.status}; só prévia`), { status: 409 });
  const v = versao == null ? p.versao : Number(versao);
  if (!Number.isInteger(v) || v < 1 || v > (p.versao || 0)) throw Object.assign(new Error(`versão ${versao} não existe (última: ${p.versao})`), { status: 400 });
  const antiga = v < p.versao ? v : null;
  await setStatus(p.id, 'aprovado', ', versao_final = $3, trabalhador = NULL', [antiga]);
  // no grupo, só o ✅ na prévia aprovada
  const cfg = await lerConfig();
  const alvo = Object.entries(p.previas || {}).find(([, x]) => Number(x) === v)?.[0] || p.previa_msg_id;
  if (alvo) await reagir((await buscarMsg(alvo))?.key || { remoteJid: cfg.revisao || cfg.grupo, id: alvo, fromMe: true }, EMOJI.aprovado);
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
  await setStatus(p.id, 'cancelado', `, trabalhador = NULL, nota = $3, avisos = avisos || '{"pc": true}'::jsonb`, [String(motivo || 'cancelado pelo PC').slice(0, 300)]);
  return { ok: true, era: p.status };
}

/** "Não achei a ref": responde o próprio bruto, para ele ver qual é e responder ali mesmo com o link. */
async function perguntarRef(cfg, s, texto) {
  const b = (s.midias || []).find((x) => x.papel === 'bruto' && x.msgId);
  try {
    if (!b) throw new Error('sem a mensagem do bruto');
    await citarMidia(cfg, s, b, texto);
  } catch (e) {
    console.error('[patrick] perguntar a ref:', e.message);
    await falar(nosBrutos(cfg), `${texto} (${nomeBruto(s)})`, s.id);
  }
}

/**
 * A montagem viu que um bruto do pedido é de OUTRO vídeo: ele volta a ficar solto e procura a ref entre as que esperam bruto. Sem nenhuma
 * esperando, o grupo é perguntado (e ele tenta de novo quando chegar ref nova). `todos` = nenhum bruto servia e nada foi montado: a ref
 * volta a esperar o dela, mas só se quem ligou os dois foi o casar. O que o Mateus ligou, só ele desliga.
 */
async function soltarBruto(id, deviceId, { arquivos, motivo, motivos, todos } = {}) {
  const p = await doTrabalhador(id, deviceId, ['montando']);
  const nomes = (Array.isArray(arquivos) ? arquivos : []).map(String);
  const brutos = (p.midias || []).filter((x) => x.papel === 'bruto');
  const sai = brutos.filter((x) => nomes.includes(x.fileName));
  if (!sai.length) throw Object.assign(new Error('nenhum bruto com esse nome'), { status: 400 });
  const ids = sai.map((x) => x.msgId);
  const vazio = sai.length === brutos.length;
  if (vazio) {
    const doCasar = await db.all(`SELECT DISTINCT x.id FROM patrick_pedidos, jsonb_array_elements_text(msg_ids) AS x(id) WHERE status = 'juntado' AND avisos->>'casou' = $1 AND x.id = ANY($2::text[])`, [String(p.id), ids]);
    if (todos !== true || !temRefP(p) || p.versao || doCasar.length < new Set(ids).size) throw Object.assign(new Error('o pedido não pode ficar sem bruto'), { status: 409 });
  }
  await db.run(`UPDATE patrick_pedidos SET midias = $2::jsonb, msg_ids = $3::jsonb WHERE id = $1`, [
    p.id, J((p.midias || []).filter((x) => !ids.includes(x.msgId))), J((p.msg_ids || []).filter((x) => !ids.includes(x)))
  ]);
  const cfg = await lerConfig();
  const esperando = (await refsCandidatas()).filter((r) => r.status === 'coletando' && r.id !== p.id);
  for (const m of sai) {
    const pista = String(motivos?.[m.fileName] || motivo || '').slice(0, 200);
    const nota = `não é do #${p.id}${pista ? `: ${pista}` : ''}`;
    let o = await db.get(`SELECT * FROM patrick_pedidos WHERE status = 'juntado' AND msg_ids ? $1 ORDER BY id LIMIT 1`, [m.msgId]);
    if (!o) o = await db.get(`INSERT INTO patrick_pedidos (remetente, status, midias, msg_ids) VALUES ($1, 'solto', $2::jsonb, $3::jsonb) RETURNING *`, [m.de || p.remetente, J([m]), J([m.msgId])]);
    const nao_e = [...new Set([...(o.avisos?.nao_e || []), p.id])];
    const procura = esperando.some((r) => !nao_e.includes(r.id));
    await setStatus(o.id, 'solto', ", trabalhador = NULL, casar_tentado_em = CURRENT_TIMESTAMP, nota = $3, avisos = (avisos - 'semref' - 'casou') || $4::jsonb", [nota, J({ nao_e, pista })]);
    if (procura) await db.run(`UPDATE patrick_pedidos SET casar_tentado_em = NULL, atualizado_em = CURRENT_TIMESTAMP - interval '1 hour' WHERE id = $1`, [o.id]);
    else if (await marcarAviso(o.id, 'semref')) await perguntarRef(cfg, await porId(o.id), `❓ Esse bruto não é de ${nomeDe(p)}, e não achei a ref dele. Responde aqui com o link.`);
  }
  if (vazio) await setStatus(p.id, 'coletando', ', trabalhador = NULL, heartbeat_em = NULL, nota = $3', ['o bruto que chegou era de outro vídeo']);
  return { soltos: sai.map((x) => x.fileName) };
}

async function doTrabalhador(id, deviceId, statuses) {
  pcVivo();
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
  // o ajuste que não virou versão continua novo: "tenta de novo" ou outro ajuste refaz com ele junto
  const r = await db.get(
    `UPDATE patrick_pedidos SET status = 'erro', nota = $2, avisos = avisos || $4::jsonb, atualizado_em = CURRENT_TIMESTAMP,
       ajustes_vistos = CASE WHEN status = 'montando' THEN ajustes_base ELSE ajustes_vistos END WHERE id = $1 AND status = $3 RETURNING id`,
    [p.id, n, p.status, J({ erro: { era: p.status } })]
  );
  if (!r) return;
  const msg = await falar(cfg, `⚠️ ${rotulo(p)}: não consegui ${p.status === 'exportando' ? 'mandar o final' : 'montar'} (${n}). Responde aqui com *tenta de novo* ou com o ajuste.`, p.id);
  if (msg) await db.run(`UPDATE patrick_pedidos SET avisos = avisos || $2::jsonb WHERE id = $1 AND status = 'erro'`, [p.id, J({ erro: { era: p.status, msg } })]);
}

/** A internet do PC caiu no meio do envio e ele tentou de novo: recebe o resultado do que já está saindo, sem mandar duas vezes. */
const saindo = new Map(); // 'previa:12' → promessa
function umEnvioSo(chave, fn) {
  if (!saindo.has(chave)) saindo.set(chave, fn().finally(() => saindo.delete(chave)));
  return saindo.get(chave);
}

const previa = (id, ...resto) => umEnvioSo(`previa:${Number(id)}`, () => mandarPrevia(id, ...resto));
async function mandarPrevia(id, deviceId, buf, fileName, headline, mudei) {
  const p = await doTrabalhador(id, deviceId, ['montando']);
  const cfg = await lerConfig();
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const versao = (p.versao || 0) + 1;
  const linha = (x, n) => String(x || '').replace(/[*\s]+/g, ' ').trim().slice(0, n);
  const r = await mandarMidia(daRevisao(cfg), buf.toString('base64'), {
    mediatype: 'video',
    mime: 'video/mp4',
    fileName: fileName || `previa ${p.id}.mp4`,
    caption: legendaPrevia(p, versao, {
      alt: (p.ajustes || []).slice(p.ajustes_base || 0, p.ajustes_vistos || 0).find((a) => a.alternativa),
      headline: p.formato === 'lance' ? linha(headline, 200) : '',
      mudei: versao > 1 ? linha(mudei, 110) : '',
      pendente: (p.ajustes || []).slice(p.ajustes_vistos || 0).some((a) => !a.descartado)
    })
  });
  const msgId = idDe(r);
  // Decide com o que está no banco agora: ajuste, ✅ ou descarte dele durante o envio (até 1 min) vale, e não era visto
  const f = await db.get(
    `UPDATE patrick_pedidos SET
       status = CASE WHEN status <> 'montando' THEN status WHEN ${TEM_NOVO} THEN 'ajustar' ELSE 'previa' END,
       versao = $2, previa_msg_id = COALESCE($3, previa_msg_id),
       previas = CASE WHEN $3::text IS NULL THEN previas ELSE previas || jsonb_build_object($3::text, $2::int) END,
       versao_final = CASE WHEN status = 'montando' THEN NULL ELSE versao_final END,
       avisos = CASE WHEN status = 'montando' THEN avisos - 'aprovacao' - 'primeiro' - 'erro' ELSE avisos END,
       nota = NULL, atualizado_em = CURRENT_TIMESTAMP
     WHERE id = $1 RETURNING status`,
    [p.id, versao, msgId]
  );
  if (ultimo && ultimo.id !== p.id) ultimo.outro = true;
  await anotarMsg(p.id, msgId);
  return { status: f?.status || 'previa', versao };
}

/** ✅ na mensagem da ref quando o final sai: no grupo de refs e brutos, o que está sem ✅ é o que falta. */
async function carimbarRef(p) {
  if (!p.ref_url) return;
  for (const id of (p.msg_ids || []).slice(0, 8)) {
    const g = await buscarMsg(id);
    if (!g || (g.key?.fromMe && p.avisos?.ref_msg !== id) || !linksDe(textoDe(desembrulha(g.message))).some((l) => chaveRef(l) === chaveRef(p.ref_url))) continue;
    // mensagem com vários links: o ✅ sai quando o último vídeo dela ficar pronto
    const falta = await db.get(
      `SELECT 1 AS x FROM patrick_pedidos WHERE msg_ids ? $1 AND id <> $2 AND ref_url <> $3 AND status NOT IN ('entregue', 'cancelado', 'juntado') LIMIT 1`,
      [id, p.id, p.ref_url]
    );
    if (!falta) await reagir(g.key, EMOJI.aprovado);
    return;
  }
}

/** Nome do arquivo final vindo do PC ("23-12 Natal.mp4"), sem nada que o WhatsApp ou o Windows estranhem. */
const nomeFinal = (nome, id) => {
  const n = String(nome || '').replace(/\.mp4$/i, '').replace(/[^\p{L}\p{N} _-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return `${n || `${id} ptk`}.mp4`;
};

const final = (id, ...resto) => umEnvioSo(`final:${Number(id)}`, () => mandarFinal(id, ...resto));
/** arquivo = bytes do mp4 ou { url } (vídeo grande: a Evolution busca pelo link). */
async function mandarFinal(id, deviceId, arquivo, nome) {
  const p = await doTrabalhador(id, deviceId, ['exportando']);
  const cfg = await lerConfig();
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  // Pedido dele (15/12/2026): só o arquivo, sem nada escrito.
  const porLink = !Buffer.isBuffer(arquivo);
  const r = await mandarMidia(cfg.prontos || cfg.grupo, porLink ? null : arquivo.toString('base64'), {
    ...(porLink ? { url: arquivo.url } : {}),
    mediatype: 'document',
    mime: 'video/mp4',
    fileName: nomeFinal(nome, p.id),
    caption: ''
  });
  // ajuste que ele mandou enquanto o final saía: refaz em vez de se perder
  const f = await db.get(
    `UPDATE patrick_pedidos SET status = CASE WHEN status <> 'exportando' THEN status WHEN ${TEM_NOVO} THEN 'ajustar' ELSE 'entregue' END,
       nota = NULL, entregue_em = CURRENT_TIMESTAMP, atualizado_em = CURRENT_TIMESTAMP,
       avisos = (CASE WHEN status = 'exportando' THEN avisos - 'aprovacao' - 'primeiro' - 'erro' ELSE avisos END) || $2::jsonb
     WHERE id = $1 RETURNING status`,
    [p.id, J({ final: idDe(r) })]
  );
  if (ultimo?.id === p.id) ultimo.saiu = true;
  await anotarMsg(p.id, idDe(r));
  if (cfg.prontos) await carimbarRef(p);
  return { status: f?.status || 'entregue' };
}

/**
 * Resultado do 'casar': [{ solto, pedido | null, motivo }]. Junta os que deram certo, devolve o resto pra 'solto'
 * (nova tentativa só quando chegar ref ou bruto novo) e pergunta a ref respondendo o próprio bruto.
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
    const alvo = r?.pedido && !(s.avisos?.nao_e || []).includes(Number(r.pedido)) ? await porId(r.pedido) : null; // nao_e: a montagem já viu que não é
    if (alvo && temRefP(alvo) && !['cancelado', 'juntado', 'solto', 'casando'].includes(alvo.status)) {
      const fim = await juntar(s, alvo);
      await db.run(`UPDATE patrick_pedidos SET avisos = avisos || $2::jsonb WHERE id = $1`, [s.id, J({ casou: alvo.id })]);
      juntados++;
      if (!(await ligar(s))) achados.push(`• ${nomeBruto(s)} → #${alvo.id}${fim === 'ajuste' ? ' (bruto novo: refaço a prévia)' : ''}`);
    } else {
      await db.run(
        `UPDATE patrick_pedidos SET status = 'solto', trabalhador = NULL, casar_tentado_em = CURRENT_TIMESTAMP, nota = $2 WHERE id = $1`,
        [s.id, String(r?.motivo || erroMsg || 'não achei a ref').slice(0, 300)]
      );
      if (!soFoto(s) && (await marcarAviso(s.id, 'semref'))) perguntar.push(s); // foto solta pode ser só conversa: não pergunta
    }
  }
  const partes = [];
  if (achados.length) partes.push(`🔗 Achei a ref:\n${achados.join('\n')}`);
  const porque = erroMsg ? ` (${String(erroMsg).slice(0, 120)})` : '';
  if (perguntar.length > 3) {
    const nomes = perguntar.map(nomeBruto).join(', ');
    partes.push(`${erroMsg ? `⚠️ Não consegui ver de qual ref são` : '❓ Não achei a ref de'} ${perguntar.length} brutos: ${nomes}${porque}. Responde cada um com o link da ref.`);
  } else {
    for (const s of perguntar) {
      await perguntarRef(cfg, s, erroMsg ? `⚠️ Não consegui ver de qual ref é esse bruto${porque}. Responde aqui com o link dela.` : '❓ Não achei a ref desse bruto. Responde aqui com o link dela.');
    }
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
  recuperar,
  mandarRefs,
  _setTranscrever: (f) => {
    transcrever = f;
  },
  sinal,
  dados,
  _setEntender: (f) => {
    entender = f;
  },
  _setPausa: (ms) => {
    pausaEnvio = ms;
  },
  _pcParado: (min) => {
    pcEm = Date.now() - min * 60e3;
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
  _puro: { lerMensagem, itensDoWebhook, desembrulha, midiaDe, linksDe, candidatosRemetente, casa, normId, aprova, APROVA_SO, CANCELA, TENTA, VOLTA, VOLTA_SO, COMECA_APONTANDO, repete, versaoAprovada, pedeOriginal, nomeFinal, perguntaFalta, textoFalta, falouDo, soAponta, destino },
  _reset: () => {
    tabelasOk = false;
    cfgCache = null;
    cadeia = Promise.resolve();
    conversa = [];
    lendo.clear();
    ultimo = null;
    duvida = null;
    confirmar = null;
    reagi.clear();
    pcVivo();
    mexeuNaFila = false;
  }
};
