/* Installs the offline service worker in browsers (Android, desktop Chrome and Edge, iOS Safari).
 * The Windows app runs inside WebView2 with its own files, so registration is skipped there. */
(function () {
  'use strict';

  const isWindowsHost = Boolean(window.chrome && window.chrome.webview);
  const isSecureOrigin = window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';

  if (isWindowsHost || !('serviceWorker' in navigator) || !isSecureOrigin) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => {
      console.warn('Offline support is unavailable: ' + err.message);
    });
  });
})();
