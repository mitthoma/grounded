// The databases the end-to-end servers run against, all in one Postgres.
//
// Each server sees one schema, chosen with search_path in its address:
//   e2e_ready  migrated and filled from e2e/fixtures/, with no network
//   e2e_empty  exists, with no tables, like a database just attached
// A third server has no DATABASE_URL at all.

export const DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/grounded_e2e';

export const SCHEMAS = { ready: 'e2e_ready', empty: 'e2e_empty' } as const;

/**
 * The address with every query scoped to one schema. pgvector's type lives in
 * public, so public stays on the path of a schema that uses it. The empty one
 * leaves public off, so nothing anyone put there can make it look filled.
 */
export function scoped(schema: string, { url = DATABASE_URL, withPublic = true }: { url?: string; withPublic?: boolean } = {}): string {
  const out = new URL(url);
  out.searchParams.set('options', `-c search_path=${withPublic ? `${schema},public` : schema}`);
  return out.toString();
}

export const PORTS = { ready: 3100, empty: 3101, none: 3102 } as const;

export const origin = (server: keyof typeof PORTS): string => `http://127.0.0.1:${PORTS[server]}`;

/** When the fixture documents were fetched, as far as the database is concerned. */
export const FETCHED_AT = new Date('2026-12-17T12:00:00Z');

export const FIXTURES = [
  { id: 'tracker/README.md', file: 'tracker.md', title: 'The tracker', publisher: 'Fixture publisher' },
  { id: 'platform/README.md', file: 'platform.md', title: 'The platform', publisher: 'Fixture publisher' },
  { id: 'nightshift/README.md', file: 'nightshift.md', title: 'nightshift', publisher: 'Fixture publisher' },
] as const;

export const sourceUrl = (id: string): string => `https://example.test/${id}`;
