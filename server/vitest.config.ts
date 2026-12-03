import { defineConfig } from 'vitest/config';

// Testler src/ dışında (test/) tutulur; böylece `tsc` derlemesi etkilenmez.
// Gerçek PostgreSQL testleri (*.db.test.ts) aynı veritabanını paylaştığı için
// kendi aralarında sırayla çalışır; birim testleri paralel kalır.
export default defineConfig({
  test: {
    environment: 'node',
    projects: [
      { extends: true, test: { name: 'unit', include: ['test/**/*.test.ts'], exclude: ['test/**/*.db.test.ts'] } },
      { extends: true, test: { name: 'db', include: ['test/**/*.db.test.ts'], fileParallelism: false } },
    ],
  },
});
