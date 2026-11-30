FROM python:3.11-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/data/voiceops.db

COPY app ./app
COPY tests ./tests

RUN mkdir -p /data

EXPOSE 3000

CMD ["python", "-m", "app.server"]
