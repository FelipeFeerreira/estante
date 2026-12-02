FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY servidor/src servidor/src
COPY src/core src/core
USER node
EXPOSE 8787
CMD ["node", "--import", "tsx", "servidor/src/index.ts"]
