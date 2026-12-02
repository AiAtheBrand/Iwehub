FROM node:22-alpine AS base
WORKDIR /app

COPY package.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN npm install

COPY apps/web ./apps/web
RUN npm run build --workspace=@iwehub/web

EXPOSE 3000
CMD ["npm", "run", "start", "--workspace=@iwehub/web"]
