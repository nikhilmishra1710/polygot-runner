package api

import (
	"net/http/httptest"
	"testing"
)

func TestWebSocketOriginIsRestricted(t *testing.T) {
	t.Setenv("CORS_ORIGIN", "https://ide.example.com")

	handler := NewHandlerWithScheduler(nil, nil, nil, nil, nil)

	for _, tc := range []struct {
		name   string
		origin string
		want   bool
	}{
		{name: "configured origin", origin: "https://ide.example.com", want: true},
		{name: "different origin", origin: "https://evil.example.com", want: false},
		{name: "non-browser client", origin: "", want: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "/v1/executions/id/stream", nil)
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}

			if got := handler.upgrader.CheckOrigin(req); got != tc.want {
				t.Fatalf("CheckOrigin() = %v, want %v", got, tc.want)
			}
		})
	}
}
