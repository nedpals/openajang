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

## Known URL differences

Both validators reject a missing `//` authority, userinfo, whitespace, control
characters, malformed percent escapes, and ports outside `1` to `65535`. The
Python validator uses `urllib.parse.urlsplit` with RFC 3986 validation, while the
TypeScript validator delegates host and port parsing to the WHATWG `URL`
constructor. These forms differ between the two implementations:

- TypeScript rejects bracketed IPvFuture literals and dotted numeric hosts that
  the WHATWG parser treats as invalid IPv4 addresses, such as
  `https://999.1.1.1/`. Python accepts them as RFC 3986 host syntax.
- TypeScript normalizes hosts with the WHATWG parser, including percent-encoded
  and IDNA forms. Python checks percent-decoded hosts for forbidden host
  characters without normalizing IDNA labels.

The shared corpus omits those cases and uses host forms that both validators
handle the same way.
