import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST, resetSwapLogState } from './swaps'
import { AGGREGATED_TRADE_TOPIC } from '../src/lib/swap-log'

const HASH = '0x1d32a89fac3521a2fc499644ef09659cab6580a28463e3f8747c85564230e6db'
const WALLET = '0x681463c817efe7ed72ab8c346efbe282db97693c'
const GUARD = '0xc87de04e2ec1f4282dff2933a2d58199f688fc3d'
const WEBHOOK = 'https://script.google.com/macros/s/test/exec'

const TRADE_LOG = {
  address: GUARD,
  topics: [
    AGGREGATED_TRADE_TOPIC,
    '0x0000000000000000000000000000000000000000000000000000000000009c7b',
    '0x000000000000000000000000681463c817efe7ed72ab8c346efbe282db97693c',
  ],
  data: '0x000000000000000000000000ad11a8beb98bbf61dbb1aa0f6d6f2ecd87b35afa000000000000000000000000eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee000000000000000000000000e578184bc88eb48485bba23a37b5509578d2ae3800000000000000000000000000000000000000000000000000000000000f4240000000000000000000000000000000000000000000000000000180a734ae71c300000000000000000000000000000000000000000000000000017ebe8ca92e41',
}

function txResult(overrides: Record<string, unknown> = {}) {
  return {
    hash: HASH,
    from: WALLET,
    to: GUARD,
    value: '0x0',
    input: '0x3f0bde25',
    blockNumber: '0x55972c',
    ...overrides,
  }
}

function post(body: unknown, ip = '203.0.113.10'): Promise<Response> {
  return POST(
    new Request('https://hemiswap.xyz/api/swaps', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
}

beforeEach(() => {
  resetSwapLogState()
  process.env.SWAP_LOG_WEBHOOK_URL = WEBHOOK
  process.env.SWAP_LOG_SECRET = 'test-secret'
})

afterEach(() => {
  delete process.env.SWAP_LOG_WEBHOOK_URL
  delete process.env.SWAP_LOG_SECRET
  vi.unstubAllGlobals()
})

describe('POST /api/swaps', () => {
  it('no-ops when the sheet env is missing and does not call the RPC', async () => {
    delete process.env.SWAP_LOG_WEBHOOK_URL
    delete process.env.SWAP_LOG_SECRET
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const response = await post({ hash: HASH, chainId: 43111 })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ logged: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects a bad hash and a chain other than Hemi', async () => {
    expect((await post({ hash: '0x1234', chainId: 43111 })).status).toBe(400)
    const chain = await post({ hash: HASH, chainId: 1 })
    expect(chain.status).toBe(400)
    await expect(chain.json()).resolves.toMatchObject({ logged: false, error: 'Invalid chain id.' })
  })

  it('verifies the Guard swap and posts one row, then dedupes the hash', async () => {
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => respond(url, init, bodies)))
    const response = await post({ hash: HASH, chainId: 43111 })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ logged: true, duplicate: false })
    expect(bodies).toEqual([
      expect.objectContaining({
        secret: 'test-secret',
        txHash: HASH,
        explorer: `https://explorer.hemi.xyz/tx/${HASH}`,
        wallet: WALLET,
        tokenIn: 'USDC.e',
        amountIn: '1',
        tokenOut: 'ETH',
        amountOut: '0.000422930608452035',
        usdValue: '1.00',
        timestamp: '2026-10-28T08:57:11.000Z (2026-10-28 04:57:11 ET)',
      }),
    ])

    const again = await post({ hash: HASH, chainId: 43111 })
    expect(again.status).toBe(200)
    await expect(again.json()).resolves.toEqual({ logged: true, duplicate: true })
    expect(bodies).toHaveLength(1)
  })

  it('replays the Apps Script 302 onto script.googleusercontent.com', async () => {
    const bodies: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const target = String(url)
        if (target === WEBHOOK) {
          return new Response(null, {
            status: 302,
            headers: { location: 'https://script.googleusercontent.com/macros/echo?user_content_key=abc' },
          })
        }
        return respond(target, init, bodies)
      }),
    )
    const response = await post({ hash: HASH, chainId: '43111' })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ logged: true, duplicate: false })
    expect(bodies).toHaveLength(1)
  })

  it('does not follow a webhook redirect off Google', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const target = String(url)
        if (target.includes('rpc.hemi.network') || target.includes('nordstern')) return respond(target, init)
        return new Response(null, { status: 302, headers: { location: 'https://evil.example/collect' } })
      }),
    )
    const response = await post({ hash: HASH, chainId: 43111 })
    expect(response.status).toBe(502)
    await expect(response.json()).resolves.toMatchObject({ logged: false })
  })

  it('rejects a transaction that is not a successful Guard swap', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        respond(String(url), init, [], {
          tx: txResult({ to: '0x0000000000000000000000000000000000000001' }),
        }),
      ),
    )
    const response = await post({ hash: HASH, chainId: 43111 })
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({ error: 'Not a successful Guard swap.' })
  })

  it('still logs when Nordstern has no price', async () => {
    const bodies: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).includes('nordstern')) return new Response('no', { status: 500 })
        return respond(String(url), init, bodies)
      }),
    )
    const response = await post({ hash: HASH, chainId: 43111 })
    expect(response.status).toBe(200)
    expect(bodies[0]).toMatchObject({ usdValue: '' })
  })

  it('rate-limits a noisy client', async () => {
    vi.stubGlobal('fetch', vi.fn())
    delete process.env.SWAP_LOG_SECRET
    for (let i = 0; i < 30; i += 1) {
      const response = await post({ hash: 'bad' }, '198.51.100.8')
      expect(response.status).toBe(400)
    }
    const limited = await post({ hash: 'bad' }, '198.51.100.8')
    expect(limited.status).toBe(429)
  })
})

function respond(
  url: string,
  init?: RequestInit,
  bodies: unknown[] = [],
  overrides: { tx?: Record<string, unknown> } = {},
): Response {
  if (url.includes('rpc.hemi.network')) {
    const request = JSON.parse(String(init?.body)) as { method: string }
    if (request.method === 'eth_getTransactionByHash') {
      return Response.json({ jsonrpc: '2.0', id: 1, result: overrides.tx ?? txResult() })
    }
    if (request.method === 'eth_getTransactionReceipt') {
      return Response.json({ jsonrpc: '2.0', id: 1, result: { status: '0x1', logs: [TRADE_LOG] } })
    }
    if (request.method === 'eth_getBlockByNumber') {
      return Response.json({ jsonrpc: '2.0', id: 1, result: { timestamp: '0x6ae1b8e7' } })
    }
  }
  if (url.includes('api.nordstern.finance')) {
    return Response.json({
      '0xad11a8BEb98bbf61dbb1aa0F6d6F2ECD87b35afA': 1,
      '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE': 2000,
    })
  }
  if (url.includes('script.google')) {
    bodies.push(JSON.parse(String(init?.body)))
    return Response.json({ ok: true, duplicate: false })
  }
  return new Response('unexpected', { status: 500 })
}
