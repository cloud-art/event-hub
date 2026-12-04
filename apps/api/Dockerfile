ARG PHP_RUNTIME=cli
FROM php:8.5-${PHP_RUNTIME}-alpine
ARG PHP_RUNTIME
RUN apk add --no-cache libpq \
    && apk add --no-cache --virtual .phpize-deps postgresql-dev $PHPIZE_DEPS \
    && docker-php-ext-install pdo_pgsql \
    && apk del .phpize-deps
COPY --from=composer:2 /usr/bin/composer /usr/local/bin/composer
WORKDIR /app
COPY composer.json composer.lock ./
RUN composer install --no-dev --no-interaction --prefer-dist
COPY config config
COPY src src
COPY public public
COPY bin bin
COPY migrations migrations
COPY tests tests
RUN if [ "$PHP_RUNTIME" = fpm ]; then mkdir -p var && chown www-data:www-data var && cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini" \
    && cp config/fpm-access.conf /usr/local/etc/php-fpm.d/zz-eventhub-access.conf; fi
CMD ["sh", "bin/start.sh"]
