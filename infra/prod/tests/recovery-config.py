import json
import os
import subprocess


env = dict(PATH=os.environ["PATH"], POSTGRES_PASSWORD="test-postgres", EVENTHUB_DB_PASSWORD="test-eventhub",
           ACCOUNT_API_ORIGIN="https://api.example.test", ACCOUNT_WEB_ORIGIN="https://web.example.test",
           SMTP_URL="smtp://mail:1025", MAIL_FROM="test@example.test", BITRIX_EXPORT_URL="http://export/events")
env.update(GATEWAY_URL="http://gateway:8080", GATEWAY_PUBLIC_ORIGIN="https://pay.example.test",
           GATEWAY_SHOP_ID="test-shop", GATEWAY_SECRET="test-secret", REGISTRATION_EMPLOYEE_DOMAINS="staff.invalid",
           UNLEASH_FEATURES_URL="http://flags/api/client/features", UNLEASH_CLIENT_TOKEN="test-token")
compose = ["docker", "compose", "--env-file", "/dev/null", "-f", "compose.prod.yaml", "config"]
for token in ({}, {"BITRIX_STATUS_TOKEN": ""}):
    result = subprocess.run(compose + ["--quiet"], env=env | token, capture_output=True, timeout=15)
    assert result.returncode and b"BITRIX_STATUS_TOKEN" in result.stderr
env.update(BITRIX_STATUS_TOKEN="prod-test-only", EVENTHUB_DEV_ALIASES="1", EVENTHUB_DEV_REGISTRATION="1")
for enabled in (False, True):
    recovery = dict(ACCOUNT_RECOVERY_WEB_ORIGIN="https://recovery.example.test",
                    ACCOUNT_RECOVERY_REQUEST_PATH="/accounts/recovery/request",
                    ACCOUNT_RECOVERY_RESET_PATH="/accounts/recovery/reset")
    config = subprocess.check_output(["docker", "compose", "--env-file", "/dev/null", "-f", "compose.prod.yaml",
                                      "config", "--format", "json"], env=env | (recovery if enabled else {}), timeout=15)
    services = json.loads(config)["services"]
    assert services["api"]["environment"]["BITRIX_STATUS_TOKEN"] == env["BITRIX_STATUS_TOKEN"]
    assert not {"prepare", "gateway", "mailpit", "cms"} & services.keys()
    for service in services.values():
        assert not {"EVENTHUB_DEV_ALIASES", "EVENTHUB_DEV_REGISTRATION"} & service.get("environment", {}).keys()
    for service, keys in (("flag-sync", ["UNLEASH_FEATURES_URL", "UNLEASH_CLIENT_TOKEN"]),
                          ("api", ["GATEWAY_SECRET", "GATEWAY_URL", "GATEWAY_PUBLIC_ORIGIN", "REGISTRATION_EMPLOYEE_DOMAINS"]),
                          ("payment-refunds", ["SMTP_URL", "MAIL_FROM", "GATEWAY_SECRET"]),
                          ("payment-reconciliation", ["GATEWAY_SHOP_ID", "GATEWAY_URL"])):
        for key in keys:
            assert services[service]["environment"][key] == env[key]
    assert services["payment-notifications"]["command"] == ["php", "bin/payment-notifications.php"]
    for service, keys in (("web", ["ACCOUNT_RECOVERY_REQUEST_PATH", "ACCOUNT_RECOVERY_RESET_PATH"]),
                          ("api", ["ACCOUNT_RECOVERY_WEB_ORIGIN"]), ("account-mail", ["ACCOUNT_RECOVERY_WEB_ORIGIN"])):
        for key in keys:
            assert services[service]["environment"][key] == (recovery[key] if enabled else "")
    assert services["web"]["environment"]["ACCOUNT_API_ORIGIN"] == env["ACCOUNT_API_ORIGIN"]
    for service in ("api", "account-mail"):
        assert services[service]["environment"]["ACCOUNT_WEB_ORIGIN"] == env["ACCOUNT_WEB_ORIGIN"]
print("Compose: включённое и выключенное восстановление проверены без запуска служб.")
