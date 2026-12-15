package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestJournalRotatesPersistsSanitizedDataAndStatus(t *testing.T) {
	dir := t.TempDir()
	j, err := newJournal(dir, "DetectionOnly")
	if err != nil {
		t.Fatal(err)
	}
	defer j.file.Close()
	e := sanitize([]byte(`{"transaction":{"unique_id":"abc123","request":{"uri":"/api/health?password=SECRET","method":"GET"},"producer":{"secrules_engine":"DetectionOnly"},"messages":[{"details":{"ruleId":"941100","data":"SECRET"}}]}}`))
	for n := 0; n < 8; n++ {
		j.size = journalLimit
		j.append(e)
	}
	files, _ := filepath.Glob(filepath.Join(dir, "events-*.ndjson"))
	if len(files) != 5 {
		t.Fatalf("rotation: %d", len(files))
	}
	for _, f := range files {
		b, _ := os.ReadFile(f)
		if strings.Contains(string(b), "SECRET") {
			t.Fatal("secret persisted")
		}
		var v event
		if json.Unmarshal(b, &v) != nil || v.EntryID == "" || v.Engine != "DetectionOnly" {
			t.Fatal(string(b))
		}
	}
	if err = j.heartbeat(true, true); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(dir, "status.json"))
	var s journalStatus
	if err = json.Unmarshal(b, &s); err != nil || !s.Storage || !s.Running || s.Observed != "DetectionOnly" {
		t.Fatal(string(b))
	}
	info, _ := os.Stat(filepath.Join(dir, "status.json"))
	if info.Mode().Perm() != 0644 {
		t.Fatal("app must read status without write permission")
	}
}
func TestConcurrentHeartbeatAndJournalWrites(t *testing.T) {
	j, err := newJournal(t.TempDir(), "DetectionOnly")
	if err != nil {
		t.Fatal(err)
	}
	defer j.file.Close()
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		for n := 0; n < 20; n++ {
			j.append(event{Type: "waf.runtime", Kind: "diagnostic-redacted"})
		}
	}()
	go func() {
		defer wg.Done()
		for n := 0; n < 20; n++ {
			j.heartbeat(true, true)
		}
	}()
	wg.Wait()
}
func TestJournalEnforcesFiveMiBAggregateAcrossRestartAndWrites(t *testing.T) {
	dir := t.TempDir()
	j, err := newJournal(dir, "On")
	if err != nil {
		t.Fatal(err)
	}
	// Real segment sizes, not just the in-memory rotation counter.
	e := event{Type: "waf.runtime", Kind: strings.Repeat("x", 500000)}
	for n := 0; n < 20; n++ {
		j.append(e)
		if j.failed {
			t.Fatal("writer failed")
		}
		entries, _ := os.ReadDir(dir)
		var total int64
		for _, f := range entries {
			if journalName.MatchString(f.Name()) {
				st, _ := f.Info()
				total += st.Size()
			}
		}
		if total > journalTotalLimit || total != j.total {
			t.Fatal("capacity exceeded or stale accounting", total, j.total)
		}
	}
	j.file.Close()
	// Simulate old-version 2 MiB segments; restart must honor the new total budget.
	for n := 1; n <= 5; n++ {
		name := fmt.Sprintf("events-20200101T000000.000000000-0123456789abcdef-%06d.ndjson", n)
		if err = os.WriteFile(filepath.Join(dir, name), make([]byte, journalLimit), 0644); err != nil {
			t.Fatal(err)
		}
	}
	j, err = newJournal(dir, "On")
	if err != nil {
		t.Fatal(err)
	}
	defer j.file.Close()
	if j.total > journalTotalLimit {
		t.Fatal("old capacity retained", j.total)
	}
	if err = j.heartbeat(true, true); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(filepath.Join(dir, "status.json"))
	var status journalStatus
	json.Unmarshal(data, &status)
	if status.TotalBytes != 5*1024*1024 || status.EventBytes != j.total {
		t.Fatal("incorrect status", status)
	}
}
