import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: ['./src/db/schema.ts', './src/db/schema2.ts', './src/db/schema3.ts', './src/db/schema4.ts', './src/db/schema5.ts', './src/db/schema6.ts', './src/db/schema7.ts', './src/db/schema8.ts', './src/db/schema9.ts', './src/db/schema10.ts', './src/db/schema11.ts', './src/db/schema12.ts', './src/db/schema13.ts', './src/db/schema14.ts', './src/db/schema15.ts', './src/db/schema16.ts', './src/db/schema17.ts', './src/db/schema18.ts', './src/db/schema19.ts', './src/db/schema20.ts', './src/db/schema21.ts', './src/db/schema22.ts', './src/db/schema23.ts', './src/db/schema24.ts', './src/db/schema25.ts', './src/db/schema26.ts'],
  out: './drizzle',
});
