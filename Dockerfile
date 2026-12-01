# ── Stage 1: build the React frontend ────────────────────────────────────────
FROM node:22-alpine AS builder

WORKDIR /app
# Electron is a devDependency only used by the desktop build — don't download its binary
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
# libsignal (a Baileys dependency) is installed from GitHub; force HTTPS, there are no SSH keys here
RUN apk add --no-cache git && git config --global url."https://github.com/".insteadOf "ssh://git@github.com/"
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx vite build

# ── Stage 2: production runtime ───────────────────────────────────────────────
FROM node:22-alpine AS runner

WORKDIR /app

# Production dependencies only
COPY package.json package-lock.json ./
RUN apk add --no-cache --virtual .build git \
 && git config --global url."https://github.com/".insteadOf "ssh://git@github.com/" \
 && npm ci --omit=dev \
 && npm cache clean --force \
 && apk del .build

# Backend source and built frontend
COPY src/backend src/backend
COPY --from=builder /app/dist dist

# Pre-create persistent data dirs (overridden by volume mount at runtime)
RUN mkdir -p /data/uploads/tmp /data/sessions

EXPOSE 3001

ENV NODE_ENV=production \
    USER_DATA_PATH=/data \
    HOST=0.0.0.0 \
    PORT=3001 \
    SKIP_ACTIVATION=1

VOLUME ["/data"]

CMD ["node", "--experimental-sqlite", "src/backend/server.js"]
