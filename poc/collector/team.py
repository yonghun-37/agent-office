"""Public display fields from the generated project-local roster."""

import json
import os
import re
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, StringConstraints, ValidationError

router = APIRouter()
DEFAULT_ROSTER = Path(__file__).resolve().parents[2] / ".agent-office/opencode/roster.json"
Name = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]*$")]
ModelID = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]*(/[A-Za-z0-9][A-Za-z0-9_.:+-]*)+$")]
Tool = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_-]*[*]?$")]


class Member(BaseModel):
    name: Name
    role: Literal["leader", "subagent"]
    model_alias: Name
    model_id: ModelID
    tools: list[Tool]
    delegates_to: list[Name]


class Roster(BaseModel):
    default_agent: Name | None
    agents: list[Member]


@router.get("/team")
def roster() -> Roster:
    path = Path(os.getenv("AGENT_OFFICE_TEAM_ROSTER") or DEFAULT_ROSTER)
    try:
        return Roster.model_validate_json(path.read_bytes())
    except FileNotFoundError:
        return Roster(default_agent=None, agents=[])
    except (OSError, ValidationError):
        raise HTTPException(503, "생성된 팀 명단을 확인하세요.") from None


def fallback_model():
    """Only use a fallback from the configuration actually generated for this runtime."""
    if not os.getenv("AGENT_OFFICE_TEAM_ROSTER"):
        return None
    try:
        candidate = json.loads(Path(os.environ["AGENT_OFFICE_TEAM_ROSTER"]).read_bytes()).get("fallback_model")
    except (OSError, ValueError, AttributeError):
        return None
    if isinstance(candidate, str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]*(/[A-Za-z0-9][A-Za-z0-9_.:+-]*)+", candidate):
        return candidate
    return None
