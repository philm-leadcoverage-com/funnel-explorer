# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""The command line and the order in which the steps run."""
from __future__ import annotations

import argparse
import os
from collections.abc import Sequence
from dataclasses import replace

from . import __version__, errorlog, progress
from .assets import write_assets_folder
from .clients import client_folder_name
from .context import Context
from .dialog import choose_run_settings
from .inputscan import pick_inputs
from .loader import step0_prepare_settings, step1_load_and_check_export
from .page import build_page_and_write_files, load_aesgcm
from .settings import (
    ERRORS_ROOT,
    HERE,
    INPUT_FOLDER,
    RunSettings,
)
from .variants import build_variants


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Read the command line.

    Nothing is read from disk and no window is opened here, so ``--help`` and ``--version`` work
    on any computer.

    Args:
        argv: The arguments (without the program name). ``None`` means "use sys.argv", which is what
            happens when the script is run. A list is used by tests.

    Returns:
        The parsed options: ``csv`` (a path or None), ``no_dialog`` and ``no_open`` (booleans).
    """
    # The parser describes the options; argparse builds --help from these texts and rejects unknown options.
    parser = argparse.ArgumentParser(
        prog="lcs-graph.py",
        description="Build the Funnel Tracking dashboard (a password-protected Sankey page) from a "
                    "HubSpot companies export.",
        epilog='examples:\n'
               '  python lcs-graph.py\n'
               '  python lcs-graph.py "D:\\exports\\acme.csv"\n'
               '  python lcs-graph.py acme.csv --no-dialog --no-open',
        formatter_class=argparse.RawDescriptionHelpFormatter)
    # The optional positional argument: the path of the export.
    parser.add_argument("csv", nargs="?", metavar="CSV",
                        help="the HubSpot companies export (default: all-companies.csv in the input folder). "
                             "A relative path is taken from the folder you run the command in")
    parser.add_argument("--deals", metavar="CSV", default=None,
                        help="the HubSpot DEALS export (optional; without it the page has no deal pipeline)")
    # Two on/off switches (store_true: False unless the flag is given) and --version.
    parser.add_argument("--no-dialog", action="store_true",
                        help="do not open the setup window; use the constants as written "
                             "(the same as SHOW_DIALOG = False)")
    parser.add_argument("--no-progress", action="store_true",
                        help="do not show the progress window (the messages go to the console instead)")
    parser.add_argument("--no-open", action="store_true",
                        help="do not open the finished page in the browser (handy for scheduled runs)")
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    return parser.parse_args(argv)



def _build(ctx: Context) -> int:
    """Everything after the setup window: read the export, build every version of the chart and write the files.

    Returns:
        0 when the page was written, 1 when the CSV could not be found.
    """
    tracker = progress.TRACKER
    try:
        tracker.begin("[1/7] Loading the export")
        step1_load_and_check_export(ctx)                 # read the CSV, check it, find the stage columns
        tracker.finish_unit(progress.LOAD_UNITS)
        # Steps 2 to 7 run once for every combination of the Show/Hide choices that change the company list (Other,
        # Pre-LeadCoverage, Excluded): the page swaps between the finished charts. The default one comes first.
        ctx.variants = build_variants(ctx)
        default = next(iter(ctx.variants.values()))
        for field in ("data_json", "plot_html", "fig", "CHART_W", "n_excluded"):
            setattr(ctx, field, getattr(default, field))
        tracker.begin("Writing the assets folder (code, styles, Plotly)")
        write_assets_folder(ctx)                         # assets/: code, styles and Plotly
        tracker.advance(progress.ASSETS_UNITS, 1.0)
        build_page_and_write_files(ctx)                  # index.html (encrypted when a password is set), then opens it
        tracker.finish()                                 # 100% only now: the page is written AND opened
        return 0                                         # success
    except FileNotFoundError as err:
        print(f"File not found: {err.filename or err}")
        print("Give the path of the HubSpot export (python lcs-graph.py \"D:\\exports\\acme.csv\") or put "
              "all-companies.csv in the input folder.")
        return 1


def _write_error_log(log: errorlog.RunLog, ctx: Context | None) -> None:
    """Write errors/<client>/<run name>.log when the run had a warning or an error (nothing is written otherwise)."""
    cfg = ctx.cfg if ctx is not None else RunSettings()
    out_dir = getattr(ctx, "out_dir", None) if ctx is not None else None
    run_name = os.path.basename(out_dir) if out_dir else f"{cfg.run_time:%Y-%m-%d-%H-%M-%S}"
    client = os.path.basename(os.path.dirname(out_dir)) if out_dir else client_folder_name(cfg.portal_id)
    path = errorlog.finish(log, ERRORS_ROOT, client, run_name, cfg.csv)
    if path:
        print(f"Warnings or errors were logged to {path}")


def main(argv: Sequence[str] | None = None) -> int:
    """Run the whole program: read the options, then run the steps in order.

    The settings of the run live in one ``RunSettings`` object that is passed along; nothing global is changed,
    so calling main() twice in one Python session starts from the same settings both times. Only the working
    folder is changed while it runs, and it is put back at the end.

    Args:
        argv: The command line arguments (without the program name); ``None`` = ``sys.argv``.

    Returns:
        The exit code: 0 when the page was written, 1 when the CSV could not be found, 130 when stopped
        with Ctrl+C. Problems with the settings or the export stop the program with a clear message
        (``SystemExit``), which Python turns into exit code 1.
    """
    args = parse_args(argv)
    saved_folder = os.getcwd()
    # A relative CSV path from the command line means "relative to where YOU ran the command", so it
    # is made absolute BEFORE the working folder changes below.
    csv_from_command_line = os.path.abspath(args.csv) if args.csv else None
    log = errorlog.start()                                   # keeps every warning and error for errors/<client>/<run>.log
    ctx: Context | None = None
    try:
        # Make the script's folder the "current directory" so relative file names (input/all-companies.csv)
        # always refer to the script's own folder, wherever you launched it from. (The output goes to
        # OUTPUT_ROOT, the "output" folder next to the script, in a new folder per run.)
        os.chdir(HERE)
        cfg = RunSettings(open_browser=not args.no_open)      # the constants, with today's date and the start time
        if csv_from_command_line:
            cfg = replace(cfg, csv=csv_from_command_line)
        if args.deals:
            cfg = replace(cfg, deals_csv=os.path.abspath(args.deals))
        if args.no_dialog:
            cfg = replace(cfg, show_dialog=False)
        input_notes: list[str] = []
        if not csv_from_command_line:                         # no file named: use the newest matching exports in ./input
            picked = pick_inputs(INPUT_FOLDER)
            input_notes = picked.notes
            for line in input_notes:
                print(f"      Input folder: {line}")
            if picked.companies:
                cfg = replace(cfg, csv=picked.companies)
            if picked.deals and not args.deals:
                cfg = replace(cfg, deals_csv=picked.deals)
        cfg = replace(cfg, input_notes=tuple(input_notes))
        if args.no_progress:
            cfg = replace(cfg, show_progress=False)
        ctx = Context(cfg=cfg)                               # the values the steps hand to each other
        # The pipeline. Each call reads what earlier steps left in ctx and adds its own results.
        step0_prepare_settings(ctx)              # validate the settings first, before any window opens
        ctx.cfg = choose_run_settings(ctx.cfg)   # the setup window (may replace some settings)
        load_aesgcm()              # stop right away if the package is missing
        if ctx.cfg.show_progress and ctx.cfg.show_dialog and progress.can_open_window():
            note = "The password was copied to the clipboard." if ctx.cfg.password_copied else ""
            return progress.run_with_progress(lambda: _build(ctx), note=note)
        progress.reset()
        return _build(ctx)
    except KeyboardInterrupt:
        print("\nStopped.")
        return 130
    except BaseException as err:
        log.add_exception(err)
        raise
    finally:
        os.chdir(saved_folder)                  # put the working folder back
        _write_error_log(log, ctx)
