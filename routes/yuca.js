/**
 * Pedidos do Yuca (grupo do WhatsApp → PC do Mateus), igual a routes/patrick.js. Só o PC pareado do Jarvis, pelo token de aparelho
 * (o mesmo de /api/jarvis-device/avisar e /enviar). Lógica em lib/yuca-whats.js.
 *
 * GET  /api/yuca/proximo                    → { pedido } (null = nada a fazer); já marca montando/exportando
 * POST /api/yuca/pedidos/:id/sinal          { nota?, sessao? }  PC vivo (a cada minuto durante a montagem)
 * POST /api/yuca/pedidos/:id/erro           { nota }            não deu: avisa no grupo
 * POST /api/yuca/pedidos/:id/previa         bytes do mp4 → vídeo no grupo, status previa
 * POST /api/yuca/pedidos/:id/final          bytes do mp4 → arquivo no grupo (sem legenda), status entregue
 * GET  /api/yuca/pedidos/:id/midia/:n       reserva: mídia pela Evolution (até 60 MB)
 * GET  /api/yuca/pedidos                    últimos pedidos
 * GET  /api/yuca/config | POST /config      { grupo, mateus, yuca }
 * POST /api/yuca/config/auto                { grupo }  Mateus, Jarvis e Yuca achados no próprio grupo
 * GET  /api/yuca/grupos?q=                  grupos do número do Jarvis (pra achar o id do grupo)
 * POST /api/yuca/grupo/criar                { assunto, participantes }
 * POST /api/yuca/grupo/avisar               { texto }
 * POST /api/yuca/grupo/descricao            { texto }
 */
const express = require('express');
const { authenticateToken } = require('../lib/jarvis/devices/store');
const P = require('../lib/yuca-whats');

const router = express.Router();

function bearer(req) {
  const m = String(req.get('authorization') || '').match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}

router.use(async (req, res, next) => {
  try {
    const device = await authenticateToken(bearer(req));
    if (!device) return res.status(401).json({ erro: 'token inválido' });
    if (device.kind === 'phone') return res.status(403).json({ erro: 'só o PC' });
    req.device = device;
    res.set('Cache-Control', 'no-store');
    next();
  } catch (e) {
    console.error('[yuca] auth:', e.message);
    res.status(500).json({ erro: 'falha na autenticação' });
  }
});

const rota = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out === undefined ? { ok: true } : out);
  } catch (e) {
    const st = e.status || 500;
    if (st >= 500) console.error('[yuca]', req.method, req.path, e.message);
    if (!res.headersSent) res.status(st).json({ erro: e.message || 'falha' });
  }
};

const bytes = (req) => {
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
  if (!buf.length) throw Object.assign(new Error('arquivo vazio'), { status: 400 });
  return buf;
};

router.get('/proximo', rota(async (req) => ({ pedido: await P.proximo(req.device.id) })));

router.post('/pedidos/:id/sinal', express.json({ limit: '16kb' }), rota(async (req) => {
  await P.sinal(req.params.id, req.device.id, req.body || {});
}));

router.post('/pedidos/:id/erro', express.json({ limit: '16kb' }), rota(async (req) => {
  await P.erro(req.params.id, req.device.id, req.body?.nota);
}));

router.post(
  '/pedidos/:id/previa',
  express.raw({ type: 'application/octet-stream', limit: '40mb' }),
  rota(async (req) => P.previa(req.params.id, req.device.id, bytes(req), decodeURIComponent(String(req.get('x-arquivo') || ''))))
);

router.post(
  '/pedidos/:id/final',
  express.raw({ type: 'application/octet-stream', limit: '95mb' }),
  rota(async (req) => P.final(req.params.id, req.device.id, bytes(req)))
);

router.get('/pedidos/:id/midia/:n', rota(async (req, res) => {
  const { buf, mime } = await P.midiaPelaEvolution(req.params.id, req.params.n);
  res.set('Content-Type', mime || 'application/octet-stream');
  res.send(buf);
}));

router.post('/pedidos/:id/cancelar', rota(async (req) => P.cancelarPeloPc(req.params.id)));
router.post(
  '/pedidos/:id/entregar',
  express.raw({ type: 'application/octet-stream', limit: '95mb' }),
  rota(async (req) => P.entregarPeloPc(req.params.id, bytes(req), String(req.query.tipo || 'previa')))
);
router.post('/pedidos/:id/reabrir', rota(async (req) => P.reabrirPeloPc(req.params.id)));
router.get('/pedidos/:id', rota(async (req) => P.lerPeloPc(req.params.id)));
router.get('/pedidos', rota(async (req) => ({ pedidos: await P.listar(req.query.limite) })));

router.get('/config', rota(async () => ({ config: await P.lerConfig(true), desconhecidos: P.desconhecidos() })));
router.post('/config', express.json({ limit: '8kb' }), rota(async (req) => ({ config: await P.salvarConfig(req.body || {}) })));
router.post('/config/auto', express.json({ limit: '2kb' }), rota(async (req) => ({ config: await P.configAuto(req.body?.grupo) })));

router.get('/grupos', rota(async (req) => ({ grupos: await P.grupos(req.query.q) })));
router.post('/grupo/criar', express.json({ limit: '8kb' }), rota(async (req) => P.criarGrupo(req.body?.assunto, req.body?.participantes)));
router.post('/grupo/avisar', express.json({ limit: '8kb' }), rota(async (req) => P.avisarGrupo(req.body?.texto)));
router.post('/grupo/descricao', express.json({ limit: '8kb' }), rota(async (req) => P.descricaoGrupo(req.body?.texto)));

module.exports = router;
