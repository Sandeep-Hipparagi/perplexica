FROM python:3.12-slim

WORKDIR /app

COPY packages/bridge-contracts /app/packages/bridge-contracts
COPY services/harness2 /app/services/harness2

RUN pip install --no-cache-dir -e /app/services/harness2 \
    fastapi uvicorn pydantic httpx

ENV PYTHONPATH=/app/packages/bridge-contracts/python
ENV HARNESS2_HOST=0.0.0.0
ENV HARNESS2_PORT=8001

EXPOSE 8001

CMD ["python", "-m", "harness2.integrations.vane.server"]
