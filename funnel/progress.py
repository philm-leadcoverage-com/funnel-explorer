# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""The progress window: two bars (overall and current stage) and a small terminal that shows the program's messages.

The work runs in a second thread while this window runs in the main thread (Tk needs that). The steps tell a
``Tracker`` where they are; the window reads it a few times a second. When no window is wanted (``--no-dialog``,
``--no-progress``, no screen) the tracker does nothing and the messages go to the normal console.
"""
from __future__ import annotations

import gc
import io
import queue
import sys
import threading
import traceback
from collections.abc import Callable
from typing import Any

from . import errorlog

STEPS_PER_VARIANT = 6                         # steps 2 to 7 are run once for every version of the chart
# How much work each part is, in "units" (a rough guess of the time each takes; the bar only needs them in proportion):
LOAD_UNITS = 1.0                              # reading and checking the export
ASSETS_UNITS = 5.0                            # writing and minifying the assets folder (Plotly is big)
SEAL_UNITS = 2.0                              # per version: building its page, compressing and encrypting it
INDEX_UNITS = 2.0                             # writing index.html (and the optional picture)
OPEN_UNITS = 1.0                              # opening the finished page in the browser


class Tracker:
    """Where the run is. All methods are safe to call when no window exists (they only store numbers)."""

    def __init__(self) -> None:
        self.variants = 1                     # how many versions of the chart will be built
        self.variant = 0                      # the one being built now (1-based; 0 = not started)
        self.step = 0                         # 0..6 steps done in this version
        self.phase = "Starting"               # the text above the stage bar
        self.stage_fraction = 0.0             # 0..1 of the current stage
        self.done_units = 0.0                 # overall units finished (see total_units)
        self.complete = False                 # True only when EVERYTHING is finished, the browser opened included
        self.out: Any = None                  # where log() writes (the window's terminal, or None = the console)

    @property
    def total_units(self) -> float:
        """Loading + the steps of every version + writing the assets + packing every version + index.html + opening it."""
        return (LOAD_UNITS + (STEPS_PER_VARIANT + SEAL_UNITS) * self.variants + ASSETS_UNITS + INDEX_UNITS + OPEN_UNITS)

    @property
    def overall(self) -> float:
        """The overall progress, 0 to 1. It stays just under 1 (99.99%) until ``complete`` is set."""
        return 1.0 if self.complete else min(0.9999, self.done_units / self.total_units)

    def log(self, text: str) -> None:
        """Write a line to the terminal (or the console)."""
        if self.out is not None:                  # without a window the quiet versions stay quiet
            self.out.write(text + "\n")

    def begin(self, phase: str, fraction: float = 0.0) -> None:
        """A stage starts."""
        self.phase = phase
        self.stage_fraction = fraction

    def finish_unit(self, count: float = 1.0) -> None:
        """One unit of the overall work is done."""
        self.done_units += count
        self.stage_fraction = 1.0

    def advance(self, units: float, fraction: float) -> None:
        """Some overall units are done and the current stage is ``fraction`` (0 to 1) finished."""
        self.done_units += units
        self.stage_fraction = min(1.0, fraction)

    def finish(self) -> None:
        """Everything is done (the page is written and opened): only now does the bar reach 100%."""
        self.complete = True
        self.stage_fraction = 1.0

    def set_variants(self, n: int) -> None:
        """The number of chart versions is known."""
        self.variants = max(1, n)

    def next_variant(self, n: int) -> None:
        """A new version of the chart starts (n is 1-based)."""
        self.variant = n
        self.step = 0

    def step_begin(self, label: str) -> None:
        """A step inside the version starts; the stage bar shows how many steps of the version are done."""
        self.phase = f"Chart {self.variant} of {self.variants}: {label}" if self.variants > 1 else label
        self.stage_fraction = self.step / STEPS_PER_VARIANT

    def step_end(self) -> None:
        """A step inside the version is done."""
        self.step += 1
        self.done_units += 1
        self.stage_fraction = self.step / STEPS_PER_VARIANT


TRACKER = Tracker()


def reset() -> Tracker:
    """Start from zero (a new run) and return the tracker."""
    global TRACKER
    TRACKER = Tracker()
    return TRACKER


class _QueueWriter(io.TextIOBase):
    """A file-like object that hands what is printed to the window (thread-safe)."""

    def __init__(self, q: queue.Queue) -> None:
        self.q = q

    def write(self, s: str) -> int:
        if s:
            self.q.put(s)
            errorlog.feed(s)
        return len(s)

    def flush(self) -> None:  # nothing to flush
        return None


def can_open_window() -> bool:
    """True when tkinter exists and a screen can be opened."""
    try:
        import tkinter
        root = tkinter.Tk()
        root.destroy()
        del root
        gc.collect()                          # free the Tk objects here, in the thread that made them
        return True
    except Exception:  # noqa: BLE001 - no tkinter or no display: run without the window
        return False


def run_with_progress(work: Callable[[], int], title: str = "Building the funnel page", note: str = "") -> int:
    """Run ``work`` in a thread while showing the progress window.

    Args:
        work: The function that does the whole run and returns the exit code. Whatever it prints appears in the
            window's terminal.
        title: The window title.
        note: A first line for the terminal (for example "Password copied to the clipboard").

    Returns:
        What ``work`` returned. If it stopped with an error or ``SystemExit`` the window stays open with the message
        until it is closed, then the error is raised again here.
    """
    import tkinter as tk
    from tkinter import ttk

    tracker = reset()
    q: queue.Queue = queue.Queue()
    writer = _QueueWriter(q)
    tracker.out = writer
    outcome: dict[str, Any] = {}

    def target() -> None:
        old_out, old_err = sys.stdout, sys.stderr
        sys.stdout = sys.stderr = writer
        try:
            outcome["code"] = work()
        except BaseException as err:  # noqa: BLE001 - shown in the window, raised again afterwards
            outcome["error"] = err
            if not isinstance(err, SystemExit):
                q.put("\n" + "".join(traceback.format_exception(err)))
            else:
                q.put(f"\n{err}\n")
        finally:
            sys.stdout, sys.stderr = old_out, old_err
            outcome["done"] = True

    # Tk objects must be freed by the thread that made them. The setup window left some behind (they hold each other, so
    # only the garbage collector frees them); collect them NOW, before the work thread exists, or Python may collect them
    # from that thread and stop with "Tcl_AsyncDelete: async handler deleted by the wrong thread".
    gc.collect()
    root = tk.Tk()
    root.title(title)
    root.geometry("820x460")
    frame = ttk.Frame(root, padding=12)
    frame.pack(fill="both", expand=True)
    ttk.Label(frame, text="Overall").pack(anchor="w")
    overall = ttk.Progressbar(frame, maximum=1000)
    overall.pack(fill="x", pady=(2, 8))
    overall_text = ttk.Label(frame, text="0.00%")
    overall_text.pack(anchor="w")
    stage_label = ttk.Label(frame, text="Current stage")
    stage_label.pack(anchor="w", pady=(8, 0))
    stage = ttk.Progressbar(frame, maximum=1000)
    stage.pack(fill="x", pady=(2, 2))
    stage_text = ttk.Label(frame, text="0.00%")
    stage_text.pack(anchor="w", pady=(0, 6))
    box = tk.Frame(frame)
    box.pack(fill="both", expand=True, pady=(6, 0))
    term = tk.Text(box, bg="#111", fg="#d6d6d6", insertbackground="#d6d6d6", font=("Consolas", 10), wrap="word", state="disabled")
    scroll = ttk.Scrollbar(box, command=term.yview)
    term.configure(yscrollcommand=scroll.set)
    scroll.pack(side="right", fill="y")
    term.pack(side="left", fill="both", expand=True)
    close = ttk.Button(frame, text="Close", command=root.destroy, state="disabled")
    close.pack(anchor="e", pady=(8, 0))

    def append(text: str) -> None:
        term.configure(state="normal")
        term.insert("end", text)
        term.see("end")
        term.configure(state="disabled")

    if note:
        append(note + "\n")
    closed = {"auto": False}

    def poll() -> None:
        try:
            while True:
                append(q.get_nowait())
        except queue.Empty:
            pass
        t = tracker
        overall["value"] = t.overall * 1000
        overall_text.configure(text=f"{t.overall * 100:.2f}%")
        stage_label.configure(text=f"Current stage: {t.phase}")
        stage["value"] = t.stage_fraction * 1000
        stage_text.configure(text=f"{t.stage_fraction * 100:.2f}%")
        if outcome.get("done") and q.empty():
            if "error" not in outcome:
                overall["value"] = 1000
                overall_text.configure(text="100.00%  Done")
                stage["value"] = 1000
                stage_text.configure(text="100.00%")
                if not closed["auto"]:
                    closed["auto"] = True
                    root.after(1800, root.destroy)
            else:
                close.configure(state="normal")
                stage_label.configure(text="Stopped: see the message above")
        root.after(120, poll)

    worker = threading.Thread(target=target, daemon=True)
    worker.start()
    root.lift()
    root.attributes("-topmost", True)
    root.after(400, lambda: root.attributes("-topmost", False))
    root.after(120, poll)
    root.mainloop()
    # If the window was closed early the work carries on; wait for it, so the window's objects are freed only when no other
    # thread is running (see the note above).
    worker.join()
    err = outcome.get("error")
    if err is not None:
        raise err
    return int(outcome.get("code", 130))
