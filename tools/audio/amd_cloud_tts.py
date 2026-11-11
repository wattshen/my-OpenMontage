"""AMD Cloud (Radeon) OmniVoice text-to-speech provider tool.

The endpoint is the one used by the magpie ``amd-cloud`` plugin. OmniVoice is
marked experimental and non-commercial by AMD; keep it out of monetized
pipelines. Measured latency on the public endpoint is roughly 100 seconds for
a short Chinese line, so this tool is intentionally not competitive in the
selector's automatic ranking.
"""

from __future__ import annotations

import base64
import os
import time
from pathlib import Path
from typing import Any

from tools.base_tool import (
    BaseTool,
    Determinism,
    ExecutionMode,
    ResourceProfile,
    RetryPolicy,
    ToolResult,
    ToolRuntime,
    ToolStability,
    ToolStatus,
    ToolTier,
)


class AMDCloudTTS(BaseTool):
    name = "amd_cloud_tts"
    version = "0.1.0"
    tier = ToolTier.VOICE
    capability = "tts"
    provider = "amd_cloud"
    stability = ToolStability.EXPERIMENTAL
    execution_mode = ExecutionMode.SYNC
    determinism = Determinism.STOCHASTIC
    runtime = ToolRuntime.API

    dependencies = ["env:AMD_CLOUD_API_KEY"]
    install_instructions = (
        "Set AMD_CLOUD_API_KEY to the AMD Cloud key from the magpie amd-cloud\n"
        "plugin (~/.config/magpie/plugin-auth.json -> amd-cloud.key).\n"
        "OmniVoice is non-commercial only and the public endpoint is slow."
    )
    fallback = "edge_tts"
    fallback_tools = ["edge_tts", "fish_audio_tts"]
    agent_skills = ["text-to-speech"]

    capabilities = [
        "text_to_speech",
        "voice_selection",
        "voice_cloning",
        "multilingual",
    ]
    supports = {
        "voice_cloning": True,
        "multilingual": True,
        "offline": False,
        "native_audio": True,
        "ssml": False,
    }
    best_for = [
        "low-cost Mandarin narration through AMD Cloud",
        "voice-clone narration from a short reference clip",
        "non-commercial drafts and capability tests",
    ]
    not_good_for = [
        "commercial use (OmniVoice is marked non-commercial only)",
        "latency-sensitive batch narration",
        "long-form production with tight turnaround",
    ]

    _VALID_MODELS = ("OmniVoice",)
    _KEY_ENVS = ("AMD_CLOUD_API_KEY", "AMD_TTS_API_KEY", "MAGPIE_AMD_TTS_KEY")
    API_URL = "https://developer.amd.com.cn/radeon/api/v1/audio/speech"
    _PRICE_PER_TOKEN = 3.5e-8

    input_schema = {
        "type": "object",
        "required": ["text"],
        "properties": {
            "text": {"type": "string", "description": "Text to convert to speech"},
            "model": {
                "type": "string",
                "enum": list(_VALID_MODELS),
                "default": "OmniVoice",
                "description": "AMD speech model. Only OmniVoice is currently exposed.",
            },
            "model_id": {
                "type": "string",
                "enum": list(_VALID_MODELS),
                "description": "Alias for model (selector compatibility).",
            },
            "voice": {
                "type": "string",
                "default": "female",
                "description": "Preset voice name used when no reference audio is supplied.",
            },
            "voice_id": {
                "type": "string",
                "description": "Alias for voice (selector compatibility).",
            },
            "language": {
                "type": "string",
                "default": "zh",
                "description": "Language code, e.g. zh or en.",
            },
            "speed": {
                "type": "number",
                "minimum": 0.5,
                "maximum": 2.0,
                "default": 1.0,
                "description": "Speech speed multiplier.",
            },
            "seed": {
                "type": "integer",
                "description": "Optional generation seed.",
            },
            "ref_audio_path": {
                "type": "string",
                "description": "Local WAV clip used for zero-shot voice cloning.",
            },
            "ref_text": {
                "type": "string",
                "description": "Transcript of ref_audio_path. Sent with the reference clip.",
            },
            "response_format": {
                "type": "string",
                "enum": ["wav"],
                "default": "wav",
                "description": "Audio container returned by the endpoint.",
            },
            "output_path": {"type": "string"},
        },
    }

    output_schema = {
        "type": "object",
        "properties": {
            "output": {"type": "string"},
            "provider": {"type": "string"},
            "model": {"type": "string"},
            "voice": {"type": ["string", "null"]},
            "language": {"type": "string"},
            "format": {"type": "string"},
            "text_length": {"type": "integer"},
        },
    }
    artifact_schema = {
        "type": "array",
        "items": {"type": "string"},
    }

    resource_profile = ResourceProfile(
        cpu_cores=1, ram_mb=256, vram_mb=0, disk_mb=100, network_required=True
    )
    retry_policy = RetryPolicy(
        max_retries=2, backoff_seconds=2.0, retryable_errors=["rate_limit", "timeout"]
    )
    idempotency_key_fields = [
        "text",
        "model",
        "voice",
        "language",
        "speed",
        "seed",
        "ref_audio_path",
        "ref_text",
    ]
    side_effects = [
        "writes audio file to output_path",
        "calls the AMD Cloud speech API",
    ]
    user_visible_verification = [
        "Listen to generated audio for pronunciation and naturalness",
    ]
    latency_p50_seconds = 110.0

    @classmethod
    def _normalized_inputs(cls, inputs: dict[str, Any]) -> dict[str, Any]:
        normalized = dict(inputs)
        if not normalized.get("model") and normalized.get("model_id"):
            normalized["model"] = normalized["model_id"]
        if not normalized.get("voice") and normalized.get("voice_id"):
            normalized["voice"] = normalized["voice_id"]
        normalized.setdefault("model", "OmniVoice")
        normalized.setdefault("voice", "female")
        return normalized

    def _get_api_key(self) -> str | None:
        for name in self._KEY_ENVS:
            value = os.environ.get(name, "").strip()
            if value:
                return value
        return None

    def get_status(self) -> ToolStatus:
        if self._get_api_key():
            return ToolStatus.AVAILABLE
        return ToolStatus.UNAVAILABLE

    def estimate_cost(self, inputs: dict[str, Any]) -> float:
        text = str(inputs.get("text", ""))
        return round(len(text) * self._PRICE_PER_TOKEN, 6)

    def execute(self, inputs: dict[str, Any]) -> ToolResult:
        api_key = self._get_api_key()
        if not api_key:
            return ToolResult(
                success=False,
                error="No AMD Cloud API key. " + self.install_instructions,
            )

        inputs = self._normalized_inputs(inputs)
        model = inputs["model"]
        if model not in self._VALID_MODELS:
            return ToolResult(
                success=False,
                error=(
                    f"Unknown AMD Cloud TTS model '{model}'. "
                    f"Valid values: {', '.join(self._VALID_MODELS)}."
                ),
            )

        start = time.time()
        try:
            result = self._generate(inputs, api_key=api_key, model=model)
        except Exception as exc:
            return ToolResult(
                success=False,
                error=f"AMD Cloud TTS failed: {self._safe_error(exc, api_key)}",
            )

        result.duration_seconds = round(time.time() - start, 2)
        if not result.cost_usd:
            result.cost_usd = self.estimate_cost(inputs)
        return result

    def _generate(
        self, inputs: dict[str, Any], *, api_key: str, model: str
    ) -> ToolResult:
        import requests

        text = str(inputs["text"])
        output_path = Path(inputs.get("output_path") or "amd_cloud_tts.wav")
        if output_path.suffix.lower() != ".wav":
            output_path = output_path.with_suffix(".wav")
        output_path.parent.mkdir(parents=True, exist_ok=True)

        payload: dict[str, Any] = {
            "model": model,
            "input": text,
            "language": str(inputs.get("language", "zh")),
            "response_format": "wav",
            "speed": float(inputs.get("speed", 1.0)),
        }

        reference_path = inputs.get("ref_audio_path")
        if reference_path:
            reference = Path(str(reference_path))
            if not reference.is_file():
                raise FileNotFoundError(f"Reference audio not found: {reference}")
            payload["ref_audio"] = (
                "data:audio/wav;base64,"
                + base64.b64encode(reference.read_bytes()).decode("ascii")
            )
            payload["ref_text"] = str(inputs.get("ref_text", ""))
        else:
            payload["voice"] = str(inputs.get("voice", "female"))

        if inputs.get("seed") is not None:
            payload["seed"] = int(inputs["seed"])

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        response = self._post_with_retries(headers, payload, inputs)
        audio = response.content
        if not audio:
            raise ValueError("AMD Cloud TTS returned no audio")
        if audio.lstrip()[:1] == b"{":
            raise ValueError(
                f"AMD Cloud TTS returned JSON instead of audio: "
                f"{audio[:500].decode('utf-8', errors='replace')}"
            )

        output_path.write_bytes(audio)
        return ToolResult(
            success=True,
            data={
                "provider": self.provider,
                "model": model,
                "voice": None if reference_path else payload["voice"],
                "language": payload["language"],
                "format": "wav",
                "text_length": len(text),
                "output": str(output_path),
            },
            artifacts=[str(output_path)],
            cost_usd=self.estimate_cost(inputs),
            model=f"amd-cloud/{model}",
        )

    def _post_with_retries(
        self, headers: dict[str, str], payload: dict[str, Any], inputs: dict[str, Any]
    ):
        import requests

        url = str(inputs.get("api_url") or "").strip() or self.API_URL
        last_error: Exception | None = None
        for attempt in range(self.retry_policy.max_retries + 1):
            try:
                response = requests.post(
                    url,
                    headers=headers,
                    json=payload,
                    timeout=240,
                )
                if response.status_code in (429, 500, 503) and attempt < (
                    self.retry_policy.max_retries
                ):
                    time.sleep(self.retry_policy.backoff_seconds * (2**attempt))
                    continue
                response.raise_for_status()
                return response
            except requests.HTTPError as exc:
                status = exc.response.status_code if exc.response is not None else None
                if status not in (429, 500, 503) or attempt >= (
                    self.retry_policy.max_retries
                ):
                    raise
                last_error = exc
                time.sleep(self.retry_policy.backoff_seconds * (2**attempt))
            except requests.RequestException as exc:
                last_error = exc
                if attempt >= self.retry_policy.max_retries:
                    raise
                time.sleep(self.retry_policy.backoff_seconds * (2**attempt))
        raise last_error or RuntimeError("AMD Cloud TTS request failed")

    @staticmethod
    def _safe_error(exc: Exception, api_key: str | None) -> str:
        message = str(exc)
        if api_key:
            message = message.replace(api_key, "***")
        return message
