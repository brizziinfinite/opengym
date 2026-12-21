/* Levanta — the nutrition tools. One implementation, three callers: the WhatsApp intake
 * (nutri/intake.js), the MCP server (nutri/mcp.js) and the web app's read routes.
 *
 * The rule that keeps numbers honest: callers name a food (by id) and a quantity (grams, or a
 * household measure that resolves to grams from the POF). Kcal and macros are ALWAYS computed
 * here from the TACO or the user's own food. Nothing a model writes ever becomes a kcal value.
 *
 * Every tool takes the user id first; nothing reads across users. */
import { tokens, norm, prepOf, pickMeasure, SLOTS, round } from './text.js';
import { EX } from '../wa/plan.js';

// What the plan says to assume when the person does not say more (rule 3).
const DEFAULT_FOOD = {
  arroz: 'arroz tipo 1 cozido', feijao: 'feijao carioca cozido', frango: 'frango peito sem pele grelhado',
  'peito frango': 'frango peito sem pele grelhado', ovo: 'ovo galinha inteiro cozido', pao: 'pao trigo frances',
  'pao frances': 'pao trigo frances', leite: 'leite vaca integral', patinho: 'carne bovina patinho sem gordura grelhado',
  'carne moida': 'carne bovina acem moido cozido', banana: 'banana prata crua', macarrao: 'macarrao trigo cru', aveia: 'aveia flocos crua',
  batata: 'batata inglesa cozida', 'batata doce': 'batata doce cozida', tapioca: 'tapioca com manteiga', cafe: 'cafe infusao 10%',
  azeite: 'azeite oliva extra virgem', queijo: 'queijo mozarela', iogurte: 'iogurte natural', mandioca: 'mandioca cozida', alface: 'alface crespa crua',
  tomate: 'tomate com semente cru', maca: 'maca fuji com casca crua', mamao: 'mamao papaia cru', laranja: 'laranja pera crua'
};
// TACO preparation → POF preparation label in pof_measures.
const POF_PREP = { cozido: 'CROZIDO(A)', frito: 'FRITO(A)', grelhado: 'GRELHADO(A)/BRASA/CHURRASCO', assado: 'ASSADO(A)', cru: 'CRU(A)', refogado: 'REFOGADO(A)' };
const RAW_OK = /frutas|verduras|leite|bebidas|oleaginosas/i;   // categories where "cru"/as-is is what people eat

export function makeTools({ query, tx, readState, writeState }) {
  // tx(fn): runs fn(clientQuery) inside begin/commit on ONE connection (a pool spreads queries
  // over several, so begin/commit through query() would not be a transaction).
  /* ---------- food base cache (597 rows + their measures: tiny, kept in memory) ---------- */
  let cache = null;
  async function base() {
    if (cache) return cache;
    const [f, m] = await Promise.all([
      query('select id,nome,nome_norm,base,qualif,categoria,preparo,kcal_100,prot_100,carb_100,gord_100,fibra_100,sodio_100 from taco_foods'),
      query(`select x.taco_food_id, p.pof_food_id, p.preparo, p.medida, p.descricao, p.gramas from taco_pof_map x join pof_measures p on p.pof_food_id = x.pof_food_id`)
    ]);
    const foods = f.rows.map(r => ({ ...r, toks: tokens(r.nome), ...nums(r) }));
    const measures = new Map();
    for (const r of m.rows) { const a = measures.get(r.taco_food_id) || []; a.push({ ...r, gramas: +r.gramas }); measures.set(r.taco_food_id, a); }
    cache = { foods, byId: new Map(foods.map(x => [x.id, x])), measures };
    return cache;
  }
  const reset = () => { cache = null; };
  const nums = r => Object.fromEntries(['kcal_100', 'prot_100', 'carb_100', 'gord_100', 'fibra_100', 'sodio_100'].map(k => [k, r[k] == null ? null : +r[k]]));

  function measuresOf(c, food) {
    const all = c.measures.get(food.id) || [];
    const want = POF_PREP[food.preparo] || null;
    const best = new Map();
    for (const m of all) {
      if (['GRAMA', 'QUILO'].includes(m.medida)) continue;
      const rank = m.preparo === want ? 0 : m.preparo === 'NAO SE APLICA' ? 1 : 2;
      const cur = best.get(m.medida);
      if (!cur || rank < cur.rank) best.set(m.medida, { medida: m.medida, gramas: m.gramas, descricao: m.descricao, rank });
    }
    return [...best.values()].sort((a, b) => a.rank - b.rank || a.medida.localeCompare(b.medida)).map(({ rank, ...m }) => m);
  }
  const customMeasures = c => c.porcao_g ? [{ medida: 'PORCAO', gramas: +c.porcao_g, descricao: `1 porção (${+c.porcao_g} g)` }, { medida: 'UNIDADE', gramas: +c.porcao_g, descricao: `1 unidade/scoop (${+c.porcao_g} g)` }] : [];

  function score(qt, toks, prepWanted, prep, cat) {
    if (!qt.length) return 0;
    const hit = qt.filter(w => toks.includes(w)).length;
    if (!hit) return 0;
    let s = hit / qt.length * 10 - (toks.length - hit) * 0.3;
    if (toks[0] === qt[0]) s += 1;                                     // "arroz…" before "creme de arroz"
    if (prepWanted) s += prep === prepWanted ? 3 : prep ? -2 : 0;
    else if (prep === 'cru' && !RAW_OK.test(cat || '')) s -= 1.5;      // nobody eats raw rice: prefer the cooked row
    return s;
  }

  /** buscar_alimento — top matches, the user's own foods first on a tie, each with its measures. */
  async function buscar_alimento(uid, { termo, preparo } = {}) {
    const c = await base();
    let q = norm(termo);
    const prepWanted = preparo ? prepOf(preparo) || norm(preparo) : prepOf(q);
    const bare = tokens(q).filter(w => !['cozido', 'cozida', 'frito', 'frita', 'grelhado', 'grelhada', 'assado', 'assada', 'cru', 'crua', 'refogado'].map(x => x.replace(/s$/, '')).includes(w)).join(' ');
    if (DEFAULT_FOOD[bare] && !prepWanted) q = DEFAULT_FOOD[bare];
    else if (DEFAULT_FOOD[bare]) q = DEFAULT_FOOD[bare].replace(/\b(cozid[oa]|grelhad[oa]|crua?|frit[oa]|assad[oa])\b/, '') + ' ' + prepWanted;
    const qt = tokens(q);
    const own = (await query('select * from foods_custom where user_id=$1', [uid])).rows;
    const rows = [
      ...own.map(f => ({ s: score(qt, tokens(f.nome + ' ' + (f.marca || '')), null, null, '') + 0.5, food: { tipo: 'custom', food_custom_id: +f.id, nome: f.nome + (f.marca ? ` (${f.marca})` : ''), preparo: null, ...nums(f), medidas: customMeasures(f) } })),
      ...c.foods.map(f => ({ s: score(qt, f.toks, prepWanted, f.preparo, f.categoria), food: f }))
    ].filter(r => r.s > 3).sort((a, b) => b.s - a.s).slice(0, 5);
    return rows.map(({ s, food }) => food.tipo === 'custom' ? { ...food, score: round(s) } : {
      tipo: 'taco', taco_food_id: food.id, nome: food.nome, preparo: food.preparo, categoria: food.categoria,
      kcal_100: food.kcal_100, prot_100: food.prot_100, carb_100: food.carb_100, gord_100: food.gord_100, score: round(s), medidas: measuresOf(c, food)
    });
  }

  /** medidas_de — household measure → grams for one TACO food. */
  async function medidas_de(uid, { taco_food_id, food_custom_id } = {}) {
    if (food_custom_id) { const r = (await query('select * from foods_custom where id=$1 and user_id=$2', [food_custom_id, uid])).rows[0]; return r ? customMeasures(r) : []; }
    const c = await base(); const f = c.byId.get(+taco_food_id);
    return f ? measuresOf(c, f) : [];
  }

  async function foodFor(uid, it) {
    if (it.taco_food_id) {
      const c = await base(); const f = c.byId.get(+it.taco_food_id);
      if (!f) throw new Error(`alimento TACO ${it.taco_food_id} não existe`);
      return { ref: { taco_food_id: f.id }, nome: f.nome, fonte: 'taco-4ed', per100: f, measures: measuresOf(c, f) };
    }
    if (it.food_custom_id) {
      const r = (await query('select * from foods_custom where id=$1 and user_id=$2', [it.food_custom_id, uid])).rows[0];
      if (!r) throw new Error(`alimento próprio ${it.food_custom_id} não existe`);
      return { ref: { food_custom_id: +r.id }, nome: r.nome, fonte: r.fonte || 'manual', per100: nums(r), measures: customMeasures(r) };
    }
    throw new Error('item sem taco_food_id nem food_custom_id');
  }
  // Grams: declared grams win; otherwise a household measure from the list (never a guess).
  function gramsOf(it, food) {
    if (+it.qtd_g > 0) return { g: +it.qtd_g, medida: it.medida_usada || null, qtd: it.qtd_medida ?? null };
    if (it.medida_usada) {
      const m = food.measures.find(x => x.medida === String(it.medida_usada).toUpperCase()) || pickMeasure(it.medida_usada, food.measures);
      if (!m) throw new Error(`sem medida "${it.medida_usada}" para ${food.nome}`);
      const qtd = +it.qtd_medida > 0 ? +it.qtd_medida : 1;
      return { g: round(m.gramas * qtd, 1), medida: m.medida, qtd };
    }
    throw new Error(`sem quantidade para ${food.nome}`);
  }
  const snap = (food, g) => {
    const p = food.per100, k = g / 100, v = x => x == null ? null : round(x * k, 1);
    return { nome: food.nome, fonte: food.fonte, g, kcal: v(p.kcal_100), prot: v(p.prot_100), carb: v(p.carb_100), gord: v(p.gord_100), fibra: v(p.fibra_100),
      por_100: { kcal: p.kcal_100, prot: p.prot_100, carb: p.carb_100, gord: p.gord_100, fibra: p.fibra_100 } };
  };
  const sum = items => {
    const t = { kcal: 0, prot: 0, carb: 0, gord: 0 };
    for (const s of items) for (const k of Object.keys(t)) t[k] += +s[k] || 0;
    return { kcal: Math.round(t.kcal), prot_g: round(t.prot), carb_g: round(t.carb), gord_g: round(t.gord) };
  };

  /** registrar_refeicao — validates every item, computes macros, writes in one transaction. */
  async function registrar_refeicao(uid, { data, slot, itens, origem = 'mcp' } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data))) throw new Error('data deve ser AAAA-MM-DD');
    if (!SLOTS.includes(slot)) throw new Error('slot deve ser um de ' + SLOTS.join(', '));
    if (!Array.isArray(itens) || !itens.length) throw new Error('itens vazio');
    const rows = [];
    for (const it of itens) {
      const food = await foodFor(uid, it);
      const q = gramsOf(it, food);
      if (!(q.g > 0 && q.g <= 5000)) throw new Error(`quantidade fora do razoável para ${food.nome}: ${q.g} g`);
      rows.push({ ...food.ref, descricao_raw: String(it.descricao_raw || food.nome).slice(0, 300), medida_usada: q.medida, qtd_medida: q.qtd, qtd_g: q.g,
        confianca: Math.max(0, Math.min(1, it.confianca ?? 1)), snapshot: snap(food, q.g) });
    }
    const meal_id = await tx(async q => {
      const meal = (await q('insert into meals (user_id,data,slot,origem) values ($1,$2,$3,$4) returning id', [uid, data, slot, origem])).rows[0];
      for (const r of rows) await q(`insert into meal_items (meal_id,taco_food_id,food_custom_id,descricao_raw,medida_usada,qtd_medida,qtd_g,confianca,snapshot) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [meal.id, r.taco_food_id || null, r.food_custom_id || null, r.descricao_raw, r.medida_usada, r.qtd_medida, r.qtd_g, r.confianca, JSON.stringify(r.snapshot)]);
      return +meal.id;
    });
    return { meal_id, data, slot, itens: rows.map(r => r.snapshot), totais: sum(rows.map(r => r.snapshot)) };
  }

  async function ownItem(uid, id) {
    return (await query('select i.*, m.user_id from meal_items i join meals m on m.id=i.meal_id where i.id=$1 and m.user_id=$2', [id, uid])).rows[0];
  }
  /** corrigir_item — change food and/or quantity; macros recomputed here. */
  async function corrigir_item(uid, { meal_item_id, ...campos } = {}) {
    const cur = await ownItem(uid, meal_item_id);
    if (!cur) throw new Error('item não encontrado');
    const it = {
      taco_food_id: campos.food_custom_id ? null : campos.taco_food_id ?? cur.taco_food_id,
      food_custom_id: campos.taco_food_id ? null : campos.food_custom_id ?? cur.food_custom_id,
      qtd_g: campos.qtd_g ?? (campos.medida_usada ? null : cur.qtd_g), medida_usada: campos.medida_usada ?? cur.medida_usada,
      qtd_medida: campos.qtd_medida ?? cur.qtd_medida
    };
    const food = await foodFor(uid, it);
    const q = gramsOf(it, food);
    const s = snap(food, q.g);
    await query('update meal_items set taco_food_id=$2, food_custom_id=$3, medida_usada=$4, qtd_medida=$5, qtd_g=$6, confianca=1, snapshot=$7, descricao_raw=coalesce($8,descricao_raw) where id=$1',
      [meal_item_id, food.ref.taco_food_id || null, food.ref.food_custom_id || null, q.medida, q.qtd, q.g, JSON.stringify(s), campos.descricao_raw || null]);
    return { meal_item_id: +meal_item_id, ...s };
  }

  async function apagar_refeicao(uid, { meal_id } = {}) {
    const r = await query('delete from meals where id=$1 and user_id=$2 returning id', [meal_id, uid]);
    return { apagado: r.rowCount > 0 };
  }

  /** consultar_dia — v_dia plus the meals of the day, item by item. */
  async function consultar_dia(uid, { data } = {}) {
    const [d, items] = await Promise.all([
      query('select * from v_dia where user_id=$1 and data=$2', [uid, data]),
      query(`select m.id meal_id, m.slot, m.origem, i.id item_id, i.descricao_raw, i.qtd_g, i.medida_usada, i.qtd_medida, i.snapshot from meals m join meal_items i on i.meal_id=m.id
             where m.user_id=$1 and m.data=$2 order by m.created_at, i.id`, [uid, data])
    ]);
    const meta = d.rows[0] ? null : (await query('select kcal meta_kcal, prot_g meta_prot_g, carb_g meta_carb_g, gord_g meta_gord_g from targets where user_id=$1 and vigente_de<=$2 order by vigente_de desc limit 1', [uid, data])).rows[0];
    const meals = [];
    for (const r of items.rows) {
      let m = meals.find(x => x.meal_id === +r.meal_id);
      if (!m) meals.push(m = { meal_id: +r.meal_id, slot: r.slot, origem: r.origem, itens: [] });
      m.itens.push({ item_id: +r.item_id, descricao: r.descricao_raw, qtd_g: +r.qtd_g, medida: r.medida_usada, qtd_medida: r.qtd_medida == null ? null : +r.qtd_medida, ...r.snapshot });
    }
    const row = d.rows[0] || { refeicoes: 0, kcal: 0, prot_g: 0, carb_g: 0, gord_g: 0, ...(meta || {}) };
    const n = x => x == null ? null : +x;
    return { data, refeicoes: +row.refeicoes, kcal: n(row.kcal), prot_g: n(row.prot_g), carb_g: n(row.carb_g), gord_g: n(row.gord_g), fibra_g: n(row.fibra_g) ?? 0,
      meta: row.meta_kcal != null || row.meta_prot_g != null ? { kcal: n(row.meta_kcal), prot_g: n(row.meta_prot_g), carb_g: n(row.meta_carb_g), gord_g: n(row.meta_gord_g) } : null, meals };
  }

  /* ---------- training and weight: read from the user's state file (the one source) ---------- */
  const exInfo = (S, id) => {
    const c = (S.customEx || []).find(x => x.id === id);
    const e = EX[id];
    return { nome: c?.name || e?.pt || e?.en || id, grupo: c?.tg || c?.bp || e?.tg || e?.bp || null };
  };
  /** consultar_treino — sets between two dates (inclusive). */
  async function consultar_treino(uid, { de, ate } = {}) {
    const S = readState(uid) || {};
    const out = [];
    for (const w of S.workouts || []) {
      if ((de && w.d < de) || (ate && w.d > ate)) continue;
      for (const e of w.entries || []) {
        const { nome, grupo } = exInfo(S, e.id);
        const sets = (e.sets || []).filter(s => s.done !== false);
        const series = sets.length, reps = sets.reduce((a, s) => a + (+s.r || 0), 0), vol = sets.reduce((a, s) => a + (+s.r || 0) * (+s.w || 0), 0);
        out.push({ data: w.d, treino: w.name || null, exercicio: nome, grupo, series, reps, carga_max_kg: Math.max(0, ...sets.map(s => +s.w || 0)), volume_kg: Math.round(vol), cardio_min: w.cardio ? sets.reduce((a, s) => a + (+s.min || 0), 0) : undefined });
      }
    }
    return out.sort((a, b) => a.data < b.data ? -1 : 1);
  }
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const monday = iso => { const d = new Date(iso + 'T12:00:00Z'); return addDays(iso, -((d.getUTCDay() + 6) % 7)); };

  /** consultar_semana — food (v_dia per day) + training volume per muscle group + weight change. */
  async function consultar_semana(uid, { data_ref } = {}) {
    const de = monday(data_ref), ate = addDays(de, 6);
    const dias = (await query('select data, kcal, prot_g, carb_g, gord_g, meta_kcal, meta_prot_g from v_dia where user_id=$1 and data between $2 and $3 order by data', [uid, de, ate])).rows
      .map(r => ({ data: r.data instanceof Date ? r.data.toISOString().slice(0, 10) : String(r.data).slice(0, 10), kcal: +r.kcal, prot_g: +r.prot_g, carb_g: +r.carb_g, gord_g: +r.gord_g, meta_kcal: r.meta_kcal == null ? null : +r.meta_kcal, meta_prot_g: r.meta_prot_g == null ? null : +r.meta_prot_g }));
    const avg = k => dias.length ? round(dias.reduce((a, d) => a + d[k], 0) / dias.length, 0) : null;
    const sets = await consultar_treino(uid, { de, ate });
    const grupos = {};
    for (const s of sets) { if (s.cardio_min != null) continue; const g = s.grupo || 'outro'; const x = grupos[g] || (grupos[g] = { series: 0, volume_kg: 0 }); x.series += s.series; x.volume_kg += s.volume_kg; }
    const S = readState(uid) || {};
    const bw = (S.bodyweight || []).filter(b => b.d <= ate).sort((a, b) => a.d < b.d ? -1 : 1);
    const before = bw.filter(b => b.d < de).slice(-1)[0], inWeek = bw.filter(b => b.d >= de);
    const last = inWeek.slice(-1)[0];
    return {
      semana: { de, ate }, comida: { dias_registrados: dias.length, media_kcal: avg('kcal'), media_prot_g: avg('prot_g'), meta_kcal: dias.find(d => d.meta_kcal != null)?.meta_kcal ?? null, meta_prot_g: dias.find(d => d.meta_prot_g != null)?.meta_prot_g ?? null, dias },
      treino: { sessoes: new Set(sets.filter(s => s.cardio_min == null).map(s => s.data)).size, cardio_min: sets.reduce((a, s) => a + (s.cardio_min || 0), 0), por_grupo: grupos },
      peso: { ultimo_kg: last?.w ?? before?.w ?? null, variacao_kg: last && before ? round(last.w - before.w, 1) : null }
    };
  }

  /** registrar_peso — same list the WhatsApp "PESO" command and the app's Stats use. */
  async function registrar_peso(uid, { data, peso_kg } = {}) {
    const w = +peso_kg;
    if (!(w >= 25 && w <= 350)) throw new Error('peso fora do razoável');
    const S = readState(uid) || {};
    S.bodyweight = S.bodyweight || [];
    const e = S.bodyweight.find(b => b.d === data);
    if (e) { e.w = w; e.t = Date.now(); } else S.bodyweight.push({ d: data, w, t: Date.now(), src: 'nutri' });
    S.bodyweight.sort((a, b) => (a.d < b.d ? -1 : 1)); S._ts = Date.now();
    writeState(uid, S);
    return { ok: true, data, peso_kg: w };
  }

  async function definir_meta(uid, { vigente_de, kcal = null, prot_g = null, carb_g = null, gord_g = null, metodo = 'manual' } = {}) {
    await query(`insert into targets (user_id,vigente_de,kcal,prot_g,carb_g,gord_g,metodo) values ($1,$2,$3,$4,$5,$6,$7)
      on conflict (user_id,vigente_de) do update set kcal=coalesce($3,targets.kcal),prot_g=coalesce($4,targets.prot_g),carb_g=coalesce($5,targets.carb_g),gord_g=coalesce($6,targets.gord_g),metodo=$7`,
    [uid, vigente_de, kcal, prot_g, carb_g, gord_g, metodo]);
    return { ok: true, vigente_de, kcal, prot_g, carb_g, gord_g };
  }

  /** cadastrar_alimento — label/brand/supplement. Values per 100 g, or per portion with porcao_g. */
  async function cadastrar_alimento(uid, { nome, marca = null, barcode = null, porcao_g = null, por = '100g', kcal, prot_g = 0, carb_g = 0, gord_g = 0, fonte = 'manual' } = {}) {
    if (!nome || kcal == null) throw new Error('nome e kcal são obrigatórios');
    const f = por === 'porcao' ? (porcao_g > 0 ? 100 / porcao_g : NaN) : 1;
    if (!Number.isFinite(f)) throw new Error('valores por porção precisam de porcao_g');
    const v = x => round(+x * f, 2);
    const r = await query(`insert into foods_custom (user_id,nome,nome_norm,marca,barcode,porcao_g,kcal_100,prot_100,carb_100,gord_100,fonte) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [uid, nome, norm(nome), marca, barcode, porcao_g, v(kcal), v(prot_g), v(carb_g), v(gord_g), fonte]);
    return { food_custom_id: +r.rows[0].id, nome, kcal_100: v(kcal), prot_100: v(prot_g), carb_100: v(carb_g), gord_100: v(gord_g), porcao_g };
  }

  return { buscar_alimento, medidas_de, registrar_refeicao, corrigir_item, apagar_refeicao, consultar_dia, consultar_semana, registrar_peso, consultar_treino, definir_meta, cadastrar_alimento, reset };
}
