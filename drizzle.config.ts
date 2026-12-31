import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/backend/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env['DATABASE_URL'] ?? 'postgres://inifore:inifore@127.0.0.1:5432/inifore',
  },
});
