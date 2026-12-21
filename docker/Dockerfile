# Scoring environment: LibreOffice renders every .pptx, Tesseract reads text, Python computes the metrics.
# Fonts are the common free ones (metric-compatible stand-ins for Arial/Times/Calibri/Cambria, Noto for the rest),
# the same for every tool. A font a deck names but does not embed is substituted, as on a machine without it.
#   docker build -t i2p-bench-score docker/
#   docker run --rm -v "$PWD:/bench" -w /bench i2p-bench-score python -I scripts/score_all.py
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OMP_THREAD_LIMIT=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
    libreoffice-impress poppler-utils fontconfig \
    fonts-liberation fonts-liberation2 fonts-crosextra-carlito fonts-crosextra-caladea fonts-dejavu-core \
    fonts-noto-core fonts-noto-cjk \
    tesseract-ocr tesseract-ocr-eng tesseract-ocr-jpn tesseract-ocr-chi-sim tesseract-ocr-chi-tra \
    tesseract-ocr-fra tesseract-ocr-deu tesseract-ocr-spa tesseract-ocr-kor tesseract-ocr-ita tesseract-ocr-por \
 && rm -rf /var/lib/apt/lists/* && fc-cache -f >/dev/null

RUN pip install --no-cache-dir python-pptx==1.0.2 opencv-python-headless==4.10.0.84 scikit-image==0.24.0 \
    numpy==2.1.3 pytesseract==0.3.13 pillow==11.0.0 rapidfuzz==3.10.1
