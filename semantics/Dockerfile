FROM python:3.11-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
ENV HF_HUB_DISABLE_XET=1 HF_HUB_DOWNLOAD_TIMEOUT=180
RUN pip install --no-cache-dir numpy==2.2.6 onnxruntime==1.22.1 tokenizers==0.21.4 huggingface-hub==0.36.0
RUN python -c "from huggingface_hub import snapshot_download; snapshot_download('Xenova/multilingual-e5-small',revision='761b726dd34fb83930e26aab4e9ac3899aa1fa78',local_dir='/model',allow_patterns=['onnx/model_quantized.onnx','tokenizer.json'])" && chmod -R a+rX /model
ENV HF_HUB_OFFLINE=1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 TOKENIZERS_PARALLELISM=false PYTHONDONTWRITEBYTECODE=1 HOME=/tmp
COPY service.py /service.py
COPY power.py /power.py
USER 65534:65534
CMD ["python","/power.py"]
