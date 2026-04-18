import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

let scene = null;
let camera = null;
let renderer = null;
let avatar = null;
let avatarMixer = null;
let mouthMesh = null;
let emotionMesh = null;
let emotionDefault = null;
let animationFrameId = null;
const clock = new THREE.Clock();

function findFirstMorphMesh(root) {
  let found = null;
  root.traverse((node) => {
    if (found) {
      return;
    }
    if (
      node.isMesh &&
      Array.isArray(node.morphTargetInfluences) &&
      node.morphTargetInfluences.length > 0
    ) {
      found = node;
    }
  });
  return found;
}

function resetMorphs(mesh) {
  if (!mesh || !Array.isArray(mesh.morphTargetInfluences)) {
    return;
  }
  for (let i = 0; i < mesh.morphTargetInfluences.length; i += 1) {
    mesh.morphTargetInfluences[i] = 0;
  }
}

function resizeRenderer() {
  if (!renderer || !camera) {
    return;
  }

  const target = renderer.domElement.parentElement;
  if (!target) {
    return;
  }

  const width = Math.max(target.clientWidth, 1);
  const height = Math.max(target.clientHeight, 1);
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

export function initAvatar(container) {
  if (!container) {
    return;
  }

  scene = new THREE.Scene();

  camera = new THREE.PerspectiveCamera(
    50,
    container.clientWidth / Math.max(container.clientHeight, 1),
    0.1,
    1000
  );

  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.0);
  keyLight.position.set(0.8, 1.2, 1.0);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0x88aaff, 0.35);
  fillLight.position.set(-1.0, 0.6, 0.6);
  scene.add(fillLight);

  const ambient = new THREE.AmbientLight(0xffffff, 0.35);
  scene.add(ambient);

  camera.position.z = 2.2;

  const animate = () => {
    animationFrameId = requestAnimationFrame(animate);
    if (avatarMixer) {
      avatarMixer.update(clock.getDelta());
    }
    renderer.render(scene, camera);
  };

  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
  }
  animate();

  window.addEventListener("resize", resizeRenderer);
  resizeRenderer();
}

export function loadAvatarModel(url) {
  if (!scene) {
    return;
  }

  const loader = new GLTFLoader();
  loader.load(
    url,
    (gltf) => {
      if (avatar) {
        scene.remove(avatar);
      }

      avatar = gltf.scene;
      avatar.position.set(0, -0.9, 0);
      avatar.scale.set(1.2, 1.2, 1.2);
      scene.add(avatar);

      avatarMixer = gltf.animations?.length ? new THREE.AnimationMixer(avatar) : null;
      if (avatarMixer) {
        for (const clip of gltf.animations) {
          avatarMixer.clipAction(clip).play();
        }
      }

      mouthMesh = findFirstMorphMesh(avatar);
      emotionMesh = mouthMesh;
      if (emotionMesh?.material?.color && !emotionDefault) {
        emotionDefault = emotionMesh.material.color.clone();
      }
    },
    undefined,
    (error) => {
      console.warn("AVATAR_MODEL_LOAD_FAILED", error);
    }
  );
}

export function animateMouth(volume) {
  const normalized = Math.min(Math.max(Number(volume || 0) / 140, 0), 1);
  if (!mouthMesh || !Array.isArray(mouthMesh.morphTargetInfluences)) {
    return;
  }

  // Index 0 is used as mouth-open channel for simple lip sync.
  mouthMesh.morphTargetInfluences[0] =
    mouthMesh.morphTargetInfluences[0] * 0.55 + normalized * 0.45;
}

export function setAvatarEmotion(emotion) {
  if (!avatar) {
    return;
  }

  const value = String(emotion || "").trim().toLowerCase();

  if (emotionMesh && Array.isArray(emotionMesh.morphTargetInfluences)) {
    resetMorphs(emotionMesh);

    switch (value) {
      case "happy":
        if (emotionMesh.morphTargetInfluences.length > 1) {
          emotionMesh.morphTargetInfluences[1] = 1;
        }
        break;
      case "sad":
        if (emotionMesh.morphTargetInfluences.length > 2) {
          emotionMesh.morphTargetInfluences[2] = 1;
        }
        break;
      case "angry":
        if (emotionMesh.morphTargetInfluences.length > 3) {
          emotionMesh.morphTargetInfluences[3] = 1;
        }
        break;
      default:
        break;
    }
  }

  if (emotionMesh?.material?.color) {
    if (!emotionDefault) {
      emotionDefault = emotionMesh.material.color.clone();
    }

    switch (value) {
      case "happy":
        emotionMesh.material.color.set("#b6ffd1");
        break;
      case "sad":
        emotionMesh.material.color.set("#9dbfff");
        break;
      case "angry":
        emotionMesh.material.color.set("#ffb0b0");
        break;
      default:
        emotionMesh.material.color.copy(emotionDefault);
        break;
    }
  }
}
