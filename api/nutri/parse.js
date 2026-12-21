/* Levanta — what someone ate, from a WhatsApp text, voice note or photo, to diary items.
 *
 * Two steps, and only the first one is a model:
 *   1. extract(): Gemini turns the message into foods + quantities AS SAID ("duas conchas de
 *      feijão"). No ids, no grams it did not hear, never kcal.
 *   2. resolve(): the server finds each food in the TACO / the user's own foods, turns the
 *      household measure into grams from the POF, and scores its own confidence. When two
 *      candidate foods are close, one more short Gemini call picks between them — from the
 *      list the server gave it, validated here.
 * The confidence that decides "register now" vs "ask first" is computed here, from what was
 * actually resolved, not taken from the model. */
import { generate, geminiConfigured } from '../wa/gemini.js';
import { pickMeasure, slotFromHour, slotFromText, SLOTS, round, measureLabel } from './text.js';

export const AUTO_THRESHOLD = Math.min(1, Math.max(0, +(process.env.NUTRI_CONFIDENCE || 0.8)));

const PROMPT = `Você registra o diário alimentar de uma pessoa a partir de mensagens de WhatsApp em português do Brasil.
Sua única função é transformar o que ela disse em itens de refeição. Você não dá conselho nutricional.

REGRAS
1. Nunca escreva valor nutricional (kcal, proteína…). Só nome do alimento, preparo e quantidade.
2. "alimento" é o nome genérico como numa tabela de composição: "feijão carioca", "arroz branco", "peito de frango", "pão francês", "whey protein". Marca vai em "marca".
3. Preparo importa. Sem preparo dito: frango = grelhado sem pele; arroz = cozido; feijão = cozido; carne = grelhada; ovo = cozido. Se a pessoa disser o preparo, use o dela.
4. Quantidade: se disse gramas, ponha em qtd_g. Se disse medida caseira (concha, colher de sopa, fatia, unidade, copo, scoop, prato), ponha medida e qtd_medida ("duas conchas" = medida "concha", qtd_medida 2; "meia" = 0.5). NUNCA converta medida em gramas. Sem quantidade dita: deixe vazio e diga em "suposicao".
5. Slot: só preencha se a pessoa disse (café, almoço, lanche, jantar, ceia, pré-treino = lanche). Senão deixe vazio.
6. Várias refeições numa mensagem: separe em "refeicoes".
7. Se a mensagem não for sobre algo que a pessoa comeu ou bebeu, devolva tipo "nao_alimentar" e refeicoes vazia.
8. confianca (0 a 1): o quanto você tem certeza de que entendeu alimento e quantidade. Foto de prato: no máximo 0.5.
9. "interpretacao_humana": uma frase curta do que você entendeu.
10. Áudio: preencha "transcricao" com o que foi dito.`;

const SCHEMA = {
  type: 'object',
  properties: {
    tipo: { type: 'string', enum: ['refeicao', 'nao_alimentar'] },
    transcricao: { type: 'string' },
    refeicoes: { type: 'array', items: { type: 'object', properties: {
      slot: { type: 'string', enum: ['', ...SLOTS] },
      itens: { type: 'array', items: { type: 'object', properties: {
        descricao_raw: { type: 'string' }, alimento: { type: 'string' }, marca: { type: 'string' }, preparo: { type: 'string' },
        qtd_g: { type: 'number' }, medida: { type: 'string' }, qtd_medida: { type: 'number' },
        confianca: { type: 'number' }, suposicao: { type: 'string' }
      }, required: ['descricao_raw', 'alimento', 'confianca'] } }
    }, required: ['itens'] } },
    interpretacao_humana: { type: 'string' }
  },
  required: ['tipo', 'refeicoes']
};

/** Step 1. input: { text, audio?: {base64,mimetype}, image?: {base64,mimetype}, correction? } */
export async function extract({ text, audio, image, previous, correction }, gen = generate) {
  const parts = [{ text: PROMPT }];
  if (previous) parts.push({ text: `Mensagem original: ${previous}\nCorreção da pessoa (vale mais que a original): ${correction}` });
  else if (text) parts.push({ text: `Mensagem: ${text}` });
  if (audio) parts.push({ text: 'Mensagem de voz:' }, { inline_data: { mime_type: audio.mimetype.split(';')[0], data: audio.base64 } });
  if (image) parts.push({ text: 'Foto do prato (estime as porções em medidas caseiras ou gramas, com confiança baixa):' }, { inline_data: { mime_type: image.mimetype, data: image.base64 } });
  const out = await gen(parts, SCHEMA);
  return sanitize(out, { image: !!image });
}
export function sanitize(out, { image = false } = {}) {
  const num = (x, lo, hi) => Number.isFinite(+x) && +x > lo && +x <= hi ? +x : null;
  return {
    tipo: out?.tipo === 'refeicao' ? 'refeicao' : 'nao_alimentar',
    transcricao: out?.transcricao ? String(out.transcricao).slice(0, 2000) : null,
    interpretacao_humana: String(out?.interpretacao_humana || '').slice(0, 500),
    refeicoes: (out?.refeicoes || []).slice(0, 6).map(r => ({
      slot: SLOTS.includes(r.slot) ? r.slot : null,
      itens: (r.itens || []).slice(0, 20).map(i => ({
        descricao_raw: String(i.descricao_raw || i.alimento || '').slice(0, 300), alimento: String(i.alimento || '').slice(0, 120),
        marca: i.marca ? String(i.marca).slice(0, 80) : null, preparo: i.preparo ? String(i.preparo).slice(0, 40) : null,
        qtd_g: num(i.qtd_g, 0, 5000), medida: i.medida ? String(i.medida).slice(0, 40) : null, qtd_medida: num(i.qtd_medida, 0, 50),
        confianca: Math.min(image ? 0.5 : 1, Math.max(0, +i.confianca || 0)), suposicao: i.suposicao ? String(i.suposicao).slice(0, 200) : null
      })).filter(i => i.alimento)
    })).filter(r => r.itens.length)
  };
}

const CHOOSE_SCHEMA = { type: 'object', properties: { escolhas: { type: 'array', items: { type: 'object', properties: { item: { type: 'integer' }, opcao: { type: 'integer' } }, required: ['item', 'opcao'] } } }, required: ['escolhas'] };
async function choose(ambiguous, gen) {
  const text = 'Para cada item, escolha a opção da tabela de alimentos que melhor corresponde ao que a pessoa disse. Responda o número da opção; -1 se nenhuma serve.\n\n' +
    ambiguous.map((a, i) => `Item ${i}: "${a.item.descricao_raw}" (alimento: ${a.item.alimento}${a.item.preparo ? ', preparo: ' + a.item.preparo : ''})\n` +
      a.cands.map((c, j) => `  ${j}: ${c.nome}`).join('\n')).join('\n\n');
  const out = await gen([{ text }], CHOOSE_SCHEMA);
  const pick = new Map();
  for (const e of out?.escolhas || []) if (Number.isInteger(e.item) && Number.isInteger(e.opcao)) pick.set(e.item, e.opcao);
  return pick;
}

/** Step 2. parsed (from extract) → meals ready for registrar_refeicao + what to tell the person.
 * ctx: { tools, uid, hour, image, lastPortion(foodRef) → grams|null, gen } */
export async function resolve(parsed, { tools, uid, hour, text = '', image = false, lastPortion = async () => null, gen = geminiConfigured() ? generate : null }) {
  const meals = [];
  const pending = [];   // [{ item, cands }] whose best candidates are too close to call
  for (const r of parsed.refeicoes) {
    const slot = r.slot || slotFromText(text) || slotFromHour(hour);
    const meal = { slot, itens: [] };
    for (const it of r.itens) {
      const termo = [it.alimento, it.marca].filter(Boolean).join(' ');
      const cands = await tools.buscar_alimento(uid, { termo, preparo: it.preparo });
      const out = { ...it, cands };
      if (cands.length > 1 && cands[0].score - cands[1].score < 2) pending.push({ item: out, cands: cands.slice(0, 5) });
      meal.itens.push(out);
    }
    meals.push(meal);
  }
  if (pending.length && gen) {
    try {
      const pick = await choose(pending, gen);
      pending.forEach((p, i) => { const k = pick.get(i); if (k === -1) p.item.none = true; else if (k >= 0 && k < p.cands.length) { p.item.chosen = p.cands[k]; p.item.byModel = true; } });
    } catch (e) { console.error('[nutri] choose', e.message); }
  }
  for (const m of meals) for (const it of m.itens) await finish(it, { image, lastPortion });
  const items = meals.flatMap(m => m.itens);
  const confianca = items.length ? Math.min(...items.map(i => i.confianca)) : 0;
  return { meals, confianca, auto: items.length > 0 && confianca >= AUTO_THRESHOLD && items.every(i => i.ready) };
}

async function finish(it, { image, lastPortion }) {
  const food = it.none ? null : it.chosen || it.cands[0] || null;
  delete it.cands;
  if (!food) { Object.assign(it, { food: null, ready: false, precisa_cadastro: true, confianca: 0 }); return; }
  const ref = food.tipo === 'custom' ? { food_custom_id: food.food_custom_id } : { taco_food_id: food.taco_food_id };
  const matchConf = it.byModel ? 0.85 : food.score >= 10 ? 1 : food.score >= 8 ? 0.85 : 0.7;
  let g = null, medida = null, qtd = null, qtyConf;
  if (it.qtd_g) { g = it.qtd_g; qtyConf = 1; }
  else if (it.medida) {
    const m = pickMeasure(it.medida, food.medidas || []);
    if (m) { qtd = it.qtd_medida || 1; g = round(m.gramas * qtd, 1); medida = m.medida; qtyConf = 0.9; }
    else qtyConf = 0;                                  // measure not in the POF list for this food: ask
  } else {
    const usual = await lastPortion(ref);
    if (usual) { g = usual; qtyConf = 0.75; it.suposicao = it.suposicao || `porção de costume (${usual} g)`; }
    else {
      const p = (food.medidas || []).find(x => x.medida === 'PORCAO') || (food.medidas || []).find(x => x.medida === 'UNIDADE');
      if (p) { g = p.gramas; medida = p.medida; qtd = 1; qtyConf = 0.6; it.suposicao = it.suposicao || `1 ${p.medida.toLowerCase()} (${p.gramas} g, POF)`; }
      else qtyConf = 0;
    }
  }
  const per = g ? { kcal: food.kcal_100 == null ? null : Math.round(food.kcal_100 * g / 100) } : {};
  Object.assign(it, {
    food: { ...ref, nome: food.nome }, qtd_g: g, medida_usada: medida, qtd_medida: qtd, kcal_estimado: per.kcal ?? null,
    confianca: round(Math.min(it.confianca || 0, matchConf, qtyConf, image ? 0.5 : 1), 2), ready: !!g
  });
}

/* ---------- WhatsApp wording ---------- */
const fmt = n => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
const LABEL = { cafe: 'Café da manhã', almoco: 'Almoço', lanche: 'Lanche', jantar: 'Jantar', ceia: 'Ceia' };
const measureText = it => it.medida_usada ? `${measureLabel(it.medida_usada, it.qtd_medida)} (${fmt(it.qtd_g)} g)` : `${fmt(it.qtd_g)} g`;

export function draftText(res) {
  const lines = ['Entendi assim:'];
  const missing = [];
  for (const m of res.meals) {
    lines.push('', `*${LABEL[m.slot]}*`);
    for (const it of m.itens) {
      if (it.precisa_cadastro) { lines.push(`• ${it.alimento}: _não achei na tabela_`); missing.push(it.alimento); continue; }
      if (!it.ready) { lines.push(`• ${it.food.nome}: _quanto? (g ou medida caseira)_`); continue; }
      lines.push(`• ${measureText(it)} de ${it.food.nome}` + (it.kcal_estimado != null ? ` (~${fmt(it.kcal_estimado)} kcal)` : '') + (it.suposicao ? `\n  _${it.suposicao}_` : ''));
    }
  }
  const canSave = res.meals.some(m => m.itens.some(i => i.ready));
  lines.push('', canSave ? 'Responda *OK* para registrar, ou me corrija (ex.: _era meia concha_).' : 'Me diga a quantidade ou corrija o alimento.');
  if (missing.length) lines.push(`Para cadastrar ${missing[0]}: *ALIMENTO ${missing[0]}; porção 30 g; 120 kcal; P 24; C 3; G 1* (valores do rótulo).`);
  return lines.join('\n');
}

/** After saving: "Almoço registrado — 712 kcal / P 58g · C 64g · G 22g / Falta hoje: 48g de proteína". */
export function savedText(saved, day) {
  const out = [];
  for (const s of saved) out.push(`${LABEL[s.slot]} registrado — ${fmt(s.totais.kcal)} kcal`, `P ${fmt(s.totais.prot_g)}g · C ${fmt(s.totais.carb_g)}g · G ${fmt(s.totais.gord_g)}g`);
  if (day?.meta?.prot_g != null) {
    const falta = Math.round(day.meta.prot_g - (day.prot_g || 0));
    out.push(falta > 0 ? `Falta hoje: ${falta}g de proteína` : 'Proteína do dia batida ✅');
  } else if (day) out.push(`Hoje até agora: ${fmt(day.kcal)} kcal · P ${fmt(day.prot_g)}g`);
  if (day?.meta?.kcal != null) out.push(`Calorias: ${fmt(day.kcal)} de ${fmt(day.meta.kcal)}`);
  return out.join('\n');
}

export function dayText(day) {
  if (!day.meals.length) return 'Nada registrado hoje ainda. Me conte o que comeu, por texto, áudio ou foto. 🍽️';
  const lines = [`*Hoje* — ${fmt(day.kcal)} kcal` + (day.meta?.kcal ? ` de ${fmt(day.meta.kcal)}` : ''), `P ${fmt(day.prot_g)}g · C ${fmt(day.carb_g)}g · G ${fmt(day.gord_g)}g` + (day.meta?.prot_g ? ` (meta P ${fmt(day.meta.prot_g)}g)` : '')];
  for (const m of day.meals) lines.push('', `*${LABEL[m.slot]}*`, ...m.itens.map(i => `• ${i.medida ? measureLabel(i.medida, i.qtd_medida) : `${fmt(i.qtd_g)} g`} ${i.nome} — ${fmt(i.kcal)} kcal`));
  lines.push('', '_Fonte: TACO (NEPA/UNICAMP) e medidas caseiras POF 2008-09 (IBGE)._');
  return lines.join('\n');
}

const lower = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/* "ALIMENTO whey; porção 30 g; 120 kcal; P 24; C 3; G 1" — label values per portion (or per 100 g without "porção"). */
export function parseCustomFood(text) {
  const body = String(text).replace(/^\s*alimento\s*/i, '');
  const parts = body.split(/[;\n]/).map(s => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const nome = parts.shift();
  let porcao = null, kcal = null; const mac = {};
  for (const raw of parts) {
    const p = lower(raw.replace(/(\d),(\d)/g, '$1.$2'));
    const n1 = re => { const m = p.match(re); return m ? +m[1] : null; };
    if (/porcao|scoop|dose/.test(p)) { porcao = n1(/(\d+(?:\.\d+)?)/); continue; }
    if (/kcal|caloria/.test(p)) { kcal = n1(/(\d+(?:\.\d+)?)/); continue; }
    // "P 24", "C 3 G 1.5", "prot 24": a letter label, not the "g" unit after a number
    for (const m of p.matchAll(/(?:^|\s)(prot\w*|carb\w*|gord\w*|p|c|g)\s*(\d+(?:\.\d+)?)/g)) mac[m[1][0]] = +m[2];
  }
  if (!nome || kcal == null) return null;
  return { nome: nome.slice(0, 80), porcao_g: porcao, por: porcao ? 'porcao' : '100g', kcal, prot_g: mac.p ?? 0, carb_g: mac.c ?? 0, gord_g: mac.g ?? 0, fonte: 'rotulo' };
}

/* "META 2200 P 160 C 220 G 70" or "META P 160". */
export function parseTarget(text) {
  const n = lower(String(text).replace(/(\d)\.(\d{3})\b/g, '$1$2')).replace(/^meta\s*/, '');
  const g = re => { const m = n.match(re); return m ? +m[1] : null; };
  const kcal = g(/^(\d{3,4})\b/) ?? g(/(\d{3,4})\s*kcal/) ?? g(/kcal\s*(\d{3,4})/);
  const prot_g = g(/\bp(?:rot\w*)?\s*(\d{2,3})/), carb_g = g(/\bc(?:arb\w*)?\s*(\d{2,3})/), gord_g = g(/\bg(?:ord\w*)?\s*(\d{2,3})/);
  if (kcal == null && prot_g == null && carb_g == null && gord_g == null) return null;
  return { kcal, prot_g, carb_g, gord_g };
}
