"""Unit tests for the AMD Cloud OmniVoice TTS adapter."""

from __future__ import annotations

import base64
from unittest.mock import patch

import pytest

from tools.audio.amd_cloud_tts import AMDCloudTTS
from tools.base_tool import ToolStatus


class _FakeResponse:
    def __init__(self, content: bytes = b"RIFFfake-wav", status_code: int = 200):
        self.content = content
        self.status_code = status_code

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


@pytest.fixture
def api_key(monkeypatch):
    monkeypatch.setenv("AMD_CLOUD_API_KEY", "rc-test-secret")
    return "rc-test-secret"


@pytest.fixture
def no_api_key(monkeypatch):
    for name in AMDCloudTTS._KEY_ENVS:
        monkeypatch.delenv(name, raising=False)


class TestStatus:
    def test_unavailable_without_key(self, no_api_key):
        assert AMDCloudTTS().get_status() == ToolStatus.UNAVAILABLE

    def test_available_with_key(self, api_key):
        assert AMDCloudTTS().get_status() == ToolStatus.AVAILABLE

    def test_execute_fails_without_key(self, no_api_key):
        result = AMDCloudTTS().execute({"text": "hello"})
        assert result.success is False
        assert "AMD Cloud API key" in result.error


class TestGenerate:
    def test_writes_audio_and_sends_preset_voice(self, api_key, tmp_path):
        out = tmp_path / "line.wav"
        with patch("requests.post", return_value=_FakeResponse(b"RIFFaudio")) as post:
            result = AMDCloudTTS().execute(
                {
                    "text": "hello",
                    "voice_id": "male",
                    "language": "zh",
                    "speed": 1.1,
                    "output_path": str(out),
                }
            )

        assert result.success is True
        assert out.read_bytes() == b"RIFFaudio"
        assert result.data["provider"] == "amd_cloud"
        assert result.data["voice"] == "male"
        assert result.data["model"] == "OmniVoice"

        _, kwargs = post.call_args
        assert kwargs["headers"]["Authorization"] == "Bearer rc-test-secret"
        assert kwargs["json"] == {
            "model": "OmniVoice",
            "input": "hello",
            "language": "zh",
            "response_format": "wav",
            "speed": 1.1,
            "voice": "male",
        }

    def test_reference_audio_is_sent_as_data_url(self, api_key, tmp_path):
        ref = tmp_path / "ref.wav"
        ref.write_bytes(b"RIFFref")
        out = tmp_path / "clone.wav"
        with patch("requests.post", return_value=_FakeResponse()) as post:
            result = AMDCloudTTS().execute(
                {
                    "text": "hello",
                    "ref_audio_path": str(ref),
                    "ref_text": "reference transcript",
                    "output_path": str(out),
                }
            )

        assert result.success is True
        payload = post.call_args.kwargs["json"]
        assert payload["ref_audio"] == (
            "data:audio/wav;base64,"
            + base64.b64encode(b"RIFFref").decode("ascii")
        )
        assert payload["ref_text"] == "reference transcript"
        assert "voice" not in payload

    def test_json_error_body_is_rejected(self, api_key, tmp_path):
        out = tmp_path / "bad.wav"
        with patch(
            "requests.post",
            return_value=_FakeResponse(b'{"error":"quota exhausted"}'),
        ):
            result = AMDCloudTTS().execute({"text": "hello", "output_path": str(out)})

        assert result.success is False
        assert "returned JSON instead of audio" in result.error
        assert not out.exists()


class TestSelectorRouting:
    def test_env_default_routes_selector_to_amd(self, api_key, monkeypatch, tmp_path):
        from tools.audio.tts_selector import TTSSelector

        monkeypatch.setenv("OPENMONTAGE_TTS_PROVIDER", "amd_cloud")
        out = tmp_path / "selected.wav"
        with patch("requests.post", return_value=_FakeResponse(b"RIFFselected")):
            result = TTSSelector().execute(
                {
                    "text": "routed through the selector",
                    "model_id": "OmniVoice",
                    "voice_id": "female",
                    "output_path": str(out),
                }
            )

        assert result.success is True
        assert result.data["selected_provider"] == "amd_cloud"
        assert out.read_bytes() == b"RIFFselected"
