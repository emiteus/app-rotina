// Ferramentas comuns dos paineis do Dashboard: texto, numeros, icones, animacao e arrasto.
const calma = matchMedia('(prefers-reduced-motion: reduce)');
export const calmo = () => calma.matches;

export const limitar = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const mistura = (a, b, t) => a + (b - a) * t;
export const suave = (a, b, x) => { const t = limitar((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const sai = (t) => 1 - Math.pow(1 - limitar(t), 4);

const TROCA = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => TROCA[c]);

const dois = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const zero = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
export const cheio = (v) => zero.format(Math.trunc(Math.abs(v)));            // a parte inteira, quando os centavos vem do lado
export const redondo = (v) => zero.format(Math.round(Math.abs(v)));
export const comCentavos = (v) => dois.format(Math.abs(v));
export const sinal = (v) => (v < 0 ? '−' : '');
// R$ 3.457,27 com os centavos menores
export const dinheiro = (v) => {
  const [a, b] = comCentavos(v).split(',');
  return `<span class="cifra">${sinal(v)}R$</span> ${a}<small>,${b}</small>`;
};
export const dinheiroCurto = (v) => `${sinal(v)}R$ ${zero.format(Math.round(Math.abs(v)))}`;

export const hhmm = (min) => {
  const m = ((Math.floor(min) % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
};
export const duracao = (min) => {
  const m = Math.max(0, Math.round(min)), h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} h${r ? ` ${r} min` : ''}` : `${r} min`;
};
export const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const deDia = (d) => new Date(`${d}T12:00:00`);
export const diaCurto = (d) => { const x = deDia(d); return `${x.getDate()} ${x.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}`; };
export const diaSemana = (d) => deDia(d).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
export const intervalo = (a, b) => (a === b ? diaCurto(a) : `${diaCurto(a)} a ${diaCurto(b)}`);

const risco = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
export const icone = {
  busca: risco('<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.2-4.2"/>'),
  periodo: risco('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 2.8V7M16 2.8V7"/>'),
  olho: risco('<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  olhoFechado: risco('<path d="M4.5 4.5l15 15M9.9 5.7A10 10 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3 3.6M6.2 7.4A16.5 16.5 0 0 0 2 12s3.6 6.5 10 6.5a10 10 0 0 0 4-.8"/>'),
  painel: risco('<rect x="3.5" y="3.5" width="17" height="10" rx="2.5"/><path d="M3.5 18.5h4M10 18.5h4M16.5 18.5h4"/>'),
  certo: risco('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  fechar: risco('<path d="M6 6l12 12M18 6 6 18"/>'),
  seta: risco('<path d="m9 5 7 7-7 7"/>'),
};

// Troca o HTML so quando mudou e devolve o foco do teclado para o mesmo item
const ultimoHtml = new WeakMap();
export function pintar(el, html) {
  if (!el || ultimoHtml.get(el) === html) return false;
  const foco = el.contains(document.activeElement) ? document.activeElement.getAttribute('data-foco') : null;
  ultimoHtml.set(el, html);
  el.innerHTML = html;
  if (foco) el.querySelector(`[data-foco="${CSS.escape(foco)}"]`)?.focus({ preventScroll: true });
  return true;
}

// Numero que conta ate o valor
const contagens = new WeakMap();
export function contar(el, alvo, escrever, ms = 900) {
  if (!el) return;
  const c = contagens.get(el) || { atual: null, id: 0 };
  contagens.set(el, c);
  if (c.alvo === alvo) { if (!c.id) el.innerHTML = escrever(alvo); return; }
  cancelAnimationFrame(c.id);
  const de = c.atual ?? 0;
  c.alvo = alvo;
  if (calmo() || document.hidden) { c.atual = alvo; c.id = 0; el.innerHTML = escrever(alvo); return; }
  const t0 = performance.now();
  const anda = (t) => {
    const p = limitar((t - t0) / ms);
    c.atual = p < 1 ? mistura(de, alvo, sai(p)) : alvo;
    el.innerHTML = escrever(c.atual);
    c.id = p < 1 && el.isConnected ? requestAnimationFrame(anda) : 0;
  };
  c.id = requestAnimationFrame(anda);
}

// Quadro a quadro, mas so com o painel na tela, a aba visivel e a janela em foco
export function laco(el, desenhar, fps = 60) {
  let id = 0, naTela = true, foco = true, vivo = true, ultimo = 0, tempo = 0;
  const rodando = () => vivo && naTela && foco && !document.hidden && !calmo();
  const quadro = (agora) => {
    id = 0;
    if (!vivo) return;
    const dt = agora - ultimo;
    if (rodando() && dt < 1000 / (typeof fps === 'function' ? fps() : fps) - 3) { id = requestAnimationFrame(quadro); return; }
    ultimo = agora;
    const passo = Math.min(0.05, dt / 1000);
    tempo += passo;
    desenhar(tempo, passo, dt);
    if (rodando() && !id) id = requestAnimationFrame(quadro);
  };
  const pedir = () => { if (vivo && !id) id = requestAnimationFrame(quadro); };
  const olho = new IntersectionObserver((e) => { naTela = e[e.length - 1].isIntersecting; if (naTela) pedir(); }, { rootMargin: '60px' });
  olho.observe(el);
  const entrou = () => { foco = true; pedir(); };
  const saiu = () => { foco = false; };
  const visto = () => { if (!document.hidden) entrou(); };               // na volta ao app o iPhone nem sempre avisa o foco
  addEventListener('focus', entrou); addEventListener('blur', saiu); addEventListener('pageshow', visto);
  document.addEventListener('visibilitychange', visto);
  addEventListener('pointerdown', entrou, { passive: true });
  pedir();
  return {
    pedir, rodando,
    parar() {
      vivo = false; cancelAnimationFrame(id); olho.disconnect();
      removeEventListener('focus', entrou); removeEventListener('blur', saiu); removeEventListener('pageshow', visto);
      removeEventListener('pointerdown', entrou);
      document.removeEventListener('visibilitychange', visto);
    },
  };
}

// Arrasto horizontal que nao atrapalha a rolagem da pagina (o CSS usa touch-action: pan-y)
export function arrasto(el, { inicio, mover, fim, toque, passar, sair }) {
  let p = null;
  const onde = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, l: r.width, a: r.height }; };
  const baixo = (e) => {
    if (e.button || e.target.closest('button, a, input')) return;
    const o = onde(e);
    p = { id: e.pointerId, x0: o.x, y0: o.y, ux: o.x, ut: e.timeStamp, vx: 0, moveu: false, t0: e.timeStamp };
  };
  const move = (e) => {
    const o = onde(e);
    if (!p || p.id !== e.pointerId) { if (e.pointerType !== 'touch') passar?.(o); return; }
    if (!p.moveu) {
      if (Math.hypot(o.x - p.x0, o.y - p.y0) < 6) return;
      p.moveu = true; el.setPointerCapture?.(e.pointerId); inicio?.(o);
    }
    const dt = Math.max(1, e.timeStamp - p.ut);
    p.vx = mistura(p.vx, (o.x - p.ux) / dt, 0.4);
    mover?.({ ...o, dx: o.x - p.ux, total: o.x - p.x0 });
    p.ux = o.x; p.ut = e.timeStamp;
  };
  const cima = (e) => {
    if (!p || p.id !== e.pointerId) return;
    const q = p, o = onde(e); p = null;
    if (q.moveu) fim?.({ ...o, vx: e.timeStamp - q.ut > 80 ? 0 : q.vx });
    else if (e.type === 'pointerup' && e.timeStamp - q.t0 < 600) toque?.(o);
  };
  el.addEventListener('pointerdown', baixo);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', cima);
  el.addEventListener('pointercancel', cima);
  el.addEventListener('pointerleave', () => { if (!p) sair?.(); });
}

// Fonte extra de um painel, carregada so quando ele abre
export function fonteExtra(familia) {
  const href = `https://fonts.googleapis.com/css2?family=${familia}&display=swap`;
  if ([...document.styleSheets, ...document.querySelectorAll('link')].some((l) => l.href === href)) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = href;
  document.head.appendChild(l);
}
