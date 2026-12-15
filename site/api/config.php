<?php
// Настройки API «Маркет-Снайпер». Файл закрыт .htaccess — не отдаётся в браузер.
// Дополнительная защита на случай сервера без .htaccess:
if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(404);
    exit;
}

// Секреты (shopId, ключ ЮKassa, пароли) хранятся в site/api/keys/secrets.php —
// он закрыт .htaccess и не коммитится в git. Если файла нет, значения берутся
// из переменных окружения хостинга (MS_YOOKASSA_SHOP_ID и т.д.).
$msSecrets = [];
$msSecretsPath = __DIR__ . '/keys/secrets.php';
$msSecretsLoaded = false;
if (is_file($msSecretsPath)) {
    $loaded = @require $msSecretsPath;
    if (is_array($loaded)) {
        $msSecrets = $loaded;
        $msSecretsLoaded = true;
    }
}
// Значение секрета: сначала файл, потом переменная окружения.
$msSecret = static function (string $name, string $default = '') use ($msSecrets): string {
    $value = $msSecrets[$name] ?? '';
    if ($value === '' || $value === null) {
        $value = getenv($name);
    }
    return ($value === false || $value === null || $value === '') ? $default : (string) $value;
};

// Запасной путь: если secrets.php не подхватился (не залит, лежит не там или
// в PHP 7.4 упал на синтаксисе), пробуем .env рядом с config.php — «KEY=value».
// Так оплата переживает ошибку в одном файле, а не отключается целиком.
if (!$msSecretsLoaded) {
    $envPath = dirname(__DIR__) . '/.env';
    $envRaw = is_file($envPath) ? @file_get_contents($envPath) : '';
    if (is_string($envRaw) && $envRaw !== '') {
        foreach (preg_split('/\r\n|\r|\n/', $envRaw) as $line) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#' || strpos($line, '=') === false) {
                continue;
            }
            [$key, $value] = explode('=', $line, 2);
            $key = trim($key);
            $value = trim(trim($value), '"\'');
            if ($key !== '' && getenv($key) === false) {
                putenv($key . '=' . $value);
            }
        }
    }
}

$adminSecret = $msSecret('MS_ADMIN_SECRET');

// Флаги удобнее задавать строкой: MS_SEND_RECEIPT=1 / MS_SEND_RECEIPT=0.
$envBool = static function (string $name, bool $default): bool {
    $value = getenv($name);
    if ($value === false || $value === '') {
        return $default;
    }
    return in_array(strtolower(trim($value)), ['1', 'true', 'yes', 'on'], true);
};

// Адрес сайта вычисляем из запроса: работает и в корне домена, и в подпапке,
// и на локальном php -S. Переопределяется переменной MS_SITE_URL.
$scheme = 'http';
if ((!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')) {
    $scheme = 'https';
}
$host = (string) ($_SERVER['HTTP_HOST'] ?? 'market-snayper.ru');
$basePath = str_replace('\\', '/', dirname(dirname((string) ($_SERVER['SCRIPT_NAME'] ?? '/api/pay.php'))));
$basePath = ($basePath === '/' || $basePath === '.') ? '' : rtrim($basePath, '/');
$siteUrl = rtrim(getenv('MS_SITE_URL') ?: ($scheme . '://' . $host . $basePath), '/');

return [
    // Базовый адрес сайта — для писем и redirect после оплаты.
    'site_url' => $siteUrl,
    // Пароль для ручной выдачи старых ключей. Пустое значение отключает endpoint.
    'admin_secret' => $adminSecret,

    // Приватный ключ подписи (ECDSA P-256). Лежит вне веб-доступа (.htaccess), лучше — вообще вне public_html.
    'private_key_path' => getenv('MS_PRIVATE_KEY_PATH') ?: __DIR__ . '/keys/private.pem',
    // Куда писать журнал выдачи и список отозванных ключей.
    'data_dir' => getenv('MS_DATA_DIR') ?: __DIR__ . '/data',

    // Кто принимает деньги: auto (ЮKassa, если есть её секрет, иначе ЮMoney), yookassa или yoomoney.
    'provider' => getenv('MS_PROVIDER') ?: 'auto',

    // ЮKassa: онлайн-оплата картой и по СБП, после неё ключ уходит письмом автоматически.
    // shop_id не секрет, но лежит рядом с ключом — в keys/secrets.php.
    // В панели ЮKassa: Настройки → API-ключи → «Выпустить ключ» (боевой) или тестовый магазин.
    'yookassa' => [
        // shopId магазина ЮKassa — число вида 100500 из кабинета yookassa.ru.
        // Номер кошелька ЮMoney (41001…) сюда не подходит: это разные продукты.
        'shop_id' => $msSecret('MS_YOOKASSA_SHOP_ID', '1529556'),
        // Секрет — только из keys/secrets.php или окружения хостинга, не в этом файле.
        // Без ключа онлайн-оплата отключается, сайт предлагает СБП/ЮMoney.
        'secret_key' => $msSecret('MS_YOOKASSA_SECRET_KEY'),
        'api_url' => rtrim($msSecret('MS_YOOKASSA_API_URL', 'https://api.yookassa.ru/v3'), '/'),
        'return_url' => $msSecret('MS_RETURN_URL', $siteUrl . '/thanks.html'),
        'timeout' => (int) $msSecret('MS_YOOKASSA_TIMEOUT', '20'),

        // Чек для 54-ФЗ. Для самозанятого (НПД) должен быть включён, если ЮKassa передаёт чеки
        // в «Мой налог». Если фискализация не настроена, pay.php сам повторит запрос без чека.
        'send_receipt' => $envBool('MS_SEND_RECEIPT', true),
        'vat_code' => (int) (getenv('MS_RECEIPT_VAT_CODE') ?: 1), // 1 = без НДС
        'payment_subject' => 'service',
        'payment_mode' => 'full_payment',
    ],

    // ЮMoney-кошелёк: форма быстрой оплаты + HTTP-уведомления. API-ключи не нужны —
    // только номер кошелька и секрет уведомлений из настроек кошелька.
    'yoomoney' => [
        'receiver' => getenv('MS_YOOMONEY_RECEIVER') ?: '4100119685733916',
        'secret' => getenv('MS_YOOMONEY_SECRET') ?: '',
        'success_url' => getenv('MS_YOOMONEY_SUCCESS_URL') ?: ($siteUrl . '/thanks.html'),
        'payment_type' => getenv('MS_YOOMONEY_PAYMENT_TYPE') ?: 'AC', // AC — карта, PC — кошелёк
        // С получателя удерживается комиссия (карта ~3%, кошелёк ~1%), поэтому зачисление
        // меньше суммы заказа. Принимаем оплату не ниже 95% цены тарифа.
        'min_amount_ratio' => (float) (getenv('MS_YOOMONEY_MIN_RATIO') ?: 0.95),
    ],

    // Письма с ключами. transport=log — письма не отправляются, а пишутся в data/mail.log (для тестов).
    'mail' => [
        'transport' => getenv('MS_MAIL_TRANSPORT') ?: 'mail',
        'from' => getenv('MS_MAIL_FROM') ?: 'no-reply@market-snayper.ru',
        'from_name' => getenv('MS_MAIL_FROM_NAME') ?: 'Маркет-Снайпер',
        'admin' => getenv('MS_MAIL_ADMIN') ?: 'goinslims@gmail.com',
        'reply_to' => getenv('MS_MAIL_REPLY_TO') ?: 'goinslims@gmail.com',
    ],

    // Сколько платежей можно создать с одного IP за час (защита от мусорных запросов).
    'pay_rate_limit' => (int) (getenv('MS_PAY_RATE_LIMIT') ?: 10),

    // Версия 0.5.0: расширение бесплатное, подписок больше нет.
    // Плата берётся только за ручную работу — разбор товара.
    // 'month' и 'year' убраны: новые ключи не выдаются. Ранее выданные ключи
    // продолжают работать (проверка подписи ECDSA не зависит от этого списка).
    'plans' => [
        // Разовая услуга «Разбор товара»: ключ не выдаётся, заказ уходит
        // на почту владельцу, отчёт отправляется вручную в течение 24 часов.
        'analysis' => ['days' => 0, 'price' => 990, 'kind' => 'service'],
        'analysis3' => ['days' => 0, 'price' => 2490, 'kind' => 'service'],
        // Только для ручной выдачи в админке: поддержка ранее купленных ключей.
        // В публичном списке тарифов (plans.php) не показывается.
        'legacy' => ['days' => 30, 'price' => 0, 'kind' => 'legacy', 'hidden' => true],
    ],
];
