import { defineConfig } from 'vite';
import fs from 'fs';
import path from 'path';

// OpenLayers as node resolves it from here: the viewer's own copy if it has one, else the workspace's
const nodeModules = [path.resolve(__dirname, 'node_modules'), path.resolve(__dirname, '../node_modules')].find((d) => fs.existsSync(path.join(d, 'ol')));

export default defineConfig({
  // ASCII-only output — prevents esbuild from emitting literal Unicode into
  // `new RegExp()` string args, which V8 rejects as invalid ranges.
  esbuild: { charset: 'ascii' },
  resolve: { alias: {
    ol: path.join(nodeModules, 'ol'),
    'ol-mapbox-style': path.join(nodeModules, 'ol-mapbox-style/src/index.js'),
  } },
  build: {
    outDir: path.resolve(__dirname, '../dist'),
    emptyOutDir: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    // Skip the modulepreload polyfill — modern browsers have native support.
    modulePreload: false,
    // OpenLayers is ~580 KB and eager (map is the default tab). Silence the
    // 500 KB warning rather than chase a split that wouldn't help load time.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: {
        script: path.resolve(__dirname, 'bootstrap.js'),
        'control-app': path.resolve(__dirname, '../control/js/boot.js'),
      },
      output: {
        format: 'es',
        entryFileNames: '[name].js',
        chunkFileNames: 'lib-[name]-[hash].js',
        assetFileNames: (assetInfo) =>
          assetInfo.name?.endsWith('.css') ? 'lib.css' : (assetInfo.name ?? 'asset'),
        manualChunks(id) {
          // Bootstrap and the viewer share configuration code without either
          // importing the other's entry point (which would run startup twice).
          if (id.includes('vite/preload-helper')) return 'preload';
          if (id.endsWith('/features/server-config/server-config.js')) return 'configuration';
          // Our own code is left to Rollup: what only the viewer uses goes with the viewer, what the hub uses too
          // gets a chunk of its own, so the hub does not load the viewer's map and ship code. A lazy chunk never
          // imports the entry a page names (script.js?hash=..., control-app.js?hash=...), which the browser
          // would run twice: both entries only start the chunk that holds the app.

          if (id.includes('node_modules/ol/')) return 'ol';
          if (id.includes('node_modules/marked')) return 'marked';
          if (id.includes('node_modules/ol-mapbox-style') || id.includes('node_modules/@maplibre') ||
              id.includes('node_modules/mapbox-to-css-font')) return 'mapbox-style';
        },
      },
    },
  },
});
