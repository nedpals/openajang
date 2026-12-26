package main

import (
	"bytes"
	"fmt"
	"strings"

	"golang.org/x/net/html"
)

// DiscoveryResult contains the OpenAjang alternate link and optional canonical URL
// extracted from an HTML document's <head>.
type DiscoveryResult struct {
	AlternateURL   string
	CanonicalURL   string // Non-empty only when unambiguous.
	HasCanonical   bool
	CanonicalCount int
}

// discoverOpenAjangLinks parses HTML using an HTML5 parser and inspects ONLY direct
// child <link> elements of the parsed <head> element (which includes implicit <head>
// elements created by HTML5 parsing and ignores <base>, inert <template>, and <body>).
func discoverOpenAjangLinks(htmlBytes []byte, finalHTMLURL string) (*DiscoveryResult, error) {
	baseURL, err := validateAndNormalizeAbsoluteHTTPURL(finalHTMLURL)
	if err != nil {
		return nil, err
	}

	doc, err := html.Parse(bytes.NewReader(htmlBytes))
	if err != nil {
		return nil, newConsumerError("invalid-document", fmt.Sprintf("failed to parse HTML: %v", err))
	}

	headNode := findHeadElement(doc)
	if headNode == nil {
		return nil, newConsumerError("no-discovery-link", "HTML document has no <head> element")
	}

	altSeen := make(map[string]struct{})
	var altURL string

	canonSeen := make(map[string]struct{})
	var canonURL string

	// Inspect ONLY direct children of <head>.
	// This naturally ignores <base>, <template> contents, <noscript>, and <body> links.
	for child := headNode.FirstChild; child != nil; child = child.NextSibling {
		if child.Type != html.ElementNode || child.Data != "link" {
			continue
		}
		href, hasHref := getAttr(child, "href")
		if !hasHref || href == "" {
			continue
		}
		rel, hasRel := getAttr(child, "rel")
		if !hasRel {
			continue
		}

		isAlternate := hasRelToken(rel, "alternate")
		isCanonical := hasRelToken(rel, "canonical")

		if isAlternate {
			typeVal, hasType := getAttr(child, "type")
			if hasType && parseMediaType(typeVal) == mediaTypeOpenAjang {
				// Validate raw href BEFORE resolving/normalizing against finalHTMLURL.
				resolved, err := resolveValidatedRef(baseURL, href)
				if err != nil {
					return nil, err
				}
				norm := resolved.String()
				if _, exists := altSeen[norm]; !exists {
					altSeen[norm] = struct{}{}
					altURL = norm
				}
			}
		}

		if isCanonical {
			resolved, err := resolveValidatedRef(baseURL, href)
			if err != nil {
				// An invalid canonical link does not block a valid alternate link,
				// but makes canonical unusable for source-linked verification.
				canonSeen["__invalid__"+href] = struct{}{}
				continue
			}
			norm := resolved.String()
			if _, exists := canonSeen[norm]; !exists {
				canonSeen[norm] = struct{}{}
				canonURL = norm
			}
		}
	}

	if len(altSeen) == 0 {
		return nil, newConsumerError("no-discovery-link", "no <link rel=\"alternate\" type=\"application/vnd.openajang+json\"> found in <head>")
	}
	if len(altSeen) > 1 {
		return nil, newConsumerError("ambiguous-links", fmt.Sprintf("found %d distinct OpenAjang alternate links in <head>", len(altSeen)))
	}

	res := &DiscoveryResult{
		AlternateURL:   altURL,
		CanonicalCount: len(canonSeen),
	}
	if len(canonSeen) == 1 && !strings.HasPrefix(canonURL, "__invalid__") && canonURL != "" {
		res.CanonicalURL = canonURL
		res.HasCanonical = true
	}
	return res, nil
}

func findHeadElement(root *html.Node) *html.Node {
	// Standard HTML5 tree structure is Document -> html -> head.
	for c := root.FirstChild; c != nil; c = c.NextSibling {
		if c.Type == html.ElementNode && c.Data == "html" {
			for hc := c.FirstChild; hc != nil; hc = hc.NextSibling {
				if hc.Type == html.ElementNode && hc.Data == "head" {
					return hc
				}
			}
		}
	}
	return nil
}

func getAttr(n *html.Node, name string) (string, bool) {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, name) {
			return a.Val, true
		}
	}
	return "", false
}

func hasRelToken(relValue, token string) bool {
	for _, tok := range splitASCIIWhitespace(relValue) {
		if strings.EqualFold(tok, token) {
			return true
		}
	}
	return false
}

func splitASCIIWhitespace(s string) []string {
	var out []string
	start := -1
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case ' ', '\t', '\n', '\r', '\f':
			if start >= 0 {
				out = append(out, s[start:i])
				start = -1
			}
		default:
			if start < 0 {
				start = i
			}
		}
	}
	if start >= 0 {
		out = append(out, s[start:])
	}
	return out
}
