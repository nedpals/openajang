package main

import (
	"bufio"
	"compress/flate"
	"compress/gzip"
	"compress/zlib"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	mediaTypeOpenAjang = "application/vnd.openajang+json"
	mediaTypeJSON      = "application/json"
	mediaTypeHTML      = "text/html"
	mediaTypeXHTML     = "application/xhtml+xml"
	mediaTypeAtom      = "application/atom+xml"
	mediaTypeAppXML    = "application/xml"
	mediaTypeTextXML   = "text/xml"
)

var (
	// RFC 9110 §8.8.3 entity-tag: optional case-sensitive "W/" followed by quoted etagc bytes.
	etagPattern = regexp.MustCompile(`^(?:W/)?"[\x21\x23-\x7e\x80-\xff]*"$`)
	schemeRe    = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9+.-]*$`)
	digitsRe    = regexp.MustCompile(`^[0-9]+$`)

	blockedIPv4Prefixes = mustParsePrefixes(
		"0.0.0.0/8",       // "This host on this network" (RFC 1122)
		"100.64.0.0/10",   // CGNAT / Shared Address Space (RFC 6598)
		"192.0.0.0/24",    // IETF Protocol Assignments
		"192.0.2.0/24",    // TEST-NET-1 Documentation
		"198.18.0.0/15",   // Benchmarking (RFC 2544)
		"198.51.100.0/24", // TEST-NET-2 Documentation
		"203.0.113.0/24",  // TEST-NET-3 Documentation
		"240.0.0.0/4",     // Reserved / Broadcast
	)

	blockedIPv6Prefixes = mustParsePrefixes(
		"::/96",           // Deprecated IPv4-compatible
		"::ffff:0:0/96",   // IPv4-mapped IPv6
		"64:ff9b::/96",    // NAT64 well-known
		"64:ff9b:1::/48",  // NAT64 local-use
		"100::/64",        // Discard-only
		"2001::/32",       // Teredo
		"2001:2::/48",     // Benchmarking
		"2001:db8::/32",   // Documentation
		"2002::/16",       // 6to4
		"3fff::/20",       // Documentation (RFC 9637)
		"5f00::/16",       // SRv6
	)
)

func mustParsePrefixes(cidrs ...string) []netip.Prefix {
	out := make([]netip.Prefix, 0, len(cidrs))
	for _, c := range cidrs {
		out = append(out, netip.MustParsePrefix(c))
	}
	return out
}

// ConsumerError carries a canonical adapter protocol errorCode.
type ConsumerError struct {
	Code    string
	Message string
	Status  int
}

func (e *ConsumerError) Error() string {
	return e.Message
}

func newConsumerError(code, msg string) *ConsumerError {
	return &ConsumerError{Code: code, Message: msg}
}

func isConsumerError(err error) (*ConsumerError, bool) {
	var ce *ConsumerError
	if errors.As(err, &ce) {
		return ce, true
	}
	return nil, false
}

// Validators stores HTTP cache validators belonging to a document URL.
type Validators struct {
	ETag         string `json:"etag,omitempty"`
	LastModified string `json:"lastModified,omitempty"`
}

// HTTPConfig configures the hardened HTTP client.
type HTTPConfig struct {
	AllowPrivateIPs bool
	Timeout         time.Duration
	MaxBytes        int64
	MaxRedirects    int
}

// FetchOptions specifies per-request options.
type FetchOptions struct {
	Accept       string
	IfNoneMatch  string
	IfModifiedSince string
}

// FetchResult contains the final response and provenance from a fetch.
type FetchResult struct {
	FinalURL        string
	StatusCode      int
	ContentType     string
	MediaType       string
	Body            []byte
	Validators      Validators
	RedirectHistory []string
	SentConditional bool
}

// SafeHTTPClient performs hardened, cookie-free HTTP(S) retrieval.
type SafeHTTPClient struct {
	cfg           HTTPConfig
	testTLSConfig *tls.Config
}

func NewSafeHTTPClient(cfg HTTPConfig) *SafeHTTPClient {
	if cfg.Timeout <= 0 {
		cfg.Timeout = 10 * time.Second
	}
	if cfg.MaxBytes <= 0 {
		cfg.MaxBytes = 1048576
	}
	if cfg.MaxRedirects < 0 {
		cfg.MaxRedirects = 5
	}
	return &SafeHTTPClient{cfg: cfg}
}

func (c *SafeHTTPClient) newTransport() *http.Transport {
	dialer := &net.Dialer{
		Timeout:   c.cfg.Timeout,
		KeepAlive: -1,
	}
	tlsCfg := &tls.Config{
		MinVersion: tls.VersionTLS12,
	}
	if c.testTLSConfig != nil {
		tlsCfg = c.testTLSConfig
	}
	return &http.Transport{
		Proxy:                 nil, // Never inherit ambient proxy env vars.
		DisableCompression:    true,
		DisableKeepAlives:     true,
		TLSHandshakeTimeout:   c.cfg.Timeout,
		ResponseHeaderTimeout: c.cfg.Timeout,
		TLSClientConfig:       tlsCfg,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			return c.safeDialContext(ctx, dialer, network, addr)
		},
	}
}

func (c *SafeHTTPClient) safeDialContext(ctx context.Context, dialer *net.Dialer, network, addr string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, newConsumerError("invalid-url", fmt.Sprintf("invalid dial address: %v", err))
	}

	var targetIPs []netip.Addr
	if ip, err := netip.ParseAddr(host); err == nil {
		if !c.cfg.AllowPrivateIPs && isBlockedIP(ip) {
			return nil, newConsumerError("ssrf-blocked", fmt.Sprintf("blocked non-public IP address: %s", ip.String()))
		}
		targetIPs = []netip.Addr{ip}
	} else {
		lowerHost := strings.TrimSuffix(strings.ToLower(host), ".")
		if !c.cfg.AllowPrivateIPs && (lowerHost == "localhost" || strings.HasSuffix(lowerHost, ".localhost")) {
			return nil, newConsumerError("ssrf-blocked", fmt.Sprintf("blocked localhost hostname: %s", host))
		}
		resolved, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if err != nil {
			if errors.Is(err, context.DeadlineExceeded) {
				return nil, newConsumerError("timeout", "DNS lookup timed out")
			}
			return nil, newConsumerError("network-error", fmt.Sprintf("DNS resolution failed for %s: %v", host, err))
		}
		if len(resolved) == 0 {
			return nil, newConsumerError("network-error", fmt.Sprintf("DNS returned no addresses for %s", host))
		}
		if !c.cfg.AllowPrivateIPs {
			for _, ip := range resolved {
				if isBlockedIP(ip) {
					return nil, newConsumerError("ssrf-blocked", fmt.Sprintf("hostname %s resolved to blocked non-public IP %s", host, ip.String()))
				}
			}
		}
		targetIPs = resolved
	}

	var lastErr error
	for _, ip := range targetIPs {
		pinnedAddr := net.JoinHostPort(ip.String(), port)
		conn, err := dialer.DialContext(ctx, network, pinnedAddr)
		if err != nil {
			lastErr = err
			if errors.Is(err, context.DeadlineExceeded) {
				return nil, newConsumerError("timeout", "connection timed out")
			}
			continue
		}
		if !c.cfg.AllowPrivateIPs {
			if remote, err := netip.ParseAddrPort(conn.RemoteAddr().String()); err == nil {
				if isBlockedIP(remote.Addr()) {
					_ = conn.Close()
					return nil, newConsumerError("ssrf-blocked", fmt.Sprintf("connected remote IP %s is blocked", remote.Addr().String()))
				}
			}
		}
		return conn, nil
	}
	if lastErr == nil {
		lastErr = errors.New("connection failed")
	}
	return nil, newConsumerError("network-error", lastErr.Error())
}

func isBlockedIP(addr netip.Addr) bool {
	if !addr.IsValid() {
		return true
	}
	// Block IPv4-mapped IPv6 addresses unconditionally when blocking private IPs.
	if addr.Is4In6() {
		return true
	}
	if addr.IsLoopback() ||
		addr.IsPrivate() ||
		addr.IsLinkLocalUnicast() ||
		addr.IsLinkLocalMulticast() ||
		addr.IsInterfaceLocalMulticast() ||
		addr.IsMulticast() ||
		addr.IsUnspecified() {
		return true
	}
	if addr.Is4() {
		for _, p := range blockedIPv4Prefixes {
			if p.Contains(addr) {
				return true
			}
		}
		return false
	}
	for _, p := range blockedIPv6Prefixes {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

// Fetch performs a hardened GET request following up to MaxRedirects redirects.
func (c *SafeHTTPClient) Fetch(parentCtx context.Context, rawURL string, opts FetchOptions) (*FetchResult, error) {
	ctx, cancel := context.WithTimeout(parentCtx, c.cfg.Timeout)
	defer cancel()

	currentURL, err := validateAndNormalizeAbsoluteHTTPURL(rawURL)
	if err != nil {
		return nil, err
	}

	transport := c.newTransport()
	defer transport.CloseIdleConnections()

	client := &http.Client{
		Transport: transport,
		Jar:       nil, // Cookie-free by contract.
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	var redirects []string
	sentConditional := false

	for hop := 0; ; hop++ {
		if ctx.Err() != nil {
			return nil, newConsumerError("timeout", "request deadline exceeded")
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodGet, currentURL.String(), nil)
		if err != nil {
			return nil, newConsumerError("invalid-url", fmt.Sprintf("failed to build request: %v", err))
		}
		if opts.Accept != "" {
			req.Header.Set("Accept", opts.Accept)
		}
		req.Header.Set("Accept-Encoding", "gzip, deflate, identity")
		req.Header.Set("User-Agent", "OpenAjang-Go-Interop-Consumer/0.1")

		// Conditional headers are strictly hop-0 only and stripped on redirects.
		if hop == 0 {
			if isValidETag(opts.IfNoneMatch) {
				req.Header.Set("If-None-Match", opts.IfNoneMatch)
				sentConditional = true
			}
			if lm := strings.TrimSpace(opts.IfModifiedSince); lm != "" {
				req.Header.Set("If-Modified-Since", lm)
				sentConditional = true
			}
		}

		resp, err := client.Do(req)
		if err != nil {
			if ce, ok := isConsumerError(err); ok {
				return nil, ce
			}
			if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return nil, newConsumerError("timeout", "request deadline exceeded")
			}
			return nil, newConsumerError("network-error", err.Error())
		}

		if isRedirectStatus(resp.StatusCode) {
			_, _ = io.CopyN(io.Discard, resp.Body, 4096)
			_ = resp.Body.Close()

			loc := resp.Header.Get("Location")
			if loc == "" {
				return nil, &ConsumerError{
					Code:    "http-error",
					Message: fmt.Sprintf("redirect response %d missing Location header", resp.StatusCode),
					Status:  resp.StatusCode,
				}
			}
			if len(redirects) >= c.cfg.MaxRedirects {
				return nil, newConsumerError("redirect-limit", fmt.Sprintf("redirect limit (%d) exceeded", c.cfg.MaxRedirects))
			}

			nextURL, err := resolveValidatedRef(currentURL, loc)
			if err != nil {
				return nil, err
			}
			// Reject HTTPS-to-HTTP redirect downgrades even when --allow-private-ips is set.
			if currentURL.Scheme == "https" && nextURL.Scheme == "http" {
				return nil, newConsumerError("downgrade-blocked", fmt.Sprintf("blocked HTTPS-to-HTTP redirect downgrade from %s to %s", currentURL.String(), nextURL.String()))
			}

			redirects = append(redirects, currentURL.String())
			currentURL = nextURL
			continue
		}

		defer resp.Body.Close()

		ct := resp.Header.Get("Content-Type")
		mt := parseMediaType(ct)
		validators := extractValidators(resp.Header)

		if resp.StatusCode == http.StatusNotModified {
			return &FetchResult{
				FinalURL:        currentURL.String(),
				StatusCode:      resp.StatusCode,
				ContentType:     ct,
				MediaType:       mt,
				Body:            nil,
				Validators:      validators,
				RedirectHistory: redirects,
				SentConditional: sentConditional,
			}, nil
		}

		body, err := readBodyWithLimit(ctx, resp.Body, resp.Header.Get("Content-Encoding"), c.cfg.MaxBytes)
		if err != nil {
			if ce, ok := isConsumerError(err); ok {
				return nil, ce
			}
			if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return nil, newConsumerError("timeout", "response body timed out")
			}
			return nil, newConsumerError("network-error", err.Error())
		}

		return &FetchResult{
			FinalURL:        currentURL.String(),
			StatusCode:      resp.StatusCode,
			ContentType:     ct,
			MediaType:       mt,
			Body:            body,
			Validators:      validators,
			RedirectHistory: redirects,
			SentConditional: sentConditional,
		}, nil
	}
}

func isRedirectStatus(code int) bool {
	switch code {
	case http.StatusMovedPermanently,
		http.StatusFound,
		http.StatusSeeOther,
		http.StatusTemporaryRedirect,
		http.StatusPermanentRedirect:
		return true
	default:
		return false
	}
}

func parseMediaType(header string) string {
	if strings.TrimSpace(header) == "" {
		return ""
	}
	mt, _, err := mime.ParseMediaType(header)
	if err != nil {
		// Fallback: strip parameters manually and lowercase.
		base := header
		if idx := strings.IndexByte(base, ';'); idx >= 0 {
			base = base[:idx]
		}
		return strings.ToLower(strings.TrimSpace(base))
	}
	return strings.ToLower(mt)
}

func isValidETag(etag string) bool {
	if etag == "" || etag == "*" {
		return false
	}
	return etagPattern.MatchString(etag)
}

func extractValidators(h http.Header) Validators {
	var v Validators
	if rawETag := strings.TrimSpace(h.Get("ETag")); isValidETag(rawETag) {
		v.ETag = rawETag
	}
	if lm := strings.TrimSpace(h.Get("Last-Modified")); lm != "" && !hasControlChars(lm) {
		v.LastModified = lm
	}
	return v
}

func hasControlChars(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] == 0x7F {
			return true
		}
	}
	return false
}

func readBodyWithLimit(ctx context.Context, body io.Reader, contentEncoding string, maxBytes int64) ([]byte, error) {
	wireLimited := &strictLimitReader{
		r:         body,
		remaining: maxBytes,
		label:     "wire",
		ctx:       ctx,
	}

	var encodings []string
	if strings.TrimSpace(contentEncoding) != "" {
		for _, part := range strings.Split(contentEncoding, ",") {
			enc := strings.ToLower(strings.TrimSpace(part))
			if enc == "" || enc == "identity" {
				continue
			}
			encodings = append(encodings, enc)
		}
	}

	var r io.Reader = wireLimited
	// Decode content encodings in reverse order (last applied is decoded first).
	for i := len(encodings) - 1; i >= 0; i-- {
		enc := encodings[i]
		switch enc {
		case "gzip", "x-gzip":
			gr, err := gzip.NewReader(r)
			if err != nil {
				if ce, ok := isConsumerError(err); ok {
					return nil, ce
				}
				return nil, newConsumerError("network-error", fmt.Sprintf("invalid gzip content: %v", err))
			}
			defer gr.Close()
			r = &strictLimitReader{
				r:         gr,
				remaining: maxBytes,
				label:     "decompressed",
				ctx:       ctx,
			}
		case "deflate":
			br := bufio.NewReader(r)
			hdr, err := br.Peek(2)
			var dr io.ReadCloser
			if err == nil && isZlibHeader(hdr[0], hdr[1]) {
				dr, err = zlib.NewReader(br)
				if err != nil {
					if ce, ok := isConsumerError(err); ok {
						return nil, ce
					}
					return nil, newConsumerError("network-error", fmt.Sprintf("invalid deflate (zlib) content: %v", err))
				}
			} else {
				dr = flate.NewReader(br)
			}
			defer dr.Close()
			r = &strictLimitReader{
				r:         dr,
				remaining: maxBytes,
				label:     "decompressed",
				ctx:       ctx,
			}
		default:
			return nil, newConsumerError("network-error", fmt.Sprintf("unsupported Content-Encoding: %s", enc))
		}
	}

	data, err := io.ReadAll(r)
	if err != nil {
		return nil, err
	}
	return data, nil
}

func isZlibHeader(b0, b1 byte) bool {
	if (b0&0x0f) != 8 || (b0>>4) > 7 {
		return false
	}
	return ((int(b0)<<8)|int(b1))%31 == 0
}

type strictLimitReader struct {
	r         io.Reader
	remaining int64
	label     string
	ctx       context.Context
}

func (s *strictLimitReader) Read(p []byte) (int, error) {
	if s.ctx != nil && s.ctx.Err() != nil {
		return 0, newConsumerError("timeout", "request deadline exceeded while reading body")
	}
	if s.remaining <= 0 {
		// Probe 1 byte to detect overflow without buffering.
		var probe [1]byte
		n, err := s.r.Read(probe[:])
		if n > 0 {
			return 0, newConsumerError("size-limit", fmt.Sprintf("%s response exceeded max-bytes limit", s.label))
		}
		if err != nil {
			return 0, err
		}
		return 0, io.EOF
	}
	if int64(len(p)) > s.remaining {
		p = p[:s.remaining]
	}
	n, err := s.r.Read(p)
	s.remaining -= int64(n)
	return n, err
}

// validateRawURLRef validates raw URLs, redirect Location headers, and HTML href attributes
// BEFORE normalization per SPEC §§3, 8.2, 8.3 and ADAPTER-PROTOCOL.
func validateRawURLRef(raw string, requireAbsolute bool) error {
	if raw == "" {
		return newConsumerError("invalid-url", "empty URL")
	}
	// Must contain only printable ASCII 0x21..0x7E (no whitespace, controls, non-ASCII).
	// Backslashes are forbidden.
	for i := 0; i < len(raw); i++ {
		b := raw[i]
		if b < 0x21 || b > 0x7E {
			return newConsumerError("invalid-url", fmt.Sprintf("URL contains forbidden character or whitespace at byte %d", i))
		}
		if b == '\\' {
			return newConsumerError("invalid-url", "URL contains forbidden backslash")
		}
		if b == '%' {
			if i+2 >= len(raw) || !isHexDigit(raw[i+1]) || !isHexDigit(raw[i+2]) {
				return newConsumerError("invalid-url", "URL contains malformed percent escape")
			}
			i += 2
		}
	}

	// Reject extra-slash network paths like "///@host" or "///example.com".
	if strings.HasPrefix(raw, "///") {
		return newConsumerError("invalid-url", "extra-slash network-path reference is forbidden")
	}

	// Check for scheme://authority form.
	if idx := strings.Index(raw, "://"); idx >= 0 {
		scheme := raw[:idx]
		if !schemeRe.MatchString(scheme) {
			return newConsumerError("invalid-url", "malformed URL scheme")
		}
		lowerScheme := strings.ToLower(scheme)
		if lowerScheme != "http" && lowerScheme != "https" {
			return newConsumerError("invalid-url", fmt.Sprintf("unsupported URL scheme: %s", scheme))
		}
		rest := raw[idx+3:]
		// Reject extra leading slash right after "://" (e.g., https:///path or https:///@host).
		if strings.HasPrefix(rest, "/") {
			return newConsumerError("invalid-url", "empty authority in HTTP(S) URL")
		}
		authority := cutAuthority(rest)
		return validateAuthority(authority)
	}

	if requireAbsolute {
		return newConsumerError("invalid-url", "URL must be an absolute HTTP(S) URL")
	}

	// Network-path reference "//authority/..."
	if strings.HasPrefix(raw, "//") {
		rest := raw[2:]
		if strings.HasPrefix(rest, "/") {
			return newConsumerError("invalid-url", "extra-slash network-path reference is forbidden")
		}
		authority := cutAuthority(rest)
		return validateAuthority(authority)
	}

	// Check if a relative ref actually starts with a non-HTTP(S) scheme like "javascript:" or "file:".
	if colonIdx := strings.IndexByte(raw, ':'); colonIdx > 0 {
		prefix := raw[:colonIdx]
		slashIdx := strings.IndexAny(raw, "/?#")
		if (slashIdx < 0 || colonIdx < slashIdx) && schemeRe.MatchString(prefix) {
			return newConsumerError("invalid-url", fmt.Sprintf("unsupported URL scheme: %s", prefix))
		}
	}

	return nil
}

func cutAuthority(rest string) string {
	end := strings.IndexAny(rest, "/?#")
	if end < 0 {
		return rest
	}
	return rest[:end]
}

func validateAuthority(authority string) error {
	if authority == "" {
		return newConsumerError("invalid-url", "empty host in URL authority")
	}
	if strings.ContainsRune(authority, '@') {
		return newConsumerError("credentials-forbidden", "URL must not contain userinfo credentials")
	}
	if containsEncodedByte(authority, '@') {
		return newConsumerError("credentials-forbidden", "URL must not contain encoded credentials")
	}

	var host, port string
	if strings.HasPrefix(authority, "[") {
		closeIdx := strings.IndexByte(authority, ']')
		if closeIdx < 0 {
			return newConsumerError("invalid-url", "unterminated IPv6 host literal")
		}
		host = authority[1:closeIdx]
		if host == "" {
			return newConsumerError("invalid-url", "empty IPv6 host literal")
		}
		if _, err := netip.ParseAddr(host); err != nil {
			return newConsumerError("invalid-url", "invalid IPv6 host literal")
		}
		after := authority[closeIdx+1:]
		if after != "" {
			if !strings.HasPrefix(after, ":") {
				return newConsumerError("invalid-url", "invalid characters after IPv6 host")
			}
			port = after[1:]
		}
	} else {
		if colonIdx := strings.LastIndexByte(authority, ':'); colonIdx >= 0 {
			host = authority[:colonIdx]
			port = authority[colonIdx+1:]
		} else {
			host = authority
		}
		if host == "" {
			return newConsumerError("invalid-url", "empty host in URL")
		}
		if err := validateHostChars(host); err != nil {
			return err
		}
	}

	// Nonempty port must be ASCII digits 1..65535 (empty port allowed per SPEC §3).
	if port != "" {
		if !digitsRe.MatchString(port) {
			return newConsumerError("invalid-url", "invalid URL port")
		}
		p, err := strconv.Atoi(port)
		if err != nil || p < 1 || p > 65535 {
			return newConsumerError("invalid-url", "URL port out of range 1..65535")
		}
	}
	return nil
}

func validateHostChars(host string) error {
	for i := 0; i < len(host); i++ {
		b := host[i]
		if b == '%' {
			hi := hexVal(host[i+1])
			lo := hexVal(host[i+2])
			decoded := byte((hi << 4) | lo)
			if isForbiddenHostByte(decoded) {
				return newConsumerError("invalid-url", "URL host contains forbidden percent-encoded character")
			}
			i += 2
			continue
		}
		if isForbiddenHostByte(b) {
			return newConsumerError("invalid-url", "URL host contains forbidden character")
		}
	}
	return nil
}

func isForbiddenHostByte(b byte) bool {
	if b <= 0x20 || b >= 0x7F {
		return true
	}
	switch b {
	case '%', '#', '/', ':', '<', '>', '?', '@', '[', '\\', ']', '^', '|':
		return true
	}
	return false
}

func containsEncodedByte(s string, target byte) bool {
	for i := 0; i+2 < len(s); i++ {
		if s[i] == '%' && isHexDigit(s[i+1]) && isHexDigit(s[i+2]) {
			if byte((hexVal(s[i+1])<<4)|hexVal(s[i+2])) == target {
				return true
			}
			i += 2
		}
	}
	return false
}

func isHexDigit(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'f') || (b >= 'A' && b <= 'F')
}

func hexVal(b byte) int {
	switch {
	case b >= '0' && b <= '9':
		return int(b - '0')
	case b >= 'a' && b <= 'f':
		return int(b-'a') + 10
	case b >= 'A' && b <= 'F':
		return int(b-'A') + 10
	default:
		return -1
	}
}

// validateAndNormalizeAbsoluteHTTPURL validates raw syntax strictly and returns a normalized *url.URL.
func validateAndNormalizeAbsoluteHTTPURL(raw string) (*url.URL, error) {
	if err := validateRawURLRef(raw, true); err != nil {
		return nil, err
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return nil, newConsumerError("invalid-url", fmt.Sprintf("malformed URL: %v", err))
	}
	return normalizeParsedHTTPURL(parsed)
}

// resolveValidatedRef validates a raw reference (relative or absolute), resolves it against base,
// and normalizes the result per SPEC §8.2.
func resolveValidatedRef(base *url.URL, rawRef string) (*url.URL, error) {
	if err := validateRawURLRef(rawRef, false); err != nil {
		return nil, err
	}
	ref, err := url.Parse(rawRef)
	if err != nil {
		return nil, newConsumerError("invalid-url", fmt.Sprintf("malformed URL reference: %v", err))
	}
	resolved := base.ResolveReference(ref)
	return normalizeParsedHTTPURL(resolved)
}

func normalizeParsedHTTPURL(u *url.URL) (*url.URL, error) {
	if u == nil {
		return nil, newConsumerError("invalid-url", "nil URL")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, newConsumerError("invalid-url", fmt.Sprintf("unsupported URL scheme: %s", u.Scheme))
	}
	if u.User != nil {
		return nil, newConsumerError("credentials-forbidden", "URL must not contain credentials")
	}
	hostname := strings.ToLower(u.Hostname())
	if hostname == "" {
		return nil, newConsumerError("invalid-url", "URL missing host")
	}
	port := u.Port()
	if (scheme == "http" && port == "80") || (scheme == "https" && port == "443") {
		port = ""
	}
	host := hostname
	if strings.Contains(hostname, ":") {
		host = "[" + hostname + "]"
	}
	if port != "" {
		host += ":" + port
	}

	rawPath := u.EscapedPath()
	normPath := resolveDotSegments(rawPath)
	if normPath == "" {
		normPath = "/"
	}

	out := &url.URL{
		Scheme:   scheme,
		Host:     host,
		RawQuery: u.RawQuery,
		Fragment: "",
	}
	// Preserve path encoding accurately by assigning Path and RawPath properly.
	if unesc, err := url.PathUnescape(normPath); err == nil {
		out.Path = unesc
		if out.EscapedPath() != normPath {
			out.RawPath = normPath
		}
	} else {
		out.Path = normPath
	}
	return out, nil
}

// normalizeDiscoveryURL normalizes an absolute HTTP(S) URL string per SPEC §8.2.
func normalizeDiscoveryURL(raw string) (string, error) {
	u, err := validateAndNormalizeAbsoluteHTTPURL(raw)
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

// urlOrigin returns scheme://host (lowercased, default port stripped).
func urlOrigin(raw string) string {
	u, err := validateAndNormalizeAbsoluteHTTPURL(raw)
	if err != nil {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// resolveDotSegments implements RFC 3986 / WHATWG dot-segment removal while treating
// percent-encoded dot segments (%2e / %2E) as literal dots per SPEC §8.2.
func resolveDotSegments(path string) string {
	if path == "" {
		return "/"
	}
	// Split preserving leading and trailing slashes.
	segs := strings.Split(path, "/")
	var stack []string
	leadingSlash := strings.HasPrefix(path, "/")

	for i, seg := range segs {
		if i == 0 && leadingSlash {
			continue
		}
		isLast := i == len(segs)-1
		lower := decodeDotSegment(seg)
		switch lower {
		case ".":
			if isLast {
				stack = append(stack, "")
			}
		case "..":
			if len(stack) > 0 {
				stack = stack[:len(stack)-1]
			}
			if isLast {
				stack = append(stack, "")
			}
		default:
			stack = append(stack, seg)
		}
	}

	if leadingSlash {
		return "/" + strings.Join(stack, "/")
	}
	return strings.Join(stack, "/")
}

func decodeDotSegment(seg string) string {
	switch strings.ToLower(seg) {
	case ".", "%2e":
		return "."
	case "..", ".%2e", "%2e.", "%2e%2e":
		return ".."
	default:
		return seg
	}
}
