/// <reference types="vite/client" />

declare const process: {
  env: {
    GRAPH_API_KEY?: string
  }
}

interface ImportMetaEnv {
  readonly VITE_WALLETCONNECT_PROJECT_ID?: string
}
