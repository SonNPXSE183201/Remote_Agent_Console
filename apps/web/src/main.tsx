import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import { initAuth } from './api/client'
import App from './App'

async function start() {
  const hasPairingCode=()=>/(?:^#|&)token=[^&]+/.test(location.hash)
  const pairing=location.pathname==='/connect' && hasPairingCode()
  try {
    initAuth()
    if(pairing) history.replaceState(null,'','/')
  } catch {
    history.replaceState(null,'','/connect?invalid=1')
  }
  // Opening a pairing link in the same tab may only change the fragment.
  window.addEventListener('hashchange',()=>{
    if(hasPairingCode())location.reload()
  })
  if (import.meta.env.DEV && localStorage.getItem('rac.mock')==='1') {
    const { installMock } = await import('./dev/mock')
    installMock()
  }
  createRoot(document.getElementById('root')!).render(<BrowserRouter><App/></BrowserRouter>)
}
void start()
