(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SafeUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function isTrustedRequest(req, port) {
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const host = req.headers.host;
    if (!hosts.includes(host)) return false;
    // Origin-less requests are local CLI controls, not browser form requests.
    return !req.headers.origin || req.headers.origin === `http://${host}`;
  }
  function renderNextItem(document, row, item) {
    const user = document.createElement('span');
    const text = document.createElement('span');
    user.className = 'nextUser';
    text.className = 'nextText';
    user.textContent = `@${item.user || ''}`;
    text.textContent = String(item.text || '');
    row.append(user, text);
  }
  return { isTrustedRequest, renderNextItem };
});
