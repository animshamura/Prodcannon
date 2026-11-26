package password

import "testing"

func TestHashAndVerify(t *testing.T) {
	encoded, err := Hash("a-very-long-test-password")
	if err != nil {
		t.Fatal(err)
	}
	if !Verify(encoded, "a-very-long-test-password") {
		t.Fatal("expected password to verify")
	}
	if Verify(encoded, "wrong-password") {
		t.Fatal("wrong password verified")
	}
}
