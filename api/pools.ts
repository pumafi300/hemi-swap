/**
 * Live Hemi pool table.
 *
 * One refresh is a handful of upstream calls, then the response is cached for
 * about five minutes. GeckoTerminal's keyless tier is roughly 10 calls/minute.
 * This module imports only extensioned local files and does not import viem.
 */
import { json, methodNotAllowed } from './nordstern.js'
import {
  BROWNFI_SUBGRAPH_ID,
  CURATED_ADDRESSES,
  assemblePools,
  balanceOfCalldata,
  decodeFeePercent,
  decodeUint,
  onChainTvlUsd,
  parseGeckoPayload,
  parseLlama,
  parseMerkl,
  selectCandidateAddresses,
  type AssembleInput,
  type GeckoPool,
  type PoolRow,
  type PoolsPayload,
} from '../src/lib/pools.js'

export const POST = methodNotAllowed
export const PUT = methodNotAllowed
export const PATCH = methodNotAllowed
export const DELETE = methodNotAllowed
export const HEAD = methodNotAllowed

const CACHE_MS = 5 * 60 * 1000
const CACHE_HEADER = 'public, s-maxage=300, stale-while-revalidate=600'
const GT_ORIGIN = 'https://api.geckoterminal.com/api/v2/networks/hemi'
const MERKL_URL = 'https://api.merkl.xyz/v4/opportunities?chainId=43111&status=LIVE&items=100'
const LLAMA_URL = 'https://yields.llama.fi/pools'
const HEMI_RPC = 'https://rpc.hemi.network/rpc'
const USER_AGENT = 'hemiswap-pools/1.0'
const FEE_SELECTOR = '0xddca3f43'
const DECIMALS_SELECTOR = '0x313ce567'

type Memory = { at: number; payload: PoolsPayload }

let memory: Memory | null = null
let lastGood: AssembleInput['lastGood'] = {}

export function resetPoolsCache(): void {
  memory = null
  lastGood = {}
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
}

function emptyPayload(partial: Partial<PoolsPayload> = {}): PoolsPayload {
  return {
    asOf: new Date().toISOString(),
    stale: false,
    pending: true,
    warning: 'Data pending',
    notes: [],
    sources: {
      volume: 'GeckoTerminal volume_usd.h24',
      tvl: 'GeckoTerminal reserve_in_usd, with on-chain, DefiLlama, and last-good fallbacks',
      fee: 'On-chain fee()',
      feeApr: '24h volume × fee ÷ TVL × 365',
      rewards: 'pending',
      brownfiFee: 'unavailable',
    },
    pools: [],
    ...partial,
  }
}

async function getJson(url: string): Promise<unknown | null> {
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(12_000),
    })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  }
}

type RpcCall = { id: number; to: string; data: string }

async function rpcBatch(calls: RpcCall[]): Promise<Map<number, string | null>> {
  const results = new Map<number, string | null>()
  if (calls.length === 0) return results
  try {
    const response = await fetch(HEMI_RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT },
      body: JSON.stringify(
        calls.map((call) => ({
          jsonrpc: '2.0',
          id: call.id,
          method: 'eth_call',
          params: [{ to: call.to, data: call.data }, 'latest'],
        })),
      ),
      signal: AbortSignal.timeout(12_000),
    })
    if (!response.ok) return results
    const body = (await response.json()) as unknown
    if (!Array.isArray(body)) return results
    for (const item of body) {
      if (!item || typeof item !== 'object') continue
      const row = item as { id?: unknown; result?: unknown }
      if (typeof row.id !== 'number') continue
      results.set(row.id, typeof row.result === 'string' ? row.result : null)
    }
  } catch {
    return results
  }
  return results
}

async function brownfiGraphFees(key: string, addresses: string[]): Promise<Record<string, number | null> | null> {
  try {
    const response = await fetch(`https://gateway.thegraph.com/api/${key}/subgraphs/id/${BROWNFI_SUBGRAPH_ID}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT },
      body: JSON.stringify({ query: '{ pools { id fee overrideFee } }' }),
      signal: AbortSignal.timeout(12_000),
    })
    if (!response.ok) return null
    const body = (await response.json()) as { data?: { pools?: { id?: string; fee?: string | number | null; overrideFee?: string | number | null }[] } }
    const map: Record<string, number | null> = {}
    for (const address of addresses) map[address] = null
    for (const pool of body.data?.pools ?? []) {
      if (!pool.id) continue
      const units = Number(pool.overrideFee || pool.fee)
      if (Number.isFinite(units) && units > 0) map[pool.id.toLowerCase()] = units / 10_000
    }
    return map
  } catch {
    return null
  }
}

function overlay(base: GeckoPool[], fresh: GeckoPool[]): Map<string, GeckoPool> {
  const map = new Map<string, GeckoPool>()
  for (const pool of base) map.set(pool.address.toLowerCase(), pool)
  for (const pool of fresh) {
    const key = pool.address.toLowerCase()
    const prev = map.get(key)
    if (!prev) {
      map.set(key, pool)
      continue
    }
    map.set(key, {
      ...prev,
      ...pool,
      dex: pool.dex ?? prev.dex,
      base: pool.base.address ? pool.base : prev.base,
      quote: pool.quote.address ? pool.quote : prev.quote,
      reserve: pool.reserve ?? prev.reserve,
      volume: pool.volume ?? prev.volume,
      created: pool.created ?? prev.created,
      basePrice: pool.basePrice ?? prev.basePrice,
      quotePrice: pool.quotePrice ?? prev.quotePrice,
    })
  }
  return map
}

function remember(pools: PoolRow[]): void {
  for (const pool of pools) {
    const prev = lastGood[pool.address] ?? { tvl: null, vol24h: null }
    lastGood[pool.address] = {
      tvl: pool.tvlSource !== 'last-good' && pool.tvl != null && pool.tvl > 0 ? pool.tvl : prev.tvl,
      vol24h: pool.volSource !== 'last-good' && pool.vol24h != null ? pool.vol24h : prev.vol24h,
    }
  }
}

export async function loadPools(): Promise<PoolsPayload> {
  const pages = await Promise.all(
    [1, 2, 3].map((page) => getJson(`${GT_ORIGIN}/pools?page=${page}&include=base_token,quote_token`)),
  )
  const discovered = pages.flatMap((page) => (page ? parseGeckoPayload(page) : []))
  const wanted = selectCandidateAddresses(discovered, CURATED_ADDRESSES, 30)
  const multi = await getJson(`${GT_ORIGIN}/pools/multi/${wanted.join(',')}?include=base_token,quote_token`)
  const merged = overlay(discovered, multi ? parseGeckoPayload(multi) : [])
  const gecko = wanted.map((address) => merged.get(address)).filter((pool): pool is GeckoPool => Boolean(pool?.dex))

  const singles: Record<string, number | null> = {}
  const zeroReserve = gecko.filter((pool) => !(pool.reserve != null && pool.reserve > 0)).slice(0, 4)
  await Promise.all(
    zeroReserve.map(async (pool) => {
      const one = await getJson(`${GT_ORIGIN}/pools/${pool.address}`)
      const parsed = one ? parseGeckoPayload(one)[0] : undefined
      singles[pool.address] = parsed?.reserve ?? null
      if (parsed?.volume != null && pool.volume == null) pool.volume = parsed.volume
    }),
  )

  const stillMissing = gecko.filter((pool) => {
    const single = singles[pool.address]
    const reserve = pool.reserve != null && pool.reserve > 0 ? pool.reserve : single != null && single > 0 ? single : null
    return reserve == null
  })

  const calls: { id: number; to: string; data: string; kind: 'fee' | 'balance' | 'decimals'; pool?: string; leg?: 'base' | 'quote' }[] = []
  let nextId = 1
  const pushCall = (to: string, data: string, kind: 'fee' | 'balance' | 'decimals', pool?: string, leg?: 'base' | 'quote') => {
    calls.push({ id: nextId, to, data, kind, pool, leg })
    nextId += 1
  }
  for (const pool of gecko) pushCall(pool.address, FEE_SELECTOR, 'fee', pool.address)
  for (const pool of stillMissing) {
    if (pool.base.address) pushCall(pool.base.address, balanceOfCalldata(pool.address), 'balance', pool.address, 'base')
    if (pool.quote.address) pushCall(pool.quote.address, balanceOfCalldata(pool.address), 'balance', pool.address, 'quote')
    if (pool.base.decimals == null && pool.base.address) pushCall(pool.base.address, DECIMALS_SELECTOR, 'decimals', pool.address, 'base')
    if (pool.quote.decimals == null && pool.quote.address) pushCall(pool.quote.address, DECIMALS_SELECTOR, 'decimals', pool.address, 'quote')
  }
  const rpc = await rpcBatch(calls.map(({ id, to, data }) => ({ id, to, data })))

  const chainFees: Record<string, number | null> = {}
  const balances: Record<string, { base?: bigint; quote?: bigint; baseDecimals?: number; quoteDecimals?: number }> = {}
  for (const call of calls) {
    const raw = rpc.get(call.id) ?? null
    if (call.kind === 'fee' && call.pool) chainFees[call.pool] = decodeFeePercent(raw)
    if (!call.pool || !call.leg) continue
    const bucket = (balances[call.pool] ??= {})
    if (call.kind === 'balance') {
      const value = decodeUint(raw)
      if (value != null) {
        if (call.leg === 'base') bucket.base = value
        else bucket.quote = value
      }
    }
    if (call.kind === 'decimals') {
      const value = decodeUint(raw)
      if (value != null && value <= 36n) {
        if (call.leg === 'base') bucket.baseDecimals = Number(value)
        else bucket.quoteDecimals = Number(value)
      }
    }
  }

  const onchainTvl: Record<string, number | null> = {}
  for (const pool of stillMissing) {
    const bucket = balances[pool.address]
    const baseDecimals = pool.base.decimals ?? bucket?.baseDecimals
    const quoteDecimals = pool.quote.decimals ?? bucket?.quoteDecimals
    if (!bucket || bucket.base == null || bucket.quote == null || baseDecimals == null || quoteDecimals == null) {
      onchainTvl[pool.address] = null
      continue
    }
    onchainTvl[pool.address] = onChainTvlUsd([
      { balance: bucket.base, decimals: baseDecimals, priceUsd: pool.basePrice, stable: pool.base.stable },
      { balance: bucket.quote, decimals: quoteDecimals, priceUsd: pool.quotePrice, stable: pool.quote.stable },
    ])
  }

  const merklBody = await getJson(MERKL_URL)
  const merklOk = Array.isArray(merklBody)
  const merklApr = merklOk ? parseMerkl(merklBody) : new Map<string, number>()

  const graphKey = process.env.GRAPH_API_KEY?.trim() || ''
  const graphFees = graphKey ? await brownfiGraphFees(graphKey, gecko.filter((pool) => pool.dex === 'brownfi').map((pool) => pool.address)) : null

  const draftFees = { ...chainFees }
  const needsLlama = gecko.some((pool) => {
    const single = singles[pool.address]
    const reserve = (pool.reserve ?? 0) > 0 ? pool.reserve : (single ?? 0) > 0 ? single : null
    return reserve == null && !(onchainTvl[pool.address] != null && onchainTvl[pool.address]! > 0)
  })
  const llama = needsLlama ? parseLlama(await getJson(LLAMA_URL)) : []

  const assembled = assemblePools({
    gecko,
    singles,
    onchainTvl,
    llama,
    chainFees: draftFees,
    graphFees,
    merklOk,
    merklApr,
    lastGood,
  })

  if (assembled.pools.length === 0) {
    return emptyPayload({
      notes: discovered.length === 0 && !multi ? ['GeckoTerminal did not return a pool list.'] : [],
      sources: {
        volume: 'GeckoTerminal volume_usd.h24',
        tvl: 'GeckoTerminal reserve_in_usd, with on-chain, DefiLlama, and last-good fallbacks',
        fee: graphFees ? 'BrownFi subgraph overrideFee, otherwise on-chain fee()' : 'On-chain fee() (BrownFi dynamic fee). Set GRAPH_API_KEY for the subgraph.',
        feeApr: '24h volume × fee ÷ TVL × 365',
        rewards: merklOk ? 'Merkl v4 opportunities chainId=43111 status=LIVE' : 'pending',
        brownfiFee: graphFees ? 'subgraph' : Object.values(chainFees).some((fee) => fee != null) ? 'chain' : 'unavailable',
      },
    })
  }

  return {
    asOf: new Date().toISOString(),
    stale: false,
    pending: false,
    warning: merklOk ? null : 'Rewards data pending. Fee APR is still shown.',
    notes: assembled.notes,
    sources: {
      volume: 'GeckoTerminal volume_usd.h24 for every DEX, including BrownFi',
      tvl: 'GeckoTerminal reserve_in_usd. A $0 reserve is treated as missing and replaced with the single-pool endpoint, on-chain balances, DefiLlama yields, then the last good value.',
      fee: graphFees
        ? 'BrownFi dynamic fee from subgraph overrideFee. Other DEXes use on-chain fee().'
        : 'On-chain fee(). BrownFi fee() is the current dynamic fee. Set GRAPH_API_KEY to read overrideFee from the BrownFi subgraph instead.',
      feeApr: '24h volume × fee ÷ TVL × 365. Missing volume, fee, or TVL stays blank.',
      rewards: merklOk ? 'Merkl v4 opportunities chainId=43111 status=LIVE, matched by pool address' : 'pending',
      brownfiFee: graphFees ? 'subgraph' : 'chain',
    },
    pools: assembled.pools,
  }
}

function withStale(payload: PoolsPayload): PoolsPayload {
  return { ...payload, stale: true, cached: true, warning: payload.warning ?? 'Showing the last good snapshot.' }
}

export async function GET(): Promise<Response> {
  try {
    const now = Date.now()
    if (memory && now - memory.at < CACHE_MS && memory.payload.pools.length > 0) {
      return json({ ...memory.payload, cached: true }, 200, CACHE_HEADER)
    }
    const payload = await loadPools()
    if (payload.pools.length > 0) {
      remember(payload.pools)
      memory = { at: now, payload }
      return json(payload, 200, CACHE_HEADER)
    }
    if (memory?.payload.pools.length) return json(withStale(memory.payload), 200, 'public, max-age=30, s-maxage=30, stale-while-revalidate=300')
    return json(payload, 200, 'no-store')
  } catch {
    if (memory?.payload.pools.length) return json(withStale(memory.payload), 200, 'public, max-age=30, s-maxage=30, stale-while-revalidate=300')
    return json(emptyPayload(), 200, 'no-store')
  }
}
