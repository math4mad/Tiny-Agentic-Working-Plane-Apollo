package daemon

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// GraphQLError is a GraphQL-level error returned by the server.
type GraphQLError struct {
	Message    string
	Extensions map[string]any
}

func (e *GraphQLError) Error() string { return e.Message }

// GraphQLClient is a minimal GraphQL-over-HTTP client.
type GraphQLClient struct {
	endpoint    string
	token       string
	workspaceID string
	http        *http.Client
}

// NewGraphQLClient creates a client for <serverUrl>/graphql.
func NewGraphQLClient(serverURL, token, workspaceID string) *GraphQLClient {
	return &GraphQLClient{
		endpoint:    NormalizeServerURL(serverURL) + "/graphql",
		token:       token,
		workspaceID: strings.TrimSpace(workspaceID),
		http:        &http.Client{Timeout: 30 * time.Second},
	}
}

type graphqlEnvelope struct {
	Data   json.RawMessage `json:"data"`
	Errors []struct {
		Message    string         `json:"message"`
		Extensions map[string]any `json:"extensions"`
	} `json:"errors"`
}

// Request executes a GraphQL operation and decodes `data` into out.
func (c *GraphQLClient) Request(ctx context.Context, query string, variables map[string]any, out any) error {
	if variables == nil {
		variables = map[string]any{}
	}
	body, err := json.Marshal(map[string]any{"query": query, "variables": variables})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("authorization", "Bearer "+c.token)
	if c.workspaceID != "" {
		req.Header.Set("x-working-plane-workspace", c.workspaceID)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return &GraphQLError{Message: fmt.Sprintf("无法连接服务端 %s：%v", c.endpoint, err)}
	}
	defer resp.Body.Close()
	text, err := io.ReadAll(io.LimitReader(resp.Body, 16*1024*1024))
	if err != nil {
		return &GraphQLError{Message: fmt.Sprintf("读取服务端响应失败：%v", err)}
	}
	var envelope graphqlEnvelope
	if err := json.Unmarshal(text, &envelope); err != nil {
		preview := string(text)
		if len(preview) > 200 {
			preview = preview[:200]
		}
		return &GraphQLError{Message: fmt.Sprintf("服务端返回非 JSON（HTTP %d）：%s", resp.StatusCode, preview)}
	}
	if len(envelope.Errors) > 0 {
		first := envelope.Errors[0]
		msg := first.Message
		if msg == "" {
			msg = "GraphQL 请求失败"
		}
		return &GraphQLError{Message: msg, Extensions: first.Extensions}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return &GraphQLError{Message: fmt.Sprintf("GraphQL HTTP %d", resp.StatusCode)}
	}
	if len(envelope.Data) == 0 {
		return &GraphQLError{Message: "GraphQL 响应缺少 data"}
	}
	if out != nil {
		if err := json.Unmarshal(envelope.Data, out); err != nil {
			return &GraphQLError{Message: fmt.Sprintf("解析 GraphQL data 失败：%v", err)}
		}
	}
	return nil
}
