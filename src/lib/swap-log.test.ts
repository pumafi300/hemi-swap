import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_SENTINEL } from './constants'
import {
  AGGREGATED_TRADE_TOPIC,
  buildSwapLogRow,
  decodeErc20Decimals,
  decodeErc20Symbol,
  decodeGuardSwap,
  displayToken,
  formatSwapTimestamp,
  knownToken,
  normalizePriceMap,
  reportConfirmedSwap,
  type GuardLog,
} from './swap-log'

/**
 * Captured from Hemi RPC for
 * https://explorer.hemi.xyz/tx/0x1d32a89fac3521a2fc499644ef09659cab6580a28463e3f8747c85564230e6db
 * USDC.e -> native ETH through AggregatorGuard, block 5609260.
 */
const USDC_ETH_HASH = '0x1d32a89fac3521a2fc499644ef09659cab6580a28463e3f8747c85564230e6db'
const USDC_ETH_LOG: GuardLog = {
  address: '0xc87de04e2ec1f4282dff2933a2d58199f688fc3d',
  topics: [
    AGGREGATED_TRADE_TOPIC,
    '0x0000000000000000000000000000000000000000000000000000000000009c7b',
    '0x000000000000000000000000681463c817efe7ed72ab8c346efbe282db97693c',
  ],
  data: '0x000000000000000000000000ad11a8beb98bbf61dbb1aa0f6d6f2ecd87b35afa000000000000000000000000eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee000000000000000000000000e578184bc88eb48485bba23a37b5509578d2ae3800000000000000000000000000000000000000000000000000000000000f4240000000000000000000000000000000000000000000000000000180a734ae71c300000000000000000000000000000000000000000000000000017ebe8ca92e41',
}

const GUARD = '0xC87De04e2EC1F4282dFF2933A2D58199f688fC3d'
const WALLET = '0x681463c817efe7ed72ab8c346efbe282db97693c'

function swapTx(overrides: Record<string, string | null> = {}) {
  return {
    from: WALLET,
    to: GUARD,
    input: '0x3f0bde25',
    value: '0x0',
    ...overrides,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Guard swap decoder', () => {
  it('decodes the captured USDC.e to ETH AggregatedTrade', () => {
    const decoded = decodeGuardSwap(swapTx(), { status: '0x1', logs: [USDC_ETH_LOG] })
    expect(decoded).toEqual({
      wallet: WALLET,
      recipient: WALLET,
      tokenIn: '0xad11a8beb98bbf61dbb1aa0f6d6f2ecd87b35afa',
      tokenOut: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      amountIn: 1_000_000n,
      amountOut: 422_930_608_452_035n,
    })
    const row = buildSwapLogRow({
      unixSeconds: 1_793_177_831,
      txHash: USDC_ETH_HASH,
      decoded: decoded!,
      tokenInLabel: 'USDC.e',
      tokenOutLabel: 'ETH',
      decimalsIn: 6,
      decimalsOut: 18,
      priceIn: 1,
      priceOut: 2351.45,
    })
    expect(row).toMatchObject({
      timestamp: '2026-10-28T08:57:11.000Z (2026-10-28 04:57:11 ET)',
      txHash: USDC_ETH_HASH,
      explorer: `https://explorer.hemi.xyz/tx/${USDC_ETH_HASH}`,
      wallet: WALLET,
      tokenIn: 'USDC.e',
      amountIn: '1',
      tokenOut: 'ETH',
      amountOut: '0.000422930608452035',
      usdValue: '1.00',
    })
  })

  it('requires native ETH in to match tx.value', () => {
    const nativeLog: GuardLog = {
      address: GUARD,
      topics: [
        AGGREGATED_TRADE_TOPIC,
        '0x0000000000000000000000000000000000000000000000000000000000001de0',
        '0x0000000000000000000000008df2b4f92ac486c7ab5812726094121dc733dc78',
      ],
      data: '0x000000000000000000000000eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee000000000000000000000000d3599ae62ee280709a22268a46d23164214e345b000000000000000000000000e578184bc88eb48485bba23a37b5509578d2ae380000000000000000000000000000000000000000000000000001c6bf5263400000000000000000000000000000000000000000000000000010ac332f28a9423b0000000000000000000000000000000000000000000000001096fa10c08af5a4',
    }
    const decoded = decodeGuardSwap(swapTx({ value: '0x1c6bf52634000' }), { status: '0x1', logs: [nativeLog] })
    expect(decoded?.tokenIn).toBe('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')
    expect(decoded?.amountIn).toBe(500_000_000_000_000n)
    expect(decoded?.tokenOut).toBe('0xd3599ae62ee280709a22268a46d23164214e345b')
    expect(decoded?.amountOut).toBe(1_201_391_478_239_740_475n)
    expect(decodeGuardSwap(swapTx({ value: '0x1' }), { status: '0x1', logs: [nativeLog] })).toBeNull()
  })

  it('rejects reverts, other targets, and a missing trade event', () => {
    expect(decodeGuardSwap(swapTx(), { status: '0x0', logs: [USDC_ETH_LOG] })).toBeNull()
    expect(decodeGuardSwap(swapTx({ to: WALLET }), { status: '0x1', logs: [USDC_ETH_LOG] })).toBeNull()
    expect(decodeGuardSwap(swapTx({ input: '0x095ea7b3' }), { status: '0x1', logs: [USDC_ETH_LOG] })).toBeNull()
    expect(decodeGuardSwap(swapTx(), { status: '0x1', logs: [] })).toBeNull()
    expect(decodeGuardSwap(swapTx(), { status: '0x1', logs: [USDC_ETH_LOG, USDC_ETH_LOG] })).toBeNull()
  })

  it('formats an Eastern timestamp and ERC-20 symbol returns', () => {
    expect(formatSwapTimestamp(1_793_177_831)).toBe('2026-10-28T08:57:11.000Z (2026-10-28 04:57:11 ET)')
    expect(decodeErc20Decimals('0x06')).toBe(6)
    expect(decodeErc20Decimals('0x')).toBeNull()
    const hemi = '0x' + '0'.repeat(62) + '20' + '0'.repeat(63) + '4' + '48454d49' + '0'.repeat(56)
    expect(decodeErc20Symbol(hemi)).toBe('HEMI')
    expect(decodeErc20Symbol('0x' + '48454d49' + '0'.repeat(56))).toBe('HEMI')
  })

  it('does not throw when the log endpoint fails', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', fetchMock)
    expect(() => reportConfirmedSwap(USDC_ETH_HASH)).not.toThrow()
    expect(() => reportConfirmedSwap('nope')).not.toThrow()
    await Promise.resolve()
    expect(fetchMock).toHaveBeenCalledOnce()
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(JSON.parse(String(init.body))).toEqual({ hash: USDC_ETH_HASH, chainId: 43111 })
  })
})

const LIVE = process.env.HEMI_LIVE === '1'
const LIVE_SWAPS = [
  {
    hash: USDC_ETH_HASH,
    amountIn: 1_000_000n,
    amountOut: 422_930_608_452_035n,
    tokenIn: '0xad11a8beb98bbf61dbb1aa0f6d6f2ecd87b35afa',
    tokenOut: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    timestamp: 1_793_177_831,
  },
  {
    hash: '0xcf67e4f6a925da8bf4c3d34a9d1c28d80fe85a2688b5b0d47f8c6e9a6eecd237',
    amountIn: 500_000_000_000_000n,
    amountOut: 1_201_391_478_239_740_475n,
    tokenIn: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    tokenOut: '0xd3599ae62ee280709a22268a46d23164214e345b',
    timestamp: 1_792_734_299,
  },
  {
    hash: '0x54f3859f7bab9055be75b8e22d4561160eab5b35f9d25dd6eda8c6120f629c28',
    amountIn: 19_366_252n,
    amountOut: 19_309_159n,
    tokenIn: '0xbb0d083fb1be0a9f6157ec484b6c79e0a4e31c2e',
    tokenOut: '0xad11a8beb98bbf61dbb1aa0f6d6f2ecd87b35afa',
    timestamp: 1_793_134_235,
  },
] as const

describe.skipIf(!LIVE)('live Hemi Guard swaps', () => {
  it('decodes three confirmed swaps from the Hemi RPC', async () => {
    for (const expected of LIVE_SWAPS) {
      const [tx, receipt] = await Promise.all([
        rpc('eth_getTransactionByHash', [expected.hash]),
        rpc('eth_getTransactionReceipt', [expected.hash]),
      ])
      const decoded = decodeGuardSwap(
        { from: tx.from, to: tx.to, input: tx.input, value: tx.value },
        { status: receipt.status, logs: receipt.logs },
      )
      expect(decoded).not.toBeNull()
      expect(decoded).toMatchObject({
        tokenIn: expected.tokenIn,
        tokenOut: expected.tokenOut,
        amountIn: expected.amountIn,
        amountOut: expected.amountOut,
      })
      const block = await rpc('eth_getBlockByNumber', [tx.blockNumber, false])
      expect(Number(BigInt(block.timestamp))).toBe(expected.timestamp)
      const prices = await livePrices([decoded!.tokenIn, decoded!.tokenOut])
      const row = buildSwapLogRow({
        unixSeconds: expected.timestamp,
        txHash: expected.hash,
        decoded: decoded!,
        tokenInLabel: displayToken(decoded!.tokenIn, null),
        tokenOutLabel: displayToken(decoded!.tokenOut, null),
        decimalsIn: knownToken(decoded!.tokenIn)?.decimals ?? null,
        decimalsOut: knownToken(decoded!.tokenOut)?.decimals ?? null,
        priceIn: prices[decoded!.tokenIn] ?? null,
        priceOut: prices[decoded!.tokenOut] ?? null,
      })
      expect(row?.tokenIn).toBeTruthy()
      expect(row?.amountIn).toBeTruthy()
      console.log(JSON.stringify(row))
    }
  }, 30_000)
})

async function livePrices(addresses: string[]): Promise<Record<string, number | null>> {
  const tokens = addresses.map((address) => (address.toLowerCase() === NATIVE_SENTINEL.toLowerCase() ? NATIVE_SENTINEL : address))
  const url = new URL('https://api.nordstern.finance/prices/43111')
  url.searchParams.set('token', tokens.join(','))
  const response = await fetch(url, { headers: { accept: 'application/json', referer: 'https://hemiswap.xyz' } })
  if (!response.ok) return {}
  return normalizePriceMap(await response.json())
}

async function rpc(method: string, params: unknown[]): Promise<Record<string, string> & { logs?: GuardLog[] }> {
  const response = await fetch('https://rpc.hemi.network/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'hemiswap-swaps/1.0' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const body = (await response.json()) as { result: Record<string, string> & { logs?: GuardLog[] } }
  return body.result
}
