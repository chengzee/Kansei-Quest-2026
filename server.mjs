import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const command = /^#景點推薦(?=\s|$)\s*/u;
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const maxImageBytes = 5 * 1024 * 1024;

async function readLimited(stream, limit) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.byteLength;
    if (length > limit) throw new Error('Body exceeds size limit');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function loadImage(id, token, request) {
  const response = await request(
    'https://api-data.line.me/v2/bot/message/' + encodeURIComponent(id) + '/content',
    { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(8000) }
  );
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw new Error('LINE content request failed');
  const mime = response.headers.get('content-type')?.split(';')[0];
  if (!imageTypes.has(mime)) {
    await response.body?.cancel();
    return null;
  }
  return { mime, base64: (await readLimited(response.body, maxImageBytes)).toString('base64') };
}

export function createInbox(config, request = fetch) {
  const { LINE_CHANNEL_SECRET, LINE_ACCESS_TOKEN, LINE_GROUP_ID, LINE_SETUP_CODE, INBOX_URL, INBOX_SECRET } = config;
  return createServer(async (req, res) => {
    const reply = (status, body = '') => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(body);
    };
    if (req.method === 'GET' && req.url === '/health') return reply(200, 'ok');
    if (req.method !== 'POST' || req.url !== '/line/webhook') return reply(404);
    if (!LINE_CHANNEL_SECRET) return reply(503);
    try {
      const raw = await readLimited(req, 256 * 1024);
      const expected = createHmac('sha256', LINE_CHANNEL_SECRET).update(raw).digest();
      const supplied = Buffer.from(req.headers['x-line-signature'] || '', 'base64');
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return reply(401);
      }
      const { events } = JSON.parse(raw.toString('utf8'));
      if (!Array.isArray(events)) return reply(400);
      for (const event of events) {
        const msg = event.message;
        if (event.source?.type !== 'group' || event.type !== 'message' ||
            msg?.type !== 'text' || typeof msg.text !== 'string') continue;
        if (!LINE_GROUP_ID && LINE_SETUP_CODE && msg.text === '#綁定 ' + LINE_SETUP_CODE) {
          console.info('Set LINE_GROUP_ID to:', event.source.groupId);
          continue;
        }
        if (!command.test(msg.text)) continue;
        if (!LINE_GROUP_ID || event.source.groupId !== LINE_GROUP_ID) continue;
        if (!INBOX_URL || !INBOX_SECRET) throw new Error('Private inbox is not configured');

        const text = msg.text.replace(command, '').trim();
        const image = msg.quotedMessageId && LINE_ACCESS_TOKEN
          ? await loadImage(msg.quotedMessageId, LINE_ACCESS_TOKEN, request)
          : null;
        if (!text && !image) continue;

        const result = await request(INBOX_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            secret: INBOX_SECRET,
            id: event.webhookEventId,
            timestamp: event.timestamp,
            text,
            image,
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (!result.ok || !(await result.json()).ok) throw new Error('Private inbox rejected entry');
      }
      return reply(200);
    } catch {
      console.error('LINE webhook request could not be processed');
      return reply(500);
    }
  });
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  createInbox(process.env).listen(Number(process.env.PORT || 3000), '0.0.0.0');
}
