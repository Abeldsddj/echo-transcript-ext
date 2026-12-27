(async () => {
  chrome.runtime.sendMessage({ type: 'echo-visit', origin: location.origin }).catch(() => {});
  const load = name => import(chrome.runtime.getURL('lib/' + name + '.js'));
  const [parser, frame] = await Promise.all([load('echo-parser'), load('frame')]);
  const { pathId, sectionId, validId, isMedia, captionUrl, classroom, courseName } = parser;
  const syllabus = new Map(), media = new Map(), captions = new Map();
  let sniffed = '', previous = '', lastRoute = location.pathname, revision = 0;
  const lesson = () => pathId(location.pathname, 'lesson');
  function remember(lessonId, id) {
    if (validId(lessonId) && isMedia(id, lessonId) && !media.has(lessonId)) {
      media.set(lessonId, id.toLowerCase());
    }
  }
  function resource(raw) {
    try {
      const url = new URL(raw);
      const id = lesson();
      if (id && captionUrl(raw)) {
        if (!captions.has(id)) captions.set(id, new Set());
        if (captions.get(id).size < 3) captions.get(id).add(raw);
      } else if (url.origin === location.origin) {
        if (/\/syllabus\b/.test(url.pathname)) sniffed = pathId(url.pathname, 'section') || sniffed;
        remember(pathId(url.pathname, 'lessons'), pathId(url.pathname, 'medias?'));
      }
    } catch {}
  }
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) resource(entry.name);
  }).observe({ type: 'resource', buffered: true });

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== 'echo-vtt:1') return;
    const hint = event.data.data;
    if (!hint) return;
    if (validId(hint.section)) {
      sniffed = hint.section;
      if (Array.isArray(hint.syllabus?.data)) {
        syllabus.set(sniffed, hint.syllabus);
        revision++;
      }
    }
    remember(hint.lessonId, hint.mediaId);
  });
  window.postMessage({ ready: 'echo-vtt:1' }, location.origin);

  function context() {
    if (lastRoute !== location.pathname) {
      lastRoute = location.pathname;
      sniffed = '';
      captions.clear();
    }
    const lessonId = lesson();
    const section = sectionId(location.href, document, sniffed);
    if (!section && !lessonId) return null;
    if (lessonId && !media.has(lessonId)) {
      remember(lessonId, new URL(location.href).searchParams.get('mediaId') || pathId(location.pathname, 'medias?'));
      remember(lessonId, document.querySelector('[data-media-id]')?.getAttribute('data-media-id'));
      if (!media.has(lessonId)) {
        for (const script of document.scripts) {
          if (script.src || !script.textContent.includes('echoPlayerV2FullApp')) continue;
          const room = classroom(script.textContent, lessonId);
          remember(lessonId, room.ids[0]);
          for (const url of room.captions) resource(url);
        }
      }
    }
    return {
      section, lessonId, mediaId: media.get(lessonId) || '', iframe: window !== window.top,
      key: location.hostname + '/' + (section || 'player/' + lessonId)
    };
  }

  let heartbeat = 0, busy = false, playerSince = 0, playerKey = '';
  function announce(force = false) {
    if (!chrome.runtime?.id) return clearInterval(timer);
    const ctx = context();
    if (ctx?.lessonId && !ctx.section) {
      if (playerKey !== ctx.key) {
        playerKey = ctx.key;
        playerSince = Date.now();
      }
      if (Date.now() - playerSince < 2500) return;
    } else playerKey = '';
    const rows = document.querySelectorAll('[data-test-lessonid],[data-lesson-id],[data-lessonid]');
    const signature = JSON.stringify([ctx, rows.length, revision, captions.get(ctx?.lessonId)?.size]);
    if (!force && previous === signature && (!ctx || Date.now() - heartbeat < (busy ? 15000 : 45000))) return;
    heartbeat = Date.now();
    const changed = signature !== previous;
    previous = signature;
    chrome.runtime.sendMessage({ type: 'hello', ctx, changed, name: ctx ? courseName(null, document) : '' })
      .catch(() => { previous = ''; });
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message.type !== 'job') return;
    const ctx = context();
    const deadline = Math.min(message.deadline ?? Infinity, Date.now() + 90000);
    const active = () => Date.now() < deadline && ctx && ctx.key === message.key && context()?.key === ctx.key && lesson() === ctx.lessonId;
    if (!active()) { respond({ error: 'FRAME_GONE' }); return; }
    const traces = [];
    const get = frame.requester(location.origin, traces, active, deadline);
    const item = message.row;
    const hints = item && {
      section: ctx.section,
      mediaId: media.get(item.lessonId),
      captions: (!item.mediaId || item.mediaId === media.get(item.lessonId)) ? captions.get(item.lessonId) : undefined
    };
    busy = true;
    const task = item ? frame.retrieve(get, item, hints) : frame.scan(get, ctx, document, syllabus.get(ctx.section));
    task.then(result => respond(active() ? { ...result, traces } : { error: 'FRAME_GONE' }))
      .catch(error => respond({ error: error.message, retryAfter: error.retryAfter, traces }))
      .finally(() => { busy = false; });
    return true;
  });
  const timer = setInterval(announce, 1500);
  window.addEventListener('pagehide', () => {
    if (chrome.runtime?.id) chrome.runtime.sendMessage({ type: 'bye' }).catch(() => {});
  });
  window.addEventListener('pageshow', () => announce(true));
  announce(true);
})();
