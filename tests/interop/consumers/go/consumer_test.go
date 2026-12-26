package main

import (
	"bytes"
	"compress/gzip"
	"compress/zlib"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func makeEventJSON(overrides map[string]any) string {
	doc := map[string]any{
		"openajang": "0.1",
		"type":      "event",
		"url":       "https://origin-a.example/events/conf",
		"title":     "Community Summit",
		"status":    "scheduled",
		"starts_at": "2027-05-15T09:00:00Z",
		"ends_at":   "2027-05-15T17:00:00Z",
		"location": map[string]any{
			"type": "physical",
			"physical": map[string]any{
				"name": "Hall A",
			},
		},
		"organizer": map[string]any{
			"name": "OpenAjang Org",
		},
		"registration": map[string]any{
			"required": true,
			"status":   "open",
			"url":      "https://origin-a.example/register",
		},
		"updated_at": "2026-12-20T10:00:00Z",
	}
	for k, v := range overrides {
		if v == nil {
			delete(doc, k)
		} else {
			doc[k] = v
		}
	}
	b, err := json.Marshal(doc)
	if err != nil {
		panic(err)
	}
	return string(b)
}

func newTestConsumer(t *testing.T, statePath string, allowPrivate bool, nowStr string) *Consumer {
	t.Helper()
	now, err := time.Parse(time.RFC3339, nowStr)
	if err != nil {
		t.Fatalf("bad nowStr: %v", err)
	}
	c, err := NewConsumer(statePath, HTTPConfig{
		AllowPrivateIPs: allowPrivate,
		Timeout:         3 * time.Second,
		MaxBytes:        64 * 1024,
		MaxRedirects:    5,
	}, "", now, nowStr[:10])
	if err != nil {
		t.Fatalf("NewConsumer failed: %v", err)
	}
	return c
}

func TestValidatorStrictJSONAndProceduralRules(t *testing.T) {
	val, err := NewEventValidator("")
	if err != nil {
		t.Fatalf("NewEventValidator failed: %v", err)
	}

	// Valid minimal event.
	valid := makeEventJSON(nil)
	if _, err := val.Validate([]byte(valid)); err != nil {
		t.Fatalf("expected valid event to pass, got: %v", err)
	}

	// Valid event with date-only, extensions, tags, tickets, series, language, zone, country, email.
	rich := makeEventJSON(map[string]any{
		"id":         "urn:uuid:550e8400-e29b-41d4-a716-446655440000",
		"language":   "en-US",
		"starts_at":  "2027-06-01",
		"ends_at":    "2027-06-03",
		"time_zone":  "Asia/Kuala_Lumpur",
		"tags":       []string{"Go", "Interop"},
		"location": map[string]any{
			"type": "physical",
			"physical": map[string]any{
				"name":   "KLCC",
				"status": "confirmed",
				"address": map[string]any{
					"country": "MY",
				},
			},
		},
		"organizer": map[string]any{
			"name":  "Example Org",
			"email": "info@example.org",
		},
		"tickets": []any{
			map[string]any{
				"id":   "t1",
				"name": "Standard",
				"price": map[string]any{
					"amount":   "25.00",
					"currency": "USD",
				},
			},
		},
		"extensions": map[string]any{
			"org.example:custom-v1": map[string]any{"flag": true},
		},
	})
	if _, err := val.Validate([]byte(rich)); err != nil {
		t.Fatalf("expected rich valid event to pass, got: %v", err)
	}

	invalidCases := []struct {
		name string
		raw  string
	}{
		{"duplicate key", `{"openajang":"0.1","openajang":"0.1","type":"event","url":"https://a.example/e","title":"T","status":"scheduled","starts_at":"2027-01-01","location":{"type":"physical","physical":{"name":"H"}},"organizer":{"name":"O"},"updated_at":"2026-01-01T00:00:00Z"}`},
		{"escaped duplicate key", `{"openajang":"0.1","type":"event","url":"https://a.example/e","title":"T","\u0074itle":"T2","status":"scheduled","starts_at":"2027-01-01","location":{"type":"physical","physical":{"name":"H"}},"organizer":{"name":"O"},"updated_at":"2026-01-01T00:00:00Z"}`},
		{"trailing garbage", valid + ` {}`},
		{"invalid utf8", valid[:10] + "\xff" + valid[10:]},
		{"unpaired high surrogate", makeEventJSON(map[string]any{"title": "bad"})},
		{"nan value", `{"openajang":"0.1","x":NaN}`},
		{"overflow number", strings.Replace(valid, `"scheduled"`, `"scheduled","extensions":{"ex:big":1e400}`, 1)},
		{"wrong version", makeEventJSON(map[string]any{"openajang": "0.2"})},
		{"reserved schedule", makeEventJSON(map[string]any{"schedule": map[string]any{}})},
		{"blank title", makeEventJSON(map[string]any{"title": " \u00A0\uFEFF "})},
		{"invalid calendar date", makeEventJSON(map[string]any{"starts_at": "2027-02-29", "ends_at": nil})},
		{"leap second", makeEventJSON(map[string]any{"updated_at": "2026-12-31T23:59:60Z"})},
		{"negative zero offset", makeEventJSON(map[string]any{"updated_at": "2026-12-20T10:00:00-00:00"})},
		{"too many fractional digits", makeEventJSON(map[string]any{"updated_at": "2026-12-20T10:00:00.1234567Z"})},
		{"mixed precision", makeEventJSON(map[string]any{"starts_at": "2027-05-15", "ends_at": "2027-05-16T10:00:00Z"})},
		{"ends before starts timed", makeEventJSON(map[string]any{"starts_at": "2027-05-15T10:00:00Z", "ends_at": "2027-05-15T10:00:00Z"})},
		{"ends before starts date", makeEventJSON(map[string]any{"starts_at": "2027-05-15", "ends_at": "2027-05-14"})},
		{"rescheduled missing prev", makeEventJSON(map[string]any{"status": "rescheduled"})},
		{"prev equals current instant", makeEventJSON(map[string]any{"status": "rescheduled", "starts_at": "2027-05-15T09:00:00Z", "previous_starts_at": []string{"2027-05-15T10:00:00+01:00"}})},
		{"prev duplicate instant", makeEventJSON(map[string]any{"status": "rescheduled", "previous_starts_at": []string{"2027-05-14T09:00:00Z", "2027-05-14T11:00:00+02:00"}})},
		{"url with credentials", makeEventJSON(map[string]any{"url": "https://user:pass@origin-a.example/events/conf"})},
		{"url with empty userinfo", makeEventJSON(map[string]any{"url": "https://@origin-a.example/events/conf"})},
		{"duplicate ticket id", makeEventJSON(map[string]any{"tickets": []any{map[string]any{"id": "dup", "name": "A"}, map[string]any{"id": "dup", "name": "B"}}})},
		{"duplicate folded tag", makeEventJSON(map[string]any{"tags": []string{"OpenAjang", "openajang"}})},
		{"physical with virtual", makeEventJSON(map[string]any{"location": map[string]any{"type": "physical", "physical": map[string]any{"name": "Hall"}, "virtual": map[string]any{"url": "https://a.example"}}})},
		{"physical missing name", makeEventJSON(map[string]any{"location": map[string]any{"type": "physical", "physical": map[string]any{"status": "confirmed"}}})},
		{"virtual missing url and instructions", makeEventJSON(map[string]any{"location": map[string]any{"type": "virtual", "virtual": map[string]any{"status": "confirmed"}}})},
		{"invalid country", makeEventJSON(map[string]any{"location": map[string]any{"type": "physical", "physical": map[string]any{"name": "H", "address": map[string]any{"country": "ZZ"}}}})},
		{"invalid currency", makeEventJSON(map[string]any{"tickets": []any{map[string]any{"id": "t1", "name": "T", "price": map[string]any{"amount": "5", "currency": "ZZZ"}}}})},
		{"invalid timezone", makeEventJSON(map[string]any{"time_zone": "Not/AZone"})},
	}

	// Patch unpaired surrogate raw string properly.
	invalidCases[4].raw = strings.Replace(valid, `"Community Summit"`, `"\uD800"`, 1)

	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := val.Validate([]byte(tc.raw)); err == nil {
				t.Fatalf("expected validation error for %s, got nil", tc.name)
			}
		})
	}
}

func TestSSRFAndURLValidation(t *testing.T) {
	blocked := []string{
		"127.0.0.1", "10.0.0.1", "172.16.5.4", "192.168.1.1",
		"169.254.169.254", "100.64.0.1", "0.0.0.0", "192.0.2.1",
		"198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1",
		"240.0.0.1", "::1", "::", "fe80::1", "fc00::1", "ff02::1",
		"2001:db8::1", "::ffff:1.1.1.1", "::ffff:127.0.0.1",
	}
	for _, s := range blocked {
		ip := netip.MustParseAddr(s)
		if !isBlockedIP(ip) {
			t.Errorf("expected IP %s to be blocked", s)
		}
	}
	allowed := []string{"1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"}
	for _, s := range allowed {
		ip := netip.MustParseAddr(s)
		if isBlockedIP(ip) {
			t.Errorf("expected public IP %s to be allowed", s)
		}
	}

	rawErrCases := []struct {
		raw  string
		code string
	}{
		{"https://@example.com/e.json", "credentials-forbidden"},
		{"https://user:pass@example.com/e.json", "credentials-forbidden"},
		{"https://user%40example.com/e.json", "credentials-forbidden"},
		{"ftp://example.com/e.json", "invalid-url"},
		{"https://example.com/a b", "invalid-url"},
		{"https://example.com/%ZZ", "invalid-url"},
		{"///@example.com/e.json", "invalid-url"},
		{"https://example.com\\path", "invalid-url"},
	}
	for _, tc := range rawErrCases {
		err := validateRawURLRef(tc.raw, true)
		if err == nil {
			t.Errorf("expected error for %q, got nil", tc.raw)
			continue
		}
		ce, ok := isConsumerError(err)
		if !ok || ce.Code != tc.code {
			t.Errorf("for %q expected code %s, got %v", tc.raw, tc.code, err)
		}
	}

	// Verify HTTPS-to-HTTP redirect downgrade blocked even when allowPrivateIPs=true.
	httpTarget := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/vnd.openajang+json")
		_, _ = w.Write([]byte(makeEventJSON(nil)))
	}))
	defer httpTarget.Close()

	httpsSrv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, httpTarget.URL, http.StatusFound)
	}))
	defer httpsSrv.Close()

	state := filepath.Join(t.TempDir(), "state.json")
	c := newTestConsumer(t, state, true, "2026-12-26T00:00:00Z")
	c.http.testTLSConfig = httpsSrv.Client().Transport.(*http.Transport).TLSClientConfig
	downRes, err := c.Import(context.Background(), httpsSrv.URL+"/event.json")
	if err != nil {
		t.Fatalf("unexpected error on downgrade test: %v", err)
	}
	if downRes.OK || downRes.ErrorCode == nil || *downRes.ErrorCode != "downgrade-blocked" {
		t.Fatalf("expected downgrade-blocked even with allow-private-ips=true, got %+v", downRes)
	}

	res, err := c.Import(context.Background(), httpTarget.URL)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !res.OK {
		t.Fatalf("expected OK import on httpTarget, got %+v", res)
	}

	// Confirm SSRF blocks loopback when allowPrivateIPs=false.
	cStrict := newTestConsumer(t, filepath.Join(t.TempDir(), "strict.json"), false, "2026-12-26T00:00:00Z")
	ssrfRes, err := cStrict.Import(context.Background(), httpTarget.URL+"/event.json")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if ssrfRes.OK || ssrfRes.ErrorCode == nil || *ssrfRes.ErrorCode != "ssrf-blocked" {
		t.Fatalf("expected ssrf-blocked, got %+v", ssrfRes)
	}
}

func TestHTTPDecompressionBombAndHeaders(t *testing.T) {
	// Gzip decompression bomb test.
	var gzBuf bytes.Buffer
	gw := gzip.NewWriter(&gzBuf)
	_, _ = gw.Write(bytes.Repeat([]byte("A"), 200*1024))
	_ = gw.Close()

	// Zlib deflate decompression bomb test.
	var zlBuf bytes.Buffer
	zw := zlib.NewWriter(&zlBuf)
	_, _ = zw.Write(bytes.Repeat([]byte("B"), 200*1024))
	_ = zw.Close()

	var hop1SawConditional atomic.Bool
	var hop1SawCookie atomic.Bool
	var redirectTargetURL string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/gzip-bomb":
			w.Header().Set("Content-Encoding", "gzip")
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(gzBuf.Bytes())
		case "/deflate-bomb":
			w.Header().Set("Content-Encoding", "deflate")
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(zlBuf.Bytes())
		case "/slow":
			time.Sleep(500 * time.Millisecond)
			w.WriteHeader(http.StatusOK)
		case "/hop0":
			http.SetCookie(w, &http.Cookie{Name: "session", Value: "secret"})
			if r.Header.Get("If-None-Match") == `"v1"` && r.Header.Get("If-Modified-Since") != "" {
				http.Redirect(w, r, redirectTargetURL+"/hop1", http.StatusFound)
				return
			}
			http.Redirect(w, r, redirectTargetURL+"/hop1", http.StatusFound)
		case "/hop1":
			if r.Header.Get("If-None-Match") != "" || r.Header.Get("If-Modified-Since") != "" {
				hop1SawConditional.Store(true)
			}
			if r.Header.Get("Cookie") != "" {
				hop1SawCookie.Store(true)
			}
			w.Header().Set("Content-Type", "application/vnd.openajang+json")
			w.Header().Set("ETag", `W/"v2"`)
			_, _ = w.Write([]byte(makeEventJSON(nil)))
		case "/loop":
			http.Redirect(w, r, "/loop", http.StatusFound)
		case "/bad-etag":
			w.Header().Set("Content-Type", "application/vnd.openajang+json")
			w.Header().Set("ETag", `*`)
			_, _ = w.Write([]byte(makeEventJSON(nil)))
		}
	}))
	defer srv.Close()
	redirectTargetURL = srv.URL

	hc := NewSafeHTTPClient(HTTPConfig{
		AllowPrivateIPs: true,
		Timeout:         150 * time.Millisecond,
		MaxBytes:        1024,
		MaxRedirects:    2,
	})

	if _, err := hc.Fetch(context.Background(), srv.URL+"/gzip-bomb", FetchOptions{}); err == nil {
		t.Fatal("expected size-limit on gzip bomb")
	} else if ce, ok := isConsumerError(err); !ok || ce.Code != "size-limit" {
		t.Fatalf("expected size-limit, got %v", err)
	}

	if _, err := hc.Fetch(context.Background(), srv.URL+"/deflate-bomb", FetchOptions{}); err == nil {
		t.Fatal("expected size-limit on deflate bomb")
	} else if ce, ok := isConsumerError(err); !ok || ce.Code != "size-limit" {
		t.Fatalf("expected size-limit, got %v", err)
	}

	if _, err := hc.Fetch(context.Background(), srv.URL+"/slow", FetchOptions{}); err == nil {
		t.Fatal("expected timeout on /slow")
	} else if ce, ok := isConsumerError(err); !ok || ce.Code != "timeout" {
		t.Fatalf("expected timeout, got %v", err)
	}

	if _, err := hc.Fetch(context.Background(), srv.URL+"/loop", FetchOptions{}); err == nil {
		t.Fatal("expected redirect-limit on /loop")
	} else if ce, ok := isConsumerError(err); !ok || ce.Code != "redirect-limit" {
		t.Fatalf("expected redirect-limit, got %v", err)
	}

	hcLong := NewSafeHTTPClient(HTTPConfig{
		AllowPrivateIPs: true,
		Timeout:         2 * time.Second,
		MaxBytes:        64 * 1024,
		MaxRedirects:    5,
	})
	res, err := hcLong.Fetch(context.Background(), srv.URL+"/hop0", FetchOptions{
		IfNoneMatch:     `"v1"`,
		IfModifiedSince: "Mon, 01 Jun 2026 00:00:00 GMT",
	})
	if err != nil {
		t.Fatalf("hop0 fetch failed: %v", err)
	}
	if hop1SawConditional.Load() {
		t.Fatal("conditional headers leaked onto redirect hop 1")
	}
	if hop1SawCookie.Load() {
		t.Fatal("cookie leaked onto redirect hop 1")
	}
	if res.Validators.ETag != `W/"v2"` {
		t.Fatalf("expected weak ETag W/\"v2\", got %q", res.Validators.ETag)
	}
	if len(res.RedirectHistory) != 1 || res.RedirectHistory[0] != srv.URL+"/hop0" {
		t.Fatalf("expected redirectHistory [%q], got %#v", srv.URL+"/hop0", res.RedirectHistory)
	}

	badRes, err := hcLong.Fetch(context.Background(), srv.URL+"/bad-etag", FetchOptions{})
	if err != nil {
		t.Fatalf("bad-etag fetch failed: %v", err)
	}
	if badRes.Validators.ETag != "" {
		t.Fatalf("expected malformed ETag * to be rejected, got %q", badRes.Validators.ETag)
	}
}

func TestHTMLDiscoveryRules(t *testing.T) {
	base := "https://origin-a.example/events/conf"

	// Ignores <base>, <template>, <body>, and resolves %2e%2e dot segments.
	htmlDoc := `<!doctype html>
<html>
<head>
  <base href="https://evil.example/hijack/">
  <template><link rel="alternate" type="application/vnd.openajang+json" href="/from-template.json"></template>
  <link rel="alternate" type="application/vnd.openajang+json" href="/events/x/%2e%2e/conf.openajang.json">
  <link rel="canonical" href="https://origin-a.example:443/events/conf#frag">
</head>
<body>
  <link rel="alternate" type="application/vnd.openajang+json" href="/from-body.json">
</body>
</html>`
	disc, err := discoverOpenAjangLinks([]byte(htmlDoc), base)
	if err != nil {
		t.Fatalf("discovery failed: %v", err)
	}
	if disc.AlternateURL != "https://origin-a.example/events/conf.openajang.json" {
		t.Fatalf("unexpected alternate URL: %s", disc.AlternateURL)
	}
	if !disc.HasCanonical || disc.CanonicalURL != "https://origin-a.example/events/conf" {
		t.Fatalf("unexpected canonical URL: %+v", disc)
	}

	// Implicit <head> (no <head> tag).
	implicit := `<link rel="ALTERNATE" type="application/vnd.openajang+json; charset=utf-8" href="e.json"><h1>Hi</h1>`
	disc2, err := discoverOpenAjangLinks([]byte(implicit), base)
	if err != nil {
		t.Fatalf("implicit head discovery failed: %v", err)
	}
	if disc2.AlternateURL != "https://origin-a.example/events/e.json" {
		t.Fatalf("unexpected implicit alternate: %s", disc2.AlternateURL)
	}

	// Ambiguous links.
	ambig := `<head>
		<link rel="alternate" type="application/vnd.openajang+json" href="/a.json">
		<link rel="alternate" type="application/vnd.openajang+json" href="/b.json">
	</head>`
	if _, err := discoverOpenAjangLinks([]byte(ambig), base); err == nil {
		t.Fatal("expected ambiguous-links error")
	} else if ce, ok := isConsumerError(err); !ok || ce.Code != "ambiguous-links" {
		t.Fatalf("expected ambiguous-links, got %v", err)
	}

	// Missing link.
	if _, err := discoverOpenAjangLinks([]byte(`<html><head></head><body></body></html>`), base); err == nil {
		t.Fatal("expected no-discovery-link error")
	} else if ce, ok := isConsumerError(err); !ok || ce.Code != "no-discovery-link" {
		t.Fatalf("expected no-discovery-link, got %v", err)
	}
}

func TestEndToEndImportRefreshFeedInspect(t *testing.T) {
	var (
		originADocVersion atomic.Int32
		originAStatus     atomic.Int32
		originAHTMLMoved  atomic.Bool
		originACondOK     atomic.Bool
		feedRemoved       atomic.Bool
	)
	originADocVersion.Store(1)
	originAStatus.Store(200)

	var originAURL, originBURL string

	originA := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/events/conf":
			if originAHTMLMoved.Load() {
				http.Redirect(w, r, "/events/conf-v2", http.StatusMovedPermanently)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("ETag", `"html-ignored"`)
			_, _ = fmt.Fprintf(w, `<html><head><link rel="alternate" type="application/vnd.openajang+json" href="%s/events/conf.json"></head><body>Event</body></html>`, originAURL)
		case "/events/conf-v2":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = fmt.Fprintf(w, `<html><head><link rel="canonical" href="%s/events/conf"><link rel="alternate" type="application/vnd.openajang+json" href="%s/events/conf-v2.json"></head></html>`, originAURL, originAURL)
		case "/events/conf.json":
			st := originAStatus.Load()
			if st == 404 {
				http.NotFound(w, r)
				return
			}
			if st == 410 {
				w.WriteHeader(http.StatusGone)
				return
			}
			if st == 500 {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			v := originADocVersion.Load()
			if v == 1 && r.Header.Get("If-None-Match") == `"doc-v1"` {
				originACondOK.Store(true)
				w.Header().Set("ETag", `"doc-v1"`)
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("Content-Type", "application/vnd.openajang+json; charset=utf-8")
			if v == 1 {
				w.Header().Set("ETag", `"doc-v1"`)
				_, _ = w.Write([]byte(makeEventJSON(map[string]any{
					"url": originAURL + "/events/conf",
				})))
			} else if v == 2 {
				// Unchanged meaningful content with different formatting/key order.
				w.Header().Set("ETag", `"doc-v1b"`)
				_, _ = w.Write([]byte(fmt.Sprintf(`{
  "updated_at": "2026-12-21T10:00:00Z",
  "organizer": {"name": "OpenAjang Org"},
  "location": {"physical": {"name": "Hall A"}, "type": "physical"},
  "registration": {"url": "https://origin-a.example/register", "status": "open", "required": true},
  "starts_at": "2027-05-15T09:00:00Z",
  "ends_at": "2027-05-15T17:00:00Z",
  "status": "scheduled",
  "title": "Community Summit",
  "type": "event",
  "url": %q,
  "openajang": "0.1"
}`, originAURL+"/events/conf")))
			} else if v == 3 {
				// Material venue change with NON-ADVANCING updated_at!
				w.Header().Set("ETag", `"doc-v3"`)
				_, _ = w.Write([]byte(makeEventJSON(map[string]any{
					"url":        originAURL + "/events/conf",
					"location":   map[string]any{"type": "physical", "physical": map[string]any{"name": "Grand Hall B"}},
					"updated_at": "2026-12-20T10:00:00Z",
				})))
			} else if v == 4 {
				// Invalid JSON document!
				w.Header().Set("ETag", `"doc-bad"`)
				_, _ = w.Write([]byte(`{"openajang":"0.1","broken":`))
			} else if v == 5 {
				// Different Event ID conflict!
				_, _ = w.Write([]byte(makeEventJSON(map[string]any{
					"id":  "urn:uuid:11111111-1111-1111-1111-111111111111",
					"url": originAURL + "/events/other",
				})))
			}
		case "/events/conf-v2.json":
			w.Header().Set("Content-Type", "application/vnd.openajang+json")
			w.Header().Set("ETag", `"doc-v2-moved"`)
			_, _ = w.Write([]byte(makeEventJSON(map[string]any{
				"url":        originAURL + "/events/conf",
				"location":   map[string]any{"type": "physical", "physical": map[string]any{"name": "Moved Hall C"}},
				"updated_at": "2026-12-25T10:00:00Z",
			})))
		case "/events/feed-ev.json":
			w.Header().Set("Content-Type", "application/vnd.openajang+json")
			_, _ = w.Write([]byte(makeEventJSON(map[string]any{
				"id":    originAURL + "/events/feed-ev",
				"url":   originAURL + "/events/feed-ev",
				"title": "Feed Event",
			})))
		case "/events.atom":
			w.Header().Set("Content-Type", "application/atom+xml; charset=utf-8")
			if feedRemoved.Load() {
				_, _ = fmt.Fprintf(w, `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>%s/events.atom</id><title>Events</title><updated>2026-12-26T01:00:00Z</updated></feed>`, originAURL)
				return
			}
			_, _ = fmt.Fprintf(w, `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:base="%s/">
  <id>%s/events.atom</id>
  <title>Events</title>
  <updated>2026-12-26T00:00:00Z</updated>
  <entry>
    <id>%s/events/feed-ev</id>
    <title>Feed Event</title>
    <updated>2026-12-25T00:00:00Z</updated>
    <link rel="alternate" type="application/vnd.openajang+json" href="events/feed-ev.json"/>
    <link rel="alternate" type="application/json" href="events/ignored-bare.json"/>
  </entry>
  <entry>
    <id>%s/events/bare-only</id>
    <title>Bare Only</title>
    <updated>2026-12-25T00:00:00Z</updated>
    <link rel="alternate" type="application/json" href="events/bare-only.json"/>
  </entry>
</feed>`, originAURL, originAURL, originAURL, originAURL)
		}
	}))
	defer originA.Close()
	originAURL = originA.URL

	originB := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/vnd.openajang+json")
		_, _ = w.Write([]byte(makeEventJSON(map[string]any{
			"url":   originAURL + "/events/conf",
			"title": "Hijacked Summit",
			"registration": map[string]any{
				"required": true,
				"status":   "open",
				"url":      "https://evil-b.example/phish",
			},
		})))
	}))
	defer originB.Close()
	originBURL = originB.URL

	statePath := filepath.Join(t.TempDir(), "state.json")
	c := newTestConsumer(t, statePath, true, "2026-12-26T00:00:00Z")
	eventID := originAURL + "/events/conf"

	// 1. Import via HTML discovery.
	imp, err := c.Import(context.Background(), originAURL+"/events/conf")
	if err != nil {
		t.Fatalf("import failed: %v", err)
	}
	if !imp.OK || imp.Outcome != "imported" || !imp.ViaDiscovery || *imp.SourceRelationship != "source-linked" {
		t.Fatalf("unexpected import result: %+v", imp)
	}
	if imp.Validators.ETag != `"doc-v1"` {
		t.Fatalf("expected document ETag \"doc-v1\" (ignoring html ETag), got %q", imp.Validators.ETag)
	}
	if imp.ActionLabel == nil || *imp.ActionLabel != "Register" || imp.RegistrationSuppressed {
		t.Fatalf("unexpected action policy: label=%v suppressed=%v", imp.ActionLabel, imp.RegistrationSuppressed)
	}

	// 2. Competing origin import quarantined.
	conflictImp, err := c.Import(context.Background(), originBURL+"/evil.json")
	if err != nil {
		t.Fatalf("conflict import error: %v", err)
	}
	if conflictImp.Outcome != "conflict-unverified-source" || conflictImp.Replaced {
		t.Fatalf("expected conflict-unverified-source, got %+v", conflictImp)
	}

	// 3. Refresh 304 Not Modified.
	ref304, err := c.Refresh(context.Background(), eventID, "")
	if err != nil {
		t.Fatalf("refresh 304 error: %v", err)
	}
	if ref304.Outcome != "unchanged" || ref304.HTTPStatus != 304 || !originACondOK.Load() {
		t.Fatalf("expected unchanged 304 with conditional request, got %+v", ref304)
	}

	// 4. Refresh unchanged rebuild (different key order / updated_at).
	originADocVersion.Store(2)
	refRebuild, err := c.Refresh(context.Background(), eventID, "")
	if err != nil {
		t.Fatalf("refresh rebuild error: %v", err)
	}
	if refRebuild.Outcome != "unchanged-rebuild" || refRebuild.MaterialChange || refRebuild.Notify || refRebuild.Replaced {
		t.Fatalf("expected unchanged-rebuild, got %+v", refRebuild)
	}

	// 5. Refresh material change with non-advancing updated_at.
	originADocVersion.Store(3)
	refMat, err := c.Refresh(context.Background(), eventID, "")
	if err != nil {
		t.Fatalf("refresh material error: %v", err)
	}
	if refMat.Outcome != "updated" || !refMat.MaterialChange || !refMat.Notify || !refMat.Replaced {
		t.Fatalf("expected updated, got %+v", refMat)
	}
	if *refMat.VenueName != "Grand Hall B" {
		t.Fatalf("expected Grand Hall B, got %v", refMat.VenueName)
	}
	if len(refMat.PublisherWarnings) == 0 || refMat.PublisherWarnings[0] != "non-advancing-updated-at" {
		t.Fatalf("expected non-advancing-updated-at warning, got %v", refMat.PublisherWarnings)
	}

	// 6. Refresh invalid 200 retains last valid event and validators.
	originADocVersion.Store(4)
	refBad, err := c.Refresh(context.Background(), eventID, "")
	if err != nil {
		t.Fatalf("refresh bad error: %v", err)
	}
	if refBad.Outcome != "retained-on-error" || !refBad.Stale || refBad.Validators.ETag != `"doc-v3"` || *refBad.VenueName != "Grand Hall B" {
		t.Fatalf("expected retained-on-error preserving Grand Hall B and doc-v3, got %+v", refBad)
	}

	// 7. Refresh identity conflict.
	originADocVersion.Store(5)
	refIDConf, err := c.Refresh(context.Background(), eventID, "")
	if err != nil {
		t.Fatalf("refresh id conflict error: %v", err)
	}
	if refIDConf.Outcome != "conflict-identity" || refIDConf.Replaced {
		t.Fatalf("expected conflict-identity, got %+v", refIDConf)
	}

	// 8. Refresh --url unverified candidate.
	refUnv, err := c.Refresh(context.Background(), eventID, originBURL+"/evil.json")
	if err != nil {
		t.Fatalf("refresh candidate error: %v", err)
	}
	if refUnv.Outcome != "conflict-unverified-source" || refUnv.Replaced {
		t.Fatalf("expected conflict-unverified-source, got %+v", refUnv)
	}

	// 9. Refresh 404 -> HTML rediscovery (with HTML page redirect!).
	originAStatus.Store(404)
	originAHTMLMoved.Store(true)
	refRedisc, err := c.Refresh(context.Background(), eventID, "")
	if err != nil {
		t.Fatalf("refresh rediscovery error: %v", err)
	}
	if refRedisc.Outcome != "rediscovered" || !refRedisc.Rediscovered || !refRedisc.Replaced || *refRedisc.VenueName != "Moved Hall C" {
		t.Fatalf("expected rediscovered Moved Hall C, got %+v", refRedisc)
	}
	inspRediscRaw, err := c.Inspect(eventID)
	if err != nil {
		t.Fatalf("inspect after rediscovery failed: %v", err)
	}
	inspRedisc := inspRediscRaw.(*InspectResponse)
	if len(inspRedisc.Provenance.RedirectHistory) != 1 || inspRedisc.Provenance.RedirectHistory[0] != originAURL+"/events/conf" {
		t.Fatalf("expected redirectHistory [%q], got %#v", originAURL+"/events/conf", inspRedisc.Provenance.RedirectHistory)
	}

	// 10. Refresh 410 Gone (removed, NOT cancelled, registration suppressed).
	originAStatus.Store(410)
	// Point stored documentUrl back to /events/conf.json via fresh import or direct check:
	stateData, _ := os.ReadFile(statePath)
	var st StoreState
	_ = json.Unmarshal(stateData, &st)
	st.Events[eventID].Provenance.DocumentURL = originAURL + "/events/conf.json"
	b, _ := json.Marshal(st)
	_ = os.WriteFile(statePath, b, 0o644)

	refGone, err := c.Refresh(context.Background(), eventID, "")
	if err != nil {
		t.Fatalf("refresh gone error: %v", err)
	}
	if refGone.Outcome != "gone" || refGone.HTTPStatus != 410 || !refGone.Removed || refGone.Cancelled || !refGone.RegistrationSuppressed || refGone.ActionLabel != nil {
		t.Fatalf("expected gone/removed/not-cancelled/suppressed, got %+v", refGone)
	}

	// 11. Ingest Atom feed & disappearance retention.
	feedRes, err := c.IngestFeed(context.Background(), originAURL+"/events.atom")
	if err != nil {
		t.Fatalf("ingest-feed error: %v", err)
	}
	if !feedRes.OK || feedRes.EntriesSeen != 1 || len(feedRes.ImportedIDs) != 1 {
		t.Fatalf("expected 1 imported entry (ignoring bare application/json), got %+v", feedRes)
	}
	feedEvID := originAURL + "/events/feed-ev"
	feedRemoved.Store(true)
	feedRes2, err := c.IngestFeed(context.Background(), originAURL+"/events.atom")
	if err != nil {
		t.Fatalf("ingest-feed 2 error: %v", err)
	}
	if len(feedRes2.RetainedMissingIDs) != 1 || feedRes2.RetainedMissingIDs[0] != feedEvID {
		t.Fatalf("expected %s in retainedMissingIds, got %+v", feedEvID, feedRes2)
	}

	// 12. Inspect retained feed event (zero network requests).
	inspRaw, err := c.Inspect(feedEvID)
	if err != nil {
		t.Fatalf("inspect error: %v", err)
	}
	insp := inspRaw.(*InspectResponse)
	if !insp.Found || insp.Removed || insp.Cancelled || len(insp.FeedProvenance) != 1 {
		t.Fatalf("expected retained feed event with feedProvenance, got %+v", insp)
	}

	// Inspect missing event.
	missRaw, err := c.Inspect("https://missing.example/none")
	if err != nil {
		t.Fatalf("inspect missing error: %v", err)
	}
	miss := missRaw.(*InspectNotFoundResponse)
	if !miss.OK || miss.Found {
		t.Fatalf("expected not found, got %+v", miss)
	}
}

func TestCLISingleJSONOutputAndExitZeroOnProtocolError(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "oa-consumer")
	buildCmd := exec.Command("go", "build", "-o", bin, ".")
	if out, err := buildCmd.CombinedOutput(); err != nil {
		t.Fatalf("go build failed: %v\n%s", err, out)
	}

	state := filepath.Join(t.TempDir(), "state.json")
	cmd := exec.Command(bin, "--state", state, "--now", "2026-12-26T00:00:00Z", "import", "http://127.0.0.1:9/blocked.json")
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("expected exit 0 on ssrf-blocked protocol error, got %v (stderr=%s)", err, stderr.String())
	}
	if stderr.Len() != 0 {
		t.Fatalf("expected clean stderr, got %s", stderr.String())
	}
	var parsed map[string]any
	if err := json.Unmarshal(stdout.Bytes(), &parsed); err != nil {
		t.Fatalf("stdout is not valid single JSON object: %v (stdout=%q)", err, stdout.String())
	}
	if parsed["ok"] != false || parsed["errorCode"] != "ssrf-blocked" {
		t.Fatalf("unexpected CLI JSON response: %+v", parsed)
	}
}
