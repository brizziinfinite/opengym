import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { parseWebhook, gifToMp4 } from '../wa/evolution.js';
import { initFlow, handleIncoming } from '../wa/flow.js';

const msg = key => ({ event: 'messages.upsert', data: { key: { fromMe: false, id: 'M1', ...key }, pushName: 'Ana', message: { conversation: 'oi' } } });

test('webhook: @lid contacts are answered, by phone when the payload has it', () => {
  assert.equal(parseWebhook(msg({ remoteJid: '5511988887777@s.whatsapp.net' })).number, '5511988887777');
  assert.equal(parseWebhook(msg({ remoteJid: '5511988887777:12@s.whatsapp.net' })).number, '5511988887777');
  assert.equal(parseWebhook(msg({ remoteJid: '123456789012345@lid', remoteJidAlt: '5511988887777@s.whatsapp.net' })).number, '5511988887777');
  assert.equal(parseWebhook(msg({ remoteJid: '123456789012345@lid', senderPn: '5511988887777@s.whatsapp.net' })).number, '5511988887777');
  assert.equal(parseWebhook(msg({ remoteJid: '123456789012345@lid' })).number, '123456789012345@lid');
  assert.equal(parseWebhook(msg({ remoteJid: '123456789012345@lid', fromMe: true })), null);
  assert.equal(parseWebhook(msg({ remoteJid: '120363000000000000@newsletter' })), null);
  assert.equal(parseWebhook(msg({ remoteJid: 'status@broadcast' })), null);
});

// A tiny in-memory instance for the conversation: one active user whose every day is a training day.
function harness() {
  const states = new Map(), out = [];
  let date = '2026-12-14';
  const users = [{ id: 'u1', name: 'Ana Teste', phone: '5511988887777', wa: { step: 'active', tz: 'America/Sao_Paulo', profile: { time: '07:00', days: [0, 1, 2, 3, 4, 5, 6] } } }];
  const routine = { id: 'r1', name: 'Treino A', ex: [{ id: '0289', sets: 3, reps: 12 }] };
  states.set('u1', { routines: [routine], week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, 'r1'])), dayPlan: {}, workouts: [], exWeights: {}, bodyweight: [], customEx: [] });
  initFlow({
    db: { get users() { return users; } }, saveDb() {},
    readState: id => structuredClone(states.get(id)), writeState: (id, S) => states.set(id, structuredClone(S)),
    userNow: () => ({ date, hhmm: '12:00', weekday: new Date(date + 'T12:00:00Z').getUTCDay() }),
    magicLink: () => 'x', deleteUser() {}, origin: 'https://example.test', instructions: () => [],
    log: { message: (uid, phone, dir, kind, body) => { if (dir === 'out') out.push(body); }, event() {}, consent() {}, summary() {} }
  });
  const quiet = console.log; console.log = () => {};   // evolution dry-run prints every send
  const send = async text => { await handleIncoming({ number: '5511988887777', name: 'Ana', text, image: null, msgId: Math.random() + '' }); return out[out.length - 1]; };
  return { users, states, send, setDate: d => { date = d; }, restore: () => { console.log = quiet; } };
}

test('an unanswered 1–5 rating does not swallow the next day\'s check-in', async () => {
  const h = harness();
  try {
    assert.match(await h.send('fiz'), /De \*1 a 5\*/);
    assert.ok(h.users[0].wa.awaitEffort, 'waiting for the rating');
    h.setDate('2026-12-15');
    h.users[0].wa.awaitCheckin = true;          // what the scheduler sets with "Conseguiu treinar hoje?"
    assert.match(await h.send('2'), /Tudo bem, acontece/);
    assert.equal(h.states.get('u1').workouts[0].effort, undefined, 'yesterday was not rated "2"');
    assert.equal(h.users[0].wa.awaitEffort, false);
  } finally { h.restore(); }
});

test('a rating left over from yesterday is dropped, a rating for today still works', async () => {
  const h = harness();
  try {
    await h.send('fiz');
    h.setDate('2026-12-15');
    assert.doesNotMatch(await h.send('4'), /Difícil mas feito/);
    assert.equal(h.states.get('u1').workouts[0].effort, undefined);
    await h.send('fiz');
    assert.match(await h.send('4'), /Difícil mas feito/);
    assert.equal(h.states.get('u1').workouts.find(w => w.d === '2026-12-15').effort, 4);
  } finally { h.restore(); }
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
test('exercise GIFs become a cached MP4 for WhatsApp', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-gif-'));
  const gif = path.join(dir, 'src.gif');
  // odd size on purpose: H.264 needs even dimensions
  assert.equal(spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=81x61:rate=5', '-t', '1', gif]).status, 0);
  let hits = 0;
  const server = http.createServer((req, res) => { hits++; res.writeHead(200, { 'Content-Type': 'image/gif' }); res.end(fs.readFileSync(gif)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const prev = process.env.DATA_DIR; process.env.DATA_DIR = dir;
  try {
    const url = `http://127.0.0.1:${server.address().port}/gif/0289-abc.gif`;
    const mp4 = await gifToMp4(url);
    assert.equal(mp4.subarray(4, 8).toString(), 'ftyp');
    assert.ok(fs.existsSync(path.join(dir, 'wa-mp4', '0289-abc.mp4')));
    await gifToMp4(url);
    assert.equal(hits, 1, 'second send comes from the cache');
  } finally {
    if (prev === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = prev;
    server.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
