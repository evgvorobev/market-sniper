# market-sniper-license

Резервный Cloudflare Worker для платной услуги разбора и поддержки старых ключей.
**Расширение бесплатное:** новых подписок `month/year` нет. Публичные тарифы —
`analysis` (990 ₽, одна ссылка) и `analysis3` (2 490 ₽, три ссылки).
После подтверждения оплаты Worker отправляет заказ владельцу и подтверждение покупателю,
лицензионный ключ для услуги не создаётся.

- Старый формат ключа: `MS1.<payload>.<подпись ECDSA P-256>`.
- Ручная выдача только для поддержки старых покупателей: `POST /api/license/issue`
  с `X-Admin-Secret` и телом `{"plan":"legacy","days":30,"order":"..."}`.
- Приватный ключ хранится только в `wrangler secret PRIVATE_KEY_B64`, не в Git.
- Основной сайт использует PHP API в `site/api/`; Worker включается через `site/js/api.js`
  только при осознанном переключении backend.

## Настройка

```powershell
cd D:\projects\market-sniper\server
npm install
npx wrangler secret put PRIVATE_KEY_B64
npx wrangler secret put ADMIN_SECRET
npx wrangler secret put YOOKASSA_SECRET_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler deploy
```

В ЮKassa укажите `<worker>/api/webhook`, события `payment.succeeded` и `payment.canceled`.
`GET /api/pay/status?id=…` возвращает только статус, тариф и email — не ключи и не ссылки.

Проверка без реальных денег: `node _scrape\test\test-worker-pay.js`.
Общий прогон всех backend и extension тестов: `node _scrape\test\run-all.js`.

## Ротация скомпрометированного ключа

Старый `site/api/keys/private.pem` был в истории Git и считается скомпрометированным.
Он удалён из индекса, но историю нужно очищать отдельно перед публикацией репозитория.
Новую пару создавайте локально, приватную часть загружайте только в секреты Worker/хостинга,
публичную — в `extension/license.js`. После ротации старые ключи перестанут проверяться;
заранее предупредите оставшихся пользователей старых ключей.


## Первичная настройка

```powershell
cd D:\projects\market-sniper\server
npm install

# 1. Ключ подписи (тот, что сгенерирован для этого проекта)
#    server\keys\dev-private.txt -> содержимое кладём в secret, файл в git не попадает
npx wrangler secret put PRIVATE_KEY_B64

# 2. Пароль администратора для выдачи ключей
npx wrangler secret put ADMIN_SECRET

# 3. Деплой (сразу получите адрес вида https://market-sniper-license.<account>.workers.dev)
npx wrangler deploy
```

Публичный ключ уже вшит в `license.js` (`MS_LICENSE.PUBLIC_KEY_B64`). Если перегенерируете пару — замените и там, и в secret, иначе старые ключи перестанут проверяться.

## Ротация ключа подписи (20.11.2026)

Пара ECDSA P-256 перегенерирована: старый приватный ключ был закоммичен в git
(`site/api/keys/private.pem`), то есть считался утёкшим. Без ротации любой с доступом
к репозиторию мог выпускать себе бессрочные ключи `pro`.

Что сделано:

- новая пара записана в `server\keys\dev-private.txt` (в git не попадает) и
  `site/api/keys/private.pem` (тоже не попадает, см. корневой `.gitignore`);
- публичный ключ обновлён в `extension\license.js`, `extension-ml-br\license.js`
  и `_scrape\test-ext\license.js`;
- версия расширения поднята до `0.4.4`, старые zip (0.3.0–0.4.3) удалены из
  `dist\` и `site\download\` — в них вшит скомпрометированный ключ;
- старые ключи, выпущенные до ротации, больше не проверяются: покупателей пока нет.

**После ротации обязательно заново залить секрет** (иначе воркер подписывает старым ключом
и новые сборки его не примут):

```powershell
cd D:\projects\market-sniper\server
Get-Content ..\server\keys\dev-private.txt -Raw | npx wrangler secret put PRIVATE_KEY_B64
```

Тот же приватный ключ нужен PHP-версии: положить содержимое `server\keys\dev-private.txt`
(или PEM из `site/api/keys/private.pem`) в `api\keys\private.pem` на хостинге — в архив `site-rucenter.zip`
он не попадает.


## Онлайн-оплата ЮKassa (сайт на GitHub Pages)

Сайт статический, PHP там нет, поэтому платёжный путь живёт в этом же Worker:

| Эндпоинт | Что делает |
|---|---|
| `POST /api/pay` | создаёт платёж в ЮKassa (Basic-авторизация, чек, `Idempotence-Key`), пишет заказ в KV, возвращает `confirmation_url` |
| `POST /api/webhook` | уведомление ЮKassa: перепроверяет платёж через API, сверяет сумму в копейках, выдаёт ключ, отправляет письмо |
| `GET /api/pay/status?id=…` | статус заказа и ключ для страницы `thanks.html` |

Настройка:

```powershell
cd D:\projects\market-sniper\server

# 1. Хранилище заказов и ключей (идемпотентность webhook)
npx wrangler kv namespace create LICENSES
#    id вписать в wrangler.jsonc → kv_namespaces

# 2. Секреты (в файлы не попадают)
npx wrangler secret put PRIVATE_KEY_B64      # ключ подписи лицензий
npx wrangler secret put YOOKASSA_SECRET_KEY  # перевыпущенный ключ ЮKassa
npx wrangler secret put RESEND_API_KEY       # письма с ключом (необязательно)

# 3. Деплой
npx wrangler deploy
```

Адрес Worker (`https://market-sniper-license.<account>.workers.dev`) прописывается в
`site/js/api.js` → `window.MS_API`. Свой домен вида `api.sniper.gadget-nakhodki.ru` на бесплатном
плане не подойдёт: Universal SSL Cloudflare покрывает только `*.gadget-nakhodki.ru`, а `api.sniper.…`
— второй уровень поддомена.

В ЮKassa → Интеграция → HTTP-уведомления укажите
`https://market-sniper-license.<account>.workers.dev/api/webhook`, события `payment.succeeded`
и `payment.canceled`.

Без `RESEND_API_KEY` оплата не ломается: ключ сохраняется в KV и показывается покупателю на
`thanks.html` (по номеру платежа из `localStorage`). С ключом Resend письмо уходит автоматически.

Проверка без реальных денег: `node _scrape\test\test-worker-pay.js` — мок ЮKassa, Resend и KV,
33 проверки (создание платежа, чек, `receipt_retry`, webhook до/после оплаты, ключ, идемпотентность,
подмена суммы, отмена, неизвестный платёж, статус, лимит попыток).

## Выдача ключа (после оплаты)


```powershell
$body = @{ days = 30; tier = 'pro'; order = 'SBП-000123' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'https://market-sniper-license.<account>.workers.dev/api/license/issue' `
  -Headers @{ 'Content-Type' = 'application/json'; 'X-Admin-Secret' = '<ADMIN_SECRET>' } -Body $body
```

Ответ: `{ key, exp, tier, id, days }` — `key` отправляете покупателю.

## Проверка/отзыв

```powershell
# проверка ключа
Invoke-RestMethod -Uri ('https://<worker>/api/license/check?key=' + $key)

# отзыв (после включения KV): ключ перестанет проходить проверку на сервере
npx wrangler kv key put --binding=LICENSES ("revoked:" + $id) "1"
```

Проверка на сервере нужна только для отзыва: расширение проверяет подпись и срок локально, поэтому работает офлайн.

## Свой домен (Ru-Center → Cloudflare)

1. В Ru-Center: домен → «Управление зоной» → сменить NS на выданные Cloudflare (`xxx.ns.cloudflare.com`).
2. В Cloudflare: Add site → вставить домен → план Free → дождаться статуса Active (обычно 15 минут — 24 часа).
3. Workers → market-sniper-license → Settings → Domains & Routes → Add custom domain → `api.<ваш-домен>`.
4. В `license.js` ничего менять не нужно (ключи проверяются офлайн); адрес нужен только для отзыва и выдачи.

Почта/чеки покупателям: Ru-Center даёт почту на домене, либо используйте Яндекс 360 (бесплатный тариф для домена).
