// popup.js — интерфейс сборщика: собрать со страницы, дополнить вручную, выгрузить CSV.
(function () {
  'use strict';

  var STORAGE_ROWS = 'ms_collector_rows';
  var STORAGE_SETTINGS = 'ms_collector_settings';

  var statusEl = document.getElementById('status');
  var listEl = document.getElementById('list');
  var commandStatusEl = document.getElementById('command-status');
  var dateEl = document.getElementById('date');

  var rows = [];
  var settings = { price: '', rate: '', logi: '', ads: '', cost: '' };

  function setStatus(text, isError) {
    statusEl.textContent = text || '';
    statusEl.className = 'status' + (isError ? ' is-error' : '');
  }

  function isoToday() {
    var now = new Date();
    var month = String(now.getMonth() + 1).padStart(2, '0');
    var day = String(now.getDate()).padStart(2, '0');
    return now.getFullYear() + '-' + month + '-' + day;
  }

  function csvDate() {
    var parts = String(dateEl.value || isoToday()).split('-');
    return parts.length === 3 ? parts[2] + '.' + parts[1] + '.' + parts[0] : '';
  }

  function money(value) {
    return value ? new Intl.NumberFormat('ru-RU').format(Math.round(value)) + ' ₽' : '—';
  }

  function save() {
    var payload = {};
    payload[STORAGE_ROWS] = rows;
    payload[STORAGE_SETTINGS] = settings;
    try { chrome.storage.local.set(payload); } catch (error) { /* попап может закрыться */ }
  }

  function render() {
    listEl.innerHTML = '';
    if (!rows.length) {
      var empty = document.createElement('div');
      empty.className = 'hint';
      empty.textContent = 'Пока пусто: откройте выдачу WB или Ozon и нажмите «Собрать».';
      listEl.appendChild(empty);
      return;
    }

    rows.forEach(function (row, index) {
      var item = document.createElement('div');
      item.className = 'item';

      var info = document.createElement('div');
      var title = document.createElement('b');
      title.textContent = row.shop || 'магазин не указан';
      var details = document.createElement('span');
      var parts = [money(row.price)];
      if (row.delivery) { parts.push(row.delivery); }
      if (row.rating) { parts.push('★ ' + String(row.rating).replace('.', ',')); }
      if (row.reviews) { parts.push(row.reviews + ' отз.'); }
      details.textContent = parts.join(' · ');
      info.appendChild(title);
      info.appendChild(document.createElement('br'));
      info.appendChild(details);

      var del = document.createElement('button');
      del.className = 'del';
      del.type = 'button';
      del.title = 'Удалить строку';
      del.textContent = '✕';
      del.addEventListener('click', function () {
        rows.splice(index, 1);
        save();
        render();
      });

      item.appendChild(info);
      item.appendChild(del);
      listEl.appendChild(item);
    });
  }

  function mergeRows(incoming) {
    rows = MS_COLLECTOR.dedupe(rows.concat(incoming || []));
    save();
    render();
  }

  // Страница могла быть открыта до установки расширения — тогда content script не внедрён.
  function injectAndRetry(tabId, callback) {
    if (!chrome.scripting || !chrome.scripting.executeScript) { callback(null); return; }
    chrome.scripting.executeScript({
      target: { tabId: tabId },
      files: ['selectors.js', 'collect.js', 'content.js']
    }, function () {
      if (chrome.runtime.lastError) { callback(null); return; }
      chrome.tabs.sendMessage(tabId, { type: 'MS_COLLECT' }, function (response) {
        callback(chrome.runtime.lastError ? null : response);
      });
    });
  }

  function handleResponse(response) {
    if (!response || !response.ok) {
      setStatus((response && response.error) || 'Не удалось прочитать страницу.', true);
      return;
    }

    var incoming = (response.rows || []).map(function (row) {
      row.date = row.date || csvDate();
      return row;
    });
    mergeRows(incoming);

    var text = 'Собрано строк: ' + incoming.length + (response.kind === 'card' ? ' (карточка товара)' : ' (выдача)');
    if (response.warnings && response.warnings.length) { text += '. ' + response.warnings.join(' '); }
    setStatus(text, incoming.length === 0);
  }

  document.getElementById('collect').addEventListener('click', function () {
    setStatus('Читаем страницу…');
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      var tab = tabs && tabs[0];
      if (!tab || !tab.id) { setStatus('Не нашли активную вкладку.', true); return; }

      chrome.tabs.sendMessage(tab.id, { type: 'MS_COLLECT' }, function (response) {
        if (chrome.runtime.lastError || !response) {
          injectAndRetry(tab.id, function (retry) {
            if (!retry || !retry.ok) {
              setStatus('Откройте страницу Wildberries или Ozon и обновите её (F5), потом нажмите «Собрать».', true);
              return;
            }
            handleResponse(retry);
          });
          return;
        }
        handleResponse(response);
      });
    });
  });

  document.getElementById('add').addEventListener('click', function () {
    var shop = document.getElementById('manual-shop').value.trim();
    var price = Number(document.getElementById('manual-price').value) || null;
    var link = document.getElementById('manual-link').value.trim();
    if (!shop && !price) { setStatus('Заполните магазин и цену.', true); return; }

    mergeRows([{
      platform: link.indexOf('ozon') > -1 ? 'ozon' : 'wildberries',
      shop: shop,
      name: '',
      price: price,
      priceOld: null,
      delivery: document.getElementById('manual-delivery').value.trim(),
      rating: null,
      reviews: null,
      link: link,
      date: csvDate(),
      note: 'добавлено вручную'
    }]);
    setStatus('Добавили строку.');
    ['manual-shop', 'manual-price', 'manual-delivery', 'manual-link'].forEach(function (id) {
      document.getElementById(id).value = '';
    });
  });

  document.getElementById('clear').addEventListener('click', function () {
    rows = [];
    save();
    render();
    setStatus('Список очищен.');
  });

  document.getElementById('csv').addEventListener('click', function () {
    if (!rows.length) { setStatus('Сначала соберите данные.', true); return; }

    var csv = MS_COLLECTOR.toCsv(rows, csvDate());
    var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'razbor-' + (dateEl.value || isoToday()) + '.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);

    setStatus('CSV сохранён: ' + link.download + '. Положите его в папку проекта и запустите команду расчёта.');
  });

  document.getElementById('command').addEventListener('click', function () {
    var fileName = 'razbor-' + (dateEl.value || isoToday()) + '.csv';
    var command = MS_COLLECTOR.buildCommand(settings, fileName);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(command);
      commandStatusEl.textContent = 'Скопировано: ' + command;
    } else {
      commandStatusEl.textContent = command;
    }
  });

  ['price', 'rate', 'logi', 'ads', 'cost'].forEach(function (key) {
    var el = document.getElementById('own-' + key);
    if (!el) { return; }
    el.value = settings[key] || '';
    el.addEventListener('input', function () {
      settings[key] = el.value.trim();
      save();
    });
  });

  // Загрузка сохранённого состояния.
  try {
    chrome.storage.local.get([STORAGE_ROWS, STORAGE_SETTINGS], function (data) {
      rows = Array.isArray(data && data[STORAGE_ROWS]) ? data[STORAGE_ROWS] : [];
      settings = Object.assign({ price: '', rate: '', logi: '', ads: '', cost: '' }, (data && data[STORAGE_SETTINGS]) || {});
      ['price', 'rate', 'logi', 'ads', 'cost'].forEach(function (key) {
        var el = document.getElementById('own-' + key);
        if (el) { el.value = settings[key] || ''; }
      });
      dateEl.value = isoToday();
      render();
    });
  } catch (error) {
    dateEl.value = isoToday();
    render();
  }
})();
