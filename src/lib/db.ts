import fs from "node:fs";
import path from "node:path";
import type SqliteConstructor from "better-sqlite3";
import pg from "pg";

export type WebhookStatus = "not_configured" | "sent" | "failed";

export type StoredOrder = {
  requestId: string;
  idempotencyKey: string;
  createdAt: string;
  orderKind: string;
  webhookStatus: WebhookStatus;
  webhookError: string | null;
  payload: Record<string, unknown>;
};

type SqliteDb = InstanceType<typeof SqliteConstructor>;

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
const published = (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";

const cache = globalThis as unknown as {
  sqliteDb?: SqliteDb;
  pgPool?: pg.Pool;
};

function sqlitePath(): string {
  return process.env.SQLITE_PATH?.trim() || path.join(process.cwd(), "data", "orders.sqlite");
}

async function getSqlite(): Promise<SqliteDb> {
  if (cache.sqliteDb) return cache.sqliteDb;
  const { default: Database } = (await import("better-sqlite3")) as {
    default: typeof SqliteConstructor;
  };
  const file = sqlitePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_counters (
      name TEXT PRIMARY KEY,
      value INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO order_counters (name, value) VALUES ('request', 1000);
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      order_kind TEXT NOT NULL,
      webhook_status TEXT NOT NULL,
      webhook_error TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at DESC);
  `);
  cache.sqliteDb = db;
  return db;
}

function getPool(): pg.Pool {
  cache.pgPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
  return cache.pgPool;
}

function usingPostgres(): boolean {
  if (databaseUrl !== "") return true;
  const building =
    process.env.npm_lifecycle_event === "build" ||
    process.env.NEXT_PHASE === "phase-production-build";
  if (published && !building) {
    throw new Error(
      "DATABASE_URL is not set: declare the database in cursor-app.json and publish again",
    );
  }
  return false;
}

function rowToOrder(row: {
  request_id: string;
  idempotency_key: string;
  created_at: string | Date;
  order_kind: string;
  webhook_status: string;
  webhook_error: string | null;
  payload_json: string | Record<string, unknown>;
}): StoredOrder {
  const payload =
    typeof row.payload_json === "string"
      ? (JSON.parse(row.payload_json) as Record<string, unknown>)
      : row.payload_json;
  return {
    requestId: row.request_id,
    idempotencyKey: row.idempotency_key,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    orderKind: row.order_kind,
    webhookStatus: row.webhook_status as WebhookStatus,
    webhookError: row.webhook_error,
    payload,
  };
}

export async function findOrderByIdempotencyKey(
  key: string,
): Promise<StoredOrder | null> {
  if (usingPostgres()) {
    const result = await getPool().query(
      `SELECT request_id, idempotency_key, created_at, order_kind, webhook_status, webhook_error, payload_json
       FROM orders WHERE idempotency_key = $1`,
      [key],
    );
    return result.rows[0] ? rowToOrder(result.rows[0]) : null;
  }
  const row = (await getSqlite())
    .prepare(
      `SELECT request_id, idempotency_key, created_at, order_kind, webhook_status, webhook_error, payload_json
       FROM orders WHERE idempotency_key = ?`,
    )
    .get(key) as
    | {
        request_id: string;
        idempotency_key: string;
        created_at: string;
        order_kind: string;
        webhook_status: string;
        webhook_error: string | null;
        payload_json: string;
      }
    | undefined;
  return row ? rowToOrder(row) : null;
}

export async function findOrderByRequestId(
  requestId: string,
): Promise<StoredOrder | null> {
  if (usingPostgres()) {
    const result = await getPool().query(
      `SELECT request_id, idempotency_key, created_at, order_kind, webhook_status, webhook_error, payload_json
       FROM orders WHERE request_id = $1`,
      [requestId],
    );
    return result.rows[0] ? rowToOrder(result.rows[0]) : null;
  }
  const row = (await getSqlite())
    .prepare(
      `SELECT request_id, idempotency_key, created_at, order_kind, webhook_status, webhook_error, payload_json
       FROM orders WHERE request_id = ?`,
    )
    .get(requestId) as
    | {
        request_id: string;
        idempotency_key: string;
        created_at: string;
        order_kind: string;
        webhook_status: string;
        webhook_error: string | null;
        payload_json: string;
      }
    | undefined;
  return row ? rowToOrder(row) : null;
}

export async function insertOrder(input: {
  idempotencyKey: string;
  orderKind: string;
  webhookStatus: WebhookStatus;
  payload: Record<string, unknown>;
}): Promise<StoredOrder> {
  const existing = await findOrderByIdempotencyKey(input.idempotencyKey);
  if (existing) return existing;

  if (usingPostgres()) {
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      const dup = await client.query(
        `SELECT request_id, idempotency_key, created_at, order_kind, webhook_status, webhook_error, payload_json
         FROM orders WHERE idempotency_key = $1 FOR UPDATE`,
        [input.idempotencyKey],
      );
      if (dup.rows[0]) {
        await client.query("COMMIT");
        return rowToOrder(dup.rows[0]);
      }
      const counter = await client.query(
        `UPDATE order_counters SET value = value + 1 WHERE name = 'request' RETURNING value`,
      );
      const next = Number(counter.rows[0]?.value ?? 1001);
      const requestId = `VZR-${next}`;
      const createdAt = new Date().toISOString();
      const payload = { ...input.payload, requestId, createdAt };
      await client.query(
        `INSERT INTO orders (request_id, idempotency_key, created_at, order_kind, webhook_status, payload_json)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
          requestId,
          input.idempotencyKey,
          createdAt,
          input.orderKind,
          input.webhookStatus,
          JSON.stringify(payload),
        ],
      );
      await client.query("COMMIT");
      return {
        requestId,
        idempotencyKey: input.idempotencyKey,
        createdAt,
        orderKind: input.orderKind,
        webhookStatus: input.webhookStatus,
        webhookError: null,
        payload,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      const raced = await findOrderByIdempotencyKey(input.idempotencyKey);
      if (raced) return raced;
      throw error;
    } finally {
      client.release();
    }
  }

  const db = await getSqlite();
  const created = db.transaction(() => {
    const dup = db
      .prepare(
        `SELECT request_id, idempotency_key, created_at, order_kind, webhook_status, webhook_error, payload_json
         FROM orders WHERE idempotency_key = ?`,
      )
      .get(input.idempotencyKey) as
      | {
          request_id: string;
          idempotency_key: string;
          created_at: string;
          order_kind: string;
          webhook_status: string;
          webhook_error: string | null;
          payload_json: string;
        }
      | undefined;
    if (dup) return rowToOrder(dup);

    db.prepare(`UPDATE order_counters SET value = value + 1 WHERE name = 'request'`).run();
    const counter = db
      .prepare(`SELECT value FROM order_counters WHERE name = 'request'`)
      .get() as { value: number };
    const requestId = `VZR-${counter.value}`;
    const createdAt = new Date().toISOString();
    const payload = { ...input.payload, requestId, createdAt };
    db.prepare(
      `INSERT INTO orders (request_id, idempotency_key, created_at, order_kind, webhook_status, payload_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      requestId,
      input.idempotencyKey,
      createdAt,
      input.orderKind,
      input.webhookStatus,
      JSON.stringify(payload),
    );
    return {
      requestId,
      idempotencyKey: input.idempotencyKey,
      createdAt,
      orderKind: input.orderKind,
      webhookStatus: input.webhookStatus,
      webhookError: null,
      payload,
    } satisfies StoredOrder;
  })();
  return created;
}

export async function updateWebhookStatus(
  requestId: string,
  status: WebhookStatus,
  error: string | null,
  payload: Record<string, unknown>,
): Promise<void> {
  if (usingPostgres()) {
    await getPool().query(
      `UPDATE orders SET webhook_status = $1, webhook_error = $2, payload_json = $3::jsonb WHERE request_id = $4`,
      [status, error, JSON.stringify(payload), requestId],
    );
    return;
  }
  (await getSqlite())
    .prepare(
      `UPDATE orders SET webhook_status = ?, webhook_error = ?, payload_json = ? WHERE request_id = ?`,
    )
    .run(status, error, JSON.stringify(payload), requestId);
}

export async function countOrders(): Promise<number> {
  if (usingPostgres()) {
    const result = await getPool().query(`SELECT COUNT(*)::int AS count FROM orders`);
    return Number(result.rows[0]?.count ?? 0);
  }
  const row = (await getSqlite()).prepare(`SELECT COUNT(*) AS count FROM orders`).get() as {
    count: number;
  };
  return Number(row.count);
}
