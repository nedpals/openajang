import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  cp,
  readFile,
  readdir,
  writeFile,
  symlink,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { createServer } from "node:http";

const root = process.cwd();
test("build and deployed verification preserve revisions and reject stale data", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openajang-publish-"));
  let server;
  try {
    for (const name of ["build.mjs", "verify.mjs", "event.openajang.json"])
      await cp(join(root, name), join(dir, name));
    await symlink(
      resolve(root, "node_modules"),
      join(dir, "node_modules"),
      "dir",
    );
    const build = () =>
      spawnSync(process.execPath, ["build.mjs"], {
        cwd: dir,
        encoding: "utf8",
      });
    assert.equal(build().status, 0);
    const first = await readFile(
      join(dir, "dist", "event.openajang.json"),
      "utf8",
    );
    const firstHtml = await readFile(join(dir, "dist", "index.html"), "utf8");
    assert.ok(
      firstHtml.includes(
        '<meta property="og:title" content="Community Build Night, November 2026">',
      ),
    );
    assert.ok(
      firstHtml.includes(
        '<meta property="og:url" content="https://community.example.org/events/build-night-2026-11">',
      ),
    );
    assert.ok(
      firstHtml.includes(
        '<link rel="canonical" href="https://community.example.org/events/build-night-2026-11">',
      ),
    );
    assert.match(firstHtml, /<meta property="og:description" content="[^"]*2026-11-14T18:00:00\+08:00/);
    assert.doesNotMatch(firstHtml, /og:image/);
    assert.equal(build().status, 0);
    assert.equal(
      await readFile(join(dir, "dist", "event.openajang.json"), "utf8"),
      first,
    );
    assert.equal(await readFile(join(dir, "dist", "index.html"), "utf8"), firstHtml);
    const event = JSON.parse(first);
    event.location.physical.name = "New venue";
    event.co_organizers = [{ name: "Partner Guild" }];
    event.image = {
      url: "https://community.example.org/images/build-night.png",
      alt: 'Poster "November" <script>',
      width: 1200,
      height: 630,
    };
    event.updated_at = "2026-10-29T10:00:00Z";
    await writeFile(join(dir, "event.openajang.json"), JSON.stringify(event));
    assert.equal(build().status, 0);
    const venueHtml = await readFile(join(dir, "dist", "index.html"), "utf8");
    assert.match(venueHtml, /New venue/);
    assert.match(venueHtml, /<strong>Co-organizers:<\/strong> Partner Guild/);
    assert.ok(
      venueHtml.includes(
        '<meta property="og:image" content="https://community.example.org/images/build-night.png">',
      ),
    );
    assert.ok(
      venueHtml.includes(
        '<meta property="og:image:alt" content="Poster &quot;November&quot; &lt;script&gt;">',
      ),
    );
    event.title = "Community Build Night, December 2026";
    event.starts_at = "2026-12-05T18:00:00+08:00";
    event.ends_at = "2026-12-05T20:00:00+08:00";
    event.updated_at = "2026-10-30T09:00:00Z";
    await writeFile(join(dir, "event.openajang.json"), JSON.stringify(event));
    assert.equal(build().status, 0);
    assert.deepEqual(await readdir(join(dir, "dist")), [
      "event.openajang.json",
      "index.html",
    ]);
    const renamedHtml = await readFile(join(dir, "dist", "index.html"), "utf8");
    assert.match(renamedHtml, /Community Build Night, December 2026/);
    assert.match(renamedHtml, /2026-12-05T18:00:00\+08:00/);
    assert.ok(
      renamedHtml.includes(
        'rel="alternate" type="application/vnd.openajang+json" href="./event.openajang.json"',
      ),
    );
    const renamedBytes = await readFile(
      join(dir, "dist", "event.openajang.json"),
      "utf8",
    );
    assert.equal(build().status, 0);
    assert.equal(
      await readFile(join(dir, "dist", "event.openajang.json"), "utf8"),
      renamedBytes,
    );
    assert.equal(await readFile(join(dir, "dist", "index.html"), "utf8"), renamedHtml);
    assert.deepEqual(await readdir(join(dir, "dist")), [
      "event.openajang.json",
      "index.html",
    ]);
    event.starts_at = "2026-12-05";
    event.ends_at = "2026-12-06";
    event.time_zone = "Asia/Manila";
    event.location = {
      type: "virtual",
      virtual: {
        status: "tentative",
        platform: "Livestream",
        instructions: "Link will be posted before the session.\n\nNo account required.",
      },
    };
    event.updated_at = "2026-10-30T09:30:00Z";
    await writeFile(join(dir, "event.openajang.json"), JSON.stringify(event));
    assert.equal(build().status, 0);
    const dateOnlyHtml = await readFile(join(dir, "dist", "index.html"), "utf8");
    assert.match(
      dateOnlyHtml,
      /<meta property="og:description" content="2026-12-05 to 2026-12-06 \(hours not published\)/,
    );
    assert.match(dateOnlyHtml, /<strong>Where:<\/strong> Livestream \(tentative\)/);
    assert.match(
      dateOnlyHtml,
      /<p>Link will be posted before the session\.<\/p><p>No account required\.<\/p>/,
    );
    assert.doesNotMatch(dateOnlyHtml, /00:00|midnight/i);
    event.status = "cancelled";
    event.updated_at = "2026-10-30T10:00:00Z";
    await writeFile(join(dir, "event.openajang.json"), JSON.stringify(event));
    assert.equal(build().status, 0);
    const html = await readFile(join(dir, "dist", "index.html"), "utf8");
    assert.match(html, /cancelled/);
    assert.ok(
      html.includes(
        '<meta property="og:title" content="Cancelled: Community Build Night, December 2026">',
      ),
    );
    assert.doesNotMatch(
      html,
      /href="https:\/\/community\.example\.org\/events\/build-night-2026-11\/register"/,
    );
    assert.equal(
      JSON.parse(
        await readFile(join(dir, "dist", "event.openajang.json"), "utf8"),
      ).id,
      event.id,
    );
    server = createServer(async (req, res) => {
      const file = req.url === "/" ? "index.html" : "event.openajang.json";
      res.setHeader(
        "Content-Type",
        file.endsWith(".json") ? "application/json" : "text/html",
      );
      res.end(await readFile(join(dir, "dist", file)));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const verify = () =>
      new Promise((resolve) => {
        const child = spawn(
          process.execPath,
          ["verify.mjs", `http://127.0.0.1:${server.address().port}/`],
          { cwd: dir, stdio: "ignore" },
        );
        child.on("exit", resolve);
      });
    assert.equal(await verify(), 0);
    event.title = "Updated locally only";
    await writeFile(join(dir, "event.openajang.json"), JSON.stringify(event));
    assert.notEqual(await verify(), 0);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
