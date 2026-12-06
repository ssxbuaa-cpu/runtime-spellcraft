import {defineConfig} from 'vitest/config';
// Integration tests start the installed TypeScript service and perform real disk
// reads. Allow Windows startup variance; this does not limit agent execution.
export default defineConfig({test:{include:['tests/**/*.test.ts'],testTimeout:30_000}});
