(() => {
  "use strict";

  const inputs = {
    enabled: document.querySelector("#enabled"),
    nextVideoEnabled: document.querySelector("#nextVideoEnabled"),
    skipIntroEnabled: document.querySelector("#skipIntroEnabled"),
    nextEpisodeEnabled: document.querySelector("#nextEpisodeEnabled")
  };
  const status = document.querySelector("#status");
  const defaults = {
    enabled: true,
    nextVideoEnabled: true,
    skipIntroEnabled: true,
    nextEpisodeEnabled: true
  };

  function render(settings) {
    for (const key of Object.keys(defaults)) {
      inputs[key].checked = settings[key] !== false;
    }
    status.textContent =
      `YouTube スキップ: ${inputs.enabled.checked ? "ON" : "OFF"} / 次の動画: ${inputs.nextVideoEnabled.checked ? "ON" : "OFF"}` +
      ` / イントロ: ${inputs.skipIntroEnabled.checked ? "ON" : "OFF"} / 次の話: ${inputs.nextEpisodeEnabled.checked ? "ON" : "OFF"}`;
  }

  function currentSettings() {
    const settings = {};
    for (const key of Object.keys(defaults)) settings[key] = inputs[key].checked;
    return settings;
  }

  chrome.storage.sync.get(defaults, render);

  for (const key of Object.keys(defaults)) {
    inputs[key].addEventListener("change", () => {
      chrome.storage.sync.set({ [key]: inputs[key].checked }, () => render(currentSettings()));
    });
  }
})();
