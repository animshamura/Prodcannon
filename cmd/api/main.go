// Command api runs ProdCannon as a long-lived HTTP server (Docker, VMs,
// Render, Fly.io). On Vercel the same application is served by api/index.go.
package main

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/animshamura/prodcannon/internal/config"
	"github.com/animshamura/prodcannon/internal/server"
)

func main() {
	cfg := config.Load()
	ctx := context.Background()
	app, err := server.New(ctx, cfg)
	if err != nil {
		log.Fatal(err)
	}
	defer app.Close()
	go app.RunOutbox(ctx)
	srv := &http.Server{Addr: cfg.HTTPAddr, Handler: app.Handler(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second}
	log.Printf("ProdCannon API listening on %s", cfg.HTTPAddr)
	log.Fatal(srv.ListenAndServe())
}
