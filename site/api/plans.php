<?php
declare(strict_types=1);
require __DIR__ . '/helpers.php';

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    ms_json_out([]);
}

$cfg = ms_config();
$plans = [];
foreach ($cfg['plans'] as $name => $plan) {
    // hidden — служебные тарифы для ручной выдачи ключей в админке, публично не показываем.
    if (!empty($plan['hidden'])) {
        continue;
    }
    $plans[] = [
        'plan' => $name,
        'days' => (int) $plan['days'],
        'price' => (int) $plan['price'],
        'currency' => 'RUB',
        // service — разовая услуга без ключа; subscription — архивные подписки.
        'kind' => (string) ($plan['kind'] ?? 'subscription'),
    ];
}

// Готова ли онлайн-оплата: провайдер выбран только тогда, когда на сервере есть
// ключи ЮKassa (или кошелёк ЮMoney). Сам ключ наружу не отдаём — только флаг.
// По нему страница либо показывает кнопку «Оплатить», либо сразу предлагает
// заявку. Без флага кнопка падала уже после клика: «Онлайн-оплата недоступна».
ms_json_out(['plans' => $plans, 'pay_ready' => ms_provider() !== '']);
