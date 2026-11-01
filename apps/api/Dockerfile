# All Docker builds run on EC2. Digest verified against the registry on 2026-11-01.
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da
FROM ${NODE_IMAGE} AS base
WORKDIR /app
ENV CI=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate

FROM base AS dependencies
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json ./apps/api/package.json
RUN pnpm --filter @unsaid/api... install --frozen-lockfile

FROM dependencies AS build
COPY apps/api ./apps/api
RUN pnpm --filter @unsaid/api lint \
 && pnpm --filter @unsaid/api typecheck \
 && pnpm --filter @unsaid/api test \
 && pnpm --filter @unsaid/api build

# Only run in a separate, disposable Compose project on EC2, with test DB/Redis.
FROM build AS test
CMD ["pnpm", "--filter", "@unsaid/api", "test:integration"]

FROM build AS production-dependencies
RUN pnpm --filter @unsaid/api deploy --legacy --prod /production

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=production-dependencies --chown=node:node /production ./apps/api
USER node
EXPOSE 3000 3001
CMD ["node", "apps/api/dist/main.js"]
