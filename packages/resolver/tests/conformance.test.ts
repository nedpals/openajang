import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  discoverOpenAjangUrl,
  normalizeDiscoveryUrl,
  ResolverDiscoveryError
} from '../dist/node.js';

const ROOT = new URL('../../../', import.meta.url);
const suite = JSON.parse(readFileSync(new URL('tests/conformance/discovery.json', ROOT), 'utf8'));

for (const c of suite.normalizeUrl) {
  test(`discovery normalizeUrl: ${c.name}`, () => {
    if (c.valid) {
      assert.equal(normalizeDiscoveryUrl(c.input), c.expected);
    } else {
      assert.throws(
        () => normalizeDiscoveryUrl(c.input),
        (error: unknown) => {
          assert.ok(error instanceof ResolverDiscoveryError);
          if (c.forbidInError) {
            for (const secret of c.forbidInError) {
              assert.equal(error.message.includes(secret), false, `Error leaked "${secret}"`);
            }
          }
          return true;
        }
      );
    }
  });
}

for (const c of suite.discover) {
  test(`discovery discover: ${c.name}`, () => {
    if (c.valid) {
      assert.equal(discoverOpenAjangUrl(c.html, c.finalUrl), c.expected);
    } else {
      assert.throws(
        () => discoverOpenAjangUrl(c.html, c.finalUrl),
        (error: unknown) => {
          assert.ok(error instanceof ResolverDiscoveryError);
          if (c.forbidInError) {
            for (const secret of c.forbidInError) {
              assert.equal(error.message.includes(secret), false, `Error leaked "${secret}"`);
            }
          }
          return true;
        }
      );
    }
  });
}
