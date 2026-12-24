"""Save a compact flight plot from closed-loop telemetry."""

from __future__ import annotations

from pathlib import Path
from typing import Iterable, List, Mapping, Sequence

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402


def save_flight_plot(
    samples: Sequence[Mapping],
    waypoints: Iterable[Mapping],
    output_path: Path,
    title: str,
) -> None:
    times: List[float] = []
    north: List[float] = []
    east: List[float] = []
    alt: List[float] = []
    tgt_n: List[float] = []
    tgt_e: List[float] = []
    tgt_alt: List[float] = []
    if samples:
        t0 = float(samples[0]["t"])
        for sample in samples:
            times.append(float(sample["t"]) - t0)
            state = sample["state"]
            target = sample["target"]
            north.append(float(state["north_m"]))
            east.append(float(state["east_m"]))
            alt.append(-float(state["down_m"]))
            tgt_n.append(float(target["north_m"]))
            tgt_e.append(float(target["east_m"]))
            tgt_alt.append(-float(target["down_m"]))

    fig, axes = plt.subplots(1, 2, figsize=(11, 4.5))
    ax = axes[0]
    if north:
        ax.plot(east, north, label="vehicle", linewidth=2)
        ax.plot(tgt_e, tgt_n, "--", label="active waypoint", alpha=0.7)
    wp_e = [float(wp["east_m"]) for wp in waypoints]
    wp_n = [float(wp["north_m"]) for wp in waypoints]
    if wp_n:
        ax.scatter(wp_e, wp_n, c="tab:red", zorder=3, label="planned waypoints")
        for i, (n, e) in enumerate(zip(wp_n, wp_e)):
            ax.annotate(str(i), (e, n), textcoords="offset points", xytext=(4, 4))
    ax.set_xlabel("East (m)")
    ax.set_ylabel("North (m)")
    ax.set_title("Horizontal track")
    ax.axis("equal")
    ax.grid(True, alpha=0.3)
    ax.legend(loc="best")

    ax = axes[1]
    if times:
        ax.plot(times, alt, label="vehicle altitude")
        ax.plot(times, tgt_alt, "--", label="waypoint altitude")
    ax.set_xlabel("Time (s)")
    ax.set_ylabel("Altitude (m)")
    ax.set_title("Altitude")
    ax.grid(True, alpha=0.3)
    ax.legend(loc="best")

    fig.suptitle(title)
    fig.tight_layout()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(output_path, dpi=120)
    plt.close(fig)
