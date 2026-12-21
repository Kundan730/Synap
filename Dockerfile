# LiveKit Cloud agent container. The Vercel frontend is deployed separately.
FROM node:24-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY --chown=node:node . .
USER node

# Keep the LiveKit worker in the foreground. Do not start Next.js in this image.
CMD ["npm", "run", "start:agent"]
