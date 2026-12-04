"""System price, subsidy, size-from-bill and savings — one place for all.

The rules come from the Punarvi Energies website calculator
(assets/solar-calculator/calculator.js and pricing.js, Nov 2026); the
figures live in the config pack (`system_pricing`, `subsidy_scheme`,
`bill_sizing`, `savings_share_of_monthly_bill`). The result page
(engine/financials.py) and "Choose your system size"
(engine/system_size.py) both call this module, so their numbers agree.

- Residential: a package price per whole kW (1 kW Rs 80,000 ...
  10 kW Rs 6,49,000), interpolated between sizes; above 10 kW at the
  5-10 kW rate per kW.
- Commercial / industrial / government: a rate per kW by panel type
  (non-DCR by default) and mounting (from the roof type).
- Subsidy (residential only): Rs 30,000/kW for the first 2 kW, Rs 18,000
  for the 3rd kW, at most Rs 78,000.
- Size from the bill: under Rs 1,500 -> 1 kW, up to Rs 3,000 -> 3 kW,
  then 1 kW per Rs 1,000 (rounded up).
- Savings: 85% of the monthly bill.

Prices exclude GST, as on the calculator.
"""

from __future__ import annotations

import math

from solarfit.packs import config_pack

RESIDENTIAL = "ROOFTOP_RESIDENTIAL"


def is_residential(site_type: str) -> bool:
    return site_type == RESIDENTIAL


def mounting_for(roof_type: str | None) -> str:
    """rcc / roof_sheet / ground, from the roof type the customer gave."""
    pricing = config_pack.get_system_pricing()
    return pricing["mounting_by_roof_type"].get(roof_type or "", pricing["default_mounting"])


def _residential_price(kw: float, pricing: dict) -> float:
    table = {int(k): float(v) for k, v in pricing["residential_package_inr"].items()}
    top = max(table)
    if kw <= 0:
        return 0.0
    if kw < 1:
        return table[1] * kw
    if kw >= top:
        return table[top] + (kw - top) * float(pricing["residential_above_table_inr_per_kw"])
    low = math.floor(kw)
    if kw == low:
        return table[low]
    high = low + 1
    return table[low] + (table[high] - table[low]) * (kw - low)


def business_rate_inr_per_kw(kw: float, mounting: str, pricing: dict | None = None) -> float:
    """The per-kW rate for a non-residential system of this size."""
    pricing = pricing or config_pack.get_system_pricing()
    if pricing["business_module"] == "dcr":
        return float(pricing["business_dcr_inr_per_kw"])
    bands = pricing["business_non_dcr_inr_per_kw"].get(mounting) or pricing["business_non_dcr_inr_per_kw"]["rcc"]
    for band in bands:
        if band["below_kw"] is None or kw < band["below_kw"]:
            return float(band["inr_per_kw"])
    return float(bands[-1]["inr_per_kw"])


def system_price_inr(kw: float, site_type: str, roof_type: str | None = None) -> float:
    """Price of the whole system before subsidy (excluding GST)."""
    if kw <= 0:
        return 0.0
    pricing = config_pack.get_system_pricing()
    if is_residential(site_type):
        return _residential_price(kw, pricing)
    return business_rate_inr_per_kw(kw, mounting_for(roof_type), pricing) * kw


def subsidy_inr(kw: float, site_type: str) -> float | None:
    """Central subsidy for this size, or None when the site type is not
    eligible (not a 0: "never applies to you" is different from "nothing")."""
    scheme = config_pack.get_subsidy_scheme()
    if site_type not in scheme["eligible_site_types"]:
        return None
    total, done = 0.0, 0.0
    for tier in scheme["tiers"]:
        upto = min(kw, float(tier["up_to_kwp"]))
        if upto > done:
            total += (upto - done) * float(tier["inr_per_kwp"])
            done = upto
    return min(total, float(scheme["max_amount_inr"]))


def monthly_bill_inr(
    bill_low_inr: float | None,
    bill_high_inr: float | None,
    kwh_low: float | None = None,
    kwh_high: float | None = None,
) -> float | None:
    """The customer's typical monthly bill: the middle of their bill pair,
    else their units pair at the pack tariff, else None."""
    if bill_low_inr and bill_high_inr and bill_low_inr > 0 and bill_high_inr > 0:
        return (bill_low_inr + bill_high_inr) / 2.0
    if kwh_low and kwh_high and kwh_low > 0 and kwh_high > 0:
        return (kwh_low + kwh_high) / 2.0 * config_pack.get_electricity_tariff_inr_per_kwh()
    return None


def kw_for_monthly_bill(bill_inr: float) -> int:
    """Recommended whole kW for a monthly bill (Punarvi rule)."""
    rule = config_pack.get_bill_sizing()
    if bill_inr < rule["one_kw_below_inr"]:
        return 1
    if bill_inr <= rule["three_kw_up_to_inr"]:
        return 3
    return math.ceil(bill_inr / rule["inr_per_kw_above"])


def monthly_savings_from_bill(bill_inr: float) -> float:
    """Monthly saving: the configured share (85%) of the monthly bill."""
    return bill_inr * config_pack.get_savings_share_of_monthly_bill()
