// Запуск: jsc -m src/debug/run-i18n.mjs  (из корня проекта)
// Ядро языков (src/i18n/index.js): выбор языка, подстановки, plural, числа, тексты из данных.
import { detectLang, t, plural, pick, num, LANG } from '../i18n/index.js';

const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
let fails = 0;
const check = (ok, msg) => { out(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };

check(LANG === 'ru', `в jsc язык по умолчанию ru (${LANG})`);
check(detectLang({ search: '?lang=pseudo' }) === 'pseudo', '?lang=pseudo');
check(detectLang({ search: '?lang=ru', stored: 'en', navLangs: ['pt-BR'] }) === 'ru', '?lang важнее сохранённого и браузера');
check(detectLang({ navLangs: ['ru-RU', 'en'] }) === 'ru', 'язык браузера ru-RU → ru');
check(detectLang({ navLangs: ['fr-FR', 'de'] }) === 'ru', 'fr → en, но en не готов → ru');
check(detectLang({ search: '?lang=xx', stored: 'zz' }) === 'ru', 'неизвестные значения игнорируются');
check(t('нет.такого') === 'нет.такого', 'нет ключа — сам ключ');
check(num(4.5, 1) === '4,5', `num ru с запятой (${num(4.5, 1)})`);
check(pick({ ru: { a: 'А' }, en: { a: 'A' } }).a === 'А', 'pick берёт ru');
check(pick({ ru: 'строка' }) === 'строка', 'pick строки');
check(pick(null) === undefined, 'pick(null)');
out(fails ? `ОШИБОК: ${fails}` : 'OK');
