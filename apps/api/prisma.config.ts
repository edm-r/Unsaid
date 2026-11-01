import { defineConfig } from 'prisma/config';
import { databaseUrl } from './src/config/runtime-config.js';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Generating the client and static checks need no database credentials.
  datasource: { url: process.env.PRISMA_GENERATE_ONLY === '1' ? undefined : databaseUrl() },
});
