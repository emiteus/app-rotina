/**
 * Pedidos do Patrick (grupo do WhatsApp → PC do Mateus). Só o PC pareado do Jarvis, pelo token de aparelho
 * (o mesmo de /api/jarvis-device/avisar e /enviar). Lógica em lib/patrick-whats.js.
 *
 * GET  /api/patrick/proximo                    → { pedido } (null = nada a fazer); tarefa montar | exportar | casar. ?so=exportar = só o final aprovado
 * POST /api/patrick/liberar                    PC religou: o que estava com ele (montando/exportando/casando) volta pra fila na hora
 * POST /api/patrick/casar                      { resultados: [{ solto, pedido|null, motivo }], lances?: [{ lance, patrick }], erro? }  brutos soltos → pedidos
 * POST /api/patrick/lance                      { lance, patrick, fora? }  dois brutos sem ref → pedido de formato 'lance'
 * POST /api/patrick/pedidos/:id/pronto         montagem feita fora da fila está na pasta: o PC manda a prévia
 * POST /api/patrick/pedidos/:id/cancelar       { motivo? }  encerra sem falar no grupo
 * POST /api/patrick/pedidos/:id/soltar         { arquivos, motivo? }  bruto que não é deste vídeo volta a ficar solto
 * POST /api/patrick/pedidos/:id/sinal          { nota?, sessao? }  PC vivo (a cada minuto durante a montagem)
 * POST /api/patrick/pedidos/:id/dados          { nome?, resumo? }  assunto do vídeo, para o assistente do grupo
 * POST /api/patrick/pedidos/:id/erro           { nota }            não deu: avisa no grupo
 * POST /api/patrick/pedidos/:id/alternativa    { texto, legenda }  PC pede outra versão pro Mateus escolher (a anterior segue aprovável)
 * POST /api/patrick/pedidos/:id/previa         bytes do mp4 → vídeo no grupo, status previa. x-headline (lance), x-mudei (o que o ajuste mudou)
 * POST /api/patrick/pedidos/:id/final          bytes do mp4 (até 200 MB) → arquivo no grupo (sem legenda), status entregue
 * GET  /api/patrick/pedidos/:id/midia/:n       reserva: mídia pela Evolution (até 60 MB)
 * GET  /api/patrick/pedidos                    últimos pedidos
 * GET  /api/patrick/config | POST /config      { grupo, revisao, prontos, mateus, patrick }
 * POST /api/patrick/config/auto                { grupo }  Mateus, Jarvis e Patrick achados no próprio grupo
 * GET  /api/patrick/grupos?q=                  grupos do número do Jarvis (pra achar o id do grupo)
 * POST /api/patrick/grupo/criar                { assunto, participantes }
 * POST /api/patrick/grupo/separar              cria os grupos de revisão e de prontos (só com o Mateus) e liga
 * POST /api/patrick/grupo/avisar               { texto }
 * POST /api/patrick/grupo/descricao            { texto }
 */
const express = require('express');
const { authenticateToken } = require('../lib/jarvis/devices/store');
const blobs = require('../lib/jarvis/devices/blobs');
const P = require('../lib/patrick-whats');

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
    console.error('[patrick] auth:', e.message);
    res.status(500).json({ erro: 'falha na autenticação' });
  }
});

const rota = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out === undefined ? { ok: true } : out);
  } catch (e) {
    const st = e.status || 500;
    if (st >= 500) console.error('[patrick]', req.method, req.path, e.message);
    if (!res.headersSent) res.status(st).json({ erro: e.message || 'falha' });
  }
};

const bytes = (req) => {
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
  if (!buf.length) throw Object.assign(new Error('arquivo vazio'), { status: 400 });
  return buf;
};

/** Texto com acento chega no cabeçalho com encodeURIComponent. */
const cabecalho = (req, nome) => {
  const v = String(req.get(nome) || '');
  try {
    return decodeURIComponent(v);
  } catch (_) {
    return v;
  }
};

router.get('/proximo', rota(async (req) => ({ pedido: await P.proximo(req.device.id, { so: req.query.so }) })));

router.post('/pedidos/:id/sinal', express.json({ limit: '16kb' }), rota(async (req) => {
  await P.sinal(req.params.id, req.device.id, req.body || {});
}));

// Nome curto e resumo da montagem, para o assistente do grupo
router.post('/pedidos/:id/dados', express.json({ limit: '16kb' }), rota(async (req) => P.dados(req.params.id, req.body || {})));

router.post('/pedidos/:id/erro', express.json({ limit: '16kb' }), rota(async (req) => {
  await P.erro(req.params.id, req.device.id, req.body?.nota);
}));

// Resultado da tarefa 'casar': { resultados: [{ solto, pedido | null, motivo }], erro? }
router.post('/liberar', rota(async (req) => P.liberar(req.device.id)));

router.post('/pedidos/:id/alternativa', express.json({ limit: '16kb' }), rota(async (req) => P.alternativa(Number(req.params.id), req.body || {})));

// Bruto de outro pedido: { de: <id>, arquivos?: [nomes] } (pedido com ref esperando bruto)
router.post('/pedidos/:id/reusar', express.json({ limit: '16kb' }), rota(async (req) => P.reusar(Number(req.params.id), req.body || {})));

// Aprovação dada fora do grupo: { versao? } (sem versão = a última prévia)
router.post('/pedidos/:id/aprovar', express.json({ limit: '4kb' }), rota(async (req) => P.aprovarPc(Number(req.params.id), req.body || {})));

// Formato lance à mão: { lance: <id do bruto>, patrick: <id do bruto>, fora?: true (montagem fora da fila, espera o /pronto) }
router.post('/lance', express.json({ limit: '4kb' }), rota(async (req) => P.lancePc(req.body || {})));
router.post('/pedidos/:id/pronto', rota(async (req) => P.pronto(Number(req.params.id))));

// Bruto que a montagem viu que é de outro vídeo: { arquivos: [nomes], motivo?, motivos?: { nome: motivo }, todos?: nada foi montado }
router.post('/pedidos/:id/soltar', express.json({ limit: '4kb' }), rota(async (req) => P.soltarBruto(Number(req.params.id), req.device.id, req.body || {})));

// Encerra sem falar no grupo: { motivo? }
router.post('/pedidos/:id/cancelar', express.json({ limit: '4kb' }), rota(async (req) => P.cancelarPc(Number(req.params.id), req.body || {})));

// Reprocessa mensagens antigas do grupo (ex.: áudios de antes da transcrição): { ids: [msgId] }
router.post('/reprocessar', express.json({ limit: '8kb' }), rota(async (req) => P.reprocessar(req.body?.ids)));

// refs mineradas aprovadas pelo Mateus: { urls: [...] }
router.post('/refs', express.json({ limit: '8kb' }), rota(async (req) => P.mandarRefs(req.body?.urls)));

router.post('/casar', express.json({ limit: '64kb' }), rota(async (req) => P.casar(req.device.id, req.body?.resultados, req.body?.erro, req.body?.lances)));

router.post(
  '/pedidos/:id/previa',
  express.raw({ type: 'application/octet-stream', limit: '40mb' }),
  rota(async (req) => P.previa(req.params.id, req.device.id, bytes(req), cabecalho(req, 'x-arquivo'), cabecalho(req, 'x-headline'), cabecalho(req, 'x-mudei')))
);

// A Evolution recusa pedido acima de 136 MB, e o base64 aumenta o vídeo em 1/3. Por isso, acima de 90 MB, ele fica no
// disco e a Evolution busca por link (como no /api/jarvis-device/enviar). Teto de 200 MB com ok do Mateus (30/12/2026).
const FINAL_POR_LINK = 90e6;
const FINAL_MAX = 200 * 1024 * 1024;
const finalNaMemoria = express.raw({ type: 'application/octet-stream', limit: '90mb' });

router.post(
  '/pedidos/:id/final',
  (req, res, next) => (Number(req.get('content-length')) > FINAL_POR_LINK ? next() : finalNaMemoria(req, res, next)),
  rota(async (req) => {
    const nome = cabecalho(req, 'x-arquivo');
    const tamanho = Number(req.get('content-length')) || 0;
    if (tamanho <= FINAL_POR_LINK) return P.final(req.params.id, req.device.id, bytes(req), nome);
    if (tamanho > FINAL_MAX) throw Object.assign(new Error('o final passa de 200 MB'), { status: 413 });
    const { blobId } = await blobs.receber(req, { deviceId: req.device.id, mime: 'video/mp4', fileName: nome || 'final.mp4', tamanho });
    try {
      return await P.final(req.params.id, req.device.id, { url: blobs.abrirLink(blobId) }, nome);
    } finally {
      blobs.soltar(blobId);
    }
  })
);

router.get('/pedidos/:id/midia/:n', rota(async (req, res) => {
  const { buf, mime } = await P.midiaPelaEvolution(req.params.id, req.params.n);
  res.set('Content-Type', mime || 'application/octet-stream');
  res.send(buf);
}));

router.use('/painel', require('./patrick-refs').pc);

router.get('/pedidos', rota(async (req) => ({ pedidos: await P.listar(req.query.limite) })));

router.get('/config', rota(async () => ({ config: await P.lerConfig(true), desconhecidos: P.desconhecidos() })));
router.post('/config', express.json({ limit: '8kb' }), rota(async (req) => ({ config: await P.salvarConfig(req.body || {}) })));
router.post('/config/auto', express.json({ limit: '2kb' }), rota(async (req) => ({ config: await P.configAuto(req.body?.grupo) })));

router.get('/grupos', rota(async (req) => ({ grupos: await P.grupos(req.query.q) })));
router.post('/grupo/criar', express.json({ limit: '8kb' }), rota(async (req) => P.criarGrupo(req.body?.assunto, req.body?.participantes)));
// Refs e brutos | revisão | prontos: cria os que faltam e liga na config
router.post('/grupo/separar', rota(async () => P.separarGrupos()));
router.post('/grupo/avisar', express.json({ limit: '8kb' }), rota(async (req) => P.avisarGrupo(req.body?.texto)));
router.post('/grupo/descricao', express.json({ limit: '8kb' }), rota(async (req) => P.descricaoGrupo(req.body?.texto)));

module.exports = router;
