#!/usr/bin/env bash
# Start PX4 1.13.3 SITL + Gazebo Classic headless.
# PX4 1.13.3 has no make target for iris_depth_camera, so this script launches
# sitl_run.sh directly and reuses the iris airframe for that model.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${PX4_SITL_IMAGE:-jonasvautherin/px4-gazebo-headless:1.13.3}"
NAME="${PX4_SITL_CONTAINER:-onemore-px4-sitl}"
VEHICLE="${PX4_SIM_VEHICLE:-iris_depth_camera}"
WORLD="${PX4_SIM_WORLD:-onemore_obstacles}"
API_IP="${PX4_API_IP:-127.0.0.1}"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is not installed" >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "Docker daemon is not running. Start it, then retry." >&2
  exit 1
fi

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "Pulling $IMAGE"
  docker pull "$IMAGE"
fi

if docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then
  docker rm -f "$NAME" >/dev/null
fi

WORLD_SRC="$ROOT/sim/worlds/${WORLD}.world"
MOUNT_ARGS=()
if [[ -f "$WORLD_SRC" ]]; then
  MOUNT_ARGS+=(-v "$WORLD_SRC:/root/Firmware/Tools/sitl_gazebo/worlds/${WORLD}.world:ro")
fi

echo "Starting $NAME ($IMAGE) vehicle=$VEHICLE world=$WORLD"
docker run -d --name "$NAME" --network host \
  "${MOUNT_ARGS[@]}" \
  -e HEADLESS=1 \
  -e NO_PXH=1 \
  -e DISPLAY=:99 \
  --entrypoint /bin/bash \
  "$IMAGE" -lc "
    set -e
    Xvfb :99 -screen 0 1600x1200x24+32 >/tmp/xvfb.log 2>&1 &
    source /root/edit_rcS.bash ${API_IP}
    cd /root/Firmware
    AIRFRAME_DIR=build/px4_sitl_default/etc/init.d-posix/airframes
    if [[ '${VEHICLE}' == iris_depth_camera* ]]; then
      cp \"\$AIRFRAME_DIR/10016_iris\" \"\$AIRFRAME_DIR/10016_${VEHICLE}\"
    fi
    exec ./Tools/sitl_run.sh \
      /root/Firmware/build/px4_sitl_default/bin/px4 \
      none \
      gazebo \
      ${VEHICLE} \
      ${WORLD} \
      /root/Firmware \
      /root/Firmware/build/px4_sitl_default
  " >/dev/null

echo "Waiting for PX4 SITL to boot..."
for i in $(seq 1 90); do
  if docker logs "$NAME" 2>&1 | grep -Eq "Ready for takeoff|INFO  \\[commander\\] Takeoff|INFO  \\[logger\\]|Startup script returned successfully|INFO  \\[mavlink\\]"; then
    # Give the estimator a few seconds after boot.
    sleep 8
    if docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
      echo "PX4 SITL is up. MAVLink offboard should be on UDP 14540."
      docker logs "$NAME" 2>&1 | tail -25
      exit 0
    fi
  fi
  if ! docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
    echo "SITL container exited early:" >&2
    docker logs "$NAME" >&2 || true
    exit 1
  fi
  sleep 2
done

echo "Timed out waiting for PX4. Recent logs:" >&2
docker logs "$NAME" 2>&1 | tail -80 >&2
exit 1
