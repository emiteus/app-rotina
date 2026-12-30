/**
 * Pedidos do Patrick pelo grupo do WhatsApp (lib/patrick-whats.js), com Postgres descartável e Evolution de mentira.
 * Rodar: TEST_DATABASE_URL=postgresql://user@host:porta/postgres node --test tests/patrick-whats.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bancoNovo } = require('./_banco-teste');

const GRUPO = '120363000000000001@g.us';
const MATEUS = '5511999990001';
const PATRICK = '5511999990002';
const PATRICK_LID = '777000111@lid';

let banco = null;
let P = null;
let db = null;
const enviados = []; // { tipo, para, texto?, opts? }
const citacoes = []; // corpo do sendText que responde uma mensagem
const textos = new Map(); // texto das mensagens guardadas
const doBot = new Map(); // documentos que o robô mandou: id → nome
const caixa = []; // mensagens inteiras guardadas na Evolution (busca por grupo e horário)
let antesDeEnviar = null; // (tipo) => … roda antes de cada envio do robô; se lançar, o envio falha
const guardadas = new Set(); // mensagens que a Evolution ainda tem
const reacoes = []; // corpo do sendReaction
let seq = 0;

before(async () => {
  banco = await bancoNovo('patrick');
  if (!banco) return;
  process.env.DATABASE_URL = banco.url;
  const evo = require('../lib/evolution');
  evo.sendText = async (para, texto) => {
    enviados.push({ tipo: 'texto', para, texto });
    return { key: { id: `BOT${++seq}` } };
  };
  evo.sendWhatsAppMedia = async (para, b64, opts) => {
    if (antesDeEnviar) await antesDeEnviar('midia', para, opts);
    const bytes = opts.url ? (await (await fetch(opts.url)).arrayBuffer()).byteLength : Buffer.from(b64, 'base64').length;
    enviados.push({ tipo: 'midia', para, opts, bytes });
    if (opts.mediatype === 'document') doBot.set(`BOTM${seq + 1}`, opts.fileName);
      return { key: { id: `BOTM${++seq}` } };
  };
  process.env.EVOLUTION_URL = 'http://evo.teste';
  process.env.EVOLUTION_API_KEY = 'x';
  process.env.EVOLUTION_INSTANCE = 'inst';
  const fetchReal = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('http://evo.teste/chat/getBase64FromMediaMessage/')) {
      return new Response(JSON.stringify({ base64: Buffer.from('ogg-falso').toString('base64') }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).startsWith('http://evo.teste/message/sendReaction/')) {
      reacoes.push(JSON.parse(opts.body));
      return new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).startsWith('http://evo.teste/message/sendText/')) {
      citacoes.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ key: { id: `BOTC${++seq}` } }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).startsWith('http://evo.teste/chat/findMessages/')) {
      const { where } = JSON.parse(opts.body);
      const id = where.key.id;
      if (!id) {
        const { gte, lte } = where.messageTimestamp;
        const dentro = (x) => x.key.remoteJid === where.key.remoteJid && x.messageTimestamp * 1000 >= Date.parse(gte) && x.messageTimestamp * 1000 <= Date.parse(lte);
        return new Response(JSON.stringify({ messages: { pages: 1, records: caixa.filter(dentro) } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      const records = doBot.has(id) ? [{ key: { id, remoteJid: GRUPO, fromMe: true }, message: textos.has(id) ? { conversation: textos.get(id) } : { documentMessage: { fileName: doBot.get(id) } } }] : guardadas.has(id) ? [{ key: { id, remoteJid: GRUPO, fromMe: false, participant: PATRICK_LID }, message: { conversation: textos.get(id) || '' } }] : caixa.filter((x) => x.key.id === id);
      return new Response(JSON.stringify({ messages: { records } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return fetchReal(url, opts);
  };
  db = require('../lib/db');
  P = require('../lib/patrick-whats');
  P._setEntender(async () => null); // sem IA: valem as regras fixas
  P._setPausa(0);
  await P.garantirTabelas();
  await P.salvarConfig({ grupo: GRUPO, mateus: [MATEUS], patrick: [PATRICK, PATRICK_LID] });
});

after(async () => {
  if (!banco) return;
  await db.pool.end();
  await banco.apagar();
});

let nMsg = 0;
function msg({ de, texto, doc, sha, video, audio, foto, musica, cita, citada, grupo = GRUPO, fromMe = false }) {
  const id = `M${++nMsg}`;
  const ctx = cita ? { contextInfo: { stanzaId: cita, ...(citada ? { quotedMessage: { conversation: citada } } : {}) } } : {};
  let message;
  if (doc) {
    message = {
      documentWithCaptionMessage: {
        message: {
          documentMessage: {
            url: 'https://mmg.whatsapp.net/x.enc', mimetype: 'video/quicktime', fileName: doc, fileLength: { low: 52428800, high: 0 },
            mediaKey: 'AAAA', ...(sha ? { fileSha256: sha } : {}), jpegThumbnail: 'xxxxxxxx', caption: texto || undefined, ...ctx
          }
        }
      }
    };
  } else if (foto) {
    message = { imageMessage: { url: 'https://mmg.whatsapp.net/i.enc', mimetype: 'image/jpeg', fileLength: '999', mediaKey: 'DDDD', caption: texto || undefined, ...ctx } };
  } else if (musica) {
    message = { documentMessage: { url: 'https://mmg.whatsapp.net/m.enc', mimetype: 'audio/mpeg', fileName: musica, fileLength: '555', mediaKey: 'EEEE', ...ctx } };
  } else if (audio) {
    message = { audioMessage: { url: 'https://mmg.whatsapp.net/a.enc', mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds: 5, mediaKey: 'CCCC', ...ctx } };
  } else if (video) {
    message = { videoMessage: { url: 'https://mmg.whatsapp.net/v.enc', mimetype: 'video/mp4', fileLength: '1234', mediaKey: 'BBBB', caption: texto || undefined, ...ctx } };
  } else if (cita) {
    message = { extendedTextMessage: { text: texto, ...ctx } };
  } else {
    message = { conversation: texto };
  }
  return { id, body: { event: 'messages.upsert', data: { key: { id, remoteJid: grupo, fromMe, participant: de }, message } } };
}

/** Reação como a Evolution manda: messages.upsert com reactionMessage; tirar a reação = sem text. */
function reacao({ de, alvo, emoji, fromMe = false, horas = 0 }) {
  const id = `R${++nMsg}`;
  return {
    id,
    body: {
      event: 'messages.upsert',
      data: {
        key: { id, remoteJid: GRUPO, fromMe, participant: '999@lid', participantAlt: `${de}@s.whatsapp.net` },
        messageType: 'reactionMessage',
        messageTimestamp: Math.floor(Date.now() / 1000) - horas * 3600,
        message: { reactionMessage: { key: { id: alvo, fromMe: true, remoteJid: GRUPO }, ...(emoji ? { text: emoji } : {}) } }
      }
    }
  };
}

async function manda(m) {
  await P.onWebhook(m.body);
  return m.id;
}
const ultimaReacao = () => reacoes.at(-1)?.reaction;
const reagiuEm = (id, e) => reacoes.some((r) => r.key.id === id && r.reaction === e);
const ultimoTexto = () => [...enviados].reverse().find((e) => e.tipo === 'texto')?.texto || '';
const pedido = async (id) => db.get(`SELECT * FROM patrick_pedidos WHERE id = $1`, [id]);
const envelhece = async (id, s = 300) =>
  db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - $2::int * interval '1 second' WHERE id = $1`, [id, s]);

test('fluxo completo: link → bruto → prévia → ajuste → aprovado → final', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const PC = 'pc-teste';

  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/ABC123/' }));
  let p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  assert.equal(p.status, 'coletando');
  assert.equal(p.ref_url, 'https://www.instagram.com/reel/ABC123/');
  const botRef = p.msg_ids[p.msg_ids.length - 1];
  assert.ok(reagiuEm(botRef, '🎬'), 'ref anotada = reação 🎬 no link, sem texto');

  // Patrick responde a mensagem do link com o bruto como arquivo (chega com o id @lid)
  await manda(msg({ de: PATRICK_LID, doc: 'IMG_0900.MOV', cita: botRef }));
  p = await pedido(p.id);
  assert.equal(p.status, 'novo');
  assert.equal(p.midias.length, 1);
  assert.equal(p.midias[0].papel, 'bruto');
  assert.equal(p.midias[0].bytes, 52428800);
  assert.equal(p.midias[0].meta.jpegThumbnail, undefined, 'miniatura não vai pro banco');
  assert.equal(p.midias[0].meta.mediaKey, 'AAAA');
  assert.equal(ultimaReacao(), '🎬');

  // espera de 2 min antes de o PC pegar
  assert.equal(await P.proximo(PC), null);
  await envelhece(p.id);
  let job = await P.proximo(PC);
  assert.equal(job.id, p.id);
  assert.equal(job.tarefa, 'montar');
  assert.equal(job.midias[0].n, 0);
  assert.equal(await P.proximo('outro-pc'), null, 'um pedido por vez');

  await P.sinal(p.id, PC, { nota: 'montando', sessao: 'sess-1' });
  await assert.rejects(P.sinal(p.id, 'outro-pc', {}), /não está com este PC/);
  let r = await P.previa(p.id, PC, Buffer.from('mp4-falso'), 'previa 1.mp4');
  assert.deepEqual(r, { status: 'previa', versao: 1 });
  const prev = enviados[enviados.length - 1];
  assert.equal(prev.tipo, 'midia');
  assert.equal(prev.para, GRUPO);
  assert.equal(prev.opts.mediatype, 'video');
  assert.match(prev.opts.caption, /^🎬 Prévia #\d+ · ✅ aprova · responde com o ajuste$/);
  p = await pedido(p.id);
  const previaId = p.previa_msg_id;
  assert.ok(previaId);

  // ajuste em resposta à prévia
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'aprovado, mas tira o emoji do fim', cita: previaId }));
  p = await pedido(p.id);
  assert.equal(p.status, 'ajustar', '"aprovado, mas…" é ajuste');
  assert.equal(p.ajustes.length, 1);
  assert.equal(await P.proximo(PC), null, 'ajuste espera 1 min');
  await envelhece(p.id, 90);
  job = await P.proximo(PC);
  assert.equal(job.tarefa, 'montar');
  assert.equal(job.sessao, 'sess-1');
  assert.equal(job.ajustes_novos_desde, 0);
  assert.equal(job.ajustes.length, 1);

  // ajuste que chega durante a montagem: prévia sai, mas o pedido volta pra fila
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'e deixa o texto mais pra cima', cita: previaId }));
  p = await pedido(p.id);
  assert.equal(p.status, 'montando');
  assert.equal(ultimaReacao(), '✍️');
  r = await P.previa(p.id, PC, Buffer.from('mp4-v2'));
  assert.deepEqual(r, { status: 'ajustar', versao: 2 });
  await envelhece(p.id, 90);
  job = await P.proximo(PC);
  assert.equal(job.ajustes_novos_desde, 1, 'só o ajuste novo conta como novo');
  r = await P.previa(p.id, PC, Buffer.from('mp4-v3'));
  assert.deepEqual(r, { status: 'previa', versao: 3 });

  // Patrick não aprova
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, texto: 'aprovado', cita: (await pedido(p.id)).previa_msg_id }));
  assert.equal((await pedido(p.id)).status, 'previa');

  // "aprovado" sem citar, com uma prévia só esperando
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'Aprovado!' }));
  assert.equal((await pedido(p.id)).status, 'aprovado');
  job = await P.proximo(PC);
  assert.equal(job.tarefa, 'exportar');
  await assert.rejects(P.previa(p.id, PC, Buffer.from('x')), /não está com este PC/);
  r = await P.final(p.id, PC, Buffer.from('final'));
  assert.equal(r.status, 'entregue');
  const fin = enviados[enviados.length - 1];
  assert.equal(fin.opts.mediatype, 'document');
  assert.equal(fin.opts.caption, '');
  assert.equal(fin.opts.fileName, `${p.id} ptk.mp4`);
  assert.equal((await pedido(p.id)).status, 'entregue');
});

test('ignora outro grupo, mensagem do próprio Jarvis e gente de fora', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const antes = (await db.get(`SELECT count(*)::int n FROM patrick_pedidos`)).n;
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://tiktok.com/@x/video/1', grupo: '999@g.us' }));
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://tiktok.com/@x/video/2', fromMe: true }));
  await manda(msg({ de: '5511988887777@s.whatsapp.net', texto: 'https://tiktok.com/@x/video/3' }));
  await manda(msg({ de: '123456@lid', doc: 'x.mov' }));
  assert.equal((await db.get(`SELECT count(*)::int n FROM patrick_pedidos`)).n, antes);
  assert.ok(P.desconhecidos().some((d) => d.includes('…7777')));
  assert.ok(P.desconhecidos().some((d) => d.includes('123456@lid')));
});

test('bruto sem citar fica solto (com 🎬); link sem citar é pedido próprio', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  const reacoes0 = reacoes.length;
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, video: true }));
  const s = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  assert.equal(s.status, 'solto');
  assert.equal(s.midias[0].tipo, 'video');
  assert.match(ultimoTexto(), /como \*vídeo\*/);
  assert.equal(reacoes.length, reacoes0 + 1, 'reage 🎬 no bruto');
  assert.equal(reacoes[reacoes.length - 1].reaction, '🎬');
  assert.equal(reacoes[reacoes.length - 1].key.participant, `${PATRICK}@s.whatsapp.net`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, texto: 'https://vm.tiktok.com/ZMabc/' }));
  const p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  assert.notEqual(p.id, s.id);
  assert.equal(p.status, 'coletando');
  assert.equal((await pedido(s.id)).status, 'solto', 'o bruto continua solto até o PC casar');
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'cancela', cita: p.msg_ids[0] }));
  assert.equal((await pedido(p.id)).status, 'cancelado');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE id = $1`, [s.id]);
});

test('casar: brutos na bagunça vão pra ref certa; sem certeza, pergunta uma vez', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/AAA/' }));
  const a = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/BBB/' }));
  const b = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  assert.notEqual(a.id, b.id, 'dois links seguidos = dois pedidos');
  assert.equal(ultimaReacao(), '🎬');
  for (const f of ['IMG_1.MOV', 'IMG_2.MOV', 'IMG_3.MOV']) await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: f }));
  const soltos = await db.all(`SELECT * FROM patrick_pedidos WHERE status = 'solto' ORDER BY id`);
  assert.equal(soltos.length, 3);
  assert.equal(await P.proximo('pc-c'), null, 'espera os brutos pararem de chegar');
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  let job = await P.proximo('pc-c');
  assert.equal(job.tarefa, 'casar');
  assert.equal(job.soltos.length, 3);
  assert.deepEqual(job.refs.map((r) => r.id).sort(), [a.id, b.id].sort());
  assert.equal(job.soltos[0].midias[0].fileName, 'IMG_1.MOV');
  await P.sinal(job.id, 'pc-c', { nota: 'olhando' });
  const [s1, s2, s3] = soltos.map((x) => x.id);
  const r = await P.casar('pc-c', [
    { solto: s1, pedido: a.id, motivo: 'mostra a ref no começo' },
    { solto: s2, pedido: a.id, motivo: '2º take' },
    { solto: s3, pedido: null, motivo: 'não aparece a ref' }
  ]);
  assert.deepEqual(r, { juntados: 2, sem_ref: 1, lances: [] });
  const pa = await pedido(a.id);
  assert.equal(pa.status, 'novo');
  assert.deepEqual(pa.midias.map((x) => x.fileName), ['IMG_1.MOV', 'IMG_2.MOV']);
  assert.equal((await pedido(s1)).status, 'juntado');
  assert.equal((await pedido(s3)).status, 'solto');
  const msgTxt = ultimoTexto();
  assert.ok(reagiuEm(soltos[0].msg_ids[0], '🔗') && reagiuEm(soltos[1].msg_ids[0], '🔗'), 'achou a ref = 🔗 no bruto');
  assert.doesNotMatch(msgTxt, /Achei a ref/);
  assert.match(citacoes.at(-1).text, /Não achei a ref desse bruto/);
  assert.equal(citacoes.at(-1).quoted.key.id, soltos[2].msg_ids[0], 'a pergunta responde o próprio bruto');
  // citar o bruto juntado acha o pedido certo, não o solto antigo
  assert.equal((await db.get(`SELECT id FROM patrick_pedidos WHERE msg_ids ? $1 AND status <> 'juntado' ORDER BY id DESC LIMIT 1`, [soltos[0].msg_ids[0]])).id, a.id);

  // sem ref nova, não tenta de novo
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  job = await P.proximo('pc-c');
  assert.notEqual(job?.tarefa, 'casar');
  if (job) await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE id = $1`, [job.id]);
  // ref nova → tenta de novo só com o que sobrou, e não pergunta de novo
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/CCC/' }));
  const c = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes', criado_em = criado_em + interval '1 second' WHERE id = $1`, [c.id]);
  job = await P.proximo('pc-c');
  assert.equal(job.tarefa, 'casar');
  assert.deepEqual(job.soltos.map((x) => x.id), [s3]);
  const antes = enviados.length + citacoes.length;
  await P.casar('pc-c', [{ solto: s3, pedido: null }]);
  assert.equal(enviados.length + citacoes.length, antes, 'já perguntou desse bruto: não pergunta de novo');

  // responder a pergunta do robô com o link (mesmo com outro rastreio) de uma ref que já tem pedido → junta nele
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/CCC/?igsh=9', cita: (await pedido(s3)).msg_ids.at(-1) }));
  assert.equal((await pedido(s3)).status, 'juntado');
  assert.equal((await pedido(c.id)).status, 'novo');
  assert.equal(ultimaReacao(), '🔗');
});

test('casar com erro do PC: devolve os brutos e avisa uma vez', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/DDD/' }));
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_9.MOV' }));
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  const job = await P.proximo('pc-d');
  assert.equal(job.tarefa, 'casar');
  await assert.rejects(P.casar('outro-pc', []), /nenhum bruto/);
  await P.casar('pc-d', [], 'Claude sem login');
  assert.equal((await pedido(job.soltos[0].id)).status, 'solto');
  assert.match(citacoes.at(-1).text, /Não consegui ver de qual ref é esse bruto \(Claude sem login\)/);
  // PC que some no meio do casar: volta pra solto
  await db.run(`UPDATE patrick_pedidos SET status = 'casando', trabalhador = 'pc-d', heartbeat_em = CURRENT_TIMESTAMP - interval '1 hour' WHERE id = $1`, [job.soltos[0].id]);
  await P.proximo('pc-d');
  assert.equal((await pedido(job.soltos[0].id)).status, 'solto');
});

test('PC que some no meio: pedido volta pra fila com os mesmos ajustes', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  // limpa a fila dos testes anteriores
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/QUEDA/' }));
  const p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_Q.MOV', cita: p.msg_ids[0] }));
  await envelhece(p.id);
  let job = await P.proximo('pc-a');
  await P.previa(p.id, 'pc-a', Buffer.from('v1'));
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'corta o começo', cita: (await pedido(p.id)).previa_msg_id }));
  await envelhece(p.id, 90);
  job = await P.proximo('pc-a');
  assert.equal(job.ajustes_novos_desde, 0);
  await db.run(`UPDATE patrick_pedidos SET heartbeat_em = CURRENT_TIMESTAMP - interval '30 minutes' WHERE id = $1`, [p.id]);
  job = await P.proximo('pc-b');
  assert.equal(job.id, p.id);
  assert.equal(job.tarefa, 'montar');
  assert.equal(job.ajustes_novos_desde, 0, 'o ajuste que estava sendo feito continua novo');
  await P.erro(p.id, 'pc-b', 'ref não baixou');
  assert.equal((await pedido(p.id)).status, 'erro');
  assert.match(ultimoTexto(), /não consegui montar \(ref não baixou\)/);
});

test('versão alternativa do PC: as duas prévias valem e o aprovado escolhe a versão', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/ALTER/' }));
  const p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_A.MOV', cita: p.msg_ids[0] }));
  await envelhece(p.id);
  await P.proximo('pc-a');
  await P.previa(p.id, 'pc-a', Buffer.from('v1'));
  const v1 = (await pedido(p.id)).previa_msg_id;
  await assert.rejects(P.alternativa(p.id, {}), /falta o texto/);
  await P.alternativa(p.id, { texto: 'Patrick dentro da caixa com faixas pretas, como na ref', legenda: 'Patrick na caixa com faixas pretas, como na ref' });
  assert.equal((await pedido(p.id)).status, 'ajustar');
  await envelhece(p.id, 90);
  const job = await P.proximo('pc-a');
  assert.equal(job.ajustes.at(-1).de, 'pc');
  await P.previa(p.id, 'pc-a', Buffer.from('v2'));
  const leg = enviados.at(-1).opts.caption;
  assert.match(leg, /versão 2, alternativa\): Patrick na caixa/);
  assert.match(leg, /anterior continua valendo/);
  const v2 = (await pedido(p.id)).previa_msg_id;
  assert.notEqual(v1, v2);
  await assert.rejects(P.alternativa(p.id + 999, { texto: 'x' }), /não existe/);
  // aprovado respondendo a v1 → exporta a v1
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'aprovado', cita: v1 }));
  let q = await pedido(p.id);
  assert.equal(q.status, 'aprovado');
  assert.equal(q.versao_final, 1);
  assert.equal(ultimaReacao(), '✅');
  const exp = await P.proximo('pc-a');
  assert.equal(exp.tarefa, 'exportar');
  assert.equal(exp.versao_final, 1);
  await P.final(p.id, 'pc-a', Buffer.from('final'));
  // alternativa pedida e ainda na fila (ou montando): aprovar a v1 vale e cancela a alternativa
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/ALTER3/' }));
  const p3 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_C.MOV', cita: p3.msg_ids[0] }));
  await envelhece(p3.id);
  await P.proximo('pc-a');
  await P.previa(p3.id, 'pc-a', Buffer.from('v1'));
  const p3v1 = (await pedido(p3.id)).previa_msg_id;
  await P.alternativa(p3.id, { texto: 'zoom no Patrick' });
  await envelhece(p3.id, 90);
  assert.equal((await P.proximo('pc-a')).id, p3.id);
  assert.equal((await pedido(p3.id)).status, 'montando');
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'aprovado', cita: p3v1 }));
  q = await pedido(p3.id);
  assert.equal(q.status, 'aprovado');
  assert.equal(q.versao_final, 1, 'versão explícita: o final.mp4 pode estar sendo reescrito pela alternativa');
  assert.equal(ultimaReacao(), '✅');
  await assert.rejects(P.sinal(p3.id, 'pc-a', {}), /não está com este PC/, 'o PC que montava a alternativa para');
  await P.proximo('pc-a');
  await P.final(p3.id, 'pc-a', Buffer.from('final'));
  // e respondendo a última → versão mais nova (versao_final null)
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/ALTER2/' }));
  const p2 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_B.MOV', cita: p2.msg_ids[0] }));
  await envelhece(p2.id);
  await P.proximo('pc-a');
  await P.previa(p2.id, 'pc-a', Buffer.from('v1'));
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'aprovado', cita: (await pedido(p2.id)).previa_msg_id }));
  q = await pedido(p2.id);
  assert.equal(q.status, 'aprovado');
  assert.equal(q.versao_final, null);
  await P.proximo('pc-a');
  await P.final(p2.id, 'pc-a', Buffer.from('final'));
});

test('PC que reinicia: liberar devolve na hora só o que era dele', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/REINICIO/' }));
  const p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_R.MOV', cita: p.msg_ids[0] }));
  await envelhece(p.id);
  let job = await P.proximo('pc-a');
  assert.equal(job.id, p.id);
  assert.equal((await P.liberar('pc-outro')).pedidos.length, 0, 'outro PC não mexe');
  assert.equal((await pedido(p.id)).status, 'montando');
  assert.deepEqual((await P.liberar('pc-a')).pedidos, [p.id]);
  assert.equal((await pedido(p.id)).status, 'novo');
  job = await P.proximo('pc-a');
  assert.equal(job.id, p.id, 'volta na hora, sem esperar');
  await P.erro(p.id, 'pc-a', 'teste');
});

test('reusar: bruto de outro pedido entra num pedido que só tem a ref', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/ORIGEM/' }));
  const o = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_A.MOV', cita: o.msg_ids[0] }));
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_B.MOV', cita: o.msg_ids[0] }));
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/SOHEADLINE/' }));
  const d = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  assert.equal(d.status, 'coletando');
  await assert.rejects(P.reusar(d.id, { de: o.id, arquivos: ['NAOEXISTE.MOV'] }), /nenhum bruto/);
  const r = await P.reusar(d.id, { de: o.id, arquivos: ['IMG_B.MOV'] });
  assert.deepEqual(r.brutos, ['IMG_B.MOV']);
  const d2 = await pedido(d.id);
  assert.equal(d2.status, 'novo');
  assert.deepEqual(d2.midias.filter((x) => x.papel === 'bruto').map((x) => x.fileName), ['IMG_B.MOV']);
  assert.equal((await pedido(o.id)).midias.filter((x) => x.papel === 'bruto').length, 2, 'a origem fica como estava');
  await assert.rejects(P.reusar(d.id, { de: o.id, arquivos: ['IMG_B.MOV'] }), /nenhum bruto/, 'não duplica');
  assert.deepEqual((await P.reusar(d.id, { de: o.id })).brutos, ['IMG_A.MOV'], 'sem filtro: só o que falta');
  await assert.rejects(P.reusar(o.id + 999, { de: o.id }), /não existe/);
  // bruto solto reaproveitado: vira 'juntado' e sai do casar
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/OUTRAHEADLINE/' }));
  const d3 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_SOLTO.MOV' }));
  const s = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  assert.equal(s.status, 'solto');
  await P.reusar(d3.id, { de: s.id });
  assert.equal((await pedido(s.id)).status, 'juntado');
  assert.equal((await pedido(d3.id)).status, 'novo');
});

test('aprovar pelo PC: versão escolhida fora do grupo', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/APROVAPC/' }));
  const p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await assert.rejects(P.aprovarPc(p.id, { versao: 1 }), /só prévia/);
  await db.run(`UPDATE patrick_pedidos SET status = 'previa', versao = 4 WHERE id = $1`, [p.id]);
  await assert.rejects(P.aprovarPc(p.id, { versao: 5 }), /não existe/);
  assert.deepEqual(await P.aprovarPc(p.id, { versao: 3 }), { ok: true, versao: 3 });
  let x = await pedido(p.id);
  assert.equal(x.status, 'aprovado');
  assert.equal(x.versao_final, 3);
  const job = await P.proximo('pc-a');
  assert.equal(job.id, p.id);
  assert.equal(job.tarefa, 'exportar');
  await P.erro(p.id, 'pc-a', 'teste');
  await db.run(`UPDATE patrick_pedidos SET status = 'previa', versao_final = NULL WHERE id = $1`, [p.id]);
  await P.aprovarPc(p.id, {});
  x = await pedido(p.id);
  assert.equal(x.versao_final, null, 'sem versão: a última');
});

test('áudio no grupo: a voz é transcrita e vale como texto (aprovado, ajuste, falha)', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/AUDIO1/' }));
  const p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_AU.MOV', cita: p.msg_ids[0] }));
  await envelhece(p.id);
  assert.equal((await P.proximo('pc-a')).id, p.id);
  await P.previa(p.id, 'pc-a', Buffer.from('mp4'), 'previa.mp4');
  const prev = (await pedido(p.id)).previa_msg_id;
  let ouvido = 'tira o emoji e põe a música mais alta';
  P._setTranscrever(async (b64, mime) => {
    assert.equal(Buffer.from(b64, 'base64').toString(), 'ogg-falso');
    assert.match(mime, /^audio\/ogg/);
    return ouvido;
  });
  const au = await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, audio: true, cita: prev }));
  let x = await pedido(p.id);
  assert.equal(x.status, 'ajustar');
  assert.equal(x.ajustes.at(-1).texto, ouvido);
  assert.ok(reagiuEm(au, '👂') && reagiuEm(au, '✍️'), 'ouviu (👂) e anotou o ajuste (✍️), sem texto');
  assert.ok(!enviados.some((e) => e.tipo === 'texto' && /Ouvi/.test(e.texto)));
  // aprovado por voz numa prévia nova
  await envelhece(p.id);
  assert.equal((await P.proximo('pc-a')).id, p.id);
  await P.previa(p.id, 'pc-a', Buffer.from('mp4-2'), 'previa.mp4');
  ouvido = 'Aprovado.';
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, audio: true, cita: (await pedido(p.id)).previa_msg_id }));
  assert.equal((await pedido(p.id)).status, 'aprovado');
  // não deu pra ouvir: avisa e não mexe no pedido
  P._setTranscrever(async () => null);
  const antes = enviados.length;
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, audio: true, cita: prev }));
  assert.equal((await pedido(p.id)).status, 'aprovado');
  assert.match(enviados.slice(antes).map((e) => e.texto).join(' '), /Não consegui ouvir/);
  await P.erro(p.id, 'pc-a', 'fim').catch(() => {});
});

const limpaFila = () => db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
const ultimo = () => db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);

test('lance: o casar forma o par sem ref, a prévia pergunta a headline, outra headline vira ajuste, aprovado entrega', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  await db.run(`UPDATE patrick_pedidos SET criado_em = criado_em - interval '2 days'`);
  // sem nenhuma ref: um bruto só não chama o casar; com dois, chama
  const mLance = await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, doc: 'IMG_LANCE.MP4' }));
  const l = await ultimo();
  await envelhece(l.id);
  assert.equal(await P.proximo('pc-l'), null);
  const mPat = await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, doc: 'IMG_PAT.MOV' }));
  const pat = await ultimo();
  await envelhece(pat.id);
  const job = await P.proximo('pc-l');
  assert.equal(job.tarefa, 'casar');
  assert.deepEqual(job.soltos.map((x) => x.id).sort(), [l.id, pat.id].sort());
  assert.equal(job.refs.length, 0);
  const antes = enviados.length;
  const r = await P.casar('pc-l', [], null, [{ lance: l.id, patrick: l.id }, { lance: l.id, patrick: pat.id }, { lance: pat.id, patrick: l.id }]);
  assert.equal(r.juntados, 2);
  assert.equal(r.sem_ref, 0);
  assert.equal(r.lances.length, 1, 'par repetido ou consigo mesmo é ignorado');
  assert.equal(enviados.length, antes, 'não pergunta a ref nem manda texto');
  assert.ok(reagiuEm(mLance, '🔗') && reagiuEm(mPat, '🔗'));
  const id = r.lances[0].id;
  let p = await pedido(id);
  assert.equal(p.status, 'novo');
  assert.equal(p.formato, 'lance');
  assert.deepEqual(p.midias.map((x) => [x.fileName, x.lado]), [['IMG_LANCE.MP4', 'lance'], ['IMG_PAT.MOV', 'patrick']]);
  assert.equal((await pedido(l.id)).status, 'juntado');
  await envelhece(id);
  const m = await P.proximo('pc-l');
  assert.equal(m.id, id);
  assert.equal(m.formato, 'lance');
  await P.previa(id, 'pc-l', Buffer.from('v1'), 'previa.mp4', 'QUE *GOLAÇO* FOI ESSE\n😱');
  const leg = enviados.at(-1).opts.caption;
  assert.match(leg, new RegExp(`^🎬 Prévia #${id} · Headline: \\*QUE GOLAÇO FOI ESSE 😱\\*\\. Vale ou quer outra\\? ✅ aprova`));
  assert.ok(!leg.includes('\n'), 'uma linha só');
  // outra headline = ajuste
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'ELE FEZ DE NOVO', cita: (await pedido(id)).previa_msg_id }));
  p = await pedido(id);
  assert.equal(p.status, 'ajustar');
  assert.equal(p.ajustes.at(-1).texto, 'ELE FEZ DE NOVO');
  await envelhece(id);
  await P.proximo('pc-l');
  await P.previa(id, 'pc-l', Buffer.from('v2'), 'previa.mp4', 'ELE FEZ DE NOVO');
  assert.match(enviados.at(-1).opts.caption, /\(versão 2\) · Headline: \*ELE FEZ DE NOVO\*/);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'aprovado', cita: (await pedido(id)).previa_msg_id }));
  assert.equal((await P.proximo('pc-l')).tarefa, 'exportar');
  await P.final(id, 'pc-l', Buffer.from('final'));
  assert.equal((await pedido(id)).status, 'entregue');
});

test('lance: bruto que chegou antes e ficou sem par é tentado de novo; foto solta não chama o casar nem vira pergunta', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/OUTRA/' }));
  const ref = await ultimo();
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, doc: 'IMG_SO_LANCE.MP4' }));
  const l = await ultimo();
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  assert.equal((await P.proximo('pc-l')).tarefa, 'casar');
  await P.casar('pc-l', [{ solto: l.id, pedido: null }]);
  assert.equal(await P.proximo('pc-l'), null, 'sozinho e já tentado: espera');
  // foto com legenda ou respondendo algo continua sendo texto; sem legenda vira candidata, sem reação
  const n0 = (await ultimo()).id;
  const antes = reacoes.length;
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, foto: true, texto: 'olha isso' }));
  assert.equal((await ultimo()).id, n0);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, foto: true }));
  const f = await ultimo();
  assert.equal(f.status, 'solto');
  assert.equal(f.midias[0].tipo, 'image');
  assert.equal(reacoes.length, antes);
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  const job = await P.proximo('pc-l');
  assert.deepEqual(job.soltos.map((x) => x.id).sort(), [l.id, f.id].sort(), 'o lance antigo vai junto');
  const msgs = enviados.length;
  const r = await P.casar('pc-l', [{ solto: l.id, pedido: null }, { solto: f.id, pedido: null }]);
  assert.equal(r.sem_ref, 2);
  assert.equal(enviados.length, msgs, 'foto não vira pergunta, e o lance já foi perguntado');
  await limpaFila();
  // só foto na fila não gasta Claude
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, foto: true }));
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  assert.equal(await P.proximo('pc-l'), null);
  assert.ok(ref.id);
});

test('lance à mão: tira os brutos do pedido errado, espera a montagem de fora e sai pelo caminho normal', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/ERRADA/' }));
  const ref = await ultimo();
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, doc: 'A.MP4' }));
  const l = await ultimo();
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, doc: 'B.MOV' }));
  const pat = await ultimo();
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  await P.proximo('pc-l');
  await P.casar('pc-l', [{ solto: l.id, pedido: ref.id }, { solto: pat.id, pedido: ref.id }]);
  assert.equal((await pedido(ref.id)).status, 'novo');
  await assert.rejects(P.lancePc({ lance: l.id, patrick: l.id }), /preciso dos ids/);
  await assert.rejects(P.lancePc({ lance: ref.id, patrick: pat.id }), /só bruto solto ou juntado/);
  const r = await P.lancePc({ lance: l.id, patrick: pat.id, fora: true });
  assert.deepEqual(r.saiu_de, [ref.id]);
  const q = await pedido(ref.id);
  assert.equal(q.status, 'coletando', 'a ref volta a esperar bruto');
  assert.equal(q.midias.length, 0);
  assert.equal(q.msg_ids.length, 1, 'fica só a mensagem do link');
  assert.equal(q.ref_url, 'https://www.instagram.com/reel/ERRADA/');
  let p = await pedido(r.id);
  assert.equal(p.status, 'coletando');
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  assert.equal(await P.proximo('pc-l'), null, 'montagem de fora: a fila não pega');
  await P.pronto(r.id);
  assert.equal((await P.proximo('pc-l')).id, r.id, 'pega na hora');
  await assert.rejects(P.pronto(r.id), /só pedido com bruto/);
  await P.previa(r.id, 'pc-l', Buffer.from('v1'), 'p.mp4', 'TESTE');
  // brutos de pedido que já tem prévia não saem mais
  await assert.rejects(P.lancePc({ lance: l.id, patrick: pat.id }), /já estão no #/);
  // responder o próprio bruto acha o pedido do lance
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'aprovado', cita: pat.msg_ids[0] }));
  p = await pedido(r.id);
  assert.equal(p.status, 'aprovado');
});

test('lance fura a fila: par casado em 25 s, montagem sem espera e na frente dos outros', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/NAFRENTE/' }));
  const ref = await ultimo();
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'N.MOV', cita: ref.msg_ids[0] }));
  const ids = [];
  for (const f of ['L.MP4', 'P.MOV']) {
    await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, doc: f }));
    ids.push((await ultimo()).id);
  }
  for (const id of ids) await envelhece(id, 10);
  assert.equal(await P.proximo('pc-l'), null, '10 s: ainda pode chegar mais coisa');
  for (const id of ids) await envelhece(id, 30);
  await envelhece(ref.id, 600); // já podia montar
  const job = await P.proximo('pc-l');
  assert.equal(job.tarefa, 'casar', '2 brutos novos: 25 s bastam');
  const id = (await P.casar('pc-l', [], null, [{ lance: ids[0], patrick: ids[1] }])).lances[0].id;
  assert.equal((await P.proximo('pc-l')).id, id, 'acabou de ser criado e passa na frente do mais antigo');
  await P.previa(id, 'pc-l', Buffer.from('v1'), 'p.mp4', 'A');
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'OUTRA', cita: (await pedido(id)).previa_msg_id }));
  await envelhece(id, 12);
  assert.equal((await P.proximo('pc-l')).id, id, 'ajuste de lance também');
  await P.previa(id, 'pc-l', Buffer.from('v2'), 'p.mp4', 'B');
  assert.equal((await P.proximo('pc-l')).id, ref.id, 'depois segue a fila');
  // 3 brutos novos: é lote do Patrick, espera os 2 min
  await limpaFila();
  for (const f of ['1.MOV', '2.MOV', '3.MOV']) await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: f }));
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '30 seconds' WHERE status = 'solto'`);
  assert.equal(await P.proximo('pc-l'), null);
});

test('cancelar pelo PC: encerra calado, e responder a prévia depois não faz nada', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const ids = [];
  for (const f of ['CL.MP4', 'CP.MOV']) {
    await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, doc: f }));
    ids.push((await ultimo()).id);
  }
  const { id } = await P.lancePc({ lance: ids[0], patrick: ids[1] });
  await P.proximo('pc-l');
  await P.previa(id, 'pc-l', Buffer.from('v1'), 'p.mp4', 'X');
  const previa = (await pedido(id)).previa_msg_id;
  const [msgs, reac] = [enviados.length, reacoes.length];
  assert.deepEqual(await P.cancelarPc(id, { motivo: 'feito à mão' }), { ok: true, era: 'previa' });
  for (const texto of ['aprovado', 'OUTRA HEADLINE']) await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto, cita: previa }));
  const p = await pedido(id);
  assert.equal(p.status, 'cancelado');
  assert.equal(p.nota, 'feito à mão');
  assert.equal(p.ajustes.length, 0);
  assert.deepEqual([enviados.length, reacoes.length], [msgs, reac], 'nada no grupo');
  assert.equal(await P.proximo('pc-l'), null);
  await assert.rejects(P.cancelarPc(ids[0]), /está juntado/);
});

test('✅ na prévia aprova: só do Mateus, na versão reagida, uma vez só, e tirar a reação desfaz', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/REACAO/' }));
  const { id } = await ultimo();
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'R.MOV', cita: (await pedido(id)).msg_ids[0] }));
  const monta = async (n) => {
    await envelhece(id);
    assert.equal((await P.proximo('pc-r')).id, id);
    await P.previa(id, 'pc-r', Buffer.from(`v${n}`), 'p.mp4');
    return (await pedido(id)).previa_msg_id;
  };
  const st = async () => { const p = await pedido(id); return [p.status, p.versao_final]; };
  const v1 = await monta(1);
  const mudo = [enviados.length, reacoes.length];
  // não contam: Patrick, estranho, o próprio Jarvis, outro emoji, reação velha reenviada, ✅ em outra mensagem
  await manda(reacao({ de: PATRICK, alvo: v1, emoji: '✅' }));
  await manda(reacao({ de: '5511888880000', alvo: v1, emoji: '✅' }));
  await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅', fromMe: true }));
  for (const e of ['❤️', '👍', '😂']) await manda(reacao({ de: MATEUS, alvo: v1, emoji: e }));
  await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅', horas: 30 }));
  await manda(reacao({ de: MATEUS, alvo: (await pedido(id)).msg_ids[0], emoji: '✅' }));
  await manda(reacao({ de: MATEUS, alvo: v1 })); // tirou uma reação que não aprovava nada
  assert.deepEqual(await st(), ['previa', null]);
  // ✅ aprova; tirar antes de o PC pegar desfaz; ☑️ e ✔️ também valem
  for (const e of ['✅', '☑️', '✔️', '✔']) {
    await manda(reacao({ de: MATEUS, alvo: v1, emoji: e }));
    assert.deepEqual(await st(), ['aprovado', null], e);
    await manda(reacao({ de: MATEUS, alvo: v1, emoji: '❤️' }));
    assert.deepEqual(await st(), ['aprovado', null], 'outro emoji não desfaz');
    await manda(reacao({ de: MATEUS, alvo: v1 }));
    assert.deepEqual(await st(), ['previa', null], 'desfez');
  }
  assert.deepEqual([enviados.length, reacoes.length], mudo, 'nada no grupo');
  // ajuste → v2; ✅ na v1 manda a v1
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'corta o começo', cita: v1 }));
  const v2 = await monta(2);
  await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅' }));
  assert.deepEqual(await st(), ['aprovado', 1]);
  await manda(reacao({ de: MATEUS, alvo: v2 })); // tirar da outra prévia não desfaz
  assert.deepEqual(await st(), ['aprovado', 1]);
  await manda(reacao({ de: MATEUS, alvo: v1 }));
  // aprovado por texto: tirar reação não desfaz
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'aprovado', cita: v2 }));
  await manda(reacao({ de: MATEUS, alvo: v2, emoji: '✅' }));
  await manda(reacao({ de: MATEUS, alvo: v2 }));
  assert.deepEqual(await st(), ['aprovado', null]);
  await db.run(`UPDATE patrick_pedidos SET status = 'previa' WHERE id = $1`, [id]);
  // exportação começou: tirar não desfaz; reagir de novo não manda outro final
  await manda(reacao({ de: MATEUS, alvo: v2, emoji: '✅' }));
  assert.equal((await P.proximo('pc-r')).tarefa, 'exportar');
  await manda(reacao({ de: MATEUS, alvo: v2 }));
  await manda(reacao({ de: MATEUS, alvo: v2, emoji: '✅' }));
  assert.equal((await st())[0], 'exportando');
  await P.final(id, 'pc-r', Buffer.from('final'));
  for (const alvo of [v2, v1]) {
    await manda(reacao({ de: MATEUS, alvo }));
    await manda(reacao({ de: MATEUS, alvo, emoji: '✅' }));
  }
  assert.equal((await st())[0], 'entregue');
  assert.equal(await P.proximo('pc-r'), null, 'não exporta de novo');
});

test('✅ com versão alternativa na fila: vale a prévia reagida, e desfazer devolve a alternativa pra fila', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const ids = [];
  for (const f of ['RL.MP4', 'RP.MOV']) {
    await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, doc: f }));
    ids.push((await ultimo()).id);
  }
  const { id } = await P.lancePc({ lance: ids[0], patrick: ids[1] });
  await P.proximo('pc-r');
  await P.previa(id, 'pc-r', Buffer.from('v1'), 'p.mp4', 'A');
  const v1 = (await pedido(id)).previa_msg_id;
  await P.alternativa(id, { texto: 'outro corte' });
  await envelhece(id);
  await P.proximo('pc-r');
  assert.equal((await pedido(id)).status, 'montando');
  await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅' }));
  let p = await pedido(id);
  assert.deepEqual([p.status, p.versao_final, p.formato], ['aprovado', 1, 'lance']);
  await manda(reacao({ de: MATEUS, alvo: v1 }));
  p = await pedido(id);
  assert.equal(p.status, 'ajustar');
  await envelhece(id);
  const job = await P.proximo('pc-r');
  assert.equal(job.tarefa, 'montar');
  assert.equal(job.ajustes.slice(job.ajustes_novos_desde).length, 1, 'a alternativa continua nova');
  await P.previa(id, 'pc-r', Buffer.from('v2'), 'p.mp4', 'A');
  assert.match(enviados.at(-1).opts.caption, /\(versão 2, alternativa\): outro corte\n✅ na que preferir/);
});

test('bruto de outro vídeo volta pra fila e casa com a ref que chega depois; ref antiga e link repetido no casar', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  await db.run(`UPDATE patrick_pedidos SET criado_em = criado_em - interval '30 days'`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/CERTA/' }));
  const ref = await ultimo();
  for (let i = 0; i < 14; i++) await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: `https://www.instagram.com/reel/R${i}/?igsh=1` }));
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reels/R3/?igsh=2' }));
  const ids = [];
  for (const f of ['BOM.MOV', 'OUTRO.MOV', 'TRES.MOV']) {
    await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: f }));
    ids.push((await ultimo()).id);
  }
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  const job = await P.proximo('pc-s');
  assert.equal(job.refs.length, 15, '14 + a antiga, com o link repetido contando uma vez');
  assert.ok(job.refs.some((r) => r.id === ref.id));
  await P.casar('pc-s', ids.map((solto) => ({ solto, pedido: ref.id })));
  await envelhece(ref.id);
  await P.proximo('pc-s');
  await assert.rejects(P.soltarBruto(ref.id, 'pc-s', { arquivos: ['NADA.MOV'] }), /nenhum bruto/);
  await assert.rejects(P.soltarBruto(ref.id, 'pc-s', { arquivos: ['BOM.MOV', 'OUTRO.MOV', 'TRES.MOV'] }), /sem bruto/);
  assert.deepEqual(await P.soltarBruto(ref.id, 'pc-s', { arquivos: ['OUTRO.MOV'], motivo: 'mostra outro reel' }), { soltos: ['OUTRO.MOV'] });
  const perguntas = citacoes.length;
  assert.deepEqual((await pedido(ref.id)).midias.map((x) => x.fileName), ['BOM.MOV', 'TRES.MOV']);
  const o = await pedido(ids[1]);
  assert.equal(o.status, 'solto');
  await P.previa(ref.id, 'pc-s', Buffer.from('v'), 'p.mp4');
  const de2 = await P.proximo('pc-s'); // tem ref esperando: procura nela antes de perguntar
  assert.equal(de2.tarefa, 'casar');
  assert.deepEqual([de2.soltos[0].nao_e, de2.soltos[0].pista], [[ref.id], 'mostra outro reel']);
  await P.casar('pc-s', [{ solto: ids[1], pedido: ref.id }]); // insistiu na mesma: não aceita, e aí pergunta
  assert.equal((await pedido(ids[1])).status, 'solto');
  assert.equal(citacoes.length, perguntas + 1);
  assert.equal(citacoes.at(-1).quoted.message.documentMessage.fileName, 'OUTRO.MOV');
  assert.equal(await P.proximo('pc-s'), null, 'sem ref nova não tenta de novo');
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/CHEGOU/', cita: o.msg_ids[0] }));
  assert.equal((await pedido(ids[1])).status, 'novo', 'responder o bruto com o link resolve');
});

test('único bruto era de outro vídeo: a ref volta a esperar e o bruto acha a certa sozinho', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const M1 = `${MATEUS}@s.whatsapp.net`;
  const refs = [];
  for (const x of ['ERRADA', 'DOOMSDAY']) {
    await manda(msg({ de: M1, texto: `https://www.instagram.com/reel/${x}/` }));
    refs.push((await ultimo()).id);
  }
  const [errada, certa] = refs;
  await manda(msg({ de: M1, doc: 'UNICO.MOV' }));
  const b = (await ultimo()).id;
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  await P.proximo('pc-u');
  await P.casar('pc-u', [{ solto: b, pedido: errada }]);
  await envelhece(errada);
  assert.equal((await P.proximo('pc-u')).id, errada);
  const [antes, cit] = [enviados.length, citacoes.length];
  await assert.rejects(P.soltarBruto(errada, 'pc-u', { arquivos: ['UNICO.MOV'] }), /sem bruto/, 'só solta tudo quando o PC diz que nada foi montado');
  await P.soltarBruto(errada, 'pc-u', { arquivos: ['UNICO.MOV'], motivos: { 'UNICO.MOV': 'mostra o Doomsday' }, todos: true });
  const e = await pedido(errada);
  assert.deepEqual([e.status, e.midias.length, e.trabalhador], ['coletando', 0, null]);
  const job = await P.proximo('pc-u');
  assert.deepEqual([job.tarefa, job.soltos[0].id, job.soltos[0].pista], ['casar', b, 'mostra o Doomsday']);
  await P.casar('pc-u', [{ solto: b, pedido: certa }]);
  assert.deepEqual([(await pedido(certa)).status, (await pedido(certa)).midias[0].fileName], ['novo', 'UNICO.MOV']);
  assert.deepEqual([enviados.length, citacoes.length], [antes, cit], 'nenhuma mensagem para ele');
  // o que ele mesmo ligou, só ele desliga
  await manda(msg({ de: M1, texto: 'https://www.instagram.com/reel/DELE/' }));
  const dele = await ultimo();
  await manda(msg({ de: M1, doc: 'DELE.MOV', cita: dele.msg_ids[0] }));
  await db.run(`UPDATE patrick_pedidos SET status = 'montando', trabalhador = 'pc-u', heartbeat_em = CURRENT_TIMESTAMP WHERE id = $1`, [dele.id]);
  await assert.rejects(P.soltarBruto(dele.id, 'pc-u', { arquivos: ['DELE.MOV'], todos: true }), /sem bruto/);
  await limpaFila();
});

test('♻️ bruto repetido não entra no casar, e link repetido não abre outro pedido', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const P1 = `${PATRICK}@s.whatsapp.net`;
  const M1 = `${MATEUS}@s.whatsapp.net`;
  const total = async () => (await db.get('SELECT count(*)::int AS n FROM patrick_pedidos')).n;
  const url = 'https://www.instagram.com/reel/REPETE/';
  await manda(msg({ de: M1, texto: `${url}?igsh=a` }));
  const ref = await ultimo();
  await manda(msg({ de: P1, doc: 'X1.MOV', sha: 'sha-x1' }));
  const x1 = await ultimo();
  let n = await total();
  const mudo = enviados.length;
  // ainda solto, com outro nome: mesmo conteúdo
  let id = await manda(msg({ de: M1, doc: 'renomeado.MOV', sha: 'sha-x1' }));
  assert.ok(reagiuEm(id, '♻️'));
  assert.equal(await total(), n);
  // mesmo nome e tamanho, conteúdo diferente: é outro bruto
  await manda(msg({ de: P1, doc: 'X1.MOV', sha: 'sha-outro' }));
  assert.equal(await total(), n + 1);
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE id = $1`, [(await ultimo()).id]);
  // link repetido, com ref ainda aberta
  id = await manda(msg({ de: M1, texto: 'https://www.instagram.com/reels/REPETE/?igsh=b' }));
  assert.ok(reagiuEm(id, '♻️'));
  assert.equal(await total(), n + 1);
  // respondendo esse link repetido com um bruto novo: entra no pedido aberto
  await manda(msg({ de: P1, doc: 'X2.MOV', sha: 'sha-x2', cita: id }));
  assert.equal((await pedido(ref.id)).midias.length, 1);
  // já entregue: reenvio continua barrado, respondendo ou não
  await envelhece(ref.id);
  await db.run(`UPDATE patrick_pedidos SET status = 'entregue' WHERE id = $1`, [ref.id]);
  n = await total();
  id = await manda(msg({ de: M1, doc: 'X2.MOV', sha: 'sha-x2' }));
  assert.ok(reagiuEm(id, '♻️'));
  id = await manda(msg({ de: M1, doc: 'X2.MOV', sha: 'sha-x2', cita: ref.msg_ids[0] }));
  assert.ok(reagiuEm(id, '♻️'));
  assert.equal((await pedido(ref.id)).ajustes.length, 0, 'não vira "bruto novo"');
  assert.equal(await total(), n);
  // o mesmo bruto respondendo OUTRA ref vale
  await manda(msg({ de: M1, texto: 'https://www.instagram.com/reel/OUTRAREF/' }));
  const outra = await ultimo();
  await manda(msg({ de: M1, doc: 'X2.MOV', sha: 'sha-x2', cita: outra.msg_ids[0] }));
  assert.equal((await pedido(outra.id)).status, 'novo');
  // cancelado não conta: mandar de novo é querer fazer
  await P.cancelarPc(x1.id);
  await manda(msg({ de: P1, doc: 'X1.MOV', sha: 'sha-x1' }));
  assert.equal((await ultimo()).status, 'solto');
  assert.equal(enviados.length, mudo, 'nenhum texto no grupo');
});

test('♻️ repetido visto pelo PC (comprimido), e bruto respondendo ref encerrada não some', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const M1 = `${MATEUS}@s.whatsapp.net`;
  await manda(msg({ de: M1, texto: 'https://www.instagram.com/reel/GEMEA/?a=1' }));
  const velha = await ultimo();
  await P.cancelarPc(velha.id);
  await manda(msg({ de: M1, texto: 'https://www.instagram.com/reel/GEMEA/?a=2' }));
  const nova = await ultimo();
  assert.notEqual(nova.id, velha.id);
  await manda(msg({ de: M1, doc: 'G.MOV', sha: 'sha-g', cita: velha.msg_ids[0] }));
  assert.equal((await pedido(nova.id)).status, 'novo', 'foi pra gêmea aberta');
  await P.cancelarPc(nova.id);
  await manda(msg({ de: M1, doc: 'H.MOV', sha: 'sha-h', cita: velha.msg_ids[0] }));
  assert.equal((await pedido(velha.id)).status, 'novo', 'sem gêmea: reabre');
  await limpaFila();
  await manda(msg({ de: M1, texto: 'https://www.instagram.com/reel/QUALQUER/' }));
  const i1 = await manda(msg({ de: M1, doc: 'comprimido.mp4', sha: 'sha-c' }));
  const s = await ultimo();
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  const job = await P.proximo('pc-x');
  assert.ok(job.cancelados.includes(velha.id));
  const mudo = enviados.length;
  const r = await P.casar('pc-x', [{ solto: s.id, pedido: null, repetido: '#12' }]);
  assert.deepEqual([r.repetidos, r.sem_ref, r.juntados], [1, 0, 0]);
  const p = await pedido(s.id);
  assert.deepEqual([p.status, p.nota], ['cancelado', 'repetido do #12']);
  assert.ok(reagiuEm(i1, '♻️'));
  assert.equal(enviados.length, mudo);
});

test('leitura pura: aprovação, links e mídia', (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const { aprova, linksDe, midiaDe } = P._puro;
  for (const s of ['aprovado', 'Aprovado!', '✅', '👍', 'pode mandar', 'aprovo', 'tá aprovado']) assert.ok(aprova(s), s);
  for (const s of ['aprovado mas muda a música', 'desaprovado', 'aprovadíssimo', 'tira o emoji']) assert.ok(!aprova(s), s);
  assert.deepEqual(linksDe('olha (https://x.com/a), e https://y.com/b.'), ['https://x.com/a', 'https://y.com/b']);
  assert.equal(midiaDe({ documentMessage: { mimetype: 'application/pdf', fileName: 'a.pdf' } }), null);
  assert.equal(midiaDe({ documentMessage: { mimetype: 'application/octet-stream', fileName: 'IMG_1.MOV' } }).tipo, 'document');
});

test('rotas: token de aparelho, fila e upload da prévia em bytes', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const express = require('express');
  const store = require('../lib/jarvis/devices/store');
  const antes = store.authenticateToken;
  store.authenticateToken = async (tok) =>
    tok === 'jdv_pc' ? { id: 'pc-rota', kind: 'pc', name: 'PC' } : tok === 'jdv_cel' ? { id: 'cel', kind: 'phone' } : null;
  t.after(() => { store.authenticateToken = antes; });
  delete require.cache[require.resolve('../routes/patrick')];
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/patrick', require('../routes/patrick'));
  app.use('/api/jarvis-device', require('../routes/jarvis-device'));
  const srv = app.listen(0);
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}/api/patrick`;
  const h = (tok) => ({ authorization: `Bearer ${tok}` });

  assert.equal((await fetch(`${base}/proximo`)).status, 401);
  assert.equal((await fetch(`${base}/proximo`, { headers: h('jdv_cel') })).status, 403);

  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado')`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/ROTA/' }));
  const p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_R.MOV', cita: p.msg_ids[0] }));
  await envelhece(p.id);

  let r = await fetch(`${base}/proximo`, { headers: h('jdv_pc') });
  const { pedido } = await r.json();
  assert.equal(pedido.id, p.id);
  r = await fetch(`${base}/pedidos/${p.id}/sinal`, { method: 'POST', headers: { ...h('jdv_pc'), 'content-type': 'application/json' }, body: JSON.stringify({ nota: 'baixando', sessao: 's9' }) });
  assert.equal(r.status, 200);
  const grande = Buffer.alloc(5 * 1024 * 1024, 7); // passa do limite de 2 MB do json global
  r = await fetch(`${base}/pedidos/${p.id}/previa`, { method: 'POST', headers: { ...h('jdv_pc'), 'content-type': 'application/octet-stream', 'x-arquivo': encodeURIComponent('prévia 9.mp4') }, body: grande });
  assert.equal(r.status, 200, await r.clone().text());
  assert.deepEqual(await r.json(), { status: 'previa', versao: 1 });
  assert.equal(enviados[enviados.length - 1].bytes, grande.length);
  assert.equal(enviados[enviados.length - 1].opts.fileName, 'prévia 9.mp4');
  r = await fetch(`${base}/pedidos/${p.id}/final`, { method: 'POST', headers: { ...h('jdv_pc'), 'content-type': 'application/octet-stream' }, body: Buffer.from('x') });
  assert.equal(r.status, 409, 'final só depois de aprovado');
  // final: pequeno vai nos bytes; acima de 90 MB vai por link, que morre no fim do envio; acima de 200 MB é recusado
  const linkAntes = process.env.JARVIS_PUBLIC_URL;
  process.env.JARVIS_PUBLIC_URL = `http://127.0.0.1:${srv.address().port}`;
  t.after(() => { if (linkAntes === undefined) delete process.env.JARVIS_PUBLIC_URL; else process.env.JARVIS_PUBLIC_URL = linkAntes; });
  const aprova = (corpo) => fetch(`${base}/pedidos/${p.id}/aprovar`, { method: 'POST', headers: { ...h('jdv_pc'), 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
  const mandaFinal = async (tam) => {
    assert.equal((await (await fetch(`${base}/proximo?so=exportar`, { headers: h('jdv_pc') })).json()).pedido.id, p.id);
    return fetch(`${base}/pedidos/${p.id}/final`, { method: 'POST', headers: { ...h('jdv_pc'), 'content-type': 'application/octet-stream', 'x-arquivo': encodeURIComponent('30-12 Seleção.mp4') }, body: Buffer.alloc(tam, 7) });
  };
  assert.equal((await aprova({})).status, 200);
  r = await mandaFinal(1000);
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(enviados.at(-1).bytes, 1000);
  assert.equal(enviados.at(-1).opts.url, undefined);
  assert.equal((await aprova({})).status, 409, 'entregue só sai outra vez com deNovo');
  assert.equal((await aprova({ deNovo: true })).status, 200);
  r = await mandaFinal(118308596);
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal((await r.json()).status, 'entregue');
  assert.equal(enviados.at(-1).bytes, 118308596, 'chegou inteiro pelo link');
  assert.equal(enviados.at(-1).opts.fileName, '30-12 Seleção.mp4');
  assert.equal((await fetch(enviados.at(-1).opts.url)).status, 404, 'o link morre no fim do envio');
  const quantos = enviados.length;
  assert.equal((await aprova({ deNovo: true })).status, 200);
  r = await mandaFinal(200 * 1024 * 1024 + 1).catch(() => null); // recusado antes de ler o corpo: a conexão pode cair
  if (r) assert.equal(r.status, 413);
  assert.equal(enviados.length, quantos, 'acima de 200 MB nada sai');
  await db.run(`UPDATE patrick_pedidos SET status = 'previa', trabalhador = NULL WHERE id = $1`, [p.id]);
  r = await fetch(`${base}/pedidos`, { headers: h('jdv_pc') });
  assert.equal((await r.json()).pedidos[0].id, p.id);
  r = await fetch(`${base}/lance`, { method: 'POST', headers: { ...h('jdv_pc'), 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 400);
  r = await fetch(`${base}/pedidos/${p.id}/pronto`, { method: 'POST', headers: h('jdv_pc') });
  assert.equal(r.status, 409, 'já tem prévia');
  r = await fetch(`${base}/config`, { headers: h('jdv_pc') });
  assert.equal((await r.json()).config.grupo, GRUPO);
});

test('pedir o bruto: só pedido de verdade, sem confundir com ajuste', () => {
  const { pedeOriginal, nomeFinal } = P._puro;
  const pedeBruto = (t) => !!pedeOriginal(t)?.bruto;
  const pedeRef = (t) => !!pedeOriginal(t)?.ref;
  for (const t of ['Responde o bruto desse que eu enviei pra eu analisar pfv', 'manda o bruto', 'Me manda o bruto desse vídeo aí, por favor', 'cadê o bruto desse?',
    'qual é o bruto desse', 'manda o bruto do 134', 'põe um pontinho ali, responde o bruto daquele vídeo']) assert.equal(pedeBruto(t), true, t);
  for (const t of ['usa o bruto novo que mandei', 'manda de novo com outro trecho do bruto', 'manda com o bruto sem cortes', 'troca o take, o bruto tem um melhor',
    'aprovado', 'Deixa o último take que é o da ref sem zoom', 'mandei o bruto errado', 'refaz com o bruto que o Patrick enviou']) assert.equal(pedeBruto(t), false, t);
  for (const t of ['manda a ref desse', 'responde a ref desse vídeo', 'cadê a referência?', 'qual é a ref do 134', 'manda o bruto e a ref desse']) assert.equal(pedeRef(t), true, t);
  for (const t of ['manda igual a ref', 'deixa como na ref', 'mostra a ref no final do vídeo', 'manda de novo com a ref maior', 'a ref é outra', 'refaz', 'passa a ref mais rápido'])
    assert.equal(pedeOriginal(t), null, t);
  assert.equal(nomeFinal('23-12 Natal.mp4', 9), '23-12 Natal.mp4');
  assert.equal(nomeFinal('23-12 Seleção 2', 9), '23-12 Seleção 2.mp4');
  assert.equal(nomeFinal('../a:b?.mp4', 9), 'ab.mp4');
  assert.equal(nomeFinal('', 9), '9 ptk.mp4');
});

test('pedir o bruto: responde a mensagem do bruto com um ponto e não mexe no pedido', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const M = `${MATEUS}@s.whatsapp.net`;
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado')`);
  const link = await manda(msg({ de: M, texto: 'https://www.instagram.com/reel/BRUTOMARCA/' }));
  const p0 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: M, texto: 'manda o bruto', cita: link }));
  assert.match(ultimoTexto(), /ainda não tem bruto/);
  const bruto = await manda(msg({ de: PATRICK_LID, doc: 'IMG_1086.MOV', cita: link }));
  await envelhece(p0.id);
  await P.proximo('pc-b');
  await P.previa(p0.id, 'pc-b', Buffer.from('mp4'));
  const antes = await pedido(p0.id);

  await manda(msg({ de: M, texto: 'Responde o bruto desse que eu enviei pra eu analisar pfv', cita: antes.previa_msg_id }));
  let c = citacoes.at(-1);
  assert.equal(c.text, '.');
  assert.equal(c.number, GRUPO);
  assert.equal(c.quoted.key.id, bruto);
  assert.equal(c.quoted.key.participant, PATRICK_LID);
  assert.equal(c.quoted.message.documentMessage.fileName, 'IMG_1086.MOV');
  let p = await pedido(p0.id);
  assert.equal(p.status, 'previa');
  assert.equal(p.ajustes.length, 0, 'não vira ajuste');

  // com a mensagem ainda na Evolution, cita a original; e pelo número, sem responder nada
  guardadas.add(bruto);
  const nc = citacoes.length;
  await manda(msg({ de: M, texto: `manda o bruto do ${p0.id}` }));
  assert.equal(citacoes.length, nc, '"manda" envia o arquivo de novo');
  assert.equal(enviados.at(-1).opts.fileName, 'IMG_1086.MOV');
  assert.equal(enviados.at(-1).opts.mediatype, 'document');
  await manda(msg({ de: M, texto: `responde o bruto do ${p0.id}` }));
  c = citacoes.at(-1);
  assert.equal(c.quoted.key.id, bruto);
  assert.equal(c.quoted.message, undefined);
  const n = citacoes.length;
  await manda(msg({ de: M, texto: 'manda o bruto' }));
  assert.equal(citacoes.length, n);
  assert.match(ultimoTexto(), /De qual vídeo/);
  await manda(msg({ de: M, texto: `cadê o bruto do ${p0.id}` }));
  assert.equal(citacoes.length, n + 1, '"cadê" marca a original');
  citacoes.pop();

  // o Patrick pedindo não aciona; o nome do final vem do PC
  await manda(msg({ de: PATRICK_LID, texto: 'manda o bruto', cita: antes.previa_msg_id }));
  assert.equal(citacoes.length, n);
  await manda(msg({ de: M, texto: 'aprovado', cita: antes.previa_msg_id }));
  await P.proximo('pc-b');
  await P.final(p0.id, 'pc-b', Buffer.from('final'), '23-12 Natal.mp4');
  assert.equal(enviados.at(-1).opts.fileName, '23-12 Natal.mp4');
});

test('quantos vídeos faltam: responde com a lista e não mexe em pedido nenhum', async (t) => {
  const { perguntaFalta, textoFalta } = P._puro;
  for (const x of ['quantos vídeos faltam pra terminar?', 'Jarvis, quantos faltam', 'quantos vídeos ainda tão faltando', 'falta quantos vídeos?', 'quais faltam?',
    'o que falta?', 'E aí, quanto falta pra acabar', 'status', 'fila?']) assert.equal(perguntaFalta(x), true, x);
  for (const x of ['ainda ta faltando videos do patrick', 'faltou o emoji no fim', 'aprovado', 'SÓ FALTAM 11 GOLS PRO ROBOZÃO', 'manda o bruto', 'tira o texto da fila de cima'])
    assert.equal(perguntaFalta(x), false, x);
  assert.equal(textoFalta([]), '🎬 Fila vazia');
  assert.equal(
    textoFalta([{ id: 47, status: 'coletando' }, { id: 118, status: 'previa' }, { id: 129, status: 'montando' }, { id: 130, status: 'previa' }, { id: 134, status: 'ajustar' }, { id: 145, status: 'solto' }]),
    '🎬 2 na fila\n👀 2 prévias esperando ✅\n🎥 1 ref sem bruto\n❓ 1 bruto sem ref'
  );
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const M = `${MATEUS}@s.whatsapp.net`;
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado')`);
  const link = await manda(msg({ de: M, texto: 'https://www.instagram.com/reel/FALTAM/' }));
  const p0 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: PATRICK_LID, doc: 'IMG_F.MOV', cita: link }));
  await manda(msg({ de: M, texto: 'quantos vídeos faltam pra terminar?' }));
  assert.equal(ultimoTexto(), '🎬 1 na fila');
  assert.equal((await pedido(p0.id)).textos.length, 0, 'a pergunta não vira recado do pedido');
  P._setTranscrever(async () => 'Quantos vídeos faltam?');
  const n = enviados.length;
  await manda(msg({ de: M, audio: true }));
  assert.equal(enviados.length, n + 1, 'por áudio também');
  await envelhece(p0.id);
  await P.proximo('pc-f');
  await P.previa(p0.id, 'pc-f', Buffer.from('mp4'));
  await manda(msg({ de: M, texto: 'quantos segundos faltam aqui?', cita: (await pedido(p0.id)).previa_msg_id }));
  assert.equal((await pedido(p0.id)).ajustes.length, 1, 'sobre aquele vídeo continua ajuste');
});

test('pedir a ref: marca a mensagem do link; o que tinha virado ajuste sai da fila', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const M = `${MATEUS}@s.whatsapp.net`;
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado')`);
  const url = 'https://www.instagram.com/reel/REFMARCA/?igsh=1';
  const link = await manda(msg({ de: M, texto: url }));
  const p0 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: PATRICK_LID, doc: 'IMG_REF.MOV', cita: link }));
  await envelhece(p0.id);
  await P.proximo('pc-ref');
  await P.previa(p0.id, 'pc-ref', Buffer.from('mp4'));
  const { previa_msg_id: previa } = await pedido(p0.id);

  // a Evolution não tem mais a mensagem: vai o link escrito
  await manda(msg({ de: M, texto: 'manda a ref desse', cita: previa }));
  assert.equal(ultimoTexto(), url);

  guardadas.add(link);
  textos.set(link, url);
  await manda(msg({ de: M, texto: 'manda a ref desse', cita: previa }));
  assert.equal(citacoes.at(-1).quoted.key.id, link);
  assert.equal(citacoes.at(-1).text, url, '"manda" envia o link de novo');
  await manda(msg({ de: M, texto: 'responde a ref desse', cita: previa }));
  assert.equal(citacoes.at(-1).text, '.');
  textos.set(link, `https://www.instagram.com/reel/OUTRA/ ${url}`);
  await manda(msg({ de: M, texto: 'manda a ref desse', cita: previa }));
  assert.equal(citacoes.at(-1).text, url, 'mensagem com vários links: diz qual é');
  let p = await pedido(p0.id);
  assert.equal(p.status, 'previa');
  assert.equal(p.ajustes.length, 0);

  // já tinha entrado como ajuste antes de o robô saber: sai, e o ajuste de verdade fica
  const falso = { de: 'mateus', texto: 'manda a ref desse', em: 'x' };
  const poe = (l) => db.run(`UPDATE patrick_pedidos SET status = 'ajustar', ajustes = $2::jsonb WHERE id = $1`, [p0.id, JSON.stringify(l)]);
  await poe([falso]);
  await manda(msg({ de: M, texto: 'manda a ref desse', cita: previa }));
  p = await pedido(p0.id);
  assert.deepEqual([p.status, p.ajustes.length], ['previa', 0]);
  await poe([falso, { de: 'mateus', texto: 'tira o emoji', em: 'x' }]);
  await manda(msg({ de: M, texto: 'manda a ref desse', cita: previa }));
  p = await pedido(p0.id);
  assert.deepEqual([p.status, p.ajustes.map((a) => a.texto)], ['ajustar', ['tira o emoji']]);
});

test('assistente: retrato com as contas prontas e leitura da saída da IA', () => {
  const { retrato, lerSaida } = require('../lib/patrick-assistente');
  const agora = new Date('2026-12-23T06:00:00Z'); // 03:00 em Brasília
  const t = retrato([
    { id: 1, status: 'entregue', versao: 2, criado_em: '2026-12-22T01:00:00Z', atualizado_em: '2026-12-23T01:00:00Z', entregue_em: '2026-12-23T01:30:00Z', nome: 'Natal', resumo: 'ceia', midias: [{ papel: 'bruto', fileName: 'A.MOV' }], ref_url: 'https://x/reel/A/?igsh=1' },
    { id: 2, status: 'coletando', versao: 0, criado_em: '2026-12-23T05:00:00Z', atualizado_em: '2026-12-23T05:00:00Z', midias: [], ref_url: 'https://x/reel/B/' },
    { id: 3, status: 'previa', versao: 1, criado_em: '2026-12-23T05:00:00Z', atualizado_em: '2026-12-23T05:00:00Z', midias: [], ajustes: [{ texto: 'tira o emoji', em: '2026-12-23T05:10:00Z' }] }
  ], agora);
  assert.match(t, /Hoje é 23\/12, ontem foi 22\/12/);
  assert.match(t, /Prontos \(entregues\) no total: 1 \(#1\)/);
  assert.match(t, /22\/12: 1 \(#1\)/, 'dia da entrega em Brasília, não em UTC');
  assert.match(t, /Refs sem bruto: 1 \(#2\)/);
  assert.match(t, /#1 "Natal": PRONTO, final entregue, versão 2 \| chegou 21\/12 22:00 \| entregue 22\/12 22:30 \| bruto A\.MOV \| sobre: ceia/);
  assert.match(t, /ajustes pedidos: \(23\/12 02:10\) "tira o emoji"/);
  assert.deepEqual(lerSaida('ACAO: pergunta\nPEDIDOS: 1, #2\nRESPOSTA: Saiu "hoje"\n- #1'), { acao: 'pergunta', enviar: false, pedidos: [1, 2], resposta: 'Saiu "hoje"\n- #1' });
  assert.deepEqual(lerSaida('ACAO: nada\nPEDIDOS:\nRESPOSTA:'), { acao: 'nada', enviar: false, pedidos: [], resposta: '' });
  assert.deepEqual(lerSaida('ACAO: ref\nMODO: enviar\nPEDIDOS: 3\nRESPOSTA:'), { acao: 'ref', enviar: true, pedidos: [3], resposta: '' });
  assert.deepEqual(lerSaida('ACAO: previa\nMODO:\nPEDIDOS: 3, 4\nRESPOSTA:'), { acao: 'previa', enviar: false, pedidos: [3, 4], resposta: '' });
  assert.equal(lerSaida('não sei'), null);
});

test('assistente no grupo: pergunta é respondida, ajuste segue ajuste, e palpite da IA não mexe em vídeo', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const M = `${MATEUS}@s.whatsapp.net`;
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado')`);
  const link = await manda(msg({ de: M, texto: 'https://www.instagram.com/reel/ASSIST/' }));
  const p0 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: PATRICK_LID, doc: 'IMG_A.MOV', cita: link }));
  await envelhece(p0.id);
  await P.proximo('pc-as');
  await P.dados(p0.id, { nome: 'Natal', resumo: 'ceia\ncom a família' });
  await P.previa(p0.id, 'pc-as', Buffer.from('mp4'));
  const { previa_msg_id: cita } = await pedido(p0.id);
  const vistos = [];
  let volta = null;
  P._setEntender(async (o) => { vistos.push(o); return volta; });
  t.after(() => P._setEntender(async () => null));
  const estado = async () => { const p = await pedido(p0.id); return [p.status, p.ajustes.length]; };

  volta = { acao: 'pergunta', pedidos: [], resposta: 'Saíram 3 hoje.' };
  await manda(msg({ de: M, texto: 'quantos tu fez hoje?' }));
  assert.equal(ultimoTexto(), 'Saíram 3 hoje.');
  assert.equal(vistos.at(-1).pedidos.find((x) => x.id === p0.id).resumo, 'ceia com a família');
  await manda(msg({ de: M, texto: 'esse tem quantas versões?', cita }));
  assert.equal(vistos.at(-1).citado.id, p0.id);
  assert.equal(vistos.at(-1).conversa.length, 1, 'lembra da pergunta anterior');
  assert.deepEqual(await estado(), ['previa', 0], 'pergunta não mexe no vídeo');

  volta = { acao: 'nada', pedidos: [], resposta: '' };
  await manda(msg({ de: M, texto: 'kkkkk', cita }));
  assert.deepEqual(await estado(), ['previa', 0]);

  // ajuste sem responder o vídeo: com outra prévia esperando, pergunta em vez de confiar no palpite da IA
  volta = { acao: 'ajuste', pedidos: [p0.id], resposta: '' };
  const outra = await db.get(`INSERT INTO patrick_pedidos (remetente, status, versao) VALUES ('mateus', 'previa', 1) RETURNING id`);
  await manda(msg({ de: M, texto: 'aumenta a letra' }));
  assert.deepEqual(await estado(), ['previa', 0]);
  assert.match(ultimoTexto(), /De qual vídeo/);
  await db.run(`DELETE FROM patrick_pedidos WHERE id = $1`, [outra.id]);
  P._reset();
  await manda(msg({ de: M, texto: `no ${p0.id} aumenta a letra` }));
  assert.deepEqual(await estado(), ['ajustar', 1]);
  assert.equal(ultimaReacao(), '✍️');
  volta = { acao: 'ajuste', pedidos: [p0.id], resposta: '' };
  await manda(msg({ de: M, texto: 'tira o emoji', cita }));
  assert.deepEqual(await estado(), ['ajustar', 2]);
  volta = { acao: 'bruto', pedidos: [p0.id], resposta: '' };
  await manda(msg({ de: M, texto: 'me mostra a gravação original', cita }));
  assert.equal(citacoes.at(-1).quoted.message.documentMessage.fileName, 'IMG_A.MOV');
  assert.deepEqual(await estado(), ['ajustar', 2]);

  // IA fora do ar: regras fixas. Aprovar, cancelar e o Patrick nunca passam por ela.
  P._setEntender(async () => { throw new Error('fora do ar'); });
  await manda(msg({ de: M, texto: 'sobe a música', cita }));
  assert.deepEqual(await estado(), ['ajustar', 3]);
  await manda(msg({ de: M, texto: 'quantos vídeos faltam?' }));
  assert.match(ultimoTexto(), /1 na fila/);
  const n = vistos.length;
  P._setEntender(async (o) => { vistos.push(o); return null; });
  await manda(msg({ de: PATRICK_LID, texto: 'quando sai o meu?', cita }));
  await db.run(`UPDATE patrick_pedidos SET status = 'previa' WHERE id = $1`, [p0.id]);
  await manda(msg({ de: M, texto: 'aprovado', cita }));
  assert.equal((await estado())[0], 'aprovado');
  assert.equal(vistos.length, n);
});

test('manda a prévia e o final de novo: a prévia reenviada aprova a mesma versão', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const M = `${MATEUS}@s.whatsapp.net`;
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado')`);
  const link = await manda(msg({ de: M, texto: 'https://www.instagram.com/reel/REENVIA/' }));
  const p0 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: PATRICK_LID, doc: 'IMG_V.MOV', cita: link }));
  await envelhece(p0.id);
  await P.proximo('pc-re');
  await P.previa(p0.id, 'pc-re', Buffer.from('mp4'));
  const velha = (await pedido(p0.id)).previa_msg_id;
  P._setEntender(async () => ({ acao: 'previa', enviar: true, pedidos: [p0.id], resposta: '' }));
  t.after(() => P._setEntender(async () => null));
  await manda(msg({ de: M, texto: 'me manda as previas que estão esperando' }));
  const e = enviados.at(-1);
  assert.equal(e.opts.mediatype, 'video');
  assert.match(e.opts.caption, /^🎬 Prévia #\d+ · ✅ aprova/);
  let p = await pedido(p0.id);
  assert.equal(p.status, 'previa');
  const nova = Object.keys(p.previas).find((x) => x !== velha);
  assert.equal(p.previas[nova], 1);
  await manda(reacao({ de: MATEUS, alvo: nova, emoji: '✅' }));
  assert.equal((await pedido(p0.id)).status, 'aprovado');
  P._setEntender(async () => ({ acao: 'final', enviar: true, pedidos: [p0.id], resposta: '' }));
  await manda(msg({ de: M, texto: `me envia o final do ${p0.id}` }));
  assert.match(ultimoTexto(), /já está saindo/);
  await P.proximo('pc-re');
  await P.final(p0.id, 'pc-re', Buffer.from('mp4'), '23-12 Natal.mp4');
  assert.equal((await pedido(p0.id)).status, 'entregue');
  const antes = enviados.length;
  await manda(msg({ de: M, texto: 'manda o final desse', cita: nova }));
  assert.equal(enviados.length, antes + 1);
  assert.equal(enviados.at(-1).opts.mediatype, 'document');
  assert.equal(enviados.at(-1).opts.fileName, '23-12 Natal.mp4');
});

test('descarta: tira o vídeo da fila em vez de virar ajuste; descartar um pedaço é ajuste', async (t) => {
  for (const x of ['Descarta', 'descarta esse vídeo', 'pode descartar', 'descartado!', 'cancela', 'Cancela esse']) assert.ok(P._puro.CANCELA.test(x), x);
  for (const x of ['descarta esse take', 'descarta o texto do começo', 'não descarta', 'descarta a música']) assert.ok(!P._puro.CANCELA.test(x), x);
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const M = `${MATEUS}@s.whatsapp.net`;
  const cria = async (n) => {
    const link = await manda(msg({ de: M, texto: `https://www.instagram.com/reel/DESC${n}/` }));
    const p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
    await manda(msg({ de: PATRICK_LID, doc: `IMG_D${n}.MOV`, cita: link }));
    await envelhece(p.id);
    await P.proximo('pc-de');
    await P.previa(p.id, 'pc-de', Buffer.from('mp4'));
    return pedido(p.id);
  };
  t.after(() => P._setEntender(async () => null));
  const a = await cria(1);
  await manda(msg({ de: M, texto: 'Descarta', cita: a.previa_msg_id }));
  assert.deepEqual([(await pedido(a.id)).status, (await pedido(a.id)).ajustes.length], ['cancelado', 0]);

  const b = await cria(2);
  P._setEntender(async () => ({ acao: 'cancelar', enviar: false, pedidos: [b.id], resposta: '' }));
  await manda(msg({ de: M, texto: 'tira aquele da fila' })); // sem responder e sem número: confirma antes
  assert.equal((await pedido(b.id)).status, 'previa');
  assert.match(ultimoTexto(), /^Descarto #\d+\? Responde \*sim\*\.$/);
  await manda(msg({ de: M, texto: 'não precisa mais fazer esse', cita: b.previa_msg_id }));
  assert.equal((await pedido(b.id)).status, 'cancelado');
  const c = await cria(3);
  P._setEntender(async () => ({ acao: 'cancelar', enviar: false, pedidos: [c.id], resposta: '' }));
  await manda(msg({ de: M, texto: `não precisa mais do ${c.id}` }));
  assert.equal((await pedido(c.id)).status, 'cancelado');
});

test('❌ do Mateus descarta o vídeo ou a ref sem mensagem; tirar o ❌ desfaz', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const M = `${MATEUS}@s.whatsapp.net`;
  const st = async (id) => (await pedido(id)).status;
  const novoLink = async (x) => {
    const link = await manda(msg({ de: M, texto: x }));
    return [link, await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`)];
  };
  // ref ainda sem bruto
  const [l1, a] = await novoLink('https://www.instagram.com/reel/XIS1/');
  const n = enviados.length;
  await manda(reacao({ de: '5511900000000', alvo: l1, emoji: '❌' }));
  assert.equal(await st(a.id), 'coletando', 'só vale do Mateus');
  await manda(reacao({ de: MATEUS, alvo: l1, emoji: '❌' }));
  assert.equal(await st(a.id), 'cancelado');
  await manda(reacao({ de: MATEUS, alvo: l1, emoji: '' }));
  assert.equal(await st(a.id), 'coletando');
  assert.equal(enviados.length, n, 'nenhuma mensagem no grupo');

  // no meio da montagem: o PC para e, desfazendo, volta para a fila
  const bruto = await manda(msg({ de: PATRICK_LID, doc: 'IMG_X.MOV', cita: l1 }));
  await envelhece(a.id);
  assert.equal((await P.proximo('pc-x')).pedido?.id ?? a.id, a.id);
  await manda(reacao({ de: MATEUS, alvo: bruto, emoji: '❌' }));
  assert.equal(await st(a.id), 'cancelado');
  await assert.rejects(P.previa(a.id, 'pc-x', Buffer.from('mp4')));
  await manda(reacao({ de: MATEUS, alvo: bruto, emoji: '' }));
  assert.equal(await st(a.id), 'novo');
  await envelhece(a.id);
  await P.proximo('pc-x');
  await P.previa(a.id, 'pc-x', Buffer.from('mp4'));
  const { previa_msg_id: previa } = await pedido(a.id);

  // prévia: ❌ descarta, trocar por ✅ aprova; ✅ → ❌ → nada volta como prévia
  await manda(reacao({ de: MATEUS, alvo: previa, emoji: '❌' }));
  assert.equal(await st(a.id), 'cancelado');
  await manda(reacao({ de: MATEUS, alvo: previa, emoji: '✅' }));
  assert.equal(await st(a.id), 'aprovado');
  await manda(reacao({ de: MATEUS, alvo: previa, emoji: '❌' }));
  assert.equal(await st(a.id), 'cancelado');
  await manda(reacao({ de: MATEUS, alvo: previa, emoji: '' }));
  assert.equal(await st(a.id), 'previa');

  // ❌ numa mensagem de ajuste não descarta o vídeo
  const aj = await manda(msg({ de: M, texto: 'sobe a música', cita: previa }));
  await manda(reacao({ de: MATEUS, alvo: aj, emoji: '❌' }));
  assert.equal(await st(a.id), 'ajustar');

  // o link chegou depois do bruto: ❌ no link também descarta
  const b2 = await manda(msg({ de: PATRICK_LID, doc: 'IMG_X2.MOV' }));
  const x2 = 'https://www.instagram.com/reel/XIS2/';
  const l2 = await manda(msg({ de: M, texto: x2, cita: b2 }));
  guardadas.add(l2);
  textos.set(l2, x2);
  const c = await db.get(`SELECT * FROM patrick_pedidos WHERE ref_url = $1`, [x2]);
  await manda(reacao({ de: MATEUS, alvo: l2, emoji: '❌' }));
  assert.equal(await st(c.id), 'cancelado');
  await manda(reacao({ de: MATEUS, alvo: l2, emoji: '' }));
  assert.equal(await st(c.id), 'novo');

  // o mesmo bruto em dois vídeos: pergunta em vez de adivinhar
  await db.run(`INSERT INTO patrick_pedidos (remetente, status, midias, msg_ids) SELECT remetente, 'novo', midias, '[]'::jsonb FROM patrick_pedidos WHERE id = $1`, [c.id]);
  await manda(reacao({ de: MATEUS, alvo: b2, emoji: '❌' }));
  assert.equal(await st(c.id), 'novo');
  assert.match(ultimoTexto(), /Esse bruto está em 2 vídeos/);
});

test('três grupos: prévia na revisão, final nos prontos, resposta onde ele falou', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const REV = '120363000000000002@g.us';
  const PRO = '120363000000000003@g.us';
  const M = `${MATEUS}@s.whatsapp.net`;
  const em = (m, g) => { m.body.data.key.remoteJid = g; return m; };
  await P.salvarConfig({ revisao: REV, prontos: PRO });
  t.after(() => P.salvarConfig({ revisao: '', prontos: '' }));
  assert.equal((await P.lerConfig(true)).grupo, GRUPO, 'o principal continua');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);

  const url = 'https://www.instagram.com/reel/TRESGRUPOS/';
  const link = await manda(msg({ de: M, texto: url }));
  guardadas.add(link);
  textos.set(link, url);
  const bruto = await manda(msg({ de: M, doc: 'IMG_G.MOV', cita: link }));
  const p0 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  assert.equal(p0.midias[0].grupo, GRUPO);
  await envelhece(p0.id);
  await P.proximo('pc-g');
  await P.previa(p0.id, 'pc-g', Buffer.from('mp4'));
  assert.equal(enviados.at(-1).para, REV);
  const { previa_msg_id: previa } = await pedido(p0.id);

  await manda(em(msg({ de: M, texto: 'quantos vídeos faltam?' }), REV));
  assert.equal(enviados.at(-1).para, REV);
  await manda(msg({ de: M, texto: 'quantos vídeos faltam?' }));
  assert.equal(enviados.at(-1).para, GRUPO, 'responde onde ele perguntou');

  // "manda a ref" na revisão: o link vai para lá; "marca o bruto" marca no grupo em que o bruto está
  const nc = citacoes.length;
  await manda(em(msg({ de: M, texto: 'manda a ref desse', cita: previa }), REV));
  assert.deepEqual([enviados.at(-1).para, enviados.at(-1).texto, citacoes.length], [REV, url, nc]);
  await manda(em(msg({ de: M, texto: 'marca o bruto', cita: previa }), REV));
  assert.equal(citacoes.at(-1).number, GRUPO);
  assert.equal(citacoes.at(-1).quoted.key.id, bruto);

  // texto solto na revisão é conversa, não observação da ref que acabou de chegar
  await manda(msg({ de: M, texto: 'https://www.instagram.com/reel/TRESB/' }));
  const p1 = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(em(msg({ de: M, texto: 'boa, esse ficou zica' }), REV));
  assert.equal((await pedido(p1.id)).textos.length, 0);

  // ajuste e ✅ na revisão; o final sai nos prontos e a ref ganha ✅
  await manda(em(msg({ de: M, texto: 'sobe a música', cita: previa }), REV));
  assert.equal((await pedido(p0.id)).status, 'ajustar');
  await envelhece(p0.id);
  await P.proximo('pc-g');
  await P.previa(p0.id, 'pc-g', Buffer.from('mp4'));
  await manda(em(reacao({ de: MATEUS, alvo: (await pedido(p0.id)).previa_msg_id, emoji: '✅' }), REV));
  assert.equal((await pedido(p0.id)).status, 'aprovado');
  await P.proximo('pc-g');
  await P.final(p0.id, 'pc-g', Buffer.from('mp4'), '23-12 Grupo.mp4');
  assert.equal(enviados.at(-1).para, PRO);
  assert.ok(reagiuEm(link, '✅'), 'ref entregue fica com ✅');

  // bruto sem ref: a pergunta sai no grupo dos brutos
  await manda(msg({ de: M, doc: 'IMG_SOLTO.MOV' }));
  await db.run(`UPDATE patrick_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  const job = await P.proximo('pc-g');
  await P.casar('pc-g', [{ solto: job.soltos[0].id, pedido: null, motivo: 'não achei' }]);
  assert.equal(citacoes.at(-1).number, GRUPO);
  assert.match(citacoes.at(-1).text, /Não achei a ref/);
  // grupo desconhecido continua ignorado
  const n = enviados.length;
  await manda(em(msg({ de: M, texto: 'quantos vídeos faltam?' }), '120363000000000009@g.us'));
  assert.equal(enviados.length, n);
});

test('refs mineradas: o robô manda o link, espera o bruto e carimba ✅ na entrega', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const M = `${MATEUS}@s.whatsapp.net`;
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'juntado')`);
  await P.salvarConfig({ prontos: '120363000000000003@g.us' }); // o ✅ na ref só existe com o grupo de prontos
  t.after(() => P.salvarConfig({ prontos: '' }));
  const a = 'https://www.instagram.com/reel/MINA1/';
  const b = 'https://www.instagram.com/reel/MINA2/';
  const n = enviados.length;
  const { refs } = await P.mandarRefs([`${a}?x=1`, b, a]);
  assert.deepEqual(enviados.slice(n).map((x) => [x.para, x.texto]), [[GRUPO, a], [GRUPO, b]], 'um link por mensagem, sem repetir');
  const [ra, rb] = refs;
  const p = await pedido(ra.id);
  assert.deepEqual([p.status, p.ref_url, p.remetente], ['coletando', a, 'mateus']);
  const msgRef = p.msg_ids[0];
  doBot.set(msgRef, 'x');
  textos.set(msgRef, a);

  // de novo, pelo robô ou pelo Mateus: não abre outro
  const n2 = enviados.length;
  assert.equal((await P.mandarRefs([a])).refs[0].repetida, true);
  assert.equal(enviados.length, n2);
  const total = (await db.get(`SELECT count(*)::int AS n FROM patrick_pedidos`)).n;
  await manda(msg({ de: M, texto: `${a}?igsh=1` }));
  assert.equal((await db.get(`SELECT count(*)::int AS n FROM patrick_pedidos`)).n, total);
  await assert.rejects(P.mandarRefs(['oi']), /sem link/);

  // ❌ no link descarta; o outro recebe o bruto respondendo o link do robô
  const pb = await pedido(rb.id);
  doBot.set(pb.msg_ids[0], 'x');
  textos.set(pb.msg_ids[0], b);
  await manda(reacao({ de: MATEUS, alvo: pb.msg_ids[0], emoji: '❌' }));
  assert.equal((await pedido(rb.id)).status, 'cancelado');
  await manda(msg({ de: PATRICK_LID, doc: 'IMG_MINA.MOV', cita: msgRef }));
  assert.equal((await pedido(ra.id)).midias.length, 1);
  await envelhece(ra.id);
  await P.proximo('pc-m');
  await P.previa(ra.id, 'pc-m', Buffer.from('mp4'));
  const { previa_msg_id: previa } = await pedido(ra.id);
  await manda(msg({ de: M, texto: 'marca a ref', cita: previa }));
  assert.equal(citacoes.at(-1).quoted.key.id, msgRef, 'marca a mensagem do robô');
  await manda(reacao({ de: MATEUS, alvo: previa, emoji: '✅' }));
  await P.proximo('pc-m');
  await P.final(ra.id, 'pc-m', Buffer.from('mp4'), '23-12 Mina.mp4');
  const r = reacoes.findLast((x) => x.key.id === msgRef);
  assert.deepEqual([r?.reaction, r?.key.fromMe], ['✅', true]);
});

// ---------------------------------------------------------------- revisão da estrutura (23/12/2026)

const DELE = `${MATEUS}@s.whatsapp.net`;
let nPrevia = 0;
/** Vídeo com a prévia v1 no grupo. */
async function comPrevia(pc = 'pc-rev', nome) {
  const link = await manda(msg({ de: DELE, texto: `https://www.instagram.com/reel/REV${++nPrevia}/` }));
  const { id } = await ultimo();
  const bruto = await manda(msg({ de: DELE, doc: `REV_${nPrevia}.MOV`, cita: link }));
  if (nome) await P.dados(id, { nome, resumo: `vídeo de ${nome}` });
  const p = await montaDeNovo(id, pc);
  return { id, link, bruto, v1: p.previa_msg_id };
}
/** O PC pega o pedido e manda a próxima versão. */
async function montaDeNovo(id, pc = 'pc-rev') {
  await envelhece(id);
  assert.equal((await P.proximo(pc))?.id, id);
  await P.previa(id, pc, Buffer.from('mp4'), 'p.mp4');
  return pedido(id);
}
const status = async (id) => (await pedido(id)).status;
/** A IA responde isto até o fim do teste. */
function iaDiz(t, volta) {
  const vistos = [];
  P._setEntender(async (o) => {
    vistos.push(o);
    const r = typeof volta === 'function' ? volta(o) : volta;
    return r && { enviar: false, pedidos: [], resposta: '', ...r };
  });
  t.after(() => P._setEntender(async () => null));
  return vistos;
}

test('frases exatas: o que aprova, o que cancela e o que é com a IA', () => {
  const { aprova, APROVA_SO, CANCELA, TENTA, VOLTA } = P._puro;
  for (const x of ['aprovado', '✅', 'aprovado!', 'pode mandar', 'manda o final', 'Aprovado, valeu', 'tá aprovado', 'pode mandar pro patrick']) assert.ok(aprova(x), x);
  for (const x of ['aprovado mas tira o emoji', 'pode mandar com outra música', 'pode mandar a prévia de novo', 'pode mandar sem o texto', 'não aprovado', 'aprovado, só corta o fim']) assert.ok(!aprova(x), x);
  for (const x of ['aprovado', 'Aprovado!!', 'top, aprovado', 'aprovado esse aí mano', 'pode mandar', 'ficou bom'.replace('ficou bom', 'aprovado ficou top')]) assert.ok(APROVA_SO.test(x), x);
  for (const x of ['aprovado o do Natal', 'pode mandar os brutos', '👍', 'aprova o 140', 'pode mandar mais dois hoje?']) assert.ok(!APROVA_SO.test(x), x);
  for (const x of ['cancela', 'cancela esse vídeo aí', 'descarta essa ref', 'descarta mano', 'pode cancelar por favor']) assert.ok(CANCELA.test(x), x);
  for (const x of ['cancela esse último ajuste', 'cancela o que eu pedi', 'cancela a música', 'descarta esse take']) assert.ok(!CANCELA.test(x), x);
  for (const x of ['tenta de novo', 'Tenta dnv', 'refaz', 'faz de novo aí', 'manda de novo']) assert.ok(TENTA.test(x), x);
  for (const x of ['tenta de novo sem o texto', 'refaz com o segundo take', 'de novo não']) assert.ok(!TENTA.test(x), x);
  for (const x of ['volta', 'volta com esse', 'traz de volta', 'refaz esse']) assert.ok(VOLTA.test(x), x);
  assert.ok(!VOLTA.test('volta a música do começo'));
});

test('assunto: acha o vídeo pela palavra que ele falou, sem cair em palavra comum', () => {
  const { falouDo, soAponta, destino } = P._puro;
  const p = { id: 140, nome: 'Natal', resumo: 'O jogador abre a ceia com a família; texto no começo e música do Vingadores' };
  for (const x of ['o do natal já saiu?', 'no dos vingadores tira o emoji', 'aquele da família']) assert.ok(falouDo(x, p), x);
  for (const x of ['tira o texto do começo', 'troca a música desse', 'aumenta a letra', 'o do jogador']) assert.ok(!falouDo(x, p), x);
  for (const x of ['esse', 'nesse aqui', 'o do natal', '140', 'é o do Natal']) assert.ok(soAponta(x, p), x);
  for (const x of ['aumenta a letra', 'nesse tira o texto', 'o do messi', 'o da ceia']) assert.ok(!soAponta(x, p), x);
  for (const x of ['o da ceia', 'é o dos vingadores', 'aquele da família']) assert.ok(soAponta(x, p, true), x);
  for (const x of ['tira o texto do começo', 'troca a música', 'o do messi']) assert.ok(!soAponta(x, p, true), x);
  const cfg = { grupo: 'g1', revisao: 'g2', prontos: 'g3', aqui: 'g2' };
  assert.equal(destino(cfg, 'manda a ref do natal').aqui, 'g2');
  assert.equal(destino(cfg, 'manda as refs aqui no grupo').aqui, 'g2');
  assert.equal(destino(cfg, 'manda o final nos prontos').aqui, 'g3');
  assert.equal(destino(cfg, 'manda a ref lá no grupo de refs').aqui, 'g1');
  assert.equal(destino({ ...cfg, aqui: 'g1' }, 'manda a prévia no gp de revisão').aqui, 'g2');
});

test('ajuste, ✅ ou descarte que chega enquanto o robô está enviando não se perde', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  t.after(() => { antesDeEnviar = null; });
  const { id, link } = await comPrevia();
  const v1 = (await pedido(id)).previa_msg_id;
  await manda(msg({ de: DELE, texto: 'corta o começo', cita: v1 }));
  await envelhece(id);
  await P.proximo('pc-rev');
  // durante o envio da v2, ele manda mais um ajuste
  antesDeEnviar = async () => { antesDeEnviar = null; await manda(msg({ de: DELE, texto: 'e tira o texto', cita: v1 })); };
  assert.equal((await P.previa(id, 'pc-rev', Buffer.from('v2'))).status, 'ajustar');
  await envelhece(id);
  let job = await P.proximo('pc-rev');
  assert.deepEqual(job.ajustes.slice(job.ajustes_novos_desde).map((a) => a.texto), ['e tira o texto']);
  // durante o envio da v3, ele aprova a v1: vale a v1
  antesDeEnviar = async () => { antesDeEnviar = null; await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅' })); };
  await P.previa(id, 'pc-rev', Buffer.from('v3'));
  let p = await pedido(id);
  assert.deepEqual([p.status, p.versao, p.versao_final], ['aprovado', 3, 1]);
  assert.equal((await P.proximo('pc-rev')).versao_final, 1);
  // o PC reiniciou no meio do envio do final: volta para aprovado, sem achar que há ajuste novo
  await P.liberar('pc-rev');
  assert.equal(await status(id), 'aprovado');
  await P.proximo('pc-rev');
  // durante o envio do final, outro ajuste: o final sai e o vídeo volta para a fila
  antesDeEnviar = async () => { antesDeEnviar = null; await manda(msg({ de: DELE, texto: 'na real, troca a música', cita: v1 })); };
  assert.equal((await P.final(id, 'pc-rev', Buffer.from('final'), 'x.mp4')).status, 'ajustar');
  await envelhece(id);
  job = await P.proximo('pc-rev');
  assert.deepEqual(job.ajustes.slice(job.ajustes_novos_desde).map((a) => a.texto), ['na real, troca a música'], 'o ajuste largado na aprovação não volta');
  // descarte durante o envio
  antesDeEnviar = async () => { antesDeEnviar = null; await manda(reacao({ de: MATEUS, alvo: link, emoji: '❌' })); };
  await P.previa(id, 'pc-rev', Buffer.from('v4'));
  assert.equal(await status(id), 'cancelado');
});

test('vale a última ordem: ✅ numa prévia com ajuste na fila manda aquela versão; tirar o ✅ devolve o ajuste', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const { id, v1 } = await comPrevia('pc-rev', 'Natal');
  const n = enviados.length;
  await manda(msg({ de: DELE, texto: 'sobe a música', cita: v1 }));
  await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅' }));
  let p = await pedido(id);
  assert.deepEqual([p.status, p.versao_final, p.ajustes[0].descartado], ['aprovado', 1, 'aprovacao']);
  assert.deepEqual(enviados.slice(n).map((x) => x.texto), ['Vai a versão 1 de *Natal*, sem o ajuste que faltava.']);
  await manda(reacao({ de: MATEUS, alvo: v1 }));
  p = await pedido(id);
  assert.deepEqual([p.status, p.ajustes[0].descartado], ['ajustar', undefined]);
  await envelhece(id);
  let job = await P.proximo('pc-rev');
  assert.equal(job.ajustes.length - job.ajustes_novos_desde, 1);
  // montando a v2 e ele aprova a v1: o PC para
  await manda(msg({ de: DELE, texto: 'aprovado', cita: v1 }));
  assert.equal(await status(id), 'aprovado');
  await assert.rejects(P.sinal(id, 'pc-rev', {}), /não está com este PC/);
  await assert.rejects(P.previa(id, 'pc-rev', Buffer.from('v2')), /não está com este PC/);
  // mudou de ideia antes de sair: o ajuste novo refaz, e o velho não volta
  await manda(msg({ de: DELE, texto: 'tira o emoji', cita: v1 }));
  assert.equal(await status(id), 'ajustar');
  await envelhece(id);
  job = await P.proximo('pc-rev');
  assert.deepEqual(job.ajustes.map((a) => a.texto), ['tira o emoji']);
  assert.equal(job.ajustes_novos_desde, 0);
  await P.previa(id, 'pc-rev', Buffer.from('v2'));

  // 23/12/2026, #113: ele marcou a v2 com a v3 já no grupo, e saiu a v2 sem aviso
  const v2 = (await pedido(id)).previa_msg_id;
  const m = enviados.length;
  await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅' }));
  assert.match(enviados.at(-1).texto, /^Vai a versão 1 de \*Natal\*, a que você marcou\. Se era a 2, reage ✅ nela\.$/);
  await P.proximo('pc-rev');
  await P.final(id, 'pc-rev', Buffer.from('f'), 'n.mp4');
  assert.equal(await status(id), 'entregue');
  await manda(reacao({ de: MATEUS, alvo: v2, emoji: '✅' }));
  p = await pedido(id);
  assert.deepEqual([p.status, p.versao_final], ['aprovado', null], 'a mais nova vale mesmo depois de entregue');
  await P.proximo('pc-rev');
  await P.final(id, 'pc-rev', Buffer.from('f2'), 'n.mp4');
  for (const alvo of [v1, v2]) await manda(reacao({ de: MATEUS, alvo, emoji: '✅' }));
  assert.equal(await status(id), 'entregue', '✅ de arrumação não manda de novo');
  assert.equal(enviados.length, m + 3, 'só o aviso e os dois finais');
});

test('cancela o ajuste: larga só o que ainda não virou versão, e a prévia volta a valer', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const { id, v1 } = await comPrevia();
  await manda(msg({ de: DELE, texto: 'sobe a música', cita: v1 }));
  const vistos = iaDiz(t, { acao: 'desfazer' });
  await manda(msg({ de: DELE, texto: 'cancela esse último ajuste', cita: v1 }));
  assert.equal(vistos.length, 1);
  assert.equal(await status(id), 'previa', 'não cancela o vídeo');
  assert.equal(ultimaReacao(), '👌');
  // dois ajustes, larga o último; o primeiro continua
  P._setEntender(async () => null);
  await manda(msg({ de: DELE, texto: 'corta o fim', cita: v1 }));
  await manda(msg({ de: DELE, texto: 'troca a fonte', cita: v1 }));
  P._setEntender(async () => ({ acao: 'desfazer', pedidos: [], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'esquece esse último que eu pedi' }));
  await envelhece(id);
  const job = await P.proximo('pc-rev');
  assert.deepEqual(job.ajustes.slice(job.ajustes_novos_desde).map((a) => a.texto), ['corta o fim']);
  // montando: larga, e o PC para
  await manda(msg({ de: DELE, texto: 'deixa como tava', cita: v1 }));
  assert.equal(await status(id), 'previa');
  await assert.rejects(P.sinal(id, 'pc-rev', {}));
  // sem ajuste na fila: é ajuste de verdade
  await manda(msg({ de: DELE, texto: 'volta como era antes', cita: v1 }));
  assert.equal(await status(id), 'ajustar');
});

test('erro: "tenta de novo" refaz só o que falhou, com o mesmo ajuste', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const { id, v1 } = await comPrevia('pc-rev', 'Messi');
  await manda(msg({ de: DELE, texto: 'sobe a música', cita: v1 }));
  await envelhece(id);
  await P.proximo('pc-rev');
  await P.erro(id, 'pc-rev', 'sem espaço no disco');
  assert.match(ultimoTexto(), /^⚠️ \*Messi\* \(#\d+\): não consegui montar \(sem espaço no disco\)/);
  const aviso = (await pedido(id)).avisos.erro.msg;
  await manda(msg({ de: DELE, texto: 'tenta de novo', cita: aviso }));
  assert.equal(ultimaReacao(), '🔁');
  let job = await P.proximo('pc-rev');
  assert.deepEqual(job.ajustes.slice(job.ajustes_novos_desde).map((a) => a.texto), ['sobe a música'], 'sem virar ajuste e sem esperar');
  await P.previa(id, 'pc-rev', Buffer.from('v2'));
  await manda(reacao({ de: MATEUS, alvo: (await pedido(id)).previa_msg_id, emoji: '✅' }));
  await P.proximo('pc-rev');
  await P.erro(id, 'pc-rev', 'HTTP 502');
  assert.match(ultimoTexto(), /não consegui mandar o final/);
  await manda(msg({ de: DELE, texto: 'tenta de novo' })); // sem responder: vale para o que deu erro
  job = await P.proximo('pc-rev');
  assert.equal(job.tarefa, 'exportar');
  await P.erro(id, 'pc-rev', 'HTTP 502');
  await manda(reacao({ de: MATEUS, alvo: (await pedido(id)).avisos.erro.msg, emoji: '❌' }));
  assert.equal(await status(id), 'cancelado', '❌ no aviso descarta');
});

test('descartado não volta sozinho: guarda o recado, e "volta" traz de volta com ele', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const { id, v1 } = await comPrevia('pc-rev', 'Neymar');
  await manda(msg({ de: DELE, texto: 'descarta', cita: v1 }));
  await manda(msg({ de: DELE, texto: 'tira o texto', cita: v1 }));
  assert.equal(await status(id), 'cancelado');
  assert.match(ultimoTexto(), /\*Neymar\* está descartado/);
  await manda(msg({ de: DELE, texto: 'volta', cita: v1 }));
  assert.equal(ultimaReacao(), '↩️');
  const job = await P.proximo('pc-rev').then(async (x) => x || (await envelhece(id), P.proximo('pc-rev')));
  assert.deepEqual(job.ajustes.map((a) => a.texto), ['tira o texto']);
  // encerrado pelo PC (ele fez à mão): silêncio
  await P.previa(id, 'pc-rev', Buffer.from('v2'));
  await P.cancelarPc(id, {});
  const n = enviados.length;
  await manda(msg({ de: DELE, texto: 'kkk boa', cita: v1 }));
  assert.equal(enviados.length, n);
});

test('aprovar falando: com o assunto aprova; no elogio, pede o ✅ na prévia, e o ✅ na resposta vale', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const a = await comPrevia('pc-rev', 'Natal');
  const b = await comPrevia('pc-rev', 'Vingadores');
  await manda(msg({ de: DELE, texto: 'aprovado' }));
  assert.match(ultimoTexto(), /Tem 2 prévias esperando/);
  iaDiz(t, { acao: 'aprovar', pedidos: [a.id] });
  await manda(msg({ de: DELE, texto: 'aprovado o do natal' }));
  assert.deepEqual([await status(a.id), await status(b.id)], ['aprovado', 'previa']);
  assert.equal(ultimaReacao(), '✅');
  // sem dizer qual, ou só elogio: não aprova no palpite
  P._setEntender(async () => ({ acao: 'aprovar', pedidos: [b.id], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'esse aí pode soltar' }));
  assert.equal(await status(b.id), 'previa');
  assert.equal(citacoes.at(-1).quoted.key.id, b.v1);
  await manda(msg({ de: DELE, texto: 'ficou top demais', cita: b.v1 }));
  assert.equal(await status(b.id), 'previa');
  assert.match(citacoes.at(-1).text, /Reage com ✅ aqui/);
  const resposta = (await pedido(b.id)).msg_ids.at(-1);
  await manda(reacao({ de: MATEUS, alvo: resposta, emoji: '✅' }));
  assert.equal(await status(b.id), 'aprovado');
});

test('PC tenta de novo com o envio anterior ainda saindo: uma prévia e um final só', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  await manda(msg({ de: DELE, texto: 'https://www.instagram.com/reel/DOBRO/' }));
  const p = await ultimo();
  await manda(msg({ de: PATRICK, doc: { fileName: 'IMG_7.MOV' }, citado: null }));
  await db.run(`UPDATE patrick_pedidos SET status = 'montando', trabalhador = 'pc-x', heartbeat_em = CURRENT_TIMESTAMP WHERE id = $1`, [p.id]);
  let n = enviados.length;
  const r = await Promise.all([P.previa(p.id, 'pc-x', Buffer.from('v'), 'a.mp4'), P.previa(String(p.id), 'pc-x', Buffer.from('v'), 'a.mp4')]);
  assert.deepEqual(r.map((x) => x.versao), [1, 1]);
  assert.equal(enviados.length, n + 1);
  await assert.rejects(P.previa(p.id, 'pc-x', Buffer.from('v'), 'a.mp4'), /não está com este PC/);
  await db.run(`UPDATE patrick_pedidos SET status = 'exportando' WHERE id = $1`, [p.id]);
  n = enviados.length;
  await Promise.all([P.final(p.id, 'pc-x', Buffer.from('v'), 'x.mp4'), P.final(p.id, 'pc-x', Buffer.from('v'), 'x.mp4')]);
  assert.equal(enviados.length, n + 1);
});

test('confirmação: "sim" descarta o que o robô perguntou, "volta" desfaz, e "aprovado os dois" vale quando são os que esperam', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const refs = [];
  for (const x of ['CF1', 'CF2', 'CF3', 'CF4']) {
    await manda(msg({ de: DELE, texto: `https://www.instagram.com/reel/${x}/` }));
    refs.push((await ultimo()).id);
  }
  iaDiz(t, { acao: 'cancelar', pedidos: refs });
  await manda(msg({ de: DELE, texto: 'cancela todas as refs sem bruto' }));
  assert.match(ultimoTexto(), /^Descarto as 4 refs\? Responde \*sim\*\.$/);
  assert.equal(await status(refs[0]), 'coletando');
  await manda(msg({ de: DELE, texto: 'sim' }));
  assert.deepEqual(await Promise.all(refs.map(status)), Array(4).fill('cancelado'));
  P._setEntender(async () => ({ acao: 'nada', pedidos: [], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'sim' })); // sem pergunta aberta: não faz nada
  assert.deepEqual(await Promise.all(refs.map(status)), Array(4).fill('cancelado'), 'nem reabre o que acabou de sair');
  await manda(msg({ de: DELE, texto: 'volta' }));
  assert.deepEqual(await Promise.all(refs.map(status)), Array(4).fill('coletando'), 'voltam os que saíram juntos');
  assert.match(ultimoTexto(), /^↩️ Voltei com/);

  await limpaFila();
  const a = await comPrevia('pc-rev', 'Natal');
  const b = await comPrevia('pc-rev', 'Messi');
  P._setEntender(async () => ({ acao: 'aprovar', pedidos: [a.id], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'aprovado todos' })); // a IA só viu um dos dois: não aprova no palpite
  assert.deepEqual([await status(a.id), await status(b.id)], ['previa', 'previa']);
  P._setEntender(async () => ({ acao: 'aprovar', pedidos: [a.id, b.id], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'aprovado os dois' }));
  assert.deepEqual([await status(a.id), await status(b.id)], ['aprovado', 'aprovado']);

  // reenviar o final manda o final, mesmo depois de o robô ter reenviado o bruto
  await P.proximo('pc-rev');
  await P.final(a.id, 'pc-rev', Buffer.from('f'), '23-12 Natal.mp4');
  P._setEntender(async () => ({ acao: 'bruto', enviar: true, pedidos: [a.id], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'manda o bruto do natal' }));
  P._setEntender(async () => ({ acao: 'final', enviar: true, pedidos: [a.id], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'manda o final do natal' }));
  assert.equal(enviados.at(-1).opts.fileName, '23-12 Natal.mp4');
});

test('bruto na ref errada: "esse bruto é da ref do Natal" move, e o vídeo que perdeu espera outro', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const a = await comPrevia('pc-rev', 'Doomsday');
  const link = await manda(msg({ de: DELE, texto: 'https://www.instagram.com/reel/CERTADELE/' }));
  const certo = await ultimo();
  await P.dados(certo.id, { nome: 'Natal' });
  iaDiz(t, { acao: 'juntar', pedidos: [a.id, certo.id] });
  await manda(msg({ de: DELE, texto: 'esse bruto é da ref do natal', cita: a.bruto }));
  assert.deepEqual([await status(a.id), await status(certo.id)], ['coletando', 'novo']);
  assert.equal((await pedido(certo.id)).midias[0].msgId, a.bruto);
  assert.equal((await pedido(a.id)).midias.length, 0);
  assert.equal(ultimaReacao(), '🔗');
  assert.ok(link);
  // bruto solto, sem dizer qual ref: pergunta
  const s = await manda(msg({ de: DELE, doc: 'SOLTO_J.MOV' }));
  P._setEntender(async () => ({ acao: 'juntar', pedidos: [certo.id], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'esse é daquela outra', cita: s }));
  assert.match(ultimoTexto(), /De qual ref é esse bruto/);
  await manda(msg({ de: DELE, texto: `esse é do ${certo.id}`, cita: s }));
  assert.equal((await pedido(certo.id)).midias.length, 2);
});

test('prioridade: "faz o do Natal primeiro" fura a fila', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const ids = [];
  for (const x of ['PRI1', 'PRI2']) {
    const link = await manda(msg({ de: DELE, texto: `https://www.instagram.com/reel/${x}/` }));
    await manda(msg({ de: DELE, doc: `${x}.MOV`, cita: link }));
    ids.push((await ultimo()).id);
  }
  await P.dados(ids[1], { nome: 'Natal' });
  iaDiz(t, { acao: 'prioridade', pedidos: [ids[1]] });
  await manda(msg({ de: DELE, texto: 'faz o do natal primeiro' }));
  assert.equal(ultimaReacao(), '⏫');
  assert.equal((await P.proximo('pc-rev')).id, ids[1], 'sem esperar os 2 minutos');
  assert.equal((await P.proximo('pc-rev')), null);
});

test('ajuste sem responder nada: pelo assunto, na única prévia ou perguntando qual', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const a = await comPrevia('pc-rev', 'Natal');
  const vistos = iaDiz(t, { acao: 'ajuste', pedidos: [a.id] });
  await manda(msg({ de: DELE, texto: 'aumenta a letra' }));
  assert.equal(await status(a.id), 'ajustar', 'só tem uma prévia');
  assert.equal(ultimoTexto(), '✍️ Anotei em *Natal*.');
  await montaDeNovo(a.id);
  const b = await comPrevia('pc-rev', 'Messi');
  P._reset();
  P._setEntender(async (o) => { vistos.push(o); return { acao: 'ajuste', pedidos: o.texto.includes('messi') ? [b.id] : [], resposta: '' }; });
  await manda(msg({ de: DELE, texto: 'tira o emoji do fim' }));
  assert.match(ultimoTexto(), /De qual vídeo/);
  assert.deepEqual([await status(a.id), await status(b.id)], ['previa', 'previa']);
  const n = vistos.length;
  await manda(msg({ de: DELE, texto: 'o do messi' }));
  assert.equal(vistos.length, n, 'só aponta o vídeo: nem passa pela IA');
  assert.deepEqual((await pedido(b.id)).ajustes.map((x) => x.texto), ['tira o emoji do fim'], 'vale o pedido, não o "o do messi"');
  // "e corta o começo" logo depois: ainda é dele
  P._setEntender(async (o) => ({ acao: 'ajuste', pedidos: [o.ultimo], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'e corta o começo também' }));
  assert.equal((await pedido(b.id)).ajustes.length, 2);
  // perguntou, e ele respondeu a prévia certa com "nesse"
  P._reset();
  P._setEntender(async () => ({ acao: 'ajuste', pedidos: [], resposta: '' }));
  await manda(msg({ de: DELE, texto: 'troca a fonte' }));
  await manda(msg({ de: DELE, texto: 'nesse aqui', cita: a.v1 }));
  assert.equal((await pedido(a.id)).ajustes.at(-1).texto, 'troca a fonte');
});

test('print, foto e música respondendo a prévia vão junto do ajuste', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const { id, v1 } = await comPrevia();
  const print = await manda(msg({ de: DELE, foto: true, texto: 'tá torto aqui', cita: v1 }));
  const seco = await manda(msg({ de: DELE, foto: true, cita: v1 }));
  const som = await manda(msg({ de: DELE, musica: 'Jingle Bells.mp3', cita: v1 }));
  const p = await pedido(id);
  assert.equal(p.status, 'ajustar');
  assert.deepEqual(p.ajustes.map((a) => [a.texto, a.anexo]), [['tá torto aqui', print], ['Olha o print que eu mandei.', seco], ['Usa esta música (Jingle Bells.mp3).', som]]);
  assert.deepEqual(p.midias.filter((x) => x.papel !== 'bruto').map((x) => [x.papel, x.tipo, x.msgId]), [['print', 'image', print], ['print', 'image', seco], ['musica', 'audio', som]]);
  // música solta, sem dizer de qual
  await manda(msg({ de: DELE, musica: 'x.mp3', cita: 'NADA' }));
  assert.match(ultimoTexto(), /De qual vídeo é essa música/);
  // nome do arquivo como legenda não é recado dele
  const { lerMensagem } = P._puro;
  const m = lerMensagem(msg({ de: DELE, doc: 'IMG_0904.MOV', texto: 'IMG_0904.MOV' }).body.data, { grupo: GRUPO, mateus: [MATEUS], patrick: [] });
  assert.equal(m.texto, '');
});

test('de qual versão ele fala: ajuste numa prévia antiga, no bruto ou por voz leva essa marca', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const { id, v1, bruto } = await comPrevia('pc-rev', 'Natal');
  await manda(msg({ de: DELE, texto: 'corta o fim', cita: v1 }));
  await montaDeNovo(id);
  let sobre = null;
  P._setTranscrever(async (b, m, s) => { sobre = s; return 'no segundo cinco tira o zoom'; });
  await manda(msg({ de: DELE, audio: true, cita: v1 }));
  await manda(msg({ de: DELE, texto: 'usa a parte dos 10 segundos', cita: bruto }));
  const [, voz, obs] = (await pedido(id)).ajustes;
  assert.deepEqual([voz.vendo, voz.audio, obs.sobre], [1, true, `o bruto ${(await pedido(id)).midias[0].fileName}`]);
  assert.match(sobre, /Natal.*ele já pediu: corta o fim/);
});

test('ordem de chegada: a voz demora para ouvir, mas é tratada antes do que veio depois', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const { id, v1 } = await comPrevia();
  P._setTranscrever(() => new Promise((ok) => setTimeout(() => ok('primeiro a voz'), 80)));
  await Promise.all([manda(msg({ de: DELE, audio: true, cita: v1 })), manda(msg({ de: DELE, texto: 'depois o texto', cita: v1 }))]);
  assert.deepEqual((await pedido(id)).ajustes.map((a) => a.texto), ['primeiro a voz', 'depois o texto']);
});

test('mensagem repetida não vale duas vezes, e a que não chegou é lida depois', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const { id, v1 } = await comPrevia();
  const m = msg({ de: DELE, texto: 'sobe a música', cita: v1 });
  m.body.data.messageTimestamp = Math.floor(Date.now() / 1000) - 30 * 60;
  await Promise.all([manda(m), manda(m)]);
  await manda(m);
  assert.equal((await pedido(id)).ajustes.length, 1);

  assert.equal((await P.recuperar()).achei, 0);
  await db.run(`UPDATE patrick_config SET valor = $1::jsonb WHERE chave = 'leitura'`, [JSON.stringify({ desde: Date.now() - 3600e3 })]);
  const guarda = (x, min) => caixa.push({ ...x.body.data, messageTimestamp: Math.floor(Date.now() / 1000) - min * 60 });
  t.after(() => { caixa.length = 0; });
  guarda(m, 30); // já lida
  guarda(msg({ de: DELE, texto: 'segundo', cita: v1 }), 10);
  guarda(msg({ de: DELE, texto: 'primeiro', cita: v1 }), 20);
  guarda(msg({ de: DELE, texto: 'antiga demais', cita: v1 }), 90);
  guarda(msg({ de: DELE, texto: 'acabou de chegar', cita: v1 }), 0);
  guarda(msg({ de: DELE, texto: 'do próprio robô', cita: v1, fromMe: true }), 15);
  guarda(msg({ de: '5511000000000@s.whatsapp.net', texto: 'estranho', cita: v1 }), 15);
  guarda(reacao({ de: MATEUS, alvo: v1, emoji: '✅' }), 5);
  assert.equal((await P.recuperar()).achei, 3);
  const p = await pedido(id);
  assert.deepEqual(p.ajustes.map((a) => a.texto), ['sobe a música', 'primeiro', 'segundo']);
  assert.equal(p.status, 'aprovado', 'e o ✅, que veio por último, vale');
  assert.equal((await P.recuperar()).achei, 0, 'de novo, nada');
});

test('envio que falha: tenta de novo, e não repete o que já saiu', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  t.after(() => { antesDeEnviar = null; caixa.length = 0; });
  const { id, v1 } = await comPrevia();
  await manda(msg({ de: DELE, texto: 'corta o fim', cita: v1 }));
  await envelhece(id);
  await P.proximo('pc-rev');
  let vezes = 0;
  antesDeEnviar = async () => { if (++vezes === 1) throw new Error('fetch failed'); };
  await P.previa(id, 'pc-rev', Buffer.from('v2'));
  assert.deepEqual([vezes, (await pedido(id)).versao], [2, 2]);
  // tempo esgotado, mas a mensagem saiu: acha a que está no grupo
  await manda(msg({ de: DELE, texto: 'sobe a música', cita: v1 }));
  await envelhece(id);
  await P.proximo('pc-rev');
  vezes = 0;
  antesDeEnviar = async (tipo, para, opts) => {
    vezes++;
    caixa.push({ key: { id: 'JASAIU', remoteJid: para, fromMe: true }, messageTimestamp: Math.floor(Date.now() / 1000), message: { videoMessage: { caption: opts.caption } } });
    throw new Error('The operation was aborted due to timeout');
  };
  await P.previa(id, 'pc-rev', Buffer.from('v3'));
  const p = await pedido(id);
  assert.deepEqual([vezes, p.status, p.versao, p.previa_msg_id], [1, 'previa', 3, 'JASAIU']);
  // falhou as duas vezes: o erro sobe para o PC, e o pedido continua com ele
  await manda(reacao({ de: MATEUS, alvo: 'JASAIU', emoji: '✅' }));
  await P.proximo('pc-rev');
  caixa.length = 0;
  antesDeEnviar = async () => { throw new Error('fetch failed'); };
  await assert.rejects(P.final(id, 'pc-rev', Buffer.from('f'), 'f.mp4'), /fetch failed/);
  assert.equal(await status(id), 'exportando');
});

test('PC desligado: avisa uma vez quando ele manda trabalho, e o status diz', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const { id, v1 } = await comPrevia();
  t.after(() => P._pcParado(0));
  P._pcParado(30);
  const n = enviados.length;
  await manda(msg({ de: DELE, texto: 'sobe a música', cita: v1 }));
  await manda(msg({ de: DELE, texto: 'corta o fim', cita: v1 }));
  assert.deepEqual(enviados.slice(n).map((x) => x.texto), ['💤 O PC está desligado. Assim que ligar, eu faço.']);
  await manda(msg({ de: DELE, texto: 'status' }));
  assert.match(ultimoTexto(), /1 na fila[\s\S]*💤 PC desligado/);
  await P.proximo('pc-rev'); // ligou
  await manda(msg({ de: DELE, texto: 'status' }));
  assert.doesNotMatch(ultimoTexto(), /desligado/);
  assert.equal(await status(id), 'ajustar');
});

test('várias refs numa mensagem viram um vídeo cada; "manda as refs" responde numa mensagem só', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const m = await manda(msg({ de: DELE, texto: 'https://www.instagram.com/reel/VA/ https://www.instagram.com/reel/VB/?x=1\nhttps://www.instagram.com/reel/VA/?igsh=2' }));
  const ps = await db.all(`SELECT * FROM patrick_pedidos WHERE status = 'coletando' ORDER BY id`);
  assert.deepEqual(ps.map((p) => p.ref_url.split('?')[0]), ['https://www.instagram.com/reel/VA/', 'https://www.instagram.com/reel/VB/']);
  await P.dados(ps[0].id, { nome: 'Véu de noiva' });
  iaDiz(t, { acao: 'ref', enviar: true, pedidos: ps.map((p) => p.id) });
  const n = enviados.length;
  await manda(msg({ de: DELE, texto: 'manda as refs que estão sem bruto' }));
  assert.equal(enviados.length, n + 1);
  assert.match(ultimoTexto(), /^\*Véu de noiva\* https:\S+\nhttps:\S+$/);
  // a IA trocou "ref" por "bruto": sai a ref, e não uma mensagem por vídeo dizendo que não tem bruto
  P._setEntender(async () => ({ acao: 'bruto', enviar: false, pedidos: ps.map((p) => p.id), resposta: '' }));
  await manda(msg({ de: DELE, texto: 'manda as refs que tão sem bruto' }));
  assert.equal(enviados.length, n + 2);
  assert.match(ultimoTexto(), /^\*Véu de noiva\* https:/);
  // a IA não escreveu o MODO, ou ele perguntou "cadê": também uma mensagem só
  P._setEntender(async () => ({ acao: 'ref', enviar: false, pedidos: ps.map((p) => p.id), resposta: '' }));
  for (const texto of ['manda as refs que tão sem bruto', 'cadê as refs sem bruto?']) {
    const antes = enviados.length;
    await manda(msg({ de: DELE, texto }));
    assert.equal(enviados.length, antes + 1, texto);
    assert.match(ultimoTexto(), /^\*Véu de noiva\* https:\S+\nhttps:\S+$/);
  }
  const marcadas = enviados.length;
  await manda(msg({ de: DELE, texto: 'marca as refs sem bruto' }));
  assert.equal(enviados.length, marcadas + 2, 'pediu para marcar: uma em cada');
  P._setEntender(async () => ({ acao: 'bruto', enviar: false, pedidos: ps.map((p) => p.id), resposta: '' }));
  const semBruto = enviados.length;
  await manda(msg({ de: DELE, texto: 'manda os brutos deles' }));
  assert.equal(enviados.length, semBruto + 1);
  assert.match(ultimoTexto(), /^\*Véu de noiva\*, #\d+ ainda não têm bruto\.$/);
  await manda(reacao({ de: MATEUS, alvo: m, emoji: '❌' }));
  assert.equal((await db.all(`SELECT 1 FROM patrick_pedidos WHERE status = 'coletando'`)).length, 0, '❌ na mensagem descarta todas');
  await manda(reacao({ de: MATEUS, alvo: m }));
  assert.equal((await db.all(`SELECT 1 FROM patrick_pedidos WHERE status = 'coletando'`)).length, 2);
});

test('legenda da prévia: nome do vídeo e o que mudou; o id perdido é achado pelo "Prévia #N"', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const { id, v1 } = await comPrevia('pc-rev', 'Natal');
  assert.equal(enviados.at(-1).opts.caption, `🎬 Prévia #${id} · *Natal*\n✅ aprova · responde com o ajuste`);
  await manda(msg({ de: DELE, texto: 'tira o emoji', cita: v1 }));
  await envelhece(id);
  await P.proximo('pc-rev');
  await P.previa(id, 'pc-rev', Buffer.from('v2'), 'p.mp4', '', 'tirei o emoji\n do *fim*');
  assert.equal(enviados.at(-1).opts.caption, `🎬 Prévia #${id} (versão 2) · *Natal*\nMudei: tirei o emoji do fim\n✅ aprova · responde com o ajuste`);
  await manda(msg({ de: DELE, texto: 'corta o fim', cita: 'IDPERDIDO', citada: enviados.at(-1).opts.caption }));
  assert.equal(await status(id), 'ajustar');
});

test('final aprovado sai enquanto outro vídeo é montado', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  const a = await comPrevia();
  const b = await comPrevia();
  await manda(msg({ de: DELE, texto: 'corta o fim', cita: b.v1 }));
  await envelhece(b.id);
  assert.equal((await P.proximo('pc-rev')).id, b.id);
  assert.equal(await P.proximo('pc-rev', { so: 'exportar' }), null);
  await manda(reacao({ de: MATEUS, alvo: a.v1, emoji: '✅' }));
  const job = await P.proximo('pc-rev', { so: 'exportar' });
  assert.deepEqual([job.id, job.tarefa], [a.id, 'exportar']);
  await P.final(a.id, 'pc-rev', Buffer.from('f'), 'a.mp4');
  assert.deepEqual([await status(a.id), await status(b.id)], ['entregue', 'montando']);
});

test('voz: junta as transcrições com a IA, e desconfia do eco da dica', async () => {
  const { juntar, _puro } = require('../lib/patrick-voz');
  assert.equal(await juntar(['Tira o zoom.', 'tira o zoom', null], '', null), 'Tira o zoom.', 'iguais: nem chama a IA');
  const pede = [];
  const ia = (texto) => async (o) => { pede.push(o); return { texto }; };
  assert.equal(await juntar(['ficou legal o bruto', 'ficou legal o book'], 'Natal', ia('não ficou legal o bruto')), 'não ficou legal o bruto');
  assert.match(pede[0].user, /O VÍDEO: Natal[\s\S]*VERSÃO 1: ficou legal o bruto\nVERSÃO 2: ficou legal o book/);
  assert.equal(await juntar(['ficou legal o bruto', 'ficou legal o book'], '', ia('ok')), 'ficou legal o bruto', 'resposta curta demais não vale');
  assert.equal(await juntar(['a b c', 'a b d'], '', async () => { throw new Error('fora'); }), 'a b c');
  assert.equal(_puro.semEco('Mano, põe o segundo take do Patrick no drop da música.'), false);
  assert.equal(_puro.semEco('Tira o zoom.'), true, 'pedido curto que cabe na dica vale');
});

// ---------------------------------------------------------------- revisão independente de 23/12/2026

/** A mensagem como a Evolution guarda, mandada há `min` minutos. */
const guardada = (x, min) => ({ ...x.body.data, messageTimestamp: Math.floor(Date.now() / 1000) - min * 60 });
const lerDesde = (min) => db.run(`INSERT INTO patrick_config (chave, valor) VALUES ('leitura', $1::jsonb) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify({ desde: Date.now() - min * 60e3 })]);

test('"Descarto as 4 refs?": vale o "sim" respondendo a pergunta; depois de outra mensagem ou em outro grupo, não', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const refs = [];
  for (const x of ['CG1', 'CG2', 'CG3', 'CG4']) {
    await manda(msg({ de: DELE, texto: `https://www.instagram.com/reel/${x}/` }));
    refs.push((await ultimo()).id);
  }
  const todos = () => Promise.all(refs.map(status));
  P._setEntender(async (o) => (o.texto.startsWith('cancela') ? { acao: 'cancelar', pedidos: refs, resposta: '' } : { acao: 'nada', pedidos: [], resposta: '' }));
  t.after(() => P._setEntender(async () => null));
  await manda(msg({ de: DELE, texto: 'cancela todas as refs sem bruto' }));
  await manda(msg({ de: DELE, texto: 'não, deixa' }));
  await manda(msg({ de: DELE, texto: 'isso' }));
  assert.deepEqual(await todos(), Array(4).fill('coletando'), 'o "isso" era para outra coisa');
  await manda(msg({ de: DELE, texto: 'cancela todas as refs sem bruto' }));
  const pergunta = [...enviados].reverse().find((e) => /^Descarto as 4 refs/.test(e.texto || ''));
  await manda(msg({ de: DELE, texto: 'sim', cita: pergunta?.id || 'PERGUNTA', citada: 'Descarto as 4 refs? Responde *sim*.' }));
  assert.deepEqual(await todos(), Array(4).fill('cancelado'));
});

test('ajuste sem vídeo: dois seguidos não se perdem, não vaza para outro vídeo e a música vai com ele', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const a = await comPrevia('pc-rev', 'Natal');
  const b = await comPrevia('pc-rev', 'Messi');
  const textos = async (x) => (await pedido(x.id)).ajustes.map((y) => y.texto);
  P._setEntender(async (o) => ({ acao: 'ajuste', pedidos: /messi/i.test(o.texto) ? [b.id] : /natal/i.test(o.texto) ? [a.id] : [], resposta: '' }));
  t.after(() => P._setEntender(async () => null));
  // dois ajustes seguidos: uma pergunta só, e os dois entram
  let n = enviados.length;
  await manda(msg({ de: DELE, texto: 'aumenta a letra' }));
  await manda(msg({ de: DELE, texto: 'tira o emoji' }));
  assert.equal(enviados.length - n, 1, 'perguntou uma vez');
  await manda(msg({ de: DELE, texto: 'o do natal' }));
  assert.deepEqual(await textos(a), ['aumenta a letra', 'tira o emoji']);
  assert.deepEqual(await textos(b), []);
  // ele repete o ajuste inteiro na prévia certa: entra uma vez, e não vai junto com o próximo
  await montaDeNovo(a.id);
  await manda(msg({ de: DELE, texto: 'corta o começo' }));
  await manda(msg({ de: DELE, texto: 'corta o começo dele', cita: a.v1 }));
  assert.deepEqual((await textos(a)).slice(2), ['corta o começo dele']);
  await manda(msg({ de: DELE, texto: 'no do messi abaixa a música' }));
  assert.deepEqual(await textos(b), ['no do messi abaixa a música'], 'o do Natal não veio junto');
  // respondeu a prévia com outro ajuste: o que esperava é desse vídeo, e ele vê o que foi anotado
  await montaDeNovo(a.id);
  await montaDeNovo(b.id);
  await manda(msg({ de: DELE, texto: 'troca a fonte' }));
  await manda(msg({ de: DELE, texto: 'sobe o texto um pouco também', cita: a.v1 }));
  assert.deepEqual((await textos(a)).slice(3), ['troca a fonte', 'sobe o texto um pouco também']);
  assert.equal(ultimoTexto(), '✍️ Anotei também em *Natal*: troca a fonte');
  // elogio com emoji na outra prévia não leva ajuste nenhum
  await manda(msg({ de: DELE, texto: 'muda a cor' }));
  P._setEntender(async () => ({ acao: 'nada', pedidos: [], resposta: '' }));
  await manda(msg({ de: DELE, texto: '🔥🔥', cita: b.v1 }));
  assert.equal(await status(b.id), 'previa');
  // música sozinha e, em seguida, o texto dizendo o vídeo
  P._reset();
  P._setEntender(async () => ({ acao: 'ajuste', pedidos: [b.id], resposta: '' }));
  const som = await manda(msg({ de: DELE, musica: 'drop.mp3' }));
  assert.match(ultimoTexto(), /De qual vídeo é essa música/);
  await manda(msg({ de: DELE, texto: 'põe essa música no do Messi' }));
  const m = await pedido(b.id);
  assert.deepEqual(m.ajustes.slice(1).map((x) => [x.texto, x.anexo]), [['Usa esta música (drop.mp3).', som], ['põe essa música no do Messi', undefined]]);
  assert.deepEqual(m.midias.filter((x) => x.papel === 'musica').map((x) => x.msgId), [som], 'a música baixa pelo id dela');
});

test('"descarta" e "volta" no meio da montagem: o ajuste continua valendo', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const { id, v1 } = await comPrevia('pc-rev', 'Natal');
  await manda(msg({ de: DELE, texto: 'sobe a música', cita: v1 }));
  await envelhece(id);
  await P.proximo('pc-rev');
  await manda(msg({ de: DELE, texto: 'descarta', cita: v1 }));
  assert.equal(await status(id), 'cancelado');
  await manda(msg({ de: DELE, texto: 'volta', cita: v1 }));
  assert.equal(await status(id), 'ajustar');
  await envelhece(id);
  const job = await P.proximo('pc-rev');
  assert.deepEqual([job.ajustes.map((a) => a.texto), job.ajustes_novos_desde], [['sobe a música'], 0]);
  // descartar de novo o que já saiu ou já foi descartado responde, em vez de ficar mudo
  await manda(msg({ de: DELE, texto: 'descarta', cita: v1 }));
  const outra = await manda(msg({ de: DELE, texto: 'descarta', cita: v1 }));
  assert.ok(reagiuEm(outra, '❌'));
});

test('"refaz" solto tenta de novo o vídeo com erro, e não reabre o descartado', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const a = await comPrevia('pc-rev', 'Natal');
  const b = await comPrevia('pc-rev', 'Messi');
  await manda(msg({ de: DELE, texto: 'sobe a música', cita: a.v1 }));
  await envelhece(a.id);
  await P.proximo('pc-rev');
  await P.erro(a.id, 'pc-rev', 'teste');
  await manda(reacao({ de: MATEUS, alvo: b.v1, emoji: '❌' }));
  await manda(msg({ de: DELE, texto: 'refaz' }));
  assert.deepEqual([await status(a.id), await status(b.id)], ['ajustar', 'cancelado']);
  // "faz esse primeiro" num vídeo com erro também refaz
  await envelhece(a.id);
  await P.proximo('pc-rev');
  await P.erro(a.id, 'pc-rev', 'teste');
  iaDiz(t, { acao: 'prioridade' });
  await manda(msg({ de: DELE, texto: 'faz esse primeiro', cita: a.v1 }));
  const p = await pedido(a.id);
  assert.deepEqual([p.status, p.avisos.primeiro, p.avisos.erro], ['ajustar', true, undefined]);
});

test('aprovar outra versão enquanto o final sai: vale a última escolha, e só ganha ✅ a que vai sair', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const { id, v1 } = await comPrevia('pc-rev', 'Natal');
  await manda(msg({ de: DELE, texto: 'sobe a música', cita: v1 }));
  const v2 = (await montaDeNovo(id)).previa_msg_id;
  await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅' }));
  assert.equal((await P.proximo('pc-rev')).versao_final, 1);
  await manda(reacao({ de: MATEUS, alvo: v2, emoji: '✅' }));
  let p = await pedido(id);
  assert.deepEqual([p.status, p.versao_final], ['aprovado', null]);
  await assert.rejects(P.final(id, 'pc-rev', Buffer.from('f1')), /não está com este PC/);
  await P.proximo('pc-rev');
  await P.final(id, 'pc-rev', Buffer.from('f2'), 'n.mp4');
  assert.equal(await status(id), 'entregue');
  // já entregue a 2: "aprovado" na 1 não ganha ✅ falso, e com o número vale
  const seco = await manda(msg({ de: DELE, texto: 'aprovado', cita: v1 }));
  assert.equal(await status(id), 'entregue');
  assert.ok(!reagiuEm(seco, '✅'));
  assert.equal(ultimoTexto(), 'Já mandei a versão 2 de *Natal*. Se quer a 1, escreve *aprovado a versão 1*.');
  iaDiz(t, { acao: 'aprovar' });
  await manda(msg({ de: DELE, texto: 'aprovado a versão 1', cita: v2 }));
  p = await pedido(id);
  assert.deepEqual([p.status, p.versao_final], ['aprovado', 1]);
  // "era a 2" respondendo o aviso do robô
  P._setEntender(async () => ({ acao: 'aprovar', pedidos: [id], resposta: '' }));
  const aviso = await P.avisarGrupo('x').then((r) => r.msgId);
  await db.run(`UPDATE patrick_pedidos SET msg_ids = msg_ids || $2::jsonb WHERE id = $1`, [id, JSON.stringify([aviso])]);
  await manda(msg({ de: DELE, texto: 'era a 2', cita: aviso, citada: 'Vai a versão 1 de *Natal*, a que você marcou. Se era a 2, reage ✅ nela.' }));
  p = await pedido(id);
  assert.deepEqual([p.status, p.versao_final], ['aprovado', null]);
  const { versaoAprovada } = P._puro;
  assert.deepEqual(['aprovado, ficou bem melhor que a versão 1', 'aprovado a versão 2', 'aprovado, versão 2 mesmo, não a versão 3'].map((texto) => versaoAprovada({ texto })), [null, 2, 2]);
});

test('✅ num vídeo e "aprovado" escrito em seguida não aprova o outro no palpite', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const a = await comPrevia('pc-rev', 'Natal');
  const b = await comPrevia('pc-rev', 'Messi');
  await db.run(`UPDATE patrick_pedidos SET avisos = avisos - 'ordem'`);
  await manda(reacao({ de: MATEUS, alvo: a.v1, emoji: '✅' }));
  await manda(msg({ de: DELE, texto: 'aprovado' }));
  assert.deepEqual([await status(a.id), await status(b.id)], ['aprovado', 'previa']);
  // mais tarde, com um só esperando, vale
  await db.run(`UPDATE patrick_pedidos SET avisos = avisos || jsonb_build_object('ordem', $2::bigint) WHERE id = $1`, [a.id, Date.now() - 10 * 60e3]);
  await manda(msg({ de: DELE, texto: 'aprovado' }));
  assert.equal(await status(b.id), 'aprovado');
});

test('ajuste na prévia antiga enquanto monta: o PC fica sabendo de qual versão ele falava', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const { id, v1 } = await comPrevia('pc-rev', 'Natal');
  await manda(msg({ de: DELE, texto: 'sobe a música', cita: v1 }));
  await envelhece(id);
  await P.proximo('pc-rev');
  await manda(msg({ de: DELE, texto: 'corta no segundo 5', cita: v1 })); // 23/12/2026, #134
  await P.previa(id, 'pc-rev', Buffer.from('v2'));
  assert.deepEqual((await pedido(id)).ajustes.map((a) => a.vendo), [undefined, 1]);
  // o PC pegou o vídeo enquanto a IA lia o recado: vira ajuste, não observação que ninguém lê
  const link = await manda(msg({ de: DELE, texto: 'https://www.instagram.com/reel/PEGOU/' }));
  const novo = (await ultimo()).id;
  await manda(msg({ de: DELE, doc: 'PEGOU.MOV', cita: link }));
  await limpaFilaMenos(novo);
  await envelhece(novo);
  P._setEntender(async () => {
    await P.proximo('pc-rev');
    return { acao: 'ajuste', pedidos: [novo], resposta: '' };
  });
  t.after(() => P._setEntender(async () => null));
  await manda(msg({ de: DELE, texto: 'usa só a parte da praia', cita: link }));
  const p = await pedido(novo);
  assert.deepEqual([p.status, p.textos.length, p.ajustes.map((a) => a.texto)], ['montando', 0, ['usa só a parte da praia']]);
});
const limpaFilaMenos = (id) => db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE id <> $1 AND status NOT IN ('entregue', 'cancelado', 'juntado')`, [id]);

test('mensagem com vários links: a resposta nela não é só do último', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const link = await manda(msg({ de: DELE, texto: ['VA1', 'VA2', 'VA3'].map((x) => `https://www.instagram.com/reel/${x}/`).join('\n') }));
  const refs = (await db.all(`SELECT id FROM patrick_pedidos WHERE msg_ids->>0 = $1 ORDER BY id`, [link])).map((x) => x.id);
  assert.equal(refs.length, 3);
  await manda(msg({ de: DELE, doc: 'QUAL.MOV', cita: link }));
  assert.equal((await ultimo()).status, 'solto', 'o PC vê de qual das três ele é');
  assert.deepEqual(await Promise.all(refs.map(status)), Array(3).fill('coletando'));
  await manda(msg({ de: DELE, texto: 'descarta', cita: link }));
  assert.deepEqual(await Promise.all(refs.map(status)), Array(3).fill('cancelado'));
});

test('"cancela" respondendo o próprio ajuste tira o ajuste, não o vídeo', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const { id, link, v1 } = await comPrevia('pc-rev', 'Natal');
  const aj = await manda(msg({ de: DELE, texto: 'aumenta a letra', cita: v1 }));
  const c = await manda(msg({ de: DELE, texto: 'cancela', cita: aj }));
  assert.equal(await status(id), 'previa');
  assert.ok(reagiuEm(c, '👌'));
  // o ajuste já virou versão: pergunta antes de descartar o vídeo
  const aj2 = await manda(msg({ de: DELE, texto: 'tira o emoji', cita: v1 }));
  await montaDeNovo(id);
  await manda(msg({ de: DELE, texto: 'cancela', cita: aj2 }));
  assert.equal(await status(id), 'previa');
  assert.equal(ultimoTexto(), 'Descarto *Natal*? Responde *sim*.');
  // na mensagem da ref, "descarta" é o vídeo
  await manda(msg({ de: DELE, texto: 'descarta', cita: link }));
  assert.equal(await status(id), 'cancelado');
});

test('mensagem atrasada não passa na frente da mais nova, e a que já está num vídeo não repete', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  t.after(() => { caixa.length = 0; });
  caixa.length = 0;
  await lerDesde(120);
  const a = await comPrevia('pc-rev', 'Natal');
  const b = await comPrevia('pc-rev', 'Messi');
  const c = await comPrevia('pc-rev', 'Praia');
  // o ✅ se perdeu; depois dele chegou um ajuste
  caixa.push(guardada(reacao({ de: MATEUS, alvo: a.v1, emoji: '✅' }), 20));
  await manda(msg({ de: DELE, texto: 'aumenta a letra', cita: a.v1 }));
  // o ✅ se perdeu; depois dele veio o ❌
  caixa.push(guardada(reacao({ de: MATEUS, alvo: b.v1, emoji: '✅' }), 20));
  await manda(reacao({ de: MATEUS, alvo: b.v1, emoji: '❌' }));
  // os dois se perderam: vale o último
  caixa.push(guardada(reacao({ de: MATEUS, alvo: c.v1, emoji: '✅' }), 15), guardada(reacao({ de: MATEUS, alvo: c.v1, emoji: '❌' }), 10));
  await P.recuperar();
  assert.deepEqual([await status(a.id), await status(b.id), await status(c.id)], ['ajustar', 'cancelado', 'cancelado']);
  // tratada por uma versão antiga do robô, que não marcava o que lia
  const velho = msg({ de: DELE, texto: 'tira o emoji', cita: a.v1 });
  await db.run(`UPDATE patrick_pedidos SET msg_ids = msg_ids || $2::jsonb WHERE id = $1`, [a.id, JSON.stringify([velho.id])]);
  // conversa de uma hora atrás não é respondida agora; a de 5 min é
  const vistos = iaDiz(t, { acao: 'nada' });
  caixa.push(guardada(velho, 40), guardada(msg({ de: DELE, texto: 'manda as prévias' }), 60), guardada(msg({ de: DELE, texto: 'e aí, saiu?' }), 5));
  assert.equal((await P.recuperar()).achei, 1);
  assert.deepEqual(vistos.map((x) => x.texto), ['e aí, saiu?']);
  assert.equal((await pedido(a.id)).ajustes.length, 1);
});

test('mensagem ainda em andamento não é lida de novo', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  t.after(() => { caixa.length = 0; });
  caixa.length = 0;
  await lerDesde(120);
  const { v1 } = await comPrevia('pc-rev', 'Natal');
  const m = msg({ de: DELE, texto: 'e esse aqui?', cita: v1 });
  let vezes = 0;
  let solta = null;
  P._setEntender(() => { vezes++; return new Promise((ok) => { solta = () => ok({ acao: 'nada', pedidos: [], resposta: '' }); }); });
  t.after(() => P._setEntender(async () => null));
  const andando = manda(m);
  while (!solta) await new Promise((ok) => setTimeout(ok, 5));
  await db.run(`UPDATE patrick_lidas SET em = CURRENT_TIMESTAMP - interval '6 minutes' WHERE id = $1`, [m.id]);
  caixa.push(guardada(m, 6));
  assert.equal((await P.recuperar()).achei, 0);
  solta();
  await andando;
  assert.equal(vezes, 1);
});

test('✅ numa prévia que saiu sem o robô guardar o id: a legenda diz qual é', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  t.after(() => { caixa.length = 0; });
  const { id, v1 } = await comPrevia('pc-rev', 'Natal');
  await db.run(`UPDATE patrick_pedidos SET previas = previas - $2, previa_msg_id = NULL WHERE id = $1`, [id, v1]);
  caixa.push({ key: { id: v1, remoteJid: GRUPO, fromMe: true }, message: { videoMessage: { caption: `🎬 Prévia #${id} · *Natal*\n✅ aprova · responde com o ajuste` } } });
  await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅' }));
  assert.equal(await status(id), 'aprovado');
});

test('PC reiniciou com o arquivo indo para o grupo: o que já está saindo não volta para a fila', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  t.after(() => { antesDeEnviar = null; });
  const { id, v1 } = await comPrevia('pc-rev', 'Natal');
  await manda(reacao({ de: MATEUS, alvo: v1, emoji: '✅' }));
  await P.proximo('pc-rev');
  let solta = null;
  antesDeEnviar = () => new Promise((ok) => { solta = ok; });
  const saindo = P.final(id, 'pc-rev', Buffer.from('f'), 'n.mp4');
  while (!solta) await new Promise((ok) => setTimeout(ok, 5));
  assert.deepEqual((await P.liberar('pc-rev')).pedidos, []);
  solta();
  await saindo;
  assert.equal(await status(id), 'entregue');
});

test('"aumenta a letra" sem dizer o vídeo: o último assunto só vale até chegar outra prévia ou ele ser entregue', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const a = await comPrevia('pc-rev', 'Barbeiro');
  let volta = { acao: 'ajuste', pedidos: [a.id] }; // a IA chuta sempre o mesmo vídeo
  const vistos = iaDiz(t, () => volta);
  await manda(msg({ de: DELE, texto: 'tira o emoji', cita: a.v1 }));
  await montaDeNovo(a.id);
  await manda(msg({ de: DELE, texto: 'aumenta a letra' }));
  assert.equal(vistos.at(-1).ultimo, a.id);
  assert.equal(await status(a.id), 'ajustar', 'acabou de mexer nele: é dele');
  await montaDeNovo(a.id);

  const b = await comPrevia('pc-rev', 'Marmita');
  await manda(msg({ de: DELE, texto: 'aumenta mais a letra' }));
  assert.equal(vistos.at(-1).ultimo, null, 'chegou outra prévia: pode ser dela');
  assert.match(ultimoTexto(), /De qual vídeo/);
  assert.deepEqual([await status(a.id), await status(b.id)], ['previa', 'previa']);
  await manda(msg({ de: DELE, texto: 'e tira o texto também' }));
  assert.equal(vistos.at(-1).ultimo, a.id, 'continua o que ele já estava falando');
  assert.equal((await pedido(a.id)).ajustes.at(-1).texto, 'e tira o texto também');

  await limpaFila();
  P._reset();
  const c = await comPrevia('pc-rev', 'Pênalti');
  volta = { acao: 'ajuste', pedidos: [c.id] };
  await manda(msg({ de: DELE, texto: 'tira o emoji', cita: c.v1 }));
  const p = await montaDeNovo(c.id);
  await manda(reacao({ de: MATEUS, alvo: p.previa_msg_id, emoji: '✅' }));
  assert.equal((await P.proximo('pc-rev')).id, c.id);
  await P.final(c.id, 'pc-rev', Buffer.from('final'));
  const n = (await pedido(c.id)).ajustes.length;
  await manda(msg({ de: DELE, texto: 'aumenta a letra' }));
  assert.match(ultimoTexto(), /De qual vídeo/);
  assert.deepEqual([await status(c.id), (await pedido(c.id)).ajustes.length], ['entregue', n], 'já entregue: não refaz por palpite');
  await manda(msg({ de: DELE, texto: `no ${c.id} aumenta a letra` }));
  assert.equal(await status(c.id), 'ajustar', 'dizendo qual é, refaz');
});

test('"e tira o emoji também" sem a IA dizer o vídeo, e o segundo print seguido: são do vídeo em que ele acabou de mexer', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const b = await comPrevia('pc-rev', 'Marmita');
  const a = await comPrevia('pc-rev', 'Barbeiro');
  let chute = [];
  iaDiz(t, () => ({ acao: 'ajuste', pedidos: chute }));
  await P.salvarConfig({ revisao: '120363000000000002@g.us', prontos: '120363000000000003@g.us' }); // foto sozinha só é print fora do grupo de refs
  t.after(() => P.salvarConfig({ revisao: '', prontos: '' }));
  const naRevisao = (m) => {
    m.body.data.key.remoteJid = '120363000000000002@g.us';
    return m;
  };
  await manda(msg({ de: DELE, texto: 'tira o texto', cita: a.v1 }));
  await manda(msg({ de: DELE, texto: 'e tira o emoji também' }));
  const textos = async (id) => (await pedido(id)).ajustes.map((x) => x.texto);
  assert.deepEqual(await textos(a.id), ['tira o texto', 'e tira o emoji também']);
  assert.match(ultimoTexto(), /Anotei em \*Barbeiro\*/);
  await manda(naRevisao(msg({ de: DELE, foto: true })));
  assert.equal((await textos(a.id)).length, 3);
  assert.match(ultimoTexto(), /Anotei em \*Barbeiro\*/);
  chute = [b.id];
  await manda(msg({ de: DELE, texto: 'e a música também' }));
  assert.equal((await textos(a.id)).at(-1), 'e a música também', 'a IA chutou outro: vale o assunto');
  chute = [];
  // sem "também", e a IA também não sabe: pergunta. Print no meio da dúvida espera junto
  await manda(naRevisao(msg({ de: DELE, texto: 'aumenta a letra' })));
  assert.match(ultimoTexto(), /De qual vídeo/);
  await manda(naRevisao(msg({ de: DELE, foto: true })));
  assert.equal((await textos(a.id)).length, 4);
  assert.deepEqual(await textos(b.id), []);
});

test('assistente: quando ia perguntar de volta, o modelo mais forte lê antes', async () => {
  const { entender } = require('../lib/patrick-assistente');
  const p = { id: 7, status: 'previa', versao: 1, ajustes: [], midias: [], textos: [], nome: 'Messi', criado_em: new Date(), atualizado_em: new Date() };
  const diz = (acao, resposta = '') => `ACAO: ${acao}\nMODO:\nPEDIDOS: ${acao === 'ajuste' ? 7 : ''}\nRESPOSTA: ${resposta}`;
  const roda = async (texto, ...voltas) => {
    const forte = [];
    const chamarIA = async (q) => {
      forte.push(!!q.forte);
      const x = voltas.shift();
      if (x instanceof Error) throw x;
      return { texto: x };
    };
    return [await entender({ texto, citado: p, pedidos: [p], chamarIA }), forte];
  };
  let [r, forte] = await roda('mascarou muito o final', diz('pergunta', 'Isso é do Messi ou de outro?'), diz('ajuste'));
  assert.deepEqual([r.acao, r.pedidos, forte], ['ajuste', [7], [false, true]]);
  [r, forte] = await roda('mascarou muito o final', diz('pergunta', 'Esse é o do Messi.'), diz('ajuste'));
  assert.deepEqual([r.acao, forte], ['ajuste', [false, true]], 'não é pergunta: confere');
  [r, forte] = await roda('quantas versões tem?', diz('pergunta', 'Uma só.'));
  assert.deepEqual([r.resposta, forte], ['Uma só.', [false]], 'pergunta de verdade não gasta o modelo caro');
  [r, forte] = await roda('tira o texto', diz('ajuste'));
  assert.deepEqual([r.acao, forte], ['ajuste', [false]]);
  [r, forte] = await roda('mascarou muito o final', diz('pergunta', 'De qual?'), new Error('fora do ar'));
  assert.deepEqual([r.resposta, forte], ['De qual?', [false, true]], 'sem o forte, vale a primeira');
  [r, forte] = await roda('tira o texto', 'não entendi nada', diz('ajuste'));
  assert.deepEqual([r.acao, forte], ['ajuste', [false, true]], 'resposta fora do formato: tenta no forte');
  [r, forte] = await roda('qual que falta eu ver?', diz('status'), diz('pergunta', 'Só o do Messi.'));
  assert.deepEqual([r.resposta, forte], ['Só o do Messi.', [false, true]], 'pediu qual, não o resumo');
  [r, forte] = await roda('pode mandar os dois', diz('nada'), diz('aprovar'));
  assert.deepEqual([r.acao, forte], ['aprovar', [false, true]], 'pedido não fica sem resposta');
  [r, forte] = await roda('kkkkk valeu', diz('nada'));
  assert.deepEqual([r.acao, forte], ['nada', [false]]);
});

test('"cancela" solto: a IA chutou um vídeo já entregue, então pergunta em vez de reagir ❌', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await limpaFila();
  P._reset();
  const { id } = await comPrevia('pc-rev', 'Pênalti');
  await db.run(`UPDATE patrick_pedidos SET status = 'entregue', entregue_em = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
  iaDiz(t, { acao: 'cancelar', pedidos: [id] });
  await manda(msg({ de: DELE, texto: 'cancela' }));
  assert.match(ultimoTexto(), /^Qual vídeo\?/);
  assert.equal(await status(id), 'entregue');
});

test('assistente: ref sem bruto e sem nome vai com o link, para ele saber qual é', () => {
  const { retrato } = require('../lib/patrick-assistente');
  const base = { status: 'coletando', versao: 0, ajustes: [], midias: [], textos: [], criado_em: new Date(), atualizado_em: new Date() };
  const r = retrato([{ ...base, id: 1, ref_url: 'https://www.instagram.com/reel/AAA/?x=1' }, { ...base, id: 2, nome: 'Natal', ref_url: 'https://www.instagram.com/reel/BBB/' }]);
  assert.match(r, /#1: ref sem bruto \|.*link: https:\/\/www\.instagram\.com\/reel\/AAA\/(?: \||$)/m);
  assert.doesNotMatch(r, /BBB/);
});
