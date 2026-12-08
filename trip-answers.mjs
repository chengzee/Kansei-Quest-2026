export const travelSite = 'https://kansai-quest-2026.onrender.com/';

export const tripDays = [
  {
    title: '12/24｜初入大阪',
    lines: ['07:00 桃園起飛，10:25 抵達關西機場。', '14:00 道頓堀みつる總本店已訂位，之後自由逛道頓堀或心齋橋。'],
  },
  {
    title: '12/25｜京都探索',
    lines: ['建議 08:30–09:00 出門。主要安排清水寺、東山古街與祇園散步。', '高台寺或建仁寺是備案。午餐尚未決定；晚間可留京都或返回大阪。'],
  },
  {
    title: '12/26｜勝尾寺與梅田',
    lines: ['上午勝尾寺，下午梅田分組購物；晚上可到梅田或天滿用餐。', '大阪城與歷史博物館是勝尾寺的替代方案。'],
  },
  {
    title: '12/27｜臨空城與回程',
    lines: ['如果接送和行李寄放都順利，可先逛臨空城 Outlet。', '11:45 建議集合取行李，12:00 前離開，最晚 12:55 抵達關西機場 T1。GK055 14:55 起飛。'],
  },
];

const dayWords = { '一': 1, '二': 2, '三': 3, '四': 4 };
const jstDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', dateStyle: 'short' });
const airportWords = /機場|航廈|桃園|TPE|KIX|GK055|IT210/iu;
const routeWords = /怎麼去|怎去|怎麼走|怎麼到|怎麼搭|要怎麼|如何前往|交通|搭什麼|搭哪|在哪搭|哪裡搭|幾號|路線/u;
const timeWords = /幾點|何時|時間|最晚|多久|提前/u;
const busWords = /巴士|公車|30\s*系統|末班|下一班|下班車/u;
const planWords = /行程|安排|去哪|去什麼|去哪裡|玩什麼|怎麼玩|有什麼活動/u;
const rainWords = /下雨|雨天|遇雨|大雨|雨勢|雨備|雨很大/u;
const rainPlans = [
  ['若下雨，保留 14:00 道頓堀みつる總本店的訂位。', '餐後改逛有遮棚的心齋橋筋商店街，戶外拍照和支線景點視雨勢取捨。'],
  ['若雨勢小，保留清水寺或祇園其中一區，縮短東山古街散步。', '若雨勢大，可改以建仁寺參觀和室內午餐為主，必要時搭短程計程車，也可提早回大阪。'],
  ['如果雨勢大，上午可把勝尾寺換成室內的大阪歷史博物館，大阪城戶外散步視雨勢省略。', '也可直接去梅田，從 LINKS UMEDA、大丸梅田等室內商場選一兩處分組逛。晚餐照原計畫在梅田或天滿選。'],
  ['小雨且接送、寄放行李都順利時，可保留臨空城 Outlet，取消海岸散步。', '如果雨大或移動不便，直接去關西機場。最晚 12:55 抵達 T1，GK055 14:55 起飛。'],
];

function chapter(day) {
  return {
    ...tripDays[day - 1],
    actions: [{ label: '看當天完整行程', uri: travelSite + '#day' + day }],
  };
}

function requestedDay(text, now) {
  const ordinal = text.match(/(?:第|day\s*)\s*([1-4一二三四])(?:\s*天)?/iu)?.[1];
  if (ordinal) return dayWords[ordinal] || Number(ordinal);
  const date = text.match(/12\s*(?:\/|-|月)\s*(2[4-7])(?:日|號)?(?!\d)/u);
  if (date) return Number(date[1]) - 23;
  const relative = text.match(/今天|明天|明日|後天/u)?.[0];
  if (!relative) return 0;
  const stamp = new Date(jstDay.format(now) + 'T00:00:00Z');
  const offset = relative === '今天' ? 0 : relative === '後天' ? 2 : 1;
  stamp.setUTCDate(stamp.getUTCDate() + offset);
  const day = stamp.toISOString().slice(0, 10);
  return /^2026-12-2[4-7]$/u.test(day) ? Number(day.slice(-2)) - 23 : -1;
}

export function answerTrip(input, now = new Date()) {
  const text = input.normalize('NFKC');
  const day = requestedDay(text, now);
  if (rainWords.test(text) && !/預報|降雨機率|會下雨嗎|會不會下雨/u.test(text)) {
    const rainDay = day > 0 ? day : /京都|清水寺|祇園/u.test(text) ? 2
      : /勝尾寺|梅田/u.test(text) ? 3 : /臨空城|回程|Outlet/iu.test(text) ? 4
      : /道頓堀|心齋橋/u.test(text) ? 1 : 0;
    if (rainDay) {
      const plan = chapter(rainDay);
      return { ...plan, title: plan.title + '雨天備案', lines: rainPlans[rainDay - 1] };
    }
    return '你想查哪一天的雨天備案？可以直接問「第三天下雨怎麼調整？」。';
  }
  if (airportWords.test(text) && timeWords.test(text)) {
    if (/去程|出發|桃園起飛|IT210/iu.test(text) || day === 1) return {
      title: '12/24｜去程航班',
      lines: ['IT210 預定 07:00 從桃園起飛，10:25 抵達關西機場。時間為各地當地時間。'],
      actions: [{ label: '看去程安排', uri: travelSite + '#day1' }],
    };
    if (/回程|回台|回家|GK055/iu.test(text) || day === 4) return {
      title: '12/27｜回程機場時間',
      lines: ['最晚 12:55 抵達關西機場 T1。GK055 預定 14:55 起飛，17:15 抵達桃園 T1。', '若先去臨空城 Outlet，建議 11:45 集合取行李，12:00 前離開。'],
      actions: [{ label: '看回程安排', uri: travelSite + '#day4' }],
    };
    return '你要查 12/24 去程航班，還是 12/27 回程到機場的時間？';
  }

  if (/集合|取行李|領行李/u.test(text) && timeWords.test(text)) {
    if (day === 4 || /回程|臨空城|Outlet/iu.test(text)) return {
      title: '12/27｜臨空城集合',
      lines: ['手札建議 11:45 集合取行李、12:00 前離開 Outlet，最晚 12:55 抵達關西機場 T1。'],
      actions: [{ label: '看當天行程', uri: travelSite + '#day4' }],
    };
    return '你指哪天、在哪裡集合？如果是 12/27 臨空城，手札建議 11:45 集合取行李。';
  }

  if (/勝尾寺|箕面萱野/u.test(text)) {
    if (busWords.test(text) && /下一班|下班車|末班|幾點|班表|班次|時間/u.test(text)) return {
      title: '勝尾寺｜阪急巴士 30 系統',
      lines: ['目前無法確認即時下一班及延誤。可點開目前所在方向的官方班表，按日本時間查看。'],
      actions: [
        { label: '箕面萱野 → 勝尾寺', uri: 'https://katsuo-ji-temple.or.jp/access/index.php' },
        { label: '勝尾寺 → 箕面萱野', uri: 'https://transfer-cloud.navitime.biz/hankyubus/courses/timetables?busstop=00021026&timetable-id=132702' },
      ],
    };
    if (routeWords.test(text)) return {
      title: '勝尾寺｜手札交通',
      lines: ['從小路站出發：搭千日前線到難波，轉御堂筋線直通箕面萱野。', '到箕面萱野後，從北側交通廣場 8 號乘車處搭阪急巴士 30 系統。'],
      actions: [{ label: '勝尾寺官方交通', uri: 'https://katsuo-ji-temple.or.jp/access/index.php' }],
    };
  }

  if (/京都|祇園/u.test(text) && routeWords.test(text)) return {
    title: '京都｜手札交通',
    lines: ['從小路站出發：小路 → 日本橋 → 北濱 → 京阪祇園四條。日本橋轉堺筋線，北濱轉京阪電車。'],
    actions: [{ label: '看手札交通與行程', uri: travelSite + '#day2' }],
  };
  if (planWords.test(text)) {
    if (day > 0) return chapter(day);
    if (day < 0) return '這趟旅行是 12/24–12/27。你可以問「12/25 去哪？」或「第二天玩什麼？」。';
    if (/京都/u.test(text)) return chapter(2);
    if (/勝尾寺|梅田/u.test(text)) return chapter(3);
    if (/回程|臨空城/u.test(text)) return chapter(4);
    if (/道頓堀|心齋橋/u.test(text)) return chapter(1);
    return '你想查哪一天？可以直接問「12/25 去哪？」或「第二天玩什麼？」。傳 #手札也能開啟完整行程。';
  }
  return null;
}
