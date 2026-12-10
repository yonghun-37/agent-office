"""Project-local settings storage and validation through the opencode generator."""
import json
import os
import subprocess
from pathlib import Path
from threading import RLock

from fastapi import HTTPException

from . import office_config

ROOT = office_config.ROOT
team_lock = RLock()


def data_dir():
    return Path(os.getenv("AGENT_OFFICE_DATA_DIR") or office_config.DATA)


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def load_team():
    path = data_dir() / "team.json"
    if not path.exists():
        default_team = "opencode/demo/team.demo.json" if os.getenv("AGENT_OFFICE_ASK_DEMO") == "1" else "opencode/team.example.json"
        path = ROOT / default_team
    try:
        if path.is_symlink():
            raise OSError()
        team = json.loads(path.read_bytes())
        if not isinstance(team, dict) or any(not isinstance(team.get(k), dict) for k in ("agents", "providers", "models")):
            raise ValueError()
        for section in (team["providers"], team.get("mcp", {})):
            if not isinstance(section, dict) or not all(isinstance(entry, dict) for entry in section.values()):
                raise ValueError()
        return team
    except (OSError, ValueError):
        raise HTTPException(503, "팀 설정 파일의 경로와 JSON 문법을 확인하세요.") from None


def generator(op, team, **options):
    try:
        proc = subprocess.run(
            ["node", str(ROOT / "opencode/studio-agents.mjs"), str(data_dir() / "team.json")],
            input=json_bytes(dict(op=op, team=team, **options)), capture_output=True, timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise HTTPException(503, "팀 생성기를 실행할 수 없습니다. Node.js 설치를 확인하세요.") from None
    if proc.returncode:
        detail = proc.stderr.decode(errors="replace").strip()
        # Never propagate process diagnostics, stack traces or user-supplied values.
        if "\n" in detail or len(detail) > 240 or not any("가" <= ch <= "힣" for ch in detail):
            detail = "팀 설정을 검증할 수 없습니다."
        raise HTTPException(422, detail)
    return json.loads(proc.stdout)


def publish(files):
    """Validate destinations before publication and restore previous versions on failed writes."""
    with team_lock:
        changes = {}
        previous = {}
        installed = []
        try:
            for path, content in files.items():
                backup = path.with_name(path.name + ".bak")
                if path.resolve() != path.absolute() or backup.is_symlink():
                    raise HTTPException(422, "설정 파일에 심볼릭 링크를 사용할 수 없습니다.")
                before = path.read_bytes() if path.exists() else None
                if before == content:
                    continue
                if before is not None:
                    previous[backup] = backup.read_bytes() if backup.exists() else None
                    changes[backup] = before
                previous[path] = before
                changes[path] = content
            for path, content in changes.items():
                if content is None:
                    path.unlink()
                else:
                    office_config.write_file(path, content)
                installed.append(path)
        except OSError:
            for path in reversed(installed):
                if previous[path] is None:
                    path.unlink(missing_ok=True)
                else:
                    office_config.write_file(path, previous[path])
            raise HTTPException(503, "설정 저장 경로와 쓰기 권한을 확인하세요.") from None


def save_team(team):
    with team_lock:
        generator("check", team)
        publish({data_dir() / "team.json": json_bytes(team)})
