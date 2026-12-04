"""engine/pricing.py — prices, subsidy, size-from-bill and savings.

The expected figures are the Punarvi Energies website calculator's own
(assets/solar-calculator/calculator.js and pricing.js, Nov 2026), so a
change to the pack that drifts from that calculator shows up here.
"""

from __future__ import annotations

import pytest

from solarfit.engine import financials, pricing, system_size

RES = "ROOFTOP_RESIDENTIAL"
CI = "ROOFTOP_CI"

PUNARVI_RESIDENTIAL = {
    1: 80000, 2: 144000, 3: 206400, 4: 259600, 5: 324500,
    6: 389400, 7: 454300, 8: 519200, 9: 584100, 10: 649000,
}


@pytest.mark.parametrize("kw,price", sorted(PUNARVI_RESIDENTIAL.items()))
def test_residential_package_prices_match_the_calculator(kw, price):
    assert pricing.system_price_inr(kw, RES) == price


def test_residential_between_sizes_is_interpolated():
    assert pricing.system_price_inr(2.5, RES) == pytest.approx((144000 + 206400) / 2)


def test_residential_above_ten_kw_continues_at_the_five_to_ten_rate():
    assert pricing.system_price_inr(12, RES) == 649000 + 2 * 64900


def test_residential_below_one_kw_is_pro_rata():
    assert pricing.system_price_inr(0.5, RES) == 40000


@pytest.mark.parametrize("kw,subsidy", [(1, 30000), (2, 60000), (3, 78000), (5, 78000), (10, 78000), (2.5, 69000)])
def test_subsidy_is_pm_surya_ghar(kw, subsidy):
    assert pricing.subsidy_inr(kw, RES) == subsidy


def test_no_subsidy_for_business_sites():
    assert pricing.subsidy_inr(5, CI) is None


@pytest.mark.parametrize(
    "bill,kw",
    [(500, 1), (1499, 1), (1500, 3), (3000, 3), (3001, 4), (5600, 6), (10000, 10), (14200, 15)],
)
def test_size_from_the_monthly_bill(bill, kw):
    assert pricing.kw_for_monthly_bill(bill) == kw


def test_savings_are_85_percent_of_the_bill():
    assert pricing.monthly_savings_from_bill(2500) == pytest.approx(2125)


@pytest.mark.parametrize(
    "mounting,kw,rate",
    [
        ("rcc", 20, 50000),
        ("rcc", 900, 50000),
        ("roof_sheet", 49, 46000),
        ("roof_sheet", 50, 36000),
        ("roof_sheet", 99, 36000),
        ("roof_sheet", 100, 30000),
        ("roof_sheet", 999, 30000),
        ("roof_sheet", 1000, 28000),
        ("ground", 49, 60000),
        ("ground", 50, 38000),
        ("ground", 499, 38000),
        ("ground", 500, 34000),
        ("ground", 999, 34000),
        ("ground", 1000, 32000),
    ],
)
def test_business_non_dcr_rates_match_the_calculator(mounting, kw, rate):
    assert pricing.business_rate_inr_per_kw(kw, mounting) == rate


@pytest.mark.parametrize(
    "roof_type,mounting",
    [("RCC_CONCRETE", "rcc"), ("METAL_SHEET", "roof_sheet"), ("GROUND_MOUNTED", "ground"), (None, "rcc"), ("OTHER", "rcc")],
)
def test_mounting_comes_from_the_roof_type(roof_type, mounting):
    assert pricing.mounting_for(roof_type) == mounting


def test_business_price_is_rate_times_size():
    assert pricing.system_price_inr(60, CI, "METAL_SHEET") == 60 * 36000


def test_monthly_bill_prefers_rupees_then_units():
    assert pricing.monthly_bill_inr(1500, 2100, 400, 500) == 1800
    assert pricing.monthly_bill_inr(None, None, 400, 500) == 450 * 8
    assert pricing.monthly_bill_inr(None, None, None, None) is None


# --- the result page's estimate (FIN-01) uses the same figures ------------ #


def test_result_page_estimate_matches_the_calculator():
    """₹2,500 bill, 3 kW: the Punarvi calculator shows ₹2,06,400, subsidy
    ₹78,000, net ₹1,28,400, savings ₹2,125/month, payback 5.0 years."""
    f = financials.estimate_financials(RES, 3, 4200, monthly_bill_inr=2500)
    assert f["total_project_cost_inr"] == 206400
    assert f["subsidy_amount_inr"] == 78000
    assert f["customer_contribution_inr"] == 128400
    assert f["monthly_savings_inr"] == pytest.approx(2125)
    # 1,28,400 / (2,125 x 12) = 5.04; the calculator shows it as "5.0 Yrs".
    assert round(f["payback_period_years"], 1) == 5.0
    parts = ("panel_cost_inr", "inverter_cost_inr", "mounting_structure_cost_inr",
             "electrical_material_cost_inr", "installation_cost_inr")
    assert sum(f[p] for p in parts) == pytest.approx(206400)


def test_result_page_without_a_bill_falls_back_to_units_generated():
    f = financials.estimate_financials(RES, 3, 4200)
    assert f["monthly_savings_inr"] == pytest.approx(4200 * 8 / 12)


def test_result_page_business_site_has_no_subsidy_and_a_rate_price():
    f = financials.estimate_financials(CI, 20, 28000, roof_type="RCC_CONCRETE", monthly_bill_inr=20000)
    assert f["total_project_cost_inr"] == 20 * 50000
    assert f["subsidy_applicable"] is False
    assert f["customer_contribution_inr"] == 20 * 50000


def test_size_picker_and_result_page_agree():
    advice = system_size.advise(site_type=RES, annual_consumption_kwh=None, budget_inr=None, roof_max_kw=50, monthly_bill_inr=4200)
    assert advice.recommended_kw == 5
    for option in advice.options:
        f = financials.estimate_financials(RES, option.kw, None, monthly_bill_inr=4200)
        assert option.gross_cost_inr == round(f["total_project_cost_inr"])
        assert option.net_cost_inr == round(f["customer_contribution_inr"])
        assert option.monthly_savings_inr == round(f["monthly_savings_inr"])
