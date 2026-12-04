FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY public ./public
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends wireguard-tools iptables iproute2 \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY package.json ./
COPY deploy/docker-entrypoint.sh /usr/local/bin/tunnelworks
RUN chmod +x /usr/local/bin/tunnelworks
ENV TW_MODE=live TW_HOST=0.0.0.0 TW_PORT=8787 TW_WG_INTERFACE=wg0 TW_DATA_DIR=/var/lib/tunnelworks
VOLUME ["/var/lib/tunnelworks", "/etc/wireguard"]
EXPOSE 8787 51820/udp
ENTRYPOINT ["/usr/local/bin/tunnelworks"]
