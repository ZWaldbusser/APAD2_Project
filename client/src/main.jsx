import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { registerSW } from 'virtual:pwa-register'
import { startRentalSync } from './services/sync'

if (import.meta.env.PROD) {
  registerSW({ onOfflineReady() { window.dispatchEvent(new Event('pwa-ready')); } });
}
startRentalSync();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
