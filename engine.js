/* Pipeline Lens engine: reads a GitHub Actions workflow, simulates it, reviews it.
   No DOM here, so the same file runs in the browser and in the Node tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./js-yaml.min.js'));
  else root.PipelineLens = factory(root.jsyaml);
})(typeof self !== 'undefined' ? self : this, function (yaml) {
  'use strict';

  const MAX_RUNS = 256; // GitHub's own limit for one matrix
  const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const list = v => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

  class WorkflowError extends Error {
    constructor(message, line) { super(message); this.line = line || null; }
  }

  /* ---------- Matrix ---------- */

  // Returns { runs: [{key: value}], dynamic, tooMany }
  function expandMatrix(matrix) {
    if (matrix === undefined || matrix === null) return { runs: [{}], dynamic: false, tooMany: false };
    if (!isObject(matrix)) return { runs: [{}], dynamic: true, tooMany: false };
    const axes = Object.keys(matrix).filter(k => k !== 'include' && k !== 'exclude');
    // A value such as ${{ fromJSON(...) }} is only known while the workflow runs.
    const dynamic = axes.some(k => !Array.isArray(matrix[k])) ||
      ['include', 'exclude'].some(k => typeof matrix[k] === 'string');
    const fixed = axes.filter(k => Array.isArray(matrix[k]));
    const size = fixed.reduce((n, k) => n * matrix[k].length, 1);
    if (size > MAX_RUNS) return { runs: Array.from({ length: MAX_RUNS }, () => ({})), dynamic, tooMany: true };

    let base = fixed.length ? [{}] : [];
    for (const key of fixed) base = base.flatMap(run => matrix[key].map(value => ({ ...run, [key]: value })));

    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const excluded = list(matrix.exclude).filter(isObject);
    base = base.filter(run => !excluded.some(rule => Object.keys(rule).every(k => same(run[k], rule[k]))));

    // An include entry extends every run whose original values it does not change.
    // If it extends none, it becomes a run of its own.
    const runs = base.map(run => ({ ...run }));
    for (const entry of list(matrix.include).filter(isObject)) {
      let used = false;
      base.forEach((original, i) => {
        if (Object.keys(entry).every(k => !(k in original) || same(original[k], entry[k]))) {
          Object.assign(runs[i], entry);
          used = true;
        }
      });
      if (!used) runs.push({ ...entry });
    }
    if (runs.length > MAX_RUNS) return { runs: runs.slice(0, MAX_RUNS), dynamic, tooMany: true };
    return { runs: runs.length || !dynamic ? runs : [{}], dynamic, tooMany: false };
  }

  /* ---------- Parsing ---------- */

  function findJobLines(lines) {
    const found = {};
    const start = lines.findIndex(l => /^(['"]?)jobs\1\s*:/.test(l));
    let indent = null;
    for (let i = start + 1; start >= 0 && i < lines.length; i++) {
      if (!lines[i].trim() || /^\s*#/.test(lines[i])) continue;
      const m = lines[i].match(/^(\s*)(['"]?)([\w-]+)\2\s*:/);
      const depth = lines[i].match(/^\s*/)[0].length;
      if (depth === 0) break;
      if (indent === null) indent = depth;
      if (m && depth === indent) found[m[3]] = i + 1;
    }
    return found;
  }

  function estimateStep(step) {
    if (step.uses) {
      if (/^actions\/checkout/.test(step.uses)) return 0.1;
      if (/build-push-action|emulator|codeql/i.test(step.uses)) return 3;
      return 0.3;
    }
    const run = String(step.run || '');
    if (/docker[ -]compose.* up|docker (buildx )?build/.test(run)) return 3;
    if (/\b(test|pytest|jest|vitest|cypress|playwright test|verify)\b/.test(run)) return 2;
    if (/\b(build|package|assemble\w*|compile)\b/.test(run)) return 1.5;
    if (/\b(install|npm ci|sync|restore)\b/.test(run)) return 0.7;
    if (/\b(deploy|apply|rollout|push)\b/.test(run)) return 1;
    return 0.3;
  }

  function estimateJob(job) {
    if (job.reusable) return 3;
    const total = 0.3 + job.steps.reduce((sum, step) => sum + estimateStep(step), 0);
    return Math.max(0.5, Math.round(total * 2) / 2);
  }

  function parse(text) {
    let doc;
    try { doc = yaml.load(text); }
    catch (e) { throw new WorkflowError('This is not valid YAML: ' + (e.reason || e.message), e.mark ? e.mark.line + 1 : null); }
    if (!isObject(doc) || !isObject(doc.jobs)) throw new WorkflowError('This file has no "jobs" section, so there is nothing to run.');
    const ids = Object.keys(doc.jobs);
    if (!ids.length) throw new WorkflowError('The "jobs" section is empty.');

    const lines = text.split(/\r?\n/);
    const jobLines = findJobLines(lines);
    const jobs = ids.map(id => {
      const raw = doc.jobs[id];
      const line = jobLines[id] || null;
      if (!isObject(raw)) throw new WorkflowError(`The job "${id}" has no content.`, line);
      const strategy = isObject(raw.strategy) ? raw.strategy : {};
      const matrix = expandMatrix(strategy.matrix);
      const job = {
        id, line, raw,
        needs: [...new Set(list(raw.needs).map(String))],
        steps: list(raw.steps).filter(isObject),
        reusable: typeof raw.uses === 'string',
        runs: matrix.runs, dynamic: matrix.dynamic, tooMany: matrix.tooMany,
        maxParallel: Number(strategy['max-parallel']) > 0 ? Number(strategy['max-parallel']) : Infinity,
      };
      job.estimate = estimateJob(job);
      return job;
    });

    for (const job of jobs) for (const need of job.needs)
      if (!ids.includes(need)) throw new WorkflowError(`"${job.id}" needs "${need}", but no job has that name.`, job.line);
    const levels = levelsOf(jobs);
    for (const job of jobs) job.level = levels[job.id];
    return { name: typeof doc.name === 'string' ? doc.name : 'Workflow', doc, jobs, lines };
  }

  // The level of a job is the length of the longest chain of jobs before it.
  function levelsOf(jobs) {
    const byId = Object.fromEntries(jobs.map(j => [j.id, j]));
    const level = {}, open = [];
    const visit = id => {
      if (level[id] !== undefined) return level[id];
      if (open.includes(id)) {
        const loop = [...open.slice(open.indexOf(id)), id];
        throw new WorkflowError('These jobs wait for each other forever: ' + loop.join(' → '), byId[id].line);
      }
      open.push(id);
      const value = byId[id].needs.reduce((n, need) => Math.max(n, visit(need) + 1), 0);
      open.pop();
      return (level[id] = value);
    };
    jobs.forEach(j => visit(j.id));
    return level;
  }

  /* ---------- Simulation ---------- */

  // Plays the workflow on a number of runners. Waiting runs start in the order they
  // became ready, then in file order. durations: { jobId: minutes }.
  function simulate(jobs, durations, runners) {
    const minutes = j => Math.max(0, Number(durations && durations[j.id] !== undefined ? durations[j.id] : j.estimate) || 0);
    const state = new Map(jobs.map((j, order) => [j.id, { job: j, order, next: 0, active: 0, done: 0, ready: null, end: null }]));
    const free = [], running = [], bars = [];
    let lanes = 0, now = 0, peak = 0;

    const settle = () => { // marks jobs ready, and closes jobs that have no run at all
      for (let changed = true; changed;) {
        changed = false;
        for (const s of state.values()) {
          if (s.ready === null && s.job.needs.every(n => state.get(n).end !== null)) { s.ready = now; changed = true; }
          if (s.ready !== null && s.end === null && s.done === s.job.runs.length) { s.end = now; changed = true; }
        }
      }
    };

    settle();
    for (;;) {
      const queue = [...state.values()].filter(s => s.ready !== null).sort((a, b) => a.ready - b.ready || a.order - b.order);
      for (const s of queue) {
        while (s.next < s.job.runs.length && s.active < s.job.maxParallel && running.length < runners) {
          const lane = free.length ? free.sort((a, b) => a - b).shift() : lanes++;
          const bar = { id: s.job.id, index: s.next++, lane, start: now, end: now + minutes(s.job), waited: now - s.ready };
          s.active++; running.push(bar); bars.push(bar);
        }
      }
      peak = Math.max(peak, running.length);
      if (!running.length) break;
      now = Math.min(...running.map(b => b.end));
      for (let i = running.length - 1; i >= 0; i--) if (running[i].end === now) {
        const [bar] = running.splice(i, 1), s = state.get(bar.id);
        free.push(bar.lane); s.active--; s.done++;
      }
      settle();
    }
    const finish = {};
    for (const [id, s] of state) finish[id] = s.end;
    return { bars, lanes, peak, finish, total: Math.max(0, ...bars.map(b => b.end)), work: bars.reduce((n, b) => n + b.end - b.start, 0) };
  }

  // The chain of jobs that sets the shortest possible time, however many runners there are.
  function criticalPath(jobs, durations) {
    const best = simulate(jobs, durations, Infinity);
    const byId = Object.fromEntries(jobs.map(j => [j.id, j]));
    const last = ids => ids.reduce((a, b) => (best.finish[b] > best.finish[a] ? b : a));
    const path = [last(jobs.map(j => j.id))];
    while (byId[path[0]].needs.length) path.unshift(last(byId[path[0]].needs));
    return { path, total: best.total, peak: best.peak };
  }

  /* ---------- Review ---------- */

  const SECRETS = [
    [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'GitHub token'],
    [/\bgithub_pat_[A-Za-z0-9_]{40,}/, 'GitHub token'],
    [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key'],
    [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
    [/\bAIza[0-9A-Za-z_-]{35}/, 'Google API key'],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  ];
  // Text that a stranger can choose: a title, a comment, a branch name.
  const UNTRUSTED = /\$\{\{[^}]*\b(github\.head_ref|github\.event\.(issue\.(title|body)|pull_request\.(title|body|head\.(ref|label))|comment\.body|review\.body|discussion\.(title|body)|head_commit\.message|commits\b[^}]*\.message))[^}]*\}\}/;

  const RANK = { high: 0, medium: 1, low: 2 };

  function review(workflow) {
    const { doc, jobs, lines } = workflow;
    const out = [];
    const add = (level, rule, title, detail, fix, line) => out.push({ level, rule, title, detail, fix, line: line || null });
    const triggers = isObject(doc.on) ? Object.keys(doc.on) : list(doc.on).map(String);

    lines.forEach((text, i) => {
      for (const [pattern, name] of SECRETS) {
        const m = text.match(pattern);
        if (!m) continue;
        const shown = m[0].startsWith('-----') ? '' : ` (${m[0].slice(0, 6)}…)`;
        add('high', 'secret', `A ${name} is written in the file${shown}`,
          'Anyone who can read the repository can use it. Deleting the line is not enough, because the Git history keeps it.',
          'Revoke it first, then store the new one in the repository secrets:\n${{ secrets.MY_TOKEN }}', i + 1);
        break;
      }
    });

    const seen = new Set();
    lines.forEach((text, i) => {
      const m = text.match(/^\s*(?:-\s*)?uses:\s*['"]?([^\s'"#]+)/);
      if (!m || m[1].startsWith('./') || m[1].startsWith('docker://')) return;
      const [action, ref] = m[1].split('@');
      if (/^[0-9a-f]{40}$/.test(ref || '') || seen.has(m[1])) return;
      seen.add(m[1]);
      const moving = !ref || /^(main|master|latest|develop)$/.test(ref);
      const official = /^(actions|github)\//.test(action);
      if (official && !moving) return;
      add(moving ? 'high' : 'medium', 'unpinned', `${action} is not pinned to a commit`,
        moving ? 'It follows a branch, so its code can change at any moment and run with your secrets.'
          : 'Its owner can move this tag to other code, which would then run in your pipeline.',
        `uses: ${action}@<full commit SHA> # ${ref || 'version'}`, i + 1);
    });

    let cursor = 0;
    for (const job of jobs) {
      cursor = job.line || cursor;
      for (const step of job.steps) {
        for (const part of String(step.run || '').split('\n')) {
          const m = part.match(UNTRUSTED);
          if (!m) continue;
          let at = lines.findIndex((l, i) => i >= cursor && l.includes(m[0]) && l.trim().endsWith(part.trim()));
          if (at < 0) at = lines.findIndex((l, i) => i >= cursor && l.includes(m[0]));
          if (at >= 0) cursor = at + 1;
          add('high', 'injection', `Text from a stranger runs as a command in "${job.id}"`,
            `${m[1]} is chosen by whoever opens the issue or pull request. A crafted value becomes part of the script.`,
            `env:\n  VALUE: ${m[0]}\nrun: echo "$VALUE"`, at >= 0 ? at + 1 : job.line);
        }
      }
      if (triggers.includes('pull_request_target') && job.steps.some(s => /^actions\/checkout/.test(s.uses || '') &&
          /pull_request\.head|head_ref/.test(JSON.stringify(s.with || {}))))
        add('high', 'target', `"${job.id}" runs code from a pull request with your secrets`,
          'pull_request_target gives access to the secrets, and this job checks out the code of the pull request.',
          'on: pull_request', job.line);
      if (job.tooMany)
        add('high', 'matrix', `The matrix of "${job.id}" is too large`, `GitHub refuses more than ${MAX_RUNS} runs for one matrix.`, 'Remove an axis, or use exclude.', job.line);
    }

    if (doc.permissions === undefined) {
      const open = jobs.filter(j => j.raw.permissions === undefined);
      if (open.length) add('medium', 'permissions', 'The permissions of the pipeline token are not set',
        'It then uses the default of the repository, which can allow writing to the code.',
        'permissions:\n  contents: read', open.length < jobs.length ? open[0].line : 1);
    }
    const noLimit = jobs.filter(j => !j.reusable && j.raw['timeout-minutes'] === undefined);
    if (noLimit.length) add('medium', 'timeout',
      noLimit.length === 1 ? `"${noLimit[0].id}" has no time limit` : `${noLimit.length} jobs have no time limit`,
      'A job that hangs keeps its runner for 6 hours, the default of GitHub.' + (noLimit.length > 1 ? ' Jobs: ' + noLimit.map(j => j.id).join(', ') + '.' : ''),
      'timeout-minutes: 15', noLimit[0].line);

    for (const job of jobs) {
      for (const step of job.steps) {
        const m = String(step.uses || '').match(/^actions\/setup-(node|python|java)@/);
        const w = isObject(step.with) ? step.with : {};
        if (!m || w.cache !== undefined || w['package-manager-cache'] !== undefined) continue;
        if (job.steps.some(s => /^(actions\/cache|astral-sh\/setup-uv|gradle\/)/.test(s.uses || ''))) continue;
        add('low', 'cache', `"${job.id}" downloads its packages on every run`, `actions/setup-${m[1]} can keep them between runs.`,
          `with:\n  cache: ${{ node: 'npm', python: 'pip', java: 'maven' }[m[1]]}`, job.line);
      }
    }
    if (triggers.includes('pull_request') && doc.concurrency === undefined && jobs.every(j => j.raw.concurrency === undefined))
      add('low', 'concurrency', 'Old runs continue after a new push', 'Two pushes in a row on a pull request run the pipeline twice, and only the last result matters.',
        "concurrency:\n  group: ${{ github.workflow }}-${{ github.ref }}\n  cancel-in-progress: ${{ github.event_name == 'pull_request' }}", 1);

    const byId = Object.fromEntries(jobs.map(j => [j.id, j]));
    const reaches = (from, to) => byId[from].needs.some(n => n === to || reaches(n, to));
    for (const job of jobs) for (const need of job.needs) {
      const via = job.needs.find(other => other !== need && reaches(other, need));
      if (via) add('low', 'redundant', `"${job.id}" does not have to wait for "${need}" directly`,
        `It already waits for "${via}", which waits for "${need}". Keep it only if the job reads its outputs.`,
        `needs: [${job.needs.filter(n => n !== need).join(', ')}]`, job.line);
    }
    return out.sort((a, b) => RANK[a.level] - RANK[b.level] || (a.line || 0) - (b.line || 0));
  }

  return { parse, expandMatrix, simulate, criticalPath, review, WorkflowError, MAX_RUNS };
});
