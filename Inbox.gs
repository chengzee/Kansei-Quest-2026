function doPost(event) {
  let lock;
  try {
    const entry = JSON.parse(event.postData.contents);
    const config = PropertiesService.getScriptProperties();
    const secret = config.getProperty('INBOX_SECRET');
    if (!secret || entry.secret !== secret || typeof entry.id !== 'string') {
      return json_({ ok: false });
    }
    const reserveAi = entry.action === 'reserve-ai';
    if (!(reserveAi ? /^ai:[a-f0-9]{64}$/ : /^[A-Za-z0-9_-]{1,100}$/).test(entry.id)) {
      return json_({ ok: false });
    }
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    if (reserveAi) return json_(reserveAiRequest_(config, entry.id));
    const sheet = SpreadsheetApp.openById(config.getProperty('SHEET_ID')).getSheetByName('LINE 投稿');
    const last = sheet.getLastRow();
    if (!last) sheet.appendRow(['事件', '收到時間', '景點與連結', '圖片']);
    if (last > 1 && sheet.getRange(2, 1, last - 1, 1).createTextFinder(entry.id).matchEntireCell(true).findNext()) {
      return json_({ ok: true });
    }
    let imageUrl = '';
    if (entry.image) {
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[entry.image.mime];
      if (!ext) return json_({ ok: false });
      const folder = DriveApp.getFolderById(config.getProperty('IMAGE_FOLDER_ID'));
      const name = entry.id + '.' + ext;
      const previous = folder.getFilesByName(name);
      const image = previous.hasNext() ? previous.next() : folder.createFile(
        Utilities.newBlob(Utilities.base64Decode(entry.image.base64), entry.image.mime, name)
      );
      imageUrl = image.getUrl();
    }
    const safeText = "'" + String(entry.text || '');
    sheet.appendRow([entry.id, new Date(entry.timestamp), safeText, imageUrl]);
    return json_({ ok: true });
  } catch (_) {
    return json_({ ok: false });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}
function reserveAiRequest_(config, id) {
  const day = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  const previous = JSON.parse(config.getProperty('AI_USAGE_V1') || '{}');
  const total = previous.total || 0;
  const seen = previous.day === day ? previous.seen || [] : [];
  if (seen.includes(id)) return { ok: true, allowed: false, reason: 'duplicate' };
  if (seen.length >= 30 || total >= 150) return { ok: true, allowed: false, reason: 'limit' };
  config.setProperty('AI_USAGE_V1', JSON.stringify({ day, total: total + 1, seen: seen.concat(id) }));
  return { ok: true, allowed: true };
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
