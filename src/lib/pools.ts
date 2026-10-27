/**
 * Pool aggregation and presentation math. No network and no npm imports:
 * `api/pools.ts` loads this file from a Vercel function, which runs as native ESM.
 */

export type DexKey = 'brownfi' | 'sushi' | 'iziswap' | 'oku'

export type TokenRef = {
  address: string
  symbol: string
  name: string
  decimals: number | null
  stable: boolean
}

export type GeckoPool = {
  address: string
  dex: DexKey | null
  name: string
  reserve: number | null
  volume: number | null
  created: string | null
  base: TokenRef
  quote: TokenRef
  basePrice: number | null
  quotePrice: number | null
}

export type PoolRow = {
  id: number
  pair: string
  tokens: [string, string]
  tokenNames: [string, string]
  tokenAddresses: [string, string]
  dex: DexKey
  feeTier: number | null
  feeSource: 'subgraph' | 'chain' | 'name' | 'unknown'
  tvl: number | null
  tvlSource: 'geckoterminal' | 'geckoterminal-single' | 'onchain' | 'defillama' | 'last-good' | 'missing'
  vol24h: number | null
  volSource: 'geckoterminal' | 'last-good' | 'missing'
  feeApr: number | null
  rewardsApr: number | null
  address: string
  created: string | null
  apy: number | null
}

export type LlamaPool = {
  project: string
  poolMeta: string | null
  tvlUsd: number | null
  tokens: string[]
}

export type SortKey = 'tvl' | 'vol24' | 'apy' | 'dex'

export type PoolsPayload = {
  asOf: string
  stale: boolean
  pending: boolean
  cached?: boolean
  warning: string | null
  notes: string[]
  sources: {
    volume: string
    tvl: string
    fee: string
    feeApr: string
    rewards: string
    brownfiFee: 'subgraph' | 'chain' | 'unavailable'
  }
  pools: PoolRow[]
}

export const TOKEN_FILTERS = ['hemiBTC', 'ETH', 'HEMI', 'USDC.e', 'USDT', 'VUSD', 'WBTC', 'cbBTC'] as const

export const DEXES: Record<DexKey, { name: string; kind: string; site: string; host: string }> = {
  brownfi: {
    name: 'BrownFi',
    kind: 'BrownFi CLAMM',
    site: 'https://brownfi.io',
    host: 'app.brownfi.io',
  },
  sushi: {
    name: 'SushiSwap',
    kind: 'SushiSwap V3 (concentrated)',
    site: 'https://www.sushi.com',
    host: 'sushi.com',
  },
  iziswap: {
    name: 'iZiSwap',
    kind: 'iZiSwap (iZUMi Finance)',
    site: 'https://izumi.finance',
    host: 'izumi.finance',
  },
  oku: {
    name: 'Oku Trade',
    kind: 'Uniswap V3 via Oku',
    site: 'https://oku.trade',
    host: 'oku.trade',
  },
}

/** BrownFi CLAMM on Hemi. `overrideFee / 10000` is the current dynamic fee in percent. */
export const BROWNFI_SUBGRAPH_ID = 'D1UwhrB45geUZTNQ2QwrXwGEhk69iBESApJJzz378ZeS'

const GT_DEX: Record<string, DexKey> = {
  'brownfi-clamm-hemi': 'brownfi',
  'sushiswap-v3-hemi': 'sushi',
  'iziswap-hemi': 'iziswap',
  'oku-trade-hemi': 'oku',
}

const SYMBOL_ALIAS: Record<string, string> = {
  eth: 'ETH',
  weth: 'WETH',
  hemi: 'HEMI',
  hemibtc: 'hemiBTC',
  usdt: 'USDT',
  'usdc.e': 'USDC.e',
  usdce: 'USDC.e',
  vusd: 'VUSD',
  wbtc: 'WBTC',
  cbbtc: 'cbBTC',
  vcred: 'VCRED',
  max: 'MAX',
}

type KnownToken = { symbol: string; name: string; decimals: number; stable?: boolean }

const KNOWN: Record<string, KnownToken> = {
  '0x4200000000000000000000000000000000000006': { symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
  '0xad11a8beb98bbf61dbb1aa0f6d6f2ecd87b35afa': { symbol: 'USDC.e', name: 'USD Coin (bridged)', decimals: 6, stable: true },
  '0xbb0d083fb1be0a9f6157ec484b6c79e0a4e31c2e': { symbol: 'USDT', name: 'Tether USD', decimals: 6, stable: true },
  '0xaa40c0c7644e0b2b224509571e10ad20d9c4ef28': { symbol: 'hemiBTC', name: 'Hemi Bitcoin', decimals: 8 },
  '0x03c7054bcb39f7b2e5b2c7acb37583e32d70cfa3': { symbol: 'WBTC', name: 'Wrapped BTC', decimals: 8 },
  '0x99e3de3817f6081b2568208337ef83295b7f591d': { symbol: 'HEMI', name: 'Hemi', decimals: 18 },
  '0xd3599ae62ee280709a22268a46d23164214e345b': { symbol: 'VUSD', name: 'Vetro USD', decimals: 18, stable: true },
}

/**
 * Addresses that stay in the refresh set even when GeckoTerminal reports a $0 reserve,
 * so a live pool cannot fall out of discovery because of that quirk.
 * The table itself is still the top pools by resolved TVL, not this frozen order.
 */
export const CURATED_ADDRESSES = [
  '0x7348524b8a45106885e415d33d200a4ec0a23fae',
  '0x44b4db10a1891926f8b655944babe0cdde774b90',
  '0x707b525accd5ad9256245825d462a710cd2b8e74',
  '0xd34d0734b8d225df900f21a1ef5444adce7e4bea',
  '0xce6976fa615b4df3d2c7fdc2c2c7ed47291221da',
  '0x51109fa53e904c17daeb320d56166900e23707d3',
  '0x51e2cb4e3b37254615f17f40b8a0595e1b26890e',
  '0x344a0aac7d31ad153b5bf7b416e83f1bb8ddf14d',
  '0xf75f75d2288d75eab6a50cd4f7198f01fbf9a7ba',
  '0xe6a3c3d7b04e835c62858c4d4c8f33d87b1237c4',
  '0x6153ef0abfe8fa881a2492743dfc34ec594868d1',
  '0x95a8b611e90de2b682267e2f00c8dff71909298a',
  '0x519ce7290870ff699f7a1f7fc6aff00172f4fefc',
  '0x553d952569ffd01bc6658b3a77f3502f5d20483e',
  '0x0aa295c59f9c22867dcc59f69818ba2034939e40',
  '0xc871132b4c67a81fb416067c1a07998dc6131685',
  '0x7e8b925b43dbb364def5e44e93e9f8fbc02cfc21',
  '0x07a49ad7b894d53289df33db6e511b8815d420a1',
  '0x9dbd2bcae0766b375628313d33788b597b7166d3',
  '0x684e5ee1f5e9242c843bdca58c3c6a1dcf8761be',
]

export function canonicalSymbol(symbol: string): string {
  const cleaned = symbol.trim()
  return SYMBOL_ALIAS[cleaned.toLowerCase()] ?? cleaned
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Fee APR in percent. `feeTier` is already a percent (0.05 means 0.05%, 0.0112 means 0.0112%).
 * `vol24h * (feeTier / 100) / tvl * 365 * 100`, rounded to 2 decimals.
 * A real 0 volume yields 0. Missing volume, fee, or TVL yields null so the UI can show "—".
 */
export function feeAprPercent(vol24h: number | null, feeTier: number | null, tvl: number | null): number | null {
  if (vol24h == null || feeTier == null || tvl == null || !(tvl > 0)) return null
  return round2((vol24h * (feeTier / 100) * 365 * 100) / tvl)
}

/** Total APY is the fee APR plus rewards. Pending rewards count as 0 toward the sum; a missing fee APR stays missing. */
export function totalApy(feeApr: number | null, rewardsApr: number | null): number | null {
  if (feeApr == null) return null
  return round2(feeApr + (rewardsApr ?? 0))
}

/** Uniswap/Algebra `fee()` is hundredths of a bip: 500 = 0.05%, 112 = 0.0112%. */
export function decodeFeePercent(hex: string | null | undefined): number | null {
  if (!hex || !/^0x[0-9a-fA-F]+$/.test(hex) || hex === '0x') return null
  let units: bigint
  try {
    units = BigInt(hex)
  } catch {
    return null
  }
  if (units <= 0n || units > 100_000n) return null
  return Number(units) / 10_000
}

export function formatFeeTier(fee: number): string {
  return fee.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
}

export function formatUsd(value: number): string {
  const abs = Math.abs(value)
  const sign = value < 0 ? '-' : ''
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(abs >= 1e5 ? 0 : 1)}K`
  return `${sign}$${abs.toFixed(0)}`
}

export function formatPct(value: number, digits = 2): string {
  return `${value.toFixed(digits)}%`
}

export function formatAsOf(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date)
  return `${formatted.replace(/[\u202f\u00a0]/g, ' ')} ET`
}

export function formatPoolDate(isoDate: string | null): string {
  if (!isoDate) return '—'
  const date = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

export function dexHref(dex: DexKey, address: string): string {
  if (dex === 'sushi') return `https://www.sushi.com/hemi/pool/v3/${address}`
  if (dex === 'oku') return `https://oku.trade/uniswap/liquidity/hemi/${address}`
  if (dex === 'iziswap') return 'https://izumi.finance/trade/pools'
  return 'https://app.brownfi.io/clamm/pool'
}

export function parseFeeFromName(name: string): number | null {
  const match = name.match(/(\d+(?:\.\d+)?)\s*%/)
  if (!match) return null
  const fee = Number(match[1])
  return Number.isFinite(fee) && fee > 0 ? fee : null
}

function finite(value: unknown): number | null {
  if (value == null || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

function normalizeToken(address: string, symbol: string, name: string, decimals: number | null): TokenRef {
  const known = KNOWN[address.toLowerCase()]
  if (known) {
    return {
      address,
      symbol: known.symbol,
      name: known.name,
      decimals: decimals ?? known.decimals,
      stable: Boolean(known.stable),
    }
  }
  return { address, symbol: canonicalSymbol(symbol), name: name || canonicalSymbol(symbol), decimals, stable: false }
}

function emptyToken(): TokenRef {
  return { address: '', symbol: '?', name: 'Unknown', decimals: null, stable: false }
}

export function parseGeckoPayload(payload: unknown): GeckoPool[] {
  const body = asRecord(payload)
  if (!body) return []
  const included = new Map<string, TokenRef>()
  if (Array.isArray(body.included)) {
    for (const item of body.included) {
      const row = asRecord(item)
      const attributes = asRecord(row?.attributes)
      if (!row || row.type !== 'token' || typeof row.id !== 'string' || !attributes) continue
      const address = typeof attributes.address === 'string' ? attributes.address : ''
      included.set(
        row.id,
        normalizeToken(
          address,
          typeof attributes.symbol === 'string' ? attributes.symbol : '',
          typeof attributes.name === 'string' ? attributes.name : '',
          finite(attributes.decimals),
        ),
      )
    }
  }
  const data = Array.isArray(body.data) ? body.data : body.data ? [body.data] : []
  const pools: GeckoPool[] = []
  for (const item of data) {
    const row = asRecord(item)
    const attributes = asRecord(row?.attributes)
    const relationships = asRecord(row?.relationships)
    if (!attributes) continue
    const address = typeof attributes.address === 'string' ? attributes.address.toLowerCase() : ''
    if (!/^0x[a-f0-9]{40}$/.test(address)) continue
    const dexId = asRecord(asRecord(relationships?.dex)?.data)?.id
    const volume = asRecord(attributes.volume_usd)
    const createdRaw = typeof attributes.pool_created_at === 'string' ? attributes.pool_created_at : ''
    const baseId = asRecord(asRecord(relationships?.base_token)?.data)?.id
    const quoteId = asRecord(asRecord(relationships?.quote_token)?.data)?.id
    pools.push({
      address,
      dex: typeof dexId === 'string' ? (GT_DEX[dexId] ?? null) : null,
      name: typeof attributes.name === 'string' ? attributes.name : '',
      reserve: finite(attributes.reserve_in_usd),
      volume: finite(volume?.h24),
      created: /^\d{4}-\d{2}-\d{2}/.test(createdRaw) ? createdRaw.slice(0, 10) : null,
      base: typeof baseId === 'string' ? (included.get(baseId) ?? tokenFromId(baseId)) : emptyToken(),
      quote: typeof quoteId === 'string' ? (included.get(quoteId) ?? tokenFromId(quoteId)) : emptyToken(),
      basePrice: finite(attributes.base_token_price_usd),
      quotePrice: finite(attributes.quote_token_price_usd),
    })
  }
  return pools
}

function tokenFromId(id: string): TokenRef {
  const address = id.includes('_') ? (id.split('_').pop() ?? '') : ''
  return normalizeToken(address, '', '', null)
}

/** Sums APR when several LIVE campaigns point at the same pool. */
export function parseMerkl(payload: unknown): Map<string, number> {
  const map = new Map<string, number>()
  if (!Array.isArray(payload)) return map
  for (const item of payload) {
    const row = asRecord(item)
    if (!row) continue
    const raw = typeof row.identifier === 'string' ? row.identifier : typeof row.explorerAddress === 'string' ? row.explorerAddress : ''
    if (!/^0x[a-fA-F0-9]{40}$/.test(raw)) continue
    const apr = finite(row.apr) ?? 0
    const key = raw.toLowerCase()
    map.set(key, (map.get(key) ?? 0) + apr)
  }
  return map
}

export function parseLlama(payload: unknown): LlamaPool[] {
  const body = asRecord(payload)
  const data = body && Array.isArray(body.data) ? body.data : []
  const rows: LlamaPool[] = []
  for (const item of data) {
    const row = asRecord(item)
    if (!row || String(row.chain ?? '').toLowerCase() !== 'hemi') continue
    const tokens = Array.isArray(row.underlyingTokens)
      ? row.underlyingTokens.filter((token): token is string => typeof token === 'string').map((token) => token.toLowerCase())
      : []
    rows.push({
      project: typeof row.project === 'string' ? row.project : '',
      poolMeta: typeof row.poolMeta === 'string' ? row.poolMeta : null,
      tvlUsd: finite(row.tvlUsd),
      tokens,
    })
  }
  return rows
}

export function matchLlamaTvl(rows: LlamaPool[], tokenAddresses: string[], feeTier: number | null): number | null {
  if (feeTier == null) return null
  const want = new Set(tokenAddresses.map((token) => token.toLowerCase()))
  const feeText = formatFeeTier(feeTier)
  const hit = rows.find((row) => {
    if (row.project !== 'sushiswap-v3' || row.tvlUsd == null || !(row.tvlUsd > 0)) return false
    if (row.tokens.length !== want.size || row.tokens.some((token) => !want.has(token))) return false
    const meta = (row.poolMeta ?? '').replace('%', '').trim()
    return meta === feeText || Number(meta) === feeTier
  })
  return hit?.tvlUsd ?? null
}

export function tokenAmount(balance: bigint, decimals: number): number {
  if (decimals < 0 || decimals > 36) return Number.NaN
  const base = 10n ** BigInt(decimals)
  const whole = balance / base
  const fraction = balance % base
  return Number(whole) + Number(fraction) / Number(base)
}

/** USD value of pool token balances. A leg without a price is $1 only when the token is a known stable. */
export function onChainTvlUsd(legs: { balance: bigint; decimals: number; priceUsd: number | null; stable: boolean }[]): number | null {
  if (legs.length < 2) return null
  let sum = 0
  for (const leg of legs) {
    let price = leg.priceUsd
    if (price == null || !(price > 0)) {
      if (!leg.stable) return null
      price = 1
    }
    const amount = tokenAmount(leg.balance, leg.decimals)
    if (!Number.isFinite(amount)) return null
    sum += amount * price
  }
  return sum > 0 ? sum : null
}

export function selectCandidateAddresses(discovered: GeckoPool[], curated: string[], limit = 30): string[] {
  const known = new Map<string, GeckoPool>()
  for (const pool of discovered) {
    if (!pool.dex) continue
    const key = pool.address.toLowerCase()
    const prev = known.get(key)
    if (!prev || (pool.reserve ?? 0) > (prev.reserve ?? 0)) known.set(key, pool)
  }
  const positive = [...known.values()]
    .filter((pool) => (pool.reserve ?? 0) > 0)
    .sort((a, b) => (b.reserve ?? 0) - (a.reserve ?? 0))
  const zerosWithVolume = [...known.values()].filter((pool) => !(pool.reserve && pool.reserve > 0) && (pool.volume ?? 0) > 0)
  const ordered: string[] = []
  const push = (address: string) => {
    const key = address.toLowerCase()
    if (!/^0x[a-f0-9]{40}$/.test(key) || ordered.includes(key) || ordered.length >= limit) return
    ordered.push(key)
  }
  for (const address of curated) push(address)
  for (const pool of zerosWithVolume) push(pool.address)
  for (const pool of positive) push(pool.address)
  return ordered
}

export type AssembleInput = {
  gecko: GeckoPool[]
  singles: Record<string, number | null>
  onchainTvl: Record<string, number | null>
  llama: LlamaPool[]
  chainFees: Record<string, number | null>
  graphFees: Record<string, number | null> | null
  merklOk: boolean
  merklApr: Map<string, number> | Record<string, number>
  lastGood: Record<string, { tvl: number | null; vol24h: number | null }>
  limit?: number
}

export type AssembleResult = {
  pools: PoolRow[]
  notes: string[]
}

function merklAprFor(source: AssembleInput['merklApr'], address: string): number | undefined {
  if (source instanceof Map) return source.get(address)
  return source[address]
}

function positive(value: number | null | undefined): number | null {
  return value != null && value > 0 ? value : null
}

export function assemblePools(input: AssembleInput): AssembleResult {
  const notes: string[] = []
  const drafted: PoolRow[] = []
  const seen = new Set<string>()
  for (const pool of input.gecko) {
    if (!pool.dex) continue
    const address = pool.address.toLowerCase()
    if (seen.has(address)) continue
    seen.add(address)
    const pair = `${pool.base.symbol} / ${pool.quote.symbol}`
    let tvl = positive(pool.reserve)
    let tvlSource: PoolRow['tvlSource'] = tvl != null ? 'geckoterminal' : 'missing'
    if (tvl == null) {
      const single = positive(input.singles[address])
      if (single != null) {
        tvl = single
        tvlSource = 'geckoterminal-single'
        notes.push(`${pair}: GeckoTerminal reserve was $0; used the single-pool reserve.`)
      }
    }
    if (tvl == null) {
      const chain = positive(input.onchainTvl[address])
      if (chain != null) {
        tvl = chain
        tvlSource = 'onchain'
        notes.push(`${pair}: GeckoTerminal reserve was $0; used on-chain balances.`)
      }
    }
    let feeTier: number | null = null
    let feeSource: PoolRow['feeSource'] = 'unknown'
    const graphFee = input.graphFees ? positive(input.graphFees[address]) : null
    const chainFee = positive(input.chainFees[address])
    if (pool.dex === 'brownfi' && graphFee != null) {
      feeTier = graphFee
      feeSource = 'subgraph'
    } else if (chainFee != null) {
      feeTier = chainFee
      feeSource = 'chain'
    } else if (pool.dex !== 'brownfi') {
      const named = parseFeeFromName(pool.name)
      if (named != null) {
        feeTier = named
        feeSource = 'name'
      }
    }
    if (tvl == null) {
      const llama = matchLlamaTvl(input.llama, [pool.base.address, pool.quote.address], feeTier)
      if (llama != null) {
        tvl = llama
        tvlSource = 'defillama'
        notes.push(`${pair}: GeckoTerminal reserve was $0; used DefiLlama yields.`)
      }
    }
    if (tvl == null) {
      const previous = positive(input.lastGood[address]?.tvl)
      if (previous != null) {
        tvl = previous
        tvlSource = 'last-good'
        notes.push(`${pair}: GeckoTerminal reserve was $0; kept the last good TVL.`)
      }
    }
    let vol24h = pool.volume
    let volSource: PoolRow['volSource'] = vol24h != null ? 'geckoterminal' : 'missing'
    if (vol24h == null) {
      const previous = input.lastGood[address]?.vol24h
      if (previous != null) {
        vol24h = previous
        volSource = 'last-good'
        notes.push(`${pair}: 24h volume was missing; kept the last good volume.`)
      }
    }
    const rewardsApr = input.merklOk ? round2(merklAprFor(input.merklApr, address) ?? 0) : null
    const feeApr = feeAprPercent(vol24h, feeTier, tvl)
    drafted.push({
      id: 0,
      pair,
      tokens: [pool.base.symbol, pool.quote.symbol],
      tokenNames: [pool.base.name, pool.quote.name],
      tokenAddresses: [pool.base.address, pool.quote.address],
      dex: pool.dex,
      feeTier,
      feeSource,
      tvl,
      tvlSource,
      vol24h,
      volSource,
      feeApr,
      rewardsApr,
      address,
      created: pool.created,
      apy: totalApy(feeApr, rewardsApr),
    })
  }
  const limit = input.limit ?? 20
  const ranked = drafted.filter((pool) => pool.tvl != null && pool.tvl > 0).sort((a, b) => (b.tvl ?? 0) - (a.tvl ?? 0))
  const unknown = drafted.filter((pool) => !(pool.tvl != null && pool.tvl > 0))
  const chosen = (ranked.length >= limit ? ranked.slice(0, limit) : [...ranked, ...unknown].slice(0, limit)).map((pool, index) => ({
    ...pool,
    id: index + 1,
  }))
  return { pools: chosen, notes }
}

export function filterPools(pools: PoolRow[], query: string, tokens: string[]): PoolRow[] {
  const words = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  return pools.filter((pool) => {
    const symbols = pool.tokens.flatMap((symbol) => (symbol === 'WETH' ? ['WETH', 'ETH'] : [symbol]))
    if (tokens.length > 0 && !tokens.every((token) => symbols.includes(token))) return false
    if (words.length === 0) return true
    const dex = DEXES[pool.dex]
    const hay = `${pool.pair} ${pool.tokens[1]}/${pool.tokens[0]} ${pool.tokenNames.join(' ')} ${dex.name} ${dex.kind} ${pool.feeTier ?? ''}% ${pool.address}`.toLowerCase()
    return words.every((word) => hay.includes(word.replace(/^\/|\/$/g, '')))
  })
}

function compareNumbers(left: number | null, right: number | null, direction: number): number {
  if (left == null && right == null) return 0
  if (left == null) return 1
  if (right == null) return -1
  return (right - left) * -direction
}

export function sortPools(pools: PoolRow[], sort: SortKey, direction: number): PoolRow[] {
  const copy = pools.slice()
  copy.sort((a, b) => {
    if (sort === 'dex') {
      const byName = DEXES[a.dex].name.localeCompare(DEXES[b.dex].name, 'en', { sensitivity: 'base' }) * direction
      if (byName !== 0) return byName
      return compareNumbers(a.tvl, b.tvl, -1)
    }
    const key = sort === 'vol24' ? 'vol24h' : sort === 'apy' ? 'apy' : 'tvl'
    return compareNumbers(a[key], b[key], direction)
  })
  return copy
}

export function heroStats(pools: PoolRow[]) {
  const tvlRows = pools.filter((pool) => pool.tvl != null)
  const volRows = pools.filter((pool) => pool.vol24h != null)
  const withApy = pools.filter((pool) => pool.apy != null)
  const top = withApy.reduce<PoolRow | null>((best, pool) => (best == null || (pool.apy ?? 0) > (best.apy ?? 0) ? pool : best), null)
  return {
    tvl: tvlRows.reduce((sum, pool) => sum + (pool.tvl ?? 0), 0),
    vol: volRows.reduce((sum, pool) => sum + (pool.vol24h ?? 0), 0),
    dexCount: new Set(pools.map((pool) => pool.dex)).size,
    tokenCount: new Set(pools.flatMap((pool) => pool.tokens)).size,
    volCount: volRows.length,
    top,
  }
}

export function highlightPools(pools: PoolRow[]) {
  const byTvl = pools.filter((pool) => pool.tvl != null).sort((a, b) => (b.tvl ?? 0) - (a.tvl ?? 0))[0] ?? null
  const byApy = pools.filter((pool) => pool.apy != null).sort((a, b) => (b.apy ?? 0) - (a.apy ?? 0))[0] ?? null
  const byVol = pools.filter((pool) => pool.vol24h != null).sort((a, b) => (b.vol24h ?? 0) - (a.vol24h ?? 0))[0] ?? null
  const byCreated = pools
    .filter((pool) => pool.created)
    .sort((a, b) => (b.created ?? '').localeCompare(a.created ?? ''))[0] ?? null
  return { largest: byTvl, highestApy: byApy, mostVolume: byVol, newest: byCreated }
}

export function balanceOfCalldata(holder: string): string {
  const address = holder.toLowerCase().replace(/^0x/, '').padStart(64, '0')
  return `0x70a08231${address}`
}

export function decodeUint(hex: string | null | undefined): bigint | null {
  if (!hex || !/^0x[0-9a-fA-F]+$/.test(hex) || hex === '0x') return null
  try {
    return BigInt(hex)
  } catch {
    return null
  }
}
