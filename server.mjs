import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { cardText, resolvePlace } from './places.mjs';
import { readImageText } from './ocr.mjs';

const demoRoutes = {
  '/demo': ['text/html; charset=utf-8', readFileSync(new URL('./demo.html', import.meta.url))],
  '/demo/places.mjs': ['text/javascript; charset=utf-8', readFileSync(new URL('./places.mjs', import.meta.url))],
};

const recommendationCommand = /^#景點推薦(?=\s|$)\s*/u;
const lookupCommand = /^#查景點(?=\s|$)\s*/u;
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const maxImageBytes = 5 * 1024 * 1024;
const travelSiteText = '關西冒險者手札｜四日行程、交通與景點\nhttps://kansai-quest-2026.onrender.com/';
const travelSiteCommand = /^#?(?:手札|網站|旅遊網站|開啟旅遊網站|行程網站)[？?]?$/u;
const helpText = [
  '我是關西冒險者手札，幫大家查詢與推薦旅遊景點。',
  '🔎 只想查：用 LINE 的 @ 選我，貼上店名或連結。看圖片就先「回覆」引用原圖，再 @我。我只在群組回覆，查詢不寫入投稿表。',
  '📌 想留給主揪：在同一則訊息加上 #景點推薦，再加連結或店名；也可以引用圖片後加上 #景點推薦。這才會存入私人收件清單，由主揪確認是否更新網站。',
  '🌐 查看四日行程：在群組傳 #手札 或 #網站，就會收到正式網站連結。',
  '之後在群組傳 #使用方式，就能再看這份說明。',
].join('\n\n');
const helpCommand = /^(?:#(?:使用方式|怎麼用)|使用方式|怎麼用|如何使用)[？?]?$/u;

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

function parsePlaceRequest(msg) {
  const mentions = (msg.mention?.mentionees ?? [])
    .filter((mention) => mention.isSelf === true && Number.isSafeInteger(mention.index) && Number.isSafeInteger(mention.length))
    .sort((a, b) => b.index - a.index);
  const text = mentions.reduce(
    (body, mention) => body.slice(0, mention.index) + body.slice(mention.index + mention.length),
    msg.text
  ).trim();
  if (recommendationCommand.test(text)) return { text: text.replace(recommendationCommand, ''), save: true };
  if (lookupCommand.test(text)) return { text: text.replace(lookupCommand, ''), save: false };
  return mentions.length ? { text, save: false } : null;
}

function placeReply({ place, candidates = [] }) {
  if (place) return cardText(place);
  if (candidates.length) {
    return '找到多個景點：' + candidates.join('、') + '。請再 @我並告訴我想查哪一個。';
  }
  return '目前還無法確認景點。請再 @我，補上店名、分店或含有店名的地圖連結。';
}

async function replyToLine(token, replyToken, text, request) {
  if (!token || !replyToken) return;
  try {
    const response = await request('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ replyToken, messages: [{ type: 'text', text }] }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) console.warn('LINE reply was not delivered', response.status);
  } catch {
    console.warn('LINE reply was not delivered');
  }
}

export function createInbox(config, request = fetch, recognize = readImageText) {
  const { LINE_CHANNEL_SECRET, LINE_ACCESS_TOKEN, LINE_GROUP_ID, LINE_SETUP_CODE, INBOX_URL, INBOX_SECRET } = config;
  let windowEnds = 0;
  let windowCount = 0;
  const counts = new Map();
  const allowGroupAction = (userId) => {
    const now = Date.now();
    if (now >= windowEnds) {
      windowEnds = now + 60000;
      windowCount = 0;
      counts.clear();
    }
    const count = counts.get(userId) ?? 0;
    if (windowCount >= 24 || (userId && count >= 6)) return false;
    windowCount++;
    if (userId) counts.set(userId, count + 1);
    return true;
  };
  return createServer(async (req, res) => {
    const reply = (status, body = '') => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(body);
    };
    if (req.method === 'GET' && req.url === '/health') return reply(200, 'ok');
    if (req.method === 'GET' && Object.hasOwn(demoRoutes, req.url)) {
      const [contentType, data] = demoRoutes[req.url];
      res.writeHead(200, { 'Content-Type': contentType, 'X-Robots-Tag': 'noindex, nofollow' });
      return res.end(data);
    }
    if (req.method !== 'POST' || req.url !== '/line/webhook') return reply(404);
    if (!LINE_CHANNEL_SECRET) return reply(503);
    const signature = req.headers['x-line-signature'];
    if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return reply(401);
    try {
      const raw = await readLimited(req, 256 * 1024);
      const expected = createHmac('sha256', LINE_CHANNEL_SECRET).update(raw).digest();
      const supplied = Buffer.from(signature, 'base64');
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return reply(401);
      }
      const { events } = JSON.parse(raw.toString('utf8'));
      if (!Array.isArray(events)) return reply(400);
      for (const event of events) {
        const msg = event.message;
        if (event.source?.type !== 'group') continue;
        const boundGroup = LINE_GROUP_ID && event.source.groupId === LINE_GROUP_ID;
        if (event.type === 'join' && boundGroup) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, helpText, request);
          continue;
        }
        if (event.type !== 'message' || msg?.type !== 'text' || typeof msg.text !== 'string') continue;
        if (!LINE_GROUP_ID && LINE_SETUP_CODE && msg.text === '#綁定 ' + LINE_SETUP_CODE) {
          console.info('Set LINE_GROUP_ID to:', event.source.groupId);
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, helpText, request);
          continue;
        }
        if (!boundGroup) continue;
        const placeRequest = parsePlaceRequest(msg);
        const input = msg.text.trim();
        const requestedCommand = input.startsWith('#') ? input : placeRequest?.text ?? '';
        const commandReply = helpCommand.test(requestedCommand) ? helpText
          : travelSiteCommand.test(requestedCommand) ? travelSiteText : null;
        if (commandReply === null && !placeRequest) continue;
        if (!allowGroupAction(event.source.userId)) continue;
        if (commandReply !== null) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, commandReply, request);
          continue;
        }

        const { text, save } = placeRequest;
        let image = null;
        let imageText = '';
        if (msg.quotedMessageId && LINE_ACCESS_TOKEN) {
          try {
            image = await loadImage(msg.quotedMessageId, LINE_ACCESS_TOKEN, request);
            if (image) imageText = await recognize(image);
          } catch {
            console.warn('Quoted image could not be analyzed');
          }
        }
        if (!text && !image) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken,
            '請把連結貼在 @我的同一則訊息，或引用圖片再 @我。', request);
          continue;
        }

        const result = resolvePlace({ text, imageText });
        const responseText = placeReply(result);
        if (!save) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, responseText, request);
          continue;
        }

        const { place, candidates = [] } = result;
        const analysis = place ? responseText : candidates.length
          ? '待確認：' + candidates.join('、')
          : '待確認景點名稱或分店';
        try {
          if (!INBOX_URL || !INBOX_SECRET) throw new Error('Private inbox is not configured');
          const result = await request(INBOX_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              secret: INBOX_SECRET,
              id: event.webhookEventId,
              timestamp: event.timestamp,
              text: [text, '【投稿分析】', analysis].filter(Boolean).join('\n'),
              image,
            }),
            signal: AbortSignal.timeout(15000),
          });
          if (!result.ok || !(await result.json()).ok) throw new Error('Private inbox rejected entry');
        } catch (error) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken,
            '目前無法儲存這則投稿，請稍後重試。', request);
          throw error;
        }
        const receipt = place ? '已收錄推薦，等待主揪確認。' : '投稿已存為待確認。';
        await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, receipt + '\n\n' + responseText, request);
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
