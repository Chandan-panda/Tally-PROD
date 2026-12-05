import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

function localApiPlugin(): Plugin {
  return {
    name: 'local-api-insights',
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), '')
      for (const [k, v] of Object.entries(env)) {
        if (!process.env[k]) process.env[k] = v
      }

      server.middlewares.use('/api/insights', async (req, res, next) => {
        if (req.method !== 'POST') return next()
        try {
          const chunks: Buffer[] = []
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          }
          const rawBody = Buffer.concat(chunks).toString('utf8')
          const headers = new Headers()
          for (const [key, value] of Object.entries(req.headers)) {
            if (typeof value === 'string') headers.set(key, value)
            else if (Array.isArray(value)) headers.set(key, value.join(', '))
          }
          const webReq = new Request('http://localhost/api/insights', {
            method: 'POST',
            headers,
            body: rawBody
          })

          const mod = await server.ssrLoadModule('/api/insights.ts')
          const webRes = (await mod.POST(webReq)) as Response
          res.statusCode = webRes.status
          webRes.headers.forEach((v, k) => res.setHeader(k, v))
          res.end(await webRes.text())
        } catch (err) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Local API error' }))
        }
      })
    }
  }
}

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query', 'zustand'],
          'supabase-vendor': ['@supabase/supabase-js'],
          'recharts-vendor': ['recharts'],
          'ui-vendor': ['lucide-react', 'date-fns']
        }
      }
    }
  },
  plugins: [
    react(),
    localApiPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['apple-touch-icon.png', 'favicon.png', 'icon.svg'],
      workbox: {
        navigateFallbackDenylist: [/^\/api\//]
      },
      manifest: {
        name: 'Tally — Personal Finance',
        short_name: 'Tally',
        description: 'Keep count of what counts — a beautiful, complete personal expense tracker.',
        theme_color: '#09090b',
        background_color: '#09090b',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
        ]
      }
    })
  ]
})
