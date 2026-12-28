-- Database Schema for Hosted PostgreSQL (e.g. Neon.tech, Supabase, Render PostgreSQL Free Tier)
-- Run this script in your hosted database query console if configuring DATABASE_URL
-- (The application also runs idempotent migrations automatically on startup.)

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(64) PRIMARY KEY,
    username VARCHAR(32) UNIQUE NOT NULL,
    display_name VARCHAR(64) NOT NULL,
    password_hash VARCHAR(128) NOT NULL,
    avatar_url TEXT,
    bio TEXT DEFAULT '',
    last_seen_at TIMESTAMP WITH TIME ZONE,
    token_version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS app_call_records (
    id VARCHAR(64) PRIMARY KEY,
    caller VARCHAR(32) NOT NULL,
    callee VARCHAR(32) NOT NULL,
    call_type VARCHAR(16) NOT NULL DEFAULT 'audio',
    status VARCHAR(24) NOT NULL,
    end_reason VARCHAR(64),
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    ended_at TIMESTAMP WITH TIME ZONE,
    duration_seconds INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE app_call_records ADD COLUMN IF NOT EXISTS call_type VARCHAR(16) NOT NULL DEFAULT 'audio';
ALTER TABLE app_call_records ADD COLUMN IF NOT EXISTS end_reason VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_call_caller ON app_call_records(caller);
CREATE INDEX IF NOT EXISTS idx_call_callee ON app_call_records(callee);

CREATE TABLE IF NOT EXISTS contacts (
    owner_username VARCHAR(32) NOT NULL,
    contact_username VARCHAR(32) NOT NULL,
    nickname VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (owner_username, contact_username)
);

CREATE TABLE IF NOT EXISTS user_blocks (
    blocker_username VARCHAR(32) NOT NULL,
    blocked_username VARCHAR(32) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (blocker_username, blocked_username)
);

CREATE TABLE IF NOT EXISTS conversations (
    id VARCHAR(64) PRIMARY KEY,
    user_a VARCHAR(32) NOT NULL,
    user_b VARCHAR(32) NOT NULL,
    last_message_at TIMESTAMP WITH TIME ZONE,
    last_message_preview TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_a, user_b)
);

CREATE INDEX IF NOT EXISTS idx_conv_user_a ON conversations(user_a);
CREATE INDEX IF NOT EXISTS idx_conv_user_b ON conversations(user_b);

CREATE TABLE IF NOT EXISTS messages (
    id VARCHAR(64) PRIMARY KEY,
    conversation_id VARCHAR(64) NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    sender_username VARCHAR(32) NOT NULL,
    recipient_username VARCHAR(32) NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    message_type VARCHAR(16) NOT NULL DEFAULT 'text',
    attachment_name VARCHAR(128),
    attachment_mime VARCHAR(64),
    attachment_size INTEGER,
    attachment_data TEXT,
    status VARCHAR(16) NOT NULL DEFAULT 'sent',
    delivered_at TIMESTAMP WITH TIME ZONE,
    read_at TIMESTAMP WITH TIME ZONE,
    client_msg_id VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_recipient_status ON messages(recipient_username, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client_id
    ON messages(sender_username, client_msg_id)
    WHERE client_msg_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sam_tokens (
    id VARCHAR(64) PRIMARY KEY,
    owner_username VARCHAR(32) NOT NULL,
    name VARCHAR(64) NOT NULL,
    token_hash VARCHAR(64) UNIQUE NOT NULL,
    scopes_json TEXT NOT NULL,
    revoked_at TIMESTAMP WITH TIME ZONE,
    last_used_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sam_tokens_owner ON sam_tokens(owner_username);

CREATE TABLE IF NOT EXISTS sam_approvals (
    id VARCHAR(64) PRIMARY KEY,
    owner_username VARCHAR(32) NOT NULL,
    token_id VARCHAR(64),
    action VARCHAR(32) NOT NULL,
    target_username VARCHAR(32) NOT NULL,
    payload_json TEXT NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    resolved_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sam_approvals_owner ON sam_approvals(owner_username, created_at DESC);

CREATE TABLE IF NOT EXISTS sam_audit_logs (
    id VARCHAR(64) PRIMARY KEY,
    owner_username VARCHAR(32) NOT NULL,
    token_id VARCHAR(64),
    action VARCHAR(64) NOT NULL,
    target VARCHAR(64),
    status VARCHAR(24) NOT NULL,
    detail_json TEXT,
    ip VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sam_audit_owner ON sam_audit_logs(owner_username, created_at DESC);

CREATE TABLE IF NOT EXISTS telephony_calls (
    id VARCHAR(64) PRIMARY KEY,
    call_id VARCHAR(64) NOT NULL,
    target_number VARCHAR(32) NOT NULL,
    country_code VARCHAR(8) NOT NULL,
    provider_name VARCHAR(64) NOT NULL,
    is_simulated BOOLEAN DEFAULT TRUE,
    state VARCHAR(24) NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    ended_at TIMESTAMP WITH TIME ZONE,
    duration_seconds INTEGER DEFAULT 0,
    end_reason TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS telephony_favorites (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(64) NOT NULL,
    phone_number VARCHAR(32) NOT NULL,
    country_code VARCHAR(8) NOT NULL,
    dial_code VARCHAR(8) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
