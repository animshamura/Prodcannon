.PHONY: run test fmt lint migrate up down
run:
	go run ./cmd/api
test:
	go test ./...
fmt:
	gofmt -w cmd lib
up:
	docker compose up --build -d
down:
	docker compose down
migrate:
	psql "$(DATABASE_URL)" -f migrations/001_init.sql
