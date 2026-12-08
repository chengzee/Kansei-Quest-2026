import { travelSite } from './trip-answers.mjs';

const handbookSections = /^(?:overview|day[1-4]|appendix)$/u;
const cacheTime = 60 * 60 * 1000;
const entities = { amp: '&', quot: '"', apos: "'", nbsp: ' ', gt: '>', lt: '<' };

function readable(html) {
  return html.replace(/<\/(?:p|li|tr|h[1-6]|summary|div)>/giu, '\n')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&(?:amp|quot|apos|nbsp|gt|lt);/gu, (match) => entities[match.slice(1, -1)])
    .split('\n').map((line) => line.replace(/\s+/gu, ' ').trim()).filter(Boolean);
}

export function readHandbook(html) {
  const cleanHtml = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu, '');
  const records = [];
  for (const section of cleanHtml.matchAll(/<section\b[^>]*\bid="([\w-]+)"[^>]*>([\s\S]*?)<\/section>/giu)) {
    const [, sectionId, body] = section;
    if (!handbookSections.test(sectionId)) continue;
    const heading = body.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/iu)?.[1] ?? '';
    const blocks = sectionId === 'appendix' ? [...body.matchAll(/<details\b([^>]*)>([\s\S]*?)<\/details>/giu)] : [[null, '', body]];
    for (const [, attributes, block] of blocks) {
      const fragment = attributes.match(/\bid="([\w-]+)"/u)?.[1] ?? sectionId;
      const summary = sectionId === 'appendix' ? block.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/iu)?.[1] : '';
      const name = readable(summary || heading).join(' ') || '公開手札';
      const lines = readable(block);
      let description = '';
      for (const line of lines.flatMap((entry) => entry.match(/.{1,640}(?:\s|$)|.{1,640}/gu) ?? [])) {
        if (description && description.length + line.length + 1 > 650) {
          records.push({ id: 'handbook-' + records.length, name, description, source: travelSite + '#' + fragment });
          description = '';
        }
        description += (description ? ' ' : '') + line.trim();
      }
      if (description) records.push({ id: 'handbook-' + records.length, name, description, source: travelSite + '#' + fragment });
    }
  }
  return records;
}

export function createHandbookLoader(request) {
  let records = [];
  let refreshAt = 0;
  let pending;
  return async () => {
    if (Date.now() < refreshAt) return records;
    pending ??= Promise.resolve().then(async () => {
      try {
        const response = await request(travelSite, { redirect: 'error', signal: AbortSignal.timeout(3500) });
        if (!response.ok) throw new Error('Handbook unavailable');
        const next = readHandbook((await response.text()).slice(0, 250_000));
        if (!next.length) throw new Error('Handbook sections unavailable');
        records = next;
        refreshAt = Date.now() + cacheTime;
      } catch {
        refreshAt = Date.now() + 60_000;
      } finally {
        pending = undefined;
      }
      return records;
    });
    return pending;
  };
}
