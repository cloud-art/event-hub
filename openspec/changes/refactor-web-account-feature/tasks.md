# Tasks

Предусловие: рабочее дерево `apps/web` без чужих незакоммиченных правок в затронутых файлах (`git status --short`). `make quality` и `make test` зелёные на базовом коммите. Результаты записываются с числами. Ручные браузерные сценарии запускаются из `apps/web` против `next start` production-сборки с `WEB_URL` и `ACCOUNT_API_ORIGIN`, как в `apps/web/tests/theme-b-run.sh`. Ответы API в них синтетические, это не проверка Symfony.

Набор сценариев, который в задачах ниже называется **«браузерный набор»**:

- `make test` с фильтром `EVENTHUB_TEST_FILTER=web/`: `account-cancellation.cjs`, `account-entry.cjs`, `account-return-path.mjs`, `catalog-selection.cjs` и новые записи из 6.1;
- вручную: `account-tabs.cjs`, `account-payments.cjs`, `theme-b-personal.cjs` (кабинет), `registration.cjs`, `group-composition.cjs` (запись и группа), `paid-checkout.cjs` (оплата, в том числе `CHECKOUT_SSR_FIXTURE=1`);
- `sh apps/web/tests/theme-b-run.sh`: действия семи экранов RU/EN на 390 и 1280. Пиксельное сравнение с прототипом и сейчас даёт ненулевое различие, поэтому принимается только код действий; внешний вид проверяет эталон D6;
- `sh infra/test/account-browser.sh` (`account-events.cjs`, стенд с TLS-прокси и Mailpit).

## 1. Эталон «до»

- [ ] 1.1 Написать `baseline/capture.cjs` и `baseline/README.md` (как запускать, окружение, перечень состояний) по design D6: состояния кабинета и записи, 390×844 и 1280×900, RU/EN. Для каждого состояния записываются скриншот, `ariaSnapshot()` `main` и диалога, журнал запросов к API (меняющиеся значения заменены метками, совпадение `Idempotency-Key` при повторе отмечено), SSR-HTML и заголовки ответа страниц кабинета и карточки, предупреждения консоли. Проверка: два прогона на одной сборке дают 0 различий по всем файлам (калибровка); в README записаны число состояний и число файлов.
- [ ] 1.2 Снять эталон «до» со сборки базового коммита во временном `git worktree` (worktree удалить после снятия). Проверка: тексты записаны в `baseline/before/`; в README указаны коммит, команда и время; браузерный набор на базовом коммите прошёл (числа подтестов записаны). Иначе падения записаны как существовавшие до изменений.

## 2. Точки входа и тонкая страница

- [ ] 2.1 Добавить `features/account-events/index.ts` (`AccountEventsPage`, `PaymentLink`) и `features/account-events/server.ts` (`accountEventsServerSideProps`). Перенести `getServerSideProps` в `model/routing/account-events-props.ts` без изменений, компонент страницы — в `ui/account-events-page.tsx`. Страница `pages/me/events/[[...path]].tsx` становится двумя реэкспортами. Проверка: SSR-HTML и заголовки `/me/events`, `/me/events/<id>`, 404 для `/me/events/a/b` и `/me/events/Bad_Id` совпадают с эталоном; `npm run typecheck` проходит.
- [ ] 2.2 Добавить `features/registration/server.ts` (`readRegistration`, `guestRegistration`, тип `RegistrationState`) и `features/login/index.ts` (`cardReturnPath`). Перевести `lib/server-session.ts`, `registration` (`PaymentLink`) и `account-events` (`cardReturnPath`, `EventArtwork` из `event-poster`) на точки входа. Проверка: поиск `features/(account-events|registration)/(api|model|ui)/` вне этих фич находит только `apps/web/tests/`; поиск `\.\./\.\./(login|event-poster|account-events)/` внутри двух фич пуст.
- [ ] 2.3 Добавить в `apps/web/.oxlintrc.json` `no-restricted-imports` для `account-events` и `registration`, для алиасных и относительных путей; `tests/` исключить (design D5). Проверка: временное нарушение (импорт `ui/` фичи из `pages/`) даёт ошибку `npm run lint`; после удаления нарушения lint чистый. Если oxlint не поддерживает шаблон, записать это и закрепить границу командами инвариантов skill (см. 7.1).

## 3. Model кабинета

- [ ] 3.1 Перенести `model/personal-state.ts` в `model/personal/personal-state.ts` без изменений содержимого, обновить импорт в `tests/personal-state.mjs`. Проверка: `node --test apps/web/tests/personal-state.mjs` проходит с прежним числом тестов.
- [ ] 3.2 Выделить `model/view/account-view.ts` (тип `AccountView`, `detailOf`, `listOf`, `needsRefresh`) и `model/action/account-action.ts` (`selectedHold`, `selectedRow`, `canConfirm`, `PaidOutcome` и guard из ответа 409). Компонент вызывает их вместо встроенных выражений. Проверка: новый `tests/account-view.mjs` покрывает опрос при `checking`, `refunding`, возврате места и действующей брони, отсутствие опроса для `expired` и подтверждённых, выбор брони и записи, `canConfirm` при согласии; все проходят. Журнал запросов (включая опрос 5 с) совпадает с эталоном.
- [ ] 3.3 Выделить `model/routing/account-location.ts`: пути кабинета и карточки с `?lang=en`, адрес входа с `returnTo` через `cardReturnPath`, разбор и запись `#cancel=`/`#withdraw=`, `restorableAction`, очистку якоря. Проверка: новый `tests/account-location.mjs` проходит. Он проверяет восстановление только доступного действия, отказ для истёкшей брони и `cardReturnPath === "/"`, кодирование идентификатора и `#history`. `account-entry.cjs` и `account-return-path.mjs` проходят.

## 4. API кабинета

- [ ] 4.1 Выделить `api/read-account-view.ts` (таймаут 10 с, `Accept-Language`, 401/403/404/ошибка) и `api/withdraw-hold.ts` (тот же `DELETE`, `credentials`, `redirect`, `cache`, `signal`, `acceptedPaidOutcome`). Проверка: журнал запросов списка, участия, отказа с согласием и без него совпадает с эталоном побайтно, в том числе заголовки.
- [ ] 4.2 Выделить `api/cancellation-reply.ts` с разбором 202, 204, 401, 404 и 409 (`already_paid`, `paid_outcome_confirmation_required` с тремя последствиями и с недопустимым, `cancellation_closed`, прочая ошибка) для отмены и отказа. Проверка: новый `tests/account-cancellation-reply.mjs` покрывает каждую ветку; `account-cancellation.cjs` и `theme-b-personal.cjs` проходят; aria-снимки уведомлений и диалога согласия совпадают с эталоном.
- [ ] 4.3 Выделить `api/payment-destination.ts` из `PaymentLink`: чтение группы, `paymentUrl`, повторный `createPaidCheckout` с ключом и составом `startPayment`, повторное чтение, допустимые 401/403/404. Проверка: `paid-checkout.cjs` и `account-payments.cjs` проходят; журнал запросов перехода к оплате совпадает с эталоном, ключ повтора тот же.

## 5. Хуки и view кабинета

- [ ] 5.1 Выделить `use-account-view.ts`, `use-account-action.ts`, `use-logout.ts`, `list/use-history-tab.ts`. Эффекты, зависимости, `abort`, обработчики `pagehide`/`pageshow`/`visibilitychange` и `reload()` после отмены переносятся без изменений (design D2). Проверка: журнал запросов в сценариях «скрыть вкладку во время чтения», «вернуться из bfcache», «отменить во время фонового опроса», «выйти с ошибкой» совпадает с эталоном; `account-tabs.cjs` проходит (фокус и якорь).
- [ ] 5.2 Разнести разметку по `account-events-view.tsx`, `account-events-skeleton.tsx`, `list/events-list-view.tsx`, `list/event-row-view.tsx`, `detail/event-detail-view.tsx`, `detail/hold-section-view.tsx`, `detail/cancel-dialog-view.tsx`, `common/payment-states-view.tsx`, `common/event-times.tsx`, `common/account-copy.ts` дословно (design D4). Проверка:
  - view не импортируют `@/lib/generated`, `api/`, `next/router`, не обращаются к `location`, `history`, `window`, `document`;
  - ни один файл фичи не длиннее 250 строк (`wc -l`);
  - скриншоты кабинета — 0 отличающихся пикселей с эталоном на 390 и 1280 RU/EN; aria-снимки и SSR-HTML совпадают;
  - в консоли нет предупреждений гидратации.

## 6. Запись

- [ ] 6.1 Перенести `model/access.ts` в `api/read-registration.ts` без изменений и обновить `server.ts`. Выделить `api/submit-registration.ts` и `api/registration-reply.ts`. Проверка:
  - новый `tests/registration-reply.mjs` покрывает `canceled`, `checking` и итоговые статусы → кабинет, `awaiting_payment`, бесплатное `confirmed`, 401, отказы со сбросом команды (422 `invalid_participants`, 409 из списка) и без сброса, 5xx `payment_unavailable`, потерянный ответ;
  - SSR-HTML карточки для гостя и вошедшего совпадает с эталоном;
  - журнал запросов записи совпадает с эталоном.
- [ ] 6.2 Выделить `model/draft/participant-rows.ts`, `participants-check.ts`, `registration-command.ts`, `use-participant-rows.ts` и `model/price/registration-total.ts`. Проверка:
  - новый `tests/registration-draft.mjs` покрывает флажок «Я участвую» с сохранением черновика, предел 10 строк, пустое имя, повтор адреса без учёта регистра, формат `online`;
  - тест проверяет ключ команды: прежний при `unresolved`, новый после изменения состава без `unresolved`, новый после сброса;
  - `group-composition.cjs` и `registration.cjs` проходят;
  - `paid-checkout.cjs` проходит: повтор после потери ответа идёт с тем же ключом.
- [ ] 6.3 Разнести разметку записи по `registration-status-view.tsx`, `registration-result-view.tsx`, `registration-dialog-view.tsx` и `participant-fieldset-view.tsx`; `registration.tsx` остаётся контейнером. Проверка:
  - фокус результата и поля с ошибкой сохраняется (aria-снимки, `registration.cjs`);
  - скриншоты формы, группы и результатов — 0 отличающихся пикселей с эталоном на 390 и 1280 RU/EN;
  - ни один файл фичи не длиннее 250 строк.

## 7. Сквозная проверка и документы

- [ ] 7.1 Выполнить команды инвариантов skill `feature-structure` (раздел 3) для `F=apps/web/features/account-events` и `F=apps/web/features/registration`, включая граф подпапок `model`. Проверка: пустой вывод каждой команды, кроме допустимых исключений, записанных с причиной (например, `tests/` для чистых функций); циклов в `model` нет.
- [ ] 7.2 Включить в `apps/api/tests/manifest.yaml` записи `web/personal-state.mjs`, `web/account-view.mjs`, `web/account-location.mjs`, `web/account-cancellation-reply.mjs`, `web/registration-reply.mjs`, `web/registration-draft.mjs` с ID требований. Добавить копирование каталогов двух фич и `features/login/model` в `infra/test/api.Dockerfile` и описать в `docs/operations/tests.md`. Проверка: `EVENTHUB_TEST_FILTER=web/ make test` — новые записи прошли, число тестов выросло на 6, остальные результаты не изменились.
- [ ] 7.3 Снять эталон «после» (`baseline/after/`) той же командой, что 1.2. Проверка: `diff -r baseline/before baseline/after` пуст; скриншоты — 0 отличающихся пикселей во всех парах; число пар и файлов записано. Любое отличие объяснено и исправлено, а не принято.
- [ ] 7.4 Прогнать браузерный набор целиком. Проверка: все сценарии прошли с теми же числами подтестов, что в 1.2; падения, существовавшие до изменений, перечислены отдельно.
- [ ] 7.5 Выполнить `make quality` (oxlint с проверкой типов, oxfmt, проверки API) и `cd apps/web && npm run typecheck && npm run build`. Проверка: код 0 у всех команд. В выводе сборки нет предупреждений гидратации и новых предупреждений. Сборка страницы кабинета не тянет код других фич, кроме объявленных точек входа (размер чанка `/me/events` записан до и после).
- [ ] 7.6 Выполнить `make test` (с меткой `web`, без `EVENTHUB_TEST_WEB=0`). Проверка: 0 падений; числа «тестов / прошли / пропущены» записаны и сопоставлены с базовым прогоном 1.2.
- [ ] 7.7 Обновить `apps/web/AGENTS.md`: структура фич по skill `feature-structure`, точки входа `account-events` и `registration`, граница в oxlint; убрать устаревшую строку «Код, библиотеки интерфейса и команды проверок пока отсутствуют», если она не обновлена другим change. Проверка: документ ссылается на существующие файлы; `make quality` зелёный.
