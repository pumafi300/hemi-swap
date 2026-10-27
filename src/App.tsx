import { useEffect, useState } from 'react'
import { ConnectModal, Footer, Header, Hero, Toasts } from './components/chrome'
import { PoolsPage } from './components/pools-page'
import { RouteCard } from './components/route-card'
import { SwapCard } from './components/swap-card'
import { TokenModal } from './components/token-modal'
import { TxModals } from './components/tx-modals'
import { useSwap } from './state/SwapProvider'

function usePathname(): string {
  const [path, setPath] = useState(() => window.location.pathname)
  useEffect(() => {
    const sync = () => setPath(window.location.pathname)
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  return path
}

export function App() {
  const swap = useSwap()
  const path = usePathname()
  const pools = path === '/pools' || path.startsWith('/pools/')
  useEffect(() => {
    document.body.classList.toggle('pools', pools)
    document.title = pools ? 'HemiSwap · Pools on Hemi' : 'HemiSwap · Swap on Hemi'
    return () => document.body.classList.remove('pools')
  }, [pools])
  return (
    <div className={pools ? 'app pools' : 'app'} id="app" data-connected={swap.connected ? 'true' : 'false'} data-phase={swap.phaseAttr}>
      <Header page={pools ? 'pools' : 'swap'} />
      {pools ? (
        <PoolsPage />
      ) : (
        <main className="main">
          <Hero />
          <section className="swap-col" aria-label="Swap">
            <SwapCard />
          </section>
          <aside className="route-col" aria-label="Best route">
            <RouteCard />
          </aside>
        </main>
      )}
      <Footer />
      <ConnectModal />
      <TokenModal />
      <TxModals />
      <Toasts />
    </div>
  )
}
