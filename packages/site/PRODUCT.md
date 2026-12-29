# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

OpenAjang serves two main audiences through separate tools:

- **Event Builder (`/builder/`):** Volunteer and community event organizers (tech meetups, local communities, small conferences) publishing on static sites or GitHub Pages while keeping their existing registration form (Google Forms, Luma, Eventbrite, or similar).
- **Validate & Inspect (`/validator/`):** Platform, app, and directory developers (event consumers and exporters) testing strict conformance, resilient consumer normalization (`validateForConsumer`), format conversions (Schema.org, JSCalendar, iCalendar), and live consumer display policy (`eventActionPolicy`).

The **Homepage Demo (`/`)** and **Examples (`/examples/`)** act as entry points bridging both audiences.

### Anti-personas

- Organizers expecting a hosted ticketing or RSVP platform (OpenAjang stores no guest lists, processes no payments, and sends no emails).
- End-user attendees browsing for local events (the site has format tools and docs, without a live event directory).

## Product Purpose

OpenAjang is a small JSON format for publishing public events at a URL. It separates event distribution from event management and event discovery so event information stays usable across compatible tools and portable archives without requiring organizers to maintain another listing or join a central service.

## Positioning

Publishers host their own event documents using ordinary web infrastructure, or converter bridges translate existing public pages until an organizer publishes natively. Consumers import a URL directly or discover events through optional directory feeds, registration stays with the organizer's chosen provider, and where an event is managed does not limit which apps can discover it.

## Capabilities and Constraints

- The format and specification are a version 0.1 working draft.
- The site provides the specification, examples, feed guidance, a browser-based event builder, and a browser-based validator. Building and validation run locally in the browser without uploading the event file.
- Optional release-candidate SDK packages exist for TypeScript (`@openajang/core`, `@openajang/resolver`, `@openajang/feeds`) and Python (`openajang`).
- Compatibility requires publishers or separate converter bridges to expose compatible data; the format does not automatically extract events from existing platforms or guarantee adoption or long-term retention on its own.
- Further durable product constraints are undecided.

## Brand Commitments

The name OpenAjang draws on the Indonesian word *ajang*, meaning an event, occasion, or gathering place.

## Evidence on Hand

The repository contains the specification, schema, publishing guidance, and event examples. Example event dates and details have not been rechecked against organizer sites; see `PUBLISHING.md` at the repository root for provenance.

## Product Principles

- Support organizers and developers through tools tailored to each: plain, warm, task-first copy in Event Builder; crisp, spec-accurate technical copy in Validate & Inspect.
- Keep publishing independent and compatible with ordinary web infrastructure.
- Let organizers retain control of registration and published event information.
- Make the format's capabilities and current working-draft status clear.
