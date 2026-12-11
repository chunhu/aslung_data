package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestSourceIPTrustBoundary(t *testing.T) {
	trusted, err := parseTrustedProxies("172.18.0.1/32,2001:db8:1::1/128")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct{ peer, headers, source, status string }{
		{"172.18.0.1", `{"X-Forwarded-For":"198.51.100.10"}`, "198.51.100.10", "trusted_proxy"},
		{"172.18.0.2", `{"X-Forwarded-For":"198.51.100.10"}`, "", "untrusted_proxy"},
		{"172.18.0.1", `{"X-Forwarded-For":"198.51.100.10, 203.0.113.1"}`, "", "invalid_forwarded"},
		{"172.18.0.1", `{"X-Forwarded-For":["198.51.100.10"]}`, "", "invalid_forwarded"},
		{"172.18.0.1", `{"X-Forwarded-For":"198.51.100.10","x-forwarded-for":"203.0.113.1"}`, "", "invalid_forwarded"},
		{"172.18.0.1", `{"X-Forwarded-For":"198.51.100.10","X-Forwarded-For":"203.0.113.1"}`, "", "invalid_forwarded"},
		{"172.18.0.1", `{"X-Forwarded-For":"SECRET"}`, "", "invalid_forwarded"},
		{"172.18.0.1", `{}`, "", "missing_forwarded"},
		{"2001:db8:1::1", `{"x-forwarded-for":"2001:DB8::abcd"}`, "2001:db8::abcd", "trusted_proxy"},
		{"::ffff:172.18.0.1", `{"x-forwarded-for":"::ffff:198.51.100.10"}`, "198.51.100.10", "trusted_proxy"},
		{"203.0.113.1", `{}`, "", "untrusted_proxy"},
		{"172.18.0.1", `null`, "", "missing_metadata"},
	}
	for _, c := range cases {
		source, proxy, status := sourceAddress(c.peer, json.RawMessage(c.headers), trusted)
		if source != c.source || status != c.status || proxy != canonicalIP(c.peer) {
			t.Fatalf("%+v: %s %s %s", c, source, proxy, status)
		}
	}
	for _, value := range []string{"0.0.0.0/0", "::/0", "example.com", "172.18.0.1/32,", "1.2.3.4; command", "fe80::1%eth0", "::ffff:172.18.0.0/120"} {
		if _, err := parseTrustedProxies(value); err == nil {
			t.Fatal(value)
		}
	}
	if list, err := parseTrustedProxies(""); err != nil || len(list) != 0 {
		t.Fatal("empty trust must be safe")
	}
}
func TestAuditOnlyKeepsValidatedAddresses(t *testing.T) {
	old := trustedProxies
	defer func() { trustedProxies = old }()
	trustedProxies, _ = parseTrustedProxies("172.18.0.1")
	for _, forwarded := range []string{"198.51.100.10", "SECRET"} {
		input := `{"transaction":{"unique_id":"abc","client_ip":"172.18.0.1","request":{"headers":{"X-Forwarded-For":"` + forwarded + `","Authorization":"SECRET","Cookie":"SECRET"}},"messages":[{"details":{"ruleId":"941100","data":"SECRET"}}]}}`
		e := sanitize([]byte(input))
		data, _ := json.Marshal(e)
		if strings.Contains(string(data), "SECRET") {
			t.Fatal(string(data))
		}
		if e.ProxyIP != "172.18.0.1" {
			t.Fatal(e)
		}
		if forwarded != "SECRET" && e.SourceIP != forwarded {
			t.Fatal(e)
		}
	}
}
func TestProxyPreflightDoesNotEchoSecrets(t *testing.T) {
	for _, raw := range []string{`{"services":{"waf":{"environment":{"WAF_TRUSTED_PROXY_CIDRS":"172.18.0.1/32"}},"app":{"environment":{"PASSWORD":"SECRET"}}}}`, `{"services":{"waf":{"environment":{"WAF_TRUSTED_PROXY_CIDRS":"SECRET"}}}}`} {
		var out strings.Builder
		err := checkProxyConfig(strings.NewReader(raw), &out)
		if strings.Contains(out.String(), "SECRET") {
			t.Fatal(out.String())
		}
		if strings.Contains(raw, `"172.18.0.1/32"`) && err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(raw, `"172.18.0.1/32"`) && err == nil {
			t.Fatal("invalid trust accepted")
		}
	}
}
