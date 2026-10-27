import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST, resetPoolsCache } from './pools'

const POOL = '0x707b525accd5ad9256245825d462a710cd2b8e74'
const HEMI = '0x99e3de3817f6081b2568208337ef83295b7f591d'
const USDT = '0xbb0d083fb1be0a9f6157ec484b6c79e0a4e31c2e'

function payload(reserve: string, volume: string) {
  return {
    data: [
      {
        type: 'pool',
        attributes: {
          address: POOL,
          name: 'HEMI / USDT 0.05%',
          reserve_in_usd: reserve,
          volume_usd: { h24: volume },
          pool_created_at: '2025-08-29T05:20:47Z',
          base_token_price_usd: '0.004558',
          quote_token_price_usd: '0.99',
        },
        relationships: {
          base_token: { data: { id: `hemi_${HEMI}`, type: 'token' } },
          quote_token: { data: { id: `hemi_${USDT}`, type: 'token' } },
          dex: { data: { id: 'sushiswap-v3-hemi', type: 'dex' } },
        },
      },
    ],
    included: [
      { id: `hemi_${HEMI}`, type: 'token', attributes: { address: HEMI, symbol: 'HEMI', name: 'Hemi', decimals: 18 } },
      { id: `hemi_${USDT}`, type: 'token', attributes: { address: USDT, symbol: 'USDT', name: 'USDT', decimals: 6 } },
    ],
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

beforeEach(() => {
  resetPoolsCache()
  delete process.env.GRAPH_API_KEY
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GET /api/pools', () => {
  it('aggregates GeckoTerminal, on-chain fee(), and Merkl behind a five-minute cache', async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url)
      const headers = new Headers(init?.headers)
      expect(headers.get('user-agent')).toBe('hemiswap-pools/1.0')
      if (href.includes('page=1')) return jsonResponse(payload('137421', '9756.7'))
      if (href.includes('page=')) return jsonResponse({ data: [] })
      if (href.includes('/pools/multi/')) return jsonResponse(payload('137421', '9756.7'))
      if (href.includes('api.merkl.xyz')) return jsonResponse([{ identifier: POOL, apr: 46.86 }])
      if (href.includes('rpc.hemi.network')) {
        const calls = JSON.parse(String(init?.body)) as { id: number }[]
        return jsonResponse(calls.map((call) => ({ jsonrpc: '2.0', id: call.id, result: '0x1f4' })))
      }
      throw new Error(`unexpected ${href}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const response = await GET()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('s-maxage=300')
    expect(response.headers.get('cache-control')).toContain('stale-while-revalidate=600')
    const body = await response.json()
    expect(body.pending).toBe(false)
    expect(body.sources.brownfiFee).toBe('chain')
    expect(body.pools).toHaveLength(1)
    expect(body.pools[0]).toMatchObject({
      pair: 'HEMI / USDT',
      dex: 'sushi',
      feeTier: 0.05,
      feeSource: 'chain',
      tvl: 137421,
      tvlSource: 'geckoterminal',
      vol24h: 9756.7,
      feeApr: 1.3,
      rewardsApr: 46.86,
      apy: 48.16,
    })
    expect(body.pools[0].address).toBe(POOL)

    const cached = await GET()
    expect(fetchMock).toHaveBeenCalledTimes(6)
    const cachedBody = await cached.json()
    expect(cachedBody.cached).toBe(true)
  })

  it('treats a $0 multi reserve as missing and retries the single pool', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const href = String(url)
        if (href.includes('page=1')) return jsonResponse(payload('0', '9756.7'))
        if (href.includes('page=')) return jsonResponse({ data: [] })
        if (href.includes('/pools/multi/')) return jsonResponse(payload('0', '9756.7'))
        if (href.includes(`/pools/${POOL}`)) return jsonResponse(payload('137421', '9756.7'))
        if (href.includes('api.merkl.xyz')) return jsonResponse([])
        if (href.includes('rpc.hemi.network')) {
          const calls = JSON.parse(String(init?.body)) as { id: number }[]
          return jsonResponse(calls.map((call) => ({ id: call.id, result: '0x1f4' })))
        }
        throw new Error(`unexpected ${href}`)
      }),
    )

    const body = await (await GET()).json()
    expect(body.pools[0].tvlSource).toBe('geckoterminal-single')
    expect(body.pools[0].tvl).toBe(137421)
    expect(body.pools[0].rewardsApr).toBe(0)
    expect(body.pools[0].feeApr).toBe(1.3)
  })

  it('keeps the table up when Merkl fails and does not call a missing reserve zero', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const href = String(url)
        if (href.includes('page=1')) return jsonResponse(payload('137421', '9756.7'))
        if (href.includes('page=')) return jsonResponse({ data: [] })
        if (href.includes('/pools/multi/')) return jsonResponse(payload('137421', '9756.7'))
        if (href.includes('api.merkl.xyz')) return jsonResponse({ error: 'down' }, 503)
        if (href.includes('rpc.hemi.network')) {
          const calls = JSON.parse(String(init?.body)) as { id: number }[]
          return jsonResponse(calls.map((call) => ({ id: call.id, result: '0x1f4' })))
        }
        throw new Error(`unexpected ${href}`)
      }),
    )
    const body = await (await GET()).json()
    expect(body.pools[0].rewardsApr).toBeNull()
    expect(body.pools[0].feeApr).toBe(1.3)
    expect(body.pools[0].apy).toBe(1.3)
    expect(body.sources.rewards).toBe('pending')
    expect(body.warning).toMatch(/pending/i)
  })

  it('returns a pending payload instead of throwing when every source fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse('nope', 503)))
    const response = await GET()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.pending).toBe(true)
    expect(body.pools).toEqual([])
    expect(body.warning).toMatch(/pending/i)
  })

  it('rejects other methods with JSON', async () => {
    const response = POST()
    expect(response.status).toBe(405)
    await expect(response.json()).resolves.toEqual({ error: 'Method not allowed.' })
  })
})
