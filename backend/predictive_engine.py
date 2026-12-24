"""
Simulator only: indirect boiler efficiency (IS 8753 method) and water concentration figures.
"""

from typing import Dict, Any, List, Optional
import math


class PredictiveEngine:
    """Efficiency and water chemistry for the simulated boiler."""

    BASELINE_EFFICIENCY_PCT = 86.50
    CLEAN_DELTA_T_C = 32.0

    FEEDWATER_TDS_PPM = 350.0  # Standard industrial RO/softener feedwater TDS

    def compute_is8753_efficiency(
        self,
        stack_temp_c: float,
        ambient_temp_c: float = 30.0,
        co2_pct: float = 12.5,
        o2_pct: float = 4.2,
    ) -> Dict[str, float]:
        """
        Computes indirect boiler efficiency per Indian Standard IS 8753.
        Dry Flue Gas Loss:
            L_dry% = (0.58 * (T_stack - T_ambient)) / CO2%
        Total Losses:
            L_moisture% ≈ 4.2% (standard hydrogen combustion & humidity loss)
            L_radiation% ≈ 1.5% (surface radiation & convection)
        Efficiency:
            η_boiler% = 100 - (L_dry% + L_moisture% + L_radiation%)
        """
        co2_clamped = max(1.0, min(co2_pct, 20.0))
        delta_t_flue = max(0.0, stack_temp_c - ambient_temp_c)

        # Siegert's dry flue gas loss formula
        loss_dry_flue = (0.58 * delta_t_flue) / co2_clamped
        loss_moisture = 4.20
        loss_radiation = 1.50
        total_losses = loss_dry_flue + loss_moisture + loss_radiation

        efficiency = max(40.0, min(100.0 - total_losses, 95.0))

        return {
            "loss_dry_flue_pct": round(loss_dry_flue, 2),
            "loss_moisture_pct": round(loss_moisture, 2),
            "loss_radiation_pct": round(loss_radiation, 2),
            "total_losses_pct": round(total_losses, 2),
            "efficiency_pct": round(efficiency, 2),
        }

    def compute_water_chemistry(self, boiler_tds_ppm: float, ph_level: float) -> Dict[str, Any]:
        """
        Computes Cycles of Concentration (CoC) and chemical integrity.
        """
        coc = round(boiler_tds_ppm / max(1.0, self.FEEDWATER_TDS_PPM), 2)
        ph_status = "OPTIMAL"
        if ph_level < 8.5:
            ph_status = "ACIDIC_CORROSION_RISK"
        elif ph_level > 11.5:
            ph_status = "CAUSTIC_EMBRITTLEMENT_RISK"

        tds_status = "OPTIMAL"
        if boiler_tds_ppm > 3500.0:
            tds_status = "BLOWDOWN_REQUIRED_HIGH_CARRYOVER"

        return {
            "cycles_of_concentration": coc,
            "feedwater_tds_ppm": self.FEEDWATER_TDS_PPM,
            "boiler_tds_ppm": boiler_tds_ppm,
            "ph_level": ph_level,
            "ph_status": ph_status,
            "tds_status": tds_status,
        }

    def evaluate_full_diagnostics(
        self,
        stack_temp_c: float,
        t_sat_c: float,
        ambient_temp_c: float,
        co2_pct: float,
        o2_pct: float,
        boiler_tds_ppm: float,
        ph_level: float,
        tick: int = 0
    ) -> Dict[str, Any]:
        """Figures for the current simulated state."""
        eff = self.compute_is8753_efficiency(stack_temp_c, ambient_temp_c, co2_pct, o2_pct)
        chem = self.compute_water_chemistry(boiler_tds_ppm, ph_level)

        return {
            "efficiency": eff,
            "chemistry": chem,
        }

