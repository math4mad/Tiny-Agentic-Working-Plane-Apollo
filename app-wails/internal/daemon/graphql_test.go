package daemon

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGraphQLClientRequest(t *testing.T) {
	var gotAuth, gotWorkspace, gotQuery string
	var gotVars map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/graphql" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		gotAuth = r.Header.Get("authorization")
		gotWorkspace = r.Header.Get("x-working-plane-workspace")
		var body struct {
			Query     string         `json:"query"`
			Variables map[string]any `json:"variables"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		gotQuery = body.Query
		gotVars = body.Variables
		w.Header().Set("content-type", "application/json")
		_, _ = w.Write([]byte(`{"data":{"hello":"world"}}`))
	}))
	defer server.Close()

	client := NewGraphQLClient(server.URL+"/", "wp_daemon_tok", "ws-1")
	var out struct {
		Hello string `json:"hello"`
	}
	if err := client.Request(context.Background(), "query($x:String){hello}", map[string]any{"x": "y"}, &out); err != nil {
		t.Fatalf("Request: %v", err)
	}
	if out.Hello != "world" {
		t.Fatalf("unexpected data: %+v", out)
	}
	if gotAuth != "Bearer wp_daemon_tok" || gotWorkspace != "ws-1" {
		t.Fatalf("unexpected headers auth=%q workspace=%q", gotAuth, gotWorkspace)
	}
	if gotQuery == "" || gotVars["x"] != "y" {
		t.Fatalf("unexpected request query=%q vars=%v", gotQuery, gotVars)
	}
}

func TestGraphQLClientErrors(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Query().Get("mode") {
		default:
			w.Header().Set("content-type", "application/json")
			_, _ = w.Write([]byte(`{"errors":[{"message":"Runtime 不存在","extensions":{"code":"NOT_FOUND"}}]}`))
		}
	}))
	defer server.Close()
	client := NewGraphQLClient(server.URL, "tok", "")
	var out map[string]any
	err := client.Request(context.Background(), "query", nil, &out)
	var gqlErr *GraphQLError
	if !errors.As(err, &gqlErr) {
		t.Fatalf("expected GraphQLError, got %v", err)
	}
	if gqlErr.Message != "Runtime 不存在" || gqlErr.Extensions["code"] != "NOT_FOUND" {
		t.Fatalf("unexpected error %+v", gqlErr)
	}

	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte(`<html>bad gateway</html>`))
	}))
	defer bad.Close()
	client = NewGraphQLClient(bad.URL, "tok", "")
	err = client.Request(context.Background(), "query", nil, &out)
	if err == nil || !errors.As(err, &gqlErr) {
		t.Fatalf("expected non-JSON error, got %v", err)
	}

	empty := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"data":{}}`))
	}))
	defer empty.Close()
	client = NewGraphQLClient(empty.URL, "tok", "")
	if err := client.Request(context.Background(), "query", nil, &out); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}
