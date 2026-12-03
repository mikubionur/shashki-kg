FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server.ts tsconfig.json ./
COPY public ./public
USER node
ENV NODE_ENV=production
EXPOSE 3000
CMD ["npm", "start"]
