package events

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"log"
	"os"
	"strings"
	"time"

	"github.com/segmentio/kafka-go"
	"github.com/segmentio/kafka-go/sasl/plain"
)

type Event struct {
	ID          string          `json:"id"`
	TenantID    string          `json:"tenant_id"`
	Type        string          `json:"type"`
	AggregateID string          `json:"aggregate_id"`
	OccurredAt  time.Time       `json:"occurred_at"`
	Data        json.RawMessage `json:"data"`
}
type Publisher struct{ writer *kafka.Writer }

// NewPublisher creates the Kafka writer. TLS and authentication for managed
// Kafka are configured through environment variables, see transport.
func NewPublisher(brokers []string) *Publisher {
	w := &kafka.Writer{
		Addr:         kafka.TCP(brokers...),
		Topic:        "prodcannon.events",
		Balancer:     &kafka.Hash{},
		RequiredAcks: kafka.RequireAll, // an event counts as published only once acknowledged
		BatchSize:    1,
		BatchTimeout: 10 * time.Millisecond, // synchronous writes should not wait for a batch to fill
		MaxAttempts:  2,
		WriteTimeout: 5 * time.Second,
		ReadTimeout:  5 * time.Second,
	}
	if t := transport(); t != nil {
		w.Transport = t
	}
	return &Publisher{writer: w}
}

// envPEM reads a PEM value from the environment. Hosting dashboards often
// flatten newlines, so a literal \n sequence is converted back to a newline.
func envPEM(k string) []byte {
	return []byte(strings.ReplaceAll(os.Getenv(k), `\n`, "\n"))
}

// transport builds a TLS (and optional SASL/PLAIN) transport for managed Kafka.
// It returns nil for plain local Kafka, when none of these variables are set:
// KAFKA_TLS=true, KAFKA_CA_CERT, KAFKA_CLIENT_CERT + KAFKA_CLIENT_KEY,
// KAFKA_USERNAME + KAFKA_PASSWORD.
func transport() *kafka.Transport {
	ca := envPEM("KAFKA_CA_CERT")
	user := os.Getenv("KAFKA_USERNAME")
	if len(ca) == 0 && user == "" && os.Getenv("KAFKA_TLS") != "true" {
		return nil
	}
	cfg := &tls.Config{MinVersion: tls.VersionTLS12}
	if len(ca) > 0 {
		pool := x509.NewCertPool()
		if pool.AppendCertsFromPEM(ca) {
			cfg.RootCAs = pool
		} else {
			log.Printf("kafka: KAFKA_CA_CERT holds no valid certificate")
		}
	}
	if c, k := envPEM("KAFKA_CLIENT_CERT"), envPEM("KAFKA_CLIENT_KEY"); len(c) > 0 && len(k) > 0 {
		if kp, err := tls.X509KeyPair(c, k); err == nil {
			cfg.Certificates = []tls.Certificate{kp}
		} else {
			log.Printf("kafka: client certificate: %v", err)
		}
	}
	t := &kafka.Transport{TLS: cfg}
	if user != "" {
		t.SASL = plain.Mechanism{Username: user, Password: os.Getenv("KAFKA_PASSWORD")}
	}
	return t
}

func (p *Publisher) Close() error { return p.writer.Close() }
func (p *Publisher) Publish(ctx context.Context, e Event) error {
	b, err := json.Marshal(e)
	if err != nil {
		return err
	}
	return p.writer.WriteMessages(ctx, kafka.Message{Key: []byte(e.AggregateID), Value: b})
}

// DrainOnce publishes up to limit unpublished events and marks each as
// published only after Kafka acknowledges it. Rows are locked with
// FOR UPDATE SKIP LOCKED, so several callers (for example concurrent
// serverless instances) never work on the same event at the same time.
// It stops after maxFailures failed publishes, because a broker that is down
// would otherwise make every remaining event wait for its own timeout.
// Delivery is at-least-once; consumers should deduplicate by event ID.
func DrainOnce(ctx context.Context, db *sql.DB, p *Publisher, limit, maxFailures int) (published, failed int, err error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT id, tenant_id, event_type, aggregate_id, payload, created_at FROM outbox_events WHERE published_at IS NULL ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED`, limit)
	if err != nil {
		return 0, 0, err
	}
	var batch []Event
	for rows.Next() {
		var e Event
		var payload []byte
		if err = rows.Scan(&e.ID, &e.TenantID, &e.Type, &e.AggregateID, &payload, &e.OccurredAt); err != nil {
			rows.Close()
			return 0, 0, err
		}
		e.Data = payload
		batch = append(batch, e)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return 0, 0, err
	}
	rows.Close()
	for _, e := range batch {
		pctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		perr := p.Publish(pctx, e)
		cancel()
		if perr != nil {
			failed++
			log.Printf("outbox publish: %v", perr)
			if _, xerr := tx.ExecContext(ctx, `UPDATE outbox_events SET attempts=attempts+1,last_error=$2 WHERE id=$1`, e.ID, perr.Error()); xerr != nil {
				log.Printf("outbox mark failed: %v", xerr)
			}
			if failed >= maxFailures {
				break
			}
			continue
		}
		if _, xerr := tx.ExecContext(ctx, `UPDATE outbox_events SET published_at=now(), attempts=attempts+1 WHERE id=$1 AND published_at IS NULL`, e.ID); xerr != nil {
			log.Printf("outbox mark published: %v", xerr)
			continue
		}
		published++
	}
	return published, failed, tx.Commit()
}

// RunOutbox drains the outbox every two seconds until ctx ends. It is meant
// for long-running servers; serverless deployments drain inline instead.
func RunOutbox(ctx context.Context, db *sql.DB, p *Publisher) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if _, _, err := DrainOnce(ctx, db, p, 100, 3); err != nil {
				log.Printf("outbox: %v", err)
			}
		}
	}
}
