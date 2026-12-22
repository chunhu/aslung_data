// Log only allowlisted metadata. Never pass through unparsed child output:
// ModSecurity messages, query strings, headers and matches may contain secrets.
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"
)

var rulePattern = regexp.MustCompile(`\[id "([0-9]{1,10})"\]`)
var safeID = regexp.MustCompile(`^[A-Za-z0-9_.@-]{1,80}$`)
var digits = regexp.MustCompile(`^[0-9]{1,10}$`)

type event struct {
	EntryID       string   `json:"record_id,omitempty"`
	Type          string   `json:"type"`
	At            string   `json:"at"`
	ID            string   `json:"request_id,omitempty"`
	IP            string   `json:"client_ip,omitempty"`
	SourceIP      string   `json:"source_ip,omitempty"`
	ProxyIP       string   `json:"proxy_ip,omitempty"`
	IPStatus      string   `json:"ip_status,omitempty"`
	Traffic       string   `json:"traffic,omitempty"`
	TrafficSchema int      `json:"traffic_schema,omitempty"`
	Route         string   `json:"route,omitempty"`
	Method        string   `json:"method,omitempty"`
	Status        int      `json:"status,omitempty"`
	Engine        string   `json:"engine,omitempty"`
	Rules         []string `json:"rule_ids,omitempty"`
	Kind          string   `json:"kind,omitempty"`
}
type audit struct {
	Transaction struct {
		ID      string `json:"unique_id"`
		IP      string `json:"client_ip"`
		Request struct {
			URI     string          `json:"uri"`
			Method  string          `json:"method"`
			Headers json.RawMessage `json:"headers"`
		} `json:"request"`
		Response struct {
			Status int `json:"http_code"`
		} `json:"response"`
		Producer struct {
			Engine string `json:"secrules_engine"`
		} `json:"producer"`
		Messages []struct {
			Details struct {
				ID string `json:"ruleId"`
			} `json:"details"`
		} `json:"messages"`
	} `json:"transaction"`
}

func routeClass(raw string) string {
	u, err := url.ParseRequestURI(raw)
	if err != nil {
		return "other"
	}
	p := u.Path
	for _, r := range []string{"/api/auth/login", "/api/auth/password-reset", "/api/auth/register", "/api/health", "/api/manage", "/api/posts", "/api/files", "/api/guest-files", "/api/hobo", "/api/data", "/api/processing", "/docs", "/articles", "/file-share"} {
		if p == r || strings.HasPrefix(p, r+"/") {
			return r
		}
	}
	if p == "/" {
		return "/"
	}
	return "other"
}
func sanitize(line []byte) event {
	e := event{Type: "waf.runtime", At: time.Now().UTC().Format(time.RFC3339), Kind: "diagnostic-redacted"}
	var a audit
	if json.Unmarshal(line, &a) == nil && a.Transaction.ID != "" {
		t := a.Transaction
		e.Type = "waf.audit"
		e.Kind = ""
		if safeID.MatchString(t.ID) {
			e.ID = t.ID
		}
		if net.ParseIP(t.IP) != nil {
			e.IP = t.IP
		}
		e.SourceIP, e.ProxyIP, e.IPStatus = sourceAddress(t.IP, t.Request.Headers, trustedProxies)
		e.Route = routeClass(t.Request.URI)
		for _, m := range []string{"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"} {
			if t.Request.Method == m {
				e.Method = m
			}
		}
		if t.Response.Status >= 100 && t.Response.Status <= 599 {
			e.Status = t.Response.Status
		}
		for _, v := range []string{"DetectionOnly", "On", "Off", "Enabled", "Disabled"} {
			if strings.EqualFold(t.Producer.Engine, v) {
				e.Engine = v
			}
		}
		seen := map[string]bool{}
		for _, m := range t.Messages {
			r := m.Details.ID
			if digits.MatchString(r) && !seen[r] && len(e.Rules) < 64 {
				e.Rules = append(e.Rules, r)
				seen[r] = true
			}
		}
		e.Traffic = classifyTraffic(t.IP, t.Request.URI, t.Request.Method, t.Request.Headers, e.Status, e.Rules)
		e.TrafficSchema = 1
		return e
	}
	if m := rulePattern.FindSubmatch(line); m != nil {
		e.Type = "waf.rule"
		e.Kind = "match-details-redacted"
		e.Rules = []string{string(m[1])}
	}
	if bytes.Contains(line, []byte("[emerg]")) {
		e.Kind = "nginx-configuration-error"
	}
	return e
}
func consume(r io.Reader, out io.Writer, mu *sync.Mutex, journals ...*journal) {
	consumeWithBlocklist(r, out, mu, nil, journals...)
}
func consumeWithBlocklist(r io.Reader, out io.Writer, mu *sync.Mutex, bl *blocklistManager, journals ...*journal) {
	b := bufio.NewReaderSize(r, 64*1024)
	for {
		var line []byte
		overflow := false
		for {
			part, prefix, err := b.ReadLine()
			if err != nil {
				if !errors.Is(err, io.EOF) {
					mu.Lock()
					json.NewEncoder(out).Encode(event{Type: "waf.runtime", Kind: "log-read-error"})
					mu.Unlock()
				}
				return
			}
			if len(line)+len(part) > 4*1024*1024 {
				overflow = true
			} else if !overflow {
				line = append(line, part...)
			}
			if !prefix {
				break
			}
		}
		var e event
		if overflow {
			e = event{Type: "waf.runtime", Kind: "oversize-log-redacted"}
		} else {
			e = sanitize(line)
		}
		mu.Lock()
		for _, j := range journals {
			e = j.append(e)
		}
		if bl != nil {
			bl.observe(e)
		}
		json.NewEncoder(out).Encode(e)
		mu.Unlock()
	}
}
func main() {
	if len(os.Args) == 2 && os.Args[1] == "--healthcheck" {
		marker, err := readHealthMarker(healthMarkerPath)
		if err != nil || !proxyHealthyWithMarker(marker) {
			os.Exit(1)
		}
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "--check-proxy-config" {
		if checkProxyConfig(os.Stdin, os.Stdout) != nil {
			os.Stderr.WriteString("Invalid WAF_TRUSTED_PROXY_CIDRS configuration.\n")
			os.Exit(2)
		}
		return
	}
	var proxyErr error
	trustedProxies, proxyErr = parseTrustedProxies(os.Getenv("WAF_TRUSTED_PROXY_CIDRS"))
	if proxyErr != nil {
		json.NewEncoder(os.Stdout).Encode(event{Type: "waf.runtime", Kind: "invalid-trusted-proxies"})
		os.Exit(2)
	}
	if mode := os.Getenv("MODSEC_RULE_ENGINE"); mode != "DetectionOnly" && mode != "On" {
		json.NewEncoder(os.Stdout).Encode(event{Type: "waf.runtime", Kind: "invalid-mode"})
		os.Exit(2)
	}
	if len(os.Args) < 2 {
		os.Exit(2)
	}
	var markerErr error
	healthMarker, markerErr = createHealthMarker(healthMarkerPath)
	if markerErr != nil {
		json.NewEncoder(os.Stdout).Encode(event{Type: "waf.runtime", Kind: "health-marker-failed"})
		os.Exit(2)
	}
	var controller *control
	var bl *blocklistManager
	if directory := os.Getenv("WAF_CONTROL_DIR"); directory != "" {
		var err error
		controller, err = newControl(directory, os.Getenv("MODSEC_RULE_ENGINE"))
		if err != nil {
			json.NewEncoder(os.Stdout).Encode(event{Type: "waf.runtime", Kind: "control-start-failed"})
			os.Exit(2)
		}
		bl, err = newBlocklistManager(directory)
		if err != nil {
			json.NewEncoder(os.Stdout).Encode(event{Type: "waf.runtime", Kind: "blocklist-start-failed"})
			os.Exit(2)
		}
		controller.blocklist = bl
		_ = os.Setenv("MODSEC_RULE_ENGINE", controller.state.Mode)
	}
	var journals []*journal
	if directory := os.Getenv("WAF_EVENTS_DIR"); directory != "" {
		j, err := newJournal(directory, os.Getenv("MODSEC_RULE_ENGINE"))
		if err != nil {
			json.NewEncoder(os.Stdout).Encode(event{Type: "waf.runtime", Kind: "journal-open-failed"})
			os.Exit(2)
		}
		journals = append(journals, j)
	}
	child := exec.Command(os.Args[1], os.Args[2:]...)
	stdout, err := child.StdoutPipe()
	if err != nil {
		os.Exit(2)
	}
	stderr, err := child.StderrPipe()
	if err != nil {
		os.Exit(2)
	}
	if err = child.Start(); err != nil {
		json.NewEncoder(os.Stdout).Encode(event{Type: "waf.runtime", Kind: "start-failed"})
		os.Exit(2)
	}
	if controller != nil {
		if len(journals) != 1 {
			_ = child.Process.Kill()
			os.Exit(2)
		}
		controller.journal = journals[0]
		controller.verify = controller.verifyMode
		server, err := controller.listen()
		if err != nil {
			_ = child.Process.Kill()
			os.Exit(2)
		}
		defer server.Close()
	}
	stopHeartbeat := make(chan struct{})
	heartbeatDone := make(chan struct{})
	go func() {
		defer close(heartbeatDone)
		ticks := 0
		for {
			for _, j := range journals {
				_ = j.heartbeat(true, proxyHealthy())
			}
			ticks++
			if bl != nil && ticks%12 == 0 {
				bl.pruneAndReload()
			}
			select {
			case <-stopHeartbeat:
				return
			case <-time.After(5 * time.Second):
			}
		}
	}()
	signals := make(chan os.Signal, 2)
	signal.Notify(signals, syscall.SIGTERM, syscall.SIGINT, syscall.SIGHUP)
	go func() {
		for s := range signals {
			_ = child.Process.Signal(s)
		}
	}()
	var mu sync.Mutex
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); consumeWithBlocklist(stdout, os.Stdout, &mu, bl, journals...) }()
	go func() { defer wg.Done(); consumeWithBlocklist(stderr, os.Stdout, &mu, bl, journals...) }()
	wg.Wait()
	err = child.Wait()
	close(stopHeartbeat)
	<-heartbeatDone
	for _, j := range journals {
		_ = j.heartbeat(false, false)
	}
	signal.Stop(signals)
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			code := exit.ExitCode()
			if code < 0 {
				code = 1
			}
			os.Exit(code)
		}
		os.Exit(1)
	}
}
