/**
 * Record one confirmed Hemi swap.
 *
 * The browser posts the tx hash after the receipt succeeds. This function
 * checks the hash on Hemi, refuses anything that is not a successful
 * IceCreamSwap to the Nordstern Guard, and appends the row to a Google Sheet
 * through an Apps Script web app. Missing env vars are a no-op so a swap
 * never depends on the log.
 *
 * Imports only extensioned local files and does not import viem. The project
 * is `"type": "module"`, and Vercel loads this file as native ESM.
 */
import { json, methodNotAllowed } from './nordstern.js'
import { HEMI_CHAIN_ID, HEMI_RPC_URL, NATIVE_SENTINEL, NORDSTERN_ORIGIN } from '../src/lib/constants.js'
import {
  buildSwapLogRow,
  decodeErc20Decimals,
  decodeErc20Symbol,
  decodeGuardSwap,
  displayToken,
  isNativeToken,
  knownToken,
  normalizePriceMap,
  type DecodedGuardSwap,
  type GuardReceipt,
  type GuardTx,
} from '../src/lib/swap-log.js'

export const GET = methodNotAllowed
export const PUT = methodNotAllowed
export const PATCH = methodNotAllowed
export const DELETE = methodNotAllowed
export const HEAD = methodNotAllowed

const WINDOW_MS = 60_000
const MAX_PER_WINDOW = 30
const REMEMBERED_HASHES = 1_000
const USER_AGENT = 'hemiswap-swaps/1.0'
const DECIMALS_SELECTOR = '0x313ce567'
const SYMBOL_SELECTOR = '0x95d89b41'

const buckets = new Map<string, { count: number; resetAt: number }>()
const logged = new Set<string>()
const loggedOrder: string[] = []

export function resetSwapLogState(): void {
  buckets.clear()
  logged.clear()
  loggedOrder.length = 0
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
}

export async function POST(request: Request): Promise<Response> {
  try {
    if (!allow(clientIp(request))) {
      return json({ logged: false, error: 'Too many requests.' }, 429)
    }

    const raw = await request.text()
    if (raw.length > 2_048) return json({ logged: false, error: 'Invalid request.' }, 400)
    const parsed = parseBody(raw)
    if (!parsed.ok) return json({ logged: false, error: parsed.error }, 400)

    const webhook = readWebhook()
    if (!webhook) return json({ logged: false }, 200)

    const hash = parsed.hash
    if (logged.has(hash)) return json({ logged: true, duplicate: true }, 200)

    const verified = await verifySwap(hash)
    if (!verified.ok) return json({ logged: false, error: verified.error }, verified.status)

    const [tokenIn, tokenOut, prices] = await Promise.all([
      tokenMeta(verified.decoded.tokenIn),
      tokenMeta(verified.decoded.tokenOut),
      fetchPrices([verified.decoded.tokenIn, verified.decoded.tokenOut]),
    ])
    const row = buildSwapLogRow({
      unixSeconds: verified.timestamp,
      txHash: hash,
      decoded: verified.decoded,
      tokenInLabel: displayToken(verified.decoded.tokenIn, tokenIn.symbol),
      tokenOutLabel: displayToken(verified.decoded.tokenOut, tokenOut.symbol),
      decimalsIn: tokenIn.decimals,
      decimalsOut: tokenOut.decimals,
      priceIn: prices[verified.decoded.tokenIn] ?? null,
      priceOut: prices[verified.decoded.tokenOut] ?? null,
    })
    if (!row) return json({ logged: false, error: 'Could not format the swap.' }, 502)

    const posted = await postWebhook(webhook, row)
    if (!posted) return json({ logged: false, error: 'Swap log webhook failed.' }, 502)
    remember(hash)
    return json({ logged: true, duplicate: posted.duplicate }, 200)
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Swap log failed.'
    return json({ logged: false, error: 'Could not record the swap.', detail }, 500)
  }
}

type Webhook = { url: string; secret: string }

function readWebhook(): Webhook | null {
  const url = process.env.SWAP_LOG_WEBHOOK_URL?.trim() ?? ''
  const secret = process.env.SWAP_LOG_SECRET?.trim() ?? ''
  if (!url || !secret) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return null
    return { url: parsed.toString(), secret }
  } catch {
    return null
  }
}

function parseBody(raw: string): { ok: true; hash: string } | { ok: false; error: string } {
  let body: unknown
  try {
    body = JSON.parse(raw) as unknown
  } catch {
    return { ok: false, error: 'Invalid request.' }
  }
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid request.' }
  const row = body as Record<string, unknown>
  const hash = typeof row.hash === 'string' ? row.hash.trim().toLowerCase() : ''
  if (!/^0x[0-9a-f]{64}$/.test(hash)) return { ok: false, error: 'Invalid transaction hash.' }
  const chainId = typeof row.chainId === 'number' ? row.chainId : Number(row.chainId)
  if (chainId !== HEMI_CHAIN_ID) return { ok: false, error: 'Invalid chain id.' }
  return { ok: true, hash }
}

type Verified =
  | { ok: true; decoded: DecodedGuardSwap; timestamp: number }
  | { ok: false; status: number; error: string }

async function verifySwap(hash: string): Promise<Verified> {
  const [tx, receipt] = await Promise.all([
    rpc<GuardTx & { blockNumber?: string | null; hash?: string; data?: string }>('eth_getTransactionByHash', [hash]),
    rpc<GuardReceipt>('eth_getTransactionReceipt', [hash]),
  ])
  if (!tx.ok || !receipt.ok) {
    if (!tx.ok && tx.missing) return { ok: false, status: 400, error: 'Transaction not found.' }
    return { ok: false, status: 502, error: 'Hemi RPC is unreachable.' }
  }
  if (!tx.result.blockNumber || tx.result.blockNumber === '0x' || tx.result.blockNumber === '0x0') {
    return { ok: false, status: 400, error: 'Transaction is not confirmed.' }
  }
  const decoded = decodeGuardSwap(
    {
      from: tx.result.from,
      to: tx.result.to,
      input: tx.result.input ?? tx.result.data,
      value: tx.result.value,
    },
    receipt.result,
  )
  if (!decoded) return { ok: false, status: 400, error: 'Not a successful Guard swap.' }

  const block = await rpc<{ timestamp?: string }>('eth_getBlockByNumber', [tx.result.blockNumber, false])
  if (!block.ok || block.result.timestamp == null) return { ok: false, status: 502, error: 'Hemi RPC is unreachable.' }
  let timestamp = NaN
  try {
    timestamp = Number(BigInt(block.result.timestamp))
  } catch {
    timestamp = NaN
  }
  if (!Number.isInteger(timestamp)) return { ok: false, status: 502, error: 'Hemi RPC is unreachable.' }
  return { ok: true, decoded, timestamp }
}

async function tokenMeta(address: string): Promise<{ symbol: string | null; decimals: number | null }> {
  const known = knownToken(address)
  if (known) return known
  if (isNativeToken(address)) return { symbol: 'ETH', decimals: 18 }
  const [decimalsHex, symbolHex] = await Promise.all([
    ethCall(address, DECIMALS_SELECTOR),
    ethCall(address, SYMBOL_SELECTOR),
  ])
  return {
    decimals: decodeErc20Decimals(decimalsHex),
    symbol: decodeErc20Symbol(symbolHex),
  }
}

async function fetchPrices(addresses: string[]): Promise<Record<string, number | null>> {
  const tokens = [...new Set(addresses.map((address) => (isNativeToken(address) ? NATIVE_SENTINEL : address)))]
  try {
    const url = new URL(`${NORDSTERN_ORIGIN}/prices/${HEMI_CHAIN_ID}`)
    url.searchParams.set('token', tokens.join(','))
    const response = await fetch(url.toString(), {
      headers: { accept: 'application/json', referer: 'https://hemiswap.xyz', 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(6_000),
    })
    if (!response.ok) return {}
    return normalizePriceMap(await response.json())
  } catch {
    return {}
  }
}

async function postWebhook(webhook: Webhook, row: ReturnType<typeof buildSwapLogRow>): Promise<{ duplicate: boolean } | null> {
  if (!row) return null
  const payload = JSON.stringify({ secret: webhook.secret, ...row })
  let response: Response
  try {
    response = await fetch(webhook.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT },
      body: payload,
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    })
  } catch {
    return null
  }

  if (response.status >= 300 && response.status < 400) {
    const next = redirectTarget(webhook.url, response.headers.get('location'))
    if (!next) return null
    try {
      response = await fetch(next, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT },
        body: payload,
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
      })
    } catch {
      return null
    }
  }

  if (!response.ok) return null
  try {
    const body = (await response.json()) as { ok?: unknown; duplicate?: unknown }
    if (body.ok !== true) return null
    return { duplicate: body.duplicate === true }
  } catch {
    return null
  }
}

/** Apps Script answers a POST with 302. Replay it only onto Google's script hosts. */
function redirectTarget(from: string, location: string | null): string | null {
  if (!location) return null
  let url: URL
  try {
    url = new URL(location, from)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.hostname !== 'script.google.com' && url.hostname !== 'script.googleusercontent.com') return null
  return url.toString()
}

async function ethCall(to: string, data: string): Promise<string | null> {
  const result = await rpc<string>('eth_call', [{ to, data }, 'latest'])
  return result.ok && typeof result.result === 'string' ? result.result : null
}

type RpcOutcome<T> = { ok: true; result: T } | { ok: false; missing: boolean }

async function rpc<T>(method: string, params: unknown[]): Promise<RpcOutcome<T>> {
  try {
    const response = await fetch(HEMI_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) return { ok: false, missing: false }
    const body = (await response.json()) as { result?: T | null; error?: unknown }
    if (body.error != null) return { ok: false, missing: false }
    if (body.result == null) return { ok: false, missing: true }
    return { ok: true, result: body.result }
  } catch {
    return { ok: false, missing: false }
  }
}

function allow(ip: string): boolean {
  const now = Date.now()
  if (buckets.size > 5_000) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key)
    }
  }
  const bucket = buckets.get(ip)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(ip, { count: 1, resetAt: now + WINDOW_MS })
    return true
  }
  if (bucket.count >= MAX_PER_WINDOW) return false
  bucket.count += 1
  return true
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? ''
  const ip = forwarded || request.headers.get('x-real-ip')?.trim() || 'unknown'
  return ip.slice(0, 80)
}

function remember(hash: string): void {
  if (logged.has(hash)) return
  logged.add(hash)
  loggedOrder.push(hash)
  if (loggedOrder.length > REMEMBERED_HASHES) {
    const oldest = loggedOrder.shift()
    if (oldest) logged.delete(oldest)
  }
}
