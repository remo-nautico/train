const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  actions: ["open_app", "find_files", "open_file", "set_volume", "control_media", "control_power",
    "look_at_screen", "read_clipboard", "write_clipboard", "open_website"],
  run: (name, input) => ipcRenderer.invoke("run", name, input),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (s) => ipcRenderer.invoke("settings:save", s),
  startSpeech: () => ipcRenderer.send("speech:start"),
  stopSpeech: () => ipcRenderer.send("speech:stop"),
  sendAudio: (samples) => ipcRenderer.send("speech:audio", samples),
  onSpeech: (fn) => ipcRenderer.on("speech", (_e, data) => fn(data)),
  onHotkey: (fn) => ipcRenderer.on("hotkey", () => fn()),
});
