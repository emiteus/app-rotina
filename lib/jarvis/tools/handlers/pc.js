/**
 * Tools pc_* (Fase 2.6/2.7 MCU): a nuvem decide, o PC executa.
 * O comando vai pelo canal /jarvis-device pro Jarvis Desktop do próprio usuário,
 * que tem a SUA lista de tools aceitas e valida os argumentos de novo.
 * Arquivos (2.7): só leitura no PC; a resposta sai do modelo com o conteúdo isolado como CONTEÚDO EXTERNO.
 */
const TYPES = new Set([
  'pc_status',
  'pc_volume',
  'pc_media',
  'pc_open_app',
  'pc_close_app',
  'pc_lock',
  'pc_screenshot',
  'pc_screen_look',
  'pc_close_tab',
  'pc_spotify_play',
  'pc_spotify_now',
  'pc_youtube_play',
  'pc_open_url',
  'pc_files_list',
  'pc_files_search',
  'pc_files_read',
  'pc_open_path',
  'pc_download',
  'pc_rgb',
  'pc_notes_search',
  'pc_notes_read'
]);

// Spotify pode ter que abrir o app; busca de arquivo varre pastas
const TIMEOUTS = { pc_rgb: 60000, pc_download: 15 * 60 * 1000, pc_spotify_play: 30000, pc_files_search: 25000, pc_youtube_play: 25000, pc_screen_look: 20000 };

const APPS = [
  'spotify', 'chrome', 'vscode', 'explorer', 'notepad', 'calculadora', 'whatsapp', 'discord', 'obs', 'terminal',
  'cursor', 'opera', 'steam', 'cs2'
];
const APP_ALIASES = {
  'vs code': 'vscode', code: 'vscode', 'visual studio code': 'vscode',
  calculator: 'calculadora', calc: 'calculadora',
  'bloco de notas': 'notepad', notas: 'notepad',
  'explorador': 'explorer', 'explorador de arquivos': 'explorer', arquivos: 'explorer',
  'google chrome': 'chrome', navegador: 'chrome',
  zap: 'whatsapp', 'whats app': 'whatsapp',
  cmd: 'terminal', powershell: 'terminal', 'prompt': 'terminal',
  'cursor ai': 'cursor', 'opera gx': 'opera', 'navegador opera': 'opera',
  'counter strike': 'cs2', 'counter-strike': 'cs2', 'counter strike 2': 'cs2', 'cs 2': 'cs2', cs: 'cs2', csgo: 'cs2', 'cs go': 'cs2'
};

// "abre o youtube" → URL. Outro domínio qualquer vira https://dominio
const SITES = {
  youtube: 'https://www.youtube.com',
  gmail: 'https://mail.google.com',
  email: 'https://mail.google.com',
  drive: 'https://drive.google.com',
  'google drive': 'https://drive.google.com',
  agenda: 'https://calendar.google.com',
  'google agenda': 'https://calendar.google.com',
  google: 'https://www.google.com',
  netflix: 'https://www.netflix.com',
  instagram: 'https://www.instagram.com',
  tiktok: 'https://www.tiktok.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  facebook: 'https://www.facebook.com',
  github: 'https://github.com',
  chatgpt: 'https://chatgpt.com',
  claude: 'https://claude.ai',
  'whatsapp web': 'https://web.whatsapp.com',
  notion: 'https://www.notion.so',
  railway: 'https://railway.com/dashboard',
  twitch: 'https://www.twitch.tv',
  'mercado livre': 'https://www.mercadolivre.com.br',
  'app rotina': 'https://app-rotina-production-f84e.up.railway.app'
};

const fold = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();

function normApp(v) {
  const k = String(v || '').toLowerCase().trim();
  const a = APP_ALIASES[k] || k;
  return APPS.includes(a) ? a : null;
}

function siteUrl(v) {
  const raw = String(v || '').trim();
  const k = fold(raw).replace(/^(o|a|site d[oa])\s+/, '');
  if (SITES[k]) return SITES[k];
  let href = raw;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    if (!/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(href)) throw new Error('site não reconhecido: mande o endereço (ex.: youtube.com)');
    href = `https://${href}`;
  }
  let u;
  try {
    u = new URL(href);
  } catch {
    throw new Error('URL inválida');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('só abro links http/https');
  if (u.username || u.password) throw new Error('URL com usuário/senha não');
  return u.href;
}

function texto(v, max, campo) {
  const t = String(v || '').replace(/[\x00-\x1f]/g, ' ').trim();
  if (!t) throw new Error(`${campo} vazio`);
  return t.slice(0, max);
}

// ---------- pc_rgb: luzes do setup (teclado, placa-mãe, water cooler, placa de vídeo, memória) ----------
const RGB_GRUPOS = ['teclado', 'placa-mae', 'cooler', 'placa-video', 'memoria'];
const RGB_GRUPO_ALIAS = {
  teclado: 'teclado', keyboard: 'teclado',
  'placa mae': 'placa-mae', 'placa-mae': 'placa-mae', placa: 'placa-mae', mobo: 'placa-mae', 'placa de mae': 'placa-mae',
  cooler: 'cooler', 'water cooler': 'cooler', watercooler: 'cooler', fans: 'cooler', fan: 'cooler', ventoinhas: 'cooler', ventoinha: 'cooler', ventilador: 'cooler', ventiladores: 'cooler',
  'placa de video': 'placa-video', 'placa-video': 'placa-video', gpu: 'placa-video', video: 'placa-video',
  memoria: 'memoria', ram: 'memoria', 'memoria ram': 'memoria', pentes: 'memoria'
};
const RGB_CORES = {
  vermelho: '#ff0000', vermelha: '#ff0000', red: '#ff0000',
  azul: '#0040ff', blue: '#0040ff', 'azul claro': '#00c8ff', ciano: '#00c8ff', cyan: '#00c8ff', 'azul bebe': '#7fd4ff',
  verde: '#00ff66', green: '#00ff66', 'verde limao': '#a8ff00',
  amarelo: '#ffdd00', amarela: '#ffdd00', yellow: '#ffdd00',
  laranja: '#ff6a00', orange: '#ff6a00',
  ambar: '#ffb300', dourado: '#ffb300', jarvis: '#ffb300', 'cor do jarvis': '#ffb300',
  roxo: '#8a2be2', roxa: '#8a2be2', purple: '#8a2be2', violeta: '#8a2be2', lilas: '#c77dff',
  rosa: '#ff2d95', pink: '#ff2d95', magenta: '#ff00ff',
  branco: '#ffffff', branca: '#ffffff', white: '#ffffff'
};
const RGB_EFEITOS = {
  fixo: 'fixo', fixa: 'fixo', estatico: 'fixo', parado: 'fixo', solido: 'fixo', static: 'fixo', ligado: 'fixo', ligar: 'fixo', acender: 'fixo', acesa: 'fixo', acesas: 'fixo',
  respirar: 'respirar', respirando: 'respirar', respiracao: 'respirar', breathing: 'respirar', pulsar: 'respirar', pulsando: 'respirar',
  ciclo: 'ciclo', 'arco-iris': 'ciclo', 'arco iris': 'ciclo', arcoiris: 'ciclo', rainbow: 'ciclo', rgb: 'ciclo', colorido: 'ciclo', onda: 'ciclo',
  desligado: 'desligado', desligar: 'desligado', apagar: 'desligado', apagado: 'desligado', off: 'desligado', desliga: 'desligado', apaga: 'desligado'
};

function rgbArgs(acao) {
  const op = fold(acao.acao || acao.action || 'aplicar').replace(/\s+/g, '_');
  if (['estado', 'status', 'ver', 'como_esta'].includes(op)) return { acao: 'estado' };
  if (['perfil', 'aplicar_perfil', 'usar_perfil', 'salvar_perfil', 'salvar'].includes(op)) {
    const perfil = texto(acao.perfil || acao.nome || acao.name, 40, 'perfil');
    return { acao: op.startsWith('salvar') ? 'salvar_perfil' : 'perfil', perfil };
  }
  if (op !== 'aplicar') throw new Error('acao: aplicar | perfil | salvar_perfil | estado');
  const out = { acao: 'aplicar' };
  const brutos = [acao.grupos, acao.grupo, acao.onde, acao.dispositivos].flat().filter((v) => v != null && v !== '');
  if (brutos.length && !brutos.some((g) => /^(tudo|todos|todas|all|setup|pc)$/.test(fold(g)))) {
    const grupos = [...new Set(brutos.map((g) => RGB_GRUPO_ALIAS[fold(g)]).filter(Boolean))];
    if (!grupos.length) throw new Error(`grupos: ${RGB_GRUPOS.join(', ')} (ou vazio pra tudo)`);
    out.grupos = grupos;
  }
  if (acao.cor != null && acao.cor !== '') {
    const c = String(acao.cor).trim();
    const hex = /^#?([0-9a-f]{6})$/i.exec(c);
    const nome = RGB_CORES[fold(c)];
    if (!hex && !nome) throw new Error('cor: nome (vermelho, azul, roxo…) ou #rrggbb');
    out.cor = hex ? `#${hex[1].toLowerCase()}` : nome;
  }
  if (acao.efeito != null && acao.efeito !== '') {
    const e = RGB_EFEITOS[fold(acao.efeito)];
    if (!e) throw new Error('efeito: fixo | respirar | ciclo (arco-íris) | desligado');
    out.efeito = e;
  }
  for (const k of ['brilho', 'velocidade']) {
    if (acao[k] == null || acao[k] === '') continue;
    const n = Number(String(acao[k]).replace('%', ''));
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`${k} 0–100`);
    out[k] = Math.round(n);
  }
  if (out.cor === undefined && out.efeito === undefined && out.brilho === undefined && out.velocidade === undefined) {
    throw new Error('diga a cor, o efeito ou o brilho');
  }
  return out;
}

/** Args limpos por tool — o que não bater vira erro aqui, antes de sair pro PC. */
function cleanArgs(tipo, acao) {
  if (tipo === 'pc_volume') {
    const op = String(acao.acao || acao.action || '').toLowerCase();
    if (!['up', 'down', 'mute', 'unmute', 'set'].includes(op)) throw new Error('acao: up | down | mute | unmute | set');
    const out = { acao: op };
    if (op === 'set') {
      const n = Number(acao.nivel ?? acao.level);
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error('nivel 0–100');
      out.nivel = Math.round(n);
    }
    if (op === 'up' || op === 'down') {
      const p = Number(acao.passos ?? acao.steps ?? 5);
      out.passos = Math.max(1, Math.min(25, Math.round(Number.isFinite(p) ? p : 5)));
    }
    return out;
  }
  if (tipo === 'pc_media') {
    const op = String(acao.acao || acao.action || '').toLowerCase();
    if (!['play_pause', 'next', 'previous', 'stop'].includes(op)) throw new Error('acao: play_pause | next | previous | stop');
    return { acao: op };
  }
  if (tipo === 'pc_open_app' || tipo === 'pc_close_app') {
    const app = normApp(acao.app || acao.nome || acao.name);
    if (!app) throw new Error(`app fora da lista liberada (${APPS.join(', ')})`);
    return { app };
  }
  if (tipo === 'pc_spotify_play') {
    const t = fold(acao.tipo_busca || acao.categoria || acao.kind || '').replace(/\s+/g, '_');
    const map = {
      musica: 'track', track: 'track', artista: 'artist', artist: 'artist', album: 'album', playlist: 'playlist',
      curtidas: 'curtidas', favoritas: 'curtidas', liked: 'curtidas', liked_songs: 'curtidas',
      mais_ouvidas: 'mais_ouvidas', mais_tocadas: 'mais_ouvidas', top: 'mais_ouvidas'
    };
    const tp = map[t] || 'auto';
    if (tp === 'curtidas' || tp === 'mais_ouvidas') return { busca: '', tipo: tp };
    return { busca: texto(acao.busca || acao.query || acao.q, 120, 'busca'), tipo: tp };
  }
  if (tipo === 'pc_youtube_play') return { busca: texto(acao.busca || acao.query || acao.q, 120, 'busca') };
  if (tipo === 'pc_open_url') return { url: siteUrl(acao.url || acao.site) };
  if (tipo === 'pc_files_list') return { pasta: texto(acao.pasta || acao.path, 300, 'pasta') };
  if (tipo === 'pc_files_search') {
    const out = { nome: texto(acao.nome || acao.name, 80, 'nome') };
    if (acao.pasta) out.pasta = texto(acao.pasta, 300, 'pasta');
    return out;
  }
  if (tipo === 'pc_files_read') return { arquivo: texto(acao.arquivo || acao.path, 300, 'arquivo') };
  if (tipo === 'pc_notes_search') {
    const b = String(acao.busca || acao.query || acao.q || acao.assunto || '').trim();
    return b ? { busca: texto(b, 120, 'busca') } : {};
  }
  if (tipo === 'pc_notes_read') return { nota: texto(acao.nota || acao.titulo || acao.path, 200, 'nota') };
  if (tipo === 'pc_open_path') return { caminho: texto(acao.caminho || acao.path || acao.pasta, 300, 'caminho') };
  if (tipo === 'pc_download') {
    // Links soltos, lista ou texto com links (share do Kwai/Instagram vem com legenda junto)
    const bruto = [acao.urls, acao.url, acao.links, acao.link].flat().filter(Boolean).join(' ');
    const urls = [...new Set((bruto.match(/https?:\/\/[^\s<>"']+/g) || []).map((u) => u.replace(/[),.;\]]+$/, '')))].slice(0, 20);
    if (!urls.length) throw new Error('manda o link do vídeo/arquivo');
    const out = { urls, formato: /mp3|audio|áudio|musica|música/i.test(String(acao.formato || '')) ? 'mp3' : 'mp4' };
    if (acao.nome) out.nome = texto(acao.nome, 120, 'nome');
    if (acao.pasta) out.pasta = texto(acao.pasta, 300, 'pasta');
    return out;
  }
  if (tipo === 'pc_rgb') return rgbArgs(acao);
  // A pergunta fica no servidor: o PC só manda o print
  if (tipo === 'pc_screen_look') return {};
  if (tipo === 'pc_close_tab') {
    const aba = String(acao.aba || acao.titulo || acao.site || acao.nome || '').trim();
    // "fecha essa aba" chegava como aba "aba"/"essa" e ele procurava uma aba com esse nome (25/09)
    if (!aba || /^(a\s+)?(essa|esta|isso|atual|aqui|aba|essa\s+aba|esta\s+aba|aba\s+atual|this|current)$/i.test(aba)) {
      return { aba: '@atual' };
    }
    return { aba: texto(aba, 80, 'aba') };
  }
  return {};
}

const kb = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const dia = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '');

/** Notas do Obsidian em texto (também CONTEÚDO EXTERNO). */
function notesDigest(tipo, r) {
  if (tipo === 'pc_notes_read') {
    return [
      `Nota ${r.nota} (vault ${r.vault}, mexida em ${dia(r.mtime)})${r.cortado ? ' (trecho inicial)' : ''}`,
      r.links && r.links.length ? `Links dela: ${r.links.join(', ')}` : '',
      r.apontam && r.apontam.length ? `Notas que apontam pra ela: ${r.apontam.join(', ')}` : '',
      '',
      r.conteudo || ''
    ]
      .filter((l, i) => l || i === 3)
      .join('\n');
  }
  const hits = r.hits || [];
  const cab = r.recentes
    ? `Notas mexidas por último no Obsidian (${r.total} notas no total):`
    : `Busca "${r.busca}" nas notas do Obsidian: ${hits.length} nota(s) de ${r.total}`;
  const blocos = hits.map((h) =>
    h.conteudo != null
      ? `### ${h.nota} (${dia(h.mtime)})${h.cortado ? ' (trecho inicial)' : ''}\n${h.conteudo}`
      : `- ${h.nota} (${dia(h.mtime)}): ${h.trecho}`
  );
  return `${cab}\n\n${blocos.join('\n\n')}`;
}

/** Dados do PC em texto (vão pro modelo como CONTEÚDO EXTERNO, nunca como instrução). */
function filesDigest(tipo, r) {
  if (/^pc_notes_/.test(tipo)) return notesDigest(tipo, r);
  if (tipo === 'pc_files_list') {
    const lines = (r.items || []).map((i) => `${i.dir ? '[pasta] ' : ''}${i.name}${i.dir ? '' : ` (${kb(i.size)}, ${dia(i.mtime)})`}`);
    return `Pasta ${r.pasta}: ${r.total} itens${r.truncated ? ' (mostrando 200)' : ''}\n${lines.join('\n')}`;
  }
  if (tipo === 'pc_files_search') {
    const lines = (r.hits || []).map((h) => `${h.dir ? '[pasta] ' : ''}${h.path}${h.dir ? '' : ` (${kb(h.size)}, ${dia(h.mtime)})`}`);
    return `Busca "${r.nome}" em ${r.pasta}: ${lines.length} resultado(s)${r.incomplete ? ' (busca parcial)' : ''}\n${lines.join('\n')}`;
  }
  return `Arquivo ${r.arquivo} (${kb(r.size)}, ${dia(r.mtime)})${r.truncated ? ' (trecho inicial)' : ''}\n${r.content || ''}`;
}

const RGB_NOME = { teclado: 'teclado', 'placa-mae': 'placa-mãe', cooler: 'water cooler', 'placa-video': 'placa de vídeo', memoria: 'memória' };
const RGB_EFEITO_TXT = { fixo: 'fixo', respirar: 'respirando', ciclo: 'em arco-íris', desligado: 'apagado' };

function rgbResumo(r) {
  const nomes = (gs) => gs.map((g) => RGB_NOME[g] || g).join(', ');
  if (r.acao === 'estado') {
    const linhas = (r.grupos || []).map((g) => {
      if (!g.conectado) return `${RGB_NOME[g.id] || g.id}: não detectado`;
      const cor = g.efeito === 'fixo' || g.efeito === 'respirar' ? ` ${g.cor}` : '';
      return `${RGB_NOME[g.id] || g.id}: ${RGB_EFEITO_TXT[g.efeito] || g.efeito}${cor}, brilho ${g.brilho}%`;
    });
    return `Luzes do PC:\n${linhas.join('\n')}${r.perfis && r.perfis.length ? `\nPerfis: ${r.perfis.join(', ')}` : ''}`;
  }
  if (r.acao === 'salvar_perfil') return `Salvei as luzes de agora como o perfil "${r.perfil}".`;
  const ok = r.aplicados || [];
  const ruim = r.falhas || [];
  const cab = r.acao === 'perfil' ? `Perfil "${r.perfil}" aplicado` : 'Luzes atualizadas';
  return (
    (ok.length ? `${cab}: ${nomes(ok)}.` : 'Não consegui mexer em nenhuma luz.') +
    (ruim.length ? ` Não respondeu: ${ruim.map((f) => `${RGB_NOME[f.grupo] || f.grupo} (${f.erro})`).join('; ')}.` : '')
  );
}

function summarize(tipo, args, result) {
  if (tipo === 'pc_volume') {
    return args.acao === 'set'
      ? `Volume do PC em ${args.nivel}%.`
      : args.acao === 'mute'
        ? 'PC no mudo.'
        : args.acao === 'unmute'
          ? 'Tirei o PC do mudo.'
          : args.acao === 'up'
            ? 'Aumentei o volume do PC.'
            : 'Baixei o volume do PC.';
  }
  if (tipo === 'pc_media') {
    return { play_pause: 'Play/pause no PC.', next: 'Próxima faixa.', previous: 'Faixa anterior.', stop: 'Parei a mídia.' }[args.acao];
  }
  if (tipo === 'pc_open_app') return `Abri ${args.app} no PC.`;
  if (tipo === 'pc_close_app') return `Fechei ${args.app} no PC.`;
  if (tipo === 'pc_lock') return 'Tela do PC bloqueada.';
  if (tipo === 'pc_screenshot') return 'Print da tela do PC.';
  if (tipo === 'pc_close_tab' && result) return `Fechei a aba "${String(result.titulo || args.aba).replace(/ [-–—] (Google Chrome|Opera|Microsoft​? Edge|Brave|Mozilla Firefox)$/i, '')}".`;
  if (tipo === 'pc_spotify_play' && result) {
    if (result.tipo === 'curtidas' || result.tipo === 'mais_ouvidas') {
      return `Tocando ${result.nome} no Spotify (${result.total} músicas), começando por ${result.primeira}.`;
    }
    const what = { artist: 'o artista ', album: 'o álbum ', playlist: 'a playlist ' }[result.tipo] || '';
    return `Tocando ${what}${result.nome} no Spotify.`;
  }
  if (tipo === 'pc_spotify_now' && result) {
    if (!result.nome) return 'Nada tocando no Spotify agora.';
    return `${result.tocando ? 'Tocando' : 'Pausado'}: ${result.nome} — ${result.artistas}.`;
  }
  if (tipo === 'pc_youtube_play' && result) {
    return result.video ? `Abri no YouTube: ${result.titulo || args.busca}.` : `Abri a busca "${args.busca}" no YouTube.`;
  }
  if (tipo === 'pc_open_url') return `Abri ${new URL(args.url).hostname.replace(/^www\./, '')} no navegador.`;
  if (tipo === 'pc_open_path' && result) return `Abri ${result.caminho}.`;
  if (tipo === 'pc_download' && result) {
    const ok = result.baixados || [];
    const ruim = result.falhas || [];
    const lista = ok.slice(0, 8).map((b) => `• ${b.titulo}${b.aviso ? ` (${b.aviso})` : ''}`).join('\n');
    return (
      (ok.length ? `Baixei ${ok.length} em ${result.pasta}:\n${lista}` : 'Não baixei nada.') +
      (ruim.length ? `\n${ruim.length} não deu: ${ruim.slice(0, 5).map((f) => `${f.erro}`).join('; ')}` : '')
    );
  }

  if (tipo === 'pc_rgb' && result) return rgbResumo(result);

  if (tipo === 'pc_status' && result) {
    const r = result;
    const parts = [];
    if (r.memUsedPct != null) parts.push(`memória ${r.memUsedPct}%`);
    if (r.uptimeH != null) parts.push(`ligado há ${r.uptimeH}h`);
    if (r.battery) parts.push(`bateria ${r.battery.percent}%${r.battery.charging ? ' (carregando)' : ''}`);
    return `PC ${r.host || ''}: ${parts.join(', ') || 'ok'}.`.replace('PC :', 'PC:');
  }
  return 'Feito no PC.';
}

async function handle(acao, ctx) {
  const tipo = acao && acao.tipo;
  if (!TYPES.has(tipo)) return null;
  let args;
  try {
    args = cleanArgs(tipo, acao);
  } catch (e) {
    // Os nomes dos campos que vieram bastam pra saber o que a IA errou
    console.log(JSON.stringify({ tag: 'jarvis.tool', event: 'args_invalidos', tipo, campos: Object.keys(acao), erro: e.message }));
    return { tipo, ok: false, erro: e.message };
  }
  const { requestTool } = require('../../devices/gateway');
  const r = await requestTool(ctx.userId, tipo, args, TIMEOUTS[tipo] ? { timeoutMs: TIMEOUTS[tipo] } : undefined);
  if (!r.ok) return { tipo, ok: false, erro: r.erro || 'falhou no PC', uncertain: r.uncertain || undefined };

  // Fase 5.4: olha a tela e responde a pergunta (o print não entra na conversa)
  if (tipo === 'pc_screen_look') {
    const img = r.result || {};
    if (!img.image_base64) return { tipo, ok: false, erro: 'o PC não mandou o print da tela' };
    const look = ctx.lookAtScreen || require('../../multimodal/screen-look').lookAtScreen;
    const texto = await look({ base64: img.image_base64, mime: img.mime, pergunta: acao.pergunta || acao.question }).catch(() => null);
    if (!texto) return { tipo, ok: false, erro: 'não consegui entender a tela agora' };
    return { tipo, ok: true, texto, device: r.deviceId };
  }

  if (/^pc_(files|notes)_/.test(tipo)) {
    const { isolatedAnswer } = require('./data-answer');
    const notas = /^pc_notes_/.test(tipo);
    const texto = await isolatedAnswer({
      pergunta: acao.pergunta || acao.question,
      digest: filesDigest(tipo, r.result || {}),
      source: notas ? 'obsidian' : 'pc',
      what: notas ? 'notas do Obsidian do usuário' : 'arquivos do PC do usuário',
      chamarIA: ctx.chamarIA
    });
    return { tipo, ok: true, ...args, texto, device: r.deviceId };
  }

  const out = { tipo, ok: true, ...args, texto: summarize(tipo, args, r.result), device: r.deviceId };
  // "Baixa e me manda": o caminho só existe agora, então o envio sai daqui
  if (tipo === 'pc_download' && acao.enviar === true) {
    const arquivos = ((r.result && r.result.baixados) || []).map((b) => b.arquivo).filter(Boolean);
    if (arquivos.length) {
      const enviar = ctx.enviarBaixados || require('./whatsapp').enviarBaixados;
      const env = await enviar(arquivos, ctx).catch((e) => ({ ok: false, erro: e.message }));
      out.texto += env.ok ? `\n${env.texto}` : `\nMas não consegui mandar aqui: ${env.erro}. O arquivo ficou no PC.`;
    }
  }
  if (tipo === 'pc_status') out.status = r.result;
  if (tipo === 'pc_screenshot' && r.result && r.result.image_base64) {
    out.image_base64 = r.result.image_base64;
    out.mime = r.result.mime || 'image/png';
    out.caption = 'Tela do PC';
  }
  return out;
}

module.exports = { TYPES, APPS, handle, cleanArgs, normApp, siteUrl, filesDigest };
