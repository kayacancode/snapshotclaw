import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts', 'src/cli/index.ts'],
  format: ['esm'],
  dts: false, // Skip DTS for now due to multiformats type issues
  clean: true,
  sourcemap: true,
  splitting: false,
  shims: true,
})
