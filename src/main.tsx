import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary
    fallbackTitle="BriefReady ran into an unexpected display error"
    fallbackDescription="Your draft in this tab was preserved. Click Retry to reload the view."
    onReset={() => window.location.reload()}
  >
    <App />
  </ErrorBoundary>,
);
