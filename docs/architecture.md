# ProdCannon architecture decisions

## ADR-001: Start with a modular monolith

The domain has strong transactional boundaries around stock movement and recall initiation. A modular monolith reduces distributed transaction complexity while preserving module boundaries. Extract services only when scale, ownership or deployment independence justifies it.

## ADR-002: PostgreSQL is the source of truth

Inventory, shipments and recalls require atomic consistency. PostgreSQL transactions and conditional updates protect these invariants. Kafka is an integration channel, not the authoritative state store.

## ADR-003: Transactional outbox

A business transaction inserts its event into `outbox_events` before commit. A background publisher sends pending events to Kafka and marks them published only after acknowledgement. Delivery is at-least-once; consumers must deduplicate by event ID.

## ADR-004: Tenant context from identity

The API resolves tenant identity from a verified JWT. Handlers use this trusted context in all tenant-owned reads and writes. Never accept a tenant identifier from request bodies as authorization context.

## Core invariants

- Inventory quantity must never become negative.
- Shipment dispatch is atomic across all shipment line items.
- A batch can be traced to all shipments that contain it.
- Recall initiation and batch status changes commit together.
- A recall event is not lost between database commit and event publication.
