import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chunk } from '../engine/chunk';
import { readiness, withFullVerification, type Database, type Db } from '../engine/db';
import { saveSource } from '../engine/store';
import { freshDb, TRACKER } from './helpers';

describe('whether the database has anything to quote', () => {
  let bare: Database;
  let filled: Database;
  beforeAll(async () => {
    [bare, filled] = await Promise.all([freshDb({ migrated: false }), freshDb()]);
  });
  afterAll(async () => {
    await Promise.all([bare.close(), filled.close()]);
  });

  test('a database with no tables yet is empty, not broken', async () => {
    expect(await readiness(bare)).toBe('empty');
  });

  test('tables with no passages in them are empty', async () => {
    expect(await readiness(filled)).toBe('empty');
    await filled.query(`insert into sources (id, title, publisher, url, license, content_sha, fetched_at) values ('none.md', 'None', 'mitthoma', 'https://example.test/none', 'MIT', 'sha', now())`);
    expect(await readiness(filled)).toBe('empty');
  });

  test('one passage is enough to be ready', async () => {
    const passages = chunk(TRACKER);
    await saveSource(filled, { id: 'tracker/README.md', title: 'The tracker', publisher: 'mitthoma', url: 'https://example.test/tracker', license: 'MIT', contentSha: 'sha-tracker', fetchedAt: '2026-12-17T00:00:00Z' }, passages, null);
    expect(await readiness(filled)).toBe('ready');
  });

  test('any other failure is thrown as it came, so it still answers 500', async () => {
    const down: Db = { query: () => Promise.reject(Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' })) };
    await expect(readiness(down)).rejects.toThrow('terminating connection');
    const odd: Db = { query: () => Promise.reject(new Error('relation "passages" does not exist, said a message with no code')) };
    await expect(readiness(odd)).rejects.toThrow('no code');
  });
});

describe('the address the driver is given', () => {
  test('sslmode=require, prefer and verify-ca become verify-full, which is what the driver does with them today', () => {
    expect(withFullVerification('postgres://u:p@db.example.test/app?sslmode=require')).toBe('postgres://u:p@db.example.test/app?sslmode=verify-full');
    expect(withFullVerification('postgres://u:p@db.example.test/app?sslmode=prefer')).toBe('postgres://u:p@db.example.test/app?sslmode=verify-full');
    expect(withFullVerification('postgres://u:p@db.example.test/app?sslmode=verify-ca')).toBe('postgres://u:p@db.example.test/app?sslmode=verify-full');
    expect(withFullVerification('postgresql://u:p%40ss@db.example.test/app?sslmode=require&channel_binding=require')).toBe('postgresql://u:p%40ss@db.example.test/app?sslmode=verify-full&channel_binding=require');
  });

  test('an address with no sslmode, another mode, or libpq meanings asked for on purpose is left alone', () => {
    for (const url of [
      'postgres://postgres:postgres@localhost:5432/grounded_test',
      'postgres://u:p@db.example.test/app?sslmode=disable',
      'postgres://u:p@db.example.test/app?sslmode=verify-full',
      'postgres://u:p@db.example.test/app?sslmode=no-verify',
      'postgres://u:p@db.example.test/app?uselibpqcompat=true&sslmode=require',
      'not an address',
    ]) expect(withFullVerification(url)).toBe(url);
  });
});
