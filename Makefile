# `make check` runs every control, in parallel. NPM can point to a newer npm than the system's.
NPM ?= npm
SCENARIO ?= normal
PORT ?= 8000

BUILD := $(CURDIR)/build

BACKEND_CHECKS := check-format check-lint check-types check-tests
FRONTEND_CHECKS := check-ui-lint check-ui-types check-ui-tests check-ui-build check-api-types

.PHONY: check install format types icons demo $(BACKEND_CHECKS) $(FRONTEND_CHECKS)

check:
	@$(MAKE) --no-print-directory -j4 --output-sync=target $(BACKEND_CHECKS) $(FRONTEND_CHECKS)
	@echo "All checks passed."

install:
	cd backend && uv sync --locked
	cd frontend && $(NPM) ci

format:
	cd backend && uv run ruff format .
	cd backend && uv run ruff check --fix .

check-format:
	cd backend && uv run ruff format --check .
check-lint:
	cd backend && uv run ruff check .
check-types:
	cd backend && uv run mypy
check-tests:
	cd backend && uv run pytest -q

check-ui-lint:
	cd frontend && npm run --silent lint
check-ui-types:
	cd frontend && npm run --silent typecheck
check-ui-tests:
	cd frontend && npm run --silent test
check-ui-build:
	cd frontend && npm run --silent build

# The frontend's types are generated from the backend.
types:
	cd backend && uv run python -m vps_dashboard.typescript > ../frontend/src/api/types.ts

check-api-types:
	@cd backend && uv run python -m vps_dashboard.typescript | diff -u ../frontend/src/api/types.ts - \
		|| { echo "Generated types are out of date: run 'make types'."; exit 1; }

icons:
	python3 frontend/icons.py

# The site with made-up data, on this machine only: make demo SCENARIO=normal|quiet|busy|broken|empty
demo: check-ui-build
	cd backend && exec uv run python demo.py $(SCENARIO) --port $(PORT) \
		--folder $(BUILD)/demo/$(SCENARIO) --static-dir ../frontend/dist
