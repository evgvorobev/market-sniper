// test-site-seo.js — проверка калькулятора прибыли и целей Метрики без браузера.
// Запуск: cd _scrape\test; node test-site-seo.js
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const siteDir = path.join(__dirname, '..', '..', 'site');
const html = fs.readFileSync(path.join(siteDir, 'kalkulyator-pribyli.html'), 'utf8');
const calcJs = fs.readFileSync(path.join(siteDir, 'js', 'calc.js'), 'utf8');
const ratesJs = fs.readFileSync(path.join(siteDir, 'js', 'rates.js'), 'utf8');
const metricaJs = fs.readFileSync(path.join(siteDir, 'js', 'metrica.js'), 'utf8');

let passed = 0;
let failed = 0;

function check(name, actual, expected) {
  const normalize = (value) => String(value).replace(/\u00a0/g, ' ').trim();
  if (normalize(actual) === normalize(expected)) {
    passed++;
    console.log('  OK    ' + name);
  } else {
    failed++;
    console.log('  FAIL  ' + name + ': получено "' + actual + '", ожидалось "' + expected + '"');
  }
}

function fire(window, element, type) {
  element.dispatchEvent(new window.Event(type, { bubbles: true }));
}

const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://sniper.gadget-nakhodki.ru/kalkulyator-pribyli.html' });
const { window } = dom;
const { document } = window;

// Стаб цели, чтобы проверить, что кнопка «Рассчитать» её отправляет.
window.eval(metricaJs.replace(/var MS_METRIKA_ID = \d+;/, 'var MS_METRIKA_ID = 12345678;'));

const realMsGoal = window.msGoal;
const goals = [];
window.msGoal = (goal) => { goals.push(goal); };

window.eval(ratesJs);
window.eval(calcJs);

const byId = (id) => document.getElementById(id);

check('цена по умолчанию', byId('calc-sum-price').textContent, '1 500 ₽');
check('комиссия 42%', byId('calc-sum-commission').textContent, '−630 ₽');
check('доставка и средняя миля', byId('calc-sum-delivery').textContent, '−167 ₽');
check('себестоимость', byId('calc-sum-cost').textContent, '−700 ₽');
check('чистая прибыль', byId('calc-profit').textContent, '3 ₽');
check('маржа', byId('calc-margin').textContent, 'Маржа: 0,2% от цены');

byId('calc-price').value = '3000';
fire(window, byId('calc-price'), 'input');
check('доставка пересчиталась', byId('calc-sum-delivery').textContent, '−242 ₽');
check('прибыль при цене 3000', byId('calc-profit').textContent, '798 ₽');

byId('calc-category').value = 'Спорт и отдых';
fire(window, byId('calc-category'), 'change');
check('комиссия по категории', byId('calc-commission').value, '53');
check('прибыль в категории 53%', byId('calc-profit').textContent, '468 ₽');

byId('calc-cost').value = '5000';
fire(window, byId('calc-cost'), 'input');
check('убыток подсвечен', byId('calc-profit').classList.contains('is-negative'), 'true');
check('маржа отрицательная', byId('calc-margin').textContent, 'Убыток: -127,7% от цены');

fire(window, byId('calc-run'), 'click');
check('цель calc отправлена', goals.join(','), 'calc');

// Площадки: у Wildberries и Ozon ставку из кабинета вводит продавец —
// калькулятор не подставляет выдуманные проценты.
byId('calc-price').value = '1500';
fire(window, byId('calc-price'), 'input');
byId('calc-cost').value = '700';
fire(window, byId('calc-cost'), 'input');
byId('calc-ads').value = '0';
fire(window, byId('calc-ads'), 'input');

byId('calc-platform').value = 'wb';
fire(window, byId('calc-platform'), 'change');
check('ВБ: комиссия не подставляется', byId('calc-commission').value, '');
check('ВБ: логистика не подставляется', byId('calc-delivery').value, '');
check('ВБ: категории Маркета скрыты', byId('calc-category-row').hidden, 'true');
check('ВБ: подпись комиссии', byId('calc-commission-label').textContent, 'Комиссия Wildberries (КВ), % от цены');
check('ВБ: предупреждение о ставке', /не указана/.test(byId('calc-warning').textContent), 'true');
check('ВБ: предупреждение показано', byId('calc-warning').hidden, 'false');

byId('calc-commission').value = '20';
fire(window, byId('calc-commission'), 'input');
byId('calc-delivery').value = '300';
fire(window, byId('calc-delivery'), 'input');
byId('calc-ads').value = '100';
fire(window, byId('calc-ads'), 'input');
check('ВБ: прибыль по своим цифрам', byId('calc-profit').textContent, '100 ₽');
check('ВБ: комиссия в разбивке', byId('calc-sum-commission').textContent, '−300 ₽');
check('ВБ: предупреждение про свои ставки', /по вашим ставкам/.test(byId('calc-warning').textContent), 'true');

byId('calc-platform').value = 'ozon';
fire(window, byId('calc-platform'), 'change');
check('Ozon: подпись комиссии', byId('calc-commission-label').textContent, 'Комиссия Ozon за продажу, % от цены');
check('Ozon: комиссия не подставлена', byId('calc-commission').value, '');

byId('calc-platform').value = 'market';
fire(window, byId('calc-platform'), 'change');
check('возврат на Маркет: комиссия по категории', byId('calc-commission').value, '53');
check('возврат на Маркет: доставка пересчитана', byId('calc-delivery').value, '167');
check('возврат на Маркет: категории видны', byId('calc-category-row').hidden, 'false');
check('возврат на Маркет: предупреждения нет', byId('calc-warning').hidden, 'true');

// Доп. расходы: возвраты, налог, эквайринг, хранение (0.5.2).
// Возвращаем базовую категорию и ставку 20%, иначе считаем по 53% из прошлого шага.
byId('calc-category').value = 'Все товары';
fire(window, byId('calc-category'), 'change');
byId('calc-commission').value = '20';
fire(window, byId('calc-commission'), 'input');
byId('calc-ads').value = '0';
fire(window, byId('calc-ads'), 'input');

// Без доп. расходов блок ожидаемой прибыли скрыт, а базовый расчёт не меняется.
check('доп. расходы: блок скрыт', byId('calc-expected-row').hidden, 'true');
check('доп. расходы: ДРР показан', byId('calc-sum-drr').textContent, '0%');
check('доп. расходы: предельная ставка показана', byId('calc-ads-limit').hidden, 'false');

byId('calc-price').value = '2490';
fire(window, byId('calc-price'), 'input');
byId('calc-delivery').value = '300';
fire(window, byId('calc-delivery'), 'input');
byId('calc-ads').value = '150';
fire(window, byId('calc-ads'), 'input');
byId('calc-cost').value = '1100';
fire(window, byId('calc-cost'), 'input');
check('доп. расходы: прибыль при 2490', byId('calc-profit').textContent, '442 ₽');
check('доп. расходы: ДРР 6%', byId('calc-sum-drr').textContent, '6%');
check('доп. расходы: предельная ставка 592 ₽', /592 ₽/.test(byId('calc-ads-limit').textContent), 'true');

byId('calc-returns').value = '10';
fire(window, byId('calc-returns'), 'input');
byId('calc-tax').value = '6';
fire(window, byId('calc-tax'), 'input');
check('доп. расходы: блок ожидаемой прибыли', byId('calc-expected-row').hidden, 'false');
check('доп. расходы: налог с оборота 134 ₽', byId('calc-sum-tax').textContent, '−134 ₽');
check('доп. расходы: ожидаемая прибыль 234 ₽', byId('calc-expected').textContent, '234 ₽');
check('доп. расходы: маржа ожидаемая', /9,4%/.test(byId('calc-expected-margin').textContent), 'true');
check('доп. расходы: базовая прибыль не изменилась', byId('calc-profit').textContent, '442 ₽');

byId('calc-acquiring').value = '2';
fire(window, byId('calc-acquiring'), 'input');
check('доп. расходы: эквайринг 50 ₽', byId('calc-sum-acquiring').textContent, '−50 ₽');
check('доп. расходы: прибыль с эквайрингом', byId('calc-profit').textContent, '392 ₽');

byId('calc-storage').value = '20';
fire(window, byId('calc-storage'), 'input');
check('доп. расходы: хранение 20 ₽', byId('calc-sum-storage').textContent, '−20 ₽');
// 392 − 20 = 372 ₽ с продажи; ожидаемая при возвратах 10% и налоге 6%:
// 0,9×372 − 0,1×(300+20) − round(2490×0,9×0,06) = 334,8 − 32 − 134 = 169 ₽.
check('доп. расходы: ожидаемая с хранением', byId('calc-expected').textContent, '169 ₽');

// Автоматические цели Метрики по кликам — возвращаем настоящий msGoal.
window.msGoal = realMsGoal;
const ymCalls = [];
window.ym = function () { ymCalls.push(Array.prototype.slice.call(arguments)); };

const download = document.querySelector('a[href^="download/"]');
fire(window, download, 'click');
const buy = document.querySelector('a[href="buy.html"]');
if (buy) { fire(window, buy, 'click'); }

const reachGoals = ymCalls.filter((call) => call[1] === 'reachGoal').map((call) => call[2]);
check('цель download по клику', reachGoals.includes('download'), 'true');

const details = document.querySelector('details');
details.open = true;
fire(window, details, 'toggle');
const reachAfterFaq = ymCalls.filter((call) => call[1] === 'reachGoal').map((call) => call[2]);
check('цель faq_open при раскрытии', reachAfterFaq.includes('faq_open'), 'true');

// Шаблон отчёта: DATA должна заполнять новые блоки (ДРР, ожидаемая прибыль, предельная ставка).
{
  const reportHtml = fs.readFileSync(path.join(siteDir, 'report.html'), 'utf8');
  const reportDom = new JSDOM(reportHtml, { runScripts: 'dangerously', url: 'https://sniper.gadget-nakhodki.ru/report.html' });
  const reportDoc = reportDom.window.document;

  const calcRows = reportDoc.querySelectorAll('[data-f="calc"] tr');
  check('отчёт: строки расчёта', calcRows.length, '3');
  check('отчёт: в расчёте 8 колонок (ДРР)', calcRows[0].querySelectorAll('td').length, '8');
  check('отчёт: ДРР в первой строке', calcRows[0].querySelectorAll('td')[7].textContent, '0%');

  const expectedRows = reportDoc.querySelectorAll('[data-f="expected"] tr');
  check('отчёт: строки ожидаемой прибыли', expectedRows.length, '3');
  check('отчёт: ожидаемая прибыль первой строки', expectedRows[0].querySelectorAll('td')[4].textContent, '2 890 ₽');
  check('отчёт: предельная ставка рекламы',
    /3 606 ₽/.test(reportDoc.querySelector('[data-f="adsLimit"]').textContent), 'true');
}


console.log('\nИтого: пройдено ' + passed + ', провалено ' + failed);
process.exit(failed ? 1 : 0);
