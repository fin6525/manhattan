import { defineConfig } from 'vite';

declare const process: { platform: string; env: Record<string, string | undefined> };

// Open the game in Safari on a Mac, unless BROWSER already names another browser.
if (process.platform === 'darwin') process.env.BROWSER ??= 'safari';

export default defineConfig({
  // Relative paths, so the output of `npm run build` works from any folder or static host.
  base: './',
  server: { open: true },
  build: {
    target: 'es2022',
    // Three.js on its own is over Vite's default 500 kB warning.
    chunkSizeWarningLimit: 900,
  },
});
