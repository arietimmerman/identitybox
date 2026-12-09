FROM node:22-alpine
WORKDIR /site
COPY --chown=node:node marketing/server.mjs marketing/inquiry-mail.mjs ./
COPY --chown=node:node marketing/public/ ./public/
COPY --chown=node:node marketing/content/updates.json ./content/updates.json
RUN mkdir -p /data && chown node:node /data
USER node
ENV NODE_ENV=production PORT=3090 DATA_DIR=/data
EXPOSE 3090
CMD ["node", "server.mjs"]
