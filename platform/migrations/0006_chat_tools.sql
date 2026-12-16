-- Approved MCP tools in Chat (docs/design/mcp-tools.md, step 4).
ALTER TABLE mcp_calls DROP CONSTRAINT mcp_calls_source_check;
ALTER TABLE mcp_calls ADD CONSTRAINT mcp_calls_source_check CHECK (source IN ('agent','chat','admin_test'));
ALTER TABLE turns ADD COLUMN tools jsonb NOT NULL DEFAULT '[]';
