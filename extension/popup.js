const $ = id => document.getElementById(id);
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
let latest = 0, shown = '';

function node(tag, text = '', className = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = className;
  return el;
}

const bad = c => c.failed + c.missing;
const reasons = {
  RATE_LIMIT: '学校服务器有点忙，过几分钟再试。',
  SERVER_ERROR: '学校服务器有点忙，过几分钟再试。',
  NETWORK: '网络不太稳定，检查网络后再试。',
  FORBIDDEN: '学校没有开放这门课的录像列表。'
};
const failed = c => c.error && c.error !== 'NO_LESSONS';

function clock(time) {
  const day = new Date(time).toDateString() === new Date().toDateString() ? {} : { month: 'numeric', day: 'numeric' };
  return new Date(time).toLocaleString('zh-CN', { ...day, hour: '2-digit', minute: '2-digit' });
}

function tip(c) {
  if (!c.enabled) return [];
  if (c.waitingSave || c.savePaused) return [c.savePaused ?
    '保存已取消。建议关闭「下载前询问」，再点「一键补抓」继续。' :
    '正在等浏览器保存文件。请处理保存窗口，或在下载设置里关闭「下载前询问」。', 'warn'];
  // Login and cooldown affect every course, so #notice already shows them once.
  if (c.retryAfter) return [];
  if (c.accessAfter) return ['这门课暂时无法访问，' + clock(c.accessAfter) + ' 后再试。其他课程照常同步。', 'warn'];
  if (c.paused) return $('notice').hidden ? ['请打开 Canvas 登录，或点一次 Class Recordings。', 'warn'] : [];
  if (c.error === 'NO_LESSONS') return ['暂时没有找到录像。' + ($('auto').checked ? '之后会自动再查。' : ''), ''];
  if (c.error) return [reasons[c.error] || '这次没能读到录像列表，请稍后再试。', 'warn'];
  if (bad(c) && !c.busy) return [bad(c) + ' 节没有保存好，点「一键补抓」重试。', 'warn'];
  if (c.paginated) return ['录像可能不止一页，请翻到后面几页看看。', ''];
  if (c.no_transcript) return ['无字幕的录像可能还在转写，开启自动同步后会定期复查。', ''];
  return [];
}

function card(c) {
  const el = node('article');
  if (c.enabled && c.done && c.online && !c.busy && !c.paused && !c.retryAfter && !c.waitingSave) {
    const again = node('button', '重下本课', 'again');
    again.onclick = () => {
      if (confirm('重新下载这门课的所有字幕？已有文件会保留，可能产生重复副本。')) update('redownload', c.key);
    };
    el.append(again);
  }
  const label = node('label', '', 'course');
  const check = node('input');
  check.type = 'checkbox';
  check.checked = c.enabled;
  check.dataset.key = c.key;
  check.onchange = () => update('course-enabled', c.key, check.checked);
  const name = node('span', c.name);
  name.title = c.name;
  label.append(check, name);
  el.append(label);
  if (!c.enabled) return el;
  if (!c.total && c.error !== 'NO_LESSONS') el.append(node('p', c.busy ? '正在查找录像…' : '等待同步', 'sub'));
  if (c.total) {
    const bar = node('div', '', 'bar');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', '已下载 ' + c.done + ' 节，共 ' + c.total + ' 节');
    for (const [name, value] of [['done', c.done], ['none', c.no_transcript], ['bad', bad(c)]]) {
      const part = node('span', '', name);
      part.style.width = value / c.total * 100 + '%';
      bar.append(part);
    }
    const list = node('p', '已下载 ' + c.done + '/' + c.total +
      (c.pending ? ' · 待下载 ' + c.pending : '') + (c.no_transcript ? ' · 无字幕 ' + c.no_transcript : '') +
      (bad(c) ? ' · 缺失/失败 ' + bad(c) : ''), 'sub');
    el.append(bar, list);
  }
  const [text, level] = tip(c);
  if (text) el.append(node('p', text, 'tip ' + level));
  return el;
}

function pill(text, level = '') {
  if ($('status').textContent !== text) $('status').textContent = text;
  $('status').className = 'pill ' + level;
}

function render({ autoSync, courses, syncing, syncError, cooling, lastSuccess }) {
  $('auto').checked = autoSync;
  $('auto').disabled = false;
  const current = courses.filter(c => c.currentTerm || c.current).sort((a,b) => Number(b.current) - Number(a.current));
  const others = courses.filter(c => !c.currentTerm && !c.current);
  const selected = courses.filter(c => c.enabled);
  const busy = syncing || selected.some(c => c.busy);
  const retry = selected.some(c => bad(c) || c.savePaused);
  const waiting = selected.some(c => c.waitingSave);
  if (waiting || selected.some(c => c.savePaused)) pill('等待保存', 'warn');
  else if (cooling || selected.some(c => c.retryAfter)) pill('冷却中', 'warn');
  else if (busy) pill('后台同步中', 'ok');
  else if (!autoSync) pill('自动同步已关闭');
  else if (syncError === 'LTI_NEEDS_INTERACTION') pill('需激活', 'warn');
  else if (syncError === 'CANVAS_LOGIN' || selected.some(c => c.paused && !c.accessAfter)) pill('需登录', 'warn');
  else if (syncError || retry || selected.some(failed)) pill('需检查', 'warn');
  else if (!selected.length) pill(lastSuccess ? '未选择课程' : '等待 Canvas');
  else if (selected.some(c => c.pending)) pill('待同步');
  else if (selected.some(c => c.no_transcript || !c.total || c.paginated)) pill('已检查');
  else pill('已是最新', 'ok');
  const until = Math.max(0, ...selected.map(c => c.retryAfter));
  const [notice, level] =
    cooling || until ? ['学校服务器有点忙，' + (until ? clock(until) + ' 后' : '过一会儿') + (autoSync ? '会自动继续。' : '可以再试。'), 'warn'] :
    busy ? [] :
    syncError === 'LTI_NEEDS_INTERACTION' ? ['请进 Canvas 任意一门课，点一次 Class Recordings。如果页面空白，就在新窗口打开它。', 'warn'] :
    syncError === 'CANVAS_LOGIN' ? ['请打开 Canvas 登录即可恢复。', 'warn'] :
    syncError === 'NETWORK' ? ['刚才没连上网络。联网后点「立即同步全部」。', 'warn'] :
    syncError ? ['这次没能读到选课信息，请打开一次 Class Recordings。', 'warn'] :
    !courses.length ? [lastSuccess ? '暂时没有发现课程，请打开一次 Class Recordings。' : '登录 Canvas，打开或刷新首页即可同步。', 'warn'] :
    !selected.length ? ['勾选想要字幕的课程，就会开始下载。', ''] :
    !autoSync && selected.some(c => c.pending) ? ['点「立即同步全部」接着下载。', ''] : [];
  $('notice').textContent = notice || '';
  $('notice').className = 'tip ' + (level || '');
  $('notice').hidden = !notice;
  $('scan').disabled = busy || cooling || waiting;
  $('scan').textContent = busy ? '正在同步…' : retry ? '一键补抓' : '立即同步全部';

  // Skip identical polls so scrolling, selection and screen readers are not disturbed.
  const next = JSON.stringify([autoSync, courses, !notice]);
  if (next === shown) return;
  // History stays folded unless there is nothing else to choose from.
  if (!shown && !current.length && others.length) $('others').open = true;
  shown = next;
  const focused = document.activeElement?.dataset?.key;
  $('current').replaceChildren(...current.map(card));
  $('others').hidden = !others.length;
  $('others-title').textContent = '其他课程（' + others.length + '）';
  $('others-list').replaceChildren(...others.map(card));
  if (focused) [...document.querySelectorAll('.course input')].find(el => el.dataset.key === focused)?.focus();
}

function say(text, warn = false) {
  $('message').textContent = text;
  $('message').className = warn ? 'warn' : '';
}

const unreadable = '暂时读不到同步状态。关掉这个窗口再打开试试，或检查磁盘空间。';
async function update(type = 'state', key, value = $('auto').checked) {
  const turn = ++latest;
  try {
    const state = await chrome.runtime.sendMessage({ type, key, tabId: tab?.id, value });
    if (turn !== latest) return;
    if (state.storageError) throw Error();
    render(state);
    if ($('message').textContent === unreadable) say('');
  } catch {
    if (turn !== latest) return;
    pill('读取失败', 'warn');
    say(unreadable, true);
  }
}
$('auto').onchange = () => update('auto');
$('scan').onclick = () => update('sync-all');
$('folder').onclick = () => chrome.downloads.showDefaultFolder();

async function diagnostics(copy) {
  try {
    const result = await chrome.runtime.sendMessage({ type: copy ? 'report' : 'export' });
    if (copy ? typeof result !== 'string' : !Number.isInteger(result)) throw Error();
    if (copy) await navigator.clipboard.writeText(result);
    say(copy ? '✓ 已复制，直接粘贴发给帮你排查的人就行。' : '✓ 报告已开始下载。');
  } catch { say(copy ? '没能复制，请改点「下载报告」。' : '没能下载，请检查浏览器的下载设置。', true); }
}
$('copy').onclick = () => diagnostics(true);
$('export').onclick = () => diagnostics(false);
update();
setInterval(() => update(), 1000);
