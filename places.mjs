import { itineraryPlaces } from './itinerary-places.mjs';

const places = [
  {
    id: 'katsuoji', name: '勝尾寺', aliases: ['勝尾寺', 'Katsuo-ji', 'Katsuoji'],
    address: '大阪府箕面市粟生間谷2914-1',
    description: '箕面山中的祈福寺院，以勝運達摩與庭園聞名。可在箕面萱野站轉乘往勝尾寺的巴士。',
    hours: '依平日、週末及活動調整，行前查官網。',
    source: 'https://katsuo-ji-temple.or.jp/',
  },
  {
    id: 'kiyomizu', name: '清水寺', aliases: ['清水寺', 'Kiyomizu-dera', 'Kiyomizudera'],
    address: '京都府京都市東山區清水一丁目294',
    description: '京都東山的寺院，可順路步行到二年坂、三年坂。',
    hours: '開放時間依日期及活動調整，行前查官網。',
    source: 'https://www.kiyomizudera.or.jp/',
  },
  {
    id: 'kuro-mon', name: '黑門市場', aliases: ['黑門市場', '黒門市場', 'Kuromon Market'],
    address: '大阪府大阪市中央區日本橋一至二丁目一帶',
    description: '日本橋站旁的市場，可安排在道頓堀午餐前後逛小吃和採買。',
    hours: '各店營業時間不同。',
    source: 'https://kuromon.com/',
  },
  {
    id: 'namba-yasaka', name: '難波八阪神社', aliases: ['難波八阪神社', '難波八坂神社', 'Namba Yasaka Shrine'],
    address: '大阪府大阪市浪速區元町2丁目9-19',
    description: '以獅子殿聞名，可在第一天有空檔時從難波步行前往。',
    hours: '行前查官網，並預留參拜時間。',
    source: 'https://nambayasaka.jp/',
  },
  {
    id: 'tsutenkaku', name: '通天閣', aliases: ['通天閣', '通天阁', 'Tsutenkaku'],
    address: '大阪市浪速區惠美須東1-18-6',
    description: '大阪新世界的展望塔。可依時間選擇一般展望台，或到周邊散步。',
    hours: '一般展望台的開放及最後入場時間以官網公告為準。',
    source: 'https://www.tsutenkaku.co.jp/annai/',
  },
  {
    id: 'sky', name: '梅田空中庭園', aliases: ['梅田空中庭園', '梅田スカイビル', 'Umeda Sky Building', 'Kuchu Teien'],
    address: '大阪府大阪市北區大淀中1丁目1-88',
    description: '梅田藍天大廈的展望台，可安排在梅田購物後看夕陽或夜景。',
    hours: '通常 09:30–22:30，最後入場 22:00。特殊營業日查官網。',
    source: 'https://www.skybldg.co.jp/observatory/information/',
  },
  {
    id: 'rinku', name: '臨空城 Outlet', aliases: ['臨空城 Outlet', 'Rinku Premium Outlets', 'りんくうプレミアム'],
    address: '大阪府泉佐野市りんくう往来南3-28',
    description: '臨空城站附近的購物中心，適合回程航班前購物。先確認行李寄放和抵達機場的時間。',
    hours: '通常 10:00–20:00，個別店鋪與特殊日期查官網。',
    source: 'https://www.premiumoutlets.co.jp/cht/rinku/',
  },
];

const umeda = {
  id: 'umeda', name: '梅田', kind: 'area', aliases: ['梅田', 'Umeda'],
  address: '大阪府大阪市北區，從 JR 大阪站出發',
  destination: 'Osaka Station, Osaka',
  description: '北側：Grand Front Osaka、LINKS UMEDA。南側：大丸梅田。想看夜景可查「梅田空中庭園」。',
  hours: '各商場與店鋪的營業時間不同，可查個別場所。',
  source: 'https://osakastationcity.com/',
  sourceLabel: '大阪站資訊',
  navigationLabel: '導航到 JR 大阪站',
};

const normalize = (value) => value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, '');
const normalizeUrl = (url) => {
  try { return decodeURIComponent(url.replaceAll('+', ' ')); }
  catch { return url; }
};

const catalog = [...places, umeda, ...itineraryPlaces].map((place) => ({
  ...place,
  searchNames: [...new Set(place.aliases.map(normalize))],
  exactNames: (place.exactAliases ?? []).map(normalize),
}));

function findNameMatches(readable) {
  const matches = [];
  for (const place of catalog) {
    const names = place.exactNames.includes(readable) ? [...place.searchNames, readable] : place.searchNames;
    for (const name of names) {
      for (let start = readable.indexOf(name); start !== -1; start = readable.indexOf(name, start + name.length)) {
        matches.push({ place, start, end: start + name.length });
      }
    }
  }
  const visible = matches.filter((match) => !matches.some((other) =>
    other.place !== match.place && other.start <= match.start && other.end >= match.end
    && other.end - other.start > match.end - match.start));
  return [...new Set(visible.map(({ place }) => place))];
}

function searchTerms(text) {
  const terms = new Set();
  const words = text.normalize('NFKC').toLowerCase().match(/[a-z0-9]{2,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2,}/gu) ?? [];
  for (const word of words) {
    if (/^[a-z0-9]+$/u.test(word)) terms.add(word);
    else for (let i = 0; i + 1 < word.length; i++) terms.add(word.slice(i, i + 2));
  }
  return terms;
}

const placeIndex = catalog.map((place) => ({
  place,
  terms: searchTerms([place.name, ...place.aliases, place.address, place.description, place.hours].filter(Boolean).join(' ')),
}));
const termFrequency = new Map();
for (const { terms } of placeIndex) {
  for (const term of terms) termFrequency.set(term, (termFrequency.get(term) ?? 0) + 1);
}

export function findHandbookContext(question, records = []) {
  const text = question.slice(0, 2000).replace(/https?:\/\/\S+/giu, '');
  const named = findNameMatches(normalize(text.replaceAll('八版神社', '八坂神社')));
  const terms = [...searchTerms(text)].filter((term) => (termFrequency.get(term) ?? 0) <= placeIndex.length / 6);
  const publicIndex = records.map((place) => ({ place, terms: searchTerms(place.name + ' ' + place.description) }));
  const related = [...placeIndex, ...publicIndex].map(({ place, terms: indexed }) => {
    const matches = terms.filter((term) => indexed.has(term));
    const score = matches.reduce((sum, term) => sum + Math.log1p(placeIndex.length / (termFrequency.get(term) ?? 1)), 0);
    return { place, score: matches.length >= 2 ? score : 0 };
  }).filter(({ place, score }) => score && !named.includes(place)).sort((a, b) => b.score - a.score);
  return { named: named.slice(0, 8), related: related.slice(0, 8).map(({ place }) => place) };
}

export function resolvePlace({ text = '', imageText = '' }) {
  const query = normalize(normalizeUrl(text)).replace(/^(?:(?:請|幫我)介紹(?:一下)?|介紹(?:一下)?|認識一下)/u, '');
  const readable = normalize((normalizeUrl(text) + ' ' + imageText).replaceAll('二三年坂', '二年坂 三年坂'));
  const yasakaTypo = readable.includes('八版神社');
  let candidates = findNameMatches(readable.replaceAll('八版神社', '八坂神社'));
  if (!candidates.length) {
    const uri = text.match(/https:\/\/\S+/u)?.[0];
    if (uri) candidates = catalog.filter((place) => place.source === uri && place.sourceLabel !== '查看手札');
  }
  const parentPlaces = { osaka: '大阪', kyoto: '京都' };
  candidates = candidates.filter((place) => !parentPlaces[place.id] || !candidates.some((other) =>
    other !== place && !parentPlaces[other.id] && other.address.includes(parentPlaces[place.id])));
  const umedaTypo = !candidates.length && readable.includes('梅天');
  if (umedaTypo) candidates = [umeda];
  if (candidates.length !== 1) return { candidates: candidates.map(({ name }) => name) };

  const { id, name, address, description, hours, source, kind, sourceLabel, navigationLabel, destination } = candidates[0];
  return {
    direct: !imageText && (umedaTypo ? query === '梅天'
      : [...candidates[0].searchNames, ...candidates[0].exactNames].includes(query.replaceAll('八版神社', '八坂神社'))),
    place: {
      id, name, address, description, source, kind, sourceLabel, navigationLabel,
      hours: hours || '手札未收錄確認時間；請查來源或當日公告。',
      navigation: 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(destination || name + ' ' + address),
    },
    hint: umedaTypo ? '你可能是指「梅田」。' : yasakaTypo && id === 'yasaka-shrine' ? '你可能是指京都的「八坂神社」。' : '',
  };
}

export function cardText({ name, address, description, hours, source, navigation }) {
  return [name, '地點：' + address, '簡介：' + description, '營業時間：' + hours, 'Google 導航：' + navigation, '來源：' + source].join('\n');
}
