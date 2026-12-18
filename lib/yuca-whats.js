/**
 * Pedidos de vídeo do Yuca pelo grupo do WhatsApp (15/12/2026), mesma mecânica do grupo do Patrick (lib/patrick-whats.js).
 *
 * No grupo (Mateus, Yuca e o número do Jarvis) chega o link do Drive com os brutos e a música (arquivo de áudio).
 * O PC do Mateus pega o pedido (routes/yuca.js, token de aparelho), corta, legenda no After e devolve a prévia no grupo.
 * O Mateus responde a prévia com "aprovado" (o PC manda o arquivo final) ou com o ajuste (o PC refaz).
 *
 * Config em yuca_config ('whats') = { grupo, mateus: [ids], yuca: [ids] }; ids = número ou …@lid. Resto é ignorado.
 * Ele manda tudo "na bagunça" (Mateus, 15/12/2026): cada link do Drive sem citar nada é um vídeo (pedido 'novo');
 * música e recado sem citar nada ficam 'solto' (o Jarvis reage ✅ na música). Quando o grupo fica 2 min quieto, o PC
 * pega cada pedido junto com as músicas e recados do lote; descobre a música de cada Drive pelo som (alinhar_musica.py)
 * e o Claude decide de qual vídeo é cada recado.
 *
 * Status: coletando → novo → montando → previa → (ajustar → montando → previa)* → aprovado → exportando → entregue
 *         (+ erro, cancelado). Só o Mateus aprova, ajusta ou cancela.
 *
 * A mídia NÃO passa pelo servidor: guardamos só a mensagem (url + mediaKey) e o PC baixa direto do WhatsApp.
 */
const db = require('./db');
const evo = require('./evolution');

const ESPERA_NOVO_S = 120; // pedido completo espera 2 min parado (pode chegar recado ou outro arquivo) antes de o PC pegar
const ESPERA_AJUSTE_S = 60; // ajuste espera 1 min (ele costuma mandar em 2 ou 3 mensagens)
const PC_SUMIU_MIN = 20; // sem sinal do PC por 20 min no meio de uma montagem → volta pra fila
const ABERTO_MIN = 15; // link e vídeo do mesmo remetente em até 15 min entram no mesmo pedido

const APROVA = /^\s*(✅|👍|aprovad[oa]s?|aprovo|aprova|pode mandar|manda (o )?final|t[aá] aprovad[oa]|ok,? pode mandar)(?=$|[\s!.,])/iu;
const MAS = /\b(mas|s[oó]|tira|muda|troca|ajusta|corrige|menos|mais|coloca|p[oõ]e)\b/i; // "aprovado, mas tira o emoji" é ajuste
const CANCELA = /^\s*(cancela|cancelar|cancelad[oa])(?=$|[\s!.,])/i;
const aprova = (t) => APROVA.test(t) && !MAS.test(t);
const VIDEO_EXT = /\.(mov|mp4|m4v|hevc|mkv|avi|webm)$/i;
const AUDIO_EXT = /\.(wav|mp3|m4a|aac|flac|ogg|opus|aif|aiff)$/i;
const CAMPOS_MIDIA = [
  'url', 'directPath', 'mediaKey', 'mimetype', 'fileName', 'fileLength', 'fileSha256', 'fileEncSha256',
  'mediaKeyTimestamp', 'seconds', 'width', 'height', 'ptt'
];

let tabelasOk = false;
async function garantirTabelas() {
  if (tabelasOk) return;
  await db.run(`
    CREATE TABLE IF NOT EXISTS yuca_pedidos (
      id SERIAL PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'coletando',
      remetente TEXT,
      drive_url TEXT,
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
  await db.run(`CREATE INDEX IF NOT EXISTS idx_yuca_pedidos_status ON yuca_pedidos (status)`);
  await db.run(`
    CREATE TABLE IF NOT EXISTS yuca_config (
      chave TEXT PRIMARY KEY,
      valor JSONB NOT NULL,
      atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  // Vídeo mandado direto no grupo antes do conserto de 18/12/2026 ficou 'solto': vira pedido (só os das últimas 6 h).
  await db.run(
    `UPDATE yuca_pedidos SET status = 'novo', atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'
      WHERE status = 'solto' AND midias @> '[{"papel":"bruto"}]'::jsonb AND criado_em > CURRENT_TIMESTAMP - interval '6 hours'`
  );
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
async function lerConfig(forcar = false) {
  if (!forcar && cfgCache && Date.now() - cfgEm < 60 * 1000) return cfgCache;
  await garantirTabelas();
  const row = await db.get(`SELECT valor FROM yuca_config WHERE chave = 'whats'`);
  const v = row?.valor || {};
  cfgCache = {
    grupo: /@g\.us$/i.test(String(v.grupo || '')) ? String(v.grupo) : '',
    mateus: listaIds(v.mateus),
    yuca: listaIds(v.yuca)
  };
  cfgEm = Date.now();
  return cfgCache;
}

async function salvarConfig({ grupo, mateus, yuca }) {
  const g = String(grupo || '').trim();
  if (g && !/@g\.us$/i.test(g)) throw Object.assign(new Error('grupo precisa terminar em @g.us'), { status: 400 });
  const atual = await lerConfig(true);
  const novo = {
    grupo: g || atual.grupo,
    mateus: mateus !== undefined ? listaIds(mateus) : atual.mateus,
    yuca: yuca !== undefined ? listaIds(yuca) : atual.yuca
  };
  await db.run(
    `INSERT INTO yuca_config (chave, valor, atualizado_em) VALUES ('whats', $1::jsonb, CURRENT_TIMESTAMP)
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

/** Áudio (a música: arquivo de áudio ou áudio do WhatsApp) ou vídeo (bruto mandado direto, sem Drive). */
function midiaDe(msg) {
  const doc = msg.documentMessage || null;
  const vid = msg.videoMessage || null;
  const aud = msg.audioMessage || null;
  const m = doc || vid || aud;
  if (!m) return null;
  const mime = String(m.mimetype || '');
  const nome = String(m.fileName || '');
  let tipo;
  let papel;
  if (doc) {
    tipo = 'document';
    if (/^audio\//i.test(mime) || AUDIO_EXT.test(nome)) papel = 'musica';
    else if (/^video\//i.test(mime) || VIDEO_EXT.test(nome)) papel = 'bruto';
    else return null;
  } else if (vid) {
    tipo = 'video';
    papel = 'bruto';
  } else {
    tipo = 'audio';
    papel = 'musica';
  }
  const meta = {};
  for (const c of CAMPOS_MIDIA) if (m[c] != null) meta[c] = m[c];
  return { tipo, papel, voz: !!aud?.ptt, mime, fileName: nome || null, bytes: numero(m.fileLength), meta };
}

function linksDe(t) {
  return (String(t || '').match(/https?:\/\/[^\s<>"']+/gi) || []).map((u) => u.replace(/[),.;!?]+$/, ''));
}

/** Mensagem do grupo → o que importa pro pedido (sem banco). null = não é do grupo / é nossa / vazia. */
function lerMensagem(item, cfg) {
  const k = item?.key || {};
  if (!cfg?.grupo || String(k.remoteJid || '') !== cfg.grupo) return null;
  if (k.fromMe) return null;
  const cands = candidatosRemetente(item);
  const quem = casa(cands, cfg.mateus) ? 'mateus' : casa(cands, cfg.yuca) ? 'yuca' : null;
  const msg = desembrulha(item.message);
  const texto = textoDe(msg);
  const midia = midiaDe(msg);
  if (!texto && !midia) return null;
  return {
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
  return db.get(`SELECT * FROM yuca_pedidos WHERE id = $1`, [Number(id)]);
}

async function porMsg(msgId) {
  if (!msgId) return null;
  return db.get(`SELECT * FROM yuca_pedidos WHERE msg_ids ? $1 ORDER BY id DESC LIMIT 1`, [msgId]);
}

async function anotarMsg(id, msgId) {
  if (!msgId) return;
  await db.run(
    `UPDATE yuca_pedidos SET msg_ids = msg_ids || $2::jsonb WHERE id = $1 AND NOT (msg_ids ? $3)`,
    [id, J([msgId]), msgId]
  );
}

async function addTexto(id, quem, texto, msgId) {
  if (!texto) return;
  await db.run(
    `UPDATE yuca_pedidos SET textos = textos || $2::jsonb, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
    [id, J([{ de: quem, texto: texto.slice(0, 2000), em: agoraIso() }])]
  );
  await anotarMsg(id, msgId);
}

async function addAjuste(id, quem, texto, msgId) {
  await db.run(
    `UPDATE yuca_pedidos SET ajustes = ajustes || $2::jsonb, atualizado_em = CURRENT_TIMESTAMP,
       status = CASE WHEN status IN ('montando', 'exportando') THEN status ELSE 'ajustar' END
     WHERE id = $1`,
    [id, J([{ de: quem, texto: texto.slice(0, 2000), em: agoraIso() }])]
  );
  await anotarMsg(id, msgId);
}

async function setStatus(id, status, extra = '') {
  await db.run(`UPDATE yuca_pedidos SET status = $2, atualizado_em = CURRENT_TIMESTAMP ${extra} WHERE id = $1`, [id, status]);
}

async function marcarAviso(id, chave) {
  const r = await db.get(
    `UPDATE yuca_pedidos SET avisos = avisos || $2::jsonb WHERE id = $1 AND NOT (avisos ? $3) RETURNING id`,
    [id, J({ [chave]: true }), chave]
  );
  return !!r; // true = primeira vez
}

/** Pedido coletando/novo do mesmo remetente, mexido há pouco. */
async function aberto(quem) {
  return db.get(
    `SELECT * FROM yuca_pedidos WHERE remetente = $1 AND status IN ('coletando', 'novo')
       AND atualizado_em > CURRENT_TIMESTAMP - $2::int * interval '1 minute'
     ORDER BY id DESC LIMIT 1`,
    [quem, ABERTO_MIN]
  );
}

async function criar(quem, status = 'coletando') {
  return db.get(`INSERT INTO yuca_pedidos (remetente, status) VALUES ($1, $2) RETURNING *`, [quem, status]);
}

/** Reação na mensagem (✅ = recebido), pra não encher o grupo de texto. */
async function reagir(chave, emoji) {
  if (!chave?.id) return;
  try {
    await evoCall(`/message/sendReaction/${process.env.EVOLUTION_INSTANCE}`, {
      method: 'POST',
      body: { key: { remoteJid: chave.remoteJid, fromMe: false, id: chave.id, ...(chave.participant ? { participant: chave.participant } : {}) }, reaction: emoji }
    });
  } catch (e) {
    console.error('[yuca] reação:', e.message);
  }
}

// ---------------------------------------------------------------- grupo

async function falar(cfg, texto, pedidoId) {
  try {
    const r = await evo.sendText(cfg.grupo, texto);
    const id = r?.key?.id ? String(r.key.id) : null;
    if (id && pedidoId) await anotarMsg(pedidoId, id);
    return id;
  } catch (e) {
    console.error('[yuca] falar no grupo:', e.message);
    return null;
  }
}

// ---------------------------------------------------------------- mensagem do grupo → pedido

async function anexar(cfg, p, m) {
  const id = p.id;
  await anotarMsg(id, m.msgId);
  const soLink = m.links.length && m.texto.replace(/https?:\/\/[^\s<>"']+/gi, '').trim() === '';
  if (m.texto && !soLink) await addTexto(id, m.quem, m.texto, null);

  if (m.links.length) {
    if (!p.drive_url) {
      await db.run(`UPDATE yuca_pedidos SET drive_url = $2, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`, [id, m.links[0]]);
    } else if (m.links[0] !== p.drive_url && soLink) {
      await addTexto(id, m.quem, `Outro link: ${m.links[0]}`, null);
    }
  }

  let papel = null;
  if (m.midia) {
    papel = m.midia.papel;
    const item = {
      msgId: m.msgId,
      papel,
      tipo: m.midia.tipo,
      mime: m.midia.mime,
      fileName: m.midia.fileName,
      bytes: m.midia.bytes,
      de: m.quem,
      em: agoraIso(),
      meta: m.midia.meta
    };
    await db.run(
      `UPDATE yuca_pedidos SET midias = midias || $2::jsonb, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
      [id, J([item])]
    );
    if (m.midia.voz && (await marcarAviso(id, 'voz'))) {
      await falar(cfg, `⚠️ #${id}: essa música veio como *áudio de voz*, que o WhatsApp comprime. Se der, manda o arquivo (📎 → Documento). Se não mandar, eu uso esse mesmo.`, id);
    }
  }

  const atual = await porId(id);
  const midias = atual.midias || [];
  const temDrive = !!atual.drive_url;
  const temBruto = midias.some((x) => x.papel === 'bruto');

  // Pedido que já virou prévia: música, Drive ou bruto novo é ajuste.
  if (['previa', 'ajustar', 'erro', 'entregue', 'montando', 'aprovado'].includes(atual.status)) {
    if (!papel && m.links.length) {
      await addAjuste(id, m.quem, `Drive novo: ${m.links[0]}${soLink ? '' : ` (${m.texto})`}`, null);
      await falar(cfg, `🔧 #${id}: link novo anotado, refaço a prévia com ele.`, id);
    }
    if (papel) {
      const nome = m.midia.fileName || (papel === 'musica' ? 'áudio' : 'vídeo');
      const oque = papel === 'musica' ? 'Música nova' : 'Bruto novo';
      await addAjuste(id, m.quem, `${oque} (${nome}): usar no lugar ${papel === 'musica' ? 'da anterior' : 'do anterior'}.${m.texto ? ` Obs.: ${m.texto}` : ''}`, null);
      await falar(cfg, `🔧 #${id}: ${oque.toLowerCase()} anotad${papel === 'musica' ? 'a' : 'o'}, refaço a prévia.`, id);
    }
    return;
  }

  // Drive (ou vídeo) basta: a música vem do lote, achada pelo som no PC. Sem mensagem: a reação ✅ já avisou.
  if (atual.status === 'coletando' && (temDrive || temBruto)) await setStatus(id, 'novo');
}

async function comando(cfg, p, m) {
  const id = p.id;
  if (m.quem === 'mateus' && CANCELA.test(m.texto)) {
    await anotarMsg(id, m.msgId);
    if (['entregue', 'cancelado'].includes(p.status)) return;
    await setStatus(id, 'cancelado');
    await falar(cfg, `❌ #${id} cancelado.`, id);
    return;
  }
  if (['coletando', 'novo', 'solto'].includes(p.status) || m.quem !== 'mateus') {
    await addTexto(id, m.quem, m.texto, m.msgId); // observação (ou comentário do Yuca)
    return;
  }
  if (aprova(m.texto)) {
    await anotarMsg(id, m.msgId);
    if (p.status === 'previa') {
      await setStatus(id, 'aprovado');
      await falar(cfg, `✅ #${id} aprovado. O arquivo final chega aqui.`, id);
    }
    return; // aprovado/exportando/entregue: nada a fazer
  }
  if (p.status === 'cancelado') return;
  await addAjuste(id, m.quem, m.texto, m.msgId);
  await falar(
    cfg,
    p.status === 'montando' ? `🔧 #${id}: ajuste anotado, entra logo depois desta montagem.` : `🔧 #${id}: ajuste anotado.`,
    id
  );
}

async function tratar(cfg, m) {
  let p = m.citado ? await porMsg(m.citado) : null;

  if (m.links.length || m.midia) {
    if (p && m.links.length && ['entregue', 'cancelado', 'erro'].includes(p.status)) p = null; // Drive novo = pedido novo
    if (p && p.status !== 'solto') {
      await anexar(cfg, p, m);
      if (m.midia) await reagir(m.chave, '✅');
      return;
    }
    // Sem citar nada: cada link é um vídeo; música (ou vídeo) sozinha fica solta pro PC descobrir de qual Drive é.
    if (m.links.length) {
      const resto = m.texto.replace(/https?:\/\/[^\s<>"']+/gi, '').trim();
      for (const [k, link] of m.links.entries()) {
        const novo = await criar(m.quem);
        await anexar(cfg, novo, { ...m, links: [link], texto: k === 0 ? m.texto : link, midia: k === 0 ? m.midia : null, msgId: k === 0 ? m.msgId : null });
        if (k > 0 && resto) await addTexto(novo.id, m.quem, resto, null);
      }
      await reagir(m.chave, '✅');
      return;
    }
    // Vídeo sozinho no grupo (sem Drive) é um vídeo: pedido normal (18/12/2026, ficava solto e ninguém montava).
    const s = await criar(m.quem, m.midia && m.midia.papel === 'bruto' ? 'coletando' : 'solto');
    await anexar(cfg, s, m);
    await reagir(m.chave, '✅');
    return;
  }

  if (!p) {
    if (m.quem === 'mateus' && aprova(m.texto)) {
      const ps = await db.all(`SELECT * FROM yuca_pedidos WHERE status = 'previa' ORDER BY id`);
      if (ps.length > 1) {
        await falar(cfg, `Tem ${ps.length} prévias esperando (${ps.map((x) => `#${x.id}`).join(', ')}). Responde a prévia certa com *aprovado*.`);
        return;
      }
      p = ps[0] || null;
    }
    if (!p) {
      // recado sem citar nada: fica solto e vai junto pro PC com os pedidos do mesmo lote
      const s = await criar(m.quem, 'solto');
      await addTexto(s.id, m.quem, m.texto, m.msgId);
      return;
    }
  }
  await comando(cfg, p, m);
}

let cadeia = Promise.resolve();
function emSerie(fn) {
  const prox = cadeia.then(fn, fn).catch((e) => console.error('[yuca]', e.message));
  cadeia = prox;
  return prox;
}

/** Chamado pelo webhook da Evolution com o corpo inteiro. Nunca lança. */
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
        console.log('[yuca] ignorado: remetente fora da lista');
        continue;
      }
      await emSerie(() => tratar(cfg, m));
    }
  } catch (e) {
    console.error('[yuca] webhook:', e.message);
  }
}

// ---------------------------------------------------------------- lado do PC

function vista(p, tarefa) {
  if (!p) return null;
  return {
    id: p.id,
    tarefa,
    status: p.status,
    remetente: p.remetente,
    drive_url: p.drive_url,
    midias: (p.midias || []).map((x, n) => ({ n, ...x })),
    textos: p.textos || [],
    ajustes: p.ajustes || [],
    ajustes_novos_desde: p.ajustes_base || 0,
    versao: p.versao || 0,
    sessao: p.sessao || null,
    criado_em: p.criado_em
  };
}

/**
 * O que veio "na bagunça" perto deste pedido: músicas (de qualquer linha, solta ou de outro pedido, de 1 dia antes até
 * 1 h depois) pro PC testar pelo som, e recados soltos de até 30 min antes/depois.
 */
async function lote(p) {
  const rows = await db.all(
    `SELECT * FROM yuca_pedidos WHERE status <> 'cancelado'
        AND criado_em BETWEEN $1::timestamp - interval '1 day' AND $1::timestamp + interval '1 hour' ORDER BY id`,
    [p.criado_em]
  );
  const musicas = [];
  const recados = [];
  for (const r of rows) {
    (r.midias || []).forEach((x, n) => {
      if (x.papel === 'musica') musicas.push({ de: r.id, n, ...x });
    });
    const perto = Math.abs(new Date(r.criado_em) - new Date(p.criado_em)) < 30 * 60e3;
    if (r.status === 'solto' && perto) for (const t of r.textos || []) recados.push(t);
  }
  return { musicas, recados };
}

/** O PC pede trabalho: aprovado (exportar) > ajustar > novo. Montagem sem sinal há 20 min volta pra fila. */
async function proximo(deviceId) {
  await garantirTabelas();
  await db.run(
    `UPDATE yuca_pedidos SET
       status = CASE WHEN status = 'exportando' THEN 'aprovado' WHEN versao > 0 THEN 'ajustar' ELSE 'novo' END,
       ajustes_vistos = ajustes_base,
       atualizado_em = CURRENT_TIMESTAMP - interval '1 hour',
       nota = 'o PC parou no meio; recomeçando'
     WHERE status IN ('montando', 'exportando')
       AND (heartbeat_em IS NULL OR heartbeat_em < CURRENT_TIMESTAMP - $1::int * interval '1 minute')`,
    [PC_SUMIU_MIN]
  );
  const p = await db.get(
    `UPDATE yuca_pedidos SET
       status = CASE WHEN status = 'aprovado' THEN 'exportando' ELSE 'montando' END,
       ajustes_base = CASE WHEN status = 'aprovado' THEN ajustes_base ELSE ajustes_vistos END,
       ajustes_vistos = CASE WHEN status = 'aprovado' THEN ajustes_vistos ELSE jsonb_array_length(ajustes) END,
       trabalhador = $1, heartbeat_em = CURRENT_TIMESTAMP, nota = NULL, atualizado_em = CURRENT_TIMESTAMP
     WHERE id = (
       SELECT id FROM yuca_pedidos
        WHERE status = 'aprovado'
           OR (status = 'ajustar' AND atualizado_em < CURRENT_TIMESTAMP - $2::int * interval '1 second')
           OR (status = 'novo' AND NOT EXISTS (
                 SELECT 1 FROM yuca_pedidos q WHERE q.status IN ('coletando', 'solto', 'novo')
                    AND q.atualizado_em > CURRENT_TIMESTAMP - $3::int * interval '1 second'))
        ORDER BY CASE status WHEN 'aprovado' THEN 0 WHEN 'ajustar' THEN 1 ELSE 2 END, id
        LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [String(deviceId || ''), ESPERA_AJUSTE_S, ESPERA_NOVO_S]
  );
  if (!p) return null;
  return { ...vista(p, p.status === 'exportando' ? 'exportar' : 'montar'), lote: await lote(p) };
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
  await doTrabalhador(id, deviceId, ['montando', 'exportando']);
  await db.run(
    `UPDATE yuca_pedidos SET heartbeat_em = CURRENT_TIMESTAMP, nota = COALESCE($2, nota), sessao = COALESCE($3, sessao)
     WHERE id = $1`,
    [Number(id), nota ? String(nota).slice(0, 500) : null, sessao ? String(sessao).slice(0, 100) : null]
  );
}

async function erro(id, deviceId, nota) {
  const p = await doTrabalhador(id, deviceId, ['montando', 'exportando']);
  const cfg = await lerConfig();
  const n = String(nota || 'erro sem detalhe').slice(0, 300);
  await db.run(`UPDATE yuca_pedidos SET status = 'erro', nota = $2, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`, [p.id, n]);
  await falar(cfg, `⚠️ #${p.id}: não consegui ${p.status === 'exportando' ? 'mandar o final' : 'montar'} (${n}). Responde esta mensagem com *tenta de novo* ou com o ajuste.`, p.id);
}

async function previa(id, deviceId, buf, fileName) {
  const p = await doTrabalhador(id, deviceId, ['montando']);
  const cfg = await lerConfig();
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const versao = (p.versao || 0) + 1;
  const pendente = (p.ajustes || []).length > (p.ajustes_vistos || 0);
  const legenda =
    `🎬 Prévia #${p.id}${versao > 1 ? ` (versão ${versao})` : ''}. Responde este vídeo com *aprovado* ou com o que mudar.` +
    (pendente ? '\nJá tem ajuste anotado depois desta montagem: refaço em seguida.' : '');
  const r = await evo.sendWhatsAppMedia(cfg.grupo, buf.toString('base64'), {
    mediatype: 'video',
    mime: 'video/mp4',
    fileName: fileName || `previa ${p.id}.mp4`,
    caption: legenda
  });
  const msgId = r?.key?.id ? String(r.key.id) : null;
  await db.run(
    `UPDATE yuca_pedidos SET status = $2, versao = $3, previa_msg_id = COALESCE($4, previa_msg_id),
       nota = NULL, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`,
    [p.id, pendente ? 'ajustar' : 'previa', versao, msgId]
  );
  await anotarMsg(p.id, msgId);
  return { status: pendente ? 'ajustar' : 'previa', versao };
}

async function final(id, deviceId, buf) {
  const p = await doTrabalhador(id, deviceId, ['exportando']);
  const cfg = await lerConfig();
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  // Pedido dele (15/12/2026): só o arquivo, sem nada escrito.
  const r = await evo.sendWhatsAppMedia(cfg.grupo, buf.toString('base64'), {
    mediatype: 'document',
    mime: 'video/mp4',
    fileName: `${p.id} yuca.mp4`,
    caption: ''
  });
  await setStatus(p.id, 'entregue', ', nota = NULL');
  await anotarMsg(p.id, r?.key?.id ? String(r.key.id) : null);
  return { status: 'entregue' };
}

/**
 * Entrega feita pelo PC fora da fila (16/12/2026: "manda a prévia + o vídeo em arquivo no grupo"):
 * tipo 'previa' = vídeo que dá pra responder (aprovado/ajuste); tipo 'arquivo' = documento yuca.mp4, sem texto.
 */
async function lerPeloPc(id) {
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  return { pedido: vista(p, null) };
}

async function entregarPeloPc(id, buf, tipo) {
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  const cfg = await lerConfig();
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  if (tipo === 'arquivo') {
    const r = await evo.sendWhatsAppMedia(cfg.grupo, buf.toString('base64'), { mediatype: 'document', mime: 'video/mp4', fileName: 'yuca.mp4', caption: '' });
    await anotarMsg(p.id, r?.key?.id ? String(r.key.id) : null);
    return { ok: true };
  }
  const versao = (p.versao || 0) + 1;
  const r = await evo.sendWhatsAppMedia(cfg.grupo, buf.toString('base64'), {
    mediatype: 'video', mime: 'video/mp4', fileName: `previa ${p.id}.mp4`,
    caption: `🎬 Prévia #${p.id}${versao > 1 ? ` (versão ${versao})` : ''}. Responde este vídeo com *aprovado* ou com o que mudar.`
  });
  const msgId = r?.key?.id ? String(r.key.id) : null;
  await db.run(`UPDATE yuca_pedidos SET status = 'previa', versao = $2, previa_msg_id = COALESCE($3, previa_msg_id), nota = NULL,
     ajustes_vistos = COALESCE(jsonb_array_length(ajustes), 0), atualizado_em = CURRENT_TIMESTAMP WHERE id = $1`, [p.id, versao, msgId]);
  await anotarMsg(p.id, msgId);
  return { ok: true, versao };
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
  const chave = { document: 'documentMessage', video: 'videoMessage', audio: 'audioMessage' }[m.tipo] || 'documentMessage';
  const base = String(process.env.EVOLUTION_URL || '').replace(/\/+$/, '');
  const res = await fetch(`${base}/chat/getBase64FromMediaMessage/${process.env.EVOLUTION_INSTANCE}`, {
    method: 'POST',
    headers: { apikey: process.env.EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
    body: J({ message: { key: { id: m.msgId, remoteJid: cfg.grupo, fromMe: false }, message: { [chave]: m.meta } }, convertToMp4: false }),
    signal: AbortSignal.timeout(180000)
  });
  const j = await res.json().catch(() => ({}));
  const b64 = j?.base64 || j?.data?.base64;
  if (!res.ok || !b64) throw Object.assign(new Error(j?.message || `Evolution ${res.status}`), { status: 502 });
  return { buf: Buffer.from(String(b64).replace(/^data:[^;]+;base64,/, ''), 'base64'), mime: m.mime, fileName: m.fileName };
}

/** Cancela pelo PC (teste, ou pedido que entrou errado), sem falar no grupo. */
async function cancelarPeloPc(id) {
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  await setStatus(p.id, 'cancelado', ", nota = 'cancelado pelo PC'");
  return { ok: true, id: p.id };
}

async function reabrirPeloPc(id) {
  const p = await porId(id);
  if (!p) throw Object.assign(new Error('pedido não existe'), { status: 404 });
  await db.run(`UPDATE yuca_pedidos SET status = 'novo', nota = NULL, atualizado_em = CURRENT_TIMESTAMP - INTERVAL '10 minutes' WHERE id = $1`, [p.id]);
  return { ok: true, id: p.id };
}

async function listar(limite = 20) {
  await garantirTabelas();
  const rows = await db.all(`SELECT * FROM yuca_pedidos ORDER BY id DESC LIMIT $1`, [Math.min(Number(limite) || 20, 100)]);
  return rows.map((p) => ({
    id: p.id,
    status: p.status,
    remetente: p.remetente,
    drive_url: p.drive_url,
    musicas: (p.midias || []).filter((x) => x.papel === 'musica').length,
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
 * Yuca = a única pessoa que sobra (nenhuma = grupo de teste). Guarda o id do WhatsApp (…@lid) e o número de cada um.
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
  const yuca = [];
  let outros = 0;
  for (const x of info?.participants || []) {
    const ids = listaIds([x.id, x.phoneNumber, x.jid, x.lid].filter(Boolean));
    if (dono && casa(ids, [dono])) continue;
    if (casa(ids, [mateusNum])) mateus.push(...ids);
    else {
      yuca.push(...ids);
      outros++;
    }
  }
  if (!mateus.length) throw Object.assign(new Error('o número do Mateus não está no grupo'), { status: 409 });
  // 0 = grupo de teste só com o Mateus (ele faz os dois papéis); rodar de novo quando o Yuca entrar
  if (outros > 1) throw Object.assign(new Error(`o grupo tem ${outros} pessoas além do Mateus e do Jarvis; precisa ser só o Yuca`), { status: 409 });
  return salvarConfig({ grupo: g, mateus, yuca });
}

async function avisarGrupo(texto) {
  const cfg = await lerConfig(true);
  if (!cfg.grupo) throw Object.assign(new Error('grupo não configurado'), { status: 503 });
  const id = await falar(cfg, String(texto || '').slice(0, 3000));
  if (!id) throw Object.assign(new Error('falha ao mandar no grupo'), { status: 502 });
  return { ok: true, msgId: id };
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
  // "mateus" = o número dele (1º de WHATSAPP_ALLOWED_PHONES), pra criar o grupo de teste sem digitar número
  const lista = (Array.isArray(participantes) ? participantes : [participantes]).map((x) => (String(x).toLowerCase() === 'mateus' ? evo.phonesAllowed()[0] : x));
  const nums = listaIds(lista).filter((x) => !x.endsWith('@lid'));
  if (!nums.length) throw Object.assign(new Error('sem participantes'), { status: 400 });
  const j = await evoCall(`/group/create/${inst}`, { method: 'POST', body: { subject: String(assunto || 'Vídeos do Yuca').slice(0, 100), participants: nums } });
  return { id: j?.id || j?.groupJid || null, assunto: j?.subject || assunto };
}

module.exports = {
  onWebhook,
  lerConfig,
  salvarConfig,
  configAuto,
  desconhecidos: () => [...desconhecidos],
  proximo,
  sinal,
  erro,
  previa,
  final,
  midiaPelaEvolution,
  listar,
  cancelarPeloPc,
  reabrirPeloPc,
  entregarPeloPc,
  lerPeloPc,
  grupos,
  avisarGrupo,
  descricaoGrupo,
  criarGrupo,
  garantirTabelas,
  // puros (testes)
  _puro: { lerMensagem, itensDoWebhook, desembrulha, midiaDe, linksDe, candidatosRemetente, casa, normId, aprova, CANCELA },
  _reset: () => {
    tabelasOk = false;
    cfgCache = null;
    cadeia = Promise.resolve();
  }
};
