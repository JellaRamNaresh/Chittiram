import io

from flask import Blueprint, jsonify, request, send_file

from services.tts_service import generate_speech


tts_bp = Blueprint("tts", __name__)


@tts_bp.route("/tts", methods=["GET", "POST"])
def tts():
    if request.method == "GET":
        return jsonify(
            {
                "message": "Use POST /tts with JSON body: {'text': 'your text'} to generate audio."
            }
        ), 200

    data = request.get_json(silent=True) or {}
    text = data.get("text")
    avatar_type = data.get("avatar")

    if not text:
        return jsonify({"error": "Text is required"}), 400

    generated_audio = generate_speech(text, avatar_type=avatar_type)

    if generated_audio:
        audio_bytes, mimetype = generated_audio
        return send_file(io.BytesIO(audio_bytes), mimetype=mimetype)

    return jsonify({"error": "TTS generation failed"}), 500
