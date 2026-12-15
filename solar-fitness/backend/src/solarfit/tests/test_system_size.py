"""engine/system_size.py — the recommended size and the options around it.

Pack figures at the time of writing: ₹55,000/kWp before subsidy, subsidy
₹18,000/kWp up to 3 kWp (max ₹78,000) for ROOFTOP_RESIDENTIAL, 1,400
kWh/kWp/yr, ₹8/unit, offset ratio 1.0. The tests read them from the pack
rather than hard-coding results, so a pack change moves both sides.
"""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from solarfit.domain.site import Site
from solarfit.engine import system_size
from solarfit.packs import config_pack
from solarfit.routers.assessments import _collect_ceilings_and_gates

RES = "ROOFTOP_RESIDENTIAL"
YIELD = config_pack.get_consumption_offset_assumed_yield()


def _units_for(kw: float) -> float:
    """Yearly use that the bill formula turns into exactly `kw`."""
    return kw * YIELD / config_pack.get_consumption_offset_target_ratio()


def test_cost_after_subsidy_is_cost_minus_capped_subsidy():
    gross, subsidy, net = system_size.cost_for(5, RES)
    scheme = config_pack.get_subsidy_scheme()
    assert subsidy == min(min(5, scheme["max_capacity_kwp"]) * scheme["inr_per_kwp"], scheme["max_amount_inr"])
    assert net == gross - subsidy


def test_no_subsidy_for_ineligible_site_type():
    _gross, subsidy, _net = system_size.cost_for(5, "ROOFTOP_CI")
    assert subsidy == 0


def test_budget_buys_the_largest_size_that_fits():
    budget = system_size.cost_for(4, RES)[2]  # exactly 4 kW after subsidy
    assert system_size.kw_for_budget(budget, RES) == 4
    assert system_size.kw_for_budget(budget - 1, RES) == 3


def test_tiny_budget_buys_nothing():
    assert system_size.kw_for_budget(1000, RES) == 0


def test_bill_alone_sets_the_recommendation():
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=_units_for(3), budget_inr=None, roof_max_kw=50)
    assert advice.recommended_kw == 3
    assert advice.limited_by == "bill"
    assert [o.kw for o in advice.options] == [2, 3, 4, 5, 6, 7, 8]  # one below, five above
    assert [o.kw for o in advice.options if o.recommended] == [3]
    assert next(o for o in advice.options if o.kw == 3).bill_coverage_pct == 100
    assert all(o.within_budget is None for o in advice.options)


def test_smaller_budget_wins_over_the_bill():
    budget = system_size.cost_for(2, RES)[2]
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=_units_for(5), budget_inr=budget, roof_max_kw=50)
    assert advice.recommended_kw == 2
    assert advice.limited_by == "budget"
    assert advice.bill_kw == 5 and advice.budget_kw == 2
    # Sizes over the budget are not offered at all.
    assert [o.kw for o in advice.options] == [1, 2]
    assert all(o.within_budget for o in advice.options)


def test_bigger_budget_keeps_the_bill_size():
    budget = system_size.cost_for(8, RES)[2]
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=_units_for(3), budget_inr=budget, roof_max_kw=50)
    assert advice.recommended_kw == 3
    assert advice.limited_by == "bill"


def test_budget_alone_sets_the_recommendation():
    budget = system_size.cost_for(4, RES)[2]
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=None, budget_inr=budget, roof_max_kw=50)
    assert advice.recommended_kw == 4
    assert advice.limited_by == "budget"


def test_budget_too_small_still_recommends_one_kw():
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=None, budget_inr=1000, roof_max_kw=50)
    assert advice.recommended_kw == 1
    # Nothing fits the budget: just the recommendation, marked over budget.
    assert [(o.kw, o.within_budget) for o in advice.options] == [(1, False)]


def test_a_large_budget_offers_only_sizes_it_covers():
    budget = 10_00_000
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=_units_for(12), budget_inr=budget, roof_max_kw=50)
    offered = [o.kw for o in advice.options]
    assert offered and all(o.within_budget for o in advice.options)
    assert system_size.cost_for(max(offered) + 1, RES)[2] > budget  # the next size up would not fit


def test_nothing_known_falls_back_to_a_typical_home():
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=None, budget_inr=None, roof_max_kw=None)
    assert advice.recommended_kw == system_size.TYPICAL_HOME_KW
    assert advice.limited_by == "typical"


def test_roof_caps_the_recommendation_and_the_options():
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=_units_for(6), budget_inr=None, roof_max_kw=4.6)
    assert advice.recommended_kw == 4
    assert advice.limited_by == "roof"
    assert [o.kw for o in advice.options] == [3, 4]


def test_roof_too_small_for_one_kw_offers_nothing():
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=_units_for(3), budget_inr=None, roof_max_kw=0.6)
    assert advice.recommended_kw is None
    assert advice.options == []


def test_surplus_beyond_use_saves_only_the_export_rate():
    tariff = config_pack.get_electricity_tariff_inr_per_kwh()
    use = 3000.0
    # Exactly the use: every unit at the retail tariff.
    assert system_size.monthly_savings(3000, use, 3.5) == pytest.approx(3000 * tariff / 12)
    # Double the use: the extra 3,000 units earn only the export rate.
    assert system_size.monthly_savings(6000, use, 3.5) == pytest.approx((3000 * tariff + 3000 * 3.5) / 12)
    # Use unknown: retail tariff for everything (the result page's figure).
    assert system_size.monthly_savings(6000, None, 3.5) == pytest.approx(6000 * tariff / 12)


def test_bigger_sizes_save_less_per_kw_once_past_the_use():
    advice = system_size.advise(
        site_type=RES,
        annual_consumption_kwh=_units_for(3),
        budget_inr=None,
        roof_max_kw=50,
        export_tariff_inr_per_kwh=3.5,
    )
    by_kw = {o.kw: o.monthly_savings_inr for o in advice.options}
    assert by_kw[4] - by_kw[3] < by_kw[3] - by_kw[2]


def test_one_kw_recommendation_does_not_offer_zero():
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=_units_for(1), budget_inr=None, roof_max_kw=50)
    assert advice.options[0].kw == 1


# --- the chosen size in the assessment's capacity limits ---------------- #


@pytest.fixture
def site() -> Site:
    return Site(
        id="00000000-0000-0000-0000-000000000001",
        site_type=RES,
        name="x",
        owner_org="o",
        jurisdiction="IN-TG",
        centroid={"type": "Point", "coordinates": [78.48, 17.38]},
        created_at=datetime(2026, 12, 3, tzinfo=UTC),
    )


def _demand(ceilings):
    return next(c for c in ceilings if c.constraint in ("customer_choice", "consumption_offset"))


def test_chosen_size_replaces_the_bill_limit(site, monkeypatch):
    monkeypatch.setattr("solarfit.packs.universal.find_nearest_with_headroom", lambda *a, **k: None)
    ceilings, _ = _collect_ceilings_and_gates(site, 100.0, annual_consumption_kwh=_units_for(2), chosen_system_kw=5)
    demand = _demand(ceilings)
    assert demand.constraint == "customer_choice"
    assert demand.ceiling_kwp == 5
    assert not any(c.constraint == "consumption_offset" for c in ceilings)


def test_without_a_choice_the_bill_limit_stays(site, monkeypatch):
    monkeypatch.setattr("solarfit.packs.universal.find_nearest_with_headroom", lambda *a, **k: None)
    ceilings, _ = _collect_ceilings_and_gates(site, 100.0, annual_consumption_kwh=_units_for(2))
    assert _demand(ceilings).constraint == "consumption_offset"
