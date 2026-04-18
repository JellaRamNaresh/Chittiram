import os
import tempfile

import ffmpeg
import whisper


_model = whisper.load_model("base")


def _convert_audio_to_wav(input_path: str, output_path: str) -> None:
    (
        ffmpeg.input(input_path)
        .output(output_path, ac=1, ar=16000, af="volume=1.5")
        .overwrite_output()
        .run(quiet=True)
    )


def transcribe_audio(webm_path: str) -> str:
    wav_fd, wav_path = tempfile.mkstemp(suffix=".wav")
    os.close(wav_fd)

    try:
        _convert_audio_to_wav(webm_path, wav_path)
        result = _model.transcribe(
            wav_path,
            fp16=False,
            language="en",
            temperature=0,
            best_of=3,
            beam_size=5,
        )
        return str(result.get("text", "")).strip()
    finally:
        for path in (webm_path, wav_path):
            if path and os.path.exists(path):
                try:
                    os.remove(path)
                except OSError:
                    pass
