FROM debian:bookworm-slim AS fixture
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng && \
    espeak-ng -v it -s 140 -w /prova.wav "Buongiorno, abbiamo un appuntamento venerdì per parlare del preventivo."
FROM python:3.11-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
ENV HF_HUB_DISABLE_XET=1 HF_HUB_DOWNLOAD_TIMEOUT=180
RUN pip install --no-cache-dir faster-whisper==1.2.1 huggingface-hub==0.36.0
RUN python -c "from huggingface_hub import snapshot_download; snapshot_download('Systran/faster-whisper-small',revision='536b0662742c02347bc0e980a01041f333bce120',local_dir='/model',allow_patterns=['config.json','model.bin','tokenizer.json','vocabulary.txt'])" && chmod -R a+rX /model
ENV HF_HUB_OFFLINE=1 OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 HOME=/tmp
COPY --from=fixture /prova.wav /prova.wav
COPY service.py /service.py
COPY power.py /power.py
USER 65534:65534
CMD ["python","/power.py"]
