# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""The values the steps hand to each other."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .settings import RunSettings


@dataclass
class Context:
    """The shared values of one run.

    ``cfg`` holds the settings of the run. Every other field starts empty and is filled in by the step named in
    the comment above it; a later step reads it. ``update`` refuses a name that is not a field, so a typo in a step
    fails at once instead of quietly creating a new value.
    """

    cfg: RunSettings

    # produced by write_assets_folder
    banner_text: Any = None
    css_v: Any = None
    js_v: Any = None
    out_dir: Any = None
    plotly_v: Any = None

    # set by the driver before step 2 (see variants.py): which Show/Hide combination this chart is built for, and which
    # of the combinations make a difference for this export
    variant: Any = None
    variant_dims: Any = None
    kind_cache: Any = None                        # company row -> "success" / "qualified" / "" (shared by every variant)
    filter_cache: Any = None                      # step 2's variant-independent split of the companies (computed once)
    path_cache: Any = None                        # company row -> its journey (step 3; shared by every variant)
    row_cache: Any = None                         # step 7's columns that are the same in every version (built once)
    deals: Any = None                             # the deals export (funnel/deals.py), None = no deal pipeline
    pipe_now: Any = None                          # company row -> True when it sits in an open or won deal stage in the latest month (random_kind)
    open_snap: Any = None                         # the month-end table with the deal stages in it (funnel/dealflow.py)
    deal_idx: Any = None
    deal_pos: Any = None
    company_deals: Any = None
    deal_first_by_company: Any = None
    order: Any = None                             # vertical order of every level id
    variants: Any = None                          # every variant's finished Context, by variant key (the driver)

    # produced by step2_filter_companies
    n_excluded_default: Any = None
    n_excluded_shown: Any = None
    all_idx: Any = None
    keep: Any = None
    n_excluded: Any = None
    n_pre: Any = None
    pre_keep: Any = None
    skip_reason: Any = None

    # produced by step3_build_stage_paths
    paths: Any = None
    pre_mask: Any = None

    # produced by step4_snapshot_each_month
    K: Any = None
    NONE: Any = None
    col_labels: Any = None
    month_ends: Any = None
    snap: Any = None

    # produced by step0_prepare_settings
    BUCKET_KEYS: Any = None
    OTHER_LEVEL: Any = None
    PRE_MIN: Any = None
    SQL_LEVEL: Any = None
    SUB_LEVEL: Any = None
    VOCAB: Any = None

    # produced by step1_load_and_check_export
    BACKFILL: Any = None
    LV: Any = None
    STAGE_COL: Any = None
    STAGE_LEVEL: Any = None
    copy_names: Any = None
    created_list: Any = None
    cur_list: Any = None
    df: Any = None
    labels: Any = None
    stage_dates: Any = None
    stage_text_norm: Any = None
    start: Any = None

    # produced by step5_build_nodes_and_links
    CHART_H: Any = None
    CHART_W: Any = None
    DOMAIN_TOP: Any = None
    scale_packs: Any = None                       # per ribbon scale: widths, box positions, chart height (step 5)
    scale_mode: Any = None                        # the ribbon scale the figure is drawn with: log, ln, cbrt, sqrt or none
    open_scale: Any = None                        # the scale the page opens with (as scale_mode, or fit)
    fit_packs: Any = None                         # the ready-made layouts of the fit scale (step 5)
    MARGIN_B: Any = None
    MARGIN_T: Any = None
    OFF: Any = None
    PAD_PX: Any = None
    colors: Any = None
    dst: Any = None
    entry_days: Any = None
    ever_first: Any = None
    hover: Any = None
    month_end_days: Any = None
    month_start_days: Any = None
    n_real_links: Any = None
    n_real_nodes: Any = None
    node_colors: Any = None
    node_id: Any = None
    node_labels: Any = None
    node_x: Any = None
    node_y: Any = None
    src: Any = None
    use_dummy: Any = None
    via: Any = None
    widths: Any = None
    xs_col: Any = None

    # the open deal chart (set by dealflow.apply_open_chart, read by step 5 and 7)
    deals_open: Any = False                       # True while this variant is the chart with the deal pipeline open
    rank: Any = None                              # level id -> vertical rank (None = the id itself)
    band_colors: Any = None                       # box color per level id (None = the settings' BAND_COLORS)
    ever_extra: Any = None                        # per charted company: {level id: first moment} of deal stages
    label_hook: Any = None                        # function (month, level, here, ever) -> box label text, or None
    form_map: Any = None                          # open chart: deal stage id -> the id of its pipeline's summary box (the collapsed form)
    pipe_levels: Any = None                       # open chart: the summary box id of every pipeline
    flow_level: Any = None                        # level id of the one "Deal Pipeline" box of the closed chart (None = no such box)
    strip_below: Any = None                       # level id whose band gets a gap of strip_px below it (closed deal strip)
    strip_px: Any = 0
    min_band: Any = None                          # (first level id, pixels): deal stage bands are never thinner than this (room for the 3 label lines)
    level_tips: Any = None                        # level id -> hover text of its boxes (deal stages: full name and pipeline)
    lay_meta: Any = None                          # what the page needs to lay the boxes out again (gap between stages, collapsed pipelines)
    deal_counts: Any = None                       # per month [new, carried, total] deals, for the deal pipeline header

    # produced by step6_draw_chart
    fig: Any = None

    # produced by step7_build_search_index_and_page_data
    data_json: Any = None
    plot_html: Any = None

    def update(self, **values: Any) -> None:
        """Store several values at once (each name must be a field above)."""
        for name, value in values.items():
            if not hasattr(self, name):
                raise AttributeError(f"Context has no field {name!r}")
            setattr(self, name, value)
