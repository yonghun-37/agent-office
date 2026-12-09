"""Repository dotenv defaults shared by local launch and installation scripts."""

import os
import re
from pathlib import Path

ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"


def setting(name, default=""):
    if name in os.environ:
        return os.environ[name]
    if os.environ.get("AGENT_OFFICE_DISABLE_DOTENV") != "1" and ROOT_ENV.is_file():
        for line in reversed(ROOT_ENV.read_text().splitlines()):
            match = re.fullmatch(r"(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*)", line.strip())
            if match and match[1] == name:
                return match[2].strip().strip("\"'")
    return default
