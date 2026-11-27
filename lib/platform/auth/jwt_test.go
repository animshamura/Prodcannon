package auth

import (
	"testing"
	"time"
)

func TestIssueAndVerify(t *testing.T) {
	m := New("a-secret-key-long-enough-for-tests", "prodcannon-test", time.Minute)
	token, err := m.Issue("user-1", "tenant-1", "owner")
	if err != nil {
		t.Fatal(err)
	}
	claims, err := m.Verify(token)
	if err != nil {
		t.Fatal(err)
	}
	if claims.Subject != "user-1" || claims.TenantID != "tenant-1" || claims.Role != "owner" {
		t.Fatalf("unexpected claims: %+v", claims)
	}
	if _, err = m.Verify(token + "tampered"); err == nil {
		t.Fatal("tampered token accepted")
	}
}
