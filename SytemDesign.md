---

Medicine Delivery Platform — System Design Documentation

1. Executive summary

A multi-pharmacy marketplace for medicines with per-pharmacy inventory (batches, expiry, reserved), prescription
upload & approval, order orchestration, and rider logistics. Backend is microservices in TypeScript (Node.js + Express),
PostgreSQL (Drizzle ORM), Redis, and an event bus (RabbitMQ/Kafka). Frontend is Next.js for Customer, Vendor, and Admin
apps; mobile apps (React Native/Expo) for Riders.


---

2. High-level architecture (Mermaid)

flowchart LR
subgraph Edge
CDN[CDN / Static Assets]
API_GW[API Gateway / AuthN / Rate-limit]
end

subgraph Frontend
CustomerApp[Next.js Customer]
VendorApp[Next.js Vendor Dashboard]
AdminApp[Next.js Admin]
RiderApp[Mobile App]
end

subgraph Backend
AuthSvc[Auth Service]
CatalogSvc[Catalog Service]
InventorySvc[Inventory Service]
OrderSvc[Order Service]
PrescSvc[Prescription Service]
PaymentSvc[Payment Service (mock/gateway)]
LogisticsSvc[Logistics Service]
NotifySvc[Notifications]
AnalyticsSvc[Analytics]
RealTime[Realtime / Socket Gateway]
end

subgraph Infra
Postgres[Postgres (per service or schema)]
Redis[Redis (cache/locks)]
EventBus[Event Bus (RabbitMQ/Kafka)]
S3[S3 (prescriptions)]
ES[Elasticsearch (search)]
MinIO[MinIO (dev)]
end

CDN --> CustomerApp
CDN --> VendorApp
CDN --> AdminApp
CustomerApp --> API_GW
VendorApp --> API_GW
AdminApp --> API_GW
RiderApp --> RealTime
API_GW --> AuthSvc
API_GW --> CatalogSvc
API_GW --> InventorySvc
API_GW --> OrderSvc
API_GW --> PrescSvc
API_GW --> LogisticsSvc
API_GW --> PaymentSvc
API_GW --> NotifySvc
OrderSvc -->|sync| InventorySvc
OrderSvc -->|async: order.created| EventBus
PrescSvc --> EventBus
InventorySvc --> EventBus
EventBus --> AnalyticsSvc
Services --> Postgres
PrescSvc --> S3
CatalogSvc --> ES
RealTime --> EventBus
RealTime --> API_GW


---

3. Core components & responsibilities

API Gateway / Edge

AuthN (JWT verification), rate limiting, TLS, request logging.

Route aggregation for BFF endpoints used by UIs.

Auth Service

Local (email/password) + social OAuth (Google/Facebook) via Passport.

Issues short-lived access tokens + refresh tokens (rotating + stored hashed).

Admin & RBAC support.

Catalog Service

Medicines and metadata; publishes events to sync to ES.

Handles search queries (via ES) and per-pharmacy price aggregation.

Inventory Service

Owns stocks and reservations.

Atomic reserve/commit/release transactions (SELECT FOR UPDATE).

Periodic TTL cleanup for expired reservations.

Order Service

Orchestrates order lifecycle; implements saga-like orchestration with compensations (release inventory, refund).

Emits order.* events.

Prescription Service

Generates presigned S3 URLs; stores metadata.

Holds approval workflow; only approved prescriptions allow dispensing of prescription-only medicines.

Payment Service

Mock service for dev; integrate real gateway (Stripe/PayU) in prod.

Emits payment events for order progression.

Logistics Service

Creates delivery tasks; assigns riders (auto/manual).

Consumes GPS pings via Realtime gateway.

Notification & Analytics

Async workers consume events for emails/SMS/push and dashboard metrics.

Realtime Gateway

WebSocket or MQTT for live status and GPS (order channels, rider channels).



---

4. Data model summary (owner service)

users (AuthSvc): id(uuid), email, password_hash, role, provider, created_at.

pharmacies (CatalogSvc): id, owner_user_id, name, address, geo.

medicines (CatalogSvc): id, sku, name, brand, is_prescription.

stocks (InventorySvc): id, pharmacy_id, medicine_id, batch_no, quantity, reserved, expiry_date, price.

reservations (InventorySvc): id, reservation_key, pharmacy_id, medicine_id, qty, status, order_id, expires_at.

orders (OrderSvc): id, user_id, pharmacy_id, items (json), total_amount, status, payment_status, prescription_id.

prescriptions (PrescSvc): id, user_id, s3_key, status, reviewer_id.

deliveries (LogisticsSvc): id, order_id, rider_id, status, current_lat,long,eta.

Design choice: UUIDs for global correlation; each service owns its tables.


---

5. Key flows (Mermaid + notes)

Order creation (no-prescription)

sequenceDiagram
participant C as Client
participant API as API_GW
participant O as OrderSvc
participant I as InventorySvc
participant P as PaymentSvc
C->>API: POST /orders (cart)
API->>O: create order (status=created)
O->>I: POST /inventory/reserve (idempotencyKey)
I->>I: BEGIN TX; SELECT FOR UPDATE; increment reserved
I-->>O: reservationId
O->>P: POST /payment/charge
alt payment success
P-->>O: success
O->>I: POST /inventory/commit (reservationId)
O->>EventBus: publish order.created
else payment failed
O->>I: POST /inventory/release (reservationId)
O-->>API: order failed
end

Prescription order

Client uploads file using presigned URL (PrescSvc).

PrescSvc records uploaded then notifies pharmacist via vendor dashboard / notification.

Pharmacist approves -> PrescSvc publishes prescription.approved.

Order proceeds with Inventory reserve only after approved.



---

6. Consistency & concurrency

Strong consistency within InventorySvc: transactions + FOR UPDATE.

Eventual consistency for Catalog -> ES and Analytics.

Use Redis-based distributed locks only for cross-service critical sections that can't be done purely in DB (avoid where
possible).



---

7. Non-functional requirements

Latency & SLA

Catalog read P95 < 200ms (CDN + ES).

Mutating ops (reserve/order) P95 < 1s under normal load.

Availability target: 99.95% for critical services.

Scalability

Stateless services, autoscale replicas.

Read replicas & caching for DB reads.

Event consumers horizontally scalable.

Idempotency

All mutating external endpoints accept Idempotency-Key.

Rate limiting

Per-user & per-IP; stricter on auth and upload endpoints.



---

8. Security & compliance

TLS everywhere. API Gateway terminates TLS.

Short-lived JWTs + rotating refresh tokens stored hashed.

Encrypt PII and prescriptions at rest (S3 SSE + DB encryption where needed).

RBAC controls for pharmacist/admin actions.

Audit logs for prescription approvals and payouts.

Do not store card data; use gateway tokens.



---

9. Observability & SRE

Structured logs to ELK/Cloud logging.

Metrics: Prometheus metrics exported per service (requests, latencies, reserve failure rate, consumer lag).

Tracing: OpenTelemetry, traces sampled and sampled for critical flows.

Dashboards: Grafana for SLOs and operational alerts.

Health checks and readiness probes; Circuit breaker pattern for external calls.



---

10. Failure handling & recoverability

Dead-letter queues for failed events with retry/backoff.

Reservation TTL cleanup job in InventorySvc: periodic cron to release expired reservations and notify Orders.

Compensating transactions: if payment fails after reserve, release inventory; if commit fails, alert and reconcile via
manual/automated job.

Backup & restore: daily DB backups, S3 versioning for prescriptions.



---

11. Deployment & infra (concise)

Local dev: docker-compose (Postgres, Redis, RabbitMQ, MinIO).

Prod: Kubernetes (EKS/GKE/AKS). Use Helm charts, HPA, Cluster Autoscaler.

CI/CD: Build -> Unit tests -> Image scan -> Deploy to staging -> Run smoke tests -> Manual/automated promotion to
production.

Secrets: Vault / Cloud Secrets Manager.



---

12. Testing & verification

Unit tests with Jest.

Integration tests with ephemeral DB (Testcontainers).

Contract tests (Pact) for partner interactions (inventory <-> orders).

E2E tests (Cypress/Playwright) for critical flows (register → order → delivery).

Load tests (k6) focusing on reserve and order creation (race conditions).



---

13. Operational runbook (critical playbooks)

Reservation failure: check inventory logs, run release job, reconcile with order service, notify stakeholders.

Payment gateway outage: circuit trips; switch to degraded mode (cod or wallet) if policy allows; notify users.

Prescription breach suspicion: revoke access to S3 keys, rotate credentials, start incident IR.



---

14. Next steps / artifacts I can produce now

Full architecture diagram (SVG/Mermaid) with network zones (public/private).

docker-compose.yml for local development with seed data.

Detailed OpenAPI for core services (Auth, Inventory, Orders).

Drizzle migration files + sample seed data.

Postman collection for e2e testing.

Which of the above would you like me to generate next?