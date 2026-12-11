# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""One chart for every combination of the Show/Hide choices that change WHICH companies are charted.

Three Show/Hide choices change the company list itself (and so every box size, ribbon width and number):
  * Hide Other        leaves out the companies that are in the Other stage now,
  * Hide Pre-LeadCoverage   leaves out the companies of the Pre bucket,
  * Excluded          (on by default = left out) brings the companies HubSpot excluded back into the chart.
The page cannot recalculate a chart, so Python builds the whole chart once for each combination ("variant") and the
page swaps to the one that matches the menu (see ``build_variants`` and ``funnel/page.py``).
"""
from __future__ import annotations

import contextlib
import dataclasses
import io
import os
from itertools import product

from . import progress
from .context import Context
from .dealflow import prepare_chart_for_variant, step4b_deal_positions
from .journeys import random_kind, step2_filter_companies, step3_build_stage_paths, step4_snapshot_each_month
from .sankey import step5_build_nodes_and_links, step6_draw_chart
from .search_index import step7_build_search_index_and_page_data

# The three flags of a variant, in the order of the variant key. Each is 0 or 1 (1 = the flag's name, e.g. hide_other).
FLAGS = ("hide_pre", "hide_other", "show_excluded")
FLAG_LETTER = {"hide_pre": "p", "hide_other": "o", "show_excluded": "e"}
ONLY_LETTER = {"": "n", "success": "s", "qualified": "q", "both": "b", "deals": "x", "won": "w"}   # the fourth part of the key: Show only ...


def variant_key(flags: dict) -> str:
    """The short name of a variant: ``"p0o1e0mn"`` = Pre shown, Other hidden, excluded left out, no "show only"."""
    base = "".join(f"{FLAG_LETTER[f]}{1 if flags.get(f) else 0}" for f in FLAGS)
    return base + "m" + ONLY_LETTER[flags.get("only") or ""] + ("r1" if flags.get("orphans") else "") + ("d" + ("1" if flags.get("deals_open") else "0") if "deals_open" in flags else "")


ONLY_TEXT = {"success": "only successes", "qualified": "only qualified leads", "both": "successes and qualified leads",
             "deals": "only companies with deals", "won": "only companies with a closed-won deal"}


def variant_label(flags: dict, opening: bool = False) -> str:
    """A plain description of a variant for the terminal, e.g. ``"Hide Other, deal pipeline closed"``."""
    parts = []
    if flags.get("hide_pre"):
        parts.append("Pre-LeadCoverage hidden")
    if flags.get("hide_other"):
        parts.append("Other hidden")
    if flags.get("show_excluded"):
        parts.append("excluded companies shown")
    if flags.get("only"):
        parts.append("Show " + ONLY_TEXT.get(flags["only"], flags["only"]))
    if flags.get("orphans"):
        parts.append("deals without companies shown")
    head = ", ".join(parts) if parts else "Opening view"
    if "deals_open" in flags:
        head += ", deal pipeline " + ("open" if flags["deals_open"] else "closed")
    return head


def _run_steps(ctx: Context, quiet: bool) -> None:
    """Steps 2 to 7 for the variant stored in ``ctx.variant`` (their progress lines are hidden when ``quiet``)."""
    sink = io.StringIO()
    def run(label: str, *funcs) -> None:
        """Run the functions as ONE step of the progress window (the label shows above the stage bar)."""
        progress.TRACKER.step_begin(label)
        for func in funcs:
            func(ctx)
        progress.TRACKER.step_end()

    with contextlib.redirect_stdout(sink) if quiet else contextlib.nullcontext():
        run("[2/7] Filtering companies", step2_filter_companies)
        run("[3/7] Building stage journeys", step3_build_stage_paths)
        run("[4/7] Taking month-end snapshots", step4_snapshot_each_month, step4b_deal_positions, prepare_chart_for_variant)
        run("[5/7] Building the Sankey", step5_build_nodes_and_links)
        run("[6/7] Drawing the chart", step6_draw_chart)
        run("[7/7] Building the search box and page data", step7_build_search_index_and_page_data)


def find_variant_dims(ctx: Context) -> dict:
    """Say which of the three choices make a difference for this export.

    Returns:
        ``{"pre": bool, "other": bool, "excluded": bool, "success": bool, "qualified": bool}``: True when the
        choice has an effect (for example "Hide Other" only matters when some company is in Other, and
        "Show only successes" needs at least one success).
    """
    probe = dataclasses.replace(ctx, variant={})
    sink = io.StringIO()
    with contextlib.redirect_stdout(sink):
        step2_filter_companies(probe)
    wide = dataclasses.replace(ctx, variant={"show_excluded": 1})        # every company that could ever be charted
    with contextlib.redirect_stdout(sink):
        step2_filter_companies(wide)
    kinds = {random_kind(ctx, i) for i in wide.all_idx}
    other = ctx.OTHER_LEVEL
    every = set(probe.all_idx)
    in_other = any(ctx.cur_list[i] == other for i in every)
    return {
        "pre": probe.n_pre > 0 or probe.n_excluded_default > 0,
        "other": in_other or probe.n_excluded_default > 0,
        "excluded": probe.n_excluded_default > 0,
        "success": "success" in kinds,
        "qualified": "qualified" in kinds,
        "deals": ctx.deals is not None,
    }


def build_variants(ctx: Context) -> dict:
    """Build the chart for every useful combination of the three choices.

    The first variant built is the default one (nothing hidden, the excluded companies left out); its progress is
    printed like a normal run and its context is the one the rest of the program continues with.

    Args:
        ctx: The context after step 1.

    Returns:
        ``{variant key: finished Context}``, the default variant first.
    """
    ctx.path_cache = {}
    ctx.filter_cache = {}
    ctx.row_cache = {}
    ctx.kind_cache = {}                                    # shared by every variant (filled the first time a company is asked about)
    dims = find_variant_dims(ctx)
    ctx.variant_dims = dims
    names = [("hide_pre", "pre"), ("hide_other", "other"), ("show_excluded", "excluded")]
    active = [flag for flag, dim in names if dims[dim]]
    combos = [dict(zip(active, bits)) for bits in product((0, 1), repeat=len(active))]
    # Show only successes / qualified leads: such a chart never holds a company that is in Other now, so Hide Other is
    # not part of these combinations (Hide Pre and Excluded still are).
    only_active = [flag for flag, dim in names if dims[dim] and flag != "hide_other"]
    for mode in ("success", "qualified", "both"):
        if dims[mode] if mode != "both" else (dims["success"] or dims["qualified"]):
            combos += [{**dict(zip(only_active, bits)), "only": mode} for bits in product((0, 1), repeat=len(only_active))]
    if dims.get("deals"):
        # Show only companies with deals / with closed-won deals (Hide Other is not part of them: a company with a deal
        # is rarely in Other, and the choice would only multiply the versions).
        for mode in ("deals", "won"):
            combos += [{**dict(zip(only_active, bits)), "only": mode} for bits in product((0, 1), repeat=len(only_active))]
        # every version exists twice: with the deal pipeline closed (first) and open
        # The open twin is built only for the usual combinations (Hide Pre and Show excluded both off): every version is a
        # full copy of the page, and twins for all of them would triple the file. The page falls back to the closed version.
        # "Deals without connected companies" (off in every version above): a second copy of the usual combinations only
        # (Hide Pre and Excluded off; Hide Other off), because the temporary companies would otherwise double the file.
        if ctx.deals.summary.get("temporary"):
            combos += [{"orphans": 1, **({"only": m} if m else {})} for m in ("", "deals", "won")]
        combos = [{**c, "deals_open": d} for d in (0, 1) for c in combos
                  if d == 0 or not (c.get("hide_pre") or c.get("show_excluded"))]
    # A chart with no company in it (for example "Only companies with deals" when no deal matched a company) cannot be drawn:
    # leave such versions out. The menu greys out the matching choice (dims "deals_only" / "won_only").
    def is_empty(flags: dict) -> bool:
        if not (flags.get("only") or flags.get("orphans")):
            return False
        probe = dataclasses.replace(ctx, variant=flags)
        with contextlib.redirect_stdout(io.StringIO()):
            step2_filter_companies(probe)
        return not probe.all_idx
    if ctx.deals is not None:
        combos = [c for c in combos if not is_empty(c)]
        for mode, dim in (("deals", "deals_only"), ("won", "won_only")):
            dims[dim] = any(c.get("only") == mode and not c.get("orphans") for c in combos)
    if os.environ.get("FUNNEL_FAST"):                      # developer shortcut: only the default version (and its open twin)
        combos = [c for c in combos if not c.get("only") and not any(v for k, v in c.items() if k != "deals_open")]
    out = {}
    progress.TRACKER.set_variants(len(combos))
    for n, flags in enumerate(combos):
        progress.TRACKER.next_variant(n + 1)
        if n:
            progress.TRACKER.log(f"Chart {n + 1} of {len(combos)}: {variant_label(flags)}")
        vctx = dataclasses.replace(ctx, variant=flags, variant_dims=dims)
        if n == 0:
            _run_steps(vctx, quiet=False)
        else:
            _run_steps(vctx, quiet=True)
        out[variant_key(flags)] = vctx
    if len(out) > 1:
        print(f"      Built {len(out)} versions of the chart for the Show/Hide menu "
              f"(Other, {ctx.cfg.pre_name} and Excluded)")
    return out
