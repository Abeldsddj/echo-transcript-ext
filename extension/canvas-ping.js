chrome.runtime.sendMessage({ type: 'canvas-visit', origin: location.origin }).catch(() => {});
