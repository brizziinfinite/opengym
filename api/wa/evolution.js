/* Evolution API (WhatsApp) client — the only module that talks to WhatsApp.
 * Env: EVOLUTION_URL (https://evo.example.com), EVOLUTION_INSTANCE, EVOLUTION_APIKEY.
 * Swapping to the official Cloud API later means replacing this file only. */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const BASE = (process.env.EVOLUTION_URL || '').replace(/\/+$/, '');
const INSTANCE = process.env.EVOLUTION_INSTANCE || '';
const KEY = process.env.EVOLUTION_APIKEY || '';

export const evolutionConfigured = () => !!(BASE && INSTANCE && KEY);

async function call(path, body) {
  const res = await fetch(`${BASE}${path}/${encodeURIComponent(INSTANCE)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: KEY },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`evolution ${path} → HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json().catch(() => ({}));
}

// number: digits only, with country code (5518999999999)
export async function sendText(number, text) {
  if (!evolutionConfigured()) { console.log('[wa:dry-run]', number, '\n' + text); return; }
  // a short "typing…" delay reads as a person, not a blast
  await call('/message/sendText', { number, text, delay: 800 });
}

// An exercise animation. The library ships real .gif files, and WhatsApp only animates video:
// a GIF sent as `video/mp4` without converting is rejected or arrives broken. So the GIF is
// turned into an MP4 once with ffmpeg (cached in DATA_DIR) and sent inline as video. Without
// ffmpeg, or if the conversion fails, it goes as a plain image: a still frame, but it arrives.
const mp4Dir = () => path.join(process.env.DATA_DIR || '/data', 'wa-mp4');
let ffmpegOk = null;
const hasFfmpeg = () => ffmpegOk ?? (ffmpegOk = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0);

export async function gifToMp4(url) {
  if (!hasFfmpeg()) return null;
  const name = path.basename(new URL(url).pathname).replace(/\.gif$/i, '').replace(/[^\w.-]/g, '_') + '.mp4';
  const out = path.join(mp4Dir(), name);
  if (fs.existsSync(out)) return fs.readFileSync(out);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`gif ${url} → HTTP ${res.status}`);
  fs.mkdirSync(mp4Dir(), { recursive: true });
  const src = out + '.gif', tmp = out + '.tmp.mp4';
  fs.writeFileSync(src, Buffer.from(await res.arrayBuffer()));
  try {
    // yuv420p + even dimensions: what WhatsApp's player (iOS included) accepts.
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-movflags', 'faststart', '-pix_fmt', 'yuv420p',
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-an', '-f', 'mp4', tmp], { timeout: 30000 });
    if (r.status !== 0) throw new Error('ffmpeg: ' + String(r.stderr || '').slice(0, 200));
    fs.renameSync(tmp, out);
    return fs.readFileSync(out);
  } finally { fs.rmSync(src, { force: true }); fs.rmSync(tmp, { force: true }); }
}

export async function sendGif(number, url, caption) {
  if (!evolutionConfigured()) { console.log('[wa:dry-run:gif]', number, url, '\n' + caption); return; }
  const mp4 = await gifToMp4(url).catch(e => { console.error('[wa] gif→mp4 failed, sending still image', e.message); return null; });
  if (mp4) return call('/message/sendMedia', { number, mediatype: 'video', mimetype: 'video/mp4', media: mp4.toString('base64'), caption, fileName: 'exercicio.mp4' });
  await call('/message/sendMedia', { number, mediatype: 'image', mimetype: 'image/gif', media: url, caption, fileName: 'exercicio.gif' });
}

// Media of an incoming message, as { base64, mimetype } — equipment photos, plate photos, voice notes.
export async function mediaOf(messageKeyId) {
  const r = await call('/chat/getBase64FromMediaMessage', { message: { key: { id: messageKeyId } }, convertToMp4: false });
  return r && r.base64 ? { base64: r.base64, mimetype: r.mimetype || 'application/octet-stream' } : null;
}

/* Who wrote: the address we answer to. WhatsApp is moving contacts to privacy ids ("…@lid")
 * that are not phone numbers; Evolution then carries the phone JID next to it (key.remoteJidAlt,
 * or key.senderPn on older builds). Prefer the phone, so a person keeps one account whichever
 * form a message arrives in; with no phone available, answer the @lid id itself (Evolution
 * accepts a full JID as `number`). null for groups, broadcasts, channels. */
const PHONE = /@s\.whatsapp\.net$/;
const phoneOf = jid => jid.split('@')[0].split(':')[0];
export function senderOf(key = {}) {
  const jid = String(key.remoteJid || '');
  if (PHONE.test(jid)) return phoneOf(jid);
  if (!jid.endsWith('@lid')) return null;
  const alt = [key.remoteJidAlt, key.senderPn].map(x => String(x || '')).find(x => PHONE.test(x));
  if (alt) return phoneOf(alt);
  console.warn('[wa] message from an @lid contact with no phone number in the payload; answering the @lid id');
  return jid.replace(/:\d+@/, '@');
}

/* Normalise a webhook call (event messages.upsert) into what the assistant needs, or null for
 * anything that is not a new message from a person: our own sends, groups, status broadcasts. */
export function parseWebhook(body) {
  const ev = String(body?.event || '').toLowerCase().replace(/_/g, '.');
  if (ev !== 'messages.upsert') return null;
  const d = Array.isArray(body.data) ? body.data[0] : body.data;
  const key = d?.key || {};
  const number = key.fromMe ? null : senderOf(key);
  if (!number) return null;
  const m = d.message || {};
  const text = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.buttonsResponseMessage?.selectedDisplayText || m.listResponseMessage?.title || '';
  const image = m.imageMessage ? { id: key.id, inlineBase64: m.base64 || d.base64 || null, mimetype: m.imageMessage.mimetype || 'image/jpeg' } : null;
  // Voice notes (ptt) and audio files: only the food diary uses them (nutri/intake.js).
  const audio = m.audioMessage ? { id: key.id, inlineBase64: m.base64 || d.base64 || null, mimetype: m.audioMessage.mimetype || 'audio/ogg' } : null;
  return { number, name: d.pushName || '', text: String(text).trim(), image, audio, msgId: key.id };
}
