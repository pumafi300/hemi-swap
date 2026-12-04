/// <reference types="vite/client" />

declare const process: {
  env: {
    GRAPH_API_KEY?: string
    SWAP_LOG_WEBHOOK_URL?: string
    SWAP_LOG_SECRET?: string
    /** Set to `1` to decode live Guard swaps in the test suite. */
    HEMI_LIVE?: string
  }
}

interface ImportMetaEnv {
  readonly VITE_WALLETCONNECT_PROJECT_ID?: string
}
