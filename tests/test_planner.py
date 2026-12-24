import math
import unittest

from onemore.depth_camera import SimulatedDepthCamera
from onemore.planner import MissionPlanner
from onemore.types import VehicleState


class PlannerFallbackTests(unittest.TestCase):
    def test_default_mission_waypoints(self):
        planner = MissionPlanner(prefer_llm=False)
        plan = planner.plan(
            "Take off to 3 meters, fly 4 meters north, then 3 meters east, and land."
        )
        self.assertEqual(plan.planner, "deterministic_fallback")
        self.assertTrue(plan.land_at_end)
        self.assertGreaterEqual(len(plan.waypoints), 3)
        self.assertAlmostEqual(plan.waypoints[0].down_m, -3.0)
        last = plan.waypoints[-1]
        self.assertAlmostEqual(last.north_m, 4.0)
        self.assertAlmostEqual(last.east_m, 3.0)

    def test_depth_blocks_forward_leg(self):
        planner = MissionPlanner(prefer_llm=False)
        camera = SimulatedDepthCamera()
        # Face the obstacle 8 m north; from 6.2 m north the range is short.
        state = VehicleState(north_m=6.2, east_m=0.0, down_m=-3.0, yaw_deg=0.0)
        depth = camera.observe(state)
        self.assertIsNotNone(depth.min_range_m)
        self.assertLess(depth.min_range_m, 2.5)
        plan = planner.plan("Take off to 3 meters, fly 4 meters north, and land.", state, depth)
        labels = [wp.label for wp in plan.waypoints]
        self.assertIn("avoid_obstacle", labels)


class DepthCameraTests(unittest.TestCase):
    def test_forward_obstacle_is_visible(self):
        camera = SimulatedDepthCamera()
        far = camera.observe(VehicleState(north_m=0.0, east_m=0.0, down_m=-3.0, yaw_deg=0.0))
        near = camera.observe(VehicleState(north_m=6.5, east_m=0.0, down_m=-3.0, yaw_deg=0.0))
        self.assertIsNotNone(far.min_range_m)
        self.assertIsNotNone(near.min_range_m)
        self.assertGreater(far.min_range_m, near.min_range_m)
        self.assertTrue(math.isfinite(near.min_range_m))


if __name__ == "__main__":
    unittest.main()
