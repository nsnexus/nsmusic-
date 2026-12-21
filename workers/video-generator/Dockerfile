FROM node:20-bookworm-slim

# FFmpeg (com libass para a letra), fontes da letra (Montserrat + DejaVu para ♪ e ♥)
# e Python para a separação de voz com Demucs (playback / karaokê sem voz).
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fonts-freefont-ttf \
    fonts-dejavu-core \
    fontconfig \
    curl \
    python3 \
    python3-pip \
    ca-certificates \
    && mkdir -p /usr/local/share/fonts/montserrat \
    && curl -fsSL -o /usr/local/share/fonts/montserrat/Montserrat-Regular.ttf https://raw.githubusercontent.com/JulietaUla/Montserrat/master/fonts/ttf/Montserrat-Regular.ttf \
    && curl -fsSL -o /usr/local/share/fonts/montserrat/Montserrat-SemiBold.ttf https://raw.githubusercontent.com/JulietaUla/Montserrat/master/fonts/ttf/Montserrat-SemiBold.ttf \
    && curl -fsSL -o /usr/local/share/fonts/montserrat/Montserrat-Bold.ttf https://raw.githubusercontent.com/JulietaUla/Montserrat/master/fonts/ttf/Montserrat-Bold.ttf \
    && rm -rf /var/lib/apt/lists/* \
    && fc-cache -f

# Demucs em CPU (sem GPU) para separar a voz, e faster-whisper (CPU) para o tempo de cada
# palavra da letra. Atualiza o pip do Debian 12 para aceitar metadados de wheels modernos (typing_extensions).
RUN pip3 install --no-cache-dir --break-system-packages --upgrade pip \
    && python3 -m pip install --no-cache-dir --break-system-packages \
      torch==2.16.0 torchaudio==2.11.1 --index-url https://download.pytorch.org/whl/cpu \
    && python3 -m pip install --no-cache-dir --break-system-packages demucs==4.1.0 soundfile \
    && python3 -c "from demucs.pretrained import get_model; get_model('htdemucs')" \
    && python3 -m pip install --no-cache-dir --break-system-packages faster-whisper==1.2.1 \
    && python3 -c "from faster_whisper import WhisperModel; WhisperModel('small', device='cpu', compute_type='int8')"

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
