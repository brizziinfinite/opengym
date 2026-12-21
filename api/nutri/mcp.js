/* Levanta — the nutrition tools as an MCP server, so an LLM (Claude Desktop, Claude Code, any MCP
 * client) can act as the person's coach with real data: diet and training in the same place.
 *
 * Same tool implementations as the WhatsApp intake (nutri/tools.js); this file only wraps them.
 * Transports:
 *   • HTTP  POST <ORIGIN>/api/nutri/mcp   Authorization: Bearer <NUTRI_MCP_TOKEN>
 *           acts as the user NUTRI_MCP_USER (phone number or user id). Stateless.
 *   • stdio node nutri/mcp-stdio.mjs      (same env), for a client on the server itself.
 * One token = one user. There is no way to name another user from a tool call. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { SLOTS } from './text.js';

export const COACH_PROMPT = `Você é o técnico de treino e alimentação desta pessoa. Use as tools do Levanta antes de opinar:
comece por consultar_semana (data_ref = hoje) e, se precisar, consultar_dia e consultar_treino.
Cruze o volume de treino por grupo muscular com a proteína média, as calorias contra a meta e a variação de peso.
Responda sempre neste formato, curto, em português do Brasil e sem tabela comparativa:
1. O que fazer (uma ou duas ações concretas para amanhã/esta semana)
2. Por quê (os números da semana que levam a isso)
3. Recomendação (o ajuste de meta ou de treino, se houver)
Nunca invente valor nutricional: para registrar comida use buscar_alimento/medidas_de e registrar_refeicao, que calculam os macros no servidor.
Dias sem registro não são falha: não cobre, só aponte se faltar dado para concluir.`;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('AAAA-MM-DD');
const item = z.object({
  taco_food_id: z.number().int().optional().describe('id retornado por buscar_alimento (tipo taco)'),
  food_custom_id: z.number().int().optional().describe('id retornado por buscar_alimento (tipo custom)'),
  descricao_raw: z.string().optional().describe('o que a pessoa disse, ex.: "duas conchas de feijão"'),
  qtd_g: z.number().positive().optional().describe('gramas, quando ditas'),
  medida_usada: z.string().optional().describe('medida caseira exatamente como em medidas_de, ex.: CONCHA'),
  qtd_medida: z.number().positive().optional().describe('quantas medidas, ex.: 2'),
  confianca: z.number().min(0).max(1).optional()
});

export function buildMcpServer(tools, uid, { today = () => new Date().toISOString().slice(0, 10) } = {}) {
  const server = new McpServer({ name: 'levanta-nutri', version: '1.0.0' }, { instructions: COACH_PROMPT });
  const reg = (name, description, shape, fn, { write = false } = {}) => server.registerTool(name, {
    description, inputSchema: shape, annotations: { readOnlyHint: !write, destructiveHint: false }
  }, async args => {
    try { const out = await fn(args || {}); return { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] }; }
    catch (e) { return { isError: true, content: [{ type: 'text', text: String(e.message || e) }] }; }
  });

  reg('buscar_alimento', 'Busca na TACO e nos alimentos próprios da pessoa. Top 5, cada um com suas medidas caseiras (POF) em gramas.',
    { termo: z.string().min(2), preparo: z.string().optional().describe('cru | cozido | grelhado | frito | assado | refogado') },
    a => tools.buscar_alimento(uid, a));
  reg('medidas_de', 'Medidas caseiras → gramas de um alimento (POF 2008-09).',
    { taco_food_id: z.number().int().optional(), food_custom_id: z.number().int().optional() }, a => tools.medidas_de(uid, a));
  reg('registrar_refeicao', 'Registra uma refeição. Envie só alimento (id) e quantidade (qtd_g ou medida_usada+qtd_medida): kcal e macros são calculados no servidor.',
    { data: date.optional(), slot: z.enum(SLOTS), itens: z.array(item).min(1) },
    a => tools.registrar_refeicao(uid, { ...a, data: a.data || today(), origem: 'mcp' }), { write: true });
  reg('corrigir_item', 'Corrige um item já registrado (alimento e/ou quantidade). Macros recalculados no servidor.',
    { meal_item_id: z.number().int(), taco_food_id: z.number().int().optional(), food_custom_id: z.number().int().optional(), qtd_g: z.number().positive().optional(), medida_usada: z.string().optional(), qtd_medida: z.number().positive().optional() },
    a => tools.corrigir_item(uid, a), { write: true });
  reg('consultar_dia', 'Totais do dia (kcal, macros), meta vigente e as refeições item a item.', { data: date.optional() }, a => tools.consultar_dia(uid, { data: a.data || today() }));
  reg('consultar_semana', 'Semana (seg–dom) que contém data_ref: média de kcal/proteína, dias registrados, volume de treino por grupo muscular e variação de peso.',
    { data_ref: date.optional() }, a => tools.consultar_semana(uid, { data_ref: a.data_ref || today() }));
  reg('registrar_peso', 'Registra o peso do dia (mesma lista do app e do comando PESO no WhatsApp).', { data: date.optional(), peso_kg: z.number() },
    a => tools.registrar_peso(uid, { data: a.data || today(), peso_kg: a.peso_kg }), { write: true });
  reg('consultar_treino', 'Séries registradas entre duas datas: exercício, grupo, séries, reps, carga máxima e volume.', { de: date, ate: date }, a => tools.consultar_treino(uid, a));
  reg('definir_meta', 'Define a meta diária a partir de uma data (kcal e gramas de macros).',
    { vigente_de: date.optional(), kcal: z.number().optional(), prot_g: z.number().optional(), carb_g: z.number().optional(), gord_g: z.number().optional(), metodo: z.enum(['manual', 'mifflin', 'tdee_adaptativo']).optional() },
    a => tools.definir_meta(uid, { ...a, vigente_de: a.vigente_de || today() }), { write: true });
  reg('cadastrar_alimento', 'Cadastra industrializado/suplemento a partir do rótulo. por="porcao" com porcao_g, ou valores por 100 g.',
    { nome: z.string(), marca: z.string().optional(), barcode: z.string().optional(), porcao_g: z.number().positive().optional(), por: z.enum(['100g', 'porcao']).optional(), kcal: z.number(), prot_g: z.number().optional(), carb_g: z.number().optional(), gord_g: z.number().optional() },
    async a => { const r = await tools.cadastrar_alimento(uid, { ...a, fonte: 'rotulo' }); tools.reset(); return r; }, { write: true });

  server.registerPrompt('tecnico', { description: 'Análise da semana como técnico: o que fazer, por quê, recomendação.' },
    () => ({ messages: [{ role: 'user', content: { type: 'text', text: COACH_PROMPT + '\n\nHoje é ' + today() + '. Analise minha semana.' } }] }));
  return server;
}
