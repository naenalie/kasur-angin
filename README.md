# Kasur Angin: closed-loop control of an air-cell mattress against pressure injuries

**Live demo:** https://naenalie.github.io/kasur-angin/ (interface in Bahasa Indonesia)

A browser simulation of a patient lying on a 60-cell air mattress, and five ways to run that mattress: a static mattress, the alternating-pressure mattress most wards already use, a rule-based closed loop, model predictive control, and a small neural policy trained with evolution strategies. Every controller sees only what a real bed could measure: a noisy pressure-sensing mat, the cell pressures and a bottoming-out signal. The simulation then scores how much pressure-over-time each bony area of the patient took.

On 16 held-out patients (4 builds × 4 positions, 3 seeds, 2 hours each) the learned policy halves the pressure dose of a static mattress and cuts the share of runs where the patient would need turning before two hours from 63% to 19%. The usual alternating mattress does worst of all in this model, because it has no idea where the patient's bones are.

![Architecture](docs/architecture.svg)

## Background

Pressure injuries (bedsores, *dekubitus*) form when skin and soft tissue over a bone are squeezed long enough that blood stops reaching them. Patients who cannot turn themselves (after stroke, in intensive care, with spinal injury, in long-term care) are at risk within hours. The two standard defences are turning the patient every two hours and lying them on a support surface. The common active surface is the alternating pressure air mattress: rows of cells that inflate and deflate on a fixed timer.

A fixed timer ignores the patient. A heavy patient's pelvis can bottom out through a deflated cell onto the base; a thin patient's heels can carry high pressure on a firm cell; raising the head of the bed moves weight onto the sacrum. Newer work closes the loop. The UCLA group's alternating compliant mattress (Science Robotics, 2025) designs the cell pattern so contact under bony areas is loaded at most half the time and pressure stays under the capillary closing pressure of about 32 mmHg. Robotics groups have presented actively controlled mattresses at ICRA 2024 (Kanazawa University) and in the International Journal of Advanced Robotic Systems (2026). Brunzini et al. (ICED 2023) built a MATLAB simulator of a 160-cell mattress connected to a controller.

What is missing is an open, reproducible test bench where different control strategies run against the same patients and are scored the same way.

## Related work and how this differs

| Work | What it does | Difference here |
|---|---|---|
| UCLA alternating compliant mechanism, Science Robotics 2025 (doi:10.1126/scirobotics.ads6314) | New hardware with a fixed alternating pattern designed to keep contact under 32 mmHg | Here the pattern is not fixed: controllers read sensors and decide per cell. The 32 mmHg limit is used as the threshold |
| Brunzini et al., ICED 2023 | MATLAB simulator of a 160-cell mattress with a controller link | No public code and no comparison of controllers. This project is open, runs in a browser and compares five controllers on held-out patients |
| ICRA 2024 (Kanazawa) and IJARS 2026 active mattress papers | Hardware and control of actuated mattresses | Hardware-first; no open simulator to compare strategies |
| [5636mohamed/IEEE-MYOSA-ArigiaGaurd](https://github.com/5636mohamed/IEEE-MYOSA-ArigiaGaurd) | ESP32 firmware that integrates pressure over time and alternates cell banks | Embedded firmware for one controller; no body model or comparison |
| [drwjkirkpatrick-web/side-sleeper-smart-mattress](https://github.com/drwjkirkpatrick-web/side-sleeper-smart-mattress) | Python sim that softens 80 cells under the shoulder for comfort | Comfort for side sleepers, open-loop sensor sim; not pressure-injury dose |
| [abdumutalipabay0/PressurePerfusion](https://github.com/abdumutalipabay0/PressurePerfusion) | Concept of 26 chambers with NIRS and a synthetic UI | Control algorithms not implemented |

## Contributions

1. A quasi-static body–mattress contact model with 13 rigid body segments, about 1.5 thousand skin points and bony prominences at the occiput, scapulae, sacrum, heels and (in 30° side-lying) the greater trochanter. Cells stiffen with pressure and bottom out on a foam base; the pump has valve and compressor limits.
2. A tissue load model per skin point that turns pressure history into a dose (mmHg·h above 32 mmHg) and an estimate of when the patient needs turning.
3. Five controllers behind one interface that sees only sensor data, including an MPC that first identifies the patient's height and weight from the sensor mat, and a per-cell neural policy trained with evolution strategies.
4. A benchmark on held-out patients with tests and CI, and a nurse-facing page that also exports a turning schedule for a shift as CSV.

## Method

**Body.** Segment masses follow de Leva (1996). Height and weight set segment lengths, widths and soft-tissue thickness through BMI. Each segment can only sink straight down. Part of the abdomen and thigh weight is carried by the pelvis, raising the head of the bed moves weight from the trunk onto the pelvis, and a 30° tilt (with a wedge pillow carrying a quarter of the trunk) rotates the trunk cross-sections and brings the trochanter into contact.

**Mattress and contact.** The mattress is 200 × 90 cm on a 2 cm grid, split into 20 × 3 cells. Cell stiffness grows with its pressure; cell and tissue act as springs in series, and past 105 mm of compression the body meets a much stiffer base. Each segment's sink depth is found by bisection so the summed contact force equals its weight (about 0.2 ms for the whole body).

**Tissue.** For each skin point, a load L rises at `(p − 32)/32` per minute above 32 mmHg (Landis, 1930) and recovers toward zero with a 10-minute time constant below it, more slowly the closer p is to the threshold. The model asks for a turn when any point reaches L = 30, which is 30 minutes at double the threshold. This is a modelling choice for comparing controllers, not a clinical damage model.

**Controllers.** All run every 60 s.
- *Statis*: every cell at 15 mmHg.
- *Bergantian*: odd and even rows alternate between 6 and 28 mmHg every 5 minutes, like a standard alternating mattress.
- *Aturan*: lowers cells whose sensed peak is above threshold, lifts the cells around any spot that bottoms out and remembers those pressures as floors, and gives cells with accumulated load 4-minute relief at 4 mmHg, never two neighbours at once.
- *MPC*: estimates height from the sensor footprint and weight from the total sensed force, builds a nominal body model (normal build, so the model is deliberately wrong for thin and heavy patients), then does coordinate descent over cell commands, scoring each candidate by re-solving contact and rolling the tissue load 8 minutes ahead. Bottoming signals from the real sensor set floors the model cannot predict.
- *RL*: one 13–16–1 tanh network shared by all 60 cells. Inputs are the cell's sensed peak, mean, estimated load, bottoming flag and contact share, the same for its two neighbouring rows, and a 10-minute clock; output is a pressure change of up to ±10 mmHg. Sharing the network makes the policy independent of body size. It was trained with OpenAI-style evolution strategies (Salimans et al., 2017): 241 parameters, 16 antithetic pairs, rank fitness shaping and Adam, 300 generations on random patients (150–190 cm, BMI 17–35, all positions), about 6 minutes on 4 CPU cores. The best generation on a separate validation set was kept.

**Sensing.** The controllers see the pressure map with 1.5 mmHg Gaussian noise per 2 cm pixel, cell pressures with 0.3 mmHg noise, and a per-cell bottoming flag. They never see the true body or tissue state.

## Evaluation

`npm run bench` runs every controller on 16 patients that were not used in training: thin (158 cm, 42 kg), medium (168 cm, 62 kg), overweight (172 cm, 88 kg) and obese (165 cm, 105 kg), each supine, supine with the head raised 30°, and tilted 30° left and right. Three sensor-noise seeds each, 120 minutes per run. Full table: [results/bench.md](results/bench.md).

| Controller | Score | Sacrum dose (mmHg·h) | Trochanter dose (mmHg·h) | Runs needing a turn before 2 h | Best on patients |
|---|---|---|---|---|---|
| Static 15 mmHg | 36.00 | 10.03 | 23.86 | 63% | 0/16 |
| Alternating (APAM) | 91.35 | 23.04 | 33.21 | 44% | 0/16 |
| Rule-based | 24.80 | 7.03 | 17.66 | 44% | 6/16 |
| MPC | 22.95 | 8.51 | 13.58 | 46% | 2/16 |
| ES policy | **18.13** | **4.26** | **11.34** | **19%** | 8/16 |

Score is the summed worst-point dose over all regions plus small penalties for bottoming and pump work. Lower is better.

What the numbers say:
- The learned policy has the lowest mean score and sacral dose and is best on half the patients, mostly medium and overweight patients with the head raised or tilted on their side.
- The simple rule-based loop is best for thin patients, where a few relief windows are enough, and fails in the opposite direction for heavy patients in side-lying.
- MPC is the most even across patients but is held back by its nominal body model; its runtime is about 9 ms per step against 0.2 ms for the others.
- The alternating mattress causes the most bottoming out and the most pump work in this model, because it deflates cells under the sacrum of heavy patients on a timer.
- None of the controllers keeps the obese patient in side-lying under the limit for two hours. Turning schedules still matter.

## Running it

```
npm test             # 14 tests: body mass, force balance, pump limits, tissue model, controllers
npm run bench        # full benchmark, about 1 minute
npm run bench:quick  # what CI runs
npm run train        # retrain the policy (writes results/policy.json)
npm run serve        # then open http://localhost:8080
```

No dependencies; Node 20 or newer. CI runs the tests and the quick benchmark on Node 20 and 22.

## Limitations

- Segments are rigid and only move vertically; there is no shear, no friction, no sliding down the bed with the head raised and no tissue deformation beyond one spring per point.
- The model is quasi-static: air flow between cells and the dynamics of the cells themselves are reduced to rate limits.
- The tissue load model and its turn limit are a comparison tool. The 32 mmHg threshold is a classic but simplified figure, and real tissue tolerance varies with age, perfusion, moisture and nutrition. Nothing here is a clinical device or advice.
- The policy is trained and tested in the same simulator, so its advantage is a claim about this model, not about real patients.

## References

- de Leva, P. (1996). Adjustments to Zatsiorsky-Seluyanov's segment inertia parameters. *Journal of Biomechanics*, 29(9), 1223–1230.
- Landis, E. M. (1930). Micro-injection studies of capillary blood pressure in human skin. *Heart*, 15, 209–228.
- Salimans, T., Ho, J., Chen, X., Sidor, S., & Sutskever, I. (2017). Evolution strategies as a scalable alternative to reinforcement learning. arXiv:1703.03864.
- Brunzini, A. et al. (2023). Air-cell mattress simulator with a controller link. Proceedings of the International Conference on Engineering Design (ICED23).
- Yang et al., UCLA Samueli School of Engineering (2025). Alternating compliant mattress for pressure injury prevention. *Science Robotics*, doi:10.1126/scirobotics.ads6314.
- International Journal of Advanced Robotic Systems (2026), active mattress control, SAGE article 17298806261502141.

## License

MIT © naenalie
