"""User-level voice settings shared by Backlot and the TTS selector.

The settings live in ``config/voice.yaml`` (gitignored) so they survive
upstream merges without touching the tracked ``config.yaml``. The catalog is
derived from each provider tool's input schema when it can be imported, with
curated fallbacks for environments where an optional dependency is missing.
"""

from __future__ import annotations

import importlib
import inspect
import json
import os
import re
import time
from pathlib import Path
from typing import Any

import yaml

from tools.base_tool import BaseTool

REPO_ROOT = Path(__file__).resolve().parent.parent
VOICE_CONFIG_PATH = REPO_ROOT / "config" / "voice.yaml"
ADAPTER_DRAFT_DIR = REPO_ROOT / ".backlot" / "adapter-drafts"

# Display order and copy for the settings page. Keep this list as the single
# source for the new-project TTS choices too.
# vendor = who makes the voice; value = the endpoint/gateway that serves it.
VENDOR_LABELS = {
    "amd": "AMD",
    "fish_audio": "Fish Audio",
    "microsoft": "Microsoft",
    "elevenlabs": "ElevenLabs",
    "bytedance": "字节跳动",
    "heygen": "HeyGen",
    "local": "本地",
}

PROVIDER_META = (
    {
        "value": "amd_cloud",
        "vendor": "amd",
        "label": "AMD OmniVoice",
        "hint": "非商用；实测约 100 秒/句",
        "module": "amd_cloud_tts",
        "endpoint": "https://developer.amd.com.cn/radeon/api/v1/audio/speech",
        "key_envs": ("AMD_CLOUD_API_KEY", "AMD_TTS_API_KEY", "MAGPIE_AMD_TTS_KEY"),
    },
    {
        "value": "fish_audio",
        "vendor": "fish_audio",
        "label": "Fish Audio",
        "hint": "中文推荐；需先在平台创建克隆音色",
        "module": "fish_audio_tts",
        "endpoint": "https://api.fish.audio/v1/tts",
        "key_envs": ("FISH_AUDIO_API_KEY",),
    },
    {
        "value": "edge",
        "vendor": "microsoft",
        "label": "Microsoft Edge 朗读",
        "hint": "免费、快，音质一般",
        "module": "edge_tts",
        "endpoint": "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1",
        "custom_endpoint": False,
        "key_envs": (),
    },
    {
        "value": "elevenlabs",
        "vendor": "elevenlabs",
        "label": "ElevenLabs（直连）",
        "hint": "表现力强；v4 需先确认报价",
        "module": "elevenlabs_tts",
        "endpoint": "https://api.elevenlabs.io/v1/text-to-speech",
        "key_envs": ("ELEVENLABS_API_KEY",),
    },
    {
        "value": "fal.ai",
        "vendor": "elevenlabs",
        "label": "ElevenLabs（fal 网关）",
        "hint": "走 fal 网关，按 fal 计费",
        "module": "fal_elevenlabs_tts",
        "endpoint": "https://queue.fal.run/fal-ai/elevenlabs/tts",
        "key_envs": ("FAL_KEY", "FAL_AI_API_KEY"),
    },
    {
        "value": "doubao",
        "vendor": "bytedance",
        "label": "Doubao Speech",
        "hint": "中文旁白",
        "module": "doubao_tts",
        "endpoint": "https://openspeech.bytedance.com/api/v3/tts/submit",
        "key_envs": ("DOUBAO_SPEECH_API_KEY",),
    },
    {
        "value": "azure",
        "vendor": "microsoft",
        "label": "Azure Speech",
        "hint": "微软神经语音",
        "module": "azure_tts",
        "endpoint": "https://{region}.tts.speech.microsoft.com",
        "key_envs": ("AZURE_SPEECH_KEY",),
    },
    {
        "value": "piper",
        "vendor": "local",
        "label": "Piper",
        "hint": "本地离线，零成本",
        "module": "piper_tts",
        "endpoint": "本地进程（不发网络请求）",
        "custom_endpoint": False,
        "key_envs": (),
    },
    {
        "value": "heygen",
        "vendor": "heygen",
        "label": "HeyGen Voice",
        "hint": "HeyGen 音色",
        "module": "heygen_tts",
        "endpoint": "https://api.heygen.com/v3/models/audio/tts",
        "key_envs": ("HEYGEN_API_KEY",),
    },
)

_VOICE_FIELDS = {
    "amd_cloud": "voice",
    "fish_audio": "reference_id",
    "edge": "voice",
    "elevenlabs": "voice_id",
    "fal.ai": "voice",
    "doubao": "voice_id",
    "azure": "voice",
    "heygen": "voice_id",
}

_VOICE_HINTS = {
    "amd_cloud": "预设音色名，如 female",
    "fish_audio": "Fish 平台的 reference_id",
    "edge": "如 zh-CN-YunxiNeural",
    "doubao": "留空则读取 DOUBAO_SPEECH_VOICE_TYPE",
    "azure": "如 en-US-AndrewMultilingualNeural",
    "heygen": "HeyGen 上已激活的音色 ID",
}

_CLONE_STYLES = {
    "amd_cloud": "reference_audio",
    "fish_audio": "voice_id",
    "elevenlabs": "voice_id",
    "heygen": "voice_id",
}

_PROVIDER_GUIDE = {
    "amd_cloud": {
        "use_case": "非商用中文草稿、参考音频克隆",
        "avoid": "商用成片、赶时间",
        "cost": "低",
        "latency": "约 100 秒/句",
    },
    "fish_audio": {
        "use_case": "中文成片、情绪旁白、克隆音色",
        "avoid": "完全离线",
        "cost": "按字符",
        "latency": "数秒/句",
    },
    "edge": {
        "use_case": "免费草稿、试节奏",
        "avoid": "品牌成片、克隆",
        "cost": "免费",
        "latency": "快",
    },
    "elevenlabs": {
        "use_case": "英文/多语种、高表现力、克隆",
        "avoid": "零成本草稿",
        "cost": "按字符",
        "latency": "中",
    },
    "fal.ai": {
        "use_case": "ElevenLabs 的备用网关",
        "avoid": "需要原生克隆管理",
        "cost": "按字符",
        "latency": "中",
    },
    "doubao": {
        "use_case": "中文口播、字级时间戳字幕",
        "avoid": "没有音色 ID 时",
        "cost": "按量",
        "latency": "中",
    },
    "azure": {
        "use_case": "长文本、企业旁白、稳定批量",
        "avoid": "强情绪中文",
        "cost": "按字符",
        "latency": "快",
    },
    "piper": {
        "use_case": "本地离线、隐私文本",
        "avoid": "高质量成片",
        "cost": "免费",
        "latency": "快",
    },
    "heygen": {
        "use_case": "数字人/Avatar、克隆音色",
        "avoid": "纯音频旁白",
        "cost": "按量",
        "latency": "中",
    },
}

_STATIC_MODELS = {
    "amd_cloud": ["OmniVoice"],
    "fish_audio": ["s2.1-pro", "s1", "s2-pro", "s2.1-pro-free"],
    "elevenlabs": [
        "eleven_v4",
        "eleven_v4_turbo",
        "eleven_v3",
        "eleven_multilingual_v2",
        "eleven_turbo_v2_5",
        "eleven_flash_v2_5",
    ],
    "fal.ai": ["eleven-v3", "multilingual-v2", "turbo-v2.5"],
    "piper": ["en_US-lessac-medium"],
    "heygen": ["heygen-voice-1", "heygen-voice-1-turbo", "heygen-voice-1-turbo-free"],
}

_DEFAULT_MODELS = {
    "amd_cloud": "OmniVoice",
    "fish_audio": "s2.1-pro",
    "elevenlabs": "eleven_multilingual_v2",
    "fal.ai": "eleven-v3",
    "piper": "en_US-lessac-medium",
    "heygen": "heygen-voice-1",
}

# Scenario presets are the primary UI: the user picks a job, not a provider.
# Applying one writes its provider/model into the normal selector fields.
SCENARIOS = (
    {
        "value": "zh-production",
        "order": 1,
        "label": "中文成片旁白",
        "provider": "fish_audio",
        "model": "s2.1-pro",
        "why": "中文自然度和情绪最稳，支持克隆音色。",
        "fit": "知识解说、抖音/B站口播、成片旁白",
        "tradeoff": "按字符计费",
    },
    {
        "value": "en-multilingual",
        "order": 2,
        "label": "英文 / 多语种",
        "provider": "elevenlabs",
        "model": "eleven_v3",
        "why": "英文表现力和多语种最强，情绪控制细。",
        "fit": "英文旁白、多语种版本、预告片",
        "tradeoff": "按字符计费；v4 需先确认报价",
    },
    {
        "value": "free-draft",
        "order": 3,
        "label": "免费草稿",
        "provider": "edge",
        "model": "",
        "why": "零成本、速度快，适合反复改稿。",
        "fit": "初稿、试节奏、批量预览",
        "tradeoff": "音色机械，表现力有限",
    },
    {
        "value": "expressive",
        "order": 4,
        "label": "高表现力 / 情绪",
        "provider": "elevenlabs",
        "model": "eleven_v3",
        "why": "情绪、停顿、角色感最强。",
        "fit": "故事、角色对白、情绪化口播",
        "tradeoff": "成本高；中文不如 Fish 自然",
    },
    {
        "value": "long-batch",
        "order": 5,
        "label": "长文本 / 批量",
        "provider": "azure",
        "model": "",
        "why": "稳定、长文本友好、风格可控。",
        "fit": "长解说、批量本地化、企业旁白",
        "tradeoff": "中文表现力一般",
    },
    {
        "value": "subtitle-sync",
        "order": 6,
        "label": "字幕同步",
        "provider": "doubao",
        "model": "",
        "why": "返回字级时间戳，字幕对齐省事。",
        "fit": "需要精确字幕、中文口播、批量剪辑",
        "tradeoff": "需配置 Doubao 音色 ID",
    },
    {
        "value": "avatar",
        "order": 7,
        "label": "数字人配套",
        "provider": "heygen",
        "model": "heygen-voice-1",
        "why": "与 HeyGen 头像/口型配套，音色统一。",
        "fit": "数字人口播、Avatar 视频",
        "tradeoff": "绑定 HeyGen 生态，按量计费",
    },
    {
        "value": "voice-clone",
        "order": 8,
        "label": "克隆音色",
        "provider": "fish_audio",
        "model": "s2.1-pro",
        "why": "复用现有克隆音色，跨项目保持一致。",
        "fit": "个人 IP、系列视频、固定角色",
        "tradeoff": "需先创建克隆音色或准备参考音频",
    },
)

SCENARIO_VALUES = {scenario["value"] for scenario in SCENARIOS}


def _tool_class(module_name: str) -> type[BaseTool] | None:
    module = importlib.import_module(f"tools.audio.{module_name}")
    for _, candidate in inspect.getmembers(module, inspect.isclass):
        if (
            issubclass(candidate, BaseTool)
            and candidate is not BaseTool
            and getattr(candidate, "capability", None) == "tts"
        ):
            return candidate
    return None


def _custom_meta() -> list[dict[str, Any]]:
    """Read user-added providers straight from the voice config file."""
    if not VOICE_CONFIG_PATH.is_file():
        return []
    try:
        raw = yaml.safe_load(VOICE_CONFIG_PATH.read_text(encoding="utf-8")) or {}
    except (OSError, ValueError):
        return []
    entries = raw.get("custom_providers") if isinstance(raw, dict) else None
    if not isinstance(entries, list):
        return []
    result = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        value = str(entry.get("value") or "").strip()
        module = str(entry.get("module") or "").strip()
        label = str(entry.get("label") or "").strip()
        if not (value and module and label):
            continue
        result.append({
            **entry,
            "value": value,
            "module": module,
            "label": label,
            "custom": True,
        })
    return result


def _all_meta() -> tuple[dict[str, Any], ...]:
    return (*PROVIDER_META, *_custom_meta(), *_draft_meta())


def _draft_meta() -> list[dict[str, Any]]:
    """Drafts whose adapter module now exists, so registration is implicit."""
    if not ADAPTER_DRAFT_DIR.is_dir():
        return []
    known = {item["value"] for item in (*PROVIDER_META, *_custom_meta())}
    result = []
    for path in sorted(ADAPTER_DRAFT_DIR.glob("*.json")):
        try:
            draft = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(draft, dict):
            continue
        provider = str(draft.get("provider") or "").strip()
        module = str(draft.get("module") or "").strip()
        if not provider or not module or provider in known:
            continue
        try:
            tool = _tool_class(module)
        except Exception:
            tool = None
        if tool is None or tool.provider != provider:
            continue
        props = (tool.input_schema or {}).get("properties", {})
        has_model_field = "model" in props or "model_id" in props
        models = [
            str(model).strip()
            for model in draft.get("models") or []
            if str(model).strip()
        ] if has_model_field else []
        key_env = str(draft.get("key_env") or "").strip()
        result.append({
            "value": provider,
            "module": module,
            "label": str(draft.get("supplier_name") or provider).strip(),
            "hint": "新建适配器",
            "endpoint": str(draft.get("endpoint") or "").strip(),
            "key_envs": [key_env] if key_env else [],
            "models": models,
            "default_model": models[0] if models else "",
            "guide": {},
            "custom": True,
        })
    return result


def _key_status(meta: dict[str, Any]) -> dict[str, Any]:
    envs = [str(name) for name in meta.get("key_envs") or ()]
    for name in envs:
        value = os.environ.get(name, "").strip()
        if value:
            return {
                "env": name,
                "configured": True,
                "prefix": value[:10],
            }
    return {"env": envs[0] if envs else "", "configured": False, "prefix": ""}


def provider_key(provider: str) -> str:
    meta = next((item for item in _all_meta() if item["value"] == provider), None)
    if meta is None:
        return ""
    for name in meta.get("key_envs") or ():
        value = os.environ.get(name, "").strip()
        if value:
            return value
    return ""


def _catalog_entry(meta: dict[str, Any]) -> dict[str, Any]:
    provider = meta["value"]
    module_name = meta["module"]
    custom = bool(meta.get("custom"))
    models = list(meta.get("models") or []) if custom else list(_STATIC_MODELS.get(provider, []))
    default_model = str(meta.get("default_model") or "") if custom else _DEFAULT_MODELS.get(provider, "")
    voice_field = str(meta.get("voice_field") or "") or _VOICE_FIELDS.get(provider)
    voice_default = ""
    clone_style = _CLONE_STYLES.get(provider)
    supports_clone = provider in _CLONE_STYLES
    model_field = None

    try:
        tool = _tool_class(module_name)
    except Exception:
        tool = None

    if tool is not None:
        props = (tool.input_schema or {}).get("properties", {})
        model_field = "model" if "model" in props else (
            "model_id" if "model_id" in props else None
        )
        model_prop = props.get(model_field) if model_field else {}
        schema_models = [str(value) for value in model_prop.get("enum") or []]
        if schema_models and not custom:
            models = schema_models
        if model_prop.get("default") and not custom:
            default_model = str(model_prop["default"])
        if voice_field is None:
            for field in ("voice", "voice_id", "reference_id"):
                if field in props:
                    voice_field = field
                    break
        if voice_field and voice_field in props:
            voice_default = str(props[voice_field].get("default") or "")
        if custom:
            clone_style = "reference_audio" if "ref_audio_path" in props else "voice_id"
        supports_clone = bool((tool.supports or {}).get("voice_cloning")) and (
            provider in _CLONE_STYLES or custom
        )

    if default_model in models:
        models = [default_model] + [model for model in models if model != default_model]

    vendor = str(meta.get("vendor") or provider)
    return {
        "value": provider,
        "custom": custom,
        "vendor": vendor,
        "vendor_label": VENDOR_LABELS.get(vendor, meta.get("vendor_label") or meta["label"]),
        "label": meta["label"],
        "hint": str(meta.get("hint") or ""),
        "endpoint": str(meta.get("endpoint") or "—"),
        "custom_endpoint": meta.get("custom_endpoint", True),
        "tool": module_name,
        "model_field": model_field,
        "models": models,
        "default_model": default_model,
        "voice_field": voice_field,
        "voice_default": voice_default,
        "voice_hint": _VOICE_HINTS.get(provider, ""),
        "supports_clone": supports_clone,
        "clone_style": clone_style,
        "guide": _PROVIDER_GUIDE.get(provider, meta.get("guide") or {}),
        "key": _key_status(meta),
    }


def provider_catalog() -> list[dict[str, Any]]:
    return [_catalog_entry(meta) for meta in _all_meta()]


def scenario_presets() -> list[dict[str, Any]]:
    return [dict(scenario) for scenario in SCENARIOS]


def get_scenario(
    value: str, config: dict[str, Any] | None = None
) -> dict[str, Any] | None:
    """Resolve a scenario id to its configured provider and model."""
    definition = next(
        (scenario for scenario in SCENARIOS if scenario["value"] == value), None
    )
    if definition is None:
        return None
    mapping = (config or load_voice_config()).get("scenarios", {}).get(value, {})
    resolved = {
        **definition,
        "provider": mapping.get("provider") or definition["provider"],
        "model": mapping["model"] if "model" in mapping else definition["model"],
        "endpoint": mapping.get("endpoint") or "",
    }
    for field in ("voice", "ref_audio_path", "ref_text"):
        resolved[field] = mapping.get(field) or ""
    return resolved


def _base_config() -> dict[str, Any]:
    return {
        "version": 1,
        "default_provider": "auto",
        "scenarios": {
            scenario["value"]: {
                "provider": scenario["provider"],
                "model": scenario["model"],
            }
            for scenario in SCENARIOS
        },
        "defaults": _base_defaults(),
        "custom_providers": _custom_meta(),
    }


def _base_defaults() -> dict[str, dict[str, str]]:
    defaults = {
        provider: {"model": model}
        for provider, model in _DEFAULT_MODELS.items()
    }
    for item in _custom_meta():
        model = str(item.get("default_model") or "")
        if not model:
            models = item.get("models") or []
            model = str(models[0]) if models else ""
        defaults[item["value"]] = {"model": model}
    return defaults


def load_voice_config() -> dict[str, Any]:
    """Load voice settings, merged onto provider defaults."""
    config = _base_config()
    if not VOICE_CONFIG_PATH.is_file():
        return config

    try:
        raw = yaml.safe_load(VOICE_CONFIG_PATH.read_text(encoding="utf-8")) or {}
    except (OSError, ValueError):
        return config
    if not isinstance(raw, dict):
        return config

    default_provider = raw.get("default_provider")
    if isinstance(default_provider, str) and default_provider.strip():
        config["default_provider"] = default_provider.strip()

    scenarios = raw.get("scenarios")
    if isinstance(scenarios, dict):
        for value, values in scenarios.items():
            if value not in config["scenarios"] or not isinstance(values, dict):
                continue
            provider = values.get("provider")
            model = values.get("model")
            if isinstance(provider, str) and provider.strip():
                config["scenarios"][value]["provider"] = provider.strip()
            if isinstance(model, str):
                config["scenarios"][value]["model"] = model.strip()
            endpoint = values.get("endpoint")
            if isinstance(endpoint, str) and endpoint.strip():
                config["scenarios"][value]["endpoint"] = endpoint.strip()
            for field in ("voice", "ref_audio_path", "ref_text"):
                field_value = values.get(field)
                if isinstance(field_value, str) and field_value.strip():
                    config["scenarios"][value][field] = field_value.strip()

    defaults = raw.get("defaults")
    if isinstance(defaults, dict):
        for provider, values in defaults.items():
            if provider not in config["defaults"] or not isinstance(values, dict):
                continue
            for field in ("model", "voice"):
                value = values.get(field)
                if isinstance(value, str):
                    config["defaults"][provider][field] = value.strip()

    clone = raw.get("clone")
    if isinstance(clone, dict):
        target = config["scenarios"]["voice-clone"]
        for source, destination in (
            ("provider", "provider"),
            ("endpoint", "endpoint"),
            ("model", "model"),
            ("voice_id", "voice"),
            ("ref_audio_path", "ref_audio_path"),
            ("ref_text", "ref_text"),
        ):
            value = clone.get(source)
            if isinstance(value, str) and value.strip() and not target.get(destination):
                target[destination] = value.strip()

    return config


def save_voice_config(payload: dict[str, Any]) -> dict[str, Any]:
    """Validate and persist a settings payload, returning the stored form."""
    catalog = provider_catalog()
    by_provider = {entry["value"]: entry for entry in catalog}
    config = _base_config()

    default_provider = str(payload.get("default_provider") or "auto").strip()
    if default_provider not in by_provider and default_provider not in {"auto", "scored"}:
        raise ValueError(f"未知的默认提供商：{default_provider}")
    config["default_provider"] = default_provider

    raw_scenarios = payload.get("scenarios")
    if raw_scenarios is not None:
        if not isinstance(raw_scenarios, dict):
            raise ValueError("scenarios 必须是对象")
        for value, values in raw_scenarios.items():
            if value not in SCENARIO_VALUES:
                raise ValueError(f"未知的场景：{value}")
            if not isinstance(values, dict):
                raise ValueError(f"{value} 的场景配置必须是对象")
            provider = str(values.get("provider") or "").strip()
            model = str(values.get("model") or "").strip()
            entry = by_provider.get(provider)
            if entry is None:
                raise ValueError(f"场景 {value} 的提供商不存在：{provider}")
            if entry["models"] and not model:
                raise ValueError(f"{entry['label']} 需要选择模型")
            if model and entry["models"] and model not in entry["models"]:
                raise ValueError(f"{entry['label']} 不支持模型：{model}")
            endpoint = str(values.get("endpoint") or "").strip()
            if endpoint:
                if not endpoint.lower().startswith(("http://", "https://", "ws://", "wss://")):
                    raise ValueError(f"{entry['label']} 的地址必须以 http(s):// 或 ws(s):// 开头")
                if not entry.get("custom_endpoint", True):
                    raise ValueError(f"{entry['label']} 不支持自定义地址")
                if endpoint == entry["endpoint"]:
                    endpoint = ""
            config["scenarios"][value] = {"provider": provider, "model": model}
            if endpoint:
                config["scenarios"][value]["endpoint"] = endpoint
            for field in ("voice", "ref_audio_path", "ref_text"):
                field_value = str(values.get(field) or "").strip()
                if field_value:
                    config["scenarios"][value][field] = field_value

    raw_defaults = payload.get("defaults") or {}
    if not isinstance(raw_defaults, dict):
        raise ValueError("defaults 必须是对象")
    for provider, values in raw_defaults.items():
        entry = by_provider.get(provider)
        if entry is None:
            raise ValueError(f"未知的提供商：{provider}")
        if not isinstance(values, dict):
            raise ValueError(f"{provider} 的默认参数必须是对象")
        model = str(values.get("model") or "").strip()
        voice = str(values.get("voice") or "").strip()
        if entry["models"] and not model:
            raise ValueError(f"{entry['label']} 需要选择模型")
        if model:
            if entry["models"] and model not in entry["models"]:
                raise ValueError(f"{entry['label']} 不支持模型：{model}")
            config["defaults"][provider]["model"] = model
        else:
            config["defaults"][provider].pop("model", None)
        config["defaults"][provider]["voice"] = voice

    _write_config(config)
    return config


def _write_config(config: dict[str, Any]) -> None:
    stored = dict(config)
    stored["custom_providers"] = [
        {key: value for key, value in entry.items() if key != "custom"}
        for entry in config.get("custom_providers") or []
    ]
    VOICE_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp_path = VOICE_CONFIG_PATH.with_suffix(".yaml.tmp")
    temp_path.write_text(
        yaml.safe_dump(stored, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    temp_path.replace(VOICE_CONFIG_PATH)


def update_provider(payload: dict[str, Any]) -> dict[str, Any]:
    """Update a user-created provider's name, endpoint, models or key."""
    provider = str(payload.get("provider") or "").strip()
    if not provider:
        raise ValueError("缺少供应商标识")

    label = str(payload.get("supplier_name") or "").strip()
    if not label:
        raise ValueError("供应商名不能为空")

    endpoint = str(payload.get("endpoint") or "").strip()
    if not endpoint.lower().startswith(("http://", "https://")):
        raise ValueError("接口地址必须以 http(s):// 开头")

    models = [
        str(model).strip()
        for model in payload.get("models") or []
        if str(model).strip()
    ]
    models = list(dict.fromkeys(models))
    voice_field = str(payload.get("voice_field") or "").strip()
    api_key = str(payload.get("api_key") or "").strip()

    draft_path = ADAPTER_DRAFT_DIR / f"{provider}.json"
    key_env = ""
    if draft_path.is_file():
        draft = json.loads(draft_path.read_text(encoding="utf-8"))
        key_env = str(draft.get("key_env") or "").strip()
        draft["supplier_name"] = label
        draft["endpoint"] = endpoint
        draft["models"] = models
        if voice_field:
            draft["voice_field"] = voice_field
        draft_path.write_text(
            json.dumps(draft, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
    else:
        config = load_voice_config()
        entry = next(
            (
                item
                for item in config.get("custom_providers") or []
                if item.get("value") == provider
            ),
            None,
        )
        if entry is None:
            raise ValueError("内置供应商不支持编辑")
        key_envs = [str(name) for name in entry.get("key_envs") or []]
        key_env = key_envs[0] if key_envs else ""
        entry["label"] = label
        entry["endpoint"] = endpoint
        entry["models"] = models
        entry["default_model"] = models[0] if models else ""
        if voice_field:
            entry["voice_field"] = voice_field
        _write_config(config)

    if api_key:
        if any(char in api_key for char in "\r\n"):
            raise ValueError("API Key 不能包含换行")
        key_env = key_env or f"{provider.upper()}_API_KEY"
        _store_env_value(key_env, api_key)
        os.environ[key_env] = api_key

    return {"provider": provider, "key_saved": bool(api_key), "key_env": key_env}


def save_adapter_draft(payload: dict[str, Any]) -> dict[str, Any]:
    """Store the information needed to generate a new TTS adapter."""
    provider = str(payload.get("provider") or "").strip().lower()
    if not re.fullmatch(r"[a-z][a-z0-9_]{1,40}", provider):
        raise ValueError("适配器标识只能用小写字母、数字、下划线，且以字母开头")

    module = provider if provider.endswith("_tts") else f"{provider}_tts"
    module_path = REPO_ROOT / "tools" / "audio" / f"{module}.py"
    if module_path.exists():
        raise ValueError(f"适配器文件已存在：tools/audio/{module}.py")
    if provider in {item["value"] for item in PROVIDER_META}:
        raise ValueError(f"供应商已内置：{provider}")

    supplier_name = str(
        payload.get("supplier_name") or payload.get("label") or ""
    ).strip()
    if not supplier_name:
        raise ValueError("供应商名不能为空")

    endpoint = str(payload.get("endpoint") or "").strip()
    if not endpoint.lower().startswith(("http://", "https://")):
        raise ValueError("接口地址必须以 http(s):// 开头")

    key_env = str(payload.get("key_env") or "").strip()
    if not key_env:
        key_env = f"{provider.upper()}_API_KEY"
    if key_env and not re.fullmatch(r"[A-Z][A-Z0-9_]*", key_env):
        raise ValueError(f"Key 环境变量名不合法：{key_env}")

    request_example = str(payload.get("request_example") or "").strip()

    api_key = str(payload.get("api_key") or "").strip()
    if api_key:
        if not key_env:
            raise ValueError("填写 API Key 时必须指定 Key 环境变量名")
        if any(char in api_key for char in "\r\n"):
            raise ValueError("API Key 不能包含换行")

    models = [
        str(model).strip()
        for model in payload.get("models") or []
        if str(model).strip()
    ]
    draft = {
        "provider": provider,
        "module": module,
        "supplier_name": supplier_name,
        "endpoint": endpoint,
        "auth_header": str(payload.get("auth_header") or "Authorization").strip(),
        "auth_prefix": str(payload.get("auth_prefix") or "Bearer").strip(),
        "key_env": key_env,
        "models": list(dict.fromkeys(models)),
        "voice_field": str(payload.get("voice_field") or "voice").strip(),
        "request_example": request_example,
        "response_kind": str(payload.get("response_kind") or "binary").strip(),
        "output_format": str(payload.get("output_format") or "mp3").strip(),
        "notes": str(payload.get("notes") or "").strip(),
        "status": "pending",
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    if api_key:
        _store_env_value(key_env, api_key)
        os.environ[key_env] = api_key
    ADAPTER_DRAFT_DIR.mkdir(parents=True, exist_ok=True)
    path = ADAPTER_DRAFT_DIR / f"{provider}.json"
    path.write_text(
        json.dumps(draft, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return {
        "draft": draft,
        "path": str(path.relative_to(REPO_ROOT)),
        "instruction": f"生成 {supplier_name}（{provider}）适配器",
        "key_saved": bool(api_key),
        "key_env": key_env,
    }


def _store_env_value(name: str, value: str) -> None:
    """Set one variable in the gitignored .env while keeping other lines."""
    path = REPO_ROOT / ".env"
    lines = path.read_text(encoding="utf-8").splitlines() if path.is_file() else []
    stored = value
    if re.search(r"[\s#\"']", value):
        stored = '"' + value.replace('"', "") + '"'
    pattern = re.compile(rf"^\s*(?:export\s+)?{re.escape(name)}\s*=")
    output = []
    replaced = False
    for line in lines:
        if pattern.match(line):
            if not replaced:
                output.append(f"{name}={stored}")
                replaced = True
            continue
        output.append(line)
    if not replaced:
        output.append(f"{name}={stored}")
    temp = path.with_name(".env.tmp")
    temp.write_text("\n".join(output).rstrip("\n") + "\n", encoding="utf-8")
    temp.replace(path)


def effective_voice_default(config: dict[str, Any] | None = None) -> dict[str, str]:
    """Return the provider that will actually be used when nothing overrides it."""
    config = config or load_voice_config()
    provider = str(config.get("default_provider") or "auto")
    if provider == "scored":
        return {"provider": "scored", "source": "scoring"}
    if provider not in {"", "auto"}:
        return {"provider": provider, "source": "settings"}

    env_provider = os.environ.get("OPENMONTAGE_TTS_PROVIDER", "").strip()
    if env_provider:
        return {"provider": env_provider, "source": "env"}
    return {"provider": "auto", "source": "scoring"}
