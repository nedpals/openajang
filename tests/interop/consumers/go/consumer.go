package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// StoreState is persisted to --state across adapter invocations.
type StoreState struct {
	Version int                      `json:"version"`
	Events  map[string]*StoredEvent  `json:"events"`
}

// StoredEvent holds the last valid event representation, provenance, validators, and conflicts.
type StoredEvent struct {
	EventID              string               `json:"eventId"`
	Event                map[string]any       `json:"event"`
	Stale                bool                 `json:"stale"`
	Removed              bool                 `json:"removed"`
	Cancelled            bool                 `json:"cancelled"`
	SourceRelationship   string               `json:"sourceRelationship"`
	RelationshipWarnings []string             `json:"relationshipWarnings"`
	PublisherWarnings    []string             `json:"publisherWarnings"`
	Provenance           Provenance           `json:"provenance"`
	FeedProvenance       []FeedProvenanceItem `json:"feedProvenance"`
	Validators           Validators           `json:"validators"`
	Conflicts            []ConflictRecord     `json:"conflicts"`
}

type Provenance struct {
	SuppliedURL          string        `json:"suppliedUrl"`
	FinalFetchedURL      string        `json:"finalFetchedUrl"`
	DocumentURL          string        `json:"documentUrl"`
	RetainedEventPageURL *string       `json:"retainedEventPageUrl"`
	DeclaredEventURL     string        `json:"declaredEventUrl"`
	SourceOrigin         string        `json:"sourceOrigin"`
	ViaDiscovery         bool          `json:"viaDiscovery"`
	RedirectHistory      []string `json:"redirectHistory"`
	ContentType          string        `json:"contentType"`
	RetrievedAt          string        `json:"retrievedAt"`
}

type FeedProvenanceItem struct {
	FeedURL      string `json:"feedUrl"`
	EntryID      string `json:"entryId"`
	EntryUpdated string `json:"entryUpdated"`
	RetrievedAt  string `json:"retrievedAt"`
}

type ConflictRecord struct {
	Kind         string `json:"kind"`
	RecordedAt   string `json:"recordedAt"`
	DocumentURL  string `json:"documentUrl,omitempty"`
	SourceOrigin string `json:"sourceOrigin,omitempty"`
	CandidateID  string `json:"candidateId,omitempty"`
	FeedURL      string `json:"feedUrl,omitempty"`
	Message      string `json:"message"`
}

// Response types matching tests/interop/ADAPTER-PROTOCOL.md.

type ImportResponse struct {
	OK                     bool          `json:"ok"`
	Outcome                string        `json:"outcome"`
	EventID                *string       `json:"eventId"`
	Title                  *string       `json:"title"`
	Status                 *string       `json:"status"`
	VenueName              *string       `json:"venueName"`
	ActionLabel            *string       `json:"actionLabel"`
	RegistrationSuppressed bool          `json:"registrationSuppressed"`
	ViaDiscovery           bool          `json:"viaDiscovery"`
	DocumentURL            *string       `json:"documentUrl"`
	FinalFetchedURL        *string       `json:"finalFetchedUrl"`
	DeclaredEventURL       *string       `json:"declaredEventUrl"`
	SourceOrigin           *string       `json:"sourceOrigin"`
	SourceRelationship     *string       `json:"sourceRelationship"`
	RelationshipWarnings   []string      `json:"relationshipWarnings"`
	RedirectHistory        []string `json:"redirectHistory"`
	Validators             Validators    `json:"validators"`
	ContentType            *string       `json:"contentType"`
	Replaced               bool          `json:"replaced"`
	ErrorCode              *string       `json:"errorCode"`
	ErrorMessage           *string       `json:"errorMessage"`
}

type RefreshResponse struct {
	OK                     bool       `json:"ok"`
	Outcome                string     `json:"outcome"`
	EventID                string     `json:"eventId"`
	HTTPStatus             int        `json:"httpStatus"`
	Replaced               bool       `json:"replaced"`
	MaterialChange         bool       `json:"materialChange"`
	Notify                 bool       `json:"notify"`
	Stale                  bool       `json:"stale"`
	Removed                bool       `json:"removed"`
	Cancelled              bool       `json:"cancelled"`
	Rediscovered           bool       `json:"rediscovered"`
	Status                 *string    `json:"status"`
	VenueName              *string    `json:"venueName"`
	ActionLabel            *string    `json:"actionLabel"`
	RegistrationSuppressed bool       `json:"registrationSuppressed"`
	DocumentURL            *string    `json:"documentUrl"`
	SourceOrigin           *string    `json:"sourceOrigin"`
	Validators             Validators `json:"validators"`
	PublisherWarnings      []string   `json:"publisherWarnings"`
	ErrorCode              *string    `json:"errorCode"`
	ErrorMessage           *string    `json:"errorMessage"`
}

type IngestFeedResponse struct {
	OK                 bool             `json:"ok"`
	FeedURL            string           `json:"feedUrl"`
	EntriesSeen        int              `json:"entriesSeen"`
	ImportedIDs        []string         `json:"importedIds"`
	UpdatedIDs         []string         `json:"updatedIds"`
	SkippedIDs         []string         `json:"skippedIds"`
	Conflicts          []ConflictRecord `json:"conflicts"`
	RetainedMissingIDs []string         `json:"retainedMissingIds"`
	ErrorCode          *string          `json:"errorCode"`
	ErrorMessage       *string          `json:"errorMessage"`
}

type InspectResponse struct {
	OK                     bool                 `json:"ok"`
	Found                  bool                 `json:"found"`
	EventID                string               `json:"eventId"`
	Title                  *string              `json:"title"`
	Status                 *string              `json:"status"`
	StartsAt               *string              `json:"startsAt"`
	EndsAt                 *string              `json:"endsAt"`
	PreviousStartsAt       []string             `json:"previousStartsAt"`
	UpdatedAt              *string              `json:"updatedAt"`
	VenueName              *string              `json:"venueName"`
	VenueStatus            *string              `json:"venueStatus"`
	RegistrationURL        *string              `json:"registrationUrl"`
	ActionLabel            *string              `json:"actionLabel"`
	RegistrationSuppressed bool                 `json:"registrationSuppressed"`
	Stale                  bool                 `json:"stale"`
	Removed                bool                 `json:"removed"`
	Cancelled              bool                 `json:"cancelled"`
	SourceRelationship     string               `json:"sourceRelationship"`
	RelationshipWarnings   []string             `json:"relationshipWarnings"`
	Provenance             Provenance           `json:"provenance"`
	FeedProvenance         []FeedProvenanceItem `json:"feedProvenance"`
	Validators             Validators           `json:"validators"`
	Conflicts              []ConflictRecord     `json:"conflicts"`
}

type InspectNotFoundResponse struct {
	OK      bool   `json:"ok"`
	Found   bool   `json:"found"`
	EventID string `json:"eventId"`
}

// Consumer coordinates retrieval, discovery, validation, and state persistence.
type Consumer struct {
	statePath string
	http      *SafeHTTPClient
	validator *EventValidator
	now       time.Time
	nowDate   string // YYYY-MM-DD derived from --now
}

func NewConsumer(statePath string, httpCfg HTTPConfig, schemaPath string, now time.Time, nowDate string) (*Consumer, error) {
	val, err := NewEventValidator(schemaPath)
	if err != nil {
		return nil, err
	}
	if nowDate == "" {
		nowDate = now.UTC().Format("2006-01-02")
	}
	return &Consumer{
		statePath: statePath,
		http:      NewSafeHTTPClient(httpCfg),
		validator: val,
		now:       now.UTC(),
		nowDate:   nowDate,
	}, nil
}

func (c *Consumer) loadState() (*StoreState, error) {
	data, err := os.ReadFile(c.statePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return &StoreState{
				Version: 1,
				Events:  make(map[string]*StoredEvent),
			}, nil
		}
		return nil, fmt.Errorf("failed to read state file: %w", err)
	}
	var st StoreState
	dec := json.NewDecoder(strings.NewReader(string(data)))
	dec.UseNumber()
	if err := dec.Decode(&st); err != nil {
		return nil, fmt.Errorf("failed to parse state file: %w", err)
	}
	if st.Events == nil {
		st.Events = make(map[string]*StoredEvent)
	}
	if st.Version == 0 {
		st.Version = 1
	}
	return &st, nil
}

func (c *Consumer) saveState(st *StoreState) error {
	dir := filepath.Dir(c.statePath)
	if dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("failed to create state directory: %w", err)
		}
	}
	encoded, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return fmt.Errorf("failed to encode state: %w", err)
	}
	tmp, err := os.CreateTemp(dir, ".openajang-state-*.tmp")
	if err != nil {
		return fmt.Errorf("failed to create temp state file: %w", err)
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(encoded); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return fmt.Errorf("failed to write temp state file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("failed to close temp state file: %w", err)
	}
	if err := os.Rename(tmpName, c.statePath); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("failed to commit state file: %w", err)
	}
	return nil
}

type resolvedCandidate struct {
	Event                map[string]any
	EventID              string
	ViaDiscovery         bool
	SuppliedURL          string
	FinalFetchedURL      string
	DocumentURL          string
	RetainedEventPageURL *string
	DeclaredEventURL     string
	SourceOrigin         string
	SourceRelationship   string
	RelationshipWarnings []string
	RedirectHistory      []string
	Validators           Validators
	ContentType          string
	HTTPStatus           int
	RetrievedAt          string
}

func (c *Consumer) nowISO() string {
	return c.now.UTC().Format("2006-01-02T15:04:05.000Z")
}

// resolveURL fetches a URL (direct JSON or HTML discovery), validates the event JSON,
// and classifies its source relationship.
func (c *Consumer) resolveURL(ctx context.Context, suppliedURL string, forceDirectJSON bool) (*resolvedCandidate, error) {
	accept := "application/vnd.openajang+json, application/json;q=0.9, text/html;q=0.8"
	if forceDirectJSON {
		accept = "application/vnd.openajang+json, application/json;q=0.9"
	}

	res, err := c.http.Fetch(ctx, suppliedURL, FetchOptions{Accept: accept})
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		return nil, &ConsumerError{
			Code:    "http-error",
			Message: fmt.Sprintf("HTTP %d from %s", res.StatusCode, res.FinalURL),
			Status:  res.StatusCode,
		}
	}

	switch res.MediaType {
	case mediaTypeOpenAjang, mediaTypeJSON:
		doc, err := c.validator.Validate(res.Body)
		if err != nil {
			return nil, err
		}
		declaredURL, _ := doc["url"].(string)
		return &resolvedCandidate{
			Event:                doc,
			EventID:              effectiveEventID(doc),
			ViaDiscovery:         false,
			SuppliedURL:          suppliedURL,
			FinalFetchedURL:      res.FinalURL,
			DocumentURL:          res.FinalURL,
			RetainedEventPageURL: nil,
			DeclaredEventURL:     declaredURL,
			SourceOrigin:         urlOrigin(res.FinalURL),
			SourceRelationship:   "unverified-direct",
			RelationshipWarnings: []string{},
			RedirectHistory:      nonNilStrings(res.RedirectHistory),
			Validators:           res.Validators,
			ContentType:          res.ContentType,
			HTTPStatus:           res.StatusCode,
			RetrievedAt:          c.nowISO(),
		}, nil

	case mediaTypeHTML, mediaTypeXHTML:
		if forceDirectJSON {
			return nil, newConsumerError("invalid-content-type", fmt.Sprintf("expected JSON media type, got %q", res.ContentType))
		}
		disc, err := discoverOpenAjangLinks(res.Body, res.FinalURL)
		if err != nil {
			return nil, err
		}

		// Fetch discovered JSON endpoint directly (recursive HTML discovery is forbidden).
		// HTML page validators MUST be ignored; only the JSON response's validators are kept.
		docRes, err := c.http.Fetch(ctx, disc.AlternateURL, FetchOptions{
			Accept: "application/vnd.openajang+json, application/json;q=0.9",
		})
		if err != nil {
			return nil, err
		}
		if docRes.StatusCode != http.StatusOK {
			return nil, &ConsumerError{
				Code:    "http-error",
				Message: fmt.Sprintf("HTTP %d from discovered document %s", docRes.StatusCode, docRes.FinalURL),
				Status:  docRes.StatusCode,
			}
		}
		if docRes.MediaType != mediaTypeOpenAjang && docRes.MediaType != mediaTypeJSON {
			return nil, newConsumerError("invalid-content-type", fmt.Sprintf("discovered endpoint returned unexpected media type %q", docRes.ContentType))
		}

		doc, err := c.validator.Validate(docRes.Body)
		if err != nil {
			return nil, err
		}

		declaredURL, _ := doc["url"].(string)
		sourceRel, relWarnings := classifyDiscoveryRelationship(declaredURL, res.FinalURL, disc)
		pageURL := res.FinalURL

		combinedRedirects := make([]string, 0, len(res.RedirectHistory)+len(docRes.RedirectHistory))
		combinedRedirects = append(combinedRedirects, res.RedirectHistory...)
		combinedRedirects = append(combinedRedirects, docRes.RedirectHistory...)

		return &resolvedCandidate{
			Event:                doc,
			EventID:              effectiveEventID(doc),
			ViaDiscovery:         true,
			SuppliedURL:          suppliedURL,
			FinalFetchedURL:      res.FinalURL,
			DocumentURL:          docRes.FinalURL,
			RetainedEventPageURL: &pageURL,
			DeclaredEventURL:     declaredURL,
			SourceOrigin:         urlOrigin(docRes.FinalURL),
			SourceRelationship:   sourceRel,
			RelationshipWarnings: relWarnings,
			RedirectHistory:      combinedRedirects,
			Validators:           docRes.Validators,
			ContentType:          docRes.ContentType,
			HTTPStatus:           docRes.StatusCode,
			RetrievedAt:          c.nowISO(),
		}, nil

	default:
		return nil, newConsumerError("invalid-content-type", fmt.Sprintf("unsupported media type %q", res.ContentType))
	}
}

func classifyDiscoveryRelationship(declaredURL, finalHTMLURL string, disc *DiscoveryResult) (string, []string) {
	normDeclared, err := normalizeDiscoveryURL(declaredURL)
	if err != nil {
		return "relationship-mismatch", []string{fmt.Sprintf("declared event.url could not be normalized: %v", err)}
	}
	normHTML, err := normalizeDiscoveryURL(finalHTMLURL)
	if err == nil && normDeclared == normHTML {
		return "source-linked", []string{}
	}
	if disc != nil && disc.HasCanonical && normDeclared == disc.CanonicalURL {
		return "source-linked", []string{}
	}
	return "relationship-mismatch", []string{
		fmt.Sprintf("declared event.url (%s) does not match final HTML URL (%s) or unambiguous canonical link", declaredURL, finalHTMLURL),
	}
}

func isContinuityConfirmed(stored *StoredEvent, candidateDocURL, candidateOrigin string, redirectHistory []string) bool {
	storedNormDoc, err1 := normalizeDiscoveryURL(stored.Provenance.DocumentURL)
	candNormDoc, err2 := normalizeDiscoveryURL(candidateDocURL)
	if err1 == nil && err2 == nil && storedNormDoc == candNormDoc && stored.Provenance.SourceOrigin == candidateOrigin {
		return true
	}
	// Confirmed if reached via redirect chain from stored.Provenance.DocumentURL.
	if err1 == nil {
		for _, hop := range redirectHistory {
			hopNorm, err := normalizeDiscoveryURL(hop)
			if err == nil && hopNorm == storedNormDoc {
				return true
			}
		}
	}
	return false
}

// Import handles the `import <url>` subcommand.
func (c *Consumer) Import(ctx context.Context, rawURL string) (*ImportResponse, error) {
	st, err := c.loadState()
	if err != nil {
		return nil, err
	}

	cand, err := c.resolveURL(ctx, rawURL, false)
	if err != nil {
		ce, ok := isConsumerError(err)
		code := "network-error"
		msg := err.Error()
		if ok {
			code = ce.Code
			msg = ce.Message
		}
		return &ImportResponse{
			OK:                   false,
			Outcome:              "error",
			RelationshipWarnings: []string{},
			RedirectHistory:      []string{},
			ErrorCode:            strPtr(code),
			ErrorMessage:         strPtr(msg),
		}, nil
	}

	actionLabel, regSuppressed := computeActionPolicy(cand.Event, c.now, c.nowDate, false)
	title, _ := cand.Event["title"].(string)
	status, _ := cand.Event["status"].(string)
	venueName, _ := extractVenue(cand.Event)

	if existing, exists := st.Events[cand.EventID]; exists {
		if !isContinuityConfirmed(existing, cand.DocumentURL, cand.SourceOrigin, cand.RedirectHistory) {
			existing.Conflicts = append(existing.Conflicts, ConflictRecord{
				Kind:         "unverified-source",
				RecordedAt:   c.nowISO(),
				DocumentURL:  cand.DocumentURL,
				SourceOrigin: cand.SourceOrigin,
				CandidateID:  cand.EventID,
				Message:      fmt.Sprintf("unverified import source %s attempted to overwrite event bound to %s", cand.SourceOrigin, existing.Provenance.SourceOrigin),
			})
			if err := c.saveState(st); err != nil {
				return nil, err
			}
			return &ImportResponse{
				OK:                     true,
				Outcome:                "conflict-unverified-source",
				EventID:                strPtr(cand.EventID),
				Title:                  strPtr(title),
				Status:                 strPtr(status),
				VenueName:              venueName,
				ActionLabel:            actionLabel,
				RegistrationSuppressed: regSuppressed,
				ViaDiscovery:           cand.ViaDiscovery,
				DocumentURL:            strPtr(cand.DocumentURL),
				FinalFetchedURL:        strPtr(cand.FinalFetchedURL),
				DeclaredEventURL:       strPtr(cand.DeclaredEventURL),
				SourceOrigin:           strPtr(cand.SourceOrigin),
				SourceRelationship:     strPtr(cand.SourceRelationship),
				RelationshipWarnings:   nonNilStrings(cand.RelationshipWarnings),
				RedirectHistory:        nonNilStrings(cand.RedirectHistory),
				Validators:             cand.Validators,
				ContentType:            strPtr(cand.ContentType),
				Replaced:               false,
			}, nil
		}

		// Confirmed same-source update.
		material, err := isMaterialChange(existing.Event, cand.Event)
		if err != nil {
			return nil, err
		}
		warnings := append([]string{}, existing.PublisherWarnings...)
		if material && isNonAdvancingUpdatedAt(existing.Event, cand.Event) {
			warnings = appendUnique(warnings, "non-advancing-updated-at")
		}
		existing.Event = cand.Event
		existing.Stale = false
		existing.Removed = false
		existing.Cancelled = status == "cancelled"
		existing.PublisherWarnings = nonNilStrings(warnings)
		nextViaDiscovery := cand.ViaDiscovery
		nextFinalFetchedURL := cand.FinalFetchedURL
		nextRetainedPageURL := cand.RetainedEventPageURL
		nextSourceRel := cand.SourceRelationship
		nextRelWarnings := nonNilStrings(cand.RelationshipWarnings)
		if !cand.ViaDiscovery && existing.Provenance.ViaDiscovery {
			nextViaDiscovery = true
			nextFinalFetchedURL = existing.Provenance.FinalFetchedURL
			nextRetainedPageURL = existing.Provenance.RetainedEventPageURL
			nextSourceRel = existing.SourceRelationship
			nextRelWarnings = nonNilStrings(existing.RelationshipWarnings)
		}
		existing.SourceRelationship = nextSourceRel
		existing.RelationshipWarnings = nextRelWarnings
		existing.Provenance = Provenance{
			SuppliedURL:          cand.SuppliedURL,
			FinalFetchedURL:      nextFinalFetchedURL,
			DocumentURL:          cand.DocumentURL,
			RetainedEventPageURL: nextRetainedPageURL,
			DeclaredEventURL:     cand.DeclaredEventURL,
			SourceOrigin:         cand.SourceOrigin,
			ViaDiscovery:         nextViaDiscovery,
			RedirectHistory:      nonNilStrings(cand.RedirectHistory),
			ContentType:          cand.ContentType,
			RetrievedAt:          cand.RetrievedAt,
		}
		existing.Validators = cand.Validators
		if err := c.saveState(st); err != nil {
			return nil, err
		}
		return &ImportResponse{
			OK:                     true,
			Outcome:                "updated",
			EventID:                strPtr(cand.EventID),
			Title:                  strPtr(title),
			Status:                 strPtr(status),
			VenueName:              venueName,
			ActionLabel:            actionLabel,
			RegistrationSuppressed: regSuppressed,
			ViaDiscovery:           nextViaDiscovery,
			DocumentURL:            strPtr(cand.DocumentURL),
			FinalFetchedURL:        strPtr(nextFinalFetchedURL),
			DeclaredEventURL:       strPtr(cand.DeclaredEventURL),
			SourceOrigin:           strPtr(cand.SourceOrigin),
			SourceRelationship:     strPtr(nextSourceRel),
			RelationshipWarnings:   nextRelWarnings,
			RedirectHistory:        nonNilStrings(cand.RedirectHistory),
			Validators:             cand.Validators,
			ContentType:            strPtr(cand.ContentType),
			Replaced:               true,
		}, nil
	}

	st.Events[cand.EventID] = &StoredEvent{
		EventID:              cand.EventID,
		Event:                cand.Event,
		Stale:                false,
		Removed:              false,
		Cancelled:            status == "cancelled",
		SourceRelationship:   cand.SourceRelationship,
		RelationshipWarnings: nonNilStrings(cand.RelationshipWarnings),
		PublisherWarnings:    []string{},
		Provenance: Provenance{
			SuppliedURL:          cand.SuppliedURL,
			FinalFetchedURL:      cand.FinalFetchedURL,
			DocumentURL:          cand.DocumentURL,
			RetainedEventPageURL: cand.RetainedEventPageURL,
			DeclaredEventURL:     cand.DeclaredEventURL,
			SourceOrigin:         cand.SourceOrigin,
			ViaDiscovery:         cand.ViaDiscovery,
			RedirectHistory:      nonNilStrings(cand.RedirectHistory),
			ContentType:          cand.ContentType,
			RetrievedAt:          cand.RetrievedAt,
		},
		FeedProvenance: []FeedProvenanceItem{},
		Validators:     cand.Validators,
		Conflicts:      []ConflictRecord{},
	}

	if err := c.saveState(st); err != nil {
		return nil, err
	}

	return &ImportResponse{
		OK:                     true,
		Outcome:                "imported",
		EventID:                strPtr(cand.EventID),
		Title:                  strPtr(title),
		Status:                 strPtr(status),
		VenueName:              venueName,
		ActionLabel:            actionLabel,
		RegistrationSuppressed: regSuppressed,
		ViaDiscovery:           cand.ViaDiscovery,
		DocumentURL:            strPtr(cand.DocumentURL),
		FinalFetchedURL:        strPtr(cand.FinalFetchedURL),
		DeclaredEventURL:       strPtr(cand.DeclaredEventURL),
		SourceOrigin:           strPtr(cand.SourceOrigin),
		SourceRelationship:     strPtr(cand.SourceRelationship),
		RelationshipWarnings:   nonNilStrings(cand.RelationshipWarnings),
		RedirectHistory:        nonNilStrings(cand.RedirectHistory),
		Validators:             cand.Validators,
		ContentType:            strPtr(cand.ContentType),
		Replaced:               true,
	}, nil
}

// Refresh handles the `refresh <event_id> [--url <candidate_url>]` subcommand.
func (c *Consumer) Refresh(ctx context.Context, eventID, candidateURL string) (*RefreshResponse, error) {
	st, err := c.loadState()
	if err != nil {
		return nil, err
	}

	stored, exists := st.Events[eventID]
	if !exists {
		return &RefreshResponse{
			OK:                false,
			Outcome:           "not-stored",
			EventID:           eventID,
			PublisherWarnings: []string{},
			ErrorCode:         strPtr("not-stored"),
			ErrorMessage:      strPtr(fmt.Sprintf("event %q is not stored", eventID)),
		}, nil
	}

	isCandidate := candidateURL != ""
	targetURL := stored.Provenance.DocumentURL
	opts := FetchOptions{
		Accept: "application/vnd.openajang+json, application/json;q=0.9",
	}
	if isCandidate {
		targetURL = candidateURL
	} else {
		opts.IfNoneMatch = stored.Validators.ETag
		opts.IfModifiedSince = stored.Validators.LastModified
	}

	res, err := c.http.Fetch(ctx, targetURL, opts)
	if err != nil {
		ce, ok := isConsumerError(err)
		code := "network-error"
		msg := err.Error()
		if ok {
			code = ce.Code
			msg = ce.Message
		}
		stored.Stale = true
		if err := c.saveState(st); err != nil {
			return nil, err
		}
		return c.buildRefreshFromStored(stored, true, "retained-on-error", 0, false, false, false, false, nil, code, msg), nil
	}

	switch res.StatusCode {
	case http.StatusNotModified:
		// Unsolicited 304 (when no conditional headers were sent) is retained-on-error.
		if !res.SentConditional {
			stored.Stale = true
			if err := c.saveState(st); err != nil {
				return nil, err
			}
			return c.buildRefreshFromStored(stored, true, "retained-on-error", 304, false, false, false, false, nil, "http-error", "received unsolicited 304 Not Modified"), nil
		}
		// Merge returned validators with stored validators.
		if res.Validators.ETag != "" {
			stored.Validators.ETag = res.Validators.ETag
		}
		if res.Validators.LastModified != "" {
			stored.Validators.LastModified = res.Validators.LastModified
		}
		stored.Stale = false
		stored.Provenance.RetrievedAt = c.nowISO()
		if err := c.saveState(st); err != nil {
			return nil, err
		}
		return c.buildRefreshFromStored(stored, true, "unchanged", 304, false, false, false, false, nil, "", ""), nil

	case http.StatusOK:
		if res.MediaType != mediaTypeOpenAjang && res.MediaType != mediaTypeJSON {
			stored.Stale = true
			if err := c.saveState(st); err != nil {
				return nil, err
			}
			return c.buildRefreshFromStored(stored, true, "retained-on-error", 200, false, false, false, false, nil, "invalid-content-type", fmt.Sprintf("unexpected media type %q", res.ContentType)), nil
		}
		doc, err := c.validator.Validate(res.Body)
		if err != nil {
			stored.Stale = true
			if err := c.saveState(st); err != nil {
				return nil, err
			}
			ce, _ := isConsumerError(err)
			code := "invalid-document"
			msg := err.Error()
			if ce != nil {
				code = ce.Code
				msg = ce.Message
			}
			return c.buildRefreshFromStored(stored, true, "retained-on-error", 200, false, false, false, false, nil, code, msg), nil
		}

		candID := effectiveEventID(doc)
		candOrigin := urlOrigin(res.FinalURL)
		if candID != stored.EventID {
			stored.Conflicts = append(stored.Conflicts, ConflictRecord{
				Kind:         "identity",
				RecordedAt:   c.nowISO(),
				DocumentURL:  res.FinalURL,
				SourceOrigin: candOrigin,
				CandidateID:  candID,
				Message:      fmt.Sprintf("refresh returned different Event ID %q (expected %q)", candID, stored.EventID),
			})
			if err := c.saveState(st); err != nil {
				return nil, err
			}
			return c.buildRefreshFromStored(stored, true, "conflict-identity", 200, false, false, false, false, nil, "", ""), nil
		}

		// Source continuity check.
		confirmed := !isCandidate || isContinuityConfirmed(stored, res.FinalURL, candOrigin, res.RedirectHistory)
		if !confirmed {
			stored.Conflicts = append(stored.Conflicts, ConflictRecord{
				Kind:         "unverified-source",
				RecordedAt:   c.nowISO(),
				DocumentURL:  res.FinalURL,
				SourceOrigin: candOrigin,
				CandidateID:  candID,
				Message:      fmt.Sprintf("candidate source %s lacks confirmed continuity from %s", candOrigin, stored.Provenance.SourceOrigin),
			})
			if err := c.saveState(st); err != nil {
				return nil, err
			}
			return c.buildRefreshFromStored(stored, true, "conflict-unverified-source", 200, false, false, false, false, nil, "", ""), nil
		}

		material, err := isMaterialChange(stored.Event, doc)
		if err != nil {
			return nil, err
		}
		if !material {
			stored.Stale = false
			stored.Validators = res.Validators
			stored.Provenance.RetrievedAt = c.nowISO()
			if len(res.RedirectHistory) > 0 {
				stored.Provenance.DocumentURL = res.FinalURL
				stored.Provenance.SourceOrigin = candOrigin
				stored.Provenance.RedirectHistory = nonNilStrings(res.RedirectHistory)
			}
			if err := c.saveState(st); err != nil {
				return nil, err
			}
			return c.buildRefreshFromStored(stored, true, "unchanged-rebuild", 200, false, false, false, false, nil, "", ""), nil
		}

		pubWarnings := []string{}
		if isNonAdvancingUpdatedAt(stored.Event, doc) {
			pubWarnings = append(pubWarnings, "non-advancing-updated-at")
		}
		newStatus, _ := doc["status"].(string)
		stored.Event = doc
		stored.Stale = false
		stored.Removed = false
		stored.Cancelled = newStatus == "cancelled"
		stored.PublisherWarnings = pubWarnings
		stored.Validators = res.Validators
		stored.Provenance.DocumentURL = res.FinalURL
		stored.Provenance.DeclaredEventURL, _ = doc["url"].(string)
		stored.Provenance.SourceOrigin = candOrigin
		stored.Provenance.ContentType = res.ContentType
		stored.Provenance.RetrievedAt = c.nowISO()
		if len(res.RedirectHistory) > 0 {
			stored.Provenance.RedirectHistory = nonNilStrings(res.RedirectHistory)
		}
		if err := c.saveState(st); err != nil {
			return nil, err
		}
		return c.buildRefreshFromStored(stored, true, "updated", 200, true, true, true, false, pubWarnings, "", ""), nil

	case http.StatusNotFound:
		// If we have a retainedEventPageUrl, attempt automatic HTML rediscovery.
		if !isCandidate && stored.Provenance.RetainedEventPageURL != nil && *stored.Provenance.RetainedEventPageURL != "" {
			discCand, discErr := c.resolveURL(ctx, *stored.Provenance.RetainedEventPageURL, false)
			if discErr == nil {
				if discCand.EventID != stored.EventID {
					stored.Conflicts = append(stored.Conflicts, ConflictRecord{
						Kind:         "identity",
						RecordedAt:   c.nowISO(),
						DocumentURL:  discCand.DocumentURL,
						SourceOrigin: discCand.SourceOrigin,
						CandidateID:  discCand.EventID,
						Message:      fmt.Sprintf("rediscovery yielded different Event ID %q (expected %q)", discCand.EventID, stored.EventID),
					})
					if err := c.saveState(st); err != nil {
						return nil, err
					}
					return c.buildRefreshFromStored(stored, true, "conflict-identity", 404, false, false, false, false, nil, "", ""), nil
				}

				material, err := isMaterialChange(stored.Event, discCand.Event)
				if err != nil {
					return nil, err
				}
				pubWarnings := []string{}
				if material && isNonAdvancingUpdatedAt(stored.Event, discCand.Event) {
					pubWarnings = append(pubWarnings, "non-advancing-updated-at")
				}
				newStatus, _ := discCand.Event["status"].(string)
				stored.Event = discCand.Event
				stored.Stale = false
				stored.Removed = false
				stored.Cancelled = newStatus == "cancelled"
				stored.SourceRelationship = discCand.SourceRelationship
				stored.RelationshipWarnings = nonNilStrings(discCand.RelationshipWarnings)
				stored.PublisherWarnings = pubWarnings
				stored.Validators = discCand.Validators
				stored.Provenance.DocumentURL = discCand.DocumentURL
				stored.Provenance.FinalFetchedURL = discCand.FinalFetchedURL
				stored.Provenance.RetainedEventPageURL = discCand.RetainedEventPageURL
				stored.Provenance.DeclaredEventURL = discCand.DeclaredEventURL
				stored.Provenance.SourceOrigin = discCand.SourceOrigin
				stored.Provenance.RedirectHistory = nonNilStrings(discCand.RedirectHistory)
				stored.Provenance.ContentType = discCand.ContentType
				stored.Provenance.RetrievedAt = discCand.RetrievedAt
				if err := c.saveState(st); err != nil {
					return nil, err
				}
				return c.buildRefreshFromStored(stored, true, "rediscovered", 200, true, material, material, true, pubWarnings, "", ""), nil
			}
			// Rediscovery failed: retain last valid event, mark stale, cancelled: false.
			stored.Stale = true
			if err := c.saveState(st); err != nil {
				return nil, err
			}
			ce, ok := isConsumerError(discErr)
			code := "http-error"
			msg := fmt.Sprintf("document returned 404 and rediscovery failed: %v", discErr)
			if ok {
				code = ce.Code
				msg = ce.Message
			}
			return c.buildRefreshFromStored(stored, true, "not-found", 404, false, false, false, false, nil, code, msg), nil
		}

		stored.Stale = true
		if err := c.saveState(st); err != nil {
			return nil, err
		}
		return c.buildRefreshFromStored(stored, true, "not-found", 404, false, false, false, false, nil, "http-error", "document returned 404 Not Found"), nil

	case http.StatusGone:
		stored.Removed = true
		stored.Cancelled = false
		stored.Stale = false
		if err := c.saveState(st); err != nil {
			return nil, err
		}
		return c.buildRefreshFromStored(stored, true, "gone", 410, false, false, false, false, nil, "", ""), nil

	default:
		stored.Stale = true
		if err := c.saveState(st); err != nil {
			return nil, err
		}
		return c.buildRefreshFromStored(stored, true, "retained-on-error", res.StatusCode, false, false, false, false, nil, "http-error", fmt.Sprintf("unexpected HTTP status %d", res.StatusCode)), nil
	}
}

func (c *Consumer) buildRefreshFromStored(
	stored *StoredEvent,
	ok bool,
	outcome string,
	httpStatus int,
	replaced bool,
	materialChange bool,
	notify bool,
	rediscovered bool,
	pubWarnings []string,
	errCode string,
	errMsg string,
) *RefreshResponse {
	actionLabel, regSuppressed := computeActionPolicy(stored.Event, c.now, c.nowDate, stored.Removed)
	status, _ := stored.Event["status"].(string)
	venueName, _ := extractVenue(stored.Event)
	return &RefreshResponse{
		OK:                     ok,
		Outcome:                outcome,
		EventID:                stored.EventID,
		HTTPStatus:             httpStatus,
		Replaced:               replaced,
		MaterialChange:         materialChange,
		Notify:                 notify,
		Stale:                  stored.Stale,
		Removed:                stored.Removed,
		Cancelled:              stored.Cancelled,
		Rediscovered:           rediscovered,
		Status:                 strPtr(status),
		VenueName:              venueName,
		ActionLabel:            actionLabel,
		RegistrationSuppressed: regSuppressed,
		DocumentURL:            strPtr(stored.Provenance.DocumentURL),
		SourceOrigin:           strPtr(stored.Provenance.SourceOrigin),
		Validators:             stored.Validators,
		PublisherWarnings:      nonNilStrings(pubWarnings),
		ErrorCode:              nullableStr(errCode),
		ErrorMessage:           nullableStr(errMsg),
	}
}

// IngestFeed handles the `ingest-feed <feed_url>` subcommand.
func (c *Consumer) IngestFeed(ctx context.Context, feedURL string) (*IngestFeedResponse, error) {
	st, err := c.loadState()
	if err != nil {
		return nil, err
	}

	resp := &IngestFeedResponse{
		OK:                 true,
		FeedURL:            feedURL,
		ImportedIDs:        []string{},
		UpdatedIDs:         []string{},
		SkippedIDs:         []string{},
		Conflicts:          []ConflictRecord{},
		RetainedMissingIDs: []string{},
	}

	res, err := c.http.Fetch(ctx, feedURL, FetchOptions{
		Accept: "application/atom+xml, application/xml;q=0.9, text/xml;q=0.8",
	})
	if err != nil {
		ce, ok := isConsumerError(err)
		code := "network-error"
		msg := err.Error()
		if ok {
			code = ce.Code
			msg = ce.Message
		}
		resp.OK = false
		resp.ErrorCode = strPtr(code)
		resp.ErrorMessage = strPtr(msg)
		return resp, nil
	}
	if res.StatusCode != http.StatusOK {
		resp.OK = false
		resp.ErrorCode = strPtr("http-error")
		resp.ErrorMessage = strPtr(fmt.Sprintf("feed returned HTTP %d", res.StatusCode))
		return resp, nil
	}
	if res.MediaType != mediaTypeAtom && res.MediaType != mediaTypeAppXML && res.MediaType != mediaTypeTextXML {
		resp.OK = false
		resp.ErrorCode = strPtr("invalid-content-type")
		resp.ErrorMessage = strPtr(fmt.Sprintf("expected Atom XML media type, got %q", res.ContentType))
		return resp, nil
	}

	normFeedURL := res.FinalURL
	resp.FeedURL = normFeedURL

	entries, err := parseAtomFeed(res.Body, normFeedURL)
	if err != nil {
		ce, ok := isConsumerError(err)
		code := "invalid-document"
		msg := err.Error()
		if ok {
			code = ce.Code
			msg = ce.Message
		}
		resp.OK = false
		resp.ErrorCode = strPtr(code)
		resp.ErrorMessage = strPtr(msg)
		return resp, nil
	}

	resp.EntriesSeen = len(entries)
	seenEventIDs := make(map[string]struct{})
	retrievedAt := c.nowISO()

	for _, entry := range entries {
		if entry.ErrorCode != "" {
			cf := ConflictRecord{
				Kind:        entry.ErrorCode,
				RecordedAt:  retrievedAt,
				CandidateID: entry.ID,
				FeedURL:     normFeedURL,
				Message:     entry.ErrorMsg,
			}
			resp.Conflicts = append(resp.Conflicts, cf)
			if entry.ID != "" {
				resp.SkippedIDs = append(resp.SkippedIDs, entry.ID)
			}
			continue
		}

		cand, err := c.resolveURL(ctx, entry.DocumentURL, true)
		if err != nil {
			ce, ok := isConsumerError(err)
			kind := "invalid-document"
			msg := err.Error()
			if ok {
				kind = ce.Code
				msg = ce.Message
			}
			cf := ConflictRecord{
				Kind:        kind,
				RecordedAt:  retrievedAt,
				DocumentURL: entry.DocumentURL,
				CandidateID: entry.ID,
				FeedURL:     normFeedURL,
				Message:     msg,
			}
			resp.Conflicts = append(resp.Conflicts, cf)
			if entry.ID != "" {
				resp.SkippedIDs = append(resp.SkippedIDs, entry.ID)
			}
			continue
		}

		// Verify effective Event ID matches Atom entry <id> per FEEDS.md §2.
		if entry.ID != "" && cand.EventID != entry.ID {
			cf := ConflictRecord{
				Kind:         "identity",
				RecordedAt:   retrievedAt,
				DocumentURL:  cand.DocumentURL,
				SourceOrigin: cand.SourceOrigin,
				CandidateID:  cand.EventID,
				FeedURL:      normFeedURL,
				Message:      fmt.Sprintf("feed entry id %q does not match document effective Event ID %q", entry.ID, cand.EventID),
			}
			resp.Conflicts = append(resp.Conflicts, cf)
			if existing, ok := st.Events[entry.ID]; ok {
				existing.Conflicts = append(existing.Conflicts, cf)
			}
			resp.SkippedIDs = append(resp.SkippedIDs, entry.ID)
			continue
		}

		seenEventIDs[cand.EventID] = struct{}{}
		fp := FeedProvenanceItem{
			FeedURL:      normFeedURL,
			EntryID:      entry.ID,
			EntryUpdated: entry.Updated,
			RetrievedAt:  retrievedAt,
		}

		if existing, exists := st.Events[cand.EventID]; exists {
			if !isContinuityConfirmed(existing, cand.DocumentURL, cand.SourceOrigin, cand.RedirectHistory) {
				cf := ConflictRecord{
					Kind:         "unverified-source",
					RecordedAt:   retrievedAt,
					DocumentURL:  cand.DocumentURL,
					SourceOrigin: cand.SourceOrigin,
					CandidateID:  cand.EventID,
					FeedURL:      normFeedURL,
					Message:      fmt.Sprintf("feed entry source %s lacks confirmed continuity from %s", cand.SourceOrigin, existing.Provenance.SourceOrigin),
				}
				existing.Conflicts = append(existing.Conflicts, cf)
				resp.Conflicts = append(resp.Conflicts, cf)
				continue
			}

			upsertFeedProvenance(existing, fp)
			material, err := isMaterialChange(existing.Event, cand.Event)
			if err != nil {
				return nil, err
			}
			if material {
				pubWarnings := append([]string{}, existing.PublisherWarnings...)
				if isNonAdvancingUpdatedAt(existing.Event, cand.Event) {
					pubWarnings = appendUnique(pubWarnings, "non-advancing-updated-at")
				}
				newStatus, _ := cand.Event["status"].(string)
				existing.Event = cand.Event
				existing.Stale = false
				existing.Removed = false
				existing.Cancelled = newStatus == "cancelled"
				existing.PublisherWarnings = pubWarnings
				existing.Validators = cand.Validators
				existing.Provenance.DocumentURL = cand.DocumentURL
				existing.Provenance.DeclaredEventURL = cand.DeclaredEventURL
				existing.Provenance.SourceOrigin = cand.SourceOrigin
				existing.Provenance.ContentType = cand.ContentType
				existing.Provenance.RetrievedAt = cand.RetrievedAt
				if len(cand.RedirectHistory) > 0 {
					existing.Provenance.RedirectHistory = nonNilStrings(cand.RedirectHistory)
				}
				resp.UpdatedIDs = append(resp.UpdatedIDs, cand.EventID)
			} else {
				existing.Stale = false
				existing.Validators = cand.Validators
				existing.Provenance.RetrievedAt = cand.RetrievedAt
				resp.SkippedIDs = append(resp.SkippedIDs, cand.EventID)
			}
			continue
		}

		status, _ := cand.Event["status"].(string)
		st.Events[cand.EventID] = &StoredEvent{
			EventID:              cand.EventID,
			Event:                cand.Event,
			Stale:                false,
			Removed:              false,
			Cancelled:            status == "cancelled",
			SourceRelationship:   cand.SourceRelationship,
			RelationshipWarnings: nonNilStrings(cand.RelationshipWarnings),
			PublisherWarnings:    []string{},
			Provenance: Provenance{
				SuppliedURL:          cand.SuppliedURL,
				FinalFetchedURL:      cand.FinalFetchedURL,
				DocumentURL:          cand.DocumentURL,
				RetainedEventPageURL: nil,
				DeclaredEventURL:     cand.DeclaredEventURL,
				SourceOrigin:         cand.SourceOrigin,
				ViaDiscovery:         false,
				RedirectHistory:      nonNilStrings(cand.RedirectHistory),
				ContentType:          cand.ContentType,
				RetrievedAt:          cand.RetrievedAt,
			},
			FeedProvenance: []FeedProvenanceItem{fp},
			Validators:     cand.Validators,
			Conflicts:      []ConflictRecord{},
		}
		resp.ImportedIDs = append(resp.ImportedIDs, cand.EventID)
	}

	// Disappearance rule: retain previously discovered events missing from this snapshot.
	for id, ev := range st.Events {
		if _, seen := seenEventIDs[id]; seen {
			continue
		}
		for _, fp := range ev.FeedProvenance {
			if fp.FeedURL == normFeedURL {
				resp.RetainedMissingIDs = append(resp.RetainedMissingIDs, id)
				break
			}
		}
	}

	if err := c.saveState(st); err != nil {
		return nil, err
	}
	return resp, nil
}

func upsertFeedProvenance(ev *StoredEvent, item FeedProvenanceItem) {
	for i := range ev.FeedProvenance {
		if ev.FeedProvenance[i].FeedURL == item.FeedURL && ev.FeedProvenance[i].EntryID == item.EntryID {
			ev.FeedProvenance[i] = item
			return
		}
	}
	ev.FeedProvenance = append(ev.FeedProvenance, item)
}

// Inspect handles the `inspect <event_id>` subcommand with zero network requests.
func (c *Consumer) Inspect(eventID string) (any, error) {
	st, err := c.loadState()
	if err != nil {
		return nil, err
	}
	ev, exists := st.Events[eventID]
	if !exists {
		return &InspectNotFoundResponse{
			OK:      true,
			Found:   false,
			EventID: eventID,
		}, nil
	}

	title, _ := ev.Event["title"].(string)
	status, _ := ev.Event["status"].(string)
	startsAt, _ := ev.Event["starts_at"].(string)
	var endsAt *string
	if e, ok := ev.Event["ends_at"].(string); ok {
		endsAt = &e
	}
	prevStarts := []string{}
	if rawPrev, ok := ev.Event["previous_starts_at"].([]any); ok {
		for _, p := range rawPrev {
			if ps, ok := p.(string); ok {
				prevStarts = append(prevStarts, ps)
			}
		}
	}
	updatedAt, _ := ev.Event["updated_at"].(string)
	venueName, venueStatus := extractVenue(ev.Event)
	var regURL *string
	if reg, ok := ev.Event["registration"].(map[string]any); ok {
		if u, ok := reg["url"].(string); ok && u != "" {
			regURL = &u
		}
	}
	actionLabel, regSuppressed := computeActionPolicy(ev.Event, c.now, c.nowDate, ev.Removed)

	prov := ev.Provenance
	prov.RedirectHistory = nonNilStrings(prov.RedirectHistory)

	fps := ev.FeedProvenance
	if fps == nil {
		fps = []FeedProvenanceItem{}
	}
	conflicts := ev.Conflicts
	if conflicts == nil {
		conflicts = []ConflictRecord{}
	}

	return &InspectResponse{
		OK:                     true,
		Found:                  true,
		EventID:                ev.EventID,
		Title:                  strPtr(title),
		Status:                 strPtr(status),
		StartsAt:               strPtr(startsAt),
		EndsAt:                 endsAt,
		PreviousStartsAt:       prevStarts,
		UpdatedAt:              strPtr(updatedAt),
		VenueName:              venueName,
		VenueStatus:            venueStatus,
		RegistrationURL:        regURL,
		ActionLabel:            actionLabel,
		RegistrationSuppressed: regSuppressed,
		Stale:                  ev.Stale,
		Removed:                ev.Removed,
		Cancelled:              ev.Cancelled,
		SourceRelationship:     ev.SourceRelationship,
		RelationshipWarnings:   nonNilStrings(ev.RelationshipWarnings),
		Provenance:             prov,
		FeedProvenance:         fps,
		Validators:             ev.Validators,
		Conflicts:              conflicts,
	}, nil
}

// computeActionPolicy implements the shared action policy in ADAPTER-PROTOCOL.md.
func computeActionPolicy(doc map[string]any, now time.Time, nowDate string, removed bool) (*string, bool) {
	if removed {
		return nil, true
	}
	status, _ := doc["status"].(string)
	if status == "cancelled" || status == "postponed" {
		return nil, true
	}
	if status == "completed" {
		return nil, true
	}
	if isEventPast(doc, now, nowDate) {
		return nil, true
	}
	reg, ok := doc["registration"].(map[string]any)
	if !ok {
		return nil, false
	}
	regURL, hasURL := reg["url"].(string)
	if !hasURL || regURL == "" {
		return nil, false
	}
	regStatus, _ := reg["status"].(string)
	switch regStatus {
	case "open":
		return strPtr("Register"), false
	case "waitlist":
		return strPtr("Join waitlist"), false
	default:
		// "not_yet_open", "closed", "unknown", or omitted.
		return strPtr("View registration"), false
	}
}

func isEventPast(doc map[string]any, now time.Time, nowDate string) bool {
	ref, ok := doc["ends_at"].(string)
	if !ok || ref == "" {
		ref, ok = doc["starts_at"].(string)
		if !ok || ref == "" {
			return false
		}
	}
	if dateOnlyRe.MatchString(ref) {
		return ref < nowDate
	}
	inst, err := parseRFC3339Instant(ref)
	if err != nil {
		return false
	}
	nowInst := oaInstant{
		unixSec: now.Unix(),
		micros:  now.Nanosecond() / 1000,
	}
	return inst.compare(nowInst) < 0
}

func effectiveEventID(doc map[string]any) string {
	if id, ok := doc["id"].(string); ok && id != "" {
		return id
	}
	u, _ := doc["url"].(string)
	return u
}

func extractVenue(doc map[string]any) (name *string, status *string) {
	loc, ok := doc["location"].(map[string]any)
	if !ok {
		return nil, nil
	}
	phys, ok := loc["physical"].(map[string]any)
	if !ok {
		return nil, nil
	}
	if n, ok := phys["name"].(string); ok && n != "" {
		name = &n
	}
	if s, ok := phys["status"].(string); ok && s != "" {
		status = &s
	} else {
		def := "confirmed"
		status = &def
	}
	return name, status
}

func isMaterialChange(oldDoc, newDoc map[string]any) (bool, error) {
	oldCanon, err := canonicalMeaningfulJSON(oldDoc)
	if err != nil {
		return false, err
	}
	newCanon, err := canonicalMeaningfulJSON(newDoc)
	if err != nil {
		return false, err
	}
	return oldCanon != newCanon, nil
}

func isNonAdvancingUpdatedAt(oldDoc, newDoc map[string]any) bool {
	oldStr, ok1 := oldDoc["updated_at"].(string)
	newStr, ok2 := newDoc["updated_at"].(string)
	if !ok1 || !ok2 {
		return false
	}
	oldInst, err1 := parseRFC3339Instant(oldStr)
	newInst, err2 := parseRFC3339Instant(newStr)
	if err1 != nil || err2 != nil {
		return false
	}
	return newInst.compare(oldInst) <= 0
}

func strPtr(s string) *string {
	return &s
}

func nullableStr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func nonNilStrings(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

func appendUnique(slice []string, item string) []string {
	for _, s := range slice {
		if s == item {
			return slice
		}
	}
	return append(slice, item)
}
