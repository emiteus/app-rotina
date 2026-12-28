// Efeitos visuais do App Rotina. So le os dados que o app.js ja carregou; nao grava nada.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const calmo = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const VERDE = '52, 211, 153';
  const tarefasDeHoje = () => {
    const hoje = hojeLocal();
    return (allTasks || []).filter((t) => t.data_reset && String(t.data_reset).split('T')[0] === hoje);
  };
  const minutos = (hora) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(hora || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const relogio = (min) => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(Math.floor(min % 60)).padStart(2, '0');
  const agoraMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; };

  // ---------- Linha do dia ----------
  const caixa = $('dia-regua');
  const tela = $('dia-canvas');
  const camada = $('dia-tarefas');
  let foco = null;      // minuto sob o mouse
  let onda = 0;         // 0..1, forca da onda do mouse
  let ondaEm = 0;
  let entrada = calmo ? 1 : 0;
  let quadro = 0;
  let inicioEntrada = 0;

  function desenhar() {
    quadro = 0;
    const L = caixa.clientWidth, A = caixa.clientHeight;
    if (!L) return;
    const dpr = window.devicePixelRatio || 1;
    if (tela.width !== Math.round(L * dpr) || tela.height !== Math.round(A * dpr)) {
      tela.width = Math.round(L * dpr); tela.height = Math.round(A * dpr);
    }
    const c = tela.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, L, A);
    const agora = agoraMin();
    const passo = L < 560 ? 20 : 10;
    const base = A - 1;
    for (let m = 0; m <= 1440; m += passo) {
      const x = 0.5 + (m / 1440) * (L - 1);
      const dAgora = (m - agora) / 55;
      const dFoco = foco == null && onda < 0.01 ? 9 : (m - ondaEm) / 70;
      const h = (m % 60 === 0 ? 14 : 8) + 30 * Math.exp(-dAgora * dAgora) + 24 * onda * Math.exp(-dFoco * dFoco);
      const surge = Math.max(0, Math.min(1, entrada * 1.6 - (m / 1440) * 0.6));
      const passado = m <= agora;
      const alfa = passado ? 0.22 + 0.78 * Math.pow(m / Math.max(agora, 1), 2.4) : 0.26 + 0.45 * onda * Math.exp(-dFoco * dFoco);
      c.strokeStyle = passado ? `rgba(${VERDE}, ${alfa * surge})` : `rgba(255, 255, 255, ${alfa * surge})`;
      c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(x, base); c.lineTo(x, base - h * surge); c.stroke();
    }
    const xa = (agora / 1440) * (L - 1);
    const luz = c.createRadialGradient(xa, base, 0, xa, base, 130);
    luz.addColorStop(0, `rgba(${VERDE}, ${0.2 * entrada})`); luz.addColorStop(1, `rgba(${VERDE}, 0)`);
    c.fillStyle = luz; c.fillRect(xa - 130, base - 130, 260, 130);
    const feixe = c.createLinearGradient(0, 0, 0, base);
    feixe.addColorStop(0, `rgba(${VERDE}, 0)`); feixe.addColorStop(1, `rgba(167, 243, 208, ${entrada})`);
    c.fillStyle = feixe; c.fillRect(xa - 0.75, 0, 1.5, base);

    const alvo = foco == null ? 0 : 1;
    let vivo = false;
    if (Math.abs(alvo - onda) > 0.005) { onda += (alvo - onda) * 0.16; vivo = true; } else onda = alvo;
    if (foco != null && Math.abs(foco - ondaEm) > 0.5) { ondaEm += (foco - ondaEm) * 0.25; vivo = true; }
    if (entrada < 1) {
      const t = performance.now();
      inicioEntrada = inicioEntrada || t;
      entrada = Math.min(1, (t - inicioEntrada) / 700); vivo = true;
    }
    if (vivo) pedir();
  }
  function pedir() { if (!quadro) quadro = requestAnimationFrame(desenhar); }

  function montarDia() {
    if (!caixa) return;
    const agora = agoraMin();
    const L = caixa.clientWidth;
    const lista = tarefasDeHoje();
    const comHora = lista.map((t) => ({ t, m: minutos(t.hora) })).filter((x) => x.m != null).sort((a, b) => a.m - b.m);
    const proxima = comHora.find((x) => !x.t.concluida && x.m >= agora);
    const atrasadas = comHora.filter((x) => !x.t.concluida && x.m < agora).length;
    const pendentes = lista.filter((t) => !t.concluida).length;

    const titulo = $('dia-titulo'), nota = $('dia-nota');
    if (proxima) {
      const falta = Math.round(proxima.m - agora);
      const h = Math.floor(falta / 60), mi = falta % 60;
      titulo.textContent = proxima.t.titulo;
      nota.textContent = `às ${relogio(proxima.m)}, daqui a ${h ? h + ' h ' : ''}${mi || !h ? mi + ' min' : ''}`.trim();
    } else if (!lista.length) {
      titulo.textContent = 'Dia livre'; nota.textContent = 'Nenhuma tarefa para hoje';
    } else if (!pendentes) {
      titulo.textContent = 'Tudo feito por hoje'; nota.textContent = `${lista.length} de ${lista.length} tarefas concluídas`;
    } else {
      titulo.textContent = pendentes === 1 ? 'Falta 1 tarefa' : `Faltam ${pendentes} tarefas`;
      nota.textContent = atrasadas ? `${atrasadas} já ${atrasadas === 1 ? 'passou' : 'passaram'} do horário` : 'Sem horário marcado';
    }
    $('dia-agora').textContent = relogio(agora);
    $('dia-agora').style.left = Math.max(24, Math.min(L - 24, (agora / 1440) * L)) + 'px';

    camada.textContent = '';
    const fim = [-99, -99];
    comHora.forEach(({ t, m }) => {
      const x = (m / 1440) * L;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dia-tarefa' + (t.concluida ? ' feita' : m < agora ? ' atrasada' : '');
      b.title = `${relogio(m)} ${t.titulo}`;
      b.setAttribute('aria-label', b.title + (t.concluida ? ', concluída' : ', pendente'));
      b.onclick = () => trocarAba('tarefas');
      const nome = document.createElement('span');
      nome.textContent = t.titulo;
      const larg = Math.min(178, t.titulo.length * 6.4 + 18);
      const vira = x + larg > L;
      const ini = vira ? x - larg : x;
      const faixa = L < 560 ? -1 : fim.findIndex((f) => f + 8 < ini);
      if (faixa >= 0) { fim[faixa] = ini + larg; b.appendChild(nome); }
      if (vira) b.classList.add('vira');
      b.style.left = x + 'px';
      b.style.setProperty('--faixa', Math.max(0, faixa));
      camada.appendChild(b);
    });
    pedir();
  }

  if (caixa) {
    caixa.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const r = caixa.getBoundingClientRect();
      const novo = Math.max(0, Math.min(1439, ((e.clientX - r.left) / r.width) * 1440));
      if (foco == null && onda < 0.01) ondaEm = novo;
      foco = novo;
      const mira = $('dia-mira');
      mira.textContent = relogio(novo); mira.style.left = (e.clientX - r.left) + 'px'; mira.style.opacity = 1;
      pedir();
    });
    caixa.addEventListener('pointerleave', () => { foco = null; $('dia-mira').style.opacity = 0; pedir(); });
    new ResizeObserver(montarDia).observe(caixa);
    setInterval(() => { if (!document.hidden && caixa.clientWidth) montarDia(); }, 30000);
  }

  // ---------- Anel: um segmento por tarefa ----------
  function montarAnel() {
    const el = $('dash-anel');
    if (!el) return;
    const total = Number($('dash-tarefas-total').textContent) || 0;
    const feitas = Number($('dash-tarefas-concluidas').textContent) || 0;
    const chave = feitas + '/' + total;
    if (el.dataset.chave === chave) return;
    el.dataset.chave = chave;
    const n = Math.max(1, total), volta = 2 * Math.PI * 38, vao = n > 1 ? Math.min(7, volta / n / 3) : 0, parte = volta / n;
    let s = '';
    for (let i = 0; i < n; i++) {
      s += `<circle cx="44" cy="44" r="38" class="${i < feitas ? 'on' : ''}" style="--i:${i}" stroke-dasharray="${parte - vao} ${volta - parte + vao}" stroke-dashoffset="${-(i * parte + vao / 2)}"/>`;
    }
    el.innerHTML = `<svg viewBox="0 0 88 88" aria-hidden="true">${s}</svg>`;
  }

  // ---------- Gasto por dia, no card de saldo ----------
  function montarGastos() {
    const el = $('dash-gastos');
    if (!el) return;
    const { inicio, fim } = getDashPeriodo();
    const soma = {};
    (allTransactions || []).forEach((t) => {
      const d = String(t.data || '').slice(0, 10);
      if (t.tipo !== 'entrada' && d >= inicio && d <= fim) soma[d] = (soma[d] || 0) + (parseFloat(t.valor) || 0);
    });
    const dias = [];
    for (let d = new Date(inicio + 'T12:00:00'), z = new Date(fim + 'T12:00:00'); d <= z && dias.length < 62; d.setDate(d.getDate() + 1)) {
      dias.push(d.toLocaleDateString('sv-SE'));
    }
    // raiz quadrada: um dia de aluguel nao achata os outros
    const teto = Math.sqrt(Math.max(1, ...dias.map((d) => soma[d] || 0)));
    el.innerHTML = dias.map((d, i) => `<i style="--h:${Math.max(0.05, Math.sqrt(soma[d] || 0) / teto).toFixed(3)};--i:${i}" title="${d.slice(8)}/${d.slice(5, 7)}: ${formatBRL(soma[d] || 0)}"></i>`).join('');
  }

  // ---------- Saldo: conta ate o valor e apaga os centavos ----------
  const saldo = $('dash-saldo');
  let saldoAtual = 0, contagem = 0;
  const lerBRL = (s) => { const v = parseFloat(s.replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.')); return /[-−]/.test(s) ? -Math.abs(v) : v; };
  function pintarSaldo(texto) {
    const i = texto.lastIndexOf(',');
    saldo.textContent = i > 0 ? texto.slice(0, i) : texto;
    if (i > 0) { const c = document.createElement('small'); c.textContent = texto.slice(i); saldo.appendChild(c); }
    olhoSaldo.takeRecords();
  }
  const olhoSaldo = new MutationObserver(() => {
    const texto = saldo.textContent, alvo = lerBRL(texto);
    cancelAnimationFrame(contagem);
    if (!Number.isFinite(alvo) || calmo || document.hidden || alvo === saldoAtual) { if (Number.isFinite(alvo)) saldoAtual = alvo; pintarSaldo(texto); return; }
    const de = saldoAtual, t0 = performance.now();
    saldoAtual = alvo;
    const anda = (t) => {
      const p = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - p, 4);
      pintarSaldo(p < 1 ? formatBRL(de + (alvo - de) * e) : texto);
      if (p < 1) contagem = requestAnimationFrame(anda);
    };
    contagem = requestAnimationFrame(anda);
  });
  if (saldo) olhoSaldo.observe(saldo, { childList: true, characterData: true, subtree: true });

  // o app.js reescreve esses textos a cada atualizacao do Dashboard
  let espera = 0;
  const atualizar = () => { cancelAnimationFrame(espera); espera = requestAnimationFrame(() => { montarDia(); montarAnel(); montarGastos(); }); };
  const olho = new MutationObserver(atualizar);
  ['dash-tarefas-total', 'dash-saidas'].forEach((id) => { if ($(id)) olho.observe($(id), { childList: true }); });

  // ---------- Marcador que desliza entre as abas ----------
  function marcador(grupo, seletor) {
    const m = document.createElement('span');
    m.className = 'marcador'; m.setAttribute('aria-hidden', 'true');
    grupo.prepend(m); grupo.classList.add('com-marcador');
    const mover = () => {
      const a = grupo.querySelector(seletor + '.active');
      if (!a || !a.offsetWidth) { m.style.opacity = 0; return; }
      const primeiro = m.style.opacity !== '1';
      if (primeiro) m.style.transition = 'none';
      m.style.transform = `translate(${a.offsetLeft}px, ${a.offsetTop}px)`;
      m.style.width = a.offsetWidth + 'px'; m.style.height = a.offsetHeight + 'px'; m.style.opacity = '1';
      if (primeiro) { m.offsetWidth; m.style.transition = ''; }
    };
    new MutationObserver(mover).observe(grupo, { attributes: true, attributeFilter: ['class'], subtree: true });
    new ResizeObserver(mover).observe(grupo);
    grupo.querySelectorAll(seletor).forEach((b) => new ResizeObserver(mover).observe(b));
    mover();
  }
  document.querySelectorAll('.sidebar .nav').forEach((g) => marcador(g, '.nav-btn'));
  document.querySelectorAll('.fin-subtabs--pills').forEach((g) => marcador(g, '.fin-subtab-btn'));

  // ---------- Borda que acende perto do mouse ----------
  if (matchMedia('(hover: hover)').matches) {
    let ultimo = null;
    document.addEventListener('pointermove', (e) => {
      ultimo = e.target.closest && e.target.closest('.main') ? e : null;
      if (!ultimo || document._luz) return;
      document._luz = requestAnimationFrame(() => {
        document._luz = 0;
        if (!ultimo) return;
        document.querySelectorAll('.tab-content.active :is(.card, .panel, .form-card, .stat-box, .finance-box, .despesas-kpi, .extrato-kpi, .fin-cat-list-card, .fin-donut-card, .calendario-wrapper, .tasks-day-panel)').forEach((c) => {
          const r = c.getBoundingClientRect();
          if (!r.width) return;
          c.style.setProperty('--mx', ultimo.clientX - r.left + 'px');
          c.style.setProperty('--my', ultimo.clientY - r.top + 'px');
        });
      });
    }, { passive: true });
  }
})();
