FROM node:22-alpine AS base

# Toolchain for building native modules (better-sqlite3)
RUN apk add --no-cache python3 make g++

# Install dependencies
FROM base AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

# Install production-only dependencies (no devDependencies), for the runtime image.
# Uses `base` (not a slim node image) because better-sqlite3 is a production
# dependency and needs python3/make/g++ to compile its native bindings.
FROM base AS prod-deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# Build the application
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Version info (short SHA) is inlined into the Next.js build (see next.config.js)
ARG APP_VERSION=dev
ARG GIT_SHA=unknown
RUN APP_VERSION=$APP_VERSION GIT_SHA=$GIT_SHA npm run build

# Production image
FROM node:22-alpine AS runner
WORKDIR /app

# Install runtime dependencies (speedtest-cli kept as fallback engine)
RUN apk add --no-cache iputils speedtest-cli

# Install Ookla speedtest CLI (static musl build) for live progress output.
# The checksums are for OOKLA_SPEEDTEST_VERSION: update them together. An
# unknown architecture fails the build rather than shipping a binary that
# cannot run and silently falls back to the Python CLI.
ARG OOKLA_SPEEDTEST_VERSION=1.2.0
RUN ARCH="$(apk --print-arch)" && \
    case "$ARCH" in \
      x86_64) ST_ARCH=x86_64; ST_SHA256=5690596c54ff9bed63fa3732f818a05dbc2db19ad36ed68f21ca5f64d5cfeeb7 ;; \
      aarch64) ST_ARCH=aarch64; ST_SHA256=3953d231da3783e2bf8904b6dd72767c5c6e533e163d3742fd0437affa431bd3 ;; \
      armv7) ST_ARCH=armhf; ST_SHA256=e45fcdebbd8a185553535533dd032d6b10bc8c64eee4139b1147b9c09835d08d ;; \
      *) echo "Unsupported architecture for the Ookla CLI: $ARCH" >&2; exit 1 ;; \
    esac && \
    wget -qO /tmp/ookla-speedtest.tgz \
      "https://install.speedtest.net/app/cli/ookla-speedtest-${OOKLA_SPEEDTEST_VERSION}-linux-${ST_ARCH}.tgz" && \
    echo "${ST_SHA256}  /tmp/ookla-speedtest.tgz" | sha256sum -c - && \
    tar -xzf /tmp/ookla-speedtest.tgz -C /usr/local/bin speedtest && \
    rm /tmp/ookla-speedtest.tgz

ENV NODE_ENV=production
ENV OUTPOST_DATA_DIR=/data

# Create non-root user
RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 outpost

# Copy built application
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/src ./src
COPY --from=builder /app/server.js ./

# Create data directory
RUN mkdir -p /data && chown outpost:nodejs /data

USER outpost

EXPOSE 3000

ENV HOSTNAME="0.0.0.0"

# Same precedence as src/port.js.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${OUTPOST_PORT:-${PORT:-3000}}/api/health" > /dev/null || exit 1

CMD ["node", "server.js"]
