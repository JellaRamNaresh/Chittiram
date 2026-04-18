import VAD from "vad-web";

let mediaStream = null;
let vadInstance = null;
let recorder = null;
let audioChunks = [];
let recordingActive = false;
let loopActive = false;

let currentAudio = null;
let avatarSilent = false;
let chatId = localStorage.getItem("chittee_chat_id") || null;

const callbacks = {
  onTranscript: null,
  onReply: null,
  onEmotion: null,
  onSilentChange: null,
  onError: null,
  onState: null,
};

function emit(type, detail = {}) {
  window.dispatchEvent(new CustomEvent(type, { detail }));
}

function notifyError(error) {
  if (typeof callbacks.onError === "function") {
    callbacks.onError(error);
  }
  emit("chittee:voice-error", { error: String(error?.message || error || "Unknown error") });
}

function updateState() {
  const state = {
    loopActive,
    recordingActive,
    avatarSilent,
  };
  if (typeof callbacks.onState === "function") {
    callbacks.onState(state);
  }
  emit("chittee:voice-state", state);
}

function invokeIfFn(fn, ...args) {
  if (typeof fn === "function") {
    fn(...args);
  }
}

function createRecorder(stream) {
  const preferredMime = "audio/webm;codecs=opus";
  const recorderOptions = MediaRecorder.isTypeSupported(preferredMime)
    ? { mimeType: preferredMime }
    : undefined;
  return new MediaRecorder(stream, recorderOptions);
}

function clearAudio() {
  if (!currentAudio) {
    return;
  }
  currentAudio.pause();
  currentAudio.currentTime = 0;
  currentAudio = null;
}

export function interruptAI() {
  clearAudio();

  const globalAudio = window.currentAudio || window.__chitteeCurrentAudio;
  if (globalAudio && typeof globalAudio.pause === "function") {
    try {
      globalAudio.pause();
      globalAudio.currentTime = 0;
    } catch (error) {
      // Ignore external player errors.
    }
  }

  emit("chittee:interrupt-ai");
}

export function setAvatarSilent(value) {
  avatarSilent = Boolean(value);
  if (avatarSilent) {
    interruptAI();
  }
  invokeIfFn(callbacks.onSilentChange, avatarSilent);
  emit("chittee:avatar-silent", { avatarSilent });
  updateState();
}

export function isAvatarSilent() {
  return avatarSilent;
}

export function handleVoiceCommand(text) {
  const t = String(text || "").toLowerCase();
  let handled = false;

  if (t.includes("be quiet") || t.includes("stop talking")) {
    setAvatarSilent(true);
    handled = true;
  }

  if (t.includes("resume") || t.includes("wake up")) {
    setAvatarSilent(false);
    handled = true;
  }

  return handled;
}

async function playTTS(replyText) {
  if (avatarSilent) {
    return;
  }

  const text = String(replyText || "").trim();
  if (!text) {
    return;
  }

  const response = await fetch("/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });

  if (!response.ok) {
    throw new Error("TTS request failed");
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);

  interruptAI();
  currentAudio = new Audio(url);
  window.__chitteeCurrentAudio = currentAudio;

  currentAudio.onended = () => {
    URL.revokeObjectURL(url);
    if (currentAudio) {
      currentAudio = null;
    }
  };

  currentAudio.onerror = () => {
    URL.revokeObjectURL(url);
    if (currentAudio) {
      currentAudio = null;
    }
  };

  await currentAudio.play();
}

async function sendChat(text) {
  const payload = {
    message: text,
    chat_id: chatId || "",
  };

  const response = await fetch("/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error("Chat request failed");
  }

  const data = await response.json();
  const nextChatId = String(data.chat_id || "").trim();
  if (nextChatId) {
    chatId = nextChatId;
    localStorage.setItem("chittee_chat_id", chatId);
  }

  const reply = String(data.reply || "").trim();
  const emotion = String(data.emotion || "neutral").trim().toLowerCase();

  invokeIfFn(callbacks.onReply, reply, emotion, data);
  invokeIfFn(callbacks.onEmotion, emotion);
  emit("chittee:voice-reply", { reply, emotion, raw: data });

  if (!avatarSilent) {
    await playTTS(reply);
  }

  return data;
}

async function sendAudioToSTT(blob) {
  const form = new FormData();
  form.append("audio", blob, "voice_input.webm");

  const response = await fetch("/stt", { method: "POST", body: form });
  if (!response.ok) {
    throw new Error("STT request failed");
  }

  const data = await response.json();
  const transcript = String(data.text || "").trim();
  if (!transcript) {
    return;
  }

  invokeIfFn(callbacks.onTranscript, transcript);
  emit("chittee:voice-transcript", { text: transcript });

  if (handleVoiceCommand(transcript)) {
    return;
  }

  await sendChat(transcript);
}

function startRecording() {
  if (!mediaStream || recordingActive) {
    return;
  }

  interruptAI();

  audioChunks = [];
  recorder = createRecorder(mediaStream);
  recordingActive = true;
  updateState();

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      audioChunks.push(event.data);
    }
  };

  recorder.onerror = (event) => {
    recordingActive = false;
    updateState();
    notifyError(event?.error || "Recorder error");
  };

  recorder.onstop = async () => {
    recordingActive = false;
    updateState();

    if (audioChunks.length === 0) {
      return;
    }

    const blob = new Blob(audioChunks, { type: "audio/webm" });
    audioChunks = [];

    try {
      await sendAudioToSTT(blob);
    } catch (error) {
      notifyError(error);
    }
  };

  recorder.start();
}

function stopRecording() {
  if (!recorder || recorder.state === "inactive") {
    return;
  }
  recorder.stop();
}

function stopTracks() {
  if (!mediaStream) {
    return;
  }
  for (const track of mediaStream.getTracks()) {
    track.stop();
  }
  mediaStream = null;
}

function setCallbacks(options = {}) {
  callbacks.onTranscript = options.onTranscript || null;
  callbacks.onReply = options.onReply || null;
  callbacks.onEmotion = options.onEmotion || null;
  callbacks.onSilentChange = options.onSilentChange || null;
  callbacks.onError = options.onError || null;
  callbacks.onState = options.onState || null;
}

export async function startVoiceLoop(options = {}) {
  if (loopActive) {
    setCallbacks(options);
    return;
  }

  setCallbacks(options);

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    vadInstance = new VAD({
      source: mediaStream,
      voice_start: startRecording,
      voice_stop: stopRecording,
    });

    loopActive = true;
    updateState();
    emit("chittee:voice-loop-started");
  } catch (error) {
    notifyError(error);
    await stopVoiceLoop();
  }
}

export async function stopVoiceLoop() {
  try {
    if (vadInstance) {
      if (typeof vadInstance.destroy === "function") {
        vadInstance.destroy();
      } else if (typeof vadInstance.stop === "function") {
        vadInstance.stop();
      }
      vadInstance = null;
    }
  } catch (error) {
    // Ignore VAD shutdown errors.
  }

  try {
    stopRecording();
  } catch (error) {
    // Ignore recorder shutdown errors.
  }

  stopTracks();
  loopActive = false;
  recordingActive = false;
  audioChunks = [];
  recorder = null;
  updateState();
  emit("chittee:voice-loop-stopped");
}
