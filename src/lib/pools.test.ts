import { describe, expect, it } from 'vitest'
import {
  assemblePools,
  decodeFeePercent,
  feeAprPercent,
  filterPools,
  formatAsOf,
  formatUsd,
  highlightPools,
  matchLlamaTvl,
  onChainTvlUsd,
  parseGeckoPayload,
  parseMerkl,
  selectCandidateAddresses,
  sortPools,
  totalApy,
  type GeckoPool,
  type PoolRow,
} from './pools'

const HEMI = '0x99e3de3817f6081b2568208337ef83295b7f591d'
const USDT = '0xbb0d083fb1be0a9f6157ec484b6c79e0a4e31c2e'
const POOL = '0x707b525accd5ad9256245825d462a710cd2b8e74'

function token(address: string, symbol: string, name: string, decimals: number, stable = false) {
  return { address, symbol, name, decimals, stable }
}

function gecko(over: Partial<GeckoPool> = {}): GeckoPool {
  return {
    address: POOL,
    dex: 'sushi',
    name: 'HEMI / USDT 0.05%',
    reserve: 137421,
    volume: 9756.7,
    created: '2025-08-29',
    base: token(HEMI, 'HEMI', 'Hemi', 18),
    quote: token(USDT, 'USDT', 'Tether USD', 6, true),
    basePrice: 0.004558,
    quotePrice: 0.99,
    ...over,
  }
}

const baseInput = {
  singles: {},
  onchainTvl: {},
  llama: [],
  chainFees: { [POOL]: 0.05 },
  graphFees: null,
  merklOk: true,
  merklApr: { [POOL]: 46.86 },
  lastGood: {},
}

describe('pool APR math', () => {
  it('matches the HEMI/USDT fee APR example', () => {
    expect(feeAprPercent(9756.7, 0.05, 137421)).toBe(1.3)
  })

  it('treats a real zero volume as zero APR and a missing volume as blank', () => {
    expect(feeAprPercent(0, 0.3, 20525)).toBe(0)
    expect(feeAprPercent(null, 0.3, 20525)).toBeNull()
    expect(feeAprPercent(100, 0.3, null)).toBeNull()
    expect(feeAprPercent(100, null, 1000)).toBeNull()
  })

  it('adds rewards without inventing a total when the fee APR is missing', () => {
    expect(totalApy(3.7, 160.29)).toBe(163.99)
    expect(totalApy(1.3, null)).toBe(1.3)
    expect(totalApy(null, 46.86)).toBeNull()
  })

  it('decodes fee() hundredths of a bip and ignores the Algebra base-fee word', () => {
    expect(decodeFeePercent('0x70')).toBe(0.0112)
    expect(decodeFeePercent('0x1f4')).toBe(0.05)
    expect(decodeFeePercent('0xbb8')).toBe(0.3)
    expect(decodeFeePercent('0x0')).toBeNull()
    expect(decodeFeePercent('0x')).toBeNull()
  })
})

describe('pool source fallbacks', () => {
  it('reads GeckoTerminal reserves, volumes, and token metadata', () => {
    const [pool] = parseGeckoPayload({
      data: [
        {
          attributes: {
            address: POOL,
            name: 'HEMI / USDT 0.05%',
            reserve_in_usd: '0',
            volume_usd: { h24: '0' },
            pool_created_at: '2025-08-29T05:20:47Z',
            base_token_price_usd: '0.004558',
            quote_token_price_usd: '0.99',
          },
          relationships: {
            base_token: { data: { id: `hemi_${HEMI}` } },
            quote_token: { data: { id: `hemi_${USDT}` } },
            dex: { data: { id: 'sushiswap-v3-hemi' } },
          },
        },
      ],
      included: [
        { id: `hemi_${HEMI}`, type: 'token', attributes: { address: HEMI, symbol: 'HEMI', name: 'Hemi', decimals: 18 } },
        { id: `hemi_${USDT}`, type: 'token', attributes: { address: USDT, symbol: 'USDT', name: 'USDT', decimals: 6 } },
      ],
    })
    expect(pool?.reserve).toBe(0)
    expect(pool?.volume).toBe(0)
    expect(pool?.dex).toBe('sushi')
    expect(pool?.quote.name).toBe('Tether USD')
    expect(pool?.created).toBe('2025-08-29')
  })

  it('sums Merkl campaigns for one pool', () => {
    const apr = parseMerkl([
      { identifier: '0x707B525AcCd5ad9256245825D462A710cd2b8e74', apr: 40 },
      { identifier: POOL, apr: 6.863 },
      { identifier: 'not-an-address', apr: 100 },
    ])
    expect(apr.get(POOL)).toBeCloseTo(46.863)
  })

  it('replaces a $0 GeckoTerminal reserve and keeps a real $0 volume', () => {
    const zero = assemblePools({ ...baseInput, gecko: [gecko({ reserve: 0, volume: 0 })] })
    expect(zero.pools[0]?.tvlSource).toBe('missing')
    expect(zero.pools[0]?.vol24h).toBe(0)
    expect(zero.pools[0]?.feeApr).toBeNull()

    const single = assemblePools({
      ...baseInput,
      gecko: [gecko({ reserve: 0 })],
      singles: { [POOL]: 137421 },
    })
    expect(single.pools[0]?.tvlSource).toBe('geckoterminal-single')
    expect(single.pools[0]?.feeApr).toBe(1.3)
    expect(single.pools[0]?.rewardsApr).toBe(46.86)
    expect(single.pools[0]?.apy).toBe(48.16)

    const chain = assemblePools({
      ...baseInput,
      gecko: [gecko({ reserve: 0, dex: 'brownfi', name: 'hemiBTC / VUSD' })],
      chainFees: { [POOL]: 0.0112 },
      onchainTvl: { [POOL]: 259000 },
    })
    expect(chain.pools[0]?.tvlSource).toBe('onchain')
    expect(chain.pools[0]?.feeTier).toBe(0.0112)
    expect(chain.pools[0]?.feeSource).toBe('chain')

    const graph = assemblePools({
      ...baseInput,
      gecko: [gecko({ reserve: 1000, dex: 'brownfi', name: 'hemiBTC / VUSD 0.3%' })],
      chainFees: { [POOL]: 0.05 },
      graphFees: { [POOL]: 0.0112 },
    })
    expect(graph.pools[0]?.feeTier).toBe(0.0112)
    expect(graph.pools[0]?.feeSource).toBe('subgraph')

    const llama = assemblePools({
      ...baseInput,
      gecko: [gecko({ reserve: 0, volume: 100 })],
      llama: [{ project: 'sushiswap-v3', poolMeta: '0.05%', tvlUsd: 137421, tokens: [USDT, HEMI] }],
    })
    expect(llama.pools[0]?.tvlSource).toBe('defillama')
    expect(llama.pools[0]?.tvl).toBe(137421)

    const kept = assemblePools({
      ...baseInput,
      gecko: [gecko({ reserve: 0, volume: null })],
      lastGood: { [POOL]: { tvl: 71026, vol24h: 120 } },
    })
    expect(kept.pools[0]?.tvlSource).toBe('last-good')
    expect(kept.pools[0]?.volSource).toBe('last-good')
    expect(kept.pools[0]?.vol24h).toBe(120)
  })

  it('leaves rewards pending when Merkl did not answer, and zero when it did', () => {
    const pending = assemblePools({ ...baseInput, merklOk: false, gecko: [gecko()] })
    expect(pending.pools[0]?.rewardsApr).toBeNull()
    expect(pending.pools[0]?.apy).toBe(1.3)
    const none = assemblePools({ ...baseInput, merklApr: {}, gecko: [gecko()] })
    expect(none.pools[0]?.rewardsApr).toBe(0)
  })

  it('does not rank a missing TVL as zero when twenty pools have liquidity', () => {
    const rows = Array.from({ length: 21 }, (_, index) =>
      gecko({
        address: `0x${(index + 1).toString(16).padStart(40, '0')}`,
        reserve: index === 0 ? 0 : 1_000 + index,
        volume: 10,
      }),
    )
    const fees: Record<string, number> = {}
    for (const row of rows) fees[row.address] = 0.3
    const { pools } = assemblePools({ ...baseInput, chainFees: fees, merklApr: {}, gecko: rows })
    expect(pools).toHaveLength(20)
    expect(pools.some((pool) => pool.tvl == null)).toBe(false)
    expect(pools[0]?.tvl).toBe(1020)
  })

  it('prices on-chain balances and matches DefiLlama by token set plus fee', () => {
    const hemi = 14_255_133.8
    const usdt = 72_325.64
    const tvl = onChainTvlUsd([
      { balance: BigInt(Math.round(hemi * 1e6)) * 10n ** 12n, decimals: 18, priceUsd: 0.004558, stable: false },
      { balance: BigInt(Math.round(usdt * 1e6)) * 10n ** 0n, decimals: 6, priceUsd: 0.99, stable: true },
    ])
    expect(tvl).toBeGreaterThan(136_000)
    expect(tvl).toBeLessThan(137_200)
    expect(
      matchLlamaTvl(
        [{ project: 'sushiswap-v3', poolMeta: '0.05%', tvlUsd: 137421, tokens: [HEMI, USDT] }],
        [USDT, HEMI],
        0.05,
      ),
    ).toBe(137421)
    expect(matchLlamaTvl([{ project: 'sushiswap-v3', poolMeta: '0.3%', tvlUsd: 10, tokens: [HEMI, USDT] }], [HEMI, USDT], 0.05)).toBeNull()
  })

  it('keeps curated addresses ahead of the long tail so a $0 reserve is still refreshed', () => {
    const discovered = [
      gecko({ address: '0x1111111111111111111111111111111111111111', reserve: 5_000_000 }),
      gecko({ address: POOL, reserve: 0, volume: 10 }),
    ]
    const picked = selectCandidateAddresses(discovered, [POOL], 1)
    expect(picked).toEqual([POOL])
  })
})

describe('pool table behavior', () => {
  const rows: PoolRow[] = [
    {
      id: 1,
      pair: 'HEMI / USDT',
      tokens: ['HEMI', 'USDT'],
      tokenNames: ['Hemi', 'Tether USD'],
      tokenAddresses: [HEMI, USDT],
      dex: 'sushi',
      feeTier: 0.05,
      feeSource: 'chain',
      tvl: 100,
      tvlSource: 'geckoterminal',
      vol24h: 50,
      volSource: 'geckoterminal',
      feeApr: 1,
      rewardsApr: 2,
      address: POOL,
      created: '2025-08-29',
      apy: 3,
    },
    {
      id: 2,
      pair: 'hemiBTC / WETH',
      tokens: ['hemiBTC', 'WETH'],
      tokenNames: ['Hemi Bitcoin', 'Wrapped Ether'],
      tokenAddresses: ['0xaa40c0c7644e0b2b224509571e10ad20d9c4ef28', '0x4200000000000000000000000000000000000006'],
      dex: 'iziswap',
      feeTier: 0.3,
      feeSource: 'chain',
      tvl: 80,
      tvlSource: 'geckoterminal',
      vol24h: 0,
      volSource: 'geckoterminal',
      feeApr: 0,
      rewardsApr: 0,
      address: '0xf75f75d2288d75eab6a50cd4f7198f01fbf9a7ba',
      created: '2025-10-02',
      apy: 0,
    },
    {
      id: 3,
      pair: 'HEMI / VUSD',
      tokens: ['HEMI', 'VUSD'],
      tokenNames: ['Hemi', 'Vetro USD'],
      tokenAddresses: [HEMI, '0xd3599ae62ee280709a22268a46d23164214e345b'],
      dex: 'brownfi',
      feeTier: 0.2985,
      feeSource: 'chain',
      tvl: null,
      tvlSource: 'missing',
      vol24h: null,
      volSource: 'missing',
      feeApr: null,
      rewardsApr: null,
      address: '0x7e8b925b43dbb364def5e44e93e9f8fbc02cfc21',
      created: '2026-08-19',
      apy: null,
    },
  ]

  it('sorts DEX names A to Z and keeps missing numbers at the bottom', () => {
    expect(sortPools(rows, 'dex', 1).map((pool) => pool.dex)).toEqual(['brownfi', 'iziswap', 'sushi'])
    expect(sortPools(rows, 'tvl', -1).map((pool) => pool.pair)).toEqual(['HEMI / USDT', 'hemiBTC / WETH', 'HEMI / VUSD'])
    expect(sortPools(rows, 'tvl', 1)[0]?.pair).toBe('hemiBTC / WETH')
    expect(sortPools(rows, 'vol24', -1)[0]?.vol24h).toBe(50)
  })

  it('filters tokens with AND, and ETH matches WETH', () => {
    expect(filterPools(rows, '', ['ETH']).map((pool) => pool.pair)).toEqual(['hemiBTC / WETH'])
    expect(filterPools(rows, 'sushi hemi', []).map((pool) => pool.pair)).toEqual(['HEMI / USDT'])
    expect(filterPools(rows, '', ['HEMI', 'WETH'])).toEqual([])
  })

  it('picks highlights from live values and formats the snapshot time in ET', () => {
    const highlights = highlightPools(rows)
    expect(highlights.largest?.pair).toBe('HEMI / USDT')
    expect(highlights.mostVolume?.vol24h).toBe(50)
    expect(highlights.newest?.created).toBe('2026-08-19')
    expect(formatAsOf('2026-10-27T04:59:00.000Z')).toBe('Oct 27, 2026, 12:59 AM ET')
    expect(formatUsd(1_040_000)).toBe('$1.04M')
    expect(formatUsd(86_200)).toBe('$86.2K')
    expect(formatUsd(259_228)).toBe('$259K')
  })
})
