import './canvasClearGuard'
import { createRoot } from 'react-dom/client'
import { App } from './LivePreview'

createRoot(document.getElementById('root')!).render(<App />)
