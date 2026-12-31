GO           ?= go
VERSION      ?= $(shell cat VERSION)
LDFLAGS      := -s -w -X github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/cli.Version=$(VERSION)
TEST_DB_URL  ?= postgres://zeta_hub:test@127.0.0.1:5432/zeta_hub_test?sslmode=disable

.PHONY: build test test-race test-integration vet fmt check tidy migrate run docker-build

build:
	$(GO) build -trimpath -ldflags "$(LDFLAGS)" -o bin/zeta-hub ./cmd/zeta-hub

test:
	$(GO) test ./...

test-race:
	$(GO) test -race ./...

# Requires a real PostgreSQL database; skipped when the env var is unset.
test-integration:
	ZETA_HUB_TEST_DATABASE_URL="$(TEST_DB_URL)" $(GO) test -race -tags=integration ./...

vet:
	$(GO) vet ./...

fmt:
	gofmt -w .

check: fmt vet test

tidy:
	$(GO) mod tidy

migrate:
	$(GO) run ./cmd/zeta-hub migrate up

run:
	$(GO) run ./cmd/zeta-hub serve --config $(CONFIG)

docker-build:
	docker build -f deploy/Dockerfile -t zeta-hub:dev ../..
