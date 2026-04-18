const chatArea = document.getElementById("chat");
const chatForm = document.getElementById("chat-form");
const messageInput = document.getElementById("userInput");
const micButton = document.getElementById("micBtn");
const sendButton = document.getElementById("send-btn");
const voiceModeToggle = document.getElementById("voice-mode-toggle");
const cameraModeToggle = document.getElementById("camera-mode-toggle");
const cameraBox = document.getElementById("camera-box");
const cameraStreamElement = document.getElementById("camera-stream");
const emotionCircle = document.getElementById("emotion-circle");
const emotionLabel = document.getElementById("emotion-label");
const statusDot = document.getElementById("status-dot");
const statusText = document.getElementById("status-text");
let testVoiceButton = null;

const emotionMap = {
  happy: "\u{1F60A}",
  sad: "\u{1F622}",
  angry: "\u{1F620}",
  excited: "\u{1F929}",
  confused: "\u{1F615}",
  surprised: "\u{1F632}",
  neutral: "\u{1F610}",
};

const defaultEmotion = "neutral";
let isSending = false;
let voiceEnabled = true;
let cameraMode = false;
let chatId = localStorage.getItem("chittee_chat_id") || null;
let currentAudio = null;
let currentAudioUrl = "";
let isSpeaking = false;
window.isSpeaking = false;
let cameraStream = null;
let detectedCameraEmotion = "neutral";
let latestChatEmotion = defaultEmotion;
let faceModelsLoaded = false;
let faceModelLoadPromise = null;
let cameraDetectionIntervalId = null;
let cameraInitializing = false;
let cameraRestoreDone = false;
let emotionHistory = [];
let mediaRecorder = null;
let audioChunks = [];
let micStream = null;
let recordingTimeoutId = null;
let isRecording = false;
let isProcessing = false;
let micLocked = false;
let shouldProcessRecording = false;
let silenceWatcherStop = null;
let analyserAudioContext = null;
let speechDetectedDuringRecording = false;
let micUnlockTimeoutId = null;

const FACE_MODEL_URL = "/static/models";

function setVoiceModeUI() {
  if (!voiceModeToggle) {
    return;
  }

  voiceModeToggle.textContent = voiceEnabled ? "Voice: ON" : "Voice: OFF";
}

function updateMicButtonUI() {
  if (!micButton) {
    return;
  }

  if (isRecording) {
    micButton.textContent = "⏺";
  } else if (isProcessing) {
    micButton.textContent = "⏳";
  } else if (isSpeaking || micLocked) {
    micButton.textContent = "🔒";
  } else {
    micButton.textContent = "🎤";
  }
  micButton.setAttribute(
    "aria-label",
    isRecording
      ? "Recording voice. Click to stop and send."
      : isProcessing
        ? "Processing voice input."
        : isSpeaking
          ? "AI is speaking."
          : micLocked
            ? "Microphone cooling down."
        : "Start microphone"
  );
  micButton.title = micButton.getAttribute("aria-label") || "";
  micButton.style.background = isRecording ? "#d04b4b" : "";
  micButton.style.color = isRecording ? "#ffffff" : "";
}

function getSelectedAvatar() {
  return localStorage.getItem("chittee_avatar_model") || "female";
}

function setCameraModeUI() {
  if (!cameraModeToggle) {
    return;
  }

  cameraModeToggle.textContent = cameraMode
    ? "\u{1F4F7} Camera Mode: ON"
    : "\u{1F4F7} Camera Mode: OFF";
}

function restoreVoiceMode() {
  const saved = localStorage.getItem("voiceMode");
  if (saved !== null) {
    voiceEnabled = saved === "true";
  }
  setVoiceModeUI();
}

async function loadFaceModels() {
  if (faceModelsLoaded) {
    return true;
  }

  if (!window.faceapi) {
    console.error("FACE_API_NOT_LOADED");
    return false;
  }

  if (!faceModelLoadPromise) {
    faceModelLoadPromise = Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL),
      faceapi.nets.faceExpressionNet.loadFromUri(FACE_MODEL_URL),
    ])
      .then(() => {
        faceModelsLoaded = true;
        return true;
      })
      .catch(() => {
        faceModelsLoaded = false;
        faceModelLoadPromise = null;
        console.error("FACE_MODEL_LOAD_FAILED");
        return false;
      });
  }

  return faceModelLoadPromise;
}

async function detectCameraEmotionOnce() {
  if (!cameraMode || !cameraStream || !cameraStreamElement || !faceModelsLoaded) {
    return;
  }

  if (cameraStreamElement.readyState < 2) {
    return;
  }

  try {
    const result = await faceapi
      .detectSingleFace(cameraStreamElement, new faceapi.TinyFaceDetectorOptions())
      .withFaceExpressions();

    let frameEmotion = "neutral";

    if (result && result.expressions) {
      const expression = topExpression(result.expressions);
      frameEmotion = mapCameraExpressionToUiEmotion(expression);
    }

    emotionHistory.push(frameEmotion);
    if (emotionHistory.length > 5) {
      emotionHistory.shift();
    }

    detectedCameraEmotion = getMostFrequentEmotion(emotionHistory);
    refreshEmotionBadge();
  } catch (error) {
    emotionHistory.push("neutral");
    if (emotionHistory.length > 5) {
      emotionHistory.shift();
    }
    detectedCameraEmotion = getMostFrequentEmotion(emotionHistory);
    refreshEmotionBadge();
  }
}

function stopCameraEmotionLoop() {
  if (cameraDetectionIntervalId !== null) {
    clearInterval(cameraDetectionIntervalId);
    cameraDetectionIntervalId = null;
  }
}

function startCameraEmotionLoop() {
  if (cameraDetectionIntervalId !== null) {
    return;
  }
  cameraDetectionIntervalId = setInterval(() => {
    void detectCameraEmotionOnce();
  }, 2000);
  void detectCameraEmotionOnce();
}

async function enableCameraMode() {
  if (!cameraStreamElement) {
    return false;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    console.error("CAMERA_UNSUPPORTED");
    return false;
  }

  if (cameraStream) {
    return true;
  }

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false,
    });
    cameraStreamElement.srcObject = cameraStream;
    cameraStreamElement.hidden = false;
    if (cameraBox) {
      cameraBox.classList.remove("hidden");
    }
    try {
      await cameraStreamElement.play();
    } catch (error) {
      // Autoplay might be blocked; stream is still attached.
    }
    return true;
  } catch (error) {
    console.error("CAMERA_PERMISSION_DENIED");
    return false;
  }
}

function disableCameraMode() {
  stopCameraEmotionLoop();

  if (cameraStream) {
    for (const track of cameraStream.getTracks()) {
      track.stop();
    }
    cameraStream = null;
  }

  if (cameraStreamElement) {
    const elementStream = cameraStreamElement.srcObject;
    if (elementStream && typeof elementStream.getTracks === "function") {
      for (const track of elementStream.getTracks()) {
        track.stop();
      }
    }
    cameraStreamElement.srcObject = null;
    cameraStreamElement.hidden = true;
  }

  if (cameraBox) {
    cameraBox.classList.add("hidden");
  }

  detectedCameraEmotion = "neutral";
  refreshEmotionBadge();
}

async function restoreCameraMode() {
  if (cameraRestoreDone) {
    return;
  }
  cameraRestoreDone = true;

  const saved = localStorage.getItem("cameraMode");
  if (saved !== null) {
    cameraMode = saved === "true";
  }

  if (!cameraMode) {
    setCameraModeUI();
    return;
  }

  cameraInitializing = true;
  if (cameraMode) {
    const enabled = await enableCameraMode();
    const modelsReady = enabled ? await loadFaceModels() : false;
    if (enabled && modelsReady) {
      cameraMode = true;
      startCameraEmotionLoop();
    } else {
      cameraMode = false;
      localStorage.setItem("cameraMode", "false");
      console.warn("CAMERA_INIT_FAILED");
    }
  }
  cameraInitializing = false;

  setCameraModeUI();
  refreshEmotionBadge();
}

function toggleVoiceMode() {
  voiceEnabled = !voiceEnabled;
  localStorage.setItem("voiceMode", String(voiceEnabled));
  setVoiceModeUI();
  if (voiceEnabled) {
    console.log("Voice enabled");
  } else {
    console.log("Voice disabled");
    stopSpeaking();
  }
}

async function toggleCameraMode() {
  if (cameraInitializing) {
    return;
  }

  const nextState = !cameraMode;

  if (nextState) {
    cameraInitializing = true;
    const enabled = await enableCameraMode();
    const modelsReady = enabled ? await loadFaceModels() : false;
    if (enabled && modelsReady) {
      cameraMode = true;
      startCameraEmotionLoop();
    } else {
      cameraMode = false;
      console.warn("CAMERA_INIT_FAILED");
    }
    cameraInitializing = false;
  } else {
    disableCameraMode();
    cameraMode = false;
  }

  localStorage.setItem("cameraMode", String(cameraMode));
  setCameraModeUI();
  refreshEmotionBadge();
}

function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function scrollToBottom() {
  chatArea.scrollTo({ top: chatArea.scrollHeight, behavior: "smooth" });
}

function normalizeEmotion(emotion) {
  const key = String(emotion || "").toLowerCase().trim();
  return Object.prototype.hasOwnProperty.call(emotionMap, key) ? key : defaultEmotion;
}

function getEmotionEmoji(emotion) {
  return emotionMap[normalizeEmotion(emotion)] || emotionMap[defaultEmotion];
}

function updateEmotionBadge(emotion) {
  const normalized = normalizeEmotion(emotion);
  const emoji = getEmotionEmoji(normalized);
  if (emotionCircle) {
    emotionCircle.textContent = emoji;
  }
  if (emotionLabel) {
    emotionLabel.textContent = normalized;
  }
}

function refreshEmotionBadge() {
  if (cameraMode) {
    updateEmotionBadge(detectedCameraEmotion);
    return;
  }
  updateEmotionBadge(latestChatEmotion);
}

function mapCameraExpressionToUiEmotion(expression) {
  const key = String(expression || "").toLowerCase().trim();
  if (key === "happy") return "happy";
  if (key === "sad") return "sad";
  if (key === "angry") return "angry";
  if (key === "surprised") return "surprised";
  if (key === "fearful" || key === "disgusted") return "confused";
  return "neutral";
}

function topExpression(expressions) {
  if (!expressions || typeof expressions !== "object") {
    return "neutral";
  }

  let bestLabel = "neutral";
  let bestScore = -1;

  for (const [label, score] of Object.entries(expressions)) {
    if (typeof score === "number" && score > bestScore) {
      bestScore = score;
      bestLabel = label;
    }
  }

  return bestLabel;
}

function getMostFrequentEmotion(history) {
  if (!Array.isArray(history) || history.length === 0) {
    return "neutral";
  }

  const counts = {};
  let bestEmotion = "neutral";
  let bestCount = 0;

  for (const emotion of history) {
    const key = normalizeEmotion(emotion);
    counts[key] = (counts[key] || 0) + 1;

    if (counts[key] > bestCount) {
      bestCount = counts[key];
      bestEmotion = key;
    }
  }

  return bestEmotion;
}

function setOnlineStatus(online) {
  statusDot.classList.remove("online", "offline");
  statusDot.classList.add(online ? "online" : "offline");
  statusText.textContent = online ? "Online" : "Offline";
}

function setSendingState(sending) {
  isSending = sending;
  sendButton.disabled = sending;
  messageInput.disabled = sending;
  if (testVoiceButton) {
    testVoiceButton.disabled = sending;
  }
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function getAudioConstraints() {
  return {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  };
}

function createAudioRecorder(stream) {
  const recorderOptions = {
    mimeType: "audio/webm;codecs=opus",
    audioBitsPerSecond: 128000,
  };

  if (
    typeof MediaRecorder !== "undefined"
    && typeof MediaRecorder.isTypeSupported === "function"
    && MediaRecorder.isTypeSupported(recorderOptions.mimeType)
  ) {
    return new MediaRecorder(stream, recorderOptions);
  }

  return new MediaRecorder(stream);
}

function createAudioAnalyser(stream) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioContext = new AudioCtx();
  const source = audioContext.createMediaStreamSource(stream);
  const analyser = audioContext.createAnalyser();

  analyser.fftSize = 512;
  source.connect(analyser);

  return { analyser, audioContext };
}

function detectSilence(analyser, onSilence) {
  const data = new Uint8Array(analyser.fftSize);
  let silenceStart = null;
  let animationFrameId = null;
  let stopped = false;
  const silenceThreshold = 0.03;
  const silenceDuration = 2000;

  function stop() {
    stopped = true;
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
  }

  function check() {
    analyser.getByteTimeDomainData(data);
    let sumSquares = 0;
    for (const sample of data) {
      const normalized = (sample - 128) / 128;
      sumSquares += normalized * normalized;
    }
    const rms = Math.sqrt(sumSquares / Math.max(data.length, 1));

    if (rms >= silenceThreshold) {
      speechDetectedDuringRecording = true;
      silenceStart = null;
    } else {
      if (!silenceStart) {
        silenceStart = Date.now();
      }

      if (Date.now() - silenceStart > silenceDuration) {
        stop();
        onSilence();
        return;
      }
    }

    animationFrameId = requestAnimationFrame(check);
  }

  animationFrameId = requestAnimationFrame(check);
  return stop;
}

function canStartRecording() {
  return !isRecording && !isProcessing && !isSpeaking && !micLocked;
}

function lockMic() {
  micLocked = true;
  updateMicButtonUI();
  if (micUnlockTimeoutId !== null) {
    clearTimeout(micUnlockTimeoutId);
  }
  micUnlockTimeoutId = window.setTimeout(() => {
    micLocked = false;
    micUnlockTimeoutId = null;
    console.log("Mic unlocked");
    updateMicButtonUI();
  }, 1500);
}

function unlockMic() {
  micLocked = false;
  if (micUnlockTimeoutId !== null) {
    clearTimeout(micUnlockTimeoutId);
    micUnlockTimeoutId = null;
  }
  updateMicButtonUI();
}

async function cleanupRecordingResources() {
  if (recordingTimeoutId !== null) {
    clearTimeout(recordingTimeoutId);
    recordingTimeoutId = null;
  }

  if (silenceWatcherStop) {
    silenceWatcherStop();
    silenceWatcherStop = null;
  }

  if (analyserAudioContext) {
    try {
      await analyserAudioContext.close();
    } catch (error) {
      // Ignore close errors during teardown.
    }
    analyserAudioContext = null;
  }
}

function stopMicStream() {
  if (!micStream) {
    return;
  }

  for (const track of micStream.getTracks()) {
    track.stop();
  }
  micStream = null;
}

function stopSpeaking() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
    console.log("PREVIOUS_AUDIO_STOPPED");
  }

  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = "";
  }

  isSpeaking = false;
  window.isSpeaking = false;
  updateMicButtonUI();
}

function interruptAI() {
  stopSpeaking();
}

function stopAudio() {
  interruptAI();
}

function stopRecording(send = false) {
  shouldProcessRecording = Boolean(send);
  void cleanupRecordingResources();

  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    mediaRecorder.stop();
    return;
  }

  stopMicStream();
  mediaRecorder = null;
  isRecording = false;
  updateMicButtonUI();
}

function stopVoiceLoop() {
  stopRecording();
}

function playAudio(blob) {
  stopSpeaking();

  currentAudioUrl = URL.createObjectURL(blob);
  const audio = new Audio(currentAudioUrl);
  currentAudio = audio;
  isSpeaking = true;
  window.isSpeaking = true;
  updateMicButtonUI();

  audio.onended = () => {
    if (currentAudioUrl) {
      URL.revokeObjectURL(currentAudioUrl);
      currentAudioUrl = "";
    }
    isSpeaking = false;
    window.isSpeaking = false;
    currentAudio = null;
    lockMic();
    updateMicButtonUI();
  };

  audio.onerror = () => {
    console.error("AUDIO_PLAYBACK_FAILED");
    if (currentAudioUrl) {
      URL.revokeObjectURL(currentAudioUrl);
      currentAudioUrl = "";
    }
    isSpeaking = false;
    window.isSpeaking = false;
    currentAudio = null;
    lockMic();
    updateMicButtonUI();
  };

  audio.play().catch(() => {
    audio.onerror?.();
  });
}

async function sendToSTT(blob) {
  const formData = new FormData();
  formData.append("audio", blob, "chat-input.webm");

  const res = await fetch("/stt", {
    method: "POST",
    body: formData,
  });

  if (!res.ok) {
    throw new Error(`STT ${res.status}`);
  }

  const data = await res.json();
  return String(data.text || "").trim();
}

function toggleMic() {
  if (isRecording) {
    stopRecording(true);
    return;
  }

  if (window.isSpeaking || isSpeaking || currentAudio) {
    stopAudio();
  }

  if (!canStartRecording() || isSending) {
    console.log("Blocked: invalid state", {
      isRecording,
      isProcessing,
      isSpeaking,
      micLocked,
    });
    return;
  }

  messageInput.focus();
  void startRecording();
}

async function startRecording() {
  if (!canStartRecording() || isSending) {
    console.log("Blocked: invalid state", {
      isRecording,
      isProcessing,
      isSpeaking,
      micLocked,
    });
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    console.error("VOICE_INPUT_UNSUPPORTED");
    await wait(3000);
    return;
  }

  if (typeof MediaRecorder === "undefined") {
    console.error("MEDIA_RECORDER_UNSUPPORTED");
    await wait(3000);
    return;
  }

  try {
    micStream = await navigator.mediaDevices.getUserMedia(getAudioConstraints());
  } catch (error) {
    console.error("MIC_PERMISSION_DENIED", error);
    await wait(3000);
    return;
  }

  await new Promise((resolve) => {
    const { analyser, audioContext } = createAudioAnalyser(micStream);
    analyserAudioContext = audioContext;
    mediaRecorder = createAudioRecorder(micStream);
    audioChunks = [];
    isRecording = true;
    shouldProcessRecording = true;
    speechDetectedDuringRecording = false;
    updateMicButtonUI();

    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        audioChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = async () => {
      isRecording = false;
      updateMicButtonUI();

      try {
        if (!shouldProcessRecording || isSpeaking) {
          if (isSpeaking) {
            console.log("Discarded: captured AI voice");
          }
          lockMic();
          return;
        }

        isProcessing = true;
        updateMicButtonUI();
        const blob = new Blob(audioChunks, { type: "audio/webm" });
        if (blob.size < 8000 || !speechDetectedDuringRecording) {
          console.log(
            blob.size < 8000 ? "Discard: too small audio" : "Discarded: no speech detected"
          );
          lockMic();
          return;
        }

        const transcript = await sendToSTT(blob);

        if (!transcript || transcript.length < 2 || transcript === "...") {
          console.log("Discard: invalid transcript", transcript);
          lockMic();
          return;
        }

        console.log("STT result:", transcript);
        messageInput.value = transcript;
        sendMessage();
      } catch (error) {
        console.error("STT_FAILED", error);
        lockMic();
      } finally {
        await cleanupRecordingResources();
        stopMicStream();
        audioChunks = [];
        mediaRecorder = null;
        shouldProcessRecording = false;
        isProcessing = false;
        updateMicButtonUI();
        resolve();
      }
    };

    mediaRecorder.start();
    console.log("Recording started");
    silenceWatcherStop = detectSilence(analyser, () => {
      if (mediaRecorder && mediaRecorder.state !== "inactive") {
        mediaRecorder.stop();
        console.log("Recording stopped");
      }
    });
    recordingTimeoutId = window.setTimeout(() => {
      if (mediaRecorder && mediaRecorder.state === "recording") {
        mediaRecorder.stop();
        console.log("Recording safety stop");
      }
    }, 10000);
  });
}

function createTimestamp() {
  const time = document.createElement("div");
  time.className = "message-time";
  time.textContent = formatTime();
  return time;
}

function createTypingDots() {
  const dots = document.createElement("span");
  dots.className = "typing-dots";
  for (let i = 0; i < 3; i += 1) {
    dots.appendChild(document.createElement("span"));
  }
  return dots;
}

function createMessageRow(role, text, options = {}) {
  const emotion = normalizeEmotion(options.emotion || defaultEmotion);
  const isTyping = Boolean(options.typing);

  const row = document.createElement("div");
  row.className = `message-row ${role}`;

  const bubble = document.createElement("div");
  if (role === "user") {
    bubble.className = "message user";
  } else if (role === "error") {
    bubble.className = "message error";
  } else {
    bubble.className = `message bot emotion-${emotion}`;
  }

  if (isTyping) {
    bubble.classList.add("typing");
  }

  const content = document.createElement("div");
  content.className = "message-text";

  if (role === "bot" && isTyping) {
    content.append(document.createTextNode(`\u{1F916} ${getEmotionEmoji(emotion)} Chittee is typing...`));
    content.appendChild(createTypingDots());
  } else if (role === "bot") {
    content.textContent = `\u{1F916} ${getEmotionEmoji(emotion)} ${text}`;
  } else {
    content.textContent = text;
  }

  bubble.appendChild(content);

  if (!isTyping) {
    bubble.appendChild(createTimestamp());
  }

  row.appendChild(bubble);
  return row;
}

function appendMessage(role, text, options = {}) {
  const row = createMessageRow(role, text, options);
  chatArea.appendChild(row);
  scrollToBottom();
  return row;
}

async function sendChatRequest(text, handlers = {}) {
  const onChunk = typeof handlers.onChunk === "function" ? handlers.onChunk : () => {};
  const onDone = typeof handlers.onDone === "function" ? handlers.onDone : () => {};
  let response;
  const payload = {
    message: text,
    stream: true,
    chat_id: chatId || "",
  };

  if (cameraMode === true) {
    payload.camera_emotion = normalizeEmotion(detectedCameraEmotion);
  }

  try {
    response = await fetch("/chat?stream=1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/plain",
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    setOnlineStatus(false);
    throw new Error("Network error. Please check your connection.");
  }

  setOnlineStatus(true);
  const newChatId =
    response.headers.get("X-Chat-ID") || response.headers.get("X-Chat-Id");
  if (newChatId) {
    chatId = newChatId;
    localStorage.setItem("chittee_chat_id", chatId);
  }

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || errorData.reply || "Request failed");
  }

  const contentType = String(response.headers.get("Content-Type") || "").toLowerCase();
  const streamedEmotion = normalizeEmotion(response.headers.get("X-Emotion") || defaultEmotion);

  if (!contentType.includes("text/plain") || !response.body) {
    const data = await response.json().catch(() => ({}));
    const reply = String(data.reply || "");
    const emotion = normalizeEmotion(data.emotion);
    const jsonChatId = String(data.chat_id || "").trim();
    if (jsonChatId) {
      chatId = jsonChatId;
      localStorage.setItem("chittee_chat_id", chatId);
    }
    onChunk(reply, emotion, true);
    onDone(reply, emotion);
    return { reply, emotion };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let finalReply = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }

    const chunk = decoder.decode(value, { stream: true });
    if (!chunk) {
      continue;
    }

    finalReply += chunk;
    onChunk(finalReply, streamedEmotion, false);
  }

  finalReply = finalReply.trim();
  onChunk(finalReply, streamedEmotion, true);
  onDone(finalReply, streamedEmotion);
  return { reply: finalReply, emotion: streamedEmotion };
}

function sendMessage() {
  if (!isSending) {
    chatForm.requestSubmit();
  }
}

async function requestAndPlayTTS(text) {
  if (!text || !String(text).trim()) {
    return;
  }

  console.log("TTS_REQUEST_SENT");

  if (isRecording) {
    stopRecording();
  }

  stopSpeaking();

  let ttsResponse;
  try {
    ttsResponse = await fetch("/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text, avatar: getSelectedAvatar() }),
    });
  } catch (error) {
    console.error("TTS_FAILED");
    return;
  }

  if (!ttsResponse.ok) {
    console.error("TTS_FAILED");
    return;
  }

  try {
    const audioBlob = await ttsResponse.blob();
    playAudio(audioBlob);
    console.log("AUDIO_PLAYING");
  } catch (error) {
    console.error("AUDIO_PLAYBACK_FAILED");
    stopSpeaking();
  }
}

function createVoiceTestButton() {
  const inputRow = document.querySelector(".input-row");
  if (!inputRow) {
    return;
  }

  const button = document.createElement("button");
  button.type = "button";
  button.id = "test-voice-btn";
  button.textContent = "Test Voice";

  button.style.border = "1px solid #3e5377";
  button.style.borderRadius = "12px";
  button.style.padding = "0 14px";
  button.style.background = "#0f1b2f";
  button.style.color = "#d9e6ff";
  button.style.fontWeight = "600";
  button.style.cursor = "pointer";

  button.addEventListener("click", async () => {
    if (isSending) {
      return;
    }

    setSendingState(true);
    try {
      await requestAndPlayTTS("Hello Ram, this is a voice system test.");
    } finally {
      setSendingState(false);
      messageInput.focus();
    }
  });

  inputRow.insertBefore(button, sendButton);
  testVoiceButton = button;
}

chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (isSending) {
    return;
  }

  const text = messageInput.value.trim();
  if (!text) {
    return;
  }

  appendMessage("user", text);
  messageInput.value = "";
  setSendingState(true);

  const typingRow = appendMessage("bot", "", { emotion: defaultEmotion, typing: true });
  const typingBubble = typingRow.querySelector(".message");
  const typingContent = typingRow.querySelector(".message-text");

  const renderStreamingReply = (partialReply, emotion, isDone = false) => {
    const normalizedEmotion = normalizeEmotion(emotion);
    const displayText = partialReply || "No response.";

    if (typingBubble) {
      typingBubble.className = `message bot emotion-${normalizedEmotion}`;
      typingBubble.classList.remove("typing");
    }

    if (typingContent) {
      typingContent.textContent = `\u{1F916} ${getEmotionEmoji(normalizedEmotion)} ${displayText}`;
    }

    const existingTimestamp = typingRow.querySelector(".message-time");
    if (isDone && typingBubble && !existingTimestamp) {
      typingBubble.appendChild(createTimestamp());
    }

    latestChatEmotion = normalizedEmotion;
    refreshEmotionBadge();
    scrollToBottom();
  };

  try {
    const { reply, emotion } = await sendChatRequest(text, {
      onChunk: (partialReply, streamEmotion, done) => {
        renderStreamingReply(partialReply, streamEmotion, done);
      },
      onDone: (fullReply, streamEmotion) => {
        renderStreamingReply(fullReply, streamEmotion, true);
      },
    });
    console.log("CHAT_RESPONSE_RECEIVED");
    renderStreamingReply(reply, emotion, true);
    if (voiceEnabled === true) {
      void requestAndPlayTTS(reply);
    }
  } catch (error) {
    const errorRow = createMessageRow("error", `Error: ${error.message}`);
    typingRow.replaceWith(errorRow);
    scrollToBottom();
  } finally {
    setSendingState(false);
    messageInput.focus();
  }
});

messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    if (!isSending) {
      chatForm.requestSubmit();
    }
  }
});

setOnlineStatus(true);
latestChatEmotion = defaultEmotion;
refreshEmotionBadge();
void loadFaceModels();
restoreVoiceMode();
updateMicButtonUI();
void restoreCameraMode();
if (voiceModeToggle) {
  voiceModeToggle.addEventListener("click", toggleVoiceMode);
}
if (micButton) {
  micButton.addEventListener("click", toggleMic);
}
if (cameraModeToggle) {
  cameraModeToggle.addEventListener("click", () => {
    void toggleCameraMode();
  });
}
createVoiceTestButton();
if (micButton) {
  micButton.disabled = false;
}
appendMessage("bot", "Hello, I am Chittee 7.9. How can I help you?", { emotion: defaultEmotion });
messageInput.focus();

window.addEventListener("beforeunload", () => {
  stopVoiceLoop();
  stopSpeaking();
  disableCameraMode();
});
