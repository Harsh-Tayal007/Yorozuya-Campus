import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode, command }) => {
  
  const env = loadEnv(mode, process.cwd(), "");
  const shell = new Set();

  return {
    plugins: [
      tailwindcss(),
      react(),
      {
        name: "unizuya-offline-shell",
        apply: "build",
        generateBundle(_, bundle) {
          shell.clear();
          const include = (chunk) => {
            if (chunk?.type !== "chunk" || shell.has(chunk.fileName)) return;
            shell.add(chunk.fileName);
            for (const file of chunk.imports) include(bundle[file]);
          };
          // Follow Rollup's actual imports. Avoid eagerly fetching the 3D engine,
          // editors for individual routes, PDF exports and other optional tools.
          for (const chunk of Object.values(bundle)) {
            if (chunk.type !== "chunk") continue;
            const id = chunk.facadeModuleId ?? "";
            if (chunk.isEntry || id.includes("/components/home/") ||
                id.includes("/react-query-persist-client/") ||
                id.includes("/query-async-storage-persister/") || id.includes("/idb-keyval/")) {
              include(chunk);
            }
          }
        },
      },
      VitePWA({
        registerType: "autoUpdate",
        injectRegister: "script-defer",
        devOptions: { enabled: true, type: "classic", disableRuntimeConfig: true },
        workbox: {
          importScripts: ["/push-sw.js"],
          globPatterns: ["index.html", "registerSW.js", "assets/**/*.{js,css,woff2}", "apple-touch-icon.png", "favicon-96x96.png"],
          manifestTransforms: [
            async entries => ({
              manifest: entries.filter(({ url }) => !url.endsWith(".js") || url === "registerSW.js" || shell.has(url)),
              warnings: [],
            }),
          ],
          // A cached index can point to chunks removed by the latest deployment.
          // Fetch navigations online and only use the precached shell offline.
          directoryIndex: null,
          navigateFallback: command === "serve" ? "index.html" : null,
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: ({ request, sameOrigin, url }) =>
                sameOrigin && request.mode === "navigate" &&
                !/^\/(?:api|assets|mascot)(?:\/|$)/.test(url.pathname) &&
                !/\.(?:xml|txt|json|webmanifest|js|css|png|svg|ico|pdf)$/i.test(url.pathname),
              handler: "NetworkOnly",
              options: { precacheFallback: { fallbackURL: "/index.html" } },
            },
            {
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && /^\/assets\/.+-[\w-]{8}\.js$/.test(url.pathname) && !url.search,
              handler: "CacheFirst",
              options: {
                cacheName: "unizuya-route-chunks-v1",
                expiration: { maxEntries: 60, maxAgeSeconds: 30 * 86400 },
                plugins: [{
                  cacheWillUpdate: async ({ response }) =>
                    response.status === 200 && /javascript/i.test(response.headers.get("content-type"))
                      ? response : null,
                }],
              },
            },
          ],
          skipWaiting: true,
          clientsClaim: true,
        },
        manifest: {
          id: "/",
          name: "Unizuya",
          short_name: "Unizuya",
          description:
            "A unified academic platform - PYQs, syllabus, resources and a student forum, all in one place.",
          theme_color: "#0b0f19",
          background_color: "#0b0f19",
          display: "standalone",
          orientation: "portrait",
          start_url: "/",
          scope: "/",
          icons: [
            { src: "pwa-192.png",          sizes: "192x192", type: "image/png", purpose: "any"      },
            { src: "pwa-512.png",          sizes: "512x512", type: "image/png", purpose: "any"      },
            { src: "pwa-192-maskable.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
            { src: "pwa-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          ],
          screenshots: [
            { src: "screenshots/desktop.png", sizes: "2560x1440", type: "image/png", form_factor: "wide",   label: "Unizuya - Home"      },
            { src: "screenshots/mobile.png",  sizes: "780x1688",  type: "image/png", form_factor: "narrow", label: "Unizuya - Dashboard" },
          ],
        },
      }),
    ],

    build: {
      // Target Safari 14 / ES2020 so the bundle is transpiled for older iOS.
      // Without this Vite 7 may emit ES2022+ syntax that crashes JavaScriptCore
      // on iPhones running iOS 15 or earlier → blank white screen.
      target: ["es2020", "safari14"],

      rollupOptions: {
        output: {
          // Object form is safe - Rollup handles initialization order correctly.
          // Function form isolates chunks too aggressively and breaks
          // framer-motion / D3 / TipTap which need React to be ready first.
          manualChunks: {
            vendor:   ["react", "react-dom", "react-router-dom"],
            appwrite: ["appwrite"],
            motion:   ["framer-motion"],
            editor:   ["@tiptap/react", "@tiptap/starter-kit"],
            ui:       ["lucide-react"],
            query:    ["@tanstack/react-query"],
          },
        },
      },
    },

    server: {
      proxy: {
        "/anthropic": {
          target: "https://api.anthropic.com",
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/anthropic/, ""),
          headers: {
            "x-api-key": env.VITE_ANTHROPIC_API_KEY ?? "",
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true",
          },
        },
      },
    },

    define: {
      "import.meta.env.VITE_BUILD_TIME": JSON.stringify(Date.now().toString()),
    },

    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
  };
});
