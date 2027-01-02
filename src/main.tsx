import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { applyAppVariantToDocument } from './config/appVariant.ts';
import { applyTheme } from './utils/theme.ts';
import './index.css';

applyAppVariantToDocument();
applyTheme();
// "auto" theme follows the clock, so re-check when the app is reopened
document.addEventListener('visibilitychange', () => applyTheme());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
