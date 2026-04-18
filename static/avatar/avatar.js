import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { startLipSync } from "./lipSync.js";
import { applyEmotion, startBlinking } from "./emotion.js";

const canvas = document.getElementById("avatarCanvas");
const cameraFeed = document.getElementById("cameraFeed");
const statusBar = document.getElementById("statusBar");

let scene = null;
let camera = null;
let renderer = null;
let avatar = null;
let avatarPivot = null;
let activeAvatarRoot = null;
let activeEyeMeshes = [];
let activeGestureRig = null;
let fallbackHead = null;
let fallbackMouth = null;
let fallbackEyes = [];
let currentAudio = null;
let currentAudioUrl = "";
let currentAudioResolve = null;
let isAvatarMode = true;
let isBusy = false;
let voiceMuted = false;
let isListening = true;
let isRecording = false;
let isProcessing = false;
let isSpeaking = false;
let lastSpeechTime = 0;
let speechDetected = false;
let abortController = null;
let micLocked = false;
let chatId = localStorage.getItem("chittee_chat_id") || null;
let avatarModel = localStorage.getItem("chittee_avatar_model") || "female";
let avatarLoadVersion = 0;
let recorder = null;
let audioChunks = [];
let micStream = null;
let recordingTimeoutId = null;
let shouldProcessRecording = false;
let analyserAudioContext = null;
let micUnlockTimeoutId = null;
let conversationLoopStarted = false;
let interruptMonitorStream = null;
let interruptMonitorAudioContext = null;
let interruptMonitorFrameId = null;
let activeSpeechGeneration = 0;
let speechQueue = [];
let currentEmotion = "neutral";
let speechRate = 1.0;
let speechPitch = 1.0;
let speechBuffer = "";
let lastFlushTime = Date.now();
let nextAudio = null;
let nextAudioUrl = "";
let nextAudioKey = "";
let eyeBones = [];
let headBone = null;
let targetX = 0;
let targetY = 0;
let smoothX = 0;
let smoothY = 0;
let attentionState = "idle";
let idleBaseY = 0;
let idleBaseScale = new THREE.Vector3(1, 1, 1);
const avatarBox = new THREE.Box3();
const avatarCenter = new THREE.Vector3();
const avatarSize = new THREE.Vector3();
const avatarWorldPosition = new THREE.Vector3();
const pointerTarget = new THREE.Vector2(0, 0);
const pointerCurrent = new THREE.Vector2(0, 0);
const FACE_TARGET_Y = 1.5;
const CAMERA_MIN_DISTANCE = 1.0;
const CAMERA_MAX_DISTANCE = 1.0;
const CAMERA_SIDE_OFFSET = 0.0;
const clock = new THREE.Clock();
const loader = new GLTFLoader();
const lipSyncController = startLipSync(null, { fallbackMouth: null });

function setStatus(text) {
  if (statusBar) {
    statusBar.textContent = text;
  }
}

function setAttention(state) {
  attentionState = String(state || "idle").trim().toLowerCase();
}

function adjustSpeechStyle(emotion) {
  switch (String(emotion || "neutral").trim().toLowerCase()) {
    case "happy":
      speechRate = 1.1;
      speechPitch = 1.1;
      break;
    case "sad":
      speechRate = 0.9;
      speechPitch = 0.9;
      break;
    case "angry":
      speechRate = 1.2;
      speechPitch = 1.0;
      break;
    default:
      speechRate = 1.0;
      speechPitch = 1.0;
      break;
  }
}

function buildSpeechKey(item) {
  return `${item.generationId}:${item.emotion}:${item.text}`;
}

function applyAudioPlaybackStyle(audio) {
  if (!audio) {
    return;
  }

  audio.playbackRate = speechRate;
  if ("preservesPitch" in audio) {
    audio.preservesPitch = false;
  }
  if ("mozPreservesPitch" in audio) {
    audio.mozPreservesPitch = false;
  }
  if ("webkitPreservesPitch" in audio) {
    audio.webkitPreservesPitch = false;
  }
}

function cleanupPreloadedAudio() {
  if (nextAudio) {
    nextAudio.pause();
    nextAudio = null;
  }

  if (nextAudioUrl) {
    URL.revokeObjectURL(nextAudioUrl);
    nextAudioUrl = "";
  }

  nextAudioKey = "";
}

function shouldFlush(buffer) {
  const now = Date.now();
  const normalized = String(buffer || "").trim();
  if (!normalized) {
    return false;
  }

  if (/[,.!?]$/.test(normalized)) {
    return true;
  }

  if (normalized.split(/\s+/).length >= 6) {
    return true;
  }

  if (now - lastFlushTime > 1200) {
    return true;
  }

  return false;
}

function updateMicToggleButton() {
  // Avatar Mode no longer exposes a manual mic control.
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

function canStartRecording() {
  return isListening && !isRecording && !isProcessing && !isSpeaking && !isBusy && !micLocked;
}

function lockMic() {
  micLocked = true;
  updateMicToggleButton();
  if (micUnlockTimeoutId !== null) {
    clearTimeout(micUnlockTimeoutId);
  }
  micUnlockTimeoutId = window.setTimeout(() => {
    micLocked = false;
    micUnlockTimeoutId = null;
    console.log("Mic unlocked");
    updateMicToggleButton();
  }, 1500);
}

function unlockMic() {
  micLocked = false;
  if (micUnlockTimeoutId !== null) {
    clearTimeout(micUnlockTimeoutId);
    micUnlockTimeoutId = null;
  }
  updateMicToggleButton();
}

async function cleanupRecordingResources() {
  if (recordingTimeoutId !== null) {
    clearTimeout(recordingTimeoutId);
    recordingTimeoutId = null;
  }

  if (analyserAudioContext) {
    try {
      await analyserAudioContext.close();
    } catch (error) {
      // Ignore analyser cleanup errors during teardown.
    }
    analyserAudioContext = null;
  }
}

function collectEyeMeshes(root) {
  const meshes = [];

  root?.traverse?.((node) => {
    if (node?.isMesh && /eye/i.test(node.name || "")) {
      node.userData.baseBlinkScale = node.scale.clone();
      meshes.push(node);
    }
  });

  return meshes;
}

function collectGestureRig(root) {
  const rig = {
    head: null,
    neck: null,
    spine: null,
    leftUpperArm: null,
    rightUpperArm: null,
    leftForeArm: null,
    rightForeArm: null,
    leftHand: null,
    rightHand: null,
  };

  root?.traverse?.((node) => {
    if (!node?.isBone) {
      return;
    }

    const name = String(node.name || "").toLowerCase();
    if (!rig.head && /\bhead\b/.test(name)) {
      rig.head = node;
    } else if (!rig.neck && /\bneck\b/.test(name)) {
      rig.neck = node;
    } else if (!rig.spine && /\bspine\b/.test(name)) {
      rig.spine = node;
    } else if (!rig.leftUpperArm && /(leftarm|left_arm|upperarm_l|leftshoulder|left_shoulder)/.test(name)) {
      rig.leftUpperArm = node;
    } else if (!rig.rightUpperArm && /(rightarm|right_arm|upperarm_r|rightshoulder|right_shoulder)/.test(name)) {
      rig.rightUpperArm = node;
    } else if (!rig.leftForeArm && /(leftforearm|left_forearm|lowerarm_l)/.test(name)) {
      rig.leftForeArm = node;
    } else if (!rig.rightForeArm && /(rightforearm|right_forearm|lowerarm_r)/.test(name)) {
      rig.rightForeArm = node;
    } else if (!rig.leftHand && /(lefthand|left_hand|hand_l)/.test(name)) {
      rig.leftHand = node;
    } else if (!rig.rightHand && /(righthand|right_hand|hand_r)/.test(name)) {
      rig.rightHand = node;
    }
  });

  const bones = Object.values(rig).filter(Boolean);
  bones.forEach((bone) => {
    if (!bone.userData.baseRotation) {
      bone.userData.baseRotation = bone.rotation.clone();
    }
  });

  return rig;
}

function createFallbackAvatar() {
  const group = new THREE.Group();

  const headGeometry = new THREE.SphereGeometry(0.72, 48, 48);
  const headMaterial = new THREE.MeshStandardMaterial({
    color: 0x43d6c5,
    roughness: 0.42,
    metalness: 0.08,
  });
  fallbackHead = new THREE.Mesh(headGeometry, headMaterial);
  group.add(fallbackHead);

  const eyeGeometry = new THREE.SphereGeometry(0.08, 20, 20);
  const eyeMaterial = new THREE.MeshStandardMaterial({ color: 0x061018 });
  const leftEye = new THREE.Mesh(eyeGeometry, eyeMaterial);
  const rightEye = new THREE.Mesh(eyeGeometry, eyeMaterial);
  leftEye.position.set(-0.18, 0.12, 0.63);
  rightEye.position.set(0.18, 0.12, 0.63);
  leftEye.userData.baseBlinkScale = leftEye.scale.clone();
  rightEye.userData.baseBlinkScale = rightEye.scale.clone();
  group.add(leftEye);
  group.add(rightEye);

  const mouthGeometry = new THREE.BoxGeometry(0.24, 0.06, 0.04);
  const mouthMaterial = new THREE.MeshStandardMaterial({ color: 0x081018 });
  fallbackMouth = new THREE.Mesh(mouthGeometry, mouthMaterial);
  fallbackMouth.position.set(0, -0.6, 0.61);
  fallbackMouth.scale.y = 0.18;
  group.add(fallbackMouth);

  fallbackEyes = [leftEye, rightEye];
  return group;
}

function inspectMorphTargets(root) {
  root?.traverse?.((node) => {
    if (node?.morphTargetDictionary) {
      console.log("Morph targets:", node.name || "(unnamed)", node.morphTargetDictionary);
    }
  });
}

function updateTargets() {
  switch (attentionState) {
    case "listening":
      targetX = 0;
      targetY = 0;
      break;
    case "thinking":
      targetX = Math.sin(Date.now() * 0.001) * 0.15;
      targetY = Math.cos(Date.now() * 0.001) * 0.1;
      break;
    case "speaking":
      targetX = Math.sin(Date.now() * 0.002) * 0.08;
      targetY = 0;
      break;
    default:
      if (Math.random() < 0.01) {
        targetX = (Math.random() - 0.5) * 0.2;
        targetY = (Math.random() - 0.5) * 0.1;
      }
      break;
  }
}

function updateEyeMovement() {
  smoothX += (targetX - smoothX) * 0.1;
  smoothY += (targetY - smoothY) * 0.1;

  eyeBones.forEach((eye) => {
    const baseX = Number(eye.userData.eyeBaseRotationX ?? 0);
    const baseY = Number(eye.userData.eyeBaseRotationY ?? 0);
    eye.rotation.y = baseY + smoothX * 0.5;
    eye.rotation.x = baseX + smoothY * 0.3;
  });

  if (headBone) {
    const currentHeadX = headBone.rotation.x;
    const currentHeadY = headBone.rotation.y;
    headBone.rotation.y = currentHeadY + smoothX * 0.2;
    headBone.rotation.x = currentHeadX + smoothY * 0.1;
  }
}

function applyIdleMotion(model) {
  if (!model) {
    return;
  }

  const t = clock.getElapsedTime();
  pointerCurrent.lerp(pointerTarget, 0.05);
  const emotionRoll =
    currentEmotion === "happy" ? 0.02 : currentEmotion === "sad" ? -0.015 : 0;
  const emotionPitch =
    currentEmotion === "sad" ? 0.01 : currentEmotion === "surprised" ? -0.015 : 0;
  const lookYaw = Number(model.userData.lookYaw ?? model.userData.baseYaw ?? 0);
  const lookPitch = Number(model.userData.lookPitch ?? model.userData.basePitch ?? 0);
  const listeningNod =
    isListening && !isSpeaking && !isBusy
      ? Math.sin(Date.now() * 0.005) * 0.08
      : 0;

  model.position.y = idleBaseY + Math.sin(Date.now() * 0.002) * 0.02;
  model.rotation.y = lookYaw + Math.sin(t * 0.42) * 0.01 + pointerCurrent.x * 0.18;
  model.rotation.x =
    lookPitch
    + Math.sin(t * 0.28) * 0.008
    - pointerCurrent.y * 0.12
    + emotionPitch
    + listeningNod;
  model.rotation.z = Math.sin(t * 0.21) * 0.004 + emotionRoll * 0.35;
  model.scale.set(
    idleBaseScale.x - Math.sin(t * 1.15) * 0.0018,
    idleBaseScale.y + Math.sin(t * 1.15) * 0.0036,
    idleBaseScale.z - Math.sin(t * 1.15) * 0.0018
  );
}

function applyLookAt(model, targetCamera) {
  if (!model || !targetCamera) {
    return;
  }

  model.getWorldPosition(avatarWorldPosition);
  const targetYaw = Math.atan2(
    targetCamera.position.x - avatarWorldPosition.x,
    targetCamera.position.z - avatarWorldPosition.z
  );
  const targetPitch = Math.atan2(
    targetCamera.position.y - avatarWorldPosition.y,
    Math.max(0.001, targetCamera.position.z - avatarWorldPosition.z)
  );
  const limitedYaw = THREE.MathUtils.clamp(targetYaw, -0.11, 0.11);
  const limitedPitch = THREE.MathUtils.clamp(targetPitch * 0.18, -0.045, 0.03);
  model.userData.lookYaw = Number(model.userData.baseYaw || 0) + limitedYaw;
  model.userData.lookPitch = Number(model.userData.basePitch || 0) + limitedPitch;
}

function applyConversationGestures(rig) {
  if (!rig) {
    return;
  }

  const t = clock.getElapsedTime();
  const speakingAmount = isSpeaking ? 1 : 0.22;
  const leftLift = Math.sin(t * 2.6) * 0.05 * speakingAmount;
  const rightLift = Math.sin(t * 2.1 + 0.9) * 0.05 * speakingAmount;
  const handWave = Math.sin(t * 3.2) * 0.08 * speakingAmount;
  const attentiveYaw = pointerCurrent.x * 0.1;
  const attentivePitch =
    isListening && !isSpeaking && !isBusy
      ? Math.sin(Date.now() * 0.005) * 0.05
      : 0;

  const applyBone = (bone, rotationOffsets) => {
    if (!bone?.userData?.baseRotation) {
      return;
    }

    bone.rotation.x = bone.userData.baseRotation.x + (rotationOffsets.x || 0);
    bone.rotation.y = bone.userData.baseRotation.y + (rotationOffsets.y || 0);
    bone.rotation.z = bone.userData.baseRotation.z + (rotationOffsets.z || 0);
  };

  applyBone(rig.leftUpperArm, {
    x: -0.12 * speakingAmount + leftLift,
    z: -0.08 * speakingAmount,
  });
  applyBone(rig.rightUpperArm, {
    x: -0.12 * speakingAmount + rightLift,
    z: 0.08 * speakingAmount,
  });
  applyBone(rig.leftForeArm, {
    x: -0.18 * speakingAmount + handWave * 0.4,
  });
  applyBone(rig.rightForeArm, {
    x: -0.18 * speakingAmount - handWave * 0.4,
  });
  applyBone(rig.leftHand, {
    z: -0.08 * speakingAmount + handWave * 0.25,
  });
  applyBone(rig.rightHand, {
    z: 0.08 * speakingAmount - handWave * 0.25,
  });

  if (rig.head?.userData?.baseRotation) {
    rig.head.rotation.x =
      rig.head.userData.baseRotation.x
      + Math.sin(t * 0.75) * 0.03
      + attentivePitch;
    rig.head.rotation.y =
      rig.head.userData.baseRotation.y
      + Math.sin(t * 0.45) * 0.04
      + attentiveYaw;
  }

  if (rig.neck?.userData?.baseRotation) {
    rig.neck.rotation.y =
      rig.neck.userData.baseRotation.y
      + Math.sin(t * 0.45) * 0.02
      + attentiveYaw * 0.5;
  }
}

function frameAvatarForView(root) {
  if (!root || !camera) {
    return;
  }

  avatarBox.setFromObject(root);
  avatarBox.getCenter(avatarCenter);
  avatarBox.getSize(avatarSize);

  const estimatedHeadY = avatarBox.min.y + avatarSize.y * 0.86;

  root.position.x -= avatarCenter.x;
  root.position.z -= avatarCenter.z;
  root.position.y += FACE_TARGET_Y - estimatedHeadY;

  const cameraDistance = Math.min(
    CAMERA_MAX_DISTANCE,
    Math.max(CAMERA_MIN_DISTANCE, avatarSize.y * 0.42)
  );

  camera.position.set(CAMERA_SIDE_OFFSET, 1.5, cameraDistance);
  camera.lookAt(0, FACE_TARGET_Y, 0);
}

function mountAvatar(root, options = {}) {
  if (!avatarPivot) {
    return;
  }

  avatarPivot.clear();
  avatar = root;
  activeAvatarRoot = root;
  avatarPivot.add(root);

  fallbackHead = options.fallbackHead || null;
  fallbackMouth = options.fallbackMouth || null;
  activeEyeMeshes = options.fallbackEyes || collectEyeMeshes(root);
  activeGestureRig = options.gestureRig || null;
  root.userData.baseYaw = root.rotation.y;
  root.userData.basePitch = root.rotation.x;

  idleBaseY = root.position.y;
  idleBaseScale.copy(root.scale);

  lipSyncController.bindAvatar(root);
  lipSyncController.bindFallbackMouth(fallbackMouth);
  applyEmotion(root, currentEmotion, {
    pivot: avatarPivot,
    fallbackHead,
  });
  startBlinking(options.meshes || []);
}

function updateAvatarButtons() {
  const buttons = document.querySelectorAll("#avatarSelector button");
  for (const button of buttons) {
    const target = button.getAttribute("data-avatar") || button.textContent || "";
    const isSelected = target.trim().toLowerCase() === avatarModel;
    button.style.opacity = isSelected ? "1" : "0.72";
    button.style.boxShadow = isSelected ? "0 0 0 2px rgba(255,255,255,0.25)" : "none";
  }
}

function loadAvatar(type = avatarModel) {
  avatarModel = String(type || "female").trim().toLowerCase() || "female";
  localStorage.setItem("chittee_avatar_model", avatarModel);
  const requestVersion = ++avatarLoadVersion;
  const modelPath = `/static/models/${avatarModel}.glb`;
  eyeBones = [];
  headBone = null;
  targetX = 0;
  targetY = 0;
  smoothX = 0;
  smoothY = 0;

  if (activeAvatarRoot && avatarPivot) {
    avatarPivot.remove(activeAvatarRoot);
    activeAvatarRoot = null;
    avatar = null;
  }

  updateAvatarButtons();
  setStatus(`Loading ${avatarModel} avatar...`);

  loader.load(
    modelPath,
    (gltf) => {
      if (requestVersion !== avatarLoadVersion) {
        return;
      }

      const avatar = gltf.scene;
      avatar.position.set(0, 0, 0);
      avatar.scale.set(1.1, 1.1, 1.1);
      const meshes = [];
      avatar.traverse((obj) => {
        if (obj?.isMesh) {
          meshes.push(obj);
        }
        if (obj?.isBone) {
          const boneName = String(obj.name || "").toLowerCase();
          if (boneName.includes("eye")) {
            obj.userData.eyeBaseRotationX = obj.rotation.x;
            obj.userData.eyeBaseRotationY = obj.rotation.y;
            eyeBones.push(obj);
          }
          if (!headBone && boneName.includes("head")) {
            headBone = obj;
          }
        }
      });
      console.log("Eye bones:", eyeBones.length);
      const gestureRig = collectGestureRig(avatar);
      frameAvatarForView(avatar);
      mountAvatar(avatar, { meshes, gestureRig });
      inspectMorphTargets(avatar);
      console.log("Avatar loaded:", avatarModel);
      setStatus("Listening...");
    },
    undefined,
    (error) => {
      if (requestVersion !== avatarLoadVersion) {
        return;
      }

      console.error("Avatar loading error:", error);

      const fallback = createFallbackAvatar();
      frameAvatarForView(fallback);
      mountAvatar(fallback, {
        fallbackHead,
        fallbackMouth,
        fallbackEyes,
        meshes: [...fallbackEyes, fallbackHead].filter(Boolean),
        gestureRig: null,
      });
      setStatus(`Listening... ${avatarModel} avatar not found, using fallback face.`);
    }
  );
}

function initAvatar() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color("#0a0f1c");

  camera = new THREE.PerspectiveCamera(
    30,
    window.innerWidth / Math.max(window.innerHeight, 1),
    0.1,
    100
  );
  camera.position.set(0.0, 1.5, 1.0);
  camera.lookAt(0, 1.5, 0);

  renderer = new THREE.WebGLRenderer({
    canvas: canvas || undefined,
    alpha: false,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.setPixelRatio(Math.min((window.devicePixelRatio || 1) * 1.2, 2.2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (!canvas) {
    document.body.appendChild(renderer.domElement);
  }

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
  scene.add(ambientLight);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
  keyLight.position.set(1, 2, 2);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x00ffff, 0.8);
  rimLight.position.set(-1, 1, -2);
  scene.add(rimLight);

  const bgLight = new THREE.PointLight(0x00ffff, 1, 10);
  bgLight.position.set(0, 2, -2);
  scene.add(bgLight);

  avatarPivot = new THREE.Group();
  scene.add(avatarPivot);

  const animate = () => {
    requestAnimationFrame(animate);

    const targetCameraZ = isSpeaking ? 0.9 : 1.0;
    camera.position.z = THREE.MathUtils.lerp(camera.position.z, targetCameraZ, 0.06);
    updateTargets();

    if (activeAvatarRoot) {
      applyLookAt(activeAvatarRoot, camera);
      applyIdleMotion(activeAvatarRoot);
      applyConversationGestures(activeGestureRig);
      updateEyeMovement();
    }

    renderer.render(scene, camera);
  };

  animate();

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  window.addEventListener("mousemove", (event) => {
    pointerTarget.x = (event.clientX / window.innerWidth - 0.5) * 0.3;
    pointerTarget.y = (event.clientY / window.innerHeight - 0.5) * 0.2;
  });

  loadAvatar(avatarModel);
}

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus("Camera access is not available in this environment.");
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    cameraFeed.srcObject = stream;
  } catch (error) {
    setStatus("Camera permission denied.");
  }
}

function checkMicrophonePermission() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    console.error("Microphone error:", "getUserMedia unavailable");
    return;
  }

  navigator.mediaDevices
    .getUserMedia(getAudioConstraints())
    .then((stream) => {
      stream.getTracks().forEach((track) => track.stop());
    })
    .catch((error) => {
      console.error("Microphone error:", error);
    });
}

function stopSpeaking() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }

  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = "";
  }

  if (window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }

  isSpeaking = false;
  lipSyncController.stop();
  updateMicToggleButton();
}

function stopAllAudio() {
  stopTTS();
}

function interruptAI() {
  console.log("Interrupting AI");
  speechQueue = [];
  speechBuffer = "";
  cleanupPreloadedAudio();

  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
  }

  isSpeaking = false;
  stopTTS();
  setAttention(isListening ? "listening" : "idle");
  setStatus("Listening...");
}

function stopMicStream() {
  if (!micStream) {
    return;
  }

  micStream.getTracks().forEach((track) => track.stop());
  micStream = null;
}

async function stopInterruptMonitor() {
  if (interruptMonitorFrameId !== null) {
    cancelAnimationFrame(interruptMonitorFrameId);
    interruptMonitorFrameId = null;
  }

  if (interruptMonitorAudioContext) {
    try {
      await interruptMonitorAudioContext.close();
    } catch (error) {
      // Ignore monitor teardown errors.
    }
    interruptMonitorAudioContext = null;
  }

  if (interruptMonitorStream) {
    interruptMonitorStream.getTracks().forEach((track) => track.stop());
    interruptMonitorStream = null;
  }
}

function stopRecording(send = false) {
  shouldProcessRecording = Boolean(send);
  void cleanupRecordingResources();

  if (recorder && recorder.state !== "inactive") {
    recorder.stop();
    return;
  }

  stopMicStream();
  recorder = null;
  isRecording = false;
  updateMicToggleButton();
}

function stopTTS() {
  activeSpeechGeneration += 1;
  speechQueue = [];
  speechBuffer = "";
  cleanupPreloadedAudio();

  if (abortController) {
    abortController.abort();
    abortController = null;
  }

  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }

  if (currentAudioResolve) {
    currentAudioResolve();
    currentAudioResolve = null;
  }

  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = "";
  }

  stopSpeaking();
  void stopInterruptMonitor();
}

async function startInterruptMonitor(generationId) {
  await stopInterruptMonitor();

  if (!isListening || !isSpeaking) {
    return;
  }

  try {
    interruptMonitorStream = await navigator.mediaDevices.getUserMedia(getAudioConstraints());
  } catch (error) {
    return;
  }

  const { analyser, audioContext } = createAudioAnalyser(interruptMonitorStream);
  interruptMonitorAudioContext = audioContext;
  const data = new Uint8Array(analyser.fftSize);
  let activeFrames = 0;

  const check = () => {
    if (!isSpeaking || generationId !== activeSpeechGeneration) {
      void stopInterruptMonitor();
      return;
    }

    analyser.getByteTimeDomainData(data);

    let sumSquares = 0;
    for (let i = 0; i < data.length; i += 1) {
      const normalized = (data[i] - 128) / 128;
      sumSquares += normalized * normalized;
    }

    const rms = Math.sqrt(sumSquares / Math.max(data.length, 1));

    if (rms > 0.08) {
      activeFrames += 1;
    } else {
      activeFrames = 0;
    }

    if (activeFrames >= 4) {
      console.log("Avatar interrupt detected");
      interruptAI();
      return;
    }

    interruptMonitorFrameId = requestAnimationFrame(check);
  };

  interruptMonitorFrameId = requestAnimationFrame(check);
}

function handleStreamChunk(textChunk, emotion = "neutral", generationId = activeSpeechGeneration) {
  const normalizedChunk = String(textChunk || "").replace(/\s+/g, " ").trim();
  if (!normalizedChunk) {
    return;
  }

  speechBuffer = `${speechBuffer} ${normalizedChunk}`.trim();

  if (shouldFlush(speechBuffer)) {
    console.log("Chunk speaking:", speechBuffer.trim());
    speakChunk(speechBuffer.trim(), emotion, generationId);
    speechBuffer = "";
    lastFlushTime = Date.now();
  }
}

function finalizeSpeech(emotion = "neutral", generationId = activeSpeechGeneration) {
  if (!speechBuffer.trim()) {
    return;
  }

  console.log("Chunk speaking:", speechBuffer.trim());
  speakChunk(speechBuffer.trim(), emotion, generationId);
  speechBuffer = "";
  lastFlushTime = Date.now();
}

function speakChunk(text, emotion = "neutral", generationId = activeSpeechGeneration) {
  const segment = String(text || "").trim();
  if (!segment || generationId !== activeSpeechGeneration || voiceMuted) {
    return;
  }

  speechQueue.push({
    text: segment,
    emotion,
    generationId,
  });
  void processSpeechQueue();
}

async function preloadNextAudio() {
  cleanupPreloadedAudio();

  const nextChunk = speechQueue.find(
    (item) => item.generationId === activeSpeechGeneration && !voiceMuted
  );
  if (!nextChunk) {
    return;
  }

  const preloadKey = buildSpeechKey(nextChunk);
  nextAudioKey = preloadKey;
  adjustSpeechStyle(nextChunk.emotion);

  try {
    const response = await fetch("/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: nextChunk.text,
        avatar: avatarModel || "female",
      }),
    });

    if (!response.ok || nextAudioKey !== preloadKey) {
      return;
    }

    const audioBlob = await response.blob();
    if (nextAudioKey !== preloadKey) {
      return;
    }

    nextAudioUrl = URL.createObjectURL(audioBlob);
    nextAudio = new Audio(nextAudioUrl);
    applyAudioPlaybackStyle(nextAudio);
  } catch (error) {
    console.error("Preload TTS error:", error);
    cleanupPreloadedAudio();
  }
}

async function processSpeechQueue() {
  if (isSpeaking || speechQueue.length === 0) {
    return;
  }

  const nextChunk = speechQueue.shift();
  if (!nextChunk) {
    return;
  }

  const { text, emotion, generationId } = nextChunk;
  if (!text || generationId !== activeSpeechGeneration || voiceMuted) {
    void processSpeechQueue();
    return;
  }

  isSpeaking = true;
  setAttention("speaking");
  updateMicToggleButton();
  void startInterruptMonitor(generationId);
  console.log("Speaking:", text);
  adjustSpeechStyle(emotion);

  try {
    const currentKey = buildSpeechKey(nextChunk);
    if (nextAudio && nextAudioKey === currentKey) {
      currentAudio = nextAudio;
      currentAudioUrl = nextAudioUrl;
      nextAudio = null;
      nextAudioUrl = "";
      nextAudioKey = "";
      applyAudioPlaybackStyle(currentAudio);
    } else {
      const response = await fetch("/tts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text,
          avatar: avatarModel || "female",
          rate: speechRate,
          pitch: speechPitch,
        }),
      });

      if (!response.ok || generationId !== activeSpeechGeneration) {
        throw new Error(`TTS ${response.status}`);
      }

      const audioBlob = await response.blob();
      if (generationId !== activeSpeechGeneration) {
        isSpeaking = false;
        updateMicToggleButton();
        return;
      }

      currentAudioUrl = URL.createObjectURL(audioBlob);
      currentAudio = new Audio(currentAudioUrl);
      applyAudioPlaybackStyle(currentAudio);
    }

    if (!lipSyncController.start(currentAudio)) {
      lipSyncController.pulse();
    }

    if (speechQueue.length > 0) {
      void preloadNextAudio();
    }

    currentAudio.onended = async () => {
      if (currentAudioUrl) {
        URL.revokeObjectURL(currentAudioUrl);
        currentAudioUrl = "";
      }

      currentAudio = null;
      currentAudioResolve = null;
      lipSyncController.stop();
      await stopInterruptMonitor();
      updateMicToggleButton();
      isSpeaking = false;
      setAttention(isListening ? "listening" : "idle");
      void processSpeechQueue();
    };

    currentAudio.onerror = async (error) => {
      console.error("TTS error:", error);
      if (currentAudioUrl) {
        URL.revokeObjectURL(currentAudioUrl);
        currentAudioUrl = "";
      }
      currentAudio = null;
      currentAudioResolve = null;
      isSpeaking = false;
      setAttention(isListening ? "listening" : "idle");
      lipSyncController.stop();
      await stopInterruptMonitor();
      updateMicToggleButton();
      void processSpeechQueue();
    };

    await currentAudio.play();
  } catch (error) {
    console.error("TTS error:", error);
    if (currentAudioUrl) {
      URL.revokeObjectURL(currentAudioUrl);
      currentAudioUrl = "";
    }
    currentAudio = null;
    currentAudioResolve = null;
    isSpeaking = false;
    setAttention(isListening ? "listening" : "idle");
    lipSyncController.stop();
    await stopInterruptMonitor();
    updateMicToggleButton();
    void processSpeechQueue();
  }
}

async function waitForSpeechQueue(generationId) {
  if (generationId !== activeSpeechGeneration) {
    return;
  }

  while (
    generationId === activeSpeechGeneration
    && (isSpeaking || speechQueue.some((item) => item.generationId === generationId))
  ) {
    await wait(50);
  }
}

async function handleUserMessage(text) {
  const userText = String(text || "").trim();
  if (!userText || isBusy) {
    return;
  }

  isBusy = true;
  setAttention("thinking");
  stopTTS();
  setStatus(`You: ${userText}`);

  abortController = new AbortController();
  const generationId = activeSpeechGeneration;

  try {
    const response = await fetch("/chat?stream=1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: userText,
        stream: true,
        chat_id: chatId,
      }),
      signal: abortController.signal,
    });

    if (!response.ok || !response.body) {
      throw new Error(`Chat ${response.status}`);
    }

    const nextChatId = response.headers.get("X-Chat-ID");
    if (nextChatId) {
      chatId = nextChatId;
      localStorage.setItem("chittee_chat_id", chatId);
    }

    const emotion = (response.headers.get("X-Emotion") || "neutral").trim().toLowerCase();
    currentEmotion = emotion || "neutral";
    applyEmotion(activeAvatarRoot, currentEmotion, {
      pivot: avatarPivot,
      fallbackHead,
    });

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let fullReply = "";
    speechBuffer = "";
    lastFlushTime = Date.now();

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      const chunk = decoder.decode(value, { stream: true });
      if (!chunk) {
        continue;
      }

      fullReply += chunk;
      handleStreamChunk(chunk, currentEmotion, generationId);

      const preview = fullReply.trim().slice(0, 180);
      if (preview) {
        setStatus(`Chittee: ${preview}`);
      }
    }

    fullReply = (fullReply + decoder.decode()).trim();
    finalizeSpeech(currentEmotion, generationId);

    await waitForSpeechQueue(generationId);

    if (fullReply) {
      setStatus(`Chittee: ${fullReply.slice(0, 180)}`);
    }
  } catch (error) {
    if (error?.name !== "AbortError") {
      console.error("Avatar chat failed:", error);
      setStatus("Avatar mode could not complete that turn.");
    }
  } finally {
    if (abortController?.signal?.aborted) {
      setStatus("Listening...");
    }
    abortController = null;
    isBusy = false;
    if (!isSpeaking) {
      setAttention(isListening ? "listening" : "idle");
    }
  }
}

async function recordAndTranscribe() {
  if (!isListening) {
    setAttention("idle");
    return "";
  }

  if (isSpeaking) {
    console.log("Blocked: AI speaking");
    return "";
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus("Microphone access is not available in this environment.");
    await wait(1000);
    return "";
  }

  if (typeof MediaRecorder === "undefined") {
    setStatus("MediaRecorder is not available in this browser.");
    await wait(1000);
    return "";
  }

  try {
    micStream = await navigator.mediaDevices.getUserMedia(getAudioConstraints());
  } catch (error) {
    console.error("Microphone error:", error);
    setStatus("Microphone permission denied.");
    await wait(1000);
    return "";
  }

  return new Promise((resolve) => {
    const { analyser, audioContext } = createAudioAnalyser(micStream);
    analyserAudioContext = audioContext;
    recorder = createAudioRecorder(micStream);
    audioChunks = [];
    speechDetected = false;
    lastSpeechTime = 0;
    shouldProcessRecording = true;
    isRecording = true;
    setAttention("listening");
    updateMicToggleButton();
    setStatus("Listening...");

    const data = new Uint8Array(analyser.fftSize);
    let animationFrameId = null;

    const stopDetection = () => {
      if (animationFrameId !== null) {
        cancelAnimationFrame(animationFrameId);
        animationFrameId = null;
      }
    };

    const detectSpeech = () => {
      analyser.getByteTimeDomainData(data);

      let sumSquares = 0;
      for (let i = 0; i < data.length; i += 1) {
        const normalized = (data[i] - 128) / 128;
        sumSquares += normalized * normalized;
      }

      const rms = Math.sqrt(sumSquares / Math.max(data.length, 1));

      if (rms > 0.04) {
        if (isSpeaking) {
          interruptAI();
        }
        speechDetected = true;
        lastSpeechTime = Date.now();
      }

      if (speechDetected && Date.now() - lastSpeechTime > 1500) {
        stopDetection();
        stopRecording(true);
        return;
      }

      animationFrameId = requestAnimationFrame(detectSpeech);
    };

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        audioChunks.push(event.data);
      }
    };

    recorder.onstop = async () => {
      isRecording = false;
      isProcessing = true;
      updateMicToggleButton();

      try {
        if (!shouldProcessRecording || !speechDetected) {
          console.log("Ignored noise");
          resolve("");
          return;
        }

        const blob = new Blob(audioChunks, { type: "audio/webm" });
        if (blob.size < 8000) {
          console.log("Ignored tiny audio");
          resolve("");
          return;
        }

        const formData = new FormData();
        formData.append("audio", blob, "avatar-input.webm");

        const response = await fetch("/stt", {
          method: "POST",
          body: formData,
        });

        if (!response.ok) {
          throw new Error(`STT ${response.status}`);
        }

        const data = await response.json();
        const transcript = String(data.text || "").trim();

        if (!transcript || transcript.length < 2) {
          console.log("Ignored empty speech");
          resolve("");
          return;
        }

        resolve(transcript);
      } catch (error) {
        console.error("STT error:", error);
        resolve("");
      } finally {
        stopDetection();
        await cleanupRecordingResources();
        stopMicStream();
        recorder = null;
        audioChunks = [];
        shouldProcessRecording = false;
        speechDetected = false;
        isProcessing = false;
        updateMicToggleButton();
      }
    };

    interruptAI();
    recorder.start();
    detectSpeech();
    recordingTimeoutId = window.setTimeout(() => {
      if (recorder && recorder.state === "recording") {
        stopRecording(true);
      }
    }, 10000);
  });
}

async function startConversationLoop() {
  if (!isAvatarMode || conversationLoopStarted) {
    return;
  }

  isListening = true;
  conversationLoopStarted = true;

  while (isListening) {
    const transcript = await recordAndTranscribe();

    if (!isListening) {
      break;
    }

    const normalized = String(transcript || "").trim();
    if (!normalized || normalized.length < 2) {
      continue;
    }

    const lowered = normalized.toLowerCase();
    if (lowered.includes("be quiet")) {
      voiceMuted = true;
      stopTTS();
      setStatus("Voice muted. Say 'resume chittee' to enable voice again.");
      continue;
    }

    if (lowered.includes("resume chittee") || lowered === "resume") {
      voiceMuted = false;
      setStatus("Voice output resumed.");
      continue;
    }

    await handleUserMessage(normalized);
  }

  conversationLoopStarted = false;
}

function setAvatar(type) {
  stopRecording(false);
  stopAllAudio();
  loadAvatar(type);
}

window.setAvatar = setAvatar;
window.selectAvatar = setAvatar;

initAvatar();
startCamera();
checkMicrophonePermission();
updateMicToggleButton();
setAttention("idle");
window.addEventListener("load", () => {
  if (isAvatarMode) {
    setAttention("listening");
    setStatus("Listening...");
    void startConversationLoop();
  }
});
window.addEventListener("beforeunload", () => {
  isAvatarMode = false;
  isListening = false;
  setAttention("idle");
  stopRecording(false);
  stopTTS();
  stopMicStream();
  void stopInterruptMonitor();
});
