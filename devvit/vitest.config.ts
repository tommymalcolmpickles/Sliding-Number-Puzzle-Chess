// Tests run in Node against the in-memory fakes (src/server/testing/fakes.ts). The Devvit
// Vite plugin only builds, so tests get their own config rather than vite.config.ts.
// A client test that needs a DOM can say so at its top: // @vitest-environment jsdom
// (and add jsdom as a dev dependency).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
