package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"sync"
	"testing"
)

func TestAuditDoesNotRetainSecrets(t *testing.T) {
	input := `{"transaction":{"unique_id":"abc123","client_ip":"192.0.2.1","request":{"uri":"/api/auth/login?token=TOPSECRET","method":"POST","headers":{"Authorization":"Bearer TOPSECRET","Cookie":"TOPSECRET"},"body":"password=TOPSECRET"},"response":{"http_code":200,"headers":{"Set-Cookie":"TOPSECRET"}},"producer":{"secrules_engine":"DetectionOnly"},"messages":[{"message":"TOPSECRET","details":{"ruleId":"941100","data":"TOPSECRET","match":"TOPSECRET"}},{"details":{"ruleId":"941100"}},{"details":{"ruleId":"invalid"}}]}}`
	e := sanitize([]byte(input))
	b, _ := json.Marshal(e)
	if bytes.Contains(b, []byte("TOPSECRET")) {
		t.Fatal(string(b))
	}
	if e.Type != "waf.audit" || e.Route != "/api/auth/login" || e.Engine != "DetectionOnly" || e.Status != 200 || len(e.Rules) != 1 || e.Rules[0] != "941100" {
		t.Fatal(string(b))
	}
}
func TestMalformedAndDiagnosticsNeverPassThrough(t *testing.T) {
	for _, s := range []string{"password=TOPSECRET", `nginx: [emerg] TOPSECRET`, `ModSecurity: data TOPSECRET [id "942100"]`, `{"transaction":{"unique_id":"bad\nTOPSECRET"}}`, `{"transaction":{"unique_id":"abc","client_ip":"TOPSECRET","request":{"uri":"/articles/TOPSECRET","method":"TOPSECRET"},"messages":[{"details":{"ruleId":"TOPSECRET"}}]}}`} {
		b, _ := json.Marshal(sanitize([]byte(s)))
		if bytes.Contains(b, []byte("TOPSECRET")) {
			t.Fatal(string(b))
		}
	}
}
func TestStreamingDropsOversizeThenContinues(t *testing.T) {
	var out bytes.Buffer
	var mu sync.Mutex
	consume(strings.NewReader(strings.Repeat("x", 4*1024*1024+5)+"TOPSECRET\nModSecurity [id \"941100\"]\n"), &out, &mu)
	if strings.Contains(out.String(), "TOPSECRET") || !strings.Contains(out.String(), "oversize-log-redacted") || !strings.Contains(out.String(), "941100") {
		t.Fatal(out.String())
	}
}
func TestOnlyKnownRoutesAndMethodsSurvive(t *testing.T) {
	for _, s := range []string{"/secret-token", "http://bad.invalid/a?token=x", "%%%", "/api/manage-token"} {
		if routeClass(s) != "other" {
			t.Fatal(s)
		}
	}
	if routeClass("/api/posts/images?id=SECRET") != "/api/posts" {
		t.Fatal("image route")
	}
}
