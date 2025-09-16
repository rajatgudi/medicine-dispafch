# Medicine Delivery Platform — Multi-Pharmacy Marketplace + Admin Dashboard + Website

## Quick Start (Local Setup)

- Clone all services (see `/services`).
- Run `docker-compose up -d` (Postgres, Redis, RabbitMQ, MinIO/S3, all services).
- Run migrations: `pnpm run migrate` in each service directory.
- Start dev servers: `pnpm dev` in `auth-service`, `catalog-service`, etc.
- Register user → login → search medicine → create order (with/without prescription) → pharmacy accepts → packing → create delivery → update delivery → mark delivered.

## Artifacts

- [Flowchart](#mermaid-flowchart)
- [Features by Persona](#features-by-persona)
- [Microservice Architecture](#microservice-architecture)
- [REST API Spec](#rest-api-spec)
- [Drizzle ORM Schemas](#drizzle-orm-schema)
- [Example Express Code](#example-nodejs-express-code)
- [Sequence Diagrams](#sequence-diagrams)
- [OpenAPI Spec](#openapi-spec)
- [Deployment & Security](#deployment--security)
- [Testing & Acceptance](#testing--acceptance-criteria)

---

## Mermaid Flowchart

```mermaid
flowchart TD
    A[Customer: Browse/Search Medicines] --> B{Select Pharmacy / Compare Stock}
    B --> C[Add to Cart]
    C --> D{Prescription Required?}
    D -- No --> E[Checkout]
    D -- Yes --> F[Upload Prescription]
    F --> G[Prescription Review & Approval]
    G --> E[Checkout]
    E --> H[Order Created]
    H --> I[Pharmacy Reservation/Acceptance]
    I --> J[Packing]
    J --> K[Rider Assignment]
    K --> L[Delivery]
    L --> M[Feedback]
```

---

## Features by Persona

**Customer**
- Register/login (email/social)
- Browse/search medicines (multi-pharmacy)
- View stock, price, batch/expiry per pharmacy
- Cart, checkout, prescription upload
- Track order/delivery, give feedback

**Pharmacy Vendor**
- Dashboard: order queue, accept/reject, packing
- Manage medicines, batches, reserved/actual stock
- Review/approve prescriptions

**Rider/Logistics**
- Accept/track delivery tasks
- GPS updates (lat/long)
- Task dashboard

**Admin**
- Vendor onboarding/offboarding
- Medicine/controlled substance approval
- Vendor & rider management
- Audit logs, analytics (sales, inventory)
- System config

---

## Microservice Architecture

### Diagram

```mermaid
graph LR
    subgraph Frontend
        FE[Website & Dashboard]
    end
    FE --> APIGW[API Gateway]
    APIGW --> AUTH[Auth Service]
    APIGW --> CAT[Catalog Service]
    APIGW --> INV[Inventory Service]
    APIGW --> ORD[Order Service]
    APIGW --> PRESC[Prescription Service]
    APIGW --> LOG[Logistics Service]
    APIGW --> ADMIN[Admin Service]
    APIGW --> NOTIF[Notification Service]
    APIGW --> PAY[Payment Service (mock)]
    AUTH <--> Redis
    ALLSERVICES <--> EventBus[(RabbitMQ/Kafka)]
    PRESC <--> S3
    ALLSERVICES --> Postgres
    NOTIF --> Email/SMS/Push
    LOG --> Riders App
    style ALLSERVICES fill:#f9f,stroke:#333,stroke-width:2px
end
```

### Services & Responsibilities

- **Auth**: User registration/login, JWT, Passport strategies, refresh tokens
- **Catalog**: Medicines, pharmacies, public search
- **Inventory**: Stock/batch mgmt, reservation, atomic ops
- **Order**: Cart, order lifecycle, orchestration
- **Prescription**: Upload, approval/reject, S3 storage, linking to orders
- **Logistics**: Delivery tasks, rider assignment/tracking
- **Admin**: Vendor onboarding, medicine control, reporting
- **Notification**: Email/SMS/push, async event-driven
- **Payment**: Mocked for now, Stripe/PayU/Paytm integration notes

**Sync boundaries:** API → service calls (REST, JWT).
**Async boundaries:** Event bus for cross-service events: `order.created`, `inventory.reserved`, `prescription.approved`, etc.

---

## REST API Spec

### Auth-Service

| Method | Path                 | Request                          | Response          | Auth  |
|--------|----------------------|----------------------------------|-------------------|-------|
| POST   | /auth/register       | {email, password, name}          | {accessToken,refreshToken} | No    |
| POST   | /auth/login          | {email, password}                | {accessToken,refreshToken} | No    |
| GET    | /auth/google         | -                                | Redirect          | No    |
| GET    | /auth/google/callback| -                                | {accessToken,refreshToken} | No    |
| POST   | /auth/refresh        | {refreshToken}                   | {accessToken}     | No    |
| POST   | /auth/logout         | {refreshToken}                   | {success}         | Yes   |

### Catalog-Service

| Method | Path                                  | Request/Params     | Response         | Auth  |
|--------|---------------------------------------|--------------------|------------------|-------|
| GET    | /medicines?q=&brand=&is_prescription= | Query params       | [medicine]       | No    |
| GET    | /medicines/:id                        | -                  | medicine         | No    |
| GET    | /pharmacies/:id/medicines             | -                  | [medicine+stock] | No    |

### Inventory-Service

| Method | Path                                         | Request                | Response         | Auth  |
|--------|----------------------------------------------|------------------------|------------------|-------|
| GET    | /pharmacies/:pharmacyId/stocks/:medicineId   | -                      | stock info       | Yes   |
| POST   | /inventory/reserve                           | {pharmacyId, items, orderId?, idempotencyKey} | {success} | Yes   |
| POST   | /inventory/commit                            | {reservationId, orderId} | {success} | Yes   |
| POST   | /inventory/release                           | {reservationId}        | {success}        | Yes   |

### Prescription-Service

| Method | Path                       | Request            | Response         | Auth  |
|--------|----------------------------|--------------------|------------------|-------|
| POST   | /prescriptions             | multipart upload   | {prescriptionId, status} | Yes   |
| GET    | /prescriptions/:id         | -                  | prescription info| Yes   |
| POST   | /prescriptions/:id/approve | -                  | {success}        | Yes   |
| POST   | /prescriptions/:id/reject  | {reason}           | {success}        | Yes   |

### Order-Service

| Method | Path                | Request                | Response         | Auth  |
|--------|---------------------|------------------------|------------------|-------|
| POST   | /orders             | {cart, pharmacyId, prescriptionId?, paymentMethod} | {orderId, status} | Yes   |
| GET    | /orders/:id         | -                      | order info       | Yes   |
| PUT    | /orders/:id/cancel  | -                      | {success}        | Yes   |
| POST   | /orders/:id/complete| -                      | {success}        | Yes   |

### Logistics-Service

| Method | Path                  | Request                | Response         | Auth  |
|--------|-----------------------|------------------------|------------------|-------|
| POST   | /deliveries           | {orderId, address}     | {deliveryId}     | Yes   |
| PUT    | /deliveries/:id/status| {status, lat, long, eta}| {success}      | Yes   |
| GET    | /riders/:id/tasks     | -                      | [tasks]          | Yes   |

---

## Drizzle ORM Schema

### Example: `users.ts`

```typescript name=drizzle/users.ts
import { pgTable, serial, text, varchar, timestamp } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  password_hash: text("password_hash"),
  role: varchar("role", { length: 40 }).notNull(), // customer, vendor, rider, admin
  provider: varchar("provider", { length: 40 }), // local, google, facebook
  provider_id: varchar("provider_id", { length: 255 }),
  name: varchar("name", { length: 255 }),
  phone: varchar("phone", { length: 40 }),
  created_at: timestamp("created_at", { withTimezone: true }).defaultNow(),
});
```

### Example: `stocks.ts`

```typescript name=drizzle/stocks.ts
import { pgTable, serial, integer, varchar, date, timestamp } from "drizzle-orm/pg-core";

export const stocks = pgTable("stocks", {
  id: serial("id").primaryKey(),
  pharmacy_id: integer("pharmacy_id").notNull(),
  medicine_id: integer("medicine_id").notNull(),
  batch_no: varchar("batch_no", { length: 40 }).notNull(),
  quantity: integer("quantity").notNull(),
  reserved: integer("reserved").notNull().default(0),
  expiry_date: date("expiry_date").notNull(),
  last_updated: timestamp("last_updated", { withTimezone: true }).defaultNow(),
});
```

### Example: `orders.ts`

```typescript name=drizzle/orders.ts
import { pgTable, serial, integer, numeric, varchar, timestamp } from "drizzle-orm/pg-core";

export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  user_id: integer("user_id").notNull(),
  pharmacy_id: integer("pharmacy_id").notNull(),
  total_amount: numeric("total_amount", { precision: 10, scale: 2 }).notNull(),
  status: varchar("status", { length: 40 }).notNull(),
  payment_status: varchar("payment_status", { length: 40 }).notNull(),
  prescription_id: integer("prescription_id"),
  created_at: timestamp("created_at", { withTimezone: true }).defaultNow(),
});
```

### Example: Drizzle DB Index/Usage

```typescript name=drizzle/db.ts
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as users from "./users";
import * as stocks from "./stocks";
import * as orders from "./orders";

const pool = new Pool({ connectionString: process.env.DB_URL });
export const db = drizzle(pool);

// Usage: Insert, Transaction, Select with Joins
export async function createUser(email: string, password_hash: string) {
  return db.insert(users.users).values({ email, password_hash, role: "customer" }).returning();
}

export async function getUserOrders(userId: number) {
  return db
    .select()
    .from(orders.orders)
    .where(orders.orders.user_id.eq(userId))
    .leftJoin(stocks.stocks, stocks.stocks.pharmacy_id.eq(orders.orders.pharmacy_id));
}
```

---

## Example Node.js + Express Code

### Auth — Passport Strategies & JWT

```typescript name=services/auth/passport.ts
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

// Local
passport.use(new LocalStrategy(
  { usernameField: "email" },
  async (email, password, done) => {
    const user = await db.select().from(users).where(users.email.eq(email)).first();
    if (!user) return done(null, false);
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return done(null, false);
    return done(null, user);
  }
));

// Google
passport.use(new GoogleStrategy({
  clientID: process.env.GOOGLE_ID,
  clientSecret: process.env.GOOGLE_SECRET,
  callbackURL: "/auth/google/callback"
}, async (accessToken, refreshToken, profile, done) => {
  let user = await db.select().from(users).where(users.provider_id.eq(profile.id)).first();
  if (!user) {
    user = await db.insert(users).values({
      email: profile.emails[0].value,
      name: profile.displayName,
      provider: "google",
      provider_id: profile.id,
      role: "customer"
    }).returning();
  }
  return done(null, user);
}));

// JWT Issue
export function issueJwt(user) {
  const payload = { sub: user.id, role: user.role };
  const accessToken = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: "15m" });
  const refreshToken = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: "14d" });
  // (store refreshToken in DB for revocation)
  return { accessToken, refreshToken };
}

// Middleware
export function authenticateJwt(req, res, next) {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) return res.status(401).send("No token");
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch (e) {
    res.status(401).send("Invalid token");
  }
}
```

### Inventory Reservation Endpoint (Atomic)

```typescript name=services/inventory/routes/reserve.ts
import express from "express";
import { db } from "../../drizzle/db";
import { stocks, reservations } from "../../drizzle/schema";
import { authenticateJwt } from "../../auth/passport";
const router = express.Router();

router.post("/reserve", authenticateJwt, async (req, res) => {
  const { pharmacyId, items, orderId, idempotencyKey } = req.body;
  try {
    await db.transaction(async (trx) => {
      // Idempotency check
      const existing = await trx.select().from(reservations)
        .where(reservations.idempotency_key.eq(idempotencyKey)).first();
      if (existing) return res.json({ success: true, reservationId: existing.id });

      for (const item of items) {
        const stockRow = await trx.select().from(stocks)
          .where(
            stocks.pharmacy_id.eq(pharmacyId)
              .and(stocks.medicine_id.eq(item.medicineId))
              .and(stocks.batch_no.eq(item.batchNo ?? ""))
          ).forUpdate().first();
        if (!stockRow) throw new Error("Stock not found");
        const available = stockRow.quantity - stockRow.reserved;
        if (available < item.qty) throw new Error("Insufficient stock");
        await trx.update(stocks)
          .set({ reserved: stockRow.reserved + item.qty })
          .where(stocks.id.eq(stockRow.id));
        await trx.insert(reservations)
          .values({
            pharmacy_id: pharmacyId,
            medicine_id: item.medicineId,
            reservation_qty: item.qty,
            status: "reserved",
            order_id: orderId,
            created_at: new Date(),
            expires_at: new Date(Date.now() + 15 * 60 * 1000), // 15 min TTL
            idempotency_key: idempotencyKey,
          });
      }
      res.json({ success: true });
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});
export default router;
```

### Order Creation Orchestration (Rollback)

```typescript name=services/order/routes/create.ts
import express from "express";
import { db } from "../../drizzle/db";
import { orders } from "../../drizzle/schema";
import axios from "axios";
import { authenticateJwt } from "../../auth/passport";
const router = express.Router();

router.post("/", authenticateJwt, async (req, res) => {
  const { cart, pharmacyId, prescriptionId, paymentMethod } = req.body;
  let orderId: number;
  try {
    await db.transaction(async (trx) => {
      // Step 1: Reserve inventory
      const resvRes = await axios.post("http://inventory-service/inventory/reserve", {
        pharmacyId, items: cart, idempotencyKey: req.headers["x-idempotency-key"], orderId
      });
      if (!resvRes.data.success) throw new Error("Inventory reservation failed");

      // Step 2: Create order row
      const orderRes = await trx.insert(orders).values({
        user_id: req.user.sub,
        pharmacy_id: pharmacyId,
        total_amount: calculateAmount(cart),
        status: "created",
        payment_status: "pending",
        prescription_id: prescriptionId,
        created_at: new Date(),
      }).returning();
      orderId = orderRes[0].id;

      // Step 3: Payment mock
      const paymentRes = await axios.post("http://payment-service/pay", {
        orderId, amount: orderRes[0].total_amount, method: paymentMethod
      });
      if (!paymentRes.data.success) throw new Error("Payment failed");

      // Step 4: Commit inventory
      await axios.post("http://inventory-service/inventory/commit", {
        reservationId: resvRes.data.reservationId, orderId
      });

      // Step 5: Update order status
      await trx.update(orders).set({ status: "paid", payment_status: "paid" })
        .where(orders.id.eq(orderId));
    });
    res.json({ success: true, orderId });
  } catch (err) {
    // Rollback: release reservation
    if (orderId) await axios.post("http://inventory-service/inventory/release", { orderId });
    res.status(400).json({ success: false, error: err.message });
  }
});
export default router;
```

---

## Sequence Diagrams (Mermaid)

### Order with Prescription Approval

```mermaid
sequenceDiagram
    participant C as Customer
    participant FE as Frontend
    participant PRESC as PrescriptionSvc
    participant PH as Pharmacist
    participant ORD as OrderSvc

    C->>FE: Upload prescription (PDF/JPG)
    FE->>PRESC: POST /prescriptions
    PRESC->>PH: Notify/review UI
    PH->>PRESC: Approve/reject
    PRESC->>ORD: Notify prescription approved
    ORD->>FE: Allow checkout/order creation
```

### Reserve → Commit → Release

```mermaid
sequenceDiagram
    participant ORD as OrderSvc
    participant INV as InventorySvc
    participant DB as DB

    ORD->>INV: POST /inventory/reserve
    INV->>DB: SELECT FOR UPDATE stocks
    DB-->>INV: Stock locked
    INV->>DB: Insert reservation, update reserved
    ORD->>INV: POST /inventory/commit (after payment)
    INV->>DB: Update stocks, mark reservation committed
    ORD->>INV: POST /inventory/release (on cancel/timeout)
    INV->>DB: Decrement reserved, mark reservation released
```

### Social Login Flow

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant AUTH as AuthService
    participant GOOGLE as Google
    FE->>AUTH: GET /auth/google
    AUTH->>GOOGLE: OAuth
    GOOGLE->>AUTH: Callback with code
    AUTH->>AUTH: Exchange code, create/find user
    AUTH->>FE: Issue JWT tokens
```

---

## OpenAPI Spec (Stub)

```json name=openapi.json
{
  "openapi": "3.0.0",
  "info": { "title": "Medicine Delivery API", "version": "1.0.0" },
  "paths": {
    "/auth/register": {
      "post": {
        "summary": "Register user",
        "requestBody": { "content": { "application/json": { "schema": { "$ref": "#/components/schemas/Register" } } } },
        "responses": { "201": { "description": "Created", "content": { "application/json": { "schema": { "$ref": "#/components/schemas/AuthTokens" } } } } }
      }
    },
    "/medicines": {
      "get": {
        "summary": "Search medicines",
        "parameters": [
          { "name": "q", "in": "query", "schema": { "type": "string" } },
          { "name": "brand", "in": "query", "schema": { "type": "string" } }
        ],
        "responses": { "200": { "description": "List", "content": { "application/json": { "schema": { "type": "array", "items": { "$ref": "#/components/schemas/Medicine" } } } } } }
      }
    },
    "/inventory/reserve": {
      "post": {
        "summary": "Reserve inventory",
        "requestBody": { "content": { "application/json": { "schema": { "$ref": "#/components/schemas/InventoryReserveRequest" } } } },
        "responses": { "200": { "description": "Reserved", "content": { "application/json": { "schema": { "$ref": "#/components/schemas/InventoryReserveResponse" } } } } }
      }
    }
    // ...more endpoints
  },
  "components": {
    "schemas": {
      "Register": {
        "type": "object",
        "properties": { "email": { "type": "string" }, "password": { "type": "string" }, "name": { "type": "string" } }
      },
      "AuthTokens": {
        "type": "object",
        "properties": { "accessToken": { "type": "string" }, "refreshToken": { "type": "string" } }
      },
      "Medicine": {
        "type": "object",
        "properties": { "id": { "type": "integer" }, "name": { "type": "string" }, "brand": { "type": "string" }, "is_prescription": { "type": "boolean" } }
      },
      "InventoryReserveRequest": {
        "type": "object",
        "properties": { "pharmacyId": { "type": "integer" }, "items": { "type": "array", "items": { "type": "object", "properties": { "medicineId": { "type": "integer" }, "qty": { "type": "integer" }, "batchNo": { "type": "string" } } } }, "orderId": { "type": "integer" }, "idempotencyKey": { "type": "string" } }
      },
      "InventoryReserveResponse": {
        "type": "object",
        "properties": { "success": { "type": "boolean" }, "reservationId": { "type": "integer" } }
      }
    }
  }
}
```

---

## Deployment & Security

- **DB per service** or per schema (prefer separate DB for strong boundaries).
- Use **Redis** for caching, locks, and sessions.
- **RabbitMQ/Kafka event bus** for async cross-service events.
- **S3/MinIO** for file storage (prescriptions), use presigned URLs.
- **Observability**: logs (structured JSON); metrics (Prometheus); tracing (OpenTelemetry).
- **CI/CD**: GitHub Actions, deploy via Docker, run e2e tests.
- **TLS everywhere**.
- **Encryption at rest** for prescription files.
- **RBAC** enforced in every service.
- **Audit logs** record access, orders, prescription handling.
- **PCI**: never store card numbers, only use external gateways.
- **Rate limiting**: API gateway.
- **Idempotency keys** on order creation/reserve webhooks.

---

## Security & Compliance Checklist

- [x] HTTPS enforced everywhere
- [x] JWT for all service/service auth (or mTLS)
- [x] Passwords hashed (bcrypt)
- [x] Social logins: OAuth2
- [x] Prescriptions encrypted at rest (S3/KMS)
- [x] RBAC: least privilege
- [x] Audit logs (immutable)
- [x] PCI: never store card numbers
- [x] Idempotency keys for orders/webhooks
- [x] Rate limiting at gateway

---

## Non-Functional Requirements

- **Latency**: <500ms for main flows, <2s for prescription approval.
- **Scalability**: horizontal scaling, stateless services, sharded DB possible.
- **Idempotency**: order creation, inventory reservation, webhook events.
- **Rate-limiting**: 100 req/min/user at gateway.

---

## Testing & Acceptance Criteria

**Testing**
- Unit tests: models, utilities (Jest)
- Integration tests: endpoints, service interactions
- Contract tests: OpenAPI schema
- E2E: full customer → order → delivery flow

**Acceptance**
- All listed endpoints respond correctly (see OpenAPI)
- UI screenshots (admin, vendor, customer views)
- Working example flow: register → login → search → order (with/without prescription) → pharmacy accepts → delivery assigned → status updated → order completed
- All security items checked
- README/setup works for dev onboarding

---