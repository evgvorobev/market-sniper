# Маркет-Снайпер

> Расширение для браузера (Manifest V3), которое показывает **ожидаемую
> прибыль** товара прямо на карточке Яндекс Маркета: цена, комиссия,
> логистика, реклама и закупка — в одном бейдже и попапе.

![Chrome / Edge MV3](https://img.shields.io/badge/platform-Chrome%20%2F%20Edge%20MV3-lightgrey)
![JavaScript](https://img.shields.io/badge/javascript-vanilla%20%2B%20jsdom-yellow)
![Version](https://img.shields.io/badge/manifest-v0.5.2-blue)

## Задача

Продавцу на Яндекс Маркете нужно за секунды понять, выгодно ли продавать
товар по текущей цене: комиссия категории, логистика, реклама и закупка
съедают маржу, а кабинет показывает только разрозненные цифры.
«Маркет-Снайпер» считает оценку прибыли **на самой карточке товара**,
без переходов в кабинет и без ручного калькулятора.

Формула оценки:

```text
est. profit = price × (1 − commission) − logistics − ads − cost
```

- **price** — цена товара на карточке;
- **commission** — комиссия категории (таблица в `extension/rates.js`,
  обновляется скриптом `tools/sync-rates.js`);
- **logistics**, **ads**, **cost** — задаются пользователем в попапе;
- дополнительно показывается **предельная ставка рекламы** — сумма,
  выше которой заказ уходит в минус.

Расширение бесплатное; на сайте — платная услуга «разбор карточки»
(`analysis` — 990 ₽, `analysis3` — 2 490 ₽).

## Что умеет

- **Бейдж на карточке товара** (Shadow DOM, стили страницы его не ломают):
  оценка прибыли и предельная ставка рекламы.
- **Попап**: расчёт по категории, ручной ввод цены, логистики, рекламы
  и закупки; поле «Цена вручную» и диагностика (страница, источник цены,
  версия) — если карточка не прочиталась, прибыль всё равно считается.
- **Отказоустойчивый парсинг**: цена берётся по цепочке DOM-селекторы →
  `meta[property="product:price:amount"]` → JSON-LD `Product.offers.price`;
  магазин — блок магазина → ссылка `/business--` → JSON-LD `seller.name`.
  Источники пишутся в `debug.priceSource` / `sellerSource` / `offersSource`.
- **Удалённый конфиг селекторов**: `site/config/selectors.json` — background
  забирает его раз в 12 часов и кэширует в `chrome.storage.local`. Вёрстку
  Маркета можно починить без перевыпуска пакета; без сети работают
  встроенные значения.
- **Лёгкий режим пересчёта**: тяжёлый `MutationObserver` работает только на
  `/product` и `/card`, отдельный таймер следит за сменой пути SPA.

## Стек

| Часть | Технологии |
|---|---|
| Расширение | JavaScript (vanilla), Chrome/Edge Extension MV3, Shadow DOM, `chrome.storage`, `MutationObserver` |
| Тесты расширения | Node.js, `jsdom` (`_scrape/test/`) |
| Сайт | HTML/CSS/JS, PHP 8.3 (API, без фреймворков), Apache `.htaccess` |
| Платежи и лицензии | ЮKassa (HTTP-уведомления), ЮMoney QuickPay, ECDSA P-256 (`MS1.<payload>.<sig>`) |
| Резервный backend | Cloudflare Worker (`server/src/index.js`) + KV |
| Сборка и обслуживание | PowerShell, Node.js (`tools/`) |

## Структура репозитория

```text
extension/            расширение для Chrome/Edge (MV3) — то, что ставит пользователь
  manifest.json       манифест MV3: permissions=storage, content scripts на market.yandex.ru
  background.js       service worker: кэш селекторов, обновление ставок
  content.js          бейдж и пересчёт на карточке товара
  popup.html/.js      попап с настройками и расчётом
  rates.js            комиссии категорий
  license.js          проверка лицензионного ключа (ECDSA P-256)
extension-collector/  dev-расширение: сбор селекторов карточки
site/                 лендинг, калькулятор прибыли (kalkulyator-pribyli.html),
                      политика, оферта и PHP API в site/api/
  api/                plans.php, pay.php, go.php, webhook.php, issue.php,
                      check.php, admin.php, config.php
  config/selectors.json  удалённый конфиг селекторов
server/               Cloudflare Worker: приём платежей и выдача ключей
tools/                сборка zip, синхронизация ставок и версий, SEO-проверки
_scrape/README.md     описание dev-фикстур и тестов
_scrape/test/         jsdom-тесты расширения и тесты PHP/Worker API (Node.js)
```

## Запуск расширения

1. Откройте `edge://extensions` (или `chrome://extensions`) и включите
   «Режим разработчика».
2. «Загрузить распакованное расширение» → выберите папку `extension/`.
3. Откройте карточку товара на `market.yandex.ru` — бейдж появится сам.

Собрать zip для магазина: `.\tools\build-extension-zip.ps1`.

## Тесты

```powershell
cd _scrape\test
npm install   # ставит jsdom
```

Идут «из коробки» (без ключей и сети, фикстуры — сохранённые страницы Маркета
`https___market_yandex_ru_*.html`, `offers.html`, `search.html`):

```powershell
node test-content.js     # бейдж и пересчёт на сохранённой карточке товара
node test-popup.js       # попап: поля, расчёт, сохранение настроек
node test-search.js      # на странице поиска бейдж не вставляется
node test-rates.js       # комиссии и таблица ставок
node test-offers.js      # рыночная статистика по странице «Все предложения»
node test-yoomoney.js    # 22 проверки: форма QuickPay, подпись, выдача ключа
```

Эти тесты требуют **локальных ключей подписи, которых нет в репозитории**:
если файла нет, тест печатает `SKIP` и завершается с кодом 0.

```powershell
# нужен server/keys/dev-private.txt (dev-ключ, парный публичному в extension/license.js)
node test-license.js
node test-issue.js
node test-worker-pay.js

# нужен site/api/keys/private.pem (ключ подписи лицензий для PHP API)
node test-yookassa.js    # 29 проверок платёжного API на моке ЮKassa
node test-php-api.js     # 12 проверок API: тарифы, оплата, выдача, проверка ключа
```

Секреты и ключи в git не хранятся: `*.pem`, `keys/secrets.php`,
`server/keys/` — в `.gitignore`.

## Сайт и PHP API локально

```powershell
cd site
$env:MS_ADMIN_SECRET = 'test-secret'
php -S 127.0.0.1:8111 -t .
# http://127.0.0.1:8111/                 — лендинг
# http://127.0.0.1:8111/api/plans.php    — тарифы (JSON)
# http://127.0.0.1:8111/api/admin.php    — ручная выдача ключа (пароль test-secret)
```

Секреты (ключ ЮKassa, пароли, секрет уведомлений) в репозитории **не
хранятся**: `site/api/config.php` читает их из `site/api/keys/secrets.php`
(закрыт `.htaccess`, не коммитится) или из переменных окружения
(`MS_YOOKASSA_SECRET_KEY`, `MS_ADMIN_SECRET`, `MS_YOOMONEY_SECRET`, ...).

## Cloudflare Worker (резервный backend)

```powershell
cd server
npm install
npx wrangler dev
```

Секреты задаются через `npx wrangler secret put YOOKASSA_SECRET_KEY` /
`RESEND_API_KEY` / `PRIVATE_KEY_B64`; в `wrangler.jsonc` — только публичные
`vars` (ID магазина, KV namespace, адреса).

## Безопасность и осознанные решения

- **Секреты — только в окружении или закрытых файлах.** `keys/*.pem`,
  `keys/secrets.php`, `api/data/` закрыты `.htaccess` и перечислены в
  `.gitignore`; в репозиторий не попадают.
- **Вебхук не доверяет телу запроса.** `webhook.php` перепроверяет платёж
  через API провайдера и сверяет сумму — подделать уведомление нельзя.
- **Ключи подписываются ECDSA P-256** (`MS1.<payload>.<подпись>`),
  расширение проверяет подпись публичным ключом из `license.js`.
- **Идемпотентность**: повторный вебхук не дублирует заказ, отзыв ключа —
  через `revoked.json`, проверка — `check.php`.
- **Безопасные дефолты для расширения**: минимум разрешений
  (`storage`), контент-скрипт только на `market.yandex.ru` и свой домен.

## Ограничения

- Зависимость от вёрстки Яндекс Маркета: селекторы могут устаревать,
  поэтому есть цепочка fallback-источников и удалённый `selectors.json`.
- Расширение считает **оценку** прибыли: возвраты, налоги, эквайринг и
  хранение в бейдж не входят (они учитываются в калькуляторе на сайте и в
  `tools/razbor-stats.js`).
- PHP-хостинг требует `openssl` для подписи ключей; без него выдача ключей
  отключается.
- Онлайн-оплата требует настроенного магазина ЮKassa (или кошелька
  ЮMoney); без секрета провайдера сайт предлагает ручную оплату.

## Что бы я улучшил

- Автотесты на `content.js` в CI (GitHub Actions) при каждом push.
- Единый `package.json` и линтер для `extension/` и `tools/`.
- Хранение `selectors.json` в отдельном репозитории с версионированием.
- Типизация и сборка (esbuild) вместо ручной сборки zip.
