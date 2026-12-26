#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUP_NAMES, runAllScenarios } from './scenarios.mjs';
import { startInteropServers } from './server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../..');

function printHelp() {
  console.log(`Usage: node tests/interop/runner/run.mjs [options]

Options:
  --adapters <list>     Comma-separated default adapters (default: ts,python,go)
  --adapter name=cmd    Add or override an adapter command (repeatable)
  --only <groups>       Comma-separated scenario groups (${GROUP_NAMES.join(', ')})
  --report <path>       Write full JSON results report to <path>
  --help                Show this help text
`);
}

function splitCommand(commandString) {
  const parts = [];
  const regex = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = regex.exec(commandString)) !== null) {
    if (match[1] !== undefined) parts.push(match[1].replace(/\\(.)/g, '$1'));
    else if (match[2] !== undefined) parts.push(match[2]);
    else parts.push(match[3]);
  }
  return parts;
}

function parseArgs(argv) {
  const opts = {
    adapters: ['ts', 'python', 'go'],
    customAdapters: new Map(),
    only: null,
    report: null,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--adapters') {
      const value = argv[++i];
      if (!value) throw new Error('--adapters requires a comma-separated value');
      opts.adapters = value.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--adapter') {
      const value = argv[++i];
      if (!value || !value.includes('=')) {
        throw new Error('--adapter requires name=cmd');
      }
      const eq = value.indexOf('=');
      const name = value.slice(0, eq).trim();
      const cmd = value.slice(eq + 1).trim();
      if (!name || !cmd) throw new Error('--adapter requires non-empty name and command');
      opts.customAdapters.set(name, cmd);
    } else if (arg === '--only') {
      const value = argv[++i];
      if (!value) throw new Error('--only requires a group name or comma-separated list');
      opts.only = value.split(',').map((s) => s.trim()).filter(Boolean);
      const unknown = opts.only.filter((g) => !GROUP_NAMES.includes(g));
      if (unknown.length > 0) {
        throw new Error(`Unknown scenario group(s): ${unknown.join(', ')}. Valid: ${GROUP_NAMES.join(', ')}`);
      }
    } else if (arg === '--report') {
      const value = argv[++i];
      if (!value) throw new Error('--report requires a file path');
      opts.report = path.resolve(value);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function resolveDefaultAdapter(name, tempRoot) {
  if (name === 'ts') {
    const entry = path.join(ROOT, 'tests/interop/consumers/ts/cli.mjs');
    return {
      name: 'ts',
      command: process.execPath,
      args: [entry]
    };
  }

  if (name === 'python') {
    const venvPython = path.join(ROOT, 'packages/python/.venv/bin/python');
    const pythonBin = fs.existsSync(venvPython) ? venvPython : 'python3';
    const entry = path.join(ROOT, 'tests/interop/consumers/python/cli.py');
    return {
      name: 'python',
      command: pythonBin,
      args: [entry]
    };
  }

  if (name === 'go') {
    const goDir = path.join(ROOT, 'tests/interop/consumers/go');
    const binPath = path.join(tempRoot, 'openajang-go-adapter');
    console.log(`Building Go adapter in ${goDir}...`);
    execFileSync('go', ['build', '-o', binPath, '.'], {
      cwd: goDir,
      stdio: 'inherit'
    });
    return {
      name: 'go',
      command: binPath,
      args: []
    };
  }

  throw new Error(`Unknown default adapter "${name}". Use --adapter ${name}=<cmd> for custom adapters.`);
}

function compareCrossAdapterOutcomes(adapterReports) {
  if (adapterReports.length < 2) return [];
  const scenarioIds = [];
  const seen = new Set();
  for (const report of adapterReports) {
    for (const r of report.results) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        scenarioIds.push(r.id);
      }
    }
  }

  const discrepancies = [];
  for (const id of scenarioIds) {
    const statuses = {};
    const outcomes = {};
    const parityByAdapter = {};
    const fieldDiffs = {};
    const allKeys = new Set();

    for (const report of adapterReports) {
      const entry = report.results.find((r) => r.id === id);
      statuses[report.adapter] = entry ? (entry.passed ? 'PASS' : 'FAIL') : 'MISSING';
      outcomes[report.adapter] = entry?.outcome ?? null;
      parityByAdapter[report.adapter] = entry?.parity ?? null;
      if (entry?.parity && typeof entry.parity === 'object') {
        for (const k of Object.keys(entry.parity)) allKeys.add(k);
      }
    }

    const statusValues = new Set(Object.values(statuses));
    const outcomeValues = new Set(Object.values(outcomes).filter((v) => v !== null));

    for (const key of [...allKeys].sort()) {
      const serialized = new Set();
      const perAdapter = {};
      for (const report of adapterReports) {
        const snap = parityByAdapter[report.adapter];
        const val = snap && Object.hasOwn(snap, key) ? snap[key] : undefined;
        perAdapter[report.adapter] = val ?? null;
        serialized.add(JSON.stringify(val ?? null));
      }
      if (serialized.size > 1) {
        fieldDiffs[key] = perAdapter;
      }
    }

    if (statusValues.size > 1 || outcomeValues.size > 1 || Object.keys(fieldDiffs).length > 0) {
      discrepancies.push({ id, statuses, outcomes, fieldDiffs });
    }
  }
  return discrepancies;
}

function printSummaryTable(adapterReports, discrepancies) {
  const names = adapterReports.map((r) => r.adapter);
  const scenarioIds = adapterReports[0]?.results.map((r) => r.id) ?? [];

  const idWidth = Math.max(8, ...scenarioIds.map((id) => id.length));
  const colWidths = names.map((n) => Math.max(6, n.length));

  const pad = (s, w) => String(s).padEnd(w);
  const header = `${pad('Scenario', idWidth)} | ${names.map((n, i) => pad(n, colWidths[i])).join(' | ')}`;
  const divider = `${'-'.repeat(idWidth)}-+-${colWidths.map((w) => '-'.repeat(w)).join('-+-')}`;

  console.log('\n' + header);
  console.log(divider);

  for (const id of scenarioIds) {
    const cells = adapterReports.map((report, i) => {
      const entry = report.results.find((r) => r.id === id);
      const label = entry ? (entry.passed ? 'PASS' : 'FAIL') : 'SKIP';
      return pad(label, colWidths[i]);
    });
    console.log(`${pad(id, idWidth)} | ${cells.join(' | ')}`);
  }

  console.log(divider);
  const totalCells = adapterReports.map((r, i) => pad(`${r.passed}/${r.total}`, colWidths[i]));
  console.log(`${pad('TOTAL', idWidth)} | ${totalCells.join(' | ')}`);

  // Print failure details
  const failures = adapterReports.flatMap((r) =>
    r.results.filter((item) => !item.passed).map((item) => ({ adapter: r.adapter, ...item }))
  );
  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const f of failures) {
      console.log(`  [${f.adapter}] ${f.id}: ${f.error}`);
    }
  }

  if (discrepancies.length > 0) {
    console.log('\nCross-adapter discrepancies:');
    for (const d of discrepancies) {
      const detail = names.map((n) => `${n}=${d.statuses[n]}(${d.outcomes[n] ?? 'none'})`).join(', ');
      console.log(`  ${d.id}: ${detail}`);
      for (const [field, values] of Object.entries(d.fieldDiffs ?? {})) {
        const diffDetail = names.map((n) => `${n}=${JSON.stringify(values[n])}`).join(', ');
        console.log(`    field ${field}: ${diffDetail}`);
      }
    }
  } else if (adapterReports.length >= 2) {
    console.log('\nCross-adapter parity: 0 discrepancies.');
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openajang-interop-'));
  const server = await startInteropServers();

  try {
    const adapterList = [];
    const seenNames = new Set();

    for (const name of opts.adapters) {
      if (opts.customAdapters.has(name)) {
        const parts = splitCommand(opts.customAdapters.get(name));
        adapterList.push({ name, command: parts[0], args: parts.slice(1) });
      } else {
        adapterList.push(resolveDefaultAdapter(name, tempRoot));
      }
      seenNames.add(name);
    }

    for (const [name, cmd] of opts.customAdapters.entries()) {
      if (seenNames.has(name)) continue;
      const parts = splitCommand(cmd);
      adapterList.push({ name, command: parts[0], args: parts.slice(1) });
    }

    console.log(`Interop origins: A=${server.origins.originA} B=${server.origins.originB} C=${server.origins.originC}`);
    console.log(`Adapters: ${adapterList.map((a) => a.name).join(', ')}`);

    const adapterReports = [];
    for (const adapter of adapterList) {
      const report = await runAllScenarios({
        adapter,
        server,
        only: opts.only,
        workDir: tempRoot
      });
      adapterReports.push(report);
    }

    const discrepancies = compareCrossAdapterOutcomes(adapterReports);
    printSummaryTable(adapterReports, discrepancies);

    const anyFailed = adapterReports.some((r) => r.failed > 0);
    const hasDiscrepancies = discrepancies.length > 0;
    if (opts.report) {
      const fullReport = {
        generatedAt: new Date().toISOString(),
        origins: server.origins,
        groups: opts.only ?? GROUP_NAMES,
        adapters: adapterReports,
        discrepancies,
        passed: !anyFailed && !hasDiscrepancies
      };
      fs.mkdirSync(path.dirname(opts.report), { recursive: true });
      fs.writeFileSync(opts.report, JSON.stringify(fullReport, null, 2) + '\n', 'utf-8');
      console.log(`\nReport written to ${opts.report}`);
    }

    if (anyFailed || hasDiscrepancies) {
      process.exitCode = 1;
    }
  } finally {
    await server.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`Interop runner error: ${err.message}`);
  process.exitCode = 1;
});
