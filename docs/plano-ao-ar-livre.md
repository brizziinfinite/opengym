# Plano do módulo Ao ar livre do Levanta

2026-12-21 · Brizzi · versão editável: https://claude.ai/artifact/Vy8Af8aS212yrETY1nFRG6

## Resumo

O módulo Ao ar livre (nome provisório) leva ao Levanta gravação de atividades com GPS, catálogo de trilhas, mapa offline, criação de rotas e dados de relógio, em 5 fases e cerca de 6 a 9 semanas de desenvolvimento. Tudo usa dados abertos (OpenStreetMap, Copernicus) e roda no EasyPanel atual; o custo novo é memória e disco para mapas e roteamento.

No app, vira uma aba nova ao lado do treino. Cada atividade gravada entra no mesmo histórico, no coach e no resumo do WhatsApp, que é o diferencial em relação a apps só de trilha. Identidade visual, nomes e telas são próprios do Levanta, sem referência ao AllTrails.

1. Gravar atividade com GPS (1 a 2 semanas)
2. Importar de relógio e arquivos GPX/FIT (cerca de 1 semana)
3. Descobrir trilhas (2 a 3 semanas)
4. Mapa offline e alerta de saída de rota (1 a 2 semanas)
5. Criar e editar rotas (cerca de 1 semana)

## Arquitetura e serviços abertos

Trocar a imagem `postgres:16-alpine` do docker-compose por uma com PostGIS (mesma versão 16, mesmo volume).

| Peça | Serviço aberto | Licença | Onde roda | Fase |
| --- | --- | --- | --- | --- |
| Mapa na tela | MapLibre GL JS | BSD | Frontend | 1 |
| Mapa base | Protomaps, PMTiles do Brasil gerado do OSM | ODbL / BSD | Arquivo estático no EasyPanel ou bucket | 1 |
| GPS em segundo plano | @capacitor-community/background-geolocation | MIT | App Android/iOS | 1 |
| Desnível | Copernicus GLO-30 (30 m) | Aberto, com crédito | api | 1 |
| Saúde e relógio | Health Connect / HealthKit | Plataforma | App | 2 |
| Arquivos | Leitura de GPX e FIT | MIT | api | 2 |
| Trilhas | Extrato OSM do Brasil (Geofabrik) via osm2pgsql | ODbL | PostGIS, mensal | 3 |
| Roteamento | BRouter | MIT | Contêiner novo | 5 |

Os servidores de tiles do OSM não podem ser usados (política de uso proíbe app com muitos usuários).

## Fases

### Fase 1. Gravar atividade com GPS
- Usuário escolhe caminhada, corrida, trilha ou pedal; vê posição, distância, tempo, ritmo, velocidade e desnível; pausa, marca pontos, tira fotos; vê resumo e trajeto.
- Frontend: aba nova com MapLibre. PWA só grava com a tela ligada; app nativo grava em segundo plano (permissões + notificação fixa).
- api: salvar/listar atividades, distância, desnível, calorias, filtro de pontos ruins. Banco: PostGIS + tabela de atividades.
- Integração: histórico, heatmap, coach e resumo no WhatsApp.
- Pronto quando: 30 min com tela apagada sem buracos, distância a menos de 3% de um relógio de referência.

### Fase 2. Importar de relógio e de arquivos
- Health Connect / Apple Saúde (só leitura) e upload de GPX/FIT, com detecção de duplicadas.
- Fora do escopo: app próprio no relógio (Wear OS, Connect IQ, Apple Watch).
- Pronto quando: corrida do relógio aparece em até 5 min e o mesmo GPX não duplica.

### Fase 3. Descobrir trilhas
- Busca por mapa/cidade, filtros por distância, dificuldade (`sac_scale`), desnível e tipo; perfil de elevação, fotos, relatos, favoritas.
- Importação mensal do OSM Brasil; relatos dos usuários com moderação no admin; usuário pode publicar trajeto como trilha nova (revisada).
- Ponto fraco: cobertura irregular do OSM no Brasil.
- Pronto quando: busca < 1 s numa capital e mostra as trilhas oficiais de um parque nacional de teste.

### Fase 4. Mapa offline e alerta de saída de rota
- Baixar recorte do PMTiles (`@capacitor/filesystem`); vibrar a mais de 50 m da rota.
- Pronto quando: em modo avião a área abre inteira e o alerta dispara em até 30 s.

### Fase 5. Criar e editar rotas
- Tocar pontos no mapa, rota traçada pelo BRouter, salvar/editar/seguir.
- Pronto quando: rota de 10 km a pé em menos de 2 s.

## Infra e custos (aproximados, conferir antes da fase 3)

| Item | Tamanho | Custo | Fase |
| --- | --- | --- | --- |
| PostGIS | — | Zero | 1 |
| PMTiles Brasil | 5–10 GB | Zero no disco, ou poucos US$/mês em bucket sem taxa de saída | 1 |
| OSM Brasil no PostGIS | 2 GB download, < 1 GB no banco | Zero | 3 |
| BRouter | 2–4 GB disco, ~1 GB RAM | Pode exigir plano maior | 5 |
| Apple Developer | — | US$ 99/ano | 1 |
| Google Play | — | US$ 25 uma vez | 1 |

Lojas exigem revisão para localização em segundo plano e Health Connect (Google Play pede vídeo).

## LGPD, licenças e riscos
- Atualizar `privacidade.html` (localização, trajetos, fotos, saúde) e subir `PRIVACY_VERSION`.
- Zona de privacidade: esconder 300 m iniciais/finais de trajetos compartilhados.
- Atividades privadas por padrão; Apagar conta remove trajetos e fotos.
- Dados do HealthKit/Health Connect não podem ir para publicidade nem terceiros (inclusive Gemini) sem consentimento claro.
- Crédito "© OpenStreetMap" no mapa; dados misturados ao OSM e publicados ficam sob ODbL. Crédito Copernicus na tela Sobre.
- Marca e visual próprios, nada do AllTrails.
- Riscos: catálogo fraco no Brasil (fase 3) e bateria do GPS (fase 1).

## Decisões em aberto
- [ ] Nome final do módulo
- [ ] Mapa base: disco do servidor ou bucket
- [ ] Contas Apple Developer e Google Play já existem?
- [ ] Esportes da fase 1
- [ ] Gemini pode ler trajetos e dados de saúde?
