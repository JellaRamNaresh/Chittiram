const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--enable-experimental-web-platform-features",
    ],
  });

  const page = await browser.newPage();
  page.on("console", (msg) => console.log("CONSOLE:", msg.type(), msg.text()));
  page.on("pageerror", (err) => console.log("PAGEERROR:", err.message));
  page.on("requestfailed", (req) =>
    console.log("REQFAILED:", req.url(), req.failure() ? req.failure().errorText : "")
  );

  await page.goto("http://127.0.0.1:5000/avatar", { waitUntil: "domcontentloaded" });
  const speechSupport = await page.evaluate(() => ({
    hasSpeechRecognition: Boolean(window.SpeechRecognition || window.webkitSpeechRecognition),
    userAgent: navigator.userAgent,
  }));
  console.log("SPEECH_SUPPORT:", JSON.stringify(speechSupport));
  await page.waitForTimeout(8000);
  await page.evaluate(() => window.__avatarDiagnostics?.speak("Avatar diagnostic audio test.", "happy"));
  await page.waitForTimeout(8000);

  await browser.close();
})().catch((error) => {
  console.error("DIAG ERROR:", error);
  process.exitCode = 1;
});
