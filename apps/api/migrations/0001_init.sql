-- Datas em ISO 8601 UTC (comparáveis como texto). Prazos na hora local de America/Sao_Paulo.

CREATE TABLE sources (
  university_id TEXT PRIMARY KEY,
  last_checked_at TEXT,
  last_success_at TEXT,
  last_status TEXT CHECK (last_status IN ('ok', 'error')),
  last_error TEXT,
  baseline_at TEXT
);

CREATE TABLE calls (
  id TEXT PRIMARY KEY,
  university_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  edition INTEGER NOT NULL,
  call_number INTEGER,
  title TEXT NOT NULL,
  published_at TEXT,
  source_url TEXT NOT NULL,
  document_url TEXT,
  document_sha256 TEXT,
  -- Prazo em vigor: o do coletor ou o corrigido na revisão.
  deadline_date TEXT,
  deadline_time TEXT,
  deadline_confidence TEXT CHECK (deadline_confidence IN ('high', 'low')),
  needs_review INTEGER NOT NULL,
  -- Última versão recebida do coletor (JSON), para detectar mudanças sem perder a revisão humana.
  collected TEXT NOT NULL,
  -- Relatório que criou a chamada: só ele pode gerar alertas.
  report_id TEXT NOT NULL,
  is_baseline INTEGER NOT NULL,
  detected_at TEXT NOT NULL,
  UNIQUE (university_id, external_id)
);
CREATE INDEX calls_report ON calls (report_id);
CREATE INDEX calls_recent ON calls (coalesce(published_at, deadline_date, detected_at) DESC);
CREATE INDEX calls_review ON calls (detected_at) WHERE needs_review = 1;

CREATE TABLE persons (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'waitlist')),
  -- Incrementar invalida todos os links já enviados à pessoa.
  token_version INTEGER NOT NULL DEFAULT 1,
  requested_at TEXT NOT NULL,
  confirmed_at TEXT,
  promoted_at TEXT
);
CREATE INDEX persons_status ON persons (status, confirmed_at);

CREATE TABLE interests (
  person_id TEXT NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
  university_id TEXT NOT NULL,
  PRIMARY KEY (person_id, university_id)
);
CREATE INDEX interests_university ON interests (university_id);

-- Fila de e-mails. Sem pessoa (cadastro apagado), a linha só serve para a contagem do dia.
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  person_id TEXT REFERENCES persons (id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('alert', 'confirm', 'manage', 'promoted')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  lease_id TEXT,
  lease_until TEXT,
  -- Dia UTC cuja cota este envio ocupa.
  send_day TEXT,
  -- Conteúdo congelado na primeira tentativa: a repetição precisa ser idêntica para a chave de idempotência valer.
  snapshot TEXT,
  token_expires_at INTEGER,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX messages_queue ON messages (status, next_attempt_at);
CREATE INDEX messages_day ON messages (send_day);
CREATE INDEX messages_person ON messages (person_id, created_at);
-- No máximo um alerta "aberto" por pessoa: chamadas novas entram nele até a primeira tentativa.
CREATE UNIQUE INDEX messages_open_alert ON messages (person_id)
  WHERE kind = 'alert' AND status = 'queued' AND snapshot IS NULL;

CREATE TABLE deliveries (
  person_id TEXT NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
  call_id TEXT NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
  PRIMARY KEY (person_id, call_id)
);
CREATE INDEX deliveries_message ON deliveries (message_id);

CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);
