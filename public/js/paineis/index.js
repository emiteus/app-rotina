// Escolha do painel do Dashboard: carrega sob demanda, troca ao vivo e guarda a escolha neste aparelho.
import { ler, acoes, aoMudar, LIMITE } from './fonte.js';
import { calmo } from './base.js';
import { PAINEIS, miniatura } from './lista.js';

const secao = document.getElementById('dashboard');
const raiz = document.getElementById('painel');
const html = document.documentElement;
const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* aba privada */ } };
const lembrar = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };

let atual = 'regua', cena = null, dados = null, quadro = 0, vez = 0, prazo = 0;

// ---------- Dados ----------
function atualizar() {
  quadro = 0;
  if (!cena || !secao.classList.contains('active')) return;
  dados = ler();
  vestir();
  cena.atualizar(dados);
}
// Cada bloco so aparece quando o dado dele chega: nada de "R$ 0,00" ou "Dia livre" de mentira enquanto carrega
function vestir() {
  const v = dados.veio, principal = [v.tarefas, v.dinheiro], falhou = principal.includes(false);
  raiz.classList.toggle('oculto', dados.oculto);
  raiz.classList.toggle('carregando', principal.includes(null));
  raiz.setAttribute('aria-busy', principal.includes(null));
  html.classList.toggle('sem-placar', !v.ranking);                      // o "0 pts" da barra tambem espera
  raiz.querySelectorAll('[data-de]').forEach((el) => {
    const l = el.dataset.de.split(' ').map((k) => v[k]), espera = l.includes(null);
    el.classList.toggle('a-caminho', espera); el.classList.toggle('sem-resposta', !espera && l.includes(false));
  });
  if (!prazo && Object.values(v).includes(null)) prazo = setTimeout(() => { prazo = 0; pedir(); }, LIMITE + 300);
  const aviso = raiz.querySelector('.p-falha');
  if (!falhou) aviso?.remove();
  else if (!aviso) raiz.insertAdjacentHTML('beforeend', '<p class="p-falha" role="status">Sem resposta do servidor <button type="button" data-acao="recarregar">Tentar de novo</button></p>');
}
const tentarDeNovo = () => { if (raiz.querySelector('.p-falha')) acoes.recarregar(); };
addEventListener('online', tentarDeNovo);
const pedir = () => { if (!quadro) quadro = requestAnimationFrame(atualizar); };
aoMudar(pedir);
setInterval(() => { if (!document.hidden) pedir(); }, 20000);        // o relogio anda mesmo sem dado novo
document.addEventListener('visibilitychange', () => { if (!document.hidden) { pedir(); tentarDeNovo(); } });

// ---------- Toques ----------
raiz.addEventListener('click', (e) => {
  const b = e.target.closest('[data-acao]');
  if (!b || !raiz.contains(b)) return;
  const { acao, id, aba, sub, titulo, dias } = b.dataset;
  if (acao === 'concluir') {
    const feita = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', feita); b.classList.toggle('feita', feita);
    cena.aoConcluir?.(id, feita);
    acoes.concluir(id, feita);
  } else if (acao === 'habito') { b.classList.add('feito'); acoes.habito(titulo); }
  else if (acao === 'ir') acoes.ir(aba, sub);
  else if (acao === 'buscar') acoes.buscar();
  else if (acao === 'periodo') acoes.periodo(b);
  else if (acao === 'ocultar') acoes.ocultar();
  else if (acao === 'grafico') acoes.grafico(Number(dias));
  else if (acao === 'grafico-periodo') acoes.graficoPeriodo(b);
  else if (acao === 'painel') abrirFolha();
  else if (acao === 'recarregar') acoes.recarregar();
});

// ---------- Troca ----------
async function montar(id) {
  const minha = ++vez;
  const p = PAINEIS.find((x) => x.id === id) || PAINEIS[0];
  const modulo = p.arquivo ? await import(p.arquivo) : null;
  if (minha !== vez) return;
  cena?.destruir?.(); cena = null;
  raiz.replaceChildren(); raiz.className = 'painel';
  atual = p.id;
  secao.dataset.painel = p.id;
  moldura();
  if (modulo) {
    raiz.classList.add(`painel-${p.id}`);
    dados = ler();
    cena = modulo.montar(raiz, { acoes, dados });
    vestir();
    cena.atualizar(dados);
  } else if (typeof atualizarChartPorPeriodo === 'function') {
    atualizarChartPorPeriodo();                                        // o grafico da Regua estava com largura zero
  }
}
function moldura() {
  html.classList.toggle('painel-livre', atual !== 'regua' && secao.classList.contains('active'));
  html.dataset.painel = html.classList.contains('painel-livre') ? atual : '';
}
new MutationObserver(() => { moldura(); pedir(); }).observe(secao, { attributes: true, attributeFilter: ['class'] });

export async function trocarPainel(id, { semTransicao, ponto } = {}) {
  if (id === atual && (cena || id === 'regua')) return;
  guardar('painel', id);
  marcarFolha(id);
  const p = PAINEIS.find((x) => x.id === id);
  if (semTransicao || calmo() || !document.startViewTransition || document.hidden) { await montar(id); scrollTo(0, 0); return; }
  if (p?.arquivo) await import(p.arquivo);                              // baixa antes, para a troca nao travar no meio
  const t = document.startViewTransition(async () => { await montar(id); scrollTo(0, 0); });
  try {
    await t.ready;
    const x = ponto?.x ?? innerWidth / 2, y = ponto?.y ?? innerHeight, r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    html.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] }, { duration: 620, easing: 'cubic-bezier(.3,.7,.1,1)', pseudoElement: '::view-transition-new(root)' });
  } catch (e) { /* troca interrompida por outra */ }
}
window.trocarPainel = trocarPainel;
document.addEventListener('painel:perdido', () => montar(atual));

// ---------- Folha de escolha ----------
let folha = null, focoAntes = null;
function criarFolha() {
  folha = document.createElement('div');
  folha.className = 'escolha'; folha.hidden = true;
  folha.setAttribute('role', 'dialog'); folha.setAttribute('aria-label', 'Escolher painel');
  folha.innerHTML = `<div class="escolha-topo"><h2>Painel</h2><button type="button" class="escolha-fechar">Pronto</button></div>
    <div class="escolha-lista" role="radiogroup" aria-label="Painéis">${PAINEIS.map((p) => `<button type="button" role="radio" class="escolha-item" data-id="${p.id}" aria-checked="false">
      <span class="escolha-mini">${miniatura[p.id]}</span><span class="escolha-nome">${p.nome}</span></button>`).join('')}</div>`;
  document.body.appendChild(folha);
  folha.querySelector('.escolha-fechar').onclick = fecharFolha;
  folha.addEventListener('click', (e) => {
    const b = e.target.closest('.escolha-item');
    if (!b) return;
    const r = b.getBoundingClientRect();
    trocarPainel(b.dataset.id, { ponto: { x: r.left + r.width / 2, y: r.top + r.height / 2 } });
  });
  folha.addEventListener('keydown', (e) => {
    const passo = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!passo) return;
    e.preventDefault();
    const i = PAINEIS.findIndex((p) => p.id === (lembrar('painel') || atual));
    const alvo = PAINEIS[(i + passo + PAINEIS.length) % PAINEIS.length];
    const b = folha.querySelector(`[data-id="${alvo.id}"]`);
    b.focus(); b.click();
  });
}
function marcarFolha(id) {
  folha?.querySelectorAll('.escolha-item').forEach((b) => {
    const sim = b.dataset.id === id;
    b.setAttribute('aria-checked', sim); b.tabIndex = sim ? 0 : -1;
    if (sim) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: calmo() ? 'auto' : 'smooth' });
  });
}
const fora = (e) => { if (folha && !folha.hidden && !folha.contains(e.target) && !e.target.closest('[data-acao="painel"], #dash-painel')) fecharFolha(); };
const tecla = (e) => { if (e.key === 'Escape') { e.stopPropagation(); fecharFolha(); } };
export function abrirFolha({ focar = true } = {}) {
  if (!folha) criarFolha();
  if (!folha.hidden) return fecharFolha();
  focoAntes = document.activeElement;
  folha.hidden = false; guardar('painel_visto', '1');
  void folha.offsetWidth; folha.classList.add('aberta');
  marcarFolha(atual);
  if (focar) folha.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
  setTimeout(() => document.addEventListener('pointerdown', fora), 0);
  document.addEventListener('keydown', tecla, true);
}
function fecharFolha() {
  if (!folha || folha.hidden) return;
  folha.classList.remove('aberta');
  setTimeout(() => { if (!folha.classList.contains('aberta')) folha.hidden = true; }, calmo() ? 0 : 260);
  document.removeEventListener('pointerdown', fora);
  document.removeEventListener('keydown', tecla, true);
  focoAntes?.isConnected && focoAntes.focus({ preventScroll: true });
}
document.getElementById('dash-painel')?.addEventListener('click', () => abrirFolha());

// a barra do topo fica transparente sobre o painel e volta ao vidro quando a pagina rola
const rolou = () => html.classList.toggle('painel-rolou', scrollY > 24);
addEventListener('scroll', rolou, { passive: true }); rolou();

const inicial = PAINEIS.some((p) => p.id === lembrar('painel')) ? lembrar('painel') : 'regua';
montar(inicial).catch((e) => { console.error('painel', e); montar('regua'); });

// na primeira vez, mostra que da para escolher
if (!lembrar('painel_visto')) {
  const mostrar = () => {
    if (lembrar('painel_visto') || document.hidden || !secao.classList.contains('active') || document.getElementById('login-overlay')?.style.display === 'flex' || !window.__sessaoOk) return;
    clearInterval(espera); abrirFolha({ focar: false });
  };
  const espera = setInterval(mostrar, 2500);
}
