#!/usr/bin/env node
/* Loads or refreshes the TACO + POF base into DATABASE_URL. Safe to run again.
 *   docker compose exec api node nutri/load-taco.mjs
 *   TACO_DIR=/path/to/unzipped/taco-api-estatica node nutri/load-taco.mjs   (offline, from the zip) */
import fs from 'node:fs';
import path from 'node:path';
import * as pgdb from '../db/pg.js';
import { SCHEMA } from './schema.js';
import { loadTaco, SOURCE } from './taco.js';

if (!pgdb.enabled()) { console.error('DATABASE_URL não definido'); process.exit(1); }
const pool = await pgdb.connect();
await pgdb.query(SCHEMA);
const dir = process.env.TACO_DIR;
const fetchJson = dir ? async url => JSON.parse(fs.readFileSync(path.join(dir, url.slice(SOURCE.length + 1)), 'utf8')) : undefined;
const r = await loadTaco(pgdb.query, { fetchJson });
console.log('✓', r);
await pool.end();
