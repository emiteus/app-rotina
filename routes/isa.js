/**
 * Cortes da Isa para aprovar no grupo do WhatsApp. Só o PC pareado do Jarvis, pelo token de aparelho. Lógica em lib/isa-whats.js.
 *
 * POST /api/isa/cortes        bytes do mp4 + x-pasta, x-titulo, x-obs (encodeURIComponent)  → prévia no grupo
 * GET  /api/isa/cortes        cortes e decisões
 * GET  /api/isa/config
 * POST /api/isa/config/auto   { grupo }
 */
const express = require('express');
const { authenticateToken } = require('../lib/jarvis/devices/store');
const I = require('../lib/isa-whats');

const router = express.Router();

router.use(async (req, res, next) => {
  try {
    const m = String(req.get('authorization') || '').match(/^Bearer\s+(\S+)$/i);
    const device = await authenticateToken(m ? m[1] : null);
    if (!device) return res.status(401).json({ erro: 'token inválido' });
    if (device.kind === 'phone') return res.status(403).json({ erro: 'só o PC' });
    res.set('Cache-Control', 'no-store');
    next();
  } catch (e) {
    console.error('[isa] auth:', e.message);
    res.status(500).json({ erro: 'falha na autenticação' });
  }
});

const rota = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (e) {
    const st = e.status || 500;
    if (st >= 500) console.error('[isa]', req.method, req.path, e.message);
    res.status(st).json({ erro: e.message || 'falha' });
  }
};

router.post('/cortes', express.raw({ type: 'application/octet-stream', limit: '40mb' }), rota(async (req) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw Object.assign(new Error('arquivo vazio'), { status: 400 });
  const h = (n) => decodeURIComponent(String(req.get(n) || ''));
  return { corte: await I.previa({ pasta: h('x-pasta'), titulo: h('x-titulo'), obs: h('x-obs') }, req.body) };
}));
router.get('/cortes', rota(async () => ({ cortes: await I.listar() })));
router.get('/config', rota(async () => {
  const c = await I.lerConfig(true);
  return { grupo: c.grupo, aprovam: c.mateus.length };
}));
router.post('/config/auto', express.json({ limit: '2kb' }), rota(async (req) => {
  const c = await I.configAuto(req.body?.grupo);
  return { grupo: c.grupo, aprovam: c.mateus.length };
}));

module.exports = router;
