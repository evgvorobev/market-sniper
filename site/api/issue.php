<?php
declare(strict_types=1);
require __DIR__ . '/helpers.php';

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {
    ms_json_out([]);
}
if ($method !== 'POST') {
    ms_json_out(['error' => 'нужен POST'], 405);
}

$cfg = ms_config();
ms_require_https();
$body = ms_body();
$secret = $_SERVER['HTTP_X_ADMIN_SECRET'] ?? (string) ($body['secret'] ?? '');

if ((string) $cfg['admin_secret'] === '') {
    ms_json_out(['error' => 'ручная выдача отключена: задайте MS_ADMIN_SECRET'], 503, false);
}
// Лимит до сравнения секрета: иначе endpoint превращается в бесконечный брутфорс.
if (!ms_rate_limit('issue-' . (string) ($_SERVER['REMOTE_ADDR'] ?? '0'), 20, 900)) {
    ms_json_out(['error' => 'Слишком много попыток. Повторите через 15 минут'], 429, false);
}
if (!is_string($secret) || !hash_equals((string) $cfg['admin_secret'], $secret)) {
    ms_json_out(['error' => 'нет доступа'], 401, false);
}

ms_json_out(ms_issue($body), 200, false);
