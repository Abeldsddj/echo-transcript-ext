(() => {
  // The page can read postMessage too. Relay only identifiers, flags and dates.
  const channel = 'echo-vtt:1';
  const recent = new Map();
  const allowed = /^[\w:-][\w.:-]{0,399}$/;
  const fields = new Set(['data','lesson','lessons','group','medias','media','video','timing']);
  function project(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 12) return null;
    if (Array.isArray(obj)) return obj.slice(0, 2000).map(v => project(v, depth + 1));
    const result = {};
    for (const key of Object.keys(obj)) {
      if (fields.has(key)) result[key] = project(obj[key], depth + 1);
      else if (['id','lessonId','mediaId','mediaType','start','startTimeUTC'].includes(key) &&
        typeof obj[key] === 'string' && allowed.test(obj[key]) && !obj[key].startsWith('eyJ')) result[key] = obj[key];
      else if (['isProcessing','isAvailable','isFailed','isScheduled','hasVideo','hasAvailableVideo',
        'isHiddenDueToCaptions','hasMore'].includes(key) && typeof obj[key] === 'boolean') result[key] = obj[key];
    }
    return result;
  }
  function emit(data) {
    recent.set(data.section || data.lessonId, data);
    if (recent.size > 20) recent.delete(recent.keys().next().value);
    window.postMessage({ channel, data }, location.origin);
  }
  window.addEventListener('message', e => {
    if (e.source === window && e.origin === location.origin && e.data?.ready === channel) {
      for (const data of recent.values()) window.postMessage({ channel, data }, location.origin);
    }
  });
  function inspect(raw, body) {
    try {
      const url = new URL(raw);
      if (url.origin !== location.origin || !/\/syllabus|\/echoplayer\/|\/transcript|\.vtt$|captions/i.test(url.pathname)) return;
      const section = url.pathname.match(/\/section\/([^/]+)\/syllabus\b/i)?.[1];
      if (section) {
        if (!allowed.test(section)) return;
        if (!body) {
          if (!recent.has(section)) emit({ section });
          return;
        }
        body().then(json => {
          if (Array.isArray(json?.data)) emit({ section, syllabus: project(json) });
        }).catch(() => {});
        return;
      }
      const pair = url.pathname.match(/\/lessons\/([^/]+)\/medias?\/([a-f\d-]{36})\b/i);
      if (pair) {
        const lessonId = decodeURIComponent(pair[1]);
        if (allowed.test(lessonId)) emit({ lessonId, mediaId: pair[2] });
      }
    } catch {}
  }

  const originalFetch = window.fetch;
  window.fetch = function (...args) {
    const pending = Reflect.apply(originalFetch, this, args);
    pending.then(response => {
      if (!response.ok || response.redirected) return;
      inspect(response.url, async () => {
        if (!/json/i.test(response.headers.get('content-type'))) return;
        const reader = response.clone().body.getReader();
        const decoder = new TextDecoder();
        let size = 0, text = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return JSON.parse(text + decoder.decode());
          if ((size += value.length) > 12 * 1024 * 1024) {
            reader.cancel().catch(() => {});
            return;
          }
          text += decoder.decode(value, { stream: true });
        }
      });
    }).catch(() => {});
    return pending;
  };

  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      if (this.status === 200) inspect(this.responseURL, async () => {
        if (this.responseType === 'json') return this.response;
        if (this.responseText.length <= 12 * 1024 * 1024) return JSON.parse(this.responseText);
      });
    }, { once: true });
    return Reflect.apply(send, this, args);
  };
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) inspect(entry.name);
  }).observe({ type: 'resource', buffered: true });
})();
