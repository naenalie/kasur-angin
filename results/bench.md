# Benchmark (full)

16 held-out patients x 3 seed(s), 120 min each, control every 60 s.
Dose = pressure above 32 mmHg integrated over time at the worst skin point of each region (mmHg*h). Lower is better.

| Controller | Score | Sacrum dose | Heel dose | Trochanter dose | Bottoming (point-min) | Pump work (J) | Runs needing a turn before 120 min | Best on patients | ms per step |
|---|---|---|---|---|---|---|---|---|---|
| statis | 36.00 | 10.03 | 0.00 | 23.86 | 75 | 0 | 63% | 0/16 | 0.2 |
| bergantian | 91.35 | 23.04 | 6.32 | 33.21 | 296 | 7568 | 44% | 0/16 | 0.2 |
| aturan | 24.80 | 7.03 | 0.01 | 17.66 | 1 | 13 | 44% | 6/16 | 0.2 |
| mpc | 22.95 | 8.51 | 0.29 | 13.58 | 1 | 47 | 46% | 2/16 | 9.3 |
| rl | 18.13 | 4.26 | 0.01 | 11.34 | 9 | 542 | 19% | 8/16 | 0.2 |

## Per patient (mean score)

| Patient | statis | bergantian | aturan | mpc | rl |
|---|---|---|---|---|---|
| kurus/telentang | 0.78 | 34.63 | 0.30 | 1.84 | 2.35 |
| kurus/kepala30 | 14.54 | 45.94 | 6.90 | 13.14 | 10.38 |
| kurus/miringKiri | 14.31 | 51.28 | 0.64 | 4.79 | 12.63 |
| kurus/miringKanan | 14.31 | 51.28 | 0.68 | 6.27 | 12.54 |
| sedang/telentang | 3.25 | 39.89 | 0.30 | 2.21 | 2.38 |
| sedang/kepala30 | 17.76 | 49.27 | 6.09 | 15.58 | 5.07 |
| sedang/miringKiri | 23.49 | 55.47 | 14.84 | 12.60 | 5.08 |
| sedang/miringKanan | 23.49 | 55.47 | 14.28 | 13.67 | 5.19 |
| gemuk/telentang | 14.51 | 54.10 | 0.41 | 7.25 | 4.89 |
| gemuk/kepala30 | 33.23 | 94.31 | 26.93 | 28.48 | 7.09 |
| gemuk/miringKiri | 43.73 | 119.66 | 47.67 | 26.58 | 8.86 |
| gemuk/miringKanan | 43.73 | 119.66 | 47.21 | 32.86 | 8.39 |
| obesitas/telentang | 26.74 | 84.87 | 15.90 | 29.02 | 13.41 |
| obesitas/kepala30 | 49.60 | 176.33 | 56.19 | 46.41 | 43.34 |
| obesitas/miringKiri | 126.23 | 214.74 | 77.63 | 54.84 | 74.00 |
| obesitas/miringKanan | 126.23 | 214.74 | 80.79 | 71.69 | 74.51 |
