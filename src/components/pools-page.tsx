import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { shortAddress } from '../lib/address'
import {
  DEXES,
  TOKEN_FILTERS,
  dexHref,
  filterPools,
  formatAsOf,
  formatFeeTier,
  formatPct,
  formatPoolDate,
  formatUsd,
  heroStats,
  highlightPools,
  sortPools,
  type PoolRow,
  type PoolsPayload,
  type SortKey,
} from '../lib/pools'
import { useSwap } from '../state/SwapProvider'
import { HemiMark } from './hemi-mark'
import { IconExternal, IconInfo, IconSearch } from './icons'

const ICONS: Record<string, string> = {
  ETH: '/tokens/eth.svg',
  WETH: '/tokens/weth.svg',
  'USDC.e': '/tokens/usdc.svg',
  USDT: '/tokens/usdt.svg',
  hemiBTC: '/tokens/hemibtc.svg',
  WBTC: '/tokens/wbtc.svg',
  HEMI: '/tokens/hemi.svg',
  VUSD: '/tokens/vusd.svg',
  cbBTC: '/tokens/cbbtc.svg',
  VCRED: '/tokens/vcred.jpg',
}

const DEX_LOGO: Record<PoolRow['dex'], string> = {
  brownfi: '/dex/brownfi.png',
  sushi: '/dex/sushi.png',
  iziswap: '/dex/iziswap.png',
  oku: '/dex/oku.svg',
}

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'tvl', label: 'TVL' },
  { key: 'vol24', label: '24h Volume' },
  { key: 'apy', label: 'APY' },
  { key: 'dex', label: 'DEX' },
]

function readQuery(): { q: string; tokens: string[]; sort: SortKey; pool: number; tip: number } {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('sort')
  const sort: SortKey = raw === 'vol24' || raw === 'apy' || raw === 'dex' || raw === 'tvl' ? raw : 'tvl'
  return {
    q: params.get('q') ?? '',
    tokens: (params.get('tok') ?? '')
      .split(',')
      .map((token) => token.trim())
      .filter(Boolean),
    sort,
    pool: Number(params.get('pool') || 0),
    tip: Number(params.get('tip') || 0),
  }
}

function TokenFace({ symbol, large = false }: { symbol: string; large?: boolean }) {
  const icon = ICONS[symbol]
  const cls = large ? 'tokico' : 'tokico'
  if (icon) return <img className={cls} src={icon} alt="" width={large ? 44 : 28} height={large ? 44 : 28} />
  return (
    <span className="tokico tokico--letter" role="img" aria-label={symbol}>
      {symbol.slice(0, 1)}
    </span>
  )
}

function PairIcons({ pool, size = '' }: { pool: PoolRow; size?: string }) {
  return (
    <span className={`pairico ${size}`}>
      <TokenFace symbol={pool.tokens[0]} large={size === 'pairico--lg'} />
      <TokenFace symbol={pool.tokens[1]} large={size === 'pairico--lg'} />
    </span>
  )
}

function DexChip({ pool }: { pool: PoolRow }) {
  return (
    <span className="dexchip">
      <img className="dexlogo" src={DEX_LOGO[pool.dex]} alt="" width={20} height={20} />
      <span>{DEXES[pool.dex].name}</span>
    </span>
  )
}

function FeeTag({ pool }: { pool: PoolRow }) {
  if (pool.feeTier == null) {
    return pool.dex === 'brownfi' ? (
      <span className="ftag ftag--clamm" title="BrownFi CLAMM, current fee unavailable">
        CLAMM
      </span>
    ) : (
      <span className="na">—</span>
    )
  }
  const text = `${formatFeeTier(pool.feeTier)}%`
  return pool.dex === 'brownfi' ? (
    <span className="ftag ftag--clamm" title="BrownFi CLAMM, current dynamic fee">
      {text}
    </span>
  ) : (
    <span className="ftag ftag--v3">{text}</span>
  )
}

function ExtIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
  )
}

function GiftIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M12 8v13M19 12v9H5v-9M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5" />
    </svg>
  )
}

function Mini({ path, filled = false }: { path: string; filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke={filled ? 'none' : 'currentColor'} strokeWidth="2.4" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

function money(value: number | null): string {
  return value == null ? '—' : formatUsd(value)
}

function pct(value: number | null): string {
  return value == null ? '—' : formatPct(value)
}

function ApyBreakdown({ pool }: { pool: PoolRow }) {
  const rewards = pool.rewardsApr
  return (
    <>
      <div className="apytip__row">
        <span>
          <i className="dot dot--fee" />
          Fee APR
        </span>
        <b>{pct(pool.feeApr)}</b>
      </div>
      <div className="apytip__row">
        <span>
          <i className="dot dot--rew" />
          Rewards APR
        </span>
        {rewards == null ? (
          <b className="pending">
            — <em>Rewards data pending</em>
          </b>
        ) : rewards > 0 ? (
          <b>{formatPct(rewards)}</b>
        ) : (
          <b className="pending">
            0% <em>No live incentives</em>
          </b>
        )}
      </div>
      <div className="apytip__bar">
        <i style={{ flex: Math.max(pool.feeApr ?? 0, 0.0001) }} />
        {rewards != null && rewards > 0 ? <i className="rew" style={{ flex: rewards }} /> : null}
        {rewards == null ? <i className="pend" /> : null}
      </div>
      <div className="apytip__row apytip__tot">
        <span>Total APY</span>
        <b>{pct(pool.apy)}</b>
      </div>
    </>
  )
}

function aprNote(pool: PoolRow): string {
  const fee =
    pool.dex === 'brownfi'
      ? "Fee APR from GeckoTerminal 24h volume at BrownFi's current fee."
      : 'Fee APR from GeckoTerminal 24h volume.'
  const rewards =
    pool.rewardsApr == null
      ? ' Rewards data pending.'
      : pool.rewardsApr > 0
        ? ' Rewards are live Merkl incentives and can change.'
        : ' No live incentives.'
  return `${fee}${rewards} Excludes impermanent loss.`
}

function AddLink({ pool, className, children }: { pool: PoolRow; className: string; children: ReactNode }) {
  const dex = DEXES[pool.dex]
  return (
    <a
      className={className}
      href={dexHref(pool.dex, pool.address)}
      target="_blank"
      rel="noopener noreferrer"
      title={`Opens ${dex.host} in a new tab. You'll leave HemiSwap.`}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </a>
  )
}

export function PoolsPage() {
  const swap = useSwap()
  const initial = useRef(readQuery())
  const [query, setQuery] = useState(initial.current.q)
  const [tokens, setTokens] = useState<string[]>(initial.current.tokens)
  const [sort, setSort] = useState<SortKey>(initial.current.sort)
  const [direction, setDirection] = useState(initial.current.sort === 'dex' ? 1 : -1)
  const [drawerId, setDrawerId] = useState<number | null>(null)
  const [tipId, setTipId] = useState<number | null>(initial.current.tip || null)
  const [copied, setCopied] = useState(false)
  const tipRef = useRef<HTMLDivElement>(null)
  const opened = useRef(false)

  const poolsQuery = useQuery({
    queryKey: ['hemi-pools'],
    queryFn: async (): Promise<PoolsPayload> => {
      const response = await fetch('/api/pools')
      const body = (await response.json()) as PoolsPayload
      if (!response.ok || !body || !Array.isArray(body.pools)) throw new Error('Data pending')
      return body
    },
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  })

  const data = poolsQuery.data
  const pools = data?.pools ?? []
  const rows = useMemo(() => sortPools(filterPools(pools, query, tokens), sort, direction), [pools, query, tokens, sort, direction])
  const stats = useMemo(() => heroStats(pools), [pools])
  const highlights = useMemo(() => highlightPools(pools), [pools])
  const drawer = pools.find((pool) => pool.id === drawerId) ?? null
  const tipPool = pools.find((pool) => pool.id === tipId) ?? null
  const asOf = data?.asOf ? formatAsOf(data.asOf) : null

  useEffect(() => {
    if (!pools.length || opened.current) return
    opened.current = true
    if (initial.current.pool) setDrawerId(initial.current.pool)
  }, [pools])

  useEffect(() => {
    document.body.classList.toggle('modal-open', drawer != null)
    return () => document.body.classList.remove('modal-open')
  }, [drawer])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setDrawerId(null)
        setTipId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const tip = tipRef.current
    if (!tip || tipId == null) return
    const anchor = document.querySelector<HTMLElement>(`.apy[data-apy="${tipId}"]`)
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const width = tip.offsetWidth
    const height = tip.offsetHeight
    let left = rect.left + rect.width / 2 - width / 2
    left = Math.max(10, Math.min(left, window.innerWidth - width - 10))
    let top = rect.top - height - 10
    if (top < 10) top = rect.bottom + 10
    tip.style.left = `${left}px`
    tip.style.top = `${top}px`
  }, [tipId, rows, data])

  function chooseSort(next: SortKey, fromHeader: boolean) {
    if (fromHeader && sort === next) setDirection((value) => value * -1)
    else {
      setSort(next)
      setDirection(next === 'dex' ? 1 : -1)
    }
  }

  function toggleToken(token: string) {
    if (!token) {
      setTokens([])
      return
    }
    setTokens((current) => (current.includes(token) ? current.filter((item) => item !== token) : [...current, token]))
  }

  const dexNames = [...new Set(pools.map((pool) => DEXES[pool.dex].name))]
  const pending = poolsQuery.isError || data?.pending === true
  const rankByTvl = useMemo(() => {
    const ordered = pools.slice().sort((a, b) => (b.tvl ?? -1) - (a.tvl ?? -1))
    return new Map(ordered.map((pool, index) => [pool.id, index + 1]))
  }, [pools])

  return (
    <main className="pmain">
      <section className="phero">
        <div className="phero__copy">
          <span className="eyebrow">
            <HemiMark /> Liquidity on Hemi
          </span>
          <h1>
            <span>Top pools.</span>
            <span className="out">Deep liquidity.</span>
          </h1>
          <p>
            The {pools.length || 20} largest liquidity pools on Hemi
            {dexNames.length ? ` across ${dexNames.join(', ').replace(/, ([^,]*)$/, ' and $1')}` : ''}. Compare size, volume and
            yield, then add liquidity on the DEX that runs the pool.
          </p>
        </div>
        <div className="pstats card" id="pstats">
          <Stat k="Total TVL, top 20" v={pools.length ? formatUsd(stats.tvl) : '—'} s={pools.length ? `across ${stats.dexCount} DEXes` : 'data pending'} />
          <Stat
            k="24h volume"
            v={pools.length ? formatUsd(stats.vol) : '—'}
            s={pools.length ? `actual · ${stats.volCount} pools` : 'GeckoTerminal'}
          />
          <Stat k="Pools" v={pools.length ? String(pools.length) : '—'} s={pools.length ? `${stats.tokenCount} tokens` : 'top by TVL'} />
          <Stat
            k="Top APY"
            v={stats.top ? formatPct(stats.top.apy ?? 0) : '—'}
            s={stats.top ? `${stats.top.pair} · ${DEXES[stats.top.dex].name}` : 'fee + rewards'}
          />
        </div>
      </section>

      <section className="phl" aria-label="Highlights">
        <div className="phl__head">
          <h2 className="sect-title">Highlights</h2>
          <span className="sect-sub">From the current snapshot{asOf ? ` · ${asOf}` : ''}</span>
        </div>
        <div className="phl__row" id="highlights">
          {highlights.largest ? (
            <Highlight label="Largest pool" pool={highlights.largest} big={money(highlights.largest.tvl)} sub={`TVL · ${pct(highlights.largest.apy)} APY`} icon="layers" onOpen={setDrawerId} />
          ) : null}
          {highlights.highestApy ? (
            <Highlight
              label="Highest APY"
              pool={highlights.highestApy}
              big={pct(highlights.highestApy.apy)}
              sub={`${pct(highlights.highestApy.feeApr)} fee + ${pct(highlights.highestApy.rewardsApr)} rewards`}
              icon="flame"
              tone="hl--ink"
              onOpen={setDrawerId}
            />
          ) : null}
          {highlights.mostVolume ? (
            <Highlight label="Most 24h volume" pool={highlights.mostVolume} big={money(highlights.mostVolume.vol24h)} sub={`24h · ${money(highlights.mostVolume.tvl)} TVL`} icon="chart" onOpen={setDrawerId} />
          ) : null}
          {highlights.newest ? (
            <Highlight label="Newest pool" pool={highlights.newest} big={formatPoolDate(highlights.newest.created)} sub={`${money(highlights.newest.tvl)} TVL · ${pct(highlights.newest.apy)} APY`} icon="spark" tone="hl--sand" onOpen={setDrawerId} />
          ) : null}
        </div>
      </section>

      <section className="card ptable" aria-label="Top pools">
        <div className="ptable__bar">
          <div className="ptable__title">
            <h2 className="sect-title">All pools</h2>
            <span className="ptable__count">
              {rows.length} of {pools.length || '—'}
            </span>
          </div>
          <label className="search psearch">
            <IconSearch />
            <input
              value={query}
              type="text"
              placeholder="Search pair, token or address"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        <div className="tchips tchips--tok" role="group" aria-label="Filter by token">
          <button type="button" className={tokens.length ? 'tchip' : 'tchip is-on'} onClick={() => toggleToken('')}>
            All tokens
          </button>
          {TOKEN_FILTERS.map((token) => (
            <button type="button" key={token} className={tokens.includes(token) ? 'tchip is-on' : 'tchip'} onClick={() => toggleToken(token)}>
              <img className="tokico tokico--sm" src={ICONS[token === 'ETH' ? 'WETH' : token]} alt="" width={20} height={20} />
              {token}
            </button>
          ))}
        </div>
        <div className="ptable__filters">
          <div className="sortseg" role="group" aria-label="Sort by">
            <span className="sortseg__lbl">Sort</span>
            {SORTS.map((item) => (
              <button type="button" key={item.key} className={sort === item.key ? 'is-on' : ''} onClick={() => chooseSort(item.key, false)}>
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className="ptbl" role="table" aria-label="Pools">
          <div className="ptbl__head" role="row">
            <span role="columnheader">#</span>
            <span role="columnheader">Pool</span>
            {(
              [
                ['dex', 'DEX'],
                ['tvl', 'TVL'],
                ['vol24', 'Volume 24h'],
                ['apy', 'APY'],
              ] as const
            ).map(([key, label]) => (
              <button
                type="button"
                role="columnheader"
                key={key}
                className={sort === key ? 'th-sort is-on' : 'th-sort'}
                data-sort={key}
                aria-sort={sort === key ? (direction < 0 ? 'descending' : 'ascending') : 'none'}
                onClick={() => chooseSort(key, true)}
              >
                {label}
                {sort === key ? <i>{direction < 0 ? ' ↓' : ' ↑'}</i> : null}
              </button>
            ))}
            <span role="columnheader" className="th-r">
              Opens DEX ↗
            </span>
          </div>
          <div id="prows">
            {poolsQuery.isLoading ? (
              <div className="pempty">
                <b>Loading pools…</b>
                <span>Fetching GeckoTerminal, Merkl, and on-chain fees.</span>
              </div>
            ) : pending && pools.length === 0 ? (
              <div className="pempty">
                <b>Data pending.</b>
                <span>Live pool numbers are temporarily unavailable. Nothing here is estimated.</span>
              </div>
            ) : rows.length === 0 ? (
              <div className="pempty">
                <b>No pools match.</b>
                <span>Try another token or search, or clear the filters.</span>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => {
                    setTokens([])
                    setQuery('')
                  }}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              rows.map((pool, index) => (
                <div
                  className={pool.tvl == null ? 'prow prow--unknown' : 'prow'}
                  role="row"
                  tabIndex={0}
                  key={pool.address}
                  onClick={() => setDrawerId(pool.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setDrawerId(pool.id)
                    }
                  }}
                >
                  <span className="prow__rank" role="cell">
                    {index + 1}
                  </span>
                  <span className="prow__pool" role="cell">
                    <PairIcons pool={pool} />
                    <span className="prow__pair">
                      <b>{pool.pair}</b>
                      <span>
                        <FeeTag pool={pool} />
                      </span>
                    </span>
                  </span>
                  <span className="prow__dex" role="cell">
                    <DexChip pool={pool} />
                  </span>
                  <span className="prow__num prow__tvl" role="cell" data-k="TVL">
                    {money(pool.tvl)}
                  </span>
                  <span className="prow__num prow__vol" role="cell" data-k="Vol 24h">
                    {money(pool.vol24h)}
                  </span>
                  <span className="prow__num prow__apy" role="cell" data-k="APY">
                    <span
                      className="apy"
                      data-apy={pool.id}
                      tabIndex={0}
                      onMouseEnter={() => setTipId(pool.id)}
                      onMouseLeave={() => setTipId((current) => (current === pool.id ? null : current))}
                      onFocus={() => setTipId(pool.id)}
                      onBlur={() => setTipId((current) => (current === pool.id ? null : current))}
                      onClick={(event) => event.stopPropagation()}
                    >
                      {pct(pool.apy)}
                      {pool.rewardsApr != null && pool.rewardsApr > 0 ? (
                        <i className="apy__gift" aria-label="incentivized">
                          <GiftIcon />
                        </i>
                      ) : null}
                    </span>
                    <em className="apy__sub">
                      {pool.rewardsApr == null ? 'rewards pending' : pool.rewardsApr > 0 ? 'fee + rewards' : 'fee only'}
                    </em>
                  </span>
                  <span className="prow__act" role="cell">
                    <AddLink pool={pool} className="btn btn--swap btn--ext">
                      Add liquidity{' '}
                      <span className="btn--ext__ico">
                        <ExtIcon />
                      </span>
                    </AddLink>
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <div className="pnote">
        <IconInfo />
        <div>
          <p>
            <b>{data?.stale ? 'Showing the last good snapshot.' : 'Live data.'}</b> TVL, 24h volume, fee APR and rewards APR come from
            the sources below. APY = fee APR + rewards APR. A gift marks a pool with live incentives. Hover an APY for the breakdown.
            HemiSwap does not take deposits: Add liquidity opens the DEX in a new tab.
            {data?.warning ? ` ${data.warning}` : ''}
          </p>
          <p className="pnote__src">
            {asOf ? `Updated ${asOf}. ` : ''}
            24h volume for every pool is GeckoTerminal. Fee APR = 24h volume × fee ÷ TVL × 365. A $0 GeckoTerminal reserve is treated as
            missing. BrownFi&apos;s current fee is the pool&apos;s on-chain fee()
            {data?.sources.brownfiFee === 'subgraph' ? ', or the BrownFi subgraph when GRAPH_API_KEY is set' : ''}. Rewards APR is Merkl
            on Hemi (chain 43111). {data?.notes.length ? data.notes.slice(0, 2).join(' ') : ''}
          </p>
        </div>
      </div>

      {tipPool ? (
        <div className="apytip" ref={tipRef} role="tooltip">
          <b className="apytip__title">APY breakdown</b>
          <ApyBreakdown pool={tipPool} />
          <p>{aprNote(tipPool)}</p>
        </div>
      ) : null}

      <div className={drawer ? 'drawer is-open' : 'drawer'} hidden={drawer == null}>
        <div className="drawer__scrim" onClick={() => setDrawerId(null)} />
        {drawer ? (
          <aside className="drawer__panel" role="dialog" aria-modal="true" aria-labelledby="dr-title">
            <div className="dr__head">
              <PairIcons pool={drawer} size="pairico--lg" />
              <div className="dr__ttl">
                <h3 id="dr-title">{drawer.pair}</h3>
                <div className="dr__tags">
                  <DexChip pool={drawer} />
                  <FeeTag pool={drawer} />
                  <span className="dr__rank">#{rankByTvl.get(drawer.id)} by TVL</span>
                </div>
              </div>
              <button type="button" className="tool dr__x" aria-label="Close" onClick={() => setDrawerId(null)}>
                <Mini path="M18 6 6 18M6 6l12 12" />
              </button>
            </div>
            <div className="dr__addr">
              <span className="dr__addrk">Pool</span>
              <code>{shortAddress(drawer.address)}</code>
              <button
                type="button"
                className={copied ? 'tool tool--sm is-done' : 'tool tool--sm'}
                aria-label="Copy address"
                onClick={() => {
                  void navigator.clipboard?.writeText(drawer.address)
                  setCopied(true)
                  swap.pushToast({ kind: 'info', title: 'Pool address copied' })
                  window.setTimeout(() => setCopied(false), 1200)
                }}
              >
                <Mini path="M9 9h13v13H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </button>
              <a className="dr__link" href={`https://explorer.hemi.xyz/address/${drawer.address}`} target="_blank" rel="noopener noreferrer">
                explorer.hemi.xyz <IconExternal />
              </a>
            </div>
            <div className="dr__body">
              <div className="dr__tiles">
                <div className="tile">
                  <span>TVL</span>
                  <b>{money(drawer.tvl)}</b>
                  <em>{drawer.tvl == null ? 'not available' : 'liquidity'}</em>
                </div>
                <div className="tile">
                  <span>Volume 24h</span>
                  <b>{money(drawer.vol24h)}</b>
                  <em>{drawer.vol24h == null ? 'not available' : '24h'}</em>
                </div>
                <div className="tile tile--hot">
                  <span>Total APY</span>
                  <b>{pct(drawer.apy)}</b>
                  <em>{drawer.rewardsApr == null ? 'rewards pending' : 'fee + rewards'}</em>
                </div>
                <div className="tile">
                  <span>Fee tier</span>
                  <b>{drawer.feeTier == null ? '—' : `${formatFeeTier(drawer.feeTier)}%`}</b>
                  <em>{drawer.feeTier == null ? 'not available' : drawer.dex === 'brownfi' ? 'current dynamic fee' : 'per swap'}</em>
                </div>
              </div>
              <section className="dr__sec">
                <div className="dr__sech">
                  <h4>APY breakdown</h4>
                  <span>Fee APR + Rewards APR</span>
                </div>
                <div className="apybd">
                  <ApyBreakdown pool={drawer} />
                </div>
                <p className="dr__fine">{aprNote(drawer)}</p>
              </section>
              <section className="dr__sec dr__sec--dex">
                <div className="dexcard">
                  <img className="dexlogo dexlogo--lg" src={DEX_LOGO[drawer.dex]} alt="" width={40} height={40} />
                  <span>
                    <b>{DEXES[drawer.dex].name}</b>
                    <em>
                      {DEXES[drawer.dex].kind} ·{' '}
                      <a href={DEXES[drawer.dex].site} target="_blank" rel="noopener noreferrer">
                        {DEXES[drawer.dex].site.replace('https://', '').replace('www.', '')}
                      </a>
                    </em>
                  </span>
                </div>
                <p className="dr__fine">HemiSwap doesn&apos;t take deposits. Liquidity for this pool is added on {DEXES[drawer.dex].name}.</p>
              </section>
              <section className="dr__sec dr__sec--soon">
                <span className="soon__ico">
                  <Mini path="M12 8v4l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />
                </span>
                <span>
                  <b>TVL &amp; volume history</b>
                  <em>Coming soon. Charts will appear once history data is connected.</em>
                </span>
              </section>
              <section className="dr__sec">
                <dl className="dr__dl">
                  <div>
                    <dt>DEX</dt>
                    <dd>{DEXES[drawer.dex].name}</dd>
                  </div>
                  <div>
                    <dt>Pool type</dt>
                    <dd>{DEXES[drawer.dex].kind}</dd>
                  </div>
                  <div>
                    <dt>Fee tier</dt>
                    <dd>{drawer.feeTier == null ? '— (not available)' : `${formatFeeTier(drawer.feeTier)}%`}</dd>
                  </div>
                  <div>
                    <dt>Created</dt>
                    <dd>{formatPoolDate(drawer.created)}</dd>
                  </div>
                  <div>
                    <dt>Data as of</dt>
                    <dd>{asOf ?? '—'}</dd>
                  </div>
                </dl>
              </section>
            </div>
            <div className="dr__foot">
              <AddLink pool={drawer} className="btn btn--primary btn--dcta">
                <img className="dexlogo dexlogo--btn" src={DEX_LOGO[drawer.dex]} alt="" width={24} height={24} />
                Add liquidity on {DEXES[drawer.dex].name} <ExtIcon />
              </AddLink>
              <a className="btn btn--secondary btn--dsec" href={`https://explorer.hemi.xyz/address/${drawer.address}`} target="_blank" rel="noopener noreferrer">
                Explorer <IconExternal />
              </a>
            </div>
            <p className="dr__note">
              Opens {DEXES[drawer.dex].host} in a new tab. You&apos;ll leave HemiSwap.
              <br />
              {asOf ? `Data as of ${asOf}.` : 'Data pending.'}
            </p>
          </aside>
        ) : null}
      </div>
    </main>
  )
}

function Stat({ k, v, s }: { k: string; v: string; s: string }) {
  return (
    <div className="pstat">
      <span className="pstat__k">{k}</span>
      <b className="pstat__v">{v}</b>
      <span className="pstat__s">{s}</span>
    </div>
  )
}

function Highlight({
  label,
  pool,
  big,
  sub,
  icon,
  tone = '',
  onOpen,
}: {
  label: string
  pool: PoolRow
  big: string
  sub: string
  icon: 'layers' | 'flame' | 'chart' | 'spark'
  tone?: string
  onOpen: (id: number) => void
}) {
  const path =
    icon === 'layers'
      ? 'm12 3 9 5-9 5-9-5zM3 13l9 5 9-5'
      : icon === 'flame'
        ? 'M12 2s5 4.5 5 10a5 5 0 0 1-10 0c0-2.2 1-3.8 2-5 0 2 1 3 2 3 0-3 1-6 1-8z'
        : icon === 'chart'
          ? 'M4 20V10M10 20V4M16 20v-7M22 20H2'
          : 'M12 2l2.2 6.6L21 11l-6.8 2.4L12 20l-2.2-6.6L3 11l6.8-2.4z'
  return (
    <button type="button" className={`hl ${tone}`} onClick={() => onOpen(pool.id)}>
      <span className="hl__top">
        <span className="hl__ico">
          <Mini path={path} filled={icon === 'flame' || icon === 'spark'} />
        </span>
        {label}
      </span>
      <span className="hl__pair">
        <PairIcons pool={pool} size="pairico--sm" />
        <span>{pool.pair}</span>
        <DexChip pool={pool} />
      </span>
      <b className="hl__big">{big}</b>
      <span className="hl__sub">{sub}</span>
    </button>
  )
}
