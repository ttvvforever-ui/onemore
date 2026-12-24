"""Depth-camera interface with a simulated backend.

The same `DepthCamera` API is used for:
- Gazebo depth frames, when a frame file or ROS topic is available
- A geometric stand-in that raycasts the known simulation obstacles
- Later, a real Orbbec 338LG or Intel RealSense D435i driver

Swap the backend; keep the planner and tracker unchanged.
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

from .types import DepthSummary, VehicleState

# Obstacles in the default simulation world, local NED metres.
# Each box is (north, east, down_center, size_n, size_e, size_d).
DEFAULT_OBSTACLES: Tuple[Tuple[float, float, float, float, float, float], ...] = (
    (8.0, 0.0, -1.5, 1.2, 1.2, 3.0),
    (4.0, 6.0, -1.0, 1.0, 1.0, 2.0),
)


@dataclass
class DepthFrame:
    width: int
    height: int
    ranges_m: List[float]
    source: str

    def summary(self) -> DepthSummary:
        valid = [r for r in self.ranges_m if math.isfinite(r) and r > 0.05]
        if not valid:
            return DepthSummary(
                source=self.source,
                min_range_m=None,
                mean_range_m=None,
                valid_fraction=0.0,
                width=self.width,
                height=self.height,
                notes="no valid depth samples",
            )
        return DepthSummary(
            source=self.source,
            min_range_m=min(valid),
            mean_range_m=sum(valid) / len(valid),
            valid_fraction=len(valid) / max(len(self.ranges_m), 1),
            width=self.width,
            height=self.height,
        )


class DepthCamera:
    """Abstract depth camera. Real hardware backends should implement capture()."""

    source_name = "abstract"

    def capture(self, state: VehicleState) -> DepthFrame:
        raise NotImplementedError

    def observe(self, state: VehicleState) -> DepthSummary:
        return self.capture(state).summary()


class SimulatedDepthCamera(DepthCamera):
    """Forward-looking depth camera for SITL.

    If `ONEMORE_DEPTH_FRAME` points at a whitespace-separated range image, that
    file is used. Otherwise ranges are raycast against the known world boxes
    from the current vehicle pose. This keeps the closed loop running on a
    headless VM even when the Gazebo ROS depth plugin is not loaded.
    """

    source_name = "simulated_depth"

    def __init__(
        self,
        width: int = 84,
        height: int = 48,
        hfov_deg: float = 86.0,
        max_range_m: float = 12.0,
        obstacles: Sequence[Tuple[float, float, float, float, float, float]] = DEFAULT_OBSTACLES,
        frame_path: Optional[str] = None,
    ) -> None:
        self.width = width
        self.height = height
        self.hfov_deg = hfov_deg
        self.max_range_m = max_range_m
        self.obstacles = list(obstacles)
        self.frame_path = frame_path or os.environ.get("ONEMORE_DEPTH_FRAME")

    def capture(self, state: VehicleState) -> DepthFrame:
        if self.frame_path and Path(self.frame_path).is_file():
            frame = _load_range_file(self.frame_path)
            if frame is not None:
                return frame
        return self._raycast(state)

    def _raycast(self, state: VehicleState) -> DepthFrame:
        ranges: List[float] = []
        yaw = math.radians(state.yaw_deg)
        # Camera sits slightly forward of the body origin.
        cam_n = state.north_m + 0.1 * math.cos(yaw)
        cam_e = state.east_m + 0.1 * math.sin(yaw)
        cam_d = state.down_m
        vfov = self.hfov_deg * self.height / self.width
        for v in range(self.height):
            pitch = math.radians((0.5 - (v + 0.5) / self.height) * vfov)
            for u in range(self.width):
                yaw_off = math.radians(((u + 0.5) / self.width - 0.5) * self.hfov_deg)
                ray_yaw = yaw + yaw_off
                # Body-forward ray in NED.
                dir_n = math.cos(pitch) * math.cos(ray_yaw)
                dir_e = math.cos(pitch) * math.sin(ray_yaw)
                dir_d = -math.sin(pitch)
                ranges.append(
                    _ray_range(
                        cam_n,
                        cam_e,
                        cam_d,
                        dir_n,
                        dir_e,
                        dir_d,
                        self.obstacles,
                        self.max_range_m,
                    )
                )
        return DepthFrame(self.width, self.height, ranges, self.source_name)


class RealSenseDepthCamera(DepthCamera):
    """Placeholder for Intel RealSense D435i. Requires pyrealsense2 on the vehicle."""

    source_name = "realsense_d435i"

    def capture(self, state: VehicleState) -> DepthFrame:
        raise RuntimeError(
            "RealSense D435i backend is not wired in this simulation build. "
            "Install pyrealsense2 on the Orin NX and implement capture()."
        )


class OrbbecDepthCamera(DepthCamera):
    """Placeholder for Orbbec 338LG. Requires the Orbbec SDK / ROS driver on the vehicle."""

    source_name = "orbbec_338lg"

    def capture(self, state: VehicleState) -> DepthFrame:
        raise RuntimeError(
            "Orbbec 338LG backend is not wired in this simulation build. "
            "Install the Orbbec SDK or ROS driver on the Orin NX and implement capture()."
        )


def make_depth_camera(kind: Optional[str] = None) -> DepthCamera:
    name = (kind or os.environ.get("ONEMORE_DEPTH_CAMERA") or "sim").lower()
    if name in {"sim", "simulated", "gazebo"}:
        return SimulatedDepthCamera()
    if name in {"realsense", "d435i", "d435"}:
        return RealSenseDepthCamera()
    if name in {"orbbec", "338lg", "orbbec_338lg"}:
        return OrbbecDepthCamera()
    raise ValueError(f"Unknown depth camera backend: {name}")


def _load_range_file(path: str) -> Optional[DepthFrame]:
    try:
        rows = []
        with open(path, "r", encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                rows.append([float(tok) for tok in line.split()])
        if not rows:
            return None
        height = len(rows)
        width = len(rows[0])
        ranges = [value for row in rows for value in row]
        return DepthFrame(width, height, ranges, "gazebo_depth_file")
    except (OSError, ValueError):
        return None


def _ray_range(
    origin_n: float,
    origin_e: float,
    origin_d: float,
    dir_n: float,
    dir_e: float,
    dir_d: float,
    obstacles: Sequence[Tuple[float, float, float, float, float, float]],
    max_range: float,
) -> float:
    nearest = max_range
    # Ground plane at down=0.
    if dir_d > 1e-6:
        t = (0.0 - origin_d) / dir_d
        if 0.05 < t < nearest:
            nearest = t
    for north, east, down, size_n, size_e, size_d in obstacles:
        hit = _ray_aabb(
            origin_n,
            origin_e,
            origin_d,
            dir_n,
            dir_e,
            dir_d,
            north - size_n / 2.0,
            north + size_n / 2.0,
            east - size_e / 2.0,
            east + size_e / 2.0,
            down - size_d / 2.0,
            down + size_d / 2.0,
        )
        if hit is not None and 0.05 < hit < nearest:
            nearest = hit
    return nearest


def _ray_aabb(
    ox: float,
    oy: float,
    oz: float,
    dx: float,
    dy: float,
    dz: float,
    min_x: float,
    max_x: float,
    min_y: float,
    max_y: float,
    min_z: float,
    max_z: float,
) -> Optional[float]:
    tmin = 0.0
    tmax = 1e9
    for origin, direction, lo, hi in (
        (ox, dx, min_x, max_x),
        (oy, dy, min_y, max_y),
        (oz, dz, min_z, max_z),
    ):
        if abs(direction) < 1e-9:
            if origin < lo or origin > hi:
                return None
            continue
        t1 = (lo - origin) / direction
        t2 = (hi - origin) / direction
        if t1 > t2:
            t1, t2 = t2, t1
        tmin = max(tmin, t1)
        tmax = min(tmax, t2)
        if tmin > tmax:
            return None
    return tmin if tmin > 0.0 else tmax
