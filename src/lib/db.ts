import { Pool } from "pg";
import { AuthTypes, Connector, IpAddressTypes } from "@google-cloud/cloud-sql-connector";

// ─────────────────────────────────────────────────────────────────────────────
// One Postgres client for every store, as a tagged template.
//
// node-postgres over the wire protocol, not Neon's serverless HTTP driver. The
// HTTP driver can only reach Neon's own proxy; this client reaches anything
// that speaks Postgres. Production uses the Cloud SQL connector; DATABASE_URL
// remains available for local development and tests.
//
// The interface is deliberately the Neon driver's: a tagged template that
// resolves to the rows array. Every store was written against that shape, and
// a driver swap must not become a rewrite of forty call sites.
// ─────────────────────────────────────────────────────────────────────────────

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Sql = (
  strings: TemplateStringsArray,
  ...values: any[]
) => Promise<Record<string, any>[]>;

let poolPromise: Promise<Pool> | null = null;
let connector: Connector | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(
    process.env.DATABASE_URL ||
      (process.env.CLOUD_SQL_CONNECTION_NAME &&
        process.env.PGUSER &&
        process.env.PGDATABASE),
  );
}

async function createPool(): Promise<Pool> {
  let pool: Pool;
  if (process.env.CLOUD_SQL_CONNECTION_NAME) {
    if (!process.env.PGUSER || !process.env.PGDATABASE) {
      throw new Error("Cloud SQL user and database are required");
    }
    connector ??= new Connector();
    const options = await connector.getOptions({
      instanceConnectionName: process.env.CLOUD_SQL_CONNECTION_NAME,
      authType: AuthTypes.IAM,
      ipType: IpAddressTypes.PUBLIC,
    });
    pool = new Pool({
      ...options,
      user: process.env.PGUSER,
      database: process.env.PGDATABASE,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      query_timeout: 15_000,
      statement_timeout: 15_000,
    });
  } else {
    const url = new URL(process.env.DATABASE_URL!);
    // sslmode=disable is the one value honoured: a Postgres on the same Docker
    // network (deploy/baremetal) is reached over a private bridge, not a wire.
    // Anything else is stripped and TLS is decided by the host, as below.
    const plain = url.searchParams.get("sslmode") === "disable";
    url.searchParams.delete("sslmode");
    const local = plain || url.hostname === "localhost" || url.hostname === "127.0.0.1";
    pool = new Pool({
      connectionString: url.toString(),
      ssl: local ? false : { rejectUnauthorized: true },
      max: 10,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      query_timeout: 15_000,
    });
  }
  pool.on("error", (err) => {
    console.error("[db] idle client error (connection discarded)", err.name);
  });
  return pool;
}

function getPool(): Promise<Pool> {
  poolPromise ??= createPool().catch((error: unknown) => {
    poolPromise = null;
    throw error;
  });
  return poolPromise;
}

export function makeSql(): Sql {
  return async (strings, ...values) => {
    // Interpolations become numbered parameters, never string splices - the
    // same guarantee the Neon template gave, kept under the same syntax.
    const text = strings.reduce(
      (sql, part, i) => sql + part + (i < values.length ? `$${i + 1}` : ""),
      ""
    );
    return (await (await getPool()).query(text, values)).rows;
  };
}
