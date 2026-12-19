# Build with `--platform linux/arm64` matching AWS Lambda Graviton2 (arm64) and official ortools==9.15.6755 cp311 manylinux_2_26_aarch64 wheel
FROM public.ecr.aws/lambda/python:3.11

WORKDIR ${LAMBDA_TASK_ROOT}

COPY backend/requirements-lambda.txt ./backend/requirements-lambda.txt
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir --only-binary=:all: -r ./backend/requirements-lambda.txt

COPY backend/ ./backend/
COPY schemas/ ./schemas/

ENV PYTHONPATH=${LAMBDA_TASK_ROOT}

CMD ["backend.app.lambda_handler.handler"]
