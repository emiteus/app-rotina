/**
 * Gateway WebSocket do Jarvis Desktop (Fase 2 MCU) — path /jarvis-device.
 * O PC conecta DE DENTRO PRA FORA (sem abrir porta) com o token do pareamento.
 *
 * Protocolo (JSON):
 *  PC → nuvem: { type:'chat', id, text } · { type:'voice', id, audio (base64 WAV 16 kHz), mime }
 *              { type:'tool_result', id, ok, result?, erro? } · { type:'ping' }
 *  nuvem → PC: { type:'hello', deviceId, name } · { type:'transcript', id, text }
 *              { type:'reply', id, text, approval?, images?, audio?, audioPending? }
 *              { type:'reply_audio', id, audio|null } — voz do Jarvis chegando depois do texto
 *              { type:'tool', id, tool, args } (só tools pc_*, tv_* e soc_* registradas)
 *              { type:'error', id?, message } · { type:'pong' } · { type:'notify', text }
 *
 * Celular (Fase 5.5, página instalada): o navegador não manda header no WebSocket, então o token vai
 * como subprotocolo ("jarvis-device", "<token>") — nunca na URL (URL vai pra log). O celular conversa
 * (texto/voz) e manda { type:'push_sub', sub } pra receber aviso; nunca recebe tool nem aviso falado.
 */
const store = require('./store');

const PATH = '/jarvis-device';
const MAX_TEXT = 4000;
const RATE_PER_MIN = 20;
const HEARTBEAT_MS = 30 * 1000;
const MAX_IMAGE_B64 = 4 * 1024 * 1024;
const MAX_VOICE_BYTES = 3 * 1024 * 1024; // ~90 s de WAV 16 kHz mono
// Voz do Jarvis (a mesma do WhatsApp: Gemini "Charon"; OpenAI na frente se tiver crédito).
// O texto sai na hora e a voz vem depois (reply_audio); passou do prazo, o aparelho fala com a voz local.
const VOICE_TTS_BUDGET_MS = Number(process.env.JARVIS_DESKTOP_TTS_MS || 25000);

/** Transcrição: mesma ordem do WhatsApp (Gemini, depois Whisper). */
async function transcribe(base64, mime) {
  const ingress = require('../multimodal/ingress');
  try {
    const t = await ingress.geminiUnderstand({ kind: 'audio', base64, mime });
    if (t && String(t).trim()) return String(t).trim();
  } catch (_) {
    /* tenta o Whisper */
  }
  try {
    const t = await ingress.whisperTranscribe(base64, mime);
    if (t && String(t).trim()) return String(t).trim();
  } catch (_) {
    /* sem transcrição */
  }
  return null;
}

/** A transcrição fala com o Jarvis? (grafias que o STT usa pro "Jarvis" dito em português) */
function mentionsJarvis(text) {
  const t = String(text || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
  return /\b(d?jarv[ie]s|jarvi|jarvas|javis|jervis|jarbas|garvis|charvis|xarvis|jarves)\b/.test(t);
}

/** deviceId -> ws (uma conexão ativa por aparelho) */
const connections = new Map();
/** id -> { resolve, timer, deviceId } — comandos pc_* esperando o PC responder */
const toolWaits = new Map();
/** id -> { resolve, timer, deviceId } — avisos esperando o PC dizer se falou */
const notifyWaits = new Map();
let notifySeq = 0;
let toolSeq = 0;
const TOOL_TIMEOUT_MS = 15000;

const SUBPROTOCOL = 'jarvis-device';

function bearer(req) {
  const h = String((req.headers && req.headers.authorization) || '');
  const m = h.match(/^Bearer\s+(\S+)$/i);
  if (m) return m[1];
  // Navegador: new WebSocket(url, ['jarvis-device', token]) — o servidor responde 'jarvis-device'
  const protos = String((req.headers && req.headers['sec-websocket-protocol']) || '')
    .split(',')
    .map((s) => s.trim());
  if (protos[0] === SUBPROTOCOL && /^jdv_[A-Za-z0-9_-]{20,}$/.test(protos[1] || '')) return protos[1];
  return null;
}

/** Aparelho que executa comando e fala aviso (PC). Celular só conversa. */
const isPc = (ws) => !ws.jarvisDevice || ws.jarvisDevice.kind !== 'phone';

function send(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

/** Resposta do turno → payload enxuto pro PC. */
function replyPayload(id, out) {
  const acoes = (out && out.acoes) || [];
  const pending = acoes.find((a) => a && a.pending_approval);
  const images = acoes
    .filter((a) => a && a.ok && a.image_base64 && String(a.image_base64).length <= MAX_IMAGE_B64)
    .slice(0, 2)
    .map((a) => ({ mime: a.mime || 'image/png', base64: a.image_base64, caption: a.caption || null }));
  return {
    type: 'reply',
    id,
    // Marcadores de CONTEÚDO EXTERNO ficam no histórico; na tela e na fala, não
    text: String((out && out.resposta) || '')
      // A etiqueta de abertura traz a origem junto: "[CONTEÚDO EXTERNO — …] (pc_screen)"
      .replace(/\[\/?CONTEÚDO EXTERNO[^\]]*\](?:[ \t]*\([\w.-]{1,60}\))?\n?/g, '')
      .trim(),
    // resumo = o que vai acontecer de verdade (ex.: plano da agenda: vídeo, rede, horário, legenda). Sem ele o
    // cartão mostrava só "soc_agendar" e a aprovação era no escuro (19/10/2026)
    approval: pending
      ? {
          id: pending.approval_id,
          tipos: [...new Set(acoes.filter((a) => a.pending_approval).map((a) => a.tipo))],
          resumo: String(pending.summary || '').slice(0, 2000) || undefined
        }
      : null,
    images: images.length ? images : undefined
  };
}

/**
 * @param {{ runTurn?: Function }} [deps] — injetável pra teste; padrão = core.runJarvisTurn
 */
function createGateway(deps = {}) {
  const runTurn = deps.runTurn || ((opts) => require('../core').runJarvisTurn(opts));
  const stt = deps.transcribe || transcribe;
  const tts =
    deps.synthesize ||
    ((text) =>
      require('../multimodal/tts').synthesizeSpeech(text, {
        force: true,
        timeoutMs: VOICE_TTS_BUDGET_MS,
        providers: ['fish', 'openai', 'gemini'],
        voice: process.env.JARVIS_DESKTOP_VOICE || 'onyx',
        geminiVoice: process.env.JARVIS_DESKTOP_GEMINI_VOICE || 'Charon'
      }));

  async function authenticate(req) {
    const token = bearer(req);
    if (!token) return null;
    try {
      return await store.authenticateToken(token);
    } catch (e) {
      console.error('[jarvis.device] auth:', e.message);
      return null;
    }
  }

  function onConnection(ws, device) {
    const prev = connections.get(device.id);
    if (prev && prev !== ws) {
      try {
        prev.close(4000, 'nova conexão do mesmo aparelho');
      } catch (_) {
        /* ignore */
      }
    }
    connections.set(device.id, ws);
    ws.jarvisDevice = device;

    let conversaId = device.conversaId;
    let chain = Promise.resolve();
    const hits = [];
    let alive = true;

    const beat = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      try {
        ws.ping();
      } catch (_) {
        /* ignore */
      }
    }, HEARTBEAT_MS);
    ws.on('pong', () => {
      alive = true;
    });

    const isPhone = device.kind === 'phone';
    send(ws, {
      type: 'hello',
      deviceId: device.id,
      name: device.name,
      kind: isPhone ? 'phone' : 'pc',
      ...(isPhone ? { vapidKey: require('./phone-push').vapidPublicKey() } : {})
    });
    console.log(JSON.stringify({ tag: 'jarvis.device', event: 'online', deviceId: device.id, userId: device.userId }));

    ws.on('message', (raw) => {
      alive = true;
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        send(ws, { type: 'error', message: 'JSON inválido' });
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ping') {
        send(ws, { type: 'pong' });
        return;
      }
      if (msg.type === 'tool_result') {
        // Só aceita resposta de comando que ESTE aparelho recebeu
        const w = toolWaits.get(String(msg.id || ''));
        if (!w || w.deviceId !== device.id) return;
        toolWaits.delete(w.id);
        clearTimeout(w.timer);
        let result = msg.result && typeof msg.result === 'object' ? { ...msg.result } : {};
        // Arquivo grande veio por HTTP (/api/jarvis-device/blob) e está no disco: só a referência segue
        if (result.blobId && !result.base64) {
          const blob = require('./blobs').take(result.blobId, { deviceId: device.id });
          if (!blob) {
            w.resolve({
              ok: false,
              erro: 'o arquivo grande não chegou ao servidor (tenta de novo)',
              deviceId: device.id
            });
            return;
          }
          result.blob = blob;
          if (!result.mime) result.mime = blob.mime;
          if (!result.fileName) result.fileName = blob.fileName;
          delete result.blobId;
        }
        w.resolve({
          ok: msg.ok === true,
          result,
          erro: msg.ok === true ? undefined : String(msg.erro || 'falhou no PC').slice(0, 300)
        });
        return;
      }
      if (msg.type === 'notify_ack') {
        // PC diz se falou o aviso (você no PC) ou não (longe/silêncio) → quem chamou decide o WhatsApp
        const w = notifyWaits.get(String(msg.id || ''));
        if (!w || w.deviceId !== device.id) return;
        notifyWaits.delete(w.id);
        clearTimeout(w.timer);
        w.resolve({ delivered: true, spoken: msg.spoken === true, deviceId: device.id });
        // Vai falar: manda a voz do Jarvis (a do WhatsApp); sem ela a tempo, o PC usa a voz local
        if (msg.spoken === true && w.speech && msg.localVoice !== true) {
          tts(w.speech)
            .catch(() => null)
            .then((sp) =>
              send(ws, { type: 'reply_audio', id: w.id, audio: sp && sp.base64 ? { mime: sp.mime, base64: sp.base64 } : null })
            );
        }
        return;
      }
      if (msg.type === 'push_sub') {
        // Celular liga/desliga os avisos (inscrição conferida: só serviço de push oficial)
        if (!isPhone) return;
        const pp = require('./phone-push');
        const sub = msg.sub == null ? null : pp.cleanSubscription(msg.sub);
        if (msg.sub != null && !sub) return send(ws, { type: 'push_state', on: false, erro: 'inscrição inválida' });
        (deps.setPush || store.setDevicePush)(device.id, sub)
          .then(() => send(ws, { type: 'push_state', on: !!sub }))
          .catch(() => send(ws, { type: 'push_state', on: false, erro: 'não consegui salvar' }));
        return;
      }
      if (msg.type === 'brain') {
        // Tamanho do cérebro por área (só contagens; cache de 30 s no memory/brain.js) — não é turno da IA
        const bid = String(msg.id || '').slice(0, 64) || null;
        (deps.brain || require('../memory/brain').cerebroDoUsuario)(device.userId)
          .then((cerebro) => send(ws, { type: 'brain', id: bid, cerebro }))
          .catch(() => send(ws, { type: 'error', id: bid, message: 'não consegui ler o cérebro agora' }));
        return;
      }
      ws.lastActive = Date.now();
      if (msg.type !== 'chat' && msg.type !== 'voice' && msg.type !== 'briefing') {
        send(ws, { type: 'error', id: msg.id, message: `tipo não suportado: ${String(msg.type).slice(0, 30)}` });
        return;
      }
      const id = String(msg.id || '').slice(0, 64) || null;
      const isVoice = msg.type === 'voice';
      const isBriefing = msg.type === 'briefing';
      const text = isVoice ? '' : isBriefing ? '[briefing]' : String(msg.text || '').trim();
      let audio = null;
      if (isVoice && typeof msg.heard === 'string') {
        // Já transcrito no PC (Whisper local na placa de vídeo, 30/09/2026): só o texto, sem nuvem
        const heard = msg.heard.trim();
        if (heard.length > MAX_TEXT) return send(ws, { type: 'error', id, message: 'mensagem longa demais' });
        audio = { heard, weak: msg.weak === true };
      } else if (isVoice) {
        audio = String(msg.audio || '');
        const mime = String(msg.mime || 'audio/wav');
        if (!/^audio\/(wav|x-wav|webm|ogg)$/.test(mime) || !/^[A-Za-z0-9+/=]+$/.test(audio)) {
          return send(ws, { type: 'error', id, message: 'áudio inválido' });
        }
        if ((audio.length * 3) / 4 > MAX_VOICE_BYTES) {
          return send(ws, { type: 'error', id, message: 'áudio longo demais' });
        }
        audio = { base64: audio, mime, weak: msg.weak === true };
      } else {
        if (!text) return send(ws, { type: 'error', id, message: 'mensagem vazia' });
        if (text.length > MAX_TEXT) return send(ws, { type: 'error', id, message: 'mensagem longa demais' });
      }

      const now = Date.now();
      while (hits.length && now - hits[0] > 60000) hits.shift();
      if (hits.length >= RATE_PER_MIN) {
        return send(ws, { type: 'error', id, message: 'muitas mensagens em 1 minuto — espera um pouco' });
      }
      hits.push(now);

      // Um turno por vez por aparelho (mesma regra do WhatsApp)
      chain = chain
        .then(async () => {
          let message = text;
          // Briefing do dia (Fase 5.2): o PC pede, o servidor monta o pedido com os avisos do sistema
          if (isBriefing) message = await (deps.briefingPrompt || briefingPrompt)(device.userId);
          // Tempo de cada etapa da voz (pra achar demora com número, não no chute)
          const t0 = Date.now();
          const timing = {};
          if (audio) {
            const heard = audio.heard != null ? audio.heard : await stt(audio.base64, audio.mime);
            timing.sttMs = Date.now() - t0;
            timing.stt = audio.heard != null ? 'local' : 'nuvem';
            // Ativação fraca ("Jarvis" em português pontua baixo no modelo inglês): só segue se o nome
            // estiver na transcrição. TV/conversa que disparou por engano some sem resposta.
            // Exceção: "sim"/"não"/"aprovar" com HITL pendente neste canal — o STT costuma
            // cortar o "Ei Jarvis" e o orbe ficava mudo (Mateus, 06/10/2026: tinha que abrir a aba).
            if (heard && audio.weak && !mentionsJarvis(heard)) {
              const channel = isPhone ? 'phone' : 'desktop';
              let keepForHitl = false;
              try {
                const {
                  parseApprovalReply,
                  getPendingApproval
                } = require('../permissions/engine');
                if (parseApprovalReply(heard)) {
                  keepForHitl = !!(await getPendingApproval(device.userId, channel));
                }
              } catch (e) {
                /* ignore — cai no ignore fraco */
              }
              if (!keepForHitl) {
                console.log(
                  JSON.stringify({
                    tag: 'jarvis.voice',
                    event: 'weak_ignored',
                    deviceId: device.id,
                    sttMs: timing.sttMs
                  })
                );
                send(ws, { type: 'reply', id, text: '', ignored: true });
                return;
              }
              console.log(
                JSON.stringify({
                  tag: 'jarvis.voice',
                  event: 'weak_kept_hitl',
                  deviceId: device.id,
                  sttMs: timing.sttMs
                })
              );
            }
            if (!heard) {
              send(ws, { type: 'error', id, message: 'Não entendi o áudio. Fala de novo ou digita.' });
              return;
            }
            // Mostra na tela o que foi entendido antes da resposta chegar
            send(ws, { type: 'transcript', id, text: heard });
            message = `[Áudio transcrito]: ${heard}`;
          }
          const tTurn = Date.now();
          const out = await runTurn({
            userId: device.userId,
            message,
            conversaId,
            historico: [],
            channel: isPhone ? 'phone' : 'desktop'
          });
          timing.turnMs = Date.now() - tTurn;
          if (out && out.conversa_id && out.conversa_id !== conversaId) {
            conversaId = out.conversa_id;
            store.setDeviceConversa(device.id, conversaId).catch(() => {});
          }
          // Lâmpada que deu certo não responde (Mateus, 18/11/2026: "só me fala se der erro").
          // Só quando TODAS as ações do turno são home_light e todas deram ok; erro ou pergunta continua falando.
          const acoes = (out && Array.isArray(out.acoes) && out.acoes) || [];
          if (acoes.length && acoes.every((a) => a && a.tipo === 'home_light' && a.ok === true && !a.pending)) {
            send(ws, { type: 'reply', id, text: '', ignored: true, silent: true });
            if (audio) console.log(JSON.stringify({ tag: 'jarvis.voice', event: 'silent_ok', deviceId: device.id, tool: 'home_light' }));
            return;
          }
          const payload = replyPayload(id, out);
          if (isBriefing) payload.briefing = true;
          // Voz entra, voz sai: o texto vai já, a voz do Jarvis logo depois (o aparelho espera por ela)
          // localVoice: o PC fala com a voz dele (Piper, 25/09/2026) — não gera a Charon (2,5–22 s)
          const wantsVoice = !!((audio || isBriefing) && payload.text) && msg.localVoice !== true;
          if (wantsVoice) payload.audioPending = true;
          send(ws, payload);
          timing.textMs = Date.now() - t0;
          const logTiming = (spoke) => {
            if (!audio) return;
            console.log(
              JSON.stringify({
                tag: 'jarvis.voice',
                event: 'timing',
                deviceId: device.id,
                audioKb: audio.base64 ? Math.round((String(audio.base64).length * 0.75) / 1024) : 0,
                ...timing,
                totalMs: Date.now() - t0,
                spoke
              })
            );
          };
          if (!wantsVoice) return logTiming('pc');
          // A voz é gerada fora da fila: a próxima mensagem não espera o áudio desta
          const tTts = Date.now();
          tts(payload.text)
            .catch(() => null)
            .then((speech) => {
              timing.ttsMs = Date.now() - tTts;
              const ok = !!(speech && speech.base64);
              send(ws, { type: 'reply_audio', id, audio: ok ? { mime: speech.mime, base64: speech.base64 } : null });
              logTiming(ok ? 'server' : 'pc');
            });
        })
        .catch((err) => {
          console.error('[jarvis.device] turn:', err.message);
          send(ws, {
            type: 'error',
            id,
            message:
              err.status === 429 ? String(err.message) : 'Tive um problema aqui. Tenta de novo em instantes.'
          });
        });
    });

    ws.on('close', () => {
      clearInterval(beat);
      // Comando pendente pra este PC: responde "caiu" em vez de esperar o timeout
      for (const w of [...toolWaits.values()]) {
        if (w.deviceId !== device.id) continue;
        toolWaits.delete(w.id);
        clearTimeout(w.timer);
        w.resolve({ ok: false, erro: 'o PC desconectou antes de responder' });
      }
      if (connections.get(device.id) === ws) connections.delete(device.id);
      console.log(JSON.stringify({ tag: 'jarvis.device', event: 'offline', deviceId: device.id }));
    });
    ws.on('error', (e) => console.error('[jarvis.device] ws:', e.message));
  }

  return { path: PATH, authenticate, onConnection };
}

/**
 * Manda uma tool pc_* pro PC do usuário e espera o resultado.
 * Vários PCs online → o que conversou por último. Nunca executa em PC de outro usuário.
 * @returns {Promise<{ ok: boolean, result?: object, erro?: string, deviceId?: string }>}
 */
function requestTool(userId, tool, args = {}, { timeoutMs = TOOL_TIMEOUT_MS } = {}) {
  const mine = [...connections.values()].filter(
    (ws) => ws.jarvisDevice && ws.jarvisDevice.userId === String(userId) && ws.readyState === 1 && isPc(ws)
  );
  if (!mine.length) {
    return Promise.resolve({ ok: false, erro: 'nenhum PC com o Jarvis Desktop online agora' });
  }
  mine.sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
  const ws = mine[0];
  const id = `t${Date.now().toString(36)}${(toolSeq++).toString(36)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      toolWaits.delete(id);
      resolve({ ok: false, erro: 'o PC não respondeu a tempo', uncertain: true });
    }, timeoutMs);
    toolWaits.set(id, {
      id,
      deviceId: ws.jarvisDevice.id,
      timer,
      resolve: (r) => resolve({ ...r, deviceId: ws.jarvisDevice.id })
    });
    send(ws, { type: 'tool', id, tool, args });
  });
}

/** Revogou → derruba a conexão na hora. */
function disconnectDevice(deviceId, reason = 'aparelho revogado') {
  const ws = connections.get(deviceId);
  if (!ws) return false;
  try {
    ws.close(4001, reason);
  } catch (_) {
    /* ignore */
  }
  connections.delete(deviceId);
  return true;
}

/**
 * Pedido do briefing do dia (Fase 5.2). Vai pelo turno normal (agenda, tarefas e finanças já
 * entram no contexto) + os avisos de sistema de agora, já em frase de gente.
 */
async function briefingPrompt(userId) {
  let avisos = [];
  try {
    const notes = await require('../events/bus').runProactiveSweep(userId);
    avisos = notes.filter((n) => n && n.level === 'warn').map((n) => n.speech || n.text);
  } catch (_) {
    /* sem avisos */
  }
  const h = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }));
  const saudacao = h < 12 ? 'bom dia' : h < 18 ? 'boa tarde' : 'boa noite';
  return (
    `[Briefing pedido pelo Jarvis Desktop ao ligar o PC] Começa com "${saudacao}" e me dá o briefing de hoje, ` +
    'FALADO, em até 70 palavras e frases curtas, sem listas: compromissos e alarmes de hoje, tarefas importantes pendentes, ' +
    'contas ou DAS vencendo nos próximos 3 dias. ' +
    (avisos.length ? `Inclui estes avisos do sistema: ${avisos.join(' ')} ` : 'Os sistemas estão ok. ') +
    'Não faça nenhuma ação, só conte.'
  );
}

/**
 * Aviso falado no PC (Fase 5.1). Manda pro PC mais recente do usuário e espera ele dizer se falou.
 * spoken=false (você longe do PC, horário de silêncio, avisos desligados) → quem chamou usa o WhatsApp.
 * @returns {Promise<{ delivered: boolean, spoken: boolean, deviceId?: string }>}
 */
function speakToUser(userId, { text, speech = null, kind = 'aviso' } = {}, { waitMs = 6000 } = {}) {
  const mine = [...connections.values()].filter(
    (ws) => ws.jarvisDevice && ws.jarvisDevice.userId === String(userId) && ws.readyState === 1 && isPc(ws)
  );
  if (!mine.length) return Promise.resolve({ delivered: false, spoken: false });
  mine.sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
  const ws = mine[0];
  const id = `n${Date.now().toString(36)}${(notifySeq++).toString(36)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      notifyWaits.delete(id);
      resolve({ delivered: false, spoken: false });
    }, waitMs);
    const fala = String(speech || text || '').slice(0, 600);
    notifyWaits.set(id, { id, deviceId: ws.jarvisDevice.id, timer, resolve, speech: fala });
    // voiceFollows: se o PC for falar, a voz do Jarvis vem depois em reply_audio (mesmo id)
    send(ws, { type: 'notify', id, text: String(text || '').slice(0, 1500), speech: fala, kind, wantAck: true, voiceFollows: true });
  });
}

/** Aviso proativo pros PCs online do usuário (Fase 5 usa). */
function notifyUserDevices(userId, text) {
  let n = 0;
  for (const ws of connections.values()) {
    if (ws.jarvisDevice && ws.jarvisDevice.userId === String(userId)) {
      send(ws, { type: 'notify', text: String(text || '') });
      n += 1;
    }
  }
  return n;
}

function onlineDeviceIds(userId = null) {
  return [...connections.values()]
    .filter((ws) => ws.jarvisDevice && (!userId || ws.jarvisDevice.userId === String(userId)))
    .map((ws) => ws.jarvisDevice.id);
}

module.exports = {
  mentionsJarvis,
  PATH,
  SUBPROTOCOL,
  createGateway,
  replyPayload,
  disconnectDevice,
  notifyUserDevices,
  speakToUser,
  briefingPrompt,
  requestTool,
  onlineDeviceIds
};
