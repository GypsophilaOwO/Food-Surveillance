import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

const root = document.getElementById('root')!
// A deferred module runs after the entry stylesheet has loaded or failed.
// Keep the readable startup panel if the network dropped the stylesheet.
if (import.meta.env.PROD && !getComputedStyle(document.documentElement).getPropertyValue('--fs-styles-ready')) {
  const status = root.querySelector('[role="status"]')
  if (status) {
    status.setAttribute('role', 'alert')
    status.textContent = '页面样式加载失败，请检查网络后重试。'
  }
} else {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
