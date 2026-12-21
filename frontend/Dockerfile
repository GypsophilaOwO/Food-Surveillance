FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

COPY . .
RUN VITE_FOOD_PUBLIC=true npm run build

FROM nginx:1.28-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist/ /usr/share/nginx/html/food/

EXPOSE 80
HEALTHCHECK --interval=10s --timeout=6s --start-period=10s --retries=5 \
  CMD wget -qO- http://127.0.0.1/food/ | grep -q 'id="root"' && wget -qO- http://127.0.0.1/food/api/ready | grep -qx UP
CMD ["nginx", "-g", "daemon off;"]
