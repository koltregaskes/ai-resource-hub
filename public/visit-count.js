// Cookie-free page counts for the AI Resource Hub.
// Sends the page path and the name of the site the reader came from. Nothing else.
(() => {
  const endpoint = document.currentScript && document.currentScript.dataset.endpoint;
  if (!endpoint
      || location.origin !== 'https://theairesourcehub.com'
      || navigator.globalPrivacyControl === true
      || navigator.doNotTrack === '1'
      || navigator.webdriver) return;

  let from = '(direct)';
  try {
    if (document.referrer) {
      const host = new URL(document.referrer).hostname.toLowerCase();
      from = host === location.hostname ? '(internal)' : host.replace(/^www\./, '');
    }
  } catch {
    from = '(direct)';
  }

  fetch(endpoint, {
    method: 'POST',
    body: JSON.stringify({ p: location.pathname, r: from }),
    credentials: 'omit',
    keepalive: true,
  }).catch(() => {});
})();
