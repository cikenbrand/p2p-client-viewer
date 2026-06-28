# --- build ---
FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY . .

# Vite inlines env at build time (must be set here or via --build-arg)
ARG VITE_SIGNAL_URL=https://live.deepstrim.com:3001
ENV VITE_SIGNAL_URL=${VITE_SIGNAL_URL}
ARG VITE_TURN_URL=
ENV VITE_TURN_URL=${VITE_TURN_URL}
ARG VITE_TURN_USERNAME=
ENV VITE_TURN_USERNAME=${VITE_TURN_USERNAME}
ARG VITE_TURN_CREDENTIAL=
ENV VITE_TURN_CREDENTIAL=${VITE_TURN_CREDENTIAL}
ARG VITE_ICE_SERVERS=
ENV VITE_ICE_SERVERS=${VITE_ICE_SERVERS}

RUN npm run build

# --- runtime ---
FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
