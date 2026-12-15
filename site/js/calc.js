// calc.js — калькулятор прибыли на странице «Калькулятор прибыли».
// Ставки загружаются из общего extension/rates.js через js/rates.js.
// Генерация: node tools\sync-rates.js; вручную таблицу здесь не дублируем.
(function () {
  'use strict';

  var PLACEMENT = {};
  Object.keys(typeof MS_PLACEMENT !== 'undefined' ? MS_PLACEMENT : {}).forEach(function (name) {
    PLACEMENT[name] = MS_PLACEMENT[name] * 100;
  });

  var TARIFFS = typeof MS_TARIFFS !== 'undefined' ? MS_TARIFFS : { deliveryPercent: 0.05, deliveryMax: 1000, avgMileBase: 92 };

  var form = document.getElementById('calc-form');
  if (!form) { return; }

  var priceEl = document.getElementById('calc-price');
  var platformEl = document.getElementById('calc-platform');
  var categoryEl = document.getElementById('calc-category');
  var commissionEl = document.getElementById('calc-commission');
  var deliveryEl = document.getElementById('calc-delivery');
  var adsEl = document.getElementById('calc-ads');
  var costEl = document.getElementById('calc-cost');
  var returnsEl = document.getElementById('calc-returns');
  var taxEl = document.getElementById('calc-tax');
  var acquiringEl = document.getElementById('calc-acquiring');
  var storageEl = document.getElementById('calc-storage');
  var runEl = document.getElementById('calc-run');

  // Подписи меняются вместе с площадкой: у Маркета это тариф за размещение
  // и средняя миля, у Wildberries и Ozon — комиссия за продажу и логистика.
  var categoryRowEl = document.getElementById('calc-category-row');
  var commissionLabelEl = document.getElementById('calc-commission-label');
  var deliveryLabelEl = document.getElementById('calc-delivery-label');
  var platformHintEl = document.getElementById('calc-platform-hint');

  var out = {
    profit: document.getElementById('calc-profit'),
    margin: document.getElementById('calc-margin'),
    price: document.getElementById('calc-sum-price'),
    commission: document.getElementById('calc-sum-commission'),
    delivery: document.getElementById('calc-sum-delivery'),
    ads: document.getElementById('calc-sum-ads'),
    cost: document.getElementById('calc-sum-cost'),
    acquiring: document.getElementById('calc-sum-acquiring'),
    storage: document.getElementById('calc-sum-storage'),
    tax: document.getElementById('calc-sum-tax'),
    drr: document.getElementById('calc-sum-drr'),
    expectedRow: document.getElementById('calc-expected-row'),
    expected: document.getElementById('calc-expected'),
    expectedMargin: document.getElementById('calc-expected-margin'),
    adsLimit: document.getElementById('calc-ads-limit'),
    warning: document.getElementById('calc-warning')
  };

  var money = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
  var percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });

  // Тексты площадок. У Маркета ставки официальные (js/rates.js), у Wildberries
  // и Ozon тариф зависит от категории и схемы работы, поэтому процент мы
  // НЕ подставляем: продавец берёт свою ставку из кабинета. Иначе калькулятор
  // показывал бы выдуманную прибыль.
  var PLATFORMS = {
    market: {
      name: 'Яндекс.Маркет',
      commissionLabel: 'Комиссия Маркета, % от цены',
      deliveryLabel: 'Доставка и средняя миля, ₽',
      hint: 'Ставки за размещение подставляются по категории — официальная справка Маркета. Доставка и средняя миля считаются по тарифу площадки, любое поле можно поправить.',
      official: true
    },
    wb: {
      name: 'Wildberries',
      commissionLabel: 'Комиссия Wildberries (КВ), % от цены',
      deliveryLabel: 'Логистика, хранение и приёмка, ₽ за заказ',
      hint: 'Ставку возьмите в кабинете WB Partners: раздел «Тарифы» → коэффициент вознаграждения по вашей категории. Логистику и хранение посчитайте по своим габаритам. Калькулятор считает по введённым цифрам.',
      official: false
    },
    ozon: {
      name: 'Ozon',
      commissionLabel: 'Комиссия Ozon за продажу, % от цены',
      deliveryLabel: 'Логистика, последняя миля и обработка, ₽ за заказ',
      hint: 'Ставку возьмите в кабинете Ozon Seller: раздел «Комиссии и тарифы» по вашей категории и схеме (FBO или FBS). Логистику и последнюю милю подставьте из калькулятора Ozon. Калькулятор считает по введённым цифрам.',
      official: false
    }
  };

  function platform() {
    var key = platformEl ? String(platformEl.value) : 'market';
    return PLATFORMS[key] ? key : 'market';
  }

  function num(el, fallback) {
    if (!el) { return fallback; }
    var value = parseFloat(String(el.value).replace(',', '.'));
    return isFinite(value) && value >= 0 ? value : fallback;
  }

  function estimateDelivery(price) {
    return Math.round(Math.min(price * TARIFFS.deliveryPercent, TARIFFS.deliveryMax) + TARIFFS.avgMileBase);
  }

  function applyCategory() {
    if (platform() !== 'market' || !categoryEl) { return; }
    var rate = PLACEMENT[categoryEl.value];
    if (typeof rate === 'number') { commissionEl.value = String(rate); }
  }

  function applyDelivery() {
    // Оценку логистики даём только для Маркета: тарифы ВБ и Ozon зависят
    // от габаритов и региона, угадывать их нельзя.
    if (platform() !== 'market') { return; }
    deliveryEl.value = String(estimateDelivery(num(priceEl, 0)));
  }

  function applyPlatform() {
    var key = platform();
    var info = PLATFORMS[key];

    if (commissionLabelEl) { commissionLabelEl.textContent = info.commissionLabel; }
    if (deliveryLabelEl) { deliveryLabelEl.textContent = info.deliveryLabel; }
    if (platformHintEl) { platformHintEl.textContent = info.hint; }
    if (categoryRowEl) { categoryRowEl.hidden = !info.official; }

    if (info.official) {
      applyCategory();
      applyDelivery();
    } else {
      // Чужие ставки не подставляем: пустое поле = продавец вводит сам.
      commissionEl.value = '';
      deliveryEl.value = '';
    }

    calculate();
  }

  function calculate() {
    var price = num(priceEl, 0);
    var rate = num(commissionEl, 0);
    var delivery = num(deliveryEl, 0);
    var ads = num(adsEl, 0);
    var cost = num(costEl, 0);
    var returns = num(returnsEl, 0) / 100;
    var tax = num(taxEl, 0) / 100;
    var storage = num(storageEl, 0);
    var info = PLATFORMS[platform()];

    var commission = Math.round(price * rate / 100);
    // Эквайринг — процент от цены, как комиссия. Считаем здесь же, чтобы порядок
    // округлений совпадал с tools/razbor-stats.js: цифры в отчёте и на сайте сходятся.
    var acquiring = Math.round(price * num(acquiringEl, 0) / 100);
    var profitPerSale = Math.round(price - commission - acquiring - delivery - ads - cost - storage);
    var margin = price > 0 ? profitPerSale / price * 100 : 0;

    // Возврат: выручки нет, товар возвращается на склад (себестоимость не теряется),
    // но логистика и хранение за заказ уже потрачены. Налог — с оплаченной выручки.
    var taxAmount = Math.round(price * (1 - returns) * tax);
    var expected = Math.round((1 - returns) * profitPerSale - returns * (delivery + storage) - taxAmount);
    var expectedMargin = price > 0 ? expected / price * 100 : 0;

    // Предельная ставка рекламы: прибыль с успешной продажи равна нулю.
    var adsLimit = Math.round(price - commission - acquiring - delivery - cost - storage);

    out.profit.textContent = money.format(profitPerSale) + ' ₽';
    out.profit.classList.toggle('is-negative', profitPerSale < 0);
    out.margin.textContent = (profitPerSale < 0 ? 'Убыток: ' : 'Маржа: ') + percent.format(margin) + '% от цены';
    out.price.textContent = money.format(price) + ' ₽';
    out.commission.textContent = '−' + money.format(commission) + ' ₽';
    out.delivery.textContent = '−' + money.format(delivery) + ' ₽';
    out.ads.textContent = '−' + money.format(ads) + ' ₽';
    out.cost.textContent = '−' + money.format(cost) + ' ₽';
    if (out.acquiring) { out.acquiring.textContent = '−' + money.format(acquiring) + ' ₽'; }
    if (out.storage) { out.storage.textContent = '−' + money.format(storage) + ' ₽'; }
    if (out.tax) { out.tax.textContent = '−' + money.format(taxAmount) + ' ₽'; }
    if (out.drr) { out.drr.textContent = percent.format(price > 0 ? ads / price * 100 : 0) + '%'; }

    // Ожидаемая прибыль показывается только когда задан хотя бы один доп. расход:
    // иначе она дублирует базовый расчёт.
    var hasExtra = returns > 0 || tax > 0 || storage > 0 || acquiring > 0;
    if (out.expectedRow) {
      out.expectedRow.hidden = !hasExtra;
      if (hasExtra && out.expected) {
        out.expected.textContent = money.format(expected) + ' ₽';
        out.expected.classList.toggle('is-negative', expected < 0);
      }
      if (hasExtra && out.expectedMargin) {
        out.expectedMargin.textContent = (expected < 0 ? 'Убыток: ' : 'Маржа: ')
          + percent.format(expectedMargin) + '% от цены с учётом возвратов и налога';
      }
    }

    if (out.adsLimit) {
      if (price > 0) {
        out.adsLimit.hidden = false;
        out.adsLimit.innerHTML = adsLimit > 0
          ? 'Предельная ставка рекламы: <b>' + money.format(adsLimit) + ' ₽</b> ('
            + percent.format(adsLimit / price * 100) + '% от цены) — выше заказ уходит в минус.'
          : 'Предельная ставка рекламы: <b>0 ₽</b> — при этой цене заказ в минус даже без рекламы.';
      } else {
        out.adsLimit.hidden = true;
      }
    }

    if (out.warning) {
      var warn = '';
      if (!info.official && rate <= 0) {
        warn = 'Комиссия площадки не указана — без неё расчёт завышен. Возьмите ставку в кабинете продавца.';
      } else if (!info.official) {
        warn = 'Считаем по вашим ставкам: комиссия и логистика ' + info.name + ' зависят от категории, схемы и габаритов.';
      }
      out.warning.textContent = warn;
      out.warning.hidden = !warn;
    }
  }

  if (platformEl) {
    platformEl.addEventListener('change', applyPlatform);
  }
  if (categoryEl) {
    categoryEl.addEventListener('change', function () { applyCategory(); calculate(); });
  }
  priceEl.addEventListener('input', function () { applyDelivery(); calculate(); });

  [commissionEl, deliveryEl, adsEl, costEl, returnsEl, taxEl, acquiringEl, storageEl].forEach(function (el) {
    if (el) { el.addEventListener('input', calculate); }
  });

  if (runEl) {
    runEl.addEventListener('click', function () { calculate(); });
  }

  applyPlatform();
})();
