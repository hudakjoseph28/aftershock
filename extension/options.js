chrome.runtime.getPlatformInfo().then(({ os }) => {
  if (os === "mac")
    document.getElementById("shortcut").textContent = "Option + Shift + A";
});
