/**
 * "Baixa esse vídeo": completa o pc_download que a IA montou com o que está na mensagem.
 * 28/12/2026: a IA chamou pc_download sem o link, que estava na mensagem, e o pedido morreu ali.
 */
const { extractWhatsAppPara } = require('../context/intent');

function linksDe(texto) {
  return [...new Set((String(texto || '').match(/https?:\/\/[^\s<>"']+/g) || []).map((u) => u.replace(/[),.;!?\]]+$/, '')))];
}

/** "baixa e me manda o arquivo" → quer receber no WhatsApp, não só salvar no PC. */
function pedeArquivoDeVolta(mensagem) {
  const t = String(mensagem || '')
    .replace(/https?:\/\/\S+/g, ' ')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
  if (!/\b(baix\w*|download)\b/.test(t)) return false;
  if (/\bnao\s+(?:precisa\s+)?(?:me\s+)?(?:manda\w*|mande\w*|envi\w+)\b/.test(t)) return false;
  if (!/\b(manda|mande|mandar|manda-me|envia|envie|enviar)\b/.test(t)) return false;
  // Pra outra pessoa é arquivo saindo do PC: segue pelo wa_send_file, que pede SIM
  const para = extractWhatsAppPara(mensagem);
  return !para || para === 'eu';
}

function completarDownload(acoes, mensagem, historico = []) {
  if (!(acoes || []).some((a) => a && a.tipo === 'pc_download')) return acoes;
  const daMensagem = linksDe(mensagem);
  const enviar = pedeArquivoDeVolta(mensagem);
  const saida = acoes.map((a) => {
    if (!a || a.tipo !== 'pc_download') return a;
    const daIA = linksDe([a.urls, a.url, a.links, a.link].flat().filter(Boolean).join(' '));
    let urls = daIA;
    if (daMensagem.length) {
      // Link copiado errado não serve: vale o que ele mandou
      const certos = daIA.filter((u) => daMensagem.includes(u));
      urls = certos.length ? certos : daMensagem;
    } else if (!daIA.length) {
      const ult = [...(historico || [])].reverse().find((h) => h && h.role === 'user' && linksDe(h.content).length);
      urls = ult ? linksDe(ult.content) : [];
    }
    const { url, links, link, ...resto } = a;
    return { ...resto, urls, enviar };
  });
  // O arquivo ainda não existe quando a IA responde: o envio é do próprio pc_download
  return enviar ? saida.filter((a) => !a || !['wa_send_file', 'wa_send', 'wa_send_owner'].includes(a.tipo)) : saida;
}

module.exports = { completarDownload, pedeArquivoDeVolta, linksDe };
