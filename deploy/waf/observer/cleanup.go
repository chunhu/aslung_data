package main

// Journal maintenance stays in the writer process. The app retains read-only mounts.
import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const cleanupBackupLimit = 128 * 1024 * 1024

var cleanupID = regexp.MustCompile(`^[a-f0-9]{32}$`)

type cleanupPlan struct {
	Token, Owner, From, To, Scope string
	Expires                       time.Time
	Records                       map[string][32]byte
}
type cleanupInput struct {
	Action string `json:"action"`
	Scope  string `json:"scope"`
	Owner  string `json:"owner"`
	From   string `json:"from"`
	To     string `json:"to"`
	Token  string `json:"token"`
}
type cleanupBackup struct {
	Version  int               `json:"version"`
	Scope    string            `json:"scope,omitempty"`
	LineKeys []string          `json:"line_keys,omitempty"`
	ID       string            `json:"id"`
	Created  string            `json:"created_at"`
	Owner    string            `json:"owner"`
	From     string            `json:"from"`
	To       string            `json:"to"`
	Count    int               `json:"count"`
	Records  []string          `json:"record_ids"`
	Files    map[string][]byte `json:"files_base64"`
}
type cleanupFile struct {
	name string
	data []byte
}

func cleanupRange(from, to string) (time.Time, time.Time, error) {
	zone := time.FixedZone("Taipei", 8*3600)
	a, e := time.ParseInLocation("2006-01-02", from, zone)
	if e != nil {
		return a, a, e
	}
	b, e := time.ParseInLocation("2006-01-02", to, zone)
	if e != nil || b.Before(a) || b.After(time.Now().In(zone)) {
		return a, b, fmt.Errorf("invalid dates")
	}
	// End date is inclusive; an explicit current date is allowed.
	return a, b.AddDate(0, 0, 1), nil
}
func cleanupEvent(line []byte) (event, bool) {
	var e event
	d := json.NewDecoder(bytes.NewReader(line))
	d.DisallowUnknownFields()
	if d.Decode(&e) != nil || d.Decode(new(any)) != io.EOF {
		return e, false
	}
	return e, true
}
func legacyHealth(e event) bool {
	return e.Type == "waf.audit" && e.TrafficSchema == 0 && e.Traffic == "" && e.Method == "GET" && e.Route == "/api/health" && e.Status == 200 && e.SourceIP == "" &&
		(e.ProxyIP == "127.0.0.1" || e.ProxyIP == "::1" || e.ProxyIP == "" && (e.IP == "127.0.0.1" || e.IP == "::1")) &&
		(e.IP == "" || e.IP == e.ProxyIP || e.ProxyIP == "") && len(e.Rules) == 1 && e.Rules[0] == "920350" && safeID.MatchString(e.ID) &&
		(e.Engine == "On" || e.Engine == "Enabled" || e.Engine == "DetectionOnly") && e.EntryID != ""
}
func (j *journal) cleanupFiles(allowPartial ...bool) ([]cleanupFile, error) {
	entries, err := os.ReadDir(j.dir)
	if err != nil {
		return nil, err
	}
	files := []cleanupFile{}
	for _, entry := range entries {
		if !journalName.MatchString(entry.Name()) {
			continue
		}
		p := filepath.Join(j.dir, entry.Name())
		st, err := os.Lstat(p)
		if err != nil || !st.Mode().IsRegular() || st.Size() > journalLimit {
			return nil, fmt.Errorf("invalid journal")
		}
		data, err := os.ReadFile(p)
		if err != nil {
			return nil, err
		}
		if len(data) > 0 && data[len(data)-1] != '\n' && !(len(allowPartial) > 0 && allowPartial[0]) {
			return nil, fmt.Errorf("incomplete journal")
		}
		files = append(files, cleanupFile{entry.Name(), data})
	}
	if len(files) > journalFiles {
		return nil, fmt.Errorf("too many segments")
	}
	return files, nil
}
func cleanupCandidates(files []cleanupFile, from, to time.Time) map[string][32]byte {
	blocked := map[string]bool{}
	counts := map[string]int{}
	requests := map[string]int{}
	// Correlated non-protocol events veto removal, even if outside the selected dates.
	for _, f := range files {
		for _, line := range bytes.Split(f.data, []byte{'\n'}) {
			e, ok := cleanupEvent(line)
			if !ok {
				var loose event
				if json.Unmarshal(line, &loose) == nil && loose.ID != "" {
					blocked[loose.ID] = true
				}
				continue
			}
			counts[e.EntryID]++
			requests[e.ID]++
			if e.ID != "" && !legacyHealth(e) {
				blocked[e.ID] = true
			}
		}
	}
	result := map[string][32]byte{}
	for _, f := range files {
		for _, line := range bytes.Split(f.data, []byte{'\n'}) {
			e, ok := cleanupEvent(line)
			at, err := time.Parse(time.RFC3339Nano, e.At)
			if ok && err == nil && legacyHealth(e) && counts[e.EntryID] == 1 && requests[e.ID] == 1 && !blocked[e.ID] && !at.Before(from) && at.Before(to) {
				result[e.EntryID] = sha256.Sum256(line)
			}
		}
	}
	return result
}

// All-record cleanup uses file/line positions and hashes, including malformed legacy lines.
// Positions remain stable while new writes append; rotated segments are skipped.
func allCleanupCandidates(files []cleanupFile) map[string][32]byte {
	result := map[string][32]byte{}
	for _, f := range files {
		for n, line := range bytes.Split(f.data, []byte{'\n'}) {
			if len(line) > 0 {
				result[fmt.Sprintf("%s:%d", f.name, n)] = sha256.Sum256(line)
			}
		}
	}
	return result
}
func atomicCleanupFile(dir, name string, data []byte, mode os.FileMode) error {
	f, err := os.CreateTemp(dir, ".cleanup-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err = f.Chmod(mode); err == nil {
		_, err = f.Write(data)
	}
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(f.Name(), filepath.Join(dir, name)); err != nil {
		return err
	}
	d, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}
func (j *journal) cleanupBackups() ([]map[string]any, int64, error) {
	entries, err := os.ReadDir(j.dir)
	if err != nil {
		return nil, 0, err
	}
	rows := []map[string]any{}
	var total int64
	for _, e := range entries {
		if !strings.HasPrefix(e.Name(), "cleanup-backup-") || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		id := strings.TrimSuffix(strings.TrimPrefix(e.Name(), "cleanup-backup-"), ".json")
		if !cleanupID.MatchString(id) {
			continue
		}
		st, err := os.Lstat(filepath.Join(j.dir, e.Name()))
		if err != nil || !st.Mode().IsRegular() {
			return nil, 0, fmt.Errorf("invalid backup")
		}
		total += st.Size()
		rows = append(rows, map[string]any{"id": id, "bytes": st.Size(), "created_at": st.ModTime().UTC().Format(time.RFC3339)})
	}
	sort.Slice(rows, func(a, b int) bool { return rows[a]["created_at"].(string) > rows[b]["created_at"].(string) })
	if len(rows) > 20 {
		rows = rows[:20]
	}
	return rows, total, nil
}
func (c *control) serveCleanup(w http.ResponseWriter, r *http.Request) {
	reply := func(status int, v any) { w.WriteHeader(status); _ = json.NewEncoder(w).Encode(v) }
	if c.journal == nil {
		reply(503, map[string]string{"error": "journal unavailable"})
		return
	}
	if !c.operation.TryLock() {
		reply(409, map[string]string{"error": "maintenance busy"})
		return
	}
	defer c.operation.Unlock()
	j := c.journal
	j.mu.Lock()
	defer j.mu.Unlock()
	if r.Method == "GET" {
		rows, total, err := j.cleanupBackups()
		if err != nil {
			reply(503, map[string]string{"error": "backups unavailable"})
			return
		}
		reply(200, map[string]any{"backups": rows, "backup_bytes": total, "backup_limit": cleanupBackupLimit})
		return
	}
	if r.Method != "POST" {
		reply(405, map[string]string{"error": "method not allowed"})
		return
	}
	var in cleanupInput
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	d.DisallowUnknownFields()
	if d.Decode(&in) != nil || d.Decode(new(any)) != io.EOF || in.Owner == "" || len(in.Owner) > 254 || (in.Action != "preview" && in.Action != "execute") {
		reply(400, map[string]string{"error": "invalid cleanup request"})
		return
	}
	scope := in.Scope
	if scope == "" {
		scope = "health"
	}
	if scope != "health" && scope != "all" {
		reply(400, map[string]string{"error": "invalid scope"})
		return
	}
	if in.Action == "execute" && c.cleanup != nil {
		scope = c.cleanup.Scope
	}
	files, err := j.cleanupFiles(scope == "all")
	if err != nil || j.failed {
		reply(503, map[string]string{"error": "journal unreadable"})
		return
	}
	if in.Action == "preview" {
		from, to, err := cleanupRange(in.From, in.To)
		if scope == "health" && err != nil {
			reply(400, map[string]string{"error": "invalid date range"})
			return
		}
		random := make([]byte, 16)
		if _, err = rand.Read(random); err != nil {
			reply(503, map[string]string{"error": "preview failed"})
			return
		}
		records := allCleanupCandidates(files)
		if scope == "health" {
			records = cleanupCandidates(files, from, to)
		} else {
			in.From = ""
			in.To = ""
		}
		plan := &cleanupPlan{Scope: scope, Token: hex.EncodeToString(random), Owner: in.Owner, From: in.From, To: in.To, Expires: time.Now().Add(15 * time.Minute), Records: records}
		c.cleanup = plan
		reply(200, map[string]any{"scope": scope, "token": plan.Token, "count": len(plan.Records), "from": in.From, "to": in.To, "expires_at": plan.Expires.UTC().Format(time.RFC3339)})
		return
	}
	plan := c.cleanup
	if plan == nil || in.Owner != plan.Owner || in.Token != plan.Token || time.Now().After(plan.Expires) {
		reply(409, map[string]string{"error": "preview expired or replaced"})
		return
	}
	from, to, _ := cleanupRange(plan.From, plan.To)
	current := allCleanupCandidates(files)
	if plan.Scope == "health" {
		current = cleanupCandidates(files, from, to)
	}
	selected := map[string][32]byte{}
	for id, hash := range plan.Records {
		if h, ok := current[id]; ok && h == hash {
			selected[id] = hash
		}
	}
	if len(selected) == 0 {
		c.cleanup = nil
		reply(409, map[string]string{"error": "no remaining candidates; preview again"})
		return
	}
	_, total, err := j.cleanupBackups()
	if err != nil {
		reply(503, map[string]string{"error": "backup unavailable"})
		return
	}
	random := make([]byte, 16)
	if _, err = rand.Read(random); err != nil {
		reply(503, map[string]string{"error": "backup failed"})
		return
	}
	id := hex.EncodeToString(random)
	backup := cleanupBackup{Scope: plan.Scope, Version: 1, ID: id, Created: time.Now().UTC().Format(time.RFC3339), Owner: in.Owner, From: plan.From, To: plan.To, Count: len(selected), Files: map[string][]byte{}}
	for record := range selected {
		if plan.Scope == "all" {
			backup.LineKeys = append(backup.LineKeys, record)
		} else {
			backup.Records = append(backup.Records, record)
		}
	}
	sort.Strings(backup.Records)
	sort.Strings(backup.LineKeys)
	for _, f := range files {
		backup.Files[f.name] = f.data
	}
	data, err := json.Marshal(backup)
	if err != nil || len(data) > 20*1024*1024 || int64(len(data))+total > cleanupBackupLimit {
		reply(507, map[string]string{"error": "backup storage limit; export and ask server administrator to archive old backups"})
		return
	}
	if err = atomicCleanupFile(j.dir, "cleanup-backup-"+id+".json", data, 0644); err != nil {
		reply(503, map[string]string{"error": "backup failed; nothing removed"})
		return
	}
	// Consume once backup is durable. New events are excluded; failed/rotated records require a new preview.
	c.cleanup = nil
	removed := 0
	partial := false
	for _, f := range files {
		var next bytes.Buffer
		n := 0
		for index, line := range bytes.SplitAfter(f.data, []byte{'\n'}) {
			raw := bytes.TrimSuffix(line, []byte{'\n'})
			e, ok := cleanupEvent(raw)
			key := e.EntryID
			if plan.Scope == "all" {
				key = fmt.Sprintf("%s:%d", f.name, index)
				ok = true
			}
			h, found := selected[key]
			if ok && found && h == sha256.Sum256(raw) {
				n++
				continue
			}
			next.Write(line)
		}
		if n == 0 {
			continue
		}
		active := j.file != nil && filepath.Base(j.file.Name()) == f.name
		if active {
			if err = j.file.Close(); err != nil {
				j.failed = true
				partial = true
				break
			}
			j.file = nil
		}
		err = atomicCleanupFile(j.dir, f.name, next.Bytes(), 0644)
		if err == nil {
			removed += n
		}
		if active {
			var openErr error
			j.file, openErr = os.OpenFile(filepath.Join(j.dir, f.name), os.O_WRONLY|os.O_APPEND, 0644)
			if openErr != nil {
				j.failed = true
				err = openErr
			} else if st, statErr := j.file.Stat(); statErr == nil {
				j.size = st.Size()
			} else {
				j.failed = true
				err = statErr
			}
		}
		if err != nil {
			partial = true
			break
		}
	}
	if err = j.prune(0); err != nil {
		j.failed = true
		partial = true
	}
	reply(200, map[string]any{"scope": plan.Scope, "ok": !partial, "partial": partial, "removed": removed, "skipped": len(plan.Records) - removed, "backup_id": id, "backup_bytes": len(data)})
}
