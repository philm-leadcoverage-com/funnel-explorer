# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""A log of warnings and errors, written only when there is something to log.

While a run is going, everything the program prints (and every Python warning) passes through ``feed``. Lines that look
like a warning or an error are kept. At the end, if anything was kept, ``finish`` writes ``errors/<client>/<run name>.log``
(the same client folder and run name as the run's output folder). A clean run writes nothing and creates no folder.
"""
from __future__ import annotations

import io
import os
import platform
import re
import sys
import traceback
import warnings
from datetime import datetime

from . import __version__

# A printed line is a warning or an error when it matches this.
_FLAG = re.compile(r"\b(WARNING|ERROR|CRITICAL)\b|Traceback \(most recent call last\)|Setup window unavailable|"
                   r"PNG skipped|File not found|Could not |Stopped\.|Setup cancelled")
_DEEP = re.compile(r"^ {12,}\S")                      # a continuation line that belongs to the line above it


class RunLog:
    """What one run collected."""

    def __init__(self) -> None:
        self.entries: list[tuple[datetime, str]] = []
        self._partial = ""                             # text of a line that is not finished yet
        self._after_flag = False                       # the previous line was kept, so deeper-indented lines follow it

    def feed(self, text: str) -> None:
        """Take printed text (any size), split it into lines and keep the lines that look like warnings or errors."""
        self._partial += text
        *lines, self._partial = self._partial.split("\n")
        for line in lines:
            self._line(line.rstrip("\r"))

    def _line(self, line: str) -> None:
        if _FLAG.search(line):
            self._add(line.strip())
            self._after_flag = True
        elif self._after_flag and _DEEP.match(line):
            self._add(line.strip(), continued=True)
        else:
            self._after_flag = False

    def _add(self, text: str, continued: bool = False) -> None:
        if not text:
            return
        if not continued and any(t == text for _, t in self.entries):
            return                                     # the same message again (every version of the chart repeats them)
        self.entries.append((datetime.now(), ("    " + text) if continued else text))

    def add_exception(self, err: BaseException) -> None:
        """Keep an error that stopped the run, with its traceback (a plain SystemExit keeps its message only)."""
        if isinstance(err, SystemExit):
            if err.code not in (None, 0):
                self._add(f"ERROR: the run stopped: {err.code}")
            return
        self._add("ERROR: the run stopped with an exception:")
        for block in traceback.format_exception(err):
            for line in block.rstrip("\n").split("\n"):
                self.entries.append((datetime.now(), "    " + line))


ACTIVE: RunLog | None = None


def feed(text: str) -> None:
    """Hand printed text to the running log (does nothing when no run is being logged)."""
    if ACTIVE is not None:
        ACTIVE.feed(text)


class _Tee(io.TextIOBase):
    """Stands in for stdout / stderr: passes everything on and lets the log see it."""

    def __init__(self, stream) -> None:
        self.stream = stream

    def write(self, s: str) -> int:
        feed(s)
        return self.stream.write(s)

    def flush(self) -> None:
        self.stream.flush()

    def isatty(self) -> bool:
        return bool(getattr(self.stream, "isatty", lambda: False)())

    @property
    def encoding(self):  # type: ignore[override]
        return getattr(self.stream, "encoding", "utf-8")


_saved: dict = {}


def start() -> RunLog:
    """Begin logging: watch what is printed and every Python warning."""
    global ACTIVE
    ACTIVE = RunLog()
    _saved.update(out=sys.stdout, err=sys.stderr, show=warnings.showwarning)
    sys.stdout, sys.stderr = _Tee(sys.stdout), _Tee(sys.stderr)
    warnings.simplefilter("default")

    def show(message, category, filename, lineno, file=None, line=None):  # noqa: ARG001
        feed(f"WARNING (Python {category.__name__}): {message} ({os.path.basename(filename)}:{lineno})\n")
    warnings.showwarning = show
    return ACTIVE


def finish(log: RunLog, errors_root: str, client: str, run_name: str, csv: str = "") -> str | None:
    """Stop logging. When something was kept, write the log file and return its path; otherwise write nothing.

    Args:
        log: What ``start`` returned.
        errors_root: The errors folder (``ERRORS_ROOT``).
        client: The client's folder name (the same as in the output folder).
        run_name: The run's folder name (for example ``2026-12-07-12-25-34``).
        csv: The export that was read, for the log's first lines.

    Returns:
        The path of the log file, or None when the run was clean.
    """
    global ACTIVE
    if _saved:
        sys.stdout, sys.stderr, warnings.showwarning = _saved["out"], _saved["err"], _saved["show"]
        _saved.clear()
    ACTIVE = None
    if log._partial.strip():
        log._line(log._partial)
    if not log.entries:
        return None
    folder = os.path.join(errors_root, client)
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, run_name + ".log")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(f"Funnel Tracking {__version__}: warnings and errors of the run {client}/{run_name}\n")
        f.write(f"Python {platform.python_version()} on {platform.system()}\n")
        if csv:
            f.write(f"Export: {csv}\n")
        f.write(f"{len(log.entries)} line(s)\n\n")
        for when, text in log.entries:
            f.write(f"[{when:%H:%M:%S}] {text}\n")
    return path
