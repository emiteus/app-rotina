// Pecas que todos os paineis usam. Cada painel decide onde ficam e o CSS dele decide a cara.
import { esc, icone, dinheiro, dinheiroCurto, comCentavos, hhmm, plural, diaCurto, diaSemana, intervalo, limitar, arrasto } from './base.js';

export const irPara = (aba, sub) => `data-acao="ir" data-aba="${aba}"${sub ? ` data-sub="${sub}"` : ''}`;

export function topo(d) {
  const olho = d.oculto ? 'Mostrar valores' : 'Ocultar valores';
  return `<h1 class="p-ola">${esc(d.saudacao)}</h1>
    <div class="p-botoes">
      <button type="button" class="p-botao" data-acao="buscar" data-foco="buscar" aria-label="Buscar" title="Buscar">${icone.busca}</button>
      <button type="button" class="p-botao com-texto" data-acao="periodo" data-foco="periodo" aria-label="Período: ${intervalo(d.periodo.inicio, d.periodo.fim)}" title="Período">${icone.periodo}<span>${intervalo(d.periodo.inicio, d.periodo.fim)}</span></button>
      <button type="button" class="p-botao" data-acao="ocultar" data-foco="ocultar" aria-pressed="${d.oculto}" aria-label="${olho}" title="${olho}">${d.oculto ? icone.olhoFechado : icone.olho}</button>
      <button type="button" class="p-botao" data-acao="painel" data-foco="painel" aria-label="Trocar painel" title="Trocar painel">${icone.painel}</button>
    </div>`;
}

export const tarefa = (t, d) => {
  const passou = !t.feita && t.min != null && t.min < d.agora;
  const estado = t.feita ? 'feita' : d.proxima && d.proxima.id === t.id ? 'proxima' : passou ? 'passou' : '';
  return `<button type="button" class="t ${estado}" role="checkbox" aria-checked="${t.feita}" data-acao="concluir" data-id="${esc(t.id)}" data-foco="t-${esc(t.id)}">
    <span class="t-marca">${icone.certo}</span><span class="t-nome">${esc(t.titulo)}</span>${t.min != null ? `<time class="t-hora">${hhmm(t.min)}</time>` : ''}</button>`;
};
export const listaTarefas = (d) => (d.tarefas.length
  ? `<div class="t-lista">${d.tarefas.map((t) => tarefa(t, d)).join('')}</div>`
  : `<p class="vazio">Nenhuma tarefa para hoje.</p>`);

export const fraseOfensiva = (d) => {
  if (!d.jogadores.length) return 'Ninguém na ofensiva ainda';
  if (!d.rival || d.diferenca == null) return 'Só você na ofensiva hoje';
  if (!d.diferenca) return `Empate com ${esc(d.rival.nome)}`;
  const n = plural(Math.abs(d.diferenca), 'ponto', 'pontos');
  return d.diferenca > 0 ? `Você está ${n} na frente` : `${esc(d.rival.nome)} está ${n} na frente`;
};
export const rivais = (d) => (d.jogadores.length
  ? `<div class="r-lista">${d.jogadores.map((j) => `<div class="r${j.eu ? ' eu' : ''}" style="--c:${esc(j.cor)};--v:${j.pct / 100}">
      <span class="r-nome">${esc(j.eu ? 'Você' : j.nome)}</span><span class="r-pct">${j.pct}%</span><span class="r-qtd">${j.feitas}/${j.total}</span><i class="r-barra"></i></div>`).join('')}</div>`
  : '');

export const habitos = (d) => (d.habitos.length
  ? `<div class="h-lista">${d.habitos.map((h) => `<button type="button" class="h${h.feito ? ' feito' : ''}" data-acao="habito" data-titulo="${esc(h.titulo)}" data-foco="h-${esc(h.titulo)}" aria-pressed="${h.feito}">
      <span class="h-marca">${icone.certo}</span><span class="h-nome">${esc(h.titulo)}</span><span class="h-conta">${h.feito ? 'feito hoje' : `${h.semana} na semana`}</span></button>`).join('')}</div>`
  : '<p class="vazio">Nenhum hábito cadastrado.</p>');

export const metas = (d, limite = 3) => (d.metas.length
  ? `<div class="b-lista">${d.metas.slice(0, limite).map((m) => `<div class="b" style="--v:${m.pct / 100}"><span class="b-nome">${esc(m.nome)}</span><span class="b-pct">${m.pct}%</span><i class="b-barra"></i>
      <span class="b-nota" data-valor>${dinheiroCurto(m.guardado)} de ${dinheiroCurto(m.total)}</span></div>`).join('')}</div>`
  : '<p class="vazio">Nenhuma meta ativa.</p>');

export const alertas = (d, limite = 3) => (d.alertas.length
  ? `<div class="a-lista">${d.alertas.slice(0, limite).map((a) => `<div class="a"><span class="a-nome">${esc(a.nome)}</span><span class="a-pct">+${a.acima}%</span><span class="a-nota" data-valor>${dinheiroCurto(a.atual)} no mês</span></div>`).join('')}</div>`
  : '<p class="vazio">Nenhum gasto fora do normal.</p>');

export const textoDas = (d) => {
  if (!d.das) return { titulo: 'DAS', nota: 'MEI não configurado', urgente: false };
  const { pago, dias, valor, venc } = d.das;
  const nota = pago ? 'Já pago' : dias < 0 ? `Atrasado há ${plural(-dias, 'dia', 'dias')}` : dias === 0 ? 'Vence hoje' : `Vence em ${plural(dias, 'dia', 'dias')}`;
  return { titulo: valor ? `R$ ${comCentavos(valor)}` : diaCurto(venc), nota, urgente: !pago && dias <= 5, pago, dias };
};

// barras de gasto por dia; raiz quadrada para um dia de aluguel nao achatar os outros
export const barrasGasto = (d) => {
  const lista = d.gastos.slice(-62), teto = Math.sqrt(Math.max(1, ...lista.map((g) => g.valor)));
  return `<div class="gd" role="img" aria-label="Gasto por dia no período">${lista.map((g, i) => `<i style="--h:${Math.max(0.04, Math.sqrt(g.valor) / teto).toFixed(3)};--i:${i}" title="${diaCurto(g.dia)}: ${d.oculto ? 'valor oculto' : 'R$ ' + comCentavos(g.valor)}"></i>`).join('')}</div>`;
};
export const entradasSaidas = (d) => `<span class="mais" data-valor>+ ${comCentavos(d.entradas)}</span><span class="menos" data-valor>− ${comCentavos(d.saidas)}</span>`;

export const filtrosGrafico = (d) => `<div class="g-filtros" role="group" aria-label="Período do gráfico">
    <button type="button" data-acao="grafico" data-dias="7" data-foco="g7" aria-pressed="${d.hPreset === 7}">7 dias</button>
    <button type="button" data-acao="grafico" data-dias="30" data-foco="g30" aria-pressed="${d.hPreset === 30}">30 dias</button>
    <button type="button" data-acao="grafico-periodo" data-foco="gp" aria-pressed="${!d.hPreset}">${d.hPreset ? 'Período' : intervalo(d.hPeriodo.inicio, d.hPeriodo.fim)}</button>
  </div>`;

export { dinheiro };

// ---------- Grafico de tarefas por dia, com leitura ao arrastar ----------
function caminhoSuave(p) {   // cubica monotona: a curva nunca passa do valor real
  if (p.length < 2) return p.length ? `M${p[0][0]} ${p[0][1]}` : '';
  const n = p.length, dx = [], m = [], t = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = p[i + 1][0] - p[i][0]; m[i] = (p[i + 1][1] - p[i][1]) / dx[i]; }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  let s = `M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    s += `C${(p[i][0] + h).toFixed(1)} ${(p[i][1] + t[i] * h).toFixed(1)} ${(p[i + 1][0] - h).toFixed(1)} ${(p[i + 1][1] - t[i + 1] * h).toFixed(1)} ${p[i + 1][0].toFixed(1)} ${p[i + 1][1].toFixed(1)}`;
  }
  return s;
}
let contaIds = 0;

export function grafico(el, { tipo = 'linha' } = {}) {
  const id = `g${++contaIds}`;
  el.classList.add('g', `g-${tipo}`);
  el.innerHTML = '<svg class="g-svg" aria-hidden="true"></svg><i class="g-mira"></i><i class="g-ponto"></i><p class="g-dica"></p><div class="g-eixo" aria-hidden="true"></div>';
  const svg = el.querySelector('svg'), mira = el.querySelector('.g-mira'), ponto = el.querySelector('.g-ponto'), dica = el.querySelector('.g-dica'), eixo = el.querySelector('.g-eixo');
  let dados = [], chave = '', L = 0, A = 0, X = () => 0, Y = () => 0;

  function desenhar(animar) {
    L = svg.clientWidth; A = svg.clientHeight;
    if (!L || !dados.length) { svg.innerHTML = ''; return; }
    svg.setAttribute('viewBox', `0 0 ${L} ${A}`);
    const n = dados.length, teto = Math.max(1, ...dados.map((h) => h.total)), topo = 10, base = A - 1;
    const colunas = tipo !== 'linha' && tipo !== 'relevo', passo = L / n;
    X = colunas ? (i) => passo * (i + 0.5) : (i) => (n > 1 ? 5 + (i / (n - 1)) * (L - 10) : L / 2);
    Y = (v) => base - (v / teto) * (base - topo);
    let s = '';
    if (tipo === 'linha' || tipo === 'relevo') {
      const linha = caminhoSuave(dados.map((h, i) => [X(i), Y(h.feitas)]));
      const fecha = (c) => `${c}L${X(n - 1).toFixed(1)} ${A}L${X(0).toFixed(1)} ${A}Z`;
      s = `<defs><linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--p-cor)" stop-opacity=".32"/><stop offset="1" stop-color="var(--p-cor)" stop-opacity="0"/></linearGradient>
        <linearGradient id="${id}l" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="var(--p-cor)" stop-opacity=".25"/><stop offset="1" stop-color="var(--p-cor2, var(--p-cor))"/></linearGradient></defs>`;
      if (tipo === 'relevo') s += `<path class="g-tras" d="${fecha(caminhoSuave(dados.map((h, i) => [X(i), Y(h.total)])))}"/>`;
      s += `<path class="g-area" d="${fecha(linha)}" fill="url(#${id}a)"/><path class="g-linha" d="${linha}" pathLength="1" stroke="url(#${id}l)"/>`;
    } else if (tipo === 'pontos') {
      const lado = Math.min(passo, (base - topo) / teto), r = Math.max(1, lado * 0.32);
      dados.forEach((h, i) => { for (let k = 0; k < h.total; k++) s += `<circle cx="${X(i).toFixed(1)}" cy="${(base - lado * (k + 0.5)).toFixed(1)}" r="${r.toFixed(2)}" class="${k < h.feitas ? 'on' : ''}" style="--i:${i}"/>`; });
      Y = (v) => base - lado * v;
    } else {
      const larg = Math.max(1.5, Math.min(10, passo * 0.56)), r = Math.min(larg / 2, 3);
      dados.forEach((h, i) => {
        const x = (X(i) - larg / 2).toFixed(1), barra = (v, c) => (v > 0 ? `<rect class="${c}" x="${x}" y="${Y(v).toFixed(1)}" width="${larg.toFixed(1)}" height="${(base - Y(v)).toFixed(1)}" rx="${r.toFixed(1)}" style="--i:${i}"/>` : '');
        s += barra(h.total, 'g-total') + barra(h.feitas, 'g-feitas');
      });
    }
    svg.innerHTML = s;
    el.classList.toggle('entrando', !!animar);
    const ult = dados[n - 1];
    ponto.style.transform = `translate(${X(n - 1)}px, ${Y(ult.feitas)}px)`;
    eixo.innerHTML = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i).map((i) => `<span>${diaCurto(dados[i].dia)}</span>`).join('');
  }
  const marcar = (x) => {
    if (!dados.length || !L) return;
    const n = dados.length;
    let i = 0, menor = 1e9;
    for (let k = 0; k < n; k++) { const q = Math.abs(X(k) - x); if (q < menor) { menor = q; i = k; } }
    const h = dados[i];
    el.classList.add('lendo');
    mira.style.transform = `translateX(${X(i)}px)`;
    ponto.style.transform = `translate(${X(i)}px, ${Y(h.feitas)}px)`;
    dica.innerHTML = `<b>${h.total ? `${h.feitas} de ${h.total}` : 'sem tarefas'}</b> ${diaSemana(h.dia)}, ${diaCurto(h.dia)}`;
    const metade = dica.offsetWidth / 2;
    dica.style.transform = `translateX(${limitar(X(i) - metade, 0, Math.max(0, L - metade * 2))}px)`;
  };
  const soltar = () => {
    el.classList.remove('lendo');
    if (dados.length) ponto.style.transform = `translate(${X(dados.length - 1)}px, ${Y(dados[dados.length - 1].feitas)}px)`;
  };
  let espera = 0;
  arrasto(el, {
    passar: (o) => marcar(o.x), sair: soltar, inicio: (o) => marcar(o.x), mover: (o) => marcar(o.x), fim: soltar,
    toque: (o) => { marcar(o.x); clearTimeout(espera); espera = setTimeout(soltar, 2600); },
  });
  const tam = new ResizeObserver(() => { if (svg.clientWidth !== L || svg.clientHeight !== A) desenhar(false); });
  tam.observe(el);
  return {
    atualizar(d) {
      const nova = JSON.stringify(d.historico);
      if (nova === chave) return;
      chave = nova; dados = d.historico;
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', `Tarefas concluídas por dia, ${intervalo(d.hPeriodo.inicio, d.hPeriodo.fim)}: ${d.hFeitas} no total, ${d.hTaxa}% de conclusão`);
      desenhar(true);
    },
    parar() { tam.disconnect(); clearTimeout(espera); },
  };
}
