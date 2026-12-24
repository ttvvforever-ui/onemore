"""Shared data types for planning, tracking, and vehicle state."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional


@dataclass
class Waypoint:
    """Local NED waypoint. Down is negative for altitude above the origin."""

    north_m: float
    east_m: float
    down_m: float
    yaw_deg: float = 0.0
    hold_s: float = 0.0
    label: str = ""

    def as_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class VehicleState:
    connected: bool = False
    armed: bool = False
    in_air: bool = False
    flight_mode: str = ""
    north_m: float = 0.0
    east_m: float = 0.0
    down_m: float = 0.0
    yaw_deg: float = 0.0
    vn_m_s: float = 0.0
    ve_m_s: float = 0.0
    vd_m_s: float = 0.0
    lat_deg: Optional[float] = None
    lon_deg: Optional[float] = None
    abs_alt_m: Optional[float] = None
    battery_pct: Optional[float] = None

    def as_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class DepthSummary:
    """Compact depth-camera observation used by the planner."""

    source: str
    min_range_m: Optional[float]
    mean_range_m: Optional[float]
    valid_fraction: float
    width: int
    height: int
    notes: str = ""

    def as_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class MissionPlan:
    mission_text: str
    planner: str
    waypoints: List[Waypoint]
    land_at_end: bool = True
    notes: str = ""
    raw_response: str = ""

    def as_dict(self) -> Dict[str, Any]:
        return {
            "mission_text": self.mission_text,
            "planner": self.planner,
            "waypoints": [wp.as_dict() for wp in self.waypoints],
            "land_at_end": self.land_at_end,
            "notes": self.notes,
            "raw_response": self.raw_response,
        }


@dataclass
class LoopResult:
    success: bool
    reason: str
    planner: str
    llm_used: bool
    waypoints_reached: int
    waypoints_total: int
    max_tracking_error_m: float
    duration_s: float
    artifacts: Dict[str, str] = field(default_factory=dict)

    def as_dict(self) -> Dict[str, Any]:
        return asdict(self)
