/* Small text helpers for the nutrition layer: normalisation, matching, slots, quantities.
 * Pure functions only — everything here is unit-tested without a database. */

export const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9%/ ]+/g, ' ').replace(/\s+/g, ' ').trim();

const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'com', 'sem', 'e', 'em', 'a', 'o', 'ao', 'na', 'no', 'para', 'tipo', 'etc', 'ou', 'qualquer', 'sabor', 'nao', 'especificado', 'um', 'uma']);
// Crude Portuguese singular: enough for "feijoes"→"feijao", "ovos"→"ovo", "paes"→"pao".
export const stem = w => w.length <= 3 ? w : w.replace(/oes$/, 'ao').replace(/aes$/, 'ao').replace(/(ais)$/, 'al').replace(/res$/, 'r').replace(/s$/, '');
export const tokens = s => norm(s).split(' ').filter(w => w && !STOP.has(w) && !/^\d+$/.test(w)).map(stem);

// The TACO spells preparations one way, the POF another, people a third.
const PREP = [
  ['cozido', /\b(cozid|crozid|ensopad|caldo)/], ['grelhado', /\b(grelhad|brasa|churrasc|chapa)/], ['frito', /\b(frit|empanad|milanesa)/],
  ['assado', /\b(assad|forno)/], ['refogado', /\b(refogad)/], ['cru', /\b(cru|crua|in natura)\b/], ['torrado', /\b(torrad)/]
];
export function prepOf(s) { const n = norm(s); for (const [k, re] of PREP) if (re.test(n)) return k; return null; }

/* Meal slot from the local hour, unless the person named one. Rules from the plan:
 * up to 10h café, 11–15h almoço, 15–18h lanche, 18–22h jantar, after that ceia. 10–11h, a gap
 * in the rule, counts as café: a late breakfast is more common than an 10:30 lunch. */
export function slotFromHour(h) {
  if (h < 11) return h < 4 ? 'ceia' : 'cafe';
  if (h < 15) return 'almoco';
  if (h < 18) return 'lanche';
  if (h < 22) return 'jantar';
  return 'ceia';
}
export function slotFromText(s) {
  const n = norm(s);
  if (/\b(cafe da manha|cafe|desjejum|manha)\b/.test(n)) return 'cafe';
  if (/\b(almoco|almocei)\b/.test(n)) return 'almoco';
  if (/\b(jantar|janta|jantei)\b/.test(n)) return 'jantar';
  if (/\b(ceia)\b/.test(n)) return 'ceia';
  if (/\b(lanche|lanchei|pre treino|pos treino)\b/.test(n)) return 'lanche';
  return null;
}
export const SLOTS = ['cafe', 'almoco', 'lanche', 'jantar', 'ceia'];
export const SLOT_LABEL = { cafe: 'Café da manhã', almoco: 'Almoço', lanche: 'Lanche', jantar: 'Jantar', ceia: 'Ceia' };

/* Household measures. The POF names them "CONCHA", "COLHER DE SOPA", "COPO AMERICANO"…; people
 * say "duas conchas", "uma colher", "um copo". Pick the listed measure sharing most words with
 * what was said; a bare "colher"/"copo" falls to the usual one. Returns null when nothing fits —
 * the caller then must not guess grams. */
const SYNONYM = { scoop: 'porcao', dosador: 'porcao', medida: 'porcao', fatias: 'fatia', ovo: 'unidade', un: 'unidade', und: 'unidade', bananas: 'unidade' };
const DEFAULT_MEASURE = ['COLHER DE SOPA', 'COPO AMERICANO', 'UNIDADE', 'FATIA', 'CONCHA', 'PORCAO', 'PEDACO', 'XICARA DE CHA', 'BIFE', 'FILE'];
const SKIP_MEASURE = new Set(['GRAMA', 'QUILO', 'MILILITRO', 'LITRO']);
export function pickMeasure(spoken, measures) {
  const said = tokens(spoken).map(w => SYNONYM[w] || w);
  if (!said.length) return null;
  let best = null, bestScore = 0;
  for (const m of measures) {
    if (SKIP_MEASURE.has(m.medida)) continue;
    const mt = tokens(m.medida);
    const hit = said.filter(w => mt.includes(w)).length;
    if (!hit) continue;
    // all words said must matter: "colher de sopa" beats "colher de cha"; unmatched words in the
    // measure name cost a little, so "colher" alone prefers the default list over the rest
    const score = hit * 10 - (mt.length - hit) + (DEFAULT_MEASURE.includes(m.medida) ? 0.5 : 0);
    if (score > bestScore) { best = m; bestScore = score; }
  }
  return best;
}

export const sizeOf = s => { const n = norm(s); return /\b(pequen|rasa)/.test(n) ? 'small' : /\b(grande|cheia|cheio|bem servid)/.test(n) ? 'large' : 'medium'; };

// "CONCHA", 2 → "2 conchas"; "COLHER DE SOPA", 4 → "4 colheres de sopa"; "PORCAO" → "porção".
const ACCENT = { porcao: 'porção', xicara: 'xícara', pedaco: 'pedaço', file: 'filé', cha: 'chá', cafe: 'café', medio: 'médio', requeijao: 'requeijão' }
export function measureLabel(medida, qtd) {
  const words = String(medida || '').toLowerCase().split(/\s+/).map(w => ACCENT[w] || w)
  if (+qtd > 1 && words.length) {
    const w = words[0]
    words[0] = /r$/.test(w) ? w + 'es' : /ão$/.test(w) ? w.replace(/ão$/, 'ões') : /[aeiouéó]$/.test(w) ? w + 's' : w
  }
  return `${String(+qtd).replace('.', ',')} ${words.join(' ')}`
}

const round = (x, d = 1) => x == null ? null : Math.round(x * 10 ** d) / 10 ** d;
export { round };
