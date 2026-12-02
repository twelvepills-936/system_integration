package main

import (
	"archive/zip"
	"bufio"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

var secretPatterns = []struct {
	re   *regexp.Regexp
	repl string
}{
	{regexp.MustCompile(`Bearer\s+[A-Za-z0-9\-_.=]+`), "Bearer [REDACTED]"},
	{regexp.MustCompile(`ghp_[A-Za-z0-9]{20,}`), "[REDACTED_GITHUB_TOKEN]"},
	{regexp.MustCompile(`AIza[0-9A-Za-z\-_]{30,}`), "[REDACTED_API_KEY]"},
	{regexp.MustCompile(`(?i)(password|secret|cookie)\s*[:=]\s*['"]?[^\s'",}]+`), "${1}=[REDACTED]"},
}

func sanitizeText(s string) string {
	for _, p := range secretPatterns {
		s = p.re.ReplaceAllString(s, p.repl)
	}
	return s
}

type parsedSession struct {
	Meta         map[string]any
	CleanedLines []string
	MinTS        time.Time
	MaxTS        time.Time
	DurationSec  float64
}

func parseSession(brainDir, parentID, taskDesc, outcome, commitHash string) (*parsedSession, error) {
	convID := filepath.Base(brainDir)
	transcriptPath := filepath.Join(brainDir, ".system_generated", "logs", "transcript.jsonl")
	f, err := os.Open(transcriptPath)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	var cleanedLines []string
	var inputTokens, cacheReadTokens, outputTokens, toolCalls, errorsCount int64
	modelsSet := map[string]bool{}
	var minTS, maxTS time.Time

	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 0, 1024*1024), 16*1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var obj map[string]any
		if err := json.Unmarshal([]byte(line), &obj); err != nil {
			continue
		}
		if tsStr, ok := obj["created_at"].(string); ok {
			if ts, err := time.Parse(time.RFC3339Nano, tsStr); err == nil {
				if minTS.IsZero() || ts.Before(minTS) {
					minTS = ts
				}
				if maxTS.IsZero() || ts.After(maxTS) {
					maxTS = ts
				}
			}
		}
		if m, ok := obj["model"].(string); ok && m != "" {
			modelsSet[m] = true
		}
		if v, ok := obj["input_tokens"].(float64); ok {
			inputTokens += int64(v)
		}
		if v, ok := obj["cache_read_tokens"].(float64); ok {
			cacheReadTokens += int64(v)
		}
		if v, ok := obj["output_tokens"].(float64); ok {
			outputTokens += int64(v)
		}
		if t, ok := obj["type"].(string); ok && t == "TOOL_CALL" {
			toolCalls++
		} else if _, hasTC := obj["tool_calls"]; hasTC {
			toolCalls++
		}
		if st, ok := obj["status"].(string); ok && st == "ERROR" {
			errorsCount++
		} else if _, hasErr := obj["error"]; hasErr {
			errorsCount++
		}

		delete(obj, "thinking")
		delete(obj, "reasoning")
		delete(obj, "internal_reasoning")
		if content, ok := obj["content"].(string); ok {
			obj["content"] = sanitizeText(content)
		}

		b, _ := json.Marshal(obj)
		cleanedLines = append(cleanedLines, string(b))
	}

	var models []string
	for m := range modelsSet {
		models = append(models, m)
	}
	sort.Strings(models)

	durSec := 0.0
	if !minTS.IsZero() && !maxTS.IsZero() {
		durSec = maxTS.Sub(minTS).Seconds()
	}

	var parentVal any = nil
	if parentID != "" {
		parentVal = parentID
	}

	meta := map[string]any{
		"session_id":        convID,
		"parent_session_id": parentVal,
		"tool":              "Antigravity IDE / Agent",
		"tool_version":      "unavailable (not emitted into transcript.jsonl)",
		"models":            models,
		"started_at":        minTS.Format(time.RFC3339),
		"ended_at":          maxTS.Format(time.RFC3339),
		"duration_seconds":  durSec,
		"events_count":      len(cleanedLines),
		"tool_calls_count":  toolCalls,
		"errors_count":      errorsCount,
		"task":              taskDesc,
		"outcome":           outcome,
		"commit_hash":       commitHash,
		"usage": map[string]any{
			"input_tokens":          inputTokens,
			"cache_read_tokens":     cacheReadTokens,
			"output_tokens":         outputTokens,
			"total_recorded_tokens": inputTokens + outputTokens,
			"cost_usd":              "unavailable (not recorded in local transcript logs)",
		},
		"sanitization": map[string]bool{
			"secrets_and_cookies_redacted": true,
			"hidden_thinking_stripped":     true,
		},
	}

	return &parsedSession{
		Meta:         meta,
		CleanedLines: cleanedLines,
		MinTS:        minTS,
		MaxTS:        maxTS,
		DurationSec:  durSec,
	}, nil
}

func main() {
	brainDir := flag.String("brain-dir", "", "Path to main brain/<conversation-id>")
	subagentDirs := flag.String("subagents", "", "Comma-separated paths to child brain/<conversation-id> directories")
	repoURL := flag.String("repo-url", "", "Git repository URL")
	commitHash := flag.String("commit-hash", "", "Final commit SHA")
	outPath := flag.String("out", "agent-sessions.zip", "Output zip path")
	flag.Parse()

	if *brainDir == "" || *repoURL == "" || *commitHash == "" {
		fmt.Fprintln(os.Stderr, "usage: go run scripts/export_sessions.go -brain-dir ... -repo-url ... -commit-hash ...")
		os.Exit(1)
	}

	mainConvID := filepath.Base(*brainDir)
	mainSess, err := parseSession(
		*brainDir,
		"",
		"Full-stack implementation of SyncPulse (Go backend, chaos emulator, PostgreSQL, React+Glisse UI, tests, docs)",
		"completed",
		*commitHash,
	)
	if err != nil {
		fmt.Fprintf(os.Stderr, "parse main session: %v\n", err)
		os.Exit(1)
	}

	sessions := []map[string]any{mainSess.Meta}
	exports := map[string][]string{
		mainConvID: mainSess.CleanedLines,
	}

	overallMin := mainSess.MinTS
	overallMax := mainSess.MaxTS
	cumulativeDur := mainSess.DurationSec

	if *subagentDirs != "" {
		for _, sd := range strings.Split(*subagentDirs, ",") {
			sd = strings.TrimSpace(sd)
			if sd == "" {
				continue
			}
			subID := filepath.Base(sd)
			subSess, err := parseSession(
				sd,
				mainConvID,
				"UI E2E Verifier (browser subagent)",
				"blocked (Chrome remote debugging DevToolsActivePort unavailable on host)",
				*commitHash,
			)
			if err != nil {
				fmt.Fprintf(os.Stderr, "warn: could not parse subagent %s: %v\n", sd, err)
				continue
			}
			sessions = append(sessions, subSess.Meta)
			exports[subID] = subSess.CleanedLines
			cumulativeDur += subSess.DurationSec
			if !subSess.MinTS.IsZero() && subSess.MinTS.Before(overallMin) {
				overallMin = subSess.MinTS
			}
			if !subSess.MaxTS.IsZero() && subSess.MaxTS.After(overallMax) {
				overallMax = subSess.MaxTS
			}
		}
	}

	calendarDur := overallMax.Sub(overallMin).Seconds()

	registry := map[string]any{
		"repository_url":                    *repoURL,
		"final_commit_hash":                 *commitHash,
		"generated_at_utc":                  time.Now().UTC().Format(time.RFC3339),
		"calendar_duration_seconds":         calendarDur,
		"cumulative_agent_duration_seconds": cumulativeDur,
		"human_interventions": []string{
			"Provided task specification, selected Go + React/Glisse 1.0 + Tailwind stack, created GitHub repository, installed Mobbin & SonarQube plugins, started Docker Desktop and requested autonomous execution.",
		},
		"sessions": sessions,
		"notes_on_limitations": []string{
			"Cost in currency (USD) and exact Antigravity IDE binary version are not emitted into transcript.jsonl and are explicitly marked as unavailable.",
			"Hidden model thinking fields were stripped; secrets/tokens/cookies were redacted via regex sanitization.",
		},
	}

	zf, err := os.Create(*outPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "create zip: %v\n", err)
		os.Exit(1)
	}
	defer zf.Close()

	zw := zip.NewWriter(zf)
	writeEntry := func(name, content string) {
		w, _ := zw.Create(name)
		_, _ = w.Write([]byte(content))
	}

	regBytes, _ := json.MarshalIndent(registry, "", "  ")
	writeEntry("sessions-registry.json", string(regBytes))
	for id, lines := range exports {
		writeEntry(fmt.Sprintf("exports/%s.jsonl", id), strings.Join(lines, "\n")+"\n")
	}
	writeEntry("README_ARCHIVE.md", fmt.Sprintf("# Agent Sessions Archive\n\n- **Repository:** %s\n- **Final Commit Hash:** `%s`\n- **Generated At (UTC):** %s\n\n## Contents\n- `sessions-registry.json` — machine-readable registry of parent & child sessions, timezone-aware timestamps, calendar vs cumulative duration, token statistics, tool calls, human interventions, and explicit notes on unavailable metrics.\n- `exports/<session_id>.jsonl` — sanitized event logs exported from Antigravity `transcript.jsonl` (hidden thinking stripped, secrets/tokens/cookies redacted).\n", *repoURL, *commitHash, time.Now().UTC().Format(time.RFC3339)))

	_ = zw.Close()
	fmt.Printf("Created %s successfully\n", *outPath)
}
