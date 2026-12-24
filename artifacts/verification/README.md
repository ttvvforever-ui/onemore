# Closed-loop verification

Run on 2026-12-24 against PX4 v1.13.3 SITL and Gazebo Classic headless.

- Mission: `Take off to 3 meters, fly 4 meters north, then 3 meters east, and land.`
- Planner: `deterministic_fallback` (no LLM API key was available)
- Result: success, 3/3 waypoints reached, landed
- Final tracked pose before landing: north 3.92 m, east 3.16 m, altitude 3.05 m
- Depth observation at start: min range 6.50 m from the simulated forward camera

The LLM planner was not exercised. Set `LLM_API_KEY` or `OPENAI_API_KEY` and rerun with `--planner llm`.
