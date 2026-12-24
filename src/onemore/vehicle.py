"""MAVSDK vehicle interface for PX4 1.13.3 offboard control."""

from __future__ import annotations

import asyncio
from typing import Optional

from mavsdk import System
from mavsdk.offboard import OffboardError, PositionNedYaw, VelocityNedYaw

from .types import VehicleState, Waypoint


class VehicleError(RuntimeError):
    pass


class Px4Vehicle:
    """Connects to PX4 over MAVLink UDP and streams offboard setpoints."""

    def __init__(self, system_address: str = "udpin://0.0.0.0:14540") -> None:
        self.system_address = system_address
        self.drone = System()
        self.state = VehicleState()
        self._telemetry_task: Optional[asyncio.Task] = None
        self._setpoint_task: Optional[asyncio.Task] = None
        self._offboard_started = False
        self._hold_setpoint = Waypoint(0.0, 0.0, 0.0, 0.0)

    async def connect(self, timeout_s: float = 30.0) -> None:
        await self.drone.connect(system_address=self.system_address)
        try:
            await asyncio.wait_for(self._wait_connected(), timeout=timeout_s)
            await asyncio.wait_for(self._wait_health(), timeout=timeout_s)
        except asyncio.TimeoutError as exc:
            raise VehicleError(
                f"Timed out connecting to PX4 at {self.system_address}"
            ) from exc
        self._telemetry_task = asyncio.create_task(self._telemetry_loop())
        # Give the telemetry loop a moment to populate the first sample.
        await asyncio.sleep(0.5)
        await self._configure_sitl_offboard()

    async def close(self) -> None:
        await self._stop_setpoint_stream()
        if self._telemetry_task is not None:
            self._telemetry_task.cancel()
            try:
                await asyncio.wait_for(self._telemetry_task, timeout=2.0)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass
            self._telemetry_task = None

    async def arm(self) -> None:
        await self.drone.action.arm()
        self.state.armed = True

    async def disarm(self) -> None:
        try:
            await self.drone.action.disarm()
        except Exception:
            pass
        self.state.armed = False

    async def start_offboard(self, hold: Optional[Waypoint] = None) -> None:
        setpoint = hold or Waypoint(
            self.state.north_m, self.state.east_m, self.state.down_m, self.state.yaw_deg
        )
        self._hold_setpoint = setpoint
        # PX4 requires a stream of setpoints before OFFBOARD can be entered.
        for _ in range(20):
            await self.set_position(setpoint)
            await asyncio.sleep(0.05)
        try:
            await self.drone.offboard.start()
        except OffboardError as exc:
            raise VehicleError(f"Failed to start offboard: {exc}") from exc
        self._offboard_started = True
        self._setpoint_task = asyncio.create_task(self._setpoint_stream())
        deadline = asyncio.get_event_loop().time() + 3.0
        while asyncio.get_event_loop().time() < deadline:
            if "OFFBOARD" in self.state.flight_mode.upper():
                return
            await asyncio.sleep(0.1)
        raise VehicleError(
            f"Offboard start returned but flight mode is {self.state.flight_mode}"
        )

    async def stop_offboard(self) -> None:
        was_started = self._offboard_started
        await self._stop_setpoint_stream()
        if not was_started:
            return
        try:
            await self.drone.offboard.stop()
        except OffboardError:
            pass

    async def set_position(self, waypoint: Waypoint) -> None:
        self._hold_setpoint = waypoint
        await self.drone.offboard.set_position_ned(
            PositionNedYaw(
                waypoint.north_m, waypoint.east_m, waypoint.down_m, waypoint.yaw_deg
            )
        )

    async def set_velocity(self, vn: float, ve: float, vd: float, yaw_deg: float) -> None:
        await self.drone.offboard.set_velocity_ned(VelocityNedYaw(vn, ve, vd, yaw_deg))

    async def land(self, timeout_s: float = 40.0) -> None:
        await self.stop_offboard()
        if not self.state.in_air and abs(self.state.down_m) < 0.6:
            if self.state.armed:
                await self.disarm()
            return
        await self.drone.action.land()
        deadline = asyncio.get_event_loop().time() + timeout_s
        while asyncio.get_event_loop().time() < deadline:
            if not self.state.in_air and abs(self.state.down_m) < 0.6:
                return
            await asyncio.sleep(0.2)
        raise VehicleError("Landing timed out")

    async def _configure_sitl_offboard(self) -> None:
        """Allow offboard flight in SITL without an RC transmitter."""
        try:
            # Bit 2 (value 4) exempts offboard from RC-loss failsafe.
            await self.drone.param.set_param_int("COM_RCL_EXCEPT", 4)
            await self.drone.param.set_param_int("NAV_RCL_ACT", 0)
            await self.drone.param.set_param_float("COM_OF_LOSS_T", 5.0)
            await self.drone.param.set_param_int("COM_RC_IN_MODE", 1)
        except Exception:
            # Real vehicles may lock some of these parameters; SITL should accept them.
            pass

    async def _setpoint_stream(self) -> None:
        while self._offboard_started:
            try:
                await self.drone.offboard.set_position_ned(
                    PositionNedYaw(
                        self._hold_setpoint.north_m,
                        self._hold_setpoint.east_m,
                        self._hold_setpoint.down_m,
                        self._hold_setpoint.yaw_deg,
                    )
                )
            except Exception:
                pass
            await asyncio.sleep(0.05)

    async def _stop_setpoint_stream(self) -> None:
        self._offboard_started = False
        if self._setpoint_task is not None:
            self._setpoint_task.cancel()
            try:
                await self._setpoint_task
            except asyncio.CancelledError:
                pass
            self._setpoint_task = None

    async def _wait_connected(self) -> None:
        async for connection in self.drone.core.connection_state():
            if connection.is_connected:
                self.state.connected = True
                return

    async def _wait_health(self) -> None:
        async for health in self.drone.telemetry.health():
            if health.is_global_position_ok and health.is_home_position_ok:
                return

    async def _telemetry_loop(self) -> None:
        await asyncio.gather(
            self._watch_position(),
            self._watch_velocity(),
            self._watch_attitude(),
            self._watch_armed(),
            self._watch_in_air(),
            self._watch_flight_mode(),
            self._watch_battery(),
            self._watch_gps(),
        )

    async def _watch_position(self) -> None:
        async for pos in self.drone.telemetry.position_velocity_ned():
            self.state.north_m = pos.position.north_m
            self.state.east_m = pos.position.east_m
            self.state.down_m = pos.position.down_m
            self.state.vn_m_s = pos.velocity.north_m_s
            self.state.ve_m_s = pos.velocity.east_m_s
            self.state.vd_m_s = pos.velocity.down_m_s

    async def _watch_velocity(self) -> None:
        # Position/velocity NED already fills velocity; keep a second stream
        # alive so a stalled combined topic does not freeze the loop.
        async for _ in self.drone.telemetry.velocity_ned():
            pass

    async def _watch_attitude(self) -> None:
        async for attitude in self.drone.telemetry.attitude_euler():
            self.state.yaw_deg = attitude.yaw_deg

    async def _watch_armed(self) -> None:
        async for armed in self.drone.telemetry.armed():
            self.state.armed = armed

    async def _watch_in_air(self) -> None:
        async for in_air in self.drone.telemetry.in_air():
            self.state.in_air = in_air

    async def _watch_flight_mode(self) -> None:
        async for mode in self.drone.telemetry.flight_mode():
            self.state.flight_mode = str(mode)

    async def _watch_battery(self) -> None:
        async for battery in self.drone.telemetry.battery():
            remaining = battery.remaining_percent
            self.state.battery_pct = remaining * 100.0 if remaining <= 1.0 else remaining

    async def _watch_gps(self) -> None:
        async for position in self.drone.telemetry.position():
            self.state.lat_deg = position.latitude_deg
            self.state.lon_deg = position.longitude_deg
            self.state.abs_alt_m = position.absolute_altitude_m
