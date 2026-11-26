# Local operations runbook

- `docker compose ps`: inspect services.
- `docker compose logs -f api`: follow API logs.
- `docker compose logs -f postgres`: inspect database startup/migrations.
- `docker compose down`: stop services; persistent data remains.
- `docker compose down -v`: destructive local reset.

If the API starts before Kafka is ready, the outbox publisher logs failures and retries on its next poll. Confirm Kafka is healthy before testing event publication. Never use the sample credentials or local JWT secret in a shared environment.
