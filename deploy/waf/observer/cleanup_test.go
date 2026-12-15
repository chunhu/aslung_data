package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func cleanupRequest(c *control, input any) *httptest.ResponseRecorder {
	data, _ := json.Marshal(input)
	w := httptest.NewRecorder()
	c.ServeHTTP(w, httptest.NewRequest("POST", "http://waf-control/cleanup", bytes.NewReader(data)))
	return w
}
func cleanupFixture(t *testing.T) (*control, event) {
	t.Helper()
	c := testControl(t)
	j, err := newJournal(t.TempDir(), "On")
	if err != nil {
		t.Fatal(err)
	}
	c.journal = j
	t.Cleanup(func() {
		if j.file != nil {
			j.file.Close()
		}
	})
	return c, event{Type: "waf.audit", At: "2026-12-01T16:30:00Z", ID: strings.Repeat("a", 32), IP: "127.0.0.1", Route: "/api/health", Method: "GET", Status: 200, Engine: "On", Rules: []string{"920350"}}
}
func previewCleanup(t *testing.T, c *control, from, to string) map[string]any {
	t.Helper()
	w := cleanupRequest(c, map[string]string{"action": "preview", "owner": "admin@test.invalid", "from": from, "to": to})
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	var result map[string]any
	json.Unmarshal(w.Body.Bytes(), &result)
	return result
}
func TestCleanupSafetySnapshotBackupAndContinuedWrites(t *testing.T) {
	c, good := cleanupFixture(t)
	j := c.journal
	eligible := j.append(good)
	// Every anomalous/newer/verification/incomplete record must survive.
	changes := []func(*event){
		func(e *event) { e.Rules = []string{"941100", "920350"} }, func(e *event) { e.Status = 403 }, func(e *event) { e.Method = "POST" }, func(e *event) { e.Route = "other" }, func(e *event) { e.IP = "198.51.100.4" }, func(e *event) { e.TrafficSchema = 1; e.Traffic = "internal_verification" }, func(e *event) { e.TrafficSchema = 1; e.Traffic = "internal_health"; e.Rules = nil }, func(e *event) { e.Rules = nil }, func(e *event) { e.SourceIP = "198.51.100.1" }, func(e *event) { e.Rules = []string{"942100"} }, func(e *event) { e.Type = "waf.rule" },
	}
	kept := []event{}
	for n, change := range changes {
		e := good
		e.ID = strings.Repeat(string(rune('b'+n)), 32)
		change(&e)
		kept = append(kept, j.append(e))
	}
	// A second record with the same request ID and XSS rules vetoes the seemingly normal audit.
	correlated := good
	correlated.ID = "correlated"
	kept = append(kept, j.append(correlated))
	correlated.Rules = []string{"941100"}
	kept = append(kept, j.append(correlated))
	p := previewCleanup(t, c, "2026-12-02", "2026-12-02")
	if p["count"] != float64(1) {
		t.Fatal(p)
	}
	newer := good
	newer.ID = "new-after-preview"
	kept = append(kept, j.append(newer))
	// Owner mismatch cannot consume another administrator's preview.
	if w := cleanupRequest(c, map[string]string{"action": "execute", "owner": "other", "token": p["token"].(string)}); w.Code != 409 {
		t.Fatal(w.Code)
	}
	w := cleanupRequest(c, map[string]string{"action": "execute", "owner": "admin@test.invalid", "token": p["token"].(string)})
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	var result map[string]any
	json.Unmarshal(w.Body.Bytes(), &result)
	if result["removed"] != float64(1) || result["partial"] != false {
		t.Fatal(result)
	}
	backupBytes, err := os.ReadFile(filepath.Join(j.dir, "cleanup-backup-"+result["backup_id"].(string)+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var backup cleanupBackup
	if json.Unmarshal(backupBytes, &backup) != nil || backup.Count != 1 || len(backup.Records) != 1 || backup.Records[0] != eligible.EntryID {
		t.Fatal("backup manifest")
	}
	full := []byte{}
	for _, data := range backup.Files {
		full = append(full, data...)
	}
	if !bytes.Contains(full, []byte(eligible.EntryID)) || !bytes.Contains(full, []byte(newer.ID)) {
		t.Fatal("full original backup missing")
	}
	files, err := j.cleanupFiles()
	if err != nil {
		t.Fatal(err)
	}
	after := []byte{}
	for _, f := range files {
		after = append(after, f.data...)
	}
	if bytes.Contains(after, []byte(eligible.EntryID)) {
		t.Fatal("candidate retained")
	}
	for _, e := range kept {
		if !bytes.Contains(after, []byte(e.EntryID)) {
			t.Fatal("protected record removed", e)
		}
	}
	// Writer must target the replacement active segment, not an unlinked inode.
	last := good
	last.ID = "after-cleanup"
	j.append(last)
	files, _ = j.cleanupFiles()
	if !bytes.Contains(files[0].data, []byte("after-cleanup")) || j.failed {
		t.Fatal("writer did not resume")
	}
	if cleanupRequest(c, map[string]string{"action": "execute", "owner": "admin@test.invalid", "token": p["token"].(string)}).Code != 409 {
		t.Fatal("replay")
	}
}
func TestCleanupDatesExpiryRotationAndBackupFailure(t *testing.T) {
	c, e := cleanupFixture(t)
	c.journal.append(e)
	for _, dates := range [][2]string{{"", ""}, {"2026-02-30", "2026-12-01"}, {"2026-12-03", "2026-12-02"}, {"9999-12-01", "9999-12-02"}} {
		w := cleanupRequest(c, map[string]string{"action": "preview", "owner": "admin", "from": dates[0], "to": dates[1]})
		if w.Code != 400 {
			t.Fatal(dates, w.Code)
		}
	}
	if p := previewCleanup(t, c, "2026-12-01", "2026-12-01"); p["count"] != float64(0) {
		t.Fatal("Taiwan date boundary", p)
	}
	p := previewCleanup(t, c, "2026-12-02", "2026-12-02")
	c.cleanup.Expires = time.Now().Add(-time.Second)
	if cleanupRequest(c, map[string]string{"action": "execute", "owner": "admin@test.invalid", "token": p["token"].(string)}).Code != 409 {
		t.Fatal("expired accepted")
	}
	p = previewCleanup(t, c, "2026-12-02", "2026-12-02")
	// Symlink in the backup namespace must fail closed before any removal.
	bad := filepath.Join(c.journal.dir, "cleanup-backup-"+strings.Repeat("b", 32)+".json")
	if err := os.Symlink(filepath.Join(t.TempDir(), "missing"), bad); err != nil {
		t.Fatal(err)
	}
	w := cleanupRequest(c, map[string]string{"action": "execute", "owner": "admin@test.invalid", "token": p["token"].(string)})
	if w.Code != 503 {
		t.Fatal(w.Code)
	}
	files, _ := c.journal.cleanupFiles()
	if !bytes.Contains(files[0].data, []byte(e.ID)) {
		t.Fatal("removed before backup")
	}
	os.Remove(bad)
	// Rotation may remove previewed records; nothing else is added to the plan.
	for n := 0; n < journalFiles; n++ {
		if err := c.journal.rotate(); err != nil {
			t.Fatal(err)
		}
	}
	c.journal.append(e)
	w = cleanupRequest(c, map[string]string{"action": "execute", "owner": "admin@test.invalid", "token": p["token"].(string)})
	if w.Code != 409 {
		t.Fatal("new record substituted after rotation", w.Code)
	}
}
func TestCleanupQuotaAndConcurrentWriter(t *testing.T) {
	c, e := cleanupFixture(t)
	c.journal.append(e)
	p := previewCleanup(t, c, "2026-12-02", "2026-12-02")
	path := filepath.Join(c.journal.dir, "cleanup-backup-"+strings.Repeat("c", 32)+".json")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	if err = f.Truncate(cleanupBackupLimit); err != nil {
		t.Fatal(err)
	}
	f.Close()
	w := cleanupRequest(c, map[string]string{"action": "execute", "owner": "admin@test.invalid", "token": p["token"].(string)})
	if w.Code != 507 {
		t.Fatal(w.Code, w.Body.String())
	}
	os.Remove(path)
	done := make(chan bool)
	go func() {
		for n := 0; n < 20; n++ {
			other := e
			other.ID = "concurrent-writer"
			c.journal.append(other)
		}
		done <- true
	}()
	w = cleanupRequest(c, map[string]string{"action": "execute", "owner": "admin@test.invalid", "token": p["token"].(string)})
	<-done
	if w.Code != 200 {
		t.Fatal(w.Code)
	}
	files, _ := c.journal.cleanupFiles()
	var records int
	for _, f := range files {
		records += bytes.Count(f.data, []byte("concurrent-writer"))
	}
	if records != 20 {
		t.Fatal("lost concurrent writes", records)
	}
	c.operation.Lock()
	w = cleanupRequest(c, map[string]string{"action": "preview", "owner": "admin", "from": "2026-12-02", "to": "2026-12-02"})
	c.operation.Unlock()
	if w.Code != 409 {
		t.Fatal("concurrent operation")
	}
}
func TestCleanupPreservesNewCorrelatedAnomalyAndUnrecognizedMetadata(t *testing.T) {
	c, e := cleanupFixture(t)
	c.journal.append(e)
	p := previewCleanup(t, c, "2026-12-02", "2026-12-02")
	// Even after preview, a same-request XSS diagnostic must veto deletion.
	anomaly := e
	anomaly.Type = "waf.rule"
	anomaly.Rules = []string{"941100"}
	c.journal.append(anomaly)
	w := cleanupRequest(c, map[string]string{"action": "execute", "owner": "admin@test.invalid", "token": p["token"].(string)})
	if w.Code != 409 {
		t.Fatal("new anomaly ignored", w.Code)
	}
	// An unknown-field sibling is retained and also vetoes the matching request.
	other := e
	other.ID = "unknown-metadata"
	c.journal.append(other)
	data, _ := json.Marshal(other)
	data = append(data[:len(data)-1], []byte(`,"unknown":"must preserve"}`)...)
	data = append(data, '\n')
	if _, err := c.journal.file.Write(data); err != nil {
		t.Fatal(err)
	}
	if p = previewCleanup(t, c, "2026-12-02", "2026-12-02"); p["count"] != float64(0) {
		t.Fatal("unknown metadata ignored", p)
	}
}
func TestAllCleanupBacksUpAllTypesAndPreservesNewEvents(t *testing.T) {
	c, e := cleanupFixture(t)
	j := c.journal
	for _, kind := range []string{"waf.audit", "waf.rule", "waf.runtime"} {
		row := e
		row.Type = kind
		row.ID = kind
		row.Rules = []string{"941100", "949110"}
		row.Status = 403
		j.append(row)
	}
	// All scope also removes old unparseable lines, backed up byte-for-byte.
	j.file.WriteString("malformed legacy record\n")
	w := cleanupRequest(c, map[string]string{"action": "preview", "owner": "admin", "scope": "all"})
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	var p map[string]any
	json.Unmarshal(w.Body.Bytes(), &p)
	if p["count"] != float64(4) || p["scope"] != "all" {
		t.Fatal(p)
	}
	late := e
	late.ID = "new-after-all-preview"
	j.append(late)
	w = cleanupRequest(c, map[string]string{"action": "execute", "owner": "admin", "token": p["token"].(string), "scope": "health"})
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	var result map[string]any
	json.Unmarshal(w.Body.Bytes(), &result)
	if result["removed"] != float64(4) || result["scope"] != "all" {
		t.Fatal(result)
	}
	data, err := os.ReadFile(filepath.Join(j.dir, "cleanup-backup-"+result["backup_id"].(string)+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var b cleanupBackup
	json.Unmarshal(data, &b)
	if b.Scope != "all" || len(b.LineKeys) != 4 || len(b.Records) != 0 {
		t.Fatal(b)
	}
	files, _ := j.cleanupFiles()
	if len(files) != 1 || bytes.Count(files[0].data, []byte{'\n'}) != 1 || !bytes.Contains(files[0].data, []byte(late.ID)) {
		t.Fatal("new event lost or old data retained", files)
	}
	if j.total != int64(len(files[0].data)) {
		t.Fatal("storage usage not updated")
	}
	j.append(late)
	if j.failed {
		t.Fatal("writer failed after all cleanup")
	}
}
