package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPrivateHealthMarkerAndHeaders(t *testing.T) {
	path := filepath.Join(t.TempDir(), "marker")
	token, err := createHealthMarker(path)
	if err != nil || len(token) != 64 {
		t.Fatal(err)
	}
	info, _ := os.Stat(path)
	if info.Mode().Perm() != 0600 {
		t.Fatal(info.Mode())
	}
	loaded, err := readHealthMarker(path)
	if err != nil || loaded != token {
		t.Fatal("marker not readable")
	}
	req, _ := http.NewRequest("GET", "http://127.0.0.1:8080/api/health", nil)
	healthHeaders(req, token, "ASLUNG-WAF-Health/1.0")
	if req.Host != healthHost || req.Header.Get("Accept") != "application/json" || req.Header.Get(internalCheckHeader) != token {
		t.Fatal("health headers")
	}
}
func TestTrafficClassificationNeverHidesAnomaliesOrSpoofedRequests(t *testing.T) {
	old := healthMarker
	defer func() { healthMarker = old }()
	healthMarker = strings.Repeat("a", 64)
	headers := func(marker string) json.RawMessage {
		data, _ := json.Marshal(map[string]string{"Host": healthHost, "Accept": "application/json", "User-Agent": "ASLUNG-WAF-Health/1.0", internalCheckHeader: marker})
		return data
	}
	normal := headers(healthMarker)
	if classifyTraffic("127.0.0.1", "/api/health", "GET", normal, 200, nil) != "internal_health" {
		t.Fatal("normal local check")
	}
	for _, peer := range []string{"172.18.0.1", "198.51.100.1"} {
		if classifyTraffic(peer, "/api/health", "GET", normal, 200, nil) != "external" {
			t.Fatal("remote marker must not authenticate")
		}
	}
	if classifyTraffic("127.0.0.1", "/api/health", "GET", headers("forged"), 200, nil) != "unknown" {
		t.Fatal("spoofed user agent/IP")
	}
	for _, v := range []struct {
		uri, method string
		status      int
		rules       []string
	}{{"/api/health", "GET", 403, nil}, {"/api/health", "POST", 200, nil}, {"/api/health?x=1", "GET", 200, nil}, {"/api/health", "GET", 200, []string{"920350"}}, {"/api/data", "GET", 200, nil}, {"/api/health?waf_probe=%3Cscript%3Ealert(1)%3C/script%3E", "GET", 200, []string{"941100"}}} {
		if classifyTraffic("127.0.0.1", v.uri, v.method, normal, v.status, v.rules) != "internal_anomaly" {
			t.Fatal(v)
		}
	}
	verification := json.RawMessage(strings.ReplaceAll(string(normal), "ASLUNG-WAF-Health/1.0", "ASLUNG-WAF-Control/1.0"))
	if classifyTraffic("127.0.0.1", "/api/health?waf_probe=%3Cscript%3Ealert(1)%3C/script%3E", "GET", verification, 403, []string{"941100", "949110"}) != "internal_verification" {
		t.Fatal("XSS verification must remain visible")
	}
	duplicate := json.RawMessage(strings.TrimSuffix(string(normal), "}") + `,"X-ASLUNG-Internal-Check":"` + healthMarker + `"}`)
	if classifyTraffic("127.0.0.1", "/api/health", "GET", duplicate, 200, nil) == "internal_health" {
		t.Fatal("duplicate marker")
	}
	input := `{"transaction":{"unique_id":"abc","client_ip":"127.0.0.1","request":{"uri":"/api/health","method":"GET","headers":` + string(normal) + `},"response":{"http_code":200}}}`
	e := sanitize([]byte(input))
	data, _ := json.Marshal(e)
	if e.Traffic != "internal_health" || strings.Contains(string(data), healthMarker) {
		t.Fatal(string(data))
	}
}
