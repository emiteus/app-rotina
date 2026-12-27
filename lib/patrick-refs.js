/**
 * Painel de refs do Patrick (página /refs/): as refs que o Claude minera esperam aqui o Aprovar ou o Reprovar do Mateus, em vez de encher o
 * grupo. Aprovou: 8 s depois (o tempo do Desfazer) o link vai para o grupo Refs e brutos e vira pedido. Reprovou uma que já está no grupo: o
 * pedido é cancelado. O ❌ dado no grupo e o bruto que chegou aparecem sozinhos, porque a situação vem de patrick_pedidos.
 */
const db = require('./db');
const P = require('./patrick-whats');

const ESPERA_S = 8;
const PRESO_MIN = 2; // servidor reiniciou no meio do envio: outra tentativa depois disso (mandarRefs não repete link vivo)
const COD = /^[\w-]{5,20}$/;
const JA_CHEGOU = 'O bruto dessa já chegou. Para descartar, reage com ❌ no grupo.';
const falha = (msg, status) => Object.assign(new Error(msg), { status });

let tabelaOk = null;
function garantirTabela() {
  return (tabelaOk ||= (async () => {
    await P.garantirTabelas();
    await db.run(`
      CREATE TABLE IF NOT EXISTS patrick_refs (
        cod TEXT PRIMARY KEY,
        ordem SERIAL,
        info JSONB NOT NULL DEFAULT '{}'::jsonb,
        video BYTEA,
        capa BYTEA,
        resposta TEXT,
        antes TEXT,
        desfaz BOOLEAN NOT NULL DEFAULT false,
        respondida_em TIMESTAMPTZ,
        pedido INTEGER,
        tarefa TEXT,
        tarefa_em TIMESTAMPTZ,
        tarefa_erro TEXT,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  })().catch((e) => { tabelaOk = null; throw e; }));
}

const CAMPOS = `r.cod, r.info, r.resposta, r.desfaz, r.respondida_em, r.pedido, r.tarefa, r.tarefa_em, r.tarefa_erro, p.status AS st,
  (SELECT count(*)::int FROM jsonb_array_elements(p.midias) m WHERE m->>'papel' = 'bruto') AS brutos`;
const vivo = (r) => !!r.st && r.st !== 'cancelado';
const andou = (r) => vivo(r) && (r.st !== 'coletando' || r.brutos > 0);
const uma = (cod) => db.get(`SELECT ${CAMPOS} FROM patrick_refs r LEFT JOIN patrick_pedidos p ON p.id = r.pedido WHERE r.cod = $1`, [String(cod || '')]);

function vista(r) {
  const lugar = r.tarefa ? r.resposta : r.st === 'cancelado' ? 'reprovada' : r.resposta || (andou(r) ? 'aprovada' : 'ver');
  let aviso = '';
  if (r.tarefa) aviso = r.tarefa_erro || (r.tarefa === 'mandar' ? 'Indo para o grupo' : 'Tirando da fila');
  else if (lugar === 'reprovada') aviso = r.resposta === 'reprovada' ? '' : 'Você descartou no grupo';
  else if (vivo(r)) aviso = r.st === 'entregue' ? 'Vídeo pronto' : andou(r) ? 'O bruto já chegou' : lugar === 'ver' ? 'Já está no grupo' : 'No grupo, esperando o bruto';
  const i = r.info || {};
  return {
    cod: r.cod, nome: i.nome || r.cod, assunto: i.assunto || '', tema: i.tema || '', conta: i.conta || '', curtidas: Number(i.curtidas) || 0,
    postado: i.postado || '', ate: i.ate || '', dura: Number(i.dura) || 0, lugar, aviso, erro: !!r.tarefa_erro, travada: andou(r)
  };
}

async function listar() {
  await garantirTabela();
  return (await db.all(`SELECT ${CAMPOS} FROM patrick_refs r LEFT JOIN patrick_pedidos p ON p.id = r.pedido WHERE r.video IS NOT NULL ORDER BY r.ordem`)).map(vista);
}

async function responder(cod, acao) {
  await garantirTabela();
  const r = await uma(cod);
  if (!r) throw falha('não achei essa ref', 404);
  if (acao === 'aprovar' || acao === 'reprovar') {
    if (acao === 'reprovar' && andou(r)) throw falha(JA_CHEGOU, 409);
    const tarefa = acao === 'aprovar' ? (vivo(r) ? null : 'mandar') : vivo(r) ? 'cancelar' : null;
    await db.run(
      `UPDATE patrick_refs SET antes = resposta, resposta = $2, desfaz = true, respondida_em = CURRENT_TIMESTAMP, tarefa = $3::text, tarefa_erro = NULL,
         tarefa_em = CASE WHEN $3::text IS NULL THEN NULL ELSE CURRENT_TIMESTAMP + $4::int * interval '1 second' END WHERE cod = $1`,
      [r.cod, acao === 'aprovar' ? 'aprovada' : 'reprovada', tarefa, ESPERA_S]
    );
  } else if (acao === 'desfazer') {
    const ok = await db.get(
      `UPDATE patrick_refs SET resposta = antes, antes = NULL, desfaz = false, tarefa = NULL, tarefa_em = NULL, tarefa_erro = NULL WHERE cod = $1 AND desfaz RETURNING cod`,
      [r.cod]
    );
    if (!ok) throw falha('Não deu tempo de desfazer.', 409);
  } else if (acao === 'tentar' && r.tarefa) {
    await db.run(`UPDATE patrick_refs SET tarefa_erro = NULL, tarefa_em = CURRENT_TIMESTAMP WHERE cod = $1 AND tarefa IS NOT NULL`, [r.cod]);
  } else throw falha('pedido incompleto', 400);
  agendar();
}

/** Faz o que venceu, uma por vez, na ordem dos cliques. Pegar já empurra o prazo: dois servidores no meio de um deploy não mandam a mesma. */
let correndo = null;
function trabalhar() {
  return (correndo ||= (async () => {
    await garantirTabela();
    for (;;) {
      const t = await db.get(
        `UPDATE patrick_refs SET desfaz = false, tarefa_em = CURRENT_TIMESTAMP + $1::int * interval '1 minute'
          WHERE cod = (SELECT cod FROM patrick_refs WHERE tarefa IS NOT NULL AND tarefa_erro IS NULL AND tarefa_em <= CURRENT_TIMESTAMP
                        ORDER BY tarefa_em LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING cod, tarefa`,
        [PRESO_MIN]
      );
      if (!t) return;
      await fazer(t);
    }
  })().finally(() => { correndo = null; }));
}

async function fazer({ cod, tarefa }) {
  try {
    const r = await uma(cod);
    let pedido = r.pedido;
    if (tarefa === 'mandar') {
      const f = ((await P.mandarRefs([`https://www.instagram.com/reel/${cod}/`])).refs || [])[0];
      if (!f?.id) throw new Error(f?.erro || 'não saiu no grupo');
      pedido = f.id;
      await P.dados(pedido, { nome: r.info?.nome, resumo: r.info?.assunto }).catch((e) => console.error('[patrick-refs] nome:', e.message));
    } else {
      if (andou(r)) throw falha(JA_CHEGOU, 409);
      if (vivo(r)) await P.cancelarPc(pedido, { motivo: 'reprovada no painel de refs' });
    }
    // clicou no outro botão enquanto esta corria: vale o último clique
    await db.run(
      `UPDATE patrick_refs SET pedido = $2::int, tarefa_erro = NULL, tarefa_em = CURRENT_TIMESTAMP,
         tarefa = CASE WHEN $3 = 'mandar' AND resposta = 'reprovada' THEN 'cancelar' WHEN $3 = 'cancelar' AND resposta = 'aprovada' THEN 'mandar' END WHERE cod = $1`,
      [cod, pedido, tarefa]
    );
    console.log(`[patrick-refs] ${tarefa} ${cod} #${pedido}`);
  } catch (e) {
    console.error(`[patrick-refs] ${tarefa} ${cod}:`, e.message);
    const msg = e.message === JA_CHEGOU ? JA_CHEGOU : tarefa === 'mandar' ? 'Não saiu no grupo' : 'Não consegui tirar da fila';
    await db.run(`UPDATE patrick_refs SET tarefa_erro = $3 WHERE cod = $1 AND tarefa = $2`, [cod, tarefa, msg]);
  }
}

let relogio = null;
/** acorda na hora da próxima tarefa; no boot, retoma o que o reinício deixou para trás */
async function agendar() {
  try {
    await garantirTabela();
    const p = await db.get(`SELECT greatest(0, extract(epoch FROM min(tarefa_em) - CURRENT_TIMESTAMP)) AS s FROM patrick_refs WHERE tarefa IS NOT NULL AND tarefa_erro IS NULL`);
    clearTimeout(relogio);
    if (p?.s == null) return;
    relogio = setTimeout(() => trabalhar().catch((e) => console.error('[patrick-refs]', e.message)).finally(agendar), Number(p.s) * 1000 + 100);
    relogio.unref?.();
  } catch (e) { console.error('[patrick-refs] agendar:', e.message); }
}

/** Ref nova, mandada pelo PC (scripts/patrick/refs-painel/adicionar.py). Só aparece no painel depois que o vídeo chega. */
async function guardar(cod, corpo = {}) {
  await garantirTabela();
  if (!COD.test(cod)) throw falha('código inválido', 400);
  const i = corpo.info || {}, info = {};
  for (const k of ['nome', 'assunto', 'tema', 'conta', 'postado', 'ate', 'recado']) if (i[k]) info[k] = String(i[k]).slice(0, 600);
  for (const k of ['curtidas', 'dura']) if (Number(i[k]) > 0) info[k] = Number(i[k]);
  if (!info.nome || !info.assunto) throw falha('falta o nome ou o assunto', 400);
  const capa = Buffer.from(String(corpo.capa || ''), 'base64');
  if (capa[0] !== 0xff || capa[1] !== 0xd8) throw falha('a capa tem que ser jpg', 400);
  const r = await db.get(
    `INSERT INTO patrick_refs (cod, info, capa, pedido, resposta) VALUES ($1, $2::jsonb, $3, $4, $5)
      ON CONFLICT (cod) DO UPDATE SET info = EXCLUDED.info, capa = EXCLUDED.capa RETURNING video IS NOT NULL AS video`,
    [cod, JSON.stringify(info), capa, Number(corpo.pedido) || null, ['aprovada', 'reprovada'].includes(corpo.resposta) ? corpo.resposta : null]
  );
  return { ok: true, video: r.video };
}

async function guardarVideo(cod, buf) {
  await garantirTabela();
  if (!Buffer.isBuffer(buf) || buf.toString('latin1', 4, 8) !== 'ftyp') throw falha('o vídeo tem que ser mp4', 400);
  const r = await db.get(`UPDATE patrick_refs SET video = $2 WHERE cod = $1 RETURNING cod`, [cod, buf]);
  if (!r) throw falha('não achei essa ref', 404);
  recentes.delete(cod);
  return { ok: true, bytes: buf.length };
}

const recentes = new Map(); // o celular pede o mesmo vídeo em pedaços: guarda os últimos
async function video(cod) {
  await garantirTabela();
  let v = recentes.get(cod);
  if (!v) {
    v = (await db.get(`SELECT video FROM patrick_refs WHERE cod = $1`, [cod]))?.video;
    if (!v) return null;
    recentes.set(cod, v);
    if (recentes.size > 10) recentes.delete(recentes.keys().next().value);
  }
  return v;
}
async function capa(cod) {
  await garantirTabela();
  return (await db.get(`SELECT capa FROM patrick_refs WHERE cod = $1`, [cod]))?.capa || null;
}

module.exports = { listar, responder, trabalhar, agendar, guardar, guardarVideo, video, capa, _parar: () => clearTimeout(relogio) };
