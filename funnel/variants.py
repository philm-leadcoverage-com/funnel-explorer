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
from itertools import product

from .context import Context
from .journeys import random_kind, step2_filter_companies, step3_build_stage_paths, step4_snapshot_each_month
from .sankey import step5_build_nodes_and_links, step6_draw_chart
from .search_index import step7_build_search_index_and_page_data

# The three flags of a variant, in the order of the variant key. Each is 0 or 1 (1 = the flag's name, e.g. hide_other).
FLAGS = ("hide_pre", "hide_other", "show_excluded")
FLAG_LETTER = {"hide_pre": "p", "hide_other": "o", "show_excluded": "e"}
ONLY_LETTER = {"": "n", "success": "s", "qualified": "q"}      # the fourth part of the key: Show only ...


def variant_key(flags: dict) -> str:
    """The short name of a variant: ``"p0o1e0mn"`` = Pre shown, Other hidden, excluded left out, no "show only"."""
    base = "".join(f"{FLAG_LETTER[f]}{1 if flags.get(f) else 0}" for f in FLAGS)
    return base + "m" + ONLY_LETTER[flags.get("only") or ""]


def _run_steps(ctx: Context, quiet: bool) -> None:
    """Steps 2 to 7 for the variant stored in ``ctx.variant`` (their progress lines are hidden when ``quiet``)."""
    sink = io.StringIO()
    with contextlib.redirect_stdout(sink) if quiet else contextlib.nullcontext():
        step2_filter_companies(ctx)
        step3_build_stage_paths(ctx)
        step4_snapshot_each_month(ctx)
        step5_build_nodes_and_links(ctx)
        step6_draw_chart(ctx)
        step7_build_search_index_and_page_data(ctx)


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
    ctx.kind_cache = {}                                    # shared by every variant (filled the first time a company is asked about)
    dims = find_variant_dims(ctx)
    ctx.variant_dims = dims
    names = [("hide_pre", "pre"), ("hide_other", "other"), ("show_excluded", "excluded")]
    active = [flag for flag, dim in names if dims[dim]]
    combos = [dict(zip(active, bits)) for bits in product((0, 1), repeat=len(active))]
    # Show only successes / qualified leads: such a chart never holds a company that is in Other now, so Hide Other is
    # not part of these combinations (Hide Pre and Excluded still are).
    only_active = [flag for flag, dim in names if dims[dim] and flag != "hide_other"]
    for mode in ("success", "qualified"):
        if dims[mode]:
            combos += [{**dict(zip(only_active, bits)), "only": mode} for bits in product((0, 1), repeat=len(only_active))]
    out = {}
    for n, flags in enumerate(combos):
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
