import { IconContext } from '@phosphor-icons/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AskHost, ToastHost } from './components/ui'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IconContext.Provider value={{ weight: 'duotone', size: 18 }}>
      <App />
      <ToastHost />
      <AskHost />
    </IconContext.Provider>
  </StrictMode>,
)
