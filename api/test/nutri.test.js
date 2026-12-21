import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Env before any import that reads it at load time.
process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-key';
process.env.NUTRI_USERS = '+55 11 90000-0001';
const FIX = new URL('./fixtures/taco/', import.meta.url).pathname;
const fixtureFetch = async url => JSON.parse(fs.readFileSync(path.join(FIX, url.replace(/^.*?\/taco\//, '')), 'utf8'));

const { foodRow, mapPof, loadTaco } = await import('../nutri/taco.js');
const { pickMeasure, slotFromHour, slotFromText, tokens } = await import('../nutri/text.js');
const { sanitize, resolve, parseCustomFood, parseTarget, savedText, AUTO_THRESHOLD } = await import('../nutri/parse.js');
const { parseWebhook } = await import('../wa/evolution.js');

/* ---------------- pure ---------------- */
test('TACO row: "Tr" (0.00001) and NA become null, never 0; real zeros stay', () => {
  const r = foodRow({ id: 1, description: 'Arroz, integral, cozido', energy_kcal: 123.5, protein_g: 2.6, lipids_g: 1, carbohydrate_g: 25.8, dietary_fiber_g: 0.00001, sodium_mg: 0, vitamin_c_mg: null, niacin_mg: 0.00001, fatty_acids: { c14_0_g: 0.00001, c16_0_g: 0.25 }, base_name: 'Arroz', preparation: 'cozido', qualifiers: 'integral', category: 'Cereais e derivados' });
  assert.equal(r.fibra_100, null);
  assert.equal(r.sodio_100, 0);
  assert.equal(r.micros.niacin_mg, undefined);
  assert.deepEqual(r.micros.tr.sort(), ['dietary_fiber_g', 'fatty_acids.c14_0_g', 'niacin_mg']);
  assert.equal(r.micros.fatty_acids.c16_0_g, 0.25);
  assert.equal(r.nome_norm, 'arroz integral cozido');
});

test('POF ↔ TACO by name: generic item wins over a different variety', () => {
  const foods = JSON.parse(fs.readFileSync(FIX + 'foods.json')).foods.map(f => foodRow(JSON.parse(fs.readFileSync(FIX + `foods/${f.id}.json`))));
  const idx = JSON.parse(fs.readFileSync(FIX + 'measures/index.json')).foods;
  const name = Object.fromEntries(idx.map(p => [p.pof_food_id, p.food_description]));
  const map = mapPof(foods, idx);
  const of = id => map.filter(m => m.taco_food_id === id).map(m => name[m.pof_food_id]);
  assert.deepEqual(of(561), ['FEIJAO (PRETO, MULATINHO, ROXO, ROSINHA, ETC)'], 'carioca → generic beans, not FEIJAO VERDE');
  assert.deepEqual(of(3), ['ARROZ (POLIDO, PARBOILIZADO)']);
  assert.deepEqual(of(1), ['ARROZ INTEGRAL']);
  assert.deepEqual(of(410), ['PEITO DE GALINHA OU FRANGO']);
});

test('household measures: what people say → the POF measure, or nothing', () => {
  const ms = ['CONCHA', 'COLHER DE SOPA', 'COLHER DE CHA', 'COLHER DE ARROZ/SERVIR', 'COPO AMERICANO', 'COPO GRANDE', 'UNIDADE', 'FATIA', 'GRAMA'].map(m => ({ medida: m, gramas: 10 }));
  assert.equal(pickMeasure('duas conchas', ms).medida, 'CONCHA');
  assert.equal(pickMeasure('colher', ms).medida, 'COLHER DE SOPA');
  assert.equal(pickMeasure('colher de chá', ms).medida, 'COLHER DE CHA');
  assert.equal(pickMeasure('copo', ms).medida, 'COPO AMERICANO');
  assert.equal(pickMeasure('ovos', ms)?.medida, 'UNIDADE');
  assert.equal(pickMeasure('tigela', ms), null);
  assert.equal(pickMeasure('gramas', ms), null);
});

test('meal slot: by the clock unless the person said it', () => {
  assert.deepEqual([7, 10, 12, 16, 20, 23, 2].map(slotFromHour), ['cafe', 'cafe', 'almoco', 'lanche', 'jantar', 'ceia', 'ceia']);
  assert.equal(slotFromText('no almoço comi arroz'), 'almoco');
  assert.equal(slotFromText('pré-treino: banana'), 'lanche');
  assert.equal(slotFromText('comi 150g de patinho'), null);
  assert.deepEqual(tokens('Feijões cozidos'), ['feijao', 'cozido']);
});

test('model output is data: no kcal survives, photo confidence capped at 0.5', () => {
  const s = sanitize({ tipo: 'refeicao', refeicoes: [{ slot: 'xx', itens: [{ descricao_raw: 'arroz', alimento: 'arroz', confianca: 0.95, kcal: 999, qtd_g: -5 }] }] }, { image: true });
  const it = s.refeicoes[0].itens[0];
  assert.equal(s.refeicoes[0].slot, null);
  assert.equal(it.kcal, undefined);
  assert.equal(it.qtd_g, null);
  assert.equal(it.confianca, 0.5);
  assert.equal(sanitize({ tipo: 'outra coisa' }).tipo, 'nao_alimentar');
});

test('label and target commands', () => {
  assert.deepEqual(parseCustomFood('ALIMENTO whey Growth; porção 30 g; 120 kcal; P 24; C 3; G 1,5'), { nome: 'whey Growth', porcao_g: 30, por: 'porcao', kcal: 120, prot_g: 24, carb_g: 3, gord_g: 1.5, fonte: 'rotulo' });
  assert.equal(parseCustomFood('ALIMENTO whey'), null);
  assert.deepEqual(parseTarget('META 2.200 kcal P 160'), { kcal: 2200, prot_g: 160, carb_g: null, gord_g: null });
  assert.equal(parseTarget('meta'), null);
});

test('webhook: voice notes come through for the food diary', () => {
  const m = parseWebhook({ event: 'messages.upsert', data: { key: { remoteJid: '5511900000001@s.whatsapp.net', id: 'A1' }, message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true } } } });
  assert.deepEqual(m.audio, { id: 'A1', inlineBase64: null, mimetype: 'audio/ogg; codecs=opus' });
  assert.equal(m.text, '');
});

test('WhatsApp summary in the plan\'s format', () => {
  const t = savedText([{ slot: 'almoco', totais: { kcal: 712, prot_g: 58, carb_g: 64, gord_g: 22 } }], { kcal: 1200, prot_g: 112, meta: { prot_g: 160, kcal: 2200 } });
  assert.match(t, /^Almoço registrado — 712 kcal\nP 58g · C 64g · G 22g\nFalta hoje: 48g de proteína/);
});

/* ---------------- with a database (PG_TEST_URL) ---------------- */
const url = process.env.PG_TEST_URL;
test('database: TACO load, tools, intake end to end', { skip: !url && 'PG_TEST_URL not set' }, async t => {
  // Own schema: node:test runs files in parallel and pg.test.js empties the users table.
  const pg = (await import('pg')).default;
  const admin = new pg.Client({ connectionString: url }); await admin.connect();
  await admin.query('drop schema if exists nutri_test cascade; create schema nutri_test'); await admin.end();
  process.env.DATABASE_URL = url + (url.includes('?') ? '&' : '?') + 'options=-c%20search_path%3Dnutri_test';
  const pgdb = await import('../db/pg.js');
  const pool = await pgdb.connect();
  const { SCHEMA } = await import('../nutri/schema.js');
  await pool.query(SCHEMA);
  await pool.query('delete from users');
  await pool.query(`insert into users (id,name,phone,wa) values ('nu1','Brizzi','5511900000001','{"step":"active"}'), ('nu2','Outra','5511900000002','{"step":"active"}')`);

  const states = { nu1: { bodyweight: [{ d: '2026-12-13', w: 82 }], workouts: [] } };
  const readState = uid => states[uid] || null, writeState = (uid, S) => { states[uid] = S; };

  await t.test('load is idempotent and keeps traces null', async () => {
    const a = await loadTaco(pgdb.query, { fetchJson: fixtureFetch, log: () => {} });
    const b = await loadTaco(pgdb.query, { fetchJson: fixtureFetch, log: () => {} });
    assert.deepEqual(a, b);
    const n = await pool.query('select (select count(*) from taco_foods) f, (select count(*) from pof_measures) m, (select count(*) from taco_pof_map) l');
    assert.equal(+n.rows[0].f, 12);
    assert.ok(+n.rows[0].m > 100 && +n.rows[0].l >= 10);
    const rice = (await pool.query('select micros from taco_foods where id=1')).rows[0].micros;
    assert.ok(rice.tr.includes('niacin_mg'));
  });

  const { initNutri, getTools, nutriEnabledFor } = await import('../nutri/index.js');
  await initNutri({ readState, writeState, log: () => {} });
  const tools = getTools();

  await t.test('search applies the plan\'s defaults (cooked, grilled, no skin)', async () => {
    const top = async (termo, preparo) => (await tools.buscar_alimento('nu1', { termo, preparo }))[0];
    assert.equal((await top('patinho')).taco_food_id, 377);
    assert.equal((await top('feijão')).taco_food_id, 561);
    assert.equal((await top('arroz')).taco_food_id, 3);
    assert.equal((await top('frango')).taco_food_id, 410);
    assert.equal((await top('frango', 'cru')).taco_food_id, 409);
    const beans = await top('feijao');
    assert.ok(beans.medidas.some(m => m.medida === 'CONCHA' && m.gramas > 0));
    assert.deepEqual(await tools.buscar_alimento('nu1', { termo: 'whey' }), []);
  });

  await t.test('registrar_refeicao computes macros server-side and freezes them', async () => {
    const r = await tools.registrar_refeicao('nu1', { data: '2026-12-14', slot: 'almoco', origem: 'mcp', itens: [
      { taco_food_id: 377, qtd_g: 150, descricao_raw: '150g de patinho', kcal: 1 },
      { taco_food_id: 561, medida_usada: 'conchas', qtd_medida: 2, descricao_raw: 'duas conchas de feijão' }
    ] });
    const beans = (await tools.medidas_de('nu1', { taco_food_id: 561 })).find(m => m.medida === 'CONCHA').gramas;
    assert.equal(r.itens[1].g, beans * 2);
    const kcal100 = +(await pool.query('select kcal_100 from taco_foods where id=377')).rows[0].kcal_100;
    assert.equal(r.itens[0].kcal, Math.round(kcal100 * 1.5 * 10) / 10, 'kcal from TACO, not from the caller');
    const before = await tools.consultar_dia('nu1', { data: '2026-12-14' });
    await pool.query('update taco_foods set kcal_100 = kcal_100 * 2 where id=377');
    const after = await tools.consultar_dia('nu1', { data: '2026-12-14' });
    assert.equal(after.kcal, before.kcal, 'history does not change when the base is reloaded');
    await pool.query('update taco_foods set kcal_100 = kcal_100 / 2 where id=377');
    await assert.rejects(tools.registrar_refeicao('nu1', { data: '2026-12-14', slot: 'jantar', itens: [{ taco_food_id: 561 }] }), /sem quantidade/);
    await assert.rejects(tools.registrar_refeicao('nu1', { data: '2026-12-14', slot: 'jantar', itens: [{ taco_food_id: 99999, qtd_g: 10 }] }), /não existe/);
    assert.equal((await tools.consultar_dia('nu2', { data: '2026-12-14' })).meals.length, 0, 'other users see nothing');
  });

  await t.test('targets, week view with training from the state file, custom food', async () => {
    await tools.definir_meta('nu1', { vigente_de: '2026-12-01', kcal: 2200, prot_g: 160 });
    const d = await tools.consultar_dia('nu1', { data: '2026-12-14' });
    assert.equal(d.meta.prot_g, 160);
    states.nu1.workouts = [{ d: '2026-12-15', name: 'A', entries: [{ id: '0025', sets: [{ w: 40, r: 10, done: true }, { w: 40, r: 8, done: true }] }] }];
    await tools.registrar_peso('nu1', { data: '2026-12-16', peso_kg: 81.4 });
    const w = await tools.consultar_semana('nu1', { data_ref: '2026-12-16' });
    assert.equal(w.semana.de, '2026-12-14');
    assert.equal(w.comida.dias_registrados, 1);
    assert.equal(w.treino.sessoes, 1);
    assert.equal(Object.values(w.treino.por_grupo)[0].volume_kg, 720);
    assert.equal(w.peso.variacao_kg, -0.6);
    const c = await tools.cadastrar_alimento('nu1', { nome: 'Whey protein', porcao_g: 30, por: 'porcao', kcal: 120, prot_g: 24 });
    assert.equal(c.prot_100, 80);
    const found = await tools.buscar_alimento('nu1', { termo: 'whey' });
    assert.equal(found[0].tipo, 'custom');
    assert.deepEqual(await tools.buscar_alimento('nu2', { termo: 'whey' }), [], 'custom foods are per user');
  });

  // A fake Gemini: the extraction answer for the message, and "pick option 0" when asked to choose.
  const gemini = answer => async (parts, schema) => schema.properties.escolhas ? { escolhas: [] } : answer;
  await t.test('plan criterion: "comi 150g de patinho e 2 conchas de feijão" registers at once', async () => {
    const parsed = sanitize({ tipo: 'refeicao', refeicoes: [{ itens: [
      { descricao_raw: '150g de patinho', alimento: 'patinho', qtd_g: 150, confianca: 0.95 },
      { descricao_raw: '2 conchas de feijão', alimento: 'feijão', medida: 'concha', qtd_medida: 2, confianca: 0.95 }] }] });
    const res = await resolve(parsed, { tools, uid: 'nu1', hour: 13, gen: gemini() });
    assert.equal(res.meals[0].slot, 'almoco');
    assert.ok(res.confianca >= AUTO_THRESHOLD, 'confidence ' + res.confianca);
    assert.ok(res.auto);
    assert.deepEqual(res.meals[0].itens.map(i => i.food.taco_food_id), [377, 561]);
  });

  await t.test('no quantity → asks first; unknown food → needs registering', async () => {
    const parsed = sanitize({ tipo: 'refeicao', refeicoes: [{ itens: [{ descricao_raw: 'arroz', alimento: 'arroz', confianca: 0.9 }, { descricao_raw: 'um shake', alimento: 'shake de proteína xyz', confianca: 0.9 }] }] });
    const res = await resolve(parsed, { tools, uid: 'nu2', hour: 20, gen: gemini() });
    assert.equal(res.auto, false);
    assert.ok(res.meals[0].itens[0].confianca <= 0.6);
    assert.equal(res.meals[0].itens[1].precisa_cadastro, true);
  });

  await t.test('WhatsApp: consent, draft, OK, DIETA, DESFAZER', async () => {
    const { nutriEarly, nutriFallback } = await import('../nutri/intake.js');
    assert.ok(nutriEnabledFor({ id: 'nu1', phone: '5511900000001' }));
    assert.ok(!nutriEnabledFor({ id: 'nu2', phone: '5511900000002' }), 'only NUTRI_USERS');
    assert.ok(nutriEnabledFor({ id: 'x', phone: '551100000001' }), 'WhatsApp may drop the 9 after the area code');
    // Gemini over HTTP, stubbed: the message decides the answer.
    const realFetch = global.fetch;
    let answer = null;
    global.fetch = async (u, opts) => {
      if (!String(u).includes('generativelanguage')) return realFetch(u, opts);
      const body = JSON.parse(opts.body);
      const isChoose = !!body.generationConfig.responseSchema.properties.escolhas;
      const text = isChoose ? { escolhas: [] } : answer;
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(text) }] } }] }) };
    };
    const said = [];
    const user = { id: 'nu1', phone: '5511900000001', wa: { step: 'active' } };
    const ctx = { say: async (u, txt) => said.push(txt), saveDb: () => {}, today: () => '2026-12-21', now: () => ({ date: '2026-12-21', hhmm: '20:15' }), mediaOf: async () => null, shrink: async m => m };
    try {
      answer = { tipo: 'refeicao', refeicoes: [{ itens: [{ descricao_raw: 'arroz', alimento: 'arroz', confianca: 0.9 }] }], interpretacao_humana: 'arroz' };
      assert.equal(await nutriEarly(user, { text: 'jantei arroz' }, 'jantei arroz', ctx), true);
      assert.match(said.at(-1), /ACEITO/);
      assert.equal(await nutriEarly(user, { text: 'aceito' }, 'aceito', ctx), true);
      assert.ok(user.wa.nutriConsent);
      assert.match(said.at(-1), /Entendi assim:[\s\S]*Jantar[\s\S]*Arroz, tipo 1, cozido[\s\S]*OK/);
      assert.ok(user.wa.nutriPending);
      // a correction replaces the draft, then OK saves it
      answer = { tipo: 'refeicao', refeicoes: [{ itens: [{ descricao_raw: '4 colheres de arroz', alimento: 'arroz', medida: 'colher de sopa', qtd_medida: 4, confianca: 0.9 }] }] };
      assert.equal(await nutriFallback(user, { text: 'foram 4 colheres de sopa' }, 'foram 4 colheres de sopa', ctx), true);
      assert.match(said.at(-1), /Jantar registrado — \d+ kcal/, 'corrected with a clear quantity: saved without asking again');
      assert.equal(user.wa.nutriPending, null);
      const day = await tools.consultar_dia('nu1', { data: '2026-12-21' });
      assert.equal(day.meals[0].itens[0].qtd_g, 100);
      assert.match(said.at(-1), /Falta hoje: \d+g de proteína/);
      // not food: the training flow keeps its "Não entendi"
      answer = { tipo: 'nao_alimentar', refeicoes: [] };
      assert.equal(await nutriFallback(user, { text: 'qual a boa de hoje?' }, 'qual a boa de hoje', ctx), false);
      assert.equal(await nutriEarly(user, { text: 'DIETA' }, 'dieta', ctx), true);
      assert.match(said.at(-1), /\*Hoje\*[\s\S]*TACO/);
      assert.equal(await nutriEarly(user, { text: 'DESFAZER' }, 'desfazer', ctx), true);
      assert.equal((await tools.consultar_dia('nu1', { data: '2026-12-21' })).meals.length, 0);
      const raws = (await pool.query(`select status from intake_raw where user_id='nu1' order by id`)).rows.map(r => r.status);
      assert.deepEqual(raws, ['descartado', 'confirmado', 'nao_alimentar']);
    } finally { global.fetch = realFetch; }
  });

  await t.test('deleting the user takes the whole diary (LGPD)', async () => {
    await pool.query(`delete from users where id='nu1'`);
    const n = await pool.query(`select (select count(*) from meals where user_id='nu1') m, (select count(*) from foods_custom where user_id='nu1') f, (select count(*) from intake_raw where user_id='nu1') i, (select count(*) from targets where user_id='nu1') g`);
    assert.deepEqual(Object.values(n.rows[0]).map(Number), [0, 0, 0, 0]);
  });
  await pool.end();
});
