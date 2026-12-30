FROM node:24-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./

# Multiplayer server
FROM base AS server
ENV NODE_ENV=production
RUN npm ci --omit=dev
COPY server.js ./
COPY src/score.js ./src/score.js
USER node
EXPOSE 3001
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s CMD wget -qO- http://127.0.0.1:3001/health || exit 1
CMD ["node", "server.js"]

# Production build of the game
FROM base AS build
RUN npm ci
COPY index.html vite.config.js ./
COPY public ./public
COPY src ./src
# The web container forwards multiplayer traffic, so players need one address only
ENV VITE_SAME_ORIGIN=1
RUN npm run build

FROM nginx:1.29-alpine AS web
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
