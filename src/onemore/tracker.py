"""Trajectory tracker: interpolate waypoints and stream PX4 offboard setpoints."""

from __future__ import annotations

import asyncio
import math
import time
from typing import Callable, List, Optional

from .types import VehicleState, Waypoint
from .vehicle import Px4Vehicle, VehicleError


def ned_distance(state: VehicleState, waypoint: Waypoint) -> float:
    return math.sqrt(
        (state.north_m - waypoint.north_m) ** 2
        + (state.east_m - waypoint.east_m) ** 2
        + (state.down_m - waypoint.down_m) ** 2
    )


class TrajectoryTracker:
    """Follows a waypoint list in PX4 offboard mode and reports tracking error."""

    def __init__(
        self,
        vehicle: Px4Vehicle,
        acceptance_radius_m: float = 0.6,
        cruise_speed_m_s: float = 1.5,
        setpoint_hz: float = 10.0,
        waypoint_timeout_s: float = 35.0,
        on_sample: Optional[Callable[[dict], None]] = None,
    ) -> None:
        self.vehicle = vehicle
        self.acceptance_radius_m = acceptance_radius_m
        self.cruise_speed_m_s = cruise_speed_m_s
        self.setpoint_dt = 1.0 / setpoint_hz
        self.waypoint_timeout_s = waypoint_timeout_s
        self.on_sample = on_sample
        self.max_error_m = 0.0
        self.reached = 0

    async def follow(self, waypoints: List[Waypoint]) -> None:
        if not waypoints:
            raise VehicleError("No waypoints to track")
        first = waypoints[0]
        await self.vehicle.arm()
        await self.vehicle.start_offboard(
            Waypoint(
                self.vehicle.state.north_m,
                self.vehicle.state.east_m,
                self.vehicle.state.down_m,
                self.vehicle.state.yaw_deg,
                label="pre_offboard",
            )
        )
        # Climb first so later XY tracking happens in the air.
        await self._goto(first)
        for waypoint in waypoints[1:]:
            await self._goto(waypoint)

    async def _goto(self, waypoint: Waypoint) -> None:
        start = time.monotonic()
        last = Waypoint(
            self.vehicle.state.north_m,
            self.vehicle.state.east_m,
            self.vehicle.state.down_m,
            self.vehicle.state.yaw_deg,
        )
        while True:
            elapsed = time.monotonic() - start
            if elapsed > self.waypoint_timeout_s:
                raise VehicleError(
                    f"Timeout reaching waypoint {waypoint.label or waypoint.as_dict()} "
                    f"error={ned_distance(self.vehicle.state, waypoint):.2f} m"
                )
            carrot = _carrot(last, waypoint, elapsed, self.cruise_speed_m_s)
            await self.vehicle.set_position(carrot)
            error = ned_distance(self.vehicle.state, waypoint)
            self.max_error_m = max(self.max_error_m, error)
            if self.on_sample is not None:
                self.on_sample(
                    {
                        "t": time.time(),
                        "target": waypoint.as_dict(),
                        "setpoint": carrot.as_dict(),
                        "state": self.vehicle.state.as_dict(),
                        "error_m": error,
                    }
                )
            if error <= self.acceptance_radius_m:
                hold_until = time.monotonic() + max(waypoint.hold_s, 0.4)
                while time.monotonic() < hold_until:
                    await self.vehicle.set_position(waypoint)
                    if self.on_sample is not None:
                        self.on_sample(
                            {
                                "t": time.time(),
                                "target": waypoint.as_dict(),
                                "setpoint": waypoint.as_dict(),
                                "state": self.vehicle.state.as_dict(),
                                "error_m": ned_distance(self.vehicle.state, waypoint),
                            }
                        )
                    await asyncio.sleep(self.setpoint_dt)
                self.reached += 1
                return
            await asyncio.sleep(self.setpoint_dt)


def _carrot(
    start: Waypoint, goal: Waypoint, elapsed_s: float, speed_m_s: float
) -> Waypoint:
    dn = goal.north_m - start.north_m
    de = goal.east_m - start.east_m
    dd = goal.down_m - start.down_m
    dist = math.sqrt(dn * dn + de * de + dd * dd)
    if dist < 1e-3:
        return goal
    travel = min(dist, max(speed_m_s, 0.2) * elapsed_s)
    ratio = travel / dist
    return Waypoint(
        north_m=start.north_m + dn * ratio,
        east_m=start.east_m + de * ratio,
        down_m=start.down_m + dd * ratio,
        yaw_deg=goal.yaw_deg,
        label=goal.label,
    )
