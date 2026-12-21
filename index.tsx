import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './queryClient';
import RootErrorBoundary from './components/RootErrorBoundary';
import { forgetLegacyCartoKey } from './utils/mapStyle';
import { initInstallPromptCapture } from './utils/pwa';
import { initPwaServiceWorker } from './utils/pwaRegister';

// CARTO basemaps are gone; drop the API key an older version stored.
forgetLegacyCartoKey();

initInstallPromptCapture();
initPwaServiceWorker();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RootErrorBoundary>
        <App />
      </RootErrorBoundary>
    </QueryClientProvider>
  </React.StrictMode>
);