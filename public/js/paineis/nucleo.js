// Nucleo: o dia e a orbita de um buraco negro. Tarefa concluida cai nele e acende o disco.
import { limitar, mistura, suave, sai, hhmm, duracao, esc, icone, pintar, contar, arrasto, calmo } from './base.js';
import { CHEIO, RUIDO, programa, quadrado, alvo, brilho, palco } from './gl.js';
import * as m from './modulos.js';

const DIST = 22, ORBITA = 8;

// A luz se curva perto do buraco (Schwarzschild, raio = 1): cada raio anda em passos e
// soma o disco toda vez que cruza o plano dele. Por isso o fundo do disco aparece por cima.
// Os fios do disco sao desenhados uma vez numa textura (angulo x raio), para o celular nao recalcular ruido a cada quadro.
const FIOS = `#version 300 es
precision highp float; in vec2 uv; out vec4 saida;
${RUIDO}
float r3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  vec2 a = i.xy + i.z * 37.17, b = i.xy + (i.z + 1.) * 37.17;
  float u = mix(mix(acaso(a), acaso(a + vec2(1, 0)), f.x), mix(acaso(a + vec2(0, 1)), acaso(a + vec2(1, 1)), f.x), f.y);
  float v = mix(mix(acaso(b), acaso(b + vec2(1, 0)), f.x), mix(acaso(b + vec2(0, 1)), acaso(b + vec2(1, 1)), f.x), f.y);
  return mix(u, v, f.z);
}
float fios(float s) {
  float a = uv.x * 6.2831853, r = 2.6 + uv.y * 5.;
  vec3 q = vec3(cos(a) * 1.5, sin(a) * 1.5, r * 3.2 + s);
  float n = r3(q) * .46 + r3(vec3(q.xy * 2.1, q.z * 2.7)) * .3 + r3(vec3(q.xy * 3.7, q.z * 6.1)) * .24;
  return smoothstep(.2, .84, n);
}
void main() { saida = vec4(fios(0.), fios(40.), 0., 1.); }`;

const FRAG = `#version 300 es
precision highp float;
in vec2 uv; out vec4 saida;
uniform vec2 tam, centro; uniform float escala, t, giro, incl, forca, clarao, entra;
uniform sampler2D fiosT;
${RUIDO}
vec3 rampa(float x) {
  vec3 c = mix(vec3(.004, .06, .055), vec3(.02, .46, .32), smoothstep(.1, .46, x));
  c = mix(c, vec3(.36, 1., .72), smoothstep(.4, .78, x));
  return mix(c, vec3(1.45, 1.5, 1.4), smoothstep(.72, 1.25, x));
}
vec4 disco(vec3 c, vec3 dir) {
  float r = length(c.xz), dentro = 2.7, fora = mix(3.2, mix(5.8, 7.4, forca), entra);
  if (r < dentro || r > fora) return vec4(0.);
  float a = (atan(c.x, c.z) + giro) / 6.2831853, w = 1.15 * pow(r / 3., -1.5) / 6.2831853, T = 16.;
  float f0 = fract(t / T), f1 = fract(t / T + .5), y = (r - 2.6) / 5.;
  float n = mix(textureLod(fiosT, vec2(a + w * T * f0, y), 0.).r, textureLod(fiosT, vec2(a + w * T * f1, y), 0.).g, abs(1. - 2. * f0));
  float borda = smoothstep(dentro, dentro + .3, r) * (1. - smoothstep(fora * .5, fora, r));
  float v = sqrt(.5 / (r - 1.));
  vec3 tang = normalize(vec3(c.z, 0., -c.x));
  float g = sqrt(1. - 1.5 / r) / (1. - v * .72 * dot(tang, dir));           // o lado que vem na nossa direcao brilha mais
  float calor = pow(dentro / r, .8) * g * mix(.8, 1.0, forca);
  float longe = (r - mix(8.5, 2.2, clarao)) * 1.3, onda = exp(-longe * longe) * step(.001, clarao) * (1. - clarao);
  float dens = borda * (n * .9 + .1);
  vec3 cor = rampa(calor * (.55 + .8 * n)) * pow(g, mix(1.4, .8, forca)) * mix(.8, 1.12, forca) + vec3(.7, 1., .85) * onda * 2.5;
  return vec4(cor, clamp(dens * 1.05 + onda * .5, 0., 1.));
}
vec3 estrelas(vec3 d) {
  float s = sin(giro * .35), c = cos(giro * .35); d.xz = mat2(c, -s, s, c) * d.xz;
  vec2 q = vec2(atan(d.x, d.z), asin(clamp(d.y, -1., 1.))) * 22., i = floor(q), f = fract(q) - .5;
  float h = acaso(i + 7.3);
  vec2 o = (vec2(acaso(i + 1.7), acaso(i + 3.1)) - .5) * .7;
  float br = smoothstep(.9, 1., h) * (.6 + .4 * sin(t * (.5 + h) + h * 40.));
  return vec3(.8, .95, .92) * br * exp(-dot(f - o, f - o) * 620.);
}
void main() {
  vec2 q = (gl_FragCoord.xy - centro) / escala;
  float ci = cos(incl), si = sin(incl);
  vec3 ro = vec3(0., si, ci) * ${DIST}., frente = -vec3(0., si, ci), cima = vec3(0., ci, -si);
  vec3 rd = normalize(frente * ${DIST}. + vec3(1, 0, 0) * q.x + cima * q.y);
  float b = dot(ro, rd), delta = b * b - (${DIST}. * ${DIST}. - 90.);
  vec3 cor = vec3(0.), v = rd; float cobre = 0., perto = 20.; bool caiu = false;
  if (delta > 0.) {
    vec3 p = ro + rd * (-b - sqrt(delta));
    vec3 hh = cross(p, v); float h2 = dot(hh, hh);
    for (int i = 0; i < 90; i++) {
      float r2 = dot(p, p), r = sqrt(r2);
      perto = min(perto, r);
      if (r < 1.05) { caiu = true; break; }
      if (r > 9.6 && dot(p, v) > 0.) break;
      float dt = r > 4. ? r * .15 : r * .085;
      v += -1.5 * h2 * p / (r2 * r2 * r) * dt;
      vec3 pn = p + v * dt;
      if (p.y * pn.y < 0.) {
        vec4 d = disco(mix(p, pn, p.y / (p.y - pn.y)), -normalize(v));
        cor += d.rgb * d.a * (1. - cobre); cobre += d.a * .93 * (1. - cobre);
        if (cobre > .985) break;
      }
      p = pn;
    }
  }
  if (!caiu) cor += estrelas(normalize(mix(rd, v, .3))) * (1. - cobre) * smoothstep(2.6, 5., perto);
  saida = vec4(cor, 1.);
}`;

export function montar(raiz) {
  raiz.innerHTML = `
    <section class="p-cena n-cena" aria-label="Dia em órbita">
      <canvas class="n-gl" aria-hidden="true"></canvas><canvas class="n-anel" aria-hidden="true"></canvas>
      <header class="p-topo"></header>
      <p class="n-num" data-de="tarefas"><b></b><span></span></p>
      <p class="n-hora"></p>
      <div class="n-rotulos" aria-hidden="true"></div>
    </section>
    <div class="n-foco" data-de="tarefas"></div>
    <div class="n-corpo">
      <section class="n-saldo" data-de="dinheiro"><h2 class="rot">Saldo total</h2><p class="num" data-valor></p><p class="fluxo"></p><div class="gasto-dia"></div></section>
      <section class="n-ofensiva" data-de="ranking"><h2 class="rot">Ofensiva</h2><div></div></section>
      <section class="n-habitos" data-de="habitos"><h2 class="rot">Hábitos</h2><div></div></section>
      <section class="n-tarefas" data-de="tarefas"><h2 class="rot">Hoje <button type="button" ${m.irPara('tarefas')}>Ver tarefas</button></h2><div></div></section>
      <section class="n-grafico" data-de="historico"><h2 class="rot">Tarefas concluídas</h2><p class="num"></p><div class="filtros"></div><div class="graf"></div></section>
      <section class="n-alertas" data-de="alertas"><h2 class="rot">Alertas <button type="button" ${m.irPara('financeiro')}>Ver gastos</button></h2><div></div></section>
      <section class="n-metas" data-de="metas"><h2 class="rot">Metas <button type="button" ${m.irPara('financeiro', 'fin-metas')}>Ver metas</button></h2><div></div></section>
      <section class="n-das" data-de="pj"><h2 class="rot">Próximo DAS <button type="button" ${m.irPara('financeiro', 'fin-pj')}>Ver PJ</button></h2><div></div></section>
    </div>`;
  const $ = (s) => raiz.querySelector(s);
  const cena = $('.n-cena'), anel = $('.n-anel'), rotulos = $('.n-rotulos'), foco = $('.n-foco');
  const g = m.grafico($('.graf'), { tipo: 'linha' });

  let d = null, viagem = 0, vel = 0, segura = false, solto = 0, escolhida = null;
  let forca = 0, entra = calmo() ? 1 : 0, clarao = 0, geo = null, incl = 0.3, mouse = 0;
  const caindo = [];                                     // tarefas indo para o nucleo
  const feitasAntes = new Set(); let primeira = true;

  // ---------- Orbita em 2D, na mesma perspectiva do buraco ----------
  function projetar(min, r = ORBITA) {
    const a = ((min - (d.agora + viagem)) / 1440) * Math.PI * 2;
    const x = Math.sin(a) * r, z = Math.cos(a) * r, f = DIST / (DIST - z * Math.cos(incl));
    return { x: geo.cx + x * f * geo.s, y: geo.cy + z * Math.sin(incl) * f * geo.s, f, z, lado: x * f };
  }
  // some atras do buraco e enfraquece no fundo
  const luzDe = (p) => (p.z < 0 ? suave(4.1, 6.4, Math.abs(p.lado)) * mistura(0.75, 0.3, -p.z / ORBITA) : mistura(0.75, 1, p.z / ORBITA));
  const cx2 = anel.getContext('2d');

  function desenharAnel(t) {
    const e = Math.min(devicePixelRatio || 1, 2), L = anel.clientWidth, A = anel.clientHeight;
    if (anel.width !== Math.round(L * e) || anel.height !== Math.round(A * e)) { anel.width = Math.round(L * e); anel.height = Math.round(A * e); }
    cx2.setTransform(e, 0, 0, e, 0, 0); cx2.clearRect(0, 0, L, A);
    cx2.lineCap = 'round';
    const passo = 15, ini = 0;
    for (let k = ini; k < 1440; k += passo) {
      const surge = limitar(entra * 2.2 - Math.abs(((k - d.agora + 2160) % 1440) - 720) / 720);
      if (surge <= 0) continue;
      const h = k % 60 === 0, a = projetar(k), b = projetar(k, ORBITA + (h ? (k % 360 === 0 ? 0.62 : 0.36) : 0.16));
      const passado = k <= d.agora, l = luzDe(a) * surge;
      if (l < 0.02) continue;
      cx2.globalAlpha = l * (h ? 0.8 : 0.42);
      cx2.strokeStyle = passado ? '#6EE7B7' : '#D4D4D8';
      cx2.lineWidth = (h ? 1.3 : 1) * a.f;
      cx2.beginPath(); cx2.moveTo(a.x, a.y); cx2.lineTo(b.x, b.y); cx2.stroke();
    }
    // agora
    const n0 = projetar(d.agora, ORBITA - 0.35), n1 = projetar(d.agora, ORBITA + 0.95);
    cx2.globalAlpha = luzDe(n0) * entra; cx2.strokeStyle = '#ECFDF5'; cx2.lineWidth = 2;
    cx2.beginPath(); cx2.moveTo(n0.x, n0.y); cx2.lineTo(n1.x, n1.y); cx2.stroke();
    // tarefas
    d.tarefas.forEach((x) => {
      if (x.min == null) return;
      const p = projetar(x.min), l = luzDe(p) * entra, alvo = focada();
      if (l < 0.02) return;
      const eu = alvo && alvo.id === x.id, r = (x.feita ? 3.4 : 5) * p.f * (geo.s > 34 ? 1.15 : 1);
      const cor = x.feita ? '#34D399' : x.min < d.agora ? '#FB923C' : '#FFFFFF';
      if (!x.feita) {
        const aura = cx2.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 4);
        aura.addColorStop(0, cor); aura.addColorStop(1, 'transparent');
        cx2.globalAlpha = l * 0.28; cx2.fillStyle = aura; cx2.beginPath(); cx2.arc(p.x, p.y, r * 4, 0, 7); cx2.fill();
      }
      cx2.globalAlpha = l; cx2.fillStyle = '#020403';
      cx2.beginPath(); cx2.arc(p.x, p.y, r + 2.5, 0, 7); cx2.fill();
      cx2.globalAlpha = l; cx2.fillStyle = cor;
      cx2.beginPath(); cx2.arc(p.x, p.y, r, 0, 7); cx2.fill();
      if (eu && !x.feita) {
        const pulso = calmo() ? 0.4 : (t * 0.6) % 1;
        cx2.globalAlpha = l * (1 - pulso) * 0.7; cx2.strokeStyle = cor; cx2.lineWidth = 1.2;
        cx2.beginPath(); cx2.arc(p.x, p.y, r + 3 + pulso * 13, 0, 7); cx2.stroke();
      }
    });
    // quedas em espiral
    caindo.forEach((c) => {
      for (let k = 0; k < 14; k++) {
        const q = limitar(c.p - k * 0.012), r = mistura(ORBITA, 1.6, q * q), a = projetar(c.min - q * q * 560, r);
        cx2.globalAlpha = (1 - k / 14) * 0.9; cx2.fillStyle = k ? '#6EE7B7' : '#FFFFFF';
        cx2.beginPath(); cx2.arc(a.x, a.y, Math.max(0.6, (5 - k * 0.3) * a.f * (1 - q * 0.5)), 0, 7); cx2.fill();
      }
    });
    cx2.globalAlpha = 1;
  }

  // nomes embaixo dos corpos, so onde ha espaco (computador)
  function posicionarRotulos() {
    if (geo.L < 900) { if (rotulos.childElementCount) rotulos.replaceChildren(); return; }
    const lista = d.tarefas.filter((x) => x.min != null).sort((a, b) => a.feita - b.feita || a.min - b.min);
    const chave = lista.map((x) => x.id + x.feita).join();
    if (rotulos.dataset.c !== chave) {
      rotulos.dataset.c = chave;
      rotulos.innerHTML = lista.map((x) => `<span class="${x.feita ? 'feita' : ''}">${esc(x.titulo.length > 24 ? x.titulo.slice(0, 23).trimEnd() + '…' : x.titulo)}<i>${hhmm(x.min)}</i></span>`).join('');
    }
    const usados = [{ x: geo.cx - 34, y: 0, l: 68 }];                   // o relogio
    usados[0].y = parseFloat(cena.style.getPropertyValue('--frente')) + 4;
    lista.forEach((x, i) => {
      const el = rotulos.children[i], p = projetar(x.min, ORBITA + 0.9), larg = el.offsetWidth, px = p.x - larg / 2, py = p.y + 6;
      const livre = p.z > -1.5 && px > geo.esq && px + larg < geo.dir && !usados.some((u) => Math.abs(u.y - py) < 40 && px < u.x + u.l + 10 && px + larg + 10 > u.x);
      el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
      el.style.opacity = livre ? luzDe(p) * entra * (x.feita ? 0.55 : 1) : 0;
      if (livre) usados.push({ x: px, y: py, l: larg });
    });
  }

  // ---------- Tarefa em foco: a tocada, a que esta na frente ou a proxima ----------
  function focada() {
    if (escolhida) { const x = d.tarefas.find((y) => y.id === escolhida); if (x) return x; }
    if (Math.abs(viagem) > 6) {
      const h = (d.agora + viagem + 1440) % 1440;
      const perto = d.tarefas.filter((x) => x.min != null).sort((a, b) => Math.abs(a.min - h) - Math.abs(b.min - h))[0];
      return perto && Math.abs(perto.min - h) < 40 ? perto : null;
    }
    return d.proxima || d.atrasadas[0] || d.pendentes[0] || null;
  }
  function pintarFoco() {
    const x = focada(), h = d.agora + viagem, longe = Math.abs(viagem) > 6;
    $('.n-hora').textContent = hhmm(h);
    $('.n-hora').classList.toggle('viaja', longe);
    if (x) {
      const nota = x.feita ? 'Concluída' : x.min == null ? 'Sem horário' : x.min >= d.agora ? `às ${hhmm(x.min)}, daqui a ${duracao(x.min - d.agora)}` : `era às ${hhmm(x.min)}`;
      pintar(foco, `<div><p class="n-titulo">${esc(x.titulo)}</p><p class="n-nota">${nota}</p></div>
        <button type="button" class="n-marcar${x.feita ? ' feita' : ''}" role="checkbox" aria-checked="${x.feita}" data-acao="concluir" data-id="${esc(x.id)}" data-foco="foco" aria-label="Concluir ${esc(x.titulo)}">${icone.certo}</button>`);
    } else {
      const depois = d.tarefas.filter((y) => y.min != null && y.min > ((h + 1440) % 1440))[0];
      const txt = longe ? ['Livre', depois ? `até ${hhmm(depois.min)}, ${depois.titulo}` : 'até o fim do dia'] : d.total ? ['Tudo feito por hoje', `${d.feitas} de ${d.total} tarefas concluídas`] : ['Dia livre', 'Nenhuma tarefa para hoje'];
      pintar(foco, `<div><p class="n-titulo">${txt[0]}</p><p class="n-nota">${esc(txt[1])}</p></div>`);
    }
  }

  function medir() {
    const L = cena.clientWidth, A = cena.clientHeight, larga = innerWidth >= 1000;
    const r = getComputedStyle(cena);
    const lado = parseFloat(r.getPropertyValue('--borda')) || 0;
    const util = L - lado;
    const s = larga ? Math.min((util - 2 * 300 - 40) / 2, 430, A * 0.56) / 9.1 : Math.min(util / 2 - 12, 280) / 9.1;
    geo = { L, A, s, cx: lado + util / 2, cy: larga ? Math.max(100 + s * 5, A * 0.45) : 108 + s * 5.4, esq: lado + 310, dir: L - 310 };
    cena.style.setProperty('--cx', geo.cx + 'px'); cena.style.setProperty('--cy', geo.cy + 'px'); cena.style.setProperty('--s', s);
    const f = DIST / (DIST - ORBITA * Math.cos(0.3));
    const frente = geo.cy + (ORBITA + 1.25) * Math.sin(0.3) * f * s + 2;
    cena.style.setProperty('--frente', frente + 'px');
    foco.style.marginTop = larga ? frente + 64 + 'px' : '';
  }

  // ---------- Cena ----------
  const p = palco($('.n-gl'), {
    escala: 1.4, fps: () => (segura || viagem || clarao || caindo.length || entra < 1 || mouse || Math.abs(forca - (d ? d.pct / 100 : 0)) > 0.004 ? 60 : 30),
    iniciar(gl) {
      const quad = quadrado(gl), buraco = programa(gl, CHEIO, FRAG), luz = brilho(gl, quad), fios = alvo(gl);
      fios.tamanho(1024, 512); fios.ligar(); programa(gl, CHEIO, FIOS).usar(); quad();
      gl.bindTexture(gl.TEXTURE_2D, fios.textura); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      return {
        tamanho: (w, h) => luz.tamanho(w, h),
        quadro(t, dt, z) {
          if (!d) return;
          medir();
          const parado = calmo();
          entra = parado ? 1 : Math.min(1, entra + dt / 1.5);
          forca = parado ? d.pct / 100 : mistura(forca, d.pct / 100, 1 - Math.exp(-dt * 2.2));
          if (clarao) { clarao += dt / 1.1; if (clarao >= 1) clarao = 0; }
          for (let i = caindo.length - 1; i >= 0; i--) { caindo[i].p += dt / 1.15; if (caindo[i].p >= 1) { caindo.splice(i, 1); clarao = 0.001; } }
          // inercia e volta para agora
          if (!segura) {
            viagem += vel * dt; vel *= Math.exp(-dt * 3.2);
            if (performance.now() - solto > 2200) viagem = parado ? 0 : mistura(viagem, 0, 1 - Math.exp(-dt * 3.4));
            if (Math.abs(viagem) < 0.4) viagem = 0;
          }
          const alvo = 0.3 + limitar(scrollY / 900) * 0.5 + mouse * 0.05;
          incl = parado ? 0.3 : mistura(incl, alvo, 1 - Math.exp(-dt * 6));
          pintarFoco(); desenharAnel(t); posicionarRotulos();
          luz.cena.ligar();
          buraco.usar({ tam: [z.w, z.h], centro: [geo.cx * z.e, z.h - geo.cy * z.e], escala: geo.s * z.e, t, giro: -(viagem / 1440) * Math.PI * 2, incl, forca: sai(entra) * forca, clarao, entra: sai(entra), fiosT: { textura: fios.textura, vaga: 0 } });
          quad();
          luz.compor({ w: z.w, h: z.h, forca: mistura(0.75, 0.42, forca), corte: 0.3, fim: 0.12, fundo: [0.0078, 0.0157, 0.0118], semente: t % 10 });
        },
      };
    },
  });

  arrasto(cena, {
    inicio() { segura = true; vel = 0; escolhida = null; },
    mover(o) { viagem -= (o.dx / (geo.s * ORBITA * 1.5)) * (1440 / (Math.PI * 2)); viagem = ((viagem + 720) % 1440 + 1440) % 1440 - 720; p?.pedir(); },
    fim(o) { segura = false; solto = performance.now(); vel = limitar(-(o.vx * 1000 / (geo.s * ORBITA * 1.5)) * (1440 / (Math.PI * 2)), -900, 900); p?.pedir(); },
    toque(o) {
      let melhor = null, dist = 30;
      d.tarefas.forEach((x) => { if (x.min == null) return; const q = projetar(x.min), k = Math.hypot(q.x - o.x, q.y - o.y); if (k < dist && luzDe(q) > 0.05) { dist = k; melhor = x; } });
      escolhida = melhor && melhor.id !== escolhida ? melhor.id : null;
      p?.pedir();
    },
    passar(o) {
      mouse = (o.y / o.a - 0.5) * 2;
      cena.style.cursor = d && geo && d.tarefas.some((x) => { if (x.min == null) return false; const q = projetar(x.min); return Math.hypot(q.x - o.x, q.y - o.y) < 20; }) ? 'pointer' : 'grab';
    },
    sair() { mouse = 0; },
  });

  return {
    atualizar(novo) {
      d = novo;
      d.tarefas.forEach((x) => {
        if (x.feita && !feitasAntes.has(x.id)) { feitasAntes.add(x.id); if (!primeira && !calmo()) caindo.push({ min: x.min ?? d.agora, p: 0 }); }
        if (!x.feita) feitasAntes.delete(x.id);
      });
      if (d.veio.tarefas) primeira = false;
      if (escolhida && d.tarefas.find((x) => x.id === escolhida)?.feita) escolhida = null;
      pintar($('.p-topo'), m.topo(d));
      contar($('.n-num b'), d.pct, (v) => `${Math.round(v)}<small>%</small>`);
      $('.n-num span').textContent = d.total ? `${d.feitas} de ${d.total}` : 'sem tarefas';
      contar($('.n-saldo .num'), d.saldo, m.dinheiro);
      pintar($('.n-saldo .fluxo'), m.entradasSaidas(d));
      pintar($('.n-saldo .gasto-dia'), m.barrasGasto(d));
      pintar($('.n-ofensiva div'), m.rivais(d) + `<p class="nota">${m.fraseOfensiva(d)}</p>`);
      pintar($('.n-habitos div'), m.habitos(d));
      pintar($('.n-tarefas div'), m.listaTarefas(d));
      contar($('.n-grafico .num'), d.hFeitas, (v) => `${Math.round(v)} <small>${d.hTaxa}% de conclusão</small>`);
      pintar($('.n-grafico .filtros'), m.filtrosGrafico(d));
      g.atualizar(d);
      pintar($('.n-alertas div'), m.alertas(d));
      pintar($('.n-metas div'), m.metas(d));
      const das = m.textoDas(d);
      pintar($('.n-das div'), `<p class="num${das.urgente ? ' urgente' : ''}"${d.das && d.das.valor ? ' data-valor' : ''}>${das.titulo}</p><p class="nota">${das.nota}</p>`);
      if (!p) { medir(); pintarFoco(); desenharAnel(0); }
      p?.pedir();
    },
    destruir() { p?.parar(); g.parar(); },
  };
}
