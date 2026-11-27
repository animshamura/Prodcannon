// Package handler is the Vercel serverless entrypoint for the ProdCannon API.
// vercel.json rewrites every /api/* request to this function and passes the
// original path in the __p query parameter.
package handler

import (
	"context"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/animshamura/prodcannon/lib/config"
	"github.com/animshamura/prodcannon/lib/server"
)

var (
	mu  sync.Mutex
	app *server.App
)

// getApp builds the application once per warm instance and retries on the next
// request if the first attempt failed (for example while Neon wakes up).
func getApp() (*server.App, error) {
	mu.Lock()
	defer mu.Unlock()
	if app != nil {
		return app, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	a, err := server.New(ctx, config.Load())
	if err != nil {
		return nil, err
	}
	app = a
	return app, nil
}

// Handler serves every API route.
func Handler(w http.ResponseWriter, r *http.Request) {
		a, err := getApp()
	if err != nil {
		log.Printf("startup failed: %v", err)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"error":"service unavailable","debug":"` + strings.ReplaceAll(err.Error(), `"`, `'`) + `"}`))
		return
	}
	a.Handler().ServeHTTP(w, restorePath(r))
}

// restorePath maps the rewritten request back to the route the app expects,
// for example /api/v1/auth/login -> /v1/auth/login.
func restorePath(r *http.Request) *http.Request {
	r2 := r.Clone(r.Context())
	q := r2.URL.Query()
	if p, ok := q["__p"]; ok {
		q.Del("__p")
		r2.URL.RawQuery = q.Encode()
		r2.URL.Path = "/" + strings.TrimPrefix(p[0], "/")
	} else {
		path := strings.TrimPrefix(r2.URL.Path, "/api")
		if !strings.HasPrefix(path, "/") {
			path = "/" + path
		}
		r2.URL.Path = path
	}
	r2.URL.RawPath = ""
	return r2
}
