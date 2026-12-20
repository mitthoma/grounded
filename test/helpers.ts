import { connectMemory, connectPg, migrate, type Database } from '../engine/db';

let counter = 0;

/**
 * A fresh, migrated database for one test file. On a laptop that is Postgres
 * running inside this process. When TEST_DATABASE_URL is set, as it is in CI,
 * it is a schema of its own on a real server, dropped afterwards. With
 * `migrated: false` it has no tables, like a database just attached.
 */
export async function freshDb({ migrated = true }: { migrated?: boolean } = {}): Promise<Database> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const db = await connectMemory();
    if (migrated) await migrate(db);
    return db;
  }
  const admin = await connectPg(url);
  const schema = `t_${process.pid}_${Date.now()}_${counter++}`;
  // The vector type lives in public so every test schema can see it.
  await admin.query('create extension if not exists vector with schema public');
  await admin.query(`create schema ${schema}`);
  const scoped = new URL(url);
  scoped.searchParams.set('options', `-c search_path=${schema},public`);
  const db = await connectPg(scoped.toString());
  if (migrated) await migrate(db);
  return {
    ...db,
    async close() {
      await db.close();
      await admin.query(`drop schema ${schema} cascade`);
      await admin.close();
    },
  };
}

export const TRACKER = `# The tracker

The tracker asks a fixed list of public websites one question a day.

## How a host is checked

The scanner opens a TLS 1.3 connection that offers only a hybrid post-quantum key exchange group. If the handshake completes, the host is counted as post-quantum.

If the host answers and refuses every hybrid group, it is counted as classical. A host that cannot be reached has no answer for that day.

## What it costs

Nothing. The scan runs on a free scheduled job once a day.
`;

export const PLATFORM = `# The platform

One database behind the tracker and the audit.

## The API

Read routes are public JSON. A browser may keep an answer for one minute and the CDN keeps it for five.

One address writes. It needs a token, and saving the same scan twice changes nothing.
`;
