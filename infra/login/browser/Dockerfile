FROM alpine:3.22
RUN apk add --no-cache chromium nss-tools nodejs npm && npm install --prefix /opt --no-audit --no-fund playwright-core@1.55.0
# Сценарии apps/web/tests подключают playwright-core по имени пакета.
ENV NODE_PATH=/opt/node_modules
COPY launch.sh check.cjs /opt/
ENTRYPOINT ["sh", "/opt/launch.sh"]
