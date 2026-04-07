import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { FloorplanApp } from './components/FloorplanApp'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FloorplanApp />
  </StrictMode>,
)
