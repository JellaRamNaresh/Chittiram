const { app, BrowserWindow, Menu } = require("electron");
const { spawn } = require("child_process");
const path = require("path");
const http = require("http");

app.commandLine.appendSwitch("enable-speech-dispatcher");
app.commandLine.appendSwitch("enable-experimental-web-platform-features");

let mainWindow;
let backendProcess;

function startBackend() {
  let backendPath;

  if (app.isPackaged) {
    backendPath = path.join(process.resourcesPath, "backend", "app.exe");
  } else {
    backendPath = path.join(__dirname, "backend", "app.exe");
  }

  console.log("Starting backend:", backendPath);

  backendProcess = spawn(backendPath);

  backendProcess.stdout?.on("data", (data) => {
    console.log("BACKEND:", data.toString());
  });

  backendProcess.stderr?.on("data", (data) => {
    console.error("BACKEND ERROR:", data.toString());
  });

  backendProcess.on("error", (err) => {
    console.error("Backend failed to start:", err);
  });
}

function waitForFlask(callback) {
  const checkServer = () => {
    http
      .get("http://127.0.0.1:5000", (res) => {
        res.resume();
        console.log("Flask server is ready");
        callback();
      })
      .on("error", () => {
        console.log("Waiting for Flask server...");
        setTimeout(checkServer, 1000);
      });
  };

  checkServer();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    title: "Chittee 7.9",
    webPreferences: {
      contextIsolation: true,
    },
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadURL(
    "data:text/html;charset=utf-8," +
      encodeURIComponent(
        "<!doctype html><html><body style=\"margin:0;display:flex;align-items:center;justify-content:center;height:100vh;background:#0b1220;color:#d8e1f2;font-family:Segoe UI,sans-serif;\">Starting Chittee 7.9...</body></html>",
      ),
  );
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function loadAppUi() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.loadURL("http://127.0.0.1:5000");
}

app.whenReady().then(() => {
  app.on("web-contents-created", (event, contents) => {
    contents.session.setPermissionRequestHandler((webContents, permission, callback) => {
      if (permission === "media") {
        callback(true);
      } else {
        callback(false);
      }
    });
  });

  startBackend();
  createWindow();
  waitForFlask(() => {
    loadAppUi();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("will-quit", () => {
  if (backendProcess) {
    backendProcess.kill();
  }
});
