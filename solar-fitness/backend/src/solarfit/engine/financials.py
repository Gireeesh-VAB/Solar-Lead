"""FIN-01 — an engine ESTIMATE of project cost, subsidy, and payback.

Distinct from AssessmentRow.financial_feasibility (routers/
app_assessments.py::FinancialFeasibilityOut) — that field is a real,
admin-entered quote/negotiated figure, deliberately never computed by
the engine (same "an admin has to look up or negotiate this" reasoning
as grid_feasibility). This module produces the customer-facing
INDICATIVE figure shown before any real quote exists, same relationship
as engine/generation.py's estimate sitting beside admin-owned fields.

Every assumption (cost/kWp, subsidy scheme, tariff, degradation) comes
from the config pack — see packs/config_pack.py's FIN-01 accessors —
never hardcoded here, so a pack swap changes the estimate with no code
change (CFG-01).

No fabrication: a figure that depends on generation (savings, payback,
lifetime savings) is None, not a guess, when no generation estimate was
available. A site type outside the subsidy scheme gets
subsidy_applicable=False and subsidy_amount_inr=None, never a 0 that
would read as "we checked and there's no subsidy" when really "this
scheme has never applied to you" is the honest fact of the matter —
same distinction, so kept the same way.
"""

from solarfit.domain.site import RoofSiteType
from solarfit.engine import pricing
from solarfit.packs import config_pack

_SITE_TYPE_LABEL: dict[str, str] = {
    "ROOFTOP_RESIDENTIAL": "Residential",
    "ROOFTOP_CI": "Commercial & Industrial",
    "ROOFTOP_GOVT": "Government",
}


def _explain_subsidy(
    site_type: RoofSiteType,
    capacity_kwp: float,
    scheme: dict,
    *,
    subsidy_applicable: bool,
    subsidy_capacity_considered_kwp: float | None,
    subsidy_amount: float | None,
) -> tuple[list[str], str | None]:
    """FIN-01 explainability. Deterministic, template-based — every
    sentence is derived straight from the same numbers that produced
    subsidy_amount_inr above (see estimate_financials()), never
    free-form/generated text, same discipline as
    engine/fitness.py::_explain_confidence()."""
    category_label = _SITE_TYPE_LABEL.get(site_type, site_type)

    if not subsidy_applicable:
        eligible_labels = ", ".join(
            _SITE_TYPE_LABEL.get(t, t) for t in scheme["eligible_site_types"]
        )
        reason = (
            f"This scheme currently applies to {eligible_labels} sites only; "
            f"your site is categorised as {category_label}."
        )
        return [], reason

    assert subsidy_capacity_considered_kwp is not None
    assert subsidy_amount is not None

    capacity_sentence = f"Eligible system capacity: {subsidy_capacity_considered_kwp:g} kW"
    if capacity_kwp > scheme["max_capacity_kwp"]:
        capacity_sentence += (
            f" (capped at the scheme's {scheme['max_capacity_kwp']:g} kW limit; "
            f"your recommended system is {capacity_kwp:.1f} kW)."
        )
    else:
        capacity_sentence += "."

    # Tiered rates: "Rs 30,000 per kW for the first 2 kW, Rs 18,000 per kW
    # for the next 1 kW".
    slices, done = [], 0.0
    for tier in scheme.get("tiers") or [{"up_to_kwp": scheme["max_capacity_kwp"], "inr_per_kwp": scheme["inr_per_kwp"]}]:
        width = float(tier["up_to_kwp"]) - done
        slices.append(f"Rs {float(tier['inr_per_kwp']):,.0f} per kW for the {'first' if done == 0 else 'next'} {width:g} kW")
        done = float(tier["up_to_kwp"])
    rate_sentence = "Applicable subsidy rate: " + ", ".join(slices) + "."

    final_sentence = f"Final eligible subsidy: Rs {subsidy_amount:,.0f}"
    if subsidy_amount >= scheme["max_amount_inr"]:
        final_sentence += f" (the scheme's Rs {scheme['max_amount_inr']:,.0f} maximum)."
    else:
        final_sentence += f" for {subsidy_capacity_considered_kwp:g} kW."

    explanation = [
        capacity_sentence,
        f"Customer category: {category_label} — eligible under this scheme.",
        rate_sentence,
        f"Maximum applicable subsidy under this scheme: Rs {scheme['max_amount_inr']:,.0f}.",
        final_sentence,
    ]
    return explanation, None


def estimate_financials(
    site_type: RoofSiteType,
    capacity_kwp: float | None,
    annual_generation_kwh: float | None,
    params: dict | None = None,
    *,
    roof_type: str | None = None,
    monthly_bill_inr: float | None = None,
) -> dict | None:
    """FIN-01. `params` is accepted for forward compatibility but unused
    today. `roof_type` picks the mounting rate for non-residential sites;
    `monthly_bill_inr` (the customer's typical bill, see
    engine/pricing.py::monthly_bill_inr) sets the savings."""
    del params
    if not capacity_kwp or capacity_kwp <= 0:
        return None

    method_notes: list[str] = []

    # The price list sets the total; the pack's old per-kWp line items
    # only split it into panels / inverter / ... in the same proportions.
    total_project_cost = pricing.system_price_inr(capacity_kwp, site_type, roof_type)
    shares = config_pack.get_installation_cost_inr_per_kwp()
    share_total = sum(shares.values())
    panel_cost = total_project_cost * shares["panel"] / share_total
    inverter_cost = total_project_cost * shares["inverter"] / share_total
    mounting_structure_cost = total_project_cost * shares["mounting_structure"] / share_total
    electrical_material_cost = total_project_cost * shares["electrical_material"] / share_total
    installation_cost = (
        total_project_cost - panel_cost - inverter_cost - mounting_structure_cost - electrical_material_cost
    )
    price_list = config_pack.get_system_pricing()
    method_notes.append(
        f"price from the {price_list['source']}"
        + (" (excluding GST)" if price_list.get("prices_exclude_gst") else "")
        + ("" if pricing.is_residential(site_type) else f", {pricing.mounting_for(roof_type)} mounting")
    )

    scheme = config_pack.get_subsidy_scheme()
    subsidy_amount = pricing.subsidy_inr(capacity_kwp, site_type)
    subsidy_applicable = subsidy_amount is not None
    subsidy_capacity: float | None = None
    if subsidy_applicable:
        subsidy_capacity = min(capacity_kwp, scheme["max_capacity_kwp"])
        method_notes.append(f"subsidy estimated for {site_type} under the configured central scheme")
    else:
        method_notes.append(f"no subsidy scheme configured for {site_type}")

    subsidy_explanation, subsidy_ineligibility_reason = _explain_subsidy(
        site_type,
        capacity_kwp,
        scheme,
        subsidy_applicable=subsidy_applicable,
        subsidy_capacity_considered_kwp=subsidy_capacity,
        subsidy_amount=subsidy_amount,
    )

    customer_contribution = total_project_cost - (subsidy_amount or 0.0)

    tariff = config_pack.get_electricity_tariff_inr_per_kwh()
    annual_savings: float | None = None
    monthly_savings: float | None = None
    payback_period_years: float | None = None
    ten_year_savings: float | None = None
    twenty_year_savings: float | None = None
    lifetime_years = config_pack.get_system_lifetime_years()

    if monthly_bill_inr is not None and monthly_bill_inr > 0:
        # Punarvi calculator: savings are a share (85%) of the monthly bill.
        monthly_savings = pricing.monthly_savings_from_bill(monthly_bill_inr)
        annual_savings = monthly_savings * 12.0
        method_notes.append(
            f"savings at {config_pack.get_savings_share_of_monthly_bill():.0%} of a "
            f"Rs {monthly_bill_inr:,.0f} monthly bill"
        )
    elif annual_generation_kwh is not None and annual_generation_kwh > 0:
        annual_savings = annual_generation_kwh * tariff
        monthly_savings = annual_savings / 12.0
        method_notes.append(f"no bill on file — savings at Rs {tariff:g} per unit generated")
    else:
        method_notes.append("no bill or generation estimate available — savings/payback not computed")

    if annual_savings is not None:
        payback_period_years = (
            customer_contribution / annual_savings if annual_savings > 0 and customer_contribution > 0 else None
        )
        degradation = config_pack.get_panel_degradation_pct_per_year() / 100.0
        ten_year_savings = _projected_savings(annual_savings, degradation, years=10, lifetime_years=lifetime_years)
        twenty_year_savings = _projected_savings(annual_savings, degradation, years=20, lifetime_years=lifetime_years)
        method_notes.append(f"{degradation:.1%}/yr panel degradation in the 10/20-year figures")

    return {
        "panel_cost_inr": panel_cost,
        "inverter_cost_inr": inverter_cost,
        "mounting_structure_cost_inr": mounting_structure_cost,
        "electrical_material_cost_inr": electrical_material_cost,
        "installation_cost_inr": installation_cost,
        "total_project_cost_inr": total_project_cost,
        "subsidy_applicable": subsidy_applicable,
        "subsidy_category": site_type,
        "subsidy_amount_inr": subsidy_amount,
        "subsidy_scheme_name": scheme.get("name"),
        "subsidy_scheme_max_amount_inr": scheme["max_amount_inr"],
        "subsidy_rate_inr_per_kwp": scheme["inr_per_kwp"],
        "subsidy_scheme_max_capacity_kwp": scheme["max_capacity_kwp"],
        "subsidy_capacity_considered_kwp": subsidy_capacity,
        "subsidy_ineligibility_reason": subsidy_ineligibility_reason,
        "subsidy_explanation": subsidy_explanation,
        "customer_contribution_inr": customer_contribution,
        "monthly_savings_inr": monthly_savings,
        "annual_savings_inr": annual_savings,
        "payback_period_years": payback_period_years,
        "ten_year_savings_inr": ten_year_savings,
        "twenty_year_savings_inr": twenty_year_savings,
        "estimated_system_lifetime_years": lifetime_years,
        "method_notes": "; ".join(method_notes),
    }


def _projected_savings(annual_savings_inr: float, degradation: float, *, years: int, lifetime_years: float) -> float:
    """Sum of degraded annual savings across min(years, lifetime_years)
    years — year 1 at full annual_savings_inr, each subsequent year
    reduced by `degradation` compounding (same convention as panel
    output warranties are usually quoted)."""
    horizon = min(years, int(lifetime_years))
    return sum(annual_savings_inr * ((1 - degradation) ** year) for year in range(horizon))
