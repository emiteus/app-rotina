/**
 * Pareamento do Jarvis Desktop (público: o PC ainda não tem sessão).
 * POST /api/jarvis-device/pair { code, name, kind? } → { deviceId, token } (kind 'phone' = página do celular)
 * POST /api/jarvis-device/blob — arquivo grande (base64) do PC; evita estourar o WebSocket
 * Código: 8 caracteres, uso único, 10 min. Limite de tentativas por IP contra chute.
 */
const express = require('express');
const { redeemPairCode, authenticateToken } = require('../lib/jarvis/devices/store');
const blobs = require('../lib/jarvis/devices/blobs');

const router = express.Router();

const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRIES = 10;
const tries = new Map(); // ip -> timestamps

function tooMany(ip) {
  const now = Date.now();
  const list = (tries.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  tries.set(ip, list);
  if (tries.size > 5000) tries.delete(tries.keys().next().value);
  return list.length > MAX_TRIES;
}

function bearer(req) {
  const h = String(req.get('authorization') || '');
  const m = h.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}

router.post('/pair', express.json({ limit: '2kb' }), async (req, res) => {
  const ip = String(req.ip || req.socket?.remoteAddress || '?');
  if (tooMany(ip)) {
    return res.status(429).json({ erro: 'Muitas tentativas. Espera alguns minutos.' });
  }
  const code = String(req.body?.code || '');
  const name = String(req.body?.name || 'PC');
  const kind = req.body?.kind === 'phone' ? 'phone' : 'pc';
  try {
    const out = await redeemPairCode(code, name, kind);
    if (!out) return res.status(401).json({ erro: 'Código inválido, expirado ou já usado.' });
    res.set('Cache-Control', 'no-store');
    res.json({ deviceId: out.deviceId, token: out.token, name: out.name, kind: out.kind });
  } catch (e) {
    console.error('[jarvis.device] pair:', e.message);
    res.status(500).json({ erro: 'Falha ao parear.' });
  }
});

/**
 * Arquivo grande do PC (WhatsApp etc.).
 * Body = bytes crus (application/octet-stream) — o express.json global (2mb) NÃO engole isso
 * (antes: JSON+base64 → 413 Payload Too Large).
 * Headers: Authorization, x-jarvis-mime, x-jarvis-filename (URI-encoded).
 */
router.post(
  '/blob',
  express.raw({ type: 'application/octet-stream', limit: '15mb' }),
  async (req, res) => {
    try {
      const device = await authenticateToken(bearer(req));
      if (!device) return res.status(401).json({ erro: 'token inválido' });
      if (device.kind === 'phone') return res.status(403).json({ erro: 'só o PC sobe arquivo' });
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
      if (!buf.length) return res.status(400).json({ erro: 'arquivo vazio' });
      let fileName = 'arquivo';
      try {
        fileName = decodeURIComponent(String(req.get('x-jarvis-filename') || 'arquivo'));
      } catch (_) {
        fileName = String(req.get('x-jarvis-filename') || 'arquivo').slice(0, 180);
      }
      const out = blobs.put({
        deviceId: device.id,
        userId: device.userId,
        base64: buf.toString('base64'),
        mime: req.get('x-jarvis-mime') || 'application/octet-stream',
        fileName
      });
      if (out.erro) return res.status(400).json({ erro: out.erro });
      res.set('Cache-Control', 'no-store');
      res.json({ blobId: out.blobId });
    } catch (e) {
      console.error('[jarvis.device] blob:', e.message);
      res.status(500).json({ erro: 'falha ao guardar o arquivo' });
    }
  }
);

/**
 * Aviso do PC para o dono no WhatsApp. Pedido do Mateus (20/11/2026): "sempre que vc terminar de ajustar tudo vc me
 * avisar pelo whats". Quem chama é o Claude Code no PC, com o token de um aparelho pareado ("parear pc").
 * POST /api/jarvis-device/avisar { texto } · Authorization: Bearer <token>
 * É pedido explícito do dono: não depende de JARVIS_PROACTIVE_WA nem da flag proactive_wa (essas valem para os pings
 * que o próprio Jarvis decide mandar). No máximo 20 avisos por hora por aparelho.
 */
const AVISOS_POR_HORA = 20;
const avisos = new Map(); // deviceId -> timestamps

router.post('/avisar', express.json({ limit: '8kb' }), async (req, res) => {
  try {
    const device = await authenticateToken(bearer(req));
    if (!device) return res.status(401).json({ erro: 'token inválido' });
    if (device.kind === 'phone') return res.status(403).json({ erro: 'só o PC avisa' });
    const texto = String(req.body?.texto || '').trim().slice(0, 1500);
    if (!texto) return res.status(400).json({ erro: 'texto vazio' });
    const agora = Date.now();
    const lista = (avisos.get(device.id) || []).filter((t) => agora - t < 60 * 60 * 1000);
    if (lista.length >= AVISOS_POR_HORA) return res.status(429).json({ erro: 'muitos avisos nesta hora' });
    const { evolutionReady, sendText, phonesAllowed } = require('../lib/jarvis/host').requireLib('evolution');
    if (!evolutionReady()) return res.status(503).json({ erro: 'WhatsApp fora do ar' });
    const phones = phonesAllowed();
    if (!phones.length) return res.status(503).json({ erro: 'nenhum número liberado' });
    lista.push(agora);
    avisos.set(device.id, lista);
    await sendText(phones[0], `🤖 ${device.name || 'PC'}: ${texto}`);
    console.log(JSON.stringify({ tag: 'jarvis.device', event: 'avisar', deviceId: device.id, chars: texto.length }));
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true });
  } catch (e) {
    console.error('[jarvis.device] avisar:', e.message);
    res.status(500).json({ erro: 'falha ao avisar' });
  }
});

/**
 * Manda um vídeo (ou outro arquivo) pro WhatsApp do dono — pedido dele (14/12/2026): vídeo aprovado chega no whats
 * pra postar direto do celular. Quem chama é o Claude Code (scripts/enviar-whats.js do Jarvis).
 * POST /api/jarvis-device/enviar · body = bytes crus (application/octet-stream)
 * Headers: Authorization, x-jarvis-mime, x-jarvis-filename e x-jarvis-legenda (URI-encoded), x-jarvis-tipo (document, o padrão — ele quer como arquivo; ou video|image).
 * Vídeo que o WhatsApp recusa como vídeo vai de novo como documento (qualidade original). Conta no limite de avisos.
 */
router.post(
  '/enviar',
  express.raw({ type: 'application/octet-stream', limit: '95mb' }),
  async (req, res) => {
    try {
      const device = await authenticateToken(bearer(req));
      if (!device) return res.status(401).json({ erro: 'token inválido' });
      if (device.kind === 'phone') return res.status(403).json({ erro: 'só o PC envia' });
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
      if (!buf.length) return res.status(400).json({ erro: 'arquivo vazio' });
      const agora = Date.now();
      const lista = (avisos.get(device.id) || []).filter((t) => agora - t < 60 * 60 * 1000);
      if (lista.length >= AVISOS_POR_HORA) return res.status(429).json({ erro: 'muitos avisos nesta hora' });
      const { evolutionReady, sendWhatsAppMedia, phonesAllowed } = require('../lib/jarvis/host').requireLib('evolution');
      if (!evolutionReady()) return res.status(503).json({ erro: 'WhatsApp fora do ar' });
      const phones = phonesAllowed();
      if (!phones.length) return res.status(503).json({ erro: 'nenhum número liberado' });
      const dec = (h, padrao) => {
        const v = String(req.get(h) || padrao);
        try { return decodeURIComponent(v); } catch (_) { return v; }
      };
      const fileName = dec('x-jarvis-filename', 'video.mp4').slice(0, 180);
      const legenda = dec('x-jarvis-legenda', '').slice(0, 800);
      const mime = req.get('x-jarvis-mime') || 'video/mp4';
      const tipo = ['video', 'document', 'image'].includes(req.get('x-jarvis-tipo')) ? req.get('x-jarvis-tipo') : 'document';
      lista.push(agora);
      avisos.set(device.id, lista);
      const b64 = buf.toString('base64');
      // 15/12/2026: ele quer só o arquivo, sem "🤖 Claude Code" escrito; legenda só se vier uma.
      const caption = legenda;
      let enviadoComo = tipo;
      try {
        await sendWhatsAppMedia(phones[0], b64, { mediatype: tipo, mime, fileName, caption });
      } catch (e) {
        if (tipo !== 'video') throw e;
        console.error('[jarvis.device] enviar como vídeo falhou, indo como documento:', e.message);
        await sendWhatsAppMedia(phones[0], b64, { mediatype: 'document', mime, fileName, caption });
        enviadoComo = 'document';
      }
      console.log(JSON.stringify({ tag: 'jarvis.device', event: 'enviar', deviceId: device.id, bytes: buf.length, enviadoComo }));
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, enviadoComo });
    } catch (e) {
      console.error('[jarvis.device] enviar:', e.message);
      res.status(500).json({ erro: 'falha ao enviar' });
    }
  }
);

module.exports = router;
