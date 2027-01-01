FROM python:3.11-slim AS models
WORKDIR /build
COPY runtime_models.py runtime-models.sha256 ./
COPY artifacts ./artifacts
RUN python -u runtime_models.py
COPY package_vision/ ./package_vision/
RUN python -m package_vision.assets --prepare

FROM python:3.11-slim AS runtime

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    OMP_NUM_THREADS=2 \
    OPENBLAS_NUM_THREADS=1

# OpenCV / ONNX Runtime / Pillow runtime libraries
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-docker.txt .
RUN --mount=type=cache,target=/root/.cache/pip \
    python -m pip install --timeout 120 --retries 5 --upgrade pip==26.3.1 setuptools==84.2.1 \
    && python -m pip install --timeout 120 --retries 5 -r requirements-docker.txt && python -m pip check \
    && python -c "import torch; assert torch.version.cuda, 'A CUDA build of PyTorch is required'"

COPY app.py bilingual_mapper.py calibration.py context_negation.py dl_models.py hazard_auditor.py inspection_evidence.py microbiology_kinetics.py ocr_analyzer.py ocr_kv_extractor.py semantic_encoder.py ./
COPY inspection_api.py inspection_chinese.py inspection_features.py inspection_native.py inspection_boundary.py inspection_context.py cn-encoder.sha256 review_confidence.py review_guard.py review-calibration.json ./
COPY data/cn_en_auto_dict.json ./data/cn_en_auto_dict.json
COPY artifacts/*_metrics.json artifacts/external_audit_*.json ./artifacts/
COPY --from=models /build/runtime/ ./artifacts/

COPY --from=models /build/artifacts/dinov2_vits14_pretrain.pth ./artifacts/
COPY --from=models /build/package_vision/ ./package_vision/
ENV DL_PACKAGE_VISION=required

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "from urllib.request import urlopen; urlopen('http://127.0.0.1:8000/ready', timeout=3)"

CMD ["uvicorn", "inspection_api:app", "--host", "0.0.0.0", "--port", "8000"]
