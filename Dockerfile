# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=aslung-pnpm-store,target=/pnpm/store,sharing=locked \
    install_started=$(date +%s) && \
    corepack pnpm install --frozen-lockfile --store-dir /pnpm/store && \
    echo "[build timing] pnpm install: $(($(date +%s) - install_started)) seconds"

FROM node:24-bookworm-slim AS builder
WORKDIR /app
ARG NODE_BUILD_HEAP_MB=1024
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS="--max-old-space-size=${NODE_BUILD_HEAP_MB}"
RUN --mount=type=cache,id=aslung-next-cache,target=/app/.next/cache,sharing=locked \
    build_started=$(date +%s) && \
    node node_modules/next/dist/bin/next build --webpack && \
    echo "[build timing] Next.js build: $(($(date +%s) - build_started)) seconds"

FROM builder AS test
RUN mkdir -p /app/.tools && node --test tests/csv-timezone.test.mjs tests/wbgt.test.mjs tests/processing.test.mjs tests/processing-view.test.mjs tests/personal-calibration.test.mjs tests/segment-api.test.mjs tests/query-feedback.test.mjs tests/workspace-navigation.test.mjs

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN groupadd --gid 1001 aslung && useradd --uid 1001 --gid aslung --create-home aslung
COPY --from=builder --chown=aslung:aslung /app/.next/standalone ./
COPY --from=builder --chown=aslung:aslung /app/.next/static ./.next/static
COPY --from=builder --chown=aslung:aslung /app/public ./public
COPY --from=builder --chown=aslung:aslung /app/scripts ./scripts
# Worker and admin scripts import raw modules outside Next.js's traced bundle.
# Copy the full library tree so new relative dependencies cannot be omitted.
COPY --from=builder --chown=aslung:aslung /app/lib ./lib
RUN mkdir -p /app/data /app/backups && chown -R aslung:aslung /app/data /app/backups
USER aslung
# Verify worker imports in the final image without opening databases or running jobs.
RUN node --input-type=module -e "await Promise.all(['store','processing-jobs','processing-raw','global-processing','historical-batches','calibration-google','processing-cleanup','hobo','hobo-storage','hobo-cleanup','hobo-notifications','worker-resources'].map(name => import('./lib/' + name + '.mjs'))); console.log('Calibration worker runtime dependencies OK')" \
    && node --input-type=module -e "import {getDisposableEmailPolicy} from './lib/disposable-email.mjs'; if (!getDisposableEmailPolicy().snapshot) process.exit(1)"
EXPOSE 3000
CMD ["node","server.js"]
