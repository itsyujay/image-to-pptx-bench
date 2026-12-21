# The open-source 2pptx converter (MIT, https://github.com/grayliu18/editable-ppt-2pptx), default mode, CPU only,
# no API keys: PaddleOCR + local IOPaint text removal + editable text boxes.
#   docker build -t i2p-bench-2pptx-oss docker/2pptx-oss/
#   docker run --rm -v "$PWD:/bench" i2p-bench-2pptx-oss python cli.py /bench/corpus/pages/<page> -o /bench/outputs/2pptx-oss/<id>.pptx
FROM python:3.11-slim-bookworm
ARG REF=e1b0edfce1fd9a7b9ff32e3f13a5ba5b745ada66
RUN apt-get update && apt-get install -y --no-install-recommends git libgl1 libglib2.0-0 libgomp1 curl \
 && rm -rf /var/lib/apt/lists/*
RUN git clone https://github.com/grayliu18/editable-ppt-2pptx /app && git -C /app checkout $REF
WORKDIR /app
RUN pip install --no-cache-dir -r requirements.txt && pip install --no-cache-dir iopaint
# IOPaint 1.6 loads LaMa with torch.jit.load, which current torch no longer has: pin a CPU torch that does.
RUN pip install --no-cache-dir torch==2.5.1 torchvision==0.20.1 --index-url https://download.pytorch.org/whl/cpu
RUN cp .env.example .env && sed -i 's/^IOPAINT_DEVICE=.*/IOPAINT_DEVICE=cpu/' .env
