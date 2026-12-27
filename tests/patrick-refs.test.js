/**
 * Painel de refs do Patrick (lib/patrick-refs.js + routes/patrick-refs.js), com Postgres descartável e Evolution de mentira.
 * Rodar: TEST_DATABASE_URL=postgresql://user@host:porta/postgres node --test tests/patrick-refs.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bancoNovo } = require('./_banco-teste');

let banco = null, db = null, P = null, R = null, srv = null, B = '', quem = 'dono', falhar = false;
const enviados = [];
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(5000, 7)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(50, 1)]).toString('base64');
const chama = async (m, rota, corpo, tipo = 'application/json', h = {}) => {
  const r = await fetch(B + rota, { method: m, headers: { ...(corpo ? { 'content-type': tipo } : {}), ...h }, body: corpo && (Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo)) });
  return { s: r.status, h: r.headers, j: /json/.test(r.headers.get('content-type') || '') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const clica = (cod, acao) => chama('POST', '/dono/responder', { cod, acao });
const ver = async (cod) => (await R.listar()).find((x) => x.cod === cod);
const vence = async () => { await db.run(`UPDATE patrick_refs SET tarefa_em = CURRENT_TIMESTAMP - interval '1 second' WHERE tarefa IS NOT NULL AND tarefa_erro IS NULL`); await R.trabalhar(); };
const nova = async (cod, extra = {}) => {
  assert.equal((await chama('PUT', `/pc/${cod}`, { info: { nome: `Ref ${cod}`, assunto: 'teste', curtidas: 90000, dura: 9.5, recado: 'escreva 2027' }, capa: JPG, ...extra })).s, 200);
  assert.equal((await chama('PUT', `/pc/${cod}/video`, MP4, 'application/octet-stream')).s, 200);
};
const pula = (t) => (banco ? false : (t.skip('sem TEST_DATABASE_URL'), true));

before(async () => {
  banco = await bancoNovo('patrickrefs');
  if (!banco) return;
  process.env.DATABASE_URL = banco.url;
  Object.assign(process.env, { EVOLUTION_URL: 'http://evo.teste', EVOLUTION_API_KEY: 'x', EVOLUTION_INSTANCE: 'inst' });
  const evo = require('../lib/evolution');
  evo.sendText = async (para, texto) => { if (falhar) throw new Error('fora do ar'); enviados.push(texto); return { key: { id: `BOT${enviados.length}` } }; };
  require('../lib/plano-owner').isPlanoOwnerUserId = async (u) => u === 'dono';
  db = require('../lib/db'); P = require('../lib/patrick-whats'); R = require('../lib/patrick-refs');
  await P.salvarConfig({ grupo: '120363000000000001@g.us', mateus: ['5511999990001'], patrick: ['5511999990002'] });
  const express = require('express'), app = express(), rotas = require('../routes/patrick-refs');
  app.use(express.json({ limit: '2mb' }));
  app.use('/dono', (req, _res, next) => { req.session = { userId: quem }; next(); }, rotas.dono);
  app.use('/pc', rotas.pc);
  srv = app.listen(0); B = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => { if (!banco) return; R._parar(); srv.close(); await db.pool.end(); await banco.apagar(); });

test('ref nova só aparece com o vídeo, e só para o dono', async (t) => {
  if (pula(t)) return;
  await chama('PUT', '/pc/AAAAA01', { info: { nome: 'Uma', assunto: 'x' }, capa: JPG });
  assert.equal(await ver('AAAAA01'), undefined);
  await nova('AAAAA01');
  assert.equal((await ver('AAAAA01')).lugar, 'ver');
  quem = 'outro'; assert.equal((await chama('GET', '/dono/')).s, 403); assert.equal((await chama('GET', '/dono/AAAAA01.mp4')).s, 403); assert.equal((await clica('AAAAA01', 'aprovar')).s, 403); quem = 'dono';
  assert.equal((await chama('GET', '/dono/')).j.refs.length, 1);
  assert.equal((await chama('PUT', '/dono/AAAAA01', { info: {} })).s, 404);
  assert.equal((await chama('PUT', '/pc/AAAAA01/video', Buffer.from('nao é video nenhum'), 'application/octet-stream')).s, 400);
});

test('vídeo em pedaços', async (t) => {
  if (pula(t)) return;
  const r = await chama('GET', '/dono/AAAAA01.mp4', null, '', { range: 'bytes=0-1' });
  assert.equal(r.s, 206); assert.equal(r.j.length, 2); assert.equal(r.h.get('content-range'), `bytes 0-1/${MP4.length}`);
  assert.equal((await chama('GET', '/dono/AAAAA01.mp4', null, '', { range: 'bytes=5000-' })).j.length, MP4.length - 5000);
  assert.equal((await chama('GET', '/dono/AAAAA01.mp4', null, '', { range: 'bytes=99999-' })).s, 416);
  assert.ok((await chama('GET', '/dono/AAAAA01.mp4')).j.equals(MP4));
  assert.equal((await chama('GET', '/dono/ZZZZZ99.mp4')).s, 404);
});

test('aprovar manda uma vez, com nome e recado; desfazer a tempo não manda', async (t) => {
  if (pula(t)) return;
  await clica('AAAAA01', 'aprovar'); assert.equal((await ver('AAAAA01')).aviso, 'Indo para o grupo');
  await R.trabalhar(); assert.equal(enviados.length, 0); // ainda no tempo do Desfazer
  await clica('AAAAA01', 'desfazer'); assert.equal((await ver('AAAAA01')).lugar, 'ver'); await vence(); assert.equal(enviados.length, 0);
  await clica('AAAAA01', 'aprovar'); await vence(); await vence();
  assert.deepEqual(enviados, ['https://www.instagram.com/reel/AAAAA01/']);
  const v = await ver('AAAAA01'); assert.equal(v.lugar, 'aprovada'); assert.equal(v.aviso, 'No grupo, esperando o bruto');
  const p = await db.get(`SELECT p.* FROM patrick_pedidos p JOIN patrick_refs r ON r.pedido = p.id WHERE r.cod = 'AAAAA01'`); assert.equal(p.nome, 'Ref AAAAA01');
  assert.equal((await clica('AAAAA01', 'desfazer')).s, 409);
  await db.run(`UPDATE patrick_pedidos SET status = 'novo', atualizado_em = CURRENT_TIMESTAMP - interval '1 hour' WHERE id = $1`, [p.id]);
  assert.equal((await P.proximo('pc')).recado_ref, 'escreva 2027');
  assert.equal((await clica('AAAAA01', 'reprovar')).s, 409); // o bruto já chegou
});

test('reprovar a que está no grupo cancela o pedido; ❌ no grupo aparece; aprovar depois manda de novo', async (t) => {
  if (pula(t)) return;
  const id = (await P.mandarRefs(['https://www.instagram.com/reel/BBBBB02/'])).refs[0].id;
  await nova('BBBBB02', { pedido: id }); assert.equal((await ver('BBBBB02')).aviso, 'Já está no grupo');
  const n = enviados.length; await clica('BBBBB02', 'aprovar'); await vence(); assert.equal(enviados.length, n);
  await clica('BBBBB02', 'reprovar'); await vence();
  assert.equal((await db.get(`SELECT status FROM patrick_pedidos WHERE id = $1`, [id])).status, 'cancelado'); assert.equal((await ver('BBBBB02')).lugar, 'reprovada');
  await clica('BBBBB02', 'aprovar'); await vence(); assert.equal(enviados.length, n + 1); assert.equal((await ver('BBBBB02')).lugar, 'aprovada');
  await db.run(`UPDATE patrick_pedidos SET status = 'cancelado' WHERE ref_url LIKE '%BBBBB02%'`);
  const v = await ver('BBBBB02'); assert.equal(v.lugar, 'reprovada'); assert.equal(v.aviso, 'Você descartou no grupo');
  await vence(); assert.equal(enviados.length, n + 1);
});

test('não saiu: mostra o erro e tenta de novo só quando ele pede; reinício no meio não repete', async (t) => {
  if (pula(t)) return;
  await nova('CCCCC03'); falhar = true; await clica('CCCCC03', 'aprovar'); await vence(); falhar = false;
  assert.equal((await ver('CCCCC03')).aviso, 'Não saiu no grupo'); const n = enviados.length; await R.trabalhar(); assert.equal(enviados.length, n);
  await clica('CCCCC03', 'tentar'); await vence(); assert.equal(enviados.length, n + 1); assert.equal((await ver('CCCCC03')).erro, false);
  await db.run(`UPDATE patrick_refs SET tarefa = 'mandar', pedido = NULL, tarefa_em = CURRENT_TIMESTAMP WHERE cod = 'CCCCC03'`);
  await vence(); assert.equal(enviados.length, n + 1); assert.equal((await ver('CCCCC03')).aviso, 'No grupo, esperando o bruto');
});

test('muda de ideia enquanto a ref está indo: vale o último clique', async (t) => {
  if (pula(t)) return;
  await nova('DDDDD04'); await clica('DDDDD04', 'aprovar');
  const original = P.mandarRefs; P.mandarRefs = async (u) => { const x = await original(u); await clica('DDDDD04', 'reprovar'); return x; };
  await vence(); P.mandarRefs = original; await vence();
  assert.equal((await ver('DDDDD04')).lugar, 'reprovada'); assert.equal((await db.get(`SELECT status FROM patrick_pedidos WHERE ref_url LIKE '%DDDDD04%'`)).status, 'cancelado');
});
