// test-php-api.js — e2e проверка PHP-API на локальном сервере (php -S) + сверка ключа верификатором расширения.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..', '..');
const ext = path.join(root, 'extension');
const site = path.join(root, 'site');

// Приватный ключ подписи лицензий в репозиторий не входит (см. README, раздел «Тесты»).
const PRIVATE_PEM = path.join(site, 'api', 'keys', 'private.pem');
if (!fs.existsSync(PRIVATE_PEM)) {
  console.log('SKIP  test-php-api: нужен site/api/keys/private.pem (в git не хранится)');
  process.exit(0);
}
const PORT = 8099;
const BASE = 'http://127.0.0.1:' + PORT;
const SECRET = 'test-secret';
const dataDir = path.join(__dirname, 'tmp-php-api-data');
fs.rmSync(dataDir, { recursive: true, force: true });

// окружение для license.js (chrome mock + WebCrypto)
const store = {};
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

(async () => {
  const php = spawn('php', ['-S', '127.0.0.1:' + PORT, '-t', site], {
    env: Object.assign({}, process.env, { MS_ADMIN_SECRET: SECRET, MS_DATA_DIR: dataDir }),
    stdio: 'ignore'
  });

  try {
    await sleep(1800);

    const plansRes = await fetch(BASE + '/api/plans.php');
    const plans = await plansRes.json();
    // 0.5.0: подписок нет, в публичном списке только услуги.
    check('plans.php отвечает', plansRes.status === 200 && Array.isArray(plans.plans),
      JSON.stringify(plans).slice(0, 80));
    check('подписки month/year убраны', !plans.plans.some((p) => p.plan === 'month' || p.plan === 'year'));
    check('разбор товара 990 ₽, 0 дней', plans.plans.some((p) => p.plan === 'analysis' && p.price === 990 && p.days === 0));
    check('разбор трёх товаров 2490 ₽', plans.plans.some((p) => p.plan === 'analysis3' && p.price === 2490));
    check('kind=service у услуг', plans.plans.every((p) => p.kind === 'service'));
    check('служебный legacy не показан', !plans.plans.some((p) => p.plan === 'legacy'));
    // Флаг готовности оплаты: по нему страница решает, показывать кнопку «Оплатить»
    // или сразу предлагать заявку. Ключи наружу не отдаются — только true/false.
    check('plans.php отдаёт флаг pay_ready', typeof plans.pay_ready === 'boolean', String(plans.pay_ready));

    const denied = await fetch(BASE + '/api/issue.php', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan: 'legacy' })
    });
    check('без пароля — 401', denied.status === 401, denied.status);

    // Услуга ключ не выдаёт.
    const serviceIssue = await fetch(BASE + '/api/issue.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': SECRET },
      body: JSON.stringify({ plan: 'analysis' })
    });
    check('по услуге ключ не выдаётся', serviceIssue.status === 400, serviceIssue.status);

    // Старый ключ выдаётся вручную через служебный план legacy.
    const issueRes = await fetch(BASE + '/api/issue.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': SECRET },
      body: JSON.stringify({ plan: 'legacy', order: 'TEST-1' })
    });
    const issued = await issueRes.json();
    check('ключ выдан', issueRes.status === 200 && typeof issued.key === 'string', (issued.key || '').slice(0, 26) + '…');
    check('срок 30 дней', issued.days === 30, issued.days);

    const verified = await msVerifyLicenseKey(issued.key);
    check('расширение приняло ключ PHP', verified.ok === true, verified.error || verified.tier);

    const checkRes = await fetch(BASE + '/api/check.php?key=' + encodeURIComponent(issued.key));
    const checkBody = await checkRes.json();
    check('check.php подтверждает ключ', checkBody.valid === true, JSON.stringify(checkBody).slice(0, 80));

    const badCheck = await (await fetch(BASE + '/api/check.php?key=MS1.abc.def')).json();
    check('мусорный ключ отклонён', badCheck.valid === false, badCheck.reason);

    const forgedPayload = Buffer.from(JSON.stringify({ v: 1, tier: 'pro', exp: Math.floor(Date.now() / 1000) + 99999 }));
    const parts = issued.key.split('.');
    const forged = 'MS1.' + forgedPayload.toString('base64url') + '.' + parts[2];
    const forgedCheck = await (await fetch(BASE + '/api/check.php?key=' + encodeURIComponent(forged))).json();
    check('подделка отклонена сервером', forgedCheck.valid === false, forgedCheck.reason);

    const log = fs.readFileSync(path.join(dataDir, 'issued.log'), 'utf8').trim().split('\n');
    check('журнал выдачи пишется', log.length === 1 && log[0].indexOf('TEST-1') !== -1, log.length + ' записей');

    const directConfig = await fetch(BASE + '/api/config.php');
    const directBody = await directConfig.text();
    check('config.php не отдаёт секреты', directBody.indexOf(SECRET) === -1 && directConfig.status === 404,
      directConfig.status);

    console.log(failed ? 'ITOG: FAIL' : 'ITOG: OK');
  } finally {
    php.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  process.exit(failed);
})();
