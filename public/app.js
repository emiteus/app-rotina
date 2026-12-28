// =====================
//  STATE & WEBSOCKET
// =====================
let ws = null;
let wsReconnectAttempts = 0;
const wsMaxReconnectAttempts = 5;
const wsReconnectDelay = 3000;
let wsSessionId = null;

let allTasks = [];
let allTransactions = [];
let allAlarms = [];
let currentTaskFilter = 'todas';
let currentFinFilter = 'todas';
let performanceChart = null;
let currentChartType = 'line';
let _tabAtual = 'dashboard';
let _chartHistorico = [];
let dashPeriodo = { inicio: null, fim: null };
let chartPeriodo = { inicio: null, fim: null };
let _chartFp = null;
let _dashFp = null;
let _chartPresetDias = 30;
let dashValoresVisiveis = true;
let notificacaoPermitida = false;
let modoNoturnoAtivo = false;
let usarFrasesMotivacionais = true;

// =====================
//  ESTADO PERSISTENTE (banco de dados, com fallback local)
// =====================
let _estado = {};
let _estadoCarregado = false;
let _ultimoUserIdCarregado = null;
const LS = window.localStorage; // acesso cru (não sofre a substituição em massa)

async function carregarEstado() {
  try {
    const r = await fetch('/api/estado').then(x => x.json());
    _estado = r.estado || {};
    _estadoCarregado = true;
  } catch (e) {
    _estadoCarregado = false; // sem banco: cai no armazenamento local
  }
}

function resetarEstadoFrontendUsuario() {
  allTransactions = [];
  allTasks = [];
  allAlarms = [];
  _ofSaldos = null;
  _ofStatus = { configurado: false, items: [] };
  _estado = {};
  _estadoCarregado = false;
  Object.keys(painelDados).forEach((k) => { delete painelDados[k]; });
  painelDados.veio = {};
  avisarPaineis();
  try { sessionStorage.clear(); } catch (e) { /* ok */ }
  try {
    const keep = new Set(['app_build', 'rotina_last_login', 'painel', 'painel_visto']);
    for (let i = LS.length - 1; i >= 0; i--) {
      const k = LS.key(i);
      if (k && !keep.has(k)) LS.removeItem(k);
    }
  } catch (e) { /* ok */ }
}

function isPlanoOwnerUser() {
  return String(window.__currentUser?.login || '').toLowerCase() === 'teus';
}

// Substituem localStorage.getItem/setItem: leem do banco (cache) com fallback local
function estadoGet(chave) {
  if (_estadoCarregado && (chave in _estado)) return _estado[chave];
  return LS.getItem(chave);
}

function estadoSet(chave, valor) {
  const s = valor == null ? null : String(valor);
  _estado[chave] = s;
  try { LS.setItem(chave, s); } catch (e) {} // fallback/backup local
  fetch(`/api/estado/${encodeURIComponent(chave)}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ valor: s })
  }).catch(() => {});
}

// Os paineis do Dashboard (js/paineis) leem daqui o que so existe na resposta da API
// "veio" diz o que ja respondeu: true chegou, false falhou, sem valor ainda esta a caminho.
const painelDados = { veio: {} };
function avisarPaineis(novos) {
  if (novos) Object.assign(painelDados, novos);
  document.dispatchEvent(new CustomEvent('painel:dados'));
}
function fonteRespondeu(fonte, ok) {
  if (ok || !painelDados.veio[fonte]) painelDados.veio[fonte] = ok;   // falha depois de ter chegado nao apaga a tela
  if (!ok) avisarPaineis();
}

// =====================
//  HELPER: DATA LOCAL (sem bug de timezone)
// =====================
function hojeLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function ontemLocal() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function amanhaLocal() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function anteontemLocal() {
  const d = new Date();
  d.setDate(d.getDate() - 2);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function diasSemanaLocal() {
  const hoje = new Date();
  hoje.setHours(12, 0, 0, 0);
  const start = new Date(hoje);
  start.setDate(hoje.getDate() - hoje.getDay());
  const dias = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    dias.push(d.toLocaleDateString('en-CA'));
  }
  return dias;
}

function progressoDiaTarefas(dataStr) {
  const tasks = (allTasks || []).filter(t => t.data_reset && String(t.data_reset).split('T')[0] === dataStr);
  if (!tasks.length) return null;
  const done = tasks.filter(t => t.concluida).length;
  return { total: tasks.length, done, pct: Math.min(100, Math.round((done / tasks.length) * 100)) };
}

// Frases motivacionais
const FRASES_MOTIVACIONAIS = {
  manha: [
    'Bom dia! Você vai arrasar hoje! 💪',
    'Café na veia, tarefas na mira! ☕',
    'Acordou? Agora é hora de bombar! 🔥',
    'Segunda a se vencer é aquela ali! 🎯',
    'Dia novo, energia nova! ⚡'
  ],
  fim_tarefa: [
    'Excelente! Uma a menos! ✅',
    'Booom! Você tá arrasando! 🔥',
    'Isso aí! Continua assim! 💯',
    'Tarefa morta! Próxima! 💪',
    'Bom demais! Tá pegando ritmo! 🚀'
  ],
  meta_atingida: [
    'Modo animal! Você é um CAMPEÃO! 🏆',
    'ESSE É MEU CAMPEONATO! 🥇',
    'Você nasceu pra isso! 👑',
    'SENSACIONAL! Você é TOP 1! 🌟',
    'Nem parece que começou o dia! 🎉'
  ],
  pomodoro: [
    'Pomodoro iniciado. Foco máximo! 🎯',
    '25 minutos de pura concentração! 💪',
    'Time to focus, my friend! 🍅',
    'Vamo lá destruir essa tarefa! 🔥',
    'Pomodoro ativado. Modo beast ON! 💯'
  ],
  pausa_pomodoro: [
    'Pausa merecida! Hidrate-se! 💧',
    'Tempo de recuperação! Respira! 🌬️',
    'Você fez jus a esse descanso! 😎',
    'Aproveita a brecha! 🏖️',
    'Pausa estratégica! Volta renovado! ⚡'
  ]
};

function obterFraseMotivacional(tipo = 'manha') {
  if (!usarFrasesMotivacionais) return '';
  const frases = FRASES_MOTIVACIONAIS[tipo] || FRASES_MOTIVACIONAIS.manha;
  return frases[Math.floor(Math.random() * frases.length)];
}
let pomodoroAtivo = false;
let pomodoroTempo = 0;
let pomodoroMaxTempo = 25 * 60; // 25 minutos em segundos
let pomodoroEmPausa = false;
let pomodoroIntervalo = null;
let pomodoroContador = 0;
let orcamentos = {}; // Armazena limite por categoria
let userXP = 0;
let userLevel = 1;

const XP_POR_LEVEL = [0, 100, 250, 450, 700, 1000, 1350, 1750, 2200, 2700, 3250];

// Carregar dados do jogador
function carregarDadosJogador() {
  const salvo = estadoGet('playerData');
  if (salvo) {
    const data = JSON.parse(salvo);
    userXP = data.xp || 0;
    userLevel = data.level || 1;
  }
  carregarOrcamentos();
}

function salvarDadosJogador() {
  estadoSet('playerData', JSON.stringify({ xp: userXP, level: userLevel }));
}

// Ganhar XP
function ganharXP(quantidade) {
  userXP += quantidade;

  // Verificar level up
  while (userLevel < XP_POR_LEVEL.length && userXP >= XP_POR_LEVEL[userLevel]) {
    userLevel++;
    toast(`LEVEL UP! Nível ${userLevel}`, 'success');
  }

  salvarDadosJogador();
  atualizarDisplayXP();
}

function atualizarDisplayXP() {
  const display = document.getElementById('player-xp');
  if (display) {
    const xpAtual = userXP - (XP_POR_LEVEL[userLevel - 1] || 0);
    const xpProximo = (XP_POR_LEVEL[userLevel] || 10000) - (XP_POR_LEVEL[userLevel - 1] || 0);
    const percentual = (xpAtual / xpProximo) * 100;

    display.innerHTML = `
      <div style="display: flex; align-items: center; gap: 12px;">
        <div style="font-size: 20px;">⭐</div>
        <div style="flex: 1;">
          <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 4px;">Nível ${userLevel}</div>
          <div style="height: 6px; background: var(--bg-tertiary); border-radius: 3px; overflow: hidden;">
            <div style="height: 100%; background: var(--accent); width: ${percentual}%;"></div>
          </div>
          <div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">${Math.round(xpAtual)}/${Math.round(xpProximo)} XP</div>
        </div>
      </div>
    `;
  }
}

// Carregar orçamentos do localStorage
function carregarOrcamentos() {
  const salvo = estadoGet('orcamentos');
  if (salvo) {
    orcamentos = JSON.parse(salvo);
  } else {
    // Plano financeiro do Mateus: teto de alimentação = R$800/mês (R$200/semana)
    orcamentos = { alimentacao: 800 };
    estadoSet('orcamentos', JSON.stringify(orcamentos));
  }
}

// Solicitar permissão de notificação ao carregar
if ('Notification' in window && Notification.permission === 'default') {
  Notification.requestPermission().then(perm => {
    notificacaoPermitida = perm === 'granted';
  });
} else if ('Notification' in window) {
  notificacaoPermitida = Notification.permission === 'granted';
}

// =====================
//  ATALHOS DE TECLADO
// =====================
const ATALHOS = {
  'Ctrl+Shift+T': () => abrirQuickAddModal('tarefa'),
  'Ctrl+Shift+M': () => abrirQuickAddModal('transacao'),
  'Ctrl+Shift+E': () => abrirQuickAddModal('evento'),
  'Ctrl+K': () => abrirSearchGlobal(),
  '?': () => abrirAtalhos()
};

document.addEventListener('keydown', (e) => {
  // Não ativa se está digitando em input
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
    return;
  }

  const key = [
    e.ctrlKey && 'Ctrl',
    e.shiftKey && 'Shift',
    e.altKey && 'Alt',
    e.key.length === 1 ? e.key.toUpperCase() : e.key
  ].filter(Boolean).join('+');

  if (ATALHOS[key]) {
    e.preventDefault();
    ATALHOS[key]();
  }
});

function abrirAtalhos() {
  const modal = document.createElement('div');
  modal.id = 'shortcuts-modal';
  modal.innerHTML = `
    <div id="shortcuts-overlay" class="custom-modal" onclick="fecharAtalhos(event)">
      <div class="shortcuts-content">
        <div class="modal-header">
          <h2>⌨️ Atalhos de Teclado</h2>
          <button class="modal-close" onclick="fecharAtalhos()">✕</button>
        </div>
        <div class="shortcuts-grid">
          <div class="shortcut-item">
            <div class="shortcut-key">Ctrl + Shift + T</div>
            <div class="shortcut-label">Nova Tarefa</div>
          </div>
          <div class="shortcut-item">
            <div class="shortcut-key">Ctrl + Shift + M</div>
            <div class="shortcut-label">Nova Transação</div>
          </div>
          <div class="shortcut-item">
            <div class="shortcut-key">Ctrl + Shift + E</div>
            <div class="shortcut-label">Novo Evento</div>
          </div>
          <div class="shortcut-item">
            <div class="shortcut-key">Ctrl + K</div>
            <div class="shortcut-label">Busca Global</div>
          </div>
          <div class="shortcut-item">
            <div class="shortcut-key">Ctrl + Shift + F</div>
            <div class="shortcut-label">Modo Foco</div>
          </div>
          <div class="shortcut-item">
            <div class="shortcut-key">?</div>
            <div class="shortcut-label">Ver Atalhos</div>
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
}

function fecharAtalhos(e) {
  if (e && e.target.id !== 'shortcuts-overlay') return;
  const modal = document.getElementById('shortcuts-modal');
  if (modal) modal.remove();
}

function abrirSearchGlobal() {
  const modal = document.createElement('div');
  modal.id = 'search-modal';
  modal.innerHTML = `
    <div id="search-overlay" class="custom-modal" onclick="fecharSearch(event)">
      <div class="search-content">
        <div class="search-input-wrapper">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="search" id="search-input" placeholder="Buscar tarefa, transação ou evento" autocomplete="off" enterkeyhint="search">
          <button type="button" class="search-fechar" onclick="fecharSearch()">Fechar</button>
        </div>
        <div id="search-results" class="search-results"></div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const input = document.getElementById('search-input');
  input.focus();
  input.addEventListener('input', (e) => realizarBusca(e.target.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') fecharSearch();
  });
}

function realizarBusca(query) {
  if (!query.trim()) {
    document.getElementById('search-results').innerHTML = '';
    return;
  }

  const q = query.trim().toLowerCase();
  const achou = (txt) => String(txt || '').toLowerCase().includes(q);
  const dia = (d) => String(d || '').slice(0, 10).split('-').reverse().slice(0, 2).join('/');
  const resultados = [];

  allTasks.filter((t) => achou(t.titulo)).forEach((t) => resultados.push({
    aba: 'tarefas', titulo: t.titulo, dia: String(t.data_reset || ''),
    desc: ['Tarefa', dia(t.data_reset), t.concluida ? 'concluída' : 'pendente'].filter(Boolean).join(' · ')
  }));
  allTransactions.filter((t) => achou(t.descricao)).forEach((t) => resultados.push({
    aba: 'financeiro', titulo: t.descricao, dia: String(t.data || ''),
    desc: [t.tipo === 'entrada' ? 'Entrada' : 'Saída', dia(t.data), formatBRL(t.valor)].filter(Boolean).join(' · ')
  }));
  (typeof allEventos !== 'undefined' ? allEventos : []).filter((e) => achou(e.titulo)).forEach((e) => resultados.push({
    aba: 'calendario', titulo: e.titulo, dia: String(e.data || ''),
    desc: ['Evento', dia(e.data), e.hora ? String(e.hora).slice(0, 5) : ''].filter(Boolean).join(' · ')
  }));
  resultados.sort((a, b) => b.dia.localeCompare(a.dia));

  document.getElementById('search-results').innerHTML = resultados.slice(0, 40).map((r) => `
    <button type="button" class="search-result-item" onclick="trocarAba('${r.aba}'); fecharSearch()">
      <span class="search-result-title">${escapeHtml(r.titulo)}</span>
      <span class="search-result-desc">${escapeHtml(r.desc)}</span>
    </button>
  `).join('') || '<div class="search-result-vazio">Nada encontrado</div>';
}

function fecharSearch(e) {
  if (e && e.target.id !== 'search-overlay') return;
  const modal = document.getElementById('search-modal');
  if (modal) modal.remove();
}

// =====================
//  MODO NOTURNO AUTOMÁTICO
// =====================
function verificarModoNoturno() {
  const agora = new Date();
  const hora = agora.getHours();
  const deveSerNoturno = hora >= 19 || hora < 7; // 19h até 7h
  if (deveSerNoturno && !modoNoturnoAtivo) ativarModoNoturno();
  else if (!deveSerNoturno && modoNoturnoAtivo) desativarModoNoturno();
}

function ativarModoNoturno() {
  modoNoturnoAtivo = true;
  document.body.classList.add('modo-noturno');
  estadoSet('modoNoturno', 'true');
}

function desativarModoNoturno() {
  modoNoturnoAtivo = false;
  document.body.classList.remove('modo-noturno');
  estadoSet('modoNoturno', 'false');
}

// Verificar modo noturno a cada 5 minutos
setInterval(verificarModoNoturno, 5 * 60 * 1000);

// Restaurar modo noturno + carregar player ao carregar
window.addEventListener('load', () => {
  if (estadoGet('modoNoturno') === 'true') ativarModoNoturno();
  verificarModoNoturno();
  carregarDadosJogador();
  atualizarDisplayXP();
});

// =====================
//  POMODORO
// =====================
function iniciarPomodoro() {
  if (pomodoroAtivo) {
    // Pausar
    clearInterval(pomodoroIntervalo);
    pomodoroEmPausa = true;
    pomodoroAtivo = false;
    atualizarVisualizacaoPomodoro();
    toast(obterFraseMotivacional('pausa_pomodoro'), 'info');
    return;
  }

  pomodoroAtivo = true;
  pomodoroEmPausa = false;
  pomodoroTempo = 0;

  toast(obterFraseMotivacional('pomodoro'), 'success');

  pomodoroIntervalo = setInterval(() => {
    pomodoroTempo++;

    if (pomodoroTempo >= pomodoroMaxTempo) {
      clearInterval(pomodoroIntervalo);
      finalizarPomodoro();
      return;
    }

    atualizarVisualizacaoPomodoro();
  }, 1000);

  atualizarVisualizacaoPomodoro();
}

function finalizarPomodoro() {
  pomodoroAtivo = false;
  pomodoroTempo = pomodoroMaxTempo;
  pomodoroContador++;

  atualizarVisualizacaoPomodoro();

  // Celebração
  celebrarPomodoro();

  // Notificação
  enviarNotificacao('Pomodoro Completo!', {
    body: `Parabéns! Você completou ${pomodoroContador} Pomodoro(s) hoje`,
    tag: 'pomodoro-complete'
  });

  // Resetar após 2 segundos
  setTimeout(() => {
    pomodoroTempo = 0;
    atualizarVisualizacaoPomodoro();
  }, 2000);

  // Guardar estatística
  const hoje = hojeLocal();
  estadoSet(`pomodoroHoje_${hoje}`, pomodoroContador);
}

function resetarPomodoro() {
  clearInterval(pomodoroIntervalo);
  pomodoroAtivo = false;
  pomodoroTempo = 0;
  pomodoroEmPausa = false;
  atualizarVisualizacaoPomodoro();
}

function atualizarVisualizacaoPomodoro() {
  const display = document.getElementById('pomodoro-display');
  const btn = document.getElementById('pomodoro-btn');
  const progresso = document.getElementById('pomodoro-progress');

  if (!display || !btn || !progresso) return;

  const minutos = Math.floor((pomodoroMaxTempo - pomodoroTempo) / 60);
  const segundos = (pomodoroMaxTempo - pomodoroTempo) % 60;

  display.textContent = `${String(minutos).padStart(2, '0')}:${String(segundos).padStart(2, '0')}`;

  const percentual = (pomodoroTempo / pomodoroMaxTempo) * 100;
  progresso.style.width = percentual + '%';

  btn.textContent = pomodoroAtivo ? '⏸️ Pausar' : pomodoroEmPausa ? '▶️ Retomar' : '▶️ Iniciar';
}

function abrirPomodoro() {
  const modal = document.createElement('div');
  modal.id = 'pomodoro-modal';
  modal.innerHTML = `
    <div id="pomodoro-overlay" class="custom-modal" onclick="fecharPomodoro(event)">
      <div class="pomodoro-content">
        <div class="modal-header">
          <h2>Pomodoro</h2>
          <button class="modal-close" onclick="fecharPomodoro()">✕</button>
        </div>
        <div class="pomodoro-body">
          <div class="pomodoro-timer">
            <div id="pomodoro-display">25:00</div>
          </div>
          <div class="pomodoro-bar">
            <div id="pomodoro-progress" class="pomodoro-progress-fill"></div>
          </div>
          <div class="pomodoro-stats">
            <span>🍅 Hoje: <strong id="pomodoro-count">0</strong> Pomodoros</span>
          </div>
          <div class="pomodoro-buttons">
            <button id="pomodoro-btn" class="btn-primary" onclick="iniciarPomodoro()" style="flex: 1;">▶️ Iniciar</button>
            <button class="btn-secondary" onclick="resetarPomodoro()">🔄 Resetar</button>
          </div>
          <div class="pomodoro-tip">
            <strong>Dica:</strong> 25 min de trabalho, 5 min de pausa. Após 4 Pomodoros, faça pausa de 15 min.
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  atualizarVisualizacaoPomodoro();

  // Mostrar contador
  const hoje = hojeLocal();
  const chave = 'pomodoroHoje_' + hoje;
  const count = estadoGet(chave) || '0';
  document.getElementById('pomodoro-count').textContent = count;
  pomodoroContador = parseInt(count);
}

function fecharPomodoro(e) {
  if (e && e.target.id !== 'pomodoro-overlay') return;
  const modal = document.getElementById('pomodoro-modal');
  if (modal) modal.remove();
}

// =====================
//  CELEBRAÇÃO (sem confete — feedback discreto)
// =====================
function celebrarTarefa() {
  toast(obterFraseMotivacional('fim_tarefa'), 'success');
}

function celebrarMeta() {
  toast(obterFraseMotivacional('meta_atingida'), 'success');
}

function celebrarPomodoro() {
  toast('Pomodoro completado! ' + obterFraseMotivacional('pausa_pomodoro'), 'success');
}

// =====================
//  RESUMO DIÁRIO/SEMANAL
// =====================
function gerarResumoDiario() {
  const hoje = hojeLocal();
  const tarefasHoje = allTasks.filter(t => {
    if (!t.data_reset) return false;
    return t.data_reset.split('T')[0] === hoje;
  });

  const concluidas = tarefasHoje.filter(t => t.concluida).length;
  const total = tarefasHoje.length;
  const taxa = total > 0 ? Math.round((concluidas / total) * 100) : 0;

  // Gastos hoje
  let gastos = 0;
  allTransactions.forEach(t => {
    if (t.data.substring(0, 10) === hoje && t.tipo === 'saida') {
      gastos += parseFloat(t.valor);
    }
  });

  // Horário de pico
  const horariosCount = {};
  tarefasHoje.filter(t => t.concluida && t.hora).forEach(t => {
    const hora = t.hora.substring(0, 2);
    horariosCount[hora] = (horariosCount[hora] || 0) + 1;
  });
  const melhorHora = Object.keys(horariosCount).length > 0
    ? Object.keys(horariosCount).reduce((a, b) => horariosCount[a] > horariosCount[b] ? a : b)
    : null;

  const resumo = {
    data: hoje,
    concluidas,
    total,
    taxa,
    gastos,
    melhorHora,
    pomodoros: estadoGet(`pomodoroHoje_${hoje}`) || 0
  };

  return resumo;
}

function gerarResumoSemanal() {
  const hoje = new Date();
  const domingo = new Date(hoje);
  domingo.setDate(hoje.getDate() - hoje.getDay());

  const resumosPorDia = {};
  for (let i = 0; i < 7; i++) {
    const data = new Date(domingo);
    data.setDate(data.getDate() + i);
    const y = data.getFullYear(), mo = String(data.getMonth()+1).padStart(2,'0'), dy = String(data.getDate()).padStart(2,'0');
    const dataStr = `${y}-${mo}-${dy}`;

    const tarefasData = allTasks.filter(t => {
      if (!t.data_reset) return false;
      return t.data_reset.split('T')[0] === dataStr;
    });

    const concluidas = tarefasData.filter(t => t.concluida).length;
    const total = tarefasData.length;

    resumosPorDia[dataStr] = {
      dia: data.toLocaleDateString('pt-BR', { weekday: 'short' }).toUpperCase(),
      concluidas,
      total,
      taxa: total > 0 ? Math.round((concluidas / total) * 100) : 0
    };
  }

  return resumosPorDia;
}

function abrirResumoDiario() {
  const resumo = gerarResumoDiario();
  const modal = document.createElement('div');
  modal.id = 'resumo-modal';
  modal.innerHTML = `
    <div id="resumo-overlay" class="custom-modal" onclick="fecharResumo(event)">
      <div class="modal-content" style="max-width: 500px;">
        <div class="modal-header">
          <h2>📊 Resumo do Dia</h2>
          <button class="modal-close" onclick="fecharResumo()">✕</button>
        </div>
        <div class="modal-body">
          <div class="resumo-grid">
            <div class="resumo-card">
              <div style="font-size: 14px; color: var(--text-muted);">Tarefas</div>
              <div style="font-size: 28px; font-weight: 700; color: var(--accent);">${resumo.concluidas}/${resumo.total}</div>
              <div style="font-size: 12px; color: var(--text-secondary);">Taxa: ${resumo.taxa}%</div>
            </div>
            <div class="resumo-card">
              <div style="font-size: 14px; color: var(--text-muted);">Gastos</div>
              <div style="font-size: 28px; font-weight: 700; color: var(--danger);">R$ ${resumo.gastos.toFixed(2)}</div>
              <div style="font-size: 12px; color: var(--text-secondary);">Hoje</div>
            </div>
            <div class="resumo-card">
              <div style="font-size: 14px; color: var(--text-muted);">Pomodoros</div>
              <div style="font-size: 28px; font-weight: 700; color: var(--warning);">🍅 ${resumo.pomodoros}</div>
              <div style="font-size: 12px; color: var(--text-secondary);">Completados</div>
            </div>
            ${resumo.melhorHora ? `
            <div class="resumo-card">
              <div style="font-size: 14px; color: var(--text-muted);">Melhor Hora</div>
              <div style="font-size: 28px; font-weight: 700; color: var(--success);">${resumo.melhorHora}h</div>
              <div style="font-size: 12px; color: var(--text-secondary);">Mais produtivo</div>
            </div>
            ` : ''}
          </div>
          <div style="margin-top: 20px; padding: 16px; background: var(--bg-tertiary); border-radius: 8px; font-size: 13px; color: var(--text-secondary); text-align: center;">
            ${resumo.taxa >= 80 ? '🌟 Excelente dia! Continue assim!' : resumo.taxa >= 60 ? '👍 Bom dia! Você tá indo bem!' : '💪 Amanhã é outro dia! Vamo lá!'}
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
}

function fecharResumo(e) {
  if (e && e.target.id !== 'resumo-overlay') return;
  const modal = document.getElementById('resumo-modal');
  if (modal) modal.remove();
}

// Notificação automática de resumo às 21h
setInterval(() => {
  const agora = new Date();
  const hora = agora.getHours();
  const minuto = agora.getMinutes();

  if (hora === 21 && minuto === 0) {
    const resumo = gerarResumoDiario();
    toast(`📊 Resumo: ${resumo.concluidas}/${resumo.total} tarefas (${resumo.taxa}%)`, 'info');
    setTimeout(() => abrirResumoDiario(), 1000);
  }
}, 60000); // Verifica a cada minuto

// =====================
//  ORÇAMENTO POR CATEGORIA
// =====================
function abrirConfigOrcamentos() {
  const categorias = ['alimentacao', 'transporte', 'saude', 'lazer', 'outro'];
  const labels = {
    'alimentacao': '🍕 Alimentação',
    'transporte': '🚗 Transporte',
    'saude': '💊 Saúde',
    'lazer': '🎮 Lazer',
    'outro': '📌 Outro'
  };

  const modal = document.createElement('div');
  modal.id = 'orcamentos-modal';
  modal.innerHTML = `
    <div id="orcamentos-overlay" class="custom-modal" onclick="fecharConfigOrcamentos(event)">
      <div class="modal-content">
        <div class="modal-header">
          <h2>💳 Configurar Orçamentos</h2>
          <button class="modal-close" onclick="fecharConfigOrcamentos()">✕</button>
        </div>
        <div class="modal-body">
          <div class="orcamentos-list">
            ${categorias.map(cat => `
              <div class="orcamento-item">
                <label>${labels[cat]}</label>
                <input type="number" id="orcamento-${cat}" placeholder="R$ 0,00" value="${orcamentos[cat] || ''}">
              </div>
            `).join('')}
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" onclick="fecharConfigOrcamentos()">Cancelar</button>
          <button class="btn-primary" onclick="salvarOrcamentos()">Salvar</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
}

function salvarOrcamentos() {
  const categorias = ['alimentacao', 'transporte', 'saude', 'lazer', 'outro'];
  const novo = {};

  categorias.forEach(cat => {
    const input = document.getElementById(`orcamento-${cat}`);
    if (input && input.value) {
      novo[cat] = parseFloat(input.value);
    }
  });

  orcamentos = novo;
  estadoSet('orcamentos', JSON.stringify(orcamentos));
  toast('✅ Orçamentos salvos!', 'success');
  fecharConfigOrcamentos();
  atualizarDashboard();
}

function fecharConfigOrcamentos(e) {
  if (e && e.target.id !== 'orcamentos-overlay') return;
  const modal = document.getElementById('orcamentos-modal');
  if (modal) modal.remove();
}

function renderOrcamentosVisual() {
  // Calcular gastos por categoria neste mês
  const hoje = new Date();
  const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;

  const gastos = {};
  allTransactions.forEach(t => {
    const dataMes = t.data.substring(0, 7);
    if (dataMes === mesAtual && t.tipo === 'saida') {
      gastos[t.categoria] = (gastos[t.categoria] || 0) + parseFloat(t.valor);
    }
  });

  const labels = {
    'alimentacao': '🍕 Alimentação',
    'transporte': '🚗 Transporte',
    'saude': '💊 Saúde',
    'lazer': '🎮 Lazer',
    'outro': '📌 Outro'
  };

  const container = document.createElement('div');
  container.className = 'orcamentos-visual';

  let temOrcamento = false;
  Object.entries(orcamentos).forEach(([cat, limite]) => {
    if (!limite) return;
    temOrcamento = true;

    const gasto = gastos[cat] || 0;
    const percentual = (gasto / limite) * 100;
    const cor = percentual >= 100 ? 'var(--danger)' : percentual >= 80 ? 'var(--warning)' : 'var(--success)';

    container.innerHTML += `
      <div class="orcamento-card">
        <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
          <span>${labels[cat]}</span>
          <span style="color: var(--text-muted); font-size: 12px;">R$ ${gasto.toFixed(2)} / R$ ${limite.toFixed(2)}</span>
        </div>
        <div class="orcamento-barra">
          <div class="orcamento-fill" style="width: ${Math.min(percentual, 100)}%; background: ${cor};"></div>
        </div>
        ${percentual >= 80 ? `<div style="color: ${cor}; font-size: 12px; margin-top: 4px;">⚠️ ${Math.round(percentual)}% do limite</div>` : ''}
      </div>
    `;

    // Alertar se passou do limite
    if (gasto > limite) {
      setTimeout(() => {
        toast(`⚠️ Você ultrapassou o orçamento de ${labels[cat].split(' ')[1]}!`, 'error');
      }, 100);
    }
  });

  if (temOrcamento) {
    const painel = document.getElementById('painel-orcamentos');
    if (painel) {
      painel.innerHTML = container.innerHTML;
    }
  }
}

// =====================
//  PLANO FINANCEIRO + ANÁLISE DIÁRIA
// =====================
// Plano real (ago/2026). Renda é PISO — cortes/infoproduto são extra, não entram no comprometido.
const PLANO_FINANCEIRO = {
  rendaPiso: 4500,
  rendaFixa: [
    { nome: 'Laranjeira', valor: 3500, dia: 5 },
    { nome: 'Lucas Tylty', valor: 1000, dia: 10 }
  ],
  despesas: [
    { nome: 'Academia', valor: 85.00, dia: 5 },
    { nome: 'Internet', valor: 75.00, dia: 10 },
    { nome: 'Consórcio', valor: 410.04, dia: 10 },
    { nome: 'TIM', valor: 43.00, dia: null },
    { nome: 'Discord', valor: 24.99, dia: null },
    { nome: 'Twitch', valor: 9.99, dia: null },
    { nome: 'Crunchyroll', valor: 19.90, dia: null },
    { nome: 'Netflix', valor: 20.90, dia: null },
    { nome: 'Spotify', valor: 23.90, dia: null },
    { nome: 'MrPoubel', valor: 53.90, dia: null },
    { nome: 'DAS', valor: 85.00, dia: 20 },
    { nome: 'Railway', valor: 50.00, dia: null },
    { nome: 'Supabase', valor: 180.00, dia: null },
    { nome: 'Cursor', valor: 120.00, dia: null },
    { nome: 'Google Drive', valor: 9.90, dia: null },
    { nome: 'Google Drive adicional', valor: 12.50, dia: null },
    { nome: 'Hetzner', valor: 103.38, dia: null },
    { nome: 'Empréstimo 10k', valor: 1188.65, dia: 24 },
    { nome: 'Empréstimo 1.5k', valor: 585.30, dia: 27 }
  ],
  emprestimos: [
    { nome: 'Empréstimo 10k', valor: 1188.65, dia: 24, total: 12, pagas: 2, chave: 'emp10k' },
    { nome: 'Empréstimo 1.5k', valor: 585.30, dia: 27, total: 3, pagas: 0, chave: 'emp15k' }
  ],
  potes: {
    comida:  { limite: 800, semanal: 200 },
    reserva: { meta: 250 },
    folga:   { limite: 217 }
  }
};
PLANO_FINANCEIRO.emprestimo = PLANO_FINANCEIRO.emprestimos[0];

function _planoComprometidoMensal() {
  return PLANO_FINANCEIRO.despesas.reduce((s, x) => s + x.valor, 0);
}

// ---- Reserva (rastreamento manual via localStorage) ----
function carregarReservaEntries() {
  try { return JSON.parse(estadoGet('reservaEntries') || '[]'); }
  catch (e) { return []; }
}

function reservaTotais() {
  const entries = carregarReservaEntries();
  const total = entries.reduce((s, e) => s + parseFloat(e.valor || 0), 0);
  const agora = new Date();
  const mesAtual = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`;
  const mes = entries
    .filter(e => (e.data || '').substring(0, 7) === mesAtual)
    .reduce((s, e) => s + parseFloat(e.valor || 0), 0);
  return { total, mes };
}

async function abrirAddReserva() {
  const r = await promptModal({
    titulo: 'Guardar na reserva',
    campos: [{ name: 'valor', label: 'Quanto você guardou (R$)', tipo: 'number', placeholder: '0,00' }]
  });
  if (!r) return;
  const valor = parseFloat(String(r.valor).replace(',', '.'));
  if (isNaN(valor) || valor <= 0) { toast('Valor inválido', 'error'); return; }
  const entries = carregarReservaEntries();
  entries.push({ data: hojeLocal(), valor });
  estadoSet('reservaEntries', JSON.stringify(entries));
  toast(`+${formatBRL(valor)} guardado na reserva!`, 'success');
  if (valor >= 30) { try { ganharXP(10); } catch (e) {} }
  renderAnaliseFinanceira();
}

function _inicioSemanaLocal() {
  // Segunda-feira como início da semana
  const d = new Date();
  const dow = d.getDay(); // 0=dom .. 6=sab
  const diff = dow === 0 ? 6 : dow - 1;
  d.setDate(d.getDate() - diff);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function analisarFinancas() {
  const agora = new Date();
  const diaDoMes = agora.getDate();
  const mesAtual = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`;
  const inicioSemana = _inicioSemanaLocal();

  const txMes = allTransactions.filter(t => (t.data || '').substring(0, 7) === mesAtual);
  const entradasMes = txMes.filter(t => t.tipo === 'entrada').reduce((s, t) => s + parseFloat(t.valor), 0);
  const saidasMes = txMes.filter(t => t.tipo === 'saida').reduce((s, t) => s + parseFloat(t.valor), 0);

  // Comida na semana atual
  const gastoComidaSemana = allTransactions
    .filter(t => t.tipo === 'saida' && t.categoria === 'alimentacao' && (t.data || '').substring(0, 10) >= inicioSemana)
    .reduce((s, t) => s + parseFloat(t.valor), 0);
  const tetoSemana = PLANO_FINANCEIRO.potes.comida.semanal;
  const restanteSemana = tetoSemana - gastoComidaSemana;
  const dow = agora.getDay();
  const diasRestantesSemana = dow === 0 ? 1 : (8 - dow); // inclui hoje
  const podePorDia = restanteSemana > 0 ? restanteSemana / diasRestantesSemana : 0;

  // Próximos vencimentos (7 dias)
  const compromissos = PLANO_FINANCEIRO.despesas.filter(c => c.dia);
  const proximos = compromissos
    .filter(c => c.dia >= diaDoMes && c.dia <= diaDoMes + 7)
    .sort((a, b) => a.dia - b.dia);
  const totalProximos = proximos.reduce((s, c) => s + c.valor, 0);

  const comprometido = _planoComprometidoMensal();
  const rendaRef = entradasMes > 0 ? entradasMes : PLANO_FINANCEIRO.rendaPiso;
  const sobraMes = rendaRef - comprometido;
  const excedente = entradasMes - PLANO_FINANCEIRO.rendaPiso;

  // ---- Sugestões ----
  const sugestoes = [];

  // 1. Comida da semana
  if (restanteSemana < 0) {
    sugestoes.push({ tipo: 'alerta', texto: `Estourou o teto de comida da semana em ${formatBRL(Math.abs(restanteSemana))}. Segura o delivery até segunda e cozinha o que já tem em casa.` });
  } else if (gastoComidaSemana >= tetoSemana * 0.8) {
    sugestoes.push({ tipo: 'atencao', texto: `Restam só ${formatBRL(restanteSemana)} de comida nesta semana (≈ ${formatBRL(podePorDia)}/dia). Pé no freio até domingo.` });
  } else {
    sugestoes.push({ tipo: 'ok', texto: `Comida da semana: ${formatBRL(gastoComidaSemana)} de ${formatBRL(tetoSemana)}. Pode usar até ${formatBRL(podePorDia)}/dia até domingo.` });
  }

  // 2. Próximos vencimentos
  if (proximos.length > 0) {
    const lista = proximos.map(c => `${c.nome} (dia ${c.dia} · ${formatBRL(c.valor)})`).join(', ');
    sugestoes.push({ tipo: 'atencao', texto: `Vence nos próximos 7 dias: ${lista}. Separa ${formatBRL(totalProximos)} agora pra não ser pego de surpresa.` });
  }

  // 3. Empréstimos (âncoras)
  for (const e of PLANO_FINANCEIRO.emprestimos) {
    if (e.dia >= diaDoMes && e.dia <= diaDoMes + 7) {
      sugestoes.push({ tipo: 'alerta', texto: `${e.nome} (${formatBRL(e.valor)}) vence dia ${e.dia}. Não usa crédito pra cobrir isso.` });
    }
  }

  // 4. Excedente do mês (regra de ouro)
  if (excedente > 50) {
    const metade = excedente / 2;
    sugestoes.push({ tipo: 'ok', texto: `Entrou ${formatBRL(excedente)} acima do piso este mês. Regra de ouro: ${formatBRL(metade)} pra reserva + ${formatBRL(metade)} pra abater o empréstimo. NÃO incha o padrão de vida.` });
  } else if (entradasMes > 0 && entradasMes < PLANO_FINANCEIRO.rendaPiso) {
    sugestoes.push({ tipo: 'atencao', texto: `Mês magro: entrou ${formatBRL(entradasMes)} (abaixo do piso de ${formatBRL(PLANO_FINANCEIRO.rendaPiso)}). Corta o supérfluo e prioriza boletos + empréstimo.` });
  }

  // 5. Saúde geral do mês (gasto vs sobra prevista)
  const livreDepoisFixos = rendaRef - comprometido; // = sobraMes
  const gastoVariavel = saidasMes; // saídas que o usuário registrou
  if (livreDepoisFixos > 0 && gastoVariavel > livreDepoisFixos) {
    sugestoes.push({ tipo: 'alerta', texto: `Já gastou ${formatBRL(gastoVariavel)} este mês, acima do que sobra depois dos fixos (${formatBRL(livreDepoisFixos)}). É aqui que o cartão entra. Trava os gastos não essenciais.` });
  }

  // 7. Projeção de fim do mês (ritmo de gastos)
  const diasNoMes = new Date(agora.getFullYear(), agora.getMonth() + 1, 0).getDate();
  const ritmoDiario = diaDoMes > 0 ? saidasMes / diaDoMes : 0;
  const gastoProjetado = ritmoDiario * diasNoMes;
  const projecaoSobra = livreDepoisFixos - gastoProjetado;
  if (saidasMes > 0) {
    if (projecaoSobra < 0) {
      sugestoes.push({ tipo: 'alerta', texto: `Projeção: no ritmo atual (${formatBRL(ritmoDiario)}/dia) você fecha o mês ${formatBRL(Math.abs(projecaoSobra))} no vermelho. Corta agora antes de virar dívida no cartão.` });
    } else {
      sugestoes.push({ tipo: 'ok', texto: `Projeção: no ritmo atual você termina o mês com ${formatBRL(projecaoSobra)} de folga. Segue firme.` });
    }
  }

  // 6. Reserva (meta mensal)
  const rsv = reservaTotais();
  const reservaMeta = PLANO_FINANCEIRO.potes.reserva.meta;
  if (rsv.mes >= reservaMeta) {
    sugestoes.push({ tipo: 'ok', texto: `Meta de reserva do mês batida! Guardou ${formatBRL(rsv.mes)} (meta ${formatBRL(reservaMeta)}). Total acumulado: ${formatBRL(rsv.total)}. 🎯` });
  } else if (rsv.mes > 0) {
    sugestoes.push({ tipo: 'atencao', texto: `Reserva do mês: ${formatBRL(rsv.mes)} de ${formatBRL(reservaMeta)}. Faltam ${formatBRL(reservaMeta - rsv.mes)} pra bater a meta. Acumulado: ${formatBRL(rsv.total)}.` });
  } else {
    sugestoes.push({ tipo: 'atencao', texto: `Você ainda não guardou nada na reserva este mês. Meta: ${formatBRL(reservaMeta)}. É ela que te tira da dependência do cartão. Clica em "+ Guardar".` });
  }

  return {
    entradasMes, saidasMes, comprometido, sobraMes, excedente,
    gastoComidaSemana, tetoSemana, restanteSemana, podePorDia,
    proximos, totalProximos, rendaRef, sugestoes,
    reservaMes: rsv.mes, reservaTotal: rsv.total, reservaMeta,
    gastoProjetado, projecaoSobra, ritmoDiario, livreDepoisFixos
  };
}

function renderAnaliseFinanceira() {
  const paineis = ['painel-analise', 'painel-analise-fin']
    .map(id => document.getElementById(id))
    .filter(Boolean);
  if (paineis.length === 0) return;
  if (!isPlanoOwnerUser()) {
    paineis.forEach(p => { p.innerHTML = ''; p.style.display = 'none'; });
    return;
  }
  paineis.forEach(p => { p.style.display = ''; });
  const a = analisarFinancas();

  const corPote = a.restanteSemana < 0 ? 'var(--danger)' : (a.restanteSemana <= a.tetoSemana * 0.2 ? 'var(--warning)' : 'var(--success)');
  const pctComida = Math.min((a.gastoComidaSemana / a.tetoSemana) * 100, 100);
  const pctReserva = Math.min((a.reservaMes / a.reservaMeta) * 100, 100);
  const corReserva = a.reservaMes >= a.reservaMeta ? 'var(--success)' : (a.reservaMes > 0 ? 'var(--text-secondary)' : 'var(--text-muted)');

  const iconeSug = { ok: '✅', atencao: '⚠️', alerta: '🚨' };
  const corSug = { ok: 'var(--success)', atencao: 'var(--warning)', alerta: 'var(--danger)' };

  const sugestoesHtml = a.sugestoes.map(s => `
    <div style="display:flex; gap:10px; align-items:flex-start; padding:10px 12px; background:rgba(255,255,255,0.03); border-left:3px solid ${corSug[s.tipo]}; border-radius:8px; margin-bottom:8px;">
      <span style="font-size:16px; line-height:1.2;">${iconeSug[s.tipo]}</span>
      <span style="font-size:13px; line-height:1.45;">${s.texto}</span>
    </div>
  `).join('');

  const html = `
    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:20px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
        <h2 style="margin:0; font-size:16px;">Análise Financeira do Dia</h2>
        <span style="font-size:11px; color:var(--text-muted);">${new Date().toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'long' })}</span>
      </div>

      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:10px; margin-bottom:16px;">
        <div style="background:rgba(255,255,255,0.03); border-radius:10px; padding:12px;">
          <div style="font-size:11px; color:var(--text-muted);">Renda do mês</div>
          <div style="font-size:18px; font-weight:700;">${formatBRL(a.rendaRef)}</div>
          <div style="font-size:11px; color:var(--text-muted);">piso ${formatBRL(PLANO_FINANCEIRO.rendaPiso)} (Laranjeira + Tylty)</div>
        </div>
        <div style="background:rgba(255,255,255,0.03); border-radius:10px; padding:12px;">
          <div style="font-size:11px; color:var(--text-muted);">Comprometido (fixos)</div>
          <div style="font-size:18px; font-weight:700; color:var(--warning);">${formatBRL(a.comprometido)}</div>
          <div style="font-size:11px; color:var(--text-muted);">fixos + 2 empréstimos · Meli+ fora</div>
        </div>
        <div style="background:rgba(255,255,255,0.03); border-radius:10px; padding:12px;">
          <div style="font-size:11px; color:var(--text-muted);">Sobra pro mês</div>
          <div style="font-size:18px; font-weight:700; color:${a.sobraMes >= 0 ? 'var(--success)' : 'var(--danger)'};">${formatBRL(a.sobraMes)}</div>
          <div style="font-size:11px; color:var(--text-muted);">comida + reserva + folga</div>
        </div>
      </div>

      <div style="margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:6px;">
          <span>Comida desta semana</span>
          <span style="color:var(--text-muted);">${formatBRL(a.gastoComidaSemana)} / ${formatBRL(a.tetoSemana)}</span>
        </div>
        <div style="height:8px; background:rgba(255,255,255,0.08); border-radius:6px; overflow:hidden;">
          <div style="height:100%; width:${pctComida}%; background:${corPote};"></div>
        </div>
      </div>

      <div style="margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; margin-bottom:6px;">
          <span>Reserva deste mês <span style="color:var(--text-muted);">(acumulado: ${formatBRL(a.reservaTotal)})</span></span>
          <span style="display:flex; align-items:center; gap:8px;">
            <span style="color:var(--text-muted);">${formatBRL(a.reservaMes)} / ${formatBRL(a.reservaMeta)}</span>
            <button onclick="abrirAddReserva()" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:2px 8px; font-size:11px; cursor:pointer;">+ Guardar</button>
          </span>
        </div>
        <div style="height:8px; background:rgba(255,255,255,0.08); border-radius:6px; overflow:hidden;">
          <div style="height:100%; width:${pctReserva}%; background:${corReserva};"></div>
        </div>
      </div>

      <div>${sugestoesHtml}</div>
    </div>
  `;

  paineis.forEach(p => { p.innerHTML = html; });
}

function verificarAnaliseDiaria() {
  if (!isPlanoOwnerUser()) return;
  renderAnaliseFinanceira();
  // Toast 1x por dia com a sugestão mais urgente
  const hoje = hojeLocal();
  if (estadoGet('ultimaAnaliseData') === hoje) return;
  const a = analisarFinancas();
  const prioridade = { alerta: 0, atencao: 1, ok: 2 };
  const top = [...a.sugestoes].sort((x, y) => prioridade[x.tipo] - prioridade[y.tipo])[0];
  if (top) {
    const tipoToast = top.tipo === 'alerta' ? 'error' : (top.tipo === 'atencao' ? 'info' : 'success');
    setTimeout(() => toast(`${top.texto}`, tipoToast), 1200);
  }
  estadoSet('ultimaAnaliseData', hoje);
}

// =====================
//  SUB-ABAS DO FINANCEIRO
// =====================
function trocarSubAbaTarefas(id) {
  const alvo = document.getElementById(id);
  if (!alvo || alvo.classList.contains('tasks-subtab--active')) return;

  document.querySelectorAll('.tasks-subtab').forEach(el => {
    el.style.display = 'none';
    el.classList.remove('tasks-subtab--active', 'fin-subtab-enter', 'fin-subtab-enter-active');
  });

  alvo.style.display = 'block';
  alvo.classList.add('tasks-subtab--active', 'fin-subtab-enter');
  requestAnimationFrame(() => {
    requestAnimationFrame(() => alvo.classList.add('fin-subtab-enter-active'));
  });
  setTimeout(() => alvo.classList.remove('fin-subtab-enter', 'fin-subtab-enter-active'), 340);

  document.querySelectorAll('[data-tasks-tab]').forEach(btn => {
    const ativo = btn.getAttribute('data-tasks-tab') === id;
    btn.classList.toggle('active', ativo);
    if (ativo) {
      btn.classList.remove('fin-subtab-btn-pulse');
      void btn.offsetWidth;
      btn.classList.add('fin-subtab-btn-pulse');
    }
  });
}

function trocarSubAbaFin(id) {
  const atual = document.querySelector('.fin-subtab.fin-subtab--active');
  const alvo = document.getElementById(id);
  if (atual === alvo) return;

  document.querySelectorAll('.fin-subtab').forEach(el => {
    el.style.display = 'none';
    el.classList.remove('fin-subtab--active', 'fin-subtab-enter', 'fin-subtab-enter-active');
  });

  if (alvo) {
    alvo.style.display = 'block';
    alvo.classList.add('fin-subtab--active', 'fin-subtab-enter');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => alvo.classList.add('fin-subtab-enter-active'));
    });
    setTimeout(() => alvo.classList.remove('fin-subtab-enter', 'fin-subtab-enter-active'), 340);
  }

  document.querySelectorAll('.fin-subtab-btn[data-fin-tab]').forEach(btn => {
    const ativo = btn.getAttribute('data-fin-tab') === id;
    btn.classList.toggle('active', ativo);
    if (ativo) {
      btn.classList.remove('fin-subtab-btn-pulse');
      void btn.offsetWidth;
      btn.classList.add('fin-subtab-btn-pulse');
      // no celular as abas nao cabem na tela: traz a escolhida para o meio
      const faixa = btn.parentElement, b = btn.getBoundingClientRect(), f = faixa.getBoundingClientRect();
      faixa.scrollTo({ left: faixa.scrollLeft + b.left - f.left - (f.width - b.width) / 2, behavior: 'smooth' });
    }
  });
  if (id === 'fin-despesas') carregarDespesasMes();
  if (id === 'fin-metas') carregarMetas();
  if (id === 'fin-invest') carregarInvestimentos();
  if (id === 'fin-patrimonio') carregarPatrimonio();
  if (id === 'fin-ganhos') carregarGanhos();
  if (id === 'fin-pj') carregarPJ();
  if (id === 'fin-extrato') carregarExtrato();
  if (id === 'fin-visao') {
    carregarMesesVisao();
    // Saldo de banco primeiro (evita flash da sobra 30d no Em conta)
    carregarBancos().then(() => carregarTransacoes());
  }
}

function _fmtYmLabel(ym) {
  if (!/^\d{4}-\d{2}$/.test(String(ym || ''))) return 'Mês atual';
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
}

// =====================
//  DESPESAS DO MÊS
// =====================
let _despesasYm = null;
let _despesasData = null;

function _ymAgora() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function _shiftYm(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function _labelYm(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
}

function despesasMesAnterior() {
  _despesasYm = _shiftYm(_despesasYm || _ymAgora(), -1);
  carregarDespesasMes();
}

function despesasMesProximo() {
  _despesasYm = _shiftYm(_despesasYm || _ymAgora(), 1);
  carregarDespesasMes();
}

async function atualizarStatusBancoDespesas() {
  const el = document.getElementById('despesas-banco-status');
  if (!el) return;
  try {
    const st = await fetch('/api/openfinance/items-status').then(r => r.json());
    const items = st.items || st || [];
    if (!Array.isArray(items) || items.length === 0) {
      el.textContent = 'Banco: nenhum conectado';
      return;
    }
    const precisa = items.filter(i => i.precisa_reconectar).length;
    const ultimo = items
      .map(i => i.ultima_sync)
      .filter(Boolean)
      .sort()
      .reverse()[0];
    const quando = ultimo
      ? new Date(ultimo).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
      : '—';
    el.textContent = precisa
      ? `Banco: ${items.length} conta(s) · ${precisa} pra reconectar`
      : `Banco: sync ${quando}`;
  } catch (e) {
    el.textContent = 'Banco: —';
  }
}

async function carregarDespesasMes() {
  if (!_despesasYm) _despesasYm = _ymAgora();
  const label = document.getElementById('despesas-mes-label');
  if (label) label.textContent = _labelYm(_despesasYm);
  const painel = document.getElementById('painel-despesas');
  if (painel) painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Carregando...</p>';
  atualizarStatusBancoDespesas();
  try {
    const data = await fetch(`/api/despesas?ym=${encodeURIComponent(_despesasYm)}`).then(r => r.json());
    if (data.erro) throw new Error(data.erro);
    _despesasData = data;
    renderDespesasMes();
  } catch (e) {
    if (painel) painel.innerHTML = `<p style="color:var(--danger);">Erro: ${e.message}</p>`;
  }
}

const LABELS_DESPESA_CAT = {
  contas_fixas: 'Contas fixas',
  assinaturas: 'Assinaturas',
  projetos: 'Projetos',
  faturas: 'Faturas',
  saude: 'Saúde',
  moradia: 'Moradia',
  transporte: 'Transporte',
  alimentacao: 'Alimentação',
  lazer: 'Lazer',
  outros: 'Outros',
  outro: 'Outros'
};

const ORDEM_DESPESA_CAT = [
  'contas_fixas', 'assinaturas', 'projetos', 'faturas', 'saude', 'moradia', 'transporte',
  'alimentacao', 'lazer', 'outros', 'outro'
];

const ORDEM_STATUS_DESPESA = { atrasado: 0, pendente: 1, pago: 2, ignorado: 3 };

function labelDespesaCat(cat) {
  const id = cat || 'outros';
  return LABELS_DESPESA_CAT[id] || id.replace(/_/g, ' ');
}

function renderDespesasMes() {
  const data = _despesasData;
  const painel = document.getElementById('painel-despesas');
  const resumoEl = document.getElementById('despesas-resumo');
  if (!painel || !data) return;

  const r = data.resumo || {};
  if (resumoEl) {
    resumoEl.innerHTML = `
      <div class="despesas-kpi"><span class="label">Esperado</span><span class="valor">${formatBRL(r.esperado || 0)}</span></div>
      <div class="despesas-kpi ok"><span class="label">Pago</span><span class="valor">${formatBRL(r.pago || 0)}</span></div>
      <div class="despesas-kpi pendente"><span class="label">Pendente</span><span class="valor">${formatBRL(r.pendente || 0)}</span></div>
      <div class="despesas-kpi atrasado"><span class="label">Atrasado</span><span class="valor">${formatBRL(r.atrasado || 0)}</span></div>
    `;
  }

  const porCat = {};
  for (const d of data.despesas || []) {
    const cat = d.categoria || 'outros';
    if (!porCat[cat]) porCat[cat] = [];
    porCat[cat].push(d);
  }

  const catsOrdenadas = Object.keys(porCat).sort((a, b) => {
    const ia = ORDEM_DESPESA_CAT.indexOf(a);
    const ib = ORDEM_DESPESA_CAT.indexOf(b);
    const oa = ia === -1 ? 99 : ia;
    const ob = ib === -1 ? 99 : ib;
    if (oa !== ob) return oa - ob;
    return labelDespesaCat(a).localeCompare(labelDespesaCat(b), 'pt-BR');
  });

  let html = '';
  for (const cat of catsOrdenadas) {
    const lista = porCat[cat].slice().sort((a, b) => {
      const sa = ORDEM_STATUS_DESPESA[a.status] ?? 9;
      const sb = ORDEM_STATUS_DESPESA[b.status] ?? 9;
      if (sa !== sb) return sa - sb;
      const da = a.dia_vencimento ?? 99;
      const db = b.dia_vencimento ?? 99;
      if (da !== db) return da - db;
      return String(a.titulo || '').localeCompare(String(b.titulo || ''), 'pt-BR');
    });
    const total = lista.reduce((s, d) => s + (parseFloat(d.valor_esperado) || 0), 0);
    const metaExtra = cat === 'faturas' ? ' · não soma no total' : '';
    html += `<div class="despesas-grupo">
      <h3>
        <span>${escapeHtml(labelDespesaCat(cat))}</span>
        <span class="despesas-grupo-meta">${lista.length} · ${formatBRL(total)}${metaExtra}</span>
      </h3>`;
    html += lista.map(d => {
      const dia = d.dia_vencimento ? `dia ${d.dia_vencimento}` : 'sem vencimento';
      const conf = d.confirmado_por === 'banco' ? ' · banco' : (d.confirmado_por === 'manual' ? ' · manual' : '');
      const pagoInfo = d.pago_em ? ` · pago ${new Date(d.pago_em).toLocaleDateString('pt-BR')}` : '';
      let acoes = '';
      if (d.status === 'ignorado') {
        acoes = `<button type="button" onclick="desvincularDespesa('${d.id}')">Reabrir</button>`;
      }
      return `
        <div class="despesa-item" id="despesa-${d.id}">
          <div class="info">
            <div class="titulo">${escapeHtml(d.titulo)}</div>
            <div class="meta">${dia}${conf}${pagoInfo}</div>
          </div>
          <span class="badge-status ${d.status}">${d.status}</span>
          <div class="valor">${formatBRL(d.valor_esperado)}</div>
          <div class="acoes">${acoes}</div>
        </div>`;
    }).join('');
    html += '</div>';
  }

  if (!html) {
    html = '<p style="color:var(--text-muted); font-size:13px;">Nenhuma despesa neste mês. Clique em + Nova despesa.</p>';
  }
  painel.innerHTML = html;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function abrirModalNovaDespesa() {
  const m = document.getElementById('modal-nova-despesa');
  if (m) m.style.display = 'flex';
}

function fecharModalNovaDespesa() {
  const m = document.getElementById('modal-nova-despesa');
  if (m) m.style.display = 'none';
}

async function criarDespesaManual() {
  const titulo = document.getElementById('despesa-titulo')?.value?.trim();
  const valor = parseFloat(document.getElementById('despesa-valor')?.value);
  const dia = parseInt(document.getElementById('despesa-dia')?.value, 10);
  const categoria = document.getElementById('despesa-categoria')?.value || 'outros';
  if (!titulo || !valor) {
    toast('Informe título e valor', 'error');
    return;
  }
  try {
    const res = await fetch('/api/despesas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ym: _despesasYm || _ymAgora(),
        titulo,
        valor_esperado: valor,
        dia_vencimento: Number.isFinite(dia) ? dia : null,
        categoria
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.erro || 'Erro');
    fecharModalNovaDespesa();
    document.getElementById('despesa-titulo').value = '';
    document.getElementById('despesa-valor').value = '';
    document.getElementById('despesa-dia').value = '';
    toast('Despesa adicionada', 'success');
    await carregarDespesasMes();
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function confirmarDespesa(id) {
  const el = document.getElementById(`despesa-${id}`);
  if (el) el.classList.add('confirmando');
  try {
    let res = await fetch(`/api/despesas/${encodeURIComponent(id)}/confirmar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmado_por: 'manual' })
    });
    // Fallback pra PATCH antigo se o deploy ainda não tiver a rota nova
    if (res.status === 404) {
      res = await fetch(`/api/despesas/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'confirmar', confirmado_por: 'manual' })
      });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.erro || `Erro ao confirmar (${res.status})`);
    if (data.status !== 'pago') throw new Error('Servidor não marcou como pago');
    toast('Pagamento confirmado', 'success');
    if (_despesasData && Array.isArray(_despesasData.despesas)) {
      const i = _despesasData.despesas.findIndex(d => d.id === id);
      if (i >= 0) _despesasData.despesas[i] = { ..._despesasData.despesas[i], ...data, status: 'pago' };
      const r = { esperado: 0, pago: 0, pendente: 0, atrasado: 0, ignorado: 0 };
      for (const d of _despesasData.despesas) {
        const v = Number(d.valor_esperado) || 0;
        if (d.status === 'ignorado') r.ignorado += v;
        else {
          r.esperado += v;
          if (d.status === 'pago') r.pago += v;
          else if (d.status === 'atrasado') r.atrasado += v;
          else r.pendente += v;
        }
      }
      _despesasData.resumo = r;
      renderDespesasMes();
    }
    await carregarDespesasMes();
  } catch (e) {
    toast(e.message || 'Não deu pra confirmar', 'error');
    if (el) el.classList.remove('confirmando');
  }
}

async function desvincularDespesa(id) {
  try {
    let res = await fetch(`/api/despesas/${encodeURIComponent(id)}/desvincular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    if (res.status === 404) {
      res = await fetch(`/api/despesas/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'desvincular' })
      });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.erro || 'Erro');
    toast('Despesa reaberta', 'success');
    await carregarDespesasMes();
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function ignorarDespesa(id) {
  try {
    let res = await fetch(`/api/despesas/${encodeURIComponent(id)}/ignorar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    if (res.status === 404) {
      res = await fetch(`/api/despesas/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'ignorar' })
      });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.erro || 'Erro');
    await carregarDespesasMes();
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function reconciliarDespesas(opts = {}) {
  const ym = _despesasYm || _ymAgora();
  try {
    if (!opts.silencioso) toast('Reconciliando com o extrato...', 'info');
    const res = await fetch(`/api/despesas/reconciliar?ym=${encodeURIComponent(ym)}`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.erro || 'Erro');
    _despesasData = data;
    renderDespesasMes();
    if (!opts.silencioso || data.matched > 0) {
      const viaCartao = (data.detalhes || []).filter(d => d.via === 'cartao').length;
      const extra = viaCartao ? ` (${viaCartao} via fatura)` : '';
      toast(
        data.matched ? `${data.matched} despesa(s) confirmada(s)${extra}` : 'Nenhum match novo',
        data.matched ? 'success' : 'info'
      );
    }
  } catch (e) {
    if (!opts.silencioso) toast(e.message, 'error');
  }
}

// =====================
//  PJ / MEI (dedicado)
// =====================
let _pjData = null;

async function carregarPJ() {
  const painel = document.getElementById('painel-pj');
  if (painel) painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Carregando...</p>';
  try {
    _pjData = await fetch('/api/pj').then(x => x.json());
  } catch (e) { _pjData = null; }
  renderPJ();
}

function renderPJ() {
  const painel = document.getElementById('painel-pj');
  if (!painel) return;
  const d = _pjData;
  if (!d) { painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Erro ao carregar.</p>'; return; }

  const t = d.teto;
  const corTeto = t.pct >= 100 ? 'var(--danger)' : t.pct >= 80 ? 'var(--warning)' : 'var(--success)';
  const projPctTeto = (t.projecaoAno / t.limite) * 100;
  const alertaProjecao = projPctTeto >= 100
    ? `<div style="background:rgba(248,113,113,0.12); border:1px solid rgba(248,113,113,0.3); border-radius:8px; padding:10px 12px; font-size:12px; color:var(--danger); margin-top:8px;">⚠️ Projeção anual (${formatBRL(t.projecaoAno)}) ultrapassa o teto do MEI. Considere segurar o faturamento ou migrar de regime.</div>`
    : projPctTeto >= 80
    ? `<div style="background:rgba(251,191,36,0.12); border:1px solid rgba(251,191,36,0.3); border-radius:8px; padding:10px 12px; font-size:12px; color:var(--warning); margin-top:8px;">Atenção: projeção anual (${formatBRL(t.projecaoAno)}) está próxima do teto MEI (${formatBRL(t.limite)}).</div>`
    : '';

  const das = d.das.proximo;
  const dasHistoricoHtml = d.das.historico.length
    ? d.das.historico.map(h => `
        <div style="display:flex; justify-content:space-between; font-size:12px; padding:5px 0;">
          <span>${_labelYm(h.ym)}${h.data_pagamento ? ' <span style="color:var(--text-muted); font-size:11px;">(' + new Date(`${String(h.data_pagamento).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') + ')</span>' : ''}</span>
          <span style="color:${h.pago ? 'var(--success)' : 'var(--warning)'};">${h.pago ? '✓ pago' : 'pendente'}${h.valor != null ? ' · ' + formatBRL(h.valor) : ''}</span>
        </div>`).join('')
    : '<p style="font-size:11px; color:var(--text-muted);">Sem histórico.</p>';

  painel.innerHTML = `
    <!-- Saldo + mês atual -->
    <div style="display:flex; gap:12px; margin-bottom:16px; flex-wrap:wrap;">
      <div style="flex:1; min-width:180px; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
        <div style="font-size:11px; color:var(--text-muted); margin-bottom:6px;">Caixa PJ</div>
        <div style="font-size:22px; font-weight:700;">${formatBRL(d.saldo.caixa)}</div>
        ${d.saldo.cartao > 0 ? `<div style="font-size:11px; color:var(--warning); margin-top:4px;">Fatura cartão: −${formatBRL(d.saldo.cartao)}</div>` : ''}
      </div>
      <div style="flex:1; min-width:180px; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
        <div style="font-size:11px; color:var(--text-muted); margin-bottom:6px;">Este mês (${_labelYm(d.mes.ym)})</div>
        <div style="display:flex; justify-content:space-between; font-size:12px; padding:2px 0;"><span>Receitas</span><span style="color:var(--success);">+${formatBRL(d.mes.entradas)}</span></div>
        <div style="display:flex; justify-content:space-between; font-size:12px; padding:2px 0;"><span>Despesas</span><span style="color:var(--danger);">−${formatBRL(d.mes.saidas)}</span></div>
        <div style="display:flex; justify-content:space-between; font-size:13px; padding:6px 0 0; margin-top:4px; border-top:1px solid rgba(255,255,255,0.08); font-weight:700;"><span>Líquido</span><span style="color:${d.mes.liquido >= 0 ? 'var(--success)' : 'var(--danger)'};">${formatBRL(d.mes.liquido)}</span></div>
      </div>
    </div>

    <!-- Faturamento do ano vs teto MEI -->
    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:16px;">
      <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom:8px;">
        <h2 style="font-size:15px; margin:0;">Faturamento do ano</h2>
        <span style="font-size:12px; color:var(--text-muted);">Teto MEI: ${formatBRL(t.limite)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:6px;">
        <span style="font-weight:600;">${formatBRL(t.faturamentoAno)}</span>
        <span style="color:${corTeto};">${t.pct.toFixed(1).replace('.', ',')}% do teto</span>
      </div>
      <div style="height:10px; background:rgba(255,255,255,0.08); border-radius:6px; overflow:hidden; margin-bottom:8px;">
        <div style="height:100%; width:${Math.min(t.pct, 100)}%; background:${corTeto};"></div>
      </div>
      <div style="font-size:11px; color:var(--text-muted);">Restante até o teto: <b style="color:var(--text);">${formatBRL(t.restante)}</b> · Projeção do ano (ritmo atual): <b style="color:var(--text);">${formatBRL(t.projecaoAno)}</b></div>
      ${alertaProjecao}
    </div>

    <!-- DAS -->
    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <h2 style="font-size:15px; margin:0;">DAS mensal</h2>
        <span style="font-size:12px; color:var(--text-muted);">Vence dia 20 de cada mês</span>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; padding:10px 12px; background:rgba(255,255,255,0.03); border-radius:8px;">
        <div>
          <div style="font-size:13px;">Próximo: <b>${_labelYm(das.ym)}</b> <span style="color:var(--text-muted); font-size:11px;">(vence ${new Date(`${String(das.venc).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR')})</span></div>
          <div style="font-size:11px; color:${das.pago ? 'var(--success)' : 'var(--warning)'};">${das.pago ? '✓ pago' : 'pendente'}${das.valor ? ' · ' + formatBRL(das.valor) : ''}</div>
        </div>
        <div style="display:flex; gap:6px;">
          ${das.pago
            ? `<button onclick="marcarDas('${das.ym}', false)" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.15); color:var(--text-secondary); border-radius:6px; padding:6px 14px; font-size:12px; cursor:pointer;">Desmarcar</button>`
            : `<button onclick="marcarDas('${das.ym}', true)" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:6px 14px; font-size:12px; cursor:pointer;">Marcar como pago</button>`}
        </div>
      </div>
      <details>
        <summary style="cursor:pointer; font-size:12px; color:var(--text-muted); padding:4px 0;">Histórico (últimos ${d.das.historico.length})</summary>
        <div style="padding-top:6px;">${dasHistoricoHtml}</div>
      </details>
    </div>

    <p style="font-size:11px; color:var(--text-muted);">Categorias PJ: "PJ: Receita de serviço" e "PJ: Despesa dedutível". Use na aba Categorizar pra separar dedutíveis das despesas gerais e facilitar o IRPF.</p>`;
}

async function marcarDas(ym, pago) {
  let valor;
  if (pago) {
    const r = await promptModal({
      titulo: `DAS ${ym}: valor pago`,
      campos: [{ name: 'valor', label: 'Valor pago (R$), opcional', tipo: 'number', placeholder: '0,00' }]
    });
    if (!r) return;
    const v = parseFloat(String(r.valor).replace(',', '.'));
    if (!isNaN(v) && v > 0) valor = v;
  }
  try {
    const res = await fetch('/api/pj/das', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ym, valor, pago })
    });
    if (!res.ok) { await toastErro(res, 'Erro'); return; }
    toast(pago ? 'DAS marcado como pago' : 'DAS desmarcado', 'success');
    carregarPJ();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

// =====================
//  RELATÓRIOS MENSAIS
// =====================
let _relLista = null;
let _relAtual = null;

async function carregarRelatorios() {
  const painel = document.getElementById('painel-relatorios');
  if (painel) painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Carregando...</p>';
  try {
    _relLista = await fetch('/api/relatorios').then(x => x.json());
    const ymAtual = new Date().toISOString().substring(0, 7);
    // Prefere mês atual se houver movimentação; senão pega o mais recente da lista
    const temAtual = (_relLista.meses || []).some(m => m.ym === ymAtual);
    const ym = temAtual ? ymAtual : ((_relLista.meses[0] && _relLista.meses[0].ym) || ymAtual);
    _relAtual = await fetch(`/api/relatorios/${ym}`).then(x => x.json());
  } catch (e) { _relLista = null; _relAtual = null; }
  renderRelatorios();
}

let _relPeriodoAtivo = null; // 'mes:YYYY-MM' | 'range:from|to'

async function selecionarMesRelatorio(ym) {
  try {
    _relAtual = await fetch(`/api/relatorios/${ym}`).then(x => x.json());
    _relPeriodoAtivo = 'mes:' + ym;
    renderRelatorios();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

async function selecionarRangeRelatorio(periodo) {
  const hoje = new Date();
  const fmt = d => d.toISOString().substring(0, 10);
  let from, to = fmt(hoje);
  if (periodo === '7d') { const d = new Date(hoje); d.setDate(d.getDate() - 7); from = fmt(d); }
  else if (periodo === '30d') { const d = new Date(hoje); d.setDate(d.getDate() - 30); from = fmt(d); }
  else if (periodo === '90d') { const d = new Date(hoje); d.setDate(d.getDate() - 90); from = fmt(d); }
  else if (periodo === 'ano') { from = `${hoje.getFullYear()}-01-01`; }
  else return;
  try {
    const res = await fetch(`/api/relatorios/range?from=${from}&to=${to}`);
    if (!res.ok) { await toastErro(res, 'Erro'); return; }
    const j = await res.json();
    // Adapta o shape pra ser compatível com renderRelatorios (que espera ym, ymPrev, anterior)
    _relAtual = { ...j, ym: null, ymPrev: null, anterior: { entradas: 0, saidas: 0, deltaEntradas: 0, deltaSaidas: 0 } };
    _relPeriodoAtivo = 'range:' + periodo;
    renderRelatorios();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

const _rangeLabels = { '7d': '7 dias', '30d': '30 dias', '90d': '90 dias', 'ano': 'Este ano' };

function _labelMes(ym) {
  if (!ym) return '';
  const [a, m] = ym.split('-').map(Number);
  const nomes = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  return `${nomes[m - 1]}/${String(a).slice(2)}`;
}

function renderRelatorios() {
  const painel = document.getElementById('painel-relatorios');
  if (!painel) return;
  const lista = _relLista;
  const r = _relAtual;
  if (!lista || !r) { painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Sem dados suficientes ainda.</p>'; return; }

  // Estilo helper pros chips
  const chipStyle = ativo => `background:${ativo ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.05)'}; border:1px solid ${ativo ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.1)'}; color:${ativo ? 'var(--accent, var(--accent))' : 'var(--text-secondary)'}; border-radius:6px; padding:4px 10px; font-size:11px; cursor:pointer; white-space:nowrap;`;

  // Chips de período custom (7d / 30d / 90d / ano)
  const chipsPeriodo = ['7d','30d','90d','ano'].map(p => {
    const ativo = _relPeriodoAtivo === 'range:' + p;
    return `<button onclick="selecionarRangeRelatorio('${p}')" style="${chipStyle(ativo)}">${_rangeLabels[p]}</button>`;
  }).join('');

  // Seletor de mês
  const seletor = lista.meses.map(m => {
    const ativo = _relPeriodoAtivo === 'mes:' + m.ym || (!_relPeriodoAtivo && m.ym === r.ym);
    return `<button onclick="selecionarMesRelatorio('${m.ym}')" style="${chipStyle(ativo)}">${_labelMes(m.ym)}</button>`;
  }).join('');

  // Delta
  const deltaSai = r.anterior.deltaSaidas;
  const deltaEnt = r.anterior.deltaEntradas;
  const setaSai = deltaSai > 0 ? '↑' : deltaSai < 0 ? '↓' : '·';
  const corSai = deltaSai > 0 ? 'var(--danger)' : deltaSai < 0 ? 'var(--success)' : 'var(--text-muted)';
  const setaEnt = deltaEnt > 0 ? '↑' : deltaEnt < 0 ? '↓' : '·';
  const corEnt = deltaEnt > 0 ? 'var(--success)' : deltaEnt < 0 ? 'var(--danger)' : 'var(--text-muted)';

  // Categorias
  const maxTot = Math.max(1, ...r.categorias.map(c => c.entradas + c.saidas));
  const catsHtml = r.categorias.length
    ? r.categorias.map(c => {
        const totalMov = c.entradas + c.saidas;
        const pct = (totalMov / maxTot) * 100;
        return `
          <div style="margin-bottom:8px;">
            <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px;">
              <span>${escapeHtml(c.label)}</span>
              <span style="color:var(--text-muted); font-size:11px;">${c.entradas > 0 ? '<span style="color:var(--success);">+'+formatBRL(c.entradas)+'</span> ' : ''}${c.saidas > 0 ? '<span style="color:var(--danger);">−'+formatBRL(c.saidas)+'</span>' : ''}</span>
            </div>
            <div style="height:6px; background:rgba(255,255,255,0.06); border-radius:4px; overflow:hidden;">
              <div style="height:100%; width:${pct}%; background:var(--accent, var(--accent)); opacity:0.85;"></div>
            </div>
          </div>`;
      }).join('')
    : '<p style="font-size:12px; color:var(--text-muted);">Sem movimentação neste mês.</p>';

  painel.innerHTML = `
    <div style="margin-bottom:16px;">
      <div style="font-size:12px; color:var(--text-muted); margin-bottom:8px;">Período:</div>
      <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px;">${chipsPeriodo}</div>
      <div style="font-size:12px; color:var(--text-muted); margin-bottom:8px;">Ou selecione um mês:</div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">${seletor}</div>
    </div>

    <!-- Resumo -->
    <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:12px; margin-bottom:16px;">
      <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
        <div style="font-size:11px; color:var(--text-muted); margin-bottom:4px;">Entradas</div>
        <div style="font-size:18px; font-weight:700; color:var(--success);">${formatBRL(r.totais.entradas)}</div>
        ${r.anterior.entradas > 0 ? `<div style="font-size:11px; color:${corEnt}; margin-top:2px;">${setaEnt} ${formatBRL(Math.abs(deltaEnt))} vs mês anterior</div>` : ''}
      </div>
      <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
        <div style="font-size:11px; color:var(--text-muted); margin-bottom:4px;">Saídas</div>
        <div style="font-size:18px; font-weight:700; color:var(--danger);">${formatBRL(r.totais.saidas)}</div>
        ${r.anterior.saidas > 0 ? `<div style="font-size:11px; color:${corSai}; margin-top:2px;">${setaSai} ${formatBRL(Math.abs(deltaSai))} vs mês anterior</div>` : ''}
      </div>
      <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
        <div style="font-size:11px; color:var(--text-muted); margin-bottom:4px;">Saldo</div>
        <div style="font-size:18px; font-weight:700; color:${r.totais.saldo >= 0 ? 'var(--success)' : 'var(--danger)'};">${formatBRL(r.totais.saldo)}</div>
        <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${r.totais.qtd} transação(ões)</div>
      </div>
    </div>

    <!-- PF vs PJ -->
    <div style="display:flex; gap:12px; margin-bottom:16px; flex-wrap:wrap;">
      <div style="flex:1; min-width:180px; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
        <div style="font-size:12px; color:var(--text-muted); font-weight:500; margin-bottom:8px; letter-spacing:0.02em;">Pessoa Física</div>
        <div style="display:flex; justify-content:space-between; font-size:12px; padding:2px 0;"><span style="color:var(--text-muted);">Entradas</span><span style="color:var(--success);">+${formatBRL(r.pf.entradas)}</span></div>
        <div style="display:flex; justify-content:space-between; font-size:12px; padding:2px 0;"><span style="color:var(--text-muted);">Saídas</span><span style="color:var(--danger);">−${formatBRL(r.pf.saidas)}</span></div>
      </div>
      <div style="flex:1; min-width:180px; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
        <div style="font-size:12px; color:var(--text-muted); font-weight:500; margin-bottom:8px; letter-spacing:0.02em;">Pessoa Jurídica · MEI</div>
        <div style="display:flex; justify-content:space-between; font-size:12px; padding:2px 0;"><span style="color:var(--text-muted);">Receitas</span><span style="color:var(--success);">+${formatBRL(r.pj.entradas)}</span></div>
        <div style="display:flex; justify-content:space-between; font-size:12px; padding:2px 0;"><span style="color:var(--text-muted);">Despesas</span><span style="color:var(--danger);">−${formatBRL(r.pj.saidas)}</span></div>
      </div>
    </div>

    <!-- Categorias -->
    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
      <h2 style="font-size:14px; margin:0 0 12px;">Movimentação por categoria</h2>
      ${catsHtml}
    </div>`;
}

// =====================
//  METAS FINANCEIRAS
// =====================
let _metasData = null;

async function carregarMetas() {
  const painel = document.getElementById('painel-metas');
  if (painel) painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Carregando...</p>';
  try {
    _metasData = await fetch('/api/metas').then(x => x.json());
  } catch (e) { _metasData = null; }
  renderMetas();
}

function renderMetas() {
  const painel = document.getElementById('painel-metas');
  if (!painel) return;
  const d = _metasData;
  if (!d) { painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Erro ao carregar.</p>'; return; }

  const b = d.base;
  const alerta = d.insuficiente
    ? `<div style="background:rgba(248,113,113,0.12); border:1px solid rgba(248,113,113,0.3); border-radius:8px; padding:10px 12px; font-size:12px; color:var(--danger); margin-bottom:14px;">⚠️ No ritmo atual, você não consegue manter todas as metas com prazo. Considere alongar algum prazo ou reduzir o valor de alguma.</div>`
    : '';

  const painelBase = `
    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:16px;">
      <div style="font-size:12px; color:var(--text-muted); margin-bottom:10px;">Planejamento baseado nos últimos ${b.mesesAmostra} meses</div>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:10px;">
        <div><div style="font-size:11px; color:var(--text-muted);">Renda média</div><div style="font-size:16px; font-weight:600;">${formatBRL(b.rendaMedia)}</div></div>
        <div><div style="font-size:11px; color:var(--text-muted);">Gasto médio</div><div style="font-size:16px; font-weight:600;">${formatBRL(b.gastoMedio)}</div></div>
        <div><div style="font-size:11px; color:var(--text-muted);">Sobra estimada</div><div style="font-size:16px; font-weight:600; color:${b.sobraEstimada > 0 ? 'var(--success)' : 'var(--text-primary)'};">${formatBRL(b.sobraEstimada)}</div></div>
        <div><div style="font-size:11px; color:var(--text-muted);">Já comprometido em metas</div><div style="font-size:16px; font-weight:600;">${formatBRL(d.compromissosMensais)}</div></div>
        <div><div style="font-size:11px; color:var(--text-muted);">Livre pra metas s/ prazo</div><div style="font-size:16px; font-weight:600; color:${d.livre > 0 ? 'var(--success)' : 'var(--danger)'};">${formatBRL(d.livre)}</div></div>
      </div>
    </div>
    ${alerta}`;

  const cards = (d.metas || []).map(m => {
    const pct = m.pct || 0;
    const cor = 'var(--accent, var(--accent))';
    const prazoTxt = m.prazo
      ? `até ${new Date(m.prazo).toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric' })}${m.mesesRest != null ? ` · ${m.mesesRest} mês(es)` : ''}`
      : (m.eta ? `sem prazo · ETA ${m.eta} mês(es)` : 'sem prazo');
    const mensalTxt = m.mensalNecessario != null && !m.concluida
      ? `<span style="color:var(--text-muted); font-size:12px;">Guarde <b style="color:var(--text);">${formatBRL(m.mensalNecessario)}/mês</b></span>`
      : '';
    const statusBadge = m.concluida
      ? '<span style="font-size:10px; background:rgba(52,211,153,0.2); color:var(--success); padding:2px 8px; border-radius:6px;">concluída</span>'
      : '';
    return `
      <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:10px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
          <div style="flex:1;">
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:2px;">
              <span style="font-weight:600; font-size:14px;">${escapeHtml(m.nome)}</span>
              ${statusBadge}
            </div>
            <div style="font-size:11px; color:var(--text-muted);">${prazoTxt}</div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:14px; font-weight:700;">${formatBRL(m.guardado)} <span style="color:var(--text-muted); font-weight:400; font-size:11px;">/ ${formatBRL(Number(m.valor_total))}</span></div>
            ${mensalTxt}
          </div>
        </div>
        <div style="height:6px; background:rgba(255,255,255,0.06); border-radius:4px; overflow:hidden; margin-bottom:10px;">
          <div style="height:100%; width:${pct}%; background:${cor}; opacity:${pct >= 66 ? 0.9 : pct >= 33 ? 0.6 : 0.4};"></div>
        </div>
        <div style="display:flex; gap:6px;">
          <button onclick="depositarMeta(${m.id}, '${escapeHtml(m.nome).replace(/'/g, "\\'")}')" ${m.concluida ? 'disabled' : ''} style="flex:1; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:6px; font-size:11px; cursor:pointer; ${m.concluida ? 'opacity:0.4; cursor:not-allowed;' : ''}">+ Guardar</button>
          <button onclick="editarMeta(${m.id})" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.15); color:var(--text-secondary); border-radius:6px; padding:6px 12px; font-size:11px; cursor:pointer;">Editar</button>
          <button onclick="removerMeta(${m.id}, '${escapeHtml(m.nome).replace(/'/g, "\\'")}')" style="background:transparent; border:1px solid rgba(248,113,113,0.35); color:var(--danger); border-radius:6px; padding:6px 12px; font-size:11px; cursor:pointer;">Remover</button>
        </div>
      </div>`;
  }).join('');

  const listaHtml = d.metas.length
    ? cards
    : '<p style="color:var(--text-muted); font-size:13px; padding:20px 0;">Nenhuma meta ainda. Clique em "+ Nova meta" pra começar.</p>';

  painel.innerHTML = `
    ${painelBase}
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
      <h2 style="font-size:15px; margin:0;">Suas metas</h2>
      <div style="display:flex; gap:6px;">
        <button onclick="novaMetaIA()" title="Descreva em uma frase e a IA cria a meta" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.14); color:var(--accent, var(--accent)); border-radius:6px; padding:6px 12px; font-size:12px; cursor:pointer; display:flex; align-items:center; gap:4px;">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M12 2l1.5 4.5L18 8l-4.5 1.5L12 14l-1.5-4.5L6 8l4.5-1.5z"/></svg>Criar com IA
        </button>
        <button onclick="novaMeta()" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:6px 14px; font-size:12px; cursor:pointer;">+ Nova meta</button>
      </div>
    </div>
    ${listaHtml}`;
}

// IA: análise do dia — botão no dashboard
async function analisarDiaIA() {
  const btn = document.getElementById('btn-analise-ia');
  const box = document.getElementById('analise-ia-box');
  if (!btn || !box) return;
  const btnOld = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = 'Analisando…';
  box.style.display = 'block';
  box.innerHTML = '<span style="color:var(--text-muted);">A IA tá olhando seus dados…</span>';
  try {
    const res = await fetch('/api/ia/analise/diaria', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }
    });
    const d = await res.json();
    if (!res.ok) {
      box.innerHTML = `<span style="color:var(--danger);">${escapeHtml(d.erro || 'Erro na IA')}</span>`;
      return;
    }
    // Formata parágrafos: divide por \n\n
    const paragrafos = String(d.analise || '').split(/\n\n+/).map(p => `<p style="margin:0 0 10px;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
    box.innerHTML = `
      <div style="display:flex; align-items:center; gap:6px; font-size:12px; color:var(--text-muted); margin-bottom:10px;">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" style="color:var(--accent, var(--accent));"><path d="M12 2l1.5 4.5L18 8l-4.5 1.5L12 14l-1.5-4.5L6 8l4.5-1.5z"/></svg>
        Análise gerada pela IA
        <button onclick="document.getElementById('analise-ia-box').style.display='none'" style="margin-left:auto; background:none; border:none; color:var(--text-muted); cursor:pointer; font-size:14px;">✕</button>
      </div>
      ${paragrafos}`;
  } catch (e) {
    box.innerHTML = `<span style="color:var(--danger);">Erro: ${escapeHtml(e.message || 'sem conexão')}</span>`;
  } finally {
    btn.disabled = false;
    btn.innerHTML = btnOld;
  }
}

async function novaMetaIA() {
  const r = await promptModal({
    titulo: 'Descreva sua meta',
    campos: [{
      name: 'texto',
      tipo: 'textarea',
      label: 'Ex: "quero comprar cadeira gamer de R$ 2500 até dezembro", "juntar 10 mil pra viagem"',
      placeholder: 'Digite em linguagem natural...'
    }],
    submitLabel: 'Analisar com IA'
  });
  if (!r) return;
  const texto = (r.texto || '').trim();
  if (!texto) return;

  toast('IA processando...', 'success');
  try {
    const res = await fetch('/api/ia/metas/parse', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texto })
    });
    const d = await res.json();
    if (!res.ok) { toast(d.erro || 'IA falhou', 'error'); return; }

    // Preview + confirmação: user pode editar antes de salvar
    const prazoTxt = d.prazo ? new Date(d.prazo + 'T00:00:00').toLocaleDateString('pt-BR') : '—';
    const confirmar = await promptModal({
      titulo: '✦ IA extraiu:',
      campos: [
        { name: 'nome', label: 'Nome', valor: d.nome },
        { name: 'valor', label: 'Valor total (R$)', tipo: 'number', valor: d.valor_total != null ? Number(d.valor_total).toFixed(2) : '', placeholder: 'defina o valor' },
        { name: 'prazo', label: `Prazo (IA sugeriu: ${prazoTxt})`, tipo: 'date', valor: d.prazo || '' }
      ],
      submitLabel: 'Criar meta'
    });
    if (!confirmar) return;

    const nome = (confirmar.nome || '').trim();
    const valor = parseFloat(String(confirmar.valor).replace(',', '.'));
    if (!nome) { toast('Informe o nome', 'error'); return; }
    if (isNaN(valor) || valor <= 0) { toast('Valor inválido', 'error'); return; }
    const body = { nome, valorTotal: valor, prioridade: d.prioridade };
    if (confirmar.prazo) body.prazo = confirmar.prazo;

    const criaRes = await fetch('/api/metas', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!criaRes.ok) { const e = await criaRes.json(); toast(e.erro || 'Erro', 'error'); return; }
    toast('Meta criada pela IA', 'success');
    carregarMetas();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

async function novaMeta() {
  const r = await promptModal({
    titulo: 'Nova meta',
    campos: [
      { name: 'nome', label: 'O que você quer comprar/atingir', placeholder: 'Ex: Notebook novo' },
      { name: 'valor', label: 'Valor total estimado (R$)', tipo: 'number', placeholder: '0,00' },
      { name: 'prazo', label: 'Prazo desejado (opcional)', tipo: 'date' }
    ]
  });
  if (!r) return;
  const nome = (r.nome || '').trim();
  const valor = parseFloat(String(r.valor).replace(',', '.'));
  if (!nome) { toast('Informe o nome', 'error'); return; }
  if (isNaN(valor) || valor <= 0) { toast('Valor inválido', 'error'); return; }
  const body = { nome, valorTotal: valor };
  if (r.prazo) body.prazo = r.prazo;
  try {
    const res = await fetch('/api/metas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) { const e = await res.json(); toast(e.erro || 'Erro', 'error'); return; }
    toast('Meta criada', 'success');
    carregarMetas();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

async function depositarMeta(id, nome) {
  const r = await promptModal({
    titulo: `Guardar em: ${nome}`,
    campos: [{ name: 'valor', label: 'Quanto você guardou (R$)', tipo: 'number', placeholder: '0,00' }]
  });
  if (!r) return;
  const valor = parseFloat(String(r.valor).replace(',', '.'));
  if (isNaN(valor) || valor <= 0) { toast('Valor inválido', 'error'); return; }
  try {
    const res = await fetch(`/api/metas/${id}/depositos`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ valor }) });
    if (!res.ok) { await toastErro(res, 'Erro'); return; }
    toast(`+${formatBRL(valor)} guardado`, 'success');
    try { ganharXP(15); } catch (e) {}
    carregarMetas();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

async function editarMeta(id) {
  const meta = (_metasData.metas || []).find(m => m.id === id);
  if (!meta) return;
  const r = await promptModal({
    titulo: 'Editar meta',
    campos: [
      { name: 'nome', label: 'Nome', valor: meta.nome },
      { name: 'valor', label: 'Valor total (R$)', tipo: 'number', valor: Number(meta.valor_total).toFixed(2) },
      { name: 'prazo', label: 'Prazo (deixe vazio pra sem prazo)', tipo: 'date', valor: meta.prazo ? String(meta.prazo).substring(0,10) : '' }
    ]
  });
  if (!r) return;
  const body = {};
  if (r.nome) body.nome = r.nome.trim();
  const v = parseFloat(String(r.valor).replace(',', '.'));
  if (!isNaN(v) && v > 0) body.valorTotal = v;
  body.prazo = r.prazo || null;
  try {
    const res = await fetch(`/api/metas/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) { await toastErro(res, 'Erro'); return; }
    toast('Meta atualizada', 'success');
    carregarMetas();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

async function removerMeta(id, nome) {
  if (!confirm(`Remover a meta "${nome}"? Todo o histórico de depósitos será apagado.`)) return;
  try {
    await fetch(`/api/metas/${id}`, { method: 'DELETE' });
    toast('Meta removida', 'success');
    carregarMetas();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

// =====================
//  APOSTAS (eu vs amigos)
// =====================
let _apostasData = null;

async function carregarApostas() {
  const painel = document.getElementById('painel-apostas');
  if (painel) painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Carregando...</p>';
  try {
    _apostasData = await fetch('/api/apostas').then(x => x.json());
  } catch (e) { _apostasData = null; }
  renderApostas();
}

function renderApostas() {
  const painel = document.getElementById('painel-apostas');
  if (!painel) return;
  const d = _apostasData;
  if (!d) { painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Erro ao carregar.</p>'; return; }

  // Resumo
  const resumo = `
    <div style="display:flex; gap:12px; margin-bottom:24px; flex-wrap:wrap;">
      <div style="flex:1; min-width:180px; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
        <div style="font-size:12px; color:var(--text-muted); margin-bottom:8px;">Minhas apostas</div>
        <div style="display:flex; justify-content:space-between; font-size:12px; padding:2px 0;"><span>Apostado</span><span style="color:var(--danger);">−${formatBRL(d.minhas.apostado)}</span></div>
        <div style="display:flex; justify-content:space-between; font-size:12px; padding:2px 0;"><span>Ganho</span><span style="color:var(--success);">+${formatBRL(d.minhas.ganho)}</span></div>
        <div style="display:flex; justify-content:space-between; font-size:14px; padding:6px 0 0; margin-top:4px; border-top:1px solid rgba(255,255,255,0.08); font-weight:700;"><span>Líquido</span><span style="color:${d.minhas.liquido >= 0 ? 'var(--success)' : 'var(--danger)'};">${formatBRL(d.minhas.liquido)}</span></div>
      </div>
      <div style="flex:1; min-width:180px; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
        <div style="font-size:12px; color:var(--text-muted); margin-bottom:8px;">A receber de amigos</div>
        <div style="font-size:22px; font-weight:700;">${formatBRL(d.totalReceber)}</div>
        <div style="font-size:11px; color:var(--text-muted); margin-top:4px;">${d.amigos.filter(a => a.status === 'pendente').length} amigo(s) com saldo em aberto</div>
      </div>
    </div>`;

  // Pendentes de classificação (separados por saída/entrada)
  function cardPend(p) {
    const dt = p.data ? new Date(p.data).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '--';
    const s = p.tipo === 'entrada' ? '+' : '−';
    const nome = escapeHtml(limparDescricao(p.descricao).slice(0, 34)) || 'Aposta';
    return `
      <div style="background:var(--bg-card); border:1px solid rgba(255,255,255,0.08); border-radius:10px; padding:10px 12px; margin-bottom:8px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
          <span style="font-size:13px; font-weight:500;">${nome}<br><span style="font-size:11px; color:var(--text-muted); font-weight:400;">${dt} · ${escapeHtml(p.banco || '')}</span></span>
          <span style="color:${p.tipo === 'entrada' ? 'var(--success)' : 'var(--danger)'}; font-size:13px; white-space:nowrap;">${s}${formatBRL(Number(p.valor))}</span>
        </div>
        <div style="display:flex; gap:6px; margin-bottom:6px;">
          <button onclick="apostaClassificar('${p.id}','eu')" style="flex:1; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:6px; font-size:11px; cursor:pointer;">Fui eu</button>
          <button onclick="apostaClassificarAmigo('${p.id}')" style="flex:1; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:6px; font-size:11px; cursor:pointer;">De um amigo</button>
          <button onclick="abrirApostaConjunto('${p.id}', ${Number(p.valor)})" style="flex:1; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.15); color:var(--text-secondary); border-radius:6px; padding:6px; font-size:11px; cursor:pointer;">Em conjunto</button>
        </div>
        <button onclick="abrirNaoEhAposta('${p.id}')" style="width:100%; background:transparent; border:1px solid rgba(248,113,113,0.35); color:var(--danger); border-radius:6px; padding:5px; font-size:11px; cursor:pointer;">Não é aposta</button>
      </div>`;
  }
  const pendSaidas = (d.pendentes || []).filter(p => p.tipo === 'saida');
  const pendEntradas = (d.pendentes || []).filter(p => p.tipo === 'entrada');
  const LIMITE = 8;
  const mostrarTodasApostas = window._apostasMostrarTodas === true;
  const saidasVisiveis = mostrarTodasApostas ? pendSaidas : pendSaidas.slice(0, LIMITE);
  const entradasVisiveis = mostrarTodasApostas ? pendEntradas : pendEntradas.slice(0, LIMITE);
  const saidasEscondidas = pendSaidas.length - saidasVisiveis.length;
  const entradasEscondidas = pendEntradas.length - entradasVisiveis.length;
  const totalEscondidas = saidasEscondidas + entradasEscondidas;

  let pendHtml;
  if (d.pendentes.length === 0) {
    pendHtml = '<p style="color:var(--text-muted); font-size:13px; margin-bottom:20px;">Nenhuma aposta pra classificar. 🎯</p>';
  } else {
    pendHtml = '<h2 style="font-size:15px; margin:0 0 4px;">Apostas pra classificar</h2><p style="font-size:12px; color:var(--text-muted); margin:0 0 12px;">Quem apostou? Em conjunto = parte sua + parte do amigo.</p>';
    if (pendSaidas.length) pendHtml += `<div style="font-size:12px; font-weight:600; color:var(--text-muted); margin:6px 0;">Saídas: apostas feitas (${pendSaidas.length})</div>` + saidasVisiveis.map(cardPend).join('');
    if (pendEntradas.length) pendHtml += `<div style="font-size:12px; font-weight:600; color:var(--text-muted); margin:14px 0 6px;">Entradas: recebido / ganho (${pendEntradas.length})</div>` + entradasVisiveis.map(cardPend).join('');
    if (totalEscondidas > 0) {
      pendHtml += `<button onclick="window._apostasMostrarTodas = true; renderApostas();" style="width:100%; background:transparent; border:1px dashed var(--border-strong); color:var(--text-secondary); border-radius:8px; padding:10px; font-size:13px; cursor:pointer; margin-top:8px;">Ver todas as ${d.pendentes.length} pendentes (+${totalEscondidas} escondidas)</button>`;
    } else if (mostrarTodasApostas && d.pendentes.length > LIMITE * 2) {
      pendHtml += `<button onclick="window._apostasMostrarTodas = false; renderApostas();" style="width:100%; background:transparent; border:1px dashed var(--border-strong); color:var(--text-secondary); border-radius:8px; padding:10px; font-size:13px; cursor:pointer; margin-top:8px;">Mostrar só as primeiras ${LIMITE}</button>`;
    }
  }

  // Acerto de contas por amigo
  const amigosHtml = d.amigos.length
    ? d.amigos.map(a => {
        const cor = a.status === 'quitado' ? 'var(--success)' : 'var(--warning)';
        return `
          <div style="background:var(--bg-card); border:1px solid rgba(255,255,255,0.08); border-left:3px solid ${cor}; border-radius:10px; padding:12px; margin-bottom:8px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <span style="font-weight:600;">${escapeHtml(a.amigo)}</span>
              <span style="font-size:11px; background:${a.status === 'quitado' ? 'rgba(52,211,153,0.2)' : 'rgba(251,191,36,0.2)'}; color:${cor}; padding:2px 8px; border-radius:6px;">${a.status === 'quitado' ? 'quitado' : 'te deve ' + formatBRL(a.saldo)}</span>
            </div>
            <div style="font-size:11px; color:var(--text-muted); display:flex; gap:14px;">
              <span>Apostei por ele: ${formatBRL(a.apostado)}</span>
              <span>Já me pagou: ${formatBRL(a.recebido + a.pago)}</span>
            </div>
            <button onclick="registrarPagamentoAmigo('${escapeHtml(a.amigo).replace(/'/g, "\\'")}')" style="margin-top:8px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:4px 12px; font-size:11px; cursor:pointer;">Registrar pagamento</button>
          </div>`;
      }).join('')
    : '<p style="color:var(--text-muted); font-size:12px;">Nenhum amigo com apostas ainda.</p>';

  painel.innerHTML = `
    ${resumo}
    <div style="margin-bottom:24px;">${pendHtml}</div>
    <h2 style="font-size:15px; margin:0 0 12px;">Acerto de contas</h2>
    ${amigosHtml}`;
}

async function apostaClassificar(id, modo, extra) {
  try {
    const res = await fetch('/api/apostas/atribuir', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transacaoId: id, modo, ...(extra || {}) })
    });
    if (!res.ok) { const d = await res.json(); toast(d.erro || 'Erro', 'error'); return; }
    carregarApostas();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

async function apostaClassificarAmigo(id) {
  const r = await promptModal({
    titulo: 'Aposta de um amigo',
    campos: [{ name: 'amigo', label: 'Nome do amigo (foi ele com o dinheiro dele)', placeholder: 'Ex: Erik' }]
  });
  if (!r) return;
  const n = (r.amigo || '').trim();
  if (!n) return;
  apostaClassificar(id, 'amigo', { amigo: n });
}

function abrirApostaConjunto(id, valorTotal) {
  const total = Number(valorTotal);
  const metade = (total / 2).toFixed(2);
  const modal = document.createElement('div');
  modal.id = 'conjunto-modal';
  modal.innerHTML = `
    <div id="conjunto-overlay" class="custom-modal" onclick="fecharApostaConjunto(event)">
      <div class="modal-content">
        <div class="modal-header">
          <h2>Aposta em conjunto</h2>
          <button class="modal-close" onclick="fecharApostaConjunto()">✕</button>
        </div>
        <div class="modal-body">
          <p style="font-size:12px; color:var(--text-muted); margin-bottom:14px;">Total da aposta: <b>${formatBRL(total)}</b></p>
          <div style="margin-bottom:12px;">
            <label style="font-size:13px; display:block; margin-bottom:4px;">Amigo que apostou junto</label>
            <input type="text" id="conj-amigo" placeholder="Nome do amigo" style="width:100%; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:var(--text); border-radius:6px; padding:8px; font-size:13px;">
          </div>
          <div style="margin-bottom:12px;">
            <label style="font-size:13px; display:block; margin-bottom:4px;">Minha parte (R$)</label>
            <input type="number" id="conj-minha" value="${metade}" step="0.01" oninput="_conjAtualiza(${total})" style="width:100%; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:var(--text); border-radius:6px; padding:8px; font-size:13px;">
          </div>
          <div style="font-size:13px; color:var(--text-muted);">Parte do amigo: <b id="conj-amigo-valor" style="color:var(--text);">${formatBRL(total / 2)}</b></div>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" onclick="fecharApostaConjunto()">Cancelar</button>
          <button class="btn-primary" onclick="salvarApostaConjunto('${id}', ${total})">Salvar</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
}

function _conjAtualiza(total) {
  const minha = parseFloat(document.getElementById('conj-minha').value) || 0;
  const amigo = Math.max(total - minha, 0);
  const el = document.getElementById('conj-amigo-valor');
  if (el) el.textContent = formatBRL(amigo);
}

function salvarApostaConjunto(id, total) {
  const amigo = (document.getElementById('conj-amigo').value || '').trim();
  const minha = parseFloat(document.getElementById('conj-minha').value);
  if (!amigo) { toast('Informe o nome do amigo', 'error'); return; }
  if (isNaN(minha) || minha < 0 || minha > total) { toast('Minha parte inválida', 'error'); return; }
  const valorAmigo = Math.round((total - minha) * 100) / 100;
  fecharApostaConjunto();
  apostaClassificar(id, 'conjunto', { amigo, valorAmigo });
}

function fecharApostaConjunto(e) {
  if (e && e.target.id !== 'conjunto-overlay') return;
  const m = document.getElementById('conjunto-modal');
  if (m) m.remove();
}

function abrirNaoEhAposta(id) {
  const modal = document.createElement('div');
  modal.id = 'nao-aposta-modal';
  modal.innerHTML = `
    <div id="nao-aposta-overlay" class="custom-modal" onclick="fecharNaoEhAposta(event)">
      <div class="modal-content">
        <div class="modal-header">
          <h2>Recategorizar transação</h2>
          <button class="modal-close" onclick="fecharNaoEhAposta()">✕</button>
        </div>
        <div class="modal-body">
          <p style="font-size:12px; color:var(--text-muted); margin-bottom:14px;">Essa transação não é aposta. Escolha a categoria correta. Se houver uma regra aprendida errada, ela também será removida.</p>
          <div style="display:flex; gap:8px;">
            ${_catAutocompleteHtml('nao-aposta-cat', 'outros')}
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" onclick="fecharNaoEhAposta()">Cancelar</button>
          <button class="btn-primary" onclick="salvarNaoEhAposta('${id}')">Recategorizar</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
}

async function salvarNaoEhAposta(id) {
  const el = document.getElementById('nao-aposta-cat');
  if (!el) return;
  const novaCategoria = await _catResolver(el.value);
  if (!novaCategoria) return;
  try {
    const res = await fetch('/api/apostas/desvincular', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transacaoId: id, novaCategoria })
    });
    const d = await res.json();
    if (!res.ok) { toast(d.erro || 'Erro', 'error'); return; }
    fecharNaoEhAposta();
    toast(d.regraRemovida ? 'Recategorizado (regra errada removida)' : 'Recategorizado', 'success');
    carregarApostas();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

function fecharNaoEhAposta(e) {
  if (e && e.target.id !== 'nao-aposta-overlay') return;
  const m = document.getElementById('nao-aposta-modal');
  if (m) m.remove();
}

async function registrarPagamentoAmigo(amigo) {
  const r = await promptModal({
    titulo: `Pagamento de ${amigo}`,
    campos: [{ name: 'valor', label: 'Valor pago (R$)', tipo: 'number', placeholder: '0,00' }]
  });
  if (!r) return;
  const valor = parseFloat(String(r.valor).replace(',', '.'));
  if (isNaN(valor) || valor <= 0) { toast('Valor inválido', 'error'); return; }
  try {
    await fetch('/api/apostas/pagamento', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amigo, valor })
    });
    toast('Pagamento registrado', 'success');
    carregarApostas();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

// =====================
//  ALERTAS DE GASTO INCOMUM
// =====================
const LABELS_CAT_ALERTA = {
  alimentacao: 'Alimentação', transporte: 'Transporte', moradia: 'Moradia',
  lazer: 'Lazer', apostas: 'Apostas', saude: 'Saúde', educacao: 'Educação',
  compras: 'Compras', assinaturas: 'Assinaturas', projetos: 'Projetos', faturas: 'Faturas', contas_fixas: 'Contas fixas', outros: 'Outros'
};

async function carregarAlertas() {
  let alertas = [];
  try {
    const r = await fetch('/api/financeiro/alertas').then(x => x.json());
    alertas = r.alertas || [];
  } catch (e) { return; }
  if (alertas.length === 0) return;
  // Notifica 1x por dia
  const hoje = hojeLocal();
  if (estadoGet('ultimoAlertaData') === hoje) return;
  estadoSet('ultimoAlertaData', hoje);
  // um aviso so, com todas: tres empilhados cobriam meia tela no celular
  const lista = alertas.slice(0, 3).map((a) =>
    `${LABELS_CAT_ALERTA[a.categoria] || a.categoria} +${a.acima}%${dashValoresVisiveis ? ` (${formatBRL(a.atual)})` : ''}`);
  setTimeout(() => toast(`Acima da média este mês: ${lista.join(', ')}`, 'info'), 1500);
}

// =====================
//  CATEGORIZAÇÃO COM APRENDIZADO
// =====================
let _catLista = [];
let _catPendentes = [];
let _catRegras = [];

async function carregarCategorizar() {
  const painel = document.getElementById('painel-categorizar');
  if (painel) painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Carregando...</p>';
  try {
    const [l, p, r] = await Promise.all([
      fetch('/api/categorias/lista').then(x => x.json()),
      fetch('/api/categorias/pendentes').then(x => x.json()),
      fetch('/api/categorias/regras').then(x => x.json())
    ]);
    _catLista = l.categorias || [];
    _catPendentes = p.pendentes || [];
    _catRegras = r.regras || [];
  } catch (e) { _catPendentes = []; _catRegras = []; }
  renderCategorizar();
  atualizarBadgePendentes(_catPendentes.length);
}

function _catLabel(id) {
  const c = _catLista.find(x => x.id === id);
  return c ? c.label : (LABELS_CAT_ALERTA[id] || id);
}

// Limpa códigos/números da descrição pra exibir só o nome legível
function limparDescricao(s) {
  return String(s || '')
    .replace(/\|/g, ' · ')
    .replace(/\bCp\s*:?\s*\d+\s*-?\s*/gi, '')   // "Cp :09089356-"
    .replace(/\b\d{4,}\b/g, '')                  // códigos longos
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/^[-·\s]+|[-·\s]+$/g, '')
    .replace(/-\s*·/g, '·')
    .trim() || 'Transação';
}
function _catOptions(sel) {
  return _catLista.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${c.label}</option>`).join('');
}

// Autocomplete de categoria: input com datalist. Retorna { id } quando confirmado.
// Se digitar um label que ainda não existe, chama /lista pra criar (com deduplicação).
// O placeholder também sugere descrição livre (usada pelo botão IA).
function _catAutocompleteHtml(inputId, sel) {
  const listId = inputId + '-list';
  const label = sel && _catLista.find(c => c.id === sel);
  const valor = label ? label.label : '';
  const opts = _catLista.map(c => `<option value="${c.label}"></option>`).join('');
  return `
    <input type="text" id="${inputId}" list="${listId}" value="${escapeHtml(valor)}"
      placeholder="Categoria ou descreva pra IA (ex: 'ração cachorro')"
      style="flex:1; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:var(--text); border-radius:6px; padding:6px 8px; font-size:12px;">
    <datalist id="${listId}">${opts}</datalist>`;
}

// Resolve o texto do input pra um id de categoria (existente ou criando nova).
// Retorna null se cancelado por causa de duplicata (usuário decide).
async function _catResolver(labelDigitado) {
  const digitado = String(labelDigitado || '').trim();
  if (!digitado) return null;
  // 1) casa por label (case-insensitive/sem acento)
  const norm = digitado.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  const igual = _catLista.find(c => c.id === norm);
  if (igual) return igual.id;
  const igualLabel = _catLista.find(c => c.label.toLowerCase() === digitado.toLowerCase());
  if (igualLabel) return igualLabel.id;
  // 2) tenta criar (backend detecta similares)
  const res = await fetch('/api/categorias/lista', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: digitado })
  });
  const data = await res.json();
  if (data.ok) {
    if (data.criada || data.existente) {
      await carregarCatListaForcado();
      return data.categoria.id;
    }
  }
  if (Array.isArray(data.similares) && data.similares.length) {
    const nomes = data.similares.map(s => s.label).join(', ');
    const msg = `Já existe categoria parecida: "${nomes}".\n\nClique OK pra usar a existente "${data.similares[0].label}", ou Cancelar pra criar "${digitado}" mesmo assim.`;
    if (confirm(msg)) return data.similares[0].id;
    // Força criação
    const res2 = await fetch('/api/categorias/lista', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: digitado, forcar: true })
    });
    const d2 = await res2.json();
    if (d2.ok) { await carregarCatListaForcado(); return d2.categoria.id; }
  }
  toast('Não foi possível resolver a categoria', 'error');
  return null;
}

async function carregarCatListaForcado() {
  const l = await fetch('/api/categorias/lista').then(x => x.json()).catch(() => ({ categorias: [] }));
  _catLista = l.categorias || [];
}

// =====================
//  PROMPT MODAL (Electron bloqueia prompt() nativo — este é o substituto)
// =====================
// Uso: const r = await promptModal({ titulo, campos: [{ name, label, tipo:'text|number', valor, placeholder }] })
// Retorna null se cancelado, ou { name: valor } se salvo.
function promptModal({ titulo, campos, submitLabel = 'Salvar' }) {
  return new Promise(resolve => {
    const id = 'pm-' + Math.random().toString(36).slice(2, 8);
    const camposHtml = campos.map(c => {
      const inputHtml = c.tipo === 'textarea'
        ? `<textarea id="${id}-${c.name}" placeholder="${escapeHtml(c.placeholder || '')}" rows="3"
            style="width:100%; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:var(--text); border-radius:6px; padding:8px; font-size:13px; resize:vertical; font-family:inherit; box-sizing:border-box;">${escapeHtml(c.valor == null ? '' : String(c.valor))}</textarea>`
        : `<input id="${id}-${c.name}" type="${c.tipo || 'text'}" ${c.tipo === 'number' ? 'step="0.01"' : ''}
            value="${escapeHtml(c.valor == null ? '' : String(c.valor))}"
            placeholder="${escapeHtml(c.placeholder || '')}"
            style="width:100%; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:var(--text); border-radius:6px; padding:8px; font-size:13px; box-sizing:border-box;">`;
      return `
      <div style="margin-bottom:12px;">
        <label style="font-size:13px; display:block; margin-bottom:4px;">${escapeHtml(c.label || c.name)}</label>
        ${inputHtml}
      </div>`;
    }).join('');
    const modal = document.createElement('div');
    modal.id = id;
    modal.innerHTML = `
      <div id="${id}-overlay" class="custom-modal">
        <div class="modal-content">
          <div class="modal-header">
            <h2>${escapeHtml(titulo || '')}</h2>
            <button class="modal-close" data-pm-close>✕</button>
          </div>
          <div class="modal-body">${camposHtml}</div>
          <div class="modal-footer">
            <button class="btn-secondary" data-pm-close>Cancelar</button>
            <button class="btn-primary" data-pm-save>${escapeHtml(submitLabel)}</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const finalizar = (result) => { modal.remove(); resolve(result); };
    modal.querySelectorAll('[data-pm-close]').forEach(b => b.onclick = () => finalizar(null));
    modal.querySelector(`#${id}-overlay`).onclick = (e) => { if (e.target.id === `${id}-overlay`) finalizar(null); };
    modal.querySelector('[data-pm-save]').onclick = () => {
      const out = {};
      for (const c of campos) {
        const el = document.getElementById(`${id}-${c.name}`);
        out[c.name] = el ? el.value : '';
      }
      finalizar(out);
    };
    // Foco no primeiro campo
    setTimeout(() => {
      const first = document.getElementById(`${id}-${campos[0] && campos[0].name}`);
      if (first) { first.focus(); first.select && first.select(); }
    }, 50);
  });
}

function atualizarBadgePendentes(n) {
  const b = document.getElementById('badge-pendentes');
  if (!b) return;
  if (n > 0) { b.textContent = n; b.style.display = 'inline-block'; }
  else b.style.display = 'none';
}

async function atualizarBadgeCategorizar() {
  try {
    const p = await fetch('/api/categorias/pendentes').then(x => x.json());
    atualizarBadgePendentes((p.pendentes || []).length);
  } catch (e) { /* silencioso */ }
}

let _catMostrarTodos = false;
function toggleCatMostrarTodos() {
  _catMostrarTodos = !_catMostrarTodos;
  renderCategorizar();
}
function renderCategorizar() {
  const painel = document.getElementById('painel-categorizar');
  if (!painel) return;

  const TOP = 5;
  const total = _catPendentes.length;
  const visiveis = _catMostrarTodos ? _catPendentes : _catPendentes.slice(0, TOP);
  const escondidos = total - visiveis.length;

  const filaHtml = total === 0
    ? '<p style="color:var(--text-muted); font-size:13px;">Tudo categorizado! 🎉 Nada pendente.</p>'
    : visiveis.map(p => {
        const simbolo = p.tipo === 'entrada' ? '+' : '−';
        const sug = p.sugestao && _catLista.find(c => c.id === p.sugestao) ? p.sugestao : 'outros';
        const txs = p.transacoes || [];
        const maxShow = 12;
        const txHtml = txs.slice(0, maxShow).map(t => {
          const dt = t.data ? new Date(t.data).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '--';
          const s = t.tipo === 'entrada' ? '+' : '−';
          const badgePessoa = t.pessoa === 'PJ' ? ' <span style="color:var(--text-secondary); font-weight:500;">PJ</span>' : '';
          return `<div style="display:flex; justify-content:space-between; font-size:11px; color:var(--text-muted); padding:2px 0;">
            <span>${dt} · ${escapeHtml(t.banco || 'Conta')}${badgePessoa}</span>
            <span>${s}${formatBRL(t.valor)}</span>
          </div>`;
        }).join('');
        const maisTxt = txs.length > maxShow ? `<div style="font-size:11px; color:var(--text-muted); padding-top:2px;">+ ${txs.length - maxShow} outra(s)</div>` : '';
        const exemploEsc = JSON.stringify(p.exemplo || '').replace(/"/g, '&quot;');
        const valorEsc = Number(p.total) || 0;
        const tipoEsc = p.tipo || '';
        return `
          <div data-cat-card="${encodeURIComponent(p.chave)}" style="background:var(--bg-card); border:1px solid rgba(255,255,255,0.08); border-radius:10px; padding:12px; margin-bottom:8px; overflow:hidden;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <span style="font-size:13px; flex:1; font-weight:500;">${escapeHtml(limparDescricao(p.exemplo).slice(0, 44))}</span>
              <span style="font-size:12px; color:var(--text-muted); white-space:nowrap;">${p.qtd}x · ${simbolo}${formatBRL(Number(p.total))}</span>
            </div>
            <div style="background:rgba(255,255,255,0.02); border-radius:6px; padding:6px 10px; margin-bottom:8px;">${txHtml}${maisTxt}</div>
            <div style="display:flex; gap:8px; align-items:stretch;">
              ${_catAutocompleteHtml(`cat-sel-${p.chave}`, sug)}
              <button onclick="sugerirCategoriaIA('${p.chave}', ${exemploEsc}, ${valorEsc}, '${tipoEsc}')" title="Sugerir com IA (Claude)" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.14); color:var(--accent, var(--accent)); border-radius:6px; padding:6px 12px; font-size:12px; cursor:pointer; display:flex; align-items:center; gap:4px;">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M12 2l1.5 4.5L18 8l-4.5 1.5L12 14l-1.5-4.5L6 8l4.5-1.5z"/></svg>IA
              </button>
              <button onclick="aplicarCategoria('${p.chave}', ${exemploEsc})" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:6px 14px; font-size:12px; cursor:pointer;">Aplicar</button>
            </div>
            <div id="ia-motivo-${p.chave}" style="font-size:11px; color:var(--text-muted); margin-top:6px; padding-left:2px; display:none;"></div>
          </div>`;
      }).join('');

  const regrasHtml = _catRegras.length === 0
    ? '<p style="color:var(--text-muted); font-size:12px;">Nenhuma regra aprendida ainda.</p>'
    : _catRegras.map(r => `
        <div style="display:flex; align-items:center; gap:8px; padding:7px 10px; background:rgba(255,255,255,0.03); border-radius:8px; margin-bottom:6px;">
          <span style="flex:1; font-size:12px;">${escapeHtml(limparDescricao(r.exemplo || r.chave).slice(0, 36))}</span>
          ${_catAutocompleteHtml(`regra-sel-${r.chave}`, r.categoria).replace('style="flex:1;', 'style="flex:0 0 160px;')}
          <button onclick="salvarEdicaoRegra('${r.chave}')" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:3px 10px; font-size:11px; cursor:pointer;">Salvar</button>
          <span onclick="removerRegra('${r.chave}')" style="cursor:pointer; color:var(--danger); font-size:13px;">✕</span>
        </div>`).join('');

  const toggleBtn = escondidos > 0
    ? `<button onclick="toggleCatMostrarTodos()" style="width:100%; background:transparent; border:1px dashed var(--border-strong); color:var(--text-secondary); border-radius:8px; padding:10px; font-size:13px; cursor:pointer; margin-top:8px;">Ver todos os ${total} estabelecimentos</button>`
    : (_catMostrarTodos && total > 5
        ? `<button onclick="toggleCatMostrarTodos()" style="width:100%; background:transparent; border:1px dashed var(--border-strong); color:var(--text-secondary); border-radius:8px; padding:10px; font-size:13px; cursor:pointer; margin-top:8px;">Mostrar só os 5 maiores</button>`
        : '');

  painel.innerHTML = `
    <div style="margin-bottom:24px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <h2 style="font-size:15px; margin:0;">Pra categorizar</h2>
        <span style="font-size:11px; color:var(--text-muted);">${total} estabelecimento(s) · ordenados por valor</span>
      </div>
      <p style="font-size:12px; color:var(--text-muted); margin:0 0 12px;">Categorize uma vez e o app aprende: as próximas transações do mesmo lugar entram sozinhas.</p>
      ${filaHtml}
      ${toggleBtn}
    </div>
    <div>
      <h2 style="font-size:15px; margin:0 0 12px;">Regras aprendidas (${_catRegras.length})</h2>
      ${regrasHtml}
    </div>`;
}

// Chama IA pra sugerir categoria com base numa descrição em linguagem natural.
// Pega a descrição do próprio input inline e substitui pelo label da categoria escolhida.
async function sugerirCategoriaIA(chave, exemplo, valor, tipo) {
  const el = document.getElementById(`cat-sel-${chave}`);
  const motivoEl = document.getElementById(`ia-motivo-${chave}`);
  if (!el) return;
  const descricao = (el.value || '').trim();
  if (!descricao) {
    toast('Digita uma descrição no campo primeiro (ex: "ração cachorro")', 'error');
    el.focus();
    return;
  }
  const btn = el.parentElement.querySelector('button[title*="Sugerir"]');
  const btnOld = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = '…'; }
  if (motivoEl) { motivoEl.style.display = 'none'; motivoEl.textContent = ''; }
  try {
    const res = await fetch('/api/ia/categorizar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ descricao, exemplo, valor, tipo })
    });
    const d = await res.json();
    if (!res.ok) {
      toast(d.erro || 'Erro na IA', 'error');
      if (motivoEl) { motivoEl.textContent = d.erro || 'Erro'; motivoEl.style.display = 'block'; motivoEl.style.color = 'var(--danger)'; }
      return;
    }
    el.value = d.label || '';
    if (motivoEl) {
      const conf = d.confianca || 0;
      const emoji = conf >= 80 ? '✓' : conf >= 50 ? '~' : '?';
      motivoEl.textContent = `${emoji} ${d.label} (${conf}%) — ${d.motivo}`;
      motivoEl.style.color = conf >= 80 ? 'var(--accent, var(--accent))' : 'var(--text-muted)';
      motivoEl.style.display = 'block';
    }
    toast(`IA sugeriu: ${d.label}`, 'success');
  } catch (e) {
    toast('Erro: ' + (e.message || 'sem conexão'), 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = btnOld; }
  }
}

async function aplicarCategoria(chave, exemplo) {
  const el = document.getElementById(`cat-sel-${chave}`);
  if (!el) return;
  const categoria = await _catResolver(el.value);
  if (!categoria) return;
  const card = document.querySelector(`[data-cat-card="${encodeURIComponent(chave).replace(/"/g, '\\"')}"]`);
  if (card) card.style.opacity = '0.5';
  try {
    const res = await fetch('/api/categorias/aprender', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chave, categoria, exemplo })
    });
    const d = await res.json();
    if (!res.ok) { if (card) card.style.opacity = '1'; toast(d.erro || 'Erro', 'error'); return; }
    toast(`Categorizado (${d.aplicadas} transações)`, 'success');
    // Remove só esse card da UI + atualiza estado local, sem full reload (preserva scroll)
    _catPendentes = _catPendentes.filter(p => p.chave !== chave);
    atualizarBadgePendentes(_catPendentes.length);
    if (card) {
      card.style.transition = 'opacity 0.18s ease, max-height 0.22s ease, margin 0.22s ease, padding 0.22s ease';
      card.style.maxHeight = card.offsetHeight + 'px';
      requestAnimationFrame(() => {
        card.style.opacity = '0';
        card.style.maxHeight = '0';
        card.style.paddingTop = '0';
        card.style.paddingBottom = '0';
        card.style.marginBottom = '0';
        card.style.borderWidth = '0';
        setTimeout(() => card.remove(), 240);
      });
    }
    // Se lista ficou vazia, atualiza contador do header em segundo plano (sem re-render)
    if (_catPendentes.length === 0) setTimeout(() => carregarCategorizar(), 300);
  } catch (e) { if (card) card.style.opacity = '1'; toast('Erro ao categorizar: ' + (e.message || 'sem conexão'), 'error'); }
}

async function salvarEdicaoRegra(chave) {
  const el = document.getElementById(`regra-sel-${chave}`);
  if (!el) return;
  const categoria = await _catResolver(el.value);
  if (!categoria) return;
  try {
    const res = await fetch(`/api/categorias/regras/${encodeURIComponent(chave)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categoria })
    });
    const d = await res.json();
    if (!res.ok) { toast(d.erro || 'Erro', 'error'); return; }
    toast('Regra atualizada', 'success');
    carregarCategorizar();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

async function removerRegra(chave) {
  if (!confirm('Remover esta regra? As transações voltam pra fila de categorização.')) return;
  try {
    await fetch(`/api/categorias/regras/${chave}`, { method: 'DELETE' });
    toast('Regra removida', 'success');
    carregarCategorizar();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

// =====================
//  ORÇAMENTOS POR CATEGORIA
// =====================
async function carregarCatLista() {
  if (_catLista.length) return;
  try {
    const l = await fetch('/api/categorias/lista').then(x => x.json());
    _catLista = l.categorias || [];
  } catch (e) { /* silencioso */ }
}

function getOrcamentosCat() {
  try { return JSON.parse(estadoGet('orcamentosCat') || '{}'); }
  catch (e) { return {}; }
}

async function renderOrcamentosCategorias() {
  const painel = document.getElementById('painel-orcamentos-cat');
  if (!painel) return;
  await carregarCatLista();
  const limites = getOrcamentosCat();

  const agora = new Date();
  const mes = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`;
  const gasto = {};
  (allTransactions || []).forEach(t => {
    if (t.tipo === 'saida' && (t.data || '').substring(0, 7) === mes) {
      gasto[t.categoria] = (gasto[t.categoria] || 0) + parseFloat(t.valor);
    }
  });

  const comLimite = _catLista.filter(c => limites[c.id] > 0);
  let barras;
  if (comLimite.length === 0) {
    barras = '<p style="font-size:12px; color:var(--text-muted);">Nenhum limite definido ainda. Clique em Configurar pra definir um teto mensal por categoria.</p>';
  } else {
    barras = comLimite.map(c => {
      const lim = limites[c.id];
      const g = gasto[c.id] || 0;
      const pct = (g / lim) * 100;
      const cor = pct >= 100 ? 'var(--danger)' : pct >= 80 ? 'var(--warning)' : 'var(--success)';
      return `
        <div style="margin-bottom:12px;">
          <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px;">
            <span>${c.label}</span>
            <span style="color:var(--text-muted);">${formatBRL(g)} / ${formatBRL(lim)}</span>
          </div>
          <div style="height:8px; background:rgba(255,255,255,0.08); border-radius:6px; overflow:hidden;">
            <div style="height:100%; width:${Math.min(pct, 100)}%; background:${cor};"></div>
          </div>
          ${pct >= 80 ? `<div style="font-size:11px; color:${cor}; margin-top:3px;">${pct >= 100 ? 'Estourou o limite!' : 'Atenção: ' + Math.round(pct) + '% do limite'}</div>` : ''}
        </div>`;
    }).join('');
  }

  painel.innerHTML = `
    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <span style="font-size:12px; color:var(--text-muted);">Teto mensal por categoria (mês atual)</span>
        <button onclick="abrirConfigOrcamentosCat()" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:4px 12px; font-size:12px; cursor:pointer;">Configurar</button>
      </div>
      ${barras}
    </div>`;
}

function abrirConfigOrcamentosCat() {
  const limites = getOrcamentosCat();
  const inputs = _catLista.map(c => `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
      <label style="font-size:13px;">${c.label}</label>
      <input type="number" id="orc-${c.id}" value="${limites[c.id] || ''}" placeholder="sem limite" step="0.01" style="width:130px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:var(--text); border-radius:6px; padding:6px; font-size:13px;">
    </div>`).join('');
  const modal = document.createElement('div');
  modal.id = 'orc-cat-modal';
  modal.innerHTML = `
    <div id="orc-cat-overlay" class="custom-modal" onclick="fecharConfigOrcamentosCat(event)">
      <div class="modal-content">
        <div class="modal-header">
          <h2>Orçamentos por categoria</h2>
          <button class="modal-close" onclick="fecharConfigOrcamentosCat()">✕</button>
        </div>
        <div class="modal-body">
          <p style="font-size:12px; color:var(--text-muted); margin-bottom:14px;">Defina um teto mensal (deixe em branco pra sem limite).</p>
          ${inputs}
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" onclick="fecharConfigOrcamentosCat()">Cancelar</button>
          <button class="btn-primary" onclick="salvarConfigOrcamentosCat()">Salvar</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
}

function salvarConfigOrcamentosCat() {
  const novo = {};
  _catLista.forEach(c => {
    const el = document.getElementById('orc-' + c.id);
    if (el && el.value && parseFloat(el.value) > 0) novo[c.id] = parseFloat(el.value);
  });
  estadoSet('orcamentosCat', JSON.stringify(novo));
  toast('Orçamentos salvos', 'success');
  fecharConfigOrcamentosCat();
  renderOrcamentosCategorias();
}

function fecharConfigOrcamentosCat(e) {
  if (e && e.target.id !== 'orc-cat-overlay') return;
  const m = document.getElementById('orc-cat-modal');
  if (m) m.remove();
}

// =====================
//  MULTI-CONTA (PF / PJ)
// =====================
let _contasData = null;

async function carregarContas() {
  const painel = document.getElementById('painel-contas');
  if (painel) painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Carregando...</p>';
  try {
    const [contasResp, statusResp] = await Promise.all([
      fetch('/api/openfinance/contas'),
      fetch('/api/openfinance/items-status').catch(() => null)
    ]);
    _contasData = await contasResp.json();
    if (statusResp && statusResp.ok) {
      const s = await statusResp.json();
      const statusMap = {};
      (s.items || []).forEach(i => { statusMap[i.item_id] = i; });
      (_contasData.contas || []).forEach(c => { c._sync = statusMap[c.item_id]; });
    }
  } catch (e) {
    _contasData = { contas: [], consolidado: null };
  }
  renderContas();
}

function _chipStatusSync(sync) {
  if (!sync) return '';
  const h = sync.horas_desde_sync;
  let cor, texto;
  if (sync.auto_sync) { cor = 'var(--success)'; texto = 'auto'; }
  else if (h === null || h === undefined) { cor = 'var(--text-muted)'; texto = 'nunca'; }
  else if (h < 24) { cor = 'var(--success)'; texto = `${h}h atrás`; }
  else if (h < 48) { cor = 'var(--warning)'; texto = `${Math.floor(h/24)}d atrás`; }
  else { cor = 'var(--danger)'; texto = `${Math.floor(h/24)}d atrás`; }
  return `<span title="${sync.ultima_sync || 'sem data'}" style="display:inline-flex; align-items:center; gap:6px; font-size:11px; color:var(--text-muted);">
    <span style="width:6px; height:6px; border-radius:50%; background:${cor};"></span>${texto}
  </span>`;
}

async function reconectarConta(itemId) {
  try {
    if (typeof PluggyConnect !== 'function') {
      toast('Widget do Pluggy não carregou. Recarrega a página.', 'error');
      return;
    }
    const r = await fetch('/api/openfinance/connect-token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId })
    });
    const d = await r.json();
    if (!r.ok || !d.accessToken) return toastErro(r, 'Falha ao gerar token de reconexão');
    const conn = new PluggyConnect({
      connectToken: d.accessToken,
      includeSandbox: false,
      onSuccess: async () => {
        toast('Reconectado, sincronizando…', 'success');
        try { await fetch('/api/openfinance/sync', { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ itemId }) }); } catch (e) {}
        carregarContas();
      },
      onError: (err) => { console.error('[Pluggy]', err); toast('Erro na reconexão', 'error'); }
    });
    conn.init();
  } catch (e) {
    toast('Erro: ' + e.message, 'error');
  }
}

function _blocoConsolidado(titulo, d) {
  const liquido = d.saldoBanco - d.saldoCredito;
  return `
    <div style="flex:1; min-width:220px; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
      <div style="font-size:12px; font-weight:500; color:var(--text-muted); margin-bottom:12px; letter-spacing:0.02em;">${titulo}</div>
      <div style="display:flex; justify-content:space-between; font-size:12px; padding:3px 0;"><span style="color:var(--text-muted);">Em conta</span><span>${formatBRL(d.saldoBanco)}</span></div>
      <div style="display:flex; justify-content:space-between; font-size:12px; padding:3px 0;"><span style="color:var(--text-muted);">Faturas cartão</span><span style="color:var(--text-secondary);">−${formatBRL(d.saldoCredito)}</span></div>
      <div style="display:flex; justify-content:space-between; font-size:13px; padding:8px 0 0; margin-top:8px; border-top:1px solid rgba(255,255,255,0.06);"><span style="color:var(--text-muted);">Líquido</span><span style="font-weight:600; color:${liquido >= 0 ? 'var(--success)' : 'var(--danger)'};">${formatBRL(liquido)}</span></div>
    </div>`;
}

function renderContas() {
  const painel = document.getElementById('painel-contas');
  if (!painel) return;
  const dados = _contasData;
  if (!dados || !dados.contas || dados.contas.length === 0) {
    painel.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Nenhum banco conectado ainda. Conecte na aba Visão Geral.</p>';
    return;
  }

  const c = dados.consolidado;
  const consolidadoHtml = `
    <h2 style="font-size:15px; margin:0 0 12px;">Consolidado</h2>
    <div style="display:flex; gap:12px; margin-bottom:24px; flex-wrap:wrap;">
      ${_blocoConsolidado('Pessoa Física', c.PF)}
      ${_blocoConsolidado('Pessoa Jurídica · MEI', c.PJ)}
    </div>`;

  const bancosHtml = dados.contas.map(b => {
    const ehPJ = b.pessoa === 'PJ';
    const badge = `<span style="font-size:10px; background:rgba(255,255,255,0.06); color:var(--text-muted); padding:2px 8px; border-radius:6px; letter-spacing:0.02em;">${ehPJ ? 'PJ · MEI' : 'PF'}</span>`;
    const chipSync = _chipStatusSync(b._sync);
    const numContas = b.accounts.filter(a => a.tipo === 'BANK').length;
    const numCartoes = b.accounts.filter(a => a.tipo === 'CREDIT').length;
    const descPartes = [];
    if (numContas) descPartes.push(`${numContas} conta${numContas > 1 ? 's' : ''}`);
    if (numCartoes) descPartes.push(`${numCartoes} cartão${numCartoes > 1 ? 'es' : ''}`);
    const desc = descPartes.join(' · ') || 'sem contas';
    const liquido = b.saldoBanco - b.saldoCredito;
    const iniciais = (b.apelido || '?').trim().slice(0, 2).toUpperCase();
    const btnReconectar = (b._sync && b._sync.precisa_reconectar)
      ? `<button onclick="reconectarConta('${b.item_id}')" style="background:transparent; border:1px solid rgba(248,113,113,0.35); color:var(--danger); border-radius:8px; padding:6px 12px; font-size:12px; cursor:pointer;">Reconectar</button>`
      : '';
    return `
      <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); display:flex; flex-direction:column; gap:14px;">
        <div style="display:flex; align-items:flex-start; gap:12px;">
          <div style="width:40px; height:40px; border-radius:10px; background:rgba(255,255,255,0.06); display:flex; align-items:center; justify-content:center; font-size:12px; font-weight:700; color:var(--text-secondary); flex-shrink:0; letter-spacing:0.02em;">${escapeHtml(iniciais)}</div>
          <div style="flex:1; min-width:0;">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
              <span style="font-weight:600; font-size:15px;">${escapeHtml(b.apelido)}</span>
              ${badge}
            </div>
            <div style="font-size:12px; color:var(--text-muted);">${desc}</div>
          </div>
          ${chipSync}
        </div>
        <div style="display:flex; justify-content:space-between; align-items:baseline; padding-top:10px; border-top:1px solid rgba(255,255,255,0.06);">
          <span style="font-size:11px; color:var(--text-muted);">Líquido</span>
          <span style="font-size:15px; font-weight:600; color:${liquido >= 0 ? 'var(--success)' : 'var(--danger)'};">${formatBRL(liquido)}</span>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          ${btnReconectar}
          <button onclick="renomearConta('${b.item_id}')" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.12); color:var(--text-secondary); border-radius:8px; padding:6px 12px; font-size:12px; cursor:pointer;">Renomear</button>
          <button onclick="definirPessoaConta('${b.item_id}','${ehPJ ? 'PF' : 'PJ'}')" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.12); color:var(--text-secondary); border-radius:8px; padding:6px 12px; font-size:12px; cursor:pointer;">Marcar como ${ehPJ ? 'PF' : 'PJ'}</button>
        </div>
      </div>`;
  }).join('');

  painel.innerHTML = `
    ${consolidadoHtml}
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
      <h2 style="font-size:15px; margin:0;">Suas contas</h2>
    </div>
    <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:12px;">${bancosHtml}</div>`;
}

async function definirPessoaConta(itemId, pessoa) {
  try {
    const res = await fetch(`/api/openfinance/contas/${itemId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pessoa })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.erro || 'Falha ao salvar');
    toast(`Marcado como ${pessoa}`, 'success');
    if (typeof carregarContas === 'function') carregarContas();
    if (typeof carregarBancos === 'function') carregarBancos();
  } catch (e) { toast('Erro ao salvar: ' + (e.message || 'sem conexão'), 'error'); }
}

async function renomearConta(itemId) {
  const r = await promptModal({
    titulo: 'Renomear banco',
    campos: [{ name: 'apelido', label: 'Novo nome (ex: Inter, Inter empresas, Nubank)' }]
  });
  if (!r) return;
  const nome = (r.apelido || '').trim();
  if (!nome) return;
  try {
    const res = await fetch(`/api/openfinance/contas/${itemId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apelido: nome })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.erro || 'Falha ao renomear');
    toast('Renomeado', 'success');
    if (typeof carregarContas === 'function') carregarContas();
    if (typeof carregarBancos === 'function') carregarBancos();
  } catch (e) { toast('Erro ao renomear: ' + (e.message || 'sem conexão'), 'error'); }
}

// =====================
//  ORGANIZAÇÃO: BOLETOS + EMPRÉSTIMO
// =====================
function _mesAtualLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getContasFixas() {
  return PLANO_FINANCEIRO.despesas
    .filter(b => !String(b.nome).startsWith('Empréstimo'))
    .map(b => ({
      ...b,
      grupo: b.dia ? 'boleto' : 'cartao'
    }))
    .sort((a, b) => (a.dia || 99) - (b.dia || 99) || a.nome.localeCompare(b.nome));
}

function getBoletosPagos() {
  try {
    const all = JSON.parse(estadoGet('boletosPagos') || '{}');
    return all[_mesAtualLocal()] || {};
  } catch (e) { return {}; }
}

function toggleBoletoPago(nome) {
  let all = {};
  try { all = JSON.parse(estadoGet('boletosPagos') || '{}'); } catch (e) {}
  const mes = _mesAtualLocal();
  if (!all[mes]) all[mes] = {};
  all[mes][nome] = !all[mes][nome];
  estadoSet('boletosPagos', JSON.stringify(all));
  renderOrganizacaoFinanceira();
}

function getEmprestimoParcelasPagas(chave, fallback) {
  const k = 'emprestimoParcelasPagas_' + chave;
  const raw = estadoGet(k);
  if (raw == null || raw === '') return fallback;
  const v = parseInt(raw, 10);
  return isNaN(v) ? fallback : Math.max(0, v);
}

function ajustarParcelaEmprestimo(chave, total, delta) {
  const emp = PLANO_FINANCEIRO.emprestimos.find(e => e.chave === chave);
  if (!emp) return;
  let v = getEmprestimoParcelasPagas(chave, emp.pagas) + delta;
  v = Math.max(0, Math.min(total, v));
  estadoSet('emprestimoParcelasPagas_' + chave, String(v));
  if (delta > 0) {
    const restantes = total - v;
    toast(restantes === 0 ? `🎉 ${emp.nome} quitado!` : `✅ Parcela paga. Faltam ${restantes} de ${total}.`, 'success');
    try { ganharXP(15); } catch (e) {}
  }
  renderOrganizacaoFinanceira();
}

function renderOrganizacaoFinanceira() {
  const painel = document.getElementById('painel-organizacao');
  if (!painel) return;
  if (!isPlanoOwnerUser()) {
    painel.innerHTML = '';
    painel.style.display = 'none';
    return;
  }
  painel.style.display = '';

  const contas = getContasFixas();
  const pagos = getBoletosPagos();
  let totalPago = 0, totalPendente = 0;
  const itensHtml = contas.map(c => {
    const pago = !!pagos[c.nome];
    if (pago) totalPago += c.valor; else totalPendente += c.valor;
    const diaTxt = c.dia ? `dia ${c.dia}` : 'fatura';
    return `
      <div onclick="toggleBoletoPago('${c.nome.replace(/'/g, "\\'")}')" style="display:flex; align-items:center; gap:10px; padding:9px 12px; border-radius:8px; cursor:pointer; background:${pago ? 'rgba(52,211,153,0.10)' : 'rgba(255,255,255,0.03)'}; margin-bottom:6px;">
        <span style="font-size:16px;">${pago ? '✅' : '⬜'}</span>
        <span style="flex:1; font-size:13px; ${pago ? 'text-decoration:line-through; color:var(--text-muted);' : ''}">${c.nome}</span>
        <span style="font-size:11px; color:var(--text-muted);">${diaTxt}</span>
        <span style="font-size:13px; font-weight:600; min-width:90px; text-align:right;">${formatBRL(c.valor)}</span>
      </div>`;
  }).join('');

  const emprestimosHtml = PLANO_FINANCEIRO.emprestimos.map(emp => {
    const pagas = getEmprestimoParcelasPagas(emp.chave, emp.pagas);
    const restantes = emp.total - pagas;
    const totalRestante = restantes * emp.valor;
    const pctEmp = (pagas / emp.total) * 100;
    const dataQuita = new Date();
    dataQuita.setMonth(dataQuita.getMonth() + restantes);
    const quitaTxt = restantes === 0 ? 'QUITADO' : dataQuita.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return `
    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:12px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <h2 style="margin:0; font-size:16px;">${emp.nome}</h2>
        <span style="font-size:12px; color:var(--text-muted);">${quitaTxt}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:6px;">
        <span>${pagas} de ${emp.total} parcelas · dia ${emp.dia}</span>
        <span style="color:var(--text-muted);">restam ${formatBRL(totalRestante)}</span>
      </div>
      <div style="height:10px; background:rgba(255,255,255,0.08); border-radius:6px; overflow:hidden; margin-bottom:12px;">
        <div style="height:100%; width:${pctEmp}%; background:var(--success);"></div>
      </div>
      <div style="display:flex; gap:8px;">
        <button onclick="ajustarParcelaEmprestimo('${emp.chave}', ${emp.total}, 1)" style="flex:1; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:8px; padding:8px; cursor:pointer; font-size:13px;">✓ Paguei uma parcela</button>
        <button onclick="ajustarParcelaEmprestimo('${emp.chave}', ${emp.total}, -1)" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:var(--text-muted); border-radius:8px; padding:8px 12px; cursor:pointer; font-size:13px;">↩</button>
      </div>
    </div>`;
  }).join('');

  painel.innerHTML = `
    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:20px;">
      <h2 style="margin:0 0 14px; font-size:16px;">Contas fixas de ${new Date().toLocaleDateString('pt-BR', { month: 'long' })}</h2>
      ${itensHtml}
      <div style="display:flex; justify-content:space-between; margin-top:12px; padding-top:12px; border-top:1px solid rgba(255,255,255,0.08); font-size:13px;">
        <span style="color:var(--success);">Pago: ${formatBRL(totalPago)}</span>
        <span style="color:var(--warning);">Falta pagar: <b>${formatBRL(totalPendente)}</b></span>
      </div>
    </div>
    ${emprestimosHtml}
  `;
}

// =====================
//  RELATÓRIO MENSAL
// =====================
const LABELS_CAT = {
  alimentacao: '🍔 Alimentação', transporte: '🚗 Transporte', moradia: '🏠 Moradia',
  lazer: '🎮 Lazer', saude: '💊 Saúde', salario: '💼 Salário',
  freelance: '💻 Freelance', outros: '📦 Outros', outro: '📦 Outros'
};

function abrirRelatorioMensal() {
  const agora = new Date();
  const mesAtual = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`;
  const mesPassadoD = new Date(agora.getFullYear(), agora.getMonth() - 1, 1);
  const mesPassado = `${mesPassadoD.getFullYear()}-${String(mesPassadoD.getMonth() + 1).padStart(2, '0')}`;

  function resumoDe(ym) {
    const tx = allTransactions.filter(t => (t.data || '').substring(0, 7) === ym);
    const ent = tx.filter(t => t.tipo === 'entrada').reduce((s, t) => s + parseFloat(t.valor), 0);
    const sai = tx.filter(t => t.tipo === 'saida').reduce((s, t) => s + parseFloat(t.valor), 0);
    const porCat = {};
    tx.filter(t => t.tipo === 'saida').forEach(t => {
      const c = t.categoria || 'outros';
      porCat[c] = (porCat[c] || 0) + parseFloat(t.valor);
    });
    return { ent, sai, porCat, saldo: ent - sai };
  }

  const atual = resumoDe(mesAtual);
  const ant = resumoDe(mesPassado);
  const difSaidas = atual.sai - ant.sai;

  const cats = Object.entries(atual.porCat).sort((a, b) => b[1] - a[1]);
  const maxCat = cats.length ? cats[0][1] : 1;
  const catsHtml = cats.length ? cats.map(([c, v]) => `
    <div style="margin-bottom:8px;">
      <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px;">
        <span>${LABELS_CAT[c] || c}</span>
        <span style="color:var(--text-muted);">${formatBRL(v)}</span>
      </div>
      <div style="height:6px; background:rgba(255,255,255,0.08); border-radius:4px; overflow:hidden;">
        <div style="height:100%; width:${(v / maxCat) * 100}%; background:var(--accent, var(--accent)); opacity:0.85;"></div>
      </div>
    </div>`).join('') : '<p style="color:var(--text-muted); font-size:13px;">Sem saídas registradas este mês.</p>';

  const modal = document.createElement('div');
  modal.id = 'relatorio-modal';
  modal.innerHTML = `
    <div id="relatorio-overlay" class="custom-modal" onclick="fecharRelatorioMensal(event)">
      <div class="modal-content">
        <div class="modal-header">
          <h2>Relatório de ${agora.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</h2>
          <button class="modal-close" onclick="fecharRelatorioMensal()">✕</button>
        </div>
        <div class="modal-body">
          <div style="display:flex; gap:10px; margin-bottom:18px;">
            <div style="flex:1; background:rgba(52,211,153,0.10); border-radius:10px; padding:12px;">
              <div style="font-size:11px; color:var(--text-muted);">Entrou</div>
              <div style="font-size:18px; font-weight:700; color:var(--success);">${formatBRL(atual.ent)}</div>
            </div>
            <div style="flex:1; background:rgba(248,29,19,0.10); border-radius:10px; padding:12px;">
              <div style="font-size:11px; color:var(--text-muted);">Saiu</div>
              <div style="font-size:18px; font-weight:700; color:var(--danger);">${formatBRL(atual.sai)}</div>
            </div>
            <div style="flex:1; background:rgba(255,255,255,0.06); border-radius:10px; padding:12px;">
              <div style="font-size:11px; color:var(--text-muted);">Saldo</div>
              <div style="font-size:18px; font-weight:700; color:${atual.saldo >= 0 ? 'var(--success)' : 'var(--danger)'};">${formatBRL(atual.saldo)}</div>
            </div>
          </div>
          <div style="font-size:12px; color:var(--text-muted); margin-bottom:16px;">
            ${ant.sai > 0 ? (difSaidas <= 0
              ? `📉 Você gastou ${formatBRL(Math.abs(difSaidas))} a MENOS que no mês passado. Mandou bem!`
              : `📈 Você gastou ${formatBRL(difSaidas)} a MAIS que no mês passado (${formatBRL(ant.sai)}). Fica de olho.`)
              : 'Sem dados do mês anterior pra comparar.'}
          </div>
          <h3 style="font-size:14px; margin:0 0 10px;">Para onde o dinheiro foi</h3>
          ${catsHtml}
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
}

function fecharRelatorioMensal(e) {
  if (e && e.target.id !== 'relatorio-overlay') return;
  const m = document.getElementById('relatorio-modal');
  if (m) m.remove();
}

// =====================
//  IMPOSTO DE RENDA (organizador)
// =====================
const IR_DOCS = [
  'Informe de rendimentos (empregador / fontes pagadoras)',
  'Informes bancários e de investimentos',
  'Recibos e notas médicas (você e dependentes)',
  'Comprovantes de despesas com educação',
  'Comprovantes de previdência privada (PGBL)',
  'Recibos de aluguel (pago ou recebido)',
  'Comprovantes de doações',
  'Informe de bens (imóveis, veículos, consórcio)'
];

function getIRDados() {
  try {
    const d = JSON.parse(estadoGet('irDados') || '{}');
    return { documentos: d.documentos || {}, rendimentos: d.rendimentos || [], deducoes: d.deducoes || [], notas: d.notas || '' };
  } catch (e) { return { documentos: {}, rendimentos: [], deducoes: [], notas: '' }; }
}

function salvarIRDados(d) {
  estadoSet('irDados', JSON.stringify(d));
}

function toggleDocIR(idx) {
  const d = getIRDados();
  d.documentos[idx] = !d.documentos[idx];
  salvarIRDados(d);
  renderIR();
}

async function addRendimentoIR() {
  const r = await promptModal({
    titulo: 'Novo rendimento',
    campos: [
      { name: 'fonte', label: 'Fonte (ex: Empresa X, Freelance Y)' },
      { name: 'valor', label: 'Valor recebido no ano (R$)', tipo: 'number', placeholder: '0,00' }
    ]
  });
  if (!r) return;
  const fonte = (r.fonte || '').trim();
  if (!fonte) return;
  const valor = parseFloat(String(r.valor).replace(',', '.'));
  if (isNaN(valor) || valor <= 0) { toast('Valor inválido', 'error'); return; }
  const d = getIRDados();
  d.rendimentos.push({ fonte, valor });
  salvarIRDados(d);
  toast('Rendimento adicionado', 'success');
  renderIR();
}

function removeRendimentoIR(idx) {
  const d = getIRDados();
  d.rendimentos.splice(idx, 1);
  salvarIRDados(d);
  renderIR();
}

async function addDeducaoIR() {
  const r = await promptModal({
    titulo: 'Nova despesa dedutível',
    campos: [
      { name: 'tipo', label: 'Tipo (Saúde, Educação, Previdência, Dependente)' },
      { name: 'desc', label: 'Descrição (ex: Consulta Dr. Fulano)' },
      { name: 'valor', label: 'Valor (R$)', tipo: 'number', placeholder: '0,00' }
    ]
  });
  if (!r) return;
  const tipo = (r.tipo || '').trim();
  if (!tipo) return;
  const desc = (r.desc || '').trim();
  const valor = parseFloat(String(r.valor).replace(',', '.'));
  if (isNaN(valor) || valor <= 0) { toast('Valor inválido', 'error'); return; }
  const d = getIRDados();
  d.deducoes.push({ tipo, desc, valor });
  salvarIRDados(d);
  toast('Despesa dedutível adicionada', 'success');
  renderIR();
}

function removeDeducaoIR(idx) {
  const d = getIRDados();
  d.deducoes.splice(idx, 1);
  salvarIRDados(d);
  renderIR();
}

function salvarNotasIR() {
  const el = document.getElementById('ir-notas');
  if (!el) return;
  const d = getIRDados();
  d.notas = el.value;
  salvarIRDados(d);
  toast('Anotações salvas', 'success');
}

function renderIR() {
  const painel = document.getElementById('painel-ir');
  if (!painel) return;
  const d = getIRDados();

  const docsFeitos = IR_DOCS.filter((_, i) => d.documentos[i]).length;
  const docsHtml = IR_DOCS.map((doc, i) => {
    const ok = !!d.documentos[i];
    return `
      <div onclick="toggleDocIR(${i})" style="display:flex; align-items:center; gap:10px; padding:9px 12px; border-radius:8px; cursor:pointer; background:${ok ? 'rgba(52,211,153,0.10)' : 'rgba(255,255,255,0.03)'}; margin-bottom:6px;">
        <span style="font-size:16px;">${ok ? '✅' : '⬜'}</span>
        <span style="flex:1; font-size:13px; ${ok ? 'text-decoration:line-through; color:var(--text-muted);' : ''}">${doc}</span>
      </div>`;
  }).join('');

  const totalRend = d.rendimentos.reduce((s, r) => s + parseFloat(r.valor || 0), 0);
  const rendHtml = d.rendimentos.length ? d.rendimentos.map((r, i) => `
    <div style="display:flex; align-items:center; gap:8px; padding:8px 12px; background:rgba(255,255,255,0.03); border-radius:8px; margin-bottom:6px;">
      <span style="flex:1; font-size:13px;">${r.fonte}</span>
      <span style="font-size:13px; font-weight:600;">${formatBRL(r.valor)}</span>
      <span onclick="removeRendimentoIR(${i})" style="cursor:pointer; color:var(--danger); font-size:14px;">✕</span>
    </div>`).join('') : '<p style="color:var(--text-muted); font-size:13px;">Nenhum rendimento registrado.</p>';

  const totalDed = d.deducoes.reduce((s, r) => s + parseFloat(r.valor || 0), 0);
  const dedHtml = d.deducoes.length ? d.deducoes.map((r, i) => `
    <div style="display:flex; align-items:center; gap:8px; padding:8px 12px; background:rgba(255,255,255,0.03); border-radius:8px; margin-bottom:6px;">
      <span style="font-size:11px; background:rgba(255,255,255,0.06); color:var(--text-secondary); padding:2px 8px; border-radius:6px;">${r.tipo}</span>
      <span style="flex:1; font-size:13px;">${r.desc || ''}</span>
      <span style="font-size:13px; font-weight:600;">${formatBRL(r.valor)}</span>
      <span onclick="removeDeducaoIR(${i})" style="cursor:pointer; color:var(--danger); font-size:14px;">✕</span>
    </div>`).join('') : '<p style="color:var(--text-muted); font-size:13px;">Nenhuma despesa dedutível registrada.</p>';

  painel.innerHTML = `
    <div style="background:rgba(245,166,35,0.10); border:1px solid rgba(245,166,35,0.3); border-radius:12px; padding:14px; margin-bottom:18px; font-size:13px; line-height:1.5;">
      ⚠️ <b>Isto é um organizador, não um cálculo de imposto.</b> Serve pra você juntar tudo e chegar no contador/Receita com a papelada pronta. Não substitui orientação de um contador.
    </div>

    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:18px;">
      <h2 style="margin:0 0 12px; font-size:16px;">Documentos a juntar <span style="font-size:12px; color:var(--text-muted);">(${docsFeitos}/${IR_DOCS.length})</span></h2>
      ${docsHtml}
    </div>

    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:18px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <h2 style="margin:0; font-size:16px;">Rendimentos do ano</h2>
        <button onclick="addRendimentoIR()" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:4px 10px; font-size:12px; cursor:pointer;">+ Adicionar</button>
      </div>
      ${rendHtml}
      <div style="text-align:right; margin-top:10px; font-size:13px;">Total: <b>${formatBRL(totalRend)}</b></div>
    </div>

    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:18px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <h2 style="margin:0; font-size:16px;">Despesas dedutíveis</h2>
        <button onclick="addDeducaoIR()" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:6px; padding:4px 10px; font-size:12px; cursor:pointer;">+ Adicionar</button>
      </div>
      <p style="font-size:11px; color:var(--text-muted); margin:0 0 12px;">Saúde, educação, previdência (PGBL) e dependentes podem reduzir o imposto. Guarde os recibos.</p>
      ${dedHtml}
      <div style="text-align:right; margin-top:10px; font-size:13px;">Total dedutível: <b>${formatBRL(totalDed)}</b></div>
    </div>

    <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad);">
      <h2 style="margin:0 0 12px; font-size:16px;">Anotações</h2>
      <textarea id="ir-notas" placeholder="Pendências, dúvidas pro contador, prazos..." style="width:100%; min-height:90px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.1); border-radius:8px; padding:10px; color:var(--text); font-size:13px; resize:vertical;">${(d.notas || '').replace(/</g, '&lt;')}</textarea>
      <button onclick="salvarNotasIR()" style="margin-top:8px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:8px; padding:6px 14px; font-size:13px; cursor:pointer;">Salvar anotações</button>
    </div>
  `;
}

// =====================
//  OPEN FINANCE (Pluggy)
// =====================
let _ofStatus = { configurado: false, items: [] };
let _ofSaldos = null;
let _bancosDrawerAberto = false;
const OF_SALDO_CACHE_PREFIX = 'of_em_conta_cache_v1_';

function cacheKeySaldoEmConta() {
  const u = window.__currentUser?.id || 'anon';
  return OF_SALDO_CACHE_PREFIX + u;
}

function lerCacheSaldoEmConta() {
  try {
    const raw = sessionStorage.getItem(cacheKeySaldoEmConta());
    if (!raw) return null;
    const j = JSON.parse(raw);
    if (j && Number.isFinite(Number(j.emConta))) return j;
  } catch (e) { /* ignore */ }
  return null;
}

function salvarCacheSaldoEmConta(emConta) {
  try {
    sessionStorage.setItem(cacheKeySaldoEmConta(), JSON.stringify({
      emConta: Number(emConta),
      em: Date.now()
    }));
  } catch (e) { /* ignore */ }
}

function restaurarSaldoEmContaCache() {
  const cache = lerCacheSaldoEmConta();
  if (!cache) return false;
  const real = formatBRL(cache.emConta);
  const fin = document.getElementById('saldo-total');
  const dash = document.getElementById('dash-saldo');
  if (fin) fin.textContent = real;
  if (dash) dash.textContent = real;
  const labelFin = document.querySelector('.saldo-box .box-label');
  if (labelFin) labelFin.textContent = 'Em conta (PF)';
  return true;
}

function atualizarResumoBancosPinned() {
  const el = document.getElementById('bancos-pinned-resumo');
  if (!el) return;
  if (_ofSaldos && _ofSaldos.contas && _ofSaldos.contas.length) {
    const v = (_ofSaldos.emConta != null) ? _ofSaldos.emConta : _ofSaldos.totalBanco;
    const n = (_ofStatus.items || []).length || [...new Set(_ofSaldos.contas.map(c => c.item_id))].length;
    el.textContent = `${n} conta${n === 1 ? '' : 's'} · ${formatBRL(v)}`;
  } else {
    const cache = lerCacheSaldoEmConta();
    el.textContent = cache ? formatBRL(cache.emConta) : 'toque pra abrir';
  }
}

function toggleBancosDrawer() {
  _bancosDrawerAberto = !_bancosDrawerAberto;
  const wrap = document.getElementById('bancos-pinned');
  const body = document.getElementById('bancos-pinned-body');
  const btn = document.getElementById('bancos-pinned-toggle');
  if (wrap) wrap.classList.toggle('open', _bancosDrawerAberto);
  if (body) body.hidden = !_bancosDrawerAberto;
  if (btn) btn.setAttribute('aria-expanded', _bancosDrawerAberto ? 'true' : 'false');
  if (_bancosDrawerAberto) {
    renderBancos();
    carregarBancos();
    // Abre no fluxo da página (não sticky) — garante que o painel entre na tela
    requestAnimationFrame(() => {
      wrap?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }
}

async function carregarBancos() {
  // Mostra cache imediato enquanto a API responde
  restaurarSaldoEmContaCache();
  try {
    const res = await fetch('/api/openfinance/status');
    const data = await res.json().catch(() => ({}));
    if (res.ok && data && typeof data.configurado === 'boolean') {
      _ofStatus = data;
    } else {
      _ofStatus = {
        configurado: true,
        items: [],
        temMeuPluggy: false,
        _statusErro: data.erro || `HTTP ${res.status}`
      };
    }
  } catch (e) {
    _ofStatus = { configurado: true, items: [], temMeuPluggy: false, _statusErro: e.message };
  }
  try {
    const r = await fetch('/api/openfinance/saldos');
    if (r.ok) _ofSaldos = await r.json();
    else _ofSaldos = null;
  } catch (e) {
    _ofSaldos = null;
  }
  if (_bancosDrawerAberto) renderBancos();
  else {
    // Mantém painel leve fechado; só atualiza resumo da barra
    const painel = document.getElementById('painel-bancos');
    if (painel && !painel.dataset.renderedOnce) painel.innerHTML = '';
  }
  atualizarResumoBancosPinned();
  aplicarSaldosReais();
  atualizarSaldosSilencioso();
}

// Sobrescreve o "Saldo Total" / "Em conta" com o saldo REAL em conta (Open Finance)
function aplicarSaldosReais() {
  if (!_ofSaldos || !_ofSaldos.contas || _ofSaldos.contas.length === 0) {
    // Sem OF: tenta cache; nunca sobrescreve Em conta com a sobra 30d
    restaurarSaldoEmContaCache();
    atualizarResumoBancosPinned();
    return;
  }
  const valor = (_ofSaldos.emConta != null) ? _ofSaldos.emConta : _ofSaldos.totalBanco;
  salvarCacheSaldoEmConta(valor);
  const real = formatBRL(valor);
  const dash = document.getElementById('dash-saldo');
  const fin = document.getElementById('saldo-total');
  if (dash) dash.textContent = real;
  if (fin) fin.textContent = real;
  const labelFin = document.querySelector('.saldo-box .box-label');
  if (labelFin) {
    let extra = '';
    const quando = _ofSaldos.atualizadoEm || _ofSaldos.saldoEmMaisAntigo;
    if (quando) {
      const mins = Math.max(0, Math.floor((Date.now() - new Date(quando).getTime()) / 60000));
      if (mins < 60) extra = ` · há ${mins} min`;
      else if (mins < 48 * 60) extra = ` · há ${Math.floor(mins / 60)} h`;
      else extra = ` · ${new Date(quando).toLocaleDateString('pt-BR')}`;
    }
    labelFin.textContent = 'Em conta (PF)' + extra;
  }
  atualizarResumoBancosPinned();
  avisarPaineis();
}

let _ultimoRefreshSaldos = 0;
function _aplicarPayloadSaldos(data) {
  if (!data || !data.contas) return;
  _ofSaldos = {
    contas: data.contas,
    totalBanco: data.totalBanco,
    totalCredito: data.totalCredito,
    saldoLiquido: data.saldoLiquido,
    emConta: data.emConta,
    porPessoa: data.porPessoa,
    demoMeuPluggy: !!data.demoMeuPluggy || !!(data.refresh && data.refresh.demoMeuPluggy),
    atualizadoEm: data.atualizadoEm || new Date().toISOString(),
    saldoEmMaisAntigo: data.saldoEmMaisAntigo || (data.contas || []).reduce((min, c) => {
      const t = c.saldo_em || c.atualizado_em;
      if (!t) return min;
      if (!min || new Date(t) < new Date(min)) return t;
      return min;
    }, null)
  };
  aplicarSaldosReais();
  atualizarResumoBancosPinned();
  if (_bancosDrawerAberto && typeof renderBancos === 'function') renderBancos();
}

async function atualizarSaldosSilencioso(opts = {}) {
  const forcar = !!opts.forcar;
  const agora = Date.now();
  if (!forcar && agora - _ultimoRefreshSaldos < 10 * 60 * 1000) return;
  _ultimoRefreshSaldos = agora;
  try {
    const res = await fetch('/api/openfinance/refresh-saldos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pedirUpdate: !!opts.pedirUpdate })
    });
    if (!res.ok) return;
    const data = await res.json();
    _aplicarPayloadSaldos(data);
    return data;
  } catch (e) { /* silencioso */ }
}

function nomeBancoItem(it) {
  if (it.apelido && !/meu\s*pluggy/i.test(it.apelido)) return it.apelido;
  const nome = String(it.connector_nome || '');
  const ehPJ = it.pessoa === 'PJ';
  if (/nu|nubank/i.test(nome)) return 'Nubank';
  if (/inter/i.test(nome)) return ehPJ ? 'Inter empresas' : 'Inter';
  if (/meu\s*pluggy/i.test(nome)) {
    const contas = (_ofSaldos && _ofSaldos.contas) || [];
    const minhas = contas.filter(c => c.item_id === it.item_id);
    if (minhas.some(c => /nu pagamentos|nubank|gold/i.test(c.nome || ''))) return 'Nubank';
    return ehPJ ? 'Inter empresas' : 'Inter';
  }
  if (ehPJ && nome) return `${nome} · PJ`;
  return nome || (ehPJ ? 'Empresa (PJ)' : 'Banco');
}

function badgePessoaHtml(pessoa) {
  const ehPJ = pessoa === 'PJ';
  const bg = ehPJ ? 'rgba(96,165,250,0.14)' : 'rgba(52,211,153,0.14)';
  const fg = ehPJ ? 'var(--info)' : 'var(--success)';
  return `<span style="font-size:10px; font-weight:650; letter-spacing:0.04em; background:${bg}; color:${fg}; padding:2px 7px; border-radius:6px;">${ehPJ ? 'PJ' : 'PF'}</span>`;
}

function toggleMenuBanco(btn, ev) {
  if (ev) ev.stopPropagation();
  document.querySelectorAll('.banco-menu.open').forEach(m => {
    if (m !== btn.parentElement) m.classList.remove('open');
  });
  btn.parentElement.classList.toggle('open');
}

function fecharMenusBanco() {
  document.querySelectorAll('.banco-menu.open').forEach(m => m.classList.remove('open'));
}

document.addEventListener('click', fecharMenusBanco);

function renderBancos() {
  const painel = document.getElementById('painel-bancos');
  if (!painel) return;
  // Só monta o detalhe quando a gaveta está aberta
  if (!_bancosDrawerAberto) {
    atualizarResumoBancosPinned();
    return;
  }

  const temItens = (_ofStatus.items && _ofStatus.items.length > 0);
  const temSaldos = _ofSaldos && _ofSaldos.contas && _ofSaldos.contas.length > 0;
  const configurado = !!_ofStatus.configurado || temItens || temSaldos;

  const btnConectar = `
    <button type="button" onclick="conectarBanco()" style="background:rgba(52,211,153,0.18); border:1px solid rgba(52,211,153,0.45); color:var(--success); border-radius:10px; padding:10px 16px; font-size:14px; font-weight:600; cursor:pointer;">
      + Conectar banco
    </button>`;

  if (!configurado) {
    painel.innerHTML = `
      <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-md); padding:var(--card-pad); margin-bottom:20px;">
        <h2 style="margin:0 0 8px; font-size:16px;">Bancos</h2>
        <p style="font-size:13px; color:var(--text-muted); line-height:1.5; margin:0 0 14px;">
          Conecte Inter, Nubank… pra sincronizar saldo e extrato.
        </p>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          ${btnConectar}
        </div>
      </div>`;
    return;
  }

  let items = _ofStatus.items || [];
  if (!items.length && temSaldos) {
    const porItem = {};
    _ofSaldos.contas.forEach(c => {
      if (!c.item_id) return;
      if (!porItem[c.item_id]) {
        porItem[c.item_id] = {
          item_id: c.item_id,
          connector_nome: c.banco || 'Banco',
          apelido: c.banco || null,
          pessoa: c.pessoa || 'PF',
          ultima_sync: c.atualizado_em || c.saldo_em
        };
      }
    });
    items = Object.values(porItem);
  }

  const apelidoPorItem = {};
  items.forEach(it => { apelidoPorItem[it.item_id] = nomeBancoItem(it); });

  const contasPorItem = {};
  ((_ofSaldos && _ofSaldos.contas) || []).forEach(c => {
    if (!c.item_id) return;
    if (!contasPorItem[c.item_id]) contasPorItem[c.item_id] = [];
    contasPorItem[c.item_id].push(c);
  });

  const labelContaCurta = (c) => {
    if (c.tipo === 'CREDIT') return /gold/i.test(c.nome || '') ? 'Cartão gold' : 'Cartão';
    return c.nome || 'Conta corrente';
  };

  const itemsHtml = items.length ? items.map(it => {
    const sync = it.ultima_sync ? new Date(it.ultima_sync).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : 'nunca';
    const ehPJ = it.pessoa === 'PJ';
    const outraPessoa = ehPJ ? 'PF' : 'PJ';
    const nome = nomeBancoItem(it);
    const contas = contasPorItem[it.item_id] || [];
    const contasLinhas = contas.length
      ? contas.map(c => {
          const ehCartao = c.tipo === 'CREDIT';
          const valor = Number(c.saldo) || 0;
          return `<div style="display:flex; justify-content:space-between; gap:8px; font-size:12px; padding:3px 0; color:var(--text-secondary);">
            <span>${ehCartao ? '💳' : '🏦'} ${escapeHtml(labelContaCurta(c))}</span>
            <span style="color:${ehCartao ? 'var(--warning)' : 'var(--text-primary)'}; font-variant-numeric:tabular-nums;">${ehCartao ? '−' : ''}${formatBRL(Math.abs(valor))}</span>
          </div>`;
        }).join('')
      : `<div style="font-size:11px; color:var(--text-muted);">Sem contas sincronizadas</div>`;
    return `
      <div style="padding:12px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.06); border-radius:12px; margin-bottom:8px;">
        <div style="display:flex; align-items:flex-start; gap:10px;">
          <span style="font-size:16px; line-height:1.2;">🏦</span>
          <div style="flex:1; min-width:0;">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
              <span style="font-size:14px; font-weight:600;">${escapeHtml(nome)}</span>
              ${badgePessoaHtml(ehPJ ? 'PJ' : 'PF')}
              <span style="font-size:10px; color:var(--text-muted); margin-left:auto;">sync ${sync}</span>
            </div>
            <div style="border-top:1px solid rgba(255,255,255,0.05); padding-top:6px;">${contasLinhas}</div>
          </div>
          <div class="banco-menu" onclick="event.stopPropagation()">
            <button type="button" class="banco-menu-btn" aria-label="Opções" onclick="toggleMenuBanco(this, event)">⋯</button>
            <div class="banco-menu-drop">
              <button type="button" onclick="definirPessoaConta('${it.item_id}','${outraPessoa}')">Marcar como ${outraPessoa}</button>
              <button type="button" onclick="renomearConta('${it.item_id}')">Renomear</button>
              <button type="button" onclick="desconectarBanco('${it.item_id}')">Remover</button>
            </div>
          </div>
        </div>
      </div>`;
  }).join('') : `
    <div style="padding:8px 0 4px;">
      <p style="font-size:13px; color:var(--text-muted); margin:0 0 12px;">Nenhum banco conectado ainda.</p>
      ${btnConectar}
    </div>`;

  let saldoHtml = '';
  if (_ofSaldos && _ofSaldos.contas && _ofSaldos.contas.length > 0) {
    const pp = _ofSaldos.porPessoa || {};
    const pfBanco = (pp.PF && pp.PF.totalBanco) != null ? pp.PF.totalBanco : (_ofSaldos.emConta != null ? _ofSaldos.emConta : _ofSaldos.totalBanco);
    const pjBanco = (pp.PJ && pp.PJ.totalBanco) || 0;

    let avisoStale = '';
    if (_ofSaldos.saldoEmMaisAntigo) {
      const diasAtras = Math.floor((Date.now() - new Date(_ofSaldos.saldoEmMaisAntigo).getTime()) / 86400000);
      if (diasAtras >= 2) {
        avisoStale = `<div style="background:rgba(245,166,35,0.12); border:1px solid rgba(245,166,35,0.3); border-radius:8px; padding:8px 10px; margin-bottom:10px; font-size:11px; color:#f5c46b;">Saldo de até ${diasAtras} dias atrás. Use "Atualizar saldos".</div>`;
      }
    }
    const temDoisInter = items.filter(it => /inter/i.test(nomeBancoItem(it) + ' ' + (it.connector_nome || ''))).length >= 2;
    const avisoMistura = (!pjBanco && temDoisInter)
      ? `<div style="background:rgba(96,165,250,0.08); border:1px solid rgba(96,165,250,0.25); border-radius:8px; padding:8px 10px; margin-bottom:10px; font-size:11px; color:var(--info);">Duas Inter conectadas. Na que tem ~R$ 0,85 (empresas), toque ⋯ → <b>Marcar como PJ</b>.</div>`
      : '';

    saldoHtml += `
      ${avisoStale}
      ${avisoMistura}
      <div style="background:rgba(255,255,255,0.03); border-radius:10px; padding:14px; margin-bottom:12px;">
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <div style="flex:1; min-width:90px; text-align:center;">
            <div style="font-size:11px; color:var(--text-muted);">PF (pessoal)</div>
            <div style="font-size:18px; font-weight:700; color:var(--success);">${formatBRL(pfBanco)}</div>
          </div>
          <div style="flex:1; min-width:90px; text-align:center;">
            <div style="font-size:11px; color:var(--text-muted);">PJ (empresa)</div>
            <div style="font-size:18px; font-weight:700; color:var(--info);">${formatBRL(pjBanco)}</div>
          </div>
          <div style="flex:1; min-width:90px; text-align:center;">
            <div style="font-size:11px; color:var(--text-muted);">Faturas</div>
            <div style="font-size:18px; font-weight:700; color:var(--warning);">${formatBRL(_ofSaldos.totalCredito)}</div>
          </div>
        </div>
      </div>`;
  }

  const erroStatus = _ofStatus._statusErro
    ? `<p style="font-size:11px; color:var(--danger); margin:0 0 10px;">Falha ao ler status (${escapeHtml(String(_ofStatus._statusErro))}). Tente Conectar mesmo assim.</p>`
    : '';

  painel.innerHTML = `
    <div style="background:transparent; border:none; border-radius:0; padding:8px 4px 4px; margin-bottom:0;">
      <div style="display:flex; justify-content:flex-end; align-items:center; margin-bottom:10px; gap:8px; flex-wrap:wrap;">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${items.length ? `<button type="button" id="btn-atualizar-saldos" onclick="atualizarSaldosAgora()" style="background:rgba(52,211,153,0.12); border:1px solid rgba(52,211,153,0.3); color:var(--success); border-radius:8px; padding:6px 12px; font-size:12px; cursor:pointer;">Atualizar saldos</button>
          <button type="button" onclick="sincronizarBancos()" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); border-radius:8px; padding:6px 12px; font-size:12px; cursor:pointer;">Sincronizar</button>
          <button type="button" onclick="conectarBanco()" style="background:rgba(52,211,153,0.12); border:1px solid rgba(52,211,153,0.3); color:var(--success); border-radius:8px; padding:6px 12px; font-size:12px; font-weight:600; cursor:pointer;">+ Conectar</button>` : ''}
        </div>
      </div>
      ${erroStatus}
      ${saldoHtml}
      ${itemsHtml}
    </div>`;
  painel.dataset.renderedOnce = '1';
}

async function conectarBanco() {
  if (typeof PluggyConnect === 'undefined') {
    toast('SDK do Pluggy não carregou. Verifica tua conexão e recarrega.', 'error');
    return;
  }
  try {
    const res = await fetch('/api/openfinance/connect-token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    const data = await res.json();
    if (!res.ok) { toast(data.erro || 'Erro ao iniciar conexão', 'error'); return; }

    const pluggy = new PluggyConnect({
      connectToken: data.accessToken,
      includeSandbox: false,
      onSuccess: async (itemData) => {
        const item = itemData.item || {};
        const nome = (item.connector && item.connector.name) || 'Banco';
        await fetch('/api/openfinance/items', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemId: item.id, connectorNome: nome })
        });
        toast(`✅ ${nome} conectado! Sincronizando...`, 'success');
        await sincronizarBancos(item.id);
        carregarBancos();
      },
      onError: (err) => {
        toast('Falha ao conectar banco', 'error');
        console.error('Pluggy error:', err);
      }
    });
    pluggy.init();
  } catch (e) {
    toast('Erro ao conectar: ' + e.message, 'error');
  }
}

async function sincronizarBancos(itemId) {
  toast('Atualizando bancos e saldos...', 'info');
  try {
    const res = await fetch('/api/openfinance/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(itemId ? { itemId, refresh: true } : { refresh: true })
    });
    const data = await res.json();
    if (!res.ok) { toast(data.erro || 'Erro ao sincronizar', 'error'); return; }
    const precisa = (data.refreshes || []).filter(r => r.precisaUsuario);
    if (precisa.length) {
      toast('Algum banco pediu login/MFA. Atualiza a conexão no meu.pluggy.ai', 'info');
    }
    const saldosOk = data.saldos && data.saldos.ok;
    const matched = data.reconcile && data.reconcile.matched;
    let msg = `${data.importadas} novas txs`;
    if (saldosOk != null) msg += ` · ${saldosOk} saldo(s) ok`;
    if (matched > 0) msg += ` · ${matched} despesa(s) confirmada(s)`;
    else if (data.reconcile) msg += ' · despesas: nenhum match novo';
    toast(msg, matched > 0 ? 'success' : 'info');
    _ultimoRefreshSaldos = 0;
    await carregarBancos();
    if (typeof carregarFinanceiro === 'function') carregarFinanceiro();
    if (typeof carregarTransacoes === 'function') carregarTransacoes();
    if (typeof carregarDespesasMes === 'function') await carregarDespesasMes();
    else await reconciliarDespesas({ silencioso: true });
  } catch (e) {
    toast('Erro ao sincronizar: ' + e.message, 'error');
  }
}

async function atualizarSaldosAgora() {
  const btn = document.getElementById('btn-atualizar-saldos');
  if (btn) { btn.disabled = true; btn.textContent = 'Atualizando…'; }
  toast('Buscando saldos no banco...', 'info');
  _ultimoRefreshSaldos = 0;
  const data = await atualizarSaldosSilencioso({ forcar: true, pedirUpdate: true });
  if (btn) { btn.disabled = false; btn.textContent = 'Atualizar saldos'; }
  if (!data) { toast('Não deu pra atualizar agora', 'error'); return; }
  if (data.updates && data.updates.some(u => u.precisaUsuario)) {
    toast('Banco pediu login/MFA. Atualiza no meu.pluggy.ai', 'info');
  } else {
    const v = data.emConta != null ? data.emConta : data.totalBanco;
    toast(`Saldos atualizados · ${formatBRL(v)} em conta (PF)`, 'success');
  }
}

async function sincronizarBancosEReconciliar() {
  await sincronizarBancos();
  await carregarDespesasMes();
}

async function importarPorItemId() {
  const r = await promptModal({
    titulo: 'Importar por Item ID',
    campos: [{ name: 'itemId', label: 'Item ID do banco conectado no meu.pluggy.ai' }]
  });
  if (!r) return;
  const id = (r.itemId || '').trim();
  if (!id) { toast('Item ID vazio', 'error'); return; }
  toast('🔄 Validando e importando...', 'info');
  try {
    const res = await fetch('/api/openfinance/import-item', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: id })
    });
    const data = await res.json();
    if (!res.ok) { toast(data.erro || 'Erro ao importar', 'error'); return; }
    toast(`✅ ${data.connectorNome} importado! ${data.importadas} transações.`, 'success');
    if (typeof carregarFinanceiro === 'function') carregarFinanceiro();
    carregarBancos();
  } catch (e) {
    toast('Erro: ' + e.message, 'error');
  }
}

async function desconectarBanco(itemId) {
  if (!confirm('Desconectar este banco? As transações já importadas continuam salvas.')) return;
  try {
    await fetch(`/api/openfinance/items/${itemId}`, { method: 'DELETE' });
    toast('Banco desconectado', 'success');
    carregarBancos();
  } catch (e) {
    toast('Erro ao desconectar', 'error');
  }
}

function mostrarSetupPluggy() {
  const modal = document.createElement('div');
  modal.id = 'setup-pluggy-modal';
  modal.innerHTML = `
    <div id="setup-pluggy-overlay" class="custom-modal" onclick="fecharSetupPluggy(event)">
      <div class="modal-content">
        <div class="modal-header">
          <h2>Pluggy em modo Produção</h2>
          <button class="modal-close" onclick="fecharSetupPluggy()">✕</button>
        </div>
        <div class="modal-body" style="font-size:13px; line-height:1.6;">
          <p style="background:rgba(248,113,113,0.1); border:1px solid rgba(248,113,113,0.3); border-radius:8px; padding:10px; color:var(--danger);">
            A faixa vermelha “Aplicação demo” e a lista só com <b>MeuPluggy</b> significam que o Client ID atual é de <b>Desenvolvimento/Demo</b>. Bancos reais (Inter, Nubank…) só saem com app de <b>Produção</b>.
          </p>
          <ol style="padding-left:18px; margin:14px 0;">
            <li>Abra <b>dashboard.pluggy.ai</b> e faça login</li>
            <li>Em <b>Aplicações</b>, clique em <b>“Ir para a produção”</b> (ou crie uma app de Produção)</li>
            <li>Copie o novo <b>Client ID</b> e <b>Client Secret</b></li>
            <li>No Railway → Variables, atualize:<br>
              <code style="display:block; background:rgba(255,255,255,0.05); padding:8px; border-radius:6px; margin-top:6px;">PLUGGY_CLIENT_ID=…<br>PLUGGY_CLIENT_SECRET=…</code>
            </li>
            <li>Espere o redeploy e volte aqui em <b>+ Conectar</b></li>
            <li>Opcional: em Customização, habilite os conectores (Inter, Nubank…)</li>
          </ol>
          <p style="color:var(--text-muted); margin:0;">Depois desconecte qualquer MeuPluggy que ainda estiver na lista.</p>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
}

function fecharSetupPluggy(e) {
  if (e && e.target.id !== 'setup-pluggy-overlay') return;
  const m = document.getElementById('setup-pluggy-modal');
  if (m) m.remove();
}

function conectarWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;
  ws = new WebSocket(wsUrl);

  ws.addEventListener('open', () => {
    wsReconnectAttempts = 0;
    wsSessionId = Math.random().toString(36).substring(7);
    const userId = window.__currentUser?.id || null;
    ws.send(JSON.stringify({ tipo: 'auth', sessionId: wsSessionId, dados: { userId } }));
  });

  ws.addEventListener('message', (event) => {
    try {
      handleWebSocketMessage(JSON.parse(event.data));
    } catch (err) { console.error(err); }
  });

  ws.addEventListener('close', () => {
    if (wsReconnectAttempts < wsMaxReconnectAttempts) {
      wsReconnectAttempts++;
      setTimeout(conectarWebSocket, wsReconnectDelay);
    }
  });
}

function handleWebSocketMessage(msg) {
  const { tipo } = msg;
  // Socket aberto antes do login não tem sessão: reconecta pra levar o cookie
  if (tipo === 'auth-required') {
    if (window.__currentUser?.id && ws) {
      try { ws.close(); } catch (_) { /* reconecta no close */ }
    }
    return;
  }
  if (tipo === 'ranking-dia') carregarRankingDia();
  else if (tipo?.startsWith('tarefa-')) {
    carregarTarefas();
    carregarRankingDia();
  }
  else if (tipo?.startsWith('financeiro-')) carregarTransacoes();
  else if (tipo?.startsWith('alarme-')) carregarAlarmes();
  else if (tipo?.startsWith('recorrente-')) carregarRecorrentes();
  else if (tipo?.startsWith('evento-')) carregarEventos();
}

// =====================
//  CUSTOM CONFIRM MODAL
// =====================
function confirmModal(message, title = 'Confirmar ação', icon = '🗑️') {
  return new Promise((resolve) => {
    const overlay = document.getElementById('custom-modal');
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-message').textContent = message;
    document.getElementById('modal-icon').textContent = icon;
    overlay.style.display = 'flex';

    const cancelBtn = document.getElementById('modal-cancel');
    const confirmBtn = document.getElementById('modal-confirm');

    const cleanup = (result) => {
      overlay.style.display = 'none';
      cancelBtn.onclick = null;
      confirmBtn.onclick = null;
      document.removeEventListener('keydown', escHandler);
      resolve(result);
    };

    const escHandler = (e) => {
      if (e.key === 'Escape') cleanup(false);
      if (e.key === 'Enter') cleanup(true);
    };

    cancelBtn.onclick = () => cleanup(false);
    confirmBtn.onclick = () => cleanup(true);
    overlay.onclick = (e) => {
      if (e.target === overlay) cleanup(false);
    };
    document.addEventListener('keydown', escHandler);
    setTimeout(() => confirmBtn.focus(), 100);
  });
}

// =====================
//  TOAST NOTIFICATIONS
// =====================
function toast(msg, tipo = 'success') {
  const container = document.getElementById('toast-container');
  const t = document.createElement('div');
  t.className = `toast toast-${tipo}`;
  const icons = { success: '✓', error: '✕', info: 'ℹ' };
  t.innerHTML = `<span>${icons[tipo] || ''}</span><span>${msg}</span>`;
  container.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

// Extrai a mensagem de erro real da resposta (do campo "erro" do backend),
// com fallback pra código HTTP (401 = "Sessão expirou", etc.)
async function toastErro(res, fallback) {
  let msg = fallback || 'Erro na operação';
  try {
    const d = await res.json();
    if (d && d.erro) msg = d.erro;
  } catch (e) { /* body vazio ou não é JSON */ }
  if (!msg || msg === 'Erro na operação') {
    if (res.status === 401) msg = 'Sessão expirou. Recarrega a página.';
    else if (res.status === 403) msg = 'Sem permissão pra isso.';
    else if (res.status === 404) msg = 'Não encontrado.';
    else if (res.status === 429) msg = 'Muitas requisições. Espera um pouco.';
    else if (res.status >= 500) msg = 'Erro no servidor. Tenta de novo em alguns segundos.';
  }
  toast(msg, 'error');
}

// =====================
//  DATE & TIME
// =====================
function atualizarData() {
  const hoje = new Date();
  const opcoes = { weekday: 'long', day: 'numeric', month: 'long' };
  document.getElementById('data-hoje').textContent = hoje.toLocaleDateString('pt-BR', opcoes);
}

function atualizarHora() {
  const agora = new Date();
  const hora = String(agora.getHours()).padStart(2, '0');
  const min = String(agora.getMinutes()).padStart(2, '0');
  document.getElementById('hora-agora').textContent = `${hora}:${min}`;
}

function saudacao() {
  // Sempre horário de São Paulo (não depende do fuso do celular/PC)
  const hora = Number(
    new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false })
  );
  if (hora >= 5 && hora < 12) return 'Bom dia';
  if (hora >= 12 && hora < 18) return 'Boa tarde';
  return 'Boa noite';
}

// =====================
//  TABS NAVIGATION
// =====================
function onTabActivated(tab) {
  if (tab === 'historico-page') {
    carregarStats();
    carregarRankingDia();
    if (typeof renderHistorico === 'function') renderHistorico();
  }
  if (tab === 'financeiro') {
    restaurarSaldoEmContaCache();
    carregarBancos().then(() => {
      if (typeof carregarTransacoes === 'function') carregarTransacoes();
    });
  }
}

function trocarAba(tab) {
  if (tab === 'assistente') {
    if (typeof isAssistMobile === 'function' && isAssistMobile()) {
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => {
        c.classList.remove('active', 'tab-enter', 'tab-enter-active');
      });
      document.querySelector('.nav-btn[data-tab="assistente"]')?.classList.add('active');
      document.getElementById('assistente')?.classList.add('active');
      if (typeof abrirAssistente === 'function') abrirAssistente();
      _tabAtual = 'assistente';
      return;
    }
    if (typeof toggleAssistente === 'function') toggleAssistente();
    return;
  }

  if (typeof isAssistMobile === 'function' && isAssistMobile() && typeof _assistOpen !== 'undefined' && _assistOpen) {
    if (typeof fecharAssistente === 'function') fecharAssistente({ manterAba: true });
  }

  if (tab === _tabAtual) return;

  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  document.querySelector(`.nav-btn[data-tab="${tab}"]`)?.classList.add('active');

  document.querySelectorAll('.tab-content').forEach(c => {
    c.classList.remove('active', 'tab-enter', 'tab-enter-active');
  });

  const nextEl = document.getElementById(tab);
  if (nextEl) {
    nextEl.classList.add('active', 'tab-enter');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => nextEl.classList.add('tab-enter-active'));
    });
    setTimeout(() => nextEl.classList.remove('tab-enter', 'tab-enter-active'), 360);
  }

  _tabAtual = tab;
  onTabActivated(tab);
}

document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => trocarAba(btn.getAttribute('data-tab')));
});

// =====================
//  TASKS
// =====================
async function carregarTarefas() {
  try {
    const res = await fetch('/api/tasks');
    if (!res.ok) throw new Error('tasks HTTP ' + res.status);
    const data = await res.json();
    allTasks = Array.isArray(data) ? data : [];
    fonteRespondeu('tarefas', true);
    renderTarefas();        // Hoje primeiro
    renderTarefasAmanha();
    renderTarefasOntem();
    renderTarefasAnteontem();
    renderTarefasAmanhaPage();
    renderRecorrentes();    // Renderizar recorrentes
    renderTimeline();
    renderHistorico();
    atualizarDashboard();
    atualizarBadgesTarefas(); // Atualizar badges das seções
    carregarRankingDia();
  } catch (err) {
    console.error('Erro tarefas:', err);
    fonteRespondeu('tarefas', false);
  }
}

function atualizarBadgesTarefas() {
  // Atualizar badges das seções (usando data local)
  const anteontemStr = anteontemLocal();
  const ontemStr = ontemLocal();
  const hojeStr = hojeLocal();
  const amanhaStr = amanhaLocal();

  const tarefasAnteontem = allTasks.filter(t => t.data_reset && t.data_reset.split('T')[0] === anteontemStr).length;
  const tarefasOntem = allTasks.filter(t => t.data_reset && t.data_reset.split('T')[0] === ontemStr).length;
  const tarefasHoje = allTasks.filter(t => t.data_reset && t.data_reset.split('T')[0] === hojeStr).length;
  const tarefasAmanha = allTasks.filter(t => t.data_reset && t.data_reset.split('T')[0] === amanhaStr).length;

  const badgeAnteontem = document.getElementById('badge-anteontem');
  const badgeOntem = document.getElementById('badge-ontem');
  const badgeHoje = document.getElementById('badge-hoje');
  const badgeAmanha = document.getElementById('badge-amanha');

  if (badgeAnteontem) badgeAnteontem.textContent = tarefasAnteontem;
  if (badgeOntem) badgeOntem.textContent = tarefasOntem;
  if (badgeHoje) badgeHoje.textContent = tarefasHoje;
  if (badgeAmanha) badgeAmanha.textContent = tarefasAmanha;
}

function renderTaskItemHTML(task) {
  const prioridade = task.prioridade || 'media';
  const categoria = task.categoria || 'geral';
  const catLabels = { geral: 'Geral', trabalho: 'Trabalho', estudos: 'Estudos', saude: 'Saúde', pessoal: 'Pessoal' };
  const horaHtml = task.hora ? `<span class="task-hora">${task.hora}</span>` : '';
  return `
    <li class="task-item ${task.concluida ? 'completed' : ''}">
      <input type="checkbox" class="task-check" ${task.concluida ? 'checked' : ''}
             onchange="marcarTarefa('${task.id}', this.checked)">
      <div class="task-content">
        <div class="task-text">${escapeHtml(task.titulo)}</div>
        <div class="task-meta">
          ${horaHtml}
          <span class="task-badge badge-${prioridade}">${prioridade}</span>
          <span class="task-cat">${catLabels[categoria] || categoria}</span>
        </div>
      </div>
      <button type="button" class="btn-delete" onclick="deletarTarefa('${task.id}')" title="Deletar">✕</button>
    </li>`;
}

function renderTarefasDia(dataStr, listaId, emptyId) {
  const lista = document.getElementById(listaId);
  const empty = document.getElementById(emptyId);
  if (!lista) return;

  let filtered = allTasks.filter(t => t.data_reset && t.data_reset.split('T')[0] === dataStr);
  const totalDoDia = filtered.length;

  if (currentTaskFilter === 'pendentes') filtered = filtered.filter(t => !t.concluida);
  else if (currentTaskFilter === 'concluidas') filtered = filtered.filter(t => t.concluida);
  else if (currentTaskFilter === 'alta') filtered = filtered.filter(t => t.prioridade === 'alta');

  filtered.sort((a, b) => (a.hora || '99:99').localeCompare(b.hora || '99:99'));

  if (filtered.length === 0) {
    lista.innerHTML = totalDoDia > 0 ? `<div class="mini-item-empty">Nenhuma tarefa nesse filtro</div>` : '';
    if (empty) empty.style.display = totalDoDia === 0 ? 'block' : 'none';
    return;
  }
  if (empty) empty.style.display = 'none';
  lista.innerHTML = filtered.map(task => renderTaskItemHTML(task)).join('');
}

function renderTarefasAnteontem() {
  renderTarefasDia(anteontemLocal(), 'lista-tarefas-anteontem', 'empty-tarefas-anteontem');
}

function renderTarefasOntem() {
  renderTarefasDia(ontemLocal(), 'lista-tarefas-ontem', 'empty-tarefas-ontem');
}

function renderTarefas() {
  renderTarefasDia(hojeLocal(), 'lista-tarefas', 'empty-tarefas');

  const tarefasHoje = allTasks.filter(t => t.data_reset && t.data_reset.split('T')[0] === hojeLocal());
  const concluidas = tarefasHoje.filter(t => t.concluida).length;
  const total = tarefasHoje.length;
  const pct = total > 0 ? Math.round((concluidas / total) * 100) : 0;

  const elTotal = document.getElementById('total');
  const elConc = document.getElementById('concluidas');
  if (elTotal) elTotal.textContent = total;
  if (elConc) elConc.textContent = concluidas;

  const bar = document.getElementById('tasks-hoje-bar');
  const pctEl = document.getElementById('tasks-hoje-pct');
  if (bar) bar.style.width = `${pct}%`;
  if (pctEl) pctEl.textContent = `${pct}%`;

  const metaHoje = document.getElementById('meta-hoje');
  if (metaHoje) {
    const pendentes = total - concluidas;
    metaHoje.textContent = total
      ? (pendentes > 0 ? `${pendentes} pendente${pendentes === 1 ? '' : 's'}` : 'Tudo concluído')
      : '';
  }

  if (typeof atualizarTopbarJornada === 'function') atualizarTopbarJornada(concluidas, total);
}

async function adicionarTarefa() {
  const input = document.getElementById('nova-tarefa');
  const titulo = input.value.trim();
  const prioridade = document.getElementById('prioridade-tarefa').value;
  const categoria = document.getElementById('categoria-tarefa').value;
  const dataTarefa = document.getElementById('data-tarefa').value;
  const horaTarefa = document.getElementById('hora-tarefa').value;

  if (!titulo) {
    toast('Digite o nome da tarefa', 'error');
    return;
  }

  // Se não selecionou data, usa hoje (local)
  const dataReset = dataTarefa || hojeLocal();

  try {

    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        titulo,
        prioridade,
        categoria,
        data_reset: dataReset,
        hora: horaTarefa || null
      })
    });

    if (!res.ok) {
      const erro = await res.text();
      toast('Erro: ' + erro, 'error');
      return;
    }

    input.value = '';
    // Resetar data para hoje (local) e limpar hora
    document.getElementById('data-tarefa').value = hojeLocal();
    document.getElementById('hora-tarefa').value = '';
    toast('✅ Tarefa adicionada!');
    carregarTarefas();
  } catch (err) {
    toast('Erro ao adicionar: ' + err.message, 'error');
  }
}

// ==================== Seleção múltipla de tarefas ====================
let modoSelecao = false;
const selecionadas = new Set();

function toggleModoSelecao() {
  modoSelecao = !modoSelecao;
  selecionadas.clear();
  const btn = document.getElementById('btn-modo-selecao');
  const bar = document.getElementById('bulk-actions');
  document.body.classList.toggle('modo-selecao', modoSelecao);
  if (btn) btn.textContent = modoSelecao ? 'Cancelar' : 'Selecionar';
  if (btn) btn.classList.toggle('active', modoSelecao);
  if (bar) bar.classList.toggle('open', modoSelecao);
  atualizarBulkCount();
  carregarTarefas();
}

function selecionarTarefa(id, checked) {
  if (checked) selecionadas.add(id); else selecionadas.delete(id);
  atualizarBulkCount();
}

function atualizarBulkCount() {
  const el = document.getElementById('bulk-count');
  if (el) el.textContent = selecionadas.size;
}

async function bulkConcluir() {
  if (!selecionadas.size) return toast('Nada selecionado', 'info');
  const ids = [...selecionadas];
  const ok = await confirmModal(`Concluir ${ids.length} tarefa(s)?`, 'Confirmar', '✓');
  if (!ok) return;
  try {
    await Promise.all(ids.map(id => fetch(`/api/tasks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ concluida: true })
    })));
    toast(`${ids.length} tarefa(s) concluída(s)`, 'success');
    toggleModoSelecao(); // desativa modo + reload
  } catch (e) {
    toast('Erro em massa: ' + e.message, 'error');
  }
}

async function bulkExcluir() {
  if (!selecionadas.size) return toast('Nada selecionado', 'info');
  const ids = [...selecionadas];
  const ok = await confirmModal(`Excluir ${ids.length} tarefa(s)? Isso não pode ser desfeito.`, 'Confirmar exclusão', '🗑️');
  if (!ok) return;
  try {
    await Promise.all(ids.map(id => fetch(`/api/tasks/${id}`, { method: 'DELETE' })));
    toast(`${ids.length} tarefa(s) excluída(s)`, 'info');
    toggleModoSelecao();
  } catch (e) {
    toast('Erro em massa: ' + e.message, 'error');
  }
}

async function marcarTarefa(id, concluida) {
  // Se está em modo seleção, o click no checkbox só toggla o Set
  if (modoSelecao) { selecionarTarefa(id, concluida); return; }
  try {
    await fetch(`/api/tasks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ concluida })
    });
    if (concluida) {
      ganharXP(5); // 5 XP por tarefa concluída
      celebrarTarefa();
      // Verificar se completou todas as de hoje (meta!)
      await carregarTarefas();
      const hoje = hojeLocal();
      const hojeAll = allTasks.filter(t => t.data_reset && t.data_reset.split('T')[0] === hoje);
      const hojeConc = hojeAll.filter(t => t.concluida);
      if (hojeAll.length > 0 && hojeConc.length === hojeAll.length) {
        setTimeout(() => celebrarMeta(), 500);
      }
    } else {
      carregarTarefas();
    }
  } catch (err) {
    toast('Erro ao atualizar', 'error');
  }
}

async function deletarTarefa(id) {
  const tarefa = allTasks.find(t => t.id === id);
  const ok = await confirmModal('Essa ação não pode ser desfeita.', 'Deletar tarefa?', '🗑️');
  if (!ok) return;

  let desativarRecorrente = false;
  if (tarefa?.titulo) {
    try {
      const recs = await fetch('/api/recorrentes').then(r => r.json());
      const lista = Array.isArray(recs) ? recs : (recs.recorrentes || []);
      const match = lista.find(r => r.ativa && r.titulo && r.titulo.trim().toLowerCase() === tarefa.titulo.trim().toLowerCase());
      if (match) {
        desativarRecorrente = await confirmModal(
          `"${tarefa.titulo}" é recorrente e voltaria amanhã. Desativar a série também?`,
          'Desativar recorrente?',
          '🔁'
        );
      }
    } catch (e) { /* segue só apagar o dia */ }
  }

  try {
    await fetch(`/api/tasks/${id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ desativar_recorrente: desativarRecorrente })
    });
    toast(desativarRecorrente ? 'Tarefa e recorrente removidas' : 'Tarefa removida', 'info');
    carregarTarefas();
  } catch (err) {
    toast('Erro ao deletar', 'error');
  }
}

// Filter buttons tasks — atualiza todas as seções
document.querySelectorAll('.filter-btn[data-filter]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-btn[data-filter]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentTaskFilter = btn.getAttribute('data-filter');
    renderTarefas();
    renderTarefasAmanha();
    renderTarefasOntem();
    renderTarefasAnteontem();
  });
});

// =====================
//  FINANCEIRO
// =====================
async function carregarTransacoes() {
  try {
    const res = await fetch('/api/financeiro?dias=30');
    if (!res.ok) throw new Error('financeiro HTTP ' + res.status);
    const data = await res.json();
    allTransactions = Array.isArray(data.transacoes) ? data.transacoes : [];
    fonteRespondeu('dinheiro', true);

    const entEl = document.getElementById('total-entradas');
    const saiEl = document.getElementById('total-saidas');
    // Entradas/saídas: sempre os últimos 30 dias (bate com o label da UI)
    if (entEl) entEl.textContent = formatBRL(data.entradas);
    if (saiEl) saiEl.textContent = formatBRL(data.saidas);

    const sobraEl = document.getElementById('visao-sobra-valor');
    if (sobraEl) {
      const sobra = Number(data.entradas || 0) - Number(data.saidas || 0);
      sobraEl.textContent = formatBRL(sobra);
      sobraEl.classList.toggle('positivo', sobra >= 0);
      sobraEl.classList.toggle('negativo', sobra < 0);
    }

    // Em conta = só saldo de banco (Open Finance). Nunca usa sobra 30d (causava flash errado).
    aplicarSaldosReais();

    renderTransacoes();
    verificarAnaliseDiaria();
    carregarAlertas();
    atualizarDashboard();
    renderFinDonut();
    if (document.getElementById('fin-invest')?.style.display !== 'none') carregarInvestimentos();
    if (document.getElementById('fin-patrimonio')?.style.display !== 'none') carregarPatrimonio();
    if (document.getElementById('fin-ganhos')?.style.display !== 'none') carregarGanhos();
    aplicarSaldosReais();
  } catch (err) {
    console.error('Erro transações:', err);
    fonteRespondeu('dinheiro', false);
  }
}

/* === Donut + Lista de categorias na Visão Geral (Multicap-style) === */
let _finDonutChart = null;
let _finVisaoMes = 'atual';
let _finVisaoMeses = [];

async function carregarMesesVisao() {
  const sel = document.getElementById('fin-visao-mes');
  if (!sel) return;
  try {
    const res = await fetch('/api/financeiro/stats');
    const data = await res.json();
    if (!res.ok) return;
    const meses = (data.stats || [])
      .map((s) => s.mes)
      .filter((m) => /^\d{4}-\d{2}$/.test(String(m)))
      .sort((a, b) => b.localeCompare(a));
    _finVisaoMeses = meses;
    const atual = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const opts = ['<option value="atual">Mês atual</option>']
      .concat(meses.map((ym) => `<option value="${ym}">${escapeHtml(_fmtYmLabel(ym))}</option>`));
    const prev = sel.value || _finVisaoMes || 'atual';
    sel.innerHTML = opts.join('');
    sel.value = [...sel.options].some((o) => o.value === prev) ? prev : (meses.includes(atual) ? atual : 'atual');
    _finVisaoMes = sel.value || 'atual';
  } catch (_) { /* noop */ }
}

function onTrocarMesVisao() {
  const sel = document.getElementById('fin-visao-mes');
  _finVisaoMes = sel?.value || 'atual';
  renderFinDonut();
}

async function renderFinDonut() {
  const grid = document.getElementById('fin-visao-grid');
  const emptyEl = document.getElementById('fin-cat-empty');
  const card = document.getElementById('fin-donut-card');
  const canvas = document.getElementById('fin-donut-canvas');
  const legend = document.getElementById('fin-donut-legend');
  const totalEl = document.getElementById('fin-donut-total');
  const catList = document.getElementById('fin-cat-list');
  const catTotal = document.getElementById('fin-cat-list-total');
  const catTotalValor = document.getElementById('fin-cat-list-total-valor');
  const mesLabel = document.getElementById('fin-cat-list-mes');
  if (!grid || !card || !canvas || !legend || !totalEl || !catList) return;

  // Rótulo do mês corrente ("agosto de 2026")
  if (mesLabel) {
    const mesRef = (_finVisaoMes && _finVisaoMes !== 'atual')
      ? _finVisaoMes
      : `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    mesLabel.textContent = `${_fmtYmLabel(mesRef)} · sem pagamento de fatura`;
  }

  try {
    // Garante labels do catálogo (senão aparece a chave crua tipo "apostasamigos")
    if (!_catLista.length && typeof carregarCatListaForcado === 'function') {
      await carregarCatListaForcado();
    }
    const ymParam = (_finVisaoMes && _finVisaoMes !== 'atual') ? `?ym=${encodeURIComponent(_finVisaoMes)}` : '';
    const res = await fetch(`/api/financeiro/stats${ymParam}`);
    if (!res.ok) return;
    const data = await res.json();
    const saidas = (data.porCategoria || []).filter(r => r.tipo === 'saida');
    if (!saidas.length) {
      grid.style.display = 'none';
      if (emptyEl) emptyEl.style.display = 'block';
      return;
    }

    // Paleta + labels do catálogo
    const palette = ['#34d399', '#60a5fa', '#fbbf24', '#a78bfa', '#f472b6', '#22d3ee', '#fb923c', '#a1a1aa', '#71717a'];
    const catLabels = _catLista.length ? Object.fromEntries(_catLista.map(c => [c.id || c.chave, c.label])) : {};

    // Normaliza chaves quebradas / sinônimos antes de agregar
    const aliasCat = (raw) => {
      const k = String(raw || 'outros').toLowerCase().trim();
      if (!k || k === 'outro') return 'outros';
      if (/^fatura/.test(k) || k.includes('cartaointer') || k.includes('rotativo')) return 'faturas';
      if (k === 'cs') return 'lazer';
      return k;
    };
    const labelCat = (k) =>
      catLabels[k]
      || (LABELS_DESPESA_CAT && LABELS_DESPESA_CAT[k])
      || ({ faturas: 'Faturas', projetos: 'Projetos', iof: 'IOF', compras: 'Compras', demais: 'Demais' }[k])
      || k;

    // Agrupa por categoria — ignora pagamento de fatura (já contado nas compras do cartão)
    const agrupado = {};
    saidas.forEach(r => {
      const k = aliasCat(r.categoria);
      if (k === 'faturas') return;
      agrupado[k] = (agrupado[k] || 0) + Number(r.total || 0);
    });
    const entries = Object.entries(agrupado).sort((a,b) => b[1] - a[1]);
    const total = entries.reduce((s, [,v]) => s + v, 0);
    if (!total) {
      grid.style.display = 'none';
      if (emptyEl) emptyEl.style.display = 'block';
      return;
    }

    // Donut: top 6. Se sobrar fatia, funde em "outros" (sem duplicar o rótulo) ou "Demais"
    const TOP = 6;
    let dataset = entries.slice(0, TOP).map(([k, v]) => [k, v]);
    if (entries.length > TOP) {
      const resto = entries.slice(TOP).reduce((s, [, v]) => s + v, 0);
      const idxOutros = dataset.findIndex(([k]) => k === 'outros');
      if (idxOutros >= 0) {
        dataset[idxOutros][1] += resto;
      } else {
        dataset.push(['demais', resto]);
      }
    }

    const labels = dataset.map(([k]) => labelCat(k));
    const values = dataset.map(([,v]) => v);
    const colors = dataset.map((_, i) => palette[i % palette.length]);

    grid.style.display = 'grid';
    if (emptyEl) emptyEl.style.display = 'none';
    totalEl.textContent = formatBRL(total);

    // Lista de categorias (todas, não só top 6 — o donut é resumo, a lista é detalhe)
    catList.innerHTML = entries.map(([k, v], i) => {
      const cor = palette[Math.min(i, palette.length - 1)];
      const nome = labelCat(k);
      const catAttr = encodeURIComponent(k);
      return `<div class="fin-cat-row" role="button" tabindex="0" onclick="abrirRevisaoCategoria('${catAttr}')" onkeydown="if(event.key==='Enter')abrirRevisaoCategoria('${catAttr}')" title="Ver e categorizar">
        <span class="dot" style="background:${cor}"></span>
        <span class="name">${escapeHtml(nome)}</span>
        <span class="hint">revisar</span>
        <span class="valor">− ${formatBRL(v)}</span>
      </div>`;
    }).join('');
    if (catTotal && catTotalValor) {
      catTotalValor.textContent = '− ' + formatBRL(total);
      catTotal.style.display = 'flex';
    }

    // Legenda do donut
    legend.innerHTML = dataset.map(([, v], i) => {
      const pct = Math.round((v / total) * 100);
      return `<div class="fin-donut-legend-item">
        <span class="dot" style="background:${colors[i]}"></span>
        <span class="lbl">${escapeHtml(labels[i])}</span>
        <span class="pct">${pct}%</span>
      </div>`;
    }).join('');

    // Chart
    if (_finDonutChart) _finDonutChart.destroy();
    _finDonutChart = new Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{
          data: values,
          backgroundColor: colors,
          borderWidth: 0,
          hoverOffset: 4
        }]
      },
      options: {
        responsive: false,
        cutout: '78%',
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#18181B',
            titleColor: '#fff',
            bodyColor: '#fff',
            borderColor: 'rgba(255,255,255,0.08)',
            borderWidth: 1,
            padding: 8,
            displayColors: false,
            callbacks: {
              label: (ctx) => `${ctx.label}: ${formatBRL(ctx.parsed)}`
            }
          }
        }
      }
    });
  } catch (e) {
    console.error('Erro donut fin:', e);
  }
}

function _isInvestimentoCat(cat) {
  const c = String(cat || '').toLowerCase();
  return c.includes('invest') || c.includes('acao') || c.includes('ações') || c.includes('cripto') || c.includes('tesouro') || c.includes('cdb');
}

function carregarInvestimentos() {
  const painel = document.getElementById('painel-investimentos');
  if (!painel) return;
  const txs = (allTransactions || []).filter((t) => _isInvestimentoCat(t.categoria));
  const entradas = txs.filter((t) => t.tipo === 'entrada').reduce((s, t) => s + Number(t.valor || 0), 0);
  const saidas = txs.filter((t) => t.tipo === 'saida').reduce((s, t) => s + Number(t.valor || 0), 0);
  const saldo = entradas - saidas;
  painel.innerHTML = `
    <div class="panel">
      <div class="panel-header"><h3>Investimentos</h3></div>
      <p class="page-subtitle" style="margin-bottom:14px;">Resumo por transações categorizadas como investimento.</p>
      <div class="despesas-resumo" style="margin-bottom:0;">
        <div class="despesas-kpi"><span class="label">Movimentações</span><span class="valor">${txs.length}</span></div>
        <div class="despesas-kpi ok"><span class="label">Entradas</span><span class="valor">${formatBRL(entradas)}</span></div>
        <div class="despesas-kpi atrasado"><span class="label">Saídas</span><span class="valor">${formatBRL(saidas)}</span></div>
        <div class="despesas-kpi ${saldo >= 0 ? 'ok' : 'atrasado'}"><span class="label">Saldo</span><span class="valor">${formatBRL(saldo)}</span></div>
      </div>
    </div>
  `;
}

function carregarPatrimonio() {
  const painel = document.getElementById('painel-patrimonio');
  if (!painel) return;
  const saldoContaTxt = document.getElementById('saldo-total')?.textContent || 'R$ 0,00';
  const investTx = (allTransactions || []).filter((t) => _isInvestimentoCat(t.categoria));
  const investSaldo = investTx.filter((t) => t.tipo === 'entrada').reduce((s, t) => s + Number(t.valor || 0), 0)
    - investTx.filter((t) => t.tipo === 'saida').reduce((s, t) => s + Number(t.valor || 0), 0);
  painel.innerHTML = `
    <div class="panel">
      <div class="panel-header"><h3>Patrimônio</h3></div>
      <p class="page-subtitle" style="margin-bottom:14px;">Visão consolidada simples (caixa + saldo de investimentos).</p>
      <div class="despesas-resumo" style="margin-bottom:0;">
        <div class="despesas-kpi"><span class="label">Em conta (PF)</span><span class="valor">${escapeHtml(saldoContaTxt)}</span></div>
        <div class="despesas-kpi"><span class="label">Investimentos</span><span class="valor">${formatBRL(investSaldo)}</span></div>
        <div class="despesas-kpi ${investSaldo >= 0 ? 'ok' : 'atrasado'}"><span class="label">Total estimado</span><span class="valor">${formatBRL((parseBRL(saldoContaTxt) || 0) + investSaldo)}</span></div>
        <div class="despesas-kpi"><span class="label">Obs</span><span class="valor">MVP</span></div>
      </div>
    </div>
  `;
}

function parseBRL(txt) {
  const n = String(txt || '').replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
  const v = Number(n);
  return Number.isFinite(v) ? v : 0;
}

async function abrirRevisaoCategoria(catEncoded) {
  const cat = decodeURIComponent(catEncoded || 'outros');
  const modal = document.getElementById('modal-revisar-cat');
  const lista = document.getElementById('revisar-cat-lista');
  const titulo = document.getElementById('revisar-cat-titulo');
  const sub = document.getElementById('revisar-cat-sub');
  if (!modal || !lista) return;

  const nome = (_catLista.find(c => c.id === cat)?.label)
    || (LABELS_DESPESA_CAT && LABELS_DESPESA_CAT[cat])
    || cat;
  if (titulo) titulo.textContent = nome;
  if (sub) sub.textContent = 'Carregando…';
  lista.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Carregando lançamentos…</p>';
  modal.style.display = 'flex';

  if (!_catLista.length) {
    try {
      const l = await fetch('/api/categorias/lista').then(r => r.json());
      _catLista = l.categorias || [];
    } catch (_) { /* ignore */ }
  }

  try {
    const ym = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const res = await fetch(`/api/financeiro/categoria/${encodeURIComponent(cat)}?ym=${ym}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.erro || 'Erro');
    if (sub) {
      sub.textContent = `${data.qtd || 0} lançamentos · ${formatBRL(data.total || 0)} neste mês. Categorize uma vez e o app aprende pro futuro.`;
    }
    const grupos = data.grupos || [];
    if (!grupos.length) {
      lista.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Nada nesta categoria neste mês.</p>';
      return;
    }
    lista.innerHTML = grupos.map((g, idx) => {
      const ids = (g.transacoes || []).map(t => t.id).filter(Boolean);
      const idsJson = JSON.stringify(ids).replace(/"/g, '&quot;');
      const exemploEsc = JSON.stringify(g.exemplo || '').replace(/"/g, '&quot;');
      const inputId = `rev-cat-${idx}`;
      const txs = (g.transacoes || []).slice(0, 4).map(t => {
        const dt = t.data
          ? new Date(t.data + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
          : '—';
        return `<div style="display:flex; justify-content:space-between; gap:8px; font-size:11px; color:var(--text-muted); padding:2px 0;">
          <span>${dt} · ${escapeHtml(t.banco || '')}</span>
          <span>−${formatBRL(t.valor)}</span>
        </div>`;
      }).join('');
      const mais = (g.transacoes || []).length > 4
        ? `<div style="font-size:11px; color:var(--text-muted);">+ ${(g.transacoes || []).length - 4} outra(s)</div>`
        : '';
      return `
        <div class="revisar-cat-card" data-chave="${escapeHtml(g.chave)}" style="background:var(--surface); border:1px solid var(--border); border-radius:10px; padding:12px; margin-bottom:10px;">
          <div style="display:flex; justify-content:space-between; gap:10px; margin-bottom:8px;">
            <div style="font-size:13px; font-weight:500; min-width:0;">${escapeHtml(limparDescricao(g.exemplo).slice(0, 52))}</div>
            <div style="font-size:12px; color:var(--text-muted); white-space:nowrap;">${g.qtd}× · ${formatBRL(g.total)}</div>
          </div>
          <div style="margin-bottom:8px;">${txs}${mais}</div>
          <div style="display:flex; gap:8px; align-items:stretch;">
            ${_catAutocompleteHtml(inputId, cat === 'outros' ? '' : cat)}
            <button type="button" class="btn-primary" style="padding:6px 12px; font-size:12px; white-space:nowrap;"
              onclick="aplicarRevisaoCategoria('${escapeHtml(g.chave)}', ${exemploEsc}, '${inputId}', ${idsJson})">Aplicar</button>
          </div>
        </div>`;
    }).join('');
  } catch (e) {
    if (sub) sub.textContent = '';
    lista.innerHTML = `<p style="color:var(--danger); font-size:13px;">${escapeHtml(e.message)}</p>`;
  }
}

function fecharRevisaoCategoria() {
  const modal = document.getElementById('modal-revisar-cat');
  if (modal) modal.style.display = 'none';
}

async function aplicarRevisaoCategoria(chave, exemplo, inputId, ids) {
  const el = document.getElementById(inputId);
  if (!el) return;
  const categoria = await _catResolver(el.value);
  if (!categoria) {
    toast('Escolha ou digite uma categoria', 'error');
    el.focus();
    return;
  }
  try {
    const res = await fetch('/api/categorias/aprender', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chave, categoria, exemplo, ids: ids || [] })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.erro || 'Erro');
    toast(`Aplicado em ${data.aplicadas || 0} lançamento(s)`, 'success');
    await renderFinDonut();
    // Recarrega o modal na categoria atual do título se ainda for outros, senão fecha
    const titulo = document.getElementById('revisar-cat-titulo')?.textContent || '';
    if (/outros/i.test(titulo)) abrirRevisaoCategoria('outros');
    else fecharRevisaoCategoria();
  } catch (e) {
    toast(e.message || 'Erro ao aplicar', 'error');
  }
}

// Popula os selects de conta/categoria com base nos dados atuais (chamado no render)
function _preencherFinSelects() {
  const selConta = document.getElementById('fin-conta');
  const selCat = document.getElementById('fin-categoria');
  if (!selConta || !selCat) return;

  const contasMap = {};
  if (_contasData && _contasData.contas) {
    _contasData.contas.forEach(b => {
      b.accounts.forEach(a => { contasMap[a.account_id] = b.apelido + (a.tipo === 'CREDIT' ? ' · Cartão' : ''); });
    });
  }
  const contasList = Object.entries(contasMap);
  const valorAtualConta = selConta.value;
  selConta.innerHTML = '<option value="todas">Qualquer conta</option>' +
    '<option value="manual">Adicionadas manualmente</option>' +
    contasList.map(([id, nome]) => `<option value="${id}">${escapeHtml(nome)}</option>`).join('');
  if (valorAtualConta && [...selConta.options].some(o => o.value === valorAtualConta)) selConta.value = valorAtualConta;

  const catsPresentes = new Set(allTransactions.map(t => t.categoria || 'outros'));
  const valorAtualCat = selCat.value;
  const labels = _catLista.length ? Object.fromEntries(_catLista.map(c => [c.id, c.label])) : {};
  selCat.innerHTML = '<option value="todas">Qualquer categoria</option>' +
    [...catsPresentes].sort().map(c => `<option value="${c}">${escapeHtml(labels[c] || c)}</option>`).join('');
  if (valorAtualCat && [...selCat.options].some(o => o.value === valorAtualCat)) selCat.value = valorAtualCat;
}

function _dataMinima(periodo) {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  if (periodo === '7d') { const d = new Date(hoje); d.setDate(d.getDate() - 7); return d; }
  if (periodo === '30d') { const d = new Date(hoje); d.setDate(d.getDate() - 30); return d; }
  if (periodo === 'mes') return new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  if (periodo === 'mes-passado') return new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
  if (periodo === 'ano') return new Date(hoje.getFullYear(), 0, 1);
  return null;
}
function _dataMaxima(periodo) {
  const hoje = new Date();
  if (periodo === 'mes-passado') { const d = new Date(hoje.getFullYear(), hoje.getMonth(), 1); d.setMilliseconds(-1); return d; }
  return null;
}

// =====================
//  EXTRATO
// =====================
let _extratoPeriodo = '30d';
let _extratoBuscaTimer = null;
let _extratoContasCache = null;

function extratoRangeFromPeriodo(periodo) {
  const hoje = new Date();
  const ymd = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  const to = ymd(hoje);
  if (periodo === '7d') {
    const d = new Date(hoje); d.setDate(d.getDate() - 7);
    return { from: ymd(d), to };
  }
  if (periodo === '30d') {
    const d = new Date(hoje); d.setDate(d.getDate() - 30);
    return { from: ymd(d), to };
  }
  if (periodo === 'mes') {
    return { from: ymd(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), to };
  }
  if (periodo === 'mes-passado') {
    const ini = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
    const fim = new Date(hoje.getFullYear(), hoje.getMonth(), 0);
    return { from: ymd(ini), to: ymd(fim) };
  }
  const de = document.getElementById('extrato-de')?.value;
  const ate = document.getElementById('extrato-ate')?.value;
  return { from: de || ymd(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), to: ate || to };
}

function extratoSetPeriodo(periodo) {
  _extratoPeriodo = periodo;
  document.querySelectorAll('#extrato-periodo-chips .extrato-chip').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-periodo') === periodo);
  });
  const datas = document.getElementById('extrato-datas');
  if (datas) datas.hidden = periodo !== 'custom';
  if (periodo === 'custom') {
    const range = extratoRangeFromPeriodo('mes');
    const de = document.getElementById('extrato-de');
    const ate = document.getElementById('extrato-ate');
    if (de && !de.value) de.value = range.from;
    if (ate && !ate.value) ate.value = range.to;
  }
  carregarExtrato();
}

function extratoBuscaDebounced() {
  clearTimeout(_extratoBuscaTimer);
  _extratoBuscaTimer = setTimeout(() => carregarExtrato(), 280);
}

function _preencherExtratoContas(contas) {
  const sel = document.getElementById('extrato-conta');
  if (!sel) return;
  const atual = sel.value || 'todas';
  const opts = [
    '<option value="todas">Todas as contas</option>',
    '<option value="manual">Só manuais</option>'
  ];
  (contas || []).forEach((c) => {
    opts.push(`<option value="${escapeHtml(c.account_id)}">${escapeHtml(c.label || c.banco)}</option>`);
  });
  sel.innerHTML = opts.join('');
  if ([...sel.options].some((o) => o.value === atual)) sel.value = atual;
}

function extratoYmd(value) {
  if (!value) return '';
  if (typeof value === 'string') {
    const m = value.match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  }
  const s = String(value);
  const m = s.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function extratoLabelDia(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return 'Sem data';
  const d = new Date(`${ymd}T12:00:00`);
  if (Number.isNaN(d.getTime())) return ymd;
  const hoje = extratoYmd(new Date());
  const ontemD = new Date();
  ontemD.setDate(ontemD.getDate() - 1);
  const ontem = extratoYmd(ontemD);
  if (ymd === hoje) return 'Hoje';
  if (ymd === ontem) return 'Ontem';
  return d.toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'short'
  });
}

function extratoLimparDesc(raw) {
  let s = String(raw || '').trim();
  if (!s) return '(sem descrição)';
  s = s
    .replace(/^PIX\s+ENVIADO(\s+INTERNO)?\s*-\s*/i, '')
    .replace(/^PIX\s+RECEBIDO(\s+INTERNO)?\s*-\s*/i, '')
    .replace(/^PIX\s+DEVOLUCAO\s+RECEBIDA\s*-\s*/i, 'Devolução · ')
    .replace(/^Cp\s*:\s*\d+-?/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return s || '(sem descrição)';
}

function extratoLabelCat(cat) {
  const id = cat || 'outros';
  if (typeof labelDespesaCat === 'function') {
    const known = LABELS_DESPESA_CAT && LABELS_DESPESA_CAT[id];
    if (known) return known;
  }
  const map = {
    assinaturas: 'Assinaturas',
    contas_fixas: 'Contas fixas',
    projetos: 'Projetos',
    faturas: 'Faturas',
    saude: 'Saúde',
    alimentacao: 'Alimentação',
    transporte: 'Transporte',
    lazer: 'Lazer',
    iof: 'IOF',
    barbeiro: 'Barbeiro',
    outros: 'Outros',
    outro: 'Outros'
  };
  return map[id] || id.replace(/_/g, ' ');
}

async function carregarExtrato() {
  const lista = document.getElementById('lista-extrato');
  const resumoEl = document.getElementById('extrato-resumo');
  const periodoEl = document.getElementById('extrato-periodo-label');
  if (!lista) return;

  const range = extratoRangeFromPeriodo(_extratoPeriodo);
  const conta = document.getElementById('extrato-conta')?.value || 'todas';
  const tipo = document.getElementById('extrato-tipo')?.value || '';
  const q = (document.getElementById('extrato-busca')?.value || '').trim();

  const params = new URLSearchParams({ from: range.from, to: range.to, limit: '1500' });
  if (conta === 'manual') params.set('account_id', 'manual');
  else if (conta && conta !== 'todas') params.set('account_id', conta);
  if (tipo) params.set('tipo', tipo);
  if (q) params.set('q', q);

  if (periodoEl) {
    const fmt = (ymd) => {
      if (!ymd) return '—';
      const [y, m, d] = ymd.split('-');
      return `${d}/${m}/${y}`;
    };
    periodoEl.textContent = `${fmt(range.from)} a ${fmt(range.to)}`;
  }

  lista.innerHTML = '<div class="extrato-loading">Carregando extrato…</div>';
  try {
    const res = await fetch(`/api/financeiro/extrato?${params}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.erro || 'Erro ao carregar extrato');
    _extratoContasCache = data.contas || [];
    _preencherExtratoContas(_extratoContasCache);
    renderExtrato(data);
  } catch (e) {
    if (resumoEl) resumoEl.innerHTML = '';
    lista.innerHTML = `<div class="extrato-empty">${escapeHtml(e.message)}</div>`;
  }
}

function renderExtrato(data) {
  const lista = document.getElementById('lista-extrato');
  const resumoEl = document.getElementById('extrato-resumo');
  if (!lista) return;

  const r = data.resumo || {};
  const saldo = Number(r.saldo || 0);
  if (resumoEl) {
    resumoEl.innerHTML = `
      <div class="extrato-kpi">
        <span class="label">Movimentações</span>
        <span class="valor">${r.qtd || 0}</span>
      </div>
      <div class="extrato-kpi ok">
        <span class="label">Entradas</span>
        <span class="valor">${formatBRL(r.entradas || 0)}</span>
      </div>
      <div class="extrato-kpi saida">
        <span class="label">Saídas</span>
        <span class="valor">${formatBRL(r.saidas || 0)}</span>
      </div>
      <div class="extrato-kpi ${saldo >= 0 ? 'ok' : 'saida'}">
        <span class="label">Resultado</span>
        <span class="valor">${formatBRL(saldo)}</span>
      </div>
    `;
  }

  const movs = data.movimentacoes || [];
  if (!movs.length) {
    lista.innerHTML = '<div class="extrato-empty">Nenhuma movimentação nesse período ou conta.</div>';
    return;
  }

  const porDia = {};
  movs.forEach((m) => {
    const dia = extratoYmd(m.data) || 'sem-data';
    if (!porDia[dia]) porDia[dia] = [];
    porDia[dia].push(m);
  });

  const dias = Object.keys(porDia).sort((a, b) => b.localeCompare(a));
  lista.innerHTML = dias.map((dia) => {
    const itens = porDia[dia];
    const diaEnt = itens.filter((t) => t.tipo === 'entrada').reduce((s, t) => s + Math.abs(Number(t.valor) || 0), 0);
    const diaSai = itens.filter((t) => t.tipo === 'saida').reduce((s, t) => s + Math.abs(Number(t.valor) || 0), 0);
    const diaNet = diaEnt - diaSai;
    const rows = itens.map((t) => {
      const sinal = t.tipo === 'entrada' ? '+' : '−';
      const banco = t.account_id
        ? `${t.banco || 'Banco'}${t.conta_tipo === 'CREDIT' ? ' · cartão' : ''}`
        : 'Manual';
      const cat = extratoLabelCat(t.categoria);
      const desc = extratoLimparDesc(t.descricao);
      const terceiro = t.pago_terceiro && t.terceiro_nome
        ? `<span class="extrato-terceiro" title="Pagamento por terceiro">👤 ${escapeHtml(t.terceiro_nome)}</span><span class="sep">·</span>`
        : '';
      return `
        <div class="extrato-item ${t.tipo}">
          <span class="extrato-dot" aria-hidden="true"></span>
          <div class="extrato-item-info">
            <div class="extrato-item-desc" title="${escapeHtml(t.descricao || '')}">${escapeHtml(desc)}</div>
            <div class="extrato-item-meta">
              ${terceiro}
              <span>${escapeHtml(banco)}</span>
              <span class="sep">·</span>
              <span>${escapeHtml(cat)}</span>
            </div>
          </div>
          <div class="extrato-item-valor ${t.tipo}">${sinal}${formatBRL(Math.abs(Number(t.valor) || 0))}</div>
        </div>`;
    }).join('');
    return `
      <section class="extrato-dia">
        <header class="extrato-dia-head">
          <h4>${escapeHtml(extratoLabelDia(dia))}</h4>
          <span class="extrato-dia-net ${diaNet >= 0 ? 'ok' : 'saida'}">${diaNet >= 0 ? '+' : '−'}${formatBRL(Math.abs(diaNet))}</span>
        </header>
        <div class="extrato-dia-lista">${rows}</div>
      </section>`;
  }).join('');
}

function atualizarFinFiltros() { renderTransacoes(); }
function limparFinFiltros() {
  const busca = document.getElementById('fin-busca'); if (busca) busca.value = '';
  const p = document.getElementById('fin-periodo'); if (p) p.value = '30d';
  const c = document.getElementById('fin-conta'); if (c) c.value = 'todas';
  const cat = document.getElementById('fin-categoria'); if (cat) cat.value = 'todas';
  currentFinFilter = 'todas';
  document.querySelectorAll('.filter-btn[data-fin-filter]').forEach(b => b.classList.toggle('active', b.getAttribute('data-fin-filter') === 'todas'));
  renderTransacoes();
}

function renderTransacoes() {
  const lista = document.getElementById('lista-transacoes');
  const empty = document.getElementById('empty-financeiro');
  if (!lista) return;

  _preencherFinSelects();

  const busca = (document.getElementById('fin-busca')?.value || '').toLowerCase().trim();
  const periodo = document.getElementById('fin-periodo')?.value || '30d';
  const contaSel = document.getElementById('fin-conta')?.value || 'todas';
  const catSel = document.getElementById('fin-categoria')?.value || 'todas';
  const dtMin = _dataMinima(periodo);
  const dtMax = _dataMaxima(periodo);

  let filtered = [...allTransactions];
  if (currentFinFilter === 'entrada') filtered = filtered.filter(t => t.tipo === 'entrada');
  else if (currentFinFilter === 'saida') filtered = filtered.filter(t => t.tipo === 'saida');
  if (busca) filtered = filtered.filter(t => (t.descricao || '').toLowerCase().includes(busca));
  if (dtMin) filtered = filtered.filter(t => new Date(t.data) >= dtMin);
  if (dtMax) filtered = filtered.filter(t => new Date(t.data) <= dtMax);
  if (contaSel === 'manual') filtered = filtered.filter(t => !t.account_id);
  else if (contaSel !== 'todas') filtered = filtered.filter(t => t.account_id === contaSel);
  if (catSel !== 'todas') filtered = filtered.filter(t => (t.categoria || 'outros') === catSel);

  if (filtered.length === 0) {
    lista.innerHTML = '';
    if (empty) empty.style.display = allTransactions.length === 0 ? 'block' : 'none';
    if (allTransactions.length > 0) {
      lista.innerHTML = `<div class="mini-item-empty">Nenhuma transação com esses filtros</div>`;
    }
  } else {
    if (empty) empty.style.display = 'none';
    const catIcons = {
      alimentacao: '🍔', transporte: '🚗', moradia: '🏠', lazer: '🎮',
      saude: '💊', salario: '💼', freelance: '💻', outros: '📦'
    };
    // Total dos filtros aplicados (mostra no topo pra contextualizar o filtro)
    const entradasSel = filtered.filter(t => t.tipo === 'entrada').reduce((s, t) => s + parseFloat(t.valor), 0);
    const saidasSel = filtered.filter(t => t.tipo === 'saida').reduce((s, t) => s + parseFloat(t.valor), 0);
    const cabecalho = `
      <li style="background:rgba(255,255,255,0.03); border-radius:8px; padding:8px 12px; margin-bottom:6px; display:flex; justify-content:space-between; font-size:12px;">
        <span style="color:var(--text-muted);">${filtered.length} transação(ões) filtradas</span>
        <span>
          <span style="color:var(--success);">+${formatBRL(entradasSel)}</span>
          <span style="color:var(--text-muted); margin:0 6px;">·</span>
          <span style="color:var(--danger);">−${formatBRL(saidasSel)}</span>
          <span style="color:var(--text-muted); margin:0 6px;">·</span>
          <span style="font-weight:600;">${formatBRL(entradasSel - saidasSel)}</span>
        </span>
      </li>`;
    lista.innerHTML = cabecalho + filtered.map(t => {
      const simbolo = t.tipo === 'entrada' ? '+' : '-';
      const data = new Date(t.data).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
      const cat = t.categoria || 'outros';
      return `
        <li class="transaction-item ${t.tipo}">
          <div class="transaction-info">
            <div class="transaction-desc">${escapeHtml(t.descricao || '(sem descrição)')}</div>
            <div class="transaction-meta">
              <span class="transaction-cat" onclick="editarCategoriaTx('${t.id}','${cat}')" title="Alterar categoria só desta transação" style="cursor:pointer; text-decoration:underline dotted; text-decoration-color:var(--text-muted);">${catIcons[cat] || '📦'} ${cat}</span>
              <span>${data}</span>
            </div>
          </div>
          <span class="transaction-valor">${simbolo} ${formatBRL(Math.abs(t.valor))}</span>
          <button class="btn-delete" onclick="deletarTransacao('${t.id}')" title="Deletar">✕</button>
        </li>
      `;
    }).join('');
  }
}

/* === Modal Nova Transação === */
function abrirModalNovaTransacao() {
  const m = document.getElementById('modal-nova-transacao');
  if (m) { m.style.display = 'flex'; setTimeout(() => document.getElementById('valor-transacao')?.focus(), 100); }
}
function fecharModalNovaTransacao() {
  const m = document.getElementById('modal-nova-transacao');
  if (m) m.style.display = 'none';
}
/* === Toggle Filtros avançados === */
function toggleFinFiltros() {
  const el = document.getElementById('fin-filtros');
  const btn = document.getElementById('btn-toggle-filtros');
  if (!el) return;
  const aberto = el.style.display === 'flex';
  el.style.display = aberto ? 'none' : 'flex';
  if (btn) btn.textContent = aberto ? 'Filtros' : 'Fechar filtros';
}

async function adicionarTransacao() {
  const tipo = document.getElementById('tipo-transacao').value;
  const valor = parseFloat(document.getElementById('valor-transacao').value);
  const descricao = document.getElementById('desc-transacao').value.trim();
  const categoria = document.getElementById('categoria-transacao').value;

  if (!valor || valor <= 0) {
    toast('Digite um valor válido', 'error');
    return;
  }

  try {
    await fetch('/api/financeiro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo, valor, descricao, categoria })
    });
    document.getElementById('valor-transacao').value = '';
    document.getElementById('desc-transacao').value = '';
    toast(`${tipo === 'entrada' ? 'Entrada' : 'Saída'} registrada`);
    carregarTransacoes();
  } catch (err) {
    toast('Erro ao adicionar', 'error');
  }
}

// Edita SÓ a categoria desta transação (não vira regra pras futuras)
async function editarCategoriaTx(id, atual) {
  await carregarCatLista();
  const r = await promptModal({
    titulo: 'Alterar categoria desta transação',
    campos: [{ name: 'cat', label: 'Nova categoria (só nesta transação, não vira regra)', valor: atual }]
  });
  if (!r) return;
  const nova = await _catResolver(r.cat);
  if (!nova) return;
  if (nova === atual) return;
  try {
    const res = await fetch(`/api/financeiro/${id}/categoria`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categoria: nova })
    });
    if (!res.ok) { await toastErro(res, 'Erro ao alterar categoria'); return; }
    toast('Categoria alterada', 'success');
    carregarFinanceiro();
  } catch (e) { toast('Erro: ' + (e.message || 'sem conexão'), 'error'); }
}

async function deletarTransacao(id) {
  const ok = await confirmModal('Essa transação será removida.', 'Deletar transação?', '💸');
  if (!ok) return;
  try {
    await fetch(`/api/financeiro/${id}`, { method: 'DELETE' });
    toast('Transação removida', 'info');
    carregarTransacoes();
  } catch (err) {
    toast('Erro ao deletar', 'error');
  }
}

document.querySelectorAll('.filter-btn[data-fin-filter]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-btn[data-fin-filter]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentFinFilter = btn.getAttribute('data-fin-filter');
    renderTransacoes();
  });
});

// =====================
//  ALARMES
// =====================
async function carregarAlarmes() {
  try {
    const res = await fetch('/api/alarmes');
    allAlarms = await res.json();
    renderAlarmes();
    atualizarDashboard();
  } catch (err) {
    console.error('Erro alarmes:', err);
  }
}

// Verificador de notificações (a cada minuto)
let ultimoVerificadorHora = null;
setInterval(() => {
  const agora = new Date();
  const horaAtual = `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`;

  // Verificar alarmes
  allAlarms.forEach(alarme => {
    if (alarme.ativo && alarme.hora === horaAtual && alarme.hora !== ultimoVerificadorHora) {
      notificarAlarme(alarme);
    }
  });

  ultimoVerificadorHora = horaAtual;
}, 30000); // A cada 30 segundos

function renderAlarmes() {
  const lista = document.getElementById('lista-alarmes');
  const empty = document.getElementById('empty-alarmes');

  if (allAlarms.length === 0) {
    lista.innerHTML = '';
    empty.style.display = 'block';
    return;
  }

  empty.style.display = 'none';
  const repLabels = {
    uma_vez: 'Uma vez', diario: 'Todo dia', semanal: 'Semanal', mensal: 'Mensal'
  };

  lista.innerHTML = allAlarms.map(a => `
    <li class="alarm-item">
      <div class="alarm-hora">${a.hora}</div>
      <div class="alarm-info">
        <div class="alarm-msg">${escapeHtml(a.mensagem)}</div>
        <div class="alarm-rep">${repLabels[a.repeticao] || 'Todo dia'}</div>
      </div>
      <button class="btn-delete" onclick="deletarAlarme('${a.id}')" title="Deletar">✕</button>
    </li>
  `).join('');
}

async function adicionarAlarme() {
  const hora = document.getElementById('hora-alarme').value;
  const mensagem = document.getElementById('msg-alarme').value.trim();
  const repeticao = document.getElementById('repeticao-alarme').value;

  if (!hora || !mensagem) {
    toast('Preencha hora e mensagem', 'error');
    return;
  }

  try {
    await fetch('/api/alarmes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hora, mensagem, repeticao })
    });
    document.getElementById('hora-alarme').value = '';
    document.getElementById('msg-alarme').value = '';
    toast('Alarme criado');
    carregarAlarmes();
  } catch (err) {
    toast('Erro ao adicionar', 'error');
  }
}

async function deletarAlarme(id) {
  const ok = await confirmModal('O alarme será removido permanentemente.', 'Deletar alarme?', '⏰');
  if (!ok) return;
  try {
    await fetch(`/api/alarmes/${id}`, { method: 'DELETE' });
    toast('Alarme removido', 'info');
    carregarAlarmes();
  } catch (err) {
    toast('Erro ao deletar', 'error');
  }
}

// =====================
//  STATS / HISTÓRICO
// =====================
async function carregarStats() {
  try {
    const res = await fetch('/api/tasks/stats?completo=1');
    const data = await res.json();
    if (!res.ok) throw new Error(data.erro || 'stats');
    renderStats(data);
  } catch (err) {
    console.error('Erro stats:', err);
    fonteRespondeu('historico', false);
  }
}

function renderStats(data) {
  const r = data.resumo || {};
  _chartHistoricoFull = data.historico || [];
  fonteRespondeu('historico', true);
  avisarPaineis();
  if (typeof _atualizarDeltasKPI === 'function') {
    const hoje = hojeLocal();
    const tarefasHoje = (allTasks || []).filter(t => t.data_reset && String(t.data_reset).split('T')[0] === hoje);
    _atualizarDeltasKPI(tarefasHoje.filter(t => t.concluida).length, tarefasHoje.length);
  }
  const elConc = document.getElementById('stats-concluidas');
  const elTaxa = document.getElementById('stats-taxa');
  const elMedia = document.getElementById('stats-media');
  const elMelhorTaxa = document.getElementById('stats-melhor-taxa');
  if (elConc) elConc.textContent = r.totalConcluidas || 0;
  if (elTaxa) elTaxa.textContent = r.taxaMedia || 0;
  _numerosDoGrafico();
  if (elMedia) elMedia.textContent = r.mediaPorDia || 0;
  if (elMelhorTaxa) elMelhorTaxa.textContent = `${Math.round(r.melhorDia?.taxa || 0)}%`;

  if (r.melhorDia?.data) {
    const d = new Date(String(r.melhorDia.data).slice(0, 10) + 'T12:00:00');
    const el = document.getElementById('stats-melhor-dia');
    if (el) {
      el.textContent = `Melhor: ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}`;
    }
  }

  renderChartBars(filterHistoricoPorPeriodo(_chartHistoricoFull, getChartPeriodo()));
  renderHorizontalBars('chart-categorias', data.categorias || {}, 'cat');
  renderHorizontalBars('chart-prioridades', data.prioridades || {}, 'pri');
}

let _rankingDiaEu = null;

async function carregarRankingDia() {
  const listEl = document.getElementById('dash-ranking-list');
  const liderEl = document.getElementById('dash-ranking-lider');
  try {
    const res = await fetch('/api/ranking/dia');
    if (!res.ok) throw new Error('ranking');
    const data = await res.json();
    const jogadores = data.jogadores || [];
    const eu = jogadores.find((j) => j.eu) || null;
    _rankingDiaEu = eu;
    fonteRespondeu('ranking', true);
    avisarPaineis({ ranking: data });
    if (typeof atualizarTopbarJornada === 'function') {
      atualizarTopbarJornada(eu ? eu.concluidas : 0, eu ? eu.total : 0, { ranking: true });
    }
    if (!listEl) return;
    if (!jogadores.length) {
      if (listEl) listEl.innerHTML = '<div class="ranking-empty">Ninguém na ofensiva ainda</div>';
      if (liderEl) liderEl.textContent = '';
      return;
    }
    if (listEl) {
      listEl.innerHTML = jogadores.map((j, i) => {
      const pct = j.total > 0 ? j.pct : 0;
      const cor = j.cor || '#f97316';
      const trofeu = i === 0 && j.concluidas > 0 ? ' 🏆' : '';
      const euCls = j.eu ? ' ranking-row-eu' : '';
      return `<div class="ranking-row${euCls}">
        <div class="ranking-row-head">
          <span class="ranking-nome" style="--rank-cor:${cor}">${escapeHtml(j.nome)}${trofeu}</span>
          <span class="ranking-score"><span class="ranking-pct">${pct}%</span><span class="ranking-qty">${j.concluidas}/${j.total}</span></span>
        </div>
        <div class="ranking-bar"><div class="ranking-bar-fill" style="width:${pct}%; background:${cor}"></div></div>
      </div>`;
    }).join('');
    }
    if (liderEl) {
      const l = data.lider;
      const euLider = jogadores[0]?.eu;
      if (!l) liderEl.textContent = '';
      else if (l.empate) liderEl.textContent = 'Empate na liderança';
      else if (l.diffPct > 0 && l.nome) {
        const diffTxt = l.diffPct === 1 ? '1 ponto na frente' : `${l.diffPct} pontos na frente`;
        liderEl.textContent = euLider ? `Você está ${diffTxt}` : `${l.nome} está ${diffTxt}`;
      } else liderEl.textContent = '';
    }
  } catch (err) {
    fonteRespondeu('ranking', false);
    if (listEl) listEl.innerHTML = '<div class="ranking-empty">Erro ao carregar ranking</div>';
    if (liderEl) liderEl.textContent = '';
  }
}

let _histOfensivaPeriodo = '30d';
let _histOfensivaChart = null;

function setHistOfensivaPeriodo(periodo) {
  _histOfensivaPeriodo = periodo || '30d';
  document.querySelectorAll('[data-hist-ofensiva]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-hist-ofensiva') === _histOfensivaPeriodo);
  });
  carregarRankingHistorico();
}

async function carregarRankingHistorico() {
  const listEl = document.getElementById('hist-ofensiva-list');
  const resumoEl = document.getElementById('hist-ofensiva-resumo');
  const canvas = document.getElementById('hist-ofensiva-chart');
  if (!listEl || !canvas) return;

  listEl.innerHTML = '<div class="ranking-empty">Carregando…</div>';
  if (resumoEl) resumoEl.textContent = '';

  try {
    const res = await fetch(`/api/ranking/historico?periodo=${encodeURIComponent(_histOfensivaPeriodo)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.erro || 'Erro ao carregar ofensiva');

    renderRankingHistoricoChart(data);
    renderRankingHistoricoList(data);

    if (resumoEl) {
      const p = data.periodo || {};
      const deFmt = p.de ? new Date(`${p.de}T12:00:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }) : '';
      const ateFmt = p.ate ? new Date(`${p.ate}T12:00:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      const l = data.lider;
      let extra = '';
      if (l && l.diffPontos > 0 && l.nome) {
        const euLider = (data.jogadores || [])[0]?.eu;
        extra = euLider
          ? ` · Você lidera com ${l.diffPontos} pts de vantagem`
          : ` · ${l.nome} lidera (+${l.diffPontos} pts)`;
      }
      const hojePts = _rankingDiaEu ? (_rankingDiaEu.pct || 0) : null;
      const hojeTxt = hojePts != null ? `Hoje: ${hojePts} pts · ` : '';
      resumoEl.textContent = `${hojeTxt}${deFmt} a ${ateFmt} · ${p.dias || 0} dia(s) no período${extra}`;
    }
  } catch (err) {
    listEl.innerHTML = `<div class="ranking-empty">${escapeHtml(err.message || 'Erro ao carregar')}</div>`;
    if (_histOfensivaChart) {
      _histOfensivaChart.destroy();
      _histOfensivaChart = null;
    }
  }
}

function renderRankingHistoricoChart(data) {
  const canvas = document.getElementById('hist-ofensiva-chart');
  if (!canvas) return;

  const jogadores = (data.jogadores || []).filter((j) => j.pontos > 0 || j.dias > 0);
  if (!jogadores.length) {
    if (_histOfensivaChart) {
      _histOfensivaChart.destroy();
      _histOfensivaChart = null;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }

  const labels = jogadores.map((j) => j.nome);
  const pontos = jogadores.map((j) => j.pontos);
  const cores = jogadores.map((j) => j.cor || CHART_ACCENT);

  if (_histOfensivaChart) {
    _histOfensivaChart.data.labels = labels;
    _histOfensivaChart.data.datasets[0].data = pontos;
    _histOfensivaChart.data.datasets[0].backgroundColor = cores;
    _histOfensivaChart.data.datasets[0].borderColor = cores.map((c) => c);
    _histOfensivaChart.$jogadores = jogadores;
    _histOfensivaChart.update('default');
    return;
  }

  _histOfensivaChart = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Pontos',
        data: pontos,
        backgroundColor: cores,
        borderColor: cores,
        borderWidth: 1,
        borderRadius: 6,
        maxBarThickness: 36
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#18181B',
          borderColor: 'rgba(255,255,255,0.08)',
          borderWidth: 1,
          titleFont: { family: 'Geist', size: 13, weight: '600' },
          bodyFont: { family: 'Geist', size: 12 },
          callbacks: {
            label(ctx) {
              const j = (_histOfensivaChart.$jogadores || [])[ctx.dataIndex];
              if (!j) return `${ctx.parsed.y} pts`;
              return [
                `${j.pontos} pts acumulados`,
                `${j.media_pct}% média · ${j.vitorias} vitória(s)`,
                `${j.concluidas} tarefa(s) concluída(s)`
              ];
            }
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#A1A1AA', font: { family: 'Geist', size: 12 } }
        },
        y: {
          beginAtZero: true,
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: '#71717A',
            font: { family: 'Geist', size: 11 },
            callback: (v) => `${v} pts`
          },
          title: {
            display: true,
            text: 'Pontos (% do dia somados)',
            color: '#71717A',
            font: { family: 'Geist', size: 11, weight: '500' }
          }
        }
      }
    }
  });
  _histOfensivaChart.$jogadores = jogadores;
}

function renderRankingHistoricoList(data) {
  const listEl = document.getElementById('hist-ofensiva-list');
  if (!listEl) return;

  const jogadores = data.jogadores || [];
  if (!jogadores.length) {
    listEl.innerHTML = '<div class="ranking-empty">Ninguém pontuou neste período. Conclua tarefas para entrar na ofensiva.</div>';
    return;
  }

  const maxPontos = Math.max(...jogadores.map((j) => j.pontos), 1);
  listEl.innerHTML = jogadores.map((j, i) => {
    const pctBar = Math.round((j.pontos / maxPontos) * 100);
    const cor = j.cor || CHART_ACCENT;
    const trofeu = i === 0 && j.pontos > 0 ? ' 🏆' : '';
    const eu = j.eu ? ' ranking-row-eu' : '';
    return `<div class="ranking-row${eu}">
      <div class="ranking-row-head">
        <span class="ranking-nome" style="--rank-cor:${cor}">${escapeHtml(j.nome)}${trofeu}</span>
        <span class="ranking-score"><span class="ranking-pct">${j.pontos} pts</span><span class="ranking-qty">${j.media_pct}% méd · ${j.vitorias} vit.</span></span>
      </div>
      <div class="ranking-bar"><div class="ranking-bar-fill" style="width:${pctBar}%; background:${cor}"></div></div>
    </div>`;
  }).join('');
}

let _chartHistoricoFull = [];

function filterHistoricoPorPeriodo(historico, periodo) {
  const p = periodo || getDashPeriodo();
  const { inicio, fim } = p;
  return (historico || []).filter((h) => {
    const d = String(h.data || '').slice(0, 10);
    return d >= inicio && d <= fim;
  });
}

const CHART_ACCENT = '#34D399';

function chartIsPointActive(ctx) {
  const active = ctx.chart.getActiveElements?.() || [];
  return active.some(e => e.datasetIndex === ctx.datasetIndex && e.index === ctx.dataIndex);
}

const chartCrosshairPlugin = {
  id: 'chartCrosshair',
  afterDraw(chart) {
    const active = chart.getActiveElements?.() || [];
    if (!active.length || !(chart.tooltip?.opacity > 0)) return;
    const { x } = active[0].element;
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.4)';
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.restore();
  }
};

const chartHoverGlowPlugin = {
  id: 'chartHoverGlow',
  afterDatasetsDraw(chart) {
    const active = chart.getActiveElements?.() || [];
    if (!active.length || !(chart.tooltip?.opacity > 0)) return;
    const { x, y } = active[0].element;
    const ctx = chart.ctx;
    ctx.save();
    const g = ctx.createRadialGradient(x, y, 0, x, y, 18);
    g.addColorStop(0, 'rgba(52, 211, 153, 0.35)');
    g.addColorStop(1, 'rgba(52, 211, 153, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
};

// Linha que ganha luz conforme chega em hoje, com um ponto aceso no fim
function chartLinhaGradiente(c) {
  const area = c.chart.chartArea;
  if (!area) return CHART_ACCENT;
  const g = c.chart.ctx.createLinearGradient(area.left, 0, area.right, 0);
  g.addColorStop(0, 'rgba(52, 211, 153, 0.25)');
  g.addColorStop(1, '#6EE7B7');
  return g;
}

const chartBrilhoPlugin = {
  id: 'chartBrilho',
  beforeDatasetDraw(chart) {
    chart.ctx.save();
    chart.ctx.shadowColor = 'rgba(52, 211, 153, 0.45)';
    chart.ctx.shadowBlur = 16;
  },
  afterDatasetDraw(chart, { meta }) {
    chart.ctx.restore();
    const p = meta.data[meta.data.length - 1];
    if (!p) return;
    const ctx = chart.ctx;
    ctx.save();
    ctx.shadowColor = '#34D399';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#D1FAE5';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
};

function buildChartGradient(ctx) {
  const gradient = ctx.createLinearGradient(0, 0, 0, 280);
  gradient.addColorStop(0, 'rgba(52, 211, 153, 0.14)');
  gradient.addColorStop(1, 'rgba(52, 211, 153, 0)');
  return gradient;
}

function getChartOptions(historico) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { top: 12, right: 8, bottom: 0, left: 4 } },
    animation: {
      duration: 650,
      easing: 'easeOutQuart'
    },
    animations: {
      x: { duration: 650, easing: 'easeOutQuart' },
      y: { duration: 650, easing: 'easeOutQuart' },
      colors: { duration: 400 },
      numbers: { duration: 650, easing: 'easeOutQuart' },
      radius: { duration: 0 }
    },
    transitions: {
      active: {
        animation: {
          duration: 400,
          easing: 'easeOutQuart'
        }
      }
    },
    elements: {
      point: {
        radius: 0,
        hoverRadius: 0,
        hitRadius: 14,
        borderWidth: 0,
        hoverBorderWidth: 0
      }
    },
    interaction: { intersect: false, mode: 'index', axis: 'x' },
    onHover: (_evt, elements, chart) => {
      const canvas = chart.canvas;
      canvas.style.cursor = elements.length ? 'crosshair' : 'default';
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#18181B',
        borderColor: 'rgba(255,255,255,0.1)',
        borderWidth: 1,
        titleColor: '#A1A1AA',
        titleFont: { size: 12, weight: '600' },
        bodyColor: '#F4F4F5',
        bodyFont: { size: 13, weight: '600' },
        padding: 12,
        displayColors: false,
        animation: { duration: 150 },
        callbacks: {
          label: (ctx) => {
            const hist = ctx.chart.$historico || historico;
            const h = hist[ctx.dataIndex];
            const c = h?.concluidas || 0;
            const t = h?.total || 0;
            return t ? `${c}/${t} tarefas` : `${c} tarefa${c === 1 ? '' : 's'}`;
          }
        }
      }
    },
    scales: {
      y: {
        beginAtZero: true,
        ticks: { display: false },
        grid: {
          display: false
        },
        border: { display: false }
      },
      x: {
        ticks: {
          color: '#71717A',
          font: { size: 11, weight: '400', family: "'Geist', sans-serif" },
          maxRotation: 0,
          padding: 6,
          autoSkip: true,
          maxTicksLimit: 10
        },
        grid: { display: false, drawBorder: false },
        border: { display: false }
      }
    }
  };
}

function renderChartBars(historicoFull) {
  _chartHistorico = (historicoFull || []).filter((h) => Number(h.total) > 0 || Number(h.concluidas) > 0);
  const historico = _chartHistorico;
  const canvas = document.getElementById('chart-bars');
  if (!canvas) return;

  const labels = historico.map(h => {
    const data = new Date(String(h.data).slice(0, 10) + 'T12:00:00');
    return data.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
  });
  const concluidas = historico.map(h => parseInt(h.concluidas, 10) || 0);

  if (performanceChart) {
    performanceChart.data.labels = labels;
    performanceChart.data.datasets[0].data = concluidas;
    performanceChart.$historico = historico;
    performanceChart.update('default');
    return;
  }

  const ctx = canvas.getContext('2d');
  performanceChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Concluídas',
        data: concluidas,
        borderColor: chartLinhaGradiente,
        backgroundColor: buildChartGradient(ctx),
        borderWidth: 2,
        fill: true,
        tension: 0.35,
        pointRadius: (c) => (chartIsPointActive(c) ? 7 : 0),
        pointHoverRadius: 0,
        pointHitRadius: 14,
        pointBackgroundColor: (c) => (chartIsPointActive(c) ? CHART_ACCENT : 'transparent'),
        pointBorderColor: (c) => (chartIsPointActive(c) ? '#ffffff' : 'transparent'),
        pointBorderWidth: (c) => (chartIsPointActive(c) ? 3 : 0),
        pointHoverBorderWidth: 0
      }]
    },
    options: getChartOptions(historico),
    plugins: [chartBrilhoPlugin, chartCrosshairPlugin, chartHoverGlowPlugin]
  });
  performanceChart.$historico = historico;
}

function alternarTipoGrafico(tipo) {
  // Atualizar variável de tipo
  currentChartType = tipo;

  // Atualizar botões ativos
  document.querySelectorAll('.chart-btn').forEach(btn => {
    btn.classList.remove('active');
  });
  document.querySelector(`.chart-btn[data-type="${tipo}"]`).classList.add('active');

  // Re-renderizar o gráfico com o novo tipo
  carregarStats();
  carregarRankingDia();
}

function renderHorizontalBars(targetId, dataObj, type) {
  const container = document.getElementById(targetId);
  const entries = Object.entries(dataObj).filter(([_, v]) => v > 0).sort((a, b) => b[1] - a[1]);

  if (entries.length === 0) {
    container.innerHTML = '<div class="mini-item-empty">Sem dados</div>';
    return;
  }

  const max = Math.max(...entries.map(e => e[1]));

  const icons = {
    trabalho: '💼', pessoal: '🏠', saude: '💪', estudos: '📚', geral: '📌',
    alta: '🔴', media: '🟡', baixa: '🟢'
  };

  container.innerHTML = `<div class="bar-list">` + entries.map(([k, v]) => {
    const pct = (v / max) * 100;
    return `
      <div class="bar-row">
        <div class="bar-label">${icons[k] || ''} ${k}</div>
        <div class="bar-track">
          <div class="bar-fill bar-fill-${k}" style="width: ${pct}%">${v}</div>
        </div>
      </div>
    `;
  }).join('') + `</div>`;
}

// =====================
//  QUICK ADD MODAL
// =====================
function abrirQuickAddModal(tipo) {
  const overlay = document.createElement('div');
  overlay.className = 'custom-modal';
  overlay.style.display = 'flex';
  overlay.id = 'quick-add-overlay';

  let conteudo = '';
  if (tipo === 'tarefa') {
    conteudo = `
      <div class="modal-content">
        <div class="modal-header">
          <h2>➕ Adicionar Tarefa Rápida</h2>
          <button class="modal-close" onclick="fecharQuickAdd()">✕</button>
        </div>
        <div class="modal-body">
          <input type="text" id="quick-tarefa-titulo" placeholder="Título da tarefa..." autofocus>
          <select id="quick-tarefa-categoria">
            <option value="">Categoria</option>
            <option value="trabalho">💼 Trabalho</option>
            <option value="pessoal">🏠 Pessoal</option>
            <option value="saude">💪 Saúde</option>
            <option value="estudos">📚 Estudos</option>
            <option value="geral">📌 Geral</option>
          </select>
          <select id="quick-tarefa-prioridade">
            <option value="">Prioridade</option>
            <option value="alta">🔴 Alta</option>
            <option value="media">🟡 Média</option>
            <option value="baixa">🟢 Baixa</option>
          </select>
          <input type="time" id="quick-tarefa-hora" placeholder="Hora (opcional)">
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" onclick="fecharQuickAdd()">Cancelar</button>
          <button class="btn-primary" onclick="salvarQuickTarefa()">Adicionar</button>
        </div>
      </div>
    `;
  } else if (tipo === 'transacao') {
    conteudo = `
      <div class="modal-content">
        <div class="modal-header">
          <h2>💰 Adicionar Transação Rápida</h2>
          <button class="modal-close" onclick="fecharQuickAdd()">✕</button>
        </div>
        <div class="modal-body">
          <input type="text" id="quick-trans-descricao" placeholder="Descrição..." autofocus>
          <input type="number" id="quick-trans-valor" placeholder="Valor" step="0.01" min="0">
          <select id="quick-trans-tipo">
            <option value="entrada">📈 Entrada</option>
            <option value="saida">📉 Saída</option>
          </select>
          <select id="quick-trans-categoria">
            <option value="">Categoria</option>
            <option value="alimentacao">🍕 Alimentação</option>
            <option value="transporte">🚗 Transporte</option>
            <option value="saude">💊 Saúde</option>
            <option value="lazer">🎮 Lazer</option>
            <option value="outro">📌 Outro</option>
          </select>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" onclick="fecharQuickAdd()">Cancelar</button>
          <button class="btn-primary" onclick="salvarQuickTransacao()">Adicionar</button>
        </div>
      </div>
    `;
  } else if (tipo === 'evento') {
    // Pré-definir data/hora como hoje, agora
    const agora = new Date();
    const dataHoje = agora.toISOString().slice(0, 16);

    conteudo = `
      <div class="modal-content">
        <div class="modal-header">
          <h2>📅 Adicionar Evento Rápido</h2>
          <button class="modal-close" onclick="fecharQuickAdd()">✕</button>
        </div>
        <div class="modal-body">
          <input type="text" id="quick-evento-titulo" placeholder="Título..." autofocus>
          <div class="date-time-group">
            <div class="date-time-input">
              <label>Data & Hora</label>
              <input type="datetime-local" id="quick-evento-data" value="${dataHoje}" class="date-time-input-field">
            </div>
          </div>
          <textarea id="quick-evento-descricao" placeholder="Descrição (opcional)" rows="3"></textarea>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" onclick="fecharQuickAdd()">Cancelar</button>
          <button class="btn-primary" onclick="salvarQuickEvento()">Adicionar</button>
        </div>
      </div>
    `;
  }

  overlay.innerHTML = conteudo;
  overlay.onclick = (e) => {
    if (e.target === overlay) fecharQuickAdd();
  };
  document.body.appendChild(overlay);
  setTimeout(() => {
    const input = overlay.querySelector('input[autofocus]');
    if (input) input.focus();
  }, 100);
}

function fecharQuickAdd() {
  const overlay = document.getElementById('quick-add-overlay');
  if (overlay) overlay.remove();
}

async function salvarQuickTarefa() {
  const titulo = document.getElementById('quick-tarefa-titulo').value;
  const categoria = document.getElementById('quick-tarefa-categoria').value || 'geral';
  const prioridade = document.getElementById('quick-tarefa-prioridade').value || 'media';
  const hora = document.getElementById('quick-tarefa-hora').value;

  if (!titulo.trim()) {
    toast('Título obrigatório', 'error');
    return;
  }

  const dataReset = hojeLocal();

  try {
    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        titulo,
        descricao: '',
        prioridade,
        categoria,
        data_reset: dataReset,
        hora: hora || null
      })
    });

    if (res.ok) {
      toast('✅ Tarefa adicionada!', 'success');
      fecharQuickAdd();
      carregarTarefas();
    }
  } catch (err) {
    toast('Erro ao adicionar', 'error');
    console.error(err);
  }
}

async function salvarQuickTransacao() {
  const descricao = document.getElementById('quick-trans-descricao').value;
  const valor = document.getElementById('quick-trans-valor').value;
  const tipo = document.getElementById('quick-trans-tipo').value;
  const categoria = document.getElementById('quick-trans-categoria').value || 'outro';

  if (!descricao.trim() || !valor) {
    toast('Preencha descrição e valor', 'error');
    return;
  }

  try {
    const res = await fetch('/api/financeiro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        descricao,
        valor: parseFloat(valor),
        tipo,
        categoria
      })
    });

    if (res.ok) {
      toast('Transação adicionada!', 'success');
      fecharQuickAdd();
      carregarTransacoes();
      atualizarDashboard();
    }
  } catch (err) {
    toast('Erro ao adicionar', 'error');
    console.error(err);
  }
}

async function salvarQuickEvento() {
  const titulo = document.getElementById('quick-evento-titulo').value;
  const data = document.getElementById('quick-evento-data').value;
  const descricao = document.getElementById('quick-evento-descricao').value || '';

  if (!titulo.trim() || !data) {
    toast('Título e data obrigatórios', 'error');
    return;
  }

  try {
    const res = await fetch('/api/eventos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        titulo,
        descricao,
        data_hora: new Date(data).toISOString()
      })
    });

    if (res.ok) {
      toast('Evento adicionado!', 'success');
      fecharQuickAdd();
      carregarEventos();
    }
  } catch (err) {
    toast('Erro ao adicionar', 'error');
    console.error(err);
  }
}

// =====================
//  TIMELINE DO DIA
// =====================
function renderTimeline() {
  const hoje = hojeLocal();
  const tarefasHoje = allTasks.filter(t => {
    if (!t.data_reset) return false;
    return t.data_reset.split('T')[0] === hoje;
  });

  const periodos = {
    'timeline-tasks-manha': [],
    'timeline-tasks-tarde': [],
    'timeline-tasks-noite': [],
    'timeline-tasks-sem-hora': []
  };

  tarefasHoje.forEach(t => {
    if (!t.hora) {
      periodos['timeline-tasks-sem-hora'].push(t);
      return;
    }

    const [horas] = t.hora.split(':').map(Number);
    if (horas >= 5 && horas < 12) {
      periodos['timeline-tasks-manha'].push(t);
    } else if (horas >= 12 && horas < 18) {
      periodos['timeline-tasks-tarde'].push(t);
    } else {
      periodos['timeline-tasks-noite'].push(t);
    }
  });

  Object.entries(periodos).forEach(([containerId, tarefas]) => {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (tarefas.length === 0) {
      container.innerHTML = '<div class="timeline-empty">Nenhuma tarefa</div>';
      return;
    }

    container.innerHTML = tarefas.map(t => `
      <div class="timeline-task ${t.concluida ? 'completed' : ''}" onclick="alternarTarefa('${t.id}')">
        <div class="timeline-task-check"></div>
        <span>${t.titulo}</span>
        ${t.hora ? `<span style="margin-left: auto; color: var(--text-muted); font-size: 12px;">${t.hora}</span>` : ''}
      </div>
    `).join('');
  });
}

// =====================
//  TAREFA ACTIONS
// =====================
async function alternarTarefa(id) {
  const tarefa = allTasks.find(t => t.id === id);
  if (!tarefa) return;

  try {
    const res = await fetch(`/api/tasks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        concluida: !tarefa.concluida
      })
    });

    if (res.ok) {
      tarefa.concluida = !tarefa.concluida;

      // Celebrar se completou a tarefa
      if (tarefa.concluida) {
        celebrarTarefa();

        // Verificar se atingiu meta do dia
        const hoje = hojeLocal();
        const tarefasHoje = allTasks.filter(t => {
          if (!t.data_reset) return false;
          return t.data_reset.split('T')[0] === hoje;
        });
        const metaDia = 5; // 5 tarefas é a meta
        const concluidas = tarefasHoje.filter(t => t.concluida).length;

        if (concluidas === metaDia) {
          celebrarMeta();
        }
      }

      renderTarefas();
      renderTarefasAmanhaPage();
      renderTimeline();
      renderHistorico();
      atualizarDashboard();
    }
  } catch (err) {
    console.error('Erro ao alternar tarefa:', err);
  }
}

// =====================
//  NOTIFICAÇÕES NATIVAS
// =====================
function enviarNotificacao(titulo, opcoes = {}) {
  if (!('Notification' in window)) {
    return;
  }

  if (Notification.permission !== 'granted') {
    return;
  }

  const notifOpcoes = {
    icon: '/favicon.ico',
    badge: '/favicon.ico',
    ...opcoes
  };

  new Notification(titulo, notifOpcoes);
}

function notificarAlarme(alarme) {
  if (!notificacaoPermitida) return;

  enviarNotificacao('⏰ Alarme!', {
    body: alarme.mensagem,
    tag: 'alarme-' + alarme.id,
    requireInteraction: true
  });
}

function notificarTarefaVencida(tarefa) {
  if (!notificacaoPermitida) return;

  enviarNotificacao('📝 Tarefa vencida', {
    body: tarefa.titulo,
    tag: 'tarefa-' + tarefa.id
  });
}

function notificarEventoProximo(evento) {
  if (!notificacaoPermitida) return;

  const data = new Date(evento.data_hora);
  const horaStr = data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  enviarNotificacao('Evento em breve', {
    body: `${evento.titulo} às ${horaStr}`,
    tag: 'evento-' + evento.id
  });
}

// Recarrega todos os dados do usuário logado (chamar após sessão válida)
function recarregarDadosUsuario() {
  const uid = window.__currentUser?.id;
  if (uid && uid !== _ultimoUserIdCarregado) {
    resetarEstadoFrontendUsuario();
    _ultimoUserIdCarregado = uid;
    carregarEstado().catch(() => {});
    if (ws && ws.readyState === WebSocket.OPEN) {
      wsSessionId = Math.random().toString(36).substring(7);
      ws.send(JSON.stringify({ tipo: 'auth', sessionId: wsSessionId, dados: { userId: uid } }));
    }
  }
  Object.keys(painelDados.veio).forEach((k) => { if (!painelDados.veio[k]) delete painelDados.veio[k]; });
  painelDados.desde = performance.now();
  avisarPaineis();
  carregarTarefas();
  carregarBancos().then(() => carregarTransacoes());
  carregarAlarmes();
  carregarStats();
  carregarRankingDia();
  carregarRecorrentes();
  carregarEventos();
  carregarDashboardExtras();
  atualizarDashboard();
}
window.recarregarDadosUsuario = recarregarDadosUsuario;
window.resetarEstadoFrontendUsuario = resetarEstadoFrontendUsuario;

function agendarRecargaPosAuth() {
  const tentar = () => {
    if (!window.__sessaoOk && !window.__currentUser) return false;
    recarregarDadosUsuario();
    return true;
  };
  if (tentar()) return;
  let n = 0;
  const iv = setInterval(() => {
    if (tentar() || ++n > 40) clearInterval(iv);
  }, 250);
}

// =====================
//  DASHBOARD
// =====================
function dashPeriodoDefault() {
  const fim = new Date();
  const inicio = new Date();
  inicio.setDate(inicio.getDate() - 29);
  return {
    inicio: inicio.toLocaleDateString('en-CA'),
    fim: fim.toLocaleDateString('en-CA')
  };
}

function getDashPeriodo() {
  if (!dashPeriodo.inicio || !dashPeriodo.fim) {
    dashPeriodo = dashPeriodoDefault();
  }
  return dashPeriodo;
}

function initKirvanoRangePicker(inputEl, { defaultDates, onApply, onClear }) {
  if (!inputEl || typeof flatpickr !== 'function') return null;
  const pt = flatpickr.l10ns.pt || {};
  let pendingDates = [];
  const cabemDois = matchMedia('(min-width: 720px)'); // no celular os dois meses lado a lado saíam da tela

  const fp = flatpickr(inputEl, {
    locale: { ...pt, rangeSeparator: ' - ' },
    mode: 'range',
    showMonths: cabemDois.matches ? 2 : 1,
    dateFormat: 'Y-m-d',
    defaultDate: defaultDates,
    altInput: true,
    altFormat: 'd/m/Y',
    disableMobile: true,
    closeOnSelect: false,
    monthSelectorType: 'dropdown',
    onChange(selectedDates) {
      pendingDates = selectedDates || [];
    },
    onReady(_d, _s, instance) {
      const cal = instance.calendarContainer;
      cal.classList.add('kv-range-picker');

      if (!cal.querySelector('.kv-fp-head')) {
        const head = document.createElement('div');
        head.className = 'kv-fp-head';
        head.innerHTML = '<span class="kv-fp-head-label">Selecione um período</span>';
        cal.insertBefore(head, cal.firstChild);
      }

      if (!cal.querySelector('.kv-fp-footer')) {
        const foot = document.createElement('div');
        foot.className = 'kv-fp-footer';
        foot.innerHTML = `
          <button type="button" class="kv-fp-btn kv-fp-btn-clear">Limpar</button>
          <button type="button" class="kv-fp-btn kv-fp-btn-apply">Aplicar</button>
        `;
        cal.appendChild(foot);

        foot.querySelector('.kv-fp-btn-clear').addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          instance.clear();
          pendingDates = [];
          if (onClear) onClear();
          instance.close();
        });

        foot.querySelector('.kv-fp-btn-apply').addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const dates = (pendingDates.length === 2 ? pendingDates : instance.selectedDates) || [];
          if (dates.length === 2 && onApply) onApply(dates[0], dates[1]);
          instance.close();
        });
      }
    }
  });
  cabemDois.addEventListener('change', (e) => fp.set('showMonths', e.matches ? 2 : 1));

  return fp;
}

function initDashDateRange() {
  const inp = document.getElementById('dash-date-range');
  if (!inp) return;
  const def = dashPeriodoDefault();
  dashPeriodo = { ...def };
  _dashFp = initKirvanoRangePicker(inp, {
    defaultDates: [def.inicio, def.fim],
    onApply(inicio, fim) {
      dashPeriodo = {
        inicio: inicio.toLocaleDateString('en-CA'),
        fim: fim.toLocaleDateString('en-CA')
      };
      atualizarDashboard();
    },
    onClear() {
      dashPeriodo = dashPeriodoDefault();
      if (_dashFp) _dashFp.setDate([dashPeriodo.inicio, dashPeriodo.fim], false);
      atualizarDashboard();
    }
  });
}

function chartPeriodoPorDias(dias) {
  const fim = new Date();
  const inicio = new Date();
  inicio.setDate(inicio.getDate() - (Math.max(1, dias) - 1));
  return {
    inicio: inicio.toLocaleDateString('en-CA'),
    fim: fim.toLocaleDateString('en-CA')
  };
}

function getChartPeriodo() {
  if (!chartPeriodo.inicio || !chartPeriodo.fim) {
    chartPeriodo = chartPeriodoPorDias(_chartPresetDias);
  }
  return chartPeriodo;
}

// o numero ao lado do filtro acompanha o periodo escolhido
function _numerosDoGrafico() {
  const elConc = document.getElementById('stats-concluidas'), elTaxa = document.getElementById('stats-taxa');
  if (!_chartHistoricoFull.length || !elConc || !elTaxa) return;
  let feitas = 0, total = 0;
  filterHistoricoPorPeriodo(_chartHistoricoFull, getChartPeriodo()).forEach((h) => { feitas += Number(h.concluidas) || 0; total += Number(h.total) || 0; });
  elConc.textContent = feitas;
  elTaxa.textContent = total ? Math.round((feitas / total) * 100) : 0;
}

function atualizarChartPorPeriodo() {
  const wrap = document.querySelector('#dashboard .chart-container');
  if (wrap) {
    wrap.classList.remove('chart-updating');
    void wrap.offsetWidth;
    wrap.classList.add('chart-updating');
    setTimeout(() => wrap.classList.remove('chart-updating'), 680);
  }
  if (_chartHistoricoFull.length) {
    renderChartBars(filterHistoricoPorPeriodo(_chartHistoricoFull, getChartPeriodo()));
    _numerosDoGrafico();
  }
  avisarPaineis();
}

function setChartPreset(dias) {
  _chartPresetDias = dias;
  chartPeriodo = chartPeriodoPorDias(dias);
  document.querySelectorAll('.dash-chart-filter[data-chart-days]').forEach((btn) => {
    const isActive = Number(btn.dataset.chartDays) === dias;
    btn.classList.toggle('active', isActive);
    if (isActive) {
      btn.classList.remove('chart-filter-pulse');
      void btn.offsetWidth;
      btn.classList.add('chart-filter-pulse');
    }
  });
  if (_chartFp) _chartFp.setDate([chartPeriodo.inicio, chartPeriodo.fim], false);
  atualizarChartPorPeriodo();
}

function initChartFilters() {
  chartPeriodo = chartPeriodoPorDias(_chartPresetDias);
  document.querySelectorAll('.dash-chart-filter[data-chart-days]').forEach((btn) => {
    btn.addEventListener('click', () => setChartPreset(Number(btn.dataset.chartDays)));
  });

  const inp = document.getElementById('dash-chart-range');
  if (!inp) return;
  _chartFp = initKirvanoRangePicker(inp, {
    defaultDates: [chartPeriodo.inicio, chartPeriodo.fim],
    onApply(inicio, fim) {
      chartPeriodo = {
        inicio: inicio.toLocaleDateString('en-CA'),
        fim: fim.toLocaleDateString('en-CA')
      };
      document.querySelectorAll('.dash-chart-filter[data-chart-days]').forEach((b) => b.classList.remove('active'));
      const rangeWrap = inp.closest('.dash-chart-range-wrap');
      if (rangeWrap) {
        rangeWrap.classList.remove('chart-filter-pulse');
        void rangeWrap.offsetWidth;
        rangeWrap.classList.add('chart-filter-pulse');
      }
      atualizarChartPorPeriodo();
    },
    onClear() {
      setChartPreset(_chartPresetDias);
    }
  });
}

function initDashToolbar() {
  const search = document.getElementById('dash-search');
  const eye = document.getElementById('dash-toggle-valores');
  if (search) {
    search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      abrirSearchGlobal();
      const global = document.getElementById('search-input');
      if (global && search.value.trim()) global.value = search.value.trim();
      if (global) realizarBusca(global.value);
    });
    search.addEventListener('focus', () => search.select());
  }
  if (eye) {
    eye.addEventListener('click', () => {
      dashValoresVisiveis = !dashValoresVisiveis;
      document.getElementById('dashboard')?.classList.toggle('dash-valores-ocultos', !dashValoresVisiveis);
      avisarPaineis();
      eye.classList.toggle('is-active', !dashValoresVisiveis);
      eye.title = dashValoresVisiveis ? 'Ocultar valores' : 'Mostrar valores';
      eye.innerHTML = dashValoresVisiveis
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.8 21.8 0 0 1 5.06-6.94M9.9 4.24A10.94 10.94 0 0 1 12 5c7 0 11 7 11 7a21.8 21.8 0 0 1-3.17 4.49"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
    });
  }
}

function atualizarDashboard() {
  // Tarefas de HOJE apenas (corrigido: antes contava TODAS)
  const hoje = hojeLocal();
  const tarefasHoje = (allTasks || []).filter(t => t.data_reset && String(t.data_reset).split('T')[0] === hoje);
  const total = tarefasHoje.length;
  const concluidas = tarefasHoje.filter(t => t.concluida).length;
  const elTotal = document.getElementById('dash-tarefas-total');
  const elConc = document.getElementById('dash-tarefas-concluidas');
  const elPct = document.getElementById('dash-tarefas-pct');
  const elBar = document.getElementById('dash-tarefas-bar');
  if (elTotal) elTotal.textContent = total;
  if (elConc) elConc.textContent = concluidas;
  const pct = total > 0 ? Math.round((concluidas / total) * 100) : 0;
  if (elPct) elPct.textContent = `${pct}%`;
  if (elBar) elBar.style.width = `${pct}%`;

  // Financeiro — entradas/saídas do período selecionado
  const periodo = getDashPeriodo();
  const corteInicio = periodo.inicio;
  const corteFim = periodo.fim;
  let entradas = 0, saidas = 0;
  allTransactions.forEach(t => {
    const dia = (t.data || '').toString().slice(0, 10);
    if (dia && (dia < corteInicio || dia > corteFim)) return;
    if (t.tipo === 'entrada') entradas += parseFloat(t.valor) || 0;
    else saidas += parseFloat(t.valor) || 0;
  });
  const dashSaldo = document.getElementById('dash-saldo');
  const dashEnt = document.getElementById('dash-entradas');
  const dashSai = document.getElementById('dash-saidas');
  // Só preenche saldo do dashboard se ainda não tiver saldo real de banco
  if (dashSaldo && !(_ofSaldos && _ofSaldos.contas && _ofSaldos.contas.length)) {
    dashSaldo.textContent = formatBRL(entradas - saidas);
  }
  if (dashEnt) dashEnt.textContent = formatBRL(entradas).replace(/^R\$\s*/, '');
  if (dashSai) dashSai.textContent = formatBRL(saidas).replace(/^R\$\s*/, '');

  // Deltas dos KPIs (Kirvano-style)
  _atualizarDeltasKPI(concluidas, total);
  if (typeof atualizarTopbarJornada === 'function') atualizarTopbarJornada(concluidas, total);

  // Alarmes
  const alarmesAtivos = (allAlarms || []).filter(a => a.ativo !== false).length;
  const elAlarmes = document.getElementById('dash-alarmes');
  if (elAlarmes) elAlarmes.textContent = alarmesAtivos;
  const proximoAlarme = encontrarProximoAlarme();
  const elProx = document.getElementById('dash-proximo-alarme');
  if (elProx) elProx.textContent = proximoAlarme ? `Próximo: ${proximoAlarme.hora}` : 'Nenhum agendado';

  // Top tarefas pendentes
  const pendentes = (allTasks || []).filter(t => !t.concluida).slice(0, 4);
  const tarefasList = document.getElementById('dash-tarefas-list');
  if (tarefasList) {
    if (pendentes.length === 0) {
      tarefasList.innerHTML = `<div class="mini-item-empty">Tudo em dia! 🎉</div>`;
    } else {
      tarefasList.innerHTML = pendentes.map(t => `
        <div class="mini-item">
          <span>${escapeHtml(t.titulo)}</span>
          <span class="task-badge badge-${t.prioridade || 'media'}">${t.prioridade || 'media'}</span>
        </div>
      `).join('');
    }
  }

  // Últimas transações
  const ultimas = (allTransactions || []).slice(0, 4);
  const transList = document.getElementById('dash-transacoes-list');
  if (transList) {
    if (ultimas.length === 0) {
      transList.innerHTML = `<div class="mini-item-empty">Nenhuma transação ainda</div>`;
    } else {
      transList.innerHTML = ultimas.map(t => {
        const simbolo = t.tipo === 'entrada' ? '+' : '-';
        const color = t.tipo === 'entrada' ? 'mini-up' : 'mini-down';
        return `
          <div class="mini-item">
            <span>${escapeHtml(t.descricao || '(sem descrição)')}</span>
            <span class="${color}">${simbolo} ${formatBRL(Math.abs(t.valor))}</span>
          </div>
        `;
      }).join('');
    }
  }

  // Saldo real das contas conectadas tem prioridade sobre o fluxo de transações
  if (typeof aplicarSaldosReais === 'function') aplicarSaldosReais();
  avisarPaineis();
}

function atualizarTopbarJornada(concluidas, total, opts) {
  const fill = document.getElementById('topbar-journey-fill');
  const valueEl = document.getElementById('topbar-journey-value');
  const weekEl = document.getElementById('topbar-journey-week');
  const journeyEl = document.getElementById('topbar-journey');
  if (!fill) return;

  const usarRanking = opts && opts.ranking;
  let c = concluidas;
  let t = total;
  if (usarRanking && _rankingDiaEu) {
    c = _rankingDiaEu.concluidas;
    t = _rankingDiaEu.total;
  } else if (c == null || t == null) {
    const hoje = hojeLocal();
    const tarefasHoje = (allTasks || []).filter(x => x.data_reset && String(x.data_reset).split('T')[0] === hoje);
    t = tarefasHoje.length;
    c = tarefasHoje.filter(x => x.concluida).length;
  } else if (_rankingDiaEu && _rankingDiaEu.total > 0 && t === 0) {
    c = _rankingDiaEu.concluidas;
    t = _rankingDiaEu.total;
  }

  const pct = usarRanking && _rankingDiaEu
    ? Math.min(100, _rankingDiaEu.pct || 0)
    : (t > 0 ? Math.min(100, Math.round((c / t) * 100)) : 0);
  const pontos = pct;
  fill.style.width = `${pct}%`;
  if (valueEl) valueEl.textContent = `${pontos} pts`;
  if (journeyEl) {
    journeyEl.title = t
      ? `Hoje: ${pontos} pts · ${c}/${t} tarefas (${pct}%)`
      : 'Nenhuma tarefa para hoje';
  }

  if (!weekEl) return;
  const labels = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
  const hojeStr = hojeLocal();
  let diasComMeta = 0;
  let diasComTarefas = 0;

  weekEl.innerHTML = diasSemanaLocal().map((diaStr, i) => {
    const prog = progressoDiaTarefas(diaStr);
    const isToday = diaStr === hojeStr;
    let cls = 'topbar-day';
    if (isToday) cls += ' topbar-day--today';
    if (!prog) {
      cls += ' topbar-day--empty';
    } else {
      diasComTarefas += 1;
      if (prog.pct >= 100) {
        cls += ' topbar-day--done';
        diasComMeta += 1;
      } else if (prog.pct > 0) cls += ' topbar-day--partial';
      else cls += ' topbar-day--pending';
    }
    const tip = prog
      ? `${labels[i]}: ${prog.done}/${prog.total} (${prog.pct}%)`
      : `${labels[i]}: sem tarefas`;
    return `<span class="${cls}" title="${tip}">${labels[i]}</span>`;
  }).join('');

  if (journeyEl && diasComTarefas) {
    journeyEl.title += ` · Semana: ${diasComMeta}/${diasComTarefas} dias completos`;
  }
}

// Preenche os 3 badges de delta dos KPIs (Kirvano-style)
function _atualizarDeltasKPI(tarefasConcluidas, tarefasTotal) {
  const setDelta = (id, txt, tipo) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = txt || '';
    el.classList.remove('card-delta-pos', 'card-delta-neg');
    if (tipo === 'pos') el.classList.add('card-delta-pos');
    else if (tipo === 'neg') el.classList.add('card-delta-neg');
  };

  // Saldo: % de crescimento das entradas (30d recentes vs 30d anteriores)
  try {
    const agora = Date.now();
    const d30 = 30 * 24 * 60 * 60 * 1000;
    let ent30 = 0, ent60 = 0;
    (allTransactions || []).forEach(t => {
      if (t.tipo !== 'entrada') return;
      const ts = new Date(t.data).getTime();
      if (isNaN(ts)) return;
      const idade = agora - ts;
      if (idade < 0) return; // ignora futuras
      if (idade <= d30) ent30 += parseFloat(t.valor);
      else if (idade <= 2 * d30) ent60 += parseFloat(t.valor);
    });
    if (ent60 > 0) {
      const delta = ((ent30 - ent60) / ent60) * 100;
      const sinal = delta >= 0 ? '+' : '';
      setDelta('dash-saldo-delta', `${sinal}${delta.toFixed(1).replace('.', ',')}%`, delta >= 0 ? 'pos' : 'neg');
    } else if (ent30 > 0) {
      setDelta('dash-saldo-delta', 'novo', 'pos');
    } else {
      setDelta('dash-saldo-delta', '', null);
    }
  } catch (e) { setDelta('dash-saldo-delta', '', null); }

  // Tarefas: % de conclusão hoje
  if (tarefasTotal > 0) {
    const pct = Math.round((tarefasConcluidas / tarefasTotal) * 100);
    setDelta('dash-tarefas-delta', `${pct}%`, pct >= 100 ? 'pos' : (pct >= 50 ? null : 'neg'));
  } else {
    setDelta('dash-tarefas-delta', '', null);
  }
}

function encontrarProximoAlarme() {
  if (allAlarms.length === 0) return null;
  const agora = new Date();
  const horaAtual = agora.getHours() * 60 + agora.getMinutes();
  const futuros = allAlarms
    .filter(a => a.ativo !== false)
    .map(a => {
      const [h, m] = a.hora.split(':').map(Number);
      const minutos = h * 60 + m;
      return { ...a, minutos };
    })
    .filter(a => a.minutos > horaAtual)
    .sort((a, b) => a.minutos - b.minutos);
  return futuros[0] || allAlarms.filter(a => a.ativo !== false).sort((a,b) => a.hora.localeCompare(b.hora))[0];
}

// =====================
//  HELPERS
// =====================
// ==================== Dashboard: 4 cards mini (Kirvano-style) ====================
async function carregarDashboardExtras() {
  const novos = {};
  const pega = (fonte, url) => fetch(url).then(r => r.ok ? r.json() : null).catch(() => null).then((d) => {
    fonteRespondeu(fonte, !!d);
    if (d) novos[fonte] = d;      // sem resposta, os paineis ficam com o ultimo dado bom
    return d || {};
  });
  const [alertas, metas, pj, habitos] = await Promise.all([
    pega('alertas', '/api/financeiro/alertas'),
    pega('metas', '/api/metas'),
    pega('pj', '/api/pj'),
    pega('habitos', '/api/tasks/habitos')
  ]);
  _renderAlertasCard(alertas);
  _renderMetasCard(metas);
  _renderDasCard(pj);
  _renderHabitosCard(habitos);
  avisarPaineis(novos);
}

function _renderAlertasCard(d) {
  const el = document.getElementById('dash-alertas');
  if (!el) return;
  const arr = (d && d.alertas) || [];
  if (!arr.length) {
    el.innerHTML = '<p class="mini-empty">Sem alertas hoje</p>';
    return;
  }
  const top = arr[0];
  const brl = Number(top.atual).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const extra = arr.length > 1 ? `, e mais ${arr.length - 1}` : '';
  el.innerHTML = `
    <p class="mini-metric mini-warn">${top.acima}%</p>
    <p class="mini-caption">${escapeHtml(_catLabel(top.categoria))}: <span class="mini-valor">R$ ${brl}</span> este mês${extra}</p>
  `;
}

function _renderMetasCard(d) {
  const el = document.getElementById('dash-metas');
  if (!el) return;
  const arr = ((d && d.metas) || []).filter(m => !m.concluida);
  if (!arr.length) {
    el.innerHTML = '<p class="mini-empty">Nenhuma meta ativa</p>';
    return;
  }
  const top = arr[0];
  const pct = Math.min(100, Math.round(Number(top.pct) || 0));
  const extra = arr.length > 1 ? ` <span class="mini-caption">+ ${arr.length - 1}</span>` : '';
  el.innerHTML = `
    <p class="mini-metric">${pct}%</p>
    <p class="mini-caption">${escapeHtml(top.nome)}${extra}</p>
    <div class="card-bar" style="margin-top:8px;"><div class="card-bar-fill" style="width:${pct}%"></div></div>
  `;
}

function _renderDasCard(d) {
  const el = document.getElementById('dash-das');
  if (!el) return;
  const das = d && d.das;
  if (!das || !das.proximo) {
    el.innerHTML = '<p class="mini-empty">MEI não configurado</p>';
    return;
  }
  const p = das.proximo;
  const diff = Math.round((new Date(`${p.venc}T12:00:00`) - new Date(`${hojeLocal()}T12:00:00`)) / 86400000);
  const brl = p.valor ? Number(p.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : null;
  let msg, cls = '';
  if (p.pago) { msg = 'Já pago'; cls = 'mini-ok'; }
  else if (diff < 0) { msg = `Atrasado há ${Math.abs(diff)}d`; cls = 'mini-warn'; }
  else if (diff === 0) { msg = 'Vence hoje'; cls = 'mini-warn'; }
  else { msg = `Vence em ${diff}d`; }
  el.innerHTML = `
    <p class="mini-metric ${cls}">${brl ? 'R$ ' + brl : 'DAS'}</p>
    <p class="mini-caption">${msg}</p>
  `;
}

function _renderHabitosCard(d) {
  const el = document.getElementById('dash-habitos');
  if (!el) return;
  const lista = (d && d.habitos) || [];
  if (!lista.length) {
    el.innerHTML = '<p class="mini-empty">Sem hábitos</p>';
    return;
  }
  el.innerHTML = `<div class="habit-list">${lista.map(h => {
    const feito = !!(h.hoje && h.hoje.concluida);
    const semana = Number((h.semana && h.semana.concluidas) || 0);
    const mes = Number((h.mes && h.mes.concluidas) || 0);
    const titulo = escapeHtml(h.titulo);
    const tituloAttr = String(h.titulo || '').replace(/'/g, "\\'");
    const meta = feito ? 'hoje ✓' : `${semana} na semana · ${mes} no mês`;
    return `<button type="button" class="habit-row ${feito ? 'done' : ''}" onclick="event.stopPropagation(); checkinHabitoUI('${tituloAttr}', { fromAssist: false })">
      <span class="habit-name">${titulo}</span>
      <span class="habit-meta">${meta}</span>
    </button>`;
  }).join('')}</div>`;
}

function formatBRL(v) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  }).format(parseFloat(v) || 0);
}

function escapeHtml(s) {
  if (!s) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// =====================
//  TAREFAS RECORRENTES
// =====================
let allRecorrentes = [];

async function carregarRecorrentes() {
  try {
    const res = await fetch('/api/recorrentes');
    allRecorrentes = await res.json();
    renderRecorrentes();
  } catch (err) { console.error(err); }
}

function renderRecorrentes() {
  const lista = document.getElementById('lista-recorrentes');
  const empty = document.getElementById('empty-recorrentes');

  if (allRecorrentes.length === 0) {
    lista.innerHTML = '';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';

  const dias = ['D','S','T','Q','Q','S','S'];
  const catIcons = { geral:'📌', trabalho:'💼', estudos:'📚', saude:'💪', pessoal:'🏠' };

  lista.innerHTML = allRecorrentes.map(r => {
    const diasAtivos = (r.dias_semana || '').split(',');
    const diasShow = dias.map((d, i) => {
      const ativo = diasAtivos.includes(i.toString());
      return `<span style="opacity:${ativo ? 1 : 0.25}; font-weight:${ativo ? 700 : 400}; color:${ativo ? 'var(--accent)' : 'var(--text-muted)'};">${d}</span>`;
    }).join(' ');

    return `
      <li class="task-item ${r.ativa ? '' : 'completed'}">
        <div class="task-content">
          <div class="task-text">🔁 ${escapeHtml(r.titulo)}</div>
          <div class="task-meta">
            <span class="task-badge badge-${r.prioridade}">${r.prioridade}</span>
            <span class="task-cat">${catIcons[r.categoria] || '📌'} ${r.categoria}</span>
            <span style="font-size: 11px; letter-spacing: 2px;">${diasShow}</span>
          </div>
        </div>
        <button class="alarm-toggle ${r.ativa ? 'active' : ''}" onclick="toggleRecorrente('${r.id}', ${!r.ativa})" title="${r.ativa ? 'Pausar' : 'Ativar'}"></button>
        <button class="btn-delete" onclick="deletarRecorrente('${r.id}')" title="Deletar">✕</button>
      </li>
    `;
  }).join('');
}

async function adicionarRecorrente() {
  const titulo = document.getElementById('rec-titulo').value.trim();
  const prioridade = document.getElementById('rec-prioridade').value;
  const categoria = document.getElementById('rec-categoria').value;

  if (!titulo) { toast('Digite o nome da tarefa', 'error'); return; }

  const dias = Array.from(document.querySelectorAll('.dia-btn.active'))
    .map(b => b.getAttribute('data-dia')).join(',');

  try {
    await fetch('/api/recorrentes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ titulo, prioridade, categoria, frequencia: 'diario', dias_semana: dias })
    });
    document.getElementById('rec-titulo').value = '';
    toast('Tarefa recorrente criada 🔁');
    carregarRecorrentes();
  } catch (err) { toast('Erro ao adicionar', 'error'); }
}

async function toggleRecorrente(id, ativa) {
  await fetch(`/api/recorrentes/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ativa })
  });
  toast(ativa ? 'Recorrente ativada' : 'Recorrente pausada', 'info');
  carregarRecorrentes();
}

async function deletarRecorrente(id) {
  const ok = await confirmModal('A tarefa não será mais recriada automaticamente.', 'Deletar recorrente?', '🔁');
  if (!ok) return;
  await fetch(`/api/recorrentes/${id}`, { method: 'DELETE' });
  toast('Recorrente removida', 'info');
  carregarRecorrentes();
}

// Toggle dos dias da semana
document.querySelectorAll('.dia-btn').forEach(btn => {
  btn.addEventListener('click', () => btn.classList.toggle('active'));
});

// =====================
//  CALENDÁRIO
// =====================
let calMesAtual = new Date();
let calDiaSelecionado = null;
let allEventos = [];

async function carregarEventos() {
  try {
    const mes = `${calMesAtual.getFullYear()}-${String(calMesAtual.getMonth() + 1).padStart(2, '0')}`;
    const res = await fetch(`/api/eventos?mes=${mes}`);
    allEventos = await res.json();
    renderCalendario();
  } catch (err) { console.error(err); }
}

function renderCalendario() {
  const grid = document.getElementById('cal-grid');
  const titulo = document.getElementById('cal-titulo');
  const ano = calMesAtual.getFullYear();
  const mes = calMesAtual.getMonth();

  titulo.textContent = calMesAtual.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

  const primeiroDia = new Date(ano, mes, 1);
  const ultimoDia = new Date(ano, mes + 1, 0);
  const diaSemanaInicio = primeiroDia.getDay();
  const totalDias = ultimoDia.getDate();
  const hoje = new Date();
  const ehHojeMes = hoje.getFullYear() === ano && hoje.getMonth() === mes;

  // Eventos por dia
  const eventosPorDia = {};
  allEventos.forEach(e => {
    const dia = new Date(e.data).getDate();
    if (!eventosPorDia[dia]) eventosPorDia[dia] = [];
    eventosPorDia[dia].push(e);
  });

  let html = '';

  // Dias do mês anterior
  for (let i = diaSemanaInicio - 1; i >= 0; i--) {
    const d = new Date(ano, mes, -i);
    html += `<div class="cal-day other-month"><span class="cal-day-num">${d.getDate()}</span></div>`;
  }

  // Dias do mês atual
  for (let d = 1; d <= totalDias; d++) {
    const ehHoje = ehHojeMes && hoje.getDate() === d;
    const dataStr = `${ano}-${String(mes + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const selecionado = calDiaSelecionado === dataStr;
    const eventos = eventosPorDia[d] || [];

    const eventosHtml = eventos.slice(0, 3).map(e =>
      `<div class="cal-event cal-event-${e.cor || 'blue'}" title="${escapeHtml(e.titulo)}">${escapeHtml(e.titulo)}</div>`
    ).join('');
    const mais = eventos.length > 3 ? `<div class="cal-event-more">+${eventos.length - 3} mais</div>` : '';

    html += `
      <div class="cal-day ${ehHoje ? 'today' : ''} ${selecionado ? 'selected' : ''}"
           onclick="selecionarDia('${dataStr}')"
           ondblclick="abrirEventoModal('${dataStr}')">
        <span class="cal-day-num">${d}</span>
        <div class="cal-events">${eventosHtml}${mais}</div>
      </div>
    `;
  }

  // Completar grid (próximo mês)
  const totalSlots = diaSemanaInicio + totalDias;
  const slotsRestantes = totalSlots % 7 === 0 ? 0 : 7 - (totalSlots % 7);
  for (let i = 1; i <= slotsRestantes; i++) {
    html += `<div class="cal-day other-month"><span class="cal-day-num">${i}</span></div>`;
  }

  grid.innerHTML = html;
  if (calDiaSelecionado) exibirDetalhesDodia(calDiaSelecionado);
}

function navegarMes(delta) {
  calMesAtual.setMonth(calMesAtual.getMonth() + delta);
  carregarEventos();
}

function selecionarDia(dataStr) {
  calDiaSelecionado = dataStr;
  renderCalendario();
  exibirDetalhesDodia(dataStr);
}

function renderEventosDoDia() {
  if (!calDiaSelecionado) return;
  const container = document.getElementById('eventos-do-dia');
  const tituloEl = document.getElementById('eventos-titulo');
  const lista = document.getElementById('eventos-lista');

  const data = new Date(calDiaSelecionado + 'T12:00:00');
  tituloEl.textContent = `📌 ${data.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}`;

  const eventosDia = allEventos.filter(e => {
    const d = new Date(e.data).toISOString().split('T')[0];
    return d === calDiaSelecionado;
  });

  if (eventosDia.length === 0) {
    lista.innerHTML = `
      <div class="mini-item-empty">
        Nenhum evento nesse dia
        <br><br>
        <button class="btn-primary" onclick="abrirEventoModal('${calDiaSelecionado}')">+ Adicionar evento</button>
      </div>
    `;
  } else {
    lista.innerHTML = eventosDia.map(e => `
      <div class="evento-row ${e.cor || 'blue'}">
        <div class="evento-hora-box">${e.hora || '--:--'}</div>
        <div class="evento-info">
          <div class="evento-titulo">${escapeHtml(e.titulo)}</div>
          ${e.descricao ? `<div class="evento-desc">${escapeHtml(e.descricao)}</div>` : ''}
        </div>
        <button class="btn-delete" onclick="deletarEvento('${e.id}')">✕</button>
      </div>
    `).join('');
  }
  container.style.display = 'block';
}

function abrirEventoModal(dataStr = null) {
  document.getElementById('evento-modal').style.display = 'flex';
  document.getElementById('evento-titulo').value = '';
  document.getElementById('evento-descricao').value = '';
  document.getElementById('evento-hora').value = '';
  document.getElementById('evento-data').value = dataStr || hojeLocal();
  setTimeout(() => document.getElementById('evento-titulo').focus(), 100);
}

function fecharEventoModal() {
  document.getElementById('evento-modal').style.display = 'none';
}

async function salvarEvento() {
  const titulo = document.getElementById('evento-titulo').value.trim();
  const descricao = document.getElementById('evento-descricao').value.trim();
  const data = document.getElementById('evento-data').value;
  const hora = document.getElementById('evento-hora').value;
  const tipo = document.getElementById('evento-tipo').value;
  const cor = document.getElementById('evento-cor').value;

  if (!titulo || !data) { toast('Título e data obrigatórios', 'error'); return; }

  try {
    await fetch('/api/eventos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ titulo, descricao, data, hora, tipo, cor })
    });
    fecharEventoModal();
    toast('Evento criado 📅');
    carregarEventos();
  } catch (err) { toast('Erro ao salvar', 'error'); }
}

async function deletarEvento(id) {
  const ok = await confirmModal('Esse evento será removido.', 'Deletar evento?', '📅');
  if (!ok) return;
  await fetch(`/api/eventos/${id}`, { method: 'DELETE' });
  toast('Evento removido', 'info');
  carregarEventos();
}

// Fechar modal clicando fora
document.getElementById('evento-modal')?.addEventListener('click', (e) => {
  if (e.target.id === 'evento-modal') fecharEventoModal();
});

// =====================
//  KEYBOARD SHORTCUTS
// =====================
document.addEventListener('keydown', (e) => {
  // Ctrl/Cmd + 1-6 troca de aba
  if ((e.ctrlKey || e.metaKey) && e.key >= '1' && e.key <= '6') {
    e.preventDefault();
    const tabs = ['dashboard', 'rotina', 'recorrentes', 'calendario', 'financeiro', 'alarmes'];
    trocarAba(tabs[parseInt(e.key) - 1]);
  }
});

// Enter em inputs
document.getElementById('nova-tarefa')?.addEventListener('keypress', e => {
  if (e.key === 'Enter') adicionarTarefa();
});
document.getElementById('msg-alarme')?.addEventListener('keypress', e => {
  if (e.key === 'Enter') adicionarAlarme();
});
document.getElementById('desc-transacao')?.addEventListener('keypress', e => {
  if (e.key === 'Enter') adicionarTransacao();
});

// =====================
//  INIT
// =====================
window.addEventListener('load', () => {
  document.getElementById('saudacao').textContent = saudacao();
  atualizarData();
  atualizarHora();
  setInterval(atualizarHora, 1000);

  initDashDateRange();
  initChartFilters();
  initDashToolbar();
  agendarRecargaPosAuth();

  // Sync do Open Finance ao abrir o app (1x/dia via localStorage lock)
  // Pega transações novas da Nubank sem esperar o cron 6/14h30/20h
  try {
    const ultimo = Number(localStorage.getItem('of_last_open_sync') || 0);
    const umDia = 20 * 60 * 60 * 1000; // 20h — pra sobrepor com o cron
    if (Date.now() - ultimo > umDia) {
      localStorage.setItem('of_last_open_sync', String(Date.now()));
      fetch('/api/openfinance/sync', { method: 'POST' })
        .then(r => r.ok ? r.json() : null)
        .then(d => { if (d && d.importadas > 0) carregarTransacoes(); })
        .catch(() => {});
    }
  } catch (e) { /* localStorage indisponível */ }

  conectarWebSocket();

  // Refresh a cada 30s (só se logado)
  setInterval(() => {
    if (!window.__sessaoOk && !window.__currentUser) return;
    carregarTarefas();
    carregarTransacoes();
    carregarAlarmes();
  }, 30000);

  // Stats a cada 60s
  setInterval(carregarStats, 60000);
  setInterval(carregarRankingDia, 60000);
  // Extras a cada 2 min
  setInterval(carregarDashboardExtras, 120000);

  // Definir data padrão no input como hoje (local)
  const dataInput = document.getElementById('data-tarefa');
  if (dataInput) dataInput.value = hojeLocal();

  if (typeof flatpickr === 'function') {
    document.querySelectorAll('input[type="date"]').forEach(inp => {
      flatpickr(inp, {
        locale: 'pt',
        dateFormat: 'Y-m-d',
        altInput: true,
        altFormat: 'd \\d\\e M',
        disableMobile: true
      });
    });
    document.querySelectorAll('input[type="time"]').forEach(inp => {
      flatpickr(inp, {
        locale: 'pt',
        enableTime: true,
        noCalendar: true,
        dateFormat: 'H:i',
        time_24hr: true,
        disableMobile: true
      });
    });
  }

  // Atualizar data da página de amanhã
  const amanhaDate = new Date();
  amanhaDate.setDate(amanhaDate.getDate() + 1);
  const amanhaStr = amanhaDate.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const amanhaPageLabel = document.getElementById('amanha-data');
  if (amanhaPageLabel) amanhaPageLabel.textContent = amanhaStr.charAt(0).toUpperCase() + amanhaStr.slice(1);
});

// =====================
// TAREFAS - ABAS (Hoje/Amanhã)
// =====================
let abaAtualTarefas = 'hoje';

// Função desativada - abas unificadas
function alternarAbasTarefas(aba) {
  // Agora mostra ambas simultaneamente
  renderTarefasAmanha();
}

function renderTarefasAmanha() {
  renderTarefasDia(amanhaLocal(), 'lista-tarefas-amanha', 'empty-tarefas-amanha');
}

// =====================
// CALENDÁRIO - DETALHES DO DIA
// =====================
let calDiaDetalhes = null;

function exibirDetalhesDodia(dataStr) {
  calDiaDetalhes = dataStr;
  const detalhesDiv = document.getElementById('cal-detalhes-dia');

  const data = new Date(dataStr + 'T12:00:00');
  const titulo = data.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  document.getElementById('detalhes-titulo').textContent = titulo.charAt(0).toUpperCase() + titulo.slice(1);

  // Filtrar tarefas do dia
  const tarefasDoDia = allTasks.filter(t => {
    if (!t.data_reset) return false;
    return t.data_reset.split('T')[0] === dataStr;
  });

  // Filtrar eventos do dia
  const eventosDoDia = allEventos.filter(e => e.data === dataStr);

  // Renderizar tarefas (ordenadas por hora)
  const tarefasOrdenadas = [...tarefasDoDia].sort((a, b) => {
    const horaA = a.hora || '99:99';
    const horaB = b.hora || '99:99';
    return horaA.localeCompare(horaB);
  });

  const tarefasHtml = tarefasOrdenadas.length > 0
    ? tarefasOrdenadas.map(t => {
        const catIcons = {
          geral: '📌', trabalho: '💼', estudos: '📚', saude: '💪', pessoal: '🏠'
        };
        const horaHtml = t.hora ? `⏰ ${t.hora} • ` : '';
        return `
          <div class="detalhes-item" style="border-left-color: ${t.concluida ? '#10b981' : t.prioridade === 'alta' ? '#ef4444' : t.prioridade === 'media' ? '#f59e0b' : '#10b981'};">
            <div class="detalhes-item-titulo" style="text-decoration: ${t.concluida ? 'line-through' : 'none'};">${escapeHtml(t.titulo)}</div>
            <div class="detalhes-item-meta">${horaHtml}${catIcons[t.categoria] || '📌'} ${t.categoria} • ${t.prioridade}</div>
          </div>
        `;
      }).join('')
    : '<div class="detalhes-empty">Nenhuma tarefa</div>';

  // Renderizar eventos
  const eventosHtml = eventosDoDia.length > 0
    ? eventosDoDia.map(e => {
        const hora = e.hora ? ` às ${e.hora}` : '';
        return `
          <div class="detalhes-item" style="border-left-color: ${e.cor === 'blue' ? '#3b82f6' : e.cor === 'green' ? '#10b981' : e.cor === 'orange' ? '#f59e0b' : e.cor === 'red' ? '#ef4444' : '#8b5cf6'};">
            <div class="detalhes-item-titulo">${escapeHtml(e.titulo)}</div>
            <div class="detalhes-item-meta">${e.tipo}${hora}</div>
          </div>
        `;
      }).join('')
    : '<div class="detalhes-empty">Nenhum evento</div>';

  document.getElementById('detalhes-tarefas').innerHTML = tarefasHtml;
  document.getElementById('detalhes-eventos').innerHTML = eventosHtml;
  document.getElementById('tarefas-count').textContent = tarefasDoDia.length;
  document.getElementById('eventos-count').textContent = eventosDoDia.length;

  // Feriados e aniversários (placeholders por enquanto)
  document.getElementById('detalhes-feriados').innerHTML = '<div class="detalhes-empty">Nenhum feriado</div>';
  document.getElementById('detalhes-aniversarios').innerHTML = '<div class="detalhes-empty">Nenhum aniversário</div>';
  document.getElementById('feriados-count').textContent = '0';
  document.getElementById('aniversarios-count').textContent = '0';

  detalhesDiv.style.display = 'block';
}

function fecharDetalhes() {
  document.getElementById('cal-detalhes-dia').style.display = 'none';
  calDiaDetalhes = null;
}

// =====================
// PÁGINA AMANHÃ
// =====================
let currentAmanhaFilter = 'todas';

function renderTarefasAmanhaPage() {
  const amanhaStr = amanhaLocal();

  // Filtrar tarefas de amanhã
  let tarefas = allTasks.filter(t => {
    if (!t.data_reset) return false;
    return t.data_reset.split('T')[0] === amanhaStr;
  });

  // Aplicar filtros
  if (currentAmanhaFilter === 'pendentes') {
    tarefas = tarefas.filter(t => !t.concluida);
  } else if (currentAmanhaFilter === 'concluidas') {
    tarefas = tarefas.filter(t => t.concluida);
  } else if (currentAmanhaFilter === 'alta') {
    tarefas = tarefas.filter(t => t.prioridade === 'alta');
  }

  // Ordenar por hora
  tarefas.sort((a, b) => {
    const horaA = a.hora || '99:99';
    const horaB = b.hora || '99:99';
    return horaA.localeCompare(horaB);
  });

  const lista = document.getElementById('lista-tarefas-amanha-page');
  const empty = document.getElementById('empty-tarefas-amanha-page');
  if (!lista || !empty) return; // aba/elementos removidos

  if (tarefas.length === 0) {
    lista.innerHTML = '';
    const tarefasAmanha = allTasks.filter(t => t.data_reset && t.data_reset.split('T')[0] === amanhaLocal());
    empty.style.display = tarefasAmanha.length === 0 ? 'block' : 'none';
    if (tarefasAmanha.length > 0) {
      lista.innerHTML = `<div class="mini-item-empty">Nenhuma tarefa nesse filtro</div>`;
    }
  } else {
    empty.style.display = 'none';
    lista.innerHTML = tarefas.map(task => {
      const prioridade = task.prioridade || 'media';
      const categoria = task.categoria || 'geral';
      const catIcons = {
        geral: '📌', trabalho: '💼', estudos: '📚', saude: '💪', pessoal: '🏠'
      };
      const horaHtml = task.hora ? `<span class="task-hora">⏰ ${task.hora}</span>` : '';
      return `
        <li class="task-item ${task.concluida ? 'completed' : ''}">
          <input type="checkbox" class="task-check" ${task.concluida ? 'checked' : ''}
                 onchange="marcarTarefa('${task.id}', this.checked)">
          <div class="task-content">
            <div class="task-text">${escapeHtml(task.titulo)}</div>
            <div class="task-meta">
              ${horaHtml}
              <span class="task-badge badge-${prioridade}">${prioridade}</span>
              <span class="task-cat">${catIcons[categoria] || '📌'} ${categoria}</span>
            </div>
          </div>
          <button class="btn-delete" onclick="deletarTarefa('${task.id}')" title="Deletar">✕</button>
        </li>
      `;
    }).join('');
  }

  const tarefasAmanha = allTasks.filter(t => t.data_reset && t.data_reset.split('T')[0] === amanhaLocal());
  document.getElementById('total-amanha').textContent = tarefasAmanha.length;
  document.getElementById('concluidas-amanha').textContent = tarefasAmanha.filter(t => t.concluida).length;
}

async function adicionarTarefaAmanha() {
  const input = document.getElementById('nova-tarefa-amanha');
  const titulo = input.value.trim();
  const prioridade = document.getElementById('prioridade-tarefa-amanha').value;
  const categoria = document.getElementById('categoria-tarefa-amanha').value;
  const horaTarefa = document.getElementById('hora-tarefa-amanha').value;

  if (!titulo) {
    toast('Digite o nome da tarefa', 'error');
    return;
  }

  const dataReset = amanhaLocal();

  try {
    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ titulo, prioridade, categoria, data_reset: dataReset, hora: horaTarefa || null })
    });

    if (!res.ok) {
      const erro = await res.text();
      toast('Erro ao adicionar: ' + erro, 'error');
      return;
    }

    await res.json();

    input.value = '';
    document.getElementById('hora-tarefa-amanha').value = '';
    toast('Tarefa adicionada para amanhã');

    carregarTarefas();
  } catch (err) {
    console.error('[DEBUG] Erro catch:', err);
    toast('Erro: ' + err.message, 'error');
  }
}

function filtrarAmanhaFilter(filtro) {
  currentAmanhaFilter = filtro;

  // Atualizar botões ativos
  document.querySelectorAll('[data-amanha-filter]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-amanha-filter') === filtro);
  });

  renderTarefasAmanhaPage();
}

// =====================
//  HISTÓRICO & HEATMAP
// =====================

function renderHistorico() {
  renderHistoricoFromApi().catch((err) => console.error('Erro histórico:', err));
  carregarRankingDia()
    .then(() => carregarRankingHistorico())
    .catch((err) => console.error('Erro ofensiva:', err));
}

function animateHistStat(el, target, suffix = '') {
  if (!el) return;
  const raw = String(el.textContent || '').replace(/[^\d.-]/g, '');
  const start = parseInt(raw, 10) || 0;
  if (start === target && !suffix) {
    el.textContent = target + suffix;
    return;
  }
  const dur = 450;
  const t0 = performance.now();
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(start + (target - start) * eased) + suffix;
    if (p < 1) requestAnimationFrame(tick);
    else el.textContent = target + suffix;
  };
  requestAnimationFrame(tick);
}

async function renderHistoricoFromApi() {
  let porDia = {};
  let totalHistorico = 0;
  let concluidasHistorico = 0;
  try {
    const res = await fetch('/api/tasks/stats?completo=1');
    const data = await res.json();
    if (res.ok && Array.isArray(data.historico)) {
      data.historico.forEach((h) => {
        const dia = String(h.data || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return;
        porDia[dia] = {
          total: Number(h.total) || 0,
          concluidas: Number(h.concluidas) || 0
        };
        totalHistorico += porDia[dia].total;
        concluidasHistorico += porDia[dia].concluidas;
      });
    }
  } catch (e) { /* fallback abaixo */ }

  if (!Object.keys(porDia).length) {
    allTasks.forEach(t => {
      if (!t.data_reset) return;
      const dia = t.data_reset.split('T')[0];
      if (!porDia[dia]) porDia[dia] = { total: 0, concluidas: 0 };
      porDia[dia].total++;
      if (t.concluida) porDia[dia].concluidas++;
    });
    totalHistorico = allTasks.length;
    concluidasHistorico = allTasks.filter(t => t.concluida).length;
  }

  const diasComDados = Object.keys(porDia).length;
  const taxaConc = totalHistorico > 0 ? Math.round((concluidasHistorico / totalHistorico) * 100) : 0;

  let melhorDia = 0;
  Object.values(porDia).forEach(d => {
    if (d.concluidas > melhorDia) melhorDia = d.concluidas;
  });
  const mediaDiaria = diasComDados > 0 ? Math.round(concluidasHistorico / diasComDados) : 0;

  animateHistStat(document.getElementById('hist-total-tarefas'), totalHistorico);
  animateHistStat(document.getElementById('hist-taxa-conclusao'), taxaConc, '%');
  animateHistStat(document.getElementById('hist-melhor-dia'), melhorDia);
  animateHistStat(document.getElementById('hist-media-diaria'), mediaDiaria);

  renderHeatmap(porDia);
  renderHistInsights(porDia, { diasComDados });

  renderConsistenciaHorario();

  // Render histórico de concluídas
  const concluiDasRecentemente = allTasks
    .filter(t => t.concluida)
    .sort((a, b) => {
      const da = new Date(a.concluida_em || a.updated_at || a.data_reset || 0);
      const db = new Date(b.concluida_em || b.updated_at || b.data_reset || 0);
      return db - da;
    })
    .slice(0, 10);

  const container = document.getElementById('historico-concluidas');
  if (concluiDasRecentemente.length === 0) {
    container.innerHTML = '<div class="mini-item-empty">Nenhuma tarefa concluída ainda</div>';
  } else {
    container.innerHTML = concluiDasRecentemente.map((t, i) => {
      const data = new Date(t.concluida_em || t.updated_at || t.data_reset);
      const dataStr = t.concluida_em
        ? data.toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
        : data.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
      return `
        <div class="mini-item hist-recent-item" style="animation-delay:${i * 40}ms">
          <span class="hist-recent-title">${escapeHtml(t.titulo)}</span>
          <span class="hist-recent-date">${dataStr}</span>
        </div>
      `;
    }).join('');
  }
}

async function renderConsistenciaHorario() {
  const resumoEl = document.getElementById('consistencia-resumo');
  const container = document.getElementById('consistencia-container');
  if (!resumoEl || !container) return;
  try {
    const data = await fetch('/api/tasks/consistencia?dias=30').then(r => r.json());
    if (data.erro) throw new Error(data.erro);
    resumoEl.textContent = data.resumo || '';
    const lista = data.por_tarefa || [];
    if (!lista.length) {
      container.innerHTML = '<div class="hist-consistencia-item hist-consistencia-item--empty">Conclua algumas tarefas. O horário passa a ser salvo agora.</div>';
      return;
    }
    const labelNivel = { alta: 'alta', media: 'média', baixa: 'baixa', insuficiente: '—' };
    const corNivel = {
      alta: 'var(--ok, #5baf7a)',
      media: 'var(--text-secondary)',
      baixa: 'var(--danger, #e05a4e)',
      insuficiente: 'var(--text-muted)'
    };
    container.innerHTML = lista.map((t, i) => {
      const nivel = labelNivel[t.consistencia] || t.consistencia;
      const desvio = t.desvio_minutos != null ? `±${t.desvio_minutos} min` : '';
      return `<div class="hist-consistencia-item" style="animation-delay:${i * 50}ms">
        <span class="hist-consistencia-name">${escapeHtml(t.titulo)} <span class="hist-consistencia-meta">(${t.vezes}x · média ${t.horario_medio || '—'})</span></span>
        <span class="hist-consistencia-badge hist-consistencia-badge--${t.consistencia || 'insuficiente'}" style="color:${corNivel[t.consistencia] || 'var(--text-muted)'}">consistência ${nivel}${desvio ? ' · ' + desvio : ''}</span>
      </div>`;
    }).join('');
  } catch (e) {
    resumoEl.textContent = '';
    container.innerHTML = `<div class="hist-consistencia-item hist-consistencia-item--error">Não deu pra carregar: ${escapeHtml(e.message)}</div>`;
  }
}

function heatmapCellColor(info) {
  const TEAL = '52, 211, 153';
  if (!info) return 'rgba(255,255,255,0.04)';
  const taxa = info.total > 0 ? Math.round((info.concluidas / info.total) * 100) : 0;
  if (taxa >= 90) return `rgba(${TEAL}, 0.95)`;
  if (taxa >= 70) return `rgba(${TEAL}, 0.7)`;
  if (taxa >= 50) return `rgba(${TEAL}, 0.45)`;
  if (taxa > 0) return `rgba(${TEAL}, 0.22)`;
  return 'rgba(255,255,255,0.06)';
}

function renderHeatmap(porDia) {
  const container = document.getElementById('heatmap-container');
  if (!container) return;

  const hoje = new Date();
  hoje.setHours(12, 0, 0, 0);
  const inicio = new Date(hoje);
  inicio.setFullYear(inicio.getFullYear() - 1);
  inicio.setDate(inicio.getDate() - inicio.getDay());

  const weeks = [];
  const cur = new Date(inicio);
  while (cur <= hoje) {
    const week = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(cur);
      d.setDate(cur.getDate() + i);
      if (d > hoje) {
        week.push(null);
      } else {
        const diaStr = d.toLocaleDateString('en-CA');
        week.push({ d, diaStr, info: porDia[diaStr] });
      }
    }
    weeks.push(week);
    cur.setDate(cur.getDate() + 7);
  }

  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const dayLabels = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
  let lastMonth = -1;
  let monthHtml = '';
  weeks.forEach((week, wi) => {
    const firstDay = week.find(c => c);
    if (!firstDay) return;
    const m = firstDay.d.getMonth();
    if (m !== lastMonth) {
      monthHtml += `<span class="heatmap-month" style="grid-column:${wi + 2}">${months[m]}</span>`;
      lastMonth = m;
    }
  });

  let gridHtml = '<div class="heatmap-body"><div class="heatmap-days">';
  dayLabels.forEach((lbl, i) => {
    if (i % 2 === 0) gridHtml += `<span class="heatmap-day-label">${lbl}</span>`;
    else gridHtml += '<span class="heatmap-day-label"></span>';
  });
  gridHtml += '</div><div class="heatmap-grid">';

  weeks.forEach(week => {
    gridHtml += '<div class="heatmap-week">';
    week.forEach(cell => {
      if (!cell) {
        gridHtml += '<div class="heatmap-cell heatmap-cell--empty"></div>';
        return;
      }
      const { d, diaStr, info } = cell;
      const taxa = info && info.total > 0 ? Math.round((info.concluidas / info.total) * 100) : 0;
      const label = d.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' });
      const title = info
        ? `${label}: ${info.concluidas}/${info.total} (${taxa}%)`
        : `${label}: sem tarefas`;
      gridHtml += `<div class="heatmap-cell" style="background:${heatmapCellColor(info)}" title="${escapeHtml(title)}" data-date="${diaStr}"></div>`;
    });
    gridHtml += '</div>';
  });
  gridHtml += '</div></div>';

  const legendHtml = `
    <div class="heatmap-legend">
      <span><i class="heatmap-swatch" style="background:rgba(255,255,255,0.04)"></i>Sem dados</span>
      <span><i class="heatmap-swatch" style="background:rgba(52,211,153,0.22)"></i>0–49%</span>
      <span><i class="heatmap-swatch" style="background:rgba(52,211,153,0.45)"></i>50–69%</span>
      <span><i class="heatmap-swatch" style="background:rgba(52,211,153,0.7)"></i>70–89%</span>
      <span><i class="heatmap-swatch" style="background:rgba(52,211,153,0.95)"></i>90%+</span>
    </div>
  `;

  container.innerHTML = `
    <div class="heatmap-shell">
      <div class="heatmap-months">${monthHtml}</div>
      ${gridHtml}
    </div>
    ${legendHtml}
  `;
  // quando nao cabe, comeca nos meses recentes; os antigos ficam para o lado
  const grade = container.querySelector('.heatmap-shell');
  grade.scrollLeft = grade.scrollWidth;

  requestAnimationFrame(() => {
    container.querySelectorAll('.heatmap-cell:not(.heatmap-cell--empty)').forEach((el, i) => {
      el.style.animationDelay = `${Math.min(i * 3, 500)}ms`;
      el.classList.add('heatmap-cell--animate');
    });
  });
}

function renderHistInsights(porDia, meta = {}) {
  const container = document.getElementById('hist-insights');
  if (!container) return;

  const dias = Object.entries(porDia).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 7);
  const taxas = dias.map(([, d]) => (d.total > 0 ? (d.concluidas / d.total) * 100 : 0));
  const taxaMedia7 = taxas.length ? Math.round(taxas.reduce((a, b) => a + b, 0) / taxas.length) : 0;

  let tendencia = null;
  if (dias.length >= 2) {
    tendencia = dias[0][1].concluidas >= dias[1][1].concluidas ? 'subindo' : 'caindo';
  }

  const chips = [
    { label: 'Últimos 7 dias', value: `${taxaMedia7}% média` },
    { label: 'Dias ativos', value: String(meta.diasComDados ?? Object.keys(porDia).length) },
    tendencia ? { label: 'Tendência', value: tendencia, trend: tendencia } : null
  ].filter(Boolean);

  container.innerHTML = chips.map((c, i) => `
    <div class="hist-insight-chip${c.trend ? ` hist-insight-chip--${c.trend}` : ''}" style="animation-delay:${i * 60}ms">
      <span class="hist-insight-label">${c.label}</span>
      <span class="hist-insight-value">${c.value}${c.trend === 'subindo' ? ' ↗' : c.trend === 'caindo' ? ' ↘' : ''}</span>
    </div>
  `).join('');
}

// =====================
//  DETECTOR DE PROCRASTINAÇÃO
// =====================
function detectarProcrastinacao() {
  const hoje = new Date();

  allTasks.forEach(t => {
    if (t.concluida) return;

    // Calcular dias desde a criação/adição
    const dataCriacao = new Date(t.data_reset || new Date());
    const diasAtraso = Math.floor((hoje - dataCriacao) / (1000 * 60 * 60 * 24));

    if (diasAtraso > 14 && !t.aviso_procrastinacao) {
      toast(`⏰ Alerta: "${t.titulo}" tá pendente há ${diasAtraso} dias!`, 'error');
      t.aviso_procrastinacao = true;
    }
  });
}

// =====================
//  ANÁLISE DE CORRELAÇÃO
// =====================
function analisarCorrelacaoGasto() {
  // Analisar padrão de gastos
  const diasDaSemana = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sab'];
  const gastosPorDia = {};

  allTransactions.forEach(t => {
    if (t.tipo === 'saida') {
      const data = new Date(t.data);
      const dia = diasDaSemana[data.getDay()];
      gastosPorDia[dia] = (gastosPorDia[dia] || 0) + parseFloat(t.valor);
    }
  });

  let maiorGasto = 'Sexta';
  let maiorValor = 0;
  Object.entries(gastosPorDia).forEach(([dia, valor]) => {
    if (valor > maiorValor) {
      maiorValor = valor;
      maiorGasto = dia;
    }
  });

  if (maiorGasto === 'Sexta' || maiorGasto === 'Sab' || maiorGasto === 'Dom') {
    const insight = `💰 Você gasta mais nos fins de semana! Média de R$ ${Math.round(maiorValor / 4)}/dia.`;
    return insight;
  }

  return '';
}

// =====================
//  SUGESTÕES DE HORÁRIOS
// =====================
function sugerirMelhorHorario() {
  const horariosCount = {};
  const horariosSuccess = {};

  allTasks.filter(t => t.hora && t.concluida).forEach(t => {
    const hora = t.hora.substring(0, 2);
    horariosCount[hora] = (horariosCount[hora] || 0) + 1;
    horariosSuccess[hora] = (horariosSuccess[hora] || 0) + 1;
  });

  allTasks.filter(t => t.hora).forEach(t => {
    const hora = t.hora.substring(0, 2);
    horariosCount[hora] = (horariosCount[hora] || 0) + 1;
  });

  let melhorHora = null;
  let maiorTaxa = 0;
  Object.keys(horariosCount).forEach(hora => {
    const taxa = (horariosSuccess[hora] || 0) / horariosCount[hora];
    if (taxa > maiorTaxa) {
      maiorTaxa = taxa;
      melhorHora = hora;
    }
  });

  return melhorHora ? `${melhorHora}h` : null;
}


// =====================
//  INICIALIZAÇÃO DO APP
// =====================
async function inicializarApp() {
  await carregarEstado();

  const inputData = document.getElementById('data-tarefa');
  if (inputData) inputData.value = hojeLocal();

  carregarDadosJogador();
  carregarOrcamentos();
  atualizarData();
  atualizarHora();
  saudacao();
  conectarWebSocket();
  verificarModoNoturno();
  agendarRecargaPosAuth();
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      if (!_assistOpen) toggleAssistente();
      else document.getElementById('assist-input')?.focus();
    }
    if (e.key === 'Escape' && _assistOpen) toggleAssistente();
  });

  // Atualizar hora a cada segundo
  setInterval(atualizarHora, 1000);
  // Detector de procrastinação a cada 1 minuto
  setInterval(detectarProcrastinacao, 60000);
}

// Inicializar quando DOM está pronto
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', inicializarApp);
} else {
  inicializarApp();
}
