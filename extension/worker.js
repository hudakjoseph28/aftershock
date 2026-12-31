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
