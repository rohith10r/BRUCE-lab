# syntax=docker/dockerfile:1
# Bruce Lab - single image: API + built web UI + common CTF tools.
# Run it locally only (see README "Security model").

# ---- 1. Build web UI and install production deps (native modules need a toolchain)
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./ 
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY apps ./apps
RUN npm run build && npm prune --omit=dev

# ---- 2. Go-based tools, pinned (avoid @latest: unreproducible and a supply-chain risk)
FROM golang:1.23-bookworm AS gotools
ARG NUCLEI_VERSION=v3.3.7
ARG HTTPX_VERSION=v1.6.9
ARG FFUF_VERSION=v2.1.0
ARG GOBUSTER_VERSION=v3.6.0
ENV GOBIN=/out
RUN go install github.com/projectdiscovery/nuclei/v3/cmd/nuclei@${NUCLEI_VERSION} \
 && go install github.com/projectdiscovery/httpx/cmd/httpx@${HTTPX_VERSION} \
 && go install github.com/ffuf/ffuf/v2@${FFUF_VERSION} \
 && go install github.com/OJ/gobuster/v3@${GOBUSTER_VERSION}

# ---- 3. Runtime
FROM node:22-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash curl wget unzip git ca-certificates sqlite3 python3 python3-requests \
      nmap tshark libimage-exiftool-perl imagemagick binwalk foremost scalpel steghide \
    && rm -rf /var/lib/apt/lists/*
COPY --from=gotools /out/ /usr/local/bin/

WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/apps/web/dist ./apps/server/public

# data lives in /app/data (the server resolves it relative to apps/server/src)
RUN mkdir -p /app/data/backups /app/data/evidence && chown -R node:node /app/data
USER node

# 0.0.0.0 is needed so Docker's port mapping can reach the server. Keep the
# published port on host loopback (see docker-compose.yml). The Origin/Host
# checks in src/security.js still apply.
ENV NODE_ENV=production PORT=4781 HOST=0.0.0.0
EXPOSE 4781
WORKDIR /app/apps/server
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://localhost:4781/api/health || exit 1
CMD ["node", "src/index.js"]
