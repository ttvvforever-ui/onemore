"""High-level mission planner: LLM when a key is present, otherwise a deterministic fallback."""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional

from .types import DepthSummary, MissionPlan, VehicleState, Waypoint

SYSTEM_PROMPT = """You are a UAV mission planner for a PX4 multicopter.
Convert the operator's natural-language mission into a short list of local NED waypoints.

Rules:
- Coordinates are metres in the local North-East-Down frame of the takeoff origin.
- Altitude above the origin is negative down. Example: 3 m up is down_m = -3.0.
- Keep every waypoint within 20 m horizontally and between 1.5 m and 8 m altitude.
- Always start with a takeoff waypoint near the origin at the requested altitude.
- Prefer 3 to 6 waypoints. Do not invent a landing waypoint; set land_at_end true if the mission asks to land.
- If a depth summary reports an obstacle closer than 2.5 m ahead, do not plan a forward leg through it.

Return ONLY valid JSON with this shape:
{
  "waypoints": [
    {"north_m": 0.0, "east_m": 0.0, "down_m": -3.0, "yaw_deg": 0.0, "hold_s": 1.0, "label": "takeoff"}
  ],
  "land_at_end": true,
  "notes": "short explanation"
}
"""


class PlannerError(RuntimeError):
    pass


def llm_configured() -> bool:
    return bool(_api_key())


def _api_key() -> str:
    return (
        os.environ.get("LLM_API_KEY")
        or os.environ.get("OPENAI_API_KEY")
        or os.environ.get("XAI_API_KEY")
        or ""
    ).strip()


def _base_url() -> str:
    return (
        os.environ.get("LLM_BASE_URL")
        or os.environ.get("OPENAI_BASE_URL")
        or "https://api.openai.com/v1"
    ).rstrip("/")


def _model() -> str:
    return os.environ.get("LLM_MODEL") or os.environ.get("OPENAI_MODEL") or "gpt-4o-mini"


class MissionPlanner:
    """Turns a language mission into waypoints.

    If an API key is configured, the LLM is the planner. If the call fails or no
    key is present, the deterministic fallback is used so the rest of the loop
    can still be verified.
    """

    def __init__(self, prefer_llm: bool = True, timeout_s: float = 30.0) -> None:
        self.prefer_llm = prefer_llm
        self.timeout_s = timeout_s

    def plan(
        self,
        mission_text: str,
        state: Optional[VehicleState] = None,
        depth: Optional[DepthSummary] = None,
    ) -> MissionPlan:
        if self.prefer_llm and llm_configured():
            try:
                return self._plan_with_llm(mission_text, state, depth)
            except Exception as exc:  # noqa: BLE001 - fallback is intentional
                fallback = self._plan_fallback(mission_text, state, depth)
                fallback.notes = (
                    f"LLM planner failed ({exc}); used deterministic fallback. "
                    + fallback.notes
                )
                return fallback
        return self._plan_fallback(mission_text, state, depth)

    def _plan_with_llm(
        self,
        mission_text: str,
        state: Optional[VehicleState],
        depth: Optional[DepthSummary],
    ) -> MissionPlan:
        payload = {
            "model": _model(),
            "temperature": 0,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": json.dumps(
                        {
                            "mission": mission_text,
                            "vehicle_state": None if state is None else state.as_dict(),
                            "depth": None if depth is None else depth.as_dict(),
                        }
                    ),
                },
            ],
        }
        request = urllib.request.Request(
            f"{_base_url()}/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {_api_key()}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout_s) as response:
                body = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            raise PlannerError(f"LLM HTTP {exc.code}: {detail[:300]}") from exc
        except urllib.error.URLError as exc:
            raise PlannerError(f"LLM request failed: {exc}") from exc

        try:
            content = body["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise PlannerError(f"Unexpected LLM response: {body!r}") from exc

        parsed = _extract_json(content)
        waypoints = [_waypoint_from_dict(item) for item in parsed.get("waypoints", [])]
        if not waypoints:
            raise PlannerError("LLM returned no waypoints")
        _validate_waypoints(waypoints)
        return MissionPlan(
            mission_text=mission_text,
            planner=f"llm:{_model()}",
            waypoints=waypoints,
            land_at_end=bool(parsed.get("land_at_end", True)),
            notes=str(parsed.get("notes", "")),
            raw_response=content,
        )

    def _plan_fallback(
        self,
        mission_text: str,
        state: Optional[VehicleState],
        depth: Optional[DepthSummary],
    ) -> MissionPlan:
        text = mission_text.lower()
        altitude = _first_float(text, r"(?:take\s*off|climb|altitude|up)\D{0,12}(\d+(?:\.\d+)?)", 3.0)
        altitude = min(max(altitude, 1.5), 8.0)
        north = 0.0
        east = 0.0
        yaw = 0.0
        waypoints: List[Waypoint] = [
            Waypoint(0.0, 0.0, -altitude, yaw, 1.0, "takeoff"),
        ]

        legs = _parse_legs(text)
        if not legs:
            # Default verification mission: a short box that stays clear of the
            # simulated obstacle placed 8 m north of the origin.
            legs = [("north", 4.0), ("east", 3.0)]

        blocked = (
            depth is not None
            and depth.min_range_m is not None
            and depth.min_range_m < 2.5
        )
        for direction, distance in legs:
            if blocked and direction in {"north", "forward", "ahead"}:
                waypoints.append(
                    Waypoint(north, east + 2.0, -altitude, 90.0, 0.5, "avoid_obstacle")
                )
                east += 2.0
                blocked = False
            if direction in {"north", "forward", "ahead"}:
                north += distance
                yaw = 0.0
            elif direction in {"south", "back", "backward"}:
                north -= distance
                yaw = 180.0
            elif direction in {"east", "right"}:
                east += distance
                yaw = 90.0
            elif direction in {"west", "left"}:
                east -= distance
                yaw = 270.0
            north = min(max(north, -20.0), 20.0)
            east = min(max(east, -20.0), 20.0)
            waypoints.append(
                Waypoint(north, east, -altitude, yaw, 1.0, f"{direction}_{distance:g}m")
            )

        if "return" in text or "home" in text or "origin" in text:
            waypoints.append(Waypoint(0.0, 0.0, -altitude, 0.0, 1.0, "return_home"))

        land = "land" in text or "touch down" in text or True
        notes = (
            "Deterministic fallback planner. Set LLM_API_KEY or OPENAI_API_KEY "
            "to run the language-model planner."
        )
        if state is not None:
            notes += f" Start pose NED=({state.north_m:.2f},{state.east_m:.2f},{state.down_m:.2f})."
        return MissionPlan(
            mission_text=mission_text,
            planner="deterministic_fallback",
            waypoints=waypoints,
            land_at_end=land,
            notes=notes,
        )


def _extract_json(text: str) -> Dict[str, Any]:
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?", "", text).strip()
        text = re.sub(r"```$", "", text).strip()
    try:
        data = json.loads(text)
        if isinstance(data, dict):
            return data
    except json.JSONDecodeError:
        pass
    match = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if not match:
        raise PlannerError("LLM response did not contain JSON")
    data = json.loads(match.group(0))
    if not isinstance(data, dict):
        raise PlannerError("LLM JSON was not an object")
    return data


def _waypoint_from_dict(item: Dict[str, Any]) -> Waypoint:
    return Waypoint(
        north_m=float(item["north_m"]),
        east_m=float(item["east_m"]),
        down_m=float(item["down_m"]),
        yaw_deg=float(item.get("yaw_deg", 0.0)),
        hold_s=float(item.get("hold_s", 0.0)),
        label=str(item.get("label", "")),
    )


def _validate_waypoints(waypoints: List[Waypoint]) -> None:
    for wp in waypoints:
        if abs(wp.north_m) > 25 or abs(wp.east_m) > 25:
            raise PlannerError(f"Waypoint out of horizontal bounds: {wp}")
        if wp.down_m > -1.0 or wp.down_m < -10.0:
            raise PlannerError(f"Waypoint altitude out of bounds: {wp}")


def _first_float(text: str, pattern: str, default: float) -> float:
    match = re.search(pattern, text)
    if not match:
        return default
    return float(match.group(1))


_DIR = r"north|south|east|west|forward|ahead|back(?:ward)?|left|right"


def _parse_legs(text: str) -> List[tuple]:
    legs: List[tuple] = []
    # Prefer "4 meters north" so a later clause cannot steal the distance.
    number_then_dir = re.compile(
        rf"(\d+(?:\.\d+)?)\s*(?:m|metres|meters)\s+({_DIR})"
    )
    for match in number_then_dir.finditer(text):
        legs.append((match.group(2), float(match.group(1))))
    if legs:
        return legs
    dir_then_number = re.compile(
        rf"({_DIR})\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*(?:m|metres|meters)?"
    )
    for match in dir_then_number.finditer(text):
        legs.append((match.group(1), float(match.group(2))))
    return legs
