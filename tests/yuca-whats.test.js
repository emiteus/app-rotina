/**
 * Pedidos do Yuca pelo grupo do WhatsApp (lib/yuca-whats.js): Drive + música → prévia → ajuste → aprovado → final.
 * Leitura das mensagens roda sempre; o fluxo com banco precisa de Postgres descartável:
 * TEST_DATABASE_URL=postgresql://user@host:porta/postgres node --test tests/yuca-whats.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bancoNovo } = require('./_banco-teste');

const GRUPO = '120363000000000009@g.us';
const MATEUS = '5511999990001';
const YUCA = '5511999990003';
const DRIVE = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn?usp=sharing';

let banco = null;
let P = null;
let db = null;
const enviados = [];
let seq = 0;

before(async () => {
  banco = await bancoNovo('yuca');
  if (banco) process.env.DATABASE_URL = banco.url;
  const evo = require('../lib/evolution');
  evo.sendText = async (para, texto) => {
    enviados.push({ tipo: 'texto', para, texto });
    return { key: { id: `BOT${++seq}` } };
  };
  evo.sendWhatsAppMedia = async (para, b64, opts) => {
    enviados.push({ tipo: 'midia', para, opts });
    return { key: { id: `BOTM${++seq}` } };
  };
  P = require('../lib/yuca-whats');
  if (!banco) return;
  db = require('../lib/db');
  await P.garantirTabelas();
  await P.salvarConfig({ grupo: GRUPO, mateus: [MATEUS], yuca: [YUCA] });
});

after(async () => {
  if (!banco) return;
  await db.pool.end();
  await banco.apagar();
});

let nMsg = 0;
function msg({ de, texto, audioDoc, audio, ptt, cita, grupo = GRUPO }) {
  const id = `M${++nMsg}`;
  const ctx = cita ? { contextInfo: { stanzaId: cita } } : {};
  let message;
  if (audioDoc) {
    message = { documentMessage: { url: 'https://mmg.whatsapp.net/a.enc', mimetype: 'audio/wav', fileName: audioDoc, fileLength: '9000000', mediaKey: 'CCCC', caption: texto || undefined, ...ctx } };
  } else if (audio) {
    message = { audioMessage: { url: 'https://mmg.whatsapp.net/b.enc', mimetype: 'audio/mpeg', fileLength: '4000000', mediaKey: 'DDDD', ptt: !!ptt, ...ctx } };
  } else if (cita) {
    message = { extendedTextMessage: { text: texto, ...ctx } };
  } else {
    message = { conversation: texto };
  }
  return { id, body: { event: 'messages.upsert', data: { key: { id, remoteJid: grupo, fromMe: false, participant: de }, message } } };
}

const cfgTeste = { grupo: GRUPO, mateus: [MATEUS], yuca: [YUCA] };

test('lê música (arquivo, áudio, voz) e ignora documento que não é mídia', () => {
  const { lerMensagem } = P._puro;
  const a = lerMensagem(msg({ de: `${YUCA}@s.whatsapp.net`, audioDoc: 'Preset (YUCA).wav' }).body.data, cfgTeste);
  assert.equal(a.quem, 'yuca');
  assert.equal(a.midia.papel, 'musica');
  assert.equal(a.midia.tipo, 'document');
  const b = lerMensagem(msg({ de: `${YUCA}@s.whatsapp.net`, audio: true }).body.data, cfgTeste);
  assert.equal(b.midia.tipo, 'audio');
  assert.equal(b.midia.voz, false);
  const c = lerMensagem(msg({ de: `${YUCA}@s.whatsapp.net`, audio: true, ptt: true }).body.data, cfgTeste);
  assert.equal(c.midia.voz, true);
  const pdf = { key: { id: 'X', remoteJid: GRUPO, participant: `${YUCA}@s.whatsapp.net` }, message: { documentMessage: { mimetype: 'application/pdf', fileName: 'contrato.pdf' } } };
  assert.equal(lerMensagem(pdf, cfgTeste), null);
  const fora = lerMensagem(msg({ de: `${YUCA}@s.whatsapp.net`, texto: DRIVE, grupo: '1@g.us' }).body.data, cfgTeste);
  assert.equal(fora, null);
});

const manda = async (m) => (await P.onWebhook(m.body), m.id);
const ultimoTexto = () => [...enviados].reverse().find((e) => e.tipo === 'texto')?.texto || '';
const pedido = (id) => db.get(`SELECT * FROM yuca_pedidos WHERE id = $1`, [id]);
const ultimo = () => db.get(`SELECT * FROM yuca_pedidos ORDER BY id DESC LIMIT 1`);
const envelhece = (id, s = 300) => db.run(`UPDATE yuca_pedidos SET atualizado_em = CURRENT_TIMESTAMP - $2::int * interval '1 second' WHERE id = $1`, [id, s]);

test('na bagunça: recado, link, músicas e outro link → 2 pedidos, músicas e recado no lote', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const PC = 'pc-teste';
  const DRIVE2 = DRIVE.replace('1AbC', '9ZzZ');
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'fazer a transição e colocar a legenda só no final' }));
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: DRIVE }));
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, audioDoc: 'Preset (YUCA).wav' }));
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, audioDoc: 'Outra (YUCA).mp3' }));
  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: DRIVE2 }));
  const pedidos = await db.all(`SELECT * FROM yuca_pedidos WHERE drive_url IS NOT NULL ORDER BY id`);
  assert.equal(pedidos.length, 2);
  assert.ok(pedidos.every((p) => p.status === 'novo'));
  assert.equal((await db.all(`SELECT * FROM yuca_pedidos WHERE status = 'solto'`)).length, 3);
  assert.ok(!enviados.some((e) => e.tipo === 'texto'), 'sem mensagem no grupo, só reação');

  assert.equal(await P.proximo(PC), null, 'espera o grupo ficar quieto');
  await db.run(`UPDATE yuca_pedidos SET atualizado_em = CURRENT_TIMESTAMP - interval '5 minutes'`);
  const job = await P.proximo(PC);
  assert.equal(job.id, pedidos[0].id);
  assert.equal(job.lote.musicas.length, 2);
  assert.deepEqual(job.lote.musicas.map((m) => m.fileName), ['Preset (YUCA).wav', 'Outra (YUCA).mp3']);
  assert.equal(job.lote.recados.length, 1);
  await P.previa(job.id, PC, Buffer.from('mp4'), 'previa.mp4');
});

test('fluxo: Drive → música → prévia → ajuste → aprovado → final', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const PC = 'pc-teste';
  await manda(msg({ de: `${YUCA}@s.whatsapp.net`, texto: DRIVE }));
  let p = await ultimo();
  assert.equal(p.status, 'novo');
  assert.equal(p.drive_url, DRIVE);
  await manda(msg({ de: `${YUCA}@s.whatsapp.net`, audioDoc: 'Preset (YUCA).wav', cita: p.msg_ids[0] }));
  p = await pedido(p.id);
  assert.equal(p.midias[0].papel, 'musica', 'música respondendo o link entra no pedido');

  assert.equal(await P.proximo(PC), null, 'espera 2 min');
  await envelhece(p.id);
  let job = await P.proximo(PC);
  assert.equal(job.id, p.id);
  assert.equal(job.tarefa, 'montar');
  assert.equal(job.drive_url, DRIVE);

  await P.sinal(p.id, PC, { sessao: 'sess-y' });
  await P.previa(p.id, PC, Buffer.from('mp4'), 'previa.mp4');
  p = await pedido(p.id);
  assert.equal(p.status, 'previa');

  await manda(msg({ de: `${YUCA}@s.whatsapp.net`, texto: 'aprovado', cita: p.previa_msg_id }));
  assert.equal((await pedido(p.id)).status, 'previa', 'só o Mateus aprova');

  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'a legenda do volta tá adiantada', cita: p.previa_msg_id }));
  assert.equal((await pedido(p.id)).status, 'ajustar');
  await envelhece(p.id, 90);
  job = await P.proximo(PC);
  assert.equal(job.sessao, 'sess-y');
  await P.previa(p.id, PC, Buffer.from('mp4'), 'previa v2.mp4');

  await manda(msg({ de: `${MATEUS}@s.whatsapp.net`, texto: 'aprovado', cita: (await pedido(p.id)).previa_msg_id }));
  assert.equal((await pedido(p.id)).status, 'aprovado');
  job = await P.proximo(PC);
  assert.equal(job.tarefa, 'exportar');
  await P.final(p.id, PC, Buffer.from('mp4'));
  assert.equal((await pedido(p.id)).status, 'entregue');
  assert.equal(enviados[enviados.length - 1].opts.fileName, `${p.id} yuca.mp4`);
});

