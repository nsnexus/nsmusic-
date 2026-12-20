FROM node:20-bookworm-slim

# FFmpeg (com libass para a letra), fontes da letra (Montserrat + DejaVu para ♪ e ♥)
# e Python para a separação de voz com Demucs (playback / karaokê sem voz).
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fonts-freefont-ttf \
    fonts-montserrat \
    fonts-dejavu-core \
    fontconfig \
    python3 \
    python3-pip \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && fc-cache -f

# Demucs em CPU (sem GPU). Versões testadas juntas.
RUN pip3 install --no-cache-dir --break-system-packages \
      torch==2.16.0 torchaudio==2.11.1 --index-url https://download.pytorch.org/whl/cpu \
    && pip3 install --no-cache-dir --break-system-packages demucs==4.1.0 soundfile \
    && python3 -c "from demucs.pretrained import get_model; get_model('htdemucs')"

WORKDIR /app

# Copia dependências e instala
COPY package*.json ./
RUN npm install --omit=dev

# Copia código do microserviço
COPY . .

# Garante permissões na pasta temporária de jobs
RUN mkdir -p /tmp/video-jobs && chmod 777 /tmp/video-jobs

EXPOSE 3100

ENV PORT=3100
ENV NODE_ENV=production

CMD ["node", "server.js"]
