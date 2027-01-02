import { platform } from '@platform';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './ui/styles.css';

// 渠道的启动工作（小工具版：读平台存储、量安全区、补 polyfill）做完再渲染；启动工作出了错也照样渲染，不停在转圈
void platform.boot().catch(() => {}).then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
});
