# Diário alimentar (camada de nutrição)

Registrar comida por texto, áudio ou foto no WhatsApp, resolver em gramas pela **TACO** (4ª ed.,
NEPA/UNICAMP) e pelas **medidas caseiras da POF 2008-09** (IBGE), e expor treino + dieta num
servidor **MCP** para um LLM atuar como técnico.

Tudo roda dentro da api do Levanta: mesmo Postgres, mesmo webhook da Evolution (`api/wa/`), mesmo
Gemini. Não há Supabase nem N8N; peso e treino não são copiados, as tools leem do arquivo de
estado do usuário (a mesma fonte do app e do comando `PESO`).

## Ligar

1. `DATABASE_URL` e `GEMINI_API_KEY` já configurados (WhatsApp funcionando).
2. No `.env`: `NUTRI_USERS=<seu número pessoal com DDI e DDD>` (ex.: `5511999999999`; com ou sem o 9 depois do DDD, tanto faz). Não é o número conectado na Evolution. Redeploy.
3. No primeiro boot a api cria as tabelas e carrega a TACO + POF em segundo plano (~1 700 JSON
   estáticos de `brolesi.github.io/taco`, alguns segundos). Para recarregar à mão:
   `docker compose exec api node nutri/load-taco.mjs`.
4. Mande no WhatsApp: _comi 150g de patinho e 2 conchas de feijão_. Na primeira vez ele pede
   `ACEITO` (é dado de saúde, LGPD art. 11).

## No WhatsApp

| Mensagem | O que acontece |
|---|---|
| texto, áudio ou foto do prato | vira itens de refeição; confiança ≥ `NUTRI_CONFIDENCE` (0,8) registra direto, abaixo mostra a interpretação |
| `OK` / `NÃO` / qualquer correção | confirma, descarta ou corrige o último rascunho (vale por 3 h) |
| `DIETA` | o dia até agora, item a item |
| `META 2200 P 160` | meta diária a partir de hoje (C e G opcionais) |
| `ALIMENTO whey; porção 30 g; 120 kcal; P 24; C 3; G 1` | cadastra industrializado/suplemento pelo rótulo |
| `DESFAZER` | apaga o último registro de hoje |

Foto de prato tem confiança máxima 0,5: sempre pede confirmação. Sem quantidade dita, usa a
porção de costume da pessoa (último registro do mesmo alimento) ou 1 porção da POF, com
confiança ≤ 0,75 / 0,6 — ou seja, pergunta antes.

## Como os números ficam honestos

- O modelo só extrai **nome, preparo e quantidade como dita**. Ids, gramas da medida caseira,
  kcal e macros são calculados no servidor (`nutri/tools.js`). Kcal enviado por um cliente é ignorado.
- Cada item guarda um `snapshot` com os valores do momento do registro; recarregar a TACO ou
  corrigir um alimento próprio não muda o histórico.
- `Tr` (traço) e `NA` da TACO viram `null`, nunca `0`; os campos com traço ficam listados em `micros.tr`.
- A POF não tem vínculo oficial com a TACO. O script liga por nome e `api/nutri/pof-map.json`
  fixa à mão os alimentos mais comuns. Se uma medida vier do item errado, acrescente ali.
- Toda mensagem de comida é gravada em `intake_raw` antes do parser (texto, transcrição e o que
  foi entendido; áudio e foto em si não são guardados), para reprocessar sem pedir de novo.
- Tudo aponta para `users(id) on delete cascade`: `APAGAR` e "Apagar minha conta" levam o diário junto.

## MCP

- HTTP: `POST <ORIGIN>/api/nutri/mcp`, `Authorization: Bearer <NUTRI_MCP_TOKEN>`, age como
  `NUTRI_MCP_USER`. Streamable HTTP sem sessão.
- stdio: `docker compose exec -T api node nutri/mcp-stdio.mjs` (mesmas variáveis).

Tools: `buscar_alimento`, `medidas_de`, `registrar_refeicao`, `corrigir_item`, `consultar_dia`,
`consultar_semana`, `registrar_peso`, `consultar_treino`, `definir_meta`, `cadastrar_alimento`.
Prompt `tecnico`: lê a semana e responde "o que fazer, por quê, recomendação", sem tabela.

## No app

Com a nutrição ligada, a Home mostra o card **Alimentação** (`#/nutrition`): totais do dia contra
a meta, refeições item a item, navegação por dia e a semana (kcal, proteína, treinos, peso).
Só leitura; o registro continua pelo WhatsApp.

## Ainda não feito

- Fechamento das 21h no WhatsApp (o técnico escrevendo 3 linhas): o MCP e o prompt já existem.
- Código de barras / Open Food Facts (por ora, rótulo via `ALIMENTO`).
- TACO só tem macarrão **cru**: macarrão cozido sai com kcal de cru. Cadastre um "macarrão cozido" via `ALIMENTO` ou registre em gramas de cru.
