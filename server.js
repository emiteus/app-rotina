require('dotenv').config();
process.env.TZ = process.env.TZ || 'America/Sao_Paulo';
const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const { initDB } = require('./lib/db');
const { router: authRouter, requireAuth } = require('./routes/auth');
const WebSocketServer = require('./lib/websocket');
const schedule = require('node-schedule');

// Jarvis OS — host bridge (fonte: R:\Projetos\Jarvis)
try {
  const { setHost } = require('./lib/jarvis/host');
  setHost({
    name: 'approtina',
    libRoot: path.join(__dirname, 'lib'),
    routesRoot: path.join(__dirname, 'routes'),
    projetosRoot: process.env.PROJETOS_ROOT || path.resolve(__dirname, '..', '..')
  });
} catch (e) {
  console.warn('[jarvis] host bridge skip:', e.message);
}

const app = express();
const PORT = process.env.PORT || 3000;
const httpServer = http.createServer(app);

// Confia no proxy do Railway/etc — necessário pra cookies HTTPS
app.set('trust proxy', 1);

// Inicializa WebSocket
const wsServer = new WebSocketServer(httpServer);

// Middleware
app.use(express.json({ limit: '2mb' }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

// Health check (Railway usa pra saber se o container tá vivo)
app.get('/health', (_req, res) => res.json({ ok: true, ts: Date.now() }));


function sessionSecret() {
  const s = String(process.env.SESSION_SECRET || '');
  if (s.length >= 32) return s;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET ausente ou curto (mínimo 32 caracteres)');
  }
  console.warn('[auth] SESSION_SECRET fraco; só vale fora de production');
  return s || 'dev-only-session-secret-not-for-production';
}

const sessionMiddleware = session({
  name: 'rotina.sid',
  secret: sessionSecret(),
  store: process.env.DATABASE_URL
    ? new pgSession({
        conString: process.env.DATABASE_URL,
        tableName: 'session',
        createTableIfMissing: true
      })
    : undefined,
  resave: false,
  saveUninitialized: false,
  proxy: true,
  cookie: {
    // 'auto' + trust proxy: Secure só em HTTPS (Railway). Evita cookie morto no PWA.
    secure: 'auto',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000 // 30 dias
  }
});
app.use(sessionMiddleware);
// WebSocket identifica o usuário pela MESMA sessão do cookie (não pelo que o cliente diz)
wsServer.setSessionMiddleware(sessionMiddleware);
// Jarvis Desktop: canal /jarvis-device autenticado por token de aparelho
wsServer.addGateway(require('./lib/jarvis/devices/gateway').createGateway());

// Sessão inválida (user apagado/trocado) → força login de novo
app.use(async (req, res, next) => {
  if (!req.path.startsWith('/api/') || req.path.startsWith('/api/auth')) return next();
  const { SKIP_USER_ID } = require('./lib/tenant');
  if (SKIP_USER_ID) return next();
  const uid = req.session?.userId;
  if (!uid) return next();
  try {
    const { get } = require('./lib/db');
    const row = await get(`SELECT id FROM usuarios WHERE id = $1 AND ativo = true`, [uid]);
    if (!row) {
      return req.session.destroy(() => {
        res.status(401).json({ erro: 'Sessao invalida, faca login novamente' });
      });
    }
  } catch (e) { /* ok */ }
  next();
});

// Log de ações (login, dinheiro, WhatsApp, tentativa falha). GET que deu certo não entra.
app.use((req, res, next) => {
  res.on('finish', () => {
    try {
      const audit = require('./lib/audit-log');
      if (!audit.shouldLogHttp(req, res.statusCode)) return;
      audit.recordHttp(req, res.statusCode).catch((e) => console.error('[audit]', e.message));
    } catch (e) {
      console.error('[audit]', e.message);
    }
  });
  next();
});

// Mudou algo pelo app (pagou conta, concluiu tarefa…): o resumo do Jarvis é refeito na próxima fala.
// (O Jarvis agora responde com o resumo em cache de até 10 min pra não esperar ~9 s a cada fala.)
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.path.startsWith('/api/') && req.session?.userId) {
    const uid = req.session.userId;
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      try {
        require('./lib/jarvis/snapshot-cache').invalidateAssistCache(uid);
      } catch (_) { /* sem Jarvis carregado */ }
    });
  }
  next();
});

// Rotas publicas
app.use('/api/auth', authRouter);
// Pareamento do Jarvis Desktop (código de uso único → token do aparelho)
app.use('/api/jarvis-device', require('./routes/jarvis-device'));
// Pedidos do Patrick (grupo do WhatsApp → PC do Mateus), pelo mesmo token de aparelho
app.use('/api/patrick', require('./routes/patrick'));
app.use('/api/yuca', require('./routes/yuca'));
app.use('/api/isa', require('./routes/isa'));

// Rotas privadas (requerem autenticacao)
const tasksRouter = require('./routes/tasks');
const financeiroRouter = require('./routes/financeiro');
const alarmesRouter = require('./routes/alarmes');
const recorrentesRouter = require('./routes/recorrentes');
const eventosRouter = require('./routes/eventos');
const openfinanceRouter = require('./routes/openfinance');
const categoriasRouter = require('./routes/categorias');
const estadoRouter = require('./routes/estado');
const apostasRouter = require('./routes/apostas');
const metasRouter = require('./routes/metas');
const pjRouter = require('./routes/pj');
const relatoriosRouter = require('./routes/relatorios');
const despesasRouter = require('./routes/despesas');
const receitasRouter = require('./routes/receitas');
const pushRouter = require('./routes/push');
const iaRouter = require('./routes/ia');
const rankingRouter = require('./routes/ranking');
const whatsappEvolutionRouter = require('./routes/whatsapp-evolution');
const { garantirRecorrentesHabitosTodos } = require('./lib/habitos');
const { enviarPush: enviarPushCelular } = require('./lib/push');

/**
 * Lembrete do app (DAS, orçamento, gastos, resumo): notificação no celular como sempre e, com o
 * Jarvis Desktop aberto e você no PC, ele também fala (Fase 5.1 MCU). voz:false = só celular.
 */
async function enviarPush(titulo, mensagem, url, { voz = true } = {}) {
  const r = await enviarPushCelular(titulo, mensagem, url);
  if (voz && process.env.JARVIS_VOICE_ALERTS !== '0') {
    (async () => {
      const uid = await jarvisOwnerUserId();
      if (!uid) return;
      const t = String(titulo || '').replace(/[^\p{L}\p{N}\s.,!?$%:-]/gu, '').trim();
      const speech = `${t ? `${t}. ` : ''}${String(mensagem || '')}`.slice(0, 400);
      await require('./lib/jarvis/devices/gateway').speakToUser(uid, { text: speech, speech, kind: 'lembrete' });
    })().catch((e) => console.error('[push] voz no PC:', e.message));
  }
  return r;
}
const { TZ, hojeStr, ymAtual, diaDoMes, diaSemana, ymdDe, dataResetSql, horaAtual, addDias } = require('./lib/datas');
const { persistirHistoricoDia, backfillHistoricoTodos } = require('./lib/historico');

// Passar wsServer para as rotas
tasksRouter.setWsServer(wsServer);
financeiroRouter.setWsServer(wsServer);
alarmesRouter.setWsServer(wsServer);
recorrentesRouter.setWsServer(wsServer);
eventosRouter.setWsServer(wsServer);
openfinanceRouter.setWsServer(wsServer);

// Todas as APIs abaixo exigem login (/api/auth é público pra permitir fazer o próprio login)
app.use('/api/tasks', requireAuth, tasksRouter);
app.use('/api/ranking', requireAuth, rankingRouter);
app.use('/api/financeiro', requireAuth, financeiroRouter);
app.use('/api/despesas', requireAuth, despesasRouter);
app.use('/api/receitas', requireAuth, receitasRouter);
app.use('/api/alarmes', requireAuth, alarmesRouter);
app.use('/api/recorrentes', requireAuth, recorrentesRouter);
app.use('/api/eventos', requireAuth, eventosRouter);
// Webhook Pluggy precisa ser público (sem cookie de sessão)
app.post('/api/openfinance/webhook', openfinanceRouter.handlePluggyWebhook);
app.use('/api/openfinance', requireAuth, openfinanceRouter);
// WhatsApp Evolution — público (whitelist + secret)
app.use('/api/whatsapp', whatsappEvolutionRouter);
app.use('/api/categorias', requireAuth, categoriasRouter);
app.use('/api/estado', requireAuth, estadoRouter);
app.use('/api/apostas', requireAuth, apostasRouter);
app.use('/api/metas', requireAuth, metasRouter);
app.use('/api/pj', requireAuth, pjRouter);
app.use('/api/relatorios', requireAuth, relatoriosRouter);
app.use('/api/push', requireAuth, pushRouter);
app.use('/api/ia', requireAuth, iaRouter);
app.use('/api/audit', requireAuth, require('./routes/audit'));
app.use('/api/patrick-refs', requireAuth, require('./routes/patrick-refs').dono);

// Jarvis no celular (Fase 5.5 MCU): página pública; o acesso é o token do aparelho, guardado nela.
// Tranca a página: só script/estilo daqui, conexão só com este servidor, sem iframe.
// (/jarvis → /jarvis/ o express.static já faz; rota própria aqui dava loop, porque casa com as duas)
app.use('/jarvis/', (req, res, next) => {
  const host = String(req.headers.host || '').replace(/[^a-z0-9.:-]/gi, '');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; " +
      `connect-src 'self' wss://${host}; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
  next();
});

// Painel de refs do Patrick: a página não tem dado nenhum; o que ela mostra vem de /api/patrick-refs, que pede o login
app.use('/refs/', (_req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  next();
});

// Arquivos estaticos (index.html nao requer auth, auth.js vai verificar)
app.use(express.static('public', {
  setHeaders(res, filePath) {
    if (/\.(html|js|css)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  }
}));

// Cria pasta data se nao existir
if (!fs.existsSync('./data')) fs.mkdirSync('./data');

// Inicializa BD
const bancoPronto = initDB().then(async () => {
  try {
    const { ensureDevUser } = require('./lib/tenant');
    await ensureDevUser();
  } catch (err) {
    console.error('[tenant]', err.message);
  }
  try {
    const h = await garantirRecorrentesHabitosTodos();
    if (h.criadas) console.log(`[Habitos] ${h.criadas} recorrente(s) criada(s) (${h.usuarios} user(s))`);
  } catch (err) {
    console.error('[Habitos]', err.message);
  }
  try {
    const bf = await backfillHistoricoTodos(90);
    console.log(`[Historico] backfill ${bf.salvos} dia(s) (${bf.usuarios} user(s))`);
  } catch (err) {
    console.error('[Historico]', err.message);
  }
});

// Refs aprovadas que um reinício deixou no meio do caminho
bancoPronto.then(() => require('./lib/patrick-refs').agendar());

// HTML principal
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public/index.html'));
});

// Wrapper de crons — captura throw e avisa por Telegram (se configurado)
// e por push (sempre disponível), pra você não descobrir falha de madrugada.
function runCron(nome, fn) {
  return async function () {
    try {
      if (CRONS_ENABLED) {
        try {
          const {
            isApprotinaFlagEnabled
          } = require('./lib/jarvis/ops/flags/adapters/approtina');
          if (!(await isApprotinaFlagEnabled('crons'))) {
            console.log(`[cron:${nome}] skip — ops flag crons=false`);
            return;
          }
        } catch {
          /* jarvis sync ainda não no host */
        }
      }
      await fn();
    } catch (err) {
      console.error(`[cron:${nome}] falhou:`, err && err.stack || err);
      const msg = `⚠️ Cron "${nome}" falhou: ${(err && err.message) || err}`;
      try { enviarTelegram(msg); } catch (e) {}
      try { await enviarPush('⚠️ Falha em cron', `${nome}: ${(err && err.message) || err}`.slice(0, 120), '/', { voz: false }); } catch (e) {}
    }
  };
}

// Gate global de crons — set CRONS_ENABLED=false no Railway pra pausar TUDO
// (usado quando o Neon Postgres estoura quota mensal e queries são recusadas)
const CRONS_ENABLED = process.env.CRONS_ENABLED !== 'false';
if (!CRONS_ENABLED) console.log('[cron] CRONS_ENABLED=false — todos os jobs desligados');
if (process.env.SKIP_AUTH === 'true' && process.env.NODE_ENV === 'production') {
  console.warn('[auth] SKIP_AUTH=true ignorado em produção — use login normal');
}
function sched(cron, fn) {
  if (!CRONS_ENABLED) return;
  return schedule.scheduleJob({ tz: TZ, rule: cron }, fn);
}

// Agendador de alarmes (verifica a cada minuto)
sched('*/1 * * * *', runCron('alarmes', async () => {
  const { all } = require('./lib/db');
  const horaAgora = horaAtual();

  const alarmes = await all(`SELECT * FROM alarmes WHERE ativo = true AND hora = $1 AND user_id IS NOT NULL`, [horaAgora]);

  alarmes.forEach(alarme => {
    enviarTelegram(alarme.mensagem);
  });
}));

// Nota: removido o job que arrastava tarefas antigas pra "hoje" (bug).
// Cada tarefa fica na data em que foi criada; não concluídas ficam registradas
// como não concluídas naquele dia — não migram pro próximo.

// Gerar tarefas recorrentes do dia (00:05 e na inicializacao)
async function gerarRecorrentesHoje() {
  try {
    const { gerarRecorrentesDoDia } = require('./lib/recorrentes');
    await garantirRecorrentesHabitosTodos();
    const criadas = (await gerarRecorrentesDoDia()).length;
    if (criadas > 0) console.log(`[Recorrentes] ${criadas} tarefa(s) gerada(s) hoje`);
  } catch (err) {
    console.error('[Recorrentes] Erro:', err.message);
  }
}
sched('5 0 * * *', runCron('recorrentes', gerarRecorrentesHoje));

// Grupos do Patrick: o que chegou com o servidor reiniciando (deploy) é lido depois. recuperar() nunca lança.
const recuperarPatrick = () => require('./lib/patrick-whats').recuperar();
sched('3-59/5 * * * *', runCron('patrick-recuperar', recuperarPatrick));
if (CRONS_ENABLED) setTimeout(recuperarPatrick, 60 * 1000);
if (CRONS_ENABLED) setTimeout(gerarRecorrentesHoje, 3000); // Executa 3s apos servidor iniciar

// Persiste agregados do dia em task_historico (23:55 BRT) + reforço de ontem às 0:10
async function persistirHistoricoCron(dia) {
  const { all } = require('./lib/db');
  const users = await all(`SELECT id FROM usuarios WHERE ativo = true`);
  for (const u of users) {
    const r = await persistirHistoricoDia(dia, u.id);
    if (r.salvo) console.log(`[Historico] ${u.id.slice(0, 8)}… ${r.data}: ${r.concluidas}/${r.total}`);
  }
}
sched('55 23 * * *', runCron('historico-hoje', () => persistirHistoricoCron(hojeStr())));
sched('10 0 * * *', runCron('historico-ontem', () => persistirHistoricoCron(addDias(-1))));

// Sync automático diário do Open Finance (após o auto-refresh do Pluggy ~14h)
async function syncOpenFinanceDiario() {
  try {
    if (!openfinanceRouter.temCredenciais || !openfinanceRouter.temCredenciais()) return;
    const { all } = require('./lib/db');
    const users = await all(`SELECT id FROM usuarios WHERE ativo = true`);
    let totalImportadas = 0;
    for (const u of users) {
      const r = await openfinanceRouter.syncAll(null, { refresh: true }, u.id);
      if (r && r.erro) {
        console.error('[OpenFinance] Erro no sync automático:', u.id.slice(0, 8), r.erro);
        continue;
      }
      if (!r || r.semItems) continue;
      try { await openfinanceRouter.refreshSaldosAll({}, u.id); } catch (e) { /* ok */ }
      totalImportadas += Number(r.importadas) || 0;
    }
    if (totalImportadas > 0) {
      console.log(`[OpenFinance] Sync automático: ${totalImportadas} nova(s) transação(ões)`);
    }
  } catch (e) {
    console.error('[OpenFinance] Erro no sync automático:', e.message);
  }
}

async function refreshSaldosPeriodico() {
  try {
    if (!openfinanceRouter.temCredenciais || !openfinanceRouter.temCredenciais()) return;
    const { all } = require('./lib/db');
    const users = await all(`SELECT id FROM usuarios WHERE ativo = true`);
    let okTotal = 0;
    for (const u of users) {
      const r = await openfinanceRouter.refreshSaldosAll({}, u.id);
      if (r && r.erro) {
        console.error('[OpenFinance] refresh saldos:', u.id.slice(0, 8), r.erro);
        continue;
      }
      if (r && !r.semContas) okTotal += Number(r.ok) || 0;
    }
    if (okTotal > 0) console.log(`[OpenFinance] Saldos atualizados: ${okTotal} ok`);
  } catch (e) {
    console.error('[OpenFinance] refresh saldos:', e.message);
  }
}

// 3x/dia sync completo: 6h, 14h30, 20h
sched('0 6 * * *', runCron('of-sync-6h', syncOpenFinanceDiario));
sched('30 14 * * *', runCron('of-sync-14h30', syncOpenFinanceDiario));
sched('0 20 * * *', runCron('of-sync-20h', syncOpenFinanceDiario));
// Saldos realtime a cada 2h das 7h às 23h
sched('15 7-23/2 * * *', runCron('of-saldos', refreshSaldosPeriodico));

// 9h30 — alerta pra reconectar itens sem sync há > 48h (Meu Pluggy só)
sched('30 9 * * *', runCron('reconectar-alerta', async () => {
  try {
    const { all } = require('./lib/db');
    const stales = await all(`
      SELECT COALESCE(apelido, connector_nome, 'Banco') AS nome, ultima_sync
      FROM openfinance_items
      WHERE status = 'ativo'
        AND next_auto_sync IS NULL
        AND (ultima_sync IS NULL OR ultima_sync < NOW() - INTERVAL '48 hours')
      ORDER BY ultima_sync ASC NULLS FIRST
    `);
    if (!stales.length) return;
    const top = stales[0];
    const horas = top.ultima_sync ? Math.round((Date.now() - new Date(top.ultima_sync).getTime()) / 36e5) : null;
    const dias = horas ? Math.floor(horas / 24) : null;
    const quando = dias ? `${dias} dia(s)` : (horas ? `${horas}h` : 'muito tempo');
    const extra = stales.length > 1 ? ` (+${stales.length - 1})` : '';
    await enviarPush(
      '🔄 Reconectar banco',
      `${top.nome} sem sincronizar há ${quando}${extra} — abre em meu.pluggy.ai`,
      '/#financeiro'
    );
  } catch (e) {
    console.error('[Reconectar] Erro:', e.message);
  }
}));

// Alertas diários de gasto incomum (10h) — só dispara push se tiver alerta relevante
sched('0 10 * * *', runCron('alertas-gasto', async () => {
  try {
    const { all } = require('./lib/db');
    const rows = await all(`
      SELECT TO_CHAR(data, 'YYYY-MM') AS mes, categoria, SUM(valor) AS total
      FROM financeiro
      WHERE tipo = 'saida' AND data >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '4 months'
      GROUP BY mes, categoria
    `);
    const mesAtual = ymAtual();
    const porCat = {};
    rows.forEach(r => {
      if (!porCat[r.categoria]) porCat[r.categoria] = { atual: 0, anteriores: [] };
      if (r.mes === mesAtual) porCat[r.categoria].atual = Number(r.total);
      else porCat[r.categoria].anteriores.push(Number(r.total));
    });
    const alertas = [];
    Object.entries(porCat).forEach(([cat, d]) => {
      if (!d.anteriores.length || d.atual <= 0) return;
      const media = d.anteriores.reduce((s, v) => s + v, 0) / d.anteriores.length;
      if (media > 0 && d.atual > media * 1.5 && (d.atual - media) > 50) {
        alertas.push({ categoria: cat, atual: d.atual, media, diferenca: d.atual - media });
      }
    });
    if (alertas.length) {
      alertas.sort((a, b) => b.diferenca - a.diferenca);
      const top = alertas[0];
      const acima = Math.round((top.atual / top.media - 1) * 100);
      const brl = Number(top.atual).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const extra = alertas.length > 1 ? ` (+${alertas.length - 1} categoria(s))` : '';
      await enviarPush(
        'Gasto acima da média',
        `${top.categoria}: R$ ${brl} — ${acima}% acima da média${extra}`,
        '/#financeiro'
      );
    }
  } catch (e) {
    console.error('[Alertas] Erro:', e.message);
  }
}));

// Orçamento estourado — 21h, checa cada limite do app_estado.orcamentos
sched('0 21 * * *', runCron('orcamento-estourado', async () => {
  try {
    const { get, all } = require('./lib/db');
    const row = await get(`SELECT valor FROM app_estado WHERE chave = 'orcamentos'`);
    if (!row || !row.valor) return;
    let limites;
    try { limites = JSON.parse(row.valor); } catch { return; }
    const cats = Object.keys(limites || {}).filter(k => Number(limites[k]) > 0);
    if (!cats.length) return;
    const ym = ymAtual();
    const gastos = await all(
      `SELECT categoria, COALESCE(SUM(valor),0) AS total
       FROM financeiro
       WHERE tipo = 'saida' AND TO_CHAR(data, 'YYYY-MM') = $1
       GROUP BY categoria`,
      [ym]
    );
    const gastoDe = {};
    gastos.forEach(g => { gastoDe[g.categoria] = Number(g.total); });
    const estouradas = cats
      .filter(c => (gastoDe[c] || 0) > Number(limites[c]))
      .map(c => ({ cat: c, gasto: gastoDe[c] || 0, limite: Number(limites[c]) }));
    if (!estouradas.length) return;
    const top = estouradas.sort((a, b) => (b.gasto - b.limite) - (a.gasto - a.limite))[0];
    const pct = Math.round((top.gasto / top.limite - 1) * 100);
    const brl = top.gasto.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const extra = estouradas.length > 1 ? ` (+${estouradas.length - 1})` : '';
    await enviarPush('💸 Orçamento estourado', `${top.cat}: R$ ${brl} — ${pct}% acima do limite${extra}`, '/#financeiro');
  } catch (e) {
    console.error('[Orçamento] Erro:', e.message);
  }
}));

// Resumo diário 20h — tarefas do dia + saldo movimentado
sched('0 20 * * *', runCron('resumo-diario', async () => {
  try {
    const { get } = require('./lib/db');
    const hoje = hojeStr();
    const tarefas = await get(
      `SELECT COUNT(*)::int AS total,
              SUM(CASE WHEN concluida THEN 1 ELSE 0 END)::int AS concluidas
       FROM tasks WHERE TO_CHAR(data_reset, 'YYYY-MM-DD') = $1`,
      [hoje]
    );
    const mov = await get(
      `SELECT COALESCE(SUM(CASE WHEN tipo='entrada' THEN valor END),0) AS entradas,
              COALESCE(SUM(CASE WHEN tipo='saida'   THEN valor END),0) AS saidas
       FROM financeiro WHERE data = $1`,
      [hoje]
    );
    const t = tarefas || { total: 0, concluidas: 0 };
    const m = mov || { entradas: 0, saidas: 0 };
    const partes = [];
    if (t.total > 0) partes.push(`${t.concluidas}/${t.total} tarefas`);
    if (Number(m.saidas) > 0) partes.push(`gastou R$ ${Number(m.saidas).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    if (Number(m.entradas) > 0) partes.push(`entrou R$ ${Number(m.entradas).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    if (!partes.length) return; // dia vazio, não incomoda
    await enviarPush('📊 Resumo do dia', partes.join(' · '), '/');
  } catch (e) {
    console.error('[Resumo] Erro:', e.message);
  }
}));

// DAS do MEI — se estiver entre dia 17 e 19 e não pago, lembra às 9h
sched('0 9 * * *', runCron('das-reminder', async () => {
  try {
    const dia = diaDoMes();
    if (dia < 17 || dia > 19) return;
    const { get } = require('./lib/db');
    const ym = ymAtual();
    const das = await get(`SELECT pago FROM mei_das WHERE ym = $1`, [ym]);
    if (das && das.pago) return;
    const faltam = 20 - dia;
    const msg = faltam === 0 ? 'DAS vence hoje!' : `DAS vence em ${faltam} dia(s) (dia 20)`;
    await enviarPush('Lembrete DAS', msg, '/#pj');
  } catch (e) {
    console.error('[DAS Reminder] Erro:', e.message);
  }
}));

// JARVIS proativo (Gap #11) — avisos only, nunca executa tools HIGH/CRITICAL
async function jarvisOwnerUserId() {
  const { get } = require('./lib/db');
  const { OWNER_LOGIN } = require('./lib/plano-owner');
  const owner = await get(
    `SELECT id FROM usuarios WHERE lower(login) = $1 AND ativo = true`,
    [OWNER_LOGIN]
  );
  return owner?.id || null;
}

// Railway FAIL/CRASH a cada 15min
sched('*/15 * * * *', runCron('jarvis-railway-watch', async () => {
  const uid = await jarvisOwnerUserId();
  if (!uid) return;
  const { runRailwayWatchNotify } = require('./lib/jarvis/events/bus');
  await runRailwayWatchNotify(uid);
}));

// Ops (Editor fila / Havok / Attracione) a cada 30min
sched('*/30 * * * *', runCron('jarvis-ops-watch', async () => {
  const uid = await jarvisOwnerUserId();
  if (!uid) return;
  const { runOpsWatchNotify } = require('./lib/jarvis/events/bus');
  await runOpsWatchNotify(uid);
}));

// Resumo do Jarvis aquecido enquanto o PC/celular dele está conectado (a fala responde sem esperar ~9 s)
sched('2-59/5 * * * *', runCron('jarvis-warm', async () => {
  const uid = await jarvisOwnerUserId();
  if (!uid) return;
  if (!require('./lib/jarvis/devices/gateway').onlineDeviceIds(uid).length) return;
  await iaRouter.warmAssistSnap(uid);
}));

// VPS/WhatsApp/CineRush no ar? a cada 5min (24/09: VPS suspensa por pagamento e ninguém viu por 13h)
sched('*/5 * * * *', runCron('jarvis-uptime-watch', async () => {
  const uid = await jarvisOwnerUserId();
  if (!uid) return;
  const { runUptimeWatchNotify } = require('./lib/jarvis/events/bus');
  await runUptimeWatchNotify(uid);
}));

// TeusHub: o Railway não roda os crons do vercel.json dele — o Jarvis publica os agendados (1 min)
// e renova os logins das redes (8h). Avisa o que saiu/falhou. Flag "crons" do TeusHub pausa tudo.
sched('* * * * *', runCron('jarvis-socialhub-publish', async () => {
  const uid = await jarvisOwnerUserId();
  if (!uid) return;
  const { runSocialhubPublishNotify } = require('./lib/jarvis/events/bus');
  await runSocialhubPublishNotify(uid);
}));

// Agenda das redes pelo site (Jarvis ops/agenda-redes.js): sobe no PC o que entrou no prazo do agendador da rede
sched('*/5 * * * *', runCron('jarvis-agenda-redes', async () => {
  const uid = await jarvisOwnerUserId();
  if (!uid) return;
  await require('./lib/jarvis/ops/agenda-redes').tick(uid);
}));

sched('0 8 * * *', runCron('jarvis-socialhub-tokens', async () => {
  const uid = await jarvisOwnerUserId();
  if (!uid) return;
  const { runSocialhubDailyNotify } = require('./lib/jarvis/events/bus');
  await runSocialhubDailyNotify(uid);
}));

// Sweep geral a cada 3h (aprovação + missão + ops + railway)
sched('0 */3 * * *', runCron('jarvis-proactive', async () => {
  const uid = await jarvisOwnerUserId();
  if (!uid) return;
  const {
    runProactiveSweep,
    notifyWarnNotes
  } = require('./lib/jarvis/events/bus');
  const notes = await runProactiveSweep(uid);
  await notifyWarnNotes(notes, { source: 'sweep', userId: uid });
}));

// Enviar mensagem Telegram
function enviarTelegram(mensagem) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId || token === 'dummy' || chatId === 'dummy') {
    return;
  }

  const axios = require('axios');
  const url = `https://api.telegram.org/bot${token}/sendMessage`;

  axios.post(url, {
    chat_id: chatId,
    text: mensagem
  }).catch(err => console.error('Erro Telegram:', err.message));
}

// Inicia servidor HTTP + WebSocket
function shutdown(signal) {
  console.log(`[server] ${signal}, fechando`);
  try { require('./lib/server-integrity').stop(); } catch (_) { /* ignore */ }
  try { wsServer.close(); } catch (e) { console.error('[server] ws:', e.message); }
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8000).unref();
}

if (process.env.NODE_ENV !== 'test') {
  require('./lib/audit-log').arm();
  require('./lib/server-integrity').start();
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor rodando em http://0.0.0.0:${PORT}`);
    console.log(`WebSocket disponível em ws://0.0.0.0:${PORT}`);
    console.log(`Timezone ${TZ} · hoje ${hojeStr()} · ${horaAtual()}`);
  });
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { app, httpServer, wsServer, enviarTelegram };
