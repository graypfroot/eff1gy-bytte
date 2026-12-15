const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { makeSaves, keep, writeSafe } = require("./saves.cjs");
const path = require("node:path");
const link = require("../eff1gy/electron/link.cjs");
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
  fs.mkdirSync(home(), { recursive: true });
  writeSafe(journal(), JSON.stringify(entry));
  return true;
});
ipcMain.handle("trade:end", () => {
  fs.rmSync(journal(), { force: true });
  return true;
});

const fileState = (side) => {
  if (!side?.path || !fs.existsSync(side.path)) return "unknown";
  const now = hashOf(fs.readFileSync(side.path));
  return now === side.afterHash ? "after" : now === side.beforeHash ? "before" : "changed";
};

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
  const a = fileState(entry.a);
  if (entry.b?.kind === "cloud") return { kind: "cloud", a, entry };
  const b = fileState(entry.b);
  if ((a === "after" && b === "after") || (a === "before" && b === "before")) {
    fs.rmSync(journal(), { force: true });
    return { kind: "files", result: a === "after" ? "done" : "nothing" };
  }
  if (a === "after" && b === "before") {
    keep(path.join(home(), "save-backups"), `${path.basename(entry.b.path)}.`, fs.readFileSync(entry.b.path));
    writeSafe(entry.b.path, Buffer.from(entry.b.after, "base64"));
    fs.rmSync(journal(), { force: true });
    return { kind: "files", result: "finished", name: path.basename(entry.b.path) };
  }
  return { kind: "files", result: "stuck", names: [entry.a?.name, entry.b?.name] };
});

// the window finishes a cloud trade itself, these let it put the save back when the cloud half can't happen
ipcMain.handle("trade:undo", (_e) => {
  if (!fs.existsSync(journal())) return false;
  const entry = JSON.parse(fs.readFileSync(journal(), "utf8"));
  if (fileState(entry.a) !== "after") return false;
  keep(path.join(home(), "save-backups"), `${path.basename(entry.a.path)}.`, fs.readFileSync(entry.a.path));
  writeSafe(entry.a.path, Buffer.from(entry.a.before, "base64"));
  fs.rmSync(journal(), { force: true });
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
