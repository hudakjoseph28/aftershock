importScripts("client.js");
chrome.runtime.onMessage.addListener(({ root, path, body }, sender, reply) => {
  if (!sender.tab) return;
  chrome.storage.local
    .get({ base: aftershockClient.base })
    .then(({ base }) => {
      if (base !== root) throw Error("API changed");
      return aftershockClient.request(base, path, body);
    })
    .then(reply, (e) => reply({ error: e.message }));
  return true;
});

// Keep cross-origin streams in the extension origin, away from host-page CORS.
chrome.runtime.onConnect.addListener((port) => {
  if (!port.sender?.tab || port.name !== "sell-alerts") return;
  const controller = new AbortController();
  port.onDisconnect.addListener(() => controller.abort());
  port.onMessage.addListener(async ({ root, address, wallets, cursor }) => {
    const { base } = await chrome.storage.local.get({
      base: aftershockClient.base,
    });
    if (root !== base || !Array.isArray(wallets) || wallets.length > 25) return;
    aftershockClient.watchSells(
      base,
      address,
      wallets,
      (data) => port.postMessage(data),
      controller.signal,
      cursor,
    );
  });
});
