/* Levanta — nutrition layer wiring. Needs Postgres (DATABASE_URL); without it the feature is
 * simply off and nothing here runs.
 *
 * Who has it: NUTRI_USERS = comma-separated phone numbers (5511999999999) or user ids, or "*"
 * for everyone with a WhatsApp profile. Empty = off. It starts as a personal tool; opening it
 * to every user is a product (and LGPD) decision, not a default. */
import * as pgdb from '../db/pg.js';
import { SCHEMA } from './schema.js';
import { loadTaco } from './taco.js';
import { makeTools } from './tools.js';

// Brazilian mobiles: WhatsApp often reports older numbers without the 9 after the area code
// (5518 9 9784-4886 arrives as 551897844886). Compare both forms so either spelling in .env works.
export const phoneKey = p => { const d = String(p || '').replace(/\D/g, ''); return /^55\d{2}9\d{8}$/.test(d) ? d.slice(0, 4) + d.slice(5) : d; };
const RAW = (process.env.NUTRI_USERS || '').split(',').map(s => s.trim()).filter(Boolean);
const LIST = new Set(RAW.flatMap(s => [s, phoneKey(s)]));
export const nutriEnabledFor = user => !!user && pgdb.enabled() && ready &&
  (LIST.has('*') ? !!user.phone : LIST.has(user.id) || (!!user.phone && LIST.has(phoneKey(user.phone))));
export const nutriConfigured = () => pgdb.enabled() && RAW.length > 0;

let ready = false, tools = null;
export const getTools = () => tools;

export async function initNutri({ readState, writeState, log = console.log } = {}) {
  if (!nutriConfigured()) return null;
  await pgdb.query(SCHEMA);
  tools = makeTools({ query: pgdb.query, tx: pgdb.transaction, readState, writeState });
  ready = true;
  // First boot: the food base is empty. Load it in the background (≈1 700 small JSON files from
  // a CDN, a minute or two); until it lands, food searches return nothing and the intake says so.
  const n = +(await pgdb.query('select count(*) n from taco_foods')).rows[0].n;
  if (!n) loadTaco(pgdb.query, { log }).then(() => tools.reset()).catch(e => console.error('[nutri] TACO load failed — run: node nutri/load-taco.mjs', e.message));
  else log(`[nutri] ligado — ${n} alimentos TACO`);
  return tools;
}
