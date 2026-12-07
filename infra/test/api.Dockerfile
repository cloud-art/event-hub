# Образ тестового раннера: тот же PHP 8.5 и pdo_pgsql, что в apps/api/Dockerfile,
# но с зависимостями разработки (PHPUnit). Контекст сборки — apps/api.
# Цель browser добавляет Node.js, Chromium и зависимости apps/web (playwright-core из devDependencies).
FROM php:8.5-cli-alpine AS api
RUN apk add --no-cache libpq \
    && apk add --no-cache --virtual .phpize-deps postgresql-dev $PHPIZE_DEPS \
    && docker-php-ext-install pdo_pgsql \
    && apk del .phpize-deps
COPY --from=composer:2 /usr/bin/composer /usr/local/bin/composer
WORKDIR /app
COPY composer.json composer.lock ./
RUN composer install --no-interaction --prefer-dist --no-progress
COPY . .
RUN composer dump-autoload --no-interaction

FROM node:24-alpine AS web-deps
WORKDIR /web
COPY --from=web package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts

FROM api AS browser
RUN apk add --no-cache nodejs chromium
COPY --from=web-deps /web/node_modules /web/node_modules
COPY --from=web tests /web/tests
# Модуль, который проверяет account-return-path.mjs (Node.js 24 запускает TypeScript без сборки).
COPY --from=web features/login/model /web/features/login/model
COPY --from=infra source/events.json /infra/source/events.json
ENV EVENTHUB_WEB_TESTS=/web/tests
