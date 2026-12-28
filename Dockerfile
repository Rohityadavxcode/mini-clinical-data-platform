FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY pyproject.toml ./
COPY src ./src
COPY README.md prd.md architecture.md rule.md design.md phases.md memory.md NEURO.md CHANGELOG.md TASKS.md ./
COPY docs ./docs

RUN pip install --upgrade pip && pip install .

# Default storage lives in a writable runtime directory (never bake datasets/secrets).
ENV PLATFORM_STORAGE_DIR=/app/artifacts \
    MIN_COHORT_SIZE=10

EXPOSE 8000

CMD ["sh", "-c", "uvicorn clinical_platform.api.app:app --host 0.0.0.0 --port ${PORT:-8000}"]
