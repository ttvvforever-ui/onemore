"""Closed loop: language command → plan → offboard tracking → vehicle feedback."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import List

from .depth_camera import make_depth_camera
from .planner import MissionPlanner, llm_configured
from .plotting import save_flight_plot
from .tracker import TrajectoryTracker
from .types import LoopResult
from .vehicle import Px4Vehicle, VehicleError

DEFAULT_MISSION = (
    "Take off to 3 meters, fly 4 meters north, then 3 meters east, and land."
)


def parse_args(argv: List[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mission", default=os.environ.get("ONEMORE_MISSION", DEFAULT_MISSION))
    parser.add_argument(
        "--connect",
        default=os.environ.get("ONEMORE_MAVLINK", "udpin://0.0.0.0:14540"),
    )
    parser.add_argument(
        "--artifacts",
        default=os.environ.get("ONEMORE_ARTIFACTS", "artifacts/runtime"),
    )
    parser.add_argument(
        "--planner",
        choices=("auto", "llm", "fallback"),
        default=os.environ.get("ONEMORE_PLANNER", "auto"),
        help="auto uses the LLM when a key is present, otherwise the fallback.",
    )
    parser.add_argument("--depth-camera", default=os.environ.get("ONEMORE_DEPTH_CAMERA", "sim"))
    return parser.parse_args(argv)


async def run_closed_loop(args: argparse.Namespace) -> LoopResult:
    artifacts = Path(args.artifacts)
    artifacts.mkdir(parents=True, exist_ok=True)
    log_path = artifacts / "closed_loop.jsonl"
    plan_path = artifacts / "plan.json"
    result_path = artifacts / "result.json"
    plot_path = artifacts / "flight_track.png"
    depth_path = artifacts / "depth_summary.json"

    prefer_llm = args.planner != "fallback"
    if args.planner == "llm" and not llm_configured():
        raise SystemExit(
            "LLM planner requested but no LLM_API_KEY / OPENAI_API_KEY / XAI_API_KEY is set."
        )

    vehicle = Px4Vehicle(system_address=args.connect)
    camera = make_depth_camera(args.depth_camera)
    planner = MissionPlanner(prefer_llm=prefer_llm)
    samples: List[dict] = []
    started = time.monotonic()

    def log(event: dict) -> None:
        event = {"ts": datetime.now(timezone.utc).isoformat(), **event}
        with log_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(event) + "\n")

    log_path.write_text("", encoding="utf-8")
    log({"event": "start", "mission": args.mission, "connect": args.connect})

    try:
        await vehicle.connect()
        log({"event": "connected", "state": vehicle.state.as_dict()})

        depth = camera.observe(vehicle.state)
        depth_path.write_text(json.dumps(depth.as_dict(), indent=2), encoding="utf-8")
        log({"event": "depth", "depth": depth.as_dict()})

        plan = planner.plan(args.mission, vehicle.state, depth)
        plan_path.write_text(json.dumps(plan.as_dict(), indent=2), encoding="utf-8")
        log({"event": "plan", "plan": plan.as_dict()})

        def on_sample(sample: dict) -> None:
            samples.append(sample)
            if len(samples) % 10 == 0:
                log({"event": "track", **sample})

        tracker = TrajectoryTracker(vehicle, on_sample=on_sample)
        await tracker.follow(plan.waypoints)
        log(
            {
                "event": "waypoints_complete",
                "reached": tracker.reached,
                "state": vehicle.state.as_dict(),
            }
        )

        if plan.land_at_end:
            await vehicle.land()
            log({"event": "landed", "state": vehicle.state.as_dict()})

        # Feedback check: vehicle must have visited the planned waypoints and
        # finished near the ground if landing was requested.
        success = tracker.reached == len(plan.waypoints)
        reason = "all waypoints reached"
        if plan.land_at_end and vehicle.state.in_air:
            success = False
            reason = "landing did not complete"
        if success and plan.land_at_end and abs(vehicle.state.down_m) > 0.8:
            success = False
            reason = f"landed too far from ground: down={vehicle.state.down_m:.2f}"

        save_flight_plot(
            samples,
            [wp.as_dict() for wp in plan.waypoints],
            plot_path,
            title=f"Closed loop ({plan.planner})",
        )
        result = LoopResult(
            success=success,
            reason=reason,
            planner=plan.planner,
            llm_used=plan.planner.startswith("llm:"),
            waypoints_reached=tracker.reached,
            waypoints_total=len(plan.waypoints),
            max_tracking_error_m=tracker.max_error_m,
            duration_s=time.monotonic() - started,
            artifacts={
                "log": str(log_path),
                "plan": str(plan_path),
                "plot": str(plot_path),
                "depth": str(depth_path),
            },
        )
    except (VehicleError, Exception) as exc:
        log({"event": "error", "error": str(exc), "state": vehicle.state.as_dict()})
        try:
            await vehicle.land()
        except Exception:
            await vehicle.disarm()
        result = LoopResult(
            success=False,
            reason=str(exc),
            planner=getattr(locals().get("plan", None), "planner", "unknown"),
            llm_used=str(getattr(locals().get("plan", None), "planner", "")).startswith("llm:"),
            waypoints_reached=getattr(locals().get("tracker", None), "reached", 0),
            waypoints_total=len(getattr(locals().get("plan", None), "waypoints", []) or []),
            max_tracking_error_m=getattr(locals().get("tracker", None), "max_error_m", 0.0),
            duration_s=time.monotonic() - started,
            artifacts={"log": str(log_path)},
        )
        if samples:
            save_flight_plot(samples, [], plot_path, title="Closed loop (failed)")
            result.artifacts["plot"] = str(plot_path)
    finally:
        await vehicle.close()

    result_path.write_text(json.dumps(result.as_dict(), indent=2), encoding="utf-8")
    log({"event": "result", "result": result.as_dict()})
    return result


def main(argv: List[str] | None = None) -> int:
    args = parse_args(argv)
    result = asyncio.run(run_closed_loop(args))
    print(json.dumps(result.as_dict(), indent=2))
    if not result.llm_used:
        print(
            "NOTE: LLM planner did not run. Provide LLM_API_KEY or OPENAI_API_KEY "
            "to exercise the language-model planner.",
            file=sys.stderr,
        )
    return 0 if result.success else 1


if __name__ == "__main__":
    raise SystemExit(main())
