package config

import (
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Env, HTTPAddr, DatabaseURL, RedisAddr, RedisPassword, JWTSecret, JWTIssuer string
	KafkaBrokers                                                               []string
	AccessTokenTTL                                                             time.Duration

	// DBMaxConns caps the connection pool. Keep it small (3-5) on serverless,
	// where every function instance holds its own pool.
	DBMaxConns int
	// InlineOutbox publishes outbox events right after write requests instead
	// of relying on a background loop. Enable it on serverless platforms.
	InlineOutbox bool
	// CronSecret guards GET /internal/outbox. Empty disables the endpoint.
	CronSecret string
}

func Load() Config {
	ttl, err := time.ParseDuration(env("ACCESS_TOKEN_TTL", "15m"))
	if err != nil {
		ttl = 15 * time.Minute
	}
	maxConns, err := strconv.Atoi(env("DB_MAX_CONNS", "30"))
	if err != nil || maxConns < 1 {
		maxConns = 30
	}
	return Config{
		Env:            env("APP_ENV", "development"),
		HTTPAddr:       env("HTTP_ADDR", ":8080"),
		DatabaseURL:    env("DATABASE_URL", "postgres://prodcannon:prodcannon@localhost:5432/prodcannon?sslmode=disable"),
		RedisAddr:      env("REDIS_ADDR", "localhost:6379"),
		RedisPassword:  env("REDIS_PASSWORD", ""),
		JWTSecret:      env("JWT_SECRET", "local-only-change-me-please-32chars"),
		JWTIssuer:      env("JWT_ISSUER", "prodcannon"),
		KafkaBrokers:   strings.Split(env("KAFKA_BROKERS", "localhost:9092"), ","),
		AccessTokenTTL: ttl,
		DBMaxConns:     maxConns,
		InlineOutbox:   env("OUTBOX_INLINE", "") == "true",
		CronSecret:     env("CRON_SECRET", ""),
	}
}

func env(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}
