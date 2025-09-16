# Medicine Delivery Platform — System Design Documentation

## Overview

The platform is a **multi-pharmacy medicine delivery marketplace** with prescription workflow, inventory control, logistics tracking, and dashboards for vendors and admins. It is designed for scalability, security, and compliance with healthcare and payment regulations.

---

## High-Level Architecture

```mermaid
graph TD
  A[Customer Web/Mobile] -->|HTTPS/REST| B[API Gateway]
  V[Vendor Dashboard] -->|HTTPS/REST| B
  AD[Admin Dashboard] -->|HTTPS/REST| B
  R[Rider App] -->|WebSocket/SSE| B

  B --> AU[Auth Service]
  B --> CA[Catalog Service]
  B --> IN[Inventory Service]
  B --> OR[Order Service]
  B --> PR[Prescription Service]
  B --> LO[Logistics Service]
  B --> NO[Notification Service]
  B --> PA[Payment Service]
  B --> AN[Analytics Service]

  subgraph Infra
    DB[(PostgreSQL)]
    RD[(Redis)]
    MQ[(RabbitMQ/Kafka)]
    S3[(S3/MinIO)]
  end

  IN --> DB
  OR --> DB
  PR --> DB
  LO --> DB
  CA --> DB
  AU --> DB
  PA --> DB
  AN --> DB

  IN --> MQ
  OR --> MQ
  PR --> MQ
  LO --> MQ
  NO --> MQ

  PR --> S3
```

---

## Frontend System Design

### Applications

* **Customer Web (Next.js)** — search, browse, cart, checkout, prescription upload, track orders.
* **Vendor Dashboard (Next.js)** — manage stock, review prescriptions, process orders.
* **Admin Dashboard (Next.js)** — onboard vendors, approve medicines, monitor system, view analytics.
* **Rider Mobile App (React Native/Expo)** — delivery assignments, GPS updates.

### Rendering Strategy

* Public catalog pages: **SSR/ISR** for SEO.
* Authenticated flows (checkout, dashboards): **CSR** with JWT.
* Live delivery updates: **WebSocket or SSE**.

### State & Data

* **React Query / SWR** for API state management.
* **Zustand/Redux** for complex vendor/admin states.
* Direct-to-S3 uploads with presigned URLs for prescriptions.

### Security

* HttpOnly cookies for refresh tokens, short-lived access tokens in memory.
* Middleware route protection (Next.js middleware).
* CSRF prevention and input validation.

---

## Backend System Design

### Services

* **Auth Service**: JWT auth, Passport (local + Google/Facebook).
* **Catalog Service**: medicines, pharmacies, pricing.
* **Inventory Service**: stock, batch, reservations, atomic operations.
* **Order Service**: orchestration, state machine, rollback with saga.
* **Prescription Service**: upload, approve/reject workflow.
* **Logistics Service**: rider assignment, GPS tracking.
* **Payment Service**: external integration (mocked in dev).
* **Notification Service**: email/SMS/push via async jobs.
* **Analytics Service**: reporting, aggregates.

### Communication

* **Synchronous (REST)**: critical flows (auth, reserve, order creation).
* **Asynchronous (Events)**: cross-service updates (`order.created`, `prescription.approved`, `delivery.updated`).
* **WebSocket/SSE**: real-time delivery tracking.

### Databases & Storage

* PostgreSQL: primary data store (per-service schema).
* Redis: cache, locks, rate limiting.
* S3: prescriptions, documents.
* RabbitMQ/Kafka: event bus.

### Reliability & Consistency

* Transactions (`SELECT FOR UPDATE`) for stock reservation.
* Saga pattern for order lifecycle with compensating actions.
* Dead-letter queues for failed events.

### Observability

* Prometheus for metrics, Grafana dashboards.
* OpenTelemetry for tracing.
* Centralized structured logging (JSON).

### Security

* TLS everywhere, JWT validation, mTLS between services.
* RBAC/ABAC for sensitive actions (e.g., prescription approval).
* Encryption at rest (Postgres + S3).
* Audit logs for compliance.

---

## End-to-End Flow Example

1. Customer browses catalog → selects medicine.
2. If prescription required, uploads via presigned S3 URL.
3. Customer places order → API Gateway → Order Service.
4. Order Service → Inventory Service: reserve stock.
5. Order Service → Payment Service: charge customer.
6. Events published: `order.created`.
7. Vendor dashboard notified, pharmacist reviews prescription.
8. Once approved, vendor accepts → order packed.
9. Logistics Service assigns rider, updates GPS via WebSocket.
10. Customer sees live status updates until delivery complete.

---

## Deployment

* **Containers**: All services in Docker/Kubernetes.
* **Environments**: Dev, staging, prod.
* **CI/CD**: Automated tests + canary deploys.
* **Infra-as-Code**: Terraform/CloudFormation.

---

## Non-Functional Requirements

* Latency < 200ms for API reads.
* Order consistency > 99.9%.
* Horizontal scalability of stateless services.
* Rate limiting on APIs.
* Idempotency keys for order creation, webhooks.

---

## Acceptance Criteria

* Fully working flow: register → login → browse → order (with prescription) → vendor approval → delivery.
* Dashboards (vendor, admin) functional with live data.
* Observability and security controls enabled.
* Docker Compose for local setup with DB, Redis, RabbitMQ, S3.

---

**End of System Design Documentation**
