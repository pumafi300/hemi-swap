/**
 * Decode a confirmed HemiSwap from the Nordstern AggregatorGuard receipt.
 *
 * HemiSwap sends the swap to AggregatorGuard.IceCreamSwap
 * (0xC87De04e2EC1F4282dFF2933A2D58199f688fC3d). On success the Guard emits
 * AggregatedTrade with tokenIn, tokenOut, amountIn, and the amount the
 * recipient actually received. Native ETH is the sentinel address, not WETH:
 * ETH in is tx.value, and ETH out is a balance increase (an internal call),
 * so it does not show up as an ERC-20 Transfer to the wallet. The event is
 * the Guard's own measurement of that delta.
 *
 * No npm imports. api/swaps.ts loads this file from a Vercel function.
 */
import { formatAmountInput } from './amount.js'
import { GUARD_ADDRESS, HEMI_CHAIN_ID, HEMI_EXPLORER, NATIVE_SENTINEL } from './constants.js'

/** keccak256("AggregatedTrade(uint16,address,address,address,address,uint256,uint256,uint256)") */
export const AGGREGATED_TRADE_TOPIC = '0x97d8fe5395a5423bef64e2004851e9b3f60f7848835afa581b4a0a8e84bc662d'

/** IceCreamSwap() selector. The arguments are packed after it, not ABI-encoded. */
export const ICE_CREAM_SWAP_SELECTOR = '0x3f0bde25'

const NATIVE = NATIVE_SENTINEL.toLowerCase()

/** Symbols and decimals for the tokens HemiSwap lists. Anything else is read on-chain. */
const KNOWN_TOKENS: Record<string, { symbol: string; decimals: number }> = {
  [NATIVE]: { symbol: 'ETH', decimals: 18 },
  '0x4200000000000000000000000000000000000006': { symbol: 'WETH', decimals: 18 },
  '0xad11a8beb98bbf61dbb1aa0f6d6f2ecd87b35afa': { symbol: 'USDC.e', decimals: 6 },
  '0xbb0d083fb1be0a9f6157ec484b6c79e0a4e31c2e': { symbol: 'USDT', decimals: 6 },
  '0xaa40c0c7644e0b2b224509571e10ad20d9c4ef28': { symbol: 'hemiBTC', decimals: 8 },
  '0x03c7054bcb39f7b2e5b2c7acb37583e32d70cfa3': { symbol: 'WBTC', decimals: 8 },
  '0x99e3de3817f6081b2568208337ef83295b7f591d': { symbol: 'HEMI', decimals: 18 },
  '0xd3599ae62ee280709a22268a46d23164214e345b': { symbol: 'VUSD', decimals: 18 },
}

export type GuardLog = {
  address?: string
  topics?: readonly string[]
  data?: string
}

export type GuardTx = {
  from?: string
  to?: string | null
  input?: string
  value?: string
}

export type GuardReceipt = {
  status?: string
  logs?: readonly GuardLog[]
}

export type DecodedGuardSwap = {
  wallet: string
  recipient: string
  tokenIn: string
  tokenOut: string
  amountIn: bigint
  amountOut: bigint
}

export type SwapLogRow = {
  timestamp: string
  txHash: string
  explorer: string
  wallet: string
  tokenIn: string
  amountIn: string
  tokenOut: string
  amountOut: string
  usdValue: string
}

export function knownToken(address: string): { symbol: string; decimals: number } | null {
  return KNOWN_TOKENS[address.trim().toLowerCase()] ?? null
}

export function isNativeToken(address: string): boolean {
  return address.trim().toLowerCase() === NATIVE
}

/**
 * A successful IceCreamSwap sent straight to the Guard.
 * Returns null for approvals, reverts, other contracts, and anything that did
 * not emit exactly one AggregatedTrade from the Guard.
 */
export function decodeGuardSwap(tx: GuardTx, receipt: GuardReceipt): DecodedGuardSwap | null {
  const wallet = normalizeAddress(tx.from)
  const to = normalizeAddress(tx.to)
  if (!wallet || to !== GUARD_ADDRESS.toLowerCase()) return null
  const input = tx.input ?? ''
  if (!input.toLowerCase().startsWith(ICE_CREAM_SWAP_SELECTOR)) return null
  if (!isSuccessStatus(receipt.status)) return null
  const value = parseHexQuantity(tx.value)
  if (value == null) return null

  const trades = (receipt.logs ?? []).filter(isAggregatedTrade)
  if (trades.length !== 1) return null
  const decoded = decodeTradeLog(trades[0])
  if (!decoded) return null
  if (decoded.amountIn <= 0n || decoded.amountOut <= 0n) return null
  if (isNativeToken(decoded.tokenIn) && value !== decoded.amountIn) return null

  return { wallet, ...decoded }
}

export function formatSwapTimestamp(unixSeconds: number): string | null {
  if (!Number.isInteger(unixSeconds) || unixSeconds <= 0 || unixSeconds > 10_000_000_000) return null
  const date = new Date(unixSeconds * 1000)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  const et = `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}:${pick('second')} ET`
  return `${date.toISOString()} (${et})`
}

export function displayToken(address: string, chainSymbol: string | null): string {
  const known = knownToken(address)
  if (known) return known.symbol
  const cleaned = chainSymbol ? cleanSymbol(chainSymbol) : null
  if (cleaned) return `${cleaned} (${address.toLowerCase()})`
  return address.toLowerCase()
}

export function formatTokenAmount(amount: bigint, decimals: number | null): string {
  if (decimals == null) return amount.toString()
  return formatAmountInput(amount, decimals)
}

/** Approximate notional. Prefers the sold token. Blank when neither side has a price. */
export function approximateUsd(args: {
  amountIn: bigint
  decimalsIn: number | null
  priceIn: number | null
  amountOut: bigint
  decimalsOut: number | null
  priceOut: number | null
}): string {
  const incoming = usdOf(args.amountIn, args.decimalsIn, args.priceIn)
  const outgoing = usdOf(args.amountOut, args.decimalsOut, args.priceOut)
  const value = incoming ?? outgoing
  if (value == null) return ''
  if (value >= 1) return value.toFixed(2)
  if (value >= 0.01) return value.toFixed(4)
  if (value === 0) return '0'
  return value.toFixed(6)
}

export function buildSwapLogRow(args: {
  unixSeconds: number
  txHash: string
  decoded: DecodedGuardSwap
  tokenInLabel: string
  tokenOutLabel: string
  decimalsIn: number | null
  decimalsOut: number | null
  priceIn: number | null
  priceOut: number | null
}): SwapLogRow | null {
  const timestamp = formatSwapTimestamp(args.unixSeconds)
  if (!timestamp) return null
  const hash = args.txHash.toLowerCase()
  return {
    timestamp,
    txHash: hash,
    explorer: `${HEMI_EXPLORER}/tx/${hash}`,
    wallet: args.decoded.wallet,
    tokenIn: args.tokenInLabel,
    amountIn: formatTokenAmount(args.decoded.amountIn, args.decimalsIn),
    tokenOut: args.tokenOutLabel,
    amountOut: formatTokenAmount(args.decoded.amountOut, args.decimalsOut),
    usdValue: approximateUsd({
      amountIn: args.decoded.amountIn,
      decimalsIn: args.decimalsIn,
      priceIn: args.priceIn,
      amountOut: args.decoded.amountOut,
      decimalsOut: args.decimalsOut,
      priceOut: args.priceOut,
    }),
  }
}

export function decodeErc20Decimals(hex: string | null | undefined): number | null {
  if (!hex || !/^0x[0-9a-fA-F]+$/.test(hex) || hex === '0x') return null
  try {
    const value = Number(BigInt(hex))
    if (!Number.isInteger(value) || value < 0 || value > 36) return null
    return value
  } catch {
    return null
  }
}

/** symbol() as an ABI string or as a bytes32, which some older tokens still return. */
export function decodeErc20Symbol(hex: string | null | undefined): string | null {
  if (!hex || !/^0x[0-9a-fA-F]*$/.test(hex)) return null
  const body = hex.slice(2)
  if (body.length === 0 || body.length % 2 !== 0) return null
  if (body.length === 64) return cleanSymbol(bytes32ToString(body))
  if (body.length < 192 || body.length % 64 !== 0) return null
  let offset: bigint
  let length: bigint
  try {
    offset = BigInt('0x' + body.slice(0, 64))
    length = BigInt('0x' + body.slice(64, 128))
  } catch {
    return null
  }
  if (offset !== 32n || length < 1n || length > 32n) return null
  const byteLength = Number(length)
  const data = body.slice(128, 128 + byteLength * 2)
  if (data.length !== byteLength * 2) return null
  return cleanSymbol(hexToUtf8(data))
}

export function normalizePriceMap(value: unknown): Record<string, number | null> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, number | null> = {}
  for (const [key, price] of Object.entries(value as Record<string, unknown>)) {
    out[key.toLowerCase()] = typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null
  }
  return out
}

/** Fire-and-forget. A logging failure must not surface in the swap flow. */
export function reportConfirmedSwap(hash: string): void {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash) || typeof fetch !== 'function') return
  try {
    void fetch('/api/swaps', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ hash, chainId: HEMI_CHAIN_ID }),
      keepalive: true,
    }).catch(() => {})
  } catch {
    // The swap already confirmed. Logging is optional.
  }
}

function decodeTradeLog(log: GuardLog): Omit<DecodedGuardSwap, 'wallet'> | null {
  const topics = log.topics ?? []
  const recipient = topicAddress(topics[2])
  const data = log.data ?? ''
  if (!recipient || !data.toLowerCase().startsWith('0x')) return null
  const body = data.slice(2)
  if (body.length !== 64 * 6 || !/^[0-9a-fA-F]+$/.test(body)) return null
  const tokenIn = wordAddress(body.slice(0, 64))
  const tokenOut = wordAddress(body.slice(64, 128))
  const amountIn = wordUint(body.slice(192, 256))
  const amountOut = wordUint(body.slice(256, 320))
  if (!tokenIn || !tokenOut || amountIn == null || amountOut == null) return null
  return { recipient, tokenIn, tokenOut, amountIn, amountOut }
}

function isAggregatedTrade(log: GuardLog): boolean {
  const address = normalizeAddress(log.address)
  const topic = log.topics?.[0]?.toLowerCase()
  return address === GUARD_ADDRESS.toLowerCase() && topic === AGGREGATED_TRADE_TOPIC
}

function isSuccessStatus(status: string | undefined): boolean {
  if (!status) return false
  try {
    return BigInt(status) === 1n
  } catch {
    return false
  }
}

function parseHexQuantity(value: string | undefined): bigint | null {
  if (value == null) return null
  const text = value.trim()
  if (!/^0x[0-9a-fA-F]+$/.test(text) && !/^\d+$/.test(text)) return null
  try {
    return BigInt(text)
  } catch {
    return null
  }
}

function normalizeAddress(value: string | null | undefined): string | null {
  if (!value) return null
  const text = value.trim().toLowerCase()
  return /^0x[0-9a-f]{40}$/.test(text) ? text : null
}

function topicAddress(topic: string | undefined): string | null {
  if (!topic || !/^0x[0-9a-fA-F]{64}$/.test(topic)) return null
  return '0x' + topic.slice(-40).toLowerCase()
}

function wordAddress(word: string): string | null {
  if (!/^0{24}[0-9a-fA-F]{40}$/.test(word)) return null
  return '0x' + word.slice(24).toLowerCase()
}

function wordUint(word: string): bigint | null {
  if (!/^[0-9a-fA-F]{64}$/.test(word)) return null
  try {
    return BigInt('0x' + word)
  } catch {
    return null
  }
}

function cleanSymbol(value: string): string | null {
  const trimmed = value.replace(/\u0000/g, '').trim()
  if (!/^[A-Za-z0-9.$]{1,20}$/.test(trimmed)) return null
  return trimmed
}

function bytes32ToString(word: string): string {
  return hexToUtf8(word.replace(/(00)+$/i, ''))
}

function hexToUtf8(hex: string): string {
  if (hex.length === 0 || hex.length % 2 !== 0) return ''
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return new TextDecoder().decode(bytes).replace(/\u0000/g, '').trim()
}

function usdOf(amount: bigint, decimals: number | null, price: number | null): number | null {
  if (decimals == null || price == null || !Number.isFinite(price) || price <= 0) return null
  if (amount <= 0n || decimals < 0 || decimals > 36) return null
  const scale = 10n ** BigInt(decimals)
  const whole = amount / scale
  if (whole > 10n ** 15n) return null
  const human = Number(whole) + Number(amount % scale) / Number(scale)
  const usd = human * price
  if (!Number.isFinite(usd) || usd < 0) return null
  return usd
}
