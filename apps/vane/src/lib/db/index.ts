import { drizzle } from 'drizzle-orm/better-sqlite3';
import Database from 'better-sqlite3';
import * as schema from './schema';
import { resolveDataSubdir } from '../config/dataDir';

const dbPath = resolveDataSubdir('db.sqlite');
const sqlite = new Database(dbPath);

// Ensure base tables exist even on ephemeral serverless containers (e.g. Vercel /tmp).
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    sources TEXT DEFAULT '[]',
    files TEXT DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY NOT NULL,
    messageId TEXT NOT NULL,
    chatId TEXT NOT NULL,
    backendId TEXT NOT NULL,
    query TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    responseBlocks TEXT DEFAULT '[]',
    status TEXT DEFAULT 'answering'
  );
  CREATE TABLE IF NOT EXISTS harness_trajectories (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    runId TEXT NOT NULL,
    chatId TEXT NOT NULL,
    messageId TEXT NOT NULL,
    recursionMode TEXT DEFAULT 'parallel' NOT NULL,
    k INTEGER DEFAULT 1 NOT NULL,
    status TEXT DEFAULT 'running' NOT NULL,
    trajectoryDir TEXT DEFAULT '' NOT NULL,
    summaryJson TEXT DEFAULT '{}' NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS harness_trajectories_runId_unique ON harness_trajectories (runId);
  CREATE INDEX IF NOT EXISTS harness_trajectories_messageId_idx ON harness_trajectories (messageId);
  CREATE INDEX IF NOT EXISTS harness_trajectories_chatId_idx ON harness_trajectories (chatId);
`);

const db = drizzle(sqlite, {
  schema: schema,
});

export default db;
