# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""Copy text to the computer's clipboard (used for the page password)."""
from __future__ import annotations

import shutil
import subprocess
import sys


def copy_to_clipboard(text: str, tk_root=None) -> bool:
    """Put ``text`` on the clipboard.

    The operating system's own tool is tried first (``clip`` on Windows, ``pbcopy`` on macOS, ``wl-copy``, ``xclip`` or
    ``xsel`` on Linux) because that copy stays on the clipboard after this program ends. If none works and a Tk window
    is given, Tk's own clipboard is used.

    Args:
        text: What to copy. It is never printed or logged here.
        tk_root: An open tkinter window to fall back on, or None.

    Returns:
        True when the text was copied.
    """
    commands: list[tuple[list[str], bytes]] = []
    if sys.platform.startswith("win"):
        if text.isascii():                                          # plain bytes: clip would copy a byte order mark as a real character
            commands.append((["clip"], text.encode("ascii")))
        else:
            commands.append((["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value ([Console]::In.ReadToEnd())"], text.encode("utf-8")))
    elif sys.platform == "darwin":
        commands.append((["pbcopy"], text.encode("utf-8")))
    else:
        for tool in (["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "--clipboard", "--input"]):
            if shutil.which(tool[0]):
                commands.append((tool, text.encode("utf-8")))
    for cmd, data in commands:
        try:
            subprocess.run(cmd, input=data, check=True, timeout=10, capture_output=True)  # noqa: S603 - fixed tools, no user input in the command
            return True
        except (OSError, subprocess.SubprocessError):
            continue
    if tk_root is not None:
        try:
            tk_root.clipboard_clear()
            tk_root.clipboard_append(text)
            tk_root.update()
            return True
        except Exception:  # noqa: BLE001 - a clipboard that cannot be used must never stop the run
            return False
    return False
