FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .
RUN npm run check && npm test && npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
EXPOSE 5000
VOLUME /app/data
ENV NODE_ENV=production
# Shown in the logs. Last, so that a new version reuses every layer above.
ARG LOCALMAIL_BUILD=""
ENV LOCALMAIL_BUILD=$LOCALMAIL_BUILD
# Without npm in between, so that LocalMail hears when it has to stop
CMD ["node", "dist/index.cjs"]
