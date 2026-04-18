const path = require("path");
const { _electron: electron } = require("playwright");

(async () => {
  const appPath = path.resolve(__dirname, "..", "electron", "node_modules", "electron", "dist", "electron.exe");
  const appDir = path.resolve(__dirname, "..", "electron");
  const electronApp = await electron.launch({
    executablePath: appPath,
    args: [appDir],
  });

  const page = await electronApp.firstWindow();
  const logs = [];

  function record(line) {
    logs.push(line);
    console.log(line);
  }

  page.on("console", (msg) => record(`CONSOLE: ${msg.type()} ${msg.text()}`));
  page.on("pageerror", (err) => record(`PAGEERROR: ${err.message}`));
  page.on("requestfailed", (req) => {
    const failure = req.failure();
    record(`REQFAILED: ${req.url()} ${failure ? failure.errorText : ""}`.trim());
  });

  await page.waitForLoadState("domcontentloaded");
  await page.goto("http://127.0.0.1:5000/avatar", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(7000);

  await page.evaluate(() => {
    if (window.__avatarDiagnostics?.speak) {
      return window.__avatarDiagnostics.speak("Avatar diagnostic audio test.", "happy");
    }
    return null;
  });

  await page.waitForTimeout(7000);
  await electronApp.close();
})().catch((error) => {
  console.error("DIAG ERROR:", error);
  process.exitCode = 1;
});
