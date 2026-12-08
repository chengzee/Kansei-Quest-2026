import { travelSite } from './trip-answers.mjs';

const threadsHosts = new Set(['threads.com', 'www.threads.com', 'threads.net', 'www.threads.net']);
const threadsPath = /^\/(?:share\/[A-Za-z0-9_-]+|@[A-Za-z0-9._]+\/post\/[A-Za-z0-9_-]+|t\/[A-Za-z0-9_-]+)\/?$/u;
const commentsRequest = /留言|評論|評論區|討論串|大家怎麼說|網友怎麼說/u;
const maxHeadBytes = 256 * 1024;

function checkedUrl(value, base) {
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || !threadsHosts.has(url.hostname)
        || url.port || url.username || url.password || !threadsPath.test(url.pathname)) return null;
    url.search = '';
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

function findThreadsUrl(text) {
  for (const candidate of text.matchAll(/https:\/\/[^\s<>"「」。，、)）]+/gi)) {
    const url = checkedUrl(candidate[0]);
    if (url) return url;
  }
  return null;
}

function decodeMetadata(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, key) => {
    if (!key.startsWith('#')) return named[key.toLowerCase()] ?? entity;
    const hex = key[1].toLowerCase() === 'x';
    const point = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : '';
  });
}

export function readThreadsPreview(head) {
  const properties = new Map();
  for (const tag of head.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attributes = {};
    for (const attr of tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attributes[attr[1].toLowerCase()] = attr[2] ?? attr[3] ?? attr[4];
    }
    const name = attributes.property || attributes.name;
    if (name && attributes.content) properties.set(name.toLowerCase(), decodeMetadata(attributes.content));
  }
  const body = (properties.get('og:description') || properties.get('twitter:description') || '')
    .replace(/\\n/g, '\n').replace(/\p{Cf}/gu, '').trim();
  if (properties.get('og:type') !== 'article' || !body) return null;
  return { body, url: checkedUrl(properties.get('og:url')) };
}

async function getPreview(initialUrl, request) {
  let url = initialUrl;
  const signal = AbortSignal.timeout(6500);
  for (let hop = 0; hop < 4; hop++) {
    const response = await request(url.href, {
      redirect: 'manual', signal, headers: { Accept: 'text/html' },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      url = location ? checkedUrl(location, url) : null;
      if (!url) return null;
      continue;
    }
    if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/html')) {
      await response.body?.cancel();
      return null;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let head = '';
    let length = 0;
    try {
      while (length < maxHeadBytes) {
        const { value, done } = await reader.read();
        if (done) break;
        const remaining = maxHeadBytes - length;
        head += decoder.decode(value.subarray(0, remaining), { stream: true });
        length += value.byteLength;
        const headEnd = head.toLowerCase().indexOf('</head>');
        if (headEnd >= 0) break;
        const preview = readThreadsPreview(head);
        if (preview?.url) return preview;
      }
      return readThreadsPreview(head);
    } finally {
      await reader.cancel();
    }
  }
  return null;
}

function tripContext(body) {
  if (/關西機場|關西空港|関西空港|KIX/iu.test(body) && /貴賓室|ラウンジ|lounge/iu.test(body)) {
    const gate = body.match(/(?:登機門|登機口)\s*(\d{1,3})\s*號?/u)?.[1];
    return {
      title: 'Threads｜關西機場貴賓室',
      lines: [
        '貼文在分享關西機場的貴賓室' + (gate ? '，作者提到在 ' + gate + ' 號登機門附近。' : '。'),
        '信用卡適用資格、航廈和開放時間要用機場與發卡行的最新公告確認；這篇是旅客經驗。',
      ],
    };
  }
  if (/京都/u.test(body) && /大阪/u.test(body) && /推薦|必吃|必玩|必買/u.test(body)) {
    return {
      title: 'Threads｜京都、大阪旅遊求推薦',
      lines: ['發文者在徵求京都和大阪的必吃、必玩、必買與避雷建議。'],
    };
  }
  return { title: 'Threads｜貼文預覽', lines: [] };
}

export async function answerSharedPost(text, request = fetch) {
  const url = findThreadsUrl(text);
  if (!url) return null;
  const needsComments = commentsRequest.test(text);
  const preview = await getPreview(url, request).catch(() => null);
  const actions = [{ label: '開啟 Threads 原文', uri: (preview?.url ?? url).href }];
  if (!preview) {
    return {
      title: 'Threads｜目前無法讀取',
      lines: [needsComments
        ? '我現在讀不到貼文和留言。請貼上想看的留言原文，或回覆去除個資的截圖。'
        : '這個連結目前沒有可讀的公開貼文預覽。請貼上貼文文字，或提供去除個資的截圖。'],
      actions,
    };
  }

  const { title, lines } = tripContext(preview.body);
  const snippet = Array.from(preview.body.replace(/\s+/g, ' ')).slice(0, 185).join('');
  lines.push('公開貼文預覽｜' + snippet);
  if (needsComments) {
    lines.push('目前只讀到原貼文，沒有取得留言內容。若要針對留言給建議，請貼上想看的留言文字。');
    if (/京都/u.test(preview.body) && /大阪/u.test(preview.body)) {
      lines.push('我們手札的安排是 12/25 京都東山與祇園，12/26 勝尾寺和梅田。');
      actions.push({ label: '看自己的京都、大阪行程', uri: travelSite + '#day2' });
    }
  }
  return { title, lines, actions };
}
