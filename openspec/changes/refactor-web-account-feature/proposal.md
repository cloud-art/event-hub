# Proposal

## Why

Личный кабинет и форма записи — самые большие клиентские модули сайта. На защите в них, вероятнее всего, придётся вносить правку по требованию (DEL-004). Сейчас в каждом из них один компонент совмещает все обязанности, поэтому небольшая правка требует читать сотни строк и рискует задеть соседний сценарий.

`apps/web/features/account-events/ui/account-events.tsx` (982 строки) совмещает:

- **словари текстов:** `paymentLabels`, `seatLabels`, `paidConsequences` и около сотни встроенных тернарных выражений `en ? … : …`;
- **чтение server state:** `listAccountEvents`/`getAccountEvent` с таймаутом 10 с и разбором 401/403/404 в состояние `View`. Опрос раз в 5 с идёт, пока есть проверка оплаты, возврат или действующая бронь. Чтение отменяется на `pagehide`, повторяется на `pageshow` (bfcache) и `visibilitychange`;
- **команды:** отмена записи через `cancelRegistration` и отказ от брони через ручной `fetch DELETE …/holds/{id}`, потому что `withdrawUnpaidHold` исключён из Kubb. Сюда же относятся разбор 202/204/404/409 (`already_paid`, `paid_outcome_confirmation_required`, `cancellation_closed`), согласие на финансовое последствие и выход (`logoutBrowser`);
- **навигацию:** редирект на `/login` с `returnTo` и восстановление действия из `#cancel=`/`#withdraw=` после входа. Вкладки «Актуальные/История» синхронизируются с `#history`, адреса строятся через `history.replaceState`;
- **бизнес-условия в JSX:** доступность отмены (`canCancel`), отказа (`canWithdraw && status !== "expired"`), условие опроса, `canConfirm`, фильтрация платежей по броням;
- **разметку:** список с вкладками, строку мероприятия, скелетон, карточку участия, секции броней, список записей, диалог подтверждения, программу, спикеров. Вложенная `renderEvents` объявлена внутри компонента.

`apps/web/features/registration/ui/registration.tsx` (459 строк) совмещает:

- **server state:** чтение доступа записи `readRegistration` (с учётом `initial` из SSR карточки) и отправку `createPaidCheckout`/`createFreeRegistration`;
- **идемпотентность команды:** ключ `Idempotency-Key` переиспользуется после потери ответа и сбрасывается только при отказе по самой команде;
- **разбор ответа:** `canceled`, `checking`, `awaiting_payment`, `confirmed`, 401, ошибки из `registrationCopy.errors`, потерянный ответ;
- **черновик формы:** строки участников, своё место (`id = -1`) с сохранением черновика при снятии флажка, предел 10 строк, проверка имени и повторного адреса, фокус на поле с ошибкой;
- **разметку:** состояния «закрыто/нет доступа/ошибка/гость/отменено/результат», диалог, блок участника, итог стоимости.

Есть и нарушения границ фичи: `registration` импортирует `account-events/ui/payment-link` в обход точки входа. `account-events` импортирует внутренности `login/model` и `event-poster/ui`. `lib/server-session.ts` берёт `registration/model/access`. Страница `pages/me/events/[[...path]].tsx` содержит свой `getServerSideProps`.

## What Changes

- Разложить обе фичи по правилам skill `feature-structure` на три слоя `ui → model → api`:
  - чистые правила и типы отображения — в `model/<область>/`;
  - разбор ответов сервера и вызов, которого нет в кодогенерации, — в `api/`;
  - разметку — в чистые `*-view.tsx`; хуки жизненного цикла и команд — рядом с контейнером.
  Целевое дерево и порядок переноса описаны в [design](design.md).
- Добавить публичные точки входа: `account-events/index.ts`, `account-events/server.ts`, `registration/server.ts`, `login/index.ts` (только `cardReturnPath`). Страница кабинета становится реэкспортом. Внутренние импорты чужих фич заменяются точками входа. Границу закрепляет правило oxlint `no-restricted-imports` для `account-events` и `registration`.
- Чистые функции разбора ответов и правил получают тесты `node --test` в `apps/web/tests/`. Они и существующий `personal-state.mjs` включаются в манифест `make test` с меткой `web`.
- Перед переносом снять эталон и после переноса сравнить с ним. Эталон включает скриншоты состояний кабинета, записи, оплаты и группы на 390 и 1280 RU/EN, aria-снимки и журнал запросов к API.

**Не меняются:** внешний вид, тексты, маршруты и адреса (включая якоря `#cancel=`, `#withdraw=`, `#history`), запросы к API (методы, пути, заголовки, тела, ключи идемпотентности, таймауты, число и порядок), доступность (роли, `aria-*`, фокус), SSR и разметка до гидратации.

**Не входит:**

- Переход на один роутер (App Router или Pages Router): обоснование отказа приведено в design.
- Перевод чтения кабинета на TanStack Query: меняет число и время запросов (design, альтернатива A2).
- Карточка мероприятия `pages/events/[id].tsx` (337 строк) и `features/event-poster/ui/event-posters.tsx` (322 строки). Они относятся к публичному каталогу (CAT-*, UI-001, превью Telegram), а не к кабинету. Для них нужна отдельная фича карточки и своё сравнение SSR-разметки. Это кандидаты для отдельного change.
- Перевод на точки входа остальных фич (`login`, `catalog-filters`, `navigation`, `organizer`), кроме добавления `cardReturnPath` в `login/index.ts`. Устранение зависимости `lib/server-session.ts` от фичи: меняется только путь импорта.
- Перевод встроенных текстов в общий i18n-механизм. Тексты переносятся дословно.
- Изменение кодогенерации Kubb (в том числе добавление `withdrawUnpaidHold`) и зависимостей.

## Capabilities

### New Capabilities

### Modified Capabilities

Нет: поведение кабинета, записи и оплаты не меняется (`skip_specs: true`).

## Impact

- **Код:** `apps/web/features/account-events/`, `apps/web/features/registration/`, `apps/web/features/login/index.ts` (новый), `apps/web/pages/me/events/[[...path]].tsx`, `apps/web/lib/server-session.ts` (путь импорта), `apps/web/.oxlintrc.json`.
- **Тесты:** `apps/web/tests/personal-state.mjs` (путь импорта), новые `node --test` для чистых функций, записи в `apps/api/tests/manifest.yaml`, копирование каталогов фич в `infra/test/api.Dockerfile`, `docs/operations/tests.md`.
- **Требования:** REG-001, REG-002, REG-004, REG-005, PAY-001, PAY-003, PAY-004 (отображение и команды кабинета и записи — без изменения правил), UI-001, UI-002, UI-003, UI-004, TECH-001, DEL-004. Отдельных требований `ACC-*` в `docs/product/requirements.md` нет: кабинет описан REG-005.
- **Зависимости:** нет; change можно остановить после любого шага (design, «Порядок переноса»).
- **Решения и допущения:**
  - Решение: server state остаётся на сгенерированных клиентах Kubb без TanStack Query (design, A2).
  - Допущение: эталон внешнего вида — собственные скриншоты до и после. Эталоны прототипа `align-theme-b-with-client-requirements/review/baseline` для этого не годятся: по `implement-theme-b-in-next/verification.md` они и сейчас дают ненулевое различие.
- **Открытые продуктовые вопросы:** нет. Технические вопросы перечислены в design, раздел «Open Questions».
