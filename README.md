# ProdCannon

A backend-first product traceability and recall orchestration platform. ProdCannon models manufacturers, product batches, warehouses, inventory, shipments and recalls with tenant isolation and auditable workflows.

## Web console

A no-build web UI lives in [`frontend/`](frontend/README.md). `docker compose up --build -d` serves it on http://localhost:3000.

## Architecture

This delivery uses a **modular monolith with event-driven integration seams**. It is intentionally a strong first production-shaped release rather than pretending that splitting a small codebase into many services makes it enterprise-grade.

- Go 1.23 HTTP API (`net/http`)
- PostgreSQL 16 for transactional data and tenant-scoped records
- Redis 7 provisioned for caching, rate limiting and distributed coordination extensions
- Kafka for domain event delivery
- Transactional outbox: business event rows are committed with business transactions, then published asynchronously
- JWT access tokens and bcrypt password hashing
- Docker Compose local environment

```text
Client
  |
  v
Go API -- JWT / tenant context
  |
  +-- Identity & organization
  +-- Product / batch registry
  +-- Warehouse & inventory
  +-- Shipment orchestration
  +-- Traceability queries
  +-- Recall management
  +-- Audit trail
  |
  +--> PostgreSQL (transactional source of truth + outbox)
             |
             v
       Outbox publisher ---> Kafka topic: prodcannon.events
  Redis (reserved for cache / rate-limit adapters)
```

## Quick start

Requirements: Docker Compose v2.

```bash
cp .env.example .env
# Change JWT_SECRET before exposing this service beyond localhost.
docker compose up --build -d
docker compose ps
curl http://localhost:8080/healthz
```

The first PostgreSQL startup applies `migrations/001_init.sql`. To reset local data:

```bash
docker compose down -v
docker compose up --build -d
```

For local development without Docker API image:

```bash
go mod download
go run ./cmd/api
```

Set `DATABASE_URL`, `REDIS_ADDR`, `KAFKA_BROKERS`, and `JWT_SECRET` for your local services.

## API overview

All `/v1/*` endpoints except registration and login require `Authorization: Bearer <access_token>`.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/healthz` | Liveness |
| POST | `/v1/auth/register` | Create tenant and owner |
| POST | `/v1/auth/login` | Issue access token |
| GET | `/v1/me` | Current principal |
| POST / GET | `/v1/products` | Create/list products |
| POST | `/v1/batches` | Register a production batch |
| POST | `/v1/warehouses` | Create warehouse |
| POST | `/v1/inventory/adjust` | Adjust stock with reason |
| POST | `/v1/shipments` | Create draft shipment |
| POST | `/v1/shipments/{id}/dispatch` | Atomically reserve/decrement stock and dispatch |
| GET | `/v1/trace/batches/{id}` | Batch lineage and shipment destinations |
| POST / GET | `/v1/recalls` | Initiate/list recalls |
| GET | `/v1/audit` | Recent tenant audit events |

### Register an organization

```bash
curl -X POST http://localhost:8080/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"organization":"Northstar Foods","slug":"northstar-foods","name":"Operations Owner","email":"owner@example.com","password":"change-this-password-123"}'
```

Copy the `access_token` from the response:

```bash
export TOKEN='paste-access-token'
```

### Create a product and batch

```bash
curl -X POST http://localhost:8080/v1/products -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"sku":"MILK-1L","name":"Fresh Milk 1L","manufacturer":"Northstar Foods"}'
```

Use the returned product `id`:

```bash
curl -X POST http://localhost:8080/v1/batches -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"product_id":"PRODUCT_UUID","batch_code":"BATCH-2026-001","manufactured_at":"2026-11-20","expires_at":"2026-12-05","quantity_produced":1000}'
```

Create a warehouse, add stock, create a shipment, and dispatch it. A dispatch fails if any batch lacks sufficient inventory. Then query `/v1/trace/batches/{batch-id}` to see shipment destinations.

### Initiate a recall

```bash
curl -X POST http://localhost:8080/v1/recalls -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"recall_number":"RCL-2026-001","title":"Potential contamination","reason":"Quality test failure","severity":"critical","batch_ids":["BATCH_UUID"]}'
```

A recall marks the specified batches as `recalled` and writes a `recall.initiated` event to the transactional outbox.

## Important implementation notes

- Tenant identity is derived from the signed JWT, never from a caller-supplied tenant ID. Data access queries scope records by tenant.
- Dispatch and inventory adjustment use database transactions and conditional updates to avoid overselling stock.
- Recall initiation, batch status changes and outbox insertion share one database transaction.
- The outbox publisher retries unacknowledged events. Consumers should be idempotent using the event UUID.
- Passwords are bcrypt hashed. JWT secret must be unique and strong outside local development.
- The API has request size limits, strict JSON decoding, basic security headers and server timeouts.

## Production hardening still required

This is an executable foundation, not a claim of audited production readiness. Before real customer or regulated-industry use, add:

1. Database migration runner with version tracking and rollback strategy.
2. Refresh-token rotation, MFA, password reset, invitation and account lockout workflows.
3. Fine-grained permission policies and tenant isolation integration tests (including cross-tenant IDOR tests).
4. Rate limiting, request IDs, structured logs, metrics, tracing and readiness checks.
5. Kafka topic provisioning, schema/version governance, consumer groups, DLQ and replay tooling.
6. Outbox leasing/`FOR UPDATE SKIP LOCKED`, bounded retries and poison-event handling for multiple API replicas.
7. Recall workflow state machine, acknowledgement tracking per distributor/retailer, quarantine workflow and closure approvals.
8. Inventory movement ledger, reconciliation jobs, returns, partial shipment and delivery confirmation.
9. OpenAPI contract, contract tests, fuzzing, load tests, backup/restore and disaster recovery exercises.
10. TLS, secrets manager, network policies, least-privilege database roles and security review.

## Repository layout

```text
cmd/api/                 API entrypoint and route composition
internal/config/         Environment configuration
internal/platform/       Auth, database, HTTP and event infrastructure
internal/modules/        Domain module boundaries (extension point)
migrations/              PostgreSQL schema
 deploy/                 Container build
 docs/                   API and architecture documentation
```

## License

Choose a license before publishing this repository publicly.
