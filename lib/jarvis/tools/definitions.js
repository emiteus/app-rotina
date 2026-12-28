/**
 * JARVIS Tool Registry — catalog (Phase 3).
 * Descriptions are the contract the LLM sees (via toolsPromptBlock).
 *
 * risk: low | medium | high | critical
 * ownerOnly: requires plano owner (projetos)
 * mutatesProjetos: invalidate snapshot cache after ok
 */

/** @typedef {'low'|'medium'|'high'|'critical'} RiskLevel */

/** @type {Record<string, {
 *   risk: RiskLevel,
 *   timeoutMs: number,
 *   ownerOnly?: boolean,
 *   mutatesProjetos?: boolean,
 *   description: string
 * }>} */
const TOOL_DEFS = {
  // —— Rotina / financeiro ——
  criar_despesa: {
    risk: 'medium',
    timeoutMs: 15000,
    description: 'Cria despesa recorrente/esperada'
  },
  criar_tarefa: {
    risk: 'low',
    timeoutMs: 10000,
    description: 'Cria tarefa do dia'
  },
  criar_recorrente: {
    risk: 'low',
    timeoutMs: 10000,
    description:
      'Cria tarefa que se REPETE ("todo dia faço prancha ao acordar", "toda segunda e quarta academia"). Args: titulo; dias_semana? = lista (seg, ter, qua, qui, sex, sab, dom) — sem dias = todo dia.'
  },
  criar_meta: {
    risk: 'medium',
    timeoutMs: 10000,
    description: 'Cria meta financeira'
  },
  marcar_habito: {
    risk: 'low',
    timeoutMs: 10000,
    description: 'Check-in de hábito (ex.: Academia)'
  },
  criar_categoria: {
    risk: 'medium',
    timeoutMs: 10000,
    description: 'Cria categoria financeira'
  },
  recategorizar: {
    risk: 'high',
    standing: true, // pode virar "sempre sim" (permissions/standing.js)
    timeoutMs: 25000,
    description: 'Recategoriza transações (pode afetar muitas linhas)'
  },
  renomear_categoria: {
    risk: 'medium',
    timeoutMs: 15000,
    description: 'Renomeia categoria'
  },
  fundir_categorias: {
    risk: 'high',
    timeoutMs: 25000,
    description: 'Fundir/unificar categorias'
  },
  confirmar_despesa: {
    risk: 'medium',
    timeoutMs: 15000,
    description: 'Confirma pagamento de despesa'
  },
  confirmar_receita: {
    risk: 'medium',
    timeoutMs: 15000,
    description: 'Confirma recebimento de receita'
  },
  criar_receita: {
    risk: 'medium',
    timeoutMs: 15000,
    description: 'Cria receita'
  },
  depositar_meta: {
    risk: 'medium',
    timeoutMs: 15000,
    description: 'Deposita valor em meta'
  },
  concluir_tarefa: {
    risk: 'low',
    timeoutMs: 10000,
    description: 'Marca tarefa como FEITA (só quando ele fez). Pra tirar/apagar/remover duplicada → apagar_tarefa, NUNCA concluir.'
  },
  apagar_tarefa: {
    risk: 'medium',
    timeoutMs: 10000,
    description:
      'Apaga tarefa do dia (não conclui). Args: titulo ou id, data_reset? (YYYY-MM-DD, padrão hoje); duplicadas: true = apaga só as repetidas do dia (mantém 1 de cada, a concluída se houver).'
  },
  criar_evento: {
    risk: 'low',
    timeoutMs: 10000,
    description: 'Cria evento na agenda'
  },
  criar_alarme: {
    risk: 'low',
    timeoutMs: 10000,
    description: 'Cria alarme'
  },
  criar_transacao: {
    risk: 'medium',
    timeoutMs: 15000,
    description: 'Cria lançamento financeiro avulso'
  },
  deletar_transacao: {
    risk: 'high',
    timeoutMs: 15000,
    description: 'Apaga lançamento financeiro'
  },
  corrigir_data_tx: {
    risk: 'medium',
    timeoutMs: 15000,
    description: 'Corrige data de transação'
  },
  marcar_das: {
    risk: 'medium',
    timeoutMs: 10000,
    description: 'Marca DAS MEI do mês'
  },
  reconciliar_despesas: {
    risk: 'medium',
    timeoutMs: 45000,
    description: 'Reconcilia despesas com extrato'
  },
  sincronizar_bancos: {
    risk: 'medium',
    timeoutMs: 60000,
    description: 'Sincroniza Open Finance / Pluggy'
  },

  // —— CineRush / Chatwoot (owner) ——
  cinerush_buscar: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Busca assinantes CineRush TV (IPTV). Args: search (email/nome), status opcional.'
  },
  chatwoot_listar: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Lista conversas Chatwoot do suporte CineRush. Args: status open|pending.'
  },
  chatwoot_resolver: {
    risk: 'medium',
    timeoutMs: 20000,
    ownerOnly: true,
    mutatesProjetos: true,
    description: 'Resolve conversa Chatwoot. Args: id.'
  },
  chatwoot_atribuir: {
    risk: 'medium',
    timeoutMs: 20000,
    ownerOnly: true,
    mutatesProjetos: true,
    description: 'Atribui conversa Chatwoot ao time. Args: id.'
  },

  // —— Attracione (owner) ——
  attracione_coleta: {
    risk: 'high',
    standing: true, // pode virar "sempre sim" (permissions/standing.js)
    timeoutMs: 130000,
    ownerOnly: true,
    mutatesProjetos: true,
    description:
      'Dispara scraper Attracione (views/vídeos). NÃO use pra responder "quantos postamos" — isso já está em projetos.attracione.hoje. Só se pedirem coletar/raspar/atualizar dados. Args: plataforma tiktok|kwai opcional.'
  },
  attracione_backup: {
    risk: 'high',
    standing: true, // pode virar "sempre sim" (permissions/standing.js)
    timeoutMs: 90000,
    ownerOnly: true,
    mutatesProjetos: true,
    description: 'Dispara backup manual Attracione.'
  },
  attracione_ranking: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Ranking de competição passada Attracione. Args: n (ex. "7"). Ranking atual já vem em projetos.attracione.ranking — só chame pra comps antigas.'
  },

  // —— SocialHub (owner) ——
  socialhub_posts: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Lista posts TeusHub/SocialHub (com o motivo de cada falha). Contagem de hoje → preferir projetos.socialhub.hoje no snapshot. Args: status agendados|publicados|falhos (ou SCHEDULED|PUBLISHED|FAILED), limit, id.'
  },
  socialhub_agendar: {
    risk: 'high',
    timeoutMs: 30000,
    ownerOnly: true,
    mutatesProjetos: true,
    description:
      'Agenda post no TeusHub. Args: caption, contas (["instagram","tiktok"] | "todas" | ids), scheduledAt ISO (sem = daqui 1 min), media_url (Instagram precisa de mídia; TikTok de vídeo; YouTube não agenda por aqui).'
  },
  teushub_ney_filmes: {
    risk: 'high',
    timeoutMs: 45000,
    ownerOnly: true,
    mutatesProjetos: true,
    description:
      'Ney Filmes: pega os vídeos de uma PASTA DO PC (cada arquivo = nome do filme/série), acha a sinopse de cada obra e agenda no Instagram da categoria Ney Filmes do TeusHub (até 15/dia, horários variados; legenda = sinopse + "🎬 Tipo: Nome"). Só essa categoria. Args: pasta (ex.: "Downloads/Ney", "Área de Trabalho/cortes").'
  },
  socialhub_post_acao: {
    risk: 'high',
    timeoutMs: 60000,
    ownerOnly: true,
    mutatesProjetos: true,
    description:
      'Mexe em post do TeusHub. Args: acao cancelar|reagendar|tentar_novamente; id ou ids[] (sem id = todos os agendados, ou todos os falhos em tentar_novamente); scheduledAt ISO (início); intervalo_min + variacao_min pra espalhar vários ("um a cada 10-15 min" = intervalo_min 10, variacao_min 5).'
  },
  socialhub_publicar_agendados: {
    risk: 'high',
    timeoutMs: 60000,
    ownerOnly: true,
    mutatesProjetos: true,
    description: 'Publica agora os posts SCHEDULED no TeuHub (cron publish).'
  },

  // —— Clipper (owner) ——
  clipper_criar: {
    risk: 'high',
    standing: true, // pode virar "sempre sim" (permissions/standing.js)
    timeoutMs: 45000,
    ownerOnly: true,
    mutatesProjetos: true,
    description:
      'Cria clip no Vortex Clipper (PC/túnel). Off sem CLIPPER_API_URL. Args: durationSeconds?, note?.'
  },
  clipper_retry: {
    risk: 'medium',
    timeoutMs: 45000,
    ownerOnly: true,
    mutatesProjetos: true,
    description: 'Retry de grupo de clip no Vortex. Args: id (groupId).'
  },

  // —— CineRush Editor (owner) ——
  // —— Minerador (braço: cortes em alta no Kwai; R:\Projetos\Minerador) ——
  minerador_em_alta: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Cortes de filme no Kwai (Minerador). Args: ordem "alta" (crescendo agora, padrão) | "views" (os mais vistos — use em "mais virais", "mais vistos"), min_views ("100k", 100000), dias (quantos dias pra trás; padrão 7, com ordem views 30), limite (padrão 10), pagina?. "o que tá bombando no Kwai", "o que cortar hoje", "os mais virais com mais de 100k".'
  },
  minerador_varrer: {
    risk: 'low',
    timeoutMs: 60000,
    ownerOnly: true,
    description:
      'Analisa TODOS os vídeos de UMA página do Kwai (não só os recentes) e devolve os mais virais. Args: pagina (@ ou link), min_views ("100k"), limite (padrão 10), dias? (só os dos últimos N dias). Página grande (milhares de vídeos) leva minutos: segue em segundo plano e avisa no fim. "Pega os mais virais da página X", "analisa todos os vídeos da @Y". Não cadastra a página (isso é minerador_pagina).'
  },
  minerador_paginas: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description: 'Lista as páginas do Kwai que o Minerador vigia (com erro de cada uma e a última rodada).'
  },
  minerador_pagina: {
    risk: 'medium',
    timeoutMs: 60000,
    ownerOnly: true,
    description: 'Adiciona ou para de vigiar página(s) do Kwai no Minerador. Args: acao adicionar|remover, paginas (lista de @ ou links — link curto do app k.kwai.com/p/… vale; pode colar vários). Página parada há +14 dias não entra.'
  },
  minerador_video: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description:
      'Marca vídeo do Minerador: status descartado|cortado|novo. Args: videoId. "Corta o 1º" = cinerush_editor_process com a url dele + minerador_video status cortado.'
  },
  cinerush_editor_process: {
    risk: 'high',
    standing: true, // pode virar "sempre sim" (permissions/standing.js)
    timeoutMs: 55000,
    ownerOnly: true,
    mutatesProjetos: true,
    description:
      'Enfileira 1 corte no CineRush Editor (massa IG) — NÃO é CineRush TV. Args: url (Kwai/YouTube/TikTok), manual_headline?, clip_duration?.'
  },
  cinerush_editor_batch: {
    risk: 'high',
    standing: true, // pode virar "sempre sim" (permissions/standing.js)
    timeoutMs: 70000,
    ownerOnly: true,
    mutatesProjetos: true,
    description: 'Batch de cortes no Editor. Args: items[{url, manual_headline?}].'
  },
  cinerush_editor_jobs: {
    risk: 'low',
    timeoutMs: 40000,
    ownerOnly: true,
    description:
      'CineRush Editor: trabalhos recentes (processando, na fila, com ERRO) e de quem são. "Tem erro processando vídeo?", "o que o Erik está processando/reprocessando?", "como tá a fila?". Args: status? = erro | processando | fila | todos; usuario? (parte do e-mail ou nome, ex. erik); pergunta = o que ele quer saber.'
  },
  cinerush_editor_agendados: {
    risk: 'low',
    timeoutMs: 40000,
    ownerOnly: true,
    description:
      'CineRush Editor: posts no Instagram AGENDADOS (programados), que FALHARAM ou já POSTADOS, por usuário. "Analisa meus posts programados", "quais posts falharam?", "o Erik tem posts agendados?". Args: status? = agendados | falhos | postados; usuario?; pergunta = o que ele quer saber.'
  },
  cinerush_editor_job_status: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description:
      'Status de job/batch do Editor. Fila e posts IG de hoje também em projetos.cinerush_editor. Args: job_id ou batch_id.'
  },

  // —— Memória de projetos ——
  project_memory_get: {
    risk: 'low',
    timeoutMs: 8000,
    description: 'Lê memória persistente de um projeto (stack, status, decisões, ultima_falha).'
  },
  project_memory_set: {
    risk: 'low',
    timeoutMs: 8000,
    ownerOnly: true,
    description:
      'Grava memória de projeto. Args: project + stack|objetivo|status|nota|decisao|ultima_falha|link. Só owner.'
  },
  project_memory_list: {
    risk: 'low',
    timeoutMs: 8000,
    description: 'Lista projetos com memória salva.'
  },
  user_facts_list: {
    risk: 'low',
    timeoutMs: 8000,
    description:
      'Mostra o que o Jarvis aprendeu sozinho sobre o usuário nas conversas ("o que você sabe de mim?", "o que você aprendeu sobre mim?"). Sem args.'
  },
  approval_rules_list: {
    risk: 'low',
    timeoutMs: 8000,
    description:
      'Mostra o que o Jarvis faz sem perguntar ("sempre sim") e o que nunca faz ("sempre não") ("o que você aprova sozinho?", "quais regras de aprovação?"). Sem args.'
  },
  approval_rules_forget: {
    risk: 'low',
    timeoutMs: 8000,
    description:
      'Desfaz um "sempre sim/não": volta a perguntar antes da ação ("volta a me perguntar sobre fechar o Discord"). Args: trecho (palavras da ação).'
  },
  user_facts_forget: {
    risk: 'low',
    timeoutMs: 8000,
    description:
      'Apaga fatos aprendidos sobre o usuário ("esquece que eu…", "isso não é mais verdade"). Args: trecho (palavras do fato a esquecer).'
  },
  project_info: {
    risk: 'low',
    timeoutMs: 8000,
    description:
      'Ficha do ecossistema R:/Projetos (brief+stack+wired). Use quando perguntarem o que é X / se você conhece. Args: project id ou "all".'
  },

  // —— Cutflix ——
  cutflix_status: {
    risk: 'low',
    timeoutMs: 10000,
    ownerOnly: true,
    description:
      'Health da API Cutflix. Snapshot também em projetos.cutflix. Sem tools de write ainda.'
  },

  projeto_milhao_fechamento: {
    risk: 'low',
    timeoutMs: 12000,
    ownerOnly: true,
    description:
      'Fechamento Projeto Milhão (Mateus/Erik, meta 30). Default = ontem (turno 02h). Preferir projetos.projeto_milhao.fechamento no snapshot; tool se pedir outro ymd ou refresh. Args: ymd? YYYY-MM-DD.'
  },

  snapshot_refresh: {
    risk: 'low',
    timeoutMs: 5000,
    ownerOnly: true,
    mutatesProjetos: true,
    description:
      'Invalida cache de projetos/assist. Use após coleta Attracione ou se o usuário pedir dados frescos / "atualiza o cache". Só owner.'
  },

  // —— Ops flags (qualquer projeto; adapter live quando existir) ——
  ops_alertas: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description:
      'Pausa ou volta os avisos automáticos do Jarvis por grupo. Grupos: whatsapp (WhatsApp do Jarvis fora do ar / voltou), cinerush (projeto CineRush, DESATIVADO: Editor fora do ar, fila do Editor, cinerush.app fora do ar) e cinerush_tv (clientes do CineRush TV: assinantes pendentes e créditos do Havok). Args: acao = pausar | voltar | listar; grupo (ou grupos) = whatsapp | cinerush | cinerush_tv. O vigia continua olhando; só para de avisar. "pausa os alertas do whatsapp", "volta os avisos do CineRush TV", "quais avisos estão pausados?".'
  },
  ops_flag_list: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description:
      'Lista flags de ops de um projeto (pause/automação). Args: project (cinerush|cutflix|….). Com adapter live (ex. cinerush) mostra estado real do backend; sem adapter = só store Jarvis.'
  },
  ops_flag_get: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description:
      'Lê uma flag de ops. Args: project, key (support_automation|access_automation|support_email_autoreply|…).'
  },
  ops_flag_set: {
    risk: 'high',
    timeoutMs: 20000,
    ownerOnly: true,
    mutatesProjetos: true,
    description:
      'Liga/pausa automação de um projeto. Args: project, key, enabled (bool), note?. Só diga que pausou de verdade se o retorno tiver live:true/synced:true. Sem adapter = anota local, NÃO mata o backend.'
  },

  // —— Dev/Ops (owner, read-only) ——
  dev_diagnose: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Diagnóstico Dev: registry + snapshot + ultima_falha + versão Jarvis. Args: project (approtina|cinerush|projeto_milhao|socialhub|attracione|jarvis|…). Use em "tá quebrado / debug / status do serviço".'
  },
  dev_git_status: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description:
      'Git status/commits recentes (local PROJETOS_ROOT ou GitHub). Args: project. Precisa GITHUB_TOKEN se repo privado no Railway.'
  },
  dev_git_diff: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description:
      'Git diff local (PROJETOS_ROOT). Args: project, path? (arquivo). No Railway sem disco → use propose/PR.'
  },
  dev_read_file: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description:
      'Lê arquivo allowlist do projeto (sem .. / sem .env). Args: project, path (ex. src/index.js ou package.json).'
  },
  dev_propose_patch: {
    risk: 'medium',
    timeoutMs: 30000,
    ownerOnly: true,
    description:
      'Propõe patch (preview, NÃO grava). Args: project + path/content OU files:[{path,content}] (≤5). Depois apply_local ou github_pr com SIM.'
  },
  dev_apply_patch_local: {
    risk: 'critical',
    timeoutMs: 30000,
    ownerOnly: true,
    description:
      'Grava patch no disco (HITL). Args: project + path/content OU files[]. Precisa PROJETOS_ROOT. Sem commit.'
  },
  dev_github_pr: {
    risk: 'critical',
    timeoutMs: 60000,
    ownerOnly: true,
    description:
      'Abre PR no GitHub (HITL) com 1–5 arquivos. Args: project + path/content OU files[], title?, base?. GITHUB_TOKEN (repo).'
  },
  dev_run_tests: {
    risk: 'high',
    standing: true, // pode virar "sempre sim" (permissions/standing.js)
    timeoutMs: 120000,
    ownerOnly: true,
    description:
      'Roda script allowlist do package.json (test|smoke|check|lint|ci*). Args: project, script? (default test/smoke:host). Só com PROJETOS_ROOT.'
  },
  dev_deploy_checklist: {
    risk: 'low',
    timeoutMs: 5000,
    ownerOnly: true,
    description:
      'Checklist pós-código / pós-PR (NÃO executa deploy). Args: project?. Use após patch/PR ou “como faço deploy”.'
  },
  dev_railway_logs: {
    risk: 'low',
    timeoutMs: 25000,
    ownerOnly: true,
    description:
      'Últimas linhas de log / status do deploy Railway. Args: project ou service (app-rotina, projeto-milhao…). Precisa RAILWAY_TOKEN.'
  },
  dev_railway_redeploy: {
    risk: 'critical',
    timeoutMs: 30000,
    ownerOnly: true,
    description:
      'Redeploy Railway (rebuild/source — HITL obrigatório). Args: project (projeto_milhao|approtina|…). Precisa RAILWAY_TOKEN.'
  },
  dev_railway_restart: {
    risk: 'critical',
    timeoutMs: 25000,
    ownerOnly: true,
    description:
      'Restart Railway sem rebuild (HITL obrigatório). Args: project (projeto_milhao|approtina|…). Precisa RAILWAY_TOKEN.'
  },

  // —— Research (owner) ——
  research_web_search: {
    risk: 'low',
    timeoutMs: 45000,
    ownerOnly: true,
    description:
      'Busca web (Brave/Serper se KEY setada; senão DuckDuckGo). Args: query, limit? (≤10). Devolve title/url/snippet.'
  },
  research_fetch_url: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Baixa URL allowlist (SSRF-safe), devolve texto limpo. Args: url, max_chars?. Allowlist em RESEARCH_FETCH_ALLOWLIST ou RESEARCH_FETCH_OPEN=1.'
  },
  research_write_report: {
    risk: 'medium',
    timeoutMs: 10000,
    ownerOnly: true,
    description:
      'Relatório curto pro WA (5 bullets). Sempre rode depois de research_web_search. Args: title, detailed?/com_fontes? só se pedirem fontes.'
  },

  // —— Browser (owner, SSRF-safe) ——
  browser_open: {
    risk: 'low',
    timeoutMs: 45000,
    ownerOnly: true,
    description:
      'Abre URL. Default = HTTP fetch. Args: url, headless?:true (Playwright — precisa JARVIS_BROWSER_HEADLESS=1), max_chars?. Allowlist RESEARCH_FETCH_*.'
  },
  browser_links: {
    risk: 'low',
    timeoutMs: 25000,
    ownerOnly: true,
    description:
      'Lista links de uma página. Args: url, limit? (≤50). Mesma allowlist SSRF do research.'
  },
  browser_click: {
    risk: 'medium',
    timeoutMs: 30000,
    ownerOnly: true,
    description:
      'Clique headless na sessão aberta. Args: selector? ou text?. Antes: browser_open com headless:true.'
  },
  browser_type: {
    risk: 'medium',
    timeoutMs: 30000,
    ownerOnly: true,
    description:
      'Digita em input headless. Args: selector, text. Antes: browser_open headless:true.'
  },
  browser_snapshot: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Snapshot texto da página headless atual (após open/click/type). Args: max_chars?.'
  },

  // —— PC do usuário (Fase 2.6 — Jarvis Desktop executa; o PC só aceita estas) ——
  pc_status: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Status do PC com o Jarvis Desktop (memória, uptime, bateria, volume). Sem args.'
  },
  pc_volume: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Volume do PC. Args: acao = up | down | mute | unmute | set; passos? (up/down, 1–25, padrão 5); nivel? (set, 0–100).'
  },
  pc_media: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Controle de mídia do PC (Spotify, YouTube…). Args: acao = play_pause | next | previous | stop.'
  },
  pc_open_app: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Abre app da lista liberada no PC. Args: app = spotify | chrome | vscode | explorer | notepad | calculadora | whatsapp | discord | obs | terminal | cursor | opera (Opera GX) | steam | cs2 (Counter-Strike 2, abre pela Steam).'
  },
  pc_close_app: {
    risk: 'high',
    standing: true, // pode virar "sempre sim" (permissions/standing.js)
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Fecha app da lista liberada no PC (pede SIM). Args: app (mesma lista do pc_open_app).'
  },
  pc_lock: {
    risk: 'medium',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Bloqueia a tela do PC. Sem args.'
  },
  pc_screenshot: {
    risk: 'medium',
    timeoutMs: 25000,
    ownerOnly: true,
    description: 'Print da tela do PC, mostrado na conversa. Só quando o usuário pedir. Sem args.'
  },
  pc_download: {
    risk: 'medium',
    timeoutMs: 15 * 60 * 1000,
    ownerOnly: true,
    description:
      'Baixa vídeo/música/arquivo NO PC (Baixador de Vídeos: Kwai, TikTok, Instagram, YouTube, Facebook e ~1800 sites; pdf/zip/imagem direto). Args: urls (lista de links, até 20; pode colar texto com link), formato mp4|mp3 (padrão mp4), nome? (nome do arquivo — ex.: nome do filme pro Ney Filmes), pasta? (padrão Downloads/Jarvis), enviar? = true quando ele também quer receber o arquivo aqui no WhatsApp ("baixa e me manda"; não use wa_send_file junto). urls é obrigatório: copie o link da mensagem. Executável não baixa. "baixa esses vídeos", "baixa o 1º e o 2º do em alta".'
  },
  pc_rgb: {
    risk: 'low',
    timeoutMs: 60000,
    ownerOnly: true,
    description:
      'SÓ as luzes RGB do setup do PC (teclado Attack Shark, placa-mãe, fans do water cooler, placa de vídeo, memória). Args: acao = aplicar (padrão) | perfil (aplica um perfil salvo) | salvar_perfil (salva as luzes de agora com um nome) | estado (como estão); grupos? = lista entre teclado, placa-mae, cooler, placa-video, memoria (vazio = tudo); cor? = nome em português (vermelho, azul, roxo, ciano, âmbar…) ou #rrggbb; efeito? = fixo | respirar | ciclo (arco-íris) | desligado; brilho? 0–100; velocidade? 0–100; perfil? = nome. O que não vier fica como está. "deixa tudo vermelho", "apaga o teclado", "arco-íris no cooler", "luzes no perfil Jogo", "diminui o brilho". NÃO é a lâmpada do quarto/casa: "luz", "a luz", "luz do quarto", "lâmpada" sem citar RGB/setup/PC/teclado/cooler → home_light.'
  },
  pc_close_tab: {
    risk: 'medium',
    timeoutMs: 30000,
    ownerOnly: true,
    description:
      'Fecha UMA aba do navegador do PC pelo nome ("fecha a aba do YouTube" → aba = YouTube). Passa pelas abas até achar a que tem esse texto no título. "Fecha essa aba" (sem nome) → aba = "essa" (fecha a da frente). Args: aba (texto do título, curto).'
  },
  pc_screen_look: {
    risk: 'medium',
    timeoutMs: 60000,
    ownerOnly: true,
    description:
      'Olha a tela do PC e responde sobre ela ("o que tá errado aqui?", "que erro é esse?", "lê isso pra mim", "o que é isso na tela?"). Args: pergunta (o que ele quer saber). Não mostra o print.'
  },
  pc_spotify_play: {
    risk: 'low',
    timeoutMs: 35000,
    ownerOnly: true,
    description:
      'Toca no Spotify do usuário (Premium). Args: busca (artista, música, álbum ou playlist, ex. "Matuê", "Kenny G Matuê"); tipo_busca? = artista | musica | album | playlist | curtidas (as músicas que ELE curtiu / "minhas favoritas" / Liked Songs, sem busca) | mais_ouvidas (as mais tocadas DELE, sem busca).'
  },
  pc_spotify_now: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'O que está tocando no Spotify agora. Sem args.'
  },
  pc_youtube_play: {
    risk: 'low',
    timeoutMs: 30000,
    ownerOnly: true,
    description: 'Abre e toca no navegador do PC o 1º vídeo do YouTube pra busca. Args: busca.'
  },
  pc_open_url: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Abre site no navegador do PC. Args: site (youtube, gmail, drive, netflix, instagram, github, chatgpt…) OU url (https://…).'
  },
  pc_files_list: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Lista uma pasta do PC (só leitura). Args: pasta (downloads, documentos, desktop, imagens, videos, projetos, "projetos/Jarvis" ou caminho); pergunta? (o que o usuário quer saber sobre ela).'
  },
  pc_files_search: {
    risk: 'low',
    timeoutMs: 30000,
    ownerOnly: true,
    description:
      'Procura arquivos/pastas por nome no PC (só leitura). Args: nome (trecho ou *.pdf); pasta? (padrão: todas as liberadas); pergunta?.'
  },
  pc_files_read: {
    risk: 'low',
    timeoutMs: 30000,
    ownerOnly: true,
    description:
      'Lê arquivo de texto do PC (só leitura; PDF/Office ainda não). Args: arquivo (ex. "projetos/Jarvis/README.md"); pergunta? (o que responder sobre ele).'
  },
  pc_notes_search: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Procura nas notas do Obsidian do usuário pelo CONTEÚDO (só leitura). Use pra "o que eu anotei sobre X", "tá nas minhas notas", "no meu Obsidian", nota do dia, decisões/pegadinhas de projeto anotadas. Args: busca? (assunto; vazio = notas mexidas por último); pergunta? (o que responder).'
  },
  pc_notes_read: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Lê uma nota do Obsidian inteira, com os links dela e as notas que apontam pra ela (só leitura). Args: nota (título ou caminho, ex. "Jarvis" ou "Claude/Projetos/CineRush"); pergunta?.'
  },
  pc_open_path: {
    risk: 'medium',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Abre pasta no Explorer ou arquivo no app padrão do PC (nunca programa/script). Args: caminho.'
  },

  // —— TV LG da casa (Fase 3 — o Jarvis Desktop fala com a TV na rede local) ——
  tv_status: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Status da TV (ligada?, app aberto, volume). Sem args.'
  },
  tv_power: {
    risk: 'medium',
    timeoutMs: 40000,
    ownerOnly: true,
    description: 'Liga ou desliga a TV. Args: acao = on | off.'
  },
  tv_volume: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Volume da TV. Args: acao = up | down | mute | unmute | set; passos? (up/down, 1–20, padrão 3); nivel? (set, 0–100).'
  },
  tv_media: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Mídia na TV. Args: acao = play | pause | stop | rewind | fast_forward.'
  },
  tv_key: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Aperta botão do controle da TV. Args: tecla = HOME | BACK | EXIT | UP | DOWN | LEFT | RIGHT | ENTER | INFO | MENU | CHANNELUP | CHANNELDOWN | RED | GREEN | YELLOW | BLUE.'
  },
  tv_open_app: {
    risk: 'low',
    timeoutMs: 25000,
    ownerOnly: true,
    description:
      'Abre app instalado na TV. Args: app (ex.: netflix, youtube, prime, disney, globoplay, max, spotify, navegador, tv).'
  },
  tv_input: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Troca a entrada da TV. Args: entrada = hdmi1 | hdmi2 | hdmi3 | hdmi4.'
  },
  tv_notify: {
    risk: 'low',
    timeoutMs: 20000,
    ownerOnly: true,
    description: 'Mostra um aviso curto na tela da TV. Args: texto (até 200 caracteres).'
  },
  tv_pair: {
    risk: 'low',
    timeoutMs: 90000,
    ownerOnly: true,
    description:
      'Conecta o PC na TV LG (a TV precisa estar ligada; aparece "Permitir" na tela pra aceitar no controle). Sem args.'
  },

  // —— Casa (Tuya / Neo Avant / Smart Life — pelo Desktop) ——
  home_status: {
    risk: 'low',
    timeoutMs: 55000,
    ownerOnly: true,
    description: 'Lista lâmpadas da casa já conectadas neste PC (Tuya/Neo Avant). Sem args.'
  },
  home_sync: {
    risk: 'low',
    timeoutMs: 55000,
    ownerOnly: true,
    description: 'Sincroniza de novo os aparelhos da conta Tuya/Smart Life neste PC. Sem args.'
  },
  home_light: {
    risk: 'low',
    timeoutMs: 40000,
    ownerOnly: true,
    description:
      'Lâmpada do quarto/casa (Neo Avant/Tuya, já conectada no PC: "Lâmpada NEO 10W"). É o padrão pra "liga/apaga a luz", "luz do quarto", "lâmpada", "luz azul" — só vai pra pc_rgb se ele citar RGB/setup/PC/teclado/cooler. Args: acao = on | off | set; nome? (se tiver mais de uma); cor? (vermelho, azul, #rrggbb, branco); brilho? 0–100; temp? 0–100 (branco quente→frio). "apaga a luz", "luz vermelha", "brilho 40".'
  },

  // —— WhatsApp (entrega sob pedido; não é ping proativo) ——
  wa_send: {
    risk: 'medium',
    timeoutMs: 25000,
    ownerOnly: true,
    description:
      'Manda TEXTO no WhatsApp (Evolution). Args: texto (≤1500); para? (eu | nome do contato memorizado); numero? (se contato novo, guarda). Sem para = seu número. Contatos aprendidos em DB (ou seed WHATSAPP_CONTACTS). DM em rede = soc_dm.'
  },
  wa_send_owner: {
    risk: 'medium',
    timeoutMs: 20000,
    ownerOnly: true,
    description:
      'Atalho: manda TEXTO só no WhatsApp do dono (whitelist). Args: texto (≤1500). Prefira wa_send com para=eu. DM em rede = soc_dm.'
  },
  wa_send_file: {
    risk: 'critical',
    timeoutMs: 150000,
    ownerOnly: true,
    description:
      'Manda ARQUIVO(s) do PC no WhatsApp (Evolution). Pede SIM em qualquer canal (tira arquivo do PC). Args: arquivo (ex. downloads/x.pdf) OU pasta (ex. desktop/1 = "pasta 1 do desktop"); para? (eu | contato); numero?; legenda?. Pasta → manda cada arquivo (até 15). PC online. Nunca .env/chave/executável.'
  },
  wa_contact_set: {
    risk: 'low',
    timeoutMs: 10000,
    ownerOnly: true,
    description:
      'Guarda contato/grupo do WhatsApp pra usar depois sem env. Args: alias (joao); numero OU dest (55… ou …@g.us). "o zap do João é 55…".'
  },
  wa_contact_list: {
    risk: 'low',
    timeoutMs: 10000,
    ownerOnly: true,
    description: 'Lista contatos/grupos WhatsApp que o Jarvis já memorizou. Sem args.'
  },
  wa_contact_forget: {
    risk: 'low',
    timeoutMs: 10000,
    ownerOnly: true,
    description: 'Esquece um contato guardado. Args: alias (nome).'
  },

  // —— Redes sociais (Fase 4 — Navegador do Jarvis no PC + API do YouTube) ——
  soc_status: {
    risk: 'low',
    timeoutMs: 25000,
    ownerOnly: true,
    description: 'Quais redes estão conectadas no PC (instagram, tiktok, youtube, x). Sem args.'
  },
  soc_login: {
    risk: 'low',
    timeoutMs: 25000,
    ownerOnly: true,
    description: 'Abre no PC a janela pra ENTRAR numa rede (o usuário digita a senha lá, nunca o Jarvis). Args: rede = instagram | tiktok | x.'
  },
  soc_posts: {
    risk: 'low',
    timeoutMs: 135000,
    ownerOnly: true,
    description:
      'Posts recentes com métricas (views, curtidas, comentários). Args: rede = instagram | tiktok | youtube | x; quantidade? (1–20, padrão 6); pergunta? (o que ele quer saber, ex. "qual foi melhor?").'
  },
  soc_comments: {
    risk: 'low',
    timeoutMs: 135000,
    ownerOnly: true,
    description:
      'Comentários de um post (Instagram ou YouTube). Args: rede; post? (1 = mais recente, ou link); pergunta?.'
  },
  soc_inbox: {
    risk: 'low',
    timeoutMs: 135000,
    ownerOnly: true,
    description: 'DMs do Instagram (não lidas primeiro) ou menções do X. Args: rede = instagram | x; pergunta?.'
  },
  soc_summary: {
    risk: 'low',
    timeoutMs: 285000,
    ownerOnly: true,
    description: 'Resumo de todas as redes conectadas (posts recentes + DMs/menções). Args: pergunta?.'
  },
  // Escrita (4.3): SEMPRE critical — preview exato (rede, texto, destino) antes do SIM. Só texto; sem lote.
  soc_post: {
    risk: 'critical',
    timeoutMs: 120000,
    ownerOnly: true,
    description:
      'Publica pelo Navegador do Jarvis (HITL). X = texto; Instagram/TikTok = midia obrigatória (path nas pastas liberadas) + texto/legenda opcional. Args: rede; texto?; midia?/path? (jpg/png/webp/mp4/mov). Sem lote. YouTube ainda não.'
  },
  soc_reply: {
    risk: 'critical',
    timeoutMs: 150000,
    ownerOnly: true,
    description:
      'Responde/comenta TEXTO num post (HITL). X, Instagram ou TikTok. Args: rede; texto; post (link ou 1 = mais recente seu). Sem lote. YouTube ainda não.'
  },
  soc_dm: {
    risk: 'critical',
    timeoutMs: 150000,
    ownerOnly: true,
    description:
      'Manda DM/mensagem direta em TEXTO (HITL). X ou Instagram. Args: rede; para (@usuario); texto (≤1000). Sem lote.'
  },
  // Agenda das redes PELO SITE no PC (ops/agenda-redes.js): o Jarvis sobe e marca o horário no agendador da própria rede
  soc_agendar: {
    risk: 'critical',
    timeoutMs: 60000,
    ownerOnly: true,
    description:
      'AGENDA vídeos de uma PASTA do PC no TikTok e/ou Instagram pelo site (passo a passo de uma pessoa, sem API; a rede publica sozinha na hora). Um SIM pro lote inteiro (a prévia mostra cada vídeo, rede, horário e legenda). Args: redes (tiktok | instagram | ambas); pasta; contas ({ instagram: ["@a","@b"], tiktok: "@c" } — Instagram obrigatório; várias contas = cada uma com a própria agenda; TikTok sem @ = a única logada); modelo? (nome do modelo de legenda); por_dia? (padrão 3); horarios? (["12:00","19:00"] fixos); inicio? (hoje | amanhã | 25/10); quantidade?; legenda? (fixa pra todos, se não tiver modelo). Não é o TeusHub (API) nem o Ney Filmes.'
  },
  soc_agenda_listar: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description: 'Mostra a agenda das redes pelo site: o que está na fila, subindo, já agendado na rede e o que falhou (com motivo). Args: status? (fila | agendado | falhou); limite?.'
  },
  soc_agenda_cancelar: {
    risk: 'medium',
    timeoutMs: 15000,
    ownerOnly: true,
    description: 'Cancela posts da agenda das redes que AINDA NÃO subiram. Args: lote? | ids? | tudo (true). O que já está agendado na própria rede sai só pelo TikTok Studio / Business Suite.'
  },
  soc_modelo_legenda: {
    risk: 'low',
    timeoutMs: 15000,
    ownerOnly: true,
    description:
      'Modelos de legenda por nicho/conta pra agenda das redes. Args: acao (salvar | listar | apagar | testar); nome (ex.: filmes, cortes_fulano); legenda (texto com {titulo} = nome do vídeo, {parte} = "Parte 2", {hashtags}); hashtags? (ex.: "filmes cinema dicas").'
  },

  // —— Creative (owner) ——
  creative_generate_image: {
    risk: 'medium',
    timeoutMs: 90000,
    ownerOnly: true,
    description:
      'Gera imagem com Gemini (Nano Banana). Args: prompt (obrigatório), aspect? (1:1|16:9|9:16). Use quando pedirem gera/cria/desenha imagem, banner, arte.'
  },
  creative_remove_background: {
    risk: 'medium',
    timeoutMs: 90000,
    ownerOnly: true,
    description:
      'Remove o fundo da imagem e devolve PNG transparente. Args: image_base64? (senão usa a última gerada/print); pergunta?/prompt? (opcional). Use quando pedirem "tira o fundo", "remove background", "fundo transparente".'
  },
  creative_landing_copy: {
    risk: 'medium',
    timeoutMs: 45000,
    ownerOnly: true,
    description:
      'Outline de landing (hero + seções + CTAs) a partir do brief do projeto. Args: project (obrigatório), topic?, hints?. Salva em memória do projeto.'
  }
};

const RISK_ORDER = { low: 0, medium: 1, high: 2, critical: 3 };

function needsApproval(risk, threshold = 'high') {
  return RISK_ORDER[risk] >= RISK_ORDER[threshold];
}

module.exports = {
  TOOL_DEFS,
  RISK_ORDER,
  needsApproval,
  MAX_TOOLS_PER_TURN: 8,
  DEFAULT_TIMEOUT_MS: 30000
};
