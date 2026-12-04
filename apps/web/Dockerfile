FROM node:24-alpine
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY app app
COPY pages pages
COPY features features
COPY lib lib
COPY components components
COPY next.config.mjs postcss.config.mjs tsconfig.json proxy.ts ./
CMD ["npm", "run", "dev", "--", "--hostname", "0.0.0.0"]
