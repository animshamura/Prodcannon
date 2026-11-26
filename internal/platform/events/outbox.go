package events

import (
	"context"
	"database/sql"
	"encoding/json"
	"github.com/segmentio/kafka-go"
	"log"
	"time"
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

func NewPublisher(brokers []string) *Publisher {
	return &Publisher{writer: &kafka.Writer{Addr: kafka.TCP(brokers...), Topic: "prodcannon.events", Balancer: &kafka.Hash{}, Async: false}}
}
func (p *Publisher) Close() error { return p.writer.Close() }
func (p *Publisher) Publish(ctx context.Context, e Event) error {
	b, err := json.Marshal(e)
	if err != nil {
		return err
	}
	return p.writer.WriteMessages(ctx, kafka.Message{Key: []byte(e.AggregateID), Value: b})
}

// RunOutbox retries unpublished events. Rows are marked only after Kafka acknowledges publication.
func RunOutbox(ctx context.Context, db *sql.DB, p *Publisher) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			rows, err := db.QueryContext(ctx, `SELECT id, tenant_id, event_type, aggregate_id, payload, created_at FROM outbox_events WHERE published_at IS NULL ORDER BY created_at LIMIT 100`)
			if err != nil {
				log.Printf("outbox query: %v", err)
				continue
			}
			for rows.Next() {
				var e Event
				var payload []byte
				if err = rows.Scan(&e.ID, &e.TenantID, &e.Type, &e.AggregateID, &payload, &e.OccurredAt); err != nil {
					continue
				}
				e.Data = payload
				if err = p.Publish(ctx, e); err == nil {
					_, err = db.ExecContext(ctx, `UPDATE outbox_events SET published_at=now(), attempts=attempts+1 WHERE id=$1 AND published_at IS NULL`, e.ID)
				} else {
					_, _ = db.ExecContext(ctx, `UPDATE outbox_events SET attempts=attempts+1,last_error=$2 WHERE id=$1`, e.ID, err.Error())
					log.Printf("outbox publish: %v", err)
				}
			}
			rows.Close()
		}
	}
}
