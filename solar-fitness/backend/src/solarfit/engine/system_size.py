"""Recommended solar system size, and the choices around it.

Shown on the "What's on your roof" step, before the assessment, so the
customer can pick the size they want: "3 kW is recommended, or choose
2, 4, 5, 6 or 7 kW". The size they pick then drives the assessment (see
routers/assessments.py::_collect_ceilings_and_gates).

The recommendation is the smaller of
  - what their electricity use needs (CON-05's own formula: annual units
    x target offset ratio / assumed yield), and
  - what their budget pays for after the subsidy,
and never more than the roof holds. With neither a bill nor a budget it
falls back to a typical home size, and says so.

Every figure here is an estimate from the config pack's placeholder cost,
subsidy, tariff and yield — the same ones the result page uses — not a
vendor quote.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from solarfit.packs import config_pack

TYPICAL_HOME_KW = 3
# Options offered: one size below the recommendation, and four above.
OPTIONS_BELOW = 1
OPTIONS_ABOVE = 4


@dataclass(frozen=True)
class SizeOption:
    kw: int
    gross_cost_inr: float
    subsidy_inr: float
    net_cost_inr: float
    annual_generation_kwh: float
    monthly_savings_inr: float
    # Share of the customer's yearly use this size would generate; None
    # without a bill.
    bill_coverage_pct: float | None
    # Whether the cost after subsidy fits the budget; None without a budget.
    within_budget: bool | None
    recommended: bool


@dataclass(frozen=True)
class SizeAdvice:
    recommended_kw: int | None
    # What set the recommendation: "bill", "budget", "roof" or "typical".
    limited_by: str | None
    bill_kw: int | None
    budget_kw: int | None
    roof_max_kw: float | None
    annual_consumption_kwh: float | None
    budget_inr: float | None
    options: list[SizeOption] = field(default_factory=list)


def cost_for(kw: float, site_type: str) -> tuple[float, float, float]:
    """(cost before subsidy, subsidy, cost after subsidy) for a system size —
    the same placeholder figures engine/financials.py uses."""
    gross = sum(config_pack.get_installation_cost_inr_per_kwp().values()) * kw
    scheme = config_pack.get_subsidy_scheme()
    subsidy = 0.0
    if site_type in scheme["eligible_site_types"]:
        subsidy = min(min(kw, scheme["max_capacity_kwp"]) * scheme["inr_per_kwp"], scheme["max_amount_inr"])
    return gross, subsidy, gross - subsidy


def kw_for_consumption(annual_kwh: float) -> int:
    """Whole kW that offsets the configured share of a year's use (min 1)."""
    ratio = config_pack.get_consumption_offset_target_ratio()
    yield_kwh = config_pack.get_consumption_offset_assumed_yield()
    return max(1, round(annual_kwh * ratio / yield_kwh))


def kw_for_budget(budget_inr: float, site_type: str, *, limit: int = 1000) -> int:
    """Largest whole kW whose cost after subsidy fits the budget (0 if even
    1 kW does not)."""
    kw = 0
    while kw < limit and cost_for(kw + 1, site_type)[2] <= budget_inr:
        kw += 1
    return kw


def monthly_savings(generation_kwh: float, annual_consumption_kwh: float | None, export_tariff: float | None) -> float:
    """Rough monthly saving. With the customer's use known, units they use
    themselves save the retail tariff and the surplus earns only the export
    rate — so a system far bigger than the home does not "save" more than
    the bill. Without it, every unit counts at the retail tariff (what the
    result page's FIN-01 figure does)."""
    tariff = config_pack.get_electricity_tariff_inr_per_kwh()
    if not annual_consumption_kwh or export_tariff is None:
        return generation_kwh * tariff / 12
    used = min(generation_kwh, annual_consumption_kwh)
    surplus = generation_kwh - used
    return (used * tariff + surplus * export_tariff) / 12


def advise(
    *,
    site_type: str,
    annual_consumption_kwh: float | None,
    budget_inr: float | None,
    roof_max_kw: float | None,
    export_tariff_inr_per_kwh: float | None = None,
) -> SizeAdvice:
    bill_kw = kw_for_consumption(annual_consumption_kwh) if annual_consumption_kwh else None
    budget_kw = kw_for_budget(budget_inr, site_type) if budget_inr else None
    roof_whole = math.floor(roof_max_kw) if roof_max_kw is not None else None

    if roof_whole is not None and roof_whole < 1:
        # Not even 1 kW fits: nothing to choose from.
        return SizeAdvice(
            recommended_kw=None,
            limited_by="roof",
            bill_kw=bill_kw,
            budget_kw=budget_kw,
            roof_max_kw=roof_max_kw,
            annual_consumption_kwh=annual_consumption_kwh,
            budget_inr=budget_inr,
        )

    if bill_kw is not None and budget_kw is not None:
        # A budget too small for even 1 kW still gets the smallest system.
        recommended, limited_by = (bill_kw, "bill") if bill_kw <= budget_kw else (max(1, budget_kw), "budget")
    elif bill_kw is not None:
        recommended, limited_by = bill_kw, "bill"
    elif budget_kw is not None:
        recommended, limited_by = max(1, budget_kw), "budget"
    else:
        recommended, limited_by = TYPICAL_HOME_KW, "typical"

    if roof_whole is not None and recommended > roof_whole:
        recommended, limited_by = roof_whole, "roof"

    top = recommended + OPTIONS_ABOVE
    if roof_whole is not None:
        top = min(top, roof_whole)
    sizes = range(max(1, recommended - OPTIONS_BELOW), top + 1)

    yield_kwh = config_pack.get_consumption_offset_assumed_yield()
    options = []
    for kw in sizes:
        gross, subsidy, net = cost_for(kw, site_type)
        generation = kw * yield_kwh
        options.append(
            SizeOption(
                kw=kw,
                gross_cost_inr=round(gross),
                subsidy_inr=round(subsidy),
                net_cost_inr=round(net),
                annual_generation_kwh=round(generation),
                monthly_savings_inr=round(
                    monthly_savings(generation, annual_consumption_kwh, export_tariff_inr_per_kwh)
                ),
                bill_coverage_pct=(
                    round(generation / annual_consumption_kwh * 100) if annual_consumption_kwh else None
                ),
                within_budget=(net <= budget_inr) if budget_inr else None,
                recommended=kw == recommended,
            )
        )

    return SizeAdvice(
        recommended_kw=recommended,
        limited_by=limited_by,
        bill_kw=bill_kw,
        budget_kw=budget_kw,
        roof_max_kw=roof_max_kw,
        annual_consumption_kwh=annual_consumption_kwh,
        budget_inr=budget_inr,
        options=options,
    )
