// test-yookassa.js — e2e проверка онлайн-оплаты без реального ЮKassa.
// Поднимаем мок API ЮKassa + php -S, проходим pay.php -> webhook.php -> заказ -> письма.
// Проверяем услугу analysis, пакет analysis3, идемпотентность и отсутствие лицензионного ключа.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..', '..');
const site = path.join(root, 'site');
const ext = path.join(root, 'extension');

// Приватный ключ подписи лицензий в репозиторий не входит (см. README, раздел «Тесты»).
const PRIVATE_PEM = path.join(site, 'api', 'keys', 'private.pem');
if (!fs.existsSync(PRIVATE_PEM)) {
  console.log('SKIP  test-yookassa: нужен site/api/keys/private.pem (в git не хранится)');
  process.exit(0);
}
const dataDir = path.join(__dirname, 'tmp-yookassa-data');
const PORT = 8103;
const MOCK_PORT = 8104;
const BASE = 'http://127.0.0.1:' + PORT;
const SHOP_ID = '4100119685733916';
const SECRET = 'test_yookassa_secret';
const BUYER = 'buyer@mail.ru';
const ADMIN = 'admin@example.ru';
const PRODUCT_URL = 'https://market.yandex.ru/card/test/123';
const ORDER = { plan: 'analysis', email: BUYER, meta: { url: PRODUCT_URL, note: 'Проверить цену' } };

// Верификатор ключей из расширения
const store = {};

// Тест должен работать на любой машине: ключи из site/api/keys/secrets.php
// (рабочие, в git не попадают) временно скрываем, чтобы PHP взял тестовые
// значения из переменных окружения. Файл возвращаем в конце.
const secretsFile = path.join(site, 'api', 'keys', 'secrets.php');
const secretsHidden = secretsFile + '.hidden-by-test';
let secretsMoved = false;
if (fs.existsSync(secretsFile)) {
  fs.renameSync(secretsFile, secretsHidden);
  secretsMoved = true;
}
function restoreSecrets() {
  if (secretsMoved && fs.existsSync(secretsHidden)) {
    fs.renameSync(secretsHidden, secretsFile);
    secretsMoved = false;
  }
}
process.on('exit', restoreSecrets);
process.on('SIGINT', () => { restoreSecrets(); process.exit(130); });
global.chrome = {
  storage: {
    local: {
      get(key, cb) { const res = {}; if (store[key]) res[key] = store[key]; if (cb) cb(res); return Promise.resolve(res); },
      set(payload, cb) { Object.assign(store, payload); if (cb) cb(); return Promise.resolve(); }
    }
  }
};
eval(fs.readFileSync(path.join(ext, 'license.js'), 'utf8'));

let failed = 0;
function check(name, ok, extra) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (extra !== undefined ? '  -> ' + extra : ''));
  if (!ok) failed = 1;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const payments = new Map();
let seq = 0;
let lastAuth = '';
let lastBody = null;
let rejectReceiptOnce = false;

const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    lastAuth = req.headers.authorization || '';

    if (req.method === 'POST' && req.url === '/v3/payments') {
      const body = JSON.parse(raw || '{}');
      lastBody = body;
      if (rejectReceiptOnce && body.receipt) {
        rejectReceiptOnce = false;
        send(400, {
          type: 'error',
          code: 'invalid_request',
          description: 'Receipt is invalid: vat_code',
          parameter: 'receipt.items[0].vat_code'
        });
        return;
      }
      seq += 1;
      const id = 'yk-' + String(seq).padStart(4, '0');
      payments.set(id, {
        id,
        status: 'pending',
        paid: false,
        amount: body.amount,
        metadata: body.metadata || {},
        confirmation: { type: 'redirect', confirmation_url: 'https://yookassa.test/checkout/' + id },
        created_at: new Date().toISOString()
      });
      send(200, payments.get(id));
      return;
    }

    const getMatch = req.url.match(/^\/v3\/payments\/([A-Za-z0-9_-]+)$/);
    if (req.method === 'GET' && getMatch) {
      const payment = payments.get(getMatch[1]);
      if (!payment) { send(404, { type: 'error', code: 'not_found' }); return; }
      send(200, payment);
      return;
    }

    const stateMatch = req.url.match(/^\/__state\/([A-Za-z0-9_-]+)$/);
    if (req.method === 'POST' && stateMatch) {
      const payment = payments.get(stateMatch[1]);
      if (!payment) { send(404, { type: 'error', code: 'not_found' }); return; }
      const patch = JSON.parse(raw || '{}');
      if (patch.status) { payment.status = patch.status; }
      if (patch.paid !== undefined) { payment.paid = patch.paid; }
      if (patch.amount) { payment.amount = patch.amount; }
      send(200, payment);
      return;
    }

    send(404, { type: 'error', code: 'not_found' });
  });
});

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch (e) { data = {}; }
  return { status: res.status, data, text };
}

function webhook(paymentId, event) {
  return postJson(BASE + '/api/webhook.php', {
    type: 'notification',
    event: event || 'payment.succeeded',
    object: { id: paymentId }
  });
}

function setPaymentState(paymentId, patch) {
  return postJson('http://127.0.0.1:' + MOCK_PORT + '/__state/' + paymentId, patch);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function readLines(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean);
  } catch (e) {
    return [];
  }
}

function mailHas(needle) {
  return fs.existsSync(path.join(dataDir, 'mail.log')) &&
    fs.readFileSync(path.join(dataDir, 'mail.log'), 'utf8').indexOf(needle) !== -1;
}

function paymentFile(paymentId) {
  return path.join(dataDir, 'payments', paymentId + '.json');
}

(async () => {
  fs.rmSync(dataDir, { recursive: true, force: true });
  await new Promise((resolve) => mock.listen(MOCK_PORT, '127.0.0.1', resolve));

  const php = spawn('php', ['-S', '127.0.0.1:' + PORT, '-t', site], {
    env: Object.assign({}, process.env, {
      MS_ADMIN_SECRET: 'test-secret',
      MS_PROVIDER: 'yookassa',
      MS_YOOKASSA_SHOP_ID: SHOP_ID,
      MS_YOOKASSA_SECRET_KEY: SECRET,
      MS_YOOKASSA_API_URL: 'http://127.0.0.1:' + MOCK_PORT + '/v3',
      MS_RETURN_URL: BASE + '/thanks.html',
      MS_SEND_RECEIPT: '1',
      MS_MAIL_TRANSPORT: 'log',
      MS_MAIL_ADMIN: ADMIN,
      MS_MAIL_REPLY_TO: ADMIN,
      MS_DATA_DIR: dataDir,
      MS_PAY_RATE_LIMIT: '50'
    }),
    stdio: 'ignore'
  });

  try {
    await sleep(1800);

    // 1. Без e-mail платёж не создаём
    const noEmail = await postJson(BASE + '/api/pay.php', { plan: 'analysis', meta: { url: PRODUCT_URL } });
    check('pay.php без e-mail — 400', noEmail.status === 400, noEmail.data.error);

    // 2. Создание платежа за разбор: 990 ₽, ссылка и вопрос сохраняются
    const pay = await postJson(BASE + '/api/pay.php', ORDER);
    const paymentId = pay.data.payment_id;
    const authOk = lastAuth === 'Basic ' + Buffer.from(SHOP_ID + ':' + SECRET).toString('base64');
    check('pay.php создал платёж', pay.status === 200 && pay.data.ok === true && !!paymentId, paymentId);
    check('ссылка на оплату ЮKassa', String(pay.data.confirmation_url || '').indexOf(paymentId) !== -1, pay.data.confirmation_url);
    check('Basic-авторизация shop_id:secret_key', authOk, String(lastAuth).slice(0, 12) + '…');
    check('сумма 990.00 RUB', lastBody.amount.value === '990.00' && lastBody.amount.currency === 'RUB', JSON.stringify(lastBody.amount));
    check('чек содержит e-mail покупателя', lastBody.receipt.customer.email === BUYER, JSON.stringify(lastBody.receipt.customer));

    // 3. Уведомление приходит раньше оплаты — ключ не выдаём
    const pendingHook = await webhook(paymentId);
    const pendingFile = readJson(paymentFile(paymentId)) || {};
    check('webhook до оплаты — 200 без подтверждения', pendingHook.status === 200 && pendingFile.status === 'pending', pendingHook.text);

    // 4. Оплата прошла — существующий pending переходит в paid, письма отправлены
    await setPaymentState(paymentId, { status: 'succeeded', paid: true });
    const paidHook = await webhook(paymentId);
    const paidFile = readJson(paymentFile(paymentId)) || {};
    check('webhook после оплаты — 200 OK', paidHook.status === 200 && paidHook.text === 'OK', paidHook.text);
    check('услуга оплачена без лицензионного ключа', paidFile.status === 'paid' && paidFile.kind === 'service' && !paidFile.key,
      paidFile.status + '/' + paidFile.kind);
    check('ссылка и вопрос сохранены', paidFile.order_url === PRODUCT_URL && paidFile.order_note === 'Проверить цену');
    check('статус paid и mailSent', paidFile.status === 'paid' && paidFile.mailSent === true,
      paidFile.status + '/' + paidFile.mailSent);

    check('в письме администратора есть ссылка', fs.readFileSync(path.join(dataDir, 'mail-body.log'), 'utf8').indexOf(PRODUCT_URL) !== -1);
    check('журнал выдачи лицензий не создан', !fs.existsSync(path.join(dataDir, 'issued.log')));

    check('письмо покупателю ушло', mailHas(BUYER), BUYER);
    check('копия администратору ушла', mailHas(ADMIN), ADMIN);
    check('отправка отмечена успешной', mailHas('"ok":true'));

    // 5. Повторный webhook не дублирует письма
    const dupHook = await webhook(paymentId);
    const dupFile = readJson(paymentFile(paymentId)) || {};
    check('повторный webhook — 200', dupHook.status === 200, dupHook.text);
    check('заказ остаётся оплаченным', dupFile.status === 'paid' && dupFile.order_url === PRODUCT_URL);
    check('повторное письмо не отправлено', readLines(path.join(dataDir, 'mail.log')).length === 2);
    const paidStatus = await fetch(BASE + '/api/pay-status.php?id=' + encodeURIComponent(paymentId));
    const paidStatusBody = await paidStatus.json();
    check('публичный статус paid', paidStatusBody.status === 'paid' && paidStatusBody.email === BUYER);
    check('статус не раскрывает ключи и ссылки', !paidStatusBody.key && !paidStatusBody.order_url);

    // 6. Магазин без фискализации: чек отклонён — pay.php повторяет без чека
    rejectReceiptOnce = true;
    const retry = await postJson(BASE + '/api/pay.php', ORDER);
    const retryLog = fs.readFileSync(path.join(dataDir, 'payments.log'), 'utf8');
    check('повтор платежа без чека сработал', retry.status === 200 && !!retry.data.payment_id, retry.data.payment_id);
    check('в журнале отмечен receipt_retry', retryLog.indexOf('receipt_retry') !== -1);

    // 7. Подмена суммы: разбор оплачен на 199 ₽ — заказ не подтверждаем
    const yearPay = await postJson(BASE + '/api/pay.php', ORDER);
    const yearId = yearPay.data.payment_id;
    await setPaymentState(yearId, { status: 'succeeded', paid: true, amount: { value: '199.00', currency: 'RUB' } });
    const mismatchHook = await webhook(yearId);
    const mismatchFile = readJson(paymentFile(yearId)) || {};
    check('неверная сумма — 200 без paid', mismatchHook.status === 200 && mismatchFile.status === 'pending', mismatchHook.text);
    check('администратору ушло предупреждение', mailHas('сумма платежа не совпала'));
    // 8. Отмена платежа
    const canceledPay = await postJson(BASE + '/api/pay.php', ORDER);
    const canceledId = canceledPay.data.payment_id;
    await setPaymentState(canceledId, { status: 'canceled' });
    const canceledHook = await webhook(canceledId, 'payment.canceled');
    const canceledFile = readJson(paymentFile(canceledId)) || {};
    check('отмена — 200 без paid', canceledHook.status === 200 && canceledFile.status === 'canceled', canceledHook.text);
    check('статус canceled', canceledFile.status === 'canceled', canceledFile.status);

    // 9. Неизвестный платёж — 200, чтобы ЮKassa не повторяла
    const unknownHook = await webhook('yk-9999');
    check('неизвестный платёж — 200 OK', unknownHook.status === 200 && unknownHook.text === 'OK', unknownHook.text);
    check('неизвестный платёж записан в журнал',
      fs.readFileSync(path.join(dataDir, 'payments.log'), 'utf8').indexOf('unknown_payment') !== -1);

    // 10. Зависший processing можно безопасно повторить через 2 минуты
    const staleFile = paymentFile(paymentId);
    const stale = readJson(staleFile);
    stale.status = 'processing';
    stale.startedTs = Math.floor(Date.now() / 1000) - 180;
    stale.mailSent = false;
    fs.writeFileSync(staleFile, JSON.stringify(stale));
    const staleHook = await webhook(paymentId);
    check('зависший processing восстановлен', staleHook.status === 200 && readJson(staleFile).status === 'paid');
    check('письмо после восстановления отправлено', readJson(staleFile).mailSent === true);

    // 11. Пакет: ровно три разные ссылки, сумма 2 490 ₽
    const tripleOrder = {
      plan: 'analysis3', email: BUYER,
      meta: { urls: [PRODUCT_URL + '1', PRODUCT_URL + '2', PRODUCT_URL + '3'] }
    };
    const triple = await postJson(BASE + '/api/pay.php', tripleOrder);
    check('пакет создан за 2 490 ₽', triple.status === 200 && triple.data.amount === 2490 && lastBody.amount.value === '2490.00');
    const tripleFile = readJson(paymentFile(triple.data.payment_id)) || {};
    check('три ссылки сохранены', String(tripleFile.order_url || '').split('\n').length === 3);
    const badTriple = await postJson(BASE + '/api/pay.php', { plan: 'analysis3', email: BUYER, meta: { url: PRODUCT_URL } });
    check('пакет без трёх ссылок отклонён', badTriple.status === 400, badTriple.text);
    const hiddenPlan = await postJson(BASE + '/api/pay.php', { plan: 'legacy', email: BUYER, meta: { url: PRODUCT_URL } });
    check('скрытый legacy нельзя оплатить', hiddenPlan.status === 400, hiddenPlan.text);

    console.log(failed ? 'ITOG: FAIL' : 'ITOG: OK');
  } finally {
    php.kill();
    mock.close();
  }

  if (!failed) {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  process.exit(failed);
})().catch((error) => {
  console.error('ERROR:', error && error.message);
  mock.close();
  process.exit(1);
});
