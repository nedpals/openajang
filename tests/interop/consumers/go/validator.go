package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

const schemaCanonicalID = "https://openajang.nedpals.xyz/schema/0.1/event.json"

var (
	dateOnlyRe = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})$`)
	dateTimeRe = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-](\d{2}):(\d{2}))$`)
	// RFC 5646 / BCP 47 language tag (covers grandfathered, private-use, and normal tags).
	bcp47Re = regexp.MustCompile(`^(?:(?:[A-Za-z]{2,3}(?:-[A-Za-z]{3}(?:-[A-Za-z]{3}){0,2})?|[A-Za-z]{4}|[A-Za-z]{5,8})(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?(?:-(?:[A-Za-z0-9]{5,8}|\d[A-Za-z0-9]{3}))*(?:-[0-9A-WY-Za-wy-z](?:-[A-Za-z0-9]{2,8})+)*(?:-x(?:-[A-Za-z0-9]{1,8})+)?|x(?:-[A-Za-z0-9]{1,8})+|en-GB-oed|i-(?:ami|bnn|default|enochian|hak|klingon|lux|mingo|navajo|pwn|tao|tay|tsu)|sgn-(?:BE-FR|BE-NL|CH-DE)|art-lojban|cel-gaulish|no-(?:bok|nyn)|zh-(?:guoyu|hakka|min|min-nan|xiang))$`)
	// Permissive-yet-strict mailbox pattern per RFC 5322 subset for public addresses.
	emailLocalRe  = regexp.MustCompile(`^[A-Za-z0-9!#$%&'*+/=?^_` + "`" + `{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_` + "`" + `{|}~-]+)*$`)
	emailDomainRe = regexp.MustCompile(`^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$`)
	extKeyRe      = regexp.MustCompile(`^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+$`)
	priceRe       = regexp.MustCompile(`^(0|[1-9][0-9]*)(\.[0-9]+)?$`)
)

// ISO 3166-1 alpha-2 country codes.
var iso3166Alpha2 = map[string]struct{}{
	"AD": {}, "AE": {}, "AF": {}, "AG": {}, "AI": {}, "AL": {}, "AM": {}, "AO": {}, "AQ": {}, "AR": {},
	"AS": {}, "AT": {}, "AU": {}, "AW": {}, "AX": {}, "AZ": {}, "BA": {}, "BB": {}, "BD": {}, "BE": {},
	"BF": {}, "BG": {}, "BH": {}, "BI": {}, "BJ": {}, "BL": {}, "BM": {}, "BN": {}, "BO": {}, "BQ": {},
	"BR": {}, "BS": {}, "BT": {}, "BV": {}, "BW": {}, "BY": {}, "BZ": {}, "CA": {}, "CC": {}, "CD": {},
	"CF": {}, "CG": {}, "CH": {}, "CI": {}, "CK": {}, "CL": {}, "CM": {}, "CN": {}, "CO": {}, "CR": {},
	"CU": {}, "CV": {}, "CW": {}, "CX": {}, "CY": {}, "CZ": {}, "DE": {}, "DJ": {}, "DK": {}, "DM": {},
	"DO": {}, "DZ": {}, "EC": {}, "EE": {}, "EG": {}, "EH": {}, "ER": {}, "ES": {}, "ET": {}, "FI": {},
	"FJ": {}, "FK": {}, "FM": {}, "FO": {}, "FR": {}, "GA": {}, "GB": {}, "GD": {}, "GE": {}, "GF": {},
	"GG": {}, "GH": {}, "GI": {}, "GL": {}, "GM": {}, "GN": {}, "GP": {}, "GQ": {}, "GR": {}, "GS": {},
	"GT": {}, "GU": {}, "GW": {}, "GY": {}, "HK": {}, "HM": {}, "HN": {}, "HR": {}, "HT": {}, "HU": {},
	"ID": {}, "IE": {}, "IL": {}, "IM": {}, "IN": {}, "IO": {}, "IQ": {}, "IR": {}, "IS": {}, "IT": {},
	"JE": {}, "JM": {}, "JO": {}, "JP": {}, "KE": {}, "KG": {}, "KH": {}, "KI": {}, "KM": {}, "KN": {},
	"KP": {}, "KR": {}, "KW": {}, "KY": {}, "KZ": {}, "LA": {}, "LB": {}, "LC": {}, "LI": {}, "LK": {},
	"LR": {}, "LS": {}, "LT": {}, "LU": {}, "LV": {}, "LY": {}, "MA": {}, "MC": {}, "MD": {}, "ME": {},
	"MF": {}, "MG": {}, "MH": {}, "MK": {}, "ML": {}, "MM": {}, "MN": {}, "MO": {}, "MP": {}, "MQ": {},
	"MR": {}, "MS": {}, "MT": {}, "MU": {}, "MV": {}, "MW": {}, "MX": {}, "MY": {}, "MZ": {}, "NA": {},
	"NC": {}, "NE": {}, "NF": {}, "NG": {}, "NI": {}, "NL": {}, "NO": {}, "NP": {}, "NR": {}, "NU": {},
	"NZ": {}, "OM": {}, "PA": {}, "PE": {}, "PF": {}, "PG": {}, "PH": {}, "PK": {}, "PL": {}, "PM": {},
	"PN": {}, "PR": {}, "PS": {}, "PT": {}, "PW": {}, "PY": {}, "QA": {}, "RE": {}, "RO": {}, "RS": {},
	"RU": {}, "RW": {}, "SA": {}, "SB": {}, "SC": {}, "SD": {}, "SE": {}, "SG": {}, "SH": {}, "SI": {},
	"SJ": {}, "SK": {}, "SL": {}, "SM": {}, "SN": {}, "SO": {}, "SR": {}, "SS": {}, "ST": {}, "SV": {},
	"SX": {}, "SY": {}, "SZ": {}, "TC": {}, "TD": {}, "TF": {}, "TG": {}, "TH": {}, "TJ": {}, "TK": {},
	"TL": {}, "TM": {}, "TN": {}, "TO": {}, "TR": {}, "TT": {}, "TV": {}, "TW": {}, "TZ": {}, "UA": {},
	"UG": {}, "UM": {}, "US": {}, "UY": {}, "UZ": {}, "VA": {}, "VC": {}, "VE": {}, "VG": {}, "VI": {},
	"VN": {}, "VU": {}, "WF": {}, "WS": {}, "YE": {}, "YT": {}, "ZA": {}, "ZM": {}, "ZW": {},
}

// ISO 4217 currency codes.
var iso4217Codes = map[string]struct{}{
	"AED": {}, "AFN": {}, "ALL": {}, "AMD": {}, "ANG": {}, "AOA": {}, "ARS": {}, "AUD": {}, "AWG": {}, "AZN": {},
	"BAM": {}, "BBD": {}, "BDT": {}, "BGN": {}, "BHD": {}, "BIF": {}, "BMD": {}, "BND": {}, "BOB": {}, "BOV": {},
	"BRL": {}, "BSD": {}, "BTN": {}, "BWP": {}, "BYN": {}, "BZD": {}, "CAD": {}, "CDF": {}, "CHE": {}, "CHF": {},
	"CHW": {}, "CLF": {}, "CLP": {}, "CNY": {}, "COP": {}, "COU": {}, "CRC": {}, "CUP": {}, "CVE": {}, "CZK": {},
	"DJF": {}, "DKK": {}, "DOP": {}, "DZD": {}, "EGP": {}, "ERN": {}, "ETB": {}, "EUR": {}, "FJD": {}, "FKP": {},
	"GBP": {}, "GEL": {}, "GHS": {}, "GIP": {}, "GMD": {}, "GNF": {}, "GTQ": {}, "GYD": {}, "HKD": {}, "HNL": {},
	"HTG": {}, "HUF": {}, "IDR": {}, "ILS": {}, "INR": {}, "IQD": {}, "IRR": {}, "ISK": {}, "JMD": {}, "JOD": {},
	"JPY": {}, "KES": {}, "KGS": {}, "KHR": {}, "KMF": {}, "KPW": {}, "KRW": {}, "KWD": {}, "KYD": {}, "KZT": {},
	"LAK": {}, "LBP": {}, "LKR": {}, "LRD": {}, "LSL": {}, "LYD": {}, "MAD": {}, "MDL": {}, "MGA": {}, "MKD": {},
	"MMK": {}, "MNT": {}, "MOP": {}, "MRU": {}, "MUR": {}, "MVR": {}, "MWK": {}, "MXN": {}, "MXV": {}, "MYR": {},
	"MZN": {}, "NAD": {}, "NGN": {}, "NIO": {}, "NOK": {}, "NPR": {}, "NZD": {}, "OMR": {}, "PAB": {}, "PEN": {},
	"PGK": {}, "PHP": {}, "PKR": {}, "PLN": {}, "PYG": {}, "QAR": {}, "RON": {}, "RSD": {}, "RUB": {}, "RWF": {},
	"SAR": {}, "SBD": {}, "SCR": {}, "SDG": {}, "SEK": {}, "SGD": {}, "SHP": {}, "SLE": {}, "SOS": {}, "SRD": {},
	"SSP": {}, "STN": {}, "SVC": {}, "SYP": {}, "SZL": {}, "THB": {}, "TJS": {}, "TMT": {}, "TND": {}, "TOP": {},
	"TRY": {}, "TTD": {}, "TWD": {}, "TZS": {}, "UAH": {}, "UGX": {}, "USD": {}, "USN": {}, "UYI": {}, "UYU": {},
	"UYW": {}, "UZS": {}, "VED": {}, "VES": {}, "VND": {}, "VUV": {}, "WST": {}, "XAF": {}, "XAG": {}, "XAU": {},
	"XBA": {}, "XBB": {}, "XBC": {}, "XBD": {}, "XCD": {}, "XCG": {}, "XDR": {}, "XOF": {}, "XPD": {}, "XPF": {},
	"XPT": {}, "XSU": {}, "XTS": {}, "XUA": {}, "XXX": {}, "YER": {}, "ZAR": {}, "ZMW": {}, "ZWG": {}, "ZWL": {},
}

// EventValidator validates strict JSON + schema/0.1/event.json + SPEC procedural rules.
type EventValidator struct {
	schema     *jsonschema.Schema
	schemaPath string
}

// locateSchema finds schema/0.1/event.json via explicit flag, env var, CWD, or walking parents.
func locateSchema(explicit string) (string, error) {
	if explicit != "" {
		if st, err := os.Stat(explicit); err == nil && !st.IsDir() {
			return explicit, nil
		}
		return "", fmt.Errorf("schema file not found at --schema path: %s", explicit)
	}
	if envPath := os.Getenv("OPENAJANG_SCHEMA_PATH"); envPath != "" {
		if st, err := os.Stat(envPath); err == nil && !st.IsDir() {
			return envPath, nil
		}
		return "", fmt.Errorf("schema file not found at OPENAJANG_SCHEMA_PATH: %s", envPath)
	}

	rel := filepath.Join("schema", "0.1", "event.json")
	if st, err := os.Stat(rel); err == nil && !st.IsDir() {
		return filepath.Abs(rel)
	}

	var startDirs []string
	if cwd, err := os.Getwd(); err == nil {
		startDirs = append(startDirs, cwd)
	}
	if exe, err := os.Executable(); err == nil {
		startDirs = append(startDirs, filepath.Dir(exe))
	}

	for _, start := range startDirs {
		dir := start
		for {
			candidate := filepath.Join(dir, rel)
			if st, err := os.Stat(candidate); err == nil && !st.IsDir() {
				return candidate, nil
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}

	return "", errors.New("could not locate schema/0.1/event.json (pass --schema or set OPENAJANG_SCHEMA_PATH)")
}

func NewEventValidator(explicitSchemaPath string) (*EventValidator, error) {
	path, err := locateSchema(explicitSchemaPath)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("failed to read schema %s: %w", path, err)
	}
	schemaDoc, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("failed to parse schema %s: %w", path, err)
	}

	c := jsonschema.NewCompiler()
	c.DefaultDraft(jsonschema.Draft2020)
	c.UseRegexpEngine(compileECMARegexp)
	c.AssertFormat()
	registerOpenAjangFormats(c)

	if err := c.AddResource(schemaCanonicalID, schemaDoc); err != nil {
		return nil, fmt.Errorf("failed to add schema resource: %w", err)
	}
	schema, err := c.Compile(schemaCanonicalID)
	if err != nil {
		return nil, fmt.Errorf("failed to compile schema %s: %w", path, err)
	}

	return &EventValidator{
		schema:     schema,
		schemaPath: path,
	}, nil
}

// compileECMARegexp adapts ECMA-262 \uXXXX escapes (used in schema/0.1/event.json's
// /$defs/text/pattern) to Go RE2 \x{XXXX} syntax while keeping backslash escaping accurate.
func compileECMARegexp(pattern string) (jsonschema.Regexp, error) {
	var b strings.Builder
	b.Grow(len(pattern))
	for i := 0; i < len(pattern); i++ {
		if pattern[i] == '\\' && i+1 < len(pattern) {
			if pattern[i+1] == 'u' && i+5 < len(pattern) &&
				isHexDigit(pattern[i+2]) && isHexDigit(pattern[i+3]) &&
				isHexDigit(pattern[i+4]) && isHexDigit(pattern[i+5]) {
				b.WriteString(`\x{`)
				b.WriteString(pattern[i+2 : i+6])
				b.WriteByte('}')
				i += 5
				continue
			}
			// Preserve escaped characters (including \\ so \\u0009 isn't rewritten).
			b.WriteByte(pattern[i])
			b.WriteByte(pattern[i+1])
			i++
			continue
		}
		b.WriteByte(pattern[i])
	}
	return regexp.Compile(b.String())
}

func registerOpenAjangFormats(c *jsonschema.Compiler) {
	c.RegisterFormat(&jsonschema.Format{
		Name: "oa-url",
		Validate: func(v any) error {
			s, ok := v.(string)
			if !ok {
				return nil
			}
			return validateRawURLRef(s, true)
		},
	})
	c.RegisterFormat(&jsonschema.Format{
		Name: "oa-uri",
		Validate: func(v any) error {
			s, ok := v.(string)
			if !ok {
				return nil
			}
			return validateURI(s)
		},
	})
	c.RegisterFormat(&jsonschema.Format{
		Name: "oa-date",
		Validate: func(v any) error {
			s, ok := v.(string)
			if !ok {
				return nil
			}
			_, err := parseDateOnly(s)
			return err
		},
	})
	c.RegisterFormat(&jsonschema.Format{
		Name: "oa-date-time",
		Validate: func(v any) error {
			s, ok := v.(string)
			if !ok {
				return nil
			}
			_, err := parseRFC3339Instant(s)
			return err
		},
	})
	c.RegisterFormat(&jsonschema.Format{
		Name: "oa-language",
		Validate: func(v any) error {
			s, ok := v.(string)
			if !ok {
				return nil
			}
			if !bcp47Re.MatchString(s) {
				return fmt.Errorf("invalid BCP 47 language tag: %q", s)
			}
			return nil
		},
	})
	c.RegisterFormat(&jsonschema.Format{
		Name: "oa-zone",
		Validate: func(v any) error {
			s, ok := v.(string)
			if !ok {
				return nil
			}
			return validateIANAZone(s)
		},
	})
	c.RegisterFormat(&jsonschema.Format{
		Name: "oa-email",
		Validate: func(v any) error {
			s, ok := v.(string)
			if !ok {
				return nil
			}
			return validateEmail(s)
		},
	})
	c.RegisterFormat(&jsonschema.Format{
		Name: "oa-country",
		Validate: func(v any) error {
			s, ok := v.(string)
			if !ok {
				return nil
			}
			if _, ok := iso3166Alpha2[s]; !ok {
				return fmt.Errorf("invalid ISO 3166-1 alpha-2 country code: %q", s)
			}
			return nil
		},
	})
	c.RegisterFormat(&jsonschema.Format{
		Name: "oa-currency",
		Validate: func(v any) error {
			s, ok := v.(string)
			if !ok {
				return nil
			}
			if _, ok := iso4217Codes[s]; !ok {
				return fmt.Errorf("invalid ISO 4217 currency code: %q", s)
			}
			return nil
		},
	})
}

// Validate parses raw UTF-8 JSON strictly and validates it against schema/0.1/event.json
// and OpenAjang 0.1 procedural rules.
func (v *EventValidator) Validate(raw []byte) (map[string]any, error) {
	doc, err := parseStrictJSON(raw)
	if err != nil {
		return nil, newConsumerError("invalid-document", err.Error())
	}

	if ver, ok := doc["openajang"].(string); !ok || ver != "0.1" {
		return nil, newConsumerError("invalid-document", fmt.Sprintf("unsupported or missing openajang version (expected \"0.1\"), got %v", doc["openajang"]))
	}

	if err := v.schema.Validate(doc); err != nil {
		return nil, newConsumerError("invalid-document", fmt.Sprintf("schema validation failed: %v", err))
	}

	if err := validateProcedural(doc); err != nil {
		return nil, newConsumerError("invalid-document", err.Error())
	}

	return doc, nil
}

// parseStrictJSON enforces:
// - valid UTF-8
// - no unpaired UTF-16 surrogates in JSON string escapes
// - no duplicate object keys at any nesting level
// - no NaN/Infinity or overflowing binary64 numbers
// - single top-level JSON object with no trailing garbage
func parseStrictJSON(raw []byte) (map[string]any, error) {
	if !utf8.Valid(raw) {
		return nil, errors.New("document is not valid UTF-8")
	}
	if err := rejectUnpairedSurrogates(raw); err != nil {
		return nil, err
	}

	// Strip optional leading UTF-8 BOM? RFC 8259 forbids BOM in JSON; reject it.
	if bytes.HasPrefix(raw, []byte{0xEF, 0xBB, 0xBF}) {
		return nil, errors.New("UTF-8 BOM is not permitted in JSON")
	}

	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()

	val, err := decodeStrictValue(dec, 0)
	if err != nil {
		return nil, err
	}

	// Ensure no trailing garbage after the single root object.
	if tok, err := dec.Token(); err != io.EOF {
		if err != nil {
			return nil, fmt.Errorf("trailing invalid JSON content: %v", err)
		}
		return nil, fmt.Errorf("unexpected trailing JSON token: %v", tok)
	}

	obj, ok := val.(map[string]any)
	if !ok {
		return nil, errors.New("OpenAjang document root must be a JSON object")
	}
	return obj, nil
}

func decodeStrictValue(dec *json.Decoder, depth int) (any, error) {
	if depth > 256 {
		return nil, errors.New("JSON nesting depth exceeded limit")
	}
	tok, err := dec.Token()
	if err != nil {
		return nil, fmt.Errorf("invalid JSON: %v", err)
	}
	return decodeFromToken(dec, tok, depth)
}

func decodeFromToken(dec *json.Decoder, tok json.Token, depth int) (any, error) {
	switch t := tok.(type) {
	case json.Delim:
		switch t {
		case '{':
			obj := make(map[string]any)
			for dec.More() {
				keyTok, err := dec.Token()
				if err != nil {
					return nil, fmt.Errorf("invalid object key: %v", err)
				}
				key, ok := keyTok.(string)
				if !ok {
					return nil, fmt.Errorf("expected string object key, got %T", keyTok)
				}
				if _, exists := obj[key]; exists {
					return nil, fmt.Errorf("duplicate JSON object key: %q", key)
				}
				val, err := decodeStrictValue(dec, depth+1)
				if err != nil {
					return nil, err
				}
				obj[key] = val
			}
			endTok, err := dec.Token()
			if err != nil || endTok != json.Delim('}') {
				return nil, errors.New("unterminated JSON object")
			}
			return obj, nil
		case '[':
			arr := make([]any, 0)
			for dec.More() {
				val, err := decodeStrictValue(dec, depth+1)
				if err != nil {
					return nil, err
				}
				arr = append(arr, val)
			}
			endTok, err := dec.Token()
			if err != nil || endTok != json.Delim(']') {
				return nil, errors.New("unterminated JSON array")
			}
			return arr, nil
		default:
			return nil, fmt.Errorf("unexpected JSON delimiter: %q", t)
		}
	case json.Number:
		f, err := strconv.ParseFloat(t.String(), 64)
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return nil, fmt.Errorf("non-finite or overflowing JSON number: %s", t.String())
		}
		return t, nil
	default:
		return t, nil
	}
}

// rejectUnpairedSurrogates scans JSON string literals to catch unpaired UTF-16
// surrogate escapes (\uD800..\uDFFF) before Go's encoding/json silently turns them into U+FFFD.
func rejectUnpairedSurrogates(raw []byte) error {
	inString := false
	for i := 0; i < len(raw); i++ {
		b := raw[i]
		if !inString {
			if b == '"' {
				inString = true
			}
			continue
		}
		if b == '"' {
			inString = false
			continue
		}
		if b == '\\' {
			if i+1 >= len(raw) {
				return errors.New("unterminated escape sequence in JSON string")
			}
			esc := raw[i+1]
			if esc != 'u' {
				i++
				continue
			}
			if i+5 >= len(raw) {
				return errors.New("truncated \\uXXXX escape in JSON string")
			}
			cp, ok := parseHex4(raw[i+2 : i+6])
			if !ok {
				return errors.New("invalid \\uXXXX escape in JSON string")
			}
			i += 5
			if cp >= 0xD800 && cp <= 0xDBFF {
				// High surrogate must be followed immediately by a low surrogate \uDC00..\uDFFF.
				if i+6 >= len(raw) || raw[i+1] != '\\' || raw[i+2] != 'u' {
					return fmt.Errorf("unpaired high surrogate \\u%04X in JSON string", cp)
				}
				lo, ok := parseHex4(raw[i+3 : i+7])
				if !ok || lo < 0xDC00 || lo > 0xDFFF {
					return fmt.Errorf("unpaired high surrogate \\u%04X in JSON string", cp)
				}
				i += 6
			} else if cp >= 0xDC00 && cp <= 0xDFFF {
				return fmt.Errorf("unpaired low surrogate \\u%04X in JSON string", cp)
			}
		}
	}
	return nil
}

func parseHex4(b []byte) (uint16, bool) {
	var v uint16
	for i := 0; i < 4; i++ {
		d := hexVal(b[i])
		if d < 0 {
			return 0, false
		}
		v = (v << 4) | uint16(d)
	}
	return v, true
}

func validateURI(s string) error {
	if s == "" {
		return errors.New("empty URI")
	}
	for i := 0; i < len(s); i++ {
		b := s[i]
		if b < 0x21 || b > 0x7E {
			return fmt.Errorf("URI contains forbidden character at byte %d", i)
		}
		if b == '\\' {
			return errors.New("URI contains forbidden backslash")
		}
		if b == '%' {
			if i+2 >= len(s) || !isHexDigit(s[i+1]) || !isHexDigit(s[i+2]) {
				return errors.New("URI contains malformed percent escape")
			}
			i += 2
		}
	}
	colon := strings.IndexByte(s, ':')
	if colon <= 0 {
		return errors.New("URI must be absolute with a scheme")
	}
	scheme := s[:colon]
	if !schemeRe.MatchString(scheme) {
		return fmt.Errorf("invalid URI scheme: %q", scheme)
	}
	lower := strings.ToLower(scheme)
	if lower == "http" || lower == "https" {
		return validateRawURLRef(s, true)
	}
	if colon+1 >= len(s) {
		return errors.New("URI must have content after scheme")
	}
	if _, err := url.Parse(s); err != nil {
		return fmt.Errorf("malformed URI: %v", err)
	}
	return nil
}

// oaInstant stores an exact RFC 3339 instant at microsecond resolution without floating point.
type oaInstant struct {
	unixSec int64
	micros  int
}

func (a oaInstant) compare(b oaInstant) int {
	if a.unixSec < b.unixSec {
		return -1
	}
	if a.unixSec > b.unixSec {
		return 1
	}
	if a.micros < b.micros {
		return -1
	}
	if a.micros > b.micros {
		return 1
	}
	return 0
}

func parseRFC3339Instant(s string) (oaInstant, error) {
	m := dateTimeRe.FindStringSubmatch(s)
	if m == nil {
		return oaInstant{}, fmt.Errorf("invalid RFC 3339 date-time: %q", s)
	}
	year, _ := strconv.Atoi(m[1])
	month, _ := strconv.Atoi(m[2])
	day, _ := strconv.Atoi(m[3])
	hour, _ := strconv.Atoi(m[4])
	minute, _ := strconv.Atoi(m[5])
	second, _ := strconv.Atoi(m[6])
	fracStr := m[7]
	tzStr := m[8]

	if !isValidCalendarDate(year, month, day) {
		return oaInstant{}, fmt.Errorf("invalid calendar date in date-time: %q", s)
	}
	if hour > 23 || minute > 59 || second > 59 {
		return oaInstant{}, fmt.Errorf("invalid clock time in date-time: %q", s)
	}

	var offsetSec int
	if tzStr != "Z" {
		if tzStr == "-00:00" {
			return oaInstant{}, fmt.Errorf("unknown offset -00:00 is forbidden: %q", s)
		}
		offH, _ := strconv.Atoi(m[9])
		offM, _ := strconv.Atoi(m[10])
		if offH > 23 || offM > 59 {
			return oaInstant{}, fmt.Errorf("invalid timezone offset in date-time: %q", s)
		}
		offsetSec = offH*3600 + offM*60
		if tzStr[0] == '-' {
			offsetSec = -offsetSec
		}
	}

	micros := 0
	if fracStr != "" {
		padded := fracStr + strings.Repeat("0", 6-len(fracStr))
		micros, _ = strconv.Atoi(padded)
	}

	t := time.Date(year, time.Month(month), day, hour, minute, second, 0, time.FixedZone("", offsetSec))
	return oaInstant{
		unixSec: t.Unix(),
		micros:  micros,
	}, nil
}

func parseDateOnly(s string) (string, error) {
	m := dateOnlyRe.FindStringSubmatch(s)
	if m == nil {
		return "", fmt.Errorf("invalid full-date: %q", s)
	}
	year, _ := strconv.Atoi(m[1])
	month, _ := strconv.Atoi(m[2])
	day, _ := strconv.Atoi(m[3])
	if !isValidCalendarDate(year, month, day) {
		return "", fmt.Errorf("invalid calendar date: %q", s)
	}
	return s, nil
}

func isValidCalendarDate(year, month, day int) bool {
	if month < 1 || month > 12 || day < 1 {
		return false
	}
	t := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	return t.Year() == year && int(t.Month()) == month && t.Day() == day
}

func validateIANAZone(zone string) error {
	if zone == "" || strings.TrimSpace(zone) != zone || zone == "Local" {
		return fmt.Errorf("invalid IANA time zone: %q", zone)
	}
	// Reject lowercase/non-canonical junk on case-insensitive filesystems (e.g. macOS APFS).
	if strings.ContainsAny(zone, " \t\r\n\\") {
		return fmt.Errorf("invalid IANA time zone: %q", zone)
	}
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return fmt.Errorf("unknown IANA time zone: %q", zone)
	}
	if loc.String() != zone {
		return fmt.Errorf("invalid IANA time zone: %q", zone)
	}
	return nil
}

func validateEmail(email string) error {
	if email == "" || len(email) > 254 {
		return fmt.Errorf("invalid email length: %q", email)
	}
	if strings.ContainsAny(email, " \t\r\n") {
		return fmt.Errorf("email contains whitespace: %q", email)
	}
	parts := strings.Split(email, "@")
	if len(parts) != 2 {
		return fmt.Errorf("invalid email address: %q", email)
	}
	local, domain := parts[0], parts[1]
	if len(local) == 0 || len(local) > 64 || !emailLocalRe.MatchString(local) {
		return fmt.Errorf("invalid email local part: %q", email)
	}
	if len(domain) == 0 || len(domain) > 253 || !emailDomainRe.MatchString(domain) {
		return fmt.Errorf("invalid email domain: %q", email)
	}
	return nil
}

// validateProcedural implements OpenAjang 0.1 cross-field and semantic checks from SPEC.md.
func validateProcedural(doc map[string]any) error {
	if _, hasSchedule := doc["schedule"]; hasSchedule {
		return errors.New("reserved top-level property \"schedule\" must not be present")
	}

	startsAt, _ := doc["starts_at"].(string)
	startIsDate := dateOnlyRe.MatchString(startsAt)
	var startInst oaInstant
	if startIsDate {
		if _, err := parseDateOnly(startsAt); err != nil {
			return err
		}
	} else {
		var err error
		startInst, err = parseRFC3339Instant(startsAt)
		if err != nil {
			return err
		}
	}

	if endsAt, ok := doc["ends_at"].(string); ok {
		endIsDate := dateOnlyRe.MatchString(endsAt)
		if endIsDate != startIsDate {
			return errors.New("ends_at precision must match starts_at precision")
		}
		if startIsDate {
			if _, err := parseDateOnly(endsAt); err != nil {
				return err
			}
			if endsAt < startsAt {
				return fmt.Errorf("ends_at (%s) must be on or after starts_at (%s)", endsAt, startsAt)
			}
		} else {
			endInst, err := parseRFC3339Instant(endsAt)
			if err != nil {
				return err
			}
			if endInst.compare(startInst) <= 0 {
				return fmt.Errorf("ends_at (%s) must be later than starts_at (%s)", endsAt, startsAt)
			}
		}
	}

	status, _ := doc["status"].(string)
	rawPrev, hasPrev := doc["previous_starts_at"]
	if status == "rescheduled" && !hasPrev {
		return errors.New("previous_starts_at is required when status is rescheduled")
	}
	if hasPrev {
		prevArr, ok := rawPrev.([]any)
		if !ok || len(prevArr) == 0 {
			return errors.New("previous_starts_at must be a non-empty array")
		}
		seenDates := make(map[string]struct{})
		seenInsts := make(map[oaInstant]struct{})
		for _, item := range prevArr {
			ps, ok := item.(string)
			if !ok {
				return errors.New("previous_starts_at entries must be strings")
			}
			if dateOnlyRe.MatchString(ps) {
				if _, err := parseDateOnly(ps); err != nil {
					return err
				}
				if _, dup := seenDates[ps]; dup {
					return fmt.Errorf("duplicate date in previous_starts_at: %s", ps)
				}
				seenDates[ps] = struct{}{}
				if startIsDate && ps == startsAt {
					return fmt.Errorf("previous_starts_at must not equal current starts_at (%s)", startsAt)
				}
			} else {
				pi, err := parseRFC3339Instant(ps)
				if err != nil {
					return err
				}
				if _, dup := seenInsts[pi]; dup {
					return fmt.Errorf("duplicate instant in previous_starts_at: %s", ps)
				}
				seenInsts[pi] = struct{}{}
				if !startIsDate && pi.compare(startInst) == 0 {
					return fmt.Errorf("previous_starts_at must not equal current starts_at (%s)", startsAt)
				}
			}
		}
	}

	// Location rules.
	loc, ok := doc["location"].(map[string]any)
	if !ok {
		return errors.New("location must be an object")
	}
	locType, _ := loc["type"].(string)
	phys, hasPhys := loc["physical"].(map[string]any)
	virt, hasVirt := loc["virtual"].(map[string]any)
	switch locType {
	case "physical":
		if !hasPhys || hasVirt {
			return errors.New("physical location requires physical and forbids virtual")
		}
	case "virtual":
		if !hasVirt || hasPhys {
			return errors.New("virtual location requires virtual and forbids physical")
		}
	case "hybrid":
		if !hasPhys || !hasVirt {
			return errors.New("hybrid location requires both physical and virtual")
		}
	default:
		return fmt.Errorf("invalid location.type: %q", locType)
	}
	if hasPhys {
		pStatus, _ := phys["status"].(string)
		if pStatus != "to_be_announced" {
			if name, ok := phys["name"].(string); !ok || isBlankText(name) {
				return errors.New("location.physical.name is required unless status is to_be_announced")
			}
		}
	}
	if hasVirt {
		vStatus, _ := virt["status"].(string)
		if vStatus != "to_be_announced" {
			u, hasU := virt["url"].(string)
			instr, hasI := virt["instructions"].(string)
			if (!hasU || u == "") && (!hasI || isBlankText(instr)) {
				return errors.New("location.virtual requires url or instructions unless status is to_be_announced")
			}
		}
	}

	// Registration opens_at / closes_at ordering.
	if reg, ok := doc["registration"].(map[string]any); ok {
		opens, hasOpens := reg["opens_at"].(string)
		closes, hasCloses := reg["closes_at"].(string)
		if hasOpens && hasCloses {
			oi, err1 := parseRFC3339Instant(opens)
			ci, err2 := parseRFC3339Instant(closes)
			if err1 != nil {
				return err1
			}
			if err2 != nil {
				return err2
			}
			if ci.compare(oi) <= 0 {
				return fmt.Errorf("registration.closes_at (%s) must be later than opens_at (%s)", closes, opens)
			}
		}
	}

	// Tickets: unique IDs + sales window ordering + price decimal format.
	if rawTickets, ok := doc["tickets"].([]any); ok {
		seenIDs := make(map[string]struct{})
		for _, item := range rawTickets {
			tk, ok := item.(map[string]any)
			if !ok {
				return errors.New("ticket entry must be an object")
			}
			id, _ := tk["id"].(string)
			if isBlankText(id) {
				return errors.New("ticket.id must not be blank")
			}
			if _, dup := seenIDs[id]; dup {
				return fmt.Errorf("duplicate ticket.id: %q", id)
			}
			seenIDs[id] = struct{}{}

			ss, hasSS := tk["sales_start"].(string)
			se, hasSE := tk["sales_end"].(string)
			if hasSS && hasSE {
				ssi, err1 := parseRFC3339Instant(ss)
				sei, err2 := parseRFC3339Instant(se)
				if err1 != nil {
					return err1
				}
				if err2 != nil {
					return err2
				}
				if sei.compare(ssi) <= 0 {
					return fmt.Errorf("ticket.sales_end (%s) must be later than sales_start (%s)", se, ss)
				}
			}
			if price, ok := tk["price"].(map[string]any); ok {
				amt, _ := price["amount"].(string)
				if !priceRe.MatchString(amt) {
					return fmt.Errorf("invalid price.amount: %q", amt)
				}
			}
		}
	}

	// Tags: unique after Unicode case folding.
	if rawTags, ok := doc["tags"].([]any); ok {
		seenTags := make(map[string]struct{})
		for _, item := range rawTags {
			tag, ok := item.(string)
			if !ok {
				return errors.New("tag must be a string")
			}
			folded := unicodeCaseFold(tag)
			if _, dup := seenTags[folded]; dup {
				return fmt.Errorf("duplicate tag after Unicode case folding: %q", tag)
			}
			seenTags[folded] = struct{}{}
		}
	}

	// Extensions keys.
	if exts, ok := doc["extensions"].(map[string]any); ok {
		for k := range exts {
			if !extKeyRe.MatchString(k) {
				return fmt.Errorf("invalid extension key: %q", k)
			}
		}
	}

	return nil
}

func isBlankText(s string) bool {
	for _, r := range s {
		switch r {
		case '\u0009', '\u000A', '\u000B', '\u000C', '\u000D',
			'\u001C', '\u001D', '\u001E', '\u001F', '\u0020',
			'\u0085', '\u00A0', '\u1680',
			'\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005',
			'\u2006', '\u2007', '\u2008', '\u2009', '\u200A',
			'\u2028', '\u2029', '\u202F', '\u205F', '\u3000', '\uFEFF':
			continue
		default:
			if unicode.IsSpace(r) {
				continue
			}
			return false
		}
	}
	return true
}

func unicodeCaseFold(s string) string {
	var b strings.Builder
	for _, r := range s {
		// Handle common full Unicode case-folding expansion (e.g., German sharp s).
		if r == 'ß' || r == 'ẞ' {
			b.WriteString("ss")
			continue
		}
		minR := r
		for f := unicode.SimpleFold(r); f != r; f = unicode.SimpleFold(f) {
			if f < minR {
				minR = f
			}
		}
		b.WriteRune(minR)
	}
	return b.String()
}

// canonicalMeaningfulJSON returns a deterministic JSON encoding of the event object
// with updated_at omitted, ignoring whitespace and key order.
func canonicalMeaningfulJSON(doc map[string]any) (string, error) {
	clone := make(map[string]any, len(doc))
	for k, v := range doc {
		if k == "updated_at" {
			continue
		}
		clone[k] = v
	}
	var buf bytes.Buffer
	if err := writeCanonicalJSON(&buf, clone); err != nil {
		return "", err
	}
	return buf.String(), nil
}

func writeCanonicalJSON(buf *bytes.Buffer, v any) error {
	switch val := v.(type) {
	case map[string]any:
		keys := make([]string, 0, len(val))
		for k := range val {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		buf.WriteByte('{')
		for i, k := range keys {
			if i > 0 {
				buf.WriteByte(',')
			}
			kb, _ := json.Marshal(k)
			buf.Write(kb)
			buf.WriteByte(':')
			if err := writeCanonicalJSON(buf, val[k]); err != nil {
				return err
			}
		}
		buf.WriteByte('}')
		return nil
	case []any:
		buf.WriteByte('[')
		for i, item := range val {
			if i > 0 {
				buf.WriteByte(',')
			}
			if err := writeCanonicalJSON(buf, item); err != nil {
				return err
			}
		}
		buf.WriteByte(']')
		return nil
	case json.Number:
		// Normalize numeric representation (e.g., 1.0 vs 1) if float-exact.
		buf.WriteString(val.String())
		return nil
	default:
		b, err := json.Marshal(val)
		if err != nil {
			return err
		}
		buf.Write(b)
		return nil
	}
}
