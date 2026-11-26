# Data model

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

All tenant-owned tables include `tenant_id`. The API must always scope reads and writes using the verified principal's tenant ID. Foreign keys protect referential integrity; handler queries additionally enforce tenant ownership.
