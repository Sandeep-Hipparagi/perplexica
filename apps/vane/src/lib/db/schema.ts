import { sql } from 'drizzle-orm';
import { text, integer, sqliteTable } from 'drizzle-orm/sqlite-core';
import { Block } from '../types';
import { SearchSources } from '../agents/search/types';

export const messages = sqliteTable('messages', {
  id: integer('id').primaryKey(),
  messageId: text('messageId').notNull(),
  chatId: text('chatId').notNull(),
  backendId: text('backendId').notNull(),
  query: text('query').notNull(),
  createdAt: text('createdAt').notNull(),
  responseBlocks: text('responseBlocks', { mode: 'json' })
    .$type<Block[]>()
    .default(sql`'[]'`),
  status: text({ enum: ['answering', 'completed', 'error'] }).default(
    'answering',
  ),
});

interface DBFile {
  name: string;
  fileId: string;
}

export const chats = sqliteTable('chats', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  createdAt: text('createdAt').notNull(),
  sources: text('sources', {
    mode: 'json',
  })
    .$type<SearchSources[]>()
    .default(sql`'[]'`),
  files: text('files', { mode: 'json' })
    .$type<DBFile[]>()
    .default(sql`'[]'`),
});

export const harnessTrajectories = sqliteTable('harness_trajectories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  runId: text('runId').notNull(),
  chatId: text('chatId').notNull(),
  messageId: text('messageId').notNull(),
  recursionMode: text('recursionMode').notNull().default('parallel'),
  k: integer('k').notNull().default(1),
  status: text({ enum: ['running', 'completed', 'error'] })
    .notNull()
    .default('running'),
  trajectoryDir: text('trajectoryDir').notNull().default(''),
  summaryJson: text('summaryJson').notNull().default('{}'),
  createdAt: text('createdAt').notNull(),
  updatedAt: text('updatedAt').notNull(),
});
