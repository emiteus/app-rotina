// Le o que o app.js ja carregou e entrega pronto para os paineis. Nao grava nada sozinho:
// toda acao chama a mesma funcao que o resto do app usa.
/* global allTasks, allTransactions, allEventos, painelDados, hojeLocal, getDashPeriodo, getChartPeriodo, _chartHistoricoFull, _chartPresetDias,
   _ofSaldos, dashValoresVisiveis, lerCacheSaldoEmConta, LABELS_CAT_ALERTA, marcarTarefa, modoSelecao, checkinHabitoUI, trocarAba, trocarSubAbaFin,
   abrirSearchGlobal, setChartPreset, _dashFp, _chartFp, toggleModoSelecao, recarregarDadosUsuario */

const ENTRADA = { receita_trabalho: 'Trabalho', receita: 'Receita', receita_extra: 'Extra', salario: 'Salário', transferencia: 'Transferência', apostas: 'Apostas', outros: 'Outras' };
const ACENTO = { alimentacao: 'Alimentação', saude: 'Saúde', educacao: 'Educação', contas_fixas: 'Contas fixas', transferencia: 'Transferências' };
export const nomeCategoria = (c, entrada) => {
  const k = String(c || 'outros');
  const n = (entrada && ENTRADA[k]) || (typeof LABELS_CAT_ALERTA !== 'undefined' && LABELS_CAT_ALERTA[k]) || ACENTO[k];
  return n || k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ');
};

const minutos = (hora) => { const m = /^(\d{1,2}):(\d{2})/.exec(hora || ''); return m ? +m[1] * 60 + +m[2] : null; };
const dia = (v) => String(v || '').slice(0, 10);
const num = (v) => parseFloat(v) || 0;
const maisDias = (d, n) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return x.toLocaleDateString('sv-SE'); };
const entreDias = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000);

function porCategoria(lista, entrada) {
  const soma = {};
  lista.forEach((t) => { const k = t.categoria || 'outros'; soma[k] = (soma[k] || 0) + num(t.valor); });
  const total = Object.values(soma).reduce((a, b) => a + b, 0);
  return Object.entries(soma).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
    .map(([id, v]) => ({ id, nome: nomeCategoria(id, entrada), valor: v, parte: total ? v / total : 0 }));
}

// true chegou, false falhou (ou passou de 12 s sem resposta), null ainda a caminho
const FONTES = ['tarefas', 'dinheiro', 'ranking', 'historico', 'alertas', 'metas', 'pj', 'habitos'];
export const LIMITE = 12000;
function chegadas() {
  const veio = painelDados.veio || {}, noLogin = document.getElementById('login-overlay')?.style.display === 'flex';
  const demorou = !noLogin && performance.now() - (painelDados.desde || 0) > LIMITE;
  return Object.fromEntries(FONTES.map((k) => [k, veio[k] ?? (demorou ? false : null)]));
}

export function ler() {
  const agora = new Date(), hoje = hojeLocal();
  const agoraMin = agora.getHours() * 60 + agora.getMinutes() + agora.getSeconds() / 60;

  const tarefas = (allTasks || []).filter((t) => dia(t.data_reset) === hoje)
    .map((t) => ({ id: t.id, titulo: t.titulo || 'Sem título', min: minutos(t.hora), feita: !!t.concluida, prioridade: t.prioridade || 'media' }))
    .sort((a, b) => (a.min ?? 1e4) - (b.min ?? 1e4) || String(a.titulo).localeCompare(b.titulo));
  const feitas = tarefas.filter((t) => t.feita).length, pendentes = tarefas.filter((t) => !t.feita);
  const proxima = pendentes.find((t) => t.min != null && t.min >= agoraMin) || null;
  const atrasadas = pendentes.filter((t) => t.min != null && t.min < agoraMin);

  const periodo = getDashPeriodo(), trans = allTransactions || [];
  const noPeriodo = trans.filter((t) => { const d = dia(t.data); return !d || (d >= periodo.inicio && d <= periodo.fim); });
  const ent = noPeriodo.filter((t) => t.tipo === 'entrada'), sai = noPeriodo.filter((t) => t.tipo !== 'entrada');
  const entradas = ent.reduce((s, t) => s + num(t.valor), 0), saidas = sai.reduce((s, t) => s + num(t.valor), 0);
  // mesma regra do card de saldo: banco conectado, depois o ultimo saldo salvo, depois a conta do periodo
  const cache = typeof lerCacheSaldoEmConta === 'function' ? lerCacheSaldoEmConta() : null;
  const banco = _ofSaldos && _ofSaldos.contas && _ofSaldos.contas.length ? num(_ofSaldos.emConta ?? _ofSaldos.totalBanco) : cache ? num(cache.emConta) : null;

  const gastoDia = {};
  sai.forEach((t) => { const d = dia(t.data); gastoDia[d] = (gastoDia[d] || 0) + num(t.valor); });
  const gastos = [];
  for (let d = periodo.inicio; d <= periodo.fim && gastos.length < 400; d = maisDias(d, 1)) gastos.push({ dia: d, valor: gastoDia[d] || 0 });

  const corte = (a, b) => trans.reduce((s, t) => { const d = dia(t.data); return t.tipo === 'entrada' && d > a && d <= b ? s + num(t.valor) : s; }, 0);
  const ent30 = corte(maisDias(hoje, -30), hoje), ent60 = corte(maisDias(hoje, -60), maisDias(hoje, -30));

  const jogadores = ((painelDados.ranking || {}).jogadores || []).map((j) => ({ nome: j.nome, cor: j.cor || '#f97316', feitas: j.concluidas, total: j.total, pct: j.total > 0 ? j.pct : 0, eu: !!j.eu }));
  const eu = jogadores.find((j) => j.eu) || null, outros = jogadores.filter((j) => !j.eu);
  const rival = outros.length ? outros.reduce((a, b) => (b.pct > a.pct ? b : a)) : null;

  const hp = getChartPeriodo(), porDia = {};
  (_chartHistoricoFull || []).forEach((h) => { porDia[dia(h.data)] = h; });
  const historico = [];
  for (let d = hp.inicio; d <= hp.fim && historico.length < 400; d = maisDias(d, 1)) {
    const h = porDia[d];
    historico.push({ dia: d, total: h ? +h.total || 0 : 0, feitas: h ? +h.concluidas || 0 : 0 });
  }
  const hFeitas = historico.reduce((s, h) => s + h.feitas, 0), hTotal = historico.reduce((s, h) => s + h.total, 0);

  const das = ((painelDados.pj || {}).das || {}).proximo || null;
  const nome = ((window.__currentUser || {}).nome || '').trim().split(/\s+/)[0];
  return {
    agora: agoraMin, data: agora, hoje, nome,
    saudacao: (document.getElementById('saudacao') || {}).textContent || 'Olá',
    tarefas, total: tarefas.length, feitas, pct: tarefas.length ? Math.round((feitas / tarefas.length) * 100) : 0, pendentes, proxima, atrasadas,
    periodo, entradas, saidas, saldo: banco ?? entradas - saidas, saldoDoBanco: banco != null,
    variacao: ent60 > 0 ? ((ent30 - ent60) / ent60) * 100 : null,
    gastos, categorias: porCategoria(sai), origens: porCategoria(ent, true),
    lancamentos: sai.map((t) => ({ titulo: t.descricao || nomeCategoria(t.categoria), valor: num(t.valor), dia: dia(t.data), cat: t.categoria || 'outros' })).sort((a, b) => (a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : 0)),
    jogadores, eu, rival, diferenca: eu && rival ? eu.pct - rival.pct : null,
    historico, hFeitas, hTaxa: hTotal ? Math.round((hFeitas / hTotal) * 100) : 0, hPeriodo: hp,
    hPreset: [7, 30].find((n) => { const alvo = maisDias(hoje, 1 - n); return hp.inicio === alvo && hp.fim === hoje; }) || 0,
    tudo: _chartHistoricoFull || [],
    alertas: ((painelDados.alertas || {}).alertas || []).map((a) => ({ id: a.categoria, nome: nomeCategoria(a.categoria), acima: Math.round(num(a.acima)), atual: num(a.atual), media: num(a.media) })),
    metas: ((painelDados.metas || {}).metas || []).filter((m) => !m.concluida).map((m) => ({ nome: m.nome, pct: Math.min(100, Math.round(num(m.pct))), guardado: num(m.guardado), total: num(m.valor_total), mensal: num(m.mensalNecessario) })),
    das: das && das.venc ? { pago: !!das.pago, valor: das.valor ? num(das.valor) : null, dias: entreDias(hoje, dia(das.venc)), venc: dia(das.venc) } : null,
    habitos: ((painelDados.habitos || {}).habitos || []).map((h) => ({ titulo: h.titulo, feito: !!(h.hoje && h.hoje.concluida), semana: num(h.semana && h.semana.concluidas), mes: num(h.mes && h.mes.concluidas) })),
    oculto: !dashValoresVisiveis, veio: chegadas(),
  };
}

const abrirCalendario = (fp, botao) => {
  if (!fp) return;
  fp._positionElement = botao;   // o calendario abre embaixo do botao do painel
  fp.open(undefined, botao);
};

export const acoes = {
  concluir(id, feita) {
    // com a selecao em massa ligada na aba Tarefas, marcarTarefa so selecionaria
    if (modoSelecao) toggleModoSelecao();
    return marcarTarefa(id, feita);
  },
  habito: (titulo) => checkinHabitoUI(titulo, { fromAssist: false }),
  ir(aba, sub) { trocarAba(aba); if (sub) setTimeout(() => trocarSubAbaFin(sub), 100); scrollTo(0, 0); },
  buscar: () => abrirSearchGlobal(),
  ocultar: () => document.getElementById('dash-toggle-valores')?.click(),
  periodo: (botao) => abrirCalendario(_dashFp, botao),
  grafico: (dias) => setChartPreset(dias),
  graficoPeriodo: (botao) => abrirCalendario(_chartFp, botao),
  recarregar: () => (window.__sessaoOk ? recarregarDadosUsuario() : location.reload()),
};

export function aoMudar(fn) {
  document.addEventListener('painel:dados', fn);
  return () => document.removeEventListener('painel:dados', fn);
}
