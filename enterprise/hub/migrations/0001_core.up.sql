-- zeta-hub core schema (1.6.0 foundation slice).
--
-- Tenancy is deliberately two levels only: org (top) -> team. There is no
-- parent-team column, no key shared across teams, and no silent reassignment.
--
-- This schema is body-free by design. No table stores a prompt, transcript,
-- model output, request/response body, header bag, or URL. Usage is metadata
-- only; keep it that way.

-- ---------------------------------------------------------------------------
-- orgs / teams / principals
-- ---------------------------------------------------------------------------

CREATE TABLE orgs (
    id         uuid        PRIMARY KEY,
    slug       text        NOT NULL,
    name       text        NOT NULL,
    status     text        NOT NULL DEFAULT 'active',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT orgs_slug_key UNIQUE (slug),
    CONSTRAINT orgs_slug_format CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
    CONSTRAINT orgs_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
    CONSTRAINT orgs_status_check CHECK (status IN ('active', 'archived'))
);

CREATE TABLE teams (
    id         uuid        PRIMARY KEY,
    org_id     uuid        NOT NULL REFERENCES orgs (id) ON DELETE RESTRICT,
    slug       text        NOT NULL,
    name       text        NOT NULL,
    status     text        NOT NULL DEFAULT 'active',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT teams_org_slug_key UNIQUE (org_id, slug),
    -- Redundant with the primary key, but required as the target of the
    -- composite (org_id, team_id) foreign keys below: a team can never be
    -- referenced together with the wrong org.
    CONSTRAINT teams_org_id_key UNIQUE (org_id, id),
    CONSTRAINT teams_slug_format CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
    CONSTRAINT teams_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
    CONSTRAINT teams_status_check CHECK (status IN ('active', 'archived'))
);

CREATE TABLE principals (
    id         uuid        PRIMARY KEY,
    org_id     uuid        NOT NULL,
    team_id    uuid        NOT NULL,
    slug       text        NOT NULL,
    name       text        NOT NULL,
    email      text,
    kind       text        NOT NULL,
    status     text        NOT NULL DEFAULT 'active',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT principals_org_team_fkey FOREIGN KEY (org_id, team_id)
        REFERENCES teams (org_id, id) ON DELETE RESTRICT,
    CONSTRAINT principals_org_slug_key UNIQUE (org_id, slug),
    CONSTRAINT principals_slug_format CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
    CONSTRAINT principals_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
    CONSTRAINT principals_email_format CHECK (
        email IS NULL
        OR (char_length(email) BETWEEN 3 AND 320 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$')
    ),
    CONSTRAINT principals_kind_check CHECK (kind IN ('person', 'service')),
    CONSTRAINT principals_status_check CHECK (status IN ('active', 'disabled'))
);

CREATE UNIQUE INDEX principals_org_email_key
    ON principals (org_id, lower(email))
    WHERE email IS NOT NULL;

-- ---------------------------------------------------------------------------
-- entitlements: org cap AND team grant must both match (intersection)
-- ---------------------------------------------------------------------------

CREATE TABLE org_entitlements (
    org_id        uuid        NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
    model_pattern text        NOT NULL,
    model_kind    text        NOT NULL,
    granted_at    timestamptz NOT NULL DEFAULT now(),
    granted_by    text        NOT NULL,
    PRIMARY KEY (org_id, model_pattern, model_kind),
    CONSTRAINT org_entitlements_pattern_format CHECK (
        model_pattern ~ '^[a-z0-9]([a-z0-9._-]*[a-z0-9])?/(\*|[A-Za-z0-9]([A-Za-z0-9._:/-]*[A-Za-z0-9])?)$'
    ),
    CONSTRAINT org_entitlements_kind_check CHECK (
        model_kind IN ('chat', 'judge', 'image', 'tts', 'stt', 'embedding', 'rerank', 'video')
    )
);

CREATE TABLE team_entitlements (
    team_id       uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    model_pattern text        NOT NULL,
    model_kind    text        NOT NULL,
    granted_at    timestamptz NOT NULL DEFAULT now(),
    granted_by    text        NOT NULL,
    PRIMARY KEY (team_id, model_pattern, model_kind),
    CONSTRAINT team_entitlements_pattern_format CHECK (
        model_pattern ~ '^[a-z0-9]([a-z0-9._-]*[a-z0-9])?/(\*|[A-Za-z0-9]([A-Za-z0-9._:/-]*[A-Za-z0-9])?)$'
    ),
    CONSTRAINT team_entitlements_kind_check CHECK (
        model_kind IN ('chat', 'judge', 'image', 'tts', 'stt', 'embedding', 'rerank', 'video')
    )
);

-- A team grant must be covered by an org cap of the same kind. Coverage is
-- pattern containment: org "anthropic/*" covers every anthropic model; an
-- exact org grant covers only that exact model.
CREATE FUNCTION zeta_hub_team_entitlement_covered() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_org_id   uuid;
    v_provider text;
    v_model    text;
    v_pattern  text;
BEGIN
    SELECT org_id INTO v_org_id FROM teams WHERE id = NEW.team_id;
    IF v_org_id IS NULL THEN
        RETURN NEW;
    END IF;

    v_provider := split_part(NEW.model_pattern, '/', 1);
    v_model := substr(NEW.model_pattern, char_length(v_provider) + 2);

    FOR v_pattern IN
        SELECT model_pattern
          FROM org_entitlements
         WHERE org_id = v_org_id AND model_kind = NEW.model_kind
    LOOP
        IF split_part(v_pattern, '/', 1) = v_provider
           AND (
                substr(v_pattern, char_length(v_provider) + 2) = '*'
                OR substr(v_pattern, char_length(v_provider) + 2) = v_model
           )
        THEN
            RETURN NEW;
        END IF;
    END LOOP;

    RAISE EXCEPTION 'team grant % (%) is not covered by an org grant',
        NEW.model_pattern, NEW.model_kind
        USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER team_entitlements_covered
    BEFORE INSERT OR UPDATE ON team_entitlements
    FOR EACH ROW EXECUTE FUNCTION zeta_hub_team_entitlement_covered();

-- Removing an org cap must not leave a team grant uncovered.
CREATE FUNCTION zeta_hub_org_grant_removable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    t       record;
    covered boolean;
BEGIN
    FOR t IN
        SELECT e.model_pattern
          FROM team_entitlements e
          JOIN teams tm ON tm.id = e.team_id
         WHERE tm.org_id = OLD.org_id AND e.model_kind = OLD.model_kind
    LOOP
        SELECT EXISTS (
            SELECT 1
              FROM org_entitlements o
             WHERE o.org_id = OLD.org_id
               AND o.model_kind = OLD.model_kind
               AND o.model_pattern <> OLD.model_pattern
               AND split_part(o.model_pattern, '/', 1) = split_part(t.model_pattern, '/', 1)
               AND (
                    substr(o.model_pattern, char_length(split_part(o.model_pattern, '/', 1)) + 2) = '*'
                    OR substr(o.model_pattern, char_length(split_part(o.model_pattern, '/', 1)) + 2)
                       = substr(t.model_pattern, char_length(split_part(t.model_pattern, '/', 1)) + 2)
               )
        ) INTO covered;

        IF NOT covered THEN
            RAISE EXCEPTION 'org grant % (%) still covers team grant %',
                OLD.model_pattern, OLD.model_kind, t.model_pattern
                USING ERRCODE = '23514';
        END IF;
    END LOOP;
    RETURN OLD;
END;
$$;

CREATE TRIGGER org_entitlements_removable
    BEFORE DELETE ON org_entitlements
    FOR EACH ROW EXECUTE FUNCTION zeta_hub_org_grant_removable();

-- ---------------------------------------------------------------------------
-- quotas: UTC calendar day/month. NULL limit = unlimited for that metric.
-- Team limits may never exceed the org limit of the same period/metric.
-- ---------------------------------------------------------------------------

CREATE TABLE org_quotas (
    org_id              uuid        NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
    period              text        NOT NULL,
    token_limit         bigint,
    request_limit       bigint,
    cost_limit_microusd bigint,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, period),
    CONSTRAINT org_quotas_period_check CHECK (period IN ('day', 'month')),
    CONSTRAINT org_quotas_token_limit_check CHECK (token_limit IS NULL OR token_limit >= 0),
    CONSTRAINT org_quotas_request_limit_check CHECK (request_limit IS NULL OR request_limit >= 0),
    CONSTRAINT org_quotas_cost_limit_check CHECK (cost_limit_microusd IS NULL OR cost_limit_microusd >= 0)
);

CREATE TABLE team_quotas (
    team_id             uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    org_id              uuid        NOT NULL,
    period              text        NOT NULL,
    token_limit         bigint,
    request_limit       bigint,
    cost_limit_microusd bigint,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, period),
    CONSTRAINT team_quotas_org_team_fkey FOREIGN KEY (org_id, team_id)
        REFERENCES teams (org_id, id) ON DELETE RESTRICT,
    CONSTRAINT team_quotas_period_check CHECK (period IN ('day', 'month')),
    CONSTRAINT team_quotas_token_limit_check CHECK (token_limit IS NULL OR token_limit >= 0),
    CONSTRAINT team_quotas_request_limit_check CHECK (request_limit IS NULL OR request_limit >= 0),
    CONSTRAINT team_quotas_cost_limit_check CHECK (cost_limit_microusd IS NULL OR cost_limit_microusd >= 0)
);

CREATE FUNCTION zeta_hub_team_quota_within_org() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    org_token    bigint;
    org_requests bigint;
    org_cost     bigint;
    org_found    boolean;
BEGIN
    SELECT token_limit, request_limit, cost_limit_microusd, true
      INTO org_token, org_requests, org_cost, org_found
      FROM org_quotas
     WHERE org_id = NEW.org_id AND period = NEW.period;

    IF org_found THEN
        IF org_token IS NOT NULL AND NEW.token_limit IS NOT NULL AND NEW.token_limit > org_token THEN
            RAISE EXCEPTION 'team token limit exceeds org limit' USING ERRCODE = '23514';
        END IF;
        IF org_requests IS NOT NULL AND NEW.request_limit IS NOT NULL AND NEW.request_limit > org_requests THEN
            RAISE EXCEPTION 'team request limit exceeds org limit' USING ERRCODE = '23514';
        END IF;
        IF org_cost IS NOT NULL AND NEW.cost_limit_microusd IS NOT NULL AND NEW.cost_limit_microusd > org_cost THEN
            RAISE EXCEPTION 'team cost limit exceeds org limit' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER team_quotas_within_org
    BEFORE INSERT OR UPDATE ON team_quotas
    FOR EACH ROW EXECUTE FUNCTION zeta_hub_team_quota_within_org();

CREATE FUNCTION zeta_hub_org_quota_covers_teams() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    t record;
BEGIN
    FOR t IN
        SELECT token_limit, request_limit, cost_limit_microusd
          FROM team_quotas
         WHERE org_id = NEW.org_id AND period = NEW.period
    LOOP
        IF NEW.token_limit IS NOT NULL AND t.token_limit IS NOT NULL AND t.token_limit > NEW.token_limit THEN
            RAISE EXCEPTION 'org token limit would fall below a team limit' USING ERRCODE = '23514';
        END IF;
        IF NEW.request_limit IS NOT NULL AND t.request_limit IS NOT NULL AND t.request_limit > NEW.request_limit THEN
            RAISE EXCEPTION 'org request limit would fall below a team limit' USING ERRCODE = '23514';
        END IF;
        IF NEW.cost_limit_microusd IS NOT NULL AND t.cost_limit_microusd IS NOT NULL
           AND t.cost_limit_microusd > NEW.cost_limit_microusd THEN
            RAISE EXCEPTION 'org cost limit would fall below a team limit' USING ERRCODE = '23514';
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;

CREATE TRIGGER org_quotas_cover_teams
    BEFORE INSERT OR UPDATE ON org_quotas
    FOR EACH ROW EXECUTE FUNCTION zeta_hub_org_quota_covers_teams();

-- ---------------------------------------------------------------------------
-- api keys: the hub key plane (separate from auth-gateway --clients tokens)
-- ---------------------------------------------------------------------------

CREATE TABLE api_keys (
    id            uuid        PRIMARY KEY,
    org_id        uuid        NOT NULL REFERENCES orgs (id) ON DELETE RESTRICT,
    team_id       uuid        NOT NULL,
    principal_id  uuid        REFERENCES principals (id) ON DELETE RESTRICT,
    owner_type    text        NOT NULL,
    public_id     text        NOT NULL,
    secret_hash   bytea       NOT NULL,
    hash_algo     text        NOT NULL DEFAULT 'sha256',
    label         text        NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    created_by    text        NOT NULL,
    expires_at    timestamptz,
    revoked_at    timestamptz,
    revoked_by    text,
    revoke_reason text,
    rotated_from  text        REFERENCES api_keys (public_id) ON DELETE RESTRICT,
    last_used_at  timestamptz,
    CONSTRAINT api_keys_public_id_key UNIQUE (public_id),
    CONSTRAINT api_keys_rotated_from_key UNIQUE (rotated_from),
    CONSTRAINT api_keys_org_team_fkey FOREIGN KEY (org_id, team_id)
        REFERENCES teams (org_id, id) ON DELETE RESTRICT,
    CONSTRAINT api_keys_owner_check CHECK (
        (owner_type = 'principal' AND principal_id IS NOT NULL)
        OR (owner_type = 'team' AND principal_id IS NULL)
    ),
    CONSTRAINT api_keys_owner_type_check CHECK (owner_type IN ('principal', 'team')),
    CONSTRAINT api_keys_public_id_format CHECK (public_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
    CONSTRAINT api_keys_secret_hash_length CHECK (octet_length(secret_hash) = 32),
    CONSTRAINT api_keys_hash_algo_check CHECK (hash_algo = 'sha256'),
    CONSTRAINT api_keys_label_length CHECK (char_length(label) BETWEEN 1 AND 100),
    CONSTRAINT api_keys_revocation_check CHECK (
        revoked_at IS NULL OR (revoked_by IS NOT NULL AND revoke_reason IS NOT NULL)
    )
);

CREATE INDEX api_keys_org_team_idx ON api_keys (org_id, team_id);
CREATE INDEX api_keys_principal_idx ON api_keys (principal_id) WHERE principal_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- audit: append-only, metadata only, hard size cap
-- ---------------------------------------------------------------------------

CREATE TABLE audit_events (
    id          bigserial   PRIMARY KEY,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    org_id      uuid        REFERENCES orgs (id) ON DELETE RESTRICT,
    team_id     uuid,
    actor_kind  text        NOT NULL,
    actor_id    text        NOT NULL,
    action      text        NOT NULL,
    target_kind text        NOT NULL,
    target_id   text        NOT NULL,
    metadata    jsonb       NOT NULL DEFAULT '{}'::jsonb,
    CONSTRAINT audit_events_actor_kind_check CHECK (actor_kind IN ('cli', 'admin', 'system')),
    CONSTRAINT audit_events_metadata_size CHECK (pg_column_size(metadata) <= 8192)
);

CREATE INDEX audit_events_org_occurred_idx ON audit_events (org_id, occurred_at);
CREATE INDEX audit_events_target_idx ON audit_events (target_kind, target_id);

CREATE FUNCTION zeta_hub_reject_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is append-only';
END;
$$;

CREATE TRIGGER audit_events_append_only
    BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION zeta_hub_reject_audit_mutation();

-- ---------------------------------------------------------------------------
-- usage ledger: one append-only metadata row per request, idempotent settle
-- ---------------------------------------------------------------------------

CREATE TABLE usage_events (
    id                 bigserial   PRIMARY KEY,
    request_id         uuid        NOT NULL,
    occurred_at        timestamptz NOT NULL,
    finished_at        timestamptz NOT NULL,
    org_id             uuid        NOT NULL REFERENCES orgs (id) ON DELETE RESTRICT,
    team_id            uuid        NOT NULL,
    principal_id       uuid        REFERENCES principals (id) ON DELETE RESTRICT,
    key_id             text        NOT NULL REFERENCES api_keys (public_id) ON DELETE RESTRICT,
    owner_type         text        NOT NULL,
    provider           text        NOT NULL,
    model              text        NOT NULL,
    kind               text        NOT NULL,
    protocol           text        NOT NULL,
    stream             boolean     NOT NULL,
    status_code        integer,
    billable           boolean     NOT NULL,
    requests           integer     NOT NULL DEFAULT 1,
    input_tokens       bigint      NOT NULL DEFAULT 0,
    output_tokens      bigint      NOT NULL DEFAULT 0,
    cache_read_tokens  bigint      NOT NULL DEFAULT 0,
    cache_write_tokens bigint      NOT NULL DEFAULT 0,
    cost_microusd      bigint      NOT NULL DEFAULT 0,
    cost_source        text        NOT NULL,
    usage_status       text        NOT NULL DEFAULT 'not_reported',
    duration_ms        integer     NOT NULL DEFAULT 0,
    client_install_id  text,
    client_app         text,
    client_hostname    text,
    error_class        text,
    created_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT usage_events_request_id_key UNIQUE (request_id),
    CONSTRAINT usage_events_org_team_fkey FOREIGN KEY (org_id, team_id)
        REFERENCES teams (org_id, id) ON DELETE RESTRICT,
    CONSTRAINT usage_events_owner_type_check CHECK (owner_type IN ('principal', 'team')),
    CONSTRAINT usage_events_kind_check CHECK (
        kind IN ('chat', 'judge', 'image', 'tts', 'stt', 'embedding', 'rerank', 'video')
    ),
    CONSTRAINT usage_events_protocol_check CHECK (protocol IN ('pi-native', 'openai-chat')),
    CONSTRAINT usage_events_status_code_check CHECK (status_code IS NULL OR status_code BETWEEN 100 AND 599),
    CONSTRAINT usage_events_requests_check CHECK (requests >= 0),
    CONSTRAINT usage_events_input_tokens_check CHECK (input_tokens >= 0),
    CONSTRAINT usage_events_output_tokens_check CHECK (output_tokens >= 0),
    CONSTRAINT usage_events_cache_read_tokens_check CHECK (cache_read_tokens >= 0),
    CONSTRAINT usage_events_cache_write_tokens_check CHECK (cache_write_tokens >= 0),
    CONSTRAINT usage_events_cost_check CHECK (cost_microusd >= 0),
    CONSTRAINT usage_events_cost_source_check CHECK (
        cost_source IN ('gateway', 'response_header', 'catalog', 'unknown')
    ),
    CONSTRAINT usage_events_usage_status_check CHECK (
        usage_status IN ('reported', 'not_reported', 'not_applicable')
    ),
    -- Never synthesize usage: a non-reported event must carry zero tokens and
    -- cost, and its cost source must be unknown.
    CONSTRAINT usage_events_no_synthetic_usage_check CHECK (
        usage_status = 'reported'
        OR (
            input_tokens = 0
            AND output_tokens = 0
            AND cache_read_tokens = 0
            AND cache_write_tokens = 0
            AND cost_microusd = 0
        )
    ),
    CONSTRAINT usage_events_not_reported_cost_source_check CHECK (
        usage_status = 'reported' OR cost_source = 'unknown'
    ),
    CONSTRAINT usage_events_duration_ms_check CHECK (duration_ms >= 0)
);

CREATE INDEX usage_events_org_occurred_idx ON usage_events (org_id, occurred_at);
CREATE INDEX usage_events_team_occurred_idx ON usage_events (team_id, occurred_at);
CREATE INDEX usage_events_principal_occurred_idx ON usage_events (principal_id, occurred_at);
CREATE INDEX usage_events_key_occurred_idx ON usage_events (key_id, occurred_at);
CREATE INDEX usage_events_provider_model_occurred_idx ON usage_events (provider, model, occurred_at);
CREATE INDEX usage_events_usage_status_idx ON usage_events (usage_status, occurred_at);

-- Durable admission intent. Inserted before proxying; settled in the same
-- transaction as the usage event. Contains no request data.
CREATE TABLE request_ledger (
    request_id        uuid        PRIMARY KEY,
    started_at        timestamptz NOT NULL,
    finished_at       timestamptz,
    org_id            uuid        NOT NULL REFERENCES orgs (id) ON DELETE RESTRICT,
    team_id           uuid        NOT NULL,
    principal_id      uuid        REFERENCES principals (id) ON DELETE RESTRICT,
    key_id            text        NOT NULL REFERENCES api_keys (public_id) ON DELETE RESTRICT,
    provider          text        NOT NULL,
    model             text        NOT NULL,
    kind              text        NOT NULL,
    protocol          text        NOT NULL,
    stream            boolean     NOT NULL,
    status            text        NOT NULL DEFAULT 'open',
    usage_event_id    bigint,
    error_class       text,
    client_install_id text,
    client_app        text,
    client_hostname   text,
    CONSTRAINT request_ledger_org_team_fkey FOREIGN KEY (org_id, team_id)
        REFERENCES teams (org_id, id) ON DELETE RESTRICT,
    CONSTRAINT request_ledger_status_check CHECK (
        status IN ('open', 'settled', 'upstream_error', 'client_abort', 'abandoned')
    ),
    CONSTRAINT request_ledger_kind_check CHECK (
        kind IN ('chat', 'judge', 'image', 'tts', 'stt', 'embedding', 'rerank', 'video')
    ),
    CONSTRAINT request_ledger_protocol_check CHECK (protocol IN ('pi-native', 'openai-chat'))
);

CREATE INDEX request_ledger_status_started_idx ON request_ledger (status, started_at);

-- Fast admission counters. Derived from usage_events and rebuildable; never
-- the source of truth. Upserted in the settle transaction.
CREATE TABLE org_usage_counters (
    org_id             uuid        NOT NULL REFERENCES orgs (id) ON DELETE RESTRICT,
    period             text        NOT NULL,
    period_start       timestamptz NOT NULL,
    requests           bigint      NOT NULL DEFAULT 0,
    input_tokens       bigint      NOT NULL DEFAULT 0,
    output_tokens      bigint      NOT NULL DEFAULT 0,
    cache_read_tokens  bigint      NOT NULL DEFAULT 0,
    cache_write_tokens bigint      NOT NULL DEFAULT 0,
    cost_microusd      bigint      NOT NULL DEFAULT 0,
    updated_at         timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, period, period_start),
    CONSTRAINT org_usage_counters_period_check CHECK (period IN ('day', 'month')),
    CONSTRAINT org_usage_counters_requests_check CHECK (requests >= 0),
    CONSTRAINT org_usage_counters_token_check CHECK (
        input_tokens >= 0 AND output_tokens >= 0
        AND cache_read_tokens >= 0 AND cache_write_tokens >= 0
    ),
    CONSTRAINT org_usage_counters_cost_check CHECK (cost_microusd >= 0)
);

CREATE TABLE team_usage_counters (
    team_id            uuid        NOT NULL REFERENCES teams (id) ON DELETE RESTRICT,
    org_id             uuid        NOT NULL,
    period             text        NOT NULL,
    period_start       timestamptz NOT NULL,
    requests           bigint      NOT NULL DEFAULT 0,
    input_tokens       bigint      NOT NULL DEFAULT 0,
    output_tokens      bigint      NOT NULL DEFAULT 0,
    cache_read_tokens  bigint      NOT NULL DEFAULT 0,
    cache_write_tokens bigint      NOT NULL DEFAULT 0,
    cost_microusd      bigint      NOT NULL DEFAULT 0,
    updated_at         timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, period, period_start),
    CONSTRAINT team_usage_counters_org_team_fkey FOREIGN KEY (org_id, team_id)
        REFERENCES teams (org_id, id) ON DELETE RESTRICT,
    CONSTRAINT team_usage_counters_period_check CHECK (period IN ('day', 'month')),
    CONSTRAINT team_usage_counters_requests_check CHECK (requests >= 0),
    CONSTRAINT team_usage_counters_token_check CHECK (
        input_tokens >= 0 AND output_tokens >= 0
        AND cache_read_tokens >= 0 AND cache_write_tokens >= 0
    ),
    CONSTRAINT team_usage_counters_cost_check CHECK (cost_microusd >= 0)
);
