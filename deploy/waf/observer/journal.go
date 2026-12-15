package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const journalLimit = 2 * 1024 * 1024
const journalFiles = 5
const journalTotalLimit = 5 * 1024 * 1024

var journalName = regexp.MustCompile(`^events-[0-9]{8}T[0-9]{6}\.[0-9]{9}-[a-f0-9]{16}-[0-9]{6}\.ndjson$`)

type journal struct {
	mu                                                        sync.Mutex
	dir, instance, started, configured, lastEngine, lastAudit string
	seq                                                       uint64
	segment                                                   int
	size                                                      int64
	total                                                     int64
	file                                                      *os.File
	failed                                                    bool
	probes                                                    map[string]event
}
type journalStatus struct {
	Version        int      `json:"version"`
	Instance       string   `json:"instance"`
	Started        string   `json:"started_at"`
	Heartbeat      string   `json:"heartbeat_at"`
	Running        bool     `json:"collector_running"`
	Healthy        bool     `json:"proxy_healthy"`
	Storage        bool     `json:"storage_ok"`
	Configured     string   `json:"configured_engine"`
	Observed       string   `json:"observed_engine"`
	LastAudit      string   `json:"last_audit_at"`
	MaxFiles       int      `json:"max_files"`
	SegmentBytes   int      `json:"segment_bytes"`
	TotalBytes     int      `json:"total_limit_bytes"`
	EventBytes     int64    `json:"event_bytes"`
	TrustedProxies []string `json:"trusted_proxy_cidrs"`
	IPSchema       int      `json:"ip_schema"`
}

func newJournal(dir, configured string) (*journal, error) {
	if err := os.MkdirAll(dir, 0755); err != nil {
		return nil, err
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() {
		return nil, fmt.Errorf("invalid journal directory")
	}
	random := make([]byte, 8)
	if _, err = rand.Read(random); err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	j := &journal{dir: dir, instance: now.Format("20060102T150405.000000000") + "-" + hex.EncodeToString(random), started: now.Format(time.RFC3339), configured: configured, probes: map[string]event{}}
	if entries, readErr := os.ReadDir(dir); readErr == nil {
		for _, e := range entries {
			if !e.IsDir() && (strings.HasPrefix(e.Name(), ".status-") || strings.HasPrefix(e.Name(), ".cleanup-")) && strings.HasSuffix(e.Name(), ".tmp") {
				_ = os.Remove(filepath.Join(dir, e.Name()))
			}
		}
	}
	return j, j.rotate()
}
func (j *journal) rotate() error {
	if j.file != nil {
		j.file.Close()
	}
	j.segment++
	j.size = 0
	name := fmt.Sprintf("events-%s-%06d.ndjson", j.instance, j.segment)
	f, err := os.OpenFile(filepath.Join(j.dir, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		return err
	}
	j.file = f
	return j.prune(0)
}

// Enforce both file count and a hard 5 MiB aggregate budget, including old 2 MiB segments.
func (j *journal) prune(reserve int64) error {
	entries, err := os.ReadDir(j.dir)
	if err != nil {
		return err
	}
	names := []string{}
	sizes := map[string]int64{}
	j.total = 0
	active := ""
	if j.file != nil {
		active = filepath.Base(j.file.Name())
	}
	count := 0
	for _, e := range entries {
		if !journalName.MatchString(e.Name()) {
			continue
		}
		st, err := os.Lstat(filepath.Join(j.dir, e.Name()))
		if err != nil || !st.Mode().IsRegular() {
			return fmt.Errorf("invalid segment")
		}
		count++
		j.total += st.Size()
		sizes[e.Name()] = st.Size()
		if e.Name() != active {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for _, name := range names {
		if count <= journalFiles && j.total+reserve <= journalTotalLimit {
			break
		}
		if err = os.Remove(filepath.Join(j.dir, name)); err != nil {
			return err
		}
		count--
		j.total -= sizes[name]
	}
	if j.total+reserve > journalTotalLimit {
		return fmt.Errorf("journal capacity exceeded")
	}
	return nil
}

func (j *journal) append(e event) event {
	j.mu.Lock()
	defer j.mu.Unlock()
	if e.At == "" {
		e.At = time.Now().UTC().Format(time.RFC3339)
	}
	j.seq++
	e.EntryID = fmt.Sprintf("%s:%020d", j.instance, j.seq)
	data, err := json.Marshal(e)
	if err != nil {
		j.failed = true
		return e
	}
	data = append(data, '\n')
	if j.failed || j.size+int64(len(data)) > journalLimit {
		if err = j.rotate(); err != nil {
			j.failed = true
			return e
		}
	}
	if j.file == nil {
		j.failed = true
		return e
	}
	if j.total+int64(len(data)) > journalTotalLimit {
		if err = j.prune(int64(len(data))); err != nil {
			j.failed = true
			return e
		}
	}
	n, err := j.file.Write(data)
	j.size += int64(n)
	j.total += int64(n)
	j.failed = err != nil || n != len(data)
	if e.Type == "waf.audit" {
		if e.Route == "/api/health" && e.ID != "" {
			if len(j.probes) >= 128 {
				j.probes = map[string]event{}
			}
			j.probes[e.ID] = e
		}
		j.lastEngine = e.Engine
		j.lastAudit = e.At
	}
	return e
}
func (j *journal) heartbeat(running, healthy bool) error {
	j.mu.Lock()
	defer j.mu.Unlock()
	status := journalStatus{Version: 1, Instance: j.instance, Started: j.started, Heartbeat: time.Now().UTC().Format(time.RFC3339), Running: running, Healthy: healthy, Storage: !j.failed, Configured: j.configured, Observed: j.lastEngine, LastAudit: j.lastAudit, MaxFiles: journalFiles, SegmentBytes: journalLimit, TotalBytes: journalTotalLimit, EventBytes: j.total, TrustedProxies: trustedProxyNames(), IPSchema: 1}
	data, err := json.Marshal(status)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(j.dir, ".status-*.tmp")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	if err = f.Chmod(0644); err != nil {
		f.Close()
		return err
	}
	if _, err = f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(name, filepath.Join(j.dir, "status.json"))
}
func proxyHealthy() bool { return proxyHealthyWithMarker(healthMarker) }
func proxyHealthyWithMarker(marker string) bool {
	client := &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, _ := http.NewRequest("GET", "http://127.0.0.1:8080/api/health", nil)
	healthHeaders(req, marker, "ASLUNG-WAF-Health/1.0")
	r, err := client.Do(req)
	if err != nil {
		return false
	}
	defer r.Body.Close()
	return r.StatusCode == 200 && regexp.MustCompile(`^[a-f0-9]{32}$`).MatchString(r.Header.Get("X-ASLUNG-WAF-Request-ID"))
}
