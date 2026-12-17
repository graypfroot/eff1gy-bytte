const { app, BrowserWindow, dialog, ipcMain, net, shell } = require("electron");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { makeSaves, keep, writeSafe } = require("./saves.cjs");
const { stateOf, recoverFiles } = require("./journal.cjs");
const path = require("node:path");
const link = require("../eff1gy/electron/link.cjs");
const { answerInstalls } = require("../eff1gy/electron/install.cjs");
const { findSaves } = require("../eff1gy/electron/emulators.cjs");

const DEV = process.argv.includes("--dev");
const MAX_SAVE = 64 * 1024 * 1024;
let win = null;
let dirty = false;
let saves = null;
const readable = new Set();
const folders = new Set();
const home = () => app.getPath("userData");
const savesOf = () => (saves ??= makeSaves(path.join(home(), "save-backups")));
const hashOf = (data) => crypto.createHash("sha256").update(data).digest("hex");

function readPicked(file) {
  if (fs.statSync(file).size > MAX_SAVE) throw new Error("File is too large to be a save");
  const data = fs.readFileSync(file);
  savesOf().remember(file, data);
  return { path: file, name: path.basename(file), data: new Uint8Array(data) };
}

ipcMain.handle("save:open", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: [{ name: "Save files", extensions: ["sav", "dat", "bin", "main", "dsv", "srm", "*"] }] });
  const file = r.canceled ? null : r.filePaths[0];
  if (!file) return null;
  readable.add(file);
  return readPicked(file);
});

ipcMain.handle("save:write", (_e, file, data) => savesOf().write(file, data));

// emulator saves and console saves come through the same code eff1gy uses
ipcMain.handle("emu:scan", async (_e, extra) => {
  const dirs = Array.isArray(extra) ? extra.map(String).filter((d) => folders.has(d)) : [];
  const found = await findSaves({ home: app.getPath("home"), appData: app.getPath("appData"), extra: dirs });
  for (const f of found) readable.add(f.path);
  return found;
});
ipcMain.handle("emu:folder", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
  const dir = r.canceled ? null : r.filePaths[0];
  if (dir) folders.add(dir);
  return dir ?? null;
});
ipcMain.handle("file:read", (_e, file) => {
  if (typeof file !== "string" || !readable.has(file)) throw new Error("Bytte can only open saves you picked");
  return readPicked(file);
});
ipcMain.handle("link:find", (_e, hosts) => link.find({ hosts: Array.isArray(hosts) ? hosts.map(String) : [] }));
answerInstalls(ipcMain, net);
ipcMain.handle("link:list", (_e, host, port, code) => link.list(String(host), Number(port), String(code ?? "")));
ipcMain.handle("link:get", async (_e, host, port, id, media, code) => new Uint8Array(await link.get(String(host), Number(port), String(id), Number(media), String(code ?? ""))));
ipcMain.handle("link:put", (_e, host, port, id, media, data, code) => link.put(String(host), Number(port), String(id), Number(media), Buffer.from(data), String(code ?? "")));

ipcMain.on("app:dirty", (_e, on) => {
  dirty = !!on;
});

// a trade writes two things, so what both are about to become goes down first. if arca dies in between, the next start
// can see which half landed and finish it, or leave it alone and say so when something else touched the file since
const journal = () => path.join(home(), "trade.json");
ipcMain.handle("trade:begin", (_e, entry) => {
  if (!entry || typeof entry !== "object") throw new Error("bad trade");
  // a trade that hasn't finished yet has to be sorted out before another one starts, or its journal would get lost
  if (fs.existsSync(journal())) throw new Error("The last trade hasn't finished yet. Restart Bytte so it can sort that one out first.");
  fs.mkdirSync(home(), { recursive: true });
  writeSafe(journal(), JSON.stringify(entry));
  return true;
});
ipcMain.handle("trade:end", () => {
  fs.rmSync(journal(), { force: true });
  return true;
});

const disk = {
  read: (file) => (fs.existsSync(file) ? fs.readFileSync(file) : null),
  hash: hashOf,
  write: (file, data) => {
    keep(path.join(home(), "save-backups"), `${path.basename(file)}.`, fs.readFileSync(file));
    writeSafe(file, data);
  },
};
const fileState = (side) => stateOf(side, disk.read, disk.hash);

// a trade bytte can't sort out on its own gets moved next to the save backups, so it stops blocking new trades but nothing in it is lost
function shelve() {
  if (!fs.existsSync(journal())) return false;
  const dir = path.join(home(), "save-backups");
  fs.mkdirSync(dir, { recursive: true });
  fs.renameSync(journal(), path.join(dir, `unfinished-trade-${Date.now()}.json`));
  return true;
}
ipcMain.handle("trade:shelve", () => shelve());

// the server said a friend trade happened, so from here on it only ever gets finished, never backed out
ipcMain.handle("trade:mark", () => {
  if (!fs.existsSync(journal())) return false;
  const entry = JSON.parse(fs.readFileSync(journal(), "utf8"));
  entry.b.done = true;
  writeSafe(journal(), JSON.stringify(entry));
  return true;
});

// runs once on start. hands back what's left for the window to finish (cloud halves) and what it sorted out itself
ipcMain.handle("trade:recover", () => {
  if (!fs.existsSync(journal())) return null;
  let entry;
  try {
    entry = JSON.parse(fs.readFileSync(journal(), "utf8"));
  } catch {
    fs.rmSync(journal(), { force: true });
    return null;
  }
  if (entry.b?.kind === "cloud" || entry.b?.kind === "friend") return { kind: entry.b.kind, a: fileState(entry.a), entry };
  const r = recoverFiles(entry, disk);
  if (r.result === "stuck") shelve();
  else fs.rmSync(journal(), { force: true });
  return { kind: "files", ...r };
});

// the window finishes a cloud trade itself, these let it put the save back when the cloud half can't happen
ipcMain.handle("trade:undo", (_e) => {
  if (!fs.existsSync(journal())) return false;
  const entry = JSON.parse(fs.readFileSync(journal(), "utf8"));
  if (fileState(entry.a) !== "after") return false;
  disk.write(entry.a.path, Buffer.from(entry.a.before, "base64"));
  fs.rmSync(journal(), { force: true });
  return true;
});

// a friend trade that went through on the server but never got written here
ipcMain.handle("trade:redo", (_e) => {
  if (!fs.existsSync(journal())) return false;
  const entry = JSON.parse(fs.readFileSync(journal(), "utf8"));
  if (fileState(entry.a) !== "before") return false;
  disk.write(entry.a.path, Buffer.from(entry.a.after, "base64"));
  return true;
});

const cloudFile = () => path.join(home(), "cloud.json");
ipcMain.handle("cloud:get", () => {
  try {
    return JSON.parse(fs.readFileSync(cloudFile(), "utf8")).number ?? null;
  } catch {
    return null;
  }
});
ipcMain.handle("cloud:set", (_e, number) => {
  fs.mkdirSync(home(), { recursive: true });
  if (typeof number === "string" && number) writeSafe(cloudFile(), JSON.stringify({ number }));
  else fs.rmSync(cloudFile(), { force: true });
  return true;
});

let updater = null;
let ready = null;
// windows and linux update in the background and swap in when you hit restart, mac just gets told
function setupUpdater() {
  if (!app.isPackaged) return;
  try {
    updater = require("electron-updater").autoUpdater;
  } catch {
    return;
  }
  updater.autoDownload = process.platform !== "darwin";
  updater.autoInstallOnAppQuit = true;
  updater.on("update-available", (i) => process.platform === "darwin" && win?.webContents.send("update", { version: i.version, mac: true }));
  updater.on("update-downloaded", (i) => {
    ready = i.version;
    win?.webContents.send("update", { version: i.version });
  });
  updater.on("error", () => {});
  const check = () => updater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 4 * 60 * 60 * 1000);
}

ipcMain.handle("update:install", () => {
  if (ready && updater) updater.quitAndInstall(true, true);
});

function open() {
  win = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: "Eff1gy Bytte",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    backgroundColor: "#16161a",
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.on("close", (e) => {
    if (!dirty) return;
    const pick = dialog.showMessageBoxSync(win, {
      type: "warning",
      buttons: ["Go back", "Close anyway"],
      defaultId: 0,
      cancelId: 0,
      message: "A trade is still being saved.",
      detail: "Closing now could leave one save with both Pokémon and the other with neither. Give it a moment.",
    });
    if (pick === 0) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://github.com/graypfroot/")) void shell.openExternal(url);
    return { action: "deny" };
  });
  if (DEV) win.loadURL("http://localhost:5192");
  else win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    open();
    setupUpdater();
  });
}
app.on("window-all-closed", () => app.quit());
