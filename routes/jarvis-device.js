/**
 * Pareamento do Jarvis Desktop (público: o PC ainda não tem sessão).
 * POST /api/jarvis-device/pair { code, name, kind? } → { deviceId, token } (kind 'phone' = página do celular)
 * POST /api/jarvis-device/blob — arquivo grande do PC; evita estourar o WebSocket
 * GET /api/jarvis-device/arquivo/:token — link temporário que o WhatsApp usa pra buscar o arquivo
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
 * Arquivo do PC (WhatsApp etc.), de qualquer tamanho: vai direto pro disco, sem passar pela memória.
 * Body = bytes crus (application/octet-stream). Headers: Authorization, x-jarvis-mime, x-jarvis-filename (URI-encoded).
 */
router.post('/blob', async (req, res) => {
  try {
    const device = await authenticateToken(bearer(req));
    if (!device) return res.status(401).json({ erro: 'token inválido' });
    if (device.kind === 'phone') return res.status(403).json({ erro: 'só o PC sobe arquivo' });
    let fileName = String(req.get('x-jarvis-filename') || 'arquivo');
    try {
      fileName = decodeURIComponent(fileName);
    } catch (_) {
      /* fica o nome cru */
    }
    const out = await blobs.receber(req, {
      deviceId: device.id,
      mime: req.get('x-jarvis-mime'),
      fileName,
      tamanho: Number(req.get('content-length')) || 0
    });
    res.set('Cache-Control', 'no-store');
    res.json({ blobId: out.blobId });
  } catch (e) {
    console.error('[jarvis.device] blob:', e.message);
    if (!res.headersSent && !res.destroyed) {
      res.status(e.status || 500).json({ erro: e.status ? e.message : 'falha ao guardar o arquivo' });
    }
  }
});

/** O WhatsApp (Evolution) busca aqui o arquivo que está sendo enviado. O token é aleatório e morre no fim do envio. */
router.get('/arquivo/:token', (req, res) => {
  const b = /^[a-f0-9]{64}$/.test(req.params.token) ? blobs.doLink(req.params.token) : null;
  if (!b) return res.status(404).end();
  res.set({
    'Content-Type': b.mime,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(b.fileName)}`
  });
  res.sendFile(b.path, { dotfiles: 'allow', cacheControl: false }, (e) => {
    if (e && !res.headersSent) res.status(404).end();
  });
});

/**
 * Aviso do PC para o dono no WhatsApp. Pedido do Mateus (20/11/2026): "sempre que vc terminar de ajustar tudo vc me
 * avisar pelo whats". Quem chama é o Claude Code no PC, com o token de um aparelho pareado ("parear pc").
 * POST /api/jarvis-device/avisar { texto } · Authorization: Bearer <token>
 * É pedido explícito do dono: não depende de JARVIS_PROACTIVE_WA nem da flag proactive_wa (essas valem para os pings
 * que o próprio Jarvis decide mandar). Sem limite por hora: o Mateus mandou tirar (23/12/2026).
 */
router.post('/avisar', express.json({ limit: '8kb' }), async (req, res) => {
  try {
    const device = await authenticateToken(bearer(req));
    if (!device) return res.status(401).json({ erro: 'token inválido' });
    if (device.kind === 'phone') return res.status(403).json({ erro: 'só o PC avisa' });
    const texto = String(req.body?.texto || '').trim().slice(0, 1500);
    if (!texto) return res.status(400).json({ erro: 'texto vazio' });
    const { evolutionReady, sendText, phonesAllowed } = require('../lib/jarvis/host').requireLib('evolution');
    if (!evolutionReady()) return res.status(503).json({ erro: 'WhatsApp fora do ar' });
    const phones = phonesAllowed();
    if (!phones.length) return res.status(503).json({ erro: 'nenhum número liberado' });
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
 * Vídeo que o WhatsApp recusa como vídeo vai de novo como documento (qualidade original).
 */
router.post('/enviar', async (req, res) => {
  let id = null;
  try {
    const device = await authenticateToken(bearer(req));
    if (!device) return res.status(401).json({ erro: 'token inválido' });
    if (device.kind === 'phone') return res.status(403).json({ erro: 'só o PC envia' });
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
    const arq = await blobs.receber(req, { deviceId: device.id, mime, fileName, tamanho: Number(req.get('content-length')) || 0 });
    id = arq.blobId;
    const url = blobs.abrirLink(id);
    // 15/12/2026: ele quer só o arquivo, sem "🤖 Claude Code" escrito; legenda só se vier uma.
    const caption = legenda;
    let enviadoComo = tipo;
    try {
      await sendWhatsAppMedia(phones[0], null, { url, mediatype: tipo, mime, fileName, caption });
    } catch (e) {
      if (tipo !== 'video') throw e;
      console.error('[jarvis.device] enviar como vídeo falhou, indo como documento:', e.message);
      await sendWhatsAppMedia(phones[0], null, { url, mediatype: 'document', mime, fileName, caption });
      enviadoComo = 'document';
    }
    console.log(JSON.stringify({ tag: 'jarvis.device', event: 'enviar', deviceId: device.id, bytes: arq.size, enviadoComo }));
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, enviadoComo });
  } catch (e) {
    console.error('[jarvis.device] enviar:', e.message);
    if (!res.headersSent && !res.destroyed) res.status(e.status || 500).json({ erro: e.status ? e.message : 'falha ao enviar' });
  } finally {
    if (id) blobs.soltar(id);
  }
});

module.exports = router;
