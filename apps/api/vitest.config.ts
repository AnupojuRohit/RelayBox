import { defineConfig } from 'vitest/config';

// Keep every imported Prisma singleton on an explicitly isolated test database.
process.env.NODE_ENV = 'test';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 15000,
  },
});
