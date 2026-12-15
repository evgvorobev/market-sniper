// license.js — проверка лицензионного ключа. Общий модуль для content.js и popup.js.
// Ключ = MS1.<base64url(payload)>.<base64url(подпись ECDSA P-256)>.
// В расширении лежит только ПУБЛИЧНЫЙ ключ: подделать ключ доступа нельзя.
// Приватный ключ живёт в Cloudflare Worker (secret PRIVATE_KEY_B64), см. server/.
//
// С версии 0.5.0 расширение бесплатное: ни пробного периода, ни подписки нет,
// все функции доступны сразу после установки. Ключи остались только ради
// совместимости со старыми покупателями — их срок показывается в окне, но
// доступ от них не зависит. Платный продукт — разовый разбор товара (990 ₽),
// он продаётся на сайте и к расширению отношения не имеет.

var MS_LICENSE = {
  STORAGE_KEY: 'ms-license',
  PREFIX: 'MS1',
  PUBLIC_KEY_B64: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE3Ic3l9PK9PwnnhMShnLZWb3ovqDL7KG1oe69+9JjWYPDpPz13uMNC7MLhz4xFmoLCQyaKzktAfWYVwHC9K2FoQ==',
  SERVICE_URL: 'https://market-snayper.ru/analiz.html',
  DAY_MS: 86400000
};

function msB64ToBytes(b64) {
  var binary = atob(b64);
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function msB64UrlToBytes(value) {
  var b64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  return msB64ToBytes(b64);
}

function msPlural(count, one, few, many) {
  var n = Math.abs(Math.round(Number(count) || 0));
  var mod10 = n % 10;
  var mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

function msFormatDate(timestamp) {
  if (!timestamp) return '—';
  var d = new Date(timestamp);
  var dd = ('0' + d.getDate()).slice(-2);
  var mm = ('0' + (d.getMonth() + 1)).slice(-2);
  return dd + '.' + mm + '.' + d.getFullYear();
}

function msReadLicense() {
  return new Promise(function (resolve) {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        resolve(null);
        return;
      }
      chrome.storage.local.get(MS_LICENSE.STORAGE_KEY, function (res) {
        resolve((res && res[MS_LICENSE.STORAGE_KEY]) || null);
      });
    } catch (e) {
      resolve(null);
    }
  });
}

function msWriteLicense(data) {
  return new Promise(function (resolve) {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        resolve(false);
        return;
      }
      var payload = {};
      payload[MS_LICENSE.STORAGE_KEY] = data;
      chrome.storage.local.set(payload, function () { resolve(true); });
    } catch (e) {
      resolve(false);
    }
  });
}

// Проверка подписи и срока действия ключа.
async function msVerifyLicenseKey(rawKey) {
  try {
    var key = String(rawKey || '').trim();
    var parts = key.split('.');
    if (parts.length !== 3 || parts[0] !== MS_LICENSE.PREFIX) {
      return { ok: false, error: 'Ключ не похож на ключ Маркет-Снайпера' };
    }

    var cryptoApi = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto : null;
    if (!cryptoApi) return { ok: false, error: 'Браузер не умеет проверять ключи' };

    var payloadBytes = msB64UrlToBytes(parts[1]);
    var signature = msB64UrlToBytes(parts[2]);

    var publicKey = await cryptoApi.subtle.importKey(
      'spki',
      msB64ToBytes(MS_LICENSE.PUBLIC_KEY_B64),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );

    var valid = await cryptoApi.subtle.verify(
      { name: 'ECDSA', hash: { name: 'SHA-256' } },
      publicKey,
      signature,
      payloadBytes
    );

    if (!valid) return { ok: false, error: 'Ключ не настоящий или повреждён' };

    var payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (!payload || typeof payload.exp !== 'number') {
      return { ok: false, error: 'В ключе нет срока действия' };
    }
    if (payload.exp * 1000 < Date.now()) {
      return { ok: false, error: 'Срок действия ключа закончился', exp: payload.exp };
    }
    return { ok: true, exp: payload.exp, tier: payload.tier || 'pro' };
  } catch (e) {
    return { ok: false, error: 'Не удалось проверить ключ: ' + (e && e.message) };
  }
}

// Версия 0.5.0: расширение бесплатное. Все функции доступны всегда, без ключа,
// без пробного периода и без подписки. Плата берётся только за ручную работу —
// разбор товара с ценами конкурентов (market-snayper.ru/analiz.html).
// Старые ключи у тех, кто уже купил, продолжают приниматься, но доступ от них
// больше не зависит.
async function msGetAccess() {
  var now = Date.now();
  var stored = await msReadLicense();

  if (!stored) {
    stored = { key: null };
    await msWriteLicense(stored);
  }

  var access = {
    mode: 'free',
    tier: 'free',
    daysLeft: null,
    expiresAt: null,
    key: stored.key || null,
    keyError: null,
    serviceUrl: MS_LICENSE.SERVICE_URL
  };

  // Старый ключ: принимаем, показываем срок, но доступ не ограничиваем.
  if (stored.key) {
    var check = await msVerifyLicenseKey(stored.key);
    if (check.ok) {
      access.tier = check.tier || 'pro';
      access.expiresAt = check.exp * 1000;
      access.daysLeft = Math.max(0, Math.ceil((access.expiresAt - now) / MS_LICENSE.DAY_MS));
    } else {
      access.keyError = check.error;
    }
  }

  return access;
}

// Сохраняет ключ, если он валиден. Возвращает результат проверки.
async function msActivateKey(rawKey) {
  var check = await msVerifyLicenseKey(rawKey);
  if (!check.ok) return check;

  var stored = (await msReadLicense()) || { key: null };
  stored.key = String(rawKey).trim();
  await msWriteLicense(stored);
  return check;
}

async function msForgetKey() {
  var stored = (await msReadLicense()) || { key: null };
  stored.key = null;
  await msWriteLicense(stored);
}
