FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json* ./
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ENV SESSION_SECRET=build-time-placeholder-secret-32chars
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends tzdata \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV TZ=Asia/Shanghai
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV DATA_DIR=/data
ENV DB_PATH=/data/db/bugboard.sqlite
ENV UPLOADS_DIR=/data/uploads
RUN mkdir -p /data/db /data/uploads \
  && groupadd -r bugboard && useradd -r -g bugboard bugboard \
  && chown -R bugboard:bugboard /data
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/mcp ./mcp
COPY --from=builder /app/CHANGELOG.md ./CHANGELOG.md
COPY --from=builder /app/docs/user-manual.md ./docs/user-manual.md
RUN mkdir -p /app/data/agent-files \
  && chown -R bugboard:bugboard /app/data
USER bugboard
EXPOSE 3000
VOLUME ["/data"]
CMD ["node", "server.js"]
