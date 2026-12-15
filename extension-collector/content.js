// content.js — мост между попапом и страницей.
// Никаких сетевых запросов: только чтение уже отрисованного DOM по запросу пользователя.
(function () {
  'use strict';

  if (window.__msCollectorReady) { return; }
  window.__msCollectorReady = true;

  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message || message.type !== 'MS_COLLECT') { return; }
    try {
      var result = MS_COLLECTOR.parsePage(document, location.href);
      sendResponse({
        ok: true,
        platform: result.platform,
        kind: result.kind,
        rows: result.rows,
        warnings: result.warnings || []
      });
    } catch (error) {
      sendResponse({ ok: false, error: (error && error.message) || 'Не удалось прочитать страницу' });
    }
    return true;
  });
})();
