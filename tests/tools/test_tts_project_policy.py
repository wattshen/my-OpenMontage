"""Project-level TTS policy lookup used by tts_selector."""

from __future__ import annotations

import json

from tools.audio.tts_selector import TTSSelector


def _write(path, data):
    path.write_text(json.dumps(data), encoding="utf-8")


def test_reads_tts_provider_from_request_sheet(tmp_path):
    _write(tmp_path / "project_request.json", {"tts_provider": "amd_cloud"})

    assert TTSSelector._project_tts_provider({"project_dir": str(tmp_path)}) == "amd_cloud"


def test_request_sheet_wins_over_project_marker(tmp_path):
    _write(tmp_path / "project_request.json", {"tts_provider": "auto"})
    _write(tmp_path / "project.json", {"tts_provider": "fish_audio"})

    assert TTSSelector._project_tts_provider({"project_dir": str(tmp_path)}) == "auto"


def test_falls_back_to_project_marker(tmp_path):
    _write(tmp_path / "project.json", {"tts_provider": "edge"})

    assert TTSSelector._project_tts_provider({"project_dir": str(tmp_path)}) == "edge"


def test_output_path_infers_project_directory(tmp_path):
    project = tmp_path / "projects" / "episode-1"
    audio = project / "assets" / "audio" / "line.wav"
    audio.parent.mkdir(parents=True)
    _write(project / "project_request.json", {"tts_provider": "auto"})

    resolved = TTSSelector._project_dir_from_inputs({"output_path": str(audio)})

    assert resolved == project
    assert TTSSelector._project_tts_provider({"output_path": str(audio)}) == "auto"
