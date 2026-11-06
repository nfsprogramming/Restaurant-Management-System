# Restaurant Management System (RMS)

A production-grade, full-stack restaurant management platform featuring an offline-capable Progressive Web Application (PWA) frontend, a TypeScript/Express REST API backend, and PostgreSQL persistence with Prisma ORM.

![RMS Hero Banner](frontend/src/assets/hero.png)

---

## Overview

The Restaurant Management System provides end-to-end operational capabilities for restaurant dining, kitchen processing, staff workflow, and management oversight. It includes dedicated workflows for administrators, floor staff, kitchen personnel, and self-ordering customers, combined with offline data synchronization and real-time operational metrics.

---

## Core Features

- **Role-Based Access Control (RBAC):**
  - Multi-tier roles (`ADMIN`, `STAFF`, `CUSTOMER`) secured via HS256 JWT tokens and bcrypt password hashing.
  - Per-route middleware authorization and login rate limiting.

- **Order Lifecycle Management:**
  - Strict validated state machine: `PENDING` &rarr; `PREPARING` &rarr; `READY` &rarr; `SERVED` &rarr; `COMPLETED` (or `CANCELLED`).
  - Historical menu item price snapshots preserved upon order placement.
  - Associated table assignment with capacity validation.

- **Kitchen Display System (KDS):**
  - Real-time kitchen queue tracking active orders.
  - Predictive load monitoring and flow tracking.

- **Table & Floor Management:**
  - Dynamic table state tracking (`AVAILABLE`, `OCCUPIED`, `RESERVED`).
  - Atomic table status updates and automatic occupancy coordination.

- **Billing & Multi-Channel Payments:**
  - Automated GST (5%) calculation on bill generation.
  - Support for `CASH`, `UPI`, and `CARD` payment methods with unique transaction IDs.
  - Order settlement triggers automatic table freeing.

- **Reporting & Operational Insights:**
  - Management dashboard metrics: revenue, order volumes, table occupancy rates, top-selling items.
  - Sales summary reports with payment channel breakdowns.

- **Real-Time Feed & In-App Notifications:**
  - Domain event bus dispatching operational notifications across order transitions.
  - Read receipts, bulk read actions, and unread count badges.

- **Offline-First PWA (Customer & Front of House):**
  - Installable Progressive Web App with service worker caching.
  - IndexedDB mutation queue that buffers local operations during network dropouts.
  - Automatic synchronization engine with idempotent request headers.

---

## Tech Stack

| Component | Technology | Description |
| :--- | :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite | Modern component-driven single page application |
| **Routing** | React Router 7 | Declarative role-guarded routing |
| **Offline Engine** | IndexedDB, Web Workers | PWA service worker and persistent client-side queue |
| **Styling** | Vanilla CSS, Modern Design System | Custom themes, dark mode support, responsive layout |
| **Backend** | Express 5, TypeScript | Modular REST API service |
| **Database & ORM** | PostgreSQL, Prisma 7 | Relational database with typed schema migrations |
| **Authentication** | `jose` (JWT), `bcryptjs` | Stateless HS256 bearer tokens with password hashing |
| **Security & Auditing** | Helmet, CORS, Rate Limiters | Production security middleware with fail-fast guards |
| **API Documentation**| Swagger UI, OpenAPI 3.1 | Interactive documentation served at `/api-docs` |
| **Testing** | Vitest, Supertest, Testing Library | Unit, integration, and UI component test suites |
| **DevOps & Proxies** | Docker, Docker Compose, Caddy | Multi-stage container builds and reverse proxy |
| **Monitoring** | Prometheus, Grafana, Alertmanager | Pre-configured metrics scrapers and dashboards |

---

## Project Structure

```
├── .github/workflows/          # GitHub Actions CI/CD pipelines
├── backend/                    # Node.js + Express + Prisma API
│   ├── prisma/                 # Database schema, migrations, seed script
│   ├── src/                    # Controllers, routes, services, middleware, models
│   └── tests/                  # Vitest backend test suites
├── frontend/                   # React 19 + TypeScript + Vite PWA
│   ├── public/                 # Static assets, web manifest, service worker
│   ├── src/                    # Pages, components, hooks, contexts, offline queue
│   └── tests/                  # Frontend integration and unit test suites
├── deploy/                     # Deployment configurations
│   ├── backup/                 # Automated database backup scripts
│   ├── monitoring/             # Prometheus, Grafana, Alertmanager configurations
│   ├── Caddyfile               # Caddy reverse proxy rules
│   └── docker-compose.yml      # Multi-container orchestration
├── backend-legacy-java-evidence/# Historical Java console reference & test evidence
├── render.yaml                 # Render cloud blueprint
└── LICENSE                     # MIT License
```

---

## Prerequisites

- **Node.js**: `v20.19.0` or higher (tested on Node v26)
- **npm**: `v10.0.0` or higher
- **PostgreSQL**: `v16` or `v17` (or Docker for containerized setup)

---

## Quick Start

### 1. Clone & Setup

```bash
git clone https://github.com/nfsprogramming/Restaurant-Management-System.git
cd Restaurant-Management-System
```

### 2. Backend Configuration & Start

```bash
cd backend
npm ci

# Configure environment
cp .env.example .env
# Set DATABASE_URL and JWT_SECRET in .env

# Generate Prisma client and run migrations
npx prisma generate
npm run db:deploy

# Seed initial test data (admin, staff, customer, tables, menu)
npm run db:seed

# Start development server
npm run dev
```

The backend API will be available at `http://localhost:5000` with Swagger documentation at `http://localhost:5000/api-docs`.

### 3. Frontend Configuration & Start

```bash
cd ../frontend
npm ci

# Start Vite dev server
npm run dev
```

The frontend application will be running at `http://localhost:5173`.

---

## Seed Accounts

When the seed script is run (`npm run db:seed`), the following test accounts are provisioned:

| Username | Password | Role | Access Level |
| :--- | :--- | :--- | :--- |
| `admin` | `admin123` | `ADMIN` | Full access (Users, Menu, Tables, Reports, Operations) |
| `staff` | `staff123` | `STAFF` | Floor and Kitchen operations (Orders, Tables, Billing) |
| `customer` | `customer123` | `CUSTOMER` | Customer ordering portal |
| `NFS` | `Nifras@2007` | `ADMIN` | Primary Administrator |

---

## Running with Docker Compose

To start the full stack including PostgreSQL, Backend, Frontend, and Caddy reverse proxy:

```bash
# Prepare environment file
cp deploy/env.local.example deploy/.env.local

# Build and start services
docker compose -f deploy/docker-compose.yml --env-file deploy/.env.local up -d --build

# Run database migrations
docker compose -f deploy/docker-compose.yml --env-file deploy/.env.local run --rm migrate
```

Access points:
- Web App (via Caddy): `http://localhost`
- Backend Direct: `http://localhost:5000`
- Prometheus: `http://localhost:9090` (if monitoring profile is enabled)
- Grafana: `http://localhost:3000` (if monitoring profile is enabled)

---

## Testing & Quality Validation

### Backend Suites
```bash
cd backend
npm run lint         # ESLint validation
npm run typecheck    # TypeScript compiler check
npm test             # Vitest test suite (database-free suites run automatically)
npm run build        # Production bundle compilation
```

### Frontend Suites
```bash
cd frontend
npm run lint         # Oxlint fast linter
npm run typecheck    # TypeScript project references check
npm test             # Vitest component and workflow tests (113 tests)
npm run build        # Production bundle creation
```

---

## Cloud Deployment

- **Render**: The repository includes `render.yaml` for deploying the Node.js API with a managed PostgreSQL instance.
- **Vercel**: `frontend/vercel.json` provides single-page application routing and API reverse-proxy directives.

---

## License

This project is licensed under the [MIT License](LICENSE).

