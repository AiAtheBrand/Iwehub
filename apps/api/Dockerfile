FROM node:22-alpine AS base
WORKDIR /app

COPY package.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN npm install

COPY apps/api ./apps/api
RUN npm run db:generate --workspace=@iwehub/api
RUN npm run build --workspace=@iwehub/api

EXPOSE 4000
CMD ["sh", "-c", "npx --workspace=@iwehub/api prisma migrate deploy && node apps/api/dist/main.js"]
