export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'Restaurant Management API',
    version: '0.13.0',
    description:
      'Node.js backend for the Restaurant Management System. Phases 2–12: database foundation, authentication & RBAC, master data, tables (no reservation system exists in Java), orders + order items (Java lifecycle, server-side prices, no tax/discount at order level), kitchen board queue (the Order table itself — Java has no kitchen entity), billing (GST 5% computed on read — Java has no bill/invoice entity, discount is a constant 0), payment (single POST /orders/:orderId/pay flow — Java has no payment status enum, gateway, webhook, or refund: the local "simulation" completes the order), reporting (legacy 5-key dashboard + additive /reports/sales mirroring Java\'s console ReportService — no date filters exist anywhere: orders have no timestamps), notifications (Phase 11 in-app feed — NODE_NATIVE_ENHANCEMENT: Java and legacy Express have zero notification/email/SMS/push/WebSocket/SSE code; events are published post-commit to an in-process bus, delivered to every ADMIN+STAFF user as IN_APP rows only; the real-time model remains HTTP polling), files & storage (Phase 12 audit — no HTTP file surface exists: Java has only two console-local text exports written with FileWriter — bill_<orderId>.txt and sales_report.txt — plus zero upload/media/document code, therefore this API declares no upload/download/file/media/attachment/export paths, no multipart parser and no storage configuration; report CSV stays client-side and invoices stay browser print-to-PDF per docs 06:67 / 14:59 / 19:24). Phase 13 (system integration, security hardening, performance & production readiness): full-suite verification (276 tests), request fuzz/abuse validation, concurrency determinism proof (double-pay, double table-claim), CORS fail-fast guard in production, and final compatibility/authorization/state-machine audits — no endpoint surface changes.',
  },
  servers: [{ url: '/', description: 'This server' }],
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Liveness and informational database status',
        responses: {
          '200': {
            description: 'Service is up',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: {
                      type: 'object',
                      properties: {
                        status: { type: 'string', example: 'ok' },
                        timestamp: { type: 'string', format: 'date-time' },
                        environment: { type: 'string' },
                        uptimeSeconds: { type: 'integer' },
                        database: { type: 'string', enum: ['connected', 'unreachable'] },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in with username and password',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['username', 'password'],
                properties: {
                  username: { type: 'string', maxLength: 64 },
                  password: { type: 'string', maxLength: 72 },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Login succeeded — flat contract: {success, user, token}',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    user: { $ref: '#/components/schemas/SafeUser' },
                    token: { type: 'string', description: 'HS256 access token (JWT_EXPIRES_IN)' },
                  },
                },
              },
            },
          },
          '400': { description: 'Validation failed (VALIDATION_ERROR)' },
          '401': { description: 'Invalid credentials (UNAUTHORIZED)' },
          '429': { description: 'Rate limited (RATE_LIMITED)' },
        },
      },
    },
    '/api/v1/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Current authenticated user',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Safe user (id, username, role)',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: { $ref: '#/components/schemas/SafeUser' },
                  },
                },
              },
            },
          },
          '401': { description: 'Missing/invalid/expired token (UNAUTHORIZED)' },
        },
      },
    },
    '/api/v1/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Acknowledge logout (stateless JWT — client discards the token)',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': { description: 'Logged out' },
          '401': { description: 'Missing/invalid/expired token (UNAUTHORIZED)' },
        },
      },
    },
    '/api/v1/menu': {
      get: {
        tags: ['Menu'],
        summary: 'List food items (legacy shape: raw array)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/Search' },
          { $ref: '#/components/parameters/Category' },
          { $ref: '#/components/parameters/Available' },
          { $ref: '#/components/parameters/MenuSort' },
          { $ref: '#/components/parameters/Order' },
        ],
        responses: {
          '200': {
            description: 'Array of menu items (price as JSON number) — legacy contract',
            content: {
              'application/json': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/MenuItem' } },
              },
            },
          },
          '400': { description: 'Validation failed (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
      post: {
        tags: ['Menu'],
        summary: 'Create a food item (ADMIN) — accepts optional client-supplied id (Java parity)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'category', 'price'],
                properties: {
                  id: { type: 'integer', minimum: 1, description: 'Optional explicit id (Java console parity)' },
                  name: { type: 'string', minLength: 1, maxLength: 100 },
                  category: { type: 'string', minLength: 1, maxLength: 50, example: 'Main Course' },
                  price: { type: 'number', minimum: 0, example: 180 },
                  available: { type: 'boolean', default: true },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Created item (legacy 200, matches original API)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/MenuItem' } } },
          },
          '400': { description: 'Validation failed (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'ADMIN role required (FORBIDDEN)' },
          '409': { description: 'Duplicate ID Detected (CONFLICT)' },
        },
      },
    },
    '/api/v1/menu/{id}': {
      parameters: [{ $ref: '#/components/parameters/Id' }],
      get: {
        tags: ['Menu'],
        summary: 'Get one food item',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'The item',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/MenuItem' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '404': { description: 'Food item not found (NOT_FOUND)' },
        },
      },
      put: {
        tags: ['Menu'],
        summary: 'Update a food item (ADMIN) — partial patch (Node improvement over the Java console)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                minProperties: 1,
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 100 },
                  category: { type: 'string', minLength: 1, maxLength: 50 },
                  price: { type: 'number', minimum: 0 },
                  available: { type: 'boolean' },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Updated item',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/MenuItem' } } },
          },
          '400': { description: 'Validation failed (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'ADMIN role required (FORBIDDEN)' },
          '404': { description: 'Food item not found (NOT_FOUND)' },
        },
      },
      delete: {
        tags: ['Menu'],
        summary: 'Delete a food item (ADMIN) — hard delete, legacy {success:true} shape',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Deleted',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { success: { type: 'boolean' } } },
              },
            },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'ADMIN role required (FORBIDDEN)' },
          '404': { description: 'Food item not found (NOT_FOUND)' },
        },
      },
    },
    '/api/v1/categories': {
      get: {
        tags: ['Menu'],
        summary: 'Derived distinct category names (read-only; no CRUD exists)',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Envelope with a sorted array of distinct category names',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: { type: 'array', items: { type: 'string' } },
                  },
                },
              },
            },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
    },
    '/api/v1/users': {
      get: {
        tags: ['Users'],
        summary: 'List/search users (ADMIN) — staff listing = ?role=STAFF',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/Page' },
          { $ref: '#/components/parameters/Limit' },
          { $ref: '#/components/parameters/Search' },
          { $ref: '#/components/parameters/UserRole' },
          { $ref: '#/components/parameters/UserSort' },
          { $ref: '#/components/parameters/Order' },
        ],
        responses: {
          '200': {
            description: 'Envelope {items,page,limit,total}',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UserPage' } } },
          },
          '400': { description: 'Validation failed (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'ADMIN role required (FORBIDDEN)' },
        },
      },
      post: {
        tags: ['Users'],
        summary: 'Create a user (ADMIN) — Node-only addition (Java has no user creation)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['username', 'password', 'role'],
                properties: {
                  username: { type: 'string', minLength: 3, maxLength: 64, pattern: '^[A-Za-z0-9._@-]+$' },
                  password: { type: 'string', minLength: 8, maxLength: 72 },
                  role: { type: 'string', enum: ['ADMIN', 'STAFF', 'CUSTOMER'] },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Created user (password never returned)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UserEnvelope' } } },
          },
          '400': { description: 'Validation failed (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'ADMIN role required (FORBIDDEN)' },
          '409': { description: 'Username already exists (CONFLICT)' },
        },
      },
    },
    '/api/v1/users/{id}': {
      parameters: [{ $ref: '#/components/parameters/Id' }],
      get: {
        tags: ['Users'],
        summary: 'Get one user (ADMIN)',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Envelope with safe user',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UserEnvelope' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'ADMIN role required (FORBIDDEN)' },
          '404': { description: 'User not found (NOT_FOUND)' },
        },
      },
      patch: {
        tags: ['Users'],
        summary: 'Update user role and/or password (ADMIN) — cannot change own role',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                minProperties: 1,
                properties: {
                  role: { type: 'string', enum: ['ADMIN', 'STAFF', 'CUSTOMER'] },
                  password: { type: 'string', minLength: 8, maxLength: 72 },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Envelope with updated safe user',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UserEnvelope' } } },
          },
          '400': { description: 'Validation failed (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'ADMIN required, or self-role-change attempt (FORBIDDEN)' },
          '404': { description: 'User not found (NOT_FOUND)' },
        },
      },
    },
    '/api/v1/tables': {
      get: {
        tags: ['Tables'],
        summary: 'List tables (legacy shape: raw array) — any authenticated role',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/TableStatus' }],
        responses: {
          '200': {
            description: 'Array of {tableNumber, capacity, status} sorted by tableNumber',
            content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/RestaurantTable' } } } },
          },
          '400': { description: 'Validation failed (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
      post: {
        tags: ['Tables'],
        summary: 'Create a table (ADMIN) — Java console manageTables "Add Table"; always starts AVAILABLE',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['tableNumber', 'capacity'],
                properties: {
                  tableNumber: { type: 'integer', minimum: 1, maximum: 9999 },
                  capacity: { type: 'integer', minimum: 1, maximum: 100 },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Created table (status input is ignored — always AVAILABLE)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/RestaurantTable' } } },
          },
          '400': { description: 'Validation failed (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'ADMIN role required (FORBIDDEN)' },
          '409': { description: 'Duplicate table number — "Duplicate ID Detected!" (CONFLICT)' },
        },
      },
    },
    '/api/v1/tables/{tableNumber}': {
      parameters: [{ $ref: '#/components/parameters/TableNumber' }],
      get: {
        tags: ['Tables'],
        summary: 'Get one table',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'The table',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/RestaurantTable' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '404': { description: 'Table not found (NOT_FOUND)' },
        },
      },
    },
    '/api/v1/tables/{tableNumber}/status': {
      parameters: [{ $ref: '#/components/parameters/TableNumber' }],
      put: {
        tags: ['Tables'],
        summary: 'Change table status (ADMIN + STAFF) — any status to any time, no transition rules',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['status'],
                properties: { status: { type: 'string', enum: ['AVAILABLE', 'OCCUPIED', 'RESERVED'] } },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Updated table',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/RestaurantTable' } } },
          },
          '400': { description: 'Validation failed — status outside the enum (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden (FORBIDDEN)' },
          '404': { description: 'Table not found (NOT_FOUND)' },
        },
      },
    },
    '/api/v1/orders': {
      get: {
        tags: ['Orders'],
        summary: 'List orders (legacy shape: raw array, insertion order) — any authenticated role',
        description: 'No pagination/filters/sort exist in Java or the legacy API — the full list is returned. total = sum of item subtotals (GST NOT included).',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Array of orders with embedded item snapshots',
            content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Order' } } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
      post: {
        tags: ['Orders'],
        summary: 'Create an order (STAFF + CUSTOMER) — Java createOrder; table claimed OCCUPIED atomically',
        description:
          'Server resolves menu prices and computes totals (client prices/status/total fields are ignored/stripped). Unknown OR unavailable foodId fails the whole request with Java\'s exact "Invalid food ID." message. items may be empty (Java console can produce empty orders). ADMIN cannot create orders (doc 06 / Java admin dashboard).',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateOrderRequest' } } },
        },
        responses: {
          '200': {
            description: 'Created order (status PENDING) with order-time price snapshots',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } },
          },
          '400': { description: 'Validation failed, or "Invalid food ID." (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'ADMIN role cannot create orders (FORBIDDEN)' },
          '409': { description: 'Table missing or not AVAILABLE — "Invalid or unavailable table." (TABLE_UNAVAILABLE)' },
        },
      },
    },
    '/api/v1/orders/{orderId}': {
      parameters: [{ $ref: '#/components/parameters/OrderId' }],
      get: {
        tags: ['Orders'],
        summary: 'Get one order (additive: Java getOrder exists internally; legacy API had no single GET)',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'The order with embedded item snapshots',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } },
          },
          '400': { description: 'Malformed orderId (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '404': { description: 'Order not found (NOT_FOUND)' },
        },
      },
    },
    '/api/v1/orders/{orderId}/status': {
      parameters: [{ $ref: '#/components/parameters/OrderId' }],
      put: {
        tags: ['Orders'],
        summary: 'Change order status (ADMIN + STAFF) — validated lifecycle, COMPLETED/CANCELLED free the table',
        description:
          'Transitions: PENDING\u2192PREPARING\u2192READY\u2192SERVED\u2192COMPLETED plus any non-terminal\u2192CANCELLED (docs 07/15); terminal states have no outbound transitions; resending the current status is an idempotent no-op. The legacy API accepted any status string \u2014 this endpoint enforces the product state machine.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SetOrderStatusRequest' } } },
        },
        responses: {
          '200': {
            description: 'The updated order',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } },
          },
          '400': { description: 'Validation failed — status outside the enum (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden (FORBIDDEN)' },
          '404': { description: 'Order not found (NOT_FOUND)' },
          '409': {
            description: 'Invalid transition (INVALID_ORDER_STATUS_TRANSITION) or concurrent update (CONFLICT)',
          },
        },
      },
    },
    '/api/v1/orders/{orderId}/bill': {
      parameters: [{ $ref: '#/components/parameters/OrderId' }],
      get: {
        tags: ['Billing'],
        summary: 'Generate the bill for an order (ADMIN + STAFF) — computed on read, never stored',
        description:
          'Exact Java/legacy formulas (docs 07 billing table): subtotal = Σ order-time item snapshots, gst = subtotal × 0.05 (exclusive, integer-cents half-up rounding), discount = 0 (constant — no discount mechanism exists in Java), finalTotal = subtotal + gst − discount. Java has NO bill/invoice entity — nothing is persisted, so there is no finalization, invoice numbering, or bill status machine; `status` is the ORDER status (legacy parity). Client query/body values are never read. finalTotal equals the legacy payment amount (total × 1.05) — Phase 9 charges it directly.',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'The computed bill (legacy shape)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Bill' } } },
          },
          '400': { description: 'Malformed orderId (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden — doc 06 billing row (FORBIDDEN)' },
          '404': { description: 'Order not found (NOT_FOUND)' },
        },
      },
    },
    '/api/v1/orders/{orderId}/pay': {
      parameters: [{ $ref: '#/components/parameters/OrderId' }],
      post: {
        tags: ['Payments'],
        summary: 'Take payment for an order (ADMIN + STAFF) — amount is server-computed',
        description:
          'Exact legacy contract `POST /api/orders/:orderId/pay` (routes.ts:139-159). The body carries ONLY {method: CASH | UPI | CARD}; the amount is the Phase 8 bill finalTotal (equals legacy `total × 1.05`), the transactionId comes from a server-side sequence (TXN10001+), and no client field can set status/amount/id (§61). A successful payment sets the order COMPLETED from any status except COMPLETED (doc 07:61 — even CANCELLED is payable server-side; the UI refuses) and frees the table. Already-paid/unknown order → 400 with the exact legacy message `Invalid order or already paid`. Java has NO gateway/webhook/signature/refund/partial payment (local simulation only — backend README "Payment Gateway Simulation"): payment succeeds locally in one transaction; double-pay is impossible (status CAS + Payment.orderId unique).',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/PayPaymentRequest' } } },
        },
        responses: {
          '200': {
            description: 'Payment recorded — legacy {success, payment, order}',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/PayResponse' } } },
          },
          '400': {
            description:
              'PAYMENT_NOT_ALLOWED `Invalid order or already paid` (unknown order, already completed, or lost a concurrent-pay race) / VALIDATION_ERROR (malformed orderId or method)',
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden — doc 06 payment row (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/kitchen/orders': {
      get: {
        tags: ['Kitchen'],
        summary: 'Kitchen queue (ADMIN + STAFF) — active board orders; additive endpoint',
        description:
          'Java has no kitchen entity: the queue IS the Order table (docs 13/15 — board data = GET /api/orders). Default returns the 4 non-terminal board statuses (PENDING, PREPARING, READY, SERVED — doc 15: terminal orders excluded from the board); ?status narrows to a single status. Rows are database-ordered by orderId (insertion order) with embedded item snapshots — the same legacy Order shape as GET /orders. No pagination/date/priority/search (those fields do not exist in Java). Kitchen status transitions use PUT /api/v1/orders/{orderId}/status.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'status',
            in: 'query',
            required: false,
            description: 'Filter to one status; omitted = active board statuses',
            schema: { $ref: '#/components/schemas/OrderStatus' },
          },
        ],
        responses: {
          '200': {
            description: 'Array of queue orders (same shape as GET /orders)',
            content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Order' } } } },
          },
          '400': { description: 'Invalid status filter (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden — kitchen board is ADMIN + STAFF (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/kitchen/load': {
      get: {
        tags: ['Kitchen'],
        summary: 'Predictive kitchen load (ADMIN + STAFF) — Novelty 2 baseline aggregate',
        description:
          'One aggregated response: CURRENT kitchen load (measured live from PENDING+PREPARING order items against configured capacity — same board semantics as GET /kitchen/orders), BASELINE PREDICTION at the configured horizons (deterministic model baseline-v1: queue drain at assumed throughput + order arrivals measured from ORDER_CREATED domain-event history), per-horizon uncertainty range when dispersion is computable, and a deterministic evidence-based explanation list. Current measurements and predictions are never mixed. No fabricated values: when arrival history is unreadable or empty the response degrades to queue-drain-only and says so (notes + uncertainty UNAVAILABLE); when current state cannot be read the endpoint returns 503 rather than a fake prediction. ML is gated by data readiness (see /kitchen/load/model) and is NOT activated on the current dataset. No retrain endpoint exists (training is not part of this application).',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Current load + baseline prediction + explanations',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/KitchenLoad' } },
            },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden — predictions are operator tooling (FORBIDDEN)' },
          '503': {
            description: 'Current kitchen state could not be read — no prediction payload is returned (PREDICTION_UNAVAILABLE)',
          },
        },
      },
    },
    '/api/v1/kitchen/load/model': {
      get: {
        tags: ['Kitchen'],
        summary: 'Prediction model diagnostics (ADMIN only) — version + ML readiness gate',
        description:
          'Model versioning and the data-driven ML activation gate (docs/novelty-2/04): measured evidence (history span, distinct arrivals, preparation chains, median preparation duration, item-level history availability) against documented thresholds. The active model is always reported. No training endpoint exists; if the gate passes on a future dataset, training happens offline and ships as a new model version.',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Model status, readiness evidence and thresholds',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/KitchenModel' } },
            },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'STAFF and CUSTOMER forbidden — model details are admin-scoped (FORBIDDEN)' },
          '503': { description: 'Readiness evidence query failed (PREDICTION_UNAVAILABLE)' },
        },
      },
    },
    '/api/v1/pressure': {
      get: {
        tags: ['Pressure'],
        summary: 'Queue Pressure Index (ADMIN + STAFF) — Novelty 9',
        description:
          'Evidence-based operational pressure. Overall state plus every component signal with its baseline, deviation, comparison and limitations. NO composite 0-100 score and NO weights: components are classified against baselines that already exist in this system (kitchen capacity config, historical stage percentiles, Novelty 4 allocation feasibility, measured in-flight demand units) and aggregated by a documented de-correlated rule set, because Kitchen and Order Flow are measured from the same orders and must not be double counted. Signals whose data model does not exist (reservations, inventory, waste) are reported NOT_SUPPORTED with their missing entities named and are excluded from the aggregate. A component that cannot be assessed reports INSUFFICIENT_DATA or NO_DATA — never NORMAL. Pressure describes an operational state, not staff performance.',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Overall pressure plus component signals',
            headers: {
              'X-Pressure-Methodology': {
                description: 'Aggregation methodology version, for cache validation',
                schema: { type: 'string' },
              },
            },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/PressureIndex' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden — operational staff data (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/pressure/components': {
      get: {
        tags: ['Pressure'],
        summary: 'Component signals without the overall roll-up (ADMIN + STAFF)',
        description:
          'Same component signals as GET /pressure, for dashboards that compute their own roll-up. Classification logic is identical and still server-side; omitting the overall block here does not mean the client may invent one.',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': { description: 'Component signals only' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/pressure/explanation': {
      get: {
        tags: ['Pressure'],
        summary: 'Narrative evidence for one pressure signal (ADMIN + STAFF)',
        description:
          'Returns the same structured evidence as the component block, with a one-line reason. For a NOT_SUPPORTED signal it returns the missing-entity declaration instead.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'signal',
            in: 'query',
            required: true,
            description: 'kitchen | orderFlow | tables | demand | reservations | inventory | waste | overall',
            schema: { type: 'string' },
          },
        ],
        responses: {
          '200': { description: 'Explanation with evidence, baseline and limitations' },
          '400': { description: 'Missing or unknown signal (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/pressure/history': {
      get: {
        tags: ['Pressure'],
        summary: 'Pressure timeline (ADMIN only)',
        description:
          'Returns available:false with a stated reason rather than a fabricated timeline. Pressure is derived, not persisted, so a real series would require a PressureSnapshot table that does not exist; reconstructing the past with a different rule set would produce a timeline that never corresponded to the live value. The window is bounded to 30 days.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'from', in: 'query', required: true, schema: { type: 'string', format: 'date-time' } },
          { name: 'to', in: 'query', required: false, schema: { type: 'string', format: 'date-time' } },
          {
            name: 'interval',
            in: 'query',
            required: false,
            schema: { type: 'string', enum: ['5m', '15m', '1h', '6h', '1d'], default: '15m' },
          },
        ],
        responses: {
          '200': { description: 'Timeline, or an honest unavailability with the reason' },
          '400': { description: 'Inverted window or a window older than 30 days (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'STAFF and CUSTOMER forbidden — history is admin-scoped (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/command-center': {
      get: {
        tags: ['Command Center'],
        summary: 'Unified operational snapshot (ADMIN + STAFF) — Novelty 10',
        description:
          'One bounded snapshot assembled from the authoritative services this system already has: Novelty 9 pressure, Novelty 1 floor state, Novelty 2/3 kitchen and order flow, Novelty 5 demand, Novelty 6 supply declarations, Novelty 10 attention queue and grouped recent changes. It computes nothing that an owning service already computes. Each section is wrapped in its own envelope, so one failing subsystem degrades one card and lists itself in degradedSections instead of failing the whole response. Predictions are isolated in their own section and always labelled PREDICTED; they are never merged into observed sections. Supply is reported from Novelty 6 capability declarations, which are NOT_SUPPORTED in this data model.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'section',
            in: 'query',
            required: false,
            description: 'Load a single module: pressure | kitchen | floor | orders | demand | supply | attention | predictions | recentChanges',
            schema: { type: 'string' },
          },
        ],
        responses: {
          '200': {
            description: 'Full snapshot, or a single section in the same envelope shape',
            headers: {
              'X-Command-Center-Version': {
                description: 'Snapshot contract version, for cache validation',
                schema: { type: 'string' },
              },
            },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/CommandCenterSnapshot' } } },
          },
          '400': { description: 'Unknown section (the response lists the allowed values)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden — operational staff data (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/command-center/attention': {
      get: {
        tags: ['Command Center'],
        summary: 'Attention queue on its own (ADMIN + STAFF)',
        description:
          'A derived, read-only view of situations currently warranting operational awareness: kitchen backlog, orders past their comparable stage duration, a floor that can no longer seat the smallest party, and served bills awaiting settlement. Grouped by condition, so a burst produces ONE card rather than one per event or per recipient. Not a notification store: acknowledgement is reported as NOT_PERSISTED because nothing is persisted.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'limit',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 1, maximum: 50 },
          },
        ],
        responses: {
          '200': { description: 'Deduplicated attention items with their evidence' },
          '400': { description: 'limit outside 1..50 (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/command-center/changes': {
      get: {
        tags: ['Command Center'],
        summary: 'Grouped recent domain events (ADMIN + STAFF)',
        description:
          'Reads the Phase 11 Notification event feed — the only time-stamped table in this schema — and de-duplicates the per-recipient fan-out in SQL, then groups events by type and minute so a burst becomes one line rather than twenty.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'limit',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 1, maximum: 50 },
          },
        ],
        responses: {
          '200': { description: 'Grouped recent changes, newest first' },
          '400': { description: 'limit outside 1..50 (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/orders/flow/summary': {
      get: {
        tags: ['Orders'],
        summary: 'Order Flow Intelligence summary (ADMIN + STAFF) — Novelty 3',
        description:
          'Live flow board for every non-terminal order (same population as the kitchen board) plus historical stage statistics. Stage durations are computed ONLY from recorded lifecycle events (ORDER_CREATED / ORDER_STATUS_CHANGED / PAYMENT_SUCCESS — the system stores no order timestamps); a stage without both endpoints is NOT_AVAILABLE and is never substituted with zero. The current stage of an active order carries a live running timer (server time − real stage-start event). Bottleneck classification is deterministic: historical percentiles (median/P75/P90) when a stage passes the documented sample+non-degeneracy gate, otherwise documented absolute thresholds; the primary bottleneck is the largest DELAYED stage, else the largest ELEVATED stage, else the largest recorded duration (observational). Supported filter dimensions: status/stage/minSeconds only (no branch/station exists in the data model). Historical statistics are a single server-side aggregation — no history is loaded into Node.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['PENDING', 'PREPARING', 'READY', 'SERVED'] } },
          { name: 'stage', in: 'query', required: false, schema: { type: 'string', enum: ['queue', 'preparation', 'serving', 'settlement'] }, description: 'Filter to orders whose primary bottleneck is this stage' },
          { name: 'minSeconds', in: 'query', required: false, schema: { type: 'integer', minimum: 0, maximum: 86400 } },
        ],
        responses: {
          '200': {
            description: 'Live flows + historical baseline (gate results included — never fabricated)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderFlowSummary' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER forbidden — flow analytics are operator tooling (FORBIDDEN)' },
          '503': { description: 'Live order state could not be read (FLOW_UNAVAILABLE)' },
        },
      },
    },
    '/api/v1/orders/flow/{orderId}': {
      get: {
        tags: ['Orders'],
        summary: "One order's flow timeline, stage durations and bottleneck (ADMIN + STAFF)",
        description:
          'Normalized lifecycle timeline from real recorded events, per-stage durations (NOT_AVAILABLE when endpoints are missing), live timer for the current stage, deterministic primary bottleneck with evidence-based explanations, and data-quality flags (duplicate transitions, impossible chronology — flagged, never silently repaired). No timestamps are invented; orders created before the event feed existed simply show NOT_AVAILABLE stages.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'orderId', in: 'path', required: true, schema: { type: 'string', pattern: '^ORD[0-9]{1,10}$' } },
        ],
        responses: {
          '200': {
            description: 'Order flow analysis',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderFlowDetail' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER forbidden (FORBIDDEN)' },
          '404': { description: 'Unknown order (NOT_FOUND)' },
        },
      },
    },
    '/api/v1/reports/dashboard': {
      get: {
        tags: ['Reports'],
        summary: 'Dashboard stats (ADMIN + STAFF) — exact legacy 5-key contract',
        description:
          'Byte-compatible with legacy `GET /api/reports/dashboard` (routes.ts:162-174) and the frontend DashboardStats type (frontend/src/api/reports.ts). totalRevenue = Σ bill finalTotal over orders with status COMPLETED (legacy: total × 1.05 — same paisa, integer-cents half-up instead of floats); totalOrders counts ALL orders including cancelled; activeOrdersCount = status ∉ {COMPLETED, CANCELLED}; availableTablesCount/totalTables are live table counts. Takes NO input: unknown query params are ignored, not honored (orders have no timestamps — date filters do not exist, docs 18/19). No auth at all in legacy — this endpoint requires ADMIN or STAFF (doc 06 lines 54/66, doc 18).',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Raw legacy stats object (NOT wrapped in the response envelope)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/DashboardStats' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role forbidden — doc 06 dashboard/report rows (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/reports/sales': {
      get: {
        tags: ['Reports'],
        summary: 'Sales report (ADMIN only) — JSON mirror of Java console ReportService',
        description:
          'Additive endpoint (doc 29 future #3, doc 19 option C) mirroring Java `ReportService.generateReport` (Main.java:778-842), which existed ONLY in the admin console menu (Main.java:78/88 — staff/customer menus have no report option): counts (totalOrders = all orders, completed/cancelled/pending where pending = everything not terminal), totalRevenue over COMPLETED orders only (same math as /reports/dashboard), and topSellingItems = top 3 dishes by quantity sold across COMPLETED orders only, grouped by the item name snapshot (Java grouped by name too). Ties break alphabetically (Java\'s HashMap iteration order was unstable — counts identical, order now deterministic). ADMIN only: STAFF gets 403.',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Raw sales report object (legacy raw-JSON response family)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/SalesReport' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'STAFF and CUSTOMER forbidden — Java console reports are admin-only (FORBIDDEN)' },
        },
      },
    },
    '/api/v1/notifications': {
      get: {
        tags: ['Notifications'],
        summary: 'Own in-app notification feed (newest first)',
        description:
          'New Node-native endpoint — no legacy route exists (`api/` grep zero) and Java has no notification system at all. Rows are strictly scoped to the authenticated user: another user\'s id returns 404, indistinguishable from missing (no IDOR). Any authenticated role may call it — CUSTOMER sees an empty feed because orders have no owner link (documented limitation). No create endpoint exists: users cannot forge notifications; rows are written only by the event dispatcher. Real-time model stays HTTP polling (frontend usePolling.ts, doc 10:153) — there is no WebSocket/SSE transport.',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/Page' }, { $ref: '#/components/parameters/Limit' }],
        responses: {
          '200': {
            description: 'Envelope page {data:{items,page,limit,total}}',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/NotificationPage' } } },
          },
          '400': { description: 'Invalid page/limit (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
    },
    '/api/v1/notifications/unread-count': {
      get: {
        tags: ['Notifications'],
        summary: 'Unread count for the authenticated user',
        description:
          'Cheap poll target for badge UIs: poll this (and/or the feed) at an interval ≥10s — the documented frontend cadence. Count is own-scope only.',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Envelope {data:{count}}',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UnreadCountEnvelope' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
    },
    '/api/v1/notifications/{id}': {
      parameters: [{ $ref: '#/components/parameters/Id' }],
      get: {
        tags: ['Notifications'],
        summary: 'Read one own notification',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Envelope {data: Notification}',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/NotificationEnvelope' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '404': { description: 'Missing OR another user\'s id — identical responses (NOT_FOUND)' },
        },
      },
      delete: {
        tags: ['Notifications'],
        summary: 'Delete one own notification',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Envelope {data:{id}}',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/NotificationDeletedEnvelope' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '404': { description: 'Missing OR another user\'s id (NOT_FOUND)' },
        },
      },
    },
    '/api/v1/notifications/{id}/read': {
      parameters: [{ $ref: '#/components/parameters/Id' }],
      patch: {
        tags: ['Notifications'],
        summary: 'Mark one own notification read (idempotent)',
        description: 'Setting readAt on an already-read row is a 200 no-op returning the unchanged row.',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Envelope {data: Notification} (readAt set)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/NotificationEnvelope' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '404': { description: 'Missing OR another user\'s id (NOT_FOUND)' },
        },
      },
    },
    '/api/v1/notifications/read-all': {
      post: {
        tags: ['Notifications'],
        summary: 'Mark the whole own feed read',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Envelope {data:{updated}} — rows changed this call',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/NotificationUpdatedEnvelope' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
    },
    '/api/v1/copilot': {
      post: {
        tags: ['Copilot'],
        summary: 'Ask the Restaurant Operations Copilot (ADMIN + STAFF) - Novelty 7',
        security: [{ bearerAuth: [] }],
        description:
          'Deterministic operations assistant: the question is classified to ONE intent by keyword rules, the intent maps to ONE tool, and the tool is a thin adapter over an existing Novelty 1-10 service. There is NO LLM anywhere in this path - intent detection, tool execution and answer assembly are all local code, so the same question returns the same answer and every sentence is traceable to the facts[] returned by the tool. READ-ONLY by construction - no tool mutates anything. A question that asks for a mutating action (delete, cancel, change price, assign table...) is not executed and not refused with an error: it returns success:false with an explanation pointing at the authorized screen/endpoint that DOES perform that action. If a data source cannot be read, the answer is marked degraded and says it is incomplete rather than estimated.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['message'],
                properties: {
                  message: { type: 'string', minLength: 3, maxLength: 500, example: 'Which orders are delayed right now?' },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Answer (success:true) or an explicit read-only refusal (success:false)',
            content: {
              'application/json': {
                schema: {
                  oneOf: [
                    { $ref: '#/components/schemas/CopilotResponse' },
                    { $ref: '#/components/schemas/CopilotRefusal' },
                  ],
                },
              },
            },
          },
          '400': { description: 'Message failed validation (VALIDATION_ERROR)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
          '403': { description: 'CUSTOMER role not permitted (FORBIDDEN)' },
          '429': { description: 'Copilot rate limit reached (RATE_LIMITED)' },
        },
      },
    },
    '/api/v1/copilot/capabilities': {
      get: {
        tags: ['Copilot'],
        summary: 'What the copilot can answer and what it refuses',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Intent vocabulary, tool registry and the refusal list',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/CopilotCapabilities' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
    },
    '/api/v1/sync': {
      post: {
        tags: ['Sync'],
        summary: 'Replay a queued offline mutation batch - Novelty 8',
        security: [{ bearerAuth: [] }],
        description:
          'Offline-first sync endpoint. Each queued operation carries a client-generated idempotency key; the key is a primary key in IdempotencyRecord, so a replay returns the STORED response of the first delivery instead of executing twice. Batch executes oldest queuedAt first. The batch itself returns 200 even when individual operations fail: partial failure is reported per operation (applied | duplicate | conflict | failed | pending). Conflict = the optional expectedStatus precondition saw newer server state (the newer state wins, nothing was written). Failed executions release their claim so retryable entries can re-run. Authorization is PER OPERATION (a batch may mix CUSTOMER-allowed and ADMIN-only operations) against the same role sets the REST routes declare.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/SyncBatchRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Per-operation outcomes with a summary',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/SyncBatchResult' } } },
          },
          '400': { description: 'Batch failed validation (VALIDATION_ERROR: empty/oversized batch, weak or duplicate keys, bad payload)' },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
    },
    '/api/v1/sync/capabilities': {
      get: {
        tags: ['Sync'],
        summary: 'Supported offline operations and batch limits',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Operation vocabulary plus configured batch/retention limits',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/SyncCapabilities' } } },
          },
          '401': { description: 'Authentication required (UNAUTHORIZED)' },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    parameters: {
      Id: { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
      Page: { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
      Limit: { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
      Search: { name: 'search', in: 'query', schema: { type: 'string' } },
      Category: { name: 'category', in: 'query', schema: { type: 'string' } },
      Available: { name: 'available', in: 'query', schema: { type: 'boolean', enum: [true, false] } },
      MenuSort: {
        name: 'sort',
        in: 'query',
        schema: { type: 'string', enum: ['id', 'name', 'price'], default: 'id' },
      },
      UserRole: { name: 'role', in: 'query', schema: { type: 'string', enum: ['ADMIN', 'STAFF', 'CUSTOMER'] } },
      UserSort: {
        name: 'sort',
        in: 'query',
        schema: { type: 'string', enum: ['id', 'username', 'role'], default: 'id' },
      },
      Order: { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'], default: 'asc' } },
      TableNumber: {
        name: 'tableNumber',
        in: 'path',
        required: true,
        schema: { type: 'integer', minimum: 1, maximum: 9999 },
      },
      TableStatus: {
        name: 'status',
        in: 'query',
        schema: { type: 'string', enum: ['AVAILABLE', 'OCCUPIED', 'RESERVED'] },
      },
      OrderId: {
        name: 'orderId',
        in: 'path',
        required: true,
        schema: { type: 'string', pattern: '^ORD[0-9]{1,10}$', example: 'ORD1001' },
        description: 'Case-insensitive input (Java getOrder uses equalsIgnoreCase); response ids are uppercase ORD####.',
      },
    },
    schemas: {
      KitchenLoad: {
        type: 'object',
        description:
          'Novelty 2 predictive kitchen load. current = live measurement; prediction = baseline-v1 model output (never mixed); explanations = deterministic evidence rules over the exact feature values used; no value is fabricated or hardcoded.',
        required: ['generatedAt', 'current', 'prediction', 'uncertainty', 'explanations', 'model', 'dataFreshness', 'notes'],
        properties: {
          generatedAt: { type: 'string', format: 'date-time' },
          current: {
            type: 'object',
            properties: {
              pendingItems: { type: 'integer', description: 'Σ quantity across PENDING orders' },
              preparingItems: { type: 'integer', description: 'Σ quantity across PREPARING orders' },
              activeOrders: { type: 'integer' },
              workloadItems: { type: 'integer', description: 'pendingItems + preparingItems — the kitchen workload W(t)' },
              capacityItems: { type: 'integer', description: 'Configured concurrent-item capacity (KITCHEN_LOAD_CAPACITY)' },
              loadPercent: { type: 'integer', description: 'round(100 · workload / capacity)' },
              pressure: { type: 'string', enum: ['LOW', 'ELEVATED', 'HIGH'], description: '<60 LOW, <85 ELEVATED, else HIGH' },
            },
          },
          prediction: {
            type: 'array',
            items: { $ref: '#/components/schemas/KitchenLoadHorizon' },
          },
          uncertainty: {
            type: 'object',
            description: 'Dispersion-derived uncertainty at the furthest horizon — never a made-up confidence %',
            properties: {
              level: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'UNAVAILABLE'] },
              method: { type: 'string' },
              horizonMinutes: { type: 'integer' },
            },
          },
          explanations: {
            type: 'array',
            items: { $ref: '#/components/schemas/KitchenExplanation' },
          },
          model: {
            type: 'object',
            properties: {
              version: { type: 'string', example: 'baseline-v1' },
              source: { type: 'string', example: 'baseline-v1' },
              mlStatus: { type: 'string', enum: ['NOT_ACTIVATED', 'ELIGIBLE_NO_TRAINER'] },
            },
          },
          dataFreshness: {
            type: 'object',
            properties: {
              lastEventAt: { type: ['string', 'null'], format: 'date-time' },
              ageSeconds: { type: ['integer', 'null'] },
            },
          },
          notes: {
            type: 'array',
            items: { type: 'string' },
            description: 'Stated degradations/assumptions affecting this response (e.g. arrival history unavailable)',
          },
        },
      },
      KitchenLoadHorizon: {
        type: 'object',
        required: ['horizonMinutes', 'predictedWorkloadItems', 'predictedLoadPercent'],
        properties: {
          horizonMinutes: { type: 'integer', minimum: 1 },
          carriedItems: { type: 'number', description: 'Current workload still queued at the horizon' },
          drainedItems: { type: 'number', description: 'Current workload the assumed throughput completes by the horizon' },
          expectedNewItems: { type: 'number', description: 'New item workload from observed arrival demand' },
          predictedWorkloadItems: { type: 'number' },
          predictedLoadPercent: { type: 'integer' },
          rangeLoadPercent: {
            type: ['array', 'null'],
            items: { type: 'integer' },
            minItems: 2,
            maxItems: 2,
            description: '[low, high] load-percent range from arrival dispersion; null when not computable',
          },
        },
      },
      KitchenExplanation: {
        type: 'object',
        required: ['feature', 'label', 'evidence', 'effect'],
        properties: {
          feature: { type: 'string', description: 'Stable rule id (current_queue, observed_arrivals, …)' },
          label: { type: 'string' },
          evidence: { type: 'string', description: 'The actual numbers behind the statement' },
          effect: { type: 'string', description: 'Association language only — no causal claims' },
        },
      },
      KitchenModel: {
        type: 'object',
        description: 'ADMIN-only model diagnostics: version, active model, ML readiness gate evidence.',
        required: ['modelVersion', 'activeModel', 'predictionSource', 'mlStatus', 'readiness', 'config'],
        properties: {
          modelVersion: { type: 'string', example: 'baseline-v1' },
          activeModel: { type: 'string', enum: ['BASELINE'] },
          predictionSource: { type: 'string' },
          mlStatus: { type: 'string', enum: ['NOT_ACTIVATED', 'ELIGIBLE_NO_TRAINER'] },
          readiness: {
            type: 'object',
            properties: {
              eligible: { type: 'boolean' },
              status: { type: 'string', enum: ['NOT_ACTIVATED', 'ELIGIBLE_NO_TRAINER'] },
              reasons: { type: 'array', items: { type: 'string' } },
              thresholds: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    required: { type: 'string' },
                    observed: { type: 'string' },
                    passed: { type: 'boolean' },
                  },
                },
              },
            },
          },
          config: {
            type: 'object',
            properties: {
              capacityItems: { type: 'integer' },
              serviceTimeMin: { type: 'number' },
              arrivalWindowMin: { type: 'integer' },
              arrivalBuckets: { type: 'integer' },
              avgItemsPerOrderFallback: { type: 'number' },
              horizonsMinutes: { type: 'array', items: { type: 'integer' } },
            },
          },
        },
      },
      OrderFlowSummary: {
        type: 'object',
        description: 'Novelty 3 order flow intelligence — live board + historical baseline.',
        properties: {
          generatedAt: { type: 'string', format: 'date-time' },
          counts: {
            type: 'object',
            properties: {
              active: { type: 'integer' },
              delayed: { type: 'integer' },
              elevated: { type: 'integer' },
              byStage: {
                type: 'object',
                properties: {
                  queue: { type: 'integer' },
                  preparation: { type: 'integer' },
                  serving: { type: 'integer' },
                  settlement: { type: 'integer' },
                },
              },
            },
          },
          activeOrders: { type: 'array', items: { $ref: '#/components/schemas/OrderFlowDetail' } },
          historical: {
            type: 'object',
            description: 'Percentile baseline only where the recorded corpus passes the documented gate — never fabricated.',
            properties: {
              available: { type: 'boolean' },
              gate: {
                type: 'object',
                properties: {
                  minSamples: { type: 'integer' },
                  minMedianSeconds: { type: 'number' },
                  reasons: { type: 'array', items: { type: 'string' } },
                },
              },
              quality: {
                type: 'object',
                properties: {
                  ordersWithEvents: { type: 'integer' },
                  ordersTerminal: { type: 'integer' },
                  chainsFull: { type: 'integer' },
                  invalidSequenceOrders: { type: 'integer' },
                  duplicateTransitionOrders: { type: 'integer' },
                },
              },
              stages: { type: 'object', description: 'Per-stage {samples, medianSeconds, p75Seconds, p90Seconds, eligible}' },
              distribution: {
                type: ['array', 'null'],
                description: 'Dominant-stage share over terminal orders with a valid duration (denominator documented in docs/novelty-3); null below the sample gate',
                items: {
                  type: 'object',
                  properties: {
                    stage: { type: 'string' },
                    count: { type: 'integer' },
                    share: { type: 'number' },
                  },
                },
              },
            },
          },
          config: {
            type: 'object',
            properties: { thresholds: { type: 'object', description: 'Per-stage elevated/delayed seconds (documented operational assumptions)' } },
          },
        },
      },
      OrderFlowDetail: {
        type: 'object',
        properties: {
          orderId: { type: 'string' },
          tableNumber: { type: 'integer' },
          status: { type: 'string', enum: ['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'] },
          isTerminal: { type: 'boolean' },
          generatedAt: { type: 'string', format: 'date-time', description: 'Anchor instant for client-side live timers' },
          timeline: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                node: { type: 'string', enum: ['CREATED', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'PAID', 'CANCELLED'] },
                at: { type: ['string', 'null'], format: 'date-time', description: 'Real recorded event instant; null when the event never happened' },
              },
            },
          },
          stages: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                stage: { type: 'string', enum: ['queue', 'preparation', 'serving', 'settlement'] },
                startedAt: { type: ['string', 'null'], format: 'date-time' },
                endedAt: { type: ['string', 'null'], format: 'date-time' },
                durationSeconds: { type: ['integer', 'null'] },
                runningSeconds: { type: ['integer', 'null'], description: 'Live timer for the current stage: now − real stage-start event' },
                status: { type: 'string', enum: ['NORMAL', 'ELEVATED', 'DELAYED', 'NOT_AVAILABLE'] },
                basis: { type: ['string', 'null'], enum: ['PERCENTILE', 'THRESHOLD', null] },
                isCurrent: { type: 'boolean' },
              },
            },
          },
          totalDurationSeconds: { type: ['integer', 'null'] },
          primaryBottleneck: {
            type: ['object', 'null'],
            properties: {
              stage: { type: 'string' },
              seconds: { type: 'number' },
              status: { type: 'string', enum: ['NORMAL', 'ELEVATED', 'DELAYED'] },
              basis: { type: 'string', enum: ['PERCENTILE', 'THRESHOLD', 'LARGEST_RECORDED'] },
            },
          },
          explanations: {
            type: 'array',
            items: {
              type: 'object',
              properties: { feature: { type: 'string' }, text: { type: 'string' } },
            },
          },
          dataQualityFlags: { type: 'array', items: { type: 'string' } },
        },
      },
      SafeUser: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          username: { type: 'string' },
          role: { type: 'string', enum: ['ADMIN', 'STAFF', 'CUSTOMER'] },
        },
      },
      UserEnvelope: {
        type: 'object',
        properties: {
          success: { type: 'boolean' },
          data: { $ref: '#/components/schemas/SafeUser' },
        },
      },
      UserPage: {
        type: 'object',
        properties: {
          success: { type: 'boolean' },
          data: {
            type: 'object',
            properties: {
              items: { type: 'array', items: { $ref: '#/components/schemas/SafeUser' } },
              page: { type: 'integer' },
              limit: { type: 'integer' },
              total: { type: 'integer' },
            },
          },
        },
      },
      Notification: {
        type: 'object',
        description:
          'In-app notification row — NODE_NATIVE_ENHANCEMENT (doc 29 "notification storage"; Java and legacy Express have no notification entity). IN_APP is the only channel: no email/SMS/push, no preferences, no priority field, no delivery-status machine (the row IS the delivery).',
        properties: {
          id: { type: 'integer' },
          eventId: {
            type: 'string',
            format: 'uuid',
            description: 'Domain event that produced this row — unique with userId (idempotent delivery)',
          },
          type: {
            type: 'string',
            enum: ['ORDER_CREATED', 'ORDER_STATUS_CHANGED', 'PAYMENT_SUCCESS'],
            description: 'Template kind rendered from the domain event type',
          },
          title: { type: 'string', example: 'New order ORD1001' },
          message: { type: 'string', example: 'Table 3 - 2 item(s)' },
          data: {
            type: ['object', 'null'],
            additionalProperties: true,
            description: 'Structured extras for the UI — server-generated ids/numbers/enums only (no PII, no free-form user text)',
          },
          readAt: { type: ['string', 'null'], format: 'date-time', description: 'null = unread' },
          createdAt: {
            type: 'string',
            format: 'date-time',
            description: 'ISO-8601 UTC — Notification is the only timestamped table in the schema',
          },
        },
      },
      NotificationPage: {
        type: 'object',
        properties: {
          success: { type: 'boolean' },
          data: {
            type: 'object',
            properties: {
              items: { type: 'array', items: { $ref: '#/components/schemas/Notification' } },
              page: { type: 'integer' },
              limit: { type: 'integer' },
              total: { type: 'integer' },
            },
          },
        },
      },
      NotificationEnvelope: {
        type: 'object',
        properties: {
          success: { type: 'boolean' },
          data: { $ref: '#/components/schemas/Notification' },
        },
      },
      NotificationDeletedEnvelope: {
        type: 'object',
        properties: { success: { type: 'boolean' }, data: { type: 'object', properties: { id: { type: 'integer' } } } },
      },
      NotificationUpdatedEnvelope: {
        type: 'object',
        properties: {
          success: { type: 'boolean' },
          data: { type: 'object', properties: { updated: { type: 'integer' } } },
        },
      },
      UnreadCountEnvelope: {
        type: 'object',
        properties: {
          success: { type: 'boolean' },
          data: { type: 'object', properties: { count: { type: 'integer' } } },
        },
      },
      MenuItem: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          category: { type: 'string' },
          price: { type: 'number', description: 'Always a JSON number (Prisma Decimal converted)' },
          available: { type: 'boolean' },
        },
      },
      RestaurantTable: {
        type: 'object',
        description: 'Exactly the Java RestaurantTable fields — nothing else exists',
        properties: {
          tableNumber: { type: 'integer' },
          capacity: { type: 'integer' },
          status: { type: 'string', enum: ['AVAILABLE', 'OCCUPIED', 'RESERVED'] },
        },
      },
      Order: {
        type: 'object',
        description:
          'Legacy raw order shape. total = Σ item subtotals (no GST — billing adds 5% in Phase 8). No customer link, no timestamps (Java has neither).',
        properties: {
          orderId: { type: 'string', example: 'ORD1001' },
          tableNumber: { type: 'integer' },
          status: { $ref: '#/components/schemas/OrderStatus' },
          total: { type: 'number', description: 'Server-computed Σ item subtotals (exact cents math)' },
          items: { type: 'array', items: { $ref: '#/components/schemas/OrderItem' } },
        },
      },
      OrderStatus: {
        type: 'string',
        enum: ['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'],
        description: 'Exactly the Java OrderStatus enum',
      },
      OrderItem: {
        type: 'object',
        properties: {
          foodItem: { $ref: '#/components/schemas/OrderFoodItem' },
          quantity: { type: 'integer', minimum: 1 },
          subtotal: { type: 'number', description: 'price × quantity captured at order creation' },
        },
      },
      OrderFoodItem: {
        type: 'object',
        description:
          'Order-time menu snapshot. price never changes when the menu changes later; available is always true (Java only orders available items); id is null only if the menu row was deleted afterwards (FK SetNull).',
        properties: {
          id: { type: ['integer', 'null'] },
          name: { type: 'string' },
          category: { type: 'string' },
          price: { type: 'number' },
          available: { type: 'boolean' },
        },
      },
      CreateOrderRequest: {
        type: 'object',
        required: ['tableNumber', 'items'],
        description: 'Client sends ONLY foodId + quantity — prices/totals/status are server-authoritative and stripped.',
        properties: {
          tableNumber: { type: 'integer', minimum: 1, maximum: 9999 },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['foodId', 'quantity'],
              properties: {
                foodId: { type: 'integer', minimum: 1 },
                quantity: { type: 'integer', minimum: 1, maximum: 999 },
              },
            },
          },
        },
      },
      SetOrderStatusRequest: {
        type: 'object',
        required: ['status'],
        properties: { status: { $ref: '#/components/schemas/OrderStatus' } },
      },
      Bill: {
        type: 'object',
        description:
          'Computed bill (never persisted). subtotal uses order-time price snapshots; gst is exclusive 5% with half-up paisa rounding; discount is always 0 (Java constant); finalTotal = subtotal + gst − discount = the amount Phase 9 charges.',
        properties: {
          orderId: { type: 'string', example: 'ORD1001' },
          items: { type: 'array', items: { $ref: '#/components/schemas/OrderItem' } },
          subtotal: { type: 'number', description: 'Σ item subtotals (order-time prices, GST NOT included)' },
          gst: { type: 'number', description: 'subtotal × 0.05 (exclusive), half-up to 2 decimals' },
          discount: { type: 'number', description: 'Always 0 — no discount mechanism exists in Java', enum: [0] },
          finalTotal: { type: 'number', description: 'subtotal + gst − discount' },
          status: { $ref: '#/components/schemas/OrderStatus' },
        },
      },
      PaymentMethod: {
        type: 'string',
        description: 'Exact Java PaymentMethod enum (Main.java:733-737) — no other methods exist',
        enum: ['CASH', 'UPI', 'CARD'],
      },
      PayPaymentRequest: {
        type: 'object',
        required: ['method'],
        additionalProperties: false,
        description:
          'The ONLY payment payload Java/legacy accept (frontend payments.ts sends {method}). amount/transactionId/status are stripped if sent — server authority.',
        properties: { method: { $ref: '#/components/schemas/PaymentMethod' } },
      },
      Payment: {
        type: 'object',
        description:
          'Persisted legacy payment record {transactionId, orderId, amount, method} — Java has no payment status/currency/timestamps fields (Payment class Main.java:715-731). "PAID" is derived from the order status (BillingService:420).',
        required: ['transactionId', 'orderId', 'amount', 'method'],
        properties: {
          transactionId: { type: 'string', description: 'Server-generated TXN id (sequence, TXN10001+)', example: 'TXN10001' },
          orderId: { type: 'string', example: 'ORD1001' },
          amount: { type: 'number', description: 'Bill finalTotal (server-computed; equals legacy total × 1.05)' },
          method: { $ref: '#/components/schemas/PaymentMethod' },
        },
      },
      PayResponse: {
        type: 'object',
        description: 'Legacy pay response (routes.ts:155) — frontend PayResponse type',
        required: ['success', 'payment', 'order'],
        properties: {
          success: { type: 'boolean', enum: [true] },
          payment: { $ref: '#/components/schemas/Payment' },
          order: { $ref: '#/components/schemas/Order' },
        },
      },
      DashboardStats: {
        type: 'object',
        description:
          'Exact legacy dashboard contract (routes.ts:170-174) and frontend DashboardStats type (types.ts:83). No timestamps/fields — time-series and date filtering do not exist (orders have no createdAt, docs 18/19).',
        required: ['totalRevenue', 'totalOrders', 'activeOrdersCount', 'availableTablesCount', 'totalTables'],
        properties: {
          totalRevenue: { type: 'number', description: 'Σ bill finalTotal over COMPLETED orders (legacy: total × 1.05)' },
          totalOrders: { type: 'integer', description: 'ALL orders incl. cancelled' },
          activeOrdersCount: { type: 'integer', description: 'status ∉ {COMPLETED, CANCELLED}' },
          availableTablesCount: { type: 'integer' },
          totalTables: { type: 'integer' },
        },
      },
      TopSellingItem: {
        type: 'object',
        description: 'One top-selling row (Java printed these from a name-keyed quantity map)',
        required: ['name', 'quantitySold'],
        properties: {
          name: { type: 'string', description: 'Food name snapshot from the order item', example: 'Paneer Butter Masala' },
          quantitySold: { type: 'integer', description: 'Σ quantity across COMPLETED orders only', example: 7 },
        },
      },
      SalesReport: {
        type: 'object',
        description:
          'JSON mirror of Java ReportService.generateReport (Main.java:778-842) — counts + revenue + top 3 items from COMPLETED orders only; the console printed "No items sold yet." for an empty list (here: empty array).',
        required: ['totalOrders', 'completedOrders', 'cancelledOrders', 'pendingOrders', 'totalRevenue', 'topSellingItems'],
        properties: {
          totalOrders: { type: 'integer', description: 'All orders (incl. cancelled)' },
          completedOrders: { type: 'integer' },
          cancelledOrders: { type: 'integer' },
          pendingOrders: { type: 'integer', description: 'status ∉ {COMPLETED, CANCELLED} — Java’s else-branch' },
          totalRevenue: { type: 'number', description: 'Σ bill finalTotal over COMPLETED orders' },
          topSellingItems: {
            type: 'array',
            maxItems: 3,
            description: 'Top 3 by quantitySold desc, ties broken alphabetically',
            items: { $ref: '#/components/schemas/TopSellingItem' },
          },
        },
      },
    },

    // --- Novelty 9: Queue Pressure Index -------------------------------------
    PressureState: {
      type: 'string',
      description:
        'Closed vocabulary. NO_DATA = source unreadable. INSUFFICIENT_DATA = readable but below the documented baseline gate — deliberately distinct from NORMAL so a thin dataset can never render as "fine".',
      enum: ['NO_DATA', 'INSUFFICIENT_DATA', 'NORMAL', 'ELEVATED', 'HIGH', 'CRITICAL'],
    },
    PressureModelStatus: {
      type: 'string',
      enum: [
        'BASELINE_ACTIVE',
        'ML_ACTIVE',
        'INSUFFICIENT_DATA',
        'MODEL_UNAVAILABLE',
        'NOT_SUPPORTED',
        'DETERMINISTIC',
      ],
    },
    PressureFreshness: {
      type: 'object',
      required: ['generatedAt', 'observedAt', 'freshness', 'source', 'ageSeconds'],
      properties: {
        generatedAt: { type: 'string', format: 'date-time' },
        observedAt: { type: ['string', 'null'], format: 'date-time' },
        freshness: { type: 'string', enum: ['LIVE', 'RECENT', 'STALE', 'OFFLINE', 'ERROR'] },
        source: { type: 'string' },
        ageSeconds: { type: ['integer', 'null'] },
      },
    },
    PressureBaseline: {
      type: 'object',
      description: 'The documented reference a component was measured against, and why.',
      required: ['type', 'value', 'basis'],
      properties: {
        type: {
          type: 'string',
          enum: [
            'CAPACITY_RATIO',
            'HISTORICAL_PERCENTILE',
            'ALLOCATION_FEASIBILITY',
            'DOCUMENTED_THRESHOLD',
            'NOT_AVAILABLE',
          ],
        },
        value: { type: 'number' },
        basis: { type: 'string', description: 'Provenance of this baseline, in plain words' },
        samples: {
          type: ['object', 'null'],
          properties: {
            observed: { type: 'integer' },
            required: { type: 'integer' },
          },
        },
      },
    },
    PressureEvidenceLine: {
      type: 'object',
      required: ['label', 'observed', 'comparison'],
      properties: {
        label: { type: 'string' },
        observed: { type: 'string' },
        comparison: { type: 'string' },
      },
    },
    PressureComponent: {
      type: 'object',
      required: [
        'signal',
        'label',
        'state',
        'observedValue',
        'observedUnit',
        'baseline',
        'deviationPercent',
        'comparison',
        'evidence',
        'freshness',
        'modelStatus',
        'limitations',
      ],
      properties: {
        signal: { type: 'string', enum: ['kitchen', 'orderFlow', 'tables', 'demand'] },
        label: { type: 'string' },
        state: { $ref: '#/components/schemas/PressureState' },
        observedValue: { type: 'number', description: 'The measured quantity — never a 0-100 score' },
        observedUnit: { type: 'string' },
        baseline: { $ref: '#/components/schemas/PressureBaseline' },
        deviationPercent: { type: ['number', 'null'], description: 'Ratio against the baseline, or null when no baseline exists' },
        comparison: { type: 'string' },
        evidence: { type: 'array', items: { $ref: '#/components/schemas/PressureEvidenceLine' } },
        freshness: { $ref: '#/components/schemas/PressureFreshness' },
        modelStatus: { $ref: '#/components/schemas/PressureModelStatus' },
        limitations: { type: 'array', items: { type: 'string' } },
      },
    },
    NotSupportedComponent: {
      type: 'object',
      description: 'A signal whose data model does not exist. Declared, never estimated.',
      required: ['signal', 'label', 'state', 'missingEntities', 'reason'],
      properties: {
        signal: { type: 'string', enum: ['reservations', 'inventory', 'waste'] },
        label: { type: 'string' },
        state: { type: 'string', enum: ['NOT_SUPPORTED'] },
        missingEntities: { type: 'array', items: { type: 'string' } },
        reason: { type: 'string' },
      },
    },
    PressureIndex: {
      type: 'object',
      required: ['generatedAt', 'overall', 'components', 'methodology'],
      properties: {
        generatedAt: { type: 'string', format: 'date-time' },
        overall: {
          type: 'object',
          required: ['state', 'primarySignals', 'evidenceCount', 'contributingSignals', 'summary', 'detail', 'freshness', 'limitations'],
          properties: {
            state: { $ref: '#/components/schemas/PressureState' },
            primarySignals: { type: 'array', items: { type: 'string' } },
            evidenceCount: { type: 'integer' },
            contributingSignals: { type: 'array', items: { type: 'string' } },
            summary: { type: 'string' },
            detail: { type: 'array', items: { type: 'string' } },
            freshness: { $ref: '#/components/schemas/PressureFreshness' },
            limitations: { type: 'array', items: { type: 'string' } },
          },
        },
        components: {
          type: 'object',
          required: ['kitchen', 'orderFlow', 'tables', 'demand', 'reservations', 'inventory', 'waste'],
          properties: {
            kitchen: { $ref: '#/components/schemas/PressureComponent' },
            orderFlow: { $ref: '#/components/schemas/PressureComponent' },
            tables: { $ref: '#/components/schemas/PressureComponent' },
            demand: { $ref: '#/components/schemas/PressureComponent' },
            reservations: { $ref: '#/components/schemas/NotSupportedComponent' },
            inventory: { $ref: '#/components/schemas/NotSupportedComponent' },
            waste: { $ref: '#/components/schemas/NotSupportedComponent' },
          },
        },
        methodology: {
          type: 'object',
          description: 'Explicitly null weights and null composite score — the absence is part of the contract.',
          required: ['version', 'aggregation', 'correlatedGroups', 'weights', 'compositeScore'],
          properties: {
            version: { type: 'string' },
            aggregation: { type: 'string', enum: ['RULE_BASED_DECORRELATED'] },
            correlatedGroups: {
              type: 'array',
              description: 'Signals measured from the same underlying orders; they count as ONE independent source.',
              items: { type: 'array', items: { type: 'string' } },
            },
            weights: { type: 'object', nullable: true },
            compositeScore: { type: 'object', nullable: true },
          },
        },
      },
    },

    // --- Novelty 10: Restaurant Command Center -------------------------------
    SectionEnvelope: {
      type: 'object',
      description:
        'Every Command Center section is wrapped in this envelope, which is why one failing subsystem degrades a single card instead of blanking the dashboard.',
      required: ['status', 'data'],
      properties: {
        status: { type: 'string', enum: ['AVAILABLE', 'DEGRADED', 'UNAVAILABLE', 'NOT_SUPPORTED'] },
        reason: { type: 'string' },
        data: { type: ['object', 'array', 'null'] },
      },
    },
    SectionFreshness: {
      type: 'object',
      required: ['observedAt', 'generatedAt', 'freshness', 'ageSeconds', 'source'],
      properties: {
        observedAt: { type: ['string', 'null'], format: 'date-time' },
        generatedAt: { type: 'string', format: 'date-time' },
        freshness: { type: 'string', enum: ['LIVE', 'RECENT', 'STALE', 'OFFLINE', 'ERROR'] },
        ageSeconds: { type: ['integer', 'null'] },
        source: { type: 'string' },
      },
    },
    AttentionItem: {
      type: 'object',
      description:
        'A derived situation, grouped by condition. Severity comes from the owning domain state (DELAYED, backlog size, feasibility), never from an invented 0-100 score.',
      required: ['id', 'type', 'label', 'state', 'lifecycle', 'severity', 'severityBasis', 'entities', 'entityCount', 'source', 'observedAt', 'freshness', 'description', 'evidence', 'drillDown'],
      properties: {
        id: { type: 'string', description: 'Deterministic: `${type}:${entityKey}` — stable across requests, so recomputation cannot duplicate cards' },
        type: { type: 'string', enum: ['kitchenBacklog', 'orderDelay', 'tableCapacity', 'paymentPending', 'realtimeDegraded'] },
        label: { type: 'string' },
        state: { type: 'string', enum: ['ACTIVE'], description: 'Only ACTIVE is derivable without a persistence layer' },
        lifecycle: {
          type: 'object',
          required: ['supported', 'acknowledgement', 'acknowledgementReason'],
          properties: {
            supported: { type: 'array', items: { type: 'string' } },
            acknowledgement: { type: 'string', enum: ['NOT_PERSISTED'] },
            acknowledgementReason: { type: 'string' },
          },
        },
        severity: { type: 'string', enum: ['INFO', 'ATTENTION', 'URGENT'] },
        severityBasis: { type: 'string', description: 'The observed fact the severity is derived from' },
        entityKey: { type: 'string' },
        entities: { type: 'array', items: { type: 'string' }, description: 'Bounded sample of affected entities' },
        entityCount: { type: 'integer' },
        source: { type: 'string' },
        observedAt: { type: 'string', format: 'date-time' },
        freshness: { type: 'string', enum: ['LIVE', 'RECENT', 'STALE'] },
        description: { type: 'string' },
        evidence: { type: 'array', items: { $ref: '#/components/schemas/PressureEvidenceLine' } },
        drillDown: {
          type: 'object',
          description: 'Read-only navigation target. Never a mutating action.',
          required: ['label', 'href'],
          properties: { label: { type: 'string' }, href: { type: 'string' } },
        },
      },
    },
    PredictionsSection: {
      type: 'object',
      description: 'Isolated from every observed section; `label` is the literal PREDICTED.',
      required: ['label', 'kitchenLoad', 'pressureForecast', 'demandForecast'],
      properties: {
        label: { type: 'string', enum: ['PREDICTED'] },
        kitchenLoad: {
          type: ['object', 'null'],
          description: 'Read from Novelty 2; the Command Center fits no model of its own.',
          properties: {
            modelVersion: { type: 'string' },
            mlStatus: { type: 'string' },
            horizons: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  horizonMinutes: { type: 'integer' },
                  predictedWorkloadItems: { type: 'number' },
                  predictedLoadPercent: { type: 'integer' },
                },
              },
            },
            uncertainty: {
              type: 'object',
              properties: {
                level: { type: 'string' },
                method: { type: 'string' },
                horizonMinutes: { type: 'integer' },
              },
            },
          },
        },
        pressureForecast: {
          type: 'object',
          properties: { status: { type: 'string', enum: ['NOT_SUPPORTED'] }, reason: { type: 'string' } },
        },
        demandForecast: {
          type: 'object',
          properties: { status: { type: 'string' }, reason: { type: 'string' } },
        },
      },
    },
    CommandCenterSnapshot: {
      type: 'object',
      required: ['generatedAt', 'version', 'operationalState', 'freshness', 'connection', 'identity', 'sections', 'degradedSections', 'limitations'],
      properties: {
        generatedAt: { type: 'string', format: 'date-time' },
        version: { type: 'string' },
        operationalState: { type: 'string', enum: ['LIVE', 'DEGRADED', 'STALE', 'OFFLINE'] },
        freshness: { $ref: '#/components/schemas/SectionFreshness' },
        connection: {
          type: 'object',
          properties: {
            state: { type: 'string', enum: ['CONNECTED', 'DEGRADED', 'OFFLINE'] },
            lastEventAt: { type: ['string', 'null'], format: 'date-time' },
            eventsLastHour: { type: 'integer' },
            source: { type: 'string' },
          },
        },
        identity: {
          type: 'object',
          description: 'This schema has no branch or tenant column on any entity, so the scope is stated rather than implied.',
          properties: {
            scope: { type: 'string', enum: ['SINGLE_RESTAURANT'] },
            scopeNote: { type: 'string' },
          },
        },
        sections: {
          type: 'object',
          required: ['pressure', 'floor', 'kitchen', 'orders', 'demand', 'supply', 'attention', 'predictions', 'recentChanges'],
          properties: {
            pressure: {
              allOf: [{ $ref: '#/components/schemas/SectionEnvelope' }],
              description: 'Novelty 9 Queue Pressure Index',
            },
            floor: {
              allOf: [{ $ref: '#/components/schemas/SectionEnvelope' }],
              description: 'Novelty 1 floor state with the active-order override applied',
            },
            kitchen: {
              allOf: [{ $ref: '#/components/schemas/SectionEnvelope' }],
              description: 'Novelty 2/3 kitchen component',
            },
            orders: { $ref: '#/components/schemas/SectionEnvelope' },
            demand: { $ref: '#/components/schemas/SectionEnvelope' },
            supply: {
              allOf: [{ $ref: '#/components/schemas/SectionEnvelope' }],
              description: 'Novelty 6 capability declarations — NOT_SUPPORTED in this data model',
            },
            attention: { $ref: '#/components/schemas/SectionEnvelope' },
            predictions: { $ref: '#/components/schemas/SectionEnvelope' },
            recentChanges: { $ref: '#/components/schemas/SectionEnvelope' },
          },
        },
        degradedSections: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              section: { type: 'string' },
              status: { type: 'string' },
              reason: { type: 'string' },
            },
          },
        },
        limitations: { type: 'array', items: { type: 'string' } },
      },
    },
    CopilotResponse: {
      type: 'object',
      required: ['success', 'intent', 'intentMatchedBy', 'response', 'toolsUsed', 'data', 'evidence', 'degraded', 'unavailableTools', 'suggestions', 'generatedAt'],
      properties: {
        success: { type: 'boolean', enum: [true] },
        intent: {
          type: 'string',
          enum: ['TABLE_STATUS', 'ORDER_STATUS', 'ORDER_FLOW', 'QUEUE_PRESSURE', 'KITCHEN_LOAD', 'MENU_DEMAND', 'INVENTORY', 'TABLE_ALLOCATION', 'DIGITAL_TWIN', 'GENERAL_OPERATION'],
          description: 'Detected intent — every value maps to exactly one tool over an existing service.',
        },
        intentMatchedBy: { type: 'string', description: 'The phrase that triggered the intent, so a wrong guess is debuggable.' },
        response: { type: 'string', description: 'The answer, assembled strictly from evidence[] — it contains no number that is not in the facts.' },
        toolsUsed: { type: 'array', items: { type: 'string' } },
        data: { type: 'object', description: 'Structured facts per tool, keyed by tool name.' },
        evidence: { type: 'array', items: { type: 'string' }, description: 'Per-sentence traceability.' },
        degraded: { type: 'boolean', description: 'True when at least one data source could not be read.' },
        unavailableTools: { type: 'array', items: { type: 'string' } },
        suggestions: { type: 'array', items: { type: 'string' } },
        generatedAt: { type: 'string', format: 'date-time' },
      },
    },
    CopilotRefusal: {
      type: 'object',
      required: ['success', 'refusedAction', 'response', 'suggestions'],
      description: 'Returned with HTTP 200: refusing a mutating chat request IS the answer to the question asked, not an error.',
      properties: {
        success: { type: 'boolean', enum: [false] },
        refusedAction: { type: 'string', example: 'delete records' },
        response: { type: 'string', description: 'Why the copilot will not do it and which authorized path performs it.' },
        suggestions: { type: 'array', items: { type: 'string' } },
      },
    },
    CopilotCapabilities: {
      type: 'object',
      required: ['intents', 'tools', 'readOnly', 'refusals'],
      properties: {
        intents: { type: 'array', items: { type: 'string' } },
        tools: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              intent: { type: 'string' },
              description: { type: 'string' },
            },
          },
        },
        readOnly: { type: 'boolean', enum: [true] },
        refusals: { type: 'array', items: { type: 'string' } },
      },
    },
    SyncBatchRequest: {
      type: 'object',
      required: ['operations'],
      properties: {
        operations: {
          type: 'array',
          minItems: 1,
          maxItems: 25,
          items: {
            type: 'object',
            required: ['key', 'operation'],
            properties: {
              key: { type: 'string', minLength: 8, maxLength: 128, pattern: '^[A-Za-z0-9:_-]+$', example: 'offline-8f14e45f-ea8f-4b1c' },
              operation: { type: 'string', enum: ['order.create', 'order.setStatus', 'table.setStatus', 'notification.markRead', 'notification.markAllRead'] },
              payload: { type: 'object', description: 'Validated with the SAME Zod schema as the matching REST endpoint.' },
              queuedAt: { type: 'string', format: 'date-time', description: 'Batch executes oldest queuedAt first (client queue is FIFO).' },
            },
          },
        },
      },
    },
    SyncOperationResult: {
      type: 'object',
      required: ['key', 'operation', 'status'],
      properties: {
        key: { type: 'string' },
        operation: { type: 'string' },
        status: {
          type: 'string',
          enum: ['applied', 'duplicate', 'conflict', 'failed', 'pending'],
          description: 'duplicate = stored response replayed; conflict = expectedStatus saw newer state (nothing written); pending = first delivery still executing.',
        },
        response: { description: 'The executed response (applied) or the stored response of the first delivery (duplicate).' },
        errorCode: { type: 'string' },
        message: { type: 'string' },
        retryable: { type: 'boolean', description: 'True when the client should keep the entry queued and retry later.' },
      },
    },
    SyncBatchResult: {
      type: 'object',
      required: ['summary', 'results', 'syncedAt'],
      properties: {
        summary: {
          type: 'object',
          required: ['total', 'applied', 'duplicates', 'conflicts', 'failed', 'pending'],
          properties: {
            total: { type: 'integer' },
            applied: { type: 'integer' },
            duplicates: { type: 'integer' },
            conflicts: { type: 'integer' },
            failed: { type: 'integer' },
            pending: { type: 'integer' },
          },
        },
        results: { type: 'array', items: { $ref: '#/components/schemas/SyncOperationResult' } },
        syncedAt: { type: 'string', format: 'date-time' },
      },
    },
    SyncCapabilities: {
      type: 'object',
      required: ['operations', 'maxOperationsPerRequest', 'idempotencyRetentionHours'],
      properties: {
        operations: { type: 'array', items: { type: 'string' } },
        maxOperationsPerRequest: { type: 'integer' },
        idempotencyRetentionHours: { type: 'integer' },
      },
    },
  },
};
