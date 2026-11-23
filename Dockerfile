FROM node:22-alpine

RUN apk add --no-cache ffmpeg openssl

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .
RUN npx prisma generate && npm run build

RUN mkdir -p database backups storage/profiles storage/posts storage/stories storage/reels storage/messages storage/documents storage/voice-notes

EXPOSE 3000

CMD ["npm", "start"]
