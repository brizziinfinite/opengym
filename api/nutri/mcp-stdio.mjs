#!/usr/bin/env node
/* The nutrition MCP server over stdio, for an MCP client running on the server itself:
 *   docker compose exec -T api node nutri/mcp-stdio.mjs
 * Env: DATABASE_URL, DATA_DIR, NUTRI_MCP_USER (phone number or user id). */
import fs from 'node:fs';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as pgdb from '../db/pg.js';
import { SCHEMA } from './schema.js';
import { makeTools } from './tools.js';
import { buildMcpServer } from './mcp.js';

const DATA = process.env.DATA_DIR || '/data';
const who = process.env.NUTRI_MCP_USER || '';
if (!pgdb.enabled() || !who) { console.error('Defina DATABASE_URL e NUTRI_MCP_USER'); process.exit(1); }
await pgdb.connect(); await pgdb.query(SCHEMA);
const user = (await pgdb.query('select id, wa from users where id=$1 or phone=$1', [who])).rows[0];
if (!user) { console.error('usuário não encontrado: ' + who); process.exit(1); }
const file = uid => path.join(DATA, 'state-' + uid.replace(/[^a-zA-Z0-9_-]/g, '') + '.json');
const readState = uid => { try { return JSON.parse(fs.readFileSync(file(uid), 'utf8')); } catch { return null; } };
const writeState = (uid, S) => { const f = file(uid); fs.writeFileSync(f + '.tmp', JSON.stringify(S)); fs.renameSync(f + '.tmp', f); };
const tz = user.wa?.tz || 'America/Sao_Paulo';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
const tools = makeTools({ query: pgdb.query, tx: pgdb.transaction, readState, writeState });
await buildMcpServer(tools, user.id, { today }).connect(new StdioServerTransport());
