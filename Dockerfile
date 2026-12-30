# syntax=docker/dockerfile:1
# Imagens: `--target api` e `--target collector`.
FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS base
WORKDIR /app

# O npm ci precisa do package.json de todos os workspaces para conferir o lockfile.
FROM base AS manifests
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/collector/package.json apps/collector/
COPY apps/web/package.json apps/web/

FROM manifests AS api-deps
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund -w @fui-chamado/api

FROM manifests AS collector-deps
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund -w @fui-chamado/collector

FROM manifests AS web-build
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --no-audit --no-fund -w @fui-chamado/web
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
# Chave pública: vai no HTML. Não é segredo.
ARG PUBLIC_TURNSTILE_SITE_KEY=""
ENV PUBLIC_TURNSTILE_SITE_KEY=$PUBLIC_TURNSTILE_SITE_KEY ASTRO_TELEMETRY_DISABLED=1
RUN npm run build -w @fui-chamado/web

# Nas imagens finais, node_modules/@fui-chamado/shared é um link para /app/packages/shared.
# O Node resolve o caminho real, fora de node_modules, e por isso aceita o TypeScript.
# Copie sempre /app inteiro: copiar só node_modules quebra o link.
FROM base AS collector
ENV NODE_ENV=production
COPY --from=collector-deps /app ./
COPY packages/shared/src packages/shared/src
COPY apps/collector/src apps/collector/src
USER node
ENTRYPOINT ["node", "apps/collector/src/main.ts"]

FROM base AS api
ENV NODE_ENV=production \
    PORT=8787 \
    DATABASE_PATH=/data/fui-chamado.db \
    DOCUMENTS_DIR=/data/documents \
    STATIC_DIR=/app/apps/web/dist
COPY --from=api-deps /app ./
COPY packages/shared/src packages/shared/src
COPY apps/api/src apps/api/src
COPY apps/api/migrations apps/api/migrations
COPY --from=web-build /app/apps/web/dist apps/web/dist
RUN mkdir -p /data/documents && chown -R node:node /data
VOLUME /data
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
    CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/api/src/node.ts"]
