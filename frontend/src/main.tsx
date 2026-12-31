import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { initSyncEngine } from './offline/sync-engine'
import { registerServiceWorker } from './offline/pwa'

// Offline-first boot (Novelty 8): restore the queue from IndexedDB, wire the
// online/offline listeners and drain anything a previous session left behind.
void initSyncEngine()
// PWA shell: the service worker keeps the app itself loadable with no network.
registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
