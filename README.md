# onemore

LLM motion planning and PX4 trajectory tracking for a quadrotor.

The closed loop is:

`language command → planner → PX4 offboard trajectory tracking → vehicle state feedback → success/failure`

This repository is built to stay compatible with the target vehicle:

- Companion computer: NVIDIA Jetson Orin NX, Ubuntu 20.04
- Flight stack: PX4 1.13.3
- Depth camera: Orbbec 338LG or Intel RealSense D435i

The development VM used here is Ubuntu 24.04, so PX4 1.13.3 and Gazebo Classic run in Docker. The Python controller talks MAVLink and can later run on the Orin NX.

## Why MAVSDK

Offboard control uses **MAVSDK-Python**, not MAVROS.

- PX4 1.13.3 SITL already exposes the offboard MAVLink API on UDP 14540.
- MAVSDK runs on Ubuntu 20.04 (Orin NX) and on this Ubuntu 24.04 VM without ROS Noetic.
- ROS Noetic is end-of-life and is not packaged for Ubuntu 24.04. A ROS camera driver can still be added later on the Orin NX; the planner only consumes a `DepthSummary`.

## What is simulated

- PX4 1.13.3 SITL
- Gazebo Classic, headless
- Vehicle model `iris_depth_camera` (PX4's RealSense-style depth camera model). PX4 1.13.3 has no make target or airframe for this model, so `scripts/start_sitl.sh` launches `sitl_run.sh` and reuses the iris airframe.
- World `onemore_obstacles` with two boxes
- A `DepthCamera` interface. In this simulation the backend raycasts those boxes from the vehicle pose. The same interface is reserved for a real D435i or Orbbec 338LG.

The Gazebo depth plugin in PX4 1.13 publishes ROS topics. This loop does not require ROS, so the planner uses the simulated depth backend unless a range-image file is supplied in `ONEMORE_DEPTH_FRAME`.

## LLM planner

The planner calls an OpenAI-compatible Chat Completions API when one of these is set:

- `LLM_API_KEY`
- `OPENAI_API_KEY`
- `XAI_API_KEY`

Optional:

- `LLM_BASE_URL` (default `https://api.openai.com/v1`)
- `LLM_MODEL` (default `gpt-4o-mini`)

If no key is set, a deterministic fallback planner parses simple English missions so the tracking loop can still be verified. **A fallback run is not an LLM run.**

## Run the simulation

Docker must be installed and the daemon running.

```bash
./scripts/setup_host.sh
./scripts/start_sitl.sh
./scripts/run_closed_loop.sh
./scripts/stop_sitl.sh
```

Default mission:

```text
Take off to 3 meters, fly 4 meters north, then 3 meters east, and land.
```

Custom mission:

```bash
./scripts/run_closed_loop.sh --mission "Take off to 2.5 meters, fly 3 meters east, and land."
```

Force the fallback planner:

```bash
./scripts/run_closed_loop.sh --planner fallback
```

Use the LLM planner (requires a key):

```bash
export LLM_API_KEY=...   # do not commit this
./scripts/run_closed_loop.sh --planner llm
```

The last verified run is stored in `artifacts/verification/`. That run used the deterministic fallback planner because no LLM API key was present.

Artifacts from a new run are written to `artifacts/runtime/`:

- `closed_loop.jsonl` telemetry and events
- `plan.json` waypoints
- `depth_summary.json` depth observation
- `flight_track.png` plot
- `result.json` success or failure

Unit tests that do not need SITL:

```bash
PYTHONPATH=src .venv/bin/python -m unittest tests.test_planner -v
```

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `PX4_SITL_IMAGE` | `jonasvautherin/px4-gazebo-headless:1.13.3` | PX4 1.13.3 + Gazebo Classic image |
| `PX4_SIM_VEHICLE` | `iris_depth_camera` | Gazebo vehicle model |
| `PX4_SIM_WORLD` | `onemore_obstacles` | Gazebo world |
| `ONEMORE_MAVLINK` | `udpin://0.0.0.0:14540` | MAVSDK connection |
| `ONEMORE_DEPTH_CAMERA` | `sim` | `sim`, `realsense`, or `orbbec` |

A first-party Ubuntu 20.04 image can be built with:

```bash
docker build -f docker/Dockerfile -t onemore/px4-sitl:1.13.3 .
```

That build compiles PX4 from source and takes a long time. The run scripts default to the public 1.13.3 headless image, which already contains PX4 v1.13.3.

## Moving to Orin NX

1. Install PX4 1.13.3 on the vehicle and keep offboard MAVLink on UDP 14540, or change `ONEMORE_MAVLINK` to the serial/UDP URL of the flight controller.
2. Run the same Python package on Ubuntu 20.04.
3. Replace `SimulatedDepthCamera` with the RealSense or Orbbec backend once the vendor SDK is installed.
4. Keep the LLM planner on the companion computer; PX4 continues to own attitude and rate control.

## Layout

```text
src/onemore/planner.py       LLM planner + deterministic fallback
src/onemore/tracker.py       waypoint interpolation and offboard setpoints
src/onemore/vehicle.py       MAVSDK PX4 interface
src/onemore/depth_camera.py  simulated / future real depth cameras
src/onemore/closed_loop.py   closed-loop runner
scripts/                     SITL start/stop and closed-loop entry points
sim/worlds/                  Gazebo world with obstacles
```
