const calendarWords = new Set(('winter autumn spring summer fall semester sem term trimester quarter year ' +
  'jan january feb february mar march apr april may jun june jul july aug august sep sept september ' +
  'oct october nov november dec december').split(' '));

export function courseCodes(name) {
  const codes = [];
  for (const [, word, digits, rest] of String(name).matchAll(/(?:^|[^a-z\d])([a-z]{2,9})[\s-]*(\d{4})(?!\d)((?:\s*\/\s*\d{4}(?!\d))*)/gi)) {
    if (word.length > 8 || calendarWords.has(word.toLowerCase())) continue;
    for (const n of [digits, ...(rest.match(/\d{4}/g) || [])]) codes.push(word.toUpperCase() + n);
  }
  return codes;
}

export function courseCode(name) {
  return courseCodes(name)[0] || '';
}

// Use the calendar date supplied by Echo. Do not convert it to the PC's timezone.
function monday(date) {
  const day = new Date(date.slice(0, 10) + 'T00:00:00Z');
  return day.getTime() / 86400000 - (day.getUTCDay() + 6) % 7;
}

export function weekNumber(date, first) {
  return Math.max(1, 1 + (monday(date) - monday(first)) / 7) || 1;
}

export function safePart(value, limit = 50) {
  let s = String(value || '').normalize('NFC')
    .replace(/[<>:"/\\|?*~\u0000-\u001f\u007f\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ').replace(/^[ .]+/, '');
  const trim = str => str.slice(0, limit).replace(/[\ud800-\udbff]$/, '').replace(/[ .]+$/, '');
  s = trim(s);
  if (/^(?:con|prn|aux|nul|conin\$|conout\$|(?:lpt|com)[1-9¹²³]) *(?:\.|$)/i.test(s)) s = trim('_' + s);
  return s || '未命名';
}

export function relativePath(course, item, first, used = []) {
  const dir = safePart(courseCode(course) || course);
  const week = item.date ? String(weekNumber(item.date, first || item.date)).padStart(2, '0') : '00';
  const stem = 'W' + week + '_' + (item.date || '日期未知') + '_' + (item.title || '课堂录像');
  const paths = new Set(used.map(p => p.toLowerCase()));
  for (let i = 1; ; i++) {
    const suffix = (i === 1 ? '' : '_' + i) + '.vtt';
    const path = 'EchoTranscripts/' + dir + '/' + safePart(stem, 90 - suffix.length) + suffix;
    if (!paths.has(path.toLowerCase())) return path;
  }
}
