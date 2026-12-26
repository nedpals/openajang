package main

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"net/url"
	"strings"
)

const atomNamespace = "http://www.w3.org/2005/Atom"

// FeedEntry represents one parsed Atom 1.0 <entry> carrying an OpenAjang JSON link.
type FeedEntry struct {
	ID          string
	Updated     string
	DocumentURL string
	ErrorCode   string
	ErrorMsg    string
}

// parseAtomFeed parses an Atom 1.0 XML feed using encoding/xml (no external entities or DTDs).
// Extracts <entry> items with <id>, <updated>, and <link rel="alternate" type="application/vnd.openajang+json" href="...">.
// Strictly ignores bare application/json links.
func parseAtomFeed(xmlBytes []byte, feedBaseURL string) ([]FeedEntry, error) {
	baseURL, err := validateAndNormalizeAbsoluteHTTPURL(feedBaseURL)
	if err != nil {
		return nil, err
	}

	dec := xml.NewDecoder(bytes.NewReader(xmlBytes))
	dec.Strict = true
	dec.Entity = nil // No custom or external entities.

	var entries []FeedEntry
	var baseStack []*url.URL
	baseStack = append(baseStack, baseURL)

	sawRoot := false
	inEntry := false
	var currentTag string
	var currentID strings.Builder
	var currentUpdated strings.Builder
	var currentLinks map[string]struct{}
	var currentFirstLink string
	var currentLinkErr *ConsumerError
	entryDepth := 0

	var elemBaseDepths []int
	depth := 0

	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, newConsumerError("invalid-document", fmt.Sprintf("malformed Atom XML: %v", err))
		}

		switch t := tok.(type) {
		case xml.StartElement:
			depth++
			if !sawRoot {
				sawRoot = true
				if t.Name.Local != "feed" {
					return nil, newConsumerError("invalid-document", fmt.Sprintf("expected Atom <feed> root element, got <%s>", t.Name.Local))
				}
				if t.Name.Space != "" && t.Name.Space != atomNamespace {
					return nil, newConsumerError("invalid-document", fmt.Sprintf("unexpected root namespace: %s", t.Name.Space))
				}
			}

			// Handle xml:base per RFC 4287 / XML Base (FEEDS.md §1).
			if rawBase, ok := getXMLBaseAttr(t.Attr); ok && strings.TrimSpace(rawBase) != "" {
				curBase := baseStack[len(baseStack)-1]
				if resolved, err := resolveValidatedRef(curBase, strings.TrimSpace(rawBase)); err == nil {
					baseStack = append(baseStack, resolved)
					elemBaseDepths = append(elemBaseDepths, depth)
				}
			}

			if !inEntry {
				if t.Name.Local == "entry" && (t.Name.Space == "" || t.Name.Space == atomNamespace) {
					inEntry = true
					entryDepth = depth
					currentTag = ""
					currentID.Reset()
					currentUpdated.Reset()
					currentLinks = make(map[string]struct{})
					currentFirstLink = ""
					currentLinkErr = nil
				}
				continue
			}

			// Direct children of <entry>.
			if depth == entryDepth+1 && (t.Name.Space == "" || t.Name.Space == atomNamespace) {
				switch t.Name.Local {
				case "id":
					currentTag = "id"
				case "updated":
					currentTag = "updated"
				case "link":
					rel, hasRel := getXMLAttr(t.Attr, "rel")
					// RFC 4287: omitted rel defaults to "alternate".
					isAlt := !hasRel || strings.TrimSpace(rel) == "" || hasRelToken(rel, "alternate")
					if isAlt {
						typeVal, hasType := getXMLAttr(t.Attr, "type")
						// Strictly match application/vnd.openajang+json; ignore bare application/json.
						if hasType && parseMediaType(typeVal) == mediaTypeOpenAjang {
							href, hasHref := getXMLAttr(t.Attr, "href")
							if hasHref && href != "" {
								curBase := baseStack[len(baseStack)-1]
								resolved, err := resolveValidatedRef(curBase, href)
								if err != nil {
									if ce, ok := isConsumerError(err); ok {
										currentLinkErr = ce
									} else {
										currentLinkErr = newConsumerError("invalid-url", err.Error())
									}
								} else {
									norm := resolved.String()
									if _, exists := currentLinks[norm]; !exists {
										currentLinks[norm] = struct{}{}
										currentFirstLink = norm
									}
								}
							}
						}
					}
					currentTag = ""
				default:
					currentTag = ""
				}
			} else {
				currentTag = ""
			}

		case xml.CharData:
			if inEntry && depth == entryDepth+1 {
				switch currentTag {
				case "id":
					currentID.Write(t)
				case "updated":
					currentUpdated.Write(t)
				}
			}

		case xml.EndElement:
			if inEntry && depth == entryDepth+1 {
				currentTag = ""
			}
			if inEntry && depth == entryDepth {
				inEntry = false
				id := strings.TrimSpace(currentID.String())
				updated := strings.TrimSpace(currentUpdated.String())
				if currentLinkErr != nil {
					entries = append(entries, FeedEntry{
						ID:        id,
						Updated:   updated,
						ErrorCode: currentLinkErr.Code,
						ErrorMsg:  currentLinkErr.Message,
					})
				} else if len(currentLinks) > 1 {
					entries = append(entries, FeedEntry{
						ID:        id,
						Updated:   updated,
						ErrorCode: "ambiguous-links",
						ErrorMsg:  fmt.Sprintf("entry %q has %d distinct OpenAjang JSON links", id, len(currentLinks)),
					})
				} else if len(currentLinks) == 1 {
					entries = append(entries, FeedEntry{
						ID:          id,
						Updated:     updated,
						DocumentURL: currentFirstLink,
					})
				}
			}

			if len(elemBaseDepths) > 0 && elemBaseDepths[len(elemBaseDepths)-1] == depth {
				elemBaseDepths = elemBaseDepths[:len(elemBaseDepths)-1]
				baseStack = baseStack[:len(baseStack)-1]
			}
			depth--
		}
	}

	if !sawRoot {
		return nil, newConsumerError("invalid-document", "empty Atom XML document")
	}

	return entries, nil
}

func getXMLAttr(attrs []xml.Attr, local string) (string, bool) {
	for _, a := range attrs {
		if a.Name.Space == "" && a.Name.Local == local {
			return a.Value, true
		}
	}
	return "", false
}

func getXMLBaseAttr(attrs []xml.Attr) (string, bool) {
	for _, a := range attrs {
		if a.Name.Local == "base" && (a.Name.Space == "http://www.w3.org/XML/1998/namespace" || a.Name.Space == "xml") {
			return a.Value, true
		}
	}
	return "", false
}
