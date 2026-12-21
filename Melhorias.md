# Melhorias — Levanta

## Alta Prioridade
- [x] ~~Fix i18n: pacote de idioma que falha ao carregar não trava mais em inglês (commit 078e2a1, outra sessão)~~ 2026-09-29
- [ ] Testar o assistente com Evolution API e Gemini reais (fotos dos aparelhos e registro por texto livre) — até agora testado em modo simulado
- [x] ~~Página de privacidade (LGPD art. 11) + link no consentimento do WhatsApp + apagar conta pelo app~~ 2026-12-17 (PR #8)
- [ ] Log de exclusão de conta sem FK (id + data + origem): hoje nem o APAGAR do WhatsApp nem o botão do app registram que uma exclusão aconteceu (e `events` cascateia com o usuário)
- [ ] Revisão dos modelos de plano (`api/wa/plan.js`) por profissional com CREF (Lei 9.696/98)
- [ ] Checar marca "Levanta" no INPI antes de divulgar
- [x] ~~Cadastro por conversa no WhatsApp (consentimento, PAR-Q, condições, corpo, objetivo, nível, local, fotos, horário)~~ 2026-09-29
- [x] ~~Mensagem diária com treino + benefício, check-in, resumo semanal e mensal~~ 2026-09-29
- [x] ~~Rebrand: nome Levanta e ícone novo~~ 2026-09-29

## Nutrição (docs/NUTRITION.md)
- [x] ~~Diário alimentar no WhatsApp: TACO + POF, texto/áudio/foto, confirmação abaixo de 0,8, META, ALIMENTO, DESFAZER, MCP e tela Alimentação~~ 2026-12-21
- [ ] Teste real com o número do Brizzi (`NUTRI_USERS`) e ajuste do limiar `NUTRI_CONFIDENCE` depois de 2 semanas de uso
- [ ] Fechamento das 21h no WhatsApp (só se houve registro no dia), usando o prompt `tecnico`
- [ ] Código de barras / Open Food Facts para industrializados
- [ ] Política de privacidade: citar o diário alimentar entre os dados tratados antes de abrir para outros usuários

## Média Prioridade
- [ ] Validar o fix de i18n (commit 078e2a1) em deploy real: bloquear o chunk do locale no DevTools e confirmar que não trava mais em inglês
- [x] ~~Parada de emergência (dor no peito, tontura…), limite de 3 dias para iniciante, caminhadas, condições novas (ombro, osteoporose, quadril, labirintite, evento recente, câncer)~~ 2026-09-29
- [x] ~~COMO n envia a animação; testes funcionais mensais; sequência semanal; modo silencioso após 14 dias sem resposta~~ 2026-09-29
- [x] ~~Bug: dia remarcado pelo WhatsApp era apagado pelo app web; fotos reduzidas (sharp, sem EXIF); backup diário~~ 2026-09-29
- [x] ~~Postgres (container no compose): usuários, perfis WhatsApp, mensagens, eventos, consentimentos, resumo por usuário; migração automática do db.json~~ 2026-09-29
- [ ] Postgres fase 2: `user_state` jsonb com versão otimista no lugar dos arquivos state-*.json; agendador por query
- [x] ~~Progressão de carga nas mensagens: carga-alvo do dia calculada; FIZ sem números não sobe; esforço 1–5 decide~~ 2026-09-29
- [x] ~~Versão curta de 15 minutos quando a pessoa diz que não consegue treinar (responde 15 no check-in)~~ 2026-12-17
- [ ] Áudio: aceitar mensagem de voz ("fiz tudo, supino com 40") via Gemini
- [x] ~~Web: aviso "seu plano é gerenciado pelo WhatsApp" na tela Plano~~ 2026-12-17 (PR #8)
- [x] ~~Painel admin: status do WhatsApp por usuário (etapa, PARAR, pausa, pausa de saúde)~~ 2026-12-17
- [ ] Migrar para WhatsApp Cloud API (oficial) quando passar de ~100 usuários — só `api/wa/evolution.js` muda

## Spinning Studio — antes de declarar pronto
- [ ] Teste em celular real (iOS/Android): áudio externo, tela bloqueada/retomada, alertas e voz
- [ ] Gerar uma aula de ponta a ponta com o provedor de IA real (até agora só fixture)
- [x] ~~CI rodando no GitHub (Actions liberado no fork)~~ 2026-12-17 — primeira execução verde no PR #8

## Baixa Prioridade / Backlog
- [ ] Lembrete de hidratação/sono opcional
- [ ] Desafios semanais e metas por grupo (família/amigos)
- [ ] Ícone maskable com área de segurança revisada para Android
