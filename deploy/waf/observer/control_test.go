package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func controlRequest(c *control, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	c.ServeHTTP(w, httptest.NewRequest("POST", "http://waf-control/mode", strings.NewReader(body)))
	return w
}
func testControl(t *testing.T) *control {
	t.Helper()
	c, err := newControl(t.TempDir(), "DetectionOnly")
	if err != nil {
		t.Fatal(err)
	}
	c.apply = func(string) error { return nil }
	c.verify = func(string) (string, error) { return strings.Repeat("a", 32), nil }
	return c
}
func TestControlModesPersistenceAndConcurrency(t *testing.T) {
	c := testControl(t)
	for _, body := range []string{`{"mode":"Off","expected_revision":0}`, `{"mode":"On"}`, `{"mode":"On","expected_revision":0,"command":"id"}`, `{"mode":"On","expected_revision":0} {}`} {
		if controlRequest(c, body).Code != 400 {
			t.Fatal(body)
		}
	}
	c.operation.Lock()
	if controlRequest(c, `{"mode":"On","expected_revision":0}`).Code != 409 {
		t.Fatal("concurrency")
	}
	c.operation.Unlock()
	if controlRequest(c, `{"mode":"On","expected_revision":1}`).Code != 409 {
		t.Fatal("stale version")
	}
	w := controlRequest(c, `{"mode":"On","expected_revision":0}`)
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	loaded, err := newControl(c.dir, "DetectionOnly")
	if err != nil || loaded.state.Mode != "On" || loaded.state.Revision != 1 {
		t.Fatal("saved mode lost", err)
	}
	info, _ := os.Stat(filepath.Join(c.dir, "mode.json"))
	if info.Mode().Perm() != 0600 {
		t.Fatal("saved mode permissions")
	}
	if controlRequest(c, `{"mode":"DetectionOnly","expected_revision":1}`).Code != 200 {
		t.Fatal("return to observation")
	}
}
func TestControlRollbackAndDegradedState(t *testing.T) {
	c := testControl(t)
	applied := []string{}
	c.apply = func(mode string) error { applied = append(applied, mode); return nil }
	c.verify = func(mode string) (string, error) {
		if mode == "On" {
			return "", fmt.Errorf("no block")
		}
		return "ok", nil
	}
	w := controlRequest(c, `{"mode":"On","expected_revision":0}`)
	var result map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &result)
	if w.Code != 503 || result["rolled_back"] != true || c.state.Mode != "DetectionOnly" || c.state.Revision != 0 || strings.Join(applied, ",") != "On,DetectionOnly" {
		t.Fatal(result, applied)
	}
	c.verify = func(string) (string, error) { return "", fmt.Errorf("failed") }
	w = controlRequest(c, `{"mode":"On","expected_revision":0}`)
	if w.Code != 503 || !c.degraded {
		t.Fatal("missing degraded state")
	}
	applied = nil
	if controlRequest(c, `{"mode":"On","expected_revision":0}`).Code != 503 || len(applied) != 0 {
		t.Fatal("degraded controller must not apply")
	}
}
func TestModeConfigOnlyEditsEngineDirective(t *testing.T) {
	data := []byte("# Original\nSecRuleEngine DetectionOnly\nSecResponseBodyAccess Off\n")
	changed, err := modeConfig(data, "On")
	if err != nil || string(changed) != "# Original\nSecRuleEngine On\nSecResponseBodyAccess Off\n" {
		t.Fatal(string(changed), err)
	}
	for _, v := range []string{"Off", "On\nSecRuleEngine Off", ""} {
		if _, err = modeConfig(data, v); err == nil {
			t.Fatal(v)
		}
	}
	if _, err = modeConfig([]byte("SecRuleEngine On\nSecRuleEngine On\n"), "On"); err == nil {
		t.Fatal("duplicate directive")
	}
	c := testControl(t)
	_ = os.WriteFile(filepath.Join(c.dir, "mode.json"), []byte(`{"mode":"Off"}`), 0600)
	if _, err = newControl(c.dir, "On"); err == nil {
		t.Fatal("invalid saved mode accepted")
	}
}
func TestControlPersistenceFailureRollsBack(t *testing.T) {
	c := testControl(t)
	c.dir = filepath.Join(t.TempDir(), "missing")
	w := controlRequest(c, `{"mode":"On","expected_revision":0}`)
	var result map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &result)
	if w.Code != 503 || result["rolled_back"] != true || c.state.Mode != "DetectionOnly" {
		t.Fatal(result)
	}
}
