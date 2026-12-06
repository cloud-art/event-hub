ARG DEPS=eventhub-prod-test-3feb18468b-web:latest
FROM ${DEPS}
USER root
WORKDIR /current
COPY package.json package-lock.json ./
RUN cmp package-lock.json /app/package-lock.json && cmp package.json /app/package.json && mv /app/node_modules ./
COPY app app
COPY pages pages
COPY features features
COPY lib lib
COPY components components
COPY next.config.mjs postcss.config.mjs tsconfig.json proxy.ts ./
RUN npm run build
ENV NODE_ENV=production
USER node
CMD ["node","node_modules/next/dist/bin/next","start","-H","0.0.0.0"]
