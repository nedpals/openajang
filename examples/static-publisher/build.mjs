import { readFile, mkdir, writeFile } from "node:fs/promises";
import { parseJsonStrict, validateSafe } from "@openajang/core";
import { registrationAction } from "@openajang/core/adapters";

const source = await readFile("event.openajang.json", "utf8");
const result = validateSafe(parseJsonStrict(source));
if (!result.valid) {
  for (const error of result.errors)
    console.error(`${error.path || "/"}: ${error.message}`);
  process.exit(1);
}
const e = result.event;
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const normalizeText = (s) =>
  typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "";
const truncateText = (text, maxLength = 240) => {
  if (text.length <= maxLength) return text;
  const slice = text.slice(0, maxLength - 3);
  const lastSpace = slice.lastIndexOf(" ");
  const cut =
    lastSpace >= Math.floor(maxLength * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[\s,.;:]+$/, "")}...`;
};
const safeUrl = (s) => {
  if (typeof s !== "string") return "";
  try {
    const u = new URL(s);
    return ["http:", "https:"].includes(u.protocol) ? u.href : "";
  } catch {
    return "";
  }
};
const renderParagraphs = (value) =>
  String(value ?? "")
    .split(/\r?\n\r?\n/)
    .map((part) => `<p>${esc(part)}</p>`)
    .join("");
const openGraphTitle = (event) => {
  const base = normalizeText(event.title) || "Untitled event";
  if (event.status === "cancelled" && !/^cancelled\s*:/i.test(base))
    return `Cancelled: ${base}`;
  if (event.status === "postponed" && !/^postponed\s*:/i.test(base))
    return `Postponed: ${base}`;
  return base;
};
const openGraphDescription = (event) => {
  const rawStart =
    typeof event.starts_at === "string" ? event.starts_at.trim() : "";
  const rawEnd = typeof event.ends_at === "string" ? event.ends_at.trim() : "";
  const isDateOnly = /^\d{4}-\d\d-\d\d$/.test(rawStart);
  const datePart = rawStart
    ? `${rawStart}${rawEnd ? ` to ${rawEnd}` : ""}${isDateOnly ? " (hours not published)" : ""}`
    : "";
  let schedulePart = datePart;
  if (event.status === "postponed")
    schedulePart = datePart
      ? `Postponed (was planned for ${datePart}, unconfirmed)`
      : "Postponed (new date unconfirmed)";
  else if (event.status === "cancelled")
    schedulePart = datePart ? `Cancelled (${datePart})` : "Cancelled";
  else if (event.status === "completed")
    schedulePart = datePart ? `Completed (${datePart})` : "Completed";
  else if (event.status === "rescheduled")
    schedulePart = datePart ? `Rescheduled (${datePart})` : "Rescheduled";
  const body =
    normalizeText(event.summary) ||
    normalizeText(event.description) ||
    normalizeText(event.status_note);
  return truncateText(
    [schedulePart, body].filter(Boolean).join(". ") || openGraphTitle(event),
    240,
  );
};
const renderOpenGraphMeta = (event) => {
  const title = openGraphTitle(event);
  const description = openGraphDescription(event);
  const tags = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta name="description" content="${esc(description)}">`,
  ];
  const canonicalUrl = safeUrl(event.url);
  if (canonicalUrl) {
    tags.push(`<meta property="og:url" content="${esc(canonicalUrl)}">`);
    tags.push(`<link rel="canonical" href="${esc(canonicalUrl)}">`);
  }
  const imageUrl = safeUrl(event.image?.url);
  if (imageUrl) {
    tags.push(`<meta property="og:image" content="${esc(imageUrl)}">`);
    const alt = normalizeText(event.image?.alt);
    if (alt)
      tags.push(`<meta property="og:image:alt" content="${esc(alt)}">`);
    if (Number.isInteger(event.image?.width) && event.image.width > 0)
      tags.push(
        `<meta property="og:image:width" content="${esc(event.image.width)}">`,
      );
    if (Number.isInteger(event.image?.height) && event.image.height > 0)
      tags.push(
        `<meta property="og:image:height" content="${esc(event.image.height)}">`,
      );
  }
  return tags.join("\n");
};
const virtualText = (virtual = {}) => {
  const suffix =
    virtual.status === "tentative"
      ? " (tentative)"
      : virtual.status === "to_be_announced"
        ? " (to be announced)"
        : "";
  const label = virtual.platform ? String(virtual.platform) : "Online event";
  const href = safeUrl(virtual.url);
  if (href)
    return `<a href="${esc(href)}" rel="noopener noreferrer">${esc(label)}</a>${suffix}`;
  if (virtual.status === "to_be_announced")
    return virtual.platform
      ? `${esc(virtual.platform)} (to be announced)`
      : "Online details to be announced";
  if (virtual.instructions) return `${esc(label)}${suffix}`;
  return "Online details to be announced";
};
const action = registrationAction(e);
const physical = e.location.physical || {};
const virtual = e.location.virtual || {};
const venue = [physical.name, physical.address?.locality]
  .filter(Boolean)
  .map(esc)
  .join(", ");
const venueStatus =
  physical.status === "tentative"
    ? " (tentative)"
    : physical.status === "to_be_announced" && venue
      ? " (to be announced)"
      : "";
const locationParts = [];
if (e.location.type !== "virtual")
  locationParts.push(`${venue || "Venue to be announced"}${venueStatus}`);
if (e.location.type !== "physical") locationParts.push(virtualText(virtual));
const location = locationParts.join(" · ") || "See event details";
const coOrganizers = Array.isArray(e.co_organizers)
  ? e.co_organizers
      .map((party) =>
        party && typeof party.name === "string" ? party.name.trim() : "",
      )
      .filter(Boolean)
      .map(esc)
  : [];
const whenLabel =
  e.status === "postponed" ? "Was planned for (unconfirmed)" : "When";
const meta = renderOpenGraphMeta(e);
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(openGraphTitle(e))}</title>
${meta}
<link rel="alternate" type="application/vnd.openajang+json" href="./event.openajang.json">
<style>body{font:1rem/1.6 system-ui,sans-serif;max-width:42rem;margin:3rem auto;padding:0 1rem}a{color:#075a9e}p{white-space:pre-wrap}</style>
</head><body><main><h1>${esc(e.title)}</h1>
<p><strong>Status:</strong> ${esc(e.status)}${e.status_note ? `: ${esc(e.status_note)}` : ""}</p>
<p><strong>${whenLabel}:</strong> ${esc(e.starts_at)}${e.ends_at ? ` to ${esc(e.ends_at)}` : ""}${!/^\d{4}-\d\d-\d\dT/.test(e.starts_at) ? " (hours not published)" : ""}</p>
<p><strong>Where:</strong> ${location}</p><p><strong>Organizer:</strong> ${esc(e.organizer.name)}</p>
${coOrganizers.length ? `<p><strong>Co-organizers:</strong> ${coOrganizers.join(", ")}</p>` : ""}
${e.summary ? `<p>${esc(e.summary)}</p>` : ""}${e.description ? renderParagraphs(e.description) : ""}
${physical.instructions && e.location.type !== "virtual" ? renderParagraphs(physical.instructions) : ""}
${virtual.instructions && e.location.type !== "physical" ? renderParagraphs(virtual.instructions) : ""}
${action && safeUrl(action.url) ? `<p><a href="${esc(safeUrl(action.url))}">${esc(action.label)}</a></p>` : ""}
<p><a href="./event.openajang.json">Event data</a></p></main></body></html>\n`;
await mkdir("dist", { recursive: true });
await writeFile("dist/index.html", html);
await writeFile("dist/event.openajang.json", source);
console.log("Built dist/index.html and dist/event.openajang.json");
