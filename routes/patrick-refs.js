/**
 * Painel de refs do Patrick. Duas portas para o mesmo painel:
 *   /api/patrick-refs     login do app, só o dono (página /refs/)
 *   /api/patrick/painel   token do PC (routes/patrick.js), que também manda ref nova
 *
 * GET  /               → { refs }
 * POST /responder      { cod, acao }  aprovar | reprovar | desfazer | tentar → { refs }
 * GET  /:cod.mp4 | /:cod.jpg
 * PUT  /:cod           { info, capa (jpg em base64), pedido?, resposta? }   só o PC
 * PUT  /:cod/video     bytes do mp4                                         só o PC
 */
const express = require('express');
const R = require('../lib/patrick-refs');
const { isPlanoOwnerUserId } = require('../lib/plano-owner');
const { getUserId } = require('../lib/tenant');

const rota = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out);
  } catch (e) {
    const st = e.status || 500;
    if (st >= 500) console.error('[patrick-refs]', req.method, req.path, e.message);
    if (!res.headersSent) res.status(st).json({ erro: st >= 500 ? 'falhou' : e.message });
  }
};

function painel() {
  const r = express.Router();
  r.get('/', rota(async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    return { refs: await R.listar() };
  }));
  r.post('/responder', rota(async (req) => {
    await R.responder(req.body?.cod, req.body?.acao);
    return { refs: await R.listar() };
  }));
  r.get('/:arq', rota(async (req, res) => {
    const m = /^([\w-]{5,20})\.(mp4|jpg)$/.exec(req.params.arq);
    const buf = m && (await R[m[2] === 'mp4' ? 'video' : 'capa'](m[1]));
    if (!buf) return res.status(404).json({ erro: 'não achei' });
    res.set({ 'Content-Type': m[2] === 'mp4' ? 'video/mp4' : 'image/jpeg', 'Cache-Control': 'private, max-age=604800', 'Accept-Ranges': 'bytes' });
    const p = m[2] === 'mp4' && req.range(buf.length); // o iPhone só toca vídeo que responde em pedaços
    if (p === -1) return res.status(416).set('Content-Range', `bytes */${buf.length}`).end();
    if (!Array.isArray(p) || p.type !== 'bytes' || p.length !== 1) return res.end(buf);
    const { start, end } = p[0];
    res.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': String(end - start + 1) });
    res.end(buf.subarray(start, end + 1));
  }));
  return r;
}

const dono = painel();
const soDono = async (req, res, next) => {
  try {
    if (await isPlanoOwnerUserId(getUserId(req))) return next();
    res.status(403).json({ erro: 'só o Mateus' });
  } catch (e) {
    console.error('[patrick-refs] dono:', e.message);
    res.status(500).json({ erro: 'falhou' });
  }
};

const pc = painel();
pc.put('/:cod/video', express.raw({ type: 'application/octet-stream', limit: '20mb' }), rota((req) => R.guardarVideo(req.params.cod, req.body)));
pc.put('/:cod', rota((req) => R.guardar(req.params.cod, req.body || {})));

module.exports = { dono: [soDono, dono], pc };
