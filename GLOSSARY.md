# Raleee

A casual, retro-styled, single-player top-down rally game with modern graphics: drive **Stages** against the clock, in all **Conditions**, across three game modes.

## Stages

**Stage**:
One timed point-to-point road, start line to finish line. Stages range from short and easy to long and complex.
_Avoid_: Track, course, level

**Road**:
The drivable strip of a **Stage**, from the start line to the finish line. It never crosses or overlaps itself.
_Avoid_: Track (people use it for both the **Road** and the **Stage**)

**Surface**:
What the **Road** is made of at any point: tarmac, dirt or sand. Each handles differently. (Ice is planned for frozen-lake **Stages** but paused.)
_Avoid_: Gravel, mud, terrain, grass (never a racing surface)

**Off-road**:
The endless pure-white landscape beside the road, or grass where there is **Shaped ground**. You can drive on it, but more than one car's width from the road it slows you down. It is never a **Surface**.
_Avoid_: Grass, verge

**Shaped ground**:
**Off-road** lifted or pushed into flat steps in the editor, with cut red rock sides (some sheer, some sloping) and grass tops. Rock sides stop a car like **Scenery**; an edge is a drop. It never moves or narrows the **Road**, which can run above a valley.
_Avoid_: Terrain, mound, slope

**Scenery**:
Any asset beside the **Road**, placed in the editor or planted automatically: rocks, trees, buildings, **Islands**, signs, props. Its solid parts stop a car; a tree's is only its trunk.

**Island**:
A piece of **Scenery** made of themed terrain, there for visual interest. Cars collide with it. It never overlaps the **Road**. Some sit right against the **Road**, many further out in the **Off-road**. Placed, moved and turned in the editor, never scaled.
_Avoid_: Mound, terrain patch

**Time**:
How long a run of a **Stage** takes, start line to finish line.
_Avoid_: Using "time" for **Time of day**

## Conditions

**Conditions**:
The **Weather** and the **Time of day** a run takes place in. Any **Weather** can go with any **Time of day**.

**Weather**:
Clear, rain, snow or fog.

**Time of day**:
Day or night.
_Avoid_: Time (that is the clock)

## Game modes

**Time Trial**:
The mode where you aim for the fastest **Time** on one specific **Stage**, against the **Ghost** of your best run. A **Crash** ends the run.

**Ghost**:
A see-through replay of your best **Time** on a **Stage** with a given car.
_Avoid_: Shadow, replay car

**Free Roam**:
A relaxing practice mode: an endless, procedurally made road whose **Conditions** change as you drive, scored only by distance covered. It never ends, and there are no **Crashes**.

**Championship**:
The mode where you aim for the highest points score against **Competitors** over an ordered list of **Rounds**, earning money and repairing damage between them. There are several, each for one **Class** of car and with more or less complex **Stages**; a podium unlocks the next.

**Class**:
A band of cars of similar speed. Each **Championship** allows one **Class**, and you must own a car in it to enter. Cars are bought with prize money.
_Avoid_: Season, career

**Round**:
One **Stage** of a **Championship**, run in **Conditions** set by the **Championship**.

**Competitor**:
An AI driver in a **Championship**. Like you, each runs the **Stage** solo, but on the road at the same time, so you can catch a slower one or be caught, and one that **Crashes** stays where it stopped. Competitors earn prize money too, and carry **Damage** into the next **Round** when they can't afford to repair it.
_Avoid_: Opponent, rival, AI car

**Marshal**:
A small figure waving a yellow flag at the roadside shortly before a car that has **Crashed**. A warning only; no rules attach to it.

**Crowd**:
Spectators standing on the **Road**, as in real rallies, who always move clear at the last second: a car can never hit them. Painted in the editor, only on some **Stages** and in some places, and not on the **Road** in every run: sometimes they stand beside it. (Experimental.)
_Avoid_: Fans, spectators (as separate terms)

**Swarm generator**:
A clean orange machine on four black wheeled legs that makes swarm out of cubes of pure carbon. Nobody drives it: placed in the editor like **Scenery**, it drives a loop of its own beside the **Road**, climbs steps of rock and stops to open its hatch, ready to deploy. Solid, like **Scenery**. (The swarm and the cubes are still to come.)
_Avoid_: Robot, drone, spawner

## Damage

**Damage**:
Wear to a car from impacts with scenery or other cars, scaled by the speed difference. Suspension damage hurts handling, front-end damage hurts power. It carries over between **Rounds** until repaired with money.

**Crash**:
An impact heavy enough to end a car's run: it stops where it is. Crashed drivers fill the last places of the **Stage**, ordered by how far they got, and score those places' points.
_Avoid_: Using "crash" for a minor knock (that is just **Damage**)

**Failure**:
A sudden mechanical fault during a run, more likely the more **Damage** a car carries: a puncture (slower, worse handling), overheating (power drops off; never ends a run), a stuck gear (lower top speed or acceleration, depending on the gear), suspension failure (harder to control) or light failure (hard to see at night).
_Avoid_: Breakdown
