FROM node:20-bookworm-slim

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src

ENV NODE_ENV=production
# Sem porta exposta: o emissor só faz chamadas de saída (Supabase e Sefin Nacional).
USER node
CMD ["node", "src/index.js"]
