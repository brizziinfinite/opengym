import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initFlow, handleIncoming } from '../wa/flow.js';

// The onboarding consent must point to the privacy page (LGPD art. 11) and record which
// version of it the person agreed to. Evolution is unconfigured here, so replies go to the
// dry-run log, which is what this test reads.
test('consent links the privacy page and records the policy version', async () => {
  const users = []; const consents = [];
  initFlow({
    db: { get users() { return users; }, set users(v) { users.splice(0, users.length, ...v); } },
    saveDb() {}, readState: () => ({}), writeState() {}, userNow: () => new Date(), magicLink: () => '', deleteUser() {},
    origin: 'https://levanta.example', instructions: () => null,
    log: { message() {}, event() {}, consent: (...a) => { consents.push(a); }, summary() {} }
  });
  const out = []; const log = console.log;
  console.log = (...a) => out.push(a.join(' '));
  try {
    await handleIncoming({ number: '5511999990000', name: 'Ana', text: 'oi' });
    await handleIncoming({ number: '5511999990000', text: 'privacidade' });
    await handleIncoming({ number: '5511999990000', text: '1' });
  } finally { console.log = log; }
  const url = 'https://levanta.example/privacidade.html';
  assert.match(out[0], /saúde/);
  assert.ok(out[0].includes(url), 'opening message links the policy');
  assert.ok(out[1].includes(url), 'PRIVACIDADE answers with the link');
  assert.equal(consents.length, 1);
  assert.equal(consents[0][1], 'health-data-for-training-plan');
  assert.equal(consents[0][2].url, url);
  assert.ok(consents[0][2].policy);
});
