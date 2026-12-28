// WebGL2 enxuto para os paineis: programa, alvo de desenho, brilho (bloom) e ciclo de vida.
// Nos shaders: nada de pow() com base negativa nem smoothstep(maior, menor, x). No PC funciona, mas a norma nao define e a placa do iPhone pode apagar a cena.
import { laco } from './base.js';

export const CHEIO = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;

// ruido barato, sem textura
export const RUIDO = `
float acaso(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float ruido(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(acaso(i), acaso(i + vec2(1, 0)), f.x), mix(acaso(i + vec2(0, 1)), acaso(i + vec2(1, 1)), f.x), f.y);
}`;

export function programa(gl, vs, fs) {
  const parte = (tipo, fonte) => {
    const s = gl.createShader(tipo);
    gl.shaderSource(s, fonte); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('shader: ' + gl.getShaderInfoLog(s));
    return s;
  };
  const pr = gl.createProgram();
  gl.attachShader(pr, parte(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, parte(gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(pr, 0, 'p');
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('programa: ' + gl.getProgramInfoLog(pr));
  const locais = {};
  const u = (n) => (n in locais ? locais[n] : (locais[n] = gl.getUniformLocation(pr, n)));
  return {
    pr,
    usar(valores = {}) {
      gl.useProgram(pr);
      for (const n in valores) {
        const v = valores[n], l = u(n);
        if (l == null) continue;
        if (typeof v === 'number') gl.uniform1f(l, v);
        else if (v.textura) { gl.activeTexture(gl.TEXTURE0 + v.vaga); gl.bindTexture(gl.TEXTURE_2D, v.textura); gl.uniform1i(l, v.vaga); }
        else if (v.inteiro != null) gl.uniform1i(l, v.inteiro);
        else if (v.lista4) gl.uniform4fv(l, v.lista4);
        else if (v.length === 2) gl.uniform2fv(l, v);
        else if (v.length === 3) gl.uniform3fv(l, v);
        else gl.uniform4fv(l, v);
      }
    },
  };
}

export function quadrado(gl) {
  const vao = gl.createVertexArray(), b = gl.createBuffer();
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return () => { gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3); };
}

export function alvo(gl, meio) {
  const t = gl.createTexture(), f = gl.createFramebuffer();
  let w = 0, h = 0;
  return {
    textura: t,
    get w() { return w; }, get h() { return h; },
    tamanho(nw, nh) {
      nw = Math.max(1, Math.round(nw)); nh = Math.max(1, Math.round(nh));
      if (nw === w && nh === h) return;
      w = nw; h = nh;
      gl.bindTexture(gl.TEXTURE_2D, t);
      if (meio) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      // placa que promete meia precisao e nao entrega: cai para 8 bits em vez de ficar preta
      if (meio && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) { meio = false; w = h = 0; this.tamanho(nw, nh); }
    },
    ligar() { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, w, h); },
  };
}

// Luz que vaza das partes claras. Desenhe a cena em `cena` e chame `compor`.
export function brilho(gl, quad) {
  const meio = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const cena = alvo(gl, meio), niveis = [2, 4, 8, 16, 32].map(() => alvo(gl, meio));
  const desce = programa(gl, CHEIO, `#version 300 es
precision highp float; in vec2 uv; out vec4 c; uniform sampler2D t; uniform vec2 px; uniform float corte;
void main() {
  vec3 s = texture(t, uv).rgb * 4.;
  s += texture(t, uv + px * vec2(1., 1.)).rgb + texture(t, uv + px * vec2(-1., 1.)).rgb + texture(t, uv + px * vec2(1., -1.)).rgb + texture(t, uv - px).rgb;
  s /= 8.;
  float l = max(s.r, max(s.g, s.b));
  c = vec4(s * (corte > 0. ? smoothstep(corte, corte * 3., l) : 1.), 1.);
}`);
  const sobe = programa(gl, CHEIO, `#version 300 es
precision highp float; in vec2 uv; out vec4 c; uniform sampler2D t; uniform vec2 px; uniform float peso;
void main() {
  vec3 s = (texture(t, uv + px * vec2(-1., 1.)).rgb + texture(t, uv + px).rgb + texture(t, uv - px).rgb + texture(t, uv + px * vec2(1., -1.)).rgb) * 2.;
  s += texture(t, uv + px * vec2(-2., 0.)).rgb + texture(t, uv + px * vec2(2., 0.)).rgb + texture(t, uv + px * vec2(0., 2.)).rgb + texture(t, uv + px * vec2(0., -2.)).rgb;
  c = vec4(s / 12. * peso, 1.);
}`);
  const junta = programa(gl, CHEIO, `#version 300 es
precision highp float; in vec2 uv; out vec4 c; uniform sampler2D t, luz; uniform vec3 fundo; uniform float forca, fim, semente;
${RUIDO}
void main() {
  vec3 x = texture(t, uv).rgb + texture(luz, uv).rgb * forca;
  x = x * (1. + x * .25) / (1. + x);                      // segura o branco sem estourar
  x = mix(fundo, max(x, fundo), smoothstep(0., fim, uv.y));
  x += (acaso(gl_FragCoord.xy + semente) - .5) / 255. * 1.5; // sem faixas no degrade
  c = vec4(x, 1.);
}`);
  return {
    cena,
    tamanho(w, h) { cena.tamanho(w, h); niveis.forEach((n, i) => n.tamanho(w / 2 ** (i + 1), h / 2 ** (i + 1))); },
    compor({ w, h, forca = 0.9, corte = 0.35, fim = 0.0001, fundo = [0, 0, 0], semente = 0 }) {
      gl.disable(gl.BLEND);
      let de = cena;
      niveis.forEach((n, i) => {
        n.ligar(); desce.usar({ t: { textura: de.textura, vaga: 0 }, px: [1 / de.w, 1 / de.h], corte: i ? 0 : corte }); quad(); de = n;
      });
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = niveis.length - 1; i > 0; i--) {
        niveis[i - 1].ligar(); sobe.usar({ t: { textura: niveis[i].textura, vaga: 0 }, px: [0.5 / niveis[i].w, 0.5 / niveis[i].h], peso: 0.9 }); quad();
      }
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
      junta.usar({ t: { textura: cena.textura, vaga: 0 }, luz: { textura: niveis[0].textura, vaga: 1 }, fundo, forca, fim, semente });
      quad();
    },
  };
}

// Junta canvas, contexto e quadro a quadro. `iniciar(gl)` devolve { tamanho(w, h, escala), quadro(t, dt, medidas) }.
export function palco(canvas, { escala = 1.5, fps = 60, iniciar }) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) { canvas.classList.add('sem-gl'); return null; }
  let cena, perdido = false, fator = 1, soma = 0, n = -90, antes = 0, travado = false, refazer = true;
  try { cena = iniciar(gl); } catch (e) { console.error(e); canvas.classList.add('sem-gl'); return null; }
  const l = laco(canvas, (t, dt, real) => {
    if (perdido) return;
    const larg = canvas.clientWidth, alt = canvas.clientHeight;
    if (!larg || !alt) return;
    const e = Math.min(window.devicePixelRatio || 1, escala) * fator;
    const w = Math.round(larg * e), h = Math.round(alt * e);
    if (refazer || canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; cena.tamanho?.(w, h, e); refazer = false; }
    cena.quadro(t, dt, { w, h, e, larg, alt });
    // aparelho lento: baixa a resolucao; se nao adiantar (modo de pouca energia do iPhone), volta
    const meta = typeof fps === 'function' ? fps() : fps;
    if (travado || !l.rodando() || real > 200 || meta !== 60) { soma = 0; n = Math.min(n, 0); return; }
    if (++n <= 0) return;
    soma += real;
    if (n < 60) return;
    const media = soma / n; soma = n = 0;
    if (antes) { if (media > antes * 0.85) fator = 1; travado = true; }
    else if (media > 26) { antes = media; fator = 0.7; }
  }, fps);
  // O iPhone derruba o contexto com o app em segundo plano e as vezes nao devolve: ai o painel e montado de novo
  let espera = 0;
  const conferir = () => {
    clearTimeout(espera);
    if (!document.hidden && gl.isContextLost()) espera = setTimeout(() => { if (gl.isContextLost()) document.dispatchEvent(new CustomEvent('painel:perdido')); }, 1200);
  };
  const perdeu = (ev) => { ev.preventDefault(); perdido = true; conferir(); };
  const voltou = () => { clearTimeout(espera); perdido = false; refazer = true; cena = iniciar(gl); l.pedir(); };
  canvas.addEventListener('webglcontextlost', perdeu);
  canvas.addEventListener('webglcontextrestored', voltou);
  document.addEventListener('visibilitychange', conferir);
  const tam = new ResizeObserver(() => l.pedir());
  tam.observe(canvas);
  return {
    pedir: l.pedir,
    parar() {
      l.parar(); tam.disconnect(); clearTimeout(espera);
      document.removeEventListener('visibilitychange', conferir);
      canvas.removeEventListener('webglcontextlost', perdeu); canvas.removeEventListener('webglcontextrestored', voltou);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
