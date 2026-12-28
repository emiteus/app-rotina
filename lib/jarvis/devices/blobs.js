/**
 * Arquivos do PC em trânsito (ex.: vídeo pro WhatsApp). Sobem por HTTP, não pelo WebSocket, e ficam no DISCO do
 * servidor, nunca na memória: assim o tamanho não derruba o app. O WhatsApp (Evolution) puxa o arquivo por um link
 * de uso curto, com token aleatório, que morre quando o envio termina.
 * O teto é o do próprio WhatsApp (2 GB por arquivo).
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

const DIR = path.join(os.tmpdir(), 'jarvis-transito');
const TTL_MS = 45 * 60 * 1000; // sobra pro upload + envio do maior arquivo
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const FOLGA_DISCO = 300 * 1024 * 1024;

/** @type {Map<string, { id: string, deviceId: string, path: string, size: number, mime: string, fileName: string, exp: number, token: string|null }>} */
const store = new Map();
const porToken = new Map(); // token -> id

function erroDe(msg, status = 400) {
  return Object.assign(new Error(msg), { status });
}

function soltar(id) {
  const b = store.get(id);
  if (!b) return;
  store.delete(id);
  if (b.token) porToken.delete(b.token);
  fs.rm(b.path, { force: true }, () => {});
}

function sweep() {
  const now = Date.now();
  for (const [id, b] of store) if (b.exp <= now) soltar(id);
}

// O que sobrou de um processo anterior não tem mais dono
let pronto = null;
function prepararDir() {
  if (!pronto) {
    pronto = (async () => {
      await fs.promises.rm(DIR, { recursive: true, force: true });
      await fs.promises.mkdir(DIR, { recursive: true });
      setInterval(sweep, 60 * 1000).unref();
    })().catch((e) => {
      pronto = null;
      throw e;
    });
  }
  return pronto;
}

/**
 * Grava o corpo da requisição no disco.
 * @returns {Promise<{ blobId: string, size: number }>} lança erro com .status
 */
async function receber(stream, { deviceId, mime, fileName, tamanho = 0 }) {
  await prepararDir();
  sweep();
  if (tamanho > MAX_BYTES) throw erroDe('o WhatsApp não aceita arquivo acima de 2 GB', 413);
  const disco = await fs.promises.statfs(DIR).catch(() => null);
  if (disco && tamanho + FOLGA_DISCO > disco.bavail * disco.bsize) {
    throw erroDe('servidor sem espaço pra esse arquivo agora', 507);
  }
  const id = `b${crypto.randomBytes(12).toString('hex')}`;
  const file = path.join(DIR, id);
  let size = 0;
  const conta = new Transform({
    transform(chunk, _enc, cb) {
      size += chunk.length;
      cb(size > MAX_BYTES ? erroDe('o WhatsApp não aceita arquivo acima de 2 GB', 413) : null, chunk);
    }
  });
  try {
    await pipeline(stream, conta, fs.createWriteStream(file, { flags: 'wx' }));
    if (!size) throw erroDe('arquivo vazio');
    if (tamanho && size !== tamanho) throw erroDe('o arquivo chegou incompleto');
  } catch (e) {
    fs.rm(file, { force: true }, () => {});
    throw e;
  }
  store.set(id, {
    id,
    deviceId: String(deviceId),
    path: file,
    size,
    mime: String(mime || 'application/octet-stream').slice(0, 120),
    fileName: String(fileName || 'arquivo').slice(0, 180),
    exp: Date.now() + TTL_MS,
    token: null
  });
  return { blobId: id, size };
}

/** Entrega o arquivo pra quem pediu, só se veio do mesmo aparelho e uma vez só. */
function take(blobId, { deviceId } = {}) {
  sweep();
  const b = store.get(String(blobId || ''));
  if (!b || b.token || b.usado || (deviceId && b.deviceId !== String(deviceId))) return null;
  b.usado = true;
  return { id: b.id, size: b.size, mime: b.mime, fileName: b.fileName };
}

/** Link temporário pro WhatsApp buscar o arquivo. */
function abrirLink(id) {
  const b = store.get(String(id || ''));
  if (!b) throw new Error('o arquivo não está mais no servidor');
  if (!b.token) {
    b.token = crypto.randomBytes(32).toString('hex');
    porToken.set(b.token, b.id);
  }
  const base = String(process.env.JARVIS_PUBLIC_URL || 'https://app-rotina-production-f84e.up.railway.app').replace(/\/+$/, '');
  return `${base}/api/jarvis-device/arquivo/${b.token}`;
}

function doLink(token) {
  sweep();
  return store.get(porToken.get(String(token || '')) || '') || null;
}

module.exports = { receber, take, abrirLink, doLink, soltar, MAX_BYTES, TTL_MS };
