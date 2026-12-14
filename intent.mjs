// Intent classification for the LINE bot: whole classes, not per-sentence keywords.
// Order: fixed commands -> submission -> lookup/query -> (caller) known answers -> AI.

export const cleanInput = (value) => value.normalize('NFKC').replace(/\p{Cf}/gu, '').trim();
export const commandKey = (value) => cleanInput(value).replace(/[\s!?。！？，,：:、~～]+/gu, '');

const recommendationCommand = /^(?:#(?:景點推薦|推薦)|推薦景點|加入景點清單|加入清單)(?=\s|$)\s*/u;
const lookupCommand = /^#(?:查景點|查)(?=\s|$)\s*/u;
const typedMention = /^@(?:CZ旅遊小精靈|旅遊小精靈|小精靈)[\s:：]*/iu;

const travelSiteCommand = /^(?:#?(?:手札|網站|旅遊網站|開啟旅遊網站|行程網站)(?:謝謝|感謝|呢|嗎)?|(?:請|幫我)?(?:傳|給我|開|打開|看一下|看)?(?:手札|網站|旅遊網站|行程網站)(?:連結)?(?:給我|一下|呢|嗎|謝謝|感謝)?|連結(?:給我|一下|呢|嗎)?)$/u;
const helpCommand = /^(?:#|#?(?:請問|想問|可以告訴我)?(?:使用方式|使用方法|怎麼使用|怎麼用|如何使用|功能(?:清單|有哪些)?|有哪些功能|有什麼功能|可以做什麼|你會什麼|你能做什麼|指令(?:有哪些)?|有哪些指令|幫助|help|menu)(?:嗎|呢|啊|呀|是什麼)?)$/iu;

// Returns { text, save } for submission/lookup/query messages, or null for
// ordinary chat the bot should stay silent on. Real LINE mentions arrive as
// metadata; a hand-typed @name at the start counts as a query too.
export function parsePlaceRequest(msg) {
  const mentions = (msg.mention?.mentionees ?? [])
    .filter((mention) => mention.isSelf === true && Number.isSafeInteger(mention.index) && Number.isSafeInteger(mention.length))
    .sort((a, b) => b.index - a.index);
  let text = cleanInput(mentions.reduce(
    (body, mention) => body.slice(0, mention.index) + body.slice(mention.index + mention.length),
    msg.text
  ));
  if (recommendationCommand.test(text)) return { text: text.replace(recommendationCommand, ''), save: true };
  if (lookupCommand.test(text)) return { text: text.replace(lookupCommand, ''), save: false };
  if (mentions.length) return { text, save: false };
  if (typedMention.test(text)) {
    text = cleanInput(text.replace(typedMention, ''));
    if (recommendationCommand.test(text)) return { text: text.replace(recommendationCommand, ''), save: true };
    if (lookupCommand.test(text)) return { text: text.replace(lookupCommand, ''), save: false };
    return { text, save: false };
  }
  return null;
}

// 'help' | 'site' | null for short fixed-command messages. Accepts the raw
// message and the parsed query text so "#網站 謝謝" and "@小精靈 網站" work,
// while longer sentences that merely mention 手札/網站 stay queries.
export function fixedCommand(rawText, queryText) {
  for (const candidate of [rawText, queryText]) {
    if (!candidate) continue;
    const key = commandKey(candidate);
    if (!key || key.length > 14) continue;
    if (helpCommand.test(key)) return 'help';
    if (travelSiteCommand.test(key)) return 'site';
  }
  return null;
}

// Trip answers confident enough to reply without spending AI quota:
// flights, airport timing, meeting point, bus, routes, rain plans.
// Day chapters and clarifying questions still go to AI first (with this
// answer as fallback), since a specific question deserves a specific reply.
export function isStrongTripAnswer(answer) {
  return Boolean(answer) && typeof answer === 'object'
    && /航班|機場時間|集合|巴士|交通|雨天備案/u.test(answer.title ?? '');
}
