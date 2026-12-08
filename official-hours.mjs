const publicSource = 'https://www.tsutenkaku.co.jp/annai/';
const towerHours = /一般展望台\s*(\d{1,2}:\d{2})\s*[~〜–-]\s*(\d{1,2}:\d{2})\s*\(\s*最終入場\s*(\d{1,2}:\d{2})\s*\)/u;
const jst = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit',
});

function requestedDay(message, now) {
  const current = jst.format(now).slice(0, 10);
  const year = current.slice(0, 4);
  const input = message.normalize('NFKC');
  const date = input.match(/(?:(\d{4})\s*(?:年|\/|-)\s*)?(\d{1,2})\s*(?:月|\/|-)\s*(\d{1,2})(?:日|號)?(?!\d)/u);
  if (date) {
    const [y, m, d] = [Number(date[1] || year), Number(date[2]), Number(date[3])];
    const stamp = new Date(Date.UTC(y, m - 1, d));
    return stamp.getUTCFullYear() === y && stamp.getUTCMonth() === m - 1 && stamp.getUTCDate() === d
      ? stamp.toISOString().slice(0, 10) : null;
  }
  const offset = /後天/u.test(input) ? 2 : /明天|明日/u.test(input) ? 1 : 0;
  if (!offset) return current;
  const stamp = new Date(current + 'T00:00:00Z');
  stamp.setUTCDate(stamp.getUTCDate() + offset);
  return stamp.toISOString().slice(0, 10);
}

export function parseTowerHours(html, day) {
  const text = html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').normalize('NFKC').replace(/\s+/g, ' ');
  const headings = [...text.matchAll(/\[\s*(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日[^\]]{0,35}\]/gu)];
  const dates = headings.map((item) => item[1] + '-' + item[2].padStart(2, '0') + '-' + item[3].padStart(2, '0'));
  const index = dates.indexOf(day);
  const section = index < 0
    ? text.slice(0, headings[0]?.index ?? text.length)
    : text.slice(headings[index].index + headings[index][0].length, headings[index + 1]?.index ?? text.length);
  const match = section.match(towerHours);
  if (!match) return null;
  return { start: match[1], end: match[2], last: match[3], special: index >= 0 };
}

export async function lookupOfficialHours(place, message, request = fetch, now = new Date()) {
  if (place.id !== 'tsutenkaku') return '';
  const day = requestedDay(message, now);
  if (!day) return '你給的日期無效，請再傳一次明確日期，例如 12/25。';
  try {
    const response = await request(publicSource, { redirect: 'error', signal: AbortSignal.timeout(5500) });
    if (!response.ok) throw new Error('Official page unavailable');
    const schedule = parseTowerHours(await response.text(), day);
    if (!schedule) {
      return '我已開啟官網，但未能從公告確認 ' + day + ' 的一般展望台時間。請查看下方官方頁。';
    }
    const type = schedule.special ? '官網公告的特殊營業' : '官網一般營業，未找到當日個別公告';
    return day + '（日本時間）｜' + type + '\n一般展望台 ' + schedule.start + '–' + schedule.end
      + '，最後入場 ' + schedule.last + '。\n查詢時間：' + jst.format(now) + '（日本時間）';
  } catch {
    return '目前連不上通天閣官網，無法確認 ' + day + ' 的開放時間。可點下方官網再查。';
  }
}
