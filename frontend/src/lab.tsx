import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque/wght.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import { LabApp } from './LabApp.tsx';
import './styles.css';

/** Separate visual exploration entry. It never mounts the product client. */
const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(<LabApp />);
}
