import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

const headers = {
  Referer: 'https://hemiswap.xyz',
  Accept: 'application/json',
}

const proxy = {
  '/api/quote': {
    target: 'https://api.nordstern.finance',
    changeOrigin: true,
    secure: true,
    headers,
    rewrite: (path: string) => path.replace(/^\/api\/quote/, '/aggregator/43111'),
  },
  '/api/prices': {
    target: 'https://api.nordstern.finance',
    changeOrigin: true,
    secure: true,
    headers,
    rewrite: (path: string) => path.replace(/^\/api\/prices/, '/prices/43111'),
  },
}

function poolsDevApi(): Plugin {
  return {
    name: 'hemi-pools-dev-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const incoming = req as { url?: string }
        const path = incoming.url?.split('?')[0]
        if (path !== '/api/pools') return next()
        try {
          const mod = (await server.ssrLoadModule('/api/pools.ts')) as { GET: (request: Request) => Promise<Response> }
          const response = await mod.GET(new Request(new URL(incoming.url ?? '/api/pools', 'http://127.0.0.1')))
          res.statusCode = response.status
          response.headers.forEach((value, key) => res.setHeader(key, value))
          const bytes = new Uint8Array(await response.arrayBuffer())
          res.end(bytes)
        } catch (error) {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.setHeader('cache-control', 'no-store')
          res.end(JSON.stringify({ pending: true, pools: [], warning: 'Data pending', detail: error instanceof Error ? error.message : 'pools failed' }))
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), poolsDevApi()],
  server: { host: '0.0.0.0', port: 5173, proxy },
  preview: { host: '0.0.0.0', port: 4173, proxy },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'api/**/*.test.ts'],
  },
})
