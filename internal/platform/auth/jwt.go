package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

type Claims struct {
	Subject  string `json:"sub"`
	TenantID string `json:"tenant_id"`
	Role     string `json:"role"`
	Issuer   string `json:"iss"`
	Expires  int64  `json:"exp"`
	Issued   int64  `json:"iat"`
}
type Manager struct {
	secret []byte
	issuer string
	ttl    time.Duration
}

func New(secret, issuer string, ttl time.Duration) *Manager {
	return &Manager{[]byte(secret), issuer, ttl}
}
func (m *Manager) Issue(user, tenant, role string) (string, error) {
	now := time.Now()
	c := Claims{user, tenant, role, m.issuer, now.Add(m.ttl).Unix(), now.Unix()}
	h, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT"})
	p, e := json.Marshal(c)
	if e != nil {
		return "", e
	}
	body := enc(h) + "." + enc(p)
	mac := hmac.New(sha256.New, m.secret)
	mac.Write([]byte(body))
	return body + "." + enc(mac.Sum(nil)), nil
}
func (m *Manager) Verify(token string) (Claims, error) {
	var c Claims
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return c, errors.New("invalid token")
	}
	body := parts[0] + "." + parts[1]
	mac := hmac.New(sha256.New, m.secret)
	mac.Write([]byte(body))
	sig, e := base64.RawURLEncoding.DecodeString(parts[2])
	if e != nil || !hmac.Equal(sig, mac.Sum(nil)) {
		return c, errors.New("invalid signature")
	}
	raw, e := base64.RawURLEncoding.DecodeString(parts[1])
	if e != nil {
		return c, e
	}
	if e = json.Unmarshal(raw, &c); e != nil {
		return c, e
	}
	if c.Issuer != m.issuer || c.Expires < time.Now().Unix() {
		return c, errors.New("expired or invalid token")
	}
	return c, nil
}
func enc(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }
