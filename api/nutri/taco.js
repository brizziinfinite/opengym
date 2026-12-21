/* TACO (NEPA/UNICAMP, 4ª ed.) + household measures from POF 2008-09 (IBGE) → Postgres.
 *
 * Source: the static JSON API at https://brolesi.github.io/taco (no key, no rate limit).
 *   foods.json                 → list of the 597 foods
 *   foods/{id}.json            → full composition of one food
 *   measures/index.json        → POF items that have household measures (1 119 items)
 *   measures/{pof_food_id}.json→ the measures of one POF item, in grams
 * The POF has its own ids and there is no official TACO↔POF link, so `mapPof` links them by
 * name and `pof-map.json` pins the foods people log most. Manual links are never overwritten.
 *
 * Values: the dataset encodes "Tr" (trace) as 0.00001 and "NA"/"*" as null. Both become null in
 * the numeric columns — a trace is not a zero you can sum into a target — and the names of the
 * traced fields are kept in micros.tr. Real zeros stay zeros.
 *
 * Idempotent: upserts by id, safe to run again after the dataset changes. Meals already logged
 * carry their own snapshot, so a reload never changes history. */
import fs from 'node:fs';
import { norm, tokens, prepOf } from './text.js';

export const SOURCE = process.env.TACO_URL || 'https://brolesi.github.io/taco';
const TRACE = 0.00001;
const num = v => (v == null || v === TRACE || Number.isNaN(+v)) ? null : +v;

export function foodRow(f) {
  const main = new Set(['id', 'description', 'base_name', 'preparation', 'qualifiers', 'category', 'energy_kcal', 'protein_g', 'carbohydrate_g', 'lipids_g', 'dietary_fiber_g', 'sodium_mg']);
  const micros = {}, tr = [];
  for (const [k, v] of Object.entries(f)) {
    if (main.has(k)) { if (v === TRACE) tr.push(k); continue; }
    if (v && typeof v === 'object') {
      const sub = {};
      for (const [k2, v2] of Object.entries(v)) { if (v2 === TRACE) tr.push(k + '.' + k2); else if (v2 != null) sub[k2] = v2; }
      if (Object.keys(sub).length) micros[k] = sub;
    } else if (v === TRACE) tr.push(k);
    else if (v != null) micros[k] = v;
  }
  if (tr.length) micros.tr = tr;
  return {
    id: f.id, nome: f.description, nome_norm: norm(f.description), base: f.base_name || null, qualif: f.qualifiers || null,
    categoria: f.category || null, preparo: f.preparation || prepOf(f.description),
    kcal_100: num(f.energy_kcal), prot_100: num(f.protein_g), carb_100: num(f.carbohydrate_g), gord_100: num(f.lipids_g),
    fibra_100: num(f.dietary_fiber_g), sodio_100: num(f.sodium_mg), micros
  };
}

/* POF item ↔ TACO food by name. Every word of the TACO base name ("Frango", "Pão") must be in
 * the POF name; then qualifier words ("peito", "francês", "carioca") score, and POF words that
 * are not alternatives in parentheses and not in the TACO name cost a little (so "FEIJAO VERDE"
 * does not win "Feijão, carioca"). Returns [{taco_food_id, pof_food_id, score}] — best POF items
 * per TACO food, at most two. */
export function mapPof(foods, pofIndex) {
  const pof = pofIndex.map(p => {
    const desc = p.food_description || '';
    const outside = desc.replace(/\([^)]*\)/g, ' ');
    return { id: p.pof_food_id, all: new Set(tokens(desc)), outside: tokens(outside) };
  });
  const out = [];
  for (const f of foods) {
    const base = tokens(f.base || f.nome.split(',')[0]);
    if (!base.length) continue;
    const prepWords = new Set(tokens('cru crua cozido cozida frito frita grelhado assado refogado torrado'));
    const qual = tokens(f.qualif || f.nome.split(',').slice(1).join(' ')).filter(w => !prepWords.has(w));
    const known = new Set([...base, ...qual]);
    let scored = [];
    for (const p of pof) {
      if (!base.every(w => p.all.has(w))) continue;
      const q = qual.filter(w => p.all.has(w)).length;
      const extra = p.outside.filter(w => !known.has(w)).length;
      scored.push({ taco_food_id: f.id, pof_food_id: p.id, score: 2 + q * 2 - extra });
    }
    if (!scored.length) continue;
    scored.sort((a, b) => b.score - a.score);
    const top = scored[0].score;
    if (top < 2) continue;   // base word alone plus an unrelated POF word is a guess, not a link
    out.push(...scored.filter(s => s.score === top).slice(0, 2));
  }
  return out;
}

const pinned = () => { try { return JSON.parse(fs.readFileSync(new URL('./pof-map.json', import.meta.url), 'utf8')); } catch { return {}; } };

async function getJson(fetchJson, path) { return fetchJson(`${SOURCE}/${path}`); }
const defaultFetch = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`); return r.json(); };
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

/** Load (or refresh) the whole base. `query` is a pg query function. */
export async function loadTaco(query, { fetchJson = defaultFetch, log = console.log } = {}) {
  const list = (await getJson(fetchJson, 'foods.json')).foods || [];
  const full = await pool(list, 12, f => getJson(fetchJson, `foods/${f.id}.json`));
  const rows = full.map(foodRow);
  for (const r of rows) {
    await query(`insert into taco_foods (id,nome,nome_norm,base,qualif,categoria,preparo,kcal_100,prot_100,carb_100,gord_100,fibra_100,sodio_100,micros)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      on conflict (id) do update set nome=$2,nome_norm=$3,base=$4,qualif=$5,categoria=$6,preparo=$7,kcal_100=$8,prot_100=$9,carb_100=$10,gord_100=$11,fibra_100=$12,sodio_100=$13,micros=$14`,
    [r.id, r.nome, r.nome_norm, r.base, r.qualif, r.categoria, r.preparo, r.kcal_100, r.prot_100, r.carb_100, r.gord_100, r.fibra_100, r.sodio_100, JSON.stringify(r.micros)]);
  }
  log(`[nutri] TACO: ${rows.length} alimentos`);

  const index = (await getJson(fetchJson, 'measures/index.json')).foods || [];
  const details = await pool(index, 12, p => getJson(fetchJson, `measures/${p.pof_food_id}.json`).catch(() => null));
  let nm = 0;
  for (const d of details) {
    for (const m of d?.measures || []) {
      if (!(+m.grams > 0)) continue;
      await query(`insert into pof_measures (pof_food_id,pof_nome,preparo,medida,descricao,gramas) values ($1,$2,$3,$4,$5,$6)
        on conflict (pof_food_id,preparo,medida) do update set pof_nome=$2,descricao=$5,gramas=$6`,
      [m.pof_food_id, m.food_description, m.preparation || 'NAO SE APLICA', m.measure, m.source_description || null, +m.grams]);
      nm++;
    }
  }
  log(`[nutri] POF: ${nm} medidas caseiras de ${index.length} itens`);

  // Links: automatic ones are recomputed, manual ones (pof-map.json or edited by hand) stay.
  await query('delete from taco_pof_map where not manual');
  const auto = mapPof(rows, index);
  for (const a of auto) await query('insert into taco_pof_map (taco_food_id,pof_food_id,score,manual) values ($1,$2,$3,false) on conflict do nothing', [a.taco_food_id, a.pof_food_id, a.score]);
  const pins = pinned();
  let np = 0;
  for (const [taco, pofs] of Object.entries(pins)) {
    if (taco.startsWith('_') || !rows.some(r => r.id === +taco)) continue;   // a pin for a food not in this load
    await query('delete from taco_pof_map where taco_food_id=$1 and not manual', [+taco]);
    for (const p of [].concat(pofs)) { await query('insert into taco_pof_map (taco_food_id,pof_food_id,score,manual) values ($1,$2,null,true) on conflict (taco_food_id,pof_food_id) do update set manual=true', [+taco, +p]); np++; }
  }
  const linked = new Set(auto.map(a => a.taco_food_id).concat(Object.keys(pins).filter(k => !k.startsWith('_')).map(Number).filter(id => rows.some(r => r.id === id))));
  log(`[nutri] vínculos TACO↔POF: ${linked.size} alimentos com medida caseira (${np} fixados à mão)`);
  return { foods: rows.length, measures: nm, linked: linked.size };
}
