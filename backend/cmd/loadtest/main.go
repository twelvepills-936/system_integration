package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
)

func main() {
	baseURL := flag.String("url", "http://localhost:8080", "Backend base URL")
	users := flag.Int("users", 20, "Concurrent users")
	durationSec := flag.Int("duration", 10, "Test duration in seconds")
	seedCount := flag.Int("seed", 5000, "Records to seed before load")
	flag.Parse()

	client := &http.Client{Timeout: 10 * time.Second}

	opToken := login(client, *baseURL, "operator1", "demo123")
	init1Token := login(client, *baseURL, "initiator1", "demo123")
	init2Token := login(client, *baseURL, "initiator2", "demo123")
	mgrToken := login(client, *baseURL, "manager1", "demo123")

	// Seed 5000 records
	seedBody, _ := json.Marshal(map[string]int{"count": *seedCount})
	req, _ := http.NewRequest(http.MethodPost, *baseURL+"/api/v1/demo/seed", bytes.NewReader(seedBody))
	req.Header.Set("Authorization", "Bearer "+opToken)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		panic(err)
	}
	resp.Body.Close()
	fmt.Printf("Seeded %d records (HTTP %d)\n", *seedCount, resp.StatusCode)

	var totalReqs int64
	var errReqs int64
	var mu sync.Mutex
	latencies := make([]float64, 0, 4096)

	stopAt := time.Now().Add(time.Duration(*durationSec) * time.Second)
	var wg sync.WaitGroup

	for i := 0; i < *users; i++ {
		wg.Add(1)
		go func(workerID int) {
			defer wg.Done()
			c := &http.Client{Timeout: 10 * time.Second}
			for time.Now().Before(stopAt) {
				start := time.Now()
				var r *http.Request
				switch workerID % 4 {
				case 0, 1:
					// Initiators listing and creating tasks
					if workerID%2 == 0 && time.Now().UnixNano()%5 == 0 {
						body, _ := json.Marshal(map[string]any{
							"title":   fmt.Sprintf("Load test task w%d", workerID),
							"payload": map[string]any{"worker": workerID},
						})
						r, _ = http.NewRequest(http.MethodPost, *baseURL+"/api/v1/tasks", bytes.NewReader(body))
						r.Header.Set("Idempotency-Key", uuid.NewString())
						r.Header.Set("Content-Type", "application/json")
						r.Header.Set("Authorization", "Bearer "+init1Token)
					} else {
						tok := init1Token
						if workerID%2 == 1 {
							tok = init2Token
						}
						r, _ = http.NewRequest(http.MethodGet, *baseURL+"/api/v1/tasks?limit=50&offset=0", nil)
						r.Header.Set("Authorization", "Bearer "+tok)
					}
				case 2:
					// Operator checking queue
					r, _ = http.NewRequest(http.MethodGet, *baseURL+"/api/v1/operator/queue", nil)
					r.Header.Set("Authorization", "Bearer "+opToken)
				case 3:
					// Manager reading completion report
					r, _ = http.NewRequest(http.MethodGet, *baseURL+"/api/v1/reports/completed?limit=50", nil)
					r.Header.Set("Authorization", "Bearer "+mgrToken)
				}

				res, err := c.Do(r)
				ms := float64(time.Since(start).Microseconds()) / 1000.0
				atomic.AddInt64(&totalReqs, 1)
				if err != nil || res.StatusCode >= 400 {
					atomic.AddInt64(&errReqs, 1)
				}
				if res != nil {
					res.Body.Close()
				}
				mu.Lock()
				latencies = append(latencies, ms)
				mu.Unlock()
			}
		}(i)
	}

	wg.Wait()
	sort.Float64s(latencies)
	p50 := percentile(latencies, 0.50)
	p95 := percentile(latencies, 0.95)
	p99 := percentile(latencies, 0.99)
	rps := float64(totalReqs) / float64(*durationSec)

	fmt.Printf("Load test complete: users=%d duration=%ds total_reqs=%d errors=%d rps=%.1f p50=%.2fms p95=%.2fms p99=%.2fms\n",
		*users, *durationSec, totalReqs, errReqs, rps, p50, p95, p99)
}

func login(c *http.Client, baseURL, username, password string) string {
	body, _ := json.Marshal(map[string]string{"username": username, "password": password})
	resp, err := c.Post(baseURL+"/api/v1/auth/login", "application/json", bytes.NewReader(body))
	if err != nil {
		panic(err)
	}
	defer resp.Body.Close()
	var out struct {
		Token string `json:"token"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return out.Token
}

func percentile(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	idx := int(float64(len(sorted)-1) * p)
	return sorted[idx]
}
