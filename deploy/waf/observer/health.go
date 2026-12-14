package main

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
)

const healthMarkerPath = "/tmp/aslung-waf-health.token"
const internalCheckHeader = "X-ASLUNG-Internal-Check"
const healthHost = "api.lunglab.rcec.sinica.edu.tw"

var healthMarker string

func createHealthMarker(path string) (string, error) {
	token := make([]byte, 32)
	if _, err := rand.Read(token); err != nil {
		return "", err
	}
	value := hex.EncodeToString(token)
	f, err := os.CreateTemp(filepath.Dir(path), ".aslung-health-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(f.Name())
	if _, err = f.WriteString(value); err != nil {
		f.Close()
		return "", err
	}
	if err = f.Close(); err != nil {
		return "", err
	}
	if err = os.Rename(f.Name(), path); err != nil {
		return "", err
	}
	return value, nil
}
func readHealthMarker(path string) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil || len(data) != 64 {
		return "", fmt.Errorf("health marker unavailable")
	}
	if _, err = hex.DecodeString(string(data)); err != nil {
		return "", fmt.Errorf("invalid health marker")
	}
	return string(data), nil
}
func healthHeaders(req *http.Request, marker, agent string) {
	req.Host = healthHost
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", agent)
	if marker != "" {
		req.Header.Set(internalCheckHeader, marker)
	}
}

// Preserve duplicate header names/casing for fail-closed classification.
func auditHeader(raw json.RawMessage, name string) (string, int) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	token, err := decoder.Token()
	if err != nil || token != json.Delim('{') {
		return "", -1
	}
	count := 0
	result := ""
	for decoder.More() {
		key, err := decoder.Token()
		if err != nil {
			return "", -1
		}
		var value json.RawMessage
		if decoder.Decode(&value) != nil {
			return "", -1
		}
		if keyName, ok := key.(string); ok && http.CanonicalHeaderKey(keyName) == http.CanonicalHeaderKey(name) {
			count++
			if json.Unmarshal(value, &result) != nil {
				return "", -1
			}
		}
	}
	return result, count
}
func classifyTraffic(peer, uri, method string, headers json.RawMessage, status int, rules []string) string {
	addr, err := netip.ParseAddr(canonicalIP(peer))
	if err != nil {
		return "unknown"
	}
	marker, count := auditHeader(headers, internalCheckHeader)
	authenticated := addr.IsLoopback() && len(healthMarker) == 64 && count == 1 && subtle.ConstantTimeCompare([]byte(marker), []byte(healthMarker)) == 1
	if !authenticated {
		if addr.IsLoopback() {
			return "unknown"
		}
		return "external"
	}
	u, err := url.ParseRequestURI(uri)
	if err != nil {
		return "internal_anomaly"
	}
	host, hostCount := auditHeader(headers, "Host")
	agent, agentCount := auditHeader(headers, "User-Agent")
	accept, acceptCount := auditHeader(headers, "Accept")
	_, forwarded := auditHeader(headers, "X-Forwarded-For")
	_, realIP := auditHeader(headers, "X-Real-IP")
	_, cookie := auditHeader(headers, "Cookie")
	_, authorization := auditHeader(headers, "Authorization")
	length, lengthCount := auditHeader(headers, "Content-Length")
	clean := method == "GET" && u.Path == "/api/health" && hostCount == 1 && host == healthHost && agentCount == 1 && acceptCount == 1 && accept == "application/json" && forwarded == 0 && realIP == 0 && cookie == 0 && authorization == 0 && (lengthCount == 0 || (lengthCount == 1 && length == "0"))
	if !clean {
		return "internal_anomaly"
	}
	if agent == "ASLUNG-WAF-Control/1.0" && len(u.Query()) == 1 && len(u.Query()["waf_probe"]) == 1 && u.Query().Get("waf_probe") == "<script>alert(1)</script>" {
		return "internal_verification"
	}
	if agent == "ASLUNG-WAF-Health/1.0" && u.RawQuery == "" && uri == "/api/health" && status == 200 && len(rules) == 0 {
		return "internal_health"
	}
	return "internal_anomaly"
}
