FROM node:24-alpine AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY app app
COPY pages pages
COPY features features
COPY lib lib
COPY components components
COPY next.config.mjs postcss.config.mjs tsconfig.json proxy.ts instrumentation-client.ts ./
FROM base AS production
RUN npm run build
ENV NODE_ENV=production
USER node
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0"]

FROM base AS development
CMD ["npm", "run", "dev", "--", "--hostname", "0.0.0.0"]
