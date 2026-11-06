# Playwright version must match package.json exactly.
FROM mcr.microsoft.com/playwright:v1.64.1-noble
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js index.html ./
# Run as the image's non-root user. Chromium sandbox is disabled for Docker compatibility;
# browse trusted destinations and keep access password-protected.
RUN chown -R pwuser:pwuser /app
USER pwuser
ENV NODE_ENV=production
EXPOSE 10000
CMD ["node", "server.js"]
