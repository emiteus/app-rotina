/**
 * Aprovação dos cortes da Isa por reação (lib/isa-whats.js), com Postgres descartável e Evolution de mentira.
 * Rodar: TEST_DATABASE_URL=postgresql://user@host:porta/postgres node --test tests/isa-whats.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bancoNovo } = require('./_banco-teste');

const GRUPO = '120363000000000009@g.us';
const MATEUS = '5511999990001';
const LID = '777000222@lid';
let banco, I, db;
let seq = 0;
const enviados = [];
const reacoes = [];

before(async () => {
  banco = await bancoNovo('isa');
  if (!banco) return;
  Object.assign(process.env, { DATABASE_URL: banco.url, EVOLUTION_URL: 'http://evo.teste', EVOLUTION_API_KEY: 'x', EVOLUTION_INSTANCE: 'inst', WHATSAPP_ALLOWED_PHONES: MATEUS });
  const evo = require('../lib/evolution');
  evo.sendWhatsAppMedia = async (para, b64, opts) => {
    enviados.push({ para, opts });
    return { key: { id: `BOT${++seq}` } };
  };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (!u.startsWith('http://evo.teste')) return real(url, opts);
    if (u.includes('/sendReaction/')) reacoes.push(JSON.parse(opts.body));
    const corpo = u.includes('/findGroupInfos/')
      ? { participants: [{ id: LID, phoneNumber: `${MATEUS}@s.whatsapp.net` }, { id: '999@lid', phoneNumber: '5511888880000@s.whatsapp.net' }] }
      : { base64: Buffer.from('ogg').toString('base64') };
    return new Response(JSON.stringify(corpo), { status: 200 });
  };
  db = require('../lib/db');
  I = require('../lib/isa-whats');
  await I.configAuto(GRUPO);
});

after(async () => {
  if (!banco) return;
  await db.pool.end();
  await banco.apagar();
});

const manda = (message, { de = LID, grupo = GRUPO, fromMe = false } = {}) =>
  I.onWebhook({ event: 'messages.upsert', data: { key: { id: `M${++seq}`, remoteJid: grupo, fromMe, participant: de }, message } });
const reage = (alvo, text, o) => manda({ reactionMessage: { key: { id: alvo, remoteJid: GRUPO, fromMe: true }, text } }, o);
const responde = (alvo, text) => manda({ extendedTextMessage: { text, contextInfo: { stanzaId: alvo } } });
const corte = (id) => db.get(`SELECT * FROM isa_cortes WHERE id = $1`, [id]);
const novo = async (pasta) => corte((await I.previa({ pasta, titulo: 'Título' }, Buffer.from('mp4'))).id);

test('só o Mateus entra na config, com número e lid', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  assert.deepEqual((await I.lerConfig(true)).mateus.sort(), [LID, MATEUS].sort());
});

test('✅ aprova, tirar desfaz, ❌ recusa; o resto não faz nada', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const c = await novo('a');
  assert.equal(enviados.at(-1).para, GRUPO);
  assert.match(enviados.at(-1).opts.caption, /✅ aprova/);
  const st = async () => (await corte(c.id)).status;

  await reage(c.msg_id, '😂');
  assert.equal(await st(), 'previa');
  await reage(c.msg_id, '✅', { de: '999@lid' });
  assert.equal(await st(), 'previa', 'outra pessoa não aprova');
  await reage(c.msg_id, '✅', { grupo: '120363000000000001@g.us' });
  assert.equal(await st(), 'previa', 'outro grupo não aprova');
  await reage(c.msg_id, '✅', { fromMe: true });
  assert.equal(await st(), 'previa', 'a reação do próprio Jarvis não conta');

  await reage(c.msg_id, '✅');
  assert.equal(await st(), 'aprovado');
  assert.deepEqual(reacoes.at(-1), { key: { remoteJid: GRUPO, fromMe: true, id: c.msg_id }, reaction: '✅' });
  await reage(c.msg_id, '');
  assert.equal(await st(), 'previa');
  assert.equal(reacoes.at(-1).reaction, '');
  await reage(c.msg_id, '✔️');
  assert.equal(await st(), 'aprovado', 'check com variação de emoji');
  await reage(c.msg_id, '❌');
  assert.equal(await st(), 'recusado');
});

test('resposta com texto ou voz vira ajuste; prévia nova zera e a antiga não vale mais', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const c = await novo('b');
  await responde(c.msg_id, 'aprovado, mas tira o final');
  let x = await corte(c.id);
  assert.equal(x.status, 'ajustar');
  assert.equal(x.ajustes[0].texto, 'aprovado, mas tira o final');

  const v2 = await novo('b');
  assert.equal(v2.id, c.id);
  assert.equal(v2.versao, 2);
  assert.equal(v2.status, 'previa');
  await reage(c.msg_id, '✅');
  assert.equal((await corte(c.id)).status, 'previa', '✅ na versão antiga não aprova a nova');
  await responde(v2.msg_id, 'Aprovado');
  assert.equal((await corte(c.id)).status, 'aprovado');

  I._setTranscrever(async () => 'sobe o volume');
  await manda({ audioMessage: { mimetype: 'audio/ogg', contextInfo: { stanzaId: v2.msg_id } } });
  x = await corte(c.id);
  assert.equal(x.status, 'ajustar');
  assert.equal(x.ajustes.at(-1).texto, 'sobe o volume');

  await manda({ conversation: 'bom dia' });
  assert.equal((await corte(c.id)).ajustes.length, 2, 'conversa solta é ignorada');
});

test('final vai como arquivo, sem legenda, e não muda o status', async (t) => {
  if (!banco) return t.skip('sem TEST_DATABASE_URL');
  const c = await novo('d');
  await reage(c.msg_id, '✅');
  await I.final({ pasta: 'd', titulo: 'Careca: não brocha?' }, Buffer.from('mp4'));
  const e = enviados.at(-1);
  assert.equal(e.para, GRUPO);
  assert.deepEqual(e.opts, { mediatype: 'document', mime: 'video/mp4', fileName: 'Careca  não brocha.mp4', caption: '' });
  assert.equal((await corte(c.id)).status, 'aprovado');
  await assert.rejects(I.final({ titulo: '' }, Buffer.from('mp4')), /título/);
});
