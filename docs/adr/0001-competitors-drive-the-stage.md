# Competitors drive the Stage

In a Championship every Competitor physically drives the Stage on the same car physics as the player, steered by an AI driver (skill, pace, mistake rate), simulated all the way through even when off-screen and only drawn when near the player. Their Time is whatever they actually drive. We chose this over giving them simulated times because the fun depends on chaos that only real cars produce: cars start 8 s apart and can catch or be caught, cars are solid and collide (Damage by speed difference), and a Competitor that Crashes stays on the Road as an obstacle. After the player finishes, the remaining Competitors run on, with a SKIP that fast-forwards the headless simulation.

## Consequences

- The simulation must stay pure and fast enough to run ten cars at the fixed rate, and to fast-forward headlessly.
- Needs an AI driver, car-to-car collision, start intervals, and Damage and Failures for every car, not just the player.
