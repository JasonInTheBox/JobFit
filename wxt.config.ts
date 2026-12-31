import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'JobFit',
    description:
      'Local-first, privacy-respecting job fit evaluator and controlled application autofill assistant.',
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    permissions: ['storage', 'activeTab', 'scripting', 'sidePanel', 'alarms', 'idle'],
    // Optional host permissions are never granted by default; requested strictly
    // per-origin via chrome.permissions.request when the user opts in (HTTPS job
    // boards / cloud AI endpoints, plus loopback-only HTTP for Local Companion).
    optional_host_permissions: ['https://*/*', 'http://127.0.0.1/*', 'http://localhost/*'],
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self'",
    },
    web_accessible_resources: [],
  },
});
