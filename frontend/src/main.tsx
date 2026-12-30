import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque/wght.css';
import '@fontsource-variable/inter/wght.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import { App } from './App.tsx';
import './styles.css';

/**
 * Entry point: mounts the app into `#root`. React StrictMode is deliberately
 * not used — it double-invokes effects in development, which would open the
 * SSE stream twice and flash every page's loading state.
 */
const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(<App />);
}
