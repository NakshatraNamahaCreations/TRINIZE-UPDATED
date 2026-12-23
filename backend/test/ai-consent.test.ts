import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { noAi, type Ai } from '../src/lib/ai.js';
import { testApp } from './helpers.js';

/** App Store guideline 5.1.2(i): a resident's words go to the outside AI only after they have agreed to it */
describe('consent to the outside AI', () => {
  type T = Awaited<ReturnType<typeof testApp>>;
  let t: T;
  let token = '';
  const sent: string[] = []; // every call that would have left for the model
  const fake: Ai = {
    ...noAi, enabled: true,
    moderate: async text => { sent.push('moderate:' + text); return null; },
    answer: async q => { sent.push('answer:' + q); return null; },
    rewrite: async text => { sent.push('rewrite:' + text); return 'Rewritten by the model.'; },
    compose: async () => { sent.push('compose'); return null; },
    extract: async () => { sent.push('extract'); return null; },
  };
  const post = (path: string, body: unknown) => t.call('POST', path, { token, body });

  beforeAll(async () => {
    t = await testApp({ ai: fake });
    token = (await t.signIn()).accessToken;
  });
  afterAll(async () => { await t?.close(); });

  it('is off until the resident turns it on, and the app is told a model is there to ask about', async () => {
    expect((await t.call('GET', '/v1/settings', { token })).body.privacy.ai).toBe(false);
    expect((await t.call('GET', '/v1/assistant/settings', { token })).body.aiConnected).toBe(true);
  });

  it('without consent nothing is sent: rules answer, rewrite and check posts', async () => {
    sent.length = 0;
    const chat = await post('/v1/assistant/chat', { text: 'Where do visitors park?' });
    expect(chat.status).toBe(200);
    const rw = await post('/v1/assistant/rewrite', { text: 'fix the lift now', tone: 'Polite' });
    expect(rw.status).toBe(200);
    expect(rw.body.text).not.toBe('Rewritten by the model.');
    expect((await post('/v1/posts', { text: 'Lovely evening walk around the garden today' })).status).toBe(201);
    expect(sent).toEqual([]);
  });

  it('with consent the model is used, and turning it off stops it again', async () => {
    expect((await t.call('PUT', '/v1/settings', { token, body: { privacy: { ai: true } } })).status).toBe(200);
    sent.length = 0;
    expect((await post('/v1/assistant/rewrite', { text: 'fix the lift now', tone: 'Polite' })).body.text).toBe('Rewritten by the model.');
    await post('/v1/posts', { text: 'Thank you all for the clean corridors this week' });
    expect(sent).toContain('rewrite:fix the lift now');
    expect(sent).toContain('moderate:Thank you all for the clean corridors this week');

    await t.call('PUT', '/v1/settings', { token, body: { privacy: { ai: false } } });
    sent.length = 0;
    await post('/v1/assistant/rewrite', { text: 'fix the lift now', tone: 'Polite' });
    expect(sent).toEqual([]);
  });
});
