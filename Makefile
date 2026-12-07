COMPOSE ?= docker compose
.DEFAULT_GOAL := start
COMPOSER_CMD ?= composer

.PHONY: quality
quality:
	cd apps/web && npm run lint
	cd apps/web && npm run fmt:check
	cd apps/api && $(COMPOSER_CMD) lint
	cd apps/api && $(COMPOSER_CMD) fmt:check

.PHONY: test test-ci
test:
	@sh infra/test/run.sh local

test-ci:
	@sh infra/test/run.sh ci

.PHONY: start demo
start:
	@sh infra/start.sh

demo:
	@EVENTHUB_ENV=dev sh infra/start.sh

.PHONY: up check down
up:
	$(COMPOSE) up --build -d
	@for attempt in 1 2 3 4 5 6; do \
		$(COMPOSE) exec -T api php bin/prepare.php && break; \
		[ "$$attempt" != 6 ] || exit 1; sleep 2; \
	done
	@for attempt in 1 2 3 4 5 6; do \
		$(MAKE) check && exit 0; \
		[ "$$attempt" != 6 ] || exit 1; sleep 2; \
	done

check:
	$(COMPOSE) exec -T api php bin/check.php

down:
	$(COMPOSE) down

.PHONY: doubles-up
doubles-up:
	@sh infra/prepare-doubles.sh
	COMPOSE_BAKE=false COMPOSE_PARALLEL_LIMIT=1 $(MAKE) -C product-test up

BITRIX_PROJECT ?= eventhub-bitrix
BX := $(COMPOSE) -p $(BITRIX_PROJECT) --env-file apps/bitrix/.local/settings.env -f apps/bitrix/compose.yaml
.PHONY: bitrix-up bitrix-check bitrix-down
bitrix-up:
	@sh apps/bitrix/bootstrap.sh
	$(BX) build cms wizard
	$(BX) up -d --wait --wait-timeout 180 db cms
	$(BX) run --rm --no-deps wizard install
	$(MAKE) bitrix-seed
	$(BX) up -d --build export

.PHONY: bitrix-seed bitrix-dev-meetings
bitrix-seed:
	$(BX) exec -T cms php83 -d short_open_tag=On /www/local/modules/eventhub.content/seed.php

bitrix-dev-meetings:
	@$(BX) exec -T -e EVENTHUB_DEV_REGISTRATION=1 cms php83 -d short_open_tag=On /www/local/modules/eventhub.content/seed.php

.PHONY: bitrix-export
bitrix-export:
	@$(BX) exec -T cms php83 -d short_open_tag=On /www/local/modules/eventhub.content/export.php

bitrix-check:
	$(BX) run --rm --no-deps wizard check

BX_CATALOG := API_PORT=$${BITRIX_API_PORT:-8180} WEB_PORT=$${BITRIX_WEB_PORT:-3180} $(COMPOSE) -p $(BITRIX_PROJECT)-catalog -f compose.yaml -f compose.bitrix-catalog.yaml
.PHONY: bitrix-catalog-up bitrix-import bitrix-mail-up
bitrix-catalog-up:
	$(BX_CATALOG) up -d --build sync api web participant-exports

bitrix-import:
	$(BX_CATALOG) exec -T sync sh bin/sync.sh once

bitrix-mail-up:
	$(BX_CATALOG) --profile mail up -d --build confirmations

bitrix-down:
	$(BX_CATALOG) --profile mail down
	$(BX) down

.PHONY: login-up login-localhost-up login-down login-browser login-browser-wsl login-check
login-up login-localhost-up login-down login-browser login-browser-wsl login-check:
	@sh infra/login/stand.sh $@

.PHONY: demo-check-revoke
demo-check-revoke:
	@python3 infra/login/tests/revoke.py
