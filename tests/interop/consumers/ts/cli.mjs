#!/usr/bin/env node
import { importEvent, refreshEvent, ingestFeed, inspectEvent } from './consumer.mjs';

function parseArgs(argv) {
  const config = {
    statePath: null,
    allowPrivateIps: false,
    timeoutMs: 10000,
    maxBytes: 1048576,
    maxRedirects: 5,
    now: null
  };

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === '--state') {
      config.statePath = argv[++i];
    } else if (arg === '--allow-private-ips') {
      config.allowPrivateIps = true;
    } else if (arg === '--timeout-ms') {
      config.timeoutMs = Number(argv[++i]);
    } else if (arg === '--max-bytes') {
      config.maxBytes = Number(argv[++i]);
    } else if (arg === '--max-redirects') {
      config.maxRedirects = Number(argv[++i]);
    } else if (arg === '--now') {
      config.now = argv[++i];
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      break;
    }
    i++;
  }

  const subcommand = argv[i];
  const rest = argv.slice(i + 1);

  if (!config.statePath) {
    throw new Error('Missing required flag: --state <path>');
  }
  if (!Number.isFinite(config.timeoutMs) || config.timeoutMs <= 0) {
    throw new Error('Invalid --timeout-ms value');
  }
  if (!Number.isFinite(config.maxBytes) || config.maxBytes <= 0) {
    throw new Error('Invalid --max-bytes value');
  }
  if (!Number.isInteger(config.maxRedirects) || config.maxRedirects < 0) {
    throw new Error('Invalid --max-redirects value');
  }
  if (!subcommand) {
    throw new Error('Missing subcommand: expected import, refresh, ingest-feed, or inspect');
  }

  return { config, subcommand, rest };
}

function parseRefreshArgs(rest) {
  let eventId = null;
  let candidateUrl = null;
  let i = 0;
  while (i < rest.length) {
    const arg = rest[i];
    if (arg === '--url') {
      candidateUrl = rest[++i];
      if (!candidateUrl) throw new Error('Missing value for --url');
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown refresh flag: ${arg}`);
    } else if (!eventId) {
      eventId = arg;
    } else {
      throw new Error(`Unexpected argument for refresh: ${arg}`);
    }
    i++;
  }
  if (!eventId) {
    throw new Error('Usage: refresh <event_id> [--url <candidate_url>]');
  }
  return { eventId, candidateUrl };
}

async function main() {
  const { config, subcommand, rest } = parseArgs(process.argv.slice(2));

  let result;
  switch (subcommand) {
    case 'import': {
      if (rest.length !== 1) {
        throw new Error('Usage: import <url>');
      }
      result = await importEvent(rest[0], config);
      break;
    }
    case 'refresh': {
      const { eventId, candidateUrl } = parseRefreshArgs(rest);
      result = await refreshEvent(eventId, config, candidateUrl);
      break;
    }
    case 'ingest-feed': {
      if (rest.length !== 1) {
        throw new Error('Usage: ingest-feed <feed_url>');
      }
      result = await ingestFeed(rest[0], config);
      break;
    }
    case 'inspect': {
      if (rest.length !== 1) {
        throw new Error('Usage: inspect <event_id>');
      }
      result = inspectEvent(rest[0], config);
      break;
    }
    default:
      throw new Error(`Unknown subcommand: ${subcommand}`);
  }

  process.stdout.write(JSON.stringify(result) + '\n');
}

main().catch((err) => {
  process.stderr.write((err instanceof Error ? err.message : String(err)) + '\n');
  process.exit(1);
});
