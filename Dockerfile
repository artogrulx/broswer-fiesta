# Cedar Remote Browser — Docker image for Render (or any Docker host).
# The Playwright image already contains Chromium plus every library it needs.
# Its version MUST match "playwright" in package.json exactly.
FROM mcr.microsoft.com/playwright:v1.64.1-noble

# Sound: a private PulseAudio server that Chromium plays into, parec to record it (pulseaudio-utils)
# and ffmpeg to encode it as Opus. Optional — without them the server still works, just silently.
RUN apt-get update \
 && apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# package-lock.json pins exact versions; if it was not uploaded, fall back to a normal install.
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund; \
    else npm install --omit=dev --no-audit --no-fund; fi
COPY server.js index.html ./

# Run as the image's unprivileged user. Chromium's own sandbox needs privileges containers
# usually lack, so it is off (CHROMIUM_SANDBOX=1 turns it on where the host allows it).
USER pwuser
ENV NODE_ENV=production
EXPOSE 10000
CMD ["node", "server.js"]
