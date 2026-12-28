// Horizonte: o ceu na hora de agora. O sol anda pela curva do dia, as tarefas ficam nela e arrastar viaja no tempo.
import { limitar, mistura, suave, hhmm, duracao, esc, icone, pintar, contar, arrasto, calmo, fonteExtra } from './base.js';
import { CHEIO, RUIDO, programa, quadrado, palco } from './gl.js';
import * as m from './modulos.js';

// ---------- Sol e lua ----------
// Altura do sol pela data, no centro-sul do Brasil. E aproximada, por isso o painel nao mostra hora de nascer nem de se por.
const LAT = -21.5 * Math.PI / 180;
function sol(data) {
  const n = Math.floor((data - new Date(data.getFullYear(), 0, 0)) / 864e5);
  const dec = -23.44 * Math.PI / 180 * Math.cos((2 * Math.PI / 365) * (n + 10));
  return (min) => Math.asin(Math.sin(LAT) * Math.sin(dec) + Math.cos(LAT) * Math.cos(dec) * Math.cos(((min - 722) / 720) * Math.PI)) * 180 / Math.PI;
}
// 0 = nova, 0.5 = cheia
const faseDaLua = (data) => ((((data - Date.UTC(2000, 0, 6, 18, 14)) / 864e5) % 29.530588) + 29.530588) % 29.530588 / 29.530588;

// ---------- Cores por altura do sol ----------
const cor = (h) => [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2);
const PALETA = [
  //  graus   alto       meio       horizonte  luz        mar        destaque
  [-90, '#02040B', '#060B1B', '#0D1730', '#BFD0FF', '#02040A', '#B4C4FF'],
  [-18, '#03060F', '#080F24', '#121E3D', '#BFD0FF', '#03060E', '#B4C4FF'],
  [-11, '#070C22', '#151D47', '#38366A', '#C9B8E8', '#050917', '#BDB8F5'],
  [-5, '#10183F', '#3C3470', '#C4657A', '#FF9E86', '#0A0E22', '#F5A3A8'],
  [0, '#1B2A62', '#7C5488', '#FF9C5C', '#FFB26E', '#101632', '#FFB37D'],
  [6, '#1F4480', '#6F8FB0', '#FFC98A', '#FFD79A', '#0D2242', '#FFCB85'],
  [16, '#174B8A', '#4A88BE', '#C6DBE2', '#FFF0CC', '#0A2A4C', '#FFDA8F'],
  [90, '#0D3E7C', '#266FB2', '#8FC4E2', '#FFFAEA', '#082848', '#FFDF94'],
].map(([g, ...c]) => [g, ...c.map(cor)]);
function luzDoDia(alt, tarde) {
  let i = 0; while (i < PALETA.length - 2 && alt > PALETA[i + 1][0]) i++;
  const a = PALETA[i], b = PALETA[i + 1], t = suave(a[0], b[0], alt);
  const r = [1, 2, 3, 4, 5, 6].map((k) => a[k].map((v, j) => mistura(v, b[k][j], t)));
  if (!tarde && alt > -12 && alt < 10) r[2] = r[2].map((v, j) => mistura(v, v * [0.92, 1.0, 1.25][j], 1 - Math.abs(alt + 1) / 11)); // manha mais rosada
  return { alto: r[0], meio: r[1], hor: r[2], luz: r[3], mar: r[4], destaque: r[5] };
}
const css = (c, a) => `rgb(${c.map((v) => Math.round(255 * limitar(v) ** (1 / 2.2))).join(' ')}${a == null ? '' : ` / ${a}`})`;

const FRAG = `#version 300 es
precision highp float;
in vec2 uv; out vec4 saida;
uniform vec2 tam, astro, lua; uniform float e, t, hor, alt, noite, fase, desvio, raio, mar;
uniform vec3 cAlto, cMeio, cHor, cLuz, cMar;
${RUIDO}
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * ruido(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; } return s; }

// cor do ceu numa altura acima do horizonte (px), com o brilho do sol em volta
vec3 ceu(vec2 p, bool nitido) {
  float y = max(p.y, 0.) / 460.;
  vec3 c = mix(cHor, cMeio, smoothstep(0., .42, y));
  c = mix(c, cAlto, smoothstep(.22, 1.05, y));
  vec2 v = p - astro; float baixo = 1. - smoothstep(4., 28., alt), d = length(v * vec2(1., mix(1., 1.7, baixo))) / 100.;
  float dia = smoothstep(-9., 1., alt);
  c += cLuz * dia * (exp(-d * 5.) * .85 + exp(-d * 1.35) * mix(.16, .5, baixo));
  vec2 vl = p - lua; float dl = length(vl) / 100.;
  c += vec3(.55, .66, 1.) * noite * (exp(-dl * 6.) * .22 + exp(-dl * 1.6) * .05) * (1. - abs(fase * 2. - 1.));
  if (!nitido) return c + cLuz * dia * exp(-d * d * 26.) * 3.;

  // estrelas
  vec2 g = (p + vec2(desvio, 0.)) / 17., i = floor(g), f = fract(g) - .5;
  float h = acaso(i + 3.7); vec2 o = (vec2(acaso(i + 1.7), acaso(i + 9.1)) - .5) * .8;
  float br = pow(smoothstep(.5, 1., h), 5.);
  c += vec3(.85, .9, 1.) * noite * br * exp(-dot(f - o, f - o) * mix(520., 230., br)) * (.7 + .3 * sin(t * (.6 + 2. * h) + h * 90.)) * smoothstep(10., 150., p.y) * 1.6;

  // nuvens finas, em perspectiva
  float k = 1. / (y + .16);
  vec2 q = vec2((p.x - tam.x / e * .5 + desvio * .25) / 460. * k * 1.5, k * 1.9) + vec2(t * .010, 0.);
  float n = fbm(q + fbm(q * 1.7) * .55), nuvem = smoothstep(.46, .86, n) * smoothstep(.03, .22, y) * (1. - smoothstep(.75, 1.25, y));
  vec3 clara = mix(cHor, cLuz, .45) * mix(.06, 1., dia) + cLuz * dia * exp(-d * 1.5) * .8;
  c = mix(c, clara, nuvem * mix(.34, .62, dia));

  // disco do sol
  float s = 1. - smoothstep(raio - .9, raio + .9, length(v));
  c = mix(c, mix(vec3(1.5, 1.45, 1.3), cLuz * 1.7, baixo * .7), s * smoothstep(-8., -2., alt));
  // lua, com a fase do dia
  float rl = 15., q2 = length(vl) / rl;
  if (q2 < 1.08 && noite > .01) {
    vec3 nn = vec3(vl / rl, sqrt(max(0., 1. - q2 * q2)));
    float a = fase * 6.2831853; vec3 L = vec3(sin(a), 0., -cos(a));
    float claro = smoothstep(-.08, .22, dot(nn, L)), manchas = .78 + .22 * smoothstep(.35, .65, fbm(vl * .16 + 4.));
    c = mix(c, mix(c * 1.02, vec3(.93, .95, 1.) * manchas, claro), (1. - smoothstep(.95, 1.05, q2)) * noite);
  }
  return c;
}
void main() {
  vec2 p = gl_FragCoord.xy / e; p.y = tam.y / e - p.y;           // px do CSS, y para baixo
  float y = hor - p.y; vec3 c;
  if (y >= 0.) c = ceu(vec2(p.x, y), true);
  else {
    float d = -y, z = 260. / (d + 7.), x = (p.x - tam.x / e * .5) / 100.;
    vec2 w = vec2(x * z * .55 + desvio * .002, z * 1.25);
    float o1 = ruido(w * vec2(2.3, 9.) + vec2(t * .35, t * 1.1)), o2 = ruido(w * vec2(5.9, 19.) - vec2(t * .5, -t * 1.9));
    float o = (o1 * .6 + o2 * .4 - .5) * smoothstep(0., 26., d);
    vec3 r = ceu(vec2(p.x + o * (20. + d * .5), d * 1.15 + o * (26. + d * .55) + 2.), false);
    float espelho = mix(.92, .20, smoothstep(0., 250., d));
    c = mix(cMar, r, espelho);
    // caminho de luz
    float forte = smoothstep(-9., 2., alt), lx = mix(lua.x, astro.x, step(.5, forte)), abre = 9. + d * .42;
    float longe = (p.x - lx + o * 46.) / abre, faixa = exp(-longe * longe), brilhos = smoothstep(.56, .80, o1 * .5 + o2 * .5 + .1 * sin(t + p.x * .1));
    vec3 lz = forte > .5 ? cLuz : vec3(.72, .80, 1.) * noite * (1. - abs(fase * 2. - 1.));
    c += lz * faixa * brilhos * mix(1.2, .25, smoothstep(0., 240., d)) * (forte > .5 ? forte * (1. - smoothstep(25., 75., alt) * .45) : .55);
    c = mix(c, cMar * .55, smoothstep(120., 640., d) * mar);
    c += cHor * .25 * exp(-d * .35);                              // fio claro onde a agua encontra o ceu
  }
  c = pow(max(c, 0.) / (1. + max(c - .85, 0.) * .55), vec3(1. / 2.2));
  saida = vec4(c + (acaso(gl_FragCoord.xy + fract(t) * 61.) - .5) / 255. * 1.6, 1.);
}`;

export function montar(raiz) {
  fonteExtra('Google+Sans+Flex:ROND,wdth,wght@0..100,25..151,100..900');
  raiz.innerHTML = `
    <canvas class="z-ceu" aria-hidden="true"></canvas>
    <section class="p-cena z-cena" aria-label="Céu do dia">
      <canvas class="z-curva" aria-hidden="true"></canvas>
      <header class="p-topo"></header>
      <div class="z-relogio"><p class="z-data"></p><p class="z-hora"></p></div>
      <p class="z-dica" aria-hidden="true"></p>
      <div class="z-foco" data-de="tarefas"></div>
    </section>
    <div class="z-grade">
      <section class="z v-saldo" data-de="dinheiro"><h2 class="rot">Saldo total</h2><p class="num" data-valor></p><p class="fluxo"></p><div class="gasto-dia"></div></section>
      <section class="z v-dia" data-de="tarefas"><h2 class="rot">Hoje</h2><div class="z-anel"></div></section>
      <section class="z v-ofensiva" data-de="ranking"><h2 class="rot">Ofensiva</h2><div></div></section>
      <section class="z v-tarefas" data-de="tarefas"><h2 class="rot">Tarefas <button type="button" ${m.irPara('tarefas')}>Ver todas</button></h2><div></div></section>
      <section class="z v-grafico" data-de="historico"><h2 class="rot">Tarefas concluídas</h2><p class="num"></p><div class="filtros"></div><div class="graf"></div></section>
      <section class="z v-habitos" data-de="habitos"><h2 class="rot">Hábitos</h2><div></div></section>
      <button type="button" class="z v-das" data-de="pj" ${m.irPara('financeiro', 'fin-pj')} data-foco="das"></button>
      <section class="z v-metas" data-de="metas"><h2 class="rot">Metas <button type="button" ${m.irPara('financeiro', 'fin-metas')}>Ver metas</button></h2><div></div></section>
      <section class="z v-alertas" data-de="alertas"><h2 class="rot">Alertas <button type="button" ${m.irPara('financeiro')}>Ver gastos</button></h2><div></div></section>
    </div>`;
  const $ = (s) => raiz.querySelector(s);
  const cena = $('.z-cena'), curva = $('.z-curva'), foco = $('.z-foco'), dica = $('.z-dica');
  const g = m.grafico($('.graf'), { tipo: 'relevo' });
  const tema = document.querySelector('meta[name="theme-color"]'), temaAntes = tema?.content;

  let d = null, viagem = 0, segura = false, solto = -1e9, escolhida = null, entra = calmo() ? 1 : 0, geo = null, altura = null, luz = null, tremor = '';
  const agora = () => d.agora + viagem;
  const naCurva = (min) => {
    const a = altura(min), s = Math.sin(a * Math.PI / 180);
    return { x: geo.x0 + (min / 1440) * geo.lx, y: geo.hor - (a > 0 ? Math.pow(s, 0.8) * geo.amp : s * geo.baixo), a };
  };
  function medir() {
    const L = cena.clientWidth, A = cena.clientHeight, lado = parseFloat(getComputedStyle(cena).getPropertyValue('--borda')) || 0, larga = L >= 900;
    const folga = larga ? 40 : 20;
    geo = { L, A, lado, larga, hor: A * 0.69, x0: lado + folga, lx: L - lado - folga * 2 };
    const relogio = $('.z-relogio');                                       // a curva comeca logo abaixo do relogio: nada fica escondido atras dele
    geo.amp = geo.hor - (relogio.offsetTop + relogio.offsetHeight + (larga ? 14 : 12)); geo.baixo = larga ? 56 : 40;
    cena.style.setProperty('--hor', geo.hor + 'px');
  }

  const c2 = curva.getContext('2d');
  function desenharCurva(t) {
    const e = Math.min(devicePixelRatio || 1, 2), L = geo.L, A = geo.A;
    if (curva.width !== Math.round(L * e) || curva.height !== Math.round(A * e)) { curva.width = Math.round(L * e); curva.height = Math.round(A * e); }
    c2.setTransform(e, 0, 0, e, 0, 0); c2.clearRect(0, 0, L, A);
    c2.lineCap = 'round'; c2.lineJoin = 'round';
    const h = ((agora() % 1440) + 1440) % 1440, passo = 8;
    let antes = naCurva(0);
    for (let k = passo; k <= 1440 * entra; k += passo) {
      const p = naCurva(k), noite = p.y > geo.hor;
      c2.globalAlpha = (k <= h ? 0.85 : 0.3) * (noite ? 0.5 : 1);
      c2.strokeStyle = '#fff'; c2.lineWidth = 1.25;
      if (!noite || (k / passo) % 2) { c2.beginPath(); c2.moveTo(antes.x, antes.y); c2.lineTo(p.x, p.y); c2.stroke(); }
      antes = p;
    }
    const alvo = focada();
    d.tarefas.forEach((x) => {
      if (x.min == null || x.min > 1440 * entra) return;
      const p = naCurva(x.min), eu = alvo && alvo.id === x.id, r = x.feita ? 3.2 : 4.6;
      c2.globalAlpha = 1;
      if (x.feita) { c2.fillStyle = '#fff'; c2.globalAlpha = 0.9; c2.beginPath(); c2.arc(p.x, p.y, r, 0, 7); c2.fill(); }
      else {
        c2.fillStyle = css(luz.alto); c2.strokeStyle = x.min < d.agora ? '#FFB28A' : '#fff'; c2.lineWidth = 2;
        c2.beginPath(); c2.arc(p.x, p.y, r, 0, 7); c2.fill(); c2.stroke();
      }
      if (eu && !x.feita) {
        const q = calmo() ? 0.4 : (t * 0.55) % 1;
        c2.globalAlpha = (1 - q) * 0.8; c2.lineWidth = 1.2; c2.beginPath(); c2.arc(p.x, p.y, r + 3 + q * 12, 0, 7); c2.stroke();
      }
    });
    if (Math.abs(viagem) > 3) {                                          // onde o agora ficou
      const p = naCurva(d.agora); c2.globalAlpha = 0.9; c2.strokeStyle = '#fff'; c2.lineWidth = 1.5;
      c2.beginPath(); c2.moveTo(p.x, p.y - 9); c2.lineTo(p.x, p.y + 9); c2.stroke();
    }
    c2.globalAlpha = 1;
  }

  function focada() {
    if (escolhida) { const x = d.tarefas.find((y) => y.id === escolhida); if (x) return x; }
    if (Math.abs(viagem) > 6) {
      const h = agora(), perto = d.tarefas.filter((x) => x.min != null).sort((a, b) => Math.abs(a.min - h) - Math.abs(b.min - h))[0];
      return perto && Math.abs(perto.min - h) < 40 ? perto : null;
    }
    return d.proxima || d.atrasadas[0] || d.pendentes[0] || null;
  }
  function pintarTexto() {
    const h = agora(), txt = hhmm(h), x = focada();
    if (tremor !== txt) { tremor = txt; $('.z-hora').innerHTML = `${txt.slice(0, 2)}<i>:</i>${txt.slice(3)}`; }
    $('.z-data').textContent = d.data.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    if (x) {
      const nota = x.feita ? 'Concluída' : x.min == null ? 'Sem horário' : x.min >= d.agora ? `às ${hhmm(x.min)}, daqui a ${duracao(x.min - d.agora)}` : `era às ${hhmm(x.min)}`;
      pintar(foco, `<div><p class="z-titulo">${esc(x.titulo)}</p><p class="z-nota">${nota}</p></div>
        <button type="button" class="z-marcar${x.feita ? ' feita' : ''}" role="checkbox" aria-checked="${x.feita}" data-acao="concluir" data-id="${esc(x.id)}" data-foco="foco" aria-label="Concluir ${esc(x.titulo)}">${icone.certo}</button>`);
    } else {
      const depois = d.tarefas.find((y) => y.min != null && y.min > h), longe = Math.abs(viagem) > 6;
      const v = longe ? ['Livre', depois ? `até ${hhmm(depois.min)}, ${depois.titulo}` : 'até o fim do dia'] : d.total ? ['Tudo feito por hoje', `${d.feitas} de ${d.total} tarefas concluídas`] : ['Dia livre', 'Nenhuma tarefa para hoje'];
      pintar(foco, `<div><p class="z-titulo">${v[0]}</p><p class="z-nota">${esc(v[1])}</p></div>`);
    }
  }
  let corAntes = '';
  function vestir() {                                                      // o painel inteiro usa a luz da hora
    const c = css(luz.destaque);
    if (c === corAntes) return;
    corAntes = c;
    raiz.style.setProperty('--p-cor', c); raiz.style.setProperty('--p-cor2', '#fff');
    raiz.style.setProperty('--z-mar', css(luz.mar)); raiz.style.setProperty('--p-fundo', css(luz.mar.map((v) => v * 0.55)));
    if (tema) tema.content = css(luz.alto);
  }

  const p = palco($('.z-ceu'), {
    escala: 1.5, fps: () => (segura || viagem || entra < 1 ? 60 : scrollY > innerHeight ? 12 : 30),
    iniciar(gl) {
      const quad = quadrado(gl), ceu = programa(gl, CHEIO, FRAG);
      return {
        quadro(t, dt, z) {
          if (!d) return;
          medir();
          const parado = calmo();
          entra = parado ? 1 : Math.min(1, entra + dt / 1.2);
          if (!segura && performance.now() - solto > 1600) { viagem = parado ? 0 : mistura(viagem, 0, 1 - Math.exp(-dt * 4)); if (Math.abs(viagem) < 0.5) viagem = 0; }
          const h = ((agora() % 1440) + 1440) % 1440, a = altura(h);
          luz = luzDoDia(a, h > 722); vestir(); pintarTexto(); desenharCurva(t);
          const s = naCurva(h), rola = Math.max(0, scrollY), sobe = rola * 0.92, hor = geo.hor - sobe;
          const lua = { x: s.x, y: Math.max(20, Math.pow(Math.max(0, -Math.sin(a * Math.PI / 180)), 0.7) * geo.amp * 0.95) };
          gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, z.w, z.h);
          ceu.usar({
            tam: [z.w, z.h], e: z.e, t, hor, alt: a, noite: 1 - suave(-13, -3, a), fase: faseDaLua(d.data), desvio: h * 0.16, mar: 1, raio: mistura(21, 15, suave(0, 30, a)),
            astro: [s.x, geo.hor - s.y], lua: [lua.x, lua.y], cAlto: luz.alto, cMeio: luz.meio, cHor: luz.hor, cLuz: luz.luz, cMar: luz.mar,
          });
          quad();
        },
      };
    },
  });

  arrasto(cena, {
    inicio() { segura = true; escolhida = null; dica.classList.add('some'); },
    mover(o) { viagem = limitar(d.agora + viagem + o.dx * (1440 / geo.lx), 0, 1439) - d.agora; p?.pedir(); },
    fim() { segura = false; solto = performance.now(); p?.pedir(); },
    toque(o) {
      let melhor = null, dist = 30;
      d.tarefas.forEach((x) => { if (x.min == null) return; const q = naCurva(x.min), k = Math.hypot(q.x - o.x, q.y - o.y); if (k < dist) { dist = k; melhor = x; } });
      escolhida = melhor && melhor.id !== escolhida ? melhor.id : null; p?.pedir();
    },
  });

  const VOLTA = 2 * Math.PI * 42;
  return {
    atualizar(novo) {
      const dia = d && d.hoje; d = novo;
      if (!altura || dia !== d.hoje) altura = sol(d.data);
      if (escolhida && d.tarefas.find((x) => x.id === escolhida)?.feita) escolhida = null;
      pintar($('.p-topo'), m.topo(d));
      contar($('.v-saldo .num'), d.saldo, m.dinheiro);
      pintar($('.v-saldo .fluxo'), m.entradasSaidas(d));
      pintar($('.v-saldo .gasto-dia'), m.barrasGasto(d));
      const anel = $('.z-anel');
      if (!anel.firstChild) anel.innerHTML = `<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="42"/><circle class="v" cx="48" cy="48" r="42" stroke-dasharray="${VOLTA}" stroke-dashoffset="${VOLTA}"/></svg><p><b></b><span></span></p>`;
      requestAnimationFrame(() => { anel.querySelector('.v').style.strokeDashoffset = VOLTA * (1 - d.pct / 100); });
      contar(anel.querySelector('b'), d.pct, (v) => `${Math.round(v)}<small>%</small>`);
      anel.querySelector('span').textContent = d.total ? `${d.feitas} de ${d.total}` : 'livre';
      pintar($('.v-ofensiva div'), m.rivais({ ...d, jogadores: d.jogadores.slice(0, 3) }) + `<p class="nota">${m.fraseOfensiva(d)}</p>`);
      pintar($('.v-tarefas div'), m.listaTarefas(d));
      contar($('.v-grafico .num'), d.hFeitas, (v) => `${Math.round(v)} <small>${d.hTaxa}% de conclusão</small>`);
      pintar($('.v-grafico .filtros'), m.filtrosGrafico(d));
      g.atualizar(d);
      pintar($('.v-habitos div'), m.habitos(d));
      const das = m.textoDas(d);
      pintar($('.v-das'), `<span class="rot">Próximo DAS</span><span class="num${das.urgente ? ' urgente' : ''}"${d.das && d.das.valor ? ' data-valor' : ''}>${das.titulo}</span><span class="nota">${das.nota}</span>`);
      pintar($('.v-metas div'), m.metas(d));
      pintar($('.v-alertas div'), m.alertas(d));
      if (!p) { medir(); luz = luzDoDia(altura(d.agora), d.agora > 722); entra = 1; vestir(); pintarTexto(); desenharCurva(0); }
      p?.pedir();
    },
    destruir() { p?.parar(); g.parar(); raiz.removeAttribute('style'); if (tema && temaAntes) tema.content = temaAntes; },
  };
}
