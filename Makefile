SHELL := /bin/bash
.PHONY: setup dev build test lint up down health

PYTHON ?= $(if $(wildcard services/harness2/.venv/Scripts/python.exe),services/harness2/.venv/Scripts/python.exe,$(if $(wildcard services/harness2/.venv/bin/python),services/harness2/.venv/bin/python,python3))
VANE_DIR := apps/vane
HARNESS2_DIR := services/harness2

setup:
	@echo "==> Setting up Python 3.12 environment for harness2..."
	uv venv --python 3.12 $(HARNESS2_DIR)/.venv
	uv pip install --python $(PYTHON) -e $(HARNESS2_DIR) fastapi uvicorn pydantic httpx pytest ruff tomli
	@echo "==> Setting up Node dependencies for Vane..."
	cd $(VANE_DIR) && npm install --legacy-peer-deps

dev:
	@echo "==> Starting Harness2 bridge on :8001 and Vane on :3000..."
	$(PYTHON) -m harness2.integrations.vane.server & \
	H2_PID=$$!; \
	trap "kill $$H2_PID 2>/dev/null || true" EXIT; \
	cd $(VANE_DIR) && npm run dev -- -p 3000 -H 127.0.0.1

build:
	@echo "==> Typechecking & building Vane..."
	cd $(VANE_DIR) && npx tsc --noEmit && npm run build
	@echo "==> Validating harness2 package & ruff lint..."
	$(PYTHON) -m ruff check $(HARNESS2_DIR)/harness2/integrations

test:
	@echo "==> Running harness2 unit + integration tests..."
	$(PYTHON) -m pytest --basetemp=.pytest_tmp $(HARNESS2_DIR)/tests tests/integration -v
	@echo "==> Running Vane TypeScript check..."
	cd $(VANE_DIR) && npx tsc --noEmit

lint:
	$(PYTHON) -m ruff check $(HARNESS2_DIR)/harness2/integrations tests/integration
	cd $(VANE_DIR) && npm run lint

up:
	docker compose up -d --build

down:
	docker compose down

health:
	@curl -sf http://127.0.0.1:8001/health && echo ""
	@curl -sf http://127.0.0.1:3000/api/harness2/health && echo ""
