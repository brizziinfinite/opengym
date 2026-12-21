FROM node:22-alpine
WORKDIR /app

# ── AI Coach runtimes ─────────────────────────────────────────────────────────
# Claude's Agent SDK ships with its matching native runtime. Codex is installed as a local
# package so the Coach uses a pinned CLI rather than an arbitrary host binary. Its ChatGPT
# device-code login keeps credentials in the dedicated /codex bind mount, never in this image.
# libgcc/libstdc++ support the native runtimes on Alpine; bubblewrap enforces the Codex
# workspace-only permission profile for agent-spawned commands on Linux.
RUN apk add --no-cache bubblewrap libgcc libstdc++
# ffmpeg turns the exercise GIFs into MP4 for WhatsApp (api/wa/evolution.js), which only animates video.
RUN apk add --no-cache ffmpeg

# Coach jobs run as this user, which is not root and cannot read /data (chmod 0700 at boot).
# The Agent SDK runtime therefore sees its job's temp directory and nothing else — no state files, no
# db.json, no session secret, no provider credential.
RUN addgroup -S coach && adduser -S -G coach -H -s /sbin/nologin coach

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --include=optional \
 && npm cache clean --force \
 && node -e "import('@anthropic-ai/claude-agent-sdk').then(() => console.log('Claude Agent SDK ready'))" \
 && ./node_modules/.bin/codex --version
COPY server.js ./
COPY db/ ./db/
COPY coach/ ./coach/
COPY wa/ ./wa/
COPY spinning/ ./spinning/
COPY nutri/ ./nutri/
# Verify that the production image actually contains the Spinning AI route and
# every static import it needs. Merely building server.js would not detect a
# missing COPY, because the import is resolved only when Node starts.
RUN node --input-type=module -e "const m = await import('./spinning/routes.js'); if (typeof m.spinningRoutes !== 'function') process.exit(1); console.log('Spinning route packaged')"
RUN node --input-type=module -e "const m = await import('./nutri/intake.js'); const x = await import('./nutri/mcp.js'); if (typeof m.nutriEarly !== 'function' || typeof x.buildMcpServer !== 'function') process.exit(1); console.log('Nutrition layer packaged')"
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.js"]
