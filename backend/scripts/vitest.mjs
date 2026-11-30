// Launches the Vitest CLI through its real (canonical-case) path.
//
// On Windows, a shell whose cwd has a lowercase drive letter (d:\ instead of D:\, as VS Code
// often opens it) makes `npm test` start vitest as file:///d:/.../vitest.mjs, while Vite resolves
// `import ... from 'vitest'` in test files to file:///D:/.... Node treats those as two different
// ES modules, so the tests see a second, uninitialised copy of vitest and every file fails with
// "Vitest failed to find the runner". Importing the CLI via realpathSync.native keeps both on D:/.
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const pkg = createRequire(import.meta.url).resolve('vitest/package.json');
await import(pathToFileURL(join(realpathSync.native(dirname(pkg)), 'vitest.mjs')).href);
