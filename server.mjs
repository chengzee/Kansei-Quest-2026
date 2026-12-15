import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { cardText, findHandbookContext, resolvePlace } from './places.mjs';
import { readImageText } from './ocr.mjs';
import { lookupOfficialHours } from './official-hours.mjs';
import { answerTrip, travelSite } from './trip-answers.mjs';
import { answerSharedPost } from './shared-posts.mjs';
import { createAiAnswer } from './ai-answer.mjs';
import { createHandbookLoader } from './handbook.mjs';
import { cleanInput, fixedCommand, isStrongTripAnswer, parsePlaceRequest } from './intent.mjs';

const demoRoutes = {
  '/demo': ['text/html; charset=utf-8', readFileSync(new URL('./demo.html', import.meta.url))],
  '/demo/places.mjs': ['text/javascript; charset=utf-8', readFileSync(new URL('./places.mjs', import.meta.url))],
  '/demo/itinerary-places.mjs': ['text/javascript; charset=utf-8', readFileSync(new URL('./itinerary-places.mjs', import.meta.url))],
};

const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const maxImageBytes = 5 * 1024 * 1024;
const travelSiteText = '關西冒險者手札｜四日行程、交通與景點\n' + travelSite;
const helpText = [
  '我是 CZ旅遊小精靈，大家可以用下面的方式查行程和分享景點。',
  '🌐 開啟四日行程\n傳：#手札 或 #網站',
  '🗓️ 什麼都可以問\n用 LINE 的 @ 選我，或在句首打 @小精靈，直接問就好：「12/25 去哪？」、「勝尾寺怎麼去？」、「京都下雨備案？」、「這附近有什麼好吃的？」。',
  '🔎 查景點或區域\n傳：#查景點 勝尾寺，或 #查景點 梅田\n也可以用 LINE 的 @ 選我，再問「勝尾寺幾點開？」或在同一則訊息貼上連結。查詢只回覆資訊，不加入清單。',
  '🔗 問 Threads 貼文\n在同一則訊息貼連結，用 LINE 的 @ 選我，再問「這是什麼？」。看不到的貼文或留言可以另外貼文字。',
  '🖼️ 問照片裡是哪裡\n長按原圖 → 回覆 → 用 LINE 的 @ 選我，再寫「這是哪裡？」有店名或城市線索也可以一起寫。',
  '📌 直接加入景點清單\n傳：#景點推薦 勝尾寺 https://katsuo-ji-temple.or.jp/\n推薦圖片時，回覆原圖並傳：#景點推薦\n團員的推薦會直接收錄，資料不全時標示待補。',
  '想再看一次，單獨傳 # 或傳 #使用方式',
].join('\n\n');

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

function placeReply({ place, candidates = [] }) {
  if (place) return cardText(place);
  if (candidates.length) {
    return '找到多個景點：' + candidates.join('、') + '。請再 @我並告訴我想查哪一個。';
  }
  return '目前的手札資料沒有找到這個地點。如果是這趟要去的地方，可以補地名、所在區域或地圖連結。我也可以查四日行程、機場時間和勝尾寺交通。';
}

function infoCard({ title, lines, actions }) {
  return {
    type: 'flex',
    altText: [title, ...lines].join('｜').slice(0, 350),
    contents: {
      type: 'bubble',
      body: {
        type: 'box', layout: 'vertical', spacing: 'md',
        contents: [
          { type: 'text', text: title, weight: 'bold', size: 'lg', wrap: true },
          ...lines.map((text) => ({ type: 'text', text, wrap: true, size: 'sm', color: '#243E36' })),
        ],
      },
      footer: {
        type: 'box', layout: 'vertical', spacing: 'sm',
        contents: actions.map(({ label, uri }) => ({ type: 'button', height: 'sm', action: { type: 'uri', label, uri } })),
      },
    },
  };
}

function placeCard(place, note = '') {
  return infoCard({
    title: place.name,
    lines: [note, place.description, '地點｜' + place.address, '開放資訊｜' + place.hours].filter(Boolean),
    actions: [
      { label: place.navigationLabel || 'Google Maps 導航', uri: place.navigation },
      { label: place.sourceLabel || '官方資訊', uri: place.source },
    ],
  });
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
  const askAi = createAiAnswer(config, request);
  const loadHandbook = createHandbookLoader(request);
  let windowEnds = 0;
  let windowCount = 0;
  const counts = new Map();
  const limitNotified = new Set();
  const seenEvents = new Map();
  const allowGroupAction = (userId) => {
    const now = Date.now();
    if (now >= windowEnds) {
      windowEnds = now + 60000;
      windowCount = 0;
      counts.clear();
      limitNotified.clear();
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
        if (!boundGroup) {
          if (event.type === 'message') console.info('webhook message bound false intent ignore');
          continue;
        }
        const eventId = typeof event.webhookEventId === 'string' ? event.webhookEventId : '';
        if (eventId && seenEvents.has(eventId)) continue;
        if (eventId) {
          seenEvents.set(eventId, Date.now());
          if (seenEvents.size > 500) {
            const cutoff = Date.now() - 10 * 60 * 1000;
            for (const [id, at] of seenEvents) if (at < cutoff) seenEvents.delete(id);
          }
        }
        const placeRequest = parsePlaceRequest(msg);
        const input = cleanInput(msg.text);
        const bareMention = placeRequest && !placeRequest.save && !placeRequest.text && !msg.quotedMessageId;
        const fixed = fixedCommand(input, placeRequest?.text);
        const commandReply = bareMention || fixed === 'help' ? helpText
          : fixed === 'site' ? travelSiteText : null;
        console.info('webhook', event.type, 'bound', boundGroup,
          'intent', commandReply !== null ? 'fixed' : placeRequest ? (placeRequest.save ? 'submit' : 'query') : 'ignore');
        if (commandReply === null && !placeRequest) continue;
        if (!allowGroupAction(event.source.userId)) {
          const userId = event.source.userId ?? '';
          if (!limitNotified.has(userId)) {
            limitNotified.add(userId);
            await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, '問太快了，稍等一下再問我 🙏', request);
          }
          continue;
        }
        if (commandReply !== null) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, commandReply, request);
          continue;
        }

        const { text, save } = placeRequest;
        const textPlace = !save && !msg.quotedMessageId ? resolvePlace({ text }) : null;
        if (textPlace && /^(?:(?:請|幫我)?介紹(?:一下)?\s*)?臨空港[？?。！!\s]*$/u.test(text.trim())) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken,
            '你要介紹的是「臨空城」還是「關西機場」？臨空城可以逛 Outlet 和臨空公園，關西機場是搭飛機的地方。回我「介紹臨空城」或「介紹關西機場」即可。', request);
          continue;
        }
        if (textPlace?.direct) {
          const { place, hint } = textPlace;
          const hours = await lookupOfficialHours(place, text, request);
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, placeCard({ ...place, hours: hours || place.hours }, hint), request);
          continue;
        }
        const sharedPost = !save && !msg.quotedMessageId ? await answerSharedPost(text, request) : null;
        const tripAnswer = !save && !sharedPost && !msg.quotedMessageId ? answerTrip(text) : null;
        const fallback = sharedPost ?? tripAnswer;
        if (!sharedPost && isStrongTripAnswer(tripAnswer)) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, infoCard(tripAnswer), request);
          continue;
        }
        if (fallback && !askAi) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, typeof fallback === 'string' ? fallback : infoCard(fallback), request);
          continue;
        }
        let image = null;
        let imageText = '';
        if (msg.quotedMessageId && LINE_ACCESS_TOKEN) {
          try {
            image = await loadImage(msg.quotedMessageId, LINE_ACCESS_TOKEN, request);
            if (image && (save || !askAi)) imageText = await recognize(image);
          } catch {
            console.warn('Quoted image could not be analyzed');
          }
        }
        if (!text && !image) {
          await replyToLine(LINE_ACCESS_TOKEN, event.replyToken,
            '請把連結貼在 @我的同一則訊息，或引用圖片再 @我。', request);
          continue;
        }

        let checkedPlaceId;
        let checkedHours = '';
        if (!save && askAi) {
          const placeResult = textPlace ?? resolvePlace({ text });
          const { place } = placeResult;
          const handbook = findHandbookContext(text, await loadHandbook());
          if (place) {
            checkedPlaceId = place.id;
            checkedHours = await lookupOfficialHours(place, text, request);
          }
          const eventKey = typeof event.webhookEventId === 'string'
            ? 'ai:' + createHash('sha256').update(event.webhookEventId).digest('hex') : '';
          const outcome = await askAi({ eventKey, question: text, image, sharedPost, trip: tripAnswer, place, officialHours: checkedHours, handbook });
          if (outcome?.skip) continue;
          if (outcome?.answer || (outcome?.notice && !fallback)) {
            const message = outcome.answer ? infoCard(outcome.answer) : outcome.notice;
            await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, message, request);
            continue;
          }
          if (fallback) {
            await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, typeof fallback === 'string' ? fallback : infoCard(fallback), request);
            continue;
          }
          if (outcome?.unavailable && !image && !checkedHours) {
            const entries = [...handbook.named, ...handbook.related].slice(0, 3);
            const notice = 'AI 暫時無法分析這則問題。';
            const message = entries.length ? infoCard({
              title: '手札參考資料',
              lines: [notice, ...entries.map((entry) => entry.name + '｜' + entry.description.slice(0, 170))],
              actions: [...new Set(entries.map((entry) => entry.source))].slice(0, 2).map((uri) => ({ label: '查看資料來源', uri })),
            }) : notice + ' 你也可以傳 #手札 查四日行程。';
            await replyToLine(LINE_ACCESS_TOKEN, event.replyToken, message, request);
            continue;
          }
          if (image) {
            try {
              imageText = await recognize(image);
            } catch {
              console.warn('Quoted image could not be analyzed');
            }
          }
        }

        const result = resolvePlace({ text, imageText });
        const responseText = placeReply(result);
        if (!save) {
          const officialHours = !result.place ? ''
            : result.place.id === checkedPlaceId ? checkedHours : await lookupOfficialHours(result.place, text, request);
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
  createInbox(process.env).listen(Number(process.env.PORT || 3000), '0.0.0.0', () => {
    console.info('LINE webhook ready');
  });
}
