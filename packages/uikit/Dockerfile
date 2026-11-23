FROM node:22-alpine AS builder
WORKDIR /app

RUN npm install -g pnpm@8.15.4

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/uikit/package.json ./packages/uikit/
COPY tooling/typescript-config/package.json ./tooling/typescript-config/

RUN pnpm install --frozen-lockfile --ignore-scripts

COPY packages/uikit/ ./packages/uikit/
COPY tooling/typescript-config/ ./tooling/typescript-config/

RUN pnpm --filter @sigla/uikit run build-storybook

FROM nginx:alpine
COPY --from=builder /app/packages/uikit/storybook-static /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
