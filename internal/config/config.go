package config

import (
	"os"
	"strings"
	"time"
)

type Config struct {
	Env, HTTPAddr, DatabaseURL, RedisAddr, RedisPassword, JWTSecret, JWTIssuer string
	KafkaBrokers                                                               []string
	AccessTokenTTL                                                             time.Duration
}

func Load() Config {
	ttl, err := time.ParseDuration(env("ACCESS_TOKEN_TTL", "15m"))
	if err != nil {
		ttl = 15 * time.Minute
	}
	return Config{Env: env("APP_ENV", "development"), HTTPAddr: env("HTTP_ADDR", ":8080"), DatabaseURL: env("DATABASE_URL", "postgres://prodcannon:prodcannon@localhost:5432/prodcannon?sslmode=disable"), RedisAddr: env("REDIS_ADDR", "localhost:6379"), RedisPassword: env("REDIS_PASSWORD", ""), JWTSecret: env("JWT_SECRET", "local-only-change-me-please-32chars"), JWTIssuer: env("JWT_ISSUER", "prodcannon"), KafkaBrokers: strings.Split(env("KAFKA_BROKERS", "localhost:9092"), ","), AccessTokenTTL: ttl}
}
func env(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}
