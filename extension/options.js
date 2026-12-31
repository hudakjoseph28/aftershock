const input = document.querySelector("input"),
  statusLine = document.querySelector("output");
chrome.storage.local
  .get({ base: aftershockClient.base })
  .then(({ base }) => (input.value = base));
document.querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const u = new URL(input.value);
    if (
      !/^https?:$/.test(u.protocol) ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      throw Error("Use an HTTP(S) base URL");
    if (!(await chrome.permissions.request({ origins: [u.origin + "/*"] })))
      throw Error("Access denied");
    await chrome.storage.local.set({ base: u.href.replace(/\/+$/, "") });
    statusLine.textContent = "Saved";
  } catch (err) {
    statusLine.textContent = err.message;
  }
};
