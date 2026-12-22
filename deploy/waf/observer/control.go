package main

// A Unix socket exposes enumerated modes and bounded journal maintenance, never shell/Docker commands.
import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

type controlState struct {
	Mode      string `json:"mode"`
	Revision  int64  `json:"revision"`
	ChangedAt string `json:"changed_at"`
}
type control struct {
	mu        sync.Mutex
	operation sync.Mutex
	state     controlState
	dir       string
	journal   *journal
	degraded  bool
	cleanup   *cleanupPlan
	blocklist *blocklistManager
	apply     func(string) error
	verify    func(string) (string, error)
}

func validMode(mode string) bool { return mode == "On" || mode == "DetectionOnly" }
func newControl(dir, mode string) (*control, error) {
	if !validMode(mode) {
		return nil, fmt.Errorf("invalid mode")
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		return nil, err
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() {
		return nil, fmt.Errorf("invalid control directory")
	}
	c := &control{dir: dir, state: controlState{Mode: mode}}
	path := filepath.Join(dir, "mode.json")
	if info, err = os.Lstat(path); err == nil {
		if !info.Mode().IsRegular() || info.Size() > 1024 {
			return nil, fmt.Errorf("invalid saved mode")
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		if json.Unmarshal(data, &c.state) != nil || !validMode(c.state.Mode) || c.state.Revision < 0 {
			return nil, fmt.Errorf("invalid saved mode")
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	c.apply = applyMode
	return c, nil
}
func (c *control) persist(state controlState) error {
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(c.dir, ".mode-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), filepath.Join(c.dir, "mode.json"))
}

var engineLine = regexp.MustCompile(`(?m)^\s*SecRuleEngine\s+(?:On|Off|DetectionOnly)\s*$`)

func modeConfig(data []byte, mode string) ([]byte, error) {
	if !validMode(mode) || len(engineLine.FindAll(data, -1)) != 1 {
		return nil, fmt.Errorf("invalid engine configuration")
	}
	return engineLine.ReplaceAll(data, []byte("SecRuleEngine "+mode)), nil
}
func quietNginx(args ...string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "nginx", args...)
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	return cmd.Run()
}
func applyMode(mode string) error {
	const path = "/etc/modsecurity.d/modsecurity.conf"
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	next, err := modeConfig(data, mode)
	if err != nil {
		return err
	}
	// Only this one directive is edited. No user-supplied path or command is used.
	if err = os.WriteFile(path, next, 0644); err != nil {
		return err
	}
	if err = quietNginx("-t"); err != nil {
		_ = os.WriteFile(path, data, 0644)
		return err
	}
	return quietNginx("-s", "reload")
}
func (c *control) setJournalMode(mode string) {
	if c.journal != nil {
		c.journal.mu.Lock()
		c.journal.configured = mode
		c.journal.mu.Unlock()
	}
}
func (j *journal) matchesProbe(id, mode string, status int) bool {
	j.mu.Lock()
	defer j.mu.Unlock()
	e, ok := j.probes[id]
	if !ok || e.Status != status {
		return false
	}
	engine := e.Engine
	if engine == "Enabled" {
		engine = "On"
	}
	if engine != mode {
		return false
	}
	xss, deny := false, false
	for _, r := range e.Rules {
		if strings.HasPrefix(r, "941") {
			xss = true
		}
		if r == "949110" || r == "949111" {
			deny = true
		}
	}
	return xss && (mode != "On" || deny)
}
func (c *control) verifyMode(mode string) (string, error) {
	client := &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	expected := 200
	if mode == "On" {
		expected = 403
	}
	deadline := time.Now().Add(12 * time.Second)
	for time.Now().Before(deadline) {
		if !proxyHealthy() {
			time.Sleep(200 * time.Millisecond)
			continue
		}
		req, _ := http.NewRequest("GET", "http://127.0.0.1:8080/api/health?waf_probe="+url.QueryEscape("<script>alert(1)</script>"), nil)
		healthHeaders(req, healthMarker, "ASLUNG-WAF-Control/1.0")
		r, err := client.Do(req)
		if err == nil {
			id := r.Header.Get("X-ASLUNG-WAF-Request-ID")
			r.Body.Close()
			if r.StatusCode == expected && regexp.MustCompile(`^[a-f0-9]{32}$`).MatchString(id) {
				for n := 0; n < 5; n++ {
					if c.journal != nil && c.journal.matchesProbe(id, mode, expected) {
						return id, nil
					}
					time.Sleep(100 * time.Millisecond)
				}
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
	return "", fmt.Errorf("mode verification failed")
}
func (c *control) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	reply := func(status int, value any) { w.WriteHeader(status); _ = json.NewEncoder(w).Encode(value) }
	if r.URL.Path == "/cleanup" {
		c.serveCleanup(w, r)
		return
	}
	if r.URL.Path == "/blocklist" {
		c.serveBlocklist(w, r)
		return
	}
	if r.URL.Path != "/mode" {
		reply(404, map[string]string{"error": "unknown operation"})
		return
	}
	if r.Method == "GET" {
		c.mu.Lock()
		state, degraded := c.state, c.degraded
		c.mu.Unlock()
		busy := !c.operation.TryLock()
		if !busy {
			c.operation.Unlock()
		}
		reply(200, map[string]any{"available": true, "mode": state.Mode, "revision": state.Revision, "changed_at": state.ChangedAt, "degraded": degraded, "switching": busy})
		return
	}
	if r.Method != "POST" {
		reply(405, map[string]string{"error": "method not allowed"})
		return
	}
	var input struct {
		Mode     string `json:"mode"`
		Revision *int64 `json:"expected_revision"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF || !validMode(input.Mode) || input.Revision == nil {
		reply(400, map[string]string{"error": "invalid mode request"})
		return
	}
	if !c.operation.TryLock() {
		reply(409, map[string]string{"error": "switch already in progress"})
		return
	}
	defer c.operation.Unlock()
	c.mu.Lock()
	old, degraded := c.state, c.degraded
	c.mu.Unlock()
	if degraded {
		reply(503, map[string]string{"error": "manual verification required"})
		return
	}
	if *input.Revision != old.Revision {
		reply(409, map[string]string{"error": "mode changed; refresh before retry"})
		return
	}
	// Even an unchanged mode must be verified before reporting success.
	id, err := "", error(nil)
	if input.Mode != old.Mode {
		err = c.apply(input.Mode)
	}
	if err == nil {
		id, err = c.verify(input.Mode)
	}
	next := controlState{Mode: input.Mode, Revision: old.Revision + 1, ChangedAt: time.Now().UTC().Format(time.RFC3339)}
	if err == nil {
		err = c.persist(next)
	}
	if err != nil {
		rollback := c.apply(old.Mode)
		if rollback == nil {
			_, rollback = c.verify(old.Mode)
		}
		c.mu.Lock()
		c.degraded = rollback != nil
		c.mu.Unlock()
		c.setJournalMode(old.Mode)
		reply(503, map[string]any{"error": "switch failed", "rolled_back": rollback == nil, "manual_check_required": rollback != nil})
		return
	}
	c.mu.Lock()
	c.state = next
	c.mu.Unlock()
	c.setJournalMode(next.Mode)
	if c.journal != nil {
		_ = c.journal.heartbeat(true, proxyHealthy())
	}
	reply(200, map[string]any{"ok": true, "verified": true, "mode": next.Mode, "revision": next.Revision, "changed_at": next.ChangedAt, "request_id": id})
}
func (c *control) listen() (*http.Server, error) {
	path := filepath.Join(c.dir, "control.sock")
	if info, err := os.Lstat(path); err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return nil, fmt.Errorf("invalid control socket")
		}
		if err = os.Remove(path); err != nil {
			return nil, err
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	listener, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	// App has a read-only mount: it can connect, but cannot replace files/socket.
	if err = os.Chmod(path, 0666); err != nil {
		listener.Close()
		return nil, err
	}
	server := &http.Server{Handler: c, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second, WriteTimeout: 75 * time.Second, IdleTimeout: 3 * time.Second, MaxHeaderBytes: 1024}
	go func() { _ = server.Serve(listener) }()
	return server, nil
}
