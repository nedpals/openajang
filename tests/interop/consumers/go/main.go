package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"time"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	fs := flag.NewFlagSet("openajang-go-consumer", flag.ContinueOnError)
	fs.SetOutput(os.Stderr)

	statePath := fs.String("state", "", "Path to JSON state file (required)")
	allowPrivate := fs.Bool("allow-private-ips", false, "Allow private/loopback IP addresses (test fixtures only)")
	timeoutMs := fs.Int("timeout-ms", 10000, "End-to-end request deadline in milliseconds")
	maxBytes := fs.Int64("max-bytes", 1048576, "Maximum wire and decompressed body size in bytes")
	maxRedirects := fs.Int("max-redirects", 5, "Maximum HTTP redirects to follow")
	nowFlag := fs.String("now", "", "Reference ISO 8601 timestamp for deterministic policy evaluation")
	schemaPath := fs.String("schema", "", "Path to schema/0.1/event.json")

	if err := fs.Parse(args); err != nil {
		return err
	}
	if *statePath == "" {
		return fmt.Errorf("--state is required")
	}
	if *timeoutMs <= 0 {
		return fmt.Errorf("--timeout-ms must be positive")
	}
	if *maxBytes <= 0 {
		return fmt.Errorf("--max-bytes must be positive")
	}
	if *maxRedirects < 0 {
		return fmt.Errorf("--max-redirects must be non-negative")
	}

	now := time.Now().UTC()
	nowDate := now.Format("2006-01-02")
	if *nowFlag != "" {
		if dateOnlyRe.MatchString(*nowFlag) {
			if _, err := parseDateOnly(*nowFlag); err != nil {
				return fmt.Errorf("invalid --now date: %w", err)
			}
			nowDate = *nowFlag
			t, err := time.Parse("2006-01-02", *nowFlag)
			if err != nil {
				return fmt.Errorf("invalid --now date: %w", err)
			}
			now = t.UTC()
		} else {
			parsed, err := time.Parse(time.RFC3339Nano, *nowFlag)
			if err != nil {
				return fmt.Errorf("invalid --now timestamp: %w", err)
			}
			now = parsed.UTC()
			if len(*nowFlag) >= 10 {
				nowDate = (*nowFlag)[:10]
			} else {
				nowDate = now.Format("2006-01-02")
			}
		}
	}

	rest := fs.Args()
	if len(rest) == 0 {
		return fmt.Errorf("missing subcommand (expected import, refresh, ingest-feed, or inspect)")
	}
	subcmd := rest[0]
	subArgs := rest[1:]

	httpCfg := HTTPConfig{
		AllowPrivateIPs: *allowPrivate,
		Timeout:         time.Duration(*timeoutMs) * time.Millisecond,
		MaxBytes:        *maxBytes,
		MaxRedirects:    *maxRedirects,
	}

	consumer, err := NewConsumer(*statePath, httpCfg, *schemaPath, now, nowDate)
	if err != nil {
		return err
	}

	ctx := context.Background()
	var output any

	switch subcmd {
	case "import":
		if len(subArgs) != 1 {
			return fmt.Errorf("usage: import <url>")
		}
		output, err = consumer.Import(ctx, subArgs[0])

	case "refresh":
		rfs := flag.NewFlagSet("refresh", flag.ContinueOnError)
		rfs.SetOutput(os.Stderr)
		candURL := rfs.String("url", "", "Optional candidate URL for unverified-source testing")
		if len(subArgs) == 0 {
			return fmt.Errorf("usage: refresh <event_id> [--url <candidate_url>]")
		}
		eventID := subArgs[0]
		// Allow flags either after <event_id> or before <event_id>.
		if len(subArgs) > 1 && len(subArgs[0]) > 0 && subArgs[0][0] == '-' {
			if err := rfs.Parse(subArgs); err != nil {
				return err
			}
			if rfs.NArg() != 1 {
				return fmt.Errorf("usage: refresh <event_id> [--url <candidate_url>]")
			}
			eventID = rfs.Arg(0)
		} else if len(subArgs) > 1 {
			if err := rfs.Parse(subArgs[1:]); err != nil {
				return err
			}
			if rfs.NArg() != 0 {
				return fmt.Errorf("usage: refresh <event_id> [--url <candidate_url>]")
			}
		}
		output, err = consumer.Refresh(ctx, eventID, *candURL)

	case "ingest-feed":
		if len(subArgs) != 1 {
			return fmt.Errorf("usage: ingest-feed <feed_url>")
		}
		output, err = consumer.IngestFeed(ctx, subArgs[0])

	case "inspect":
		if len(subArgs) != 1 {
			return fmt.Errorf("usage: inspect <event_id>")
		}
		output, err = consumer.Inspect(subArgs[0])

	default:
		return fmt.Errorf("unknown subcommand %q (expected import, refresh, ingest-feed, or inspect)", subcmd)
	}

	if err != nil {
		return err
	}

	// Emit strictly one JSON object to stdout with zero extra noise.
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	return enc.Encode(output)
}
