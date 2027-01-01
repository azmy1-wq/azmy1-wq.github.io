# Azmy Ben Chhida: portfolio and Pipeline Lens

The portfolio is at https://azmy1-wq.github.io (`index.html`). This repository also holds a live demo of every project.

## Live demos

| File | Project |
| --- | --- |
| `trading-floor-demo.html` | AI-powered trading floor simulator |
| `microsure-demo.html` | MICROSURE, the advisory module (team project at ESPRIT) |
| `on-the-go-demo.html` | On The Go (team project at ESPRIT) |
| `placement-portal-demo.html` | Placement portal |
| `resume-matcher-demo.html` | Resume matcher |
| `chaines-demo.html` | Private video channels |
| `student-api-demo.html` | Student management API |
| `pipeline-lens.html` | Pipeline Lens, described below |

GitHub Pages serves files and runs no server. In each demo, the browser gives the answers that the server gives in the real project. Demo data is invented and resets on reload.

# Pipeline Lens

See, time and review a GitHub Actions workflow before it runs.

Live: https://azmy1-wq.github.io/pipeline-lens.html

![Pipeline Lens](lens.jpg)

## What it does

- **Job graph.** Reads `needs` and draws the jobs. The jobs that set the shortest possible time are blue.
- **Simulation.** Plays the workflow on 1 to 10 runners, with `matrix`, `include`, `exclude` and `max-parallel`.
- **Review.** Ten checks: secrets in the file, unpinned actions, script injection, unsafe `pull_request_target`, matrix size, permissions, time limits, cache, concurrency and redundant `needs`.

The file stays in the browser. Nothing is uploaded.

## How it works

| File | Role |
| --- | --- |
| `engine.js` | Parsing, matrix expansion, simulation and review. No DOM, so Node can test it |
| `pipeline-lens.html` | The interface |
| `samples.js` | The example workflows |
| `js-yaml.min.js` | [js-yaml](https://github.com/nodeca/js-yaml) 4.1.0, MIT licence, copyright (C) 2011-2015 Vitaly Puzrin |

The simulation goes from one event to the next. When a job ends, the jobs that needed it become ready, and waiting jobs take free runners in the order they became ready. To find the critical path, it plays the workflow with unlimited runners, then walks back from the last job through the need that finished last.

## Tests

```bash
node --test
```

26 tests, with no package to install. One of them builds 500 random workflows and checks that no runner does two jobs at once, no job starts before its needs, and no result beats the critical path.

## Limits

- Job times are guesses from the steps until you type real ones.
- `if` conditions are ignored: every job runs.
- A matrix built with `fromJSON` counts as one run.
- The review looks for known patterns. An empty list does not prove that a workflow is safe.

Built with AI assistance.
