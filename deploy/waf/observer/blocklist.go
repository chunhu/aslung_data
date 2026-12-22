package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

type autoBanPolicy struct {
	Enabled         bool `json:"enabled"`
	Threshold       int  `json:"threshold"`
	WindowSeconds   int  `json:"window_seconds"`
	DurationMinutes int  `json:"duration_minutes"`
}

type blockEntry struct {
	IP           string `json:"ip"`
	Note         string `json:"note,omitempty"`
	BlockedCount int    `json:"blocked_count,omitempty"`
	CreatedAt    string `json:"created_at"`
	ExpiresAt    string `json:"expires_at,omitempty"`
}

type blocklistState struct {
	Policy autoBanPolicy `json:"policy"`
	Manual []blockEntry  `json:"manual"`
	Auto   []blockEntry  `json:"auto"`
}

type blocklistManager struct {
	mu      sync.Mutex
	dir     string
	state   blocklistState
	recent  map[string][]time.Time
	applyFn func(string) error
	nowFn   func() time.Time
}

func defaultAutoBanPolicy() autoBanPolicy {
	return autoBanPolicy{
		Enabled:         true,
		Threshold:       50,
		WindowSeconds:   300,
		DurationMinutes: 60,
	}
}

func normalizePolicy(p autoBanPolicy) autoBanPolicy {
	if p.Threshold < 5 {
		p.Threshold = 5
	} else if p.Threshold > 10000 {
		p.Threshold = 10000
	}
	if p.WindowSeconds < 10 {
		p.WindowSeconds = 10
	} else if p.WindowSeconds > 86400 {
		p.WindowSeconds = 86400
	}
	if p.DurationMinutes < 1 {
		p.DurationMinutes = 1
	} else if p.DurationMinutes > 43200 {
		p.DurationMinutes = 43200
	}
	return p
}

func newBlocklistManager(dir string) (*blocklistManager, error) {
	m := &blocklistManager{
		dir: dir,
		state: blocklistState{
			Policy: defaultAutoBanPolicy(),
			Manual: []blockEntry{},
			Auto:   []blockEntry{},
		},
		recent: make(map[string][]time.Time),
		nowFn:  func() time.Time { return time.Now().UTC() },
	}
	m.applyFn = m.writeAndReload
	if dir != "" {
		path := filepath.Join(dir, "blocklist.json")
		if data, err := os.ReadFile(path); err == nil {
			var loaded blocklistState
			if json.Unmarshal(data, &loaded) == nil {
				loaded.Policy = normalizePolicy(loaded.Policy)
				if loaded.Manual == nil {
					loaded.Manual = []blockEntry{}
				}
				if loaded.Auto == nil {
					loaded.Auto = []blockEntry{}
				}
				m.state = loaded
			}
		}
		if err := m.writeMapFileOnly(); err != nil {
			return nil, err
		}
	}
	return m, nil
}

func validBlockableIP(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	addr, err := netip.ParseAddr(trimmed)
	if err != nil {
		return "", fmt.Errorf("IP 位址格式不正確。")
	}
	addr = addr.Unmap()
	if addr.IsLoopback() || addr.IsLinkLocalUnicast() || addr.IsLinkLocalMulticast() || addr.IsUnspecified() || addr.IsMulticast() {
		return "", fmt.Errorf("不可封鎖本機或保留網段 IP。")
	}
	for _, netw := range trustedProxies {
		if netw.Contains(addr) {
			return "", fmt.Errorf("不可封鎖可信代理伺服器 IP。")
		}
	}
	return addr.String(), nil
}

func (m *blocklistManager) pruneExpiredLocked(now time.Time) bool {
	changed := false
	keep := func(list []blockEntry) []blockEntry {
		out := make([]blockEntry, 0, len(list))
		for _, item := range list {
			if item.ExpiresAt != "" {
				if exp, err := time.Parse(time.RFC3339, item.ExpiresAt); err == nil && !now.Before(exp) {
					changed = true
					continue
				}
			}
			out = append(out, item)
		}
		return out
	}
	m.state.Manual = keep(m.state.Manual)
	m.state.Auto = keep(m.state.Auto)
	return changed
}

func (m *blocklistManager) activeIPsLocked() []string {
	seen := make(map[string]struct{})
	for _, item := range m.state.Manual {
		seen[item.IP] = struct{}{}
	}
	for _, item := range m.state.Auto {
		seen[item.IP] = struct{}{}
	}
	ips := make([]string, 0, len(seen))
	for ip := range seen {
		ips = append(ips, ip)
	}
	sort.Strings(ips)
	return ips
}

func (m *blocklistManager) writeMapFileOnly() error {
	if m.dir == "" {
		return nil
	}
	var b strings.Builder
	b.WriteString("# Managed by waf-observer; do not edit manually.\n")
	for _, ip := range m.activeIPsLocked() {
		b.WriteString(ip)
		b.WriteString(" 1;\n")
	}
	f, err := os.CreateTemp(m.dir, ".blocked_ips-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.WriteString(b.String()); err != nil {
		f.Close()
		return err
	}
	if err = f.Chmod(0644); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), filepath.Join(m.dir, "blocked_ips.conf"))
}

func (m *blocklistManager) persistLocked() error {
	if m.dir == "" {
		return nil
	}
	data, err := json.Marshal(m.state)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(m.dir, ".blocklist-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err = f.Chmod(0644); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), filepath.Join(m.dir, "blocklist.json"))
}

func (m *blocklistManager) writeAndReload(_ string) error {
	if err := m.writeMapFileOnly(); err != nil {
		return err
	}
	if err := quietNginx("-t"); err != nil {
		return err
	}
	return quietNginx("-s", "reload")
}

func hasBlockingRule(rules []string) bool {
	for _, r := range rules {
		if r == "949110" || r == "949111" {
			return true
		}
	}
	return false
}

func (m *blocklistManager) observe(e event) {
	if e.Type != "waf.audit" || e.Traffic != "external" || e.Status != 403 || e.SourceIP == "" {
		return
	}
	engine := strings.ToLower(e.Engine)
	if engine != "on" && engine != "enabled" {
		return
	}
	if !hasBlockingRule(e.Rules) {
		return
	}
	ip, err := validBlockableIP(e.SourceIP)
	if err != nil {
		return
	}
	now := m.nowFn()
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.state.Policy.Enabled {
		return
	}
	for _, item := range m.state.Manual {
		if item.IP == ip {
			return
		}
	}
	for _, item := range m.state.Auto {
		if item.IP == ip {
			return
		}
	}
	cutoff := now.Add(-time.Duration(m.state.Policy.WindowSeconds) * time.Second)
	list := m.recent[ip]
	kept := list[:0]
	for _, ts := range list {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	kept = append(kept, now)
	if len(m.recent) >= 2000 {
		for k := range m.recent {
			if k != ip {
				delete(m.recent, k)
				break
			}
		}
	}
	m.recent[ip] = kept
	if len(kept) < m.state.Policy.Threshold {
		return
	}
	delete(m.recent, ip)
	expires := now.Add(time.Duration(m.state.Policy.DurationMinutes) * time.Minute)
	m.state.Auto = append([]blockEntry{{
		IP:           ip,
		Note:         fmt.Sprintf("%d 秒內觸發 WAF 阻擋達 %d 次", m.state.Policy.WindowSeconds, len(kept)),
		BlockedCount: len(kept),
		CreatedAt:    now.Format(time.RFC3339),
		ExpiresAt:    expires.Format(time.RFC3339),
	}}, m.state.Auto...)
	_ = m.persistLocked()
	if m.applyFn != nil {
		_ = m.applyFn("auto")
	}
}

func (m *blocklistManager) pruneAndReload() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.pruneExpiredLocked(m.nowFn()) {
		_ = m.persistLocked()
		if m.applyFn != nil {
			_ = m.applyFn("prune")
		}
	}
}

func (m *blocklistManager) snapshot() map[string]any {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.pruneExpiredLocked(m.nowFn()) {
		_ = m.persistLocked()
		if m.applyFn != nil {
			_ = m.applyFn("prune")
		}
	}
	manual := append([]blockEntry{}, m.state.Manual...)
	auto := append([]blockEntry{}, m.state.Auto...)
	return map[string]any{
		"available":    true,
		"policy":       m.state.Policy,
		"manual":       manual,
		"auto":         auto,
		"active_count": len(m.activeIPsLocked()),
	}
}

func (c *control) serveBlocklist(w http.ResponseWriter, r *http.Request) {
	reply := func(status int, value any) { w.WriteHeader(status); _ = json.NewEncoder(w).Encode(value) }
	if c.blocklist == nil {
		reply(503, map[string]string{"error": "blocklist unavailable"})
		return
	}
	if r.Method == "GET" {
		reply(200, c.blocklist.snapshot())
		return
	}
	if r.Method != "POST" {
		reply(405, map[string]string{"error": "method not allowed"})
		return
	}
	var input struct {
		Action          string `json:"action"`
		IP              string `json:"ip"`
		Note            string `json:"note"`
		DurationMinutes int    `json:"duration_minutes"`
		Enabled         *bool  `json:"enabled"`
		Threshold       int    `json:"threshold"`
		WindowSeconds   int    `json:"window_seconds"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF {
		reply(400, map[string]string{"error": "invalid blocklist request"})
		return
	}
	m := c.blocklist
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.nowFn()
	switch input.Action {
	case "add":
		ip, err := validBlockableIP(input.IP)
		if err != nil {
			reply(400, map[string]string{"error": err.Error()})
			return
		}
		note := strings.TrimSpace(input.Note)
		if len(note) > 200 {
			note = note[:200]
		}
		var expiresAt string
		if input.DurationMinutes > 0 {
			if input.DurationMinutes > 525600 {
				input.DurationMinutes = 525600
			}
			expiresAt = now.Add(time.Duration(input.DurationMinutes) * time.Minute).Format(time.RFC3339)
		}
		filtered := make([]blockEntry, 0, len(m.state.Manual)+1)
		for _, item := range m.state.Manual {
			if item.IP != ip {
				filtered = append(filtered, item)
			}
		}
		m.state.Manual = append([]blockEntry{{
			IP:        ip,
			Note:      note,
			CreatedAt: now.Format(time.RFC3339),
			ExpiresAt: expiresAt,
		}}, filtered...)
	case "remove":
		ip := strings.TrimSpace(input.IP)
		if parsed := net.ParseIP(ip); parsed != nil {
			ip = parsed.String()
		}
		keepManual := make([]blockEntry, 0, len(m.state.Manual))
		for _, item := range m.state.Manual {
			if item.IP != ip {
				keepManual = append(keepManual, item)
			}
		}
		keepAuto := make([]blockEntry, 0, len(m.state.Auto))
		for _, item := range m.state.Auto {
			if item.IP != ip {
				keepAuto = append(keepAuto, item)
			}
		}
		m.state.Manual = keepManual
		m.state.Auto = keepAuto
		delete(m.recent, ip)
	case "policy":
		p := m.state.Policy
		if input.Enabled != nil {
			p.Enabled = *input.Enabled
		}
		if input.Threshold > 0 {
			p.Threshold = input.Threshold
		}
		if input.WindowSeconds > 0 {
			p.WindowSeconds = input.WindowSeconds
		}
		if input.DurationMinutes > 0 {
			p.DurationMinutes = input.DurationMinutes
		}
		m.state.Policy = normalizePolicy(p)
	default:
		reply(400, map[string]string{"error": "unsupported action"})
		return
	}
	if err := m.persistLocked(); err != nil {
		reply(500, map[string]string{"error": "failed to persist blocklist"})
		return
	}
	if m.applyFn != nil {
		if err := m.applyFn(input.Action); err != nil {
			reply(500, map[string]string{"error": "failed to apply blocklist to nginx"})
			return
		}
	}
	manual := append([]blockEntry{}, m.state.Manual...)
	auto := append([]blockEntry{}, m.state.Auto...)
	reply(200, map[string]any{
		"ok":           true,
		"available":    true,
		"policy":       m.state.Policy,
		"manual":       manual,
		"auto":         auto,
		"active_count": len(m.activeIPsLocked()),
	})
}
