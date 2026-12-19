# Conformance corpus

`cases.json` holds event documents that both reference validators must accept or
reject. Each entry has a `name`, a boolean `valid`, and one fixture shape:

- `changes` assigns property paths onto
  `examples/pycon-davao-2026.openajang.json`.
- `raw` passes the exact JSON text through the strict parser before validation.

`tests/test_conformance.py` and `packages/core/tests/conformance.test.ts` read
this file and run every entry. Raw entries are complete documents, so parser
failures show up even when the schema would otherwise accept the decoded object.
Unknown properties and unsupported extension values appear in valid entries to
cover forward compatibility.

## Stable-0.1 URL limitations

Both validators reject a missing `//` authority, userinfo, whitespace, control
characters, malformed or non-UTF-8 percent escapes in hosts, and ports outside
`1` to `65535`. The Python validator uses `urllib.parse.urlsplit` with RFC 3986
validation, while the TypeScript validator delegates host and port parsing to
the WHATWG `URL` constructor. A few host forms still diverge and remain open
limitations for a stable 0.1 contract:

- TypeScript rejects bracketed IPvFuture literals and dotted numeric hosts that
  the WHATWG parser treats as invalid IPv4 addresses, such as
  `https://999.1.1.1/`. Python accepts them as RFC 3986 host syntax.
- TypeScript normalizes hosts with the WHATWG parser, including percent-encoded
  and IDNA forms. Python checks percent-decoded hosts for forbidden host
  characters without normalizing IDNA labels.

The shared corpus covers host forms that both validators handle the same way.
The divergent forms above still need a shared host policy or an explicit
nonblocking decision before 0.1 can be called stable.
