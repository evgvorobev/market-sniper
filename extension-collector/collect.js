// collect.js — снимает данные конкурентов с уже открытой страницы WB или Ozon.
//
// Принцип: расширение не ходит на площадки само. Пользователь открывает выдачу или
// карточку в своём браузере (с обычной сессией), а мы читаем уже отрисованный DOM.
// Поэтому антибот не обходится: запросов к API площадки нет вообще.
//
// Файл не зависит от chrome.* и работает в jsdom — за счёт этого его можно тестировать.
var MS_COLLECTOR = (function () {
  'use strict';

  var CSV_HEADER = 'площадка;магазин;цена;цена без скидки;доставка;рейтинг;отзывы;ссылка;дата;примечание';

  function selectors() {
    return typeof MS_SELECTORS !== 'undefined' ? MS_SELECTORS : {};
  }

  // «2 190 ₽» -> 2190; «1 234,50» -> 1234.5; «от 1 990» -> 1990
  function parsePrice(text) {
    var cleaned = String(text == null ? '' : text)
      .replace(/\u00a0/g, ' ')
      .replace(/[^\d.,]/g, '')
      .replace(/\s/g, '')
      .replace(',', '.');
    var value = parseFloat(cleaned);
    return isFinite(value) && value > 0 ? value : null;
  }

  function parseRating(text) {
    var match = String(text || '').replace(/,/g, '.').match(/([0-5]\.\d{1,2})/);
    var value = match ? parseFloat(match[1]) : null;
    return value && value > 0 && value <= 5 ? value : null;
  }

  function parseReviews(text) {
    var match = String(text || '').replace(/\u00a0/g, ' ').match(/(\d[\d\s]*)\s*(отзыв|оцен)/i);
    if (!match) { return null; }
    var value = parseInt(match[1].replace(/\s/g, ''), 10);
    return isFinite(value) && value >= 0 ? value : null;
  }

  function textOf(root, list) {
    if (!root || !list || !list.length) { return ''; }
    for (var i = 0; i < list.length; i++) {
      var node = root.querySelector(list[i]);
      if (node && String(node.textContent || '').trim()) {
        return String(node.textContent).trim();
      }
    }
    return '';
  }

  function nodeOf(root, list) {
    if (!root || !list || !list.length) { return null; }
    for (var i = 0; i < list.length; i++) {
      var node = root.querySelector(list[i]);
      if (node) { return node; }
    }
    return null;
  }

  function absolute(url, base) {
    if (!url) { return ''; }
    try { return new URL(url, base || 'https://example.ru').href; } catch (error) { return String(url); }
  }

  // Все суммы внутри блока в порядке документа. Нужно, когда цена и старая цена
  // лежат в одном контейнере: без обхода детей получается «2 490 ₽3 990 ₽» → 24903990.
  function moneyList(node) {
    if (!node) { return []; }
    var candidates = [];
    var hasChildMoney = function (element) {
      var children = element.children || [];
      for (var i = 0; i < children.length; i++) {
        if (/₽/.test(String(children[i].textContent || ''))) { return true; }
      }
      return false;
    };
    var push = function (element) {
      if (!element || !/₽/.test(String(element.textContent || ''))) { return; }
      if (hasChildMoney(element)) { return; }
      candidates.push(element);
    };

    push(node);
    var descendants = node.querySelectorAll ? node.querySelectorAll('*') : [];
    for (var i = 0; i < descendants.length; i++) { push(descendants[i]); }

    var result = [];
    var seen = {};
    candidates.forEach(function (element) {
      var value = parsePrice(element.textContent);
      if (value && !seen[value]) {
        seen[value] = true;
        result.push(value);
      }
    });
    return result;
  }

  function makeRow(data) {
    // Старая цена не может быть ниже текущей: если разметка дала мусор (например, рейтинг),
    // лучше пустое поле, чем неправильная «скидка».
    var priceOld = data.priceOld || null;
    if (priceOld && data.price && priceOld <= data.price) { priceOld = null; }

    return {
      platform: data.platform || '',
      shop: data.shop || '',
      name: data.name || '',
      price: data.price || null,
      priceOld: priceOld,
      delivery: data.delivery || '',
      rating: data.rating || null,
      reviews: data.reviews || null,
      link: data.link || '',
      date: data.date || '',
      note: data.note || ''
    };
  }

  function parseCardNode(card, cfg, base, platform, note) {
    var linkNode = nodeOf(card, cfg.link);
    var link = absolute(linkNode && linkNode.getAttribute('href'), base);

    var priceNode = nodeOf(card, cfg.price);
    var price = parsePrice(priceNode && priceNode.textContent);
    var oldNode = nodeOf(card, cfg.priceOld);
    var priceOld = parsePrice(oldNode && oldNode.textContent);

    // Запасной путь: цена и старая цена в одном блоке — берём первые две суммы.
    if (!price && priceNode) {
      var money = moneyList(priceNode);
      price = money[0] || null;
      priceOld = priceOld || money[1] || null;
    }

    var name = textOf(card, cfg.name) || String((linkNode && linkNode.textContent) || '').trim();
    var shop = textOf(card, cfg.shop);

    // Рейтинг и отзывы площадки держат в одном блоке — тогда берём из текста всей карточки.
    var rating = parseRating(textOf(card, cfg.rating)) || parseRating(card.textContent);
    var reviews = parseReviews(textOf(card, cfg.reviews)) || parseReviews(card.textContent);

    return makeRow({
      platform: platform,
      shop: shop,
      name: name,
      price: price,
      priceOld: priceOld,
      delivery: '',
      rating: rating,
      reviews: reviews,
      link: link,
      note: shop ? '' : note
    });
  }

  function parseList(doc, cfg, platform, base) {
    if (!cfg || !cfg.card || !cfg.card.length) { return []; }
    var cards = [];
    cfg.card.forEach(function (selector) {
      if (!cards.length) {
        var found = doc.querySelectorAll(selector);
        for (var i = 0; i < found.length; i++) { cards.push(found[i]); }
      }
    });

    var rows = [];
    cards.forEach(function (card) {
      var note = platform === 'wildberries'
        ? 'магазин не показан в выдаче — уточнить на карточке'
        : '';
      var row = parseCardNode(card, cfg, base, platform, note);
      if (row.price || row.link) { rows.push(row); }
    });
    return rows;
  }

  function parseCard(doc, cfg, platform, base) {
    if (!cfg) { return makeRow({ platform: platform }); }

    var titleNode = nodeOf(doc, cfg.title);
    var link = '';
    try { link = new URL(base).href.split('?')[0]; } catch (error) { link = base || ''; }

    var priceNode = nodeOf(doc, cfg.price);
    var price = null;
    var priceOld = parsePrice(textOf(doc, cfg.priceOld));

    if (priceNode) {
      var money = moneyList(priceNode);
      price = money[0] || parsePrice(priceNode.textContent);
      if (!priceOld) { priceOld = money[1] || null; }
    }

    var shop = textOf(doc, cfg.shop);
    var brand = textOf(doc, cfg.brand);
    var delivery = textOf(doc, cfg.delivery).replace(/\s+/g, ' ').slice(0, 40);

    return makeRow({
      platform: platform,
      shop: shop || brand,
      name: titleNode ? String(titleNode.textContent).trim() : '',
      price: price,
      priceOld: priceOld,
      delivery: delivery,
      rating: parseRating(textOf(doc, cfg.rating)),
      reviews: parseReviews(textOf(doc, cfg.reviews)),
      link: link,
      note: shop ? '' : 'продавец не найден на странице — заполнить вручную'
    });
  }

  function hostOf(url) {
    try { return new URL(url).hostname; } catch (error) { return ''; }
  }

  // Главная точка входа: по URL понимаем площадку, дальше пробуем выдачу, потом карточку.
  function parsePage(doc, url) {
    var host = hostOf(url);
    var platform = /wildberries/.test(host) ? 'wildberries' : (/ozon/.test(host) ? 'ozon' : '');
    if (!platform) {
      return { platform: '', kind: 'none', rows: [], warnings: ['Откройте страницу Wildberries или Ozon.'] };
    }

    var cfg = (selectors()[platform] || {});
    var rows = parseList(doc, cfg.list, platform, url);
    if (rows.length) {
      var warnings = platform === 'wildberries'
        ? ['В выдаче WB продавец не показан: магазин уточняется на карточке или вручную.']
        : ['В выдаче Ozon продавец не показан: магазин уточняется на карточке или вручную.'];
      return { platform: platform, kind: 'list', rows: rows, warnings: warnings };
    }

    var card = parseCard(doc, cfg.card, platform, url);
    if (card.price || card.shop) {
      return { platform: platform, kind: 'card', rows: [card], warnings: [] };
    }

    return {
      platform: platform,
      kind: 'none',
      rows: [],
      warnings: ['Ни карточек, ни цены не нашли. Откройте карточку товара или поиск и обновите страницу.']
    };
  }

  function dedupe(rows) {
    var seen = {};
    var result = [];
    (rows || []).forEach(function (row) {
      var key = row.link || (row.shop + '|' + row.price);
      if (!key || seen[key]) { return; }
      seen[key] = true;
      result.push(row);
    });
    return result;
  }

  function cell(value) {
    return String(value == null ? '' : value)
      .replace(/[;\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function num(value) {
    return value == null || value === '' ? '' : String(Math.round(Number(value)));
  }

  // CSV ровно в формате promo/service/razbor-shablon.csv: его читает tools/razbor-stats.js.
  function toCsv(rows, date) {
    var lines = [CSV_HEADER];
    (rows || []).forEach(function (row) {
      var note = [row.name, row.note].filter(Boolean).join(' — ');
      lines.push([
        cell(row.platform === 'wildberries' ? 'Wildberries' : (row.platform === 'ozon' ? 'Ozon' : row.platform)),
        cell(row.shop),
        num(row.price),
        num(row.priceOld),
        cell(row.delivery),
        row.rating ? String(row.rating).replace('.', ',') : '',
        num(row.reviews),
        cell(row.link),
        cell(date || row.date),
        cell(note).slice(0, 120)
      ].join(';'));
    });
    return lines.join('\r\n') + '\r\n';
  }

  // Команда для расчёта: тот же CSV прогоняется через tools/razbor-stats.js.
  function buildCommand(settings, fileName) {
    var parts = ['node tools\\razbor-stats.js', fileName || 'razbor.csv'];
    if (settings.price) { parts.push('--price ' + settings.price); }
    if (settings.rate) { parts.push('--rate ' + settings.rate); }
    if (settings.logi) { parts.push('--logi ' + settings.logi); }
    if (settings.ads) { parts.push('--ads ' + settings.ads); }
    if (settings.cost) { parts.push('--cost ' + settings.cost); }
    return parts.join(' ');
  }

  return {
    CSV_HEADER: CSV_HEADER,
    parsePrice: parsePrice,
    parseRating: parseRating,
    parseReviews: parseReviews,
    parsePage: parsePage,
    dedupe: dedupe,
    toCsv: toCsv,
    buildCommand: buildCommand
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MS_COLLECTOR;
}
