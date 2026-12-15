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
    enviados.push({ tipo: 'midia', para, opts, bytes: Buffer.from(b64, 'base64').length });
    return { key: { id: `BOTM${++seq}` } };
  };
  db = require('../lib/db');
  P = require('../lib/patrick-whats');
  await P.garantirTabelas();
  await P.salvarConfig({ grupo: GRUPO, mateus: [MATEUS], patrick: [PATRICK, PATRICK_LID] });
});

after(async () => {
  if (!banco) return;
  await db.pool.end();
  await banco.apagar();
});

let nMsg = 0;
function msg({ de, texto, doc, video, cita, grupo = GRUPO, fromMe = false }) {
  const id = `M${++nMsg}`;
  const ctx = cita ? { contextInfo: { stanzaId: cita } } : {};
  let message;
  if (doc) {
    message = {
      documentWithCaptionMessage: {
        message: {
          documentMessage: {
            url: 'https://mmg.whatsapp.net/x.enc', mimetype: 'video/quicktime', fileName: doc, fileLength: { low: 52428800, high: 0 },
            mediaKey: 'AAAA', jpegThumbnail: 'xxxxxxxx', caption: texto || undefined, ...ctx
          }
        }
      }
    };
  } else if (video) {
    message = { videoMessage: { url: 'https://mmg.whatsapp.net/v.enc', mimetype: 'video/mp4', fileLength: '1234', mediaKey: 'BBBB', caption: texto || undefined, ...ctx } };
  } else if (cita) {
    message = { extendedTextMessage: { text: texto, ...ctx } };
  } else {
    message = { conversation: texto };
  }
  return { id, body: { event: 'messages.upsert', data: { key: { id, remoteJid: grupo, fromMe, participant: de }, message } } };
}

async function manda(m) {
  await P.onWebhook(m.body);
  return m.id;
}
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
  assert.match(ultimoTexto(), /ref anotada/);
  const botRef = p.msg_ids[p.msg_ids.length - 1];
  assert.match(botRef, /^BOT/);

  // Patrick responde a mensagem do bot com o bruto como arquivo (chega com o id @lid)
  await manda(msg({ de: PATRICK_LID, doc: 'IMG_0900.MOV', cita: botRef }));
  p = await pedido(p.id);
  assert.equal(p.status, 'novo');
  assert.equal(p.midias.length, 1);
  assert.equal(p.midias[0].papel, 'bruto');
  assert.equal(p.midias[0].bytes, 52428800);
  assert.equal(p.midias[0].meta.jpegThumbnail, undefined, 'miniatura não vai pro banco');
  assert.equal(p.midias[0].meta.mediaKey, 'AAAA');
  assert.match(ultimoTexto(), /ref e bruto recebidos/);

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
  assert.match(prev.opts.caption, /Prévia #\d+/);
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
  assert.match(ultimoTexto(), /depois desta montagem/);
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

test('mesmo remetente: vídeo comprimido + link viram um pedido, com aviso de HDR', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, video: true }));
  let p = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  assert.equal(p.status, 'coletando');
  assert.equal(p.midias[0].tipo, 'video');
  assert.equal(p.midias[0].bytes, 1234);
  const textos = enviados.filter((e) => e.tipo === 'texto').slice(-2).map((e) => e.texto).join('\n');
  assert.match(textos, /como \*vídeo\*/);
  assert.match(textos, /Falta o link/);
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, texto: 'ref: https://vm.tiktok.com/ZMabc/ faz igual' }));
  p = await pedido(p.id);
  assert.equal(p.status, 'novo');
  assert.equal(p.ref_url, 'https://vm.tiktok.com/ZMabc/');
  assert.equal(p.textos.length, 1, 'texto com link e observação fica guardado');
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'cancela', cita: p.msg_ids[0] }));
  assert.equal((await pedido(p.id)).status, 'cancelado');
});

test('bruto sem citar: entra no único pedido esperando; com dois, pede pra responder', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/UM/' }));
  const um = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await envelhece(um.id, 3600); // fora da janela de 15 min do Mateus
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_1.MOV' }));
  assert.equal((await pedido(um.id)).status, 'novo');

  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/DOIS/' }));
  const dois = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'https://www.instagram.com/reel/TRES/' })); // logo em seguida
  const tres = await db.get(`SELECT * FROM patrick_pedidos ORDER BY id DESC LIMIT 1`);
  assert.notEqual(tres.id, dois.id);
  await envelhece(tres.id, 3600);
  const n = (await db.get(`SELECT count(*)::int n FROM patrick_pedidos`)).n;
  await manda(msg({ de: `${PATRICK}@s.whatsapp.net`, doc: 'IMG_2.MOV' }));
  assert.equal((await db.get(`SELECT count(*)::int n FROM patrick_pedidos`)).n, n, 'não cria nem chuta');
  assert.match(ultimoTexto(), /mais de um pedido esperando bruto/);
});

test('PC que some no meio: pedido volta pra fila com os mesmos ajustes', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  // limpa a fila dos testes anteriores
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE status IN ('novo', 'ajustar', 'aprovado')`);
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
  r = await fetch(`${base}/pedidos`, { headers: h('jdv_pc') });
  assert.equal((await r.json()).pedidos[0].id, p.id);
  r = await fetch(`${base}/config`, { headers: h('jdv_pc') });
  assert.equal((await r.json()).config.grupo, GRUPO);
});
