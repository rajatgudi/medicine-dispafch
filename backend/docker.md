Nice — below is a developer-ready, copy-pasteable deliverable for **Medicine Delivery Platform — Multi-Pharmacy Marketplace + Admin Dashboard + Website**. It contains: Mermaid flowcharts & sequence diagrams, microservice architecture and event topics, REST API quick reference + OpenAPI stub, TypeScript Drizzle ORM schemas, example Node/Express + Passport auth code, atomic inventory reservation code (transaction + SELECT FOR UPDATE), order orchestration with rollback, Docker Compose for backend services, deployment/security notes, testing checklist, and acceptance criteria. I kept prose concise and included runnable snippets (marked when a snippet is a minimal runnable example vs. pseudocode).

---

# Medicine Delivery Platform — Multi-Pharmacy Marketplace (Developer Pack)

## Table of contents

1. Flowchart (Mermaid) — user flows
2. Microservice architecture (diagram + responsibilities + event topics)
3. REST API quick reference (top endpoints) + OpenAPI stub (YAML)
4. Drizzle ORM TypeScript schemas (core entities + example db index)
5. Example Node.js/Express code

    * Auth-service (Passport local + Google, JWT + refresh)
    * Inventory reservation endpoint (atomic, idempotent)
    * Order creation orchestration (reserve → payment → commit/rollback)
6. Sequence diagrams (Mermaid)
7. Docker Compose (backend services) + per-service Dockerfile notes
8. Postman / OpenAPI notes (how to use)
9. Deployment, infra & security guidance (short checklist)
10. Non-functional requirements & testing checklist
11. Acceptance criteria & "done" checklist
12. README: Local dev quick-run steps

---

# 1) Flowchart (Mermaid — copy/paste)

```mermaid
flowchart TD
  A[Browse / Search Medicines] --> B{Select Pharmacy or Compare}
  B --> C[Add to Cart]
  C --> D[Checkout]
  D --> E{Prescription Required?}
  E -- No --> F[Order Creation]
  E -- Yes --> G[Upload Prescription]
  G --> H[Pharmacy Review Prescription]
  H -->|Approved| F
  H -->|Rejected| I[Notify Customer / Cancel or Replace]
  F --> J[Inventory Reservation at Pharmacy]
  J --> K{Reserved?}
  K -- Yes --> L[Payment]
  L --> M[Payment Confirmed]
  M --> N[Pharmacy Accepts Order]
  N --> O[Pharmacy Packs Order]
  O --> P[Rider Assignment]
  P --> Q[Out for Delivery]
  Q --> R[Delivered]
  R --> S[Feedback / Rating]
  K -- No --> I
  style G stroke:#f66,stroke-width:1px
```

---

# 2) Microservice architecture (diagram + responsibilities)

```mermaid
graph TB
  API_GATEWAY[API Gateway / AuthN/Z / Rate Limit]
  Auth[Auth Service]
  Catalog[Catalog Service]
  Inventory[Inventory Service]
  Orders[Order Service]
  Prescription[Prescription Service]
  Payments[Payment Service (mockable)]
  Logistics[Logistics Service]
  Notification[Notification Service]
  Analytics[Analytics Service]
  DB[(Postgres)]
  EventBus[(Event Bus - RabbitMQ / Kafka)]
  S3[(Object Store - S3 / MinIO)]
  Redis[(Redis - cache, locks)]

  API_GATEWAY --> Auth
  API_GATEWAY --> Catalog
  API_GATEWAY --> Inventory
  API_GATEWAY --> Orders
  API_GATEWAY --> Prescription
  API_GATEWAY --> Payments
  API_GATEWAY --> Logistics

  Auth --> DB
  Catalog --> DB
  Inventory --> DB
  Orders --> DB
  Prescription --> DB
  Logistics --> DB
  Payments --> DB

  Inventory --> EventBus
  Orders --> EventBus
  Prescription --> EventBus
  Logistics --> EventBus
  Payments --> EventBus

  EventBus --> Notification
  EventBus --> Analytics
  S3 --- Prescription
  Redis --- Inventory
  Redis --- Orders
```

### Services & responsibilities (summary)

* **API Gateway**: throttling, TLS termination, JWT validation, routing, request idempotency key validation.
* **Auth Service**: register/login, social OAuth (Google/Facebook), issue short-lived access JWTs and long-lived refresh tokens (rotate + revoke).
* **Catalog Service**: medicines metadata, search, paging, pharmacy listing per medicine (price, shipping).
* **Inventory Service**: per-pharmacy stock model (batches, expiry, reserved, TTL reservations). Exposes reserve/commit/release.
* **Order Service**: orchestrates order lifecycle; stores order state and interacts with Inventory & Payments.
* **Prescription Service**: uploads (S3 presigned), stores metadata, handles review/approve/reject.
* **Payment Service**: integrate with Stripe/PayU — for dev, provide mock; handle webhooks idempotently.
* **Logistics Service**: create delivery tasks, assign riders, accept location updates.
* **Notification Service**: email/SMS/push queue consumer.
* **Analytics Service**: consumes events, builds reports.
* **Event Bus**: `order.created`, `inventory.reserved`, `prescription.approved`, `order.packed`, `delivery.updated`.
* **Redis**: caching and distributed locks (e.g., redlock) for some cross-service concurrency.

### Synchronous vs async boundaries

* **Synchronous**: API Gateway ↔ Auth, Catalog read queries, Inventory reserve endpoint called synchronously by Order creation for immediate reservation.
* **Async**: Order acceptance/packing/delivery events distributed via Event Bus to notification/analytics/logistics.

---

# 3) REST API quick reference (top endpoints)

> All endpoints use HTTPS and standard JSON content-type except file uploads (multipart/form-data). JWT in `Authorization: Bearer <token>`.

### Auth Service

* `POST /auth/register` — body `{ email, password, name, phone }` → 201 `{ accessToken, refreshToken }`
* `POST /auth/login` — `{ email, password }` → `{ accessToken, refreshToken }`
* `GET /auth/google` — redirect
* `GET /auth/google/callback` — OAuth callback
* `POST /auth/refresh` — `{ refreshToken }` → `{ accessToken }`
* `POST /auth/logout` — `{ refreshToken }` → 200

### Catalog

* `GET /medicines?q=&brand=&is_prescription=&page=&limit=` — search
* `GET /medicines/:id`
* `GET /pharmacies/:id/medicines` — includes `stock` & `price`

### Inventory

* `GET /pharmacies/:pharmacyId/stocks/:medicineId`
* `POST /inventory/reserve` — `{ pharmacyId, items: [{ medicineId, qty, batchNo? }], orderId?, idempotencyKey }`
* `POST /inventory/commit` — `{ reservationId, orderId }`
* `POST /inventory/release` — `{ reservationId }`

### Prescription

* `POST /prescriptions` — multipart upload (images/pdf) — returns `{ prescriptionId, presignedUrl? }`
* `GET /prescriptions/:id`
* `POST /prescriptions/:id/approve` — pharmacist only
* `POST /prescriptions/:id/reject`

### Orders

* `POST /orders` — create full order → reserves inventory, returns `orderId` and `status`
* `GET /orders/:id`
* `PUT /orders/:id/cancel`
* `POST /orders/:id/complete`

### Logistics

* `POST /deliveries` — `{ orderId }` → create delivery task
* `PUT /deliveries/:id/status` — `{ status, lat, long, eta }`
* `GET /riders/:id/tasks`

### Notification (internal)

* `POST /notifications/send` — internal queue producer

---

# 3a) OpenAPI (minimal stub, YAML) — save as `openapi.yaml`

```yaml
openapi: 3.0.3
info:
  title: Medicine Delivery Platform - Core APIs
  version: 1.0.0
servers:
  - url: https://api.example.com
paths:
  /auth/register:
    post:
      summary: Register
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [email, password]
              properties:
                email: { type: string }
                password: { type: string }
                name: { type: string }
                phone: { type: string }
      responses:
        '201': { description: Created, content: { application/json: {} } }
  /inventory/reserve:
    post:
      summary: Reserve inventory atomically
      security: [{ bearerAuth: [] }]
      requestBody:
        content:
          application/json:
            schema:
              type: object
              required: [pharmacyId, items]
              properties:
                pharmacyId: { type: string }
                items:
                  type: array
                  items:
                    type: object
                    properties:
                      medicineId: { type: string }
                      qty: { type: integer }
                      batchNo: { type: string }
                orderId: { type: string }
                idempotencyKey: { type: string }
      responses:
        '200': { description: reserved or fail }
components:
  securitySchemes:
    bearerAuth: { type: http, scheme: bearer, bearerFormat: JWT }
```

(Full OpenAPI should cover all endpoints — the above is a stub to extend.)

---

# 4) Drizzle ORM TypeScript schemas (core entities)

> Using `drizzle-orm` with Postgres and `pg`. I choose **UUID** primary keys (safer for distributed systems). You can adapt to `bigserial` if you prefer sequential ids. Files: `schema/users.ts`, `schema/pharmacies.ts`, etc.

### `db/schema/users.ts`

```ts
// schema/users.ts
import { pgTable, serial, uuid, varchar, timestamptz, text } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  password_hash: varchar("password_hash", { length: 255 }),
  role: varchar("role", { length: 32 }).notNull().default("customer"), // customer, pharmacy_owner, rider, admin
  provider: varchar("provider", { length: 32 }).default("local"), // local, google, facebook
  provider_id: varchar("provider_id", { length: 255 }).default(null),
  name: varchar("name", { length: 255 }),
  phone: varchar("phone", { length: 30 }).default(null),
  created_at: timestamptz("created_at").defaultNow()
});
```

### `db/schema/pharmacies.ts`

```ts
// schema/pharmacies.ts
import { pgTable, uuid, varchar, text, timestamptz, jsonb } from "drizzle-orm/pg-core";

export const pharmacies = pgTable("pharmacies", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  owner_user_id: uuid("owner_user_id").references(() => users.id),
  address: text("address"),
  geo_point: jsonb("geo_point"), // { lat: number, lon: number }
  is_active: "boolean"("is_active").default(true),
  created_at: timestamptz("created_at").defaultNow()
});
```

### `db/schema/medicines.ts`

```ts
// schema/medicines.ts
import { pgTable, uuid, varchar, text, boolean, timestamptz } from "drizzle-orm/pg-core";

export const medicines = pgTable("medicines", {
  id: uuid("id").defaultRandom().primaryKey(),
  sku: varchar("sku", { length: 128 }).notNull().unique(),
  name: varchar("name", { length: 255 }).notNull(),
  brand: varchar("brand", { length: 255 }),
  is_prescription: "boolean"("is_prescription").default(false),
  composition: text("composition"),
  created_at: timestamptz("created_at").defaultNow()
});
```

### `db/schema/stocks.ts`

```ts
// schema/stocks.ts
import { pgTable, uuid, varchar, integer, timestamptz, date, serial } from "drizzle-orm/pg-core";

export const stocks = pgTable("stocks", {
  id: uuid("id").defaultRandom().primaryKey(),
  pharmacy_id: uuid("pharmacy_id").references(() => pharmacies.id),
  medicine_id: uuid("medicine_id").references(() => medicines.id),
  batch_no: varchar("batch_no", { length: 128 }).notNull(),
  quantity: integer("quantity").notNull().default(0),
  reserved: integer("reserved").notNull().default(0),
  expiry_date: date("expiry_date").notNull(),
  last_updated: timestamptz("last_updated").defaultNow()
});
```

### `db/schema/reservations.ts`

```ts
// schema/reservations.ts
import { pgTable, uuid, integer, timestamptz, varchar } from "drizzle-orm/pg-core";

export const reservations = pgTable("reservations", {
  id: uuid("id").defaultRandom().primaryKey(),
  pharmacy_id: uuid("pharmacy_id").references(() => pharmacies.id),
  medicine_id: uuid("medicine_id").references(() => medicines.id),
  batch_id: uuid("batch_id").references(() => stocks.id),
  reservation_qty: integer("reservation_qty").notNull(),
  status: varchar("status", { length: 32 }).notNull().default("reserved"), // reserved, committed, released, expired
  order_id: uuid("order_id").references(() => orders.id),
  idempotency_key: varchar("idempotency_key", { length: 128 }).default(null),
  created_at: timestamptz("created_at").defaultNow(),
  expires_at: timestamptz("expires_at").notNull()
});
```

### `db/schema/orders.ts`

```ts
// schema/orders.ts
import { pgTable, uuid, integer, numeric, varchar, timestamptz } from "drizzle-orm/pg-core";

export const orders = pgTable("orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  user_id: uuid("user_id").references(() => users.id),
  pharmacy_id: uuid("pharmacy_id").references(() => pharmacies.id),
  total_amount: numeric("total_amount", { precision: 12, scale: 2 }).notNull(),
  status: varchar("status", { length: 32 }).notNull().default("created"), // created, reserved, payment_pending, paid, accepted, packed, out_for_delivery, delivered, completed, refunded, cancelled, returned
  payment_status: varchar("payment_status", { length: 32 }).default("pending"),
  prescription_id: uuid("prescription_id").references(() => prescriptions.id).default(null),
  created_at: timestamptz("created_at").defaultNow()
});
```

### `db/schema/prescriptions.ts`

```ts
// schema/prescriptions.ts
import { pgTable, uuid, varchar, timestamptz, text } from "drizzle-orm/pg-core";

export const prescriptions = pgTable("prescriptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  user_id: uuid("user_id").references(() => users.id),
  order_id: uuid("order_id").references(() => orders.id).default(null),
  s3_key: varchar("s3_key", { length: 1024 }).notNull(),
  status: varchar("status", { length: 32 }).default("uploaded"), // uploaded, approved, rejected
  reviewer_id: uuid("reviewer_id").references(() => users.id).default(null),
  reviewed_at: timestamptz("reviewed_at").default(null),
  notes: text("notes").default(null),
  created_at: timestamptz("created_at").defaultNow()
});
```

### `db/schema/deliveries.ts`

```ts
// schema/deliveries.ts
import { pgTable, uuid, varchar, timestamptz, numeric } from "drizzle-orm/pg-core";

export const deliveries = pgTable("deliveries", {
  id: uuid("id").defaultRandom().primaryKey(),
  order_id: uuid("order_id").references(() => orders.id),
  rider_id: uuid("rider_id").references(() => users.id),
  status: varchar("status", { length: 32 }).default("created"), // created, assigned, picked_up, out_for_delivery, delivered, failed
  current_lat: numeric("current_lat", { precision: 10, scale: 6 }).default(null),
  current_long: numeric("current_long", { precision: 10, scale: 6 }).default(null),
  eta: timestamptz("eta").default(null),
  started_at: timestamptz("started_at").default(null),
  completed_at: timestamptz("completed_at").default(null),
  created_at: timestamptz("created_at").defaultNow()
});
```

### `db/index.ts` (db instance + usage)

```ts
// db/index.ts
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema"; // export all schema tables from index

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

export const db = drizzle(pool);

// usage example:
async function example() {
  // insert user
  await db.insert(schema.users).values({
    email: "alice@example.com",
    password_hash: "..." // use bcrypt hashed
  });

  // transaction sample:
  await db.transaction(async (tx) => {
    // tx is typed
    const users = await tx.select().from(schema.users).where(schema.users.email.eq("alice@example.com"));
    console.log(users);
  });
}
```

> Add an `index.ts` that re-exports all table definitions: `export * as users from './schema/users'` etc.

---

# 5) Example Node.js / Express code (TypeScript)

> Minimal runnable structure. Assumes `express`, `passport`, `passport-local`, `passport-google-oauth20`, `jsonwebtoken`, `bcrypt`, `drizzle-orm`, `pg`.

## 5.1 Auth-service — Passport local + Google + JWT + refresh tokens (store refresh tokens in DB)

### `auth/routes.ts` (minimal)

```ts
// auth/routes.ts
import express from "express";
import passport from "passport";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "./tokens";
import { db } from "../db";
import { users } from "../db/schema/users";

const router = express.Router();

router.post("/register", async (req, res, next) => {
  try {
    const { email, password, name, phone } = req.body;
    if (!email || !password) return res.status(400).json({ message: "missing fields" });

    // Hash password
    const bcrypt = await import("bcrypt");
    const hash = await bcrypt.hash(password, 12);

    const result = await db.insert(users).values({
      email, password_hash: hash, name, phone
    }).returning();

    const user = result[0];
    const accessToken = signAccessToken({ userId: user.id, role: user.role });
    const refreshToken = await signRefreshToken(user.id); // stores in DB
    res.status(201).json({ accessToken, refreshToken });
  } catch (err) { next(err); }
});

router.post("/login", async (req, res, next) => {
  passport.authenticate("local", { session: false }, async (err, user, info) => {
    if (err) return next(err);
    if (!user) return res.status(401).json({ message: "invalid credentials" });

    const accessToken = signAccessToken({ userId: user.id, role: user.role });
    const refreshToken = await signRefreshToken(user.id);
    res.json({ accessToken, refreshToken });
  })(req, res, next);
});

// Google OAuth routes:
router.get("/google", passport.authenticate("google", { scope: ["profile", "email"] }));
router.get("/google/callback", passport.authenticate("google", { session: false }), async (req, res) => {
  // @ts-ignore
  const user = req.user;
  const accessToken = signAccessToken({ userId: user.id, role: user.role });
  const refreshToken = await signRefreshToken(user.id);
  // redirect with tokens or return JSON
  res.json({ accessToken, refreshToken });
});

router.post("/refresh", async (req, res) => {
  const { refreshToken } = req.body;
  try {
    const newAccess = await verifyRefreshToken(refreshToken);
    res.json({ accessToken: newAccess });
  } catch (err) { res.status(401).json({ message: "invalid refresh" }); }
});

export default router;
```

### `auth/passport.ts`

```ts
// auth/passport.ts
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { db } from "../db";
import { users } from "../db/schema/users";
import bcrypt from "bcrypt";

passport.use(new LocalStrategy({ usernameField: "email" }, async (email, password, done) => {
  try {
    const u = await db.select().from(users).where(users.email.eq(email)).limit(1);
    const user = u[0];
    if (!user) return done(null, false, { message: "No user" });
    const match = await bcrypt.compare(password, user.password_hash || "");
    if (!match) return done(null, false, { message: "Invalid password" });
    return done(null, user);
  } catch (err) { done(err); }
}));

passport.use(new GoogleStrategy({
  clientID: process.env.GOOGLE_CLIENT_ID!,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
  callbackURL: process.env.GOOGLE_CALLBACK_URL
}, async (accessToken, refreshToken, profile, done) => {
  try {
    const email = profile.emails?.[0]?.value;
    let result = await db.select().from(users).where(users.email.eq(email)).limit(1);
    let user = result[0];
    if (!user) {
      // create user
      const ins = await db.insert(users).values({
        email, provider: "google", provider_id: profile.id, name: profile.displayName
      }).returning();
      user = ins[0];
    }
    done(null, user);
  } catch (err) { done(err); }
}));
```

### `auth/tokens.ts`

```ts
// auth/tokens.ts
import jwt from "jsonwebtoken";
import { db } from "../db";
import { v4 as uuidv4 } from "uuid";
import { refresh_tokens } from "../db/schema/refresh_tokens"; // create a table to store refresh tokens

const ACCESS_SECRET = process.env.ACCESS_SECRET!;
const REFRESH_SECRET = process.env.REFRESH_SECRET!;
const ACCESS_EXPIRES = "15m";

export function signAccessToken(payload: object) {
  return jwt.sign(payload, ACCESS_SECRET, { expiresIn: ACCESS_EXPIRES });
}

export async function signRefreshToken(userId: string) {
  const token = uuidv4();
  const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000); // 30 days
  await db.insert(refresh_tokens).values({ token, user_id: userId, expires_at: expiresAt });
  return token;
}

export async function verifyRefreshToken(token: string) {
  const row = await db.select().from(refresh_tokens).where(refresh_tokens.token.eq(token)).limit(1);
  if (!row[0]) throw new Error("invalid");
  // optionally check expiry & rotate token
  const payload = { userId: row[0].user_id }; // return a new access token
  return jwt.sign(payload, ACCESS_SECRET, { expiresIn: ACCESS_EXPIRES });
}
```

> Add `refresh_tokens` table: token(string), user\_id(uuid), expires\_at, created\_at, revoked boolean.

### Middleware — `authenticateJwt`

```ts
// auth/middleware.ts
import jwt from "jsonwebtoken";
import { db } from "../db";
import { users } from "../db/schema/users";

export function authenticateJwt(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth) return res.status(401).send("unauth");
  const token = auth.split(" ")[1];
  try {
    const payload = jwt.verify(token, process.env.ACCESS_SECRET!);
    // optionally fetch user
    // @ts-ignore
    req.user = payload;
    next();
  } catch (err) { res.status(401).json({ message: "invalid token" }); }
}
```

---

## 5.2 Inventory reserve — atomic with Drizzle transaction + SELECT FOR UPDATE

> Key points: idempotencyKey support stored in reservations.idempotency\_key. Use `FOR UPDATE` to lock stock rows.

```ts
// inventory/routes.ts
import express from "express";
import { db } from "../db";
import * as schema from "../db/schema"; // import tables
import { sql } from "drizzle-orm";

const router = express.Router();

router.post("/inventory/reserve", async (req, res, next) => {
  const { pharmacyId, items, orderId, idempotencyKey } = req.body;
  if (!pharmacyId || !items || items.length === 0) return res.status(400).json({ message: "bad request" });

  try {
    const result = await db.transaction(async (tx) => {
      // check idempotent reservation
      if (idempotencyKey) {
        const existing = await tx.select().from(schema.reservations)
          .where(schema.reservations.idempotency_key.eq(idempotencyKey)).limit(1);
        if (existing[0]) return { ok: true, reservationId: existing[0].id, reused: true };
      }

      // For each item, SELECT FOR UPDATE the stock row
      const reservationIds = [];
      for (const it of items) {
        // find stock rows (prefer batch if provided)
        const stockRows = await tx
          .prepare(sql`SELECT * FROM stocks WHERE pharmacy_id = ${pharmacyId} AND medicine_id = ${it.medicineId} AND (expiry_date > NOW()) FOR UPDATE`)
          .all();

        // find a batch with sufficient available quantity
        let chosen = null;
        for (const s of stockRows) {
          const available = s.quantity - s.reserved;
          if (available >= it.qty) { chosen = s; break; }
        }
        if (!chosen) throw new Error(`insufficient_stock:${it.medicineId}`);

        // increment reserved
        await tx.update(schema.stocks)
          .set({ reserved: sql`reserved + ${it.qty}` })
          .where(schema.stocks.id.eq(chosen.id));

        const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // e.g., 10 minutes expiration
        const r = await tx.insert(schema.reservations).values({
          pharmacy_id: pharmacyId,
          medicine_id: it.medicineId,
          batch_id: chosen.id,
          reservation_qty: it.qty,
          status: "reserved",
          order_id: orderId || null,
          idempotency_key: idempotencyKey || null,
          expires_at: expiresAt
        }).returning();
        reservationIds.push(r[0].id);
      }
      return { ok: true, reservationIds };
    });

    res.json(result);
  } catch (err) {
    if (String(err).startsWith("Error: insufficient_stock")) {
      return res.status(409).json({ message: "insufficient_stock", detail: err.message });
    }
    next(err);
  }
});

export default router;
```

**Notes**

* `drizzle-orm` supports raw SQL; the snippet above blends `prepare(sql\`\`)`as pseudo. In practice use the driver’s transaction and`forUpdate()`support or raw`tx.execute\`.
* Ensure `stocks` rows are selected with `FOR UPDATE` so concurrent transactions serialize and avoid over-reserving.
* Set short `expires_at` TTL and run a background worker to `release` expired reservations (decrement `stocks.reserved` and set reservation `status` to `expired`).

---

## 5.3 Inventory commit and release endpoints

### `POST /inventory/commit` (simplified)

```ts
router.post("/inventory/commit", async (req, res, next) => {
  const { reservationId, orderId } = req.body;
  try {
    await db.transaction(async (tx) => {
      const rs = await tx.select().from(schema.reservations).where(schema.reservations.id.eq(reservationId)).limit(1);
      const r = rs[0];
      if (!r || r.status !== "reserved") throw new Error("invalid_res");
      // lock the stock
      const sRows = await tx.prepare(sql`SELECT * FROM stocks WHERE id = ${r.batch_id} FOR UPDATE`).all();
      const stock = sRows[0];
      if (stock.quantity < r.reservation_qty) throw new Error("stock_changed");
      // decrement quantity and reserved
      await tx.update(schema.stocks)
        .set({ quantity: sql`quantity - ${r.reservation_qty}`, reserved: sql`reserved - ${r.reservation_qty}` })
        .where(schema.stocks.id.eq(r.batch_id));
      // update reservation
      await tx.update(schema.reservations).set({ status: "committed", order_id: orderId }).where(schema.reservations.id.eq(r.id));
    });
    res.json({ ok: true });
  } catch (err) { next(err); }
});
```

### `POST /inventory/release`

```ts
router.post("/inventory/release", async (req, res) => {
  const { reservationId } = req.body;
  await db.transaction(async (tx) => {
    const r = (await tx.select().from(schema.reservations).where(schema.reservations.id.eq(reservationId)).limit(1))[0];
    if (!r) throw new Error("not_found");
    if (r.status !== "reserved") return { ok: true, msg: "already_released" };
    await tx.update(schema.stocks).set({ reserved: sql`reserved - ${r.reservation_qty}` }).where(schema.stocks.id.eq(r.batch_id));
    await tx.update(schema.reservations).set({ status: "released" }).where(schema.reservations.id.eq(reservationId));
  });
  res.json({ ok: true });
});
```

---

## 5.4 Order creation orchestration (simplified Express route)

> The Order Service should orchestrate calling Inventory reserve synchronously and Payment service; if payment fails, release reservation.

```ts
// orders/routes.ts
import express from "express";
import axios from "axios";
import { db } from "../db";
import * as schema from "../db/schema";

const router = express.Router();

router.post("/orders", async (req, res, next) => {
  const { userId, pharmacyId, items, paymentMethod, prescriptionId, idempotencyKey } = req.body;
  try {
    // 1. Create order record with status payment_pending
    const orderRec = await db.insert(schema.orders).values({
      user_id: userId, pharmacy_id: pharmacyId, total_amount: calculateTotal(items), status: "created", payment_status: "pending", prescription_id: prescriptionId || null
    }).returning();

    const orderId = orderRec[0].id;

    // 2. Reserve inventory (call Inventory Service)
    const invResp = await axios.post(process.env.INVENTORY_URL + "/inventory/reserve", {
      pharmacyId, items, orderId, idempotencyKey
    }, { headers: { Authorization: req.headers.authorization } });

    if (!invResp.data.ok) throw new Error("reserve_failed");

    // 3. Trigger payment (call Payment Service); Payment service responsible for webhooks
    const payResp = await axios.post(process.env.PAYMENT_URL + "/payments/charge", {
      orderId, amount: orderRec[0].total_amount, paymentMethod
    }, { headers: { Authorization: req.headers.authorization }});

    if (payResp.data.status !== "paid") {
      // release reservation
      await axios.post(process.env.INVENTORY_URL + "/inventory/release", { reservationId: invResp.data.reservationIds?.[0] });
      // update order
      await db.update(schema.orders).set({ status: "payment_failed", payment_status: "failed" }).where(schema.orders.id.eq(orderId));
      return res.status(402).json({ message: "payment_failed" });
    }

    // 4. Commit reservation(s)
    for (const rid of invResp.data.reservationIds) {
      await axios.post(process.env.INVENTORY_URL + "/inventory/commit", { reservationId: rid, orderId });
    }

    // 5. Update order status to paid / reserved
    await db.update(schema.orders).set({ status: "paid", payment_status: "paid" }).where(schema.orders.id.eq(orderId));

    // 6. Publish order.created event to EventBus (pseudo)
    // await eventBus.publish("order.created", { orderId, pharmacyId });

    res.json({ ok: true, orderId });
  } catch (err) {
    // best effort rollback if something partially failed
    console.error("order creation failed", err);
    next(err);
  }
});

function calculateTotal(items) {
  // implement sum of price * qty
  return items.reduce((s, it) => s + (it.unit_price || 0) * it.qty, 0);
}
```

**Notes**

* Use idempotency keys for `/orders` to avoid double-charging.
* Prefer to use in-process distributed sagas or a durable orchestration service to coordinate commit/rollback (e.g., Temporal).
* Payment must notify via webhook and be idempotent.

---

# 6) Sequence diagrams (Mermaid)

### 6.1 Order with prescription (upload → approve → fulfill)

```mermaid
sequenceDiagram
  participant C as Customer
  participant API as API Gateway
  participant Auth as Auth Service
  participant Pres as Prescription Service
  participant Orders as Order Service
  participant Inv as Inventory Service
  participant Pay as Payment Service
  participant Pharm as Pharmacy Vendor
  participant Logistics as Logistics Service

  C->>API: POST /prescriptions (file)
  API->>Pres: store metadata, presigned S3
  Pres->>S3: upload file
  Pres-->>API: {prescriptionId, status: uploaded}
  API-->>C: 201

  C->>API: POST /orders (with prescriptionId)
  API->>Orders: create order
  Orders->>Inv: POST /inventory/reserve
  Inv-->>Orders: reservationIds (reserved)
  Orders->>Pay: POST /payments/charge
  Pay-->>Orders: status=paid
  Orders->>Inv: POST /inventory/commit
  Orders->>Pharm: notify order.created
  Pharm->>Orders: accept / pack
  Pharm->>Logistics: create delivery
  Logistics->>Rider: assign
  Rider->>Customer: deliver
  Customer->>API: feedback
```

### 6.2 Reserve → commit → release

```mermaid
sequenceDiagram
  participant Client
  participant Inventory
  participant DB

  Client->>Inventory: POST /inventory/reserve(items, idempotencyKey)
  Inventory->>DB: BEGIN tx
  DB->>DB: SELECT stock FOR UPDATE
  DB->>DB: UPDATE stocks SET reserved = reserved + qty
  DB->>DB: INSERT reservations
  DB->>Inventory: COMMIT
  Inventory-->>Client: reservedIds

  --- later on success ---
  Client->>Inventory: POST /inventory/commit(reservationId)
  Inventory->>DB: BEGIN tx
  DB->>DB: SELECT stock FOR UPDATE
  DB->>DB: UPDATE stocks SET quantity = quantity - reserved, reserved = reserved - reserved
  DB->>DB: UPDATE reservations SET status=committed
  DB->>Inventory: COMMIT
  Inventory-->>Client: ok

  --- or release on failure ---
  Client->>Inventory: POST /inventory/release(reservationId)
  Inventory->>DB: begin
  DB->>DB: update stocks reserved = reserved - qty
  DB->>DB: update reservations status = released
  DB->>Inventory: commit
```

---

# 7) Docker Compose (backend services — local dev)

> Minimal docker-compose for backend services + postgres + redis + rabbitmq + minio.

```yaml
# docker-compose.yml
version: "3.8"
services:
  postgres:
    image: postgres:15
    environment:
      POSTGRES_DB: med_deliv
      POSTGRES_USER: med_user
      POSTGRES_PASSWORD: med_pass
    volumes:
      - pgdata:/var/lib/postgresql/data
    ports:
      - "5432:5432"

  redis:
    image: redis:7
    ports: ["6379:6379"]

  rabbitmq:
    image: rabbitmq:3-management
    environment:
      RABBITMQ_DEFAULT_USER: guest
      RABBITMQ_DEFAULT_PASS: guest
    ports:
      - "5672:5672"
      - "15672:15672"

  minio:
    image: minio/minio
    command: server /data
    environment:
      MINIO_ROOT_USER: minio
      MINIO_ROOT_PASSWORD: minio123
    ports:
      - "9000:9000"
      - "9001:9001"
    volumes:
      - miniodata:/data

  auth:
    build: ./services/auth
    env_file: .env
    depends_on: [postgres, redis]
    ports: ["4001:4001"]

  catalog:
    build: ./services/catalog
    env_file: .env
    depends_on: [postgres]
    ports: ["4002:4002"]

  inventory:
    build: ./services/inventory
    env_file: .env
    depends_on: [postgres, redis]
    ports: ["4003:4003"]

  orders:
    build: ./services/orders
    env_file: .env
    depends_on: [postgres, inventory, rabbitmq]
    ports: ["4004:4004"]

volumes:
  pgdata:
  miniodata:
```

> Each service directory should have a small Dockerfile (Node + install dependencies + build). Use multi-stage for production.

---

# 8) Postman / OpenAPI

* Provide the `openapi.yaml` (stub above) and expand to all endpoints.
* Export Postman collection by importing your `openapi.yaml` into Postman; create environment variables for `{{baseUrl}}`, `{{authToken}}`, etc.
* Ensure idempotency header `Idempotency-Key` on POST `/orders` and `/inventory/reserve`.

---

# 9) Deployment & Infra recommendations (concise)

* **Kubernetes**: Deploy microservices as deployments + services. Use an API Gateway (Kong/Traefik/NGINX) for TLS & routing.
* **Databases**: One Postgres cluster; recommend separate logical DBs/schemas per service; prefer dedicated DB instances for very high scale. Use managed PG (RDS/Aurora/GCP Cloud SQL) for production.
* **Event Bus**: RabbitMQ for simple pub/sub and retry; Kafka for heavy throughput / long retention.
* **Object Storage**: S3 (prod) or MinIO (dev). Use presigned URLs for uploads.
* **Redis**: caching, rate-limiting counters, distributed locks (redlock) for critical sections.
* **Observability**: logs to ELK/CloudWatch/Datadog; metrics with Prometheus + Grafana; distributed tracing with OpenTelemetry (propagate trace id through services).
* **CI/CD**: Build images in CI (GitHub Actions / GitLab CI), run unit tests, push to registry, deploy with ArgoCD/Flux or GitOps.
* **Secrets**: Use Vault/KMS/Secrets Manager.

---

# 10) Security & Compliance checklist (brief)

* TLS everywhere (HTTPS).
* Encrypt sensitive columns at rest (prescription S3 objects must be encrypted server-side).
* Use RBAC for APIs and admin dashboards.
* Audit logs for all prescription approvals and order status changes.
* Do NOT store card numbers: use Stripe (or other) with tokens; adhere to PCI SAQ.
* Rate-limit public endpoints; brute-force protection on auth endpoints.
* Secure refresh token storage and rotation + revoke endpoint.
* Use Content Security Policy (CSP) in UI; sanitize uploads; virus-scan uploaded prescriptions if possible.
* Data retention policy for prescriptions (expiry + deletion).
* Logging: scrub PII from logs; store access logs centrally.

---

# 11) Non-functional requirements & SLAs (suggested)

* Target latency for read endpoints (catalog): 95th percentile < 200ms.
* Inventory reserve endpoint: 95th percentile < 300ms (needs DB tx).
* Order creation SLA: < 1s for creation + synchronous reserve (dependent on DB).
* High availability: each service replicate 3 pods.
* Scalability: stateless services + autoscaling; DB read replicas.
* Idempotency: `Idempotency-Key` header supported for non-idempotent endpoints.

---

# 12) Testing checklist

* Unit tests (Jest) for business logic.
* Integration tests (test DB in CI via testcontainers or docker-compose).
* Contract tests (Pact) between services.
* E2E tests (Playwright or Cypress) for user flows: register -> login -> search -> order -> delivery sim.
* Load tests (k6) on catalog, inventory reserve, orders.
* Security tests: SAST / dependency scanning.

---

# 13) Acceptance criteria (definition of done)

* APIs: All core endpoints implemented + OpenAPI documented.
* Drizzle schemas present for all core tables (users, pharmacies, medicines, stocks, reservations, orders, prescriptions, deliveries, payouts).
* Working example code:

    * Auth: local & Google login flow with JWT + refresh tokens.
    * Inventory reservation endpoint with DB transaction and idempotency.
    * Order creation orchestration that reserves inventory and triggers a mocked payment (and does proper rollback/release).
* Docker Compose to run services locally (postgres, redis, rabbitmq, minio + services).
* Postman/OpenAPI collection to exercise core flows.
* README with local setup and e2e scenario (register → login → search → order with prescription approval → delivery).
* Security checklist addressed and basic e2e tests pass.

---

# 14) README (local dev quick-run)

```md
# Medicine Delivery Platform - Local Dev (Backend)

Prereqs: Docker, Node 18+, yarn/npm

1. Copy `.env.example` to `.env` and set:
   - DATABASE_URL=postgres://med_user:med_pass@localhost:5432/med_deliv
   - MINIO_*, RABBITMQ_*, REDIS_URL, etc.
2. Start infra:
   docker-compose up -d
3. Build & start services (example for auth):
   cd services/auth
   yarn install
   yarn build
   yarn start
4. Run DB migrations (use your migration tool or drizzle migrations)
5. Use Postman/Swagger to test:
   - POST /auth/register
   - GET /medicines
   - POST /orders (simulate payment)
6. Run tests:
   yarn test
```

---

# 15) Extras & implementation notes

* **Reservation TTL**: run a worker that checks expired reservations and calls `/inventory/release`.
* **Prescription storage**: store S3 key and metadata in `prescriptions` table; generate signed URLs for pharmacist to view.
* **Pharmacy acceptance**: vendor dashboard should have an accept/reject flow and reason codes.
* **Payouts**: batch payout calculations for vendors, store `payouts` table, trigger via scheduler.
* **Idempotency**: store `idempotency_key` per reservation and per order.
* **Testing concurrency**: write a test that runs N concurrent reservation attempts to ensure no over-reservation.

---

# 16) Files to include in your repo (suggested structure)

```
/services
  /auth
  /catalog
  /inventory
  /orders
  /prescription
  /logistics
  /notification
/db
  schema/
  index.ts
/docker-compose.yml
/openapi.yaml
/README.md
```

---

If you'd like, I can:

* Expand the `openapi.yaml` to include all endpoints (full spec).
* Generate runnable template repositories for `auth`, `inventory`, and `orders` (minimal working projects).
* Produce a Postman collection JSON you can import.
* Create example unit & concurrency tests for the inventory reserve flow.

Which one should I generate next?
    