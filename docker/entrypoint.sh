#!/usr/bin/env bash
set -euo pipefail
VEHICLE="${PX4_SIM_VEHICLE:-iris_depth_camera}"
WORLD="${PX4_SIM_WORLD:-empty}"
cd "${FIRMWARE_DIR:-/root/PX4-Autopilot}"
# PX4 1.13 uses the gazebo_<vehicle>__<world> target.
exec make px4_sitl "gazebo_${VEHICLE}__${WORLD}"
