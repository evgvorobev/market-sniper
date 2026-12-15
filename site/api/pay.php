<?php
declare(strict_types=1);
// pay.php — создаёт платёж за разовую услугу и отдаёт ссылку на оплату.
// Подтверждение заказа и письма отправляет webhook.php после проверки провайдера.
require __DIR__ . '/helpers.php';

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {
    ms_json_out([]);
}
if ($method !== 'POST') {
    ms_json_out(['ok' => false, 'error' => 'нужен POST'], 405);
}

$cfg = ms_config();
$yk = $cfg['yookassa'];
$body = ms_body();
$isJson = stripos((string) ($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json') !== false;
$wantRedirect = $isJson === false || !empty($body['redirect']);

// Для формы без JS: redirect с обычной POST-формы всегда ведёт на страницу оплаты.
$wantEmbedded = $isJson && !empty($body['embedded']) && empty($body['redirect']);

// 0.5.0: подписок больше нет — единственный платный продукт это разбор товара.
// Неизвестный план не превращаем в 'month' (его больше нет в конфиге), а честно
// отказываем: иначе человек заплатит за то, чего не существует.
$requestedPlan = (string) ($body['plan'] ?? '');
if (!isset($cfg['plans'][$requestedPlan]) || ($cfg['plans'][$requestedPlan]['kind'] ?? '') !== 'service') {
    ms_json_out(['ok' => false, 'error' => 'Такого тарифа нет. Расширение бесплатное, платная услуга — разбор товара.'], 400);
}
$planName = $requestedPlan;
$plan = $cfg['plans'][$planName];
$email = trim((string) ($body['email'] ?? ''));

if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
    ms_json_out(['ok' => false, 'error' => 'Укажите e-mail — на него придёт подтверждение заказа'], 400);
}

$ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '0');
if (!ms_rate_limit('pay-' . $ip, (int) $cfg['pay_rate_limit'])) {
    ms_json_out(['ok' => false, 'error' => 'Слишком много попыток оплаты. Подождите час или напишите нам.'], 429);
}

$orderMeta = is_array($body['meta'] ?? null) ? $body['meta'] : $body;
$orderNote = mb_substr(trim((string) ($orderMeta['note'] ?? '')), 0, 500);
$orderUrls = [];
$rawOrderUrls = isset($orderMeta['urls']) && is_array($orderMeta['urls'])
    ? array_slice($orderMeta['urls'], 0, 3)
    : [mb_substr(trim((string) ($orderMeta['url'] ?? '')), 0, 300)];
foreach ($rawOrderUrls as $url) {
    $url = mb_substr(trim((string) $url), 0, 300);
    if ($url !== '' && filter_var($url, FILTER_VALIDATE_URL)
        && in_array(parse_url($url, PHP_URL_SCHEME), ['http', 'https'], true)) {
        $orderUrls[] = $url;
    }
}
$orderUrls = array_values(array_unique($orderUrls));
$orderUrl = mb_substr(implode("\n", $orderUrls), 0, 1000);
$requiredUrls = $planName === 'analysis3' ? 3 : 1;
if ((($plan['kind'] ?? '') === 'service') && count($orderUrls) !== $requiredUrls) {
    ms_json_out(['ok' => false, 'error' => $requiredUrls === 3
        ? 'Укажите три корректные ссылки на товары'
        : 'Укажите корректную ссылку на товар'], 400);
}

$provider = ms_provider();

if ($provider === '') {
    ms_log_line('payments.log', ['status' => 'not_configured', 'plan' => $planName, 'created' => date('c')]);
    // Не тупик: клиент страницы разбора по этому флагу показывает заявку без оплаты.
    ms_json_out([
        'ok' => false,
        'error' => 'Онлайн-оплата временно недоступна. Оставьте заявку — свяжемся и оформим разбор вручную.',
        'fallback' => 'request',
    ], 503);
}

// ЮMoney-кошелёк: API-ключи не нужны, форма быстрой оплаты открывается на нашей
// странице api/go.php, а подтверждение приходит в webhook.php с подписью.
if ($provider === 'yoomoney') {
    $label = ms_payment_label();
    ms_payment_save($label, [
        'status' => 'pending',
        'provider' => 'yoomoney',
        'payment_id' => $label,
        'plan' => $planName,
        'days' => (int) $plan['days'],
        'amount' => (int) $plan['price'],
        'email' => $email,
        'order_url' => $orderUrl,
        'order_note' => $orderNote,
        'created' => date('c'),
        'ip' => $ip,
    ]);
    ms_log_line('payments.log', [
        'status' => 'created',
        'provider' => 'yoomoney',
        'payment_id' => $label,
        'plan' => $planName,
        'amount' => (int) $plan['price'],
        'email' => $email,
        'created' => date('c'),
    ]);

    $confirmation = $cfg['site_url'] . '/api/go.php?label=' . rawurlencode($label);

    if ($wantRedirect) {
        header('Location: ' . $confirmation, true, 303);
        exit;
    }

    ms_json_out([
        'ok' => true,
        'provider' => 'yoomoney',
        'payment_id' => $label,
        'confirmation_url' => $confirmation,
        'plan' => $planName,
        'days' => (int) $plan['days'],
        'amount' => (int) $plan['price'],
    ]);
}

if (!ms_yookassa_ready()) {
    ms_log_line('payments.log', ['status' => 'not_configured', 'provider' => 'yookassa', 'plan' => $planName, 'created' => date('c')]);
    ms_json_out([
        'ok' => false,
        'error' => 'Онлайн-оплата временно недоступна. Оставьте заявку — свяжемся и оформим разбор вручную.',
        'fallback' => 'request',
    ], 503);
}

$title = ms_plan_title($planName);
$amount = ['value' => ms_money((int) $plan['price']), 'currency' => 'RUB'];

// Услуга (разбор товара) — не подписка: в описании нет срока действия.
$description = 'Маркет-Снайпер — услуга «' . $title . '»';

// Данные заказа уже проверены выше и сохранены в записи платежа.
// В metadata ЮKassa дублируем их для независимой сверки webhook.
$payload = [
    'amount' => $amount,
    'capture' => true,
    'confirmation' => $wantEmbedded
        ? ['type' => 'embedded']
        : ['type' => 'redirect', 'return_url' => $yk['return_url'] . (strpos((string) $yk['return_url'], '?') === false ? '?' : '&') . 'id={payment_id}'],
    'description' => $description,
    'metadata' => [
        'plan' => $planName,
        'days' => (int) $plan['days'],
        'email' => $email,
        'source' => $wantEmbedded ? 'site_embedded' : 'site',
    ],
];

// Для услуги добавляем заказ: ссылки на товары и заметка клиента.
if ($orderUrl !== '') {
    $payload['metadata']['order_url'] = $orderUrl;
}
if ($orderNote !== '') {
    $payload['metadata']['order_note'] = $orderNote;
}

if (!empty($yk['send_receipt'])) {
    $payload['receipt'] = [
        'customer' => ['email' => $email],
        'items' => [[
            'description' => $description,
            'quantity' => '1.00',
            'amount' => $amount,
            'vat_code' => (int) $yk['vat_code'],
            'payment_subject' => $yk['payment_subject'],
            'payment_mode' => $yk['payment_mode'],
        ]],
    ];
}

$res = ms_yookassa_request('POST', '/payments', $payload, ms_uuid());
$data = $res['data'];

// Если у магазина не настроена фискализация, ЮKassa отклонит чек — повторяем без него.
if ($res['status'] >= 400 && isset($payload['receipt']) && ms_is_receipt_error($data)) {
    ms_log_line('payments.log', [
        'status' => 'receipt_retry',
        'http' => $res['status'],
        'error' => $data['description'] ?? '',
        'created' => date('c'),
    ]);
    unset($payload['receipt']);
    $res = ms_yookassa_request('POST', '/payments', $payload, ms_uuid());
    $data = $res['data'];
}

$paymentId = (string) ($data['id'] ?? '');
$confirmation = (string) ($data['confirmation']['confirmation_url'] ?? '');
$confirmType = (string) ($data['confirmation']['type'] ?? '');
$confirmationToken = (string) ($data['confirmation']['confirmation_token'] ?? '');

// Встроенный виджет: ЮKassa вместо ссылки возвращает confirmation_token.
// Если магазин не поддерживает embedded, используем redirect-ссылку из ответа.
if ($wantEmbedded && $paymentId !== '' && $confirmationToken !== '') {
    ms_payment_save($paymentId, [
        'status' => 'pending',
        'payment_id' => $paymentId,
        'plan' => $planName,
        'days' => (int) $plan['days'],
        'amount' => (int) $plan['price'],
        'email' => $email,
        'order_url' => $orderUrl,
        'order_note' => $orderNote,
        'created' => date('c'),
        'ip' => $ip,
        'mode' => 'embedded',
    ]);

    ms_log_line('payments.log', [
        'status' => 'created',
        'mode' => 'embedded',
        'payment_id' => $paymentId,
        'plan' => $planName,
        'amount' => (int) $plan['price'],
        'email' => $email,
        'created' => date('c'),
    ]);

    ms_json_out([
        'ok' => true,
        'mode' => 'embedded',
        'confirmation_token' => $confirmationToken,
        'payment_id' => $paymentId,
        'plan' => $planName,
        'days' => (int) $plan['days'],
        'amount' => (int) $plan['price'],
        'return_url' => (string) $yk['return_url'] . (strpos((string) $yk['return_url'], '?') === false ? '?' : '&') . 'id=' . rawurlencode($paymentId),
    ]);
}

// ЮKassa иногда отдаёт устаревший путь формы /checkout/payments/v2/contract,
// который сейчас не открывается. Актуальный путь — /api-pages/v2/payment-confirm/epl.
// Из ответа берём только orderId и собираем ссылку на рабочий путь.
// Собираем только когда ЮKassa ответила типом redirect: для embedded/qr ссылки нет,
// и подставлять чужой формат нельзя.
if ($paymentId !== ''
    && ($confirmType === '' || $confirmType === 'redirect')
    && stripos($confirmation, '/checkout/payments/v2/contract') !== false) {
    // Пересобираем ссылку на актуальный путь формы оплаты.
    $confirmation = 'https://yoomoney.ru/api-pages/v2/payment-confirm/epl?orderId=' . rawurlencode($paymentId);
    ms_log_line('payments.log', [
        'status' => 'confirm_url_rebuilt',
        'payment_id' => $paymentId,
        'old' => (string) ($data['confirmation']['confirmation_url'] ?? ''),
        'created' => date('c'),
    ]);
}

if ($paymentId === '' || $confirmation === '') {
    ms_log_line('payments.log', [
        'status' => 'create_failed',
        'http' => $res['status'],
        'error' => $res['error'] ?: (string) ($data['description'] ?? ''),
        'plan' => $planName,
        'email' => $email,
        'created' => date('c'),
    ]);
    ms_json_out(['ok' => false, 'error' => 'Платёжный сервис не принял запрос. Попробуйте ещё раз или напишите на hello@market-snayper.ru'], 502);
}

ms_payment_save($paymentId, [
    'status' => 'pending',
    'payment_id' => $paymentId,
    'plan' => $planName,
    'days' => (int) $plan['days'],
    'amount' => (int) $plan['price'],
    'email' => $email,
    'order_url' => $orderUrl,
    'order_note' => $orderNote,
    'created' => date('c'),
    'ip' => $ip,
]);

ms_log_line('payments.log', [
    'status' => 'created',
    'payment_id' => $paymentId,
    'plan' => $planName,
    'amount' => (int) $plan['price'],
    'email' => $email,
    'created' => date('c'),
]);

// Форма без JS: сразу редирект на страницу оплаты.
if ($wantRedirect) {
    header('Location: ' . $confirmation, true, 303);
    exit;
}

ms_json_out([
    'ok' => true,
    'payment_id' => $paymentId,
    'confirmation_url' => $confirmation,
    'plan' => $planName,
    'days' => (int) $plan['days'],
    'amount' => (int) $plan['price'],
]);
