import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { registerSW } from 'virtual:pwa-register';
import { router } from './app/router';
import { installStore } from './app/pwa/install-store';
import { updateStore } from './app/pwa/update-store';
// Self-hosted so the invitation renders offline and no request leaves for a font CDN.
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@fontsource-variable/fraunces/wght.css';
import '@fontsource-variable/fraunces/wght-italic.css';
import './styles/index.css';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root missing from index.html');

// Before the first render: beforeinstallprompt can fire while the invitation is still loading.
installStore.start(window.location.pathname);

createRoot(rootEl).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

// registerType is 'prompt': a new service worker waits until the user taps Reload
// in <UpdatePrompt />, which calls the updater bound here.
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh: () => updateStore.markNeedRefresh(),
  onOfflineReady: () => updateStore.markOfflineReady(),
});
updateStore.bindUpdater(updateSW);
