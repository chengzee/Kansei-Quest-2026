import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { cardText, resolvePlace } from './places.mjs';
import { readImageText } from './ocr.mjs';
import { lookupOfficialHours } from './official-hours.mjs';

const demoRoutes = {
  '/demo': ['text/html; charset=utf-8', readFileSync(new URL('./demo.html', import.meta.url))],
  '/demo/places.mjs': ['text/javascript; charset=utf-8', readFileSync(new URL('./places.mjs', import.meta.url))],
  '/demo/itinerary-places.mjs': ['text/javascript; charset=utf-8', readFileSync(new URL('./itinerary-places.mjs', import.meta.url))],
};

const recommendationCommand = /^#景點推薦(?=\s|$)\s*/u;
const lookupCommand = /^#查景點(?=\s|$)\s*/u;
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const maxImageBytes = 5 * 1024 * 1024;
const travelSiteText = '關西冒險者手札｜四日行程、交通與景點\nhttps://kansai-quest-2026.onrender.com/';
const travelSiteCommand = /^#?(?:手札|網站|旅遊網站|開啟旅遊網站|行程網站)[？?]?$/u;
const helpText = [
  '我是 CZ旅遊小精靈，大家可以用下面的方式查行程和分享景點。',
  '🌐 開啟四日行程\n傳：#手札 或 #網站',
  '🔎 查景點或區域\n傳：#查景點 勝尾寺，或 #查景點 梅田\n也可以用 LINE 的 @ 選我，再問「勝尾寺幾點開？」或在同一則訊息貼上連結。查詢只回覆資訊，不加入清單。',
  '🖼️ 問照片裡是哪裡\n長按原圖 → 回覆 → 用 LINE 的 @ 選我，再寫「這是哪裡？」有店名或城市線索也可以一起寫。',
  '📌 直接加入景點清單\n傳：#景點推薦 勝尾寺 https://katsuo-ji-temple.or.jp/\n推薦圖片時，回覆原圖並傳：#景點推薦\n團員的推薦會直接收錄，資料不全時標示待補。',
  '想再看一次，單獨傳 # 或傳 #使用方式',
].join('\n\n');
const helpCommand = /^(?:[#＃]|#(?:使用方式|怎麼用)|使用方式|怎麼用|如何使用)[？?]?$/u;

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

function placeCard(place, note = '') {
  const fields = [note, place.description, '地點｜' + place.address, '開放資訊｜' + place.hours]
    .filter(Boolean);
  const button = (label, uri) => ({ type: 'button', height: 'sm', action: { type: 'uri', label, uri } });
  return {
    type: 'flex',
    altText: [place.name, note, place.hours].filter(Boolean).join('｜').slice(0, 350),
    contents: {
      type: 'bubble',
      body: {
        type: 'box', layout: 'vertical', spacing: 'md',
        contents: [
          { type: 'text', text: place.name, weight: 'bold', size: 'lg', wrap: true },
          ...fields.map((text) => ({ type: 'text', text, wrap: true, size: 'sm', color: '#243E36' })),
        ],
      },
      footer: {
        type: 'box', layout: 'vertical', spacing: 'sm',
        contents: [
          button(place.navigationLabel || 'Google Maps 導航', place.navigation),
          button(place.sourceLabel || '官方資訊', place.source),
        ],
      },
    },
  };
}

async function replyToLine(token, replyToken, content, request) {
  if (!token || !replyToken) return;
  try {
    const response = await request('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ replyToken, messages: [typeof content === 'string' ? { type: 'text', text: content } : content] }),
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
        const requestedCommand = input.startsWith('#') || input === '＃' ? input : placeRequest?.text ?? '';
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
          const officialHours = result.place ? await lookupOfficialHours(result.place, text, request) : '';
          const lookupReply = result.place
            ? placeCard({ ...result.place, hours: officialHours || result.place.hours }, result.hint)
            : responseText;
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, lookupReply, request);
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
        const receipt = place ? '已加入景點清單。' : '已加入景點清單，標記為待補資料。';
        const message = place ? placeCard(place, receipt + (result.hint ? ' ' + result.hint : '')) : receipt + '\n\n' + responseText;
        await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, message, request);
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
