package main

import (
	"encoding/json"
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
