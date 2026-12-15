import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { fixedCommand, isStrongTripAnswer, parsePlaceRequest } from './intent.mjs';
import { createInbox } from './server.mjs';

test('submission class accepts common spellings', () => {
  for (const text of ['#景點推薦 勝尾寺', '#推薦 勝尾寺', '推薦景點 勝尾寺', '加入清單 勝尾寺']) {
    assert.deepEqual(parsePlaceRequest({ text }), { text: '勝尾寺', save: true }, text);
  }
});

test('lookup class accepts #查 and hand-typed mention', () => {
  assert.deepEqual(parsePlaceRequest({ text: '#查景點 梅田' }), { text: '梅田', save: false });
  assert.deepEqual(parsePlaceRequest({ text: '#查 梅田' }), { text: '梅田', save: false });
  assert.deepEqual(parsePlaceRequest({ text: '@小精靈 勝尾寺怎麼去？' }), { text: '勝尾寺怎麼去?', save: false });
  assert.deepEqual(parsePlaceRequest({ text: '@CZ旅遊小精靈 12/25 去哪？' }), { text: '12/25 去哪?', save: false });
});

test('ordinary chat stays silent', () => {
  assert.equal(parsePlaceRequest({ text: '明天吃什麼好呢' }), null);
  assert.equal(parsePlaceRequest({ text: '我覺得小精靈很可愛' }), null);
  assert.equal(parsePlaceRequest({ text: 'https://example.com 好看' }), null);
});

test('fixed commands accept short intent phrases only', () => {
  assert.equal(fixedCommand('#網站', ''), 'site');
  assert.equal(fixedCommand('#網站 謝謝', ''), 'site');
  assert.equal(fixedCommand('手札連結給我', ''), 'site');
  assert.equal(fixedCommand('@小精靈 網站', '網站'), 'site');
  assert.equal(fixedCommand('#使用方式', ''), 'help');
  assert.equal(fixedCommand('你會什麼', ''), 'help');
  assert.equal(fixedCommand('手札裡面有寫勝尾寺巴士嗎', ''), null);
  assert.equal(fixedCommand('網站上的照片好漂亮喔真的', ''), null);
});

test('strong trip answers skip AI, chapters do not', () => {
  assert.equal(isStrongTripAnswer({ title: '勝尾寺｜手札交通' }), true);
  assert.equal(isStrongTripAnswer({ title: '12/27｜回程機場時間' }), true);
  assert.equal(isStrongTripAnswer({ title: '12/25｜京都探索' }), false);
  assert.equal(isStrongTripAnswer('你要查哪一天？'), false);
  assert.equal(isStrongTripAnswer(null), false);
});

// Integration: signed webhook against createInbox with a fake LINE API.
const SECRET = 'test-secret';
function harness(config = {}) {
  const replies = [];
  const request = async (url, options = {}) => {
    if (String(url).includes('api.line.me')) {
      replies.push(JSON.parse(options.body).messages[0]);
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
  const server = createInbox(
    { LINE_CHANNEL_SECRET: SECRET, LINE_ACCESS_TOKEN: 'token', LINE_GROUP_ID: 'group1', ...config },
    request,
    async () => ''
  );
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, replies, port: server.address().port }));
  });
}

async function send(port, events) {
  const body = JSON.stringify({ events });
  const signature = createHmac('sha256', SECRET).update(body).digest('base64');
  const res = await fetch(`http://127.0.0.1:${port}/line/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-line-signature': signature },
    body,
  });
  assert.equal(res.status, 200);
}

const msg = (text, extra = {}) => ({
  type: 'message',
  webhookEventId: extra.id ?? Math.random().toString(36).slice(2),
  replyToken: 'reply-' + Math.random().toString(36).slice(2),
  source: { type: 'group', groupId: 'group1', userId: extra.userId ?? 'user1' },
  message: { type: 'text', text, ...(extra.mention ? { mention: extra.mention } : {}) },
});

test('webhook: typed mention route question answered without AI', async () => {
  const { server, replies, port } = await harness();
  try {
    await send(port, [msg('@小精靈 勝尾寺怎麼去？')]);
    assert.equal(replies.length, 1);
    assert.match(replies[0].altText, /勝尾寺｜手札交通/);
  } finally { server.close(); }
});

test('webhook: duplicate event id replies once', async () => {
  const { server, replies, port } = await harness();
  try {
    await send(port, [msg('#網站', { id: 'dup1' })]);
    await send(port, [msg('#網站', { id: 'dup1' })]);
    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /kansai-quest-2026\.onrender\.com/);
  } finally { server.close(); }
});

test('webhook: rate limit replies once instead of silence', async () => {
  const { server, replies, port } = await harness();
  try {
    for (let i = 0; i < 8; i++) await send(port, [msg('#網站')]);
    const limited = replies.filter((r) => /問太快了/.test(r.text ?? ''));
    assert.equal(limited.length, 1);
    assert.equal(replies.length, 7); // 6 allowed + 1 notice
  } finally { server.close(); }
});

test('webhook: ordinary chat and other groups stay silent', async () => {
  const { server, replies, port } = await harness();
  try {
    await send(port, [msg('大家晚安')]);
    const other = msg('#網站'); other.source.groupId = 'other';
    await send(port, [other]);
    assert.equal(replies.length, 0);
  } finally { server.close(); }
});

import { createAiAnswer } from './ai-answer.mjs';

test('gemini provider uses flash-lite chat completions', async () => {
  let seen;
  const request = async (url, options) => {
    seen = { url, body: JSON.parse(options.body), auth: options.headers.Authorization };
    return { ok: true, status: 200, json: async () => ({ model: 'gemini-3.5-flash-lite', choices: [{ message: { content: '可以，建議先去清水寺。' } }] }) };
  };
  const ask = createAiAnswer({ AI_ENABLED: 'true', AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-key' }, request);
  const outcome = await ask({ eventKey: 'ai:1', question: '京都下雨怎麼辦？', handbook: { named: [], related: [] } });
  assert.match(seen.url, /generativelanguage\.googleapis\.com/);
  assert.equal(seen.body.model, 'gemini-3.5-flash-lite');
  assert.equal(seen.auth, 'Bearer test-key');
  assert.match(outcome.answer.lines.join(''), /清水寺/);
});

test('daily quota guardrail limits and dedupes', async () => {
  const request = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '好' } }] }) });
  const ask = createAiAnswer({ AI_ENABLED: 'true', AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', AI_DAILY_LIMIT: '1' }, request);
  const args = { question: 'q', handbook: { named: [], related: [] } };
  assert.ok((await ask({ ...args, eventKey: 'ai:a' })).answer);
  assert.equal((await ask({ ...args, eventKey: 'ai:a' })).skip, true);
  assert.match((await ask({ ...args, eventKey: 'ai:b' })).notice, /上限/);
});
