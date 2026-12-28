export const PAINEIS = [
  { id: 'regua', nome: 'Régua' },
  { id: 'nucleo', nome: 'Núcleo', arquivo: './nucleo.js' },
  { id: 'horizonte', nome: 'Horizonte', arquivo: './horizonte.js' },
];

const quadro = (corpo, fundo = '#08080A') => `<svg viewBox="0 0 96 64" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="96" height="64" fill="${fundo}"/>${corpo}</svg>`;

const riscos = Array.from({ length: 25 }, (_, i) => {
  const h = 6 + 24 * Math.exp(-(((i - 14) / 2.6) ** 2));
  return `<path d="M${10 + i * 3.17} 52v${-h}" stroke="${i <= 14 ? '#34D399' : '#71717A'}" stroke-opacity="${i <= 14 ? 0.35 + (i / 14) * 0.65 : 0.55}"/>`;
}).join('');

export const miniatura = {
  regua: quadro(`<g stroke-width="1.2">${riscos}</g>`),
  nucleo: quadro(`<defs><radialGradient id="mn"><stop offset=".55" stop-color="#34D399" stop-opacity="0"/><stop offset=".62" stop-color="#D1FAE5"/><stop offset=".8" stop-color="#10B981" stop-opacity=".45"/><stop offset="1" stop-color="#10B981" stop-opacity="0"/></radialGradient></defs>
    <circle cx="48" cy="30" r="22" fill="url(#mn)"/><ellipse cx="48" cy="33" rx="38" ry="7.5" fill="none" stroke="#6EE7B7" stroke-width="3" stroke-opacity=".28"/><path d="M12 34a36 6.5 0 0 0 72 0" fill="none" stroke="#ECFDF5" stroke-width="2.4" stroke-linecap="round"/>`),
  horizonte: quadro(`<defs><linearGradient id="mh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1B2A55"/><stop offset=".55" stop-color="#B0567A"/><stop offset=".68" stop-color="#FFB36B"/><stop offset=".69" stop-color="#5B3350"/><stop offset="1" stop-color="#0A0B14"/></linearGradient></defs>
    <rect width="96" height="64" fill="url(#mh)"/><circle cx="60" cy="37" r="6" fill="#FFF1D6"/><rect y="44" width="96" height="20" fill="#0A0B14" fill-opacity=".35"/><path d="M56 48h9M53 52h14M57 56h7" stroke="#FFD9A0" stroke-opacity=".7" stroke-width="1.4" stroke-linecap="round"/>`),
};
