/* Levanta — the food diary on WhatsApp. Called from wa/flow.js for users who have the
 * nutrition layer (NUTRI_USERS); everyone else never reaches this file.
 *
 *   "comi 150g de patinho e 2 conchas de feijão"  → registered at once when confidence ≥ 0.8
 *   voice note / photo of the plate              → same, photo always asks first
 *   OK / NÃO / any other text                     → confirm, discard or correct the last draft
 *   DIETA · META 2200 P 160 · ALIMENTO … · DESFAZER
 *
 * Every incoming food message is written to intake_raw before any parsing, so a parser bug can
 * be fixed and the message reprocessed without asking the person to say it again. Media itself
 * is not stored: only the text, the transcription and what was parsed. */
import * as pgdb from '../db/pg.js';
import { geminiConfigured } from '../wa/gemini.js';
import { extract, resolve, draftText, savedText, dayText, parseCustomFood, parseTarget } from './parse.js';
import { nutriEnabledFor, getTools } from './index.js';
import { norm } from './text.js';

const PENDING_TTL = 3 * 3600000;   // a draft older than this is not what "ok" refers to any more
const FOOD_PREFIX = /^(comi|almocei|jantei|lanchei|tomei|bebi|cafe da manha|no cafe|no almoco|no jantar|de almoco|de janta|almoco|jantar|janta|lanche|ceia|pre treino|pos treino)\b/;
const CONSENT_TEXT = '🍽️ *Diário alimentar*\n\nPara registrar o que você come eu guardo as refeições que você me mandar (texto, áudio transcrito ou a descrição da foto — o áudio e a foto em si não ficam guardados) junto do seu treino. ' +
  'É informação sobre a sua saúde: ela só serve para o seu diário e para as sugestões do seu treinador, e você apaga tudo com *APAGAR*.\n\nResponda *ACEITO* para ligar, ou *NÃO*.';

export function nutriApplies(user) { return nutriEnabledFor(user); }

/** Early hook: runs before the training commands. Returns true when the message was handled. */
export async function nutriEarly(user, msg, t, ctx) {
  if (!nutriEnabledFor(user)) return false;
  const wa = user.wa;
  if (wa.nutriAskConsent) {
    if (/^(aceito|aceitar|sim|ok)\b/.test(t)) {
      wa.nutriConsent = new Date().toISOString(); const queued = wa.nutriAskConsent; wa.nutriAskConsent = null; ctx.saveDb();
      pgdb.logConsent(user.id, 'nutricao', { via: 'whatsapp' });
      await ctx.say(user, 'Diário ligado ✅');
      return intake(user, queued, ctx);
    }
    if (/^(nao|não|agora nao)\b/.test(t)) { wa.nutriAskConsent = null; ctx.saveDb(); await ctx.say(user, 'Tudo bem, não vou registrar comida. Se mudar de ideia, me mande o que comeu.'); return true; }
  }
  const pend = fresh(wa.nutriPending);
  if (pend && /^(ok|okay|sim|isso|confirmo|confirma|pode|registra|certo|beleza|blz)\b/.test(t)) return confirm(user, pend, ctx);
  if (pend && (/^(cancela|cancelar|descarta|esquece)\b/.test(t) || (!wa.awaitCheckin && /^nao\b/.test(t)))) {
    wa.nutriPending = null; ctx.saveDb();
    await pgdb.query(`update intake_raw set status='descartado' where id=$1 and user_id=$2`, [pend.id, user.id]);
    await ctx.say(user, 'Ok, descartei. Nada foi registrado.'); return true;
  }
  if (/^(dieta|diario|diario alimentar|comida|o que comi|hoje comi|macros)$/.test(t)) { await ctx.say(user, dayText(await getTools().consultar_dia(user.id, { data: ctx.today() }))); return true; }
  if (/^meta\b/.test(t)) {
    const m = parseTarget(msg.text);
    if (!m) { await ctx.say(user, 'Me mande assim: *META 2200 P 160* (kcal e gramas de proteína; C e G opcionais).'); return true; }
    await getTools().definir_meta(user.id, { vigente_de: ctx.today(), ...m });
    await ctx.say(user, 'Meta salva a partir de hoje: ' + [m.kcal && `${m.kcal} kcal`, m.prot_g && `P ${m.prot_g}g`, m.carb_g && `C ${m.carb_g}g`, m.gord_g && `G ${m.gord_g}g`].filter(Boolean).join(' · ') + ' 🎯');
    return true;
  }
  if (/^alimento\b/.test(t)) {
    const f = parseCustomFood(msg.text);
    if (!f) { await ctx.say(user, 'Me mande assim (valores do rótulo):\n*ALIMENTO whey; porção 30 g; 120 kcal; P 24; C 3; G 1*\nSem "porção", os valores valem por 100 g.'); return true; }
    const r = await getTools().cadastrar_alimento(user.id, f);
    getTools().reset();
    await ctx.say(user, `Cadastrado: *${r.nome}*${r.porcao_g ? ` (porção ${r.porcao_g} g)` : ''} — ${Math.round(r.kcal_100)} kcal / 100 g. Agora é só dizer "1 scoop de ${r.nome}".` +
      (pend ? '\n\nQuer que eu refaça o rascunho? Mande *OK* ou a correção.' : ''));
    return true;
  }
  if (/^desfazer$/.test(t)) {
    const last = (await pgdb.query('select id, slot from meals where user_id=$1 and data=$2 order by created_at desc limit 1', [user.id, ctx.today()])).rows[0];
    if (!last) { await ctx.say(user, 'Não há refeição registrada hoje para desfazer.'); return true; }
    await getTools().apagar_refeicao(user.id, { meal_id: last.id });
    await ctx.say(user, 'Desfeito: apaguei o último registro de hoje.'); return true;
  }
  if (msg.audio) return intake(user, { tipo: 'audio', text: msg.text, audio: msg.audio }, ctx);
  if (msg.image) return intake(user, { tipo: 'imagem', text: msg.text, image: msg.image }, ctx);
  if (FOOD_PREFIX.test(t)) return intake(user, { tipo: 'texto', text: msg.text }, ctx);
  return false;
}

/** Fallback hook: the training flow did not understand the message. Correction of a pending
 * draft, or maybe food said without a keyword ("150g de patinho"). False = not food either. */
export async function nutriFallback(user, msg, t, ctx) {
  if (!nutriEnabledFor(user) || !msg.text) return false;
  const pend = fresh(user.wa.nutriPending);
  if (pend) return intake(user, { tipo: 'texto', text: msg.text, previous: pend.text, pendingId: pend.id }, ctx);
  return intake(user, { tipo: 'texto', text: msg.text, quietIfNotFood: true }, ctx);
}

const fresh = p => p && Date.now() - new Date(p.at).getTime() < PENDING_TTL ? p : null;

async function intake(user, input, ctx) {
  const wa = user.wa;
  if (!geminiConfigured()) { if (input.quietIfNotFood) return false; await ctx.say(user, 'O diário alimentar ainda não está configurado neste servidor (falta a chave do Gemini).'); return true; }
  if (!wa.nutriConsent) {
    if (input.quietIfNotFood) return false;            // random text is not a reason to ask for consent
    // keep the message to process right after "ACEITO" (media by its id only; it is re-downloaded)
    const strip = m => m ? { id: m.id, mimetype: m.mimetype } : undefined;
    wa.nutriAskConsent = { tipo: input.tipo, text: input.text || '', audio: strip(input.audio), image: strip(input.image) };
    ctx.saveDb(); await ctx.say(user, CONSENT_TEXT); return true;
  }
  const tools = getTools();
  const raw = (await pgdb.query(`insert into intake_raw (user_id,canal,tipo,texto) values ($1,'whatsapp',$2,$3) returning id`, [user.id, input.tipo, input.text || null])).rows[0];
  try {
    let audio = null, image = null;
    if (input.audio) audio = input.audio.inlineBase64 ? { base64: input.audio.inlineBase64, mimetype: input.audio.mimetype } : await ctx.mediaOf(input.audio.id);
    if (input.image) { const m = input.image.inlineBase64 ? { base64: input.image.inlineBase64, mimetype: input.image.mimetype } : await ctx.mediaOf(input.image.id); image = m ? await ctx.shrink(m) : null; }
    if ((input.audio && !audio) || (input.image && !image)) throw new Error('mídia indisponível');
    const parsed = await extract({ text: input.text, audio, image, previous: input.previous, correction: input.previous ? input.text : undefined });
    if (parsed.transcricao) await pgdb.query('update intake_raw set transcricao=$2 where id=$1', [raw.id, parsed.transcricao]);
    if (parsed.tipo !== 'refeicao' || !parsed.refeicoes.length) {
      await pgdb.query(`update intake_raw set status='nao_alimentar', parsed=$2 where id=$1`, [raw.id, JSON.stringify({ extract: parsed })]);
      if (input.quietIfNotFood) return false;
      await ctx.say(user, input.tipo === 'imagem' ? 'Não reconheci comida nessa foto. Se quiser registrar, me diga o que é. 🙂' : 'Não achei comida nessa mensagem. Escreva *AJUDA* para ver os comandos.');
      return true;
    }
    const hour = +(ctx.now()?.hhmm || '12:00').slice(0, 2);
    const res = await resolve(parsed, { tools, uid: user.id, hour, text: parsed.transcricao || input.text || '', image: !!image, lastPortion: ref => lastPortion(user.id, ref) });
    const textForCorrection = [input.previous, input.previous ? `(correção) ${input.text}` : parsed.transcricao || input.text || parsed.interpretacao_humana].filter(Boolean).join('\n');
    await pgdb.query('update intake_raw set parsed=$2 where id=$1', [raw.id, JSON.stringify({ extract: parsed, resolved: res })]);
    if (input.pendingId) { wa.nutriPending = null; ctx.saveDb(); await pgdb.query(`update intake_raw set status='descartado', erro='substituído por correção' where id=$1 and user_id=$2`, [input.pendingId, user.id]); }
    if (res.auto) return save(user, raw.id, res, origemOf(input.tipo), ctx);
    wa.nutriPending = { id: +raw.id, at: new Date().toISOString(), text: textForCorrection.slice(0, 1500), tipo: input.tipo }; ctx.saveDb();
    await ctx.say(user, draftText(res));
    return true;
  } catch (e) {
    console.error('[nutri] intake', e);
    await pgdb.query(`update intake_raw set status='erro', erro=$2 where id=$1`, [raw.id, String(e.message).slice(0, 500)]);
    if (input.quietIfNotFood) return false;
    await ctx.say(user, 'Não consegui processar isso agora 😕 Tente de novo em texto, ex.: _comi 150g de patinho e 2 conchas de feijão_.');
    return true;
  }
}
const origemOf = tipo => tipo === 'audio' ? 'whatsapp_audio' : tipo === 'imagem' ? 'whatsapp_foto' : 'whatsapp_texto';

async function confirm(user, pend, ctx) {
  const row = (await pgdb.query('select parsed from intake_raw where id=$1 and user_id=$2', [pend.id, user.id])).rows[0];
  user.wa.nutriPending = null; ctx.saveDb();
  if (!row?.parsed?.resolved) { await ctx.say(user, 'Não achei o rascunho. Me mande de novo o que comeu.'); return true; }
  return save(user, pend.id, row.parsed.resolved, origemOf(pend.tipo), ctx);
}

async function save(user, rawId, res, origem, ctx) {
  const tools = getTools(); const data = ctx.today();
  const saved = [], skipped = [];
  for (const m of res.meals) {
    const itens = m.itens.filter(i => i.ready).map(i => ({ ...i.food, descricao_raw: i.descricao_raw, qtd_g: i.qtd_g, medida_usada: i.medida_usada, qtd_medida: i.qtd_medida, confianca: i.confianca }));
    skipped.push(...m.itens.filter(i => !i.ready).map(i => i.alimento));
    if (itens.length) saved.push(await tools.registrar_refeicao(user.id, { data, slot: m.slot, itens, origem }));
  }
  if (!saved.length) { await ctx.say(user, 'Nada para registrar ainda: me diga quantidade ou corrija o alimento.'); return true; }
  await pgdb.query(`update intake_raw set status='confirmado', meal_ids=$2 where id=$1`, [rawId, saved.map(s => s.meal_id)]);
  const day = await tools.consultar_dia(user.id, { data });
  await ctx.say(user, savedText(saved, day) + (skipped.length ? `\n\n_Ficou de fora: ${skipped.join(', ')}._` : ''));
  return true;
}

// "Porção de costume": the grams of the last time this person logged this same food (rule 4).
async function lastPortion(uid, ref) {
  const col = ref.taco_food_id ? 'taco_food_id' : 'food_custom_id';
  const r = await pgdb.query(`select i.qtd_g from meal_items i join meals m on m.id=i.meal_id where m.user_id=$1 and i.${col}=$2 order by m.created_at desc limit 1`, [uid, ref.taco_food_id || ref.food_custom_id]);
  return r.rows[0] ? +r.rows[0].qtd_g : null;
}
