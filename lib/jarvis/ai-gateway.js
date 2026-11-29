/**
 * AI Gateway (Phase 2) — provider selection, fallback entre provedores, usage log.
 * Mantém a mesma API que routes/ia.js esperava de chamarIA.
 *
 * 29/11/2026: Claude na frente, Gemini de reserva. O Gemini estava sem crédito (402) havia semanas e todo
 * pedido esperava ~2,5 s nele antes de cair no Claude. JARVIS_IA_PRIMARIO=gemini volta a ordem antiga.
 * Modelos Claude (medido com o prompt e o histórico reais do "Jarvis, acenda a luz"):
 *  - rápido/normal: Haiku 5.5 em esforço baixo — 3 de 3 com a ação, ~0,6 s. O Haiku 4.5 dava 0 de 2
 *    (dizia "Acendi" sem ação) e o Haiku 5.5 sem raciocínio também (0 de 3).
 *  - forte (forte: true): Sonnet 5.5 em esforço baixo — acerta igual, mas custa ~20x por chamada; só pra
 *    pergunta difícil e pra 2ª tentativa de comando.
 */
const axios = require('axios');

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_MODEL_RAPIDO = String(process.env.JARVIS_MODELO_RAPIDO || 'claude-haiku-5-5').trim();
const ANTHROPIC_MODEL_FORTE = String(process.env.JARVIS_MODELO_FORTE || 'claude-sonnet-5-5').trim();
/** Alias histórico (status /api/ia): o modelo do dia a dia */
const ANTHROPIC_MODEL = ANTHROPIC_MODEL_RAPIDO;
// Haiku/Sonnet/Opus 5.x, Fable e Mythos pensam por padrão (adaptativo) e aceitam "effort"; o Haiku 4.5 não.
const MODELO_PENSA = /^claude-(?:(?:haiku|sonnet|opus)-5|fable|mythos)/;
// O raciocínio conta dentro do max_tokens: folga pra ele não comer a resposta (só teto; cobra o que usar)
const FOLGA_RACIOCINIO = 1024;

// 2.5/2.0 desligados pelo Google (404 "no longer available", 2026-09-23) — mesmo aparecendo
// no ListModels. Rode scripts/check-models.js pra conferir quais respondem de verdade.
const GEMINI_MODELS = [
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest'
];
const GEMINI_MODEL = GEMINI_MODELS[0];
// Voz e PC: reserva em modelos DIFERENTES (24/09/2026: o 3.5-flash-lite engasgou e as 2 cópias dele
// engasgaram juntas; o flash-lite-latest respondia em 0,7 s). Ordem: rápido principal, outro rápido, flash.
const FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash'];

function geminiUrl(model) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
}

/** Ordem de tentativa entre os provedores com chave. Padrão: Claude primeiro, Gemini de reserva. */
function ordemProvedores() {
  const primario = String(process.env.JARVIS_IA_PRIMARIO || 'anthropic').trim().toLowerCase();
  const ordem = primario === 'gemini' ? ['gemini', 'anthropic'] : ['anthropic', 'gemini'];
  return ordem.filter((p) => (p === 'gemini' ? !!process.env.GEMINI_API_KEY : !!process.env.ANTHROPIC_API_KEY));
}

function providerPreferido() {
  return ordemProvedores()[0] || null;
}

/** Alias histórico usado em /api/ia/status */
function providerAtivo() {
  return providerPreferido();
}

function isTimeoutErr(err) {
  const code = err.code || err.cause?.code;
  const msg = String(err.message || '');
  return code === 'ECONNABORTED' || code === 'ETIMEDOUT' || /timeout/i.test(msg);
}

function modeloSaturado(err) {
  if (isTimeoutErr(err)) return true;
  const raw = err.response?.data?.error?.message || err.message || '';
  const status = err.response?.status;
  return (
    status === 404 ||
    status === 429 ||
    status === 503 ||
    /high demand|overloaded|unavailable|resource.?exhausted|no longer available|not found/i.test(
      raw
    )
  );
}

/** Conta sem crédito / chave recusada: não adianta tentar de novo nesse provedor. */
function semCredito(err) {
  const raw = err.response?.data?.error?.message || err.message || '';
  const status = err.response?.status || err.status;
  return status === 402 || status === 401 || status === 403 || /depleted|prepayment|billing|credits?/i.test(raw) || /status code 40[123]\b/.test(raw);
}

/** Vale tentar o outro provedor? Sem crédito, saturado (429/529/503), fora do ar (5xx) ou lento demais. */
function trocaDeProvedor(err) {
  const status = err.response?.status || err.status;
  return semCredito(err) || modeloSaturado(err) || isTimeoutErr(err) || (status >= 500 && status <= 599);
}

// Gemini sem crédito (26/09/2026: 402 "prepayment credits are depleted" derrubou o Jarvis inteiro):
// fica fora 10 min em vez de gastar 2–3 s por pedido batendo no 402
let geminiForaAte = 0;
const GEMINI_FORA_MS = 10 * 60 * 1000;

function mensagemGemini(err) {
  const raw = err.response?.data?.error?.message || err.message || '';
  const status = err.response?.status;
  if (isTimeoutErr(err)) {
    return 'A IA demorou demais pra responder. Tenta de novo — pedidos tipo “muda categoria X pra Y” costumam ir mais rápido agora.';
  }
  const saturado =
    status === 429 ||
    status === 503 ||
    /high demand|overloaded|unavailable|resource.?exhausted/i.test(raw);
  if (saturado) {
    return process.env.ANTHROPIC_API_KEY
      ? 'O Gemini está saturado e o fallback também falhou. Tenta de novo em alguns segundos.'
      : 'O Gemini está saturado agora. Tenta de novo em alguns segundos.';
  }
  return raw || 'Falha ao falar com a IA.';
}

function montarHistorico(historico, user) {
  const msgs = [];
  if (Array.isArray(historico)) {
    for (const m of historico.slice(-10)) {
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      const content = String(m.content || '').trim();
      if (!content) continue;
      msgs.push({ role, content: content.slice(0, 4000) });
    }
  }
  msgs.push({ role: 'user', content: String(user || '') });
  return msgs;
}

function logUsage(meta) {
  try {
    require('./budget').recordUsage(meta);
  } catch (_) { /* ignore */ }
  console.log(
    JSON.stringify({
      tag: 'jarvis.ai',
      ...meta
    })
  );
}

/**
 * "Pensamento" desligado: 3.5-flash pensa ~200 tokens por padrão até pra pedido simples (+1–2 s).
 * flash-lite não pensa e RECUSA thinkingBudget (400), então não manda nada pra ele.
 */
function thinkingConfigFor(model, off) {
  if (!off || /flash-lite/.test(model)) return null;
  return { thinkingBudget: 0 };
}

async function geminiOnce(model, body, { timeout, signal, thinkingOff = false } = {}) {
  const t0 = Date.now();
  const th = thinkingConfigFor(model, thinkingOff);
  const payload = th ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: th } } : body;
  const resp = await axios.post(geminiUrl(model), payload, {
    // chave no header, não na URL (URL aparece em log de erro/proxy)
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': process.env.GEMINI_API_KEY
    },
    timeout,
    signal
  });
  const texto = (resp.data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  const usage = resp.data?.usageMetadata || null;
  logUsage({
    provider: 'gemini',
    model,
    durationMs: Date.now() - t0,
    promptTokens: usage?.promptTokenCount ?? null,
    candidatesTokens: usage?.candidatesTokenCount ?? null,
    totalTokens: usage?.totalTokenCount ?? null,
    thoughtsTokens: usage?.thoughtsTokenCount ?? null
  });
  return { texto, usage, provider: 'gemini', model };
}

/**
 * @param {{ body, timeout, models?, thinkingOff?: boolean, hedgeMs?: number }} opts
 * hedgeMs > 0: se o 1º modelo não responder nesse tempo, o 2º começa em paralelo (picos de 13–80 s medidos).
 */
async function chamarGemini({ body, timeout, models = GEMINI_MODELS, thinkingOff = false, hedgeMs = 0 }) {
  if (hedgeMs > 0 && models.length > 1) {
    const { hedge } = require('./hedge');
    // 1º estourou o timeout antes da hora do reserva = lentidão geral: não gasta outro Gemini,
    // sobe o erro pro chamarIA ir direto pro Anthropic (mesma regra de sempre)
    let slowErr = null;
    return hedge(
      models.slice(0, 2).map((model, i) => async (signal) => {
        if (i > 0 && slowErr) throw slowErr;
        try {
          return await geminiOnce(model, body, { timeout, signal, thinkingOff });
        } catch (err) {
          if (i === 0 && isTimeoutErr(err)) slowErr = err;
          throw err;
        }
      }),
      {
        delayMs: hedgeMs,
        onHedge: () => console.log(JSON.stringify({ tag: 'jarvis.ai', event: 'hedge', after_ms: hedgeMs, to: models[1] }))
      }
    );
  }
  let ultimo = null;
  for (const model of models) {
    try {
      return await geminiOnce(model, body, { timeout, thinkingOff });
    } catch (err) {
      ultimo = err;
      // Timeout = lentidão geral: tentar o próximo Gemini com o timeout inteiro de novo
      // levava o turno a ~2 min. Sobe pro chamarIA decidir o fallback (Anthropic).
      if (isTimeoutErr(err)) throw err;
      if (modeloSaturado(err)) continue;
      throw err;
    }
  }
  throw ultimo;
}

/** Modelo Claude do pedido: o forte só quando o chamador pede (pergunta difícil / 2ª tentativa). */
function modeloAnthropic(forte) {
  return forte ? ANTHROPIC_MODEL_FORTE : ANTHROPIC_MODEL_RAPIDO;
}

/**
 * Corpo da Messages API. Nos modelos 5.x o raciocínio é adaptativo (ligado por padrão): esforço baixo
 * (pensa pouco e pula em pedido simples) e folga no max_tokens. Desligar o raciocínio piorou: o Haiku 5.5
 * sem ele voltou a dizer "Acendi" sem ação. Nada de temperature/prefill: os 5.x recusam (400).
 */
function corpoAnthropic({ model, system, msgs, maxTokens }) {
  const body = {
    model,
    max_tokens: maxTokens,
    system,
    messages: msgs.map((m) => ({ role: m.role, content: m.content }))
  };
  if (MODELO_PENSA.test(model)) {
    body.max_tokens = maxTokens + FOLGA_RACIOCINIO;
    body.output_config = { effort: String(process.env.JARVIS_IA_ESFORCO || 'low').trim() };
  }
  return body;
}

async function chamarAnthropic({ system, msgs, maxTokens, timeout, forte = false }) {
  const t0 = Date.now();
  const model = modeloAnthropic(forte);
  const resp = await axios.post(ANTHROPIC_URL, corpoAnthropic({ model, system, msgs, maxTokens }), {
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    timeout
  });
  // Resposta pode começar com bloco "thinking" (vazio): o texto é a soma dos blocos "text"
  const blocos = Array.isArray(resp.data?.content) ? resp.data.content : [];
  const texto = blocos
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
    .trim();
  const usage = resp.data?.usage || null;
  const stopReason = resp.data?.stop_reason || null;
  logUsage({
    provider: 'anthropic',
    model,
    durationMs: Date.now() - t0,
    inputTokens: usage?.input_tokens ?? null,
    outputTokens: usage?.output_tokens ?? null,
    ...(stopReason && stopReason !== 'end_turn' ? { stopReason } : {})
  });
  if (stopReason === 'refusal') {
    const err = new Error('A IA recusou responder esse pedido.');
    err.recusa = true;
    err.categoria = resp.data?.stop_details?.category || null;
    throw err;
  }
  return { texto, usage, provider: 'anthropic', model };
}

async function chamarViaGemini({ system, msgs, maxTokens, jsonMode, timeout, fast }) {
  const contents = msgs.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }));
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: {
      temperature: 0.5,
      maxOutputTokens: maxTokens,
      ...(jsonMode ? { responseMimeType: 'application/json' } : {})
    }
  };
  // fast (voz/PC): flash-lite sem "pensamento", com reserva em outro flash-lite. Medido 23/09/2026: lite
  // ~0,7 s (pior 1,2 s), 3.5-flash 3–10 s no mesmo pedido. Resto: 3.5-flash, com reserva só em pico longo.
  return chamarGemini(
    fast
      ? { body, timeout, models: FAST_MODELS, thinkingOff: true, hedgeMs: 2500 }
      : { body, timeout, hedgeMs: 9000 }
  );
}

/**
 * Chama o provedor principal (Claude, por padrão) e cai no outro se ele estiver sem crédito,
 * saturado, fora do ar ou lento demais.
 * @param {{ fast?: boolean, forte?: boolean }} opts fast = voz/PC (Gemini: flash-lite); forte = Sonnet no Claude
 */
async function chamarIA({
  system,
  user,
  historico,
  maxTokens = 300,
  jsonMode = false,
  timeout = 20000,
  fast = false,
  forte = false
}) {
  const { budgetAllowsCall, getBudgetStatus, ensureHydrated } = require('./budget');
  await ensureHydrated();
  if (!budgetAllowsCall()) {
    const b = getBudgetStatus();
    const err = new Error(
      `Orçamento diário do Jarvis esgotado (${b.calls} calls / ${b.totalTokens} tokens).`
    );
    err.status = 429;
    throw err;
  }

  const ordem = ordemProvedores();
  if (!ordem.length) {
    throw new Error('Nenhuma API key configurada (GEMINI_API_KEY ou ANTHROPIC_API_KEY).');
  }

  const msgs = montarHistorico(historico, user);
  // Gemini sem crédito há pouco: nem tenta (se houver o outro provedor)
  const tentar = ordem.filter((p) => !(p === 'gemini' && ordem.length > 1 && Date.now() < geminiForaAte));

  let ultimoErr = null;
  for (let i = 0; i < tentar.length; i++) {
    const p = tentar[i];
    try {
      return p === 'gemini'
        ? await chamarViaGemini({ system, msgs, maxTokens, jsonMode, timeout, fast })
        : await chamarAnthropic({ system, msgs, maxTokens, timeout, forte });
    } catch (err) {
      ultimoErr = err;
      const falido = semCredito(err);
      if (p === 'gemini' && falido) geminiForaAte = Date.now() + GEMINI_FORA_MS;
      const proximo = tentar[i + 1];
      if (!proximo || !trocaDeProvedor(err)) throw err;
      console.log(
        JSON.stringify({
          tag: 'jarvis.ai',
          event: 'fallback',
          from: p,
          to: proximo,
          reason: falido ? 'sem crédito' : err.message || 'saturated'
        })
      );
      try {
        require('./budget').recordUsage({ event: 'fallback' });
      } catch (_) { /* ignore */ }
    }
  }
  throw ultimoErr || new Error('Nenhum provedor de IA disponível agora.');
}

module.exports = {
  __chamarGemini: (o) => chamarGemini(o), // só pra medição (scripts)
  chamarIA,
  providerAtivo,
  providerPreferido,
  mensagemGemini,
  isTimeoutErr,
  modeloSaturado,
  semCredito,
  ordemProvedores,
  GEMINI_MODEL,
  GEMINI_MODELS,
  ANTHROPIC_MODEL,
  ANTHROPIC_MODEL_RAPIDO,
  ANTHROPIC_MODEL_FORTE,
  geminiUrl
};
