import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
// 글꼴은 npm 패키지로 번들한다 (오프라인 동작). whencode와 같은 셋: Inter·Pretendard / Cascadia Code
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import '@fontsource/cascadia-code/400.css'
import '@fontsource/cascadia-code/500.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/app.css'
import './styles/motion.css'
import './window-shown'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
