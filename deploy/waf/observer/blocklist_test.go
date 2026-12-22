package main

import (
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBlocklistAutoBanAndPrune(t *testing.T) {
	dir := t.TempDir()
	m, err := newBlocklistManager(dir)
	if err != nil {
		t.Fatalf("newBlocklistManager: %v", err)
	}
	now := time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)
	m.nowFn = func() time.Time { return now }
	reloads := 0
	m.applyFn = func(string) error {
		reloads++
		return m.writeMapFileOnly()
	}

	m.state.Policy = autoBanPolicy{
		Enabled:         true,
		Threshold:       5,
		WindowSeconds:   60,
		DurationMinutes: 30,
	}

	ev := event{
		Type:     "waf.audit",
		Traffic:  "external",
		Status:   403,
		SourceIP: "129.212.209.184",
		Engine:   "On",
		Rules:    []string{"913100", "949110"},
	}

	for i := 0; i < 4; i++ {
		m.observe(ev)
	}
	if len(m.state.Auto) != 0 {
		t.Fatalf("expected no auto ban before threshold, got %d", len(m.state.Auto))
	}
	m.observe(ev)
	if len(m.state.Auto) != 1 || m.state.Auto[0].IP != "129.212.209.184" {
		t.Fatalf("expected auto ban for 129.212.209.184, got %+v", m.state.Auto)
	}
	if reloads != 1 {
		t.Fatalf("expected 1 reload, got %d", reloads)
	}

	conf, err := os.ReadFile(filepath.Join(dir, "blocked_ips.conf"))
	if err != nil {
		t.Fatalf("read blocked_ips.conf: %v", err)
	}
	if !strings.Contains(string(conf), "129.212.209.184 1;") {
		t.Fatalf("expected IP in blocked_ips.conf, got %q", string(conf))
	}

	// Advance past 30 minutes and verify prune
	now = now.Add(31 * time.Minute)
	m.pruneAndReload()
	if len(m.state.Auto) != 0 {
		t.Fatalf("expected auto ban expired, got %+v", m.state.Auto)
	}
	conf2, _ := os.ReadFile(filepath.Join(dir, "blocked_ips.conf"))
	if strings.Contains(string(conf2), "129.212.209.184") {
		t.Fatalf("expected IP removed after expiry, got %q", string(conf2))
	}
}

func TestBlocklistRejectsLoopbackAndTrustedProxy(t *testing.T) {
	prefix := netip.MustParsePrefix("172.18.0.0/16")
	old := trustedProxies
	trustedProxies = []netip.Prefix{prefix}
	defer func() { trustedProxies = old }()

	if _, err := validBlockableIP("127.0.0.1"); err == nil {
		t.Fatal("expected loopback IP to be rejected")
	}
	if _, err := validBlockableIP("172.18.0.1"); err == nil {
		t.Fatal("expected trusted proxy IP to be rejected")
	}
	ip, err := validBlockableIP("35.195.199.35")
	if err != nil || ip != "35.195.199.35" {
		t.Fatalf("expected valid external IP, got %q, %v", ip, err)
	}
}
