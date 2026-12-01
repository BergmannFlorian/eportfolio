-- MCP server of the site (/mcp), protected by OAuth 2.1: Claude (Claude Code, claude.ai
-- connectors) registers itself, the owner signs in and authorizes it. Clients only propose
-- project sheets; the owner accepts or rejects them on the site.
-- Run once on an existing database (db/schema.sql already contains these tables).

-- Clients registered by Dynamic Client Registration (RFC 7591), public clients with PKCE.
CREATE TABLE IF NOT EXISTS oauth_client (
	id            CHAR(32)     NOT NULL,              -- client_id, random
	name          VARCHAR(100) NOT NULL,              -- client_name: 'Claude Code (portfolio)'
	redirect_uris TEXT         NOT NULL,              -- JSON array, Claude callbacks only
	created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
	last_used_at  DATETIME     NULL,
	PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Authorization codes (10 minutes, single use). Only the SHA-256 of the code is stored.
CREATE TABLE IF NOT EXISTS oauth_code (
	code_hash      CHAR(64)     NOT NULL,
	client_id      CHAR(32)     NOT NULL,
	user_id        INT UNSIGNED NOT NULL,
	redirect_uri   VARCHAR(500) NOT NULL,
	code_challenge VARCHAR(128) NOT NULL,             -- PKCE S256
	expires_at     DATETIME     NOT NULL,
	PRIMARY KEY (code_hash),
	CONSTRAINT fk_oauth_code_client FOREIGN KEY (client_id) REFERENCES oauth_client (id) ON DELETE CASCADE,
	CONSTRAINT fk_oauth_code_user   FOREIGN KEY (user_id) REFERENCES admin_user (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Access tokens (1 hour) and refresh tokens (30 days, rotated). Only their SHA-256 is stored.
CREATE TABLE IF NOT EXISTS oauth_token (
	token_hash CHAR(64)     NOT NULL,
	kind       ENUM('access', 'refresh') NOT NULL,
	client_id  CHAR(32)     NOT NULL,
	user_id    INT UNSIGNED NOT NULL,
	expires_at DATETIME     NOT NULL,
	created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (token_hash),
	KEY idx_oauth_token_client (client_id),
	CONSTRAINT fk_oauth_token_client FOREIGN KEY (client_id) REFERENCES oauth_client (id) ON DELETE CASCADE,
	CONSTRAINT fk_oauth_token_user   FOREIGN KEY (user_id) REFERENCES admin_user (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A project sheet waiting for the owner: a new project (project_id NULL) or an update.
CREATE TABLE IF NOT EXISTS project_proposal (
	id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
	project_id  INT UNSIGNED NULL,
	sheet       TEXT         NOT NULL,              -- JSON, validated (src/lib/server/mcp/proposals.ts)
	summary     TEXT         NULL,                  -- what changed and why, from the proposing chat
	source      VARCHAR(100) NULL,                  -- name of the OAuth client that proposed it
	status      ENUM('pending', 'accepted', 'rejected') NOT NULL DEFAULT 'pending',
	created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
	decided_at  DATETIME     NULL,
	PRIMARY KEY (id),
	KEY idx_project_proposal_status (status, created_at),
	CONSTRAINT fk_project_proposal_project FOREIGN KEY (project_id) REFERENCES project (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
