const MOUTH_OPEN_ALIASES = ["mouthOpen", "jawOpen", "viseme_aa", "viseme_AA"];

function collectMorphMeshes(root) {
  const meshes = [];

  root?.traverse?.((node) => {
    if (node?.isMesh && node.morphTargetDictionary) {
      meshes.push(node);
    }
  });

  return meshes;
}

function setMorphValue(meshes, aliases, value) {
  for (const mesh of meshes) {
    const dictionary = mesh.morphTargetDictionary || {};
    const influences = mesh.morphTargetInfluences || [];

    for (const alias of aliases) {
      const index = dictionary[alias];
      if (index === undefined) {
        continue;
      }
      influences[index] = value;
    }
  }
}

export function startLipSync(initialAvatar, options = {}) {
  let avatar = initialAvatar || null;
  let fallbackMouth = options.fallbackMouth || null;
  let meshes = collectMorphMeshes(avatar);
  let audioContext = null;
  let analyser = null;
  let dataArray = null;
  let animationFrameId = null;
  let pulseIntervalId = null;

  function updateMouth(energy) {
    const normalized = Math.min(Math.max(Number(energy || 0) / 5000, 0), 1);
    setMorphValue(meshes, MOUTH_OPEN_ALIASES, normalized);

    if (fallbackMouth) {
      fallbackMouth.scale.y = 0.18 + normalized * 1.15;
      fallbackMouth.position.y = -0.6 - normalized * 0.03;
    }
  }

  function stop() {
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }

    if (pulseIntervalId !== null) {
      clearInterval(pulseIntervalId);
      pulseIntervalId = null;
    }

    if (audioContext) {
      audioContext.close().catch(() => {});
      audioContext = null;
    }

    analyser = null;
    dataArray = null;
    updateMouth(0);
  }

  function bindAvatar(nextAvatar) {
    avatar = nextAvatar || null;
    meshes = collectMorphMeshes(avatar);
    updateMouth(0);
  }

  function bindFallbackMouth(nextFallbackMouth) {
    fallbackMouth = nextFallbackMouth || null;
    updateMouth(0);
  }

  function pulse() {
    stop();
    pulseIntervalId = window.setInterval(() => {
      updateMouth(1500 + Math.random() * 2500);
    }, 120);
  }

  function start(audio) {
    stop();

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx || !audio) {
      return false;
    }

    try {
      audioContext = new AudioCtx();
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.75;

      const source = audioContext.createMediaElementSource(audio);
      source.connect(analyser);
      analyser.connect(audioContext.destination);

      dataArray = new Uint8Array(analyser.frequencyBinCount);

      if (audioContext.state === "suspended") {
        audioContext.resume().catch(() => {});
      }

      const tick = () => {
        if (!analyser || !dataArray || audio.paused || audio.ended) {
          return;
        }

        analyser.getByteFrequencyData(dataArray);

        let energy = 0;
        for (let index = 0; index < dataArray.length; index += 1) {
          energy += dataArray[index];
        }

        updateMouth(energy);
        animationFrameId = requestAnimationFrame(tick);
      };

      animationFrameId = requestAnimationFrame(tick);
      return true;
    } catch (error) {
      stop();
      return false;
    }
  }

  return {
    bindAvatar,
    bindFallbackMouth,
    start,
    stop,
    pulse,
    updateMouth,
  };
}

export const createLipSyncController = startLipSync;

export function installAutoLipSync() {
  return null;
}
