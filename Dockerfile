# Stage 1: Build React Client
FROM node:24-bookworm-slim AS client-builder
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2: Build TypeScript Server
FROM node:24-bookworm-slim AS server-builder
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci
COPY server/ ./
RUN npm run build

# Stage 3: Lean Production Runtime (con git e ripgrep per analisi read-only)
FROM node:24-bookworm-slim AS runtime
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    ripgrep \
    ca-certificates \
    poppler-utils \
    tzdata \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=3000
ENV WORKSPACES_DIR=/data/workspaces

COPY server/package*.json ./server/
RUN npm --prefix server ci --omit=dev

COPY --from=server-builder /app/server/dist ./server/dist
COPY server/src/db/migrations ./server/dist/db/migrations
COPY --from=client-builder /app/client/dist ./client/dist

RUN mkdir -p /data/workspaces

EXPOSE 3000

CMD ["node", "server/dist/index.js"]
