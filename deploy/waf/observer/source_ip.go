package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/netip"
	"strings"
)

var trustedProxies []netip.Prefix

func canonicalIP(raw string) string {
	addr, err := netip.ParseAddr(strings.TrimSpace(raw))
	if err != nil || addr.Zone() != "" {
		return ""
	}
	return addr.Unmap().String()
}
func parseTrustedProxies(raw string) ([]netip.Prefix, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	if len(raw) > 4096 {
		return nil, fmt.Errorf("too many trusted proxies")
	}
	parts := strings.Split(raw, ",")
	if len(parts) > 64 {
		return nil, fmt.Errorf("too many trusted proxies")
	}
	result := []netip.Prefix{}
	seen := map[string]bool{}
	for _, part := range parts {
		value := strings.TrimSpace(part)
		var prefix netip.Prefix
		if strings.Contains(value, "/") {
			p, err := netip.ParsePrefix(value)
			if err != nil || p.Addr().Zone() != "" || p.Bits() == 0 || p.Addr().Is4In6() {
				return nil, fmt.Errorf("invalid trusted proxy CIDR")
			}
			prefix = p.Masked()
		} else {
			addr, err := netip.ParseAddr(value)
			if err != nil || addr.Zone() != "" {
				return nil, fmt.Errorf("invalid trusted proxy")
			}
			addr = addr.Unmap()
			prefix = netip.PrefixFrom(addr, addr.BitLen())
		}
		if !seen[prefix.String()] {
			result = append(result, prefix)
			seen[prefix.String()] = true
		}
	}
	return result, nil
}
func trustedProxyNames() []string {
	names := []string{}
	for _, p := range trustedProxies {
		names = append(names, p.String())
	}
	return names
}
func sourceAddress(peer string, headers json.RawMessage, proxies []netip.Prefix) (source, proxy, status string) {
	proxy = canonicalIP(peer)
	if proxy == "" {
		return "", "", "invalid_peer"
	}
	addr, _ := netip.ParseAddr(proxy)
	trusted := false
	for _, prefix := range proxies {
		if prefix.Contains(addr) {
			trusted = true
			break
		}
	}
	if len(headers) == 0 || bytes.Equal(headers, []byte("null")) {
		return "", proxy, "missing_metadata"
	}
	decoder := json.NewDecoder(bytes.NewReader(headers))
	token, err := decoder.Token()
	if err != nil || token != json.Delim('{') {
		return "", proxy, "invalid_forwarded"
	}
	count := 0
	forwarded := ""
	valid := true
	for decoder.More() {
		key, err := decoder.Token()
		if err != nil {
			return "", proxy, "invalid_forwarded"
		}
		var value json.RawMessage
		if decoder.Decode(&value) != nil {
			return "", proxy, "invalid_forwarded"
		}
		if name, ok := key.(string); ok && strings.EqualFold(name, "X-Forwarded-For") {
			count++
			if json.Unmarshal(value, &forwarded) != nil {
				valid = false
			}
		}
	}
	if !trusted {
		return "", proxy, "untrusted_proxy"
	}
	if count == 0 {
		return "", proxy, "missing_forwarded"
	}
	if !valid || count != 1 || len(forwarded) > 64 || canonicalIP(forwarded) == "" {
		return "", proxy, "invalid_forwarded"
	}
	return canonicalIP(forwarded), proxy, "trusted_proxy"
}

func checkProxyConfig(input io.Reader, output io.Writer) error {
	var config struct {
		Services struct {
			Waf struct {
				Environment struct {
					Trusted string `json:"WAF_TRUSTED_PROXY_CIDRS"`
				} `json:"environment"`
			} `json:"waf"`
		} `json:"services"`
	}
	if json.NewDecoder(io.LimitReader(input, 4*1024*1024)).Decode(&config) != nil {
		return fmt.Errorf("invalid Compose configuration")
	}
	proxies, err := parseTrustedProxies(config.Services.Waf.Environment.Trusted)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(output, "PASS: trusted proxy configuration validated (%d entries).\n", len(proxies))
	return err
}
