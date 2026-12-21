#!/usr/bin/env python3
"""Tempo de cada palavra cantada, rodando o Whisper na própria VPS (faster-whisper, CPU).

Uso: python3 whisper_words.py AUDIO [--prompt-file ARQ] [--model small] [--language pt] [--threads 0]
Saída (stdout): JSON {"words": [{"word": "...", "start": 1.23, "end": 1.6}, ...]}

O texto reconhecido não precisa ser perfeito: o worker alinha estas palavras com a letra oficial
do pedido e usa só os tempos. Passar a letra como prompt ajuda o modelo a reconhecer nomes.
"""
import argparse
import json
import os
import subprocess
import sys


def load_audio(path):
    """Decodifica com o FFmpeg para 16 kHz mono float32 (não depende do PyAV, que muda de API)."""
    import numpy as np

    raw = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", path, "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
        check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("audio")
    p.add_argument("--prompt-file", default="")
    p.add_argument("--model", default=os.environ.get("WHISPER_MODEL", "small"))
    p.add_argument("--language", default="pt")
    p.add_argument("--threads", type=int, default=int(os.environ.get("WHISPER_THREADS", "0") or 0))
    a = p.parse_args()

    from faster_whisper import WhisperModel

    prompt = None
    if a.prompt_file and os.path.exists(a.prompt_file):
        with open(a.prompt_file, encoding="utf-8") as f:
            prompt = f.read().strip()[:800] or None

    model = WhisperModel(a.model, device="cpu", compute_type="int8", cpu_threads=a.threads)
    segments, _info = model.transcribe(
        load_audio(a.audio),
        language=a.language,
        word_timestamps=True,
        initial_prompt=prompt,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 700},
        condition_on_previous_text=False,
        beam_size=5,
    )
    words = []
    for seg in segments:
        for w in seg.words or []:
            text = (w.word or "").strip()
            if text:
                words.append({"word": text, "start": round(float(w.start), 3), "end": round(float(w.end), 3)})
    json.dump({"words": words}, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
