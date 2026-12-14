# Транзакционная почта Timeweb

## Уведомление о подтверждении — согласованный контракт 16.10.2026

`confirm_notice` — информационное письмо с фиксированной ссылкой на `/auth`, без action token, TTL 24 часа. Получатель берётся из аутентифицированного зашифрованного payload и сверяется с текущим подтверждённым, незаблокированным пользователем. Намерение создаётся атомарно с подтверждением; не отправляется повторно по старой ссылке, повторной регистрации или resend. Переход в кабинет по-прежнему требует входа.

Порядок reader-before-writer: явно применить additive migration0015, установить новый worker/HTTP-код при выключенном producer, проверить активную версию и завершение старого worker, затем включить `BLIZHNIY_AUTH_CONFIRMATION_NOTICE=enabled` только в защищённом HTTP-окружении и перезапустить сайт. Отсутствие флага или `disabled` выключает enqueue; другие значения — ошибка конфигурации. HTTP/startup не запускают миграции. Права, ключи и SMTP-провайдер не расширяются.

Отключение флага останавливает новые уведомления, но не уже поставленные. Для отката сначала выключить producer; старый worker нельзя возвращать при активных `confirm_notice`. Down migration отказывает при любых таких строках, не удаляет их. Сначала дождаться штатной обработки/TTL либо отдельно согласовать действия; расширенный CHECK совместим со старым producer. Не переочередять SMTP unknown автоматически.

Владелец флага — Данил; пересмотр после включения не позднее30.10.2026. Перед снятием rollout-переключателя нужен отдельный проверяемый инкремент. Порядок окружения и внешняя загрузка `@next/env` сверены через MCP Context7 с [документацией Next.js](https://nextjs.org/docs/app/guides/environment-variables); транзакция enqueue использует один client по [документации node-postgres](https://node-postgres.com/features/transactions). Не выполнять source/eval и не выводить SMTP/DB environment.

Миграция0015 явно применена16.10.2026 к `blizhniy_prod` после локальных up/down, rollback и конкурентных проверок. Все14 прежних journal hashes сверены; добавлен только15-й. Runtime role capabilities и ACL outbox до/после совпадают, строк пользователей миграция не изменяет. При применении producer оставался выключен. Публикация кода, последующее включение и SMTP acceptance требуют отдельного readback и не следуют из одного успешного DDL.

## Статус

Актуально13.10.2026: на существующем Timeweb PostgreSQL создана `blizhniy_prod` с0001–0011 и проверенной ограниченной ролью `blizhniy_runtime`. `default_db` сохранена без изменений. На VPS установлены runtime credentials/root CA, root-owned0600 `/etc/blizhniy/auth/candidate.env` и `/etc/blizhniy/mail-worker/worker.env`; одинаковые32-byte ключи под соответствующими UID/0700/0600. Оба env-файла имеют формат systemd EnvironmentFile, не shell/Next dotenv; backslash SMTP-пароля должен сохраняться при будущем подключении HTTP. Candidate env не подключён к PM2, timer выключен. Реальный worker `--check` под UID995 с ограничениями systemd завершился успешно: production configuration/key/DB-role/schema и SMTP TLS/authentication, без отправки/claim/purge. Далее нужны доменный signup/mail/confirm/reset до включения таймера и нового Auth. Ниже сохранены доказательства предыдущих инкрементов; их «не установлено» относится к моменту этих проверок, а не к текущему состоянию БД/файлов. Backlog alerts и весь перенос предметных API остаются открытыми.

Проверка выявила и устранила ошибку доступа через предка: `/etc/blizhniy` был root0700, поэтому UID995 не мог открыть даже собственный ключ. Предок теперь root:blizhniy-mail0710 — группе разрешён только проход, не listing/write. Worker directory остаётся UID9950700; key/CA UID9950600, worker.env root0600. Auth/staging остаются root0700 и дополнительно закрыты sandbox. Отдельные пробы под UID995 без sandbox подтвердили доступ к своему ключу/CA и отказ listing/write предка, чтения Auth runtime и staging SMTP. Key-reader, TLS и права БД не ослаблялись.

SMTP-адаптер, зашифрованный outbox, delivery engine и атомарные Auth producers реализованы. Отдельная production-safe HTTP-фабрика подключена к `/api/account/[action]` только при явном `BLIZHNIY_AUTH_MODE=postgres`; она передаёт cipher в stores. Формы входа, регистрации, подтверждения и восстановления также готовы под этим opt-in. На рабочем VPS этот режим **не включён**: кабинет/общие guards, минимальные роли, миграции0008–0010, ключ и worker-процесс ещё требуют подключения. Локальный capture-контур и действующая авторизация не переключены. Явный mail bootstrap и операторский профиль прав подготовлены и проверены локально: [primary Auth runbook](postgresql-backend.md#отдельная-подготовка-primary-auth).

## Первичные страницы аккаунта

- `/auth` — вход, проверка сессии, смена аккаунта и выход; `/auth/register` — регистрация и password-gated повторное письмо; `/auth/confirm` — явное подтверждение; `/auth/recover` и `/auth/reset` — восстановление и новый пароль.
- Новые страницы доступны только при серверном `postgres` opt-in. Ошибка конфигурации показывает общий отказ, не старую форму. В клиентские props не передаются rate secret, SMTP/DB credentials, путь или содержимое ключа.
- Сессия идёт через same-origin JSON POST и host HttpOnly cookie: browser adapter не получает, не читает и не сохраняет токен. Неизвестный результат входа/выхода убирает прежнюю личность и требует проверки. Вкладки получают только сигнал инвалидирования, не email/роль/credentials.
- Подтверждение/reset читают только fragment и сразу убирают его из текущего URL; GET ничего не меняет, нужна кнопка/отправка формы. Все auth-страницы имеют `no-referrer`; query-only token не принимается. Поздний ответ для предыдущей reset-ссылки не подтверждает новую.
- Рабочие формы требуют настоящий CAPTCHA provider, без quiet fallback. CAPTCHA заново запрашивается после попытки; expiry/error/удаление widget не сохраняют готовность. Компактный размер не растягивает мобильную форму. Callback-контракт сверён с [официальной документацией Turnstile](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/). Переход на Яндекс по поручению владельца отложен; эти формы не отключают существующий server-side CAPTCHA.
- Визуальный контракт: существующие brand/tailwind tokens и компактная карточка аккаунта, один h1, видимые labels/documents, focusable alert, loading/success/error, кнопки с min-height44 и без горизонтальной прокрутки на 320/768/1024/1440. Это проверка данного UI, не доказательство доступности/производительности всего сайта.

Проверки UI: native1099/1099; существующая PostgreSQL/HTTPS/Chromium регрессия116/116; production build успешна (57 статических страниц + динамические маршруты). `tests/production-account-browser.mjs` — ещё7/7 проверок реальных production-компонентов с изолированными API/CAPTCHA transport fixtures: exact payloads, explicit confirm, cross-tab logout, неизвестный commit, expiry, stale reset response, no-referrer и axe main-region (без нарушений на 320/1440). Этот тест **не** доказывает новый public HTTPS backend, реальные cookie между сервером/браузером, настоящую CAPTCHA/SMTP-доставку или права Timeweb.

Для повторения UI-проверки сначала собрать приложение с `NEXT_PUBLIC_TURNSTILE_SITE_KEY=public-browser-fixture-key`, `NEXT_PUBLIC_SUPABASE_URL=''`, `NEXT_PUBLIC_SUPABASE_ANON_KEY=''`, затем на Node22 выполнить `node --experimental-strip-types --test tests/production-account-browser.mjs`. Fixture запускает свой Next process на loopback, не использует production DB/mail key и блокирует внешние browser requests. Тестовую сборку не публиковать: CI собирает release со штатной конфигурацией. До включения opt-in остаётся перенос общего `useAuthState`/server authorization и данных кабинета; идентификаторы нового PG Auth нельзя смешивать с legacy mutations.

12.10.2026 новый модуль проверен на VPS через Node22.23.3: TLS/authentication успешны; SMTP принял одно техническое письмо на собственный ящик notifications. Владелец затем подтвердил доставку этого письма в интерфейсе почты. Сообщение не содержит пользовательских данных или одноразовых токенов. Проверка SMTP не переключала production-процесс, его environment или схему БД.

## Контракт

- `src/lib/timeweb-mail.ts` — только серверный код; disabled-by-default, без dotenv/legacy fallback.
- Режим `BLIZHNIY_MAIL_MODE=timeweb`, логин `BLIZHNIY_SMTP_USER` и пароль `BLIZHNIY_SMTP_PASSWORD` задаются явно. При отсутствии всех трёх переменных модуль отключён; частичная/неправильная настройка отказана.
- Разрешён только уже выбранный ящик `notifications@ближний-ру.рф`. Логин и SMTP-envelope используют ASCII/Punycode-домен; пароль сохраняется побайтово, включая обратную косую черту и пробелы.
- Endpoint фиксирован: `smtp.timeweb.ru:465`, implicit TLS, проверка сертификата/имени, минимум TLS1.2. Connection/greeting/DNS timeout 5 секунд, idle socket timeout 15 секунд. Небезопасный ambient `NODE_TLS_REJECT_UNAUTHORIZED=0` отказан.
- Письмо — ровно один адрес, UUID намерения, ограниченные subject/text; без подмены from, произвольных заголовков, вложений, чтения файлов или URL. CRLF в адресе/subject отказаны. Кириллический текст кодирует Nodemailer.
- TLS/auth проверить можно без отправки. `send()` означает принятие SMTP-сервером, а не доставку получателю. Каждый вызов делает одну попытку. Стабильный Message-ID **не** обеспечивает exactly-once: сервер может принять письмо до потери ответа.
- Ошибки наружу: `AUTH_FAILED`, `TEMPORARY`, `REJECTED`, `UNKNOWN`; без raw SMTP response, адресов, тела, токенов, пароля или exception cause. Unknown нельзя считать доказанным отказом доставки.

## Хранение и проверка конфигурации

Секреты находятся вне Git. На VPS подготовлен `/etc/blizhniy/staging/smtp.json` (root, 0600) под каталогом 0700. Это конфигурация отдельной проверки, **не** активное окружение сайта. Перед будущим worker нужны явно назначенная непривилегированная runtime-учётная запись и минимальный доступ к её конфигурации.

Формат JSON — ровно три строковых ключа:

```json
{
  "BLIZHNIY_MAIL_MODE": "timeweb",
  "BLIZHNIY_SMTP_USER": "notifications@xn----9sbphbgks4a4a.xn--p1ai",
  "BLIZHNIY_SMTP_PASSWORD": "<пароль из защищённого канала>"
}
```

Диагностика из корня проекта на Node22, без отправки:

```sh
node --experimental-strip-types scripts/check-timeweb-mail.mjs /etc/blizhniy/staging/smtp.json
```

CLI принимает только абсолютный путь, проверяет regular file/владельца/0600, не следует final symlink и читает максимум 4097 байт с отказом при >4096. Не переносит содержимое JSON в process.env. Успех: `{"smtp":"authenticated","messageSent":false}`; ошибка — только обезличенный код. На VPS диагностическая копия расположена в существующем `/var/www/blizhniy-prebuilt-rehearsal`, отдельно от активного релиза.

## Проверки и оставшиеся границы

33 focused-теста: opt-in/config, IDN, injection/URL-shaped адреса, границы длины, запрещённые вложения, безопасные ошибки, ambiguous acceptance, отсутствие retries, real MIME и private config loader. RED→GREEN; временное отключение TLS certificate validation обнаружено тестом и отменено. Native1063/1063, сборка58 страниц, types после сборки успешны; lint0 errors/одно прежнее предупреждение. Clean frozen `npm ci --ignore-scripts` успешен; установка не запускает dependency lifecycle scripts (существующая `.npmrc` также задаёт ignore-scripts). Nodemailer10.1.0 закреплён lockfile; новых транзитивных runtime dependencies нет. `npm audit signatures`: 402 package registry signatures и 70 attestations подтверждены. Production-only advisory audit0; отдельные прежние build/dev риски и CI scanners не считаются закрытыми этим результатом.

## Основа постоянной очереди

`src/lib/mail-outbox.ts` и аддитивная миграция `0008-mail-outbox.sql` предоставляют storage foundation, не работающий delivery worker. Миграция пока **не включена** в автоматический bootstrap manifest и не применена на российской БД. Тестовый harness применяет её только в собственной disposable PostgreSQL18.6.

- AES-256-GCM, случайный nonce12 bytes, tag16 bytes, версия формата. Ключ — отдельный случайный Buffer32 bytes вне БД/Git; SMTP-пароль не используется как ключ. В этом этапе реальный ключ ещё не создавался и не устанавливался.
- В payload зашифрованы только адрес и одноразовый токен; цель/UUID/пользователь/даты/ID ключа остаются метаданными. ID пользователя тоже является связанными с аккаунтом данными; он не публикуется. После проверки tag полученные JSON-поля повторно валидируются.
- AAD связывает ciphertext с ID задания, пользователем, purpose, createdAt/expiresAt и ID ключа. `open()` обязательно получает сохранённый `key_id`; неверный/пропущенный ID отказан. SQL `timestamptz(3)` не допускает скрытой от JS микросекундной части.
- Сроки: confirm≤1h, recover≤30m, reset_notice≤24h. Producer обязан копировать реальный срок исходного токена, а не назначать новый TTL. Изменение срока или другого защищённого поля нарушает authentication.
- `enqueueAuthMail()` вызывается на query-interface **транзакции бизнес-операции**. Сам helper не открывает транзакцию и не делает retry. Повтор UUID — конфликт, не silent adoption. Сохранение только очереди без бизнес-транзакции не считается готовой регистрацией.
- FK пользователя с CASCADE удаляет его queued payload. `pruneExpiredMail()` удаляет только истёкшие задания, максимум1000 за вызов, пропуская блокировки. Расписание очистки ещё не включено. Down под эксклюзивной блокировкой отказывается удалять непустую очередь.

Проверено: 6 native focused-тестов плюс 6 новых реальных PG-сценариев; общий native1069/1069, PG+HTTP+browser102/102, build58, types/lint0 errors (одно прежнее warning), production audit0. Временная инверсия проверки key_id обнаружена тестами и отменена. Независимый review выявил и позволил исправить timestamp precision/key_id/invalid Punycode; финальный review не нашёл оставшихся существенных нарушений этого ограниченного контракта. Внешняя CLI-проверка пропущена по выбору владельца.

## Доставка и восстановление после сбоя

`src/lib/mail-delivery.ts` и миграция `0009-mail-delivery.sql` добавляют состояние доставки. Миграции0008/0009 не включены в bootstrap и не применены на удалённой БД. Нет активного worker-процесса или отправки при импорте.

- `claim()` резервирует ровно одно готовое неистёкшее задание через `FOR UPDATE SKIP LOCKED`; lease60 секунд и новый UUID владельца. Конкурирующие процессы не забирают один job одновременно.
- `prepare()` блокирует пользователя прежде задания/source token. Расшифровка аутентифицирует routing context; перед dispatch проверяются email, текущая auth_version, SHA-256 исходного токена, его точный миллисекундный срок и состояние аккаунта. Подтверждение блокированного/уже подтверждённого аккаунта отменяется; recovery блокированного подтверждённого владельца разрешён без снятия блокировки, как в существующем recovery-контракте.
- Истечение срока проверяется после ожидания блокировок и ещё раз непосредственно при переходе в `sending`. Устаревшие/потреблённые/заменённые ссылки становятся `cancelled`; повреждённый payload/ошибка trusted renderer — `failed`, без SMTP. Транзакция dispatch коммитится **до** отправки; сетевой вызов не держит SQL locks.
- `runOne()` выполняет одну попытку через уже существующий SMTP-адаптер. Renderer — явно переданная синхронная функция приложения, не URL/шаблон из задания; готовые production confirmation/reset страницы пока не подключены. Результат содержит только id/state, не адрес, токен, тело или raw exception. `accepted` означает SMTP acceptance, не inbox delivery.
- Только явный SMTP4xx (`TEMPORARY`) повторяется: задержки60/120/240/480 секунд, максимум5 попыток. Auth/permanent failure — `failed`; неизвестный результат — `unknown` без автоматического resend. Очередь не продлевает source expiry; job с retry за пределами срока больше не отправляется.
- `recoverAbandoned()` обрабатывает максимум1000 строк с пропуском locks. Истёкшая **резервация до dispatch** возвращается в `ready`; сбой после перехода в **sending** становится `unknown`. Старый claim UUID не может отправить или подтвердить задание после передачи другому владельцу. Down0009 под эксклюзивной блокировкой отказывается удалить состояние непустой очереди.

Граница гарантии: уже начатое письмо нельзя отозвать, если resend/reset/смена адреса произошли после dispatch. Приостановленный процесс также может возобновить начатую попытку позже; lease — механизм восстановления/fencing записи, не отмена сети. Ссылка всё равно проверяется заново при использовании и не должна авторизовать после отзыва/expiry. Exactly-once SMTP не обещается. Неизвестный исход требует наблюдения/нового пользовательского намерения, а не сброса state в ready вручную.

Проверено12.10.2026: native1072/1072 и isolated PostgreSQL+HTTP+Chromium110/110, без пропусков. Реальные SQL-сценарии: конкуренция, restart/backoff, stale-owner fencing, потеря worker до/после dispatch, source binding/corruption, expiry под user/token lock, budget5 и renderer faults. Временная инверсия SMTP retry policy обнаружена тестом и отменена. Сборку запускать отдельно от PG integration: его Next dev также изменяет `.next`.

## Атомарные Auth producers

`RegistrationStore(db, cipher)` и `PasswordRecoveryStore(db, cipher)` включают durable enqueue явно. Вызов без cipher сохраняет прежний локальный capture-контракт и не обращается к таблице outbox. HTTP responses не менялись; внутренние email/token receipt нельзя отдавать публичным JSON или логировать.

Регистрация и password-gated resend создают confirmation job на **том же tx**, что пользователь/документы/исходный token hash. Дубликат signup — no-op без письма. Recovery request сохраняет source hash и job атомарно; reset сохраняет смену пароля, отзыв сессий и `reset_notice` в одной транзакции. Недоступность SMTP не откатывает эти операции: сетевой вызов отделён worker-очередью; ошибка именно записи outbox откатывает все бизнес-изменения.

Confirmation/recovery TTL копируется из созданной source строки, не вычисляется заново при enqueue/retry. Обычный pg decoder отбрасывает долю миллисекунды source timestamp; это может сократить срок менее чем на1 мс, но не продлить его. Notice получает время БД и TTL24 часа; токена в нём нет. После resend прежний ещё не отправленный job отменяется worker preflight, а не доставляется со старым токеном.

Проверено: native1075/1075, PostgreSQL+HTTP+Chromium113/113 без пропусков; signup/resend → queue → тестовый транспорт → одноразовое подтверждение → настоящий password login. Queue fault injection на реальном PG доказал полный rollback signup/resend/recovery/reset: старые tokens, password/auth_version, документы и сессии сохранены. Normal reset отзывает сессии и создаёт только одно notice. Транспорт в этих сценариях **тестовый**, а не доказательство отправки настоящего registration email через Timeweb. RED→GREEN и временное удаление enqueue обнаружено тестом, изменение отменено. Новых зависимостей нет.

## Рабочая HTTP-граница Auth

- `production-auth-config.ts` допускает только production, точный HTTPS origin сайта, согласованный Timeweb host/default_db, `blizhniy_runtime`, verify-full и явные mail/CAPTCHA/rate/key settings. Local capture, PG* overrides, другой host/DB/owner-role и отключение TLS отказаны. Этот config содержит server-only secret: не передавать его клиентским компонентам.
- Ключ читается из owned0600 regular32-byte файла под owned0700 каталогом; no-follow, bounded33-byte read. После копирования в `KeyObject` рабочий buffer обнуляется; rate secret нельзя использовать как ключ очереди. Новый production renderer создаёт фиксированные `/auth/confirm#token=…` и `/auth/reset#token=…`, не URL из запроса и не query token. Страницы и cookie-aware UI подключены под opt-in; рабочая конфигурация и очередь ещё не включены.
- `production-account-http.ts` сохраняет строгие Origin/Host/custom-header/Fetch-Site/JSON/4096-byte/deadline guards. Закрытый action/input allowlist; SMTP-compatible email нормализуется в lower ASCII/Punycode **до** БД и CAPTCHA. Business stores не получают captchaToken. Все credentials/register/resend/recover/reset требуют успешную CAPTCHA; confirm требует одноразовый token и явный POST, не GET. Logout не блокируется credential quota; некорректные cookie/Bearer не являются авторизацией.
- Shared PG budgets имеют отдельный `production:*` namespace: credential600 global/20 IP/5 email за фиксированные15 минут; session2000 global/300 IP. Это консервативные начальные ограничения, не измеренная launch-capacity. IP берётся только из canonical `X-Real-IP` за проверенным ingress, не CF/XFF. Существующий local limiter60/5 не ослаблен. Перед включением проверить Caddy overwrite и bind Next на127.0.0.1.
- Для чтения статуса платежа выделен отдельный счётчик `production:payment-status` с теми же пределами в 300 запросов на IP и 2 000 суммарно за 15 минут. Все виды размещения и отклики используют один счётчик. Его выбирает сервер только для проверенного POST с действием `order`. Подготовка, восстановление по ключу и переход к оплате остаются в основном лимите сессии. Оба лимита могут расходоваться одновременно. Приёмка на рабочей нагрузке ещё требуется.
- Cookie только host-only `__Host-blizhniy_session`, HttpOnly/Secure/SameSite=Lax/Path=/, максимум остатка8 часов. Login/session DTO не содержит password hash или session token. Confirm/reset не создают сессию. Ответы без кэширования; sanitized events содержат operation/status/duration/requestId/code, не email/IP/body/token/exception.
- `production-auth-runtime.ts` создаёт один lazy pool/cipher. Перед первой бизнес-записью проверяет имя роли, отсутствие super/create-role/create-db/replication/bypass-RLS, CREATE на app/public/БД, TEMP и UPDATE роли пользователя; проверяет delivery schema/read grants. Ошибка startup закрывает pool и остаётся отказом до restart, без перехода на owner/legacy credentials. Импорт/invalid request не открывают pool, не читают ключ, не отправляют SMTP и не применяют миграции.
- Recovery в новом контуре коммитится **до**202, не запускает volatile background work. Existing/missing/pending email имеют одинаковое тело ответа; абсолютная неразличимость timing под DB contention не заявляется. Ошибка queue/commit — generic unavailable, не основание для автоматического destructive retry. Прежний local async capture contract сохранён.

Проверки12.10.2026: native1092/1092, isolated PG/HTTP/Chromium116/116, build58, types/lint без ошибок (одно прежнее lint warning). Новые production-style Request+PG сценарии проверяют signup/queue/confirmation/cookie/session/logout/recovery/reset и shared limiter; CAPTCHA/SMTP в них тестовые, реальный внешний provider и привилегии Timeweb runtime ими не подтверждены. Отдельные runtime unit probes отказали elevated/wrong roles/missing schema и проверили lazy singleton/key zeroing. Инверсия CAPTCHA guard обнаружена4 тестами и отменена. Code Graph дал неполный backend impact, поэтому реальные consumers сверены исходниками, а не объявлены изолированными.

Следующий этап: применить проверенный bootstrap/grants, установить согласованный ключ и защищённую runtime-конфигурацию, проверить worker и настоящий доменный signup→mail→confirm→login→logout→reset. Новый Auth не включать до завершения этих проверок и переноса предметных API. Формы и отдельный account endpoint не означают завершения переноса остальных Supabase consumers.

## Отдельный процесс очереди

`scripts/auth-mail-worker.mjs` запускается явно под непривилегированным Linux UID на Node22≥22.18. Только `--check` либо `--run`, без dotenv, паролей/путей в argv, custom source loader или нового bundler. Runtime использует явные `.ts` imports по [правилам Node22](https://nodejs.org/download/release/v22.21.0/docs/api/typescript.html) и общий с HTTP `verifyProductionAuthDatabase`; HTTP singleton не запускает очередь. Каждый процесс создаёт и закрывает свой pool, не применяет SQL migrations/grants и не обращается к legacy/capture backend.

- `--check`: строгая production-конфигурация, ключ, роль/схема БД и SMTP verify; без claim/send/purge. SMTP verify не доказывает получение письма.
- `--run`: recoverAbandoned100 → pruneExpiredMail100 → SMTP verify → максимум3 последовательных runOne, остановка при idle. Только существующая outbox-политика решает retry; unknown не отправляется повторно. Ошибка SMTP verify происходит до claim. Очистка выполняется и при отказе SMTP, если БД доступна.
- SIGTERM/SIGINT прекращает новые операции после текущей попытки и закрывает pool. Потеря процесса после sending остаётся unknown при следующем recovery; никаких гарантий exactly-once SMTP или отзыва уже начатого письма нет.

Шаблоны `ops/systemd/blizhniy-auth-mail.service` / `.timer`: UID/group blizhniy-mail, явный `/opt/blizhniy-node22/bin/node`, oneshot, запуск через15с после завершения, без Restart. [OnUnitInactiveSec](https://github.com/systemd/systemd/blob/main/man/systemd.timer.xml) не предполагает параллельные экземпляры одной service. TimeoutStart120с, затем до45с на остановку; после этого cgroup принудительно завершается. MemoryMax256MiB/swap0, CPU50%, TasksMax32, core dumps выключены, no-new-privileges, readonly system/home и закрытые каталоги Auth/staging. Это ограничения ресурса/доступа, не доказательство безопасности всего процесса.

Установка отдельно от CI: создать non-login UID/group; проверить точную версию Node22 и deployed scripts; проверить templates через `systemd-analyze verify`; установить root-owned0644 units и daemon-reload. Само копирование units **не включает таймер**. До готовности БД/ключа/config не создавать worker.env и не выполнять enable/start; ConditionPathExists предотвращает случайный запуск без файла, но не проверяет его содержимое.

Конфигурация: root-owned0600 `/etc/blizhniy/mail-worker/worker.env`, читаемый systemd, содержит согласованные primary runtime/TLS/SMTP/Auth параметры (не staging owner credentials). Ключ очереди `/etc/blizhniy/mail-worker/mail.key` —32байта, owner blizhniy-mail0600 под его700 каталогом; CA также расположен в доступном worker каталоге. Если HTTP остаётся под другим UID, ему нужна отдельная owned0600 копия **тех же байтов**, не новый ключ: существующий key reader проверяет UID. Не ослаблять permissions/key-reader ради совместного доступа. EnvironmentFile — не shell: сохранять backslash/quotes по правилам systemd, не выполнять source/eval.

После установки конфигурации выполнить `--check` от blizhniy-mail с этим защищённым окружением, затем одну реальную доменную регистрацию и `systemctl start blizhniy-auth-mail.service`. Только после проверки доставки/подтверждения включить `systemctl enable --now blizhniy-auth-mail.timer`. Откат: disable/stop timer, stop service с ожиданием текущей попытки; не удалять БД, ключи или неизвестные jobs, не переочередять unknown автоматически. При остановке больше чем через lease60с итог определяется durable state, не exit code процесса.

Журнал отвечает на вопросы: запускается ли задача, на каком этапе отказ, сколько обработано/очищено, сколько SMTP accepted/failed/unknown. Одна JSON-строка содержит runId, entryPoint(cli/systemd), mode, status, durationMs, counts и закрытый failureStage. Без job/user ID, email, токена, ciphertext, SMTP exception или environment. `complete` означает завершённый batch, не успешную доставку всех сообщений; смотреть outcomes. Для диагностики — `journalctl -u blizhniy-auth-mail.service` и агрегаты `SELECT state,count(*) FROM app.mail_outbox GROUP BY state` через разрешённый операторский доступ, без payload. Unknown/failed требуют проверки SMTP/журнала и решения оператора; истёкшие payloads удаляются штатным TTL. Backlog/age alerts, централизованные metrics/traces и доставка оповещений ещё остаются L25, не объявляются установленными этим JSON-журналом.

Локальные доказательства: CLI действительно импортирует TS и до сети отказывает при выключенном режиме; lifecycle/abort/error tests, systemd parser и restricted-role PostgreSQL queue → batch → fake transport → confirmation. SMTP в queue integration синтетический; настоящий worker с production-конфигурацией на VPS ещё требует отдельной проверки.

## Официальные источники

- [Timeweb Cloud: SMTP-параметры](https://timeweb.cloud/docs/mail/email-clients-configuration).
- [Nodemailer: SMTP/TLS, таймауты, verify и ограничения источников](https://nodemailer.com/smtp).
- [Nodemailer: поля сообщения](https://nodemailer.com/message).
- [Node22: authenticated cipher/AAD](https://nodejs.org/docs/latest-v22.x/api/crypto.html#ciphersetaadbuffer-options).
- [PostgreSQL18: ограничения таблиц](https://www.postgresql.org/docs/18/ddl-constraints.html).
- [PostgreSQL18: SKIP LOCKED и блокировки очереди](https://www.postgresql.org/docs/18/sql-select.html#SQL-FOR-UPDATE-SHARE).
