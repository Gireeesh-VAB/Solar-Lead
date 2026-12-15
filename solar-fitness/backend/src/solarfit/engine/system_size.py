"""Recommended solar system size, and the choices around it.

Shown on the "What's on your roof" step, before the assessment, so the
customer can pick the size they want: "3 kW is recommended, or choose
2, 4, 5, 6 or 7 kW". The size they pick then drives the assessment (see
routers/assessments.py::_collect_ceilings_and_gates).

The recommendation is the smaller of
  - what their monthly bill needs (the Punarvi calculator's rule, see
    engine/pricing.py::kw_for_monthly_bill), and
  - what their budget pays for after the subsidy,
and never more than the roof holds. With neither a bill nor a budget it
falls back to a typical home size, and says so.

Prices, subsidy and savings come from engine/pricing.py (the Punarvi price
list, excluding GST) — the same figures the result page uses — not a
vendor quote. Savings are 85% of the monthly bill for every size (the
user's choice); without a bill they fall back to units generated.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from solarfit.engine import pricing
from solarfit.packs import config_pack

TYPICAL_HOME_KW = 3
# Options offered: one size below the recommendation, and up to five above
# (never more than fits on the roof).
OPTIONS_BELOW = 1
OPTIONS_ABOVE = 5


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
    monthly_bill_inr: float | None = None
    options: list[SizeOption] = field(default_factory=list)


def cost_for(kw: float, site_type: str, roof_type: str | None = None) -> tuple[float, float, float]:
    """(cost before subsidy, subsidy, cost after subsidy) for a system size —
    the same figures engine/financials.py uses (engine/pricing.py)."""
    gross = pricing.system_price_inr(kw, site_type, roof_type)
    subsidy = pricing.subsidy_inr(kw, site_type) or 0.0
    return gross, subsidy, gross - subsidy


def kw_for_consumption(annual_kwh: float) -> int:
    """Whole kW that offsets the configured share of a year's use (min 1)."""
    ratio = config_pack.get_consumption_offset_target_ratio()
    yield_kwh = config_pack.get_consumption_offset_assumed_yield()
    return max(1, round(annual_kwh * ratio / yield_kwh))


def kw_for_budget(budget_inr: float, site_type: str, roof_type: str | None = None, *, limit: int = 1000) -> int:
    """Largest whole kW whose cost after subsidy fits the budget (0 if even
    1 kW does not)."""
    kw = 0
    while kw < limit and cost_for(kw + 1, site_type, roof_type)[2] <= budget_inr:
        kw += 1
    return kw


def monthly_savings(generation_kwh: float, annual_consumption_kwh: float | None, export_tariff: float | None) -> float:
    """Fallback monthly saving when no bill is known (with a bill, savings
    are 85% of it: engine/pricing.py::monthly_savings_from_bill). With the customer's use known, units they use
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


def option_for(
    kw: int,
    *,
    site_type: str,
    annual_consumption_kwh: float | None,
    budget_inr: float | None,
    export_tariff_inr_per_kwh: float | None = None,
    monthly_bill_inr: float | None = None,
    roof_type: str | None = None,
    recommended: bool = False,
) -> SizeOption:
    """Cost, subsidy, output and savings for ONE size. Used for every size
    advise() offers, and for a size the customer types in themselves (the
    "Other" box), so both are priced the same way. No roof or budget limit
    is applied here: that is the caller's call."""
    gross, subsidy, net = cost_for(kw, site_type, roof_type)
    generation = kw * config_pack.get_consumption_offset_assumed_yield()
    saving = (
        pricing.monthly_savings_from_bill(monthly_bill_inr)
        if monthly_bill_inr
        else monthly_savings(generation, annual_consumption_kwh, export_tariff_inr_per_kwh)
    )
    return SizeOption(
        kw=kw,
        gross_cost_inr=round(gross),
        subsidy_inr=round(subsidy),
        net_cost_inr=round(net),
        annual_generation_kwh=round(generation),
        monthly_savings_inr=round(saving),
        bill_coverage_pct=(round(generation / annual_consumption_kwh * 100) if annual_consumption_kwh else None),
        within_budget=(net <= budget_inr) if budget_inr else None,
        recommended=recommended,
    )


def advise(
    *,
    site_type: str,
    annual_consumption_kwh: float | None,
    budget_inr: float | None,
    roof_max_kw: float | None,
    export_tariff_inr_per_kwh: float | None = None,
    monthly_bill_inr: float | None = None,
    roof_type: str | None = None,
) -> SizeAdvice:
    # The bill sets the size (Punarvi rule); with only yearly units known
    # (callers normally turn units into a bill first), the units formula.
    if monthly_bill_inr:
        bill_kw: int | None = pricing.kw_for_monthly_bill(monthly_bill_inr)
    elif annual_consumption_kwh:
        bill_kw = kw_for_consumption(annual_consumption_kwh)
    else:
        bill_kw = None
    budget_kw = kw_for_budget(budget_inr, site_type, roof_type) if budget_inr else None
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
            monthly_bill_inr=monthly_bill_inr,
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

    options = [
        option_for(
            kw,
            site_type=site_type,
            annual_consumption_kwh=annual_consumption_kwh,
            budget_inr=budget_inr,
            export_tariff_inr_per_kwh=export_tariff_inr_per_kwh,
            monthly_bill_inr=monthly_bill_inr,
            roof_type=roof_type,
            recommended=kw == recommended,
        )
        for kw in sizes
    ]

    if budget_inr:
        # Never offer a size over the customer's budget. When even the
        # smallest doesn't fit it, keep just the recommended size (shown as
        # over budget) so there is still something to choose.
        options = [o for o in options if o.within_budget] or [o for o in options if o.recommended]

    return SizeAdvice(
        recommended_kw=recommended,
        limited_by=limited_by,
        bill_kw=bill_kw,
        budget_kw=budget_kw,
        roof_max_kw=roof_max_kw,
        annual_consumption_kwh=annual_consumption_kwh,
        budget_inr=budget_inr,
        monthly_bill_inr=monthly_bill_inr,
        options=options,
    )
