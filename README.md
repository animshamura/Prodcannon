<div align="center">

# ProdCannon

**Product traceability and recall orchestration for multi-tenant supply chains.**

*When a batch goes wrong, know in minutes which shipments carried it and where they went.*

![Go](https://img.shields.io/badge/Go-1.23-00ADD8?logo=go&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![Kafka](https://img.shields.io/badge/Kafka-3.9-231F20?logo=apachekafka&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

![Overview dashboard](docs/screenshots/15.png)

</div>

---

## Table of Contents

1. [Project Overview](#project-overview)
2. [Key Features](#key-features)
3. [Demo Screenshots](#demo-screenshots)
4. [System Architecture](#system-architecture)
5. [Tech Stack](#tech-stack)
6. [Data Model](#data-model)
7. [Quick Start](#quick-start)
8. [Deploy on Vercel](#deploy-on-vercel)
9. [Configuration](#configuration)
9. [Web Console](#web-console)
10. [API Reference](#api-reference)
11. [Security and Design Notes](#security-and-design-notes)
12. [Testing and CI](#testing-and-ci)
13. [Repository Layout](#repository-layout)
14. [Documentation](#documentation)
15. [Production Hardening Roadmap](#production-hardening-roadmap)
16. [License](#license)

---

## Project Overview

ProdCannon is a backend-first platform that models the lifecycle of a physical product, from production batch to warehouse stock, shipment and, when something goes wrong, recall. Every record is scoped to an organization (tenant), and every state change is written to an audit trail.

### The problem

When a quality failure is found in a batch of food, medicine or any other regulated goods, operators need to answer quickly:

- Which shipments contained this batch?
- Where did those shipments go?
- How much stock is still in our warehouses?
- Who did what, and when?

Answering these from spreadsheets and emails is slow and error-prone. ProdCannon keeps one transactional source of truth so those answers are a single query.

### What it does

| Capability | Description |
|---|---|
| **Product and batch registry** | Register products (SKU, manufacturer) and production batches with manufacture and expiry dates. |
| **Warehouse and inventory** | Create warehouses and adjust stock per batch and warehouse, with a reason recorded for every change. |
| **Shipment orchestration** | Build draft shipments and dispatch them atomically. Dispatch fails if any batch lacks stock, so inventory cannot oversell. |
| **Traceability** | Trace any batch to its lineage, units shipped and every destination. |
| **Recall management** | Start a recall against one or more batches. Batches are marked `recalled` and an event is published reliably. |
| **Audit trail** | Searchable log of tenant activity with actor, action and resource. |
| **Role-based access** | `owner`, `admin`, `manager`, `operator` and `viewer` roles. Viewers are read-only. |

---

## Key Features

- **Multi-tenant isolation.** Tenant identity comes from the signed JWT, never from request bodies. All tenant-owned tables carry `tenant_id`.
- **Atomic inventory.** Dispatch and stock adjustment use database transactions and conditional updates. Quantity can never go negative.
- **Transactional outbox.** Domain events are committed in the same transaction as the business change, then published to Kafka asynchronously with at-least-once delivery.
- **Auditable by default.** State-changing operations write audit log entries.
- **Modular monolith.** Strong transactional boundaries with clear seams for later extraction.
- **No-build web console.** Plain HTML, CSS and ES modules served by nginx, with no toolchain required.
- **Container-first.** One `docker compose up` brings up the database, cache, broker, API and UI.

---

## Demo Screenshots

All screenshots are in [`docs/screenshots/`](docs/screenshots).

### Authentication

| Sign in | Create organization |
|:---:|:---:|
| ![Sign in](docs/screenshots/01.png) | ![Create organization](docs/screenshots/02.png) |
| Sign in with organization slug, email and password. | Self-service onboarding creates the tenant and its owner account. |

### Operations

| Products | New product |
|:---:|:---:|
| ![Products](docs/screenshots/06.png) | ![New product drawer](docs/screenshots/05.png) |
| Product registry with SKU, manufacturer and a shortcut to register a batch. | Slide-over form for creating a product. |

| Register batch | Batches |
|:---:|:---:|
| ![Register batch](docs/screenshots/08.png) | ![Batches](docs/screenshots/07.png) |
| Batch code, manufacture and expiry dates, and quantity produced. | Batch registry and its empty state. |

### Recalls and audit

| Recalls | Audit trail |
|:---:|:---:|
| ![Recalls](docs/screenshots/12.png) | ![Audit trail](docs/screenshots/14.png) |
| Recall list with a one-click entry point to start a recall. | Searchable, filterable log of every action in the organization. |

<details>
<summary><b>More screenshots</b></summary>

<br>

| Warehouses | Shipments | Trace |
|:---:|:---:|:---:|
| ![Warehouses](docs/screenshots/09.png) | ![Shipments](docs/screenshots/10.png) | ![Trace](docs/screenshots/11.png) |

| Empty products | Recalls (empty) |
|:---:|:---:|
| ![Products empty state](docs/screenshots/04.png) | ![Recalls empty state](docs/screenshots/13.png) |

Full contact sheet: [`docs/screenshots/contact-sheet.jpg`](docs/screenshots/contact-sheet.jpg)

</details>

---

## System Architecture

ProdCannon is a **modular monolith with event-driven integration seams**. The domain has strong transactional boundaries around stock movement and recall initiation, so a single deployable avoids distributed-transaction complexity while keeping module boundaries clean.

```mermaid
flowchart LR
    subgraph Client
        UI["Web Console<br/>(nginx :3000)"]
        CLI["curl / API clients"]
    end

    subgraph API["Go API (:8080)"]
        direction TB
        MW["Security headers<br/>JWT auth + tenant context<br/>Role checks"]
        ID["Identity and organization"]
        REG["Product and batch registry"]
        INV["Warehouse and inventory"]
        SHP["Shipment orchestration"]
        TRC["Traceability queries"]
        RCL["Recall management"]
        AUD["Audit trail"]
        MW --> ID & REG & INV & SHP & TRC & RCL & AUD
    end

    PG[("PostgreSQL 16<br/>business data + outbox")]
    PUB["Outbox publisher<br/>(background goroutine)"]
    KF[["Kafka<br/>topic: prodcannon.events"]]
    RD[("Redis 7<br/>reserved for cache and rate limiting")]
    CON["Downstream consumers<br/>(idempotent by event ID)"]

    UI -- "/api/*" --> MW
    CLI --> MW
    ID & REG & INV & SHP & TRC & RCL & AUD --> PG
    PG --> PUB --> KF --> CON
    API -.-> RD
```

### Request flow

1. The client sends a request with `Authorization: Bearer <JWT>`.
2. Middleware verifies the token and puts `{user, tenant, role}` into the request context.
3. Handlers read and write only rows belonging to that tenant.
4. Business changes and their outbox event commit in **one transaction**.
5. A background publisher polls `outbox_events`, publishes to Kafka, and marks events as published only after acknowledgement.

### Recall sequence

```mermaid
sequenceDiagram
    autonumber
    participant U as Operator
    participant A as Go API
    participant D as PostgreSQL
    participant P as Outbox publisher
    participant K as Kafka

    U->>A: POST /v1/recalls (batch_ids)
    A->>A: Verify JWT and role (owner, admin or manager)
    A->>D: BEGIN
    A->>D: INSERT recall + recall_batches
    A->>D: UPDATE batches SET status = 'recalled'
    A->>D: INSERT audit_logs
    A->>D: INSERT outbox_events (recall.initiated)
    A->>D: COMMIT
    A-->>U: 201 Created
    loop poll
        P->>D: SELECT unpublished events
        P->>K: publish prodcannon.events
        K-->>P: ack
        P->>D: mark published_at
    end
```

### Architecture decisions

| ADR | Decision | Why |
|---|---|---|
| 001 | Start with a modular monolith | Stock movement and recalls need atomic consistency. Extract services only when scale or ownership justifies it. |
| 002 | PostgreSQL is the source of truth | Transactions and conditional updates protect inventory invariants. Kafka is an integration channel, not a state store. |
| 003 | Transactional outbox | No recall event is lost between commit and publish. Delivery is at-least-once, so consumers deduplicate by event ID. |
| 004 | Tenant context from identity | Tenant ID comes from the verified JWT, never from the request body. |

### Core invariants

- Inventory quantity never becomes negative.
- Shipment dispatch is atomic across all line items.
- Every batch can be traced to all shipments that contain it.
- Recall initiation and batch status changes commit together.
- A recall event is not lost between database commit and publication.

Details: [`docs/architecture.md`](docs/architecture.md)

---

## Tech Stack

| Layer | Technology |
|---|---|
| API | Go 1.23, standard library `net/http` |
| Database | PostgreSQL 16 via `pgx` |
| Cache | Redis 7 via `go-redis` (provisioned for cache and rate-limit extensions) |
| Messaging | Apache Kafka 3.9 (KRaft mode) via `kafka-go` |
| Auth | JWT access tokens, bcrypt password hashing |
| Frontend | Vanilla HTML, CSS and ES modules, no build step |
| Serving | nginx with CSP, security headers and `/api` reverse proxy |
| Tooling | Docker Compose, GitHub Actions, Makefile |

---

## Data Model

```mermaid
erDiagram
  TENANTS ||--o{ USERS : owns
  TENANTS ||--o{ PRODUCTS : owns
  PRODUCTS ||--o{ BATCHES : produces
  TENANTS ||--o{ WAREHOUSES : owns
  BATCHES ||--o{ INVENTORY : stocked_as
  WAREHOUSES ||--o{ INVENTORY : stores
  WAREHOUSES ||--o{ SHIPMENTS : originates
  SHIPMENTS ||--o{ SHIPMENT_ITEMS : contains
  BATCHES ||--o{ SHIPMENT_ITEMS : shipped_in
  RECALLS ||--o{ RECALL_BATCHES : includes
  BATCHES ||--o{ RECALL_BATCHES : recalled_by
  USERS ||--o{ RECALLS : initiates
  TENANTS ||--o{ AUDIT_LOGS : records
  TENANTS ||--o{ OUTBOX_EVENTS : publishes
```

Status values enforced by `CHECK` constraints:

| Entity | Statuses |
|---|---|
| Batch | `active`, `quarantined`, `recalled`, `expired` |
| Shipment | `draft`, `dispatched`, `delivered`, `cancelled` |
| Recall | `open`, `investigating`, `executing`, `closed` |
| Recall severity | `low`, `medium`, `high`, `critical` |

Schema: [`migrations/001_init.sql`](migrations/001_init.sql) | Details: [`docs/data-model.md`](docs/data-model.md)

---

## Quick Start

**Requirements:** Docker with Compose v2.

```bash
git clone https://github.com/animshamura/prodcannon.git
cd prodcannon

cp .env.example .env
# Change JWT_SECRET before exposing this service beyond localhost.

docker compose up --build -d
docker compose ps
curl http://localhost:8080/healthz
```

| Service | URL |
|---|---|
| Web console | http://localhost:3000 |
| API | http://localhost:8080 |
| PostgreSQL | `localhost:5432` |
| Redis | `localhost:6379` |
| Kafka | `localhost:9092` |

The first PostgreSQL start applies `migrations/001_init.sql`. To reset local data:

```bash
docker compose down -v
docker compose up --build -d
```

### Run the API without Docker

```bash
go mod download
go run ./cmd/api
```

Set `DATABASE_URL`, `REDIS_ADDR`, `KAFKA_BROKERS` and `JWT_SECRET` for your local services.

### Makefile shortcuts

| Command | Action |
|---|---|
| `make run` | Run the API locally |
| `make test` | Run all Go tests |
| `make fmt` | Format code |
| `make up` / `make down` | Start or stop the Compose stack |
| `make migrate` | Apply the schema using `$DATABASE_URL` |

---

## Deploy on Vercel

The whole app, console and API, runs in one Vercel project. The static console is served from `frontend/`, and the Go API runs as a single serverless function (`api/index.go`) that reuses the same code as `cmd/api`.

```
Browser -> Vercel CDN  -> frontend/        (static console)
        -> /api/*      -> api/index.go     (Go function) -> Neon PostgreSQL
                                                         -> Upstash Redis
                                                         -> Aiven Kafka
```

**Serverless differences**

- There is no background loop. With `OUTBOX_INLINE=true` the API publishes outbox events right after each successful write, and a circuit breaker pauses publishing for a minute after a failure.
- `GET /api/internal/outbox` retries anything still unpublished. It requires `CRON_SECRET` and is called by the cron job in `vercel.json` (daily, so it fits the Hobby plan). Use a shorter schedule on a paid plan.
- Rows are locked with `FOR UPDATE SKIP LOCKED`, so concurrent instances never publish the same event at the same time. Delivery is still at-least-once.

**Steps**

1. Apply `migrations/001_init.sql` to your database (Neon SQL Editor works).
2. Create the Kafka topic `prodcannon.events`.
3. Push the repo to GitHub and import it in Vercel. Leave **Root Directory** empty and **Framework Preset** on *Other*.
4. Add these environment variables (Production):

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon connection string, `sslmode=require`. For the pooled host add `&default_query_exec_mode=simple_protocol`. |
| `DB_MAX_CONNS` | `5` |
| `REDIS_ADDR` | `rediss://default:PASSWORD@HOST:6379` |
| `KAFKA_BROKERS` | `host:port` |
| `KAFKA_CA_CERT`, `KAFKA_CLIENT_CERT`, `KAFKA_CLIENT_KEY` | PEM text, with line breaks written as `\n` or pasted as is |
| `JWT_SECRET` | `openssl rand -hex 32` |
| `JWT_ISSUER` | `prodcannon` |
| `OUTBOX_INLINE` | `true` |
| `CRON_SECRET` | `openssl rand -hex 32` |

5. Deploy, then open `/api/healthz`.

For Kafka username and password instead of certificates, set `KAFKA_TLS=true`, `KAFKA_USERNAME` and `KAFKA_PASSWORD`.

---

## Configuration

Copy `.env.example` to `.env`.

| Variable | Default | Description |
|---|---|---|
| `APP_ENV` | `development` | Runtime environment |
| `HTTP_ADDR` | `:8080` | API listen address |
| `DATABASE_URL` | `postgres://prodcannon:prodcannon@postgres:5432/prodcannon?sslmode=disable` | PostgreSQL connection string |
| `REDIS_ADDR` | `redis:6379` | Redis address |
| `REDIS_PASSWORD` | *(empty)* | Redis password |
| `KAFKA_BROKERS` | `kafka:9092` | Comma-separated Kafka brokers |
| `JWT_SECRET` | placeholder | **Must be unique and at least 32 random characters** |
| `JWT_ISSUER` | `prodcannon` | JWT issuer claim |
| `ACCESS_TOKEN_TTL` | `15m` | Access token lifetime |

> **Warning:** never use the sample credentials or the placeholder JWT secret in a shared environment.

---

## Web Console

A no-build operator console lives in [`frontend/`](frontend/README.md). It is served on http://localhost:3000 and proxies `/api/*` to the Go API, so the browser talks to a single origin.

| Page | Purpose |
|---|---|
| Sign in / Create organization | Authentication and tenant onboarding |
| Overview | Recall status, key counts and recent activity |
| Products | Create and list products |
| Batches | Register batches, adjust stock, start a recall |
| Warehouses | Create warehouses and adjust inventory |
| Shipments | Create and dispatch shipments |
| Trace | Batch lineage diagram, units shipped and destinations |
| Recalls | Initiate and list recalls |
| Audit trail | Search and filter tenant activity |

Role rules from the API are mirrored in the UI: `viewer` is read-only, and starting a recall needs `owner`, `admin` or `manager`.

**Run the UI without Docker:**

```bash
# Against a running API on :8080
node frontend/dev/server.mjs                 # http://localhost:5173

# With no backend at all (in-memory mock of the API)
node frontend/dev/mock-api.mjs &
node frontend/dev/server.mjs
```

---

## API Reference

All `/v1/*` endpoints except registration and login require `Authorization: Bearer <access_token>`. The full contract is in [`docs/openapi.yaml`](docs/openapi.yaml).

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/healthz` | Liveness |
| POST | `/v1/auth/register` | Create tenant and owner |
| POST | `/v1/auth/login` | Issue access token |
| GET | `/v1/me` | Current principal |
| POST / GET | `/v1/products` | Create or list products |
| POST | `/v1/batches` | Register a production batch |
| POST | `/v1/warehouses` | Create warehouse |
| POST | `/v1/inventory/adjust` | Adjust stock with a reason |
| POST | `/v1/shipments` | Create draft shipment |
| POST | `/v1/shipments/{id}/dispatch` | Atomically decrement stock and dispatch |
| GET | `/v1/trace/batches/{id}` | Batch lineage and shipment destinations |
| POST / GET | `/v1/recalls` | Initiate or list recalls |
| GET | `/v1/audit` | Recent tenant audit events |

### Walkthrough

**1. Register an organization**

```bash
curl -X POST http://localhost:8080/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"organization":"Northstar Foods","slug":"northstar-foods","name":"Operations Owner","email":"owner@example.com","password":"change-this-password-123"}'
```

Copy the `access_token` from the response:

```bash
export TOKEN='paste-access-token'
```

Signing in later uses the organization slug:

```bash
curl -X POST http://localhost:8080/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"tenant_slug":"northstar-foods","email":"owner@example.com","password":"change-this-password-123"}'
```

**2. Create a product and a batch**

```bash
curl -X POST http://localhost:8080/v1/products \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"sku":"MILK-1L","name":"Fresh Milk 1L","manufacturer":"Northstar Foods"}'
```

```bash
curl -X POST http://localhost:8080/v1/batches \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"product_id":"PRODUCT_UUID","batch_code":"BATCH-2026-001","manufactured_at":"2026-11-20","expires_at":"2026-12-05","quantity_produced":1000}'
```

**3. Warehouse, stock, shipment and dispatch**

Create a warehouse, add stock with `/v1/inventory/adjust`, create a shipment, then dispatch it. Dispatch fails if any batch lacks sufficient inventory.

**4. Trace the batch**

```bash
curl http://localhost:8080/v1/trace/batches/BATCH_UUID -H "Authorization: Bearer $TOKEN"
```

**5. Initiate a recall**

```bash
curl -X POST http://localhost:8080/v1/recalls \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"recall_number":"RCL-2026-001","title":"Potential contamination","reason":"Quality test failure","severity":"critical","batch_ids":["BATCH_UUID"]}'
```

The recall marks the batches as `recalled` and writes a `recall.initiated` event to the transactional outbox.

---

## Security and Design Notes

- Tenant identity is derived from the signed JWT, never from caller-supplied IDs. Queries scope records by tenant.
- Dispatch and inventory adjustment use transactions and conditional updates to prevent overselling.
- Recall initiation, batch status changes and outbox insertion share one transaction.
- The outbox publisher retries unacknowledged events. Consumers should be idempotent using the event UUID.
- Passwords are bcrypt hashed. Registration requires 12+ characters.
- The API enforces request size limits, strict JSON decoding, security headers and server timeouts.
- The web UI is served with a strict Content-Security-Policy.

---

## Testing and CI

```bash
go test ./...            # unit tests (JWT, password hashing)
go test -race ./...
go vet ./...
```

GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push and pull request: Go 1.23 setup, `gofmt` check, `go test -race ./...` and `go vet ./...`.

---

## Repository Layout

```text
prodcannon/
├── cmd/api/                 API entrypoint and route composition
├── internal/
│   ├── config/              Environment configuration
│   └── platform/
│       ├── auth/            JWT issue and verify
│       ├── database/        PostgreSQL connection
│       ├── events/          Transactional outbox and Kafka publisher
│       ├── httpx/           HTTP helpers (JSON, errors, bearer parsing)
│       └── password/        bcrypt hashing
├── migrations/              PostgreSQL schema
├── frontend/                No-build web console (HTML, CSS, ES modules, nginx)
├── deploy/                  API container build
├── docs/
│   ├── architecture.md      ADRs and invariants
│   ├── data-model.md        ER diagram
│   ├── runbook.md           Local operations
│   ├── openapi.yaml         API contract
│   └── screenshots/         UI screenshots
├── docker-compose.yml       Full local stack
├── Makefile
└── .github/workflows/       CI
```

---

## Documentation

| Document | Contents |
|---|---|
| [Architecture decisions](docs/architecture.md) | ADRs and core invariants |
| [Data model](docs/data-model.md) | Entity relationships |
| [Runbook](docs/runbook.md) | Local operations and troubleshooting |
| [OpenAPI spec](docs/openapi.yaml) | API contract |
| [Frontend guide](frontend/README.md) | Console pages, dev server and mock API |

### Operations cheat sheet

```bash
docker compose ps                  # service status
docker compose logs -f api         # follow API logs
docker compose logs -f postgres    # database startup and migrations
docker compose down                # stop, keep data
docker compose down -v             # stop and wipe local data
```

If the API starts before Kafka is ready, the outbox publisher logs the failure and retries on its next poll.

### Known limitations

- The API has no list endpoints for batches, warehouses, shipments or inventory yet. The web console keeps a per-organization registry in `localStorage` of items created or traced in the browser.
- Access tokens last 15 minutes and there is no refresh endpoint. The UI signs the user out on a 401.
- The API sends no CORS headers, so the UI must be served same-origin or behind the `/api` proxy.

---

## Production Hardening Roadmap

This is an executable foundation, not a claim of audited production readiness. Before real customer or regulated-industry use, add:

- [ ] Migration runner with version tracking and rollback
- [ ] Refresh-token rotation, MFA, password reset, invitations and account lockout
- [ ] Fine-grained permissions and cross-tenant (IDOR) integration tests
- [ ] Rate limiting, request IDs, structured logs, metrics, tracing and readiness checks
- [ ] Kafka topic provisioning, schema governance, consumer groups, DLQ and replay tooling
- [ ] Outbox leasing with `FOR UPDATE SKIP LOCKED`, bounded retries and poison-event handling for multiple replicas
- [ ] Recall workflow state machine, per-recipient acknowledgement, quarantine and closure approvals
- [ ] Inventory movement ledger, reconciliation, returns, partial shipments and delivery confirmation
- [ ] Contract tests, fuzzing, load tests, backup/restore and disaster recovery drills
- [ ] TLS, secrets manager, network policies, least-privilege database roles and security review

---

## License

Released under the [MIT License](LICENSE).